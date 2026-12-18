"""REST endpoints for health, hardware, Ollama models, projects, chats, settings, and onboarding."""

from __future__ import annotations

import json
import os
from urllib.parse import urlparse
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlmodel import Session, delete, select

from datetime import datetime, timedelta, timezone

from app.agent.git_snapshots import delete_chat_snapshot_refs, has_git_repo, init_git_repo, undo_git_snapshot
from app.agent.loop import smart_route_with_mode
from app.agent.tools import ToolExecutionError, list_project_files
from app.config import settings as app_settings
from app.db import get_session, get_setting, set_setting
from app.hardware import HardwareProfile, detect_hardware, serialize_hardware_profile
from app.models import Chat, ChatFile, MascotState, Message, ModelCache, Project, utc_now
from app.ollama_client import OllamaClient
from app.recommender import recommend_models, suggest_pull_commands
from app.security import SecurityError, resolve_project_path

router = APIRouter(prefix="/api")

_VALID_LANGUAGES = {"ar", "en", "fr"}
_VALID_APPROVAL_MODES = {"ask", "auto", "yolo"}
_VALID_THEMES = {"dark", "light", "system"}
_VALID_FONT_SIZES = {"small", "medium", "large", "13", "14", "16"}


class OnboardingCompleteRequest(BaseModel):
    ollama_url: str
    selected_model: str
    context_length: int = 32768
    language: str = "ar"


def _load_json_list(raw: str) -> list[str]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            return [str(x).strip() for x in parsed if str(x).strip()]
    except Exception:
        pass
    return []


_ALLOWED_OLLAMA_HOSTS = {"localhost", "127.0.0.1", "::1"}


def _validate_ollama_url(raw: str) -> str:
    value = raw.strip()
    parsed = urlparse(value)
    hostname = (parsed.hostname or "").lower()
    if parsed.scheme != "http" or hostname not in _ALLOWED_OLLAMA_HOSTS:
        raise HTTPException(
            status_code=400,
            detail="ollama_url must use http://localhost, http://127.0.0.1, or http://[::1].",
        )
    if parsed.username or parsed.password or parsed.fragment:
        raise HTTPException(status_code=400, detail="ollama_url must not contain credentials or fragments.")
    return value


def get_ollama_client(request: Request, url: str) -> OllamaClient:
    normalized = url.rstrip("/")
    existing = getattr(request.app.state, "ollama_client", None)
    if (
        existing is not None
        and isinstance(OllamaClient, type)
        and isinstance(existing, OllamaClient)
        and getattr(existing, "host", None) == normalized
    ):
        return existing
    client = OllamaClient(host=normalized)
    if isinstance(OllamaClient, type):
        clients_map = getattr(request.app.state, "ollama_clients", None)
        if isinstance(clients_map, dict):
            clients_map[normalized] = client
        request.app.state.ollama_client = client
    return client


async def _reset_ollama_client(request: Request, url: str) -> None:
    normalized = url.rstrip("/")
    old = getattr(request.app.state, "ollama_client", None)
    if old is not None and getattr(old, "host", None) != normalized:
        try:
            await old.aclose()
        except Exception:
            pass
        request.app.state.ollama_client = OllamaClient(host=normalized)


class SettingsUpdateRequest(BaseModel):
    ollama_url: str | None = None
    selected_model: str | None = None
    context_length: int | None = None
    approval_mode: str | None = None
    smart_approval: bool | None = None
    command_timeout_seconds: float | None = None
    onboarding_completed: bool | None = None
    mascot_enabled: bool | None = None
    mascot_sounds: bool | None = None
    mascot_intensity: str | None = None
    first_visit_done: bool | None = None
    language: str | None = None
    smart_forge_enabled: bool | None = None
    theme: str | None = None
    font_size: str | None = None
    command_whitelist: list[str] | None = None


class ProjectOpenRequest(BaseModel):
    path: str
    confirm_broad_scope: bool = False


class PinFileRequest(BaseModel):
    path: str
    pinned: bool = True


