"""M3.9b file attachments tests (context injection, 100 KB cap, WebSocket handling)."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

from conftest import make_authed_client as TestClient
from sqlmodel import Session, select

from app.agent.loop import run_react_loop
from app.config import settings
from app.db import get_engine, init_db
from app.main import app
from app.models import Message


class _AttachmentFakeOllama:
    def __init__(self) -> None:
        self.calls: list[list[dict[str, Any]]] = []

    async def chat_stream(
        self,
        model: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        context_length: int = 32768,
    ) -> AsyncIterator[dict[str, Any]]:
        self.calls.append([dict(m) for m in messages])
        yield {"message": {"content": "Reviewed your attached file."}}


def test_attachments_injected_and_capped_in_react_loop(tmp_path: Path) -> None:
    client = _AttachmentFakeOllama()
    events: list[dict[str, Any]] = []
    oversized = "X" * (settings.max_file_bytes + 5000)

    async def _emit(ev: dict[str, Any]) -> None:
        events.append(ev)

    asyncio.run(
        run_react_loop(
            chat_id=401,
            user_text="Summarize the logs",
            project_root=tmp_path,
            model="qwen2.5-coder:7b",
            context_length=32768,
            ollama_client=client,  # type: ignore[arg-type]
            history=[],
            emit=_emit,
            attachments=[
                {"name": "notes.txt", "content": "hello world"},
                {"name": "big.log", "content": oversized},
            ],
            enable_tools=False,
        )
    )

    system_msg = client.calls[0][0]["content"]
    assert "### Attached file: notes.txt" in system_msg
    assert "hello world" in system_msg
    assert "### Attached file: big.log [truncated to 100 KB]" in system_msg
    assert oversized not in system_msg
    assert any(ev.get("type") == "done" for ev in events)


def test_ws_send_message_forwards_attachments(tmp_path: Path, monkeypatch: Any) -> None:
    db_file = tmp_path / "ws_att.db"
    init_db(db_url=f"sqlite:///{db_file}", default_project_path=tmp_path)

    captured: dict[str, Any] = {}

    async def _fake_loop(**kwargs: Any) -> list[dict[str, Any]]:
        captured["user_text"] = kwargs["user_text"]
        captured["attachments"] = kwargs["attachments"]
        await kwargs["emit"]({"type": "done", "chat_id": kwargs["chat_id"], "tool_mode": "general"})
        return [{"role": "assistant", "content": "OK"}]

    monkeypatch.setattr("app.main.run_react_loop", _fake_loop)

    test_client = TestClient(app)
    test_client.post("/api/settings", json={"selected_model": "qwen2.5-coder:7b"})

    with test_client.websocket_connect("/ws") as ws:
        ws.send_json(
            {
                "type": "send_message",
                "chat_id": 0,
                "general_chat": True,
                "model": "qwen2.5-coder:7b",
                "text": "",
                "attachments": [
                    {"name": "dir/snippet.py", "content": "print(42)", "size": 9},
                ],
            }
        )
        frames = [ws.receive_json(), ws.receive_json()]

    assert any(f.get("type") == "done" for f in frames)
    assert captured["attachments"] == [{"name": "snippet.py", "content": "print(42)", "size": 9}]
    assert "snippet.py" in captured["user_text"]


def test_ws_cancel_before_chat_meta_uses_current_connection_chat(
    tmp_path: Path, monkeypatch: Any
) -> None:
    db_file = tmp_path / "ws_cancel.db"
    init_db(db_url=f"sqlite:///{db_file}", default_project_path=tmp_path)

    async def _supports_tools(self: Any, model: str) -> bool:
        return True

    async def _wait_until_cancelled(**kwargs: Any) -> list[dict[str, Any]]:
        await asyncio.Event().wait()
        return []

    monkeypatch.setattr("app.main.OllamaClient.check_model_supports_tools", _supports_tools)
    monkeypatch.setattr("app.main.run_react_loop", _wait_until_cancelled)

    test_client = TestClient(app)
    test_client.post("/api/settings", json={"selected_model": "qwen2.5-coder:7b"})

    with test_client.websocket_connect("/ws") as ws:
        ws.send_json(
            {
                "type": "send_message",
                "chat_id": 0,
                "general_chat": True,
                "model": "qwen2.5-coder:7b",
                "text": "wait until cancelled",
            }
        )
        while ws.receive_json().get("type") != "chat_meta":
            pass

        ws.send_json({"type": "cancel", "chat_id": 0})
        frames = []
        while not any(frame.get("type") == "done" for frame in frames):
            frames.append(ws.receive_json())

    assert any(frame.get("type") == "done" for frame in frames)


def test_ws_retry_reuses_failed_user_message_and_forwards_attachments(
    tmp_path: Path, monkeypatch: Any
) -> None:
    db_file = tmp_path / "ws_retry.db"
    init_db(db_url=f"sqlite:///{db_file}", default_project_path=tmp_path)

    calls: list[dict[str, Any]] = []

    async def _check_model_supports_tools(self: Any, model: str) -> bool:
        return False

    async def _fake_loop(**kwargs: Any) -> list[dict[str, Any]]:
        calls.append(kwargs)
        raise RuntimeError("temporary model failure")

    monkeypatch.setattr("app.main.OllamaClient.check_model_supports_tools", _check_model_supports_tools)
    monkeypatch.setattr("app.main.run_react_loop", _fake_loop)

    test_client = TestClient(app)
    payload = {
        "type": "send_message",
        "chat_id": 0,
        "general_chat": True,
        "model": "qwen2.5-coder:7b",
        "text": "Review this file",
        "attachments": [{"name": "notes.txt", "content": "retry payload", "size": 13}],
    }

    with test_client.websocket_connect("/ws") as ws:
        ws.send_json(payload)
        first_frames = []
        while not any(frame.get("type") == "done" for frame in first_frames):
            frame = ws.receive_json()
            first_frames.append(frame)
        chat_id = next(frame["chat_id"] for frame in first_frames if frame.get("type") == "chat_meta")

        ws.send_json({**payload, "chat_id": chat_id, "retry": True})
        retry_frames = []
        while not any(frame.get("type") == "done" for frame in retry_frames):
            frame = ws.receive_json()
            retry_frames.append(frame)

    assert any(frame.get("type") == "error" for frame in first_frames)
    assert any(frame.get("type") == "error" for frame in retry_frames)
    assert calls[1]["history"] == []
    assert calls[1]["user_text"] == "Review this file"
    assert calls[1]["attachments"][0]["content"] == "retry payload"
    with Session(get_engine()) as session:
        user_messages = session.exec(
            select(Message).where(Message.chat_id == chat_id, Message.role == "user")
        ).all()
    assert len(user_messages) == 1
