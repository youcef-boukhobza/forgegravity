"""Focused regressions for the Round 2 backend audit."""

from __future__ import annotations

import asyncio
import os
import subprocess
import sys
import threading
import time
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import pytest
from conftest import make_authed_client as TestClient

from app.agent.git_snapshots import create_git_snapshot, init_git_repo, undo_git_snapshot
from app.agent.loop import run_react_loop
from app.agent.tools import ToolExecutionError, run_command
from app.config import settings
from app.db import init_db
from app.main import app
from app.ollama_client import OllamaClient
from app.security import SecurityError, resolve_project_path


def _assert_pid_is_gone(pid: int) -> None:
    if os.name == "nt":
        result = subprocess.run(
            ["tasklist", "/FI", f"PID eq {pid}"],
            capture_output=True,
            text=True,
            check=False,
        )
        assert str(pid) not in result.stdout
        return
    with pytest.raises(OSError):
        os.kill(pid, 0)


def test_git_paths_are_rejected_for_writes(tmp_path: Path) -> None:
    with pytest.raises(SecurityError, match=r"\.git paths are blocked"):
        resolve_project_path(tmp_path, ".git/config", for_write=True)


def test_run_command_uses_argv_without_a_shell(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    observed: dict[str, Any] = {}
    original_popen = subprocess.Popen

    def capture_popen(*args: Any, **kwargs: Any) -> subprocess.Popen:
        observed["args"] = args
        observed["kwargs"] = kwargs
        return original_popen(*args, **kwargs)

    monkeypatch.setattr("app.agent.tools.subprocess.Popen", capture_popen)
    result = run_command(tmp_path, f'{Path(sys.executable).name} -c "print(42)"')

    assert result["stdout"].strip() == "42"
    assert isinstance(observed["args"][0], list)
    assert observed["kwargs"]["shell"] is False


def test_undo_preserves_untracked_files_present_in_snapshot(tmp_path: Path) -> None:
    (tmp_path / "tracked.txt").write_text("before\n", encoding="utf-8")
    init_git_repo(tmp_path)
    preexisting = tmp_path / "preexisting.txt"
    preexisting.write_text("keep this\n", encoding="utf-8")
    sha = create_git_snapshot(tmp_path, chat_id=7, turn=1)
    assert sha
    (tmp_path / "tracked.txt").write_text("after\n", encoding="utf-8")
    created_later = tmp_path / "created-later.txt"
    created_later.write_text("remove this\n", encoding="utf-8")

    result = undo_git_snapshot(tmp_path, sha, confirm_dirty=True)

    assert result["ok"] is True
    assert preexisting.read_text(encoding="utf-8") == "keep this\n"
    assert not created_later.exists()
    assert (tmp_path / "tracked.txt").read_text(encoding="utf-8") == "before\n"


def test_run_command_timeout_leaves_no_child_process(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    spawned: list[subprocess.Popen] = []
    original_popen = subprocess.Popen

    def capture_popen(*args: Any, **kwargs: Any) -> subprocess.Popen:
        process = original_popen(*args, **kwargs)
        spawned.append(process)
        return process

    sleeper = tmp_path / "block_timeout.py"
    sleeper.write_text("import time\ntime.sleep(30)\n", encoding="utf-8")
    monkeypatch.setattr("app.agent.tools.subprocess.Popen", capture_popen)
    result = run_command(
        tmp_path,
        f"{Path(sys.executable).name} {sleeper.name}",
        timeout=0.1,
    )

    assert result["timed_out"] is True
    assert spawned
    assert spawned[0].poll() is not None
    _assert_pid_is_gone(spawned[0].pid)


def test_run_command_cancel_stops_child_process(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    cancelled = threading.Event()
    started = threading.Event()
    process_holder: list[subprocess.Popen] = []
    result_holder: list[dict[str, Any]] = []
    original_popen = subprocess.Popen

    def capture_popen(*args: Any, **kwargs: Any) -> subprocess.Popen:
        process = original_popen(*args, **kwargs)
        process_holder.append(process)
        started.set()
        return process

    sleeper = tmp_path / "block_cancel.py"
    sleeper.write_text("import time\ntime.sleep(30)\n", encoding="utf-8")
    monkeypatch.setattr("app.agent.tools.subprocess.Popen", capture_popen)

    def run() -> None:
        result_holder.append(
            run_command(
                tmp_path,
                f"{Path(sys.executable).name} {sleeper.name}",
                ".",
                30,
                cancelled,
            )
        )

    worker = threading.Thread(target=run)
    worker.start()
    assert started.wait(5), "command process did not start"
    pid = process_holder[0].pid
    cancelled.set()
    worker.join(timeout=5)

    assert not worker.is_alive()
    assert result_holder[0].get("cancelled") is True
    _assert_pid_is_gone(pid)


class _DelayedClient:
    def __init__(self, chunks: list[tuple[float, dict[str, Any]]]) -> None:
        self.chunks = chunks

    async def chat_stream(
        self,
        model: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        context_length: int = 32768,
    ) -> AsyncIterator[dict[str, Any]]:
        for delay, chunk in self.chunks:
            if delay:
                await asyncio.sleep(delay)
            yield chunk


@pytest.mark.parametrize(
    ("timeout_setting", "chunks", "error_code"),
    [
        ("ollama_first_token_timeout_seconds", [(0.05, {"message": {"content": "late"}})], "ollama_first_token_timeout"),
        ("ollama_idle_timeout_seconds", [(0, {"message": {"content": "first"}}), (0.05, {"message": {"content": "late"}})], "ollama_idle_timeout"),
    ],
)
def test_react_loop_emits_first_and_idle_timeout_errors(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    timeout_setting: str,
    chunks: list[tuple[float, dict[str, Any]]],
    error_code: str,
) -> None:
    monkeypatch.setattr(f"app.agent.loop.settings.{timeout_setting}", 0.01)
    events: list[dict[str, Any]] = []

    async def emit(event: dict[str, Any]) -> None:
        events.append(event)

    asyncio.run(
        run_react_loop(
            chat_id=18,
            user_text="timeout check",
            project_root=tmp_path,
            model="qwen",
            context_length=4096,
            ollama_client=_DelayedClient(chunks),  # type: ignore[arg-type]
            history=[],
            emit=emit,
            enable_tools=False,
        )
    )

    assert any(event.get("code") == error_code for event in events)
    assert any(event.get("type") == "done" for event in events)


def test_react_loop_emits_thinking_completion_and_streams_inline_code(
    tmp_path: Path,
) -> None:
    client = _DelayedClient(
        [
            (0, {"message": {"thinking": "reasoning", "content": "Some "}}),
            (0, {"message": {"content": "`inline` "}}),
            (0, {"message": {"content": "text."}}),
        ]
    )
    events: list[dict[str, Any]] = []

    async def emit(event: dict[str, Any]) -> None:
        events.append(event)

    asyncio.run(
        run_react_loop(
            chat_id=19,
            user_text="inline-code streaming",
            project_root=tmp_path,
            model="qwen",
            context_length=4096,
            ollama_client=client,  # type: ignore[arg-type]
            history=[],
            emit=emit,
            enable_tools=True,
        )
    )

    assert any(event.get("type") == "thinking_delta" for event in events)
    assert any(event.get("type") == "thinking_done" for event in events)
    token_events = [event for event in events if event.get("type") == "token"]
    assert len(token_events) >= 3
    assert "".join(event["delta"] for event in token_events) == "Some `inline` text."


def test_react_loop_tags_chat_scoped_stream_events(tmp_path: Path) -> None:
    events: list[dict[str, Any]] = []

    async def emit(event: dict[str, Any]) -> None:
        events.append(event)

    asyncio.run(
        run_react_loop(
            chat_id=23,
            user_text="chat id check",
            project_root=tmp_path,
            model="qwen",
            context_length=4096,
            ollama_client=_DelayedClient([(0, {"message": {"content": "ok"}})]),  # type: ignore[arg-type]
            history=[],
            emit=emit,
            enable_tools=False,
        )
    )

    chat_scoped = {
        "token",
        "thinking_delta",
        "thinking_done",
        "agent_status",
        "tool_call",
        "tool_result",
        "approval_request",
        "terminal_output",
        "terminal_chunk",
        "snapshot",
        "error",
        "done",
    }
    assert all(
        event.get("chat_id") == 23
        for event in events
        if event.get("type") in chat_scoped
    )


@pytest.mark.asyncio
async def test_react_loop_cancellation_leaves_no_loader_task(tmp_path: Path) -> None:
    class StalledClient:
        started = asyncio.Event()

        async def chat_stream(
            self,
            model: str,
            messages: list[dict[str, Any]],
            tools: list[dict[str, Any]] | None = None,
            context_length: int = 32768,
        ) -> AsyncIterator[dict[str, Any]]:
            self.started.set()
            await asyncio.Event().wait()
            if False:
                yield {}

    client = StalledClient()

    async def emit(_event: dict[str, Any]) -> None:
        pass

    task = asyncio.create_task(
        run_react_loop(
            chat_id=24,
            user_text="cancel while waiting",
            project_root=tmp_path,
            model="qwen",
            context_length=4096,
            ollama_client=client,  # type: ignore[arg-type]
            history=[],
            emit=emit,
            enable_tools=False,
        )
    )
    await asyncio.wait_for(client.started.wait(), timeout=1)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    await asyncio.sleep(0)

    current_task = asyncio.current_task()
    orphaned = [
        pending
        for pending in asyncio.all_tasks()
        if pending is not current_task and not pending.done()
    ]
    assert orphaned == []


def test_ws_approval_timeout_emits_expiration(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    init_db(
        db_url=f"sqlite:///{(tmp_path / 'approval-timeout.db').as_posix()}",
        default_project_path=tmp_path,
    )
    monkeypatch.setattr(settings, "approval_timeout_seconds", 0.01)

    async def supports_tools(_self: OllamaClient, _model: str) -> bool:
        return True

    async def await_approval(**kwargs: Any) -> list[dict[str, Any]]:
        await kwargs["request_approval"](
            {
                "call_id": "approval-call",
                "tool_name": "run_command",
                "args": {"cmd": "pytest -q"},
                "cmd": "pytest -q",
                "cwd": ".",
            }
        )
        await kwargs["emit"]({"type": "done", "chat_id": kwargs["chat_id"]})
        return []

    monkeypatch.setattr(OllamaClient, "check_model_supports_tools", supports_tools)
    monkeypatch.setattr("app.main.run_react_loop", await_approval)
    client = TestClient(app)
    client.post("/api/settings", json={"selected_model": "qwen"})

    with client.websocket_connect("/ws") as websocket:
        started_at = time.monotonic()
        websocket.send_json(
            {
                "type": "send_message",
                "chat_id": 0,
                "general_chat": True,
                "model": "qwen",
                "text": "wait for approval",
            }
        )
        frames: list[dict[str, Any]] = []
        while not any(frame.get("type") == "done" for frame in frames):
            frames.append(websocket.receive_json())
        assert time.monotonic() - started_at < 0.5

    expired = next(frame for frame in frames if frame.get("type") == "approval_expired")
    request = next(frame for frame in frames if frame.get("type") == "approval_request")
    assert expired["chat_id"] == request["chat_id"]
    assert expired["request_id"] == request["request_id"]


def test_ws_disconnect_awaits_running_agent_cleanup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    init_db(
        db_url=f"sqlite:///{(tmp_path / 'ws-cleanup.db').as_posix()}",
        default_project_path=tmp_path,
    )
    started = threading.Event()
    stopped = threading.Event()

    async def supports_tools(_self: OllamaClient, _model: str) -> bool:
        return True

    async def wait_for_disconnect(**_kwargs: Any) -> list[dict[str, Any]]:
        started.set()
        try:
            await asyncio.Event().wait()
        finally:
            stopped.set()
        return []

    monkeypatch.setattr(OllamaClient, "check_model_supports_tools", supports_tools)
    monkeypatch.setattr("app.main.run_react_loop", wait_for_disconnect)
    client = TestClient(app)
    client.post("/api/settings", json={"selected_model": "qwen"})

    with client.websocket_connect("/ws") as websocket:
        websocket.send_json(
            {
                "type": "send_message",
                "chat_id": 0,
                "general_chat": True,
                "model": "qwen",
                "text": "wait for disconnect",
            }
        )
        while websocket.receive_json().get("type") != "chat_meta":
            pass
        assert started.wait(2)

    assert stopped.wait(2)
