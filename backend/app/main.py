"""FastAPI application entry point and bidirectional WebSocket handler."""

from __future__ import annotations

import asyncio
import json
import os
import sys
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from fastapi import FastAPI, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlmodel import Session, select

from app.agent.git_snapshots import has_git_repo
from app.agent.loop import normalize_command, run_react_loop
from app.agent.tools import kill_all_background_processes
from app.config import settings as app_settings
from app.db import get_engine, get_setting, init_db, set_setting
from app.models import Chat, ChatFile, Message, ModelCache, Project, utc_now
from app.ollama_client import OllamaClient
from app.routes.api import router as api_router
from app.security import SESSION_TOKEN as SECURITY_SESSION_TOKEN, SecurityError, resolve_project_path

_OLLAMA_CLIENTS: dict[str, OllamaClient] = {}


@asynccontextmanager
async def lifespan(app_instance: FastAPI):
    default_proj = os.environ.get("FORGEGRAVITY_DEFAULT_PROJECT")
    init_db(default_project_path=Path(default_proj) if default_proj else Path.cwd())
    with Session(get_engine()) as session:
        default_ollama_url = get_setting(session, "ollama_url", app_settings.default_ollama_url).rstrip("/")
    singleton = OllamaClient(host=default_ollama_url)
    app_instance.state.ollama_client = singleton
    app_instance.state.ollama_clients = _OLLAMA_CLIENTS
    _OLLAMA_CLIENTS[default_ollama_url] = singleton
    try:
        yield
    finally:
        kill_all_background_processes()
        closed_ids: set[int] = set()
        current_singleton = getattr(app_instance.state, "ollama_client", None)
        if current_singleton is not None:
            closed_ids.add(id(current_singleton))
            await current_singleton.aclose()
            app_instance.state.ollama_client = None
        for client in list(_OLLAMA_CLIENTS.values()):
            if id(client) not in closed_ids:
                closed_ids.add(id(client))
                await client.aclose()
        _OLLAMA_CLIENTS.clear()


app = FastAPI(title="Forgegravity API", version="0.1.0", lifespan=lifespan)
SESSION_TOKEN = getattr(app.state, "session_token", None) or SECURITY_SESSION_TOKEN
app.state.session_token = SESSION_TOKEN

ALLOWED_HOSTNAMES = {"localhost", "127.0.0.1", "::1"}


def _extract_hostname(host_header: str) -> str:
    try:
        parsed = urlparse(f"//{host_header.strip()}")
    except ValueError:
        return ""
    return (parsed.hostname or "").lower()


def _extract_hostname_from_url(raw_url: str) -> str:
    try:
        parsed = urlparse(raw_url.strip())
    except ValueError:
        return ""
    if parsed.scheme not in {"http", "https"}:
        return ""
    return (parsed.hostname or "").lower()


def _is_allowed_origin(origin: str | None, host_header: str) -> bool:
    if not origin:
        return True
    origin_host = _extract_hostname_from_url(origin)
    host_host = _extract_hostname(host_header)
    return bool(origin_host and origin_host in ALLOWED_HOSTNAMES and host_host in ALLOWED_HOSTNAMES)


ALLOWED_ORIGINS = {
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
}


@app.middleware("http")
async def release_security_middleware(request: Request, call_next):
    hostname = _extract_hostname(request.headers.get("host") or "")
    if hostname not in ALLOWED_HOSTNAMES:
        return Response("Invalid Host", status_code=403)

    if request.url.path.startswith("/api") and request.url.path not in {"/api/health", "/api/bootstrap"}:
        supplied = request.headers.get("x-forgegravity-token") or request.query_params.get("token")
        if supplied != app.state.session_token:
            return Response("Missing or invalid session token", status_code=403)

    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Content-Security-Policy"] = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss: http://localhost:11434 http://127.0.0.1:11434; font-src 'self'"
    return response


@app.get("/api/bootstrap")
async def bootstrap(request: Request) -> dict[str, str]:
    origin = request.headers.get("origin")
    host_header = request.headers.get("host") or ""
    if origin and not _is_allowed_origin(origin, host_header):
        return Response("Invalid Origin", status_code=403)  # type: ignore[return-value]
    return {"session_token": app.state.session_token}

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(api_router)


class WsIncomingModel(BaseModel):
    model_config = ConfigDict(extra="allow")
    type: str
    chat_id: int | str | None = None
    payload: Any = None


