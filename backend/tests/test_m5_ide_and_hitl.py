"""M5 HITL command whitelisting, rejection feedback, terminal output, and IDE file viewer tests."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

from conftest import make_authed_client as TestClient

from app.agent.loop import run_react_loop
from app.agent.prompts import SYSTEM_PROMPT
from app.db import init_db
from app.main import app


class _RunTwiceWithStepBetweenOllama:
    def __init__(self, cmd: str = "echo hello") -> None:
        self.cmd = cmd
        self.calls: list[list[dict[str, Any]]] = []

    async def chat_stream(
        self,
        model: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        context_length: int = 32768,
    ) -> AsyncIterator[dict[str, Any]]:
        self.calls.append([dict(m) for m in messages])
        turn = len(self.calls)
        if turn in (1, 3):
            yield {
                "message": {
                    "content": "",
                    "tool_calls": [
                        {
                            "function": {
                                "name": "run_command",
                                "arguments": {"cmd": self.cmd, "cwd": "."},
                            }
                        }
                    ],
                }
            }
        elif turn == 2:
            yield {
                "message": {
                    "content": "",
                    "tool_calls": [
                        {
                            "function": {
                                "name": "list_dir",
                                "arguments": {"path": "."},
                            }
                        }
                    ],
                }
            }
        else:
            yield {"message": {"content": "Finished."}}


def test_hitl_conversation_whitelist_skips_second_prompt(tmp_path: Path) -> None:
    events: list[dict[str, Any]] = []
    approval_requests: list[dict[str, Any]] = []
    added_scopes: list[tuple[str, str]] = []
    client = _RunTwiceWithStepBetweenOllama("echo hitl-ok")

    async def _emit(ev: dict[str, Any]) -> None:
        events.append(ev)

    async def _approve(req: dict[str, Any]) -> dict[str, Any]:
        approval_requests.append(req)
        return {"decision": "apply", "scope": "conversation", "reason": ""}

    async def _on_wl(cmd: str, scope: str) -> None:
        added_scopes.append((cmd, scope))

    asyncio.run(
        run_react_loop(
            chat_id=501,
            user_text="Run echo twice",
            project_root=tmp_path,
            model="qwen2.5-coder:7b",
            context_length=32768,
            ollama_client=client,  # type: ignore[arg-type]
            history=[],
            emit=_emit,
            approval_mode="ask",
            smart_approval=False,
            request_approval=_approve,
            on_command_whitelist_add=_on_wl,
        )
    )

    assert len(approval_requests) == 1
    assert added_scopes == [("echo hitl-ok", "conversation")]
    statuses = [ev.get("status") for ev in events if ev.get("type") == "agent_status"]
    assert "thinking" in statuses
    assert "waiting_permission" in statuses
    assert "running_command" in statuses
    assert statuses[-1] == "idle"
    term_events = [ev for ev in events if ev.get("type") == "terminal_output"]
    assert len(term_events) == 2
    assert "hitl-ok" in term_events[0]["stdout"]


def test_hitl_rejection_reason_passed_to_model(tmp_path: Path) -> None:
    events: list[dict[str, Any]] = []
    client = _RunTwiceWithStepBetweenOllama("npm test")

    async def _emit(ev: dict[str, Any]) -> None:
        events.append(ev)

    async def _reject_with_reason(_req: dict[str, Any]) -> dict[str, Any]:
        return {
            "decision": "reject",
            "reason": "Use pytest -v instead of npm test",
        }

    asyncio.run(
        run_react_loop(
            chat_id=502,
            user_text="Run the test suite",
            project_root=tmp_path,
            model="qwen2.5-coder:7b",
            context_length=32768,
            ollama_client=client,  # type: ignore[arg-type]
            history=[],
            emit=_emit,
            approval_mode="ask",
            smart_approval=False,
            request_approval=_reject_with_reason,
        )
    )

    turn2_messages = client.calls[1]
    assert any("Use pytest -v instead of npm test" in str(m.get("content", "")) for m in turn2_messages)


def test_ws_global_whitelist_persists_across_chats(tmp_path: Path, monkeypatch: Any) -> None:
    db_file = tmp_path / "m5_wl.db"
    init_db(db_url=f"sqlite:///{db_file}", default_project_path=tmp_path)
    test_client = TestClient(app)

    test_client.post("/api/settings", json={"selected_model": "qwen2.5-coder:7b"})
    test_client.patch("/api/settings", json={"approval_mode": "ask", "smart_approval": False})

    # Turn 1 in Chat A: approve with scope="global"
    fake_client_1 = _RunTwiceWithStepBetweenOllama("echo global-wl")

    def _make_client(*_args: Any, **_kwargs: Any):
        return fake_client_1

    monkeypatch.setattr("app.main.OllamaClient", _make_client)

    with test_client.websocket_connect("/ws") as ws:
        ws.send_json(
            {
                "type": "send_message",
                "chat_id": 0,
                "model": "qwen2.5-coder:7b",
                "text": "Run echo global",
            }
        )
        req_id = ""
        for _ in range(15):
            frame = ws.receive_json()
            if frame.get("type") == "approval_request":
                req_id = frame["request_id"]
                ws.send_json(
                    {
                        "type": "approve",
                        "request_id": req_id,
                        "decision": "apply",
                        "scope": "global",
                    }
                )
            elif frame.get("type") == "done":
                break
        assert req_id

    settings_res = test_client.get("/api/settings").json()
    assert "echo global-wl" in settings_res["command_whitelist"]

    # Turn 1 in brand-new Chat B: should NOT emit approval_request
    fake_client_2 = _RunTwiceWithStepBetweenOllama("echo global-wl")
    monkeypatch.setattr("app.main.OllamaClient", lambda *_a, **_kw: fake_client_2)

    saw_approval = False
    with test_client.websocket_connect("/ws") as ws:
        ws.send_json(
            {
                "type": "send_message",
                "chat_id": 0,
                "model": "qwen2.5-coder:7b",
                "text": "Run echo global again",
            }
        )
        for _ in range(15):
            frame = ws.receive_json()
            if frame.get("type") == "approval_request":
                saw_approval = True
            if frame.get("type") == "done":
                break
    assert not saw_approval


def test_project_file_viewer_endpoint_and_ide_prompt(tmp_path: Path) -> None:
    db_file = tmp_path / "m5_files.db"
    (tmp_path / "app.py").write_bytes(b"print('ide')\n")
    init_db(db_url=f"sqlite:///{db_file}", default_project_path=tmp_path)
    test_client = TestClient(app)

    projects = test_client.get("/api/projects").json()
    pid = projects[0]["id"]

    res = test_client.get(f"/api/projects/{pid}/file", params={"path": "app.py"})
    assert res.status_code == 200
    body = res.json()
    assert body["content"] == "print('ide')\n"
    assert body["language"] == "python"

    bad = test_client.get(f"/api/projects/{pid}/file", params={"path": "../outside.txt"})
    assert bad.status_code == 400
    assert "INTEGRATED LOCAL IDE" in SYSTEM_PROMPT
