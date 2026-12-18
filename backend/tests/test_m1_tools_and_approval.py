"""M1 tests for edit_file, run_command, 3-mode approval flow, Git snapshots, and Undo."""

from __future__ import annotations

import asyncio
import io
import json
import os
import subprocess
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import pytest
from conftest import make_authed_client as TestClient

from app.agent.git_snapshots import create_git_snapshot, init_git_repo
from app.agent.loop import _estimate_tokens, _trim_context_messages, run_react_loop
from app.agent.tools import (
    ToolExecutionError,
    edit_file,
    get_tools_for_model,
    read_file,
    run_command,
    stop_background_process,
)
from app.db import init_db
from app.main import app


def test_edit_file_ambiguous(tmp_path: Path) -> None:
    target = tmp_path / "sample.py"
    target.write_text("alpha = 1\nbeta = 2\nalpha = 1\n", encoding="utf-8")

    with pytest.raises(ToolExecutionError, match="Ambiguous edit"):
        edit_file(tmp_path, "sample.py", "alpha = 1", "alpha = 99")

    assert "alpha = 99" not in target.read_text(encoding="utf-8")


def test_edit_file_not_found(tmp_path: Path) -> None:
    target = tmp_path / "sample.py"
    target.write_text("hello = 'world'\n", encoding="utf-8")

    with pytest.raises(ToolExecutionError, match="not found"):
        edit_file(tmp_path, "sample.py", "missing_snippet", "new_snippet")


def test_edit_file_success(tmp_path: Path) -> None:
    target = tmp_path / "app.py"
    target.write_text("def greet():\n    return 'hi'\n", encoding="utf-8")

    res = edit_file(tmp_path, "app.py", "return 'hi'", "return 'hello forge'")
    assert res["applied"] is True
    assert "-    return 'hi'" in res["diff"]
    assert "+    return 'hello forge'" in res["diff"]
    assert "return 'hello forge'" in target.read_text(encoding="utf-8")


def test_run_command_denylist(tmp_path: Path) -> None:
    with pytest.raises(ToolExecutionError, match="security policy"):
        run_command(tmp_path, "sudo rm -rf /")

    with pytest.raises(ToolExecutionError, match="security policy"):
        run_command(tmp_path, "git push --force origin main")


def test_run_command_captures_output(tmp_path: Path) -> None:
    result = run_command(tmp_path, "echo hello")

    assert result["returncode"] == 0
    assert result["stdout"].strip() == "hello"


class FakeProcess:
    pid = 1234
    returncode = None
    stdout = io.BytesIO()
    stderr = io.BytesIO()

    def poll(self) -> None:
        return None

    def wait(self, timeout: float = 5.0) -> int:
        if timeout in (0.25, 0.5):
            raise subprocess.TimeoutExpired(cmd="node index.js", timeout=timeout)
        self.returncode = 0
        return 0


def test_run_command_timeout_terminates_process(tmp_path: Path) -> None:
    sleeper = tmp_path / "sleep_10.py"
    sleeper.write_text("import time\ntime.sleep(10)\n", encoding="utf-8")
    result = run_command(tmp_path, f"python {sleeper.name}", timeout=0.1)

    assert result["timed_out"] is True
    assert "timed out" in result["message"]


def test_run_command_non_server_times_out(tmp_path: Path) -> None:
    sleeper = tmp_path / "sleep_10_non_server.py"
    sleeper.write_text("import time\ntime.sleep(10)\n", encoding="utf-8")
    result = run_command(tmp_path, f"python {sleeper.name}", timeout=0.1)

    assert result["timed_out"] is True
    assert "timed out" in result["message"]


def test_run_command_http_server_starts_in_background(tmp_path: Path) -> None:
    result = run_command(tmp_path, "python -m http.server 0")
    try:
        assert result["background"] is True
        assert result["pid"] > 0
        assert result["returncode"] is None
    finally:
        if result.get("background") and result.get("pid"):
            stop_background_process(result["pid"])


