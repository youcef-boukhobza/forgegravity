"""Database initialization, session helpers, and defaults for SQLite."""

from __future__ import annotations

from collections.abc import Generator
from pathlib import Path

from sqlmodel import Session, SQLModel, create_engine, select, text
from sqlalchemy import event

from app.config import settings
from app.models import MascotState, Project, Setting

_engine = None


def get_engine(db_url: str | None = None):
    global _engine
    if db_url is not None:
        _engine = create_engine(
            db_url,
            echo=False,
            connect_args={"check_same_thread": False},
        )
        _configure_sqlite(_engine)
        return _engine
    if _engine is None:
        _engine = create_engine(
            settings.db_url,
            echo=False,
            connect_args={"check_same_thread": False},
        )
        _configure_sqlite(_engine)
    return _engine


def _configure_sqlite(engine) -> None:
    @event.listens_for(engine, "connect")
    def _set_sqlite_pragmas(dbapi_connection, _connection_record) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA busy_timeout=5000")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()


def init_db(db_url: str | None = None, default_project_path: Path | None = None) -> None:
    """Create tables and seed default settings and mascot state."""
    engine = get_engine(db_url)
    SQLModel.metadata.create_all(engine)

    # Lightweight column migrations for existing SQLite databases
    with engine.begin() as conn:
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_messages_chat_id_id_created_at ON messages(chat_id, id, created_at)"))
        model_cols = {row[1] for row in conn.execute(text("PRAGMA table_info(models_cache)")).fetchall()}
        if model_cols and "supports_tools" not in model_cols:
            conn.execute(text("ALTER TABLE models_cache ADD COLUMN supports_tools BOOLEAN NOT NULL DEFAULT 1"))
        msg_cols = {row[1] for row in conn.execute(text("PRAGMA table_info(messages)")).fetchall()}
        if msg_cols and "snapshot_sha" not in msg_cols:
            conn.execute(text("ALTER TABLE messages ADD COLUMN snapshot_sha TEXT"))
        if msg_cols and "tool_mode" not in msg_cols:
            conn.execute(text("ALTER TABLE messages ADD COLUMN tool_mode TEXT DEFAULT 'native'"))
        if msg_cols and "thinking" not in msg_cols:
            conn.execute(text("ALTER TABLE messages ADD COLUMN thinking TEXT"))
        if msg_cols and "thinking_ms" not in msg_cols:
            conn.execute(text("ALTER TABLE messages ADD COLUMN thinking_ms INTEGER"))
        chat_info = conn.execute(text("PRAGMA table_info(chats)")).fetchall()
        chat_cols = {row[1] for row in chat_info}
        if chat_cols and "compressed_backup" not in chat_cols:
            conn.execute(text("ALTER TABLE chats ADD COLUMN compressed_backup TEXT"))
        if chat_cols and "command_whitelist_json" not in chat_cols:
            conn.execute(text("ALTER TABLE chats ADD COLUMN command_whitelist_json TEXT"))
        proj_id_col = next((row for row in chat_info if row[1] == "project_id"), None)
        if proj_id_col and proj_id_col[3] == 1:
            conn.execute(
                text(
                    """
                    CREATE TABLE chats_new (
                        id INTEGER PRIMARY KEY,
                        project_id INTEGER REFERENCES projects(id),
                        title VARCHAR NOT NULL,
                        model VARCHAR,
                        compressed_backup TEXT,
                        command_whitelist_json TEXT,
                        created_at DATETIME NOT NULL,
                        updated_at DATETIME NOT NULL
                    )
                    """
                )
            )
            conn.execute(
                text(
                    "INSERT INTO chats_new (id, project_id, title, model, compressed_backup, command_whitelist_json, created_at, updated_at) "
                    "SELECT id, project_id, title, model, compressed_backup, NULL, created_at, updated_at FROM chats"
                )
            )
            conn.execute(text("DROP TABLE chats"))
            conn.execute(text("ALTER TABLE chats_new RENAME TO chats"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_chats_project_id ON chats (project_id)"))

    with Session(engine) as session:
        defaults = {
            "onboarding_completed": "false",
            "ollama_url": settings.default_ollama_url,
            "selected_model": "",
            "context_length": str(settings.default_context_length),
            "approval_mode": "auto",
            "smart_approval": "true",
            "command_timeout_seconds": str(settings.command_timeout_seconds),
            "theme": "dark",
            "font_size": "medium",
            "language": "ar",
            "smart_forge_enabled": "true",
            "command_whitelist_json": "[]",
            "hardware_profile_json": "",
            "last_hardware_check": "",
        }
        for key, value in defaults.items():
            if session.get(Setting, key) is None:
                session.add(Setting(key=key, value=value))

        if session.get(MascotState, 1) is None:
            session.add(MascotState(id=1))

        # Ensure at least one workspace project exists for immediate M0 usage
        existing_project = session.exec(select(Project)).first()
        if existing_project is None:
            proj_path = (default_project_path or Path.cwd()).resolve()
            session.add(
                Project(
                    name=proj_path.name or "Workspace",
                    path=str(proj_path),
                )
            )

        session.commit()


def get_session() -> Generator[Session, None, None]:
    engine = get_engine()
    with Session(engine) as session:
        yield session


def get_setting(session: Session, key: str, default: str = "") -> str:
    row = session.get(Setting, key)
    return row.value if row is not None else default


def set_setting(session: Session, key: str, value: str) -> None:
    row = session.get(Setting, key)
    if row is None:
        session.add(Setting(key=key, value=value))
    else:
        row.value = value
    session.commit()
