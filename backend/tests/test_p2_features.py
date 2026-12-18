from __future__ import annotations

import asyncio
import json
import sys
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import pytest
from conftest import make_authed_client as TestClient
from sqlmodel import Session

from app.agent.loop import run_react_loop
from app.agent.prompts import AGENT_TOOL_SCHEMAS
from app.agent.tools import ToolExecutionError, execute_read_only_tool, run_command
from app.db import get_engine, init_db
from app.main import app
from app.models import Chat, Message
from app.security import SecurityError


class ScriptedOllama:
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


def test_agent_tool_schemas_include_delete_move_grep() -> None:
    names = {s["function"]["name"] for s in AGENT_TOOL_SCHEMAS}
    assert {"delete_file", "move_file", "grep"}.issubset(names)


def test_grep_delete_move_happy_and_sandbox_and_git_protection(tmp_path: Path) -> None:
    clean_proj = tmp_path / "clean"
    clean_proj.mkdir()
    (clean_proj / "src.txt").write_text("alpha\nbeta needle\ngamma\n", encoding="utf-8")

    # grep happy path
    matches = execute_read_only_tool(
        clean_proj, "grep", {"pattern": "needle", "glob": "*.txt", "context_lines": 1}
    )
    assert len(matches) == 1
    assert matches[0]["path"] == "src.txt"
    assert "alpha" in matches[0]["context"]

    git_proj = tmp_path / "gitproj"
    git_dir = git_proj / ".git"
    git_dir.mkdir(parents=True)
    (git_dir / "config").write_text("needle\n", encoding="utf-8")

    async def run_all() -> None:
        events: list[dict[str, Any]] = []

        async def emit(ev: dict[str, Any]) -> None:
            events.append(ev)

        async def approve(_req: dict[str, Any]) -> dict[str, Any]:
            return {"decision": "apply"}

        # move_file happy path + delete_file happy path via loop
        client = ScriptedOllama([
            [_tc("move_file", {"source": "src.txt", "destination": "moved.txt"})],
            [_tc("delete_file", {"path": "moved.txt"})],
            [{"message": {"content": "done"}}],
        ])
        await run_react_loop(
            chat_id=1,
            user_text="move and delete",
            project_root=clean_proj,
            model="qwen",
            context_length=4096,
            ollama_client=client,  # type: ignore[arg-type]
            history=[],
            emit=emit,
            approval_mode="ask",
            request_approval=approve,
        )
        assert not (clean_proj / "src.txt").exists()
        assert not (clean_proj / "moved.txt").exists()

        # sandbox & .git violations via loop
        bad_events: list[dict[str, Any]] = []

        async def emit_bad(ev: dict[str, Any]) -> None:
            bad_events.append(ev)

        bad_client = ScriptedOllama([
            [_tc("delete_file", {"path": "../outside.txt"})],
            [_tc("delete_file", {"path": ".git/config"})],
            [_tc("move_file", {"source": ".git/config", "destination": "x.txt"})],
            [{"message": {"content": "blocked"}}],
        ])
        await run_react_loop(
            chat_id=2,
            user_text="try unsafe",
            project_root=git_proj,
            model="qwen",
            context_length=4096,
            ollama_client=bad_client,  # type: ignore[arg-type]
            history=[],
            emit=emit_bad,
            approval_mode="yolo",
            request_approval=approve,
        )
        errors = [e["error"] for e in bad_events if e.get("type") == "tool_result" and e.get("error")]
        assert len(errors) >= 3
        assert (git_dir / "config").exists()

    asyncio.run(run_all())


