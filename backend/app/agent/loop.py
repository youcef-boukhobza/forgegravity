"""Manual ReAct agent loop for Forgegravity (no external agent frameworks)."""

from __future__ import annotations

import asyncio
import json
import uuid
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

from app.agent.prompts import READ_ONLY_TOOL_SCHEMAS, SYSTEM_PROMPT
from app.agent.tools import ToolExecutionError, execute_read_only_tool
from app.config import settings
from app.ollama_client import OllamaClient

EmitFn = Callable[[dict[str, Any]], Awaitable[None]]


def _extract_chunk_fields(chunk: Any) -> tuple[str, list[dict[str, Any]]]:
    """Extract text delta and tool_calls from an Ollama stream chunk."""
    message = chunk.get("message") if isinstance(chunk, dict) else getattr(chunk, "message", None)
    if message is None:
        return "", []

    delta = (
        message.get("content", "")
        if isinstance(message, dict)
        else (getattr(message, "content", None) or "")
    )
    raw_calls = (
        message.get("tool_calls")
        if isinstance(message, dict)
        else getattr(message, "tool_calls", None)
    ) or []

    parsed_calls: list[dict[str, Any]] = []
    for call in raw_calls:
        fn = call.get("function") if isinstance(call, dict) else getattr(call, "function", None)
        if fn is None:
            continue
        name = fn.get("name") if isinstance(fn, dict) else getattr(fn, "name", None)
        args = fn.get("arguments", {}) if isinstance(fn, dict) else (getattr(fn, "arguments", None) or {})
        if isinstance(args, str):
            try:
                args = json.loads(args)
            except json.JSONDecodeError:
                args = {"raw": args}
        if name:
            parsed_calls.append({"name": name, "arguments": args})

    return delta, parsed_calls


async def run_react_loop(
    *,
    chat_id: int,
    user_text: str,
    project_root: Path,
    model: str,
    context_length: int,
    ollama_client: OllamaClient,
    history: list[dict[str, Any]],
    emit: EmitFn,
    cancel_event: asyncio.Event | None = None,
) -> list[dict[str, Any]]:
    """Run up to 20 ReAct iterations, streaming tokens and tool calls over WebSocket.

    Returns the list of newly generated assistant/tool messages to persist.
    """
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": f"{SYSTEM_PROMPT}\n\nProject root: {project_root.name}"},
        *history,
        {"role": "user", "content": user_text},
    ]
    generated_messages: list[dict[str, Any]] = []
    had_tool_success = False

    for _iteration in range(settings.max_agent_iterations):
        if cancel_event and cancel_event.is_set():
            break

        await emit({"type": "mascot_state", "state": "thinking"})

        assistant_text_parts: list[str] = []
        collected_tool_calls: list[dict[str, Any]] = []

        async for chunk in ollama_client.chat_stream(
            model=model,
            messages=messages,
            tools=READ_ONLY_TOOL_SCHEMAS,
            context_length=context_length,
        ):
            if cancel_event and cancel_event.is_set():
                break

            delta, chunk_calls = _extract_chunk_fields(chunk)
            if delta:
                assistant_text_parts.append(delta)
                await emit({"type": "token", "chat_id": chat_id, "delta": delta})
            if chunk_calls:
                collected_tool_calls.extend(chunk_calls)

        assistant_content = "".join(assistant_text_parts)

        if not collected_tool_calls:
            assistant_msg = {"role": "assistant", "content": assistant_content}
            messages.append(assistant_msg)
            generated_messages.append(assistant_msg)
            break

        assistant_msg = {
            "role": "assistant",
            "content": assistant_content,
            "tool_calls": [
                {
                    "type": "function",
                    "function": {"name": tc["name"], "arguments": tc["arguments"]},
                }
                for tc in collected_tool_calls
            ],
        }
        messages.append(assistant_msg)
        generated_messages.append(assistant_msg)

        for tc in collected_tool_calls:
            if cancel_event and cancel_event.is_set():
                break

            call_id = f"call_{uuid.uuid4().hex[:10]}"
            tool_name = tc["name"]
            tool_args = tc["arguments"]

            await emit({"type": "mascot_state", "state": "working"})
            await emit(
                {
                    "type": "tool_call",
                    "call_id": call_id,
                    "name": tool_name,
                    "args": tool_args,
                }
            )

            try:
                result = await asyncio.to_thread(
                    execute_read_only_tool, project_root, tool_name, tool_args
                )
                result_str = (
                    result if isinstance(result, str) else json.dumps(result, indent=2, ensure_ascii=False)
                )
                had_tool_success = True
                await emit(
                    {
                        "type": "tool_result",
                        "call_id": call_id,
                        "result": result_str,
                        "error": None,
                    }
                )
                tool_msg = {
                    "role": "tool",
                    "content": result_str,
                    "tool_call_id": call_id,
                }
            except ToolExecutionError as exc:
                err_msg = str(exc)
                await emit({"type": "mascot_state", "state": "confused"})
                await emit(
                    {
                        "type": "tool_result",
                        "call_id": call_id,
                        "result": None,
                        "error": err_msg,
                    }
                )
                tool_msg = {
                    "role": "tool",
                    "content": f"Error: {err_msg}",
                    "tool_call_id": call_id,
                }

            messages.append(tool_msg)
            generated_messages.append(tool_msg)

    await emit({"type": "mascot_state", "state": "happy" if had_tool_success else "idle"})
    await emit({"type": "done", "chat_id": chat_id})
    return generated_messages
