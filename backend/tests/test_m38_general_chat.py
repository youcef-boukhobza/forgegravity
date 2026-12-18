"""M3.8 General Chat mode tests (no project, no tools)."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

from conftest import make_authed_client as TestClient

from app.agent.loop import run_react_loop
from app.db import init_db
from app.main import app


class _GeneralChatFakeOllama:
    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []

    async def chat_stream(
        self,
        model: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        context_length: int = 32768,
    ) -> AsyncIterator[dict[str, Any]]:
        self.calls.append({"model": model, "tools": tools, "system": messages[0]["content"]})
        yield {"message": {"content": "Python decorators wrap functions cleanly."}}


def test_general_chat_mode_sends_no_tools(tmp_path: Path) -> None:
    events: list[dict[str, Any]] = []
    client = _GeneralChatFakeOllama()

    async def _emit(ev: dict[str, Any]) -> None:
        events.append(ev)

    asyncio.run(
        run_react_loop(
            chat_id=101,
            user_text="Explain Python decorators",
            project_root=tmp_path,
            model="qwen2.5-coder:7b",
            context_length=32768,
            ollama_client=client,  # type: ignore[arg-type]
            history=[],
            emit=_emit,
            enable_tools=False,
        )
    )

    assert len(client.calls) == 1
    assert client.calls[0]["tools"] is None
    assert "General Chat mode" in client.calls[0]["system"]
    assert any(ev.get("type") == "done" and ev.get("tool_mode") == "general" for ev in events)


def test_create_and_list_general_chats(tmp_path: Path) -> None:
    db_file = tmp_path / "general_chat.db"
    init_db(db_url=f"sqlite:///{db_file}", default_project_path=tmp_path)
    client = TestClient(app)

    proj_chat = client.post("/api/chats", json={"title": "Project Chat"}).json()
    assert proj_chat["project_id"] is not None

    gen_chat = client.post(
        "/api/chats",
        json={"general_chat": True, "title": "General Question"},
    ).json()
    assert gen_chat["project_id"] is None

    general_list = client.get("/api/chats", params={"general_only": "true"}).json()
    assert any(c["id"] == gen_chat["id"] for c in general_list)
    assert all(c["project_id"] is None for c in general_list)