def test_run_command_vite_starts_in_background(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    process = FakeProcess()
    monkeypatch.setattr("app.agent.tools.subprocess.Popen", lambda *args, **kwargs: process)
    monkeypatch.setattr("app.agent.tools._terminate_process_tree", lambda _process: None)

    result = run_command(tmp_path, "vite")
    try:
        assert result["background"] is True
        assert result["pid"] == process.pid
    finally:
        if result.get("background") and result.get("pid"):
            stop_background_process(process.pid)


def test_run_command_kills_child_processes(tmp_path: Path) -> None:
    import psutil
    import time

    pid_file = tmp_path / "child.pid"
    script = tmp_path / "spawn_child.py"
    script.write_text(
        "import subprocess, sys, time\n"
        "from pathlib import Path\n"
        f"p = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)'])\n"
        f"Path({str(pid_file)!r}).write_text(str(p.pid), encoding='utf-8')\n"
        "time.sleep(30)\n",
        encoding="utf-8",
    )
    result = run_command(tmp_path, f"python {script.name}", timeout=0.5)
    assert result["timed_out"] is True
    assert pid_file.exists()
    child_pid = int(pid_file.read_text(encoding="utf-8").strip())
    deadline = time.monotonic() + 3.0
    while time.monotonic() < deadline and psutil.pid_exists(child_pid):
        try:
            if psutil.Process(child_pid).status() == psutil.STATUS_ZOMBIE:
                break
        except psutil.NoSuchProcess:
            break
        time.sleep(0.05)
    still_alive = False
    if psutil.pid_exists(child_pid):
        try:
            still_alive = psutil.Process(child_pid).status() != psutil.STATUS_ZOMBIE
        except psutil.NoSuchProcess:
            still_alive = False
    assert not still_alive


def test_run_command_known_server_starts_in_background(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    process = FakeProcess()
    monkeypatch.setattr("app.agent.tools.subprocess.Popen", lambda *args, **kwargs: process)
    monkeypatch.setattr("app.agent.tools._terminate_process_tree", lambda _process: None)

    result = run_command(tmp_path, "node index.js")

    assert result["background"] is True
    assert result["pid"] == process.pid
    assert "started successfully in the background" in result["message"]
    assert stop_background_process(process.pid)["stopped"] is True


def test_stop_background_process_rejects_unmanaged_pid() -> None:
    with pytest.raises(ToolExecutionError, match="not started by this session"):
        stop_background_process(2_000_000_000)


def test_stop_background_process_is_registered_as_agent_tool() -> None:
    mode, schemas = get_tools_for_model("qwen2.5-coder:7b", supports_native_tools=True)

    assert mode == "native"
    assert isinstance(schemas, list)
    assert any(
        schema["function"]["name"] == "stop_background_process"
        for schema in schemas
    )


@pytest.mark.asyncio
async def test_react_loop_treats_background_command_as_success(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    events: list[dict[str, Any]] = []

    class BackgroundCommandClient:
        calls = 0

        async def chat_stream(
            self,
            model: str,
            messages: list[dict[str, Any]],
            tools: list[dict[str, Any]] | None = None,
            context_length: int = 32768,
        ) -> AsyncIterator[dict[str, Any]]:
            self.calls += 1
            if self.calls == 1:
                yield {
                    "message": {
                        "content": "",
                        "tool_calls": [
                            {
                                "function": {
                                    "name": "run_command",
                                    "arguments": {"cmd": "node index.js"},
                                }
                            }
                        ],
                    }
                }
            else:
                yield {"message": {"content": "The server is running."}}

    client = BackgroundCommandClient()

    async def emit(event: dict[str, Any]) -> None:
        events.append(event)

    monkeypatch.setattr(
        "app.agent.loop.run_command",
        lambda *_args: {
            "command": "node index.js",
            "cwd": ".",
            "returncode": None,
            "stdout": "",
            "stderr": "",
            "background": True,
            "pid": 4321,
            "message": "Process started successfully in the background (PID: 4321).",
        },
    )

    await run_react_loop(
        chat_id=91,
        user_text="start the web server",
        project_root=tmp_path,
        model="qwen2.5-coder:7b",
        context_length=32768,
        ollama_client=client,  # type: ignore[arg-type]
        history=[],
        emit=emit,
    )

    tool_result = next(event for event in events if event.get("type") == "tool_result")
    terminal_event = next(event for event in events if event.get("type") == "terminal_output")
    assert tool_result["error"] is None
    assert '"background": true' in tool_result["result"]
    assert terminal_event["background"] is True
    assert terminal_event["pid"] == 4321
    assert client.calls == 2


class _SingleEditOllamaClient:
    """Fake Ollama client that invokes edit_file on turn 1 and answers on turn 2."""

    def __init__(self, path: str, old_text: str, new_text: str) -> None:
        self.turn = 0
        self.path = path
        self.old_text = old_text
        self.new_text = new_text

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
                                    "path": self.path,
                                    "old_text": self.old_text,
                                    "new_text": self.new_text,
                                },
                            }
                        }
                    ],
                }
            }
        else:
            yield {"message": {"content": "Applied requested update."}}


