"""API, WebSocket echo, and ReAct loop tests for Forgegravity."""

from __future__ import annotations

from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.agent.loop import run_react_loop
from app.db import init_db
from app.main import app


class FakeOllamaClient:
    """Fake Ollama client simulating a tool_call iteration followed by final answer."""

    def __init__(self) -> None:
        self.turn = 0

    async def chat_stream(
        self,
        model: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        context_length: int = 32768,
    ) -> AsyncIterator[dict[str, Any]]:
        self.turn += 1
        if self.turn == 1:
            yield {
                "message": {
                    "content": "",
                    "tool_calls": [
                        {"function": {"name": "list_dir", "arguments": {"path": "src"}}}
                    ],
                }
            }
        else:
            yield {"message": {"content": "Found "}}
            yield {"message": {"content": "index.ts in src."}}


def test_websocket_echo_and_health(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("FORGEGRAVITY_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("FORGEGRAVITY_DEFAULT_PROJECT", str(tmp_path))
    init_db(db_url=f"sqlite:///{(tmp_path / 'test.db').as_posix()}", default_project_path=tmp_path)

    with TestClient(app) as client:
        res = client.get("/api/health")
        assert res.status_code == 200
        assert res.json()["status"] == "ok"

        with client.websocket_connect("/ws") as ws:
            ws.send_json({"type": "echo", "payload": "forge-ready"})
            reply = ws.receive_json()
            assert reply == {"type": "echo", "payload": "forge-ready"}


@pytest.mark.asyncio
async def test_react_loop_runs_list_dir(tmp_path: Path) -> None:
    src = tmp_path / "src"
    src.mkdir()
    (src / "index.ts").write_text("console.log('ok');\n", encoding="utf-8")

    events: list[dict[str, Any]] = []

    async def emit(event: dict[str, Any]) -> None:
        events.append(event)

    generated = await run_react_loop(
        chat_id=1,
        user_text="list files in src",
        project_root=tmp_path,
        model="qwen2.5-coder:7b",
        context_length=32768,
        ollama_client=FakeOllamaClient(),  # type: ignore[arg-type]
        history=[],
        emit=emit,
    )

    event_types = [e["type"] for e in events]
    assert "tool_call" in event_types
    assert "tool_result" in event_types
    assert "token" in event_types
    assert event_types[-1] == "done"

    tool_result_event = next(e for e in events if e["type"] == "tool_result")
    assert "index.ts" in tool_result_event["result"]
    assert tool_result_event["error"] is None
    assert len(generated) == 3  # assistant tool_call, tool result, final assistant
