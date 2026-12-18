from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from fastapi import WebSocketDisconnect
from conftest import make_authed_client
from sqlmodel import Session

from app.db import get_engine, init_db
from app.main import app, emit_ws_json
from app.models import Chat


def test_emit_returns_false_on_disconnect_and_runtime_error() -> None:
    class FailingWebSocket:
        def __init__(self, exc: Exception) -> None:
            self.client_state = SimpleNamespace(name="CONNECTED")
            self.exc = exc

        async def send_json(self, _payload: dict[str, Any]) -> None:
            raise self.exc

    async def run() -> tuple[bool, bool, bool]:
        lock = asyncio.Lock()
        res_disconnect = await emit_ws_json(
            FailingWebSocket(WebSocketDisconnect()), lock, {"type": "ping"}  # type: ignore[arg-type]
        )
        res_runtime = await emit_ws_json(
            FailingWebSocket(RuntimeError("closed")), lock, {"type": "ping"}  # type: ignore[arg-type]
        )

        class OkWebSocket:
            client_state = SimpleNamespace(name="CONNECTED")

            async def send_json(self, _payload: dict[str, Any]) -> None:
                return None

        res_ok = await emit_ws_json(OkWebSocket(), lock, {"type": "ping"})  # type: ignore[arg-type]
        return res_disconnect, res_runtime, res_ok

    res_disconnect, res_runtime, res_ok = asyncio.run(run())
    assert res_disconnect is False
    assert res_runtime is False
    assert res_ok is True


def test_message_persisted_immediately_before_done_event(
    tmp_path: Path, monkeypatch: Any
) -> None:
    init_db(
        db_url=f"sqlite:///{(tmp_path / 'persist-before-done.db').as_posix()}",
        default_project_path=tmp_path,
    )
    with Session(get_engine()) as session:
        chat = Chat(project_id=None, title="immediate persist", model="qwen")
        session.add(chat)
        session.commit()
        session.refresh(chat)
        chat_id = chat.id

    class InstantClient:
        def __init__(self, host: str) -> None:
            self.host = host

        async def check_model_supports_tools(self, _model: str) -> bool:
            return True

        async def chat_stream(
            self,
            model: str,
            messages: list[dict[str, Any]],
            tools: list[dict[str, Any]] | None = None,
            context_length: int = 32768,
        ) -> AsyncIterator[dict[str, Any]]:
            yield {"message": {"content": "Immediate persisted reply."}}

        async def aclose(self) -> None:
            pass

    monkeypatch.setattr("app.main.OllamaClient", InstantClient)
    monkeypatch.setattr("app.main._OLLAMA_CLIENTS", {})

    with make_authed_client(app) as test_client:
        with test_client.websocket_connect("/ws") as websocket:
            websocket.send_json(
                {
                    "type": "send_message",
                    "chat_id": chat_id,
                    "general_chat": True,
                    "model": "qwen",
                    "text": "persist now",
                }
            )
            while websocket.receive_json().get("type") != "done":
                pass

        resp = test_client.get(f"/api/chats/{chat_id}/messages")
        assert resp.status_code == 200
        rows = resp.json()
        assert any(r["role"] == "assistant" and "Immediate persisted reply." in r["content"] for r in rows)


def test_get_api_projects_requires_session_token_for_localhost(tmp_path: Path) -> None:
    init_db(
        db_url=f"sqlite:///{(tmp_path / 'auth-get.db').as_posix()}",
        default_project_path=tmp_path,
    )
    from fastapi.testclient import TestClient
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        assert client.get("/api/health").status_code == 200
        boot = client.get("/api/bootstrap")
        assert boot.status_code == 200
        token = boot.json()["session_token"]

        unauth = client.get("/api/projects")
        assert unauth.status_code == 403

        authed = client.get("/api/projects", headers={"X-Forgegravity-Token": token})
        assert authed.status_code == 200


def test_validate_ollama_url_blocks_non_loopback_hosts(tmp_path: Path, monkeypatch: Any) -> None:
    init_db(
        db_url=f"sqlite:///{(tmp_path / 'validate-url.db').as_posix()}",
        default_project_path=tmp_path,
    )

    class OkClient:
        def __init__(self, host: str) -> None:
            self.host = host

        async def check_health(self) -> dict[str, Any]:
            return {"connected": True, "url": self.host, "version": "0.1", "models": []}

        async def list_models(self, include_show: bool = True) -> list[Any]:
            return []

        async def aclose(self) -> None:
            pass

    monkeypatch.setattr("app.routes.api.OllamaClient", OkClient)
    with make_authed_client(app) as client:
        assert client.get("/api/ollama/status?url=http://evil.com").status_code == 400
        assert client.get("/api/models?url=http://evil.com").status_code == 400
        assert client.post("/api/smart-route", json={"text": "hi", "url": "http://evil.com"}).status_code == 400
        assert client.get("/api/ollama/status?url=http://localhost:11434").status_code == 200
        assert client.get("/api/models?url=http://localhost:11434").status_code == 200
        assert client.post("/api/smart-route", json={"text": "hi", "url": "http://127.0.0.1:11434"}).status_code == 200


def test_ollama_client_singleton_lifecycle(tmp_path: Path) -> None:
    init_db(
        db_url=f"sqlite:///{(tmp_path / 'singleton.db').as_posix()}",
        default_project_path=tmp_path,
    )
    with make_authed_client(app):
        client = getattr(app.state, "ollama_client", None)
        assert client is not None
        assert client.host.startswith("http://")
    assert getattr(app.state, "ollama_client", None) is None


def test_delete_file_and_move_file_block_git_paths(tmp_path: Path) -> None:
    import pytest
    from app.agent.tools import delete_file, move_file
    from app.security import SecurityError

    git_dir = tmp_path / ".git"
    git_dir.mkdir()
    (git_dir / "config").write_text("[core]\n", encoding="utf-8")
    (git_dir / "HEAD").write_text("ref: refs/heads/main\n", encoding="utf-8")

    with pytest.raises(SecurityError):
        delete_file(tmp_path, ".git/config")
    with pytest.raises(SecurityError):
        move_file(tmp_path, ".git/HEAD", "x")
    with pytest.raises(SecurityError):
        move_file(tmp_path, "x", ".git/HEAD")

