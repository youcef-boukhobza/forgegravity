"""M5.1 tests: prevent raw JSON tool-call leaks in stream and block duplicate tool calls."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

from app.agent.loop import _strip_tool_call_blocks, run_react_loop


class _ProsePlusJsonStreamOllama:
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
            for chunk in [
                "Creating main.py now.\n",
                '{"name": "create_file", ',
                '"arguments": {"path": "main.py", "content": "print(123)\\n"}}',
            ]:
                yield {"message": {"content": chunk}}
        else:
            yield {"message": {"content": "Done creating main.py."}}


class _DuplicateToolOllama:
    def __init__(self) -> None:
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
        if turn in (1, 2):
            yield {
                "message": {
                    "content": '{"name": "create_file", "arguments": {"path": "dup.py", "content": "x = 1"}}',
                    "tool_calls": [
                        {
                            "function": {
                                "name": "create_file",
                                "arguments": {"path": "dup.py", "content": "x = 1"},
                            }
                        }
                    ],
                }
            }
        else:
            yield {"message": {"content": "Created dup.py successfully."}}


class _ThoughtTaggedOllama:
    def __init__(self, chunks: list[str]) -> None:
        self.chunks = chunks

    async def chat_stream(
        self,
        model: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        context_length: int = 32768,
    ) -> AsyncIterator[dict[str, Any]]:
        for chunk in self.chunks:
            yield {"message": {"content": chunk}}


def test_prose_plus_raw_json_never_streams_json_tokens(tmp_path: Path) -> None:
    events: list[dict[str, Any]] = []
    client = _ProsePlusJsonStreamOllama()

    async def _emit(ev: dict[str, Any]) -> None:
        events.append(ev)

    msgs = asyncio.run(
        run_react_loop(
            chat_id=601,
            user_text="Build main.py",
            project_root=tmp_path,
            model="qwen2.5-coder:7b",
            context_length=32768,
            ollama_client=client,  # type: ignore[arg-type]
            history=[],
            emit=_emit,
            approval_mode="yolo",
            supports_native_tools=False,
        )
    )

    streamed = "".join(ev["delta"] for ev in events if ev.get("type") == "token")
    assert '"name"' not in streamed
    assert '"arguments"' not in streamed
    assert "Creating main.py now." in streamed
    assert (tmp_path / "main.py").read_text(encoding="utf-8") == "print(123)\n"
    assert all('"arguments"' not in str(m.get("content", "")) for m in msgs)


def test_tagged_reasoning_is_suppressed_before_streaming_and_tool_parsing(tmp_path: Path) -> None:
    events: list[dict[str, Any]] = []

    async def _emit(ev: dict[str, Any]) -> None:
        events.append(ev)

    msgs = asyncio.run(
        run_react_loop(
            chat_id=603,
            user_text="Create private.py",
            project_root=tmp_path,
            model="qwen2.5-coder:7b",
            context_length=32768,
            ollama_client=_ThoughtTaggedOllama(
                [
                    "<tho",
                    'ught>Private reasoning {"name": "create_file", "arguments": '
                    '{"path": "private.py", "content": "secret"}}.</th',
                    "ought>Done.",
                ]
            ),  # type: ignore[arg-type]
            history=[],
            emit=_emit,
            approval_mode="yolo",
            supports_native_tools=False,
        )
    )

    streamed = "".join(ev["delta"] for ev in events if ev.get("type") == "token")
    assert streamed == "Done."
    assert not (tmp_path / "private.py").exists()
    assert all("Private reasoning" not in str(message.get("content", "")) for message in msgs)


def test_unclosed_thought_tag_is_suppressed_at_end_of_stream(tmp_path: Path) -> None:
    events: list[dict[str, Any]] = []

    async def _emit(ev: dict[str, Any]) -> None:
        events.append(ev)

    msgs = asyncio.run(
        run_react_loop(
            chat_id=604,
            user_text="Answer briefly",
            project_root=tmp_path,
            model="qwen2.5-coder:7b",
            context_length=32768,
            ollama_client=_ThoughtTaggedOllama(["<thought>Private reasoning with no close"]),  # type: ignore[arg-type]
            history=[],
            emit=_emit,
            approval_mode="yolo",
            supports_native_tools=False,
        )
    )

    assert not any(ev.get("type") == "token" for ev in events)
    assert all("Private reasoning" not in str(message.get("content", "")) for message in msgs)


def test_duplicate_tool_call_guard_blocks_repeat_and_strips_native_json(tmp_path: Path) -> None:
    events: list[dict[str, Any]] = []
    client = _DuplicateToolOllama()

    async def _emit(ev: dict[str, Any]) -> None:
        events.append(ev)

    msgs = asyncio.run(
        run_react_loop(
            chat_id=602,
            user_text="Create dup.py",
            project_root=tmp_path,
            model="qwen2.5-coder:7b",
            context_length=32768,
            ollama_client=client,  # type: ignore[arg-type]
            history=[],
            emit=_emit,
            approval_mode="yolo",
            supports_native_tools=True,
        )
    )

    tool_calls = [ev for ev in events if ev.get("type") == "tool_call"]
    assert len(tool_calls) == 1
    streamed = "".join(ev["delta"] for ev in events if ev.get("type") == "token")
    assert '"name"' not in streamed
    assert '"arguments"' not in streamed
    assert any(
        "You already did this. Proceed to the next step." in str(m.get("content", ""))
        for m in client.calls[2]
    )
    assert all('"arguments"' not in str(m.get("content", "")) for m in msgs)


def test_strip_tool_call_blocks_preserves_normal_text() -> None:
    raw = 'Hello\n{"name": "create_file", "arguments": {"path": "a.py", "content": "1"}}\nAll set!'
    assert _strip_tool_call_blocks(raw) == "Hello\n\nAll set!"
