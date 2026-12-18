"""M3.5 UX, smart approval, create_file/write_file, smart routing, and cancellation tests."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import pytest
from conftest import make_authed_client as TestClient

from app.agent.git_snapshots import init_git_repo
from app.agent.loop import (
    count_diff_changed_lines,
    run_react_loop,
    should_request_approval,
    smart_route,
)
from app.agent.tools import ToolExecutionError, create_file, write_file
from app.main import app
from app.ollama_client import OllamaClient
from app.recommender import OllamaModelInfo


def test_create_file_tool(tmp_path: Path) -> None:
    created = create_file(tmp_path, "src/hello.py", "print('hello m3.5')\n")
    assert created["path"] == "src/hello.py"
    assert created["created"] is True
    assert (tmp_path / "src/hello.py").read_text(encoding="utf-8") == "print('hello m3.5')\n"

    # Creating an already-existing file via create_file must fail cleanly
    with pytest.raises(ToolExecutionError, match="already exists"):
        create_file(tmp_path, "src/hello.py", "overwrite attempt\n")

    # write_file creates/overwrites cleanly
    written = write_file(tmp_path, "src/hello.py", "print('updated')\n")
    assert written["path"] == "src/hello.py"
    assert (tmp_path / "src/hello.py").read_text(encoding="utf-8") == "print('updated')\n"


class _SmallEditFakeOllama:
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
                        {
                            "function": {
                                "name": "edit_file",
                                "arguments": {
                                    "path": "app.py",
                                    "old_text": "x = 1",
                                    "new_text": "x = 2",
                                },
                            }
                        }
                    ],
                }
            }
        else:
            yield {"message": {"content": "Applied small edit automatically."}}


def test_smart_approval_ask_mode_always_requests(tmp_path: Path) -> None:
    assert count_diff_changed_lines("--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n") == 2
    assert should_request_approval("edit_file", "ask", smart_approval=True, diff_lines=4) is True
    assert should_request_approval("edit_file", "auto", smart_approval=True, diff_lines=29) is False
    assert should_request_approval("edit_file", "ask", smart_approval=False, diff_lines=2) is True

    # End-to-end loop check: ask mode always triggers request_approval even for small diffs
    (tmp_path / "app.py").write_text("x = 1\n", encoding="utf-8")
    init_git_repo(tmp_path)

    events: list[dict[str, Any]] = []
    approvals_requested: list[dict[str, Any]] = []

    async def _emit(ev: dict[str, Any]) -> None:
        events.append(ev)

    async def _approval(_payload: dict[str, Any]) -> dict[str, Any]:
        approvals_requested.append(_payload)
        return {"decision": "apply"}

    asyncio.run(
        run_react_loop(
            chat_id=1,
            user_text="Change x to 2",
            project_root=tmp_path,
            model="qwen2.5-coder:7b",
            context_length=32768,
            ollama_client=_SmallEditFakeOllama(),  # type: ignore[arg-type]
            history=[],
            emit=_emit,
            approval_mode="ask",
            smart_approval=True,
            request_approval=_approval,
        )
    )

    assert len(approvals_requested) == 1
    assert (tmp_path / "app.py").read_text(encoding="utf-8") == "x = 2\n"


class _SafeCommandFakeOllama:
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
                        {
                            "function": {
                                "name": "run_command",
                                "arguments": {"cmd": "echo m35_safe_ok", "cwd": "."},
                            }
                        }
                    ],
                }
            }
        else:
            yield {"message": {"content": "Command executed cleanly."}}


@pytest.mark.parametrize(
    ("tool", "mode", "smart", "diff_lines", "cmd", "expected"),
    [
        ("edit_file", "ask", True, 2, "", True),
        ("edit_file", "ask", False, 2, "", True),
        ("edit_file", "auto", True, 2, "", False),
        ("edit_file", "auto", False, 2, "", False),
        ("edit_file", "yolo", True, 2, "", False),
        ("edit_file", "yolo", False, 2, "", False),
        ("run_command", "auto", False, 0, "ls", True),
        ("run_command", "auto", True, 0, "ls", False),
    ],
)
def test_approval_mode_matrix(
    tool: str, mode: str, smart: bool, diff_lines: int, cmd: str, expected: bool
) -> None:
    assert (
        should_request_approval(
            tool, mode, smart_approval=smart, diff_lines=diff_lines, cmd=cmd
        )
        is expected
    )


def test_smart_approval_skips_safe_command(tmp_path: Path) -> None:
    assert should_request_approval("run_command", "ask", smart_approval=True, cmd="pytest -q") is True
    assert should_request_approval("run_command", "auto", smart_approval=True, cmd="git status") is False
    assert should_request_approval("run_command", "ask", smart_approval=True, cmd="ls") is True
    assert should_request_approval("run_command", "auto", smart_approval=False, cmd="ls") is True

    events: list[dict[str, Any]] = []
    approvals_requested: list[dict[str, Any]] = []

    async def _emit(ev: dict[str, Any]) -> None:
        events.append(ev)

    async def _approval(payload: dict[str, Any]) -> dict[str, Any]:
        approvals_requested.append(payload)
        return {"decision": "apply"}

    asyncio.run(
        run_react_loop(
            chat_id=2,
            user_text="Run safe echo command",
            project_root=tmp_path,
            model="qwen2.5-coder:7b",
            context_length=32768,
            ollama_client=_SafeCommandFakeOllama(),  # type: ignore[arg-type]
            history=[],
            emit=_emit,
            approval_mode="auto",
            smart_approval=True,
            request_approval=_approval,
        )
    )

    assert approvals_requested == []
    assert any(
        ev.get("type") == "tool_result" and "m35_safe_ok" in str(ev.get("result", ""))
        for ev in events
    )


def test_smart_approval_asks_for_dangerous() -> None:
    assert should_request_approval("run_command", "auto", smart_approval=True, cmd="rm -rf tmp") is True
    assert should_request_approval("run_command", "auto", smart_approval=True, cmd="git reset --hard HEAD") is True
    assert should_request_approval("run_command", "auto", smart_approval=True, cmd="git push origin main --force") is True
    assert should_request_approval("run_command", "auto", smart_approval=True, cmd="ls && rm file.txt") is True
    assert should_request_approval("edit_file", "auto", smart_approval=True, diff_lines=30) is True
    assert should_request_approval("create_file", "auto", smart_approval=True) is True
    assert should_request_approval("write_file", "auto", smart_approval=True) is True


def test_smart_route_returns_reason(monkeypatch: pytest.MonkeyPatch) -> None:
    models = [
        OllamaModelInfo(
            name="llama3.1:8b",
            parameter_size="8B",
            size_bytes=4_900_000_000,
            supports_tools=True,
        ),
        OllamaModelInfo(
            name="qwen2.5-coder:7b",
            parameter_size="7B",
            size_bytes=4_500_000_000,
            supports_tools=True,
        ),
    ]
    res = smart_route("Fix the failing python function in main.py", models)
    assert isinstance(res, dict)
    assert res["model"] == "qwen2.5-coder:7b"
    assert res["reason"] == "coding"
    assert res["tool_mode"] == "native"

    # Tuple unpacking remains backwards-compatible
    chosen_model, chosen_reason = smart_route("Fix the bug", models)
    assert chosen_model == "qwen2.5-coder:7b"
    assert chosen_reason == "coding"

    # API route also returns reason & model
    async def _fake_list_models(_self: OllamaClient, include_show: bool = True) -> list[OllamaModelInfo]:
        return models

    monkeypatch.setattr(OllamaClient, "list_models", _fake_list_models)
    client = TestClient(app)
    resp = client.post("/api/smart-route", json={"text": "Write unit tests for tools.py"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["model"] == "qwen2.5-coder:7b"
    assert body["reason"] == "coding"


class _CancellingFakeOllama:
    def __init__(self, cancel_event: asyncio.Event) -> None:
        self.cancel_event = cancel_event
        self.calls = 0

    async def chat_stream(
        self,
        model: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        context_length: int = 32768,
    ) -> AsyncIterator[dict[str, Any]]:
        self.calls += 1
        yield {"message": {"content": "Partial "}}
        self.cancel_event.set()
        yield {"message": {"content": "Should not continue"}}


def test_cancel_stops_loop(tmp_path: Path) -> None:
    cancel_event = asyncio.Event()
    events: list[dict[str, Any]] = []
    client = _CancellingFakeOllama(cancel_event)

    async def _emit(ev: dict[str, Any]) -> None:
        events.append(ev)

    asyncio.run(
        run_react_loop(
            chat_id=9,
            user_text="Long task",
            project_root=tmp_path,
            model="qwen2.5-coder:7b",
            context_length=32768,
            ollama_client=client,  # type: ignore[arg-type]
            history=[],
            emit=_emit,
            cancel_event=cancel_event,
        )
    )

    assert client.calls == 1
    assert any(ev.get("type") == "done" and ev.get("cancelled") is True for ev in events)