class _SequenceToolOllamaClient:
    def __init__(self, tool_calls: list[tuple[str, dict[str, Any]]]) -> None:
        self.tool_calls = tool_calls
        self.turn = 0

    async def chat_stream(
        self,
        model: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        context_length: int = 32768,
    ) -> AsyncIterator[dict[str, Any]]:
        if self.turn < len(self.tool_calls):
            name, arguments = self.tool_calls[self.turn]
            self.turn += 1
            yield {
                "message": {
                    "content": "",
                    "tool_calls": [
                        {"function": {"name": name, "arguments": arguments}}
                    ],
                }
            }
        else:
            yield {"message": {"content": "Reads complete."}}


def test_context_trimming_keeps_system_current_prompt_and_complete_tool_group() -> None:
    messages = [
        {"role": "system", "content": "System prompt"},
        {"role": "user", "content": "old context " * 1200},
        {
            "role": "assistant",
            "content": "",
            "tool_calls": [{"function": {"name": "read_file", "arguments": {"path": "a.py"}}}],
        },
        {"role": "tool", "content": "read result"},
        {"role": "user", "content": "current prompt"},
    ]

    trimmed = _trim_context_messages(
        messages, 4096, None, current_user_text="current prompt"
    )

    assert trimmed[0] == messages[0]
    assert trimmed[-1] == messages[-1]
    assert trimmed[1:3] == messages[2:4]
    estimated_tokens = sum(_estimate_tokens(message) for message in trimmed)
    assert estimated_tokens <= int(4096 * 0.8)


def test_context_trimming_drops_tool_call_and_results_as_a_group() -> None:
    messages = [
        {"role": "system", "content": "System prompt"},
        {"role": "user", "content": "older"},
        {
            "role": "assistant",
            "content": "tool call " * 1500,
            "tool_calls": [{"function": {"name": "read_file", "arguments": {"path": "a.py"}}}],
        },
        {"role": "tool", "content": "tool result " * 1500},
        {"role": "user", "content": "current prompt"},
    ]

    trimmed = _trim_context_messages(messages, 4096, None)

    assert trimmed == [messages[0], messages[-1]]


def test_context_trimming_keeps_current_prompt_with_latest_tool_group() -> None:
    messages = [
        {"role": "system", "content": "System prompt"},
        {"role": "user", "content": "current prompt"},
        {
            "role": "assistant",
            "content": "tool call " * 1500,
            "tool_calls": [{"function": {"name": "read_file", "arguments": {"path": "a.py"}}}],
        },
        {"role": "tool", "content": "tool result " * 1500},
    ]

    trimmed = _trim_context_messages(
        messages, 4096, None, current_user_text="current prompt"
    )

    assert trimmed == [messages[0], messages[1], messages[2], messages[3]]


