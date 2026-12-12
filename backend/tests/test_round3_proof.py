from __future__ import annotations

import asyncio
import json
import os
import subprocess
import sys
import threading
import time
from types import SimpleNamespace
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from fastapi import WebSocketDisconnect
from sqlmodel import Session, select

from app.agent.loop import run_react_loop
from app.agent.tools import run_command
from app.db import get_engine, init_db
from app.main import app
from app.main import websocket_endpoint
from app.models import Chat, Message, Project
from app.ollama_client import OllamaClient


class ScriptedOllama:
    def __init__(self, responses: list[list[dict[str, Any]]]) -> None:
        self.responses = responses
        self.calls: list[dict[str, Any]] = []

    async def check_model_supports_tools(self, _model: str) -> bool:
        return True

    async def chat_stream(
        self,
        model: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        context_length: int = 32768,
    ) -> AsyncIterator[dict[str, Any]]:
        self.calls.append({"model": model, "messages": messages, "tools": tools})
        response = self.responses[min(len(self.calls) - 1, len(self.responses) - 1)]
        for chunk in response:
            yield chunk

    async def aclose(self) -> None:
        pass


async def _run_loop(
    tmp_path: Path,
    client: ScriptedOllama,
    events: list[dict[str, Any]],
    **kwargs: Any,
) -> list[dict[str, Any]]:
    async def emit(event: dict[str, Any]) -> None:
        events.append(event)

    return await run_react_loop(
        chat_id=41,
        user_text="test request",
        project_root=tmp_path,
        model="qwen",
        context_length=4096,
        ollama_client=client,  # type: ignore[arg-type]
        history=[],
        emit=emit,
        **kwargs,
    )