def test_terminal_chunk_emits_before_terminal_output(tmp_path: Path) -> None:
    events: list[dict[str, Any]] = []

    async def emit(ev: dict[str, Any]) -> None:
        events.append(ev)

    async def approve(_req: dict[str, Any]) -> dict[str, Any]:
        return {"decision": "apply"}

    py_cmd = f'{Path(sys.executable).name} -c "print(\'hello chunked world\')"'
    client = ScriptedOllama([
        [_tc("run_command", {"cmd": py_cmd, "cwd": "."})],
        [{"message": {"content": "finished"}}],
    ])
    asyncio.run(
        run_react_loop(
            chat_id=3,
            user_text="run python",
            project_root=tmp_path,
            model="qwen",
            context_length=4096,
            ollama_client=client,  # type: ignore[arg-type]
            history=[],
            emit=emit,
            approval_mode="yolo",
            request_approval=approve,
        )
    )
    chunk_indices = [i for i, e in enumerate(events) if e.get("type") == "terminal_chunk"]
    output_indices = [i for i, e in enumerate(events) if e.get("type") == "terminal_output"]
    assert chunk_indices, f"Expected terminal_chunk events, got: {[e.get('type') for e in events]}"
    assert output_indices
    assert chunk_indices[0] < output_indices[0]
    assert "hello chunked world" in "".join(events[i]["data"] for i in chunk_indices)


def test_compress_and_uncompress_restores_messages(tmp_path: Path) -> None:
    init_db(
        db_url=f"sqlite:///{(tmp_path / 'compress.db').as_posix()}",
        default_project_path=tmp_path,
    )
    with Session(get_engine()) as session:
        chat = Chat(project_id=None, title="compress test", model="")
        session.add(chat)
        session.commit()
        session.refresh(chat)
        chat_id = chat.id
        for i in range(6):
            session.add(Message(chat_id=chat_id, role="user" if i % 2 == 0 else "assistant", content=f"msg {i}"))
        session.commit()

    with TestClient(app) as client:
        comp = client.post(f"/api/chats/{chat_id}/compress")
        assert comp.status_code == 200
        assert comp.json()["compressed"] is True
        after_comp = client.get(f"/api/chats/{chat_id}/messages").json()
        assert len(after_comp) == 4  # 1 summary + 3 recent

        uncomp = client.post(f"/api/chats/{chat_id}/uncompress")
        assert uncomp.status_code == 200
        assert uncomp.json()["uncompressed"] is True
        after_uncomp = client.get(f"/api/chats/{chat_id}/messages").json()
        assert len(after_uncomp) == 6
        assert [m["content"] for m in after_uncomp] == [f"msg {i}" for i in range(6)]

        # calling uncompress again fails cleanly
        assert client.post(f"/api/chats/{chat_id}/uncompress").status_code == 400


def test_command_timeout_setting_persists_and_applies(tmp_path: Path, monkeypatch: Any) -> None:
    init_db(
        db_url=f"sqlite:///{(tmp_path / 'timeout-setting.db').as_posix()}",
        default_project_path=tmp_path,
    )
    with TestClient(app) as client:
        assert client.patch("/api/settings", json={"command_timeout_seconds": 0}).status_code == 400
        res = client.patch("/api/settings", json={"command_timeout_seconds": 15})
        assert res.status_code == 200
        assert res.json()["command_timeout_seconds"] == 15.0
        assert client.get("/api/settings").json()["command_timeout_seconds"] == 15.0

    observed: list[float] = []

    def fake_run_command(_root: Path, _cmd: str, _cwd: str, timeout: float, *_args: Any) -> dict[str, Any]:
        observed.append(timeout)
        return {"command": _cmd, "cwd": _cwd, "returncode": 0, "stdout": "ok", "stderr": ""}

    monkeypatch.setattr("app.agent.loop.run_command", fake_run_command)

    async def emit(_ev: dict[str, Any]) -> None:
        pass

    client = ScriptedOllama([
        [_tc("run_command", {"cmd": "echo hi", "cwd": "."})],
        [{"message": {"content": "ok"}}],
    ])
    asyncio.run(
        run_react_loop(
            chat_id=9,
            user_text="timeout check",
            project_root=tmp_path,
            model="qwen",
            context_length=4096,
            ollama_client=client,  # type: ignore[arg-type]
            history=[],
            emit=emit,
            approval_mode="yolo",
            command_timeout_seconds=12.5,
        )
    )
    assert observed == [12.5]