async def emit_ws_json(
    websocket: WebSocket,
    send_lock: asyncio.Lock,
    payload: dict[str, Any],
) -> bool:
    if getattr(websocket.client_state, "name", "") == "DISCONNECTED":
        return False
    try:
        async with send_lock:
            await websocket.send_json(payload)
        return True
    except (WebSocketDisconnect, RuntimeError):
        return False


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    host_header = websocket.headers.get("host") or ""
    hostname = _extract_hostname(host_header)
    if hostname not in ALLOWED_HOSTNAMES:
        await websocket.close(code=1008, reason="Invalid Host")
        return
    origin = websocket.headers.get("origin")
    if origin and not _is_allowed_origin(origin, host_header):
        await websocket.close(code=1008, reason="Invalid Origin")
        return
    token = websocket.query_params.get("token") or websocket.headers.get("x-forgegravity-token")
    if token != app.state.session_token:
        await websocket.close(code=1008, reason="Missing or invalid session token")
        return
    await websocket.accept()
    active_tasks: dict[int, tuple[asyncio.Task[Any], asyncio.Event]] = {}
    pending_approvals: dict[str, tuple[int, asyncio.Future[dict[str, Any]]]] = {}
    send_lock = asyncio.Lock()
    connection_chat_id: int | None = None

    async def emit(payload: dict[str, Any]) -> bool:
        return await emit_ws_json(websocket, send_lock, payload)

    async def handle_send_message(data: dict[str, Any]) -> None:
        nonlocal connection_chat_id
        connection_chat_id = None
        chat_id = int(data.get("chat_id") or 0)
        if chat_id in active_tasks:
            await emit({"type": "error", "chat_id": chat_id, "message": "A run is already active for this chat."})
            return
        text = str(data.get("text") or "").strip()
        requested_model = str(data.get("model") or "").strip()

        raw_attachments = data.get("attachments") or []
        attachments: list[dict[str, Any]] = []
        if isinstance(raw_attachments, list):
            for item in raw_attachments:
                if not isinstance(item, dict):
                    continue
                raw_name = str(item.get("name") or "").strip()
                if not raw_name:
                    continue
                safe_name = Path(raw_name).name or raw_name[:128]
                content_str = str(item.get("content") or "")
                encoded = content_str.encode("utf-8", errors="replace")
                if len(encoded) > app_settings.max_file_bytes:
                    content_str = encoded[: app_settings.max_file_bytes].decode("utf-8", errors="replace")
                attachments.append(
                    {
                        "name": safe_name,
                        "content": content_str,
                        "size": min(len(encoded), app_settings.max_file_bytes),
                    }
                )

        if not text and not attachments:
            await emit({"type": "error", "chat_id": chat_id, "message": "Message text cannot be empty."})
            return
        if not text and attachments:
            text = "Analyze attached files: " + ", ".join(a["name"] for a in attachments)

        general_chat = bool(data.get("general_chat", False))

        with Session(get_engine()) as session:
            chat = session.get(Chat, chat_id) if chat_id else None
            project: Project | None = None
            if chat is None:
                if general_chat:
                    chosen_model = requested_model or get_setting(session, "selected_model", "")
                    chat = Chat(
                        project_id=None,
                        title=text[:40],
                        model=chosen_model or None,
                    )
                    session.add(chat)
                    session.commit()
                    session.refresh(chat)
                    chat_id = chat.id or 0
                else:
                    req_project_id = data.get("project_id")
                    project = (
                        session.get(Project, int(req_project_id))
                        if req_project_id
                        else session.exec(select(Project).order_by(Project.last_opened.desc())).first()
                    )
                    if project is None or project.id is None:
                        await emit({"type": "error", "chat_id": chat_id, "message": "No active project open."})
                        return
                    chosen_model = requested_model or get_setting(session, "selected_model", "")
                    chat = Chat(
                        project_id=project.id,
                        title=text[:40],
                        model=chosen_model or None,
                    )
                    session.add(chat)
                    session.commit()
                    session.refresh(chat)
                    chat_id = chat.id or 0
            else:
                if chat.project_id is None:
                    general_chat = True
                else:
                    project = session.get(Project, chat.project_id)
                if not chat.title or chat.title == "New Chat":
                    chat.title = text[:40]
                if requested_model and requested_model != chat.model:
                    chat.model = requested_model

            if not general_chat and project is None:
                await emit({"type": "error", "chat_id": chat_id, "message": "Project not found."})
                return

            model = requested_model or chat.model or get_setting(session, "selected_model", "")
            if not model:
                await emit(
                    {
                        "type": "error",
                        "chat_id": chat_id,
                        "message": "No Ollama model selected. Open Setup or Settings to pick a model.",
                    }
                )
                await emit({"type": "mascot_state", "state": "confused"})
                return

            ollama_url = get_setting(session, "ollama_url", "http://localhost:11434")
            context_length = int(get_setting(session, "context_length", "32768"))
            approval_mode = get_setting(session, "approval_mode", "auto")
            smart_approval = get_setting(session, "smart_approval", "true") == "true"
            try:
                command_timeout_seconds = float(
                    get_setting(session, "command_timeout_seconds", str(app_settings.command_timeout_seconds))
                    or app_settings.command_timeout_seconds
                )
            except ValueError:
                command_timeout_seconds = float(app_settings.command_timeout_seconds)
            cached_model = session.get(ModelCache, model)
            cached_supports_tools: bool | None = (
                bool(cached_model.supports_tools) if cached_model is not None else None
            )
            try:
                global_whitelist = json.loads(get_setting(session, "command_whitelist_json", "[]") or "[]")
            except json.JSONDecodeError:
                global_whitelist = []
            try:
                chat_whitelist = json.loads(chat.command_whitelist_json or "[]")
            except json.JSONDecodeError:
                chat_whitelist = []
            merged_whitelist = [
                str(x).strip()
                for x in [*(global_whitelist or []), *(chat_whitelist or [])]
                if str(x).strip()
            ]

            project_root = Path(project.path) if project is not None else Path.cwd()

            mentioned_raw = [] if general_chat else (data.get("mentioned_files") or [])
            if isinstance(mentioned_raw, list):
                for raw_path in mentioned_raw:
                    rel_str = str(raw_path or "").strip()
                    if not rel_str:
                        continue
                    try:
                        resolved_file = resolve_project_path(project_root, rel_str)
                    except SecurityError:
                        continue
                    if resolved_file.exists() and resolved_file.is_file():
                        norm_rel = resolved_file.relative_to(project_root.resolve()).as_posix()
                        existing_cf = session.get(ChatFile, (chat_id, norm_rel))
                        if existing_cf is None:
                            session.add(ChatFile(chat_id=chat_id, path=norm_rel, pinned=True))
                        else:
                            existing_cf.pinned = True

            prior_rows = session.exec(
                select(Message)
                .where(Message.chat_id == chat_id)
                .order_by(Message.created_at.asc(), Message.id.asc())
            ).all()
            is_retry = (
                data.get("retry") is True
                and bool(prior_rows)
                and prior_rows[-1].role == "user"
                and prior_rows[-1].content == text
            )
            context_rows = prior_rows[:-1] if is_retry else prior_rows
            history: list[dict[str, Any]] = []
            for row in context_rows:
                item: dict[str, Any] = {"role": row.role, "content": row.content}
                if row.tool_calls_json:
                    try:
                        item["tool_calls"] = json.loads(row.tool_calls_json)
                    except json.JSONDecodeError:
                        pass
                if row.tool_call_id:
                    item["tool_call_id"] = row.tool_call_id
                history.append(item)

            turn_number = sum(1 for row in prior_rows if row.role == "user") + (0 if is_retry else 1)
            if not is_retry:
                session.add(Message(chat_id=chat_id, role="user", content=text))
            chat.updated_at = utc_now()
            chat_title = chat.title
            session.commit()

            pinned_files: list[dict[str, str]] = []
            if not general_chat:
                pinned_rows = session.exec(
                    select(ChatFile).where(ChatFile.chat_id == chat_id, ChatFile.pinned == True)  # noqa: E712
                ).all()
                for pf in pinned_rows:
                    try:
                        p_target = resolve_project_path(project_root, pf.path)
                        if p_target.exists() and p_target.is_file():
                            raw_bytes = p_target.read_bytes()[: app_settings.max_pinned_file_bytes]
                            pinned_files.append(
                                {
                                    "path": pf.path,
                                    "content": raw_bytes.decode("utf-8", errors="replace"),
                                }
                            )
                    except Exception:
                        continue

        cancel_event = asyncio.Event()
        setup_task = asyncio.current_task()
        if setup_task is None:
            raise RuntimeError("WebSocket message setup has no current task.")
        active_tasks[chat_id] = (setup_task, cancel_event)
        connection_chat_id = chat_id

        normalized_ollama_url = ollama_url.rstrip("/")
        if isinstance(OllamaClient, type):
            client = _OLLAMA_CLIENTS.get(normalized_ollama_url)
            if client is None:
                client = OllamaClient(host=normalized_ollama_url)
                _OLLAMA_CLIENTS[normalized_ollama_url] = client
        else:
            client = OllamaClient(host=normalized_ollama_url)
        if cached_supports_tools is None:
            try:
                supports_native_tools = await client.check_model_supports_tools(model)
            except asyncio.CancelledError:
                active_tasks.pop(chat_id, None)
                await emit({"type": "agent_status", "chat_id": chat_id, "status": "idle"})
                await emit({"type": "done", "chat_id": chat_id, "cancelled": True})
                return
            except Exception:
                supports_native_tools = True
        else:
            supports_native_tools = cached_supports_tools

        tool_mode = "general" if general_chat else ("native" if supports_native_tools else "text_based")

        # Update user message tool_mode record
        with Session(get_engine()) as mode_session:
            db_user_msg = mode_session.exec(
                select(Message)
                .where(Message.chat_id == chat_id, Message.role == "user")
                .order_by(Message.id.desc())
            ).first()
            if db_user_msg is not None:
                db_user_msg.tool_mode = tool_mode
                mode_session.commit()

        await emit(
            {
                "type": "chat_meta",
                "chat_id": chat_id,
                "title": chat_title,
                "model": model,
                "has_git": False if general_chat else has_git_repo(project_root),
                "general_chat": general_chat,
                "tool_mode": tool_mode,
            }
        )

        async def request_approval(req_data: dict[str, Any]) -> dict[str, Any]:
            request_id = f"req_{uuid.uuid4().hex[:10]}"
            loop = asyncio.get_running_loop()
            fut: asyncio.Future[dict[str, Any]] = loop.create_future()
            pending_approvals[request_id] = (chat_id, fut)
            await emit(
                {
                    "type": "approval_request",
                    "chat_id": chat_id,
                    "request_id": request_id,
                    **req_data,
                }
            )
            try:
                try:
                    return await asyncio.wait_for(fut, timeout=float(app_settings.approval_timeout_seconds))
                except asyncio.TimeoutError:
                    await emit({
                        "type": "approval_expired",
                        "chat_id": chat_id,
                        "request_id": request_id,
                    })
                    return {"decision": "reject", "reason": "approval timed out"}
            finally:
                pending_approvals.pop(request_id, None)

        async def on_command_whitelist_add(norm_cmd: str, scope: str) -> None:
            cleaned = normalize_command(norm_cmd)
            if not cleaned:
                return
            with Session(get_engine()) as wl_session:
                if scope == "global":
                    try:
                        existing = json.loads(
                            get_setting(wl_session, "command_whitelist_json", "[]") or "[]"
                        )
                    except json.JSONDecodeError:
                        existing = []
                    items = [str(x).strip() for x in (existing if isinstance(existing, list) else []) if str(x).strip()]
                    if cleaned not in items:
                        items.append(cleaned)
                        set_setting(wl_session, "command_whitelist_json", json.dumps(items))
                elif scope == "conversation":
                    db_chat = wl_session.get(Chat, chat_id)
                    if db_chat is not None:
                        try:
                            existing = json.loads(db_chat.command_whitelist_json or "[]")
                        except json.JSONDecodeError:
                            existing = []
                        items = [str(x).strip() for x in (existing if isinstance(existing, list) else []) if str(x).strip()]
                        if cleaned not in items:
                            items.append(cleaned)
                            db_chat.command_whitelist_json = json.dumps(items)
                            wl_session.add(db_chat)
                            wl_session.commit()

        async def _run() -> None:
            async def persist_generated(msg: dict[str, Any]) -> None:
                def save() -> None:
                    with Session(get_engine()) as save_session:
                        save_session.add(
                            Message(
                                chat_id=chat_id,
                                role=msg["role"],
                                content=msg.get("content", ""),
                                tool_calls_json=(json.dumps(msg["tool_calls"]) if msg.get("tool_calls") else None),
                                tool_call_id=msg.get("tool_call_id"),
                                snapshot_sha=msg.get("snapshot_sha"),
                                tool_mode=msg.get("tool_mode", tool_mode),
                                thinking=msg.get("thinking"),
                                thinking_ms=msg.get("thinking_ms"),
                            )
                        )
                        save_session.commit()
                try:
                    await asyncio.to_thread(save)
                except RuntimeError:
                    save()

            try:
                generated = await run_react_loop(
                    chat_id=chat_id,
                    user_text=text,
                    project_root=project_root,
                    model=model,
                    context_length=context_length,
                    ollama_client=client,
                    history=history,
                    emit=emit,
                    cancel_event=cancel_event,
                    approval_mode=approval_mode,
                    smart_approval=smart_approval,
                    request_approval=request_approval,
                    turn_number=turn_number,
                    supports_native_tools=supports_native_tools,
                    pinned_files=pinned_files,
                    attachments=attachments,
                    command_whitelist=merged_whitelist,
                    on_command_whitelist_add=on_command_whitelist_add,
                    enable_tools=not general_chat,
                    persist_message=persist_generated,
                    command_timeout_seconds=command_timeout_seconds,
                )
                with Session(get_engine()) as save_session:
                    db_chat = save_session.get(Chat, chat_id)
                    if db_chat:
                        db_chat.updated_at = utc_now()
                    save_session.commit()
            except asyncio.CancelledError:
                await emit({"type": "agent_status", "chat_id": chat_id, "status": "idle"})
                await emit({"type": "mascot_state", "state": "idle"})
                await emit({"type": "done", "chat_id": chat_id, "cancelled": True})
            except Exception as exc:
                await emit({"type": "agent_status", "chat_id": chat_id, "status": "idle"})
                await emit({"type": "mascot_state", "state": "confused"})
                await emit({"type": "error", "chat_id": chat_id, "message": f"Agent error: {exc}"})
                await emit({"type": "done", "chat_id": chat_id})
            finally:
                active_tasks.pop(chat_id, None)

        task = asyncio.create_task(_run(), name=f"forge-agent:{chat_id}")
        active_tasks[chat_id] = (task, cancel_event)
        connection_chat_id = chat_id

    try:
        while True:
            try:
                raw = await websocket.receive_json()
                inbound = WsIncomingModel.model_validate(raw)
                raw = inbound.model_dump()
            except ValidationError as exc:
                await emit({"type": "error", "chat_id": connection_chat_id, "message": f"Invalid WebSocket message: {exc.errors()[0]['msg']}"})
                continue
            except (json.JSONDecodeError, TypeError, ValueError) as exc:
                await emit({"type": "error", "chat_id": connection_chat_id, "message": f"Invalid WebSocket frame: {exc}"})
                continue
            msg_type = raw.get("type")

            if msg_type == "ping":
                await emit({"type": "pong", "echo": raw.get("payload")})
            elif msg_type == "echo":
                await emit({"type": "echo", "payload": raw.get("payload")})
            elif msg_type == "send_message":
                asyncio.create_task(handle_send_message(raw))
            elif msg_type == "approve":
                req_id = str(raw.get("request_id") or "")
                entry = pending_approvals.get(req_id)
                if entry is not None:
                    _cid, fut = entry
                    if not fut.done():
                        fut.set_result(
                            {
                                "decision": str(raw.get("decision") or "reject"),
                                "scope": str(raw.get("scope") or "once"),
                                "reason": str(raw.get("reason") or ""),
                                "edited_content": raw.get("edited_content"),
                            }
                        )
            elif msg_type == "cancel":
                cid = int(raw.get("chat_id") or 0)
                if cid == 0 and connection_chat_id is not None:
                    cid = connection_chat_id
                for req_id, (req_cid, fut) in list(pending_approvals.items()):
                    if req_cid == cid and not fut.done():
                        fut.cancel()
                        pending_approvals.pop(req_id, None)
                if cid in active_tasks:
                    task, cancel_event = active_tasks[cid]
                    cancel_event.set()
                    task.cancel()
            elif msg_type == "switch_project":
                pid = int(raw.get("project_id") or 0)
                if pid == 0:
                    await emit({"type": "project_switched", "project_id": None})
                else:
                    with Session(get_engine()) as session:
                        proj = session.get(Project, pid)
                        if proj:
                            proj.last_opened = utc_now()
                            session.commit()
                            await emit({"type": "project_switched", "project_id": pid})
            else:
                await emit({"type": "error", "chat_id": connection_chat_id, "message": f"Unknown event type: {msg_type!r}"})
    except WebSocketDisconnect:
        for _cid, fut in pending_approvals.values():
            if not fut.done():
                fut.cancel()
        pending_approvals.clear()
        tasks = []
        for task, cancel_event in active_tasks.values():
            cancel_event.set()
            task.cancel()
            tasks.append(task)
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        kill_all_background_processes()
    finally:
        for _cid, fut in pending_approvals.values():
            if not fut.done():
                fut.cancel()
        pending_approvals.clear()
        tasks = []
        for task, cancel_event in active_tasks.values():
            cancel_event.set()
            task.cancel()
            tasks.append(task)
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        kill_all_background_processes()


def _resolve_frontend_dist() -> Path | None:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        candidate = Path(sys._MEIPASS) / "frontend" / "dist"  # type: ignore[attr-defined]
        if candidate.exists():
            return candidate
    project_root = Path(__file__).resolve().parents[2]
    candidate = project_root / "frontend" / "dist"
    return candidate if candidate.exists() else None


_frontend_dist = _resolve_frontend_dist()
if _frontend_dist is not None:
    app.mount("/", StaticFiles(directory=str(_frontend_dist), html=True), name="frontend")