class ChatCreateRequest(BaseModel):
    project_id: int | None = None
    general_chat: bool = False
    title: str = "New Chat"
    model: str | None = None


class ChatUpdateRequest(BaseModel):
    model: str | None = None
    title: str | None = None


class BulkDeleteChatsRequest(BaseModel):
    chat_ids: list[int]


class SmartRouteRequest(BaseModel):
    text: str
    url: str | None = None


class UndoSnapshotRequest(BaseModel):
    sha: str
    confirm_dirty: bool = False


def _get_or_detect_hardware(session: Session, refresh: bool = False) -> HardwareProfile:
    cached_raw = get_setting(session, "hardware_profile_json", "")
    if not refresh and cached_raw:
        try:
            return HardwareProfile.from_dict(json.loads(cached_raw))
        except Exception:
            pass

    ollama_url = get_setting(session, "ollama_url", "http://localhost:11434")
    profile = detect_hardware(ollama_url=ollama_url)
    set_setting(session, "hardware_profile_json", serialize_hardware_profile(profile))
    set_setting(session, "last_hardware_check", utc_now().isoformat())
    return profile


@router.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "app": "forgegravity"}


@router.get("/hardware")
def get_hardware(
    refresh: bool = False,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    profile = _get_or_detect_hardware(session, refresh=refresh)
    data = profile.to_dict()
    data["last_checked"] = get_setting(session, "last_hardware_check", "")
    return data


@router.get("/ollama/status")
async def ollama_status(
    request: Request,
    url: str | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    target_url = _validate_ollama_url((url or get_setting(session, "ollama_url", "http://localhost:11434")).strip())
    client = get_ollama_client(request, target_url)
    try:
        return await client.check_health()
    except Exception as exc:
        return {
            "connected": False,
            "url": target_url,
            "version": None,
            "models": [],
            "error": str(exc),
        }


@router.get("/models")
async def list_models(
    request: Request,
    url: str | None = None,
    refresh_hardware: bool = False,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    target_url = _validate_ollama_url((url or get_setting(session, "ollama_url", "http://localhost:11434")).strip())
    hardware = _get_or_detect_hardware(session, refresh=refresh_hardware)
    client = get_ollama_client(request, target_url)

    try:
        raw_models = await client.list_models(include_show=True)
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Failed to connect to Ollama: {exc}") from exc

    classified = recommend_models(raw_models, hardware)

    # Rebuild models_cache in SQLite
    session.exec(delete(ModelCache))
    now = utc_now()
    for item in classified:
        session.add(
            ModelCache(
                name=item.name,
                size_bytes=item.size_bytes,
                parameter_size=item.parameter_size,
                quantization=item.quantization,
                estimated_vram_gb=item.estimated_vram_gb,
                fit_class=item.fit_class,
                suggested_context=item.suggested_context,
                supports_tools=item.supports_tools,
                last_seen=now,
            )
        )
    session.commit()

    return {
        "models": [m.to_dict() for m in classified],
        "hardware": hardware.to_dict(),
        "pull_suggestions": suggest_pull_commands(hardware),
        "url": target_url,
    }


@router.post("/smart-route")
async def route_smart_model(
    request: Request,
    payload: SmartRouteRequest,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    target_url = _validate_ollama_url((payload.url or get_setting(session, "ollama_url", "http://localhost:11434")).strip())
    hardware = _get_or_detect_hardware(session, refresh=False)
    client = get_ollama_client(request, target_url)

    candidates: list[Any] = []
    try:
        raw_models = await client.list_models(include_show=True)
        candidates = recommend_models(raw_models, hardware)
    except Exception:
        cached = list(session.exec(select(ModelCache)).all())
        candidates = [
            {
                "name": c.name,
                "size_bytes": c.size_bytes,
                "parameter_size": c.parameter_size,
                "fit_class": c.fit_class,
                "supports_tools": c.supports_tools,
            }
            for c in cached
        ]

    chosen, reason, tool_mode = smart_route_with_mode(payload.text, candidates)
    if not chosen:
        chosen = get_setting(session, "selected_model", "") or None
    return {"model": chosen, "reason": reason, "tool_mode": tool_mode}


@router.get("/onboarding")
def get_onboarding_status(session: Session = Depends(get_session)) -> dict[str, Any]:
    mascot = session.get(MascotState, 1) or MascotState(id=1)
    return {
        "onboarding_completed": get_setting(session, "onboarding_completed", "false") == "true",
        "ollama_url": get_setting(session, "ollama_url", "http://localhost:11434"),
        "selected_model": get_setting(session, "selected_model", ""),
        "context_length": int(get_setting(session, "context_length", "32768")),
        "language": get_setting(session, "language", "ar"),
        "smart_forge_enabled": get_setting(session, "smart_forge_enabled", "true") == "true",
        "approval_mode": get_setting(session, "approval_mode", "auto"),
        "smart_approval": get_setting(session, "smart_approval", "true") == "true",
        "theme": get_setting(session, "theme", "dark"),
        "font_size": get_setting(session, "font_size", "medium"),
        "mascot": {
            "first_visit_done": mascot.first_visit_done,
            "enabled": mascot.enabled,
            "sounds": mascot.sounds,
            "intensity": mascot.intensity,
        },
    }


@router.post("/onboarding/complete")
def complete_onboarding(
    request: Request,
    payload: OnboardingCompleteRequest,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    lang = payload.language.strip().lower()
    if lang not in _VALID_LANGUAGES:
        lang = "ar"
    validated_url = _validate_ollama_url(payload.ollama_url)
    set_setting(session, "ollama_url", validated_url)
    set_setting(session, "selected_model", payload.selected_model.strip())
    set_setting(session, "context_length", str(max(1024, payload.context_length)))
    set_setting(session, "language", lang)
    set_setting(session, "onboarding_completed", "true")
    if getattr(request.app.state, "ollama_client", None) is not None:
        if getattr(request.app.state.ollama_client, "host", None) != validated_url.rstrip("/"):
            request.app.state.ollama_client = OllamaClient(host=validated_url.rstrip("/"))
    return {"ok": True}


@router.get("/settings")
def get_all_settings(session: Session = Depends(get_session)) -> dict[str, Any]:
    mascot = session.get(MascotState, 1) or MascotState(id=1)
    hw = _get_or_detect_hardware(session, refresh=False)
    return {
        "ollama_url": get_setting(session, "ollama_url", "http://localhost:11434"),
        "selected_model": get_setting(session, "selected_model", ""),
        "context_length": int(get_setting(session, "context_length", "32768")),
        "approval_mode": get_setting(session, "approval_mode", "auto"),
        "smart_approval": get_setting(session, "smart_approval", "true") == "true",
        "command_timeout_seconds": float(
            get_setting(session, "command_timeout_seconds", str(app_settings.command_timeout_seconds))
            or app_settings.command_timeout_seconds
        ),
        "onboarding_completed": get_setting(session, "onboarding_completed", "false") == "true",
        "theme": get_setting(session, "theme", "dark"),
        "font_size": get_setting(session, "font_size", "medium"),
        "language": get_setting(session, "language", "ar"),
        "smart_forge_enabled": get_setting(session, "smart_forge_enabled", "true") == "true",
        "command_whitelist": _load_json_list(get_setting(session, "command_whitelist_json", "[]")),
        "hardware_profile": hw.to_dict(),
        "last_hardware_check": get_setting(session, "last_hardware_check", ""),
        "mascot": {
            "first_visit_done": mascot.first_visit_done,
            "enabled": mascot.enabled,
            "sounds": mascot.sounds,
            "intensity": mascot.intensity,
        },
    }


@router.patch("/settings")
def update_settings(
    request: Request,
    payload: SettingsUpdateRequest,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    if payload.ollama_url is not None:
        validated_url = _validate_ollama_url(payload.ollama_url)
        set_setting(session, "ollama_url", validated_url)
        existing_client = getattr(request.app.state, "ollama_client", None)
        if existing_client is not None and getattr(existing_client, "host", None) != validated_url.rstrip("/"):
            clients_map = getattr(request.app.state, "ollama_clients", None)
            if isinstance(clients_map, dict) and getattr(existing_client, "host", None):
                clients_map[existing_client.host] = existing_client
            new_client = OllamaClient(host=validated_url.rstrip("/"))
            if isinstance(clients_map, dict):
                clients_map[validated_url.rstrip("/")] = new_client
            request.app.state.ollama_client = new_client
    if payload.selected_model is not None:
        set_setting(session, "selected_model", payload.selected_model.strip())
    if payload.context_length is not None:
        set_setting(session, "context_length", str(max(1024, payload.context_length)))
    if payload.approval_mode is not None:
        mode = payload.approval_mode.strip().lower()
        if mode not in _VALID_APPROVAL_MODES:
            raise HTTPException(status_code=400, detail="Invalid approval_mode; expected ask, auto, or yolo.")
        set_setting(session, "approval_mode", mode)
    if payload.smart_approval is not None:
        set_setting(session, "smart_approval", "true" if payload.smart_approval else "false")
    if payload.command_timeout_seconds is not None:
        if payload.command_timeout_seconds < 1 or payload.command_timeout_seconds > 600:
            raise HTTPException(
                status_code=400,
                detail="command_timeout_seconds must be between 1 and 600.",
            )
        set_setting(session, "command_timeout_seconds", str(payload.command_timeout_seconds))
    if payload.onboarding_completed is not None:
        set_setting(session, "onboarding_completed", "true" if payload.onboarding_completed else "false")
    if payload.language is not None:
        lang = payload.language.strip().lower()
        if lang in _VALID_LANGUAGES:
            set_setting(session, "language", lang)
    if payload.smart_forge_enabled is not None:
        set_setting(session, "smart_forge_enabled", "true" if payload.smart_forge_enabled else "false")
    if payload.theme is not None:
        theme = payload.theme.strip().lower()
        if theme not in _VALID_THEMES:
            raise HTTPException(status_code=400, detail="Invalid theme; expected dark, light, or system.")
        set_setting(session, "theme", theme)
    if payload.font_size is not None:
        fs = str(payload.font_size).strip().lower()
        if fs not in _VALID_FONT_SIZES:
            raise HTTPException(status_code=400, detail="Invalid font_size; expected small, medium, or large.")
        set_setting(session, "font_size", fs)
    if payload.command_whitelist is not None:
        cleaned = [" ".join(str(x).strip().split()) for x in payload.command_whitelist if str(x).strip()]
        set_setting(session, "command_whitelist_json", json.dumps(list(dict.fromkeys(cleaned))))

    mascot = session.get(MascotState, 1)
    if mascot is None:
        mascot = MascotState(id=1)
        session.add(mascot)

    if payload.mascot_enabled is not None:
        mascot.enabled = payload.mascot_enabled
    if payload.mascot_sounds is not None:
        mascot.sounds = payload.mascot_sounds
    if payload.mascot_intensity is not None:
        mascot.intensity = payload.mascot_intensity
    if payload.first_visit_done is not None:
        mascot.first_visit_done = payload.first_visit_done

    session.commit()
    return get_all_settings(session)


def _serialize_project(p: Project) -> dict[str, Any]:
    git_ok = has_git_repo(p.path)
    return {
        "id": p.id,
        "project_id": p.id,
        "name": p.name,
        "path": p.path,
        "last_opened": p.last_opened.isoformat() if p.last_opened else "",
        "default_model": p.default_model,
        "has_git": git_ok,
        "needs_git_init": not git_ok,
    }


@router.get("/projects")
def list_projects(session: Session = Depends(get_session)) -> list[dict[str, Any]]:
    projects = list(session.exec(select(Project).order_by(Project.last_opened.desc())).all())
    return [_serialize_project(p) for p in projects]


@router.get("/projects/{project_id}/git-status")
def get_project_git_status(
    project_id: int,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    proj = session.get(Project, project_id)
    if proj is None:
        raise HTTPException(status_code=404, detail="Project not found.")
    git_ok = has_git_repo(proj.path)
    return {"project_id": project_id, "has_git": git_ok, "needs_git_init": not git_ok}


@router.post("/projects/{project_id}/git-init")
@router.post("/projects/{project_id}/init-git")
def initialize_project_git(
    project_id: int,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    proj = session.get(Project, project_id)
    if proj is None:
        raise HTTPException(status_code=404, detail="Project not found.")
    try:
        return init_git_repo(proj.path)
    except ToolExecutionError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/projects/{project_id}/files")
def list_project_files_endpoint(
    project_id: int,
    q: str = "",
    limit: int = 200,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    proj = session.get(Project, project_id)
    if proj is None:
        raise HTTPException(status_code=404, detail="Project not found.")
    files = list_project_files(Path(proj.path), query=q, limit=min(max(1, limit), 500))
    return {"project_id": project_id, "files": files}


_EXT_LANGUAGE_MAP = {
    ".py": "python",
    ".ts": "typescript",
    ".tsx": "typescript",
    ".js": "javascript",
    ".jsx": "javascript",
    ".json": "json",
    ".html": "html",
    ".css": "css",
    ".scss": "scss",
    ".md": "markdown",
    ".yml": "yaml",
    ".yaml": "yaml",
    ".toml": "ini",
    ".sh": "shell",
    ".ps1": "powershell",
    ".sql": "sql",
    ".rs": "rust",
    ".go": "go",
}


@router.get("/projects/{project_id}/file")
def read_project_file_endpoint(
    project_id: int,
    path: str,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    proj = session.get(Project, project_id)
    if proj is None:
        raise HTTPException(status_code=404, detail="Project not found.")
    root = Path(proj.path).resolve()
    try:
        resolved = resolve_project_path(root, path)
    except SecurityError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not resolved.exists() or not resolved.is_file():
        raise HTTPException(status_code=404, detail="File not found.")
    raw = resolved.read_bytes()
    max_bytes = 256 * 1024
    truncated = len(raw) > max_bytes
    content = raw[:max_bytes].decode("utf-8", errors="replace")
    rel = resolved.relative_to(root).as_posix()
    lang = _EXT_LANGUAGE_MAP.get(resolved.suffix.lower(), "plaintext")
    return {
        "project_id": project_id,
        "path": rel,
        "content": content,
        "language": lang,
        "truncated": truncated,
    }


@router.post("/projects")
@router.post("/projects/open")
def open_project(
    payload: ProjectOpenRequest,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    target = Path(payload.path).expanduser().resolve()
    if not target.exists() or not target.is_dir():
        raise HTTPException(status_code=400, detail="Project path must be an existing directory.")

    broad_roots = {Path.home().resolve()}
    broad_roots.update(p.resolve() for p in (Path("/"), Path("C:\\").resolve(), Path("C:/").resolve()))
    for name in ("Windows", "Program Files", "Program Files (x86)", "System", "Library", "etc", "usr", "var", "bin", "sbin"):
        candidate = Path(name)
        if candidate.is_absolute():
            broad_roots.add(candidate.resolve())
    is_broad = target in broad_roots or target.parent == target
    if not is_broad:
        lower = str(target).lower()
        is_broad = lower in {"/etc", "/usr", "/var", "/bin", "/sbin", "c:\\windows", "c:\\program files"}
    if is_broad and not payload.confirm_broad_scope:
        raise HTTPException(
            status_code=400,
            detail="Broad scope requires confirm_broad_scope=true after a warning dialog.",
        )

    existing = session.exec(select(Project).where(Project.path == str(target))).first()
    if existing:
        existing.last_opened = utc_now()
        session.add(existing)
        session.commit()
        session.refresh(existing)
        return _serialize_project(existing)

    project = Project(name=target.name or str(target), path=str(target))
    session.add(project)
    session.commit()
    session.refresh(project)
    return _serialize_project(project)


@router.get("/chats")
def list_chats(
    project_id: int | None = None,
    general_only: bool = False,
    session: Session = Depends(get_session),
) -> list[Chat]:
    stmt = select(Chat).order_by(Chat.updated_at.desc())
    if general_only or project_id == 0:
        stmt = stmt.where(Chat.project_id.is_(None))
    elif project_id is not None:
        stmt = stmt.where(Chat.project_id == project_id)
    return list(session.exec(stmt).all())


@router.post("/chats")
def create_chat(
    payload: ChatCreateRequest,
    session: Session = Depends(get_session),
) -> Chat:
    if payload.general_chat or payload.project_id == 0:
        project_id: int | None = None
    else:
        project_id = payload.project_id
        if project_id is None:
            first_project = session.exec(select(Project).order_by(Project.last_opened.desc())).first()
            if first_project is None or first_project.id is None:
                raise HTTPException(status_code=400, detail="No active project found.")
            project_id = first_project.id

    chosen_model = (payload.model or "").strip() or get_setting(session, "selected_model", "") or None
    chat = Chat(
        project_id=project_id,
        title=(payload.title or "New Chat")[:40],
        model=chosen_model,
    )
    session.add(chat)
    session.commit()
    session.refresh(chat)
    return chat


@router.patch("/chats/{chat_id}")
def update_chat(
    chat_id: int,
    payload: ChatUpdateRequest,
    session: Session = Depends(get_session),
) -> Chat:
    chat = session.get(Chat, chat_id)
    if chat is None:
        raise HTTPException(status_code=404, detail="Chat not found.")
    if payload.model is not None:
        chat.model = payload.model.strip() or None
    if payload.title is not None:
        chat.title = payload.title.strip()[:40] or chat.title
    chat.updated_at = utc_now()
    session.add(chat)
    session.commit()
    session.refresh(chat)
    return chat


@router.delete("/chats/{chat_id}")
def delete_chat(chat_id: int, session: Session = Depends(get_session)) -> dict[str, Any]:
    chat = session.get(Chat, chat_id)
    if chat is None:
        raise HTTPException(status_code=404, detail="Chat not found.")
    if chat.project_id is not None:
        project = session.get(Project, chat.project_id)
        if project is not None:
            delete_chat_snapshot_refs(project.path, chat_id)
    session.exec(delete(Message).where(Message.chat_id == chat_id))
    session.exec(delete(ChatFile).where(ChatFile.chat_id == chat_id))
    session.delete(chat)
    session.commit()
    return {"ok": True, "deleted_id": chat_id}


@router.post("/chats/bulk-delete")
def bulk_delete_chats(
    payload: BulkDeleteChatsRequest,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    if not payload.chat_ids:
        return {"ok": True, "deleted_count": 0}
    chats = session.exec(select(Chat).where(Chat.id.in_(payload.chat_ids))).all()
    for chat in chats:
        if chat.project_id is not None:
            project = session.get(Project, chat.project_id)
            if project is not None:
                delete_chat_snapshot_refs(project.path, int(chat.id))
    session.exec(delete(Message).where(Message.chat_id.in_(payload.chat_ids)))
    session.exec(delete(ChatFile).where(ChatFile.chat_id.in_(payload.chat_ids)))
    result = session.exec(delete(Chat).where(Chat.id.in_(payload.chat_ids)))
    session.commit()
    return {"ok": True, "deleted_count": int(result.rowcount or 0)}


@router.post("/chats/{chat_id}/reset")
def reset_chat_context(chat_id: int, session: Session = Depends(get_session)) -> dict[str, Any]:
    chat = session.get(Chat, chat_id)
    if chat is None:
        raise HTTPException(status_code=404, detail="Chat not found.")
    session.exec(delete(Message).where(Message.chat_id == chat_id))
    chat.updated_at = utc_now()
    session.add(chat)
    session.commit()
    return {"ok": True, "chat_id": chat_id}


@router.post("/chats/{chat_id}/undo")
def undo_chat_snapshot(
    chat_id: int,
    payload: UndoSnapshotRequest,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    chat = session.get(Chat, chat_id)
    if chat is None:
        raise HTTPException(status_code=404, detail="Chat not found.")
    if chat.project_id is None:
        raise HTTPException(status_code=400, detail="General chat has no project.")
    project = session.get(Project, chat.project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found.")
    try:
        return undo_git_snapshot(Path(project.path), payload.sha, payload.confirm_dirty)
    except ToolExecutionError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/chats/{chat_id}/files")
def list_chat_pinned_files(
    chat_id: int,
    session: Session = Depends(get_session),
) -> list[ChatFile]:
    chat = session.get(Chat, chat_id)
    if chat is None:
        raise HTTPException(status_code=404, detail="Chat not found.")
    return list(
        session.exec(
            select(ChatFile).where(ChatFile.chat_id == chat_id, ChatFile.pinned == True)  # noqa: E712
        ).all()
    )


@router.post("/chats/{chat_id}/files")
def pin_chat_file(
    chat_id: int,
    payload: PinFileRequest,
    session: Session = Depends(get_session),
) -> ChatFile:
    chat = session.get(Chat, chat_id)
    if chat is None:
        raise HTTPException(status_code=404, detail="Chat not found.")
    if chat.project_id is None:
        raise HTTPException(status_code=400, detail="General chat has no project.")
    project = session.get(Project, chat.project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found.")
    try:
        root = Path(project.path).resolve()
        resolved = resolve_project_path(root, payload.path)
        norm_rel = resolved.relative_to(root).as_posix()
    except SecurityError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    row = session.get(ChatFile, (chat_id, norm_rel))
    if row is None:
        row = ChatFile(chat_id=chat_id, path=norm_rel, pinned=payload.pinned)
        session.add(row)
    else:
        row.pinned = payload.pinned
    session.commit()
    session.refresh(row)
    return row


@router.post("/chats/{chat_id}/compress")
async def compress_chat_conversation(
    request: Request,
    chat_id: int,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    chat = session.get(Chat, chat_id)
    if chat is None:
        raise HTTPException(status_code=404, detail="Chat not found.")

    rows = list(
        session.exec(
            select(Message).where(Message.chat_id == chat_id).order_by(Message.created_at.asc(), Message.id.asc())
        ).all()
    )
    if len(rows) <= 3:
        return {"ok": True, "compressed": False, "message_count": len(rows), "summary": ""}

    backup_payload = [
        {
            "id": r.id,
            "role": r.role,
            "content": r.content,
            "tool_calls_json": r.tool_calls_json,
            "tool_call_id": r.tool_call_id,
            "snapshot_sha": r.snapshot_sha,
            "tool_mode": r.tool_mode,
            "created_at": r.created_at.isoformat() if r.created_at else "",
        }
        for r in rows
    ]
    chat.compressed_backup = json.dumps(backup_payload, ensure_ascii=False)

    older = rows[:-3]
    recent = rows[-3:]

    transcript_lines = [
        f"{r.role}: {(r.content or '')[:400]}"
        for r in older
        if (r.content or "").strip()
    ]
    raw_transcript = "\n".join(transcript_lines)[:6000]

    model = chat.model or get_setting(session, "selected_model", "")
    ollama_url = get_setting(session, "ollama_url", "http://localhost:11434")
    summary = ""
    if model and raw_transcript:
        client = get_ollama_client(request, _validate_ollama_url(ollama_url))
        try:
            parts: list[str] = []
            async for chunk in client.chat_stream(
                model=model,
                messages=[
                    {
                        "role": "system",
                        "content": "Summarize the following earlier coding conversation concisely, preserving key file paths, decisions, and outcomes.",
                    },
                    {"role": "user", "content": raw_transcript},
                ],
                tools=None,
                context_length=4096,
            ):
                msg = chunk.get("message") if isinstance(chunk, dict) else getattr(chunk, "message", None)
                if msg is not None:
                    delta = msg.get("content", "") if isinstance(msg, dict) else (getattr(msg, "content", None) or "")
                    if delta:
                        parts.append(delta)
            summary = "".join(parts).strip()
        except Exception:
            summary = ""

    if not summary:
        fallback_snippets = [f"- {r.role}: {(r.content or '').strip()[:160]}" for r in older[:8] if (r.content or "").strip()]
        summary = "Previous context summary:\n" + ("\n".join(fallback_snippets) if fallback_snippets else "Earlier conversation steps.")

    older_ids = [r.id for r in older if r.id is not None]
    if older_ids:
        session.exec(delete(Message).where(Message.id.in_(older_ids)))

    summary_ts = (recent[0].created_at - timedelta(seconds=1)) if recent[0].created_at else utc_now()
    summary_msg = Message(
        chat_id=chat_id,
        role="system",
        content=summary,
        tool_mode=older[0].tool_mode or "native",
        created_at=summary_ts,
    )
    session.add(summary_msg)
    chat.updated_at = utc_now()
    session.add(chat)
    session.commit()

    return {
        "ok": True,
        "compressed": True,
        "summary": summary,
        "message_count": len(recent) + 1,
    }


@router.post("/chats/{chat_id}/uncompress")
def uncompress_chat_conversation(
    chat_id: int,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    chat = session.get(Chat, chat_id)
    if chat is None:
        raise HTTPException(status_code=404, detail="Chat not found.")
    if not chat.compressed_backup:
        raise HTTPException(status_code=400, detail="Chat has no compressed backup to restore.")
    try:
        backup_rows = json.loads(chat.compressed_backup)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="Compressed backup is corrupted.") from exc
    if not isinstance(backup_rows, list):
        raise HTTPException(status_code=400, detail="Compressed backup format is invalid.")

    session.exec(delete(Message).where(Message.chat_id == chat_id))
    for item in backup_rows:
        if not isinstance(item, dict):
            continue
        raw_ts = str(item.get("created_at") or "").strip()
        created_at = utc_now()
        if raw_ts:
            try:
                created_at = datetime.fromisoformat(raw_ts.replace("Z", "+00:00"))
                if created_at.tzinfo is None:
                    created_at = created_at.replace(tzinfo=timezone.utc)
            except ValueError:
                created_at = utc_now()
        session.add(
            Message(
                chat_id=chat_id,
                role=str(item.get("role") or "user"),
                content=str(item.get("content") or ""),
                tool_calls_json=item.get("tool_calls_json"),
                tool_call_id=item.get("tool_call_id"),
                snapshot_sha=item.get("snapshot_sha"),
                tool_mode=item.get("tool_mode") or "native",
                created_at=created_at,
            )
        )
    chat.compressed_backup = None
    chat.updated_at = utc_now()
    session.add(chat)
    session.commit()
    return {"ok": True, "uncompressed": True, "message_count": len(backup_rows)}


@router.get("/chats/{chat_id}/whitelist")
def get_chat_whitelist(chat_id: int, session: Session = Depends(get_session)) -> dict[str, Any]:
    chat = session.get(Chat, chat_id)
    if chat is None:
        raise HTTPException(status_code=404, detail="Chat not found.")
    return {
        "chat_id": chat_id,
        "conversation_whitelist": _load_json_list(chat.command_whitelist_json or "[]"),
        "global_whitelist": _load_json_list(get_setting(session, "command_whitelist_json", "[]")),
    }


@router.get("/chats/{chat_id}/messages")
def get_chat_messages(chat_id: int, session: Session = Depends(get_session)) -> list[Message]:
    return list(
        session.exec(
            select(Message).where(Message.chat_id == chat_id).order_by(Message.created_at.asc(), Message.id.asc())
        ).all()
    )
