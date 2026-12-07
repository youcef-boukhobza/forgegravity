"""M3.9 strict agentic file creation rules and long-code-block nudge tests."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

from app.agent.loop import run_react_loop
from app.agent.prompts import FALLBACK_TOOL_SYSTEM_PROMPT, SYSTEM_PROMPT
from app.agent.tools import get_tools_for_model


class _NudgeToCreateFileOllama:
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
        if turn == 1:
            long_code = "\n".join(f"line_{i} = {i}" for i in range(25))
            yield {"message": {"content": f"```python\n{long_code}\n```"}}
        elif turn == 2:
            yield {
                "message": {
                    "content": "",
                    "tool_calls": [
                        {
                            "function": {
                                "name": "create_file",
                                "arguments": {
                                    "path": "main.py",
                                    "content": "print('todo app ready')\n",
                                },
                            }
                        }
                    ],
                }
            }
        else:
            yield {"message": {"content": "Created main.py successfully."}}


def test_prompts_and_schemas_enforce_file_creation_tools() -> None:
    for prompt in (SYSTEM_PROMPT, FALLBACK_TOOL_SYSTEM_PROMPT):
        assert "YOU ARE AN AUTONOMOUS CODING AGENT" in prompt
        assert "RULE 1" in prompt
        assert "create_file" in prompt
        assert "edit_file" in prompt

    mode, schemas = get_tools_for_model("qwen2.5-coder:7b", True)
    assert mode == "native"
    names = {s["function"]["name"] for s in (schemas or [])}
    assert {"create_file", "write_file", "edit_file"}.issubset(names)


def test_nudge_forces_create_file_when_model_prints_long_code(tmp_path: Path) -> None:
    events: list[dict[str, Any]] = []
    client = _NudgeToCreateFileOllama()

    async def _emit(ev: dict[str, Any]) -> None:
        events.append(ev)

    asyncio.run(
        run_react_loop(
            chat_id=301,
            user_text="Build a todo app",
            project_root=tmp_path,
            model="qwen2.5-coder:7b",
            context_length=32768,
            ollama_client=client,  # type: ignore[arg-type]
            history=[],
            emit=_emit,
            approval_mode="yolo",
            enable_tools=True,
        )
    )

    assert len(client.calls) == 3
    assert any("RULE 1 & RULE 2 violation" in str(m.get("content", "")) for m in client.calls[1])
    assert (tmp_path / "main.py").read_text(encoding="utf-8") == "print('todo app ready')\n"
    assert any(ev.get("type") == "tool_call" and ev.get("name") == "create_file" for ev in events)


def test_show_me_the_code_skips_nudge(tmp_path: Path) -> None:
    events: list[dict[str, Any]] = []
    client = _NudgeToCreateFileOllama()

    async def _emit(ev: dict[str, Any]) -> None:
        events.append(ev)

    asyncio.run(
        run_react_loop(
            chat_id=302,
            user_text="Please show me the code for a quick snippet",
            project_root=tmp_path,
            model="qwen2.5-coder:7b",
            context_length=32768,
            ollama_client=client,  # type: ignore[arg-type]
            history=[],
            emit=_emit,
            approval_mode="yolo",
            enable_tools=True,
        )
    )

    assert len(client.calls) == 1
    assert not (tmp_path / "main.py").exists()