def _tool_call(name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    return {
        "message": {
            "content": "",
            "tool_calls": [{"function": {"name": name, "arguments": arguments}}],
        }
    }


def test_stream_coalesces_two_hundred_single_character_deltas(tmp_path: Path) -> None:
    client = ScriptedOllama(
        [[{"message": {"content": "x"}} for _ in range(200)]]
    )
    events: list[dict[str, Any]] = []

    asyncio.run(_run_loop(tmp_path, client, events, enable_tools=False))

    token_deltas = [event["delta"] for event in events if event.get("type") == "token"]
    assert 0 < len(token_deltas) <= 10
    assert "".join(token_deltas) == "x" * 200


def test_timeout_kills_spawned_process_and_cleans_up_after_failure(
    tmp_path: Path, monkeypatch: Any
) -> None:
    spawned: list[subprocess.Popen[Any]] = []
    original_popen = subprocess.Popen

    def capture_popen(*args: Any, **kwargs: Any) -> subprocess.Popen[Any]:
        process = original_popen(*args, **kwargs)
        spawned.append(process)
        return process

    monkeypatch.setattr("app.agent.tools.subprocess.Popen", capture_popen)
    try:
        result = run_command(
            tmp_path,
            f"{Path(sys.executable).name} -m http.server 0",
            timeout=0.1,
        )
        assert result["timed_out"] is True
        assert spawned and spawned[0].poll() is not None
        if os.name == "nt":
            listing = subprocess.run(
                ["tasklist", "/FI", f"PID eq {spawned[0].pid}"],
                capture_output=True,
                text=True,
                check=False,
            )
            assert str(spawned[0].pid) not in listing.stdout
    finally:
        for process in spawned:
            if process.poll() is None:
                process.kill()
                process.wait(timeout=5)


def test_invalid_tool_parse_retries_with_a_correction(tmp_path: Path) -> None:
    client = ScriptedOllama(
        [
            [{"message": {"content": '{"name":"list_dir","arguments": }'}}],
            [{"message": {"content": "Recovered with a normal answer."}}],
        ]
    )
    events: list[dict[str, Any]] = []

    asyncio.run(_run_loop(tmp_path, client, events))

    assert len(client.calls) == 2
    assert any("valid tool-call format" in str(m.get("content", "")).lower()
               for m in client.calls[1]["messages"])
    assert any(event.get("type") == "tool_parse_warning" for event in events)
    assert "Recovered with a normal answer." in "".join(
        event["delta"] for event in events if event.get("type") == "token"
    )


def test_iteration_limit_emits_event_and_requests_final_summary(
    tmp_path: Path, monkeypatch: Any
) -> None:
    monkeypatch.setattr("app.agent.loop.settings.max_agent_iterations", 1)
    client = ScriptedOllama(
        [
            [_tool_call("list_dir", {"path": "."})],
            [{"message": {"content": "Final summary after the tool limit."}}],
        ]
    )
    events: list[dict[str, Any]] = []

    asyncio.run(_run_loop(tmp_path, client, events))

    assert len(client.calls) == 2
    assert any(event.get("type") == "iteration_limit" for event in events)
    assert "Final summary after the tool limit." in "".join(
        event["delta"] for event in events if event.get("type") == "token"
    )


def test_tool_argument_validation_emits_error_without_execution(tmp_path: Path) -> None:
    client = ScriptedOllama(
        [
            [_tool_call("read_file", {})],
            [{"message": {"content": "The invalid call was rejected."}}],
        ]
    )
    events: list[dict[str, Any]] = []

    asyncio.run(_run_loop(tmp_path, client, events))

    errors = [
        event for event in events
        if event.get("type") == "tool_result" and event.get("error")
    ]
    assert errors
    assert "Missing required argument 'path'" in errors[0]["error"]
    assert not list(tmp_path.iterdir())


def test_approval_decisions_receive_sensitive_paths_and_taint(
    tmp_path: Path, monkeypatch: Any
) -> None:
    from app.agent import loop as agent_loop

    (tmp_path / ".env").write_text("SECRET=old\n", encoding="utf-8")
    (tmp_path / "ordinary.txt").write_text("old\n", encoding="utf-8")
    (tmp_path / "setup.cfg").write_text("old\n", encoding="utf-8")
    (tmp_path / ".github" / "workflows").mkdir(parents=True)

    observed: list[tuple[str, str, bool]] = []
    approval_requests: list[dict[str, Any]] = []
    original = agent_loop.should_request_approval

    def observe_approval_inputs(
        tool_name: str, *args: Any, **kwargs: Any
    ) -> bool:
        observed.append(
            (tool_name, str(kwargs.get("path", "")), bool(kwargs.get("tainted")))
        )
        return original(tool_name, *args, **kwargs)

    monkeypatch.setattr(agent_loop, "should_request_approval", observe_approval_inputs)

    cases = [
        ("edit_file", {"path": ".env", "old_text": "old", "new_text": "new"}, [], ".env", False),
        (
            "edit_file",
            {"path": "ordinary.txt", "old_text": "old", "new_text": "new"},
            [{"name": "untrusted.txt", "content": "untrusted content"}],
            "ordinary.txt",
            True,
        ),
        (
            "create_file",
            {"path": ".github/workflows/test.yml", "content": "name: test"},
            [{"name": "untrusted.txt", "content": "untrusted content"}],
            ".github/workflows/test.yml",
            True,
        ),
        (
            "write_file",
            {"path": "setup.cfg", "content": "changed"},
            [{"name": "untrusted.txt", "content": "untrusted content"}],
            "setup.cfg",
            True,
        ),
        (
            "run_command",
            {"cmd": "git status", "cwd": "."},
            [{"name": "untrusted.txt", "content": "untrusted content"}],
            ".",
            True,
        ),
    ]

    async def verify_cases() -> None:
        for index, (tool_name, arguments, attachments, expected_path, tainted) in enumerate(cases):
            client = ScriptedOllama(
                [
                    [_tool_call(tool_name, arguments)],
                    [{"message": {"content": "continuing safely"}}],
                ]
            )
            events: list[dict[str, Any]] = []

            async def request_approval(data: dict[str, Any]) -> dict[str, Any]:
                approval_requests.append(data)
                return {"decision": "reject", "reason": "verification"}

            async def emit(event: dict[str, Any]) -> None:
                events.append(event)

            await run_react_loop(
                chat_id=50 + index,
                user_text="verify approval",
                project_root=tmp_path,
                model="qwen",
                context_length=4096,
                ollama_client=client,  # type: ignore[arg-type]
                history=[],
                emit=emit,
                approval_mode="auto",
                smart_approval=True,
                request_approval=request_approval,
                attachments=attachments,
            )
            assert any(event.get("type") == "done" for event in events)
            assert approval_requests[-1]["tool_name"] == tool_name
            assert observed[-1] == (tool_name, expected_path, tainted)

    asyncio.run(verify_cases())
    assert len(approval_requests) == len(cases)


def test_main_emits_chat_ids_for_validation_and_agent_failure_paths(
    tmp_path: Path, monkeypatch: Any
) -> None:
    init_db(
        db_url=f"sqlite:///{(tmp_path / 'chat-ids.db').as_posix()}",
        default_project_path=tmp_path,
    )
    with Session(get_engine()) as session:
        for project in session.exec(select(Project)).all():
            session.delete(project)
        session.commit()

    async def fail_agent(**_kwargs: Any) -> list[dict[str, Any]]:
        raise RuntimeError("planned agent failure")

    class FakeClient:
        def __init__(self, host: str) -> None:
            self.host = host

        async def check_model_supports_tools(self, _model: str) -> bool:
            return True

    monkeypatch.setattr("app.main.run_react_loop", fail_agent)
    monkeypatch.setattr("app.main.OllamaClient", FakeClient)
    monkeypatch.setattr("app.main._OLLAMA_CLIENTS", {})
    test_client = TestClient(app)
    frames: list[dict[str, Any]] = []

    with test_client.websocket_connect("/ws") as websocket:
        websocket.send_json(
            {"type": "send_message", "chat_id": 0, "general_chat": True, "model": "qwen", "text": " "}
        )
        while not any(frame.get("message") == "Message text cannot be empty." for frame in frames):
            frames.append(websocket.receive_json())

        websocket.send_json(
            {"type": "send_message", "chat_id": 0, "general_chat": False, "model": "qwen", "text": "no project"}
        )
        while not any(frame.get("message") == "No active project open." for frame in frames):
            frames.append(websocket.receive_json())

        websocket.send_json(
            {"type": "send_message", "chat_id": 0, "general_chat": True, "model": "", "text": "no model"}
        )
        while not any(frame.get("message", "").startswith("No Ollama model selected") for frame in frames):
            frames.append(websocket.receive_json())

        websocket.send_json(
            {"type": "send_message", "chat_id": 0, "general_chat": True, "model": "qwen", "text": "fail"}
        )
        while not any(
            frame.get("type") == "done"
            and any(item.get("type") == "error" and "planned agent failure" in item.get("message", "")
                    for item in frames)
            for frame in frames
        ):
            frames.append(websocket.receive_json())

    scoped = [
        frame for frame in frames
        if frame.get("type") in {"error", "chat_meta", "agent_status", "done"}
    ]
    assert {frame["message"] for frame in scoped if frame.get("type") == "error"} >= {
        "Message text cannot be empty.",
        "No active project open.",
        "No Ollama model selected. Open Setup or Settings to pick a model.",
    }
    assert any(frame.get("type") == "done" for frame in scoped)
    assert all(isinstance(frame.get("chat_id"), int) for frame in scoped)


def test_main_rejected_run_command_events_keep_chat_id(
    tmp_path: Path, monkeypatch: Any
) -> None:
    init_db(
        db_url=f"sqlite:///{(tmp_path / 'rejected-command.db').as_posix()}",
        default_project_path=tmp_path,
    )
    with Session(get_engine()) as session:
        project = session.exec(select(Project)).first()
        assert project is not None
        chat = Chat(project_id=project.id, title="reject command", model="qwen")
        session.add(chat)
        session.commit()
        session.refresh(chat)
        project_id = project.id
        chat_id = chat.id

    fake = ScriptedOllama(
        [
            [_tool_call("run_command", {"cmd": "npm run test", "cwd": "."})],
            [{"message": {"content": "The command was not run."}}],
        ]
    )
    monkeypatch.setattr("app.main.OllamaClient", lambda host: fake)
    monkeypatch.setattr("app.main._OLLAMA_CLIENTS", {})
    test_client = TestClient(app)
    frames: list[dict[str, Any]] = []

    with test_client.websocket_connect("/ws") as websocket:
        websocket.send_json(
            {
                "type": "send_message",
                "chat_id": chat_id,
                "project_id": project_id,
                "general_chat": False,
                "model": "qwen",
                "text": "run tests",
            }
        )
        while True:
            frame = websocket.receive_json()
            frames.append(frame)
            if frame.get("type") == "approval_request":
                websocket.send_json(
                    {
                        "type": "approve",
                        "request_id": frame["request_id"],
                        "decision": "reject",
                        "reason": "not approved",
                    }
                )
            if frame.get("type") == "done":
                break

    assert any(
        frame.get("type") == "tool_result"
        and "User rejected running command" in str(frame.get("error"))
        for frame in frames
    )
    assert not any(frame.get("type") == "terminal_output" for frame in frames)
    scoped_frames = [
        frame for frame in frames
        if frame.get("type") in {"chat_meta", "approval_request", "agent_status", "tool_call", "tool_result", "done"}
    ]
    missing_chat_ids = [frame for frame in scoped_frames if frame.get("chat_id") != chat_id]
    assert not missing_chat_ids, missing_chat_ids


def test_thinking_persists_and_messages_api_returns_durations(
    tmp_path: Path,
) -> None:
    init_db(
        db_url=f"sqlite:///{(tmp_path / 'thinking-persist.db').as_posix()}",
        default_project_path=tmp_path,
    )
    with Session(get_engine()) as session:
        chat = Chat(project_id=None, title="thinking", model="qwen")
        session.add(chat)
        session.commit()
        session.refresh(chat)
        chat_id = chat.id

    class ThinkingClient(ScriptedOllama):
        def __init__(self) -> None:
            super().__init__(
                [[
                    {"message": {"thinking": "private reasoning"}},
                    {"message": {"content": "Visible answer."}},
                ]]
            )

    def persist(message: dict[str, Any]) -> None:
        with Session(get_engine()) as session:
            session.add(
                Message(
                    chat_id=chat_id,
                    role=message["role"],
                    content=message.get("content", ""),
                    thinking=message.get("thinking"),
                    thinking_ms=message.get("thinking_ms"),
                )
            )
            session.commit()

    async def run() -> None:
        async def emit(_event: dict[str, Any]) -> None:
            pass

        await run_react_loop(
            chat_id=chat_id or 0,
            user_text="think",
            project_root=tmp_path,
            model="qwen",
            context_length=4096,
            ollama_client=ThinkingClient(),  # type: ignore[arg-type]
            history=[],
            emit=emit,
            enable_tools=False,
            persist_message=persist,
        )

    asyncio.run(run())
    response = TestClient(app).get(f"/api/chats/{chat_id}/messages")

    assert response.status_code == 200
    assistant = next(row for row in response.json() if row["role"] == "assistant")
    assert assistant["thinking"] == "private reasoning"
    assert isinstance(assistant["thinking_ms"], int)


def test_websocket_persists_thinking_fields_through_messages_api(
    tmp_path: Path, monkeypatch: Any
) -> None:
    init_db(
        db_url=f"sqlite:///{(tmp_path / 'thinking-ws-api.db').as_posix()}",
        default_project_path=tmp_path,
    )
    with Session(get_engine()) as session:
        chat = Chat(project_id=None, title="thinking reload", model="qwen")
        session.add(chat)
        session.commit()
        session.refresh(chat)
        chat_id = chat.id

    class ThinkingClient:
        def __init__(self, host: str) -> None:
            self.host = host
            self.script = ScriptedOllama(
                [[
                    {"message": {"thinking": "persisted by WebSocket"}},
                    {"message": {"content": "Visible after reload."}},
                ]]
            )

        async def check_model_supports_tools(self, _model: str) -> bool:
            return True

        async def chat_stream(
            self,
            model: str,
            messages: list[dict[str, Any]],
            tools: list[dict[str, Any]] | None = None,
            context_length: int = 32768,
        ) -> AsyncIterator[dict[str, Any]]:
            async for chunk in self.script.chat_stream(model, messages, tools, context_length):
                yield chunk

        async def aclose(self) -> None:
            pass

    monkeypatch.setattr("app.main.OllamaClient", ThinkingClient)
    monkeypatch.setattr("app.main._OLLAMA_CLIENTS", {})

    with TestClient(app) as test_client:
        with test_client.websocket_connect("/ws") as websocket:
            websocket.send_json(
                {
                    "type": "send_message",
                    "chat_id": chat_id,
                    "general_chat": True,
                    "model": "qwen",
                    "text": "think and save",
                }
            )
            while websocket.receive_json().get("type") != "done":
                pass

        response = test_client.get(f"/api/chats/{chat_id}/messages")
        for _ in range(20):
            assistant_rows = [row for row in response.json() if row["role"] == "assistant"]
            if assistant_rows and assistant_rows[0].get("thinking"):
                break
            time.sleep(0.02)
            response = test_client.get(f"/api/chats/{chat_id}/messages")

    assert response.status_code == 200
    assistant = next(row for row in response.json() if row["role"] == "assistant")
    assert assistant["thinking"] == "persisted by WebSocket"
    assert isinstance(assistant["thinking_ms"], int)


def test_ws_disconnect_cancels_agent_and_pending_approval_future(
    tmp_path: Path, monkeypatch: Any
) -> None:
    init_db(
        db_url=f"sqlite:///{(tmp_path / 'disconnect-approval.db').as_posix()}",
        default_project_path=tmp_path,
    )
    started = threading.Event()
    stopped = threading.Event()
    captured: dict[str, Any] = {}

    async def blocked_agent(**kwargs: Any) -> list[dict[str, Any]]:
        agent_task = asyncio.current_task()
        request_task = asyncio.create_task(
            kwargs["request_approval"](
                {
                    "call_id": "disconnect-call",
                    "tool_name": "run_command",
                    "args": {"cmd": "npm run test"},
                    "cmd": "npm run test",
                    "cwd": ".",
                }
            )
        )
        await asyncio.sleep(0)
        approval_map = next(
            cell.cell_contents
            for cell in kwargs["request_approval"].__closure__ or ()
            if isinstance(cell.cell_contents, dict)
            and any(
                isinstance(value, tuple)
                and len(value) == 2
                and isinstance(value[1], asyncio.Future)
                for value in cell.cell_contents.values()
            )
        )
        pending_future = next(value[1] for value in approval_map.values())
        captured.update(
            agent_task=agent_task,
            request_task=request_task,
            pending_future=pending_future,
            approval_map=approval_map,
        )
        started.set()
        try:
            await asyncio.Event().wait()
        finally:
            await asyncio.gather(request_task, return_exceptions=True)
            loop = asyncio.get_running_loop()
            loop.call_soon(
                lambda: captured.update(
                    live_agent_tasks=[
                        task
                        for task in asyncio.all_tasks(loop)
                        if task is agent_task
                    ]
                )
            )
            stopped.set()
        return []

    monkeypatch.setattr(
        "app.main.OllamaClient",
        lambda host: ScriptedOllama([[{"message": {"content": "unused"}}]]),
    )
    monkeypatch.setattr("app.main.run_react_loop", blocked_agent)
    monkeypatch.setattr("app.main._OLLAMA_CLIENTS", {})
    test_client = TestClient(app)
    test_client.post("/api/settings", json={"selected_model": "qwen"})

    with test_client.websocket_connect("/ws") as websocket:
        websocket.send_json(
            {
                "type": "send_message",
                "chat_id": 0,
                "general_chat": True,
                "model": "qwen",
                "text": "wait for approval",
            }
        )
        while websocket.receive_json().get("type") != "approval_request":
            pass
        assert started.wait(2)
        websocket.close()

    assert stopped.wait(2)
    assert captured["agent_task"].done()
    assert captured["request_task"].done()
    assert captured["pending_future"].cancelled()
    assert captured["approval_map"] == {}
    assert captured["live_agent_tasks"] == []


def test_websocket_endpoint_waits_for_orphan_agent_and_approval_cleanup(
    tmp_path: Path, monkeypatch: Any
) -> None:
    init_db(
        db_url=f"sqlite:///{(tmp_path / 'direct-ws-cleanup.db').as_posix()}",
        default_project_path=tmp_path,
    )
    captured: dict[str, Any] = {}

    class FakeWebSocket:
        headers = {"host": "testserver"}
        query_params: dict[str, str] = {}

        def __init__(self) -> None:
            self.client_state = SimpleNamespace(name="CONNECTED")
            self.incoming: asyncio.Queue[Any] = asyncio.Queue()
            self.approval_arrived = asyncio.Event()

        async def accept(self) -> None:
            pass

        async def receive_json(self) -> Any:
            payload = await self.incoming.get()
            if payload is None:
                self.client_state.name = "DISCONNECTED"
                raise WebSocketDisconnect()
            return payload

        async def send_json(self, payload: dict[str, Any]) -> None:
            if payload.get("type") == "approval_request":
                self.approval_arrived.set()

    class FakeClient:
        def __init__(self, host: str) -> None:
            self.host = host

        async def check_model_supports_tools(self, _model: str) -> bool:
            return True

    async def blocked_agent(**kwargs: Any) -> list[dict[str, Any]]:
        agent_task = asyncio.current_task()
        request_task = asyncio.create_task(
            kwargs["request_approval"](
                {
                    "call_id": "orphan-call",
                    "tool_name": "run_command",
                    "args": {"cmd": "npm run test"},
                    "cmd": "npm run test",
                    "cwd": ".",
                }
            )
        )
        await asyncio.sleep(0)
        approval_map = next(
            cell.cell_contents
            for cell in kwargs["request_approval"].__closure__ or ()
            if isinstance(cell.cell_contents, dict)
            and any(
                isinstance(value, tuple)
                and len(value) == 2
                and isinstance(value[1], asyncio.Future)
                for value in cell.cell_contents.values()
            )
        )
        captured.update(
            agent_task=agent_task,
            request_task=request_task,
            future=next(value[1] for value in approval_map.values()),
            approval_map=approval_map,
        )
        try:
            await asyncio.Event().wait()
        finally:
            await asyncio.gather(request_task, return_exceptions=True)
            await asyncio.sleep(0.05)
        return []

    async def exercise_disconnect() -> None:
        monkeypatch.setattr("app.main.OllamaClient", FakeClient)
        monkeypatch.setattr("app.main.run_react_loop", blocked_agent)
        monkeypatch.setattr("app.main._OLLAMA_CLIENTS", {})
        websocket = FakeWebSocket()
        endpoint_task = asyncio.create_task(websocket_endpoint(websocket))  # type: ignore[arg-type]
        await websocket.incoming.put(
            {
                "type": "send_message",
                "chat_id": 0,
                "general_chat": True,
                "model": "qwen",
                "text": "wait for approval",
            }
        )
        await asyncio.wait_for(websocket.approval_arrived.wait(), timeout=1)
        await websocket.incoming.put(None)
        await asyncio.sleep(0.01)
        endpoint_waited_for_cleanup = not endpoint_task.done()
        await asyncio.wait_for(endpoint_task, timeout=1)
        remaining_agent_tasks = [
            task for task in asyncio.all_tasks()
            if task.get_name().startswith("forge-agent:")
        ]
        captured["remaining_agent_tasks"] = remaining_agent_tasks
        captured["endpoint_waited_for_cleanup"] = endpoint_waited_for_cleanup

    asyncio.run(exercise_disconnect())

    assert captured["endpoint_waited_for_cleanup"]
    assert captured["agent_task"].done()
    assert captured["request_task"].done()
    assert captured["future"].cancelled()
    assert captured["approval_map"] == {}
    assert captured["remaining_agent_tasks"] == []


def test_cancel_during_slow_tool_capability_check_is_handled_within_100ms(
    tmp_path: Path, monkeypatch: Any
) -> None:
    init_db(
        db_url=f"sqlite:///{(tmp_path / 'slow-capability-check.db').as_posix()}",
        default_project_path=tmp_path,
    )
    check_started = threading.Event()
    check_cancelled = threading.Event()
    release_check = threading.Event()

    class SlowClient:
        def __init__(self, host: str) -> None:
            self.host = host

        async def check_model_supports_tools(self, _model: str) -> bool:
            check_started.set()
            try:
                await asyncio.to_thread(release_check.wait)
                return False
            except asyncio.CancelledError:
                check_cancelled.set()
                raise

    async def finish_agent(**kwargs: Any) -> list[dict[str, Any]]:
        await kwargs["emit"]({"type": "done", "chat_id": kwargs["chat_id"]})
        return []

    monkeypatch.setattr("app.main.OllamaClient", SlowClient)
    monkeypatch.setattr("app.main._OLLAMA_CLIENTS", {})
    monkeypatch.setattr("app.main.run_react_loop", finish_agent)
    test_client = TestClient(app)
    test_client.post("/api/settings", json={"selected_model": "qwen"})

    with test_client.websocket_connect("/ws") as websocket:
        websocket.send_json(
            {
                "type": "send_message",
                "chat_id": 0,
                "general_chat": True,
                "model": "qwen",
                "text": "cancel during preflight",
            }
        )
        assert check_started.wait(2)
        websocket.send_json({"type": "cancel", "chat_id": 0})
        cancelled_promptly = check_cancelled.wait(0.1)
        release_check.set()
        if not cancelled_promptly:
            while websocket.receive_json().get("type") != "done":
                pass

    assert cancelled_promptly


def test_lifespan_shares_and_closes_one_ollama_client(
    tmp_path: Path, monkeypatch: Any
) -> None:
    init_db(
        db_url=f"sqlite:///{(tmp_path / 'shared-client.db').as_posix()}",
        default_project_path=tmp_path,
    )
    created: list[Any] = []
    closed: list[Any] = []

    class SharedClient:
        def __init__(self, host: str) -> None:
            self.host = host
            created.append(self)

        async def check_model_supports_tools(self, _model: str) -> bool:
            return False

        async def chat_stream(
            self,
            model: str,
            messages: list[dict[str, Any]],
            tools: list[dict[str, Any]] | None = None,
            context_length: int = 32768,
        ) -> AsyncIterator[dict[str, Any]]:
            yield {"message": {"content": "ok"}}

        async def aclose(self) -> None:
            closed.append(self)

    monkeypatch.setattr("app.main.OllamaClient", SharedClient)
    monkeypatch.setattr("app.main._OLLAMA_CLIENTS", {})
    with TestClient(app) as test_client:
        with test_client.websocket_connect("/ws") as websocket:
            for text in ("first chat", "second chat"):
                websocket.send_json(
                    {
                        "type": "send_message",
                        "chat_id": 0,
                        "general_chat": True,
                        "model": "qwen",
                        "text": text,
                    }
                )
            done_count = 0
            while done_count < 2:
                done_count += websocket.receive_json().get("type") == "done"
        assert len(created) == 1

    assert closed == created