@pytest.mark.asyncio
async def test_read_file_is_cached_for_one_turn(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    target = tmp_path / "sample.py"
    target.write_text("value = 1\n", encoding="utf-8")
    read_calls: list[str] = []
    original_read_file = read_file

    def counted_read_file(project_root: Path, path: str) -> str:
        read_calls.append(path)
        return original_read_file(project_root, path)

    monkeypatch.setattr("app.agent.tools.read_file", counted_read_file)
    events: list[dict[str, Any]] = []

    async def emit(event: dict[str, Any]) -> None:
        events.append(event)

    await run_react_loop(
        chat_id=12,
        user_text="read the same file twice",
        project_root=tmp_path,
        model="qwen2.5-coder:7b",
        context_length=32768,
        ollama_client=_SequenceToolOllamaClient(
            [
                ("read_file", {"path": "sample.py"}),
                ("list_dir", {"path": "."}),
                ("read_file", {"path": "sample.py"}),
            ]
        ),  # type: ignore[arg-type]
        history=[],
        emit=emit,
        approval_mode="auto",
    )

    assert read_calls == ["sample.py"]
    assert sum(event.get("tool_name") == "read_file" for event in events) == 2


@pytest.mark.asyncio
async def test_read_file_cache_is_invalidated_after_write(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    target = tmp_path / "sample.py"
    target.write_text("value = 1\n", encoding="utf-8")
    read_results: list[str] = []
    original_read_file = read_file

    def counted_read_file(project_root: Path, path: str) -> str:
        result = original_read_file(project_root, path)
        read_results.append(result)
        return result

    monkeypatch.setattr("app.agent.tools.read_file", counted_read_file)

    async def emit(event: dict[str, Any]) -> None:
        pass

    await run_react_loop(
        chat_id=13,
        user_text="read, edit, and read the file",
        project_root=tmp_path,
        model="qwen2.5-coder:7b",
        context_length=32768,
        ollama_client=_SequenceToolOllamaClient(
            [
                ("read_file", {"path": "sample.py"}),
                (
                    "write_file",
                    {"path": "sample.py", "content": "value = 2\n"},
                ),
                ("read_file", {"path": "sample.py"}),
            ]
        ),  # type: ignore[arg-type]
        history=[],
        emit=emit,
        approval_mode="auto",
        request_approval=lambda request: asyncio.sleep(0, result={"decision": "apply"}),
    )

    assert [content.replace("\r\n", "\n") for content in read_results] == [
        "value = 1\n",
        "value = 1\n",
        "value = 2\n",
    ]


@pytest.mark.asyncio
async def test_approval_flow_ask(tmp_path: Path) -> None:
    target = tmp_path / "code.py"
    target.write_text("value = 1\n", encoding="utf-8")

    events: list[dict[str, Any]] = []
    approval_requested = asyncio.Event()
    approval_future: asyncio.Future[dict[str, Any]] = asyncio.get_running_loop().create_future()

    async def emit(event: dict[str, Any]) -> None:
        events.append(event)

    async def request_approval(req_data: dict[str, Any]) -> dict[str, Any]:
        await emit({"type": "approval_request", "request_id": "req_test_1", **req_data})
        approval_requested.set()
        return await approval_future

    task = asyncio.create_task(
        run_react_loop(
            chat_id=10,
            user_text="change value to 2",
            project_root=tmp_path,
            model="qwen2.5-coder:7b",
            context_length=32768,
            ollama_client=_SingleEditOllamaClient("code.py", "value = 1", "value = 2"),  # type: ignore[arg-type]
            history=[],
            emit=emit,
            approval_mode="ask",
            request_approval=request_approval,
        )
    )

    await asyncio.wait_for(approval_requested.wait(), timeout=2.0)
    await asyncio.sleep(0.05)

    # Loop must be paused before approve: file unchanged, no 'done' or final 'token' emitted yet
    assert target.read_text(encoding="utf-8") == "value = 1\n"
    assert not any(e["type"] == "done" for e in events)
    assert not any(e["type"] == "token" for e in events)
    req_event = next(e for e in events if e["type"] == "approval_request")
    assert req_event["tool_name"] == "edit_file"
    assert "+value = 2" in req_event["diff"]

    approval_future.set_result({"decision": "apply"})
    generated = await asyncio.wait_for(task, timeout=2.0)

    assert target.read_text(encoding="utf-8") == "value = 2\n"
    assert any(e["type"] == "done" for e in events)
    assert any(e["type"] == "token" and "Applied" in e["delta"] for e in events)
    assert len(generated) == 3


@pytest.mark.asyncio
async def test_approval_flow_auto(tmp_path: Path) -> None:
    target = tmp_path / "auto.py"
    target.write_text("mode = 'off'\n", encoding="utf-8")

    events: list[dict[str, Any]] = []
    approval_calls: list[dict[str, Any]] = []

    async def emit(event: dict[str, Any]) -> None:
        events.append(event)

    async def request_approval(req_data: dict[str, Any]) -> dict[str, Any]:
        approval_calls.append(req_data)
        return {"decision": "apply"}

    await run_react_loop(
        chat_id=11,
        user_text="enable mode",
        project_root=tmp_path,
        model="qwen2.5-coder:7b",
        context_length=32768,
        ollama_client=_SingleEditOllamaClient("auto.py", "mode = 'off'", "mode = 'on'"),  # type: ignore[arg-type]
        history=[],
        emit=emit,
        approval_mode="auto",
        request_approval=request_approval,
    )

    assert approval_calls == []
    assert target.read_text(encoding="utf-8") == "mode = 'on'\n"
    assert any(e["type"] == "done" for e in events)


@pytest.mark.asyncio
async def test_git_snapshot_created(tmp_path: Path) -> None:
    (tmp_path / "hello.txt").write_text("before edit\n", encoding="utf-8")
    init_git_repo(tmp_path)

    events: list[dict[str, Any]] = []

    async def emit(event: dict[str, Any]) -> None:
        events.append(event)

    generated = await run_react_loop(
        chat_id=42,
        user_text="update hello.txt",
        project_root=tmp_path,
        model="qwen2.5-coder:7b",
        context_length=32768,
        ollama_client=_SingleEditOllamaClient("hello.txt", "before edit", "after edit"),  # type: ignore[arg-type]
        history=[],
        emit=emit,
        approval_mode="auto",
        turn_number=3,
    )

    assert (tmp_path / "hello.txt").read_text(encoding="utf-8") == "after edit\n"
    snap_evt = next(e for e in events if e["type"] == "snapshot")
    assert snap_evt["sha"]

    head_proc = subprocess.run(
        ["git", "rev-parse", "HEAD"],
        cwd=str(tmp_path),
        capture_output=True,
        text=True,
        check=True,
    )
    private_ref = subprocess.run(
        ["git", "rev-parse", "refs/forgegravity/42/3"],
        cwd=str(tmp_path),
        capture_output=True,
        text=True,
        check=True,
    )
    assert private_ref.stdout.strip() == snap_evt["sha"]
    assert head_proc.stdout.strip()
    assert generated[-1]["snapshot_sha"] == snap_evt["sha"]


def test_undo_restores_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    proj = tmp_path / "repo"
    proj.mkdir()
    target = proj / "config.py"
    target.write_text("PORT = 8000\n", encoding="utf-8")
    init_git_repo(proj)

    monkeypatch.setenv("FORGEGRAVITY_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("FORGEGRAVITY_DEFAULT_PROJECT", str(proj))
    init_db(db_url=f"sqlite:///{(tmp_path / 'undo.db').as_posix()}", default_project_path=proj)

    with TestClient(app) as client:
        chat = client.post("/api/chats", json={"title": "Undo Test"}).json()
        chat_id = chat["id"]

        snap_sha = create_git_snapshot(proj, chat_id=chat_id, turn=1)
        assert snap_sha

        edit_file(proj, "config.py", "PORT = 8000", "PORT = 9999")
        assert "PORT = 9999" in target.read_text(encoding="utf-8")

        undo_res = client.post(f"/api/chats/{chat_id}/undo", json={"sha": snap_sha, "confirm_dirty": True})
        assert undo_res.status_code == 200
        assert undo_res.json()["ok"] is True
        assert target.read_text(encoding="utf-8") == "PORT = 8000\n"
