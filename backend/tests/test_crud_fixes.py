"""Regression tests for CRUD task fixes: create_directory, npm builtins, approval ordering, and clear parent-file errors."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import pytest

from app.agent.loop import run_react_loop, should_request_approval
from app.agent.prompts import AGENT_TOOL_SCHEMAS, FALLBACK_TOOL_SYSTEM_PROMPT, SYSTEM_PROMPT
from app.agent.tools import (
    ToolExecutionError,
    create_directory,
    create_file,
    edit_file,
    write_file,
)
from app.security import SecurityError, is_safe_command, validate_command


class _ScriptedOllama:
    def __init__(self, responses: list[list[dict[str, Any]]]) -> None:
        self.responses = responses
        self.idx = 0

    async def chat_stream(
        self,
        model: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        context_length: int = 32768,
    ) -> AsyncIterator[dict[str, Any]]:
        chunks = self.responses[min(self.idx, len(self.responses) - 1)]
        self.idx += 1
        for chunk in chunks:
            yield chunk


def _tc(name: str, args: dict[str, Any]) -> dict[str, Any]:
    return {
        "message": {
            "content": "",
            "tool_calls": [{"function": {"name": name, "arguments": args}}],
        }
    }


def test_create_directory_tool_works(tmp_path: Path) -> None:
    # Nested creation
    res = create_directory(tmp_path, "fysel/backend")
    assert res == {"ok": True, "path": "fysel/backend"}
    assert (tmp_path / "fysel" / "backend").is_dir()

    # Idempotent when directory already exists
    res_again = create_directory(tmp_path, "fysel/backend")
    assert res_again == {"ok": True, "path": "fysel/backend"}

    # Fails cleanly when target exists as a file
    file_path = tmp_path / "blocker"
    file_path.write_text("", encoding="utf-8")
    res_file = create_directory(tmp_path, "blocker")
    assert res_file["ok"] is False
    assert "exists as a file, not a directory" in res_file["error"]

    # Fails cleanly when parent exists as a file
    res_parent = create_directory(tmp_path, "blocker/child")
    assert res_parent["ok"] is False
    assert "exists as a FILE (not a directory)" in res_parent["error"]

    # Schema and prompts include create_directory
    names = {s["function"]["name"] for s in AGENT_TOOL_SCHEMAS}
    assert "create_directory" in names
    assert "create_directory" in SYSTEM_PROMPT
    assert "create_directory" in FALLBACK_TOOL_SYSTEM_PROMPT

    # Dispatch through run_react_loop
    events: list[dict[str, Any]] = []

    async def emit(ev: dict[str, Any]) -> None:
        events.append(ev)

    client = _ScriptedOllama([
        [_tc("create_directory", {"path": "api/routes"})],
        [{"message": {"content": "Created directory."}}],
    ])
    asyncio.run(
        run_react_loop(
            chat_id=101,
            user_text="create api/routes folder",
            project_root=tmp_path,
            model="qwen2.5-coder:7b",
            context_length=4096,
            ollama_client=client,  # type: ignore[arg-type]
            history=[],
            emit=emit,
            approval_mode="ask",
        )
    )
    assert (tmp_path / "api" / "routes").is_dir()
    tool_result = next(e for e in events if e.get("type") == "tool_result")
    assert tool_result["error"] is None
    assert '"ok": true' in tool_result["result"]


@pytest.mark.parametrize(
    "cmd",
    [
        "npm init -y",
        "npm.cmd init -y",
        "npm install express",
        "npm i cors",
        "npm create vite@latest web",
        "npm add zod",
        "npm uninstall express",
        "npm remove lodash",
        "npm update",
        "npm outdated",
        "npm list",
        "npm ls",
        "npm info express",
        "npm view express",
        "npm audit",
        "npm r build",
        "npx create-vite@latest app",
    ],
)
def test_npm_builtins_allowed_by_validate_command(cmd: str) -> None:
    validate_command(cmd)
    # Must still require approval (never auto-safe)
    assert is_safe_command(cmd) is False


@pytest.mark.parametrize(
    "cmd",
    [
        "npm run init",
        "npm run evil",
        "npm r evil",
        "npm run *",
        "npm *",
        "npm init -y && rm -rf /",
        "npm install ../../evil",
        "npm unknownsub",
    ],
)
def test_npm_unsafe_commands_still_blocked(cmd: str) -> None:
    with pytest.raises(SecurityError):
        validate_command(cmd)


def test_npm_init_requests_approval_in_ask_mode(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    assert should_request_approval("run_command", "ask", smart_approval=True, cmd="npm init -y") is True
    assert should_request_approval("run_command", "auto", smart_approval=True, cmd="npm init -y") is True

    executed: list[str] = []
    approval_requests: list[dict[str, Any]] = []
    events: list[dict[str, Any]] = []

    def fake_run_command(_root: Path, cmd: str, *_args: Any) -> dict[str, Any]:
        executed.append(cmd)
        return {"command": cmd, "cwd": ".", "returncode": 0, "stdout": "ok", "stderr": ""}

    monkeypatch.setattr("app.agent.loop.run_command", fake_run_command)

    async def emit(ev: dict[str, Any]) -> None:
        events.append(ev)

    async def deny(req: dict[str, Any]) -> dict[str, Any]:
        approval_requests.append(req)
        return {"decision": "reject"}

    client = _ScriptedOllama([
        [_tc("run_command", {"cmd": "npm init -y", "cwd": "."})],
        [{"message": {"content": "Denied."}}],
    ])
    asyncio.run(
        run_react_loop(
            chat_id=102,
            user_text="init node project",
            project_root=tmp_path,
            model="qwen2.5-coder:7b",
            context_length=4096,
            ollama_client=client,  # type: ignore[arg-type]
            history=[],
            emit=emit,
            approval_mode="ask",
            smart_approval=True,
            request_approval=deny,
        )
    )
    assert len(approval_requests) == 1
    assert approval_requests[0]["cmd"] == "npm init -y"
    assert executed == []
    tool_result = next(e for e in events if e.get("type") == "tool_result")
    assert "rejected" in str(tool_result["error"]).lower()


def test_npm_init_runs_after_approval(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    executed: list[str] = []
    approval_requests: list[dict[str, Any]] = []
    events: list[dict[str, Any]] = []

    def fake_run_command(_root: Path, cmd: str, *_args: Any) -> dict[str, Any]:
        executed.append(cmd)
        return {"command": cmd, "cwd": ".", "returncode": 0, "stdout": "Wrote package.json", "stderr": ""}

    monkeypatch.setattr("app.agent.loop.run_command", fake_run_command)

    async def emit(ev: dict[str, Any]) -> None:
        events.append(ev)

    async def approve(req: dict[str, Any]) -> dict[str, Any]:
        approval_requests.append(req)
        return {"decision": "apply"}

    client = _ScriptedOllama([
        [_tc("run_command", {"cmd": "npm init -y", "cwd": "."})],
        [{"message": {"content": "Initialized."}}],
    ])
    asyncio.run(
        run_react_loop(
            chat_id=103,
            user_text="init node project",
            project_root=tmp_path,
            model="qwen2.5-coder:7b",
            context_length=4096,
            ollama_client=client,  # type: ignore[arg-type]
            history=[],
            emit=emit,
            approval_mode="ask",
            smart_approval=True,
            request_approval=approve,
        )
    )
    assert len(approval_requests) == 1
    assert executed == ["npm init -y"]
    tool_result = next(e for e in events if e.get("type") == "tool_result")
    assert tool_result["error"] is None
    assert "Wrote package.json" in str(tool_result["result"])


def test_npm_install_requests_approval(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    assert should_request_approval("run_command", "ask", smart_approval=True, cmd="npm install express") is True
    assert should_request_approval("run_command", "auto", smart_approval=True, cmd="npm install express") is True

    executed: list[str] = []
    approval_requests: list[dict[str, Any]] = []

    def fake_run_command(_root: Path, cmd: str, *_args: Any) -> dict[str, Any]:
        executed.append(cmd)
        return {"command": cmd, "cwd": ".", "returncode": 0, "stdout": "added 64 packages", "stderr": ""}

    monkeypatch.setattr("app.agent.loop.run_command", fake_run_command)

    async def emit(_ev: dict[str, Any]) -> None:
        pass

    async def approve(req: dict[str, Any]) -> dict[str, Any]:
        approval_requests.append(req)
        return {"decision": "apply"}

    client = _ScriptedOllama([
        [_tc("run_command", {"cmd": "npm install express", "cwd": "."})],
        [{"message": {"content": "Installed."}}],
    ])
    asyncio.run(
        run_react_loop(
            chat_id=104,
            user_text="install express",
            project_root=tmp_path,
            model="qwen2.5-coder:7b",
            context_length=4096,
            ollama_client=client,  # type: ignore[arg-type]
            history=[],
            emit=emit,
            approval_mode="auto",
            smart_approval=True,
            request_approval=approve,
        )
    )
    assert len(approval_requests) == 1
    assert approval_requests[0]["cmd"] == "npm install express"
    assert executed == ["npm install express"]


def test_approval_modal_runs_before_validate_command(tmp_path: Path) -> None:
    approval_requests: list[dict[str, Any]] = []
    events: list[dict[str, Any]] = []

    async def emit(ev: dict[str, Any]) -> None:
        events.append(ev)

    async def approve(req: dict[str, Any]) -> dict[str, Any]:
        approval_requests.append(req)
        return {"decision": "apply"}

    client = _ScriptedOllama([
        [_tc("run_command", {"cmd": "npm run custom-script", "cwd": "."})],
        [{"message": {"content": "Done."}}],
    ])
    asyncio.run(
        run_react_loop(
            chat_id=105,
            user_text="run custom script",
            project_root=tmp_path,
            model="qwen2.5-coder:7b",
            context_length=4096,
            ollama_client=client,  # type: ignore[arg-type]
            history=[],
            emit=emit,
            approval_mode="ask",
            smart_approval=True,
            request_approval=approve,
        )
    )
    # Approval modal must have been called BEFORE validate_command raised SecurityError
    assert len(approval_requests) == 1
    assert approval_requests[0]["cmd"] == "npm run custom-script"
    tool_result = next(e for e in events if e.get("type") == "tool_result")
    assert "not in safe allowlist" in str(tool_result["error"])


def test_file_tools_report_parent_is_file_clearly(tmp_path: Path) -> None:
    (tmp_path / "fysel").write_text("", encoding="utf-8")

    with pytest.raises(ToolExecutionError, match=r"parent 'fysel' exists as a FILE \(not a directory\)"):
        create_file(tmp_path, "fysel/backend/index.js", "console.log('hi');")

    with pytest.raises(ToolExecutionError, match=r"parent 'fysel' exists as a FILE \(not a directory\)"):
        write_file(tmp_path, "fysel/backend/index.js", "console.log('hi');")

    with pytest.raises(ToolExecutionError, match=r"parent 'fysel' exists as a FILE \(not a directory\)"):
        edit_file(tmp_path, "fysel/backend/index.js", "a", "b")
