"""REST endpoints for health, Ollama status, projects, chats, settings, and onboarding."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import Session, select

from app.db import get_session, get_setting, set_setting
from app.models import Chat, MascotState, Message, Project, utc_now
from app.ollama_client import OllamaClient

router = APIRouter(prefix="/api")


class OnboardingCompleteRequest(BaseModel):
    ollama_url: str
    selected_model: str
    context_length: int = 32768


class SettingsUpdateRequest(BaseModel):
    ollama_url: str | None = None
    selected_model: str | None = None
    context_length: int | None = None
    approval_mode: str | None = None
    onboarding_completed: bool | None = None
    mascot_enabled: bool | None = None
    mascot_sounds: bool | None = None
    mascot_intensity: str | None = None
    first_visit_done: bool | None = None


class ProjectOpenRequest(BaseModel):
    path: str


class ChatCreateRequest(BaseModel):
    project_id: int | None = None
    title: str = "New Chat"


@router.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "app": "forgegravity"}


@router.get("/ollama/status")
async def ollama_status(
    url: str | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    target_url = (url or get_setting(session, "ollama_url", "http://localhost:11434")).strip()
    client = OllamaClient(host=target_url)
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
    url: str | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    target_url = (url or get_setting(session, "ollama_url", "http://localhost:11434")).strip()
    client = OllamaClient(host=target_url)
    try:
        models = await client.list_models()
        return {"models": models, "url": target_url}
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Failed to connect to Ollama: {exc}") from exc


@router.get("/onboarding")
def get_onboarding_status(session: Session = Depends(get_session)) -> dict[str, Any]:
    mascot = session.get(MascotState, 1) or MascotState(id=1)
    return {
        "onboarding_completed": get_setting(session, "onboarding_completed", "false") == "true",
        "ollama_url": get_setting(session, "ollama_url", "http://localhost:11434"),
        "selected_model": get_setting(session, "selected_model", ""),
        "context_length": int(get_setting(session, "context_length", "32768")),
        "mascot": {
            "first_visit_done": mascot.first_visit_done,
            "enabled": mascot.enabled,
            "sounds": mascot.sounds,
            "intensity": mascot.intensity,
        },
    }


@router.post("/onboarding/complete")
def complete_onboarding(
    payload: OnboardingCompleteRequest,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    set_setting(session, "ollama_url", payload.ollama_url.strip())
    set_setting(session, "selected_model", payload.selected_model.strip())
    set_setting(session, "context_length", str(max(1024, payload.context_length)))
    set_setting(session, "onboarding_completed", "true")
    return {"ok": True}


@router.get("/settings")
def get_all_settings(session: Session = Depends(get_session)) -> dict[str, Any]:
    mascot = session.get(MascotState, 1) or MascotState(id=1)
    return {
        "ollama_url": get_setting(session, "ollama_url", "http://localhost:11434"),
        "selected_model": get_setting(session, "selected_model", ""),
        "context_length": int(get_setting(session, "context_length", "32768")),
        "approval_mode": get_setting(session, "approval_mode", "ask"),
        "onboarding_completed": get_setting(session, "onboarding_completed", "false") == "true",
        "theme": get_setting(session, "theme", "dark"),
        "font_size": int(get_setting(session, "font_size", "14")),
        "mascot": {
            "first_visit_done": mascot.first_visit_done,
            "enabled": mascot.enabled,
            "sounds": mascot.sounds,
            "intensity": mascot.intensity,
        },
    }


@router.patch("/settings")
def update_settings(
    payload: SettingsUpdateRequest,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    if payload.ollama_url is not None:
        set_setting(session, "ollama_url", payload.ollama_url.strip())
    if payload.selected_model is not None:
        set_setting(session, "selected_model", payload.selected_model.strip())
    if payload.context_length is not None:
        set_setting(session, "context_length", str(max(1024, payload.context_length)))
    if payload.approval_mode is not None:
        set_setting(session, "approval_mode", payload.approval_mode)
    if payload.onboarding_completed is not None:
        set_setting(session, "onboarding_completed", "true" if payload.onboarding_completed else "false")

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


@router.get("/projects")
def list_projects(session: Session = Depends(get_session)) -> list[Project]:
    return list(session.exec(select(Project).order_by(Project.last_opened.desc())).all())


@router.post("/projects")
def open_project(
    payload: ProjectOpenRequest,
    session: Session = Depends(get_session),
) -> Project:
    target = Path(payload.path).expanduser().resolve()
    if not target.exists() or not target.is_dir():
        raise HTTPException(status_code=400, detail="Project path must be an existing directory.")

    existing = session.exec(select(Project).where(Project.path == str(target))).first()
    if existing:
        existing.last_opened = utc_now()
        session.add(existing)
        session.commit()
        session.refresh(existing)
        return existing

    project = Project(name=target.name or str(target), path=str(target))
    session.add(project)
    session.commit()
    session.refresh(project)
    return project


@router.get("/chats")
def list_chats(
    project_id: int | None = None,
    session: Session = Depends(get_session),
) -> list[Chat]:
    stmt = select(Chat).order_by(Chat.updated_at.desc())
    if project_id is not None:
        stmt = stmt.where(Chat.project_id == project_id)
    return list(session.exec(stmt).all())


@router.post("/chats")
def create_chat(
    payload: ChatCreateRequest,
    session: Session = Depends(get_session),
) -> Chat:
    project_id = payload.project_id
    if project_id is None:
        first_project = session.exec(select(Project).order_by(Project.last_opened.desc())).first()
        if first_project is None or first_project.id is None:
            raise HTTPException(status_code=400, detail="No active project found.")
        project_id = first_project.id

    chat = Chat(
        project_id=project_id,
        title=payload.title or "New Chat",
        model=get_setting(session, "selected_model", "") or None,
    )
    session.add(chat)
    session.commit()
    session.refresh(chat)
    return chat


@router.get("/chats/{chat_id}/messages")
def get_chat_messages(chat_id: int, session: Session = Depends(get_session)) -> list[Message]:
    return list(
        session.exec(
            select(Message).where(Message.chat_id == chat_id).order_by(Message.created_at.asc())
        ).all()
    )
