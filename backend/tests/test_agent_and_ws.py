"""API, WebSocket echo, and ReAct loop tests for Forgegravity."""

from __future__ import annotations

from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import pytest
from conftest import make_authed_client as TestClient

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


def test_smart_routing(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from app.agent.loop import smart_route
    from app.hardware import HardwareProfile
    from app.ollama_client import OllamaClient
    from app.recommender import OllamaModelInfo

    monkeypatch.setenv("FORGEGRAVITY_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("FORGEGRAVITY_DEFAULT_PROJECT", str(tmp_path))
    init_db(db_url=f"sqlite:///{(tmp_path / 'test_smart.db').as_posix()}", default_project_path=tmp_path)

    fake_hw = HardwareProfile(
        os="windows",
        gpu_name="NVIDIA GeForce RTX 4070",
        gpu_vendor="nvidia",
        vram_total_gb=12.0,
        vram_free_gb=10.0,
        ram_total_gb=32.0,
        ram_free_gb=20.0,
        backend="cuda",
        detection_source="nvml",
    )
    monkeypatch.setattr("app.routes.api.detect_hardware", lambda ollama_url=None: fake_hw)

    models = [
        OllamaModelInfo(
            name="deepseek-coder:6.7b",
            size_bytes=int(3.6 * (1024**3)),
            parameter_size="7B",
            supports_tools=False,
        ),
        OllamaModelInfo(
            name="qwen2.5-coder:7b",
            size_bytes=int(4.4 * (1024**3)),
            parameter_size="7B",
            supports_tools=True,
        ),
        OllamaModelInfo(
            name="qwen2.5:1.5b",
            size_bytes=int(1.0 * (1024**3)),
            parameter_size="1.5B",
            supports_tools=True,
        ),
    ]

    coding_model, coding_reason = smart_route("fix bug in app.py", models)
    assert coding_model == "qwen2.5-coder:7b"
    assert coding_reason == "coding"

    general_model, general_reason = smart_route("لخص لي ما هو HTTP", models)
    assert general_model == "qwen2.5:1.5b"
    assert general_reason == "general"

    async def fake_list_models(self: OllamaClient, include_show: bool = True) -> list[OllamaModelInfo]:
        return models

    monkeypatch.setattr(OllamaClient, "list_models", fake_list_models)

    with TestClient(app) as client:
        res_code = client.post("/api/smart-route", json={"text": "refactor auth module"})
        assert res_code.status_code == 200
        assert res_code.json()["model"] == "qwen2.5-coder:7b"
        assert res_code.json()["reason"] == "coding"

        res_gen = client.post("/api/smart-route", json={"text": "explain this concept"})
        assert res_gen.status_code == 200
        assert res_gen.json()["model"] == "qwen2.5:1.5b"
        assert res_gen.json()["reason"] == "general"


def test_chat_reset_and_delete(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from sqlmodel import Session
    from app.db import get_engine
    from app.models import Message

    monkeypatch.setenv("FORGEGRAVITY_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("FORGEGRAVITY_DEFAULT_PROJECT", str(tmp_path))
    db_url = f"sqlite:///{(tmp_path / 'test_chat_reset.db').as_posix()}"
    init_db(db_url=db_url, default_project_path=tmp_path)

    with TestClient(app) as client:
        created = client.post(
            "/api/chats",
            json={"title": "Hello Forge", "model": "qwen2.5-coder:7b"},
        )
        assert created.status_code == 200
        chat_id = created.json()["id"]
        assert created.json()["model"] == "qwen2.5-coder:7b"

        with Session(get_engine()) as session:
            session.add(Message(chat_id=chat_id, role="user", content="list files"))
            session.add(Message(chat_id=chat_id, role="assistant", content="done"))
            session.commit()

        assert len(client.get(f"/api/chats/{chat_id}/messages").json()) == 2

        reset_resp = client.post(f"/api/chats/{chat_id}/reset")
        assert reset_resp.status_code == 200
        assert reset_resp.json()["ok"] is True
        assert client.get(f"/api/chats/{chat_id}/messages").json() == []

        patch_resp = client.patch(f"/api/chats/{chat_id}", json={"model": "qwen3:8b"})
        assert patch_resp.status_code == 200
        assert patch_resp.json()["model"] == "qwen3:8b"

        del_resp = client.delete(f"/api/chats/{chat_id}")
        assert del_resp.status_code == 200
        assert all(c["id"] != chat_id for c in client.get("/api/chats").json())


class FallbackJsonOllamaClient:
    """Fake Ollama client simulating a model that emits raw JSON tool call in content."""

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
            yield {"message": {"content": '{"name": "list_dir", '}}
            yield {"message": {"content": '"arguments": {"path": "app"}}'}}
        else:
            yield {"message": {"content": "Directory app contains main.py."}}


@pytest.mark.asyncio
async def test_react_loop_handles_fallback_json_tool_call(tmp_path: Path) -> None:
    app_dir = tmp_path / "app"
    app_dir.mkdir()
    (app_dir / "main.py").write_text("print('ok')\n", encoding="utf-8")

    events: list[dict[str, Any]] = []

    async def emit(event: dict[str, Any]) -> None:
        events.append(event)

    generated = await run_react_loop(
        chat_id=2,
        user_text="list files in app",
        project_root=tmp_path,
        model="qwen2.5-coder:7b",
        context_length=32768,
        ollama_client=FallbackJsonOllamaClient(),  # type: ignore[arg-type]
        history=[],
        emit=emit,
    )

    tokens_text = "".join(e["delta"] for e in events if e["type"] == "token")
    assert '{"name":' not in tokens_text
    assert "Directory app contains main.py." in tokens_text
    tool_result = next(e for e in events if e["type"] == "tool_result")
    assert "main.py" in tool_result["result"]
    assert len(generated) == 3
