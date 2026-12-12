"""SQLModel database models for Forgegravity."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from sqlmodel import Field, SQLModel


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class Project(SQLModel, table=True):
    __tablename__ = "projects"

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    path: str = Field(unique=True, index=True)
    last_opened: datetime = Field(default_factory=utc_now)
    default_model: Optional[str] = None


class Chat(SQLModel, table=True):
    __tablename__ = "chats"

    id: Optional[int] = Field(default=None, primary_key=True)
    project_id: Optional[int] = Field(default=None, foreign_key="projects.id", index=True)
    title: str = "New Chat"
    model: Optional[str] = None
    compressed_backup: Optional[str] = None
    command_whitelist_json: Optional[str] = None
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class Message(SQLModel, table=True):
    __tablename__ = "messages"

    id: Optional[int] = Field(default=None, primary_key=True)
    chat_id: int = Field(foreign_key="chats.id", index=True)
    role: str  # user | assistant | tool | system
    content: str = ""
    tool_calls_json: Optional[str] = None
    tool_call_id: Optional[str] = None
    snapshot_sha: Optional[str] = None
    thinking: Optional[str] = None
    thinking_ms: Optional[int] = None
    tool_mode: Optional[str] = "native"  # native | text_based
    created_at: datetime = Field(default_factory=utc_now)


class ChatFile(SQLModel, table=True):
    __tablename__ = "chat_files"

    chat_id: int = Field(foreign_key="chats.id", primary_key=True)
    path: str = Field(primary_key=True)
    pinned: bool = False


class Setting(SQLModel, table=True):
    __tablename__ = "settings"

    key: str = Field(primary_key=True)
    value: str


class MascotState(SQLModel, table=True):
    __tablename__ = "mascot_state"

    id: int = Field(default=1, primary_key=True)
    first_visit_done: bool = False
    enabled: bool = True
    sounds: bool = False
    intensity: str = "normal"  # low | normal | high


class ModelCache(SQLModel, table=True):
    __tablename__ = "models_cache"

    name: str = Field(primary_key=True)
    size_bytes: int
    parameter_size: Optional[str] = None
    quantization: Optional[str] = None
    estimated_vram_gb: float
    fit_class: str
    suggested_context: int
    supports_tools: bool = True
    last_seen: datetime = Field(default_factory=utc_now)

