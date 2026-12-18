"""Configuration and OS-specific data directory resolution for Forgegravity."""

from __future__ import annotations

import os
import sys
from pathlib import Path
from pydantic_settings import BaseSettings


def get_data_dir() -> Path:
    """Return the platform-specific Forgegravity data directory and ensure it exists."""
    override = os.environ.get("FORGEGRAVITY_DATA_DIR")
    if override:
        data_dir = Path(override)
    elif sys.platform == "win32":
        appdata = os.environ.get("APPDATA") or str(Path.home() / "AppData" / "Roaming")
        data_dir = Path(appdata) / "Forgegravity"
    elif sys.platform == "darwin":
        data_dir = Path.home() / "Library" / "Application Support" / "Forgegravity"
    else:
        xdg_data = os.environ.get("XDG_DATA_HOME") or str(Path.home() / ".local" / "share")
        data_dir = Path(xdg_data) / "forgegravity"

    data_dir.mkdir(parents=True, exist_ok=True)
    return data_dir


class Settings(BaseSettings):
    """Runtime settings for the Forgegravity backend."""

    host: str = "127.0.0.1"
    port: int = 8000
    default_ollama_url: str = "http://localhost:11434"
    default_context_length: int = 32768
    max_agent_iterations: int = 20
    max_file_bytes: int = 100 * 1024  # 100 KB
    max_read_bytes: int = 5 * 1024 * 1024  # 5 MB
    max_pinned_file_bytes: int = 50 * 1024  # 50 KB per @mentioned / pinned file
    max_search_results: int = 50
    command_timeout_seconds: int = 60
    ollama_first_token_timeout_seconds: int = 180
    ollama_idle_timeout_seconds: int = 60
    approval_timeout_seconds: int = 900

    @property
    def data_dir(self) -> Path:
        return get_data_dir()

    @property
    def db_path(self) -> Path:
        return self.data_dir / "forgegravity.db"

    @property
    def db_url(self) -> str:
        return f"sqlite:///{self.db_path.as_posix()}"


settings = Settings()
