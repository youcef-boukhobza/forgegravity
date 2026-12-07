"""FastAPI application entry point and bidirectional WebSocket handler."""

from __future__ import annotations

import asyncio
import json
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from sqlmodel import Session, select

from app.agent.loop import run_react_loop
from app.db import get_engine, get_setting, init_db
from app.models import Chat, Message, Project, utc_now
from app.ollama_client import OllamaClient
from app.routes.api import router as api_router


@asynccontextmanager
async def lifespan(_app: FastAPI):
    default_proj = os.environ.get("FORGEGRAVITY_DEFAULT_PROJECT")
    init_db(default_project_path=Path(default_proj) if default_proj else Path.cwd())
    yield


app = FastAPI(title="Forgegravity API", version="0.1.0", lifespan=lifespan)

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


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    await websocket.accept()
    active_tasks: dict[int, tuple[asyncio.Task[Any], asyncio.Event]] = {}
    send_lock = asyncio.Lock()

    async def emit(payload: dict[str, Any]) -> None:
        async with send_lock:
            await websocket.send_json(payload)

    async def handle_send_message(data: dict[str, Any]) -> None:
        chat_id = int(data.get("chat_id") or 0)
        text = str(data.get("text") or "").strip()
        requested_model = str(data.get("model") or "").strip()
        if not text:
            await emit({"type": "error", "message": "Message text cannot be empty."})
            return

        with Session(get_engine()) as session:
            chat = session.get(Chat, chat_id) if chat_id else None
            if chat is None:
                project = session.exec(select(Project).order_by(Project.last_opened.desc())).first()
                if project is None or project.id is None:
                    await emit({"type": "error", "message": "No active project open."})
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
                project = session.get(Project, chat.project_id)
                if not chat.title or chat.title == "New Chat":
                    chat.title = text[:40]
                if requested_model and requested_model != chat.model:
                    chat.model = requested_model

            if project is None:
                await emit({"type": "error", "message": "Project not found."})
                return

            model = requested_model or chat.model or get_setting(session, "selected_model", "")
            if not model:
                await emit(
                    {
                        "type": "error",
                        "message": "No Ollama model selected. Open Setup or Settings to pick a model.",
                    }
                )
                await emit({"type": "mascot_state", "state": "confused"})
                return

            ollama_url = get_setting(session, "ollama_url", "http://localhost:11434")
            context_length = int(get_setting(session, "context_length", "32768"))

            prior_rows = session.exec(
                select(Message).where(Message.chat_id == chat_id).order_by(Message.created_at.asc())
            ).all()
            history: list[dict[str, Any]] = []
            for row in prior_rows:
                item: dict[str, Any] = {"role": row.role, "content": row.content}
                if row.tool_calls_json:
                    try:
                        item["tool_calls"] = json.loads(row.tool_calls_json)
                    except json.JSONDecodeError:
                        pass
                if row.tool_call_id:
                    item["tool_call_id"] = row.tool_call_id
                history.append(item)

            user_msg = Message(chat_id=chat_id, role="user", content=text)
            session.add(user_msg)
            chat.updated_at = utc_now()
            chat_title = chat.title
            session.commit()

            project_root = Path(project.path)

        await emit({"type": "chat_meta", "chat_id": chat_id, "title": chat_title, "model": model})

        cancel_event = asyncio.Event()
        client = OllamaClient(host=ollama_url)

        async def _run() -> None:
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
                )
                with Session(get_engine()) as save_session:
                    for msg in generated:
                        tc_json = json.dumps(msg["tool_calls"]) if msg.get("tool_calls") else None
                        save_session.add(
                            Message(
                                chat_id=chat_id,
                                role=msg["role"],
                                content=msg.get("content", ""),
                                tool_calls_json=tc_json,
                                tool_call_id=msg.get("tool_call_id"),
                            )
                        )
                    db_chat = save_session.get(Chat, chat_id)
                    if db_chat:
                        db_chat.updated_at = utc_now()
                    save_session.commit()
            except asyncio.CancelledError:
                await emit({"type": "mascot_state", "state": "idle"})
                await emit({"type": "done", "chat_id": chat_id})
            except Exception as exc:
                await emit({"type": "mascot_state", "state": "confused"})
                await emit({"type": "error", "message": f"Agent error: {exc}"})
                await emit({"type": "done", "chat_id": chat_id})
            finally:
                active_tasks.pop(chat_id, None)

        task = asyncio.create_task(_run())
        active_tasks[chat_id] = (task, cancel_event)

    try:
        while True:
            raw = await websocket.receive_json()
            msg_type = raw.get("type")

            if msg_type == "ping":
                await emit({"type": "pong", "echo": raw.get("payload")})
            elif msg_type == "echo":
                await emit({"type": "echo", "payload": raw.get("payload")})
            elif msg_type == "send_message":
                await handle_send_message(raw)
            elif msg_type == "cancel":
                cid = int(raw.get("chat_id") or 0)
                if cid in active_tasks:
                    task, cancel_event = active_tasks[cid]
                    cancel_event.set()
                    task.cancel()
            elif msg_type == "switch_project":
                pid = int(raw.get("project_id") or 0)
                with Session(get_engine()) as session:
                    proj = session.get(Project, pid)
                    if proj:
                        proj.last_opened = utc_now()
                        session.commit()
                        await emit({"type": "project_switched", "project_id": pid})
            else:
                await emit({"type": "error", "message": f"Unknown event type: {msg_type!r}"})
    except WebSocketDisconnect:
        for task, cancel_event in active_tasks.values():
            cancel_event.set()
            task.cancel()
