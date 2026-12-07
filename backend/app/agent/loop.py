"""Manual ReAct agent loop for Forgegravity (no external agent frameworks)."""

from __future__ import annotations

import asyncio
import json
import re
import uuid
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

from app.agent.git_snapshots import create_git_snapshot, has_git_repo
from app.agent.prompts import AGENT_TOOL_SCHEMAS, SYSTEM_PROMPT
from app.agent.tools import (
    ToolExecutionError,
    edit_file,
    execute_read_only_tool,
    preview_edit_file_details,
    run_command,
)
from app.config import settings
from app.ollama_client import OllamaClient
from app.recommender import OllamaModelInfo, RecommendedModel, parse_params
from app.security import SecurityError, resolve_project_path, validate_command

EmitFn = Callable[[dict[str, Any]], Awaitable[None]]
ApprovalFn = Callable[[dict[str, Any]], Awaitable[dict[str, Any]]]

_CODING_KEYWORDS = (
    "fix",
    "refactor",
    "edit",
    "code",
    "bug",
    "debug",
    "implement",
    "patch",
    "write",
    "create",
    "test",
    "function",
    "class",
    "traceback",
    "إصلاح",
    "اصلح",
    "أصلح",
    "تعديل",
    "عدل",
    "عدّل",
    "برمجة",
    "كود",
    "خطأ",
    "تطوير",
    "تصحيح",
)


def smart_route(
    user_text: str,
    models: list[OllamaModelInfo | RecommendedModel | dict[str, Any]],
) -> tuple[str | None, str]:
    """Select the optimal tool-capable model based on prompt intent (coding vs general)."""
    eligible: list[dict[str, Any]] = []
    for m in models:
        if isinstance(m, dict):
            name = str(m.get("name") or "")
            supports_tools = bool(m.get("supports_tools", True))
            fit_class = str(m.get("fit_class") or "perfect")
            size_bytes = int(m.get("size_bytes") or 0)
            param_size = m.get("parameter_size")
        else:
            name = m.name
            supports_tools = bool(getattr(m, "supports_tools", True))
            fit_class = str(getattr(m, "fit_class", "perfect"))
            size_bytes = int(m.size_bytes or 0)
            param_size = m.parameter_size

        if not name or not supports_tools or fit_class == "no_tools":
            continue
        eligible.append(
            {
                "name": name,
                "fit_class": fit_class,
                "size_bytes": size_bytes,
                "params": parse_params(param_size, name),
            }
        )

    if not eligible:
        return None, "none"

    lower = user_text.lower()
    is_coding = any(kw in lower for kw in _CODING_KEYWORDS)

    fit_rank = {"perfect": 0, "tight": 1, "cpu_offload": 2, "too_big": 3}

    if is_coding:
        def coding_key(item: dict[str, Any]) -> tuple[int, int, float, int]:
            lname = item["name"].lower()
            is_coder = any(tok in lname for tok in ("coder", "codellama", "qwen3", "qwen2.5"))
            usable_penalty = 0 if item["fit_class"] in ("perfect", "tight") else 1
            return (
                usable_penalty,
                0 if is_coder else 1,
                -item["params"],
                -item["size_bytes"],
            )

        eligible.sort(key=coding_key)
        return eligible[0]["name"], "coding"

    def general_key(item: dict[str, Any]) -> tuple[int, float, int]:
        return (
            fit_rank.get(item["fit_class"], 2),
            item["params"],
            item["size_bytes"],
        )

    eligible.sort(key=general_key)
    return eligible[0]["name"], "general"


_KNOWN_TOOL_NAMES = {"list_dir", "read_file", "search_files", "edit_file", "run_command"}


def _parse_fallback_tool_calls(text: str) -> list[dict[str, Any]]:
    """Parse tool calls when a model emits raw JSON or <tool_call> tags in text content."""
    stripped = text.strip()
    if not stripped:
        return []

    candidates: list[str] = []
    # Extract <tool_call>...</tool_call> blocks if present
    tag_matches = re.findall(r"<tool_call>\s*(\{.*?\})\s*</tool_call>", stripped, re.DOTALL)
    if tag_matches:
        candidates.extend(tag_matches)
    else:
        # Strip optional markdown code fences
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", stripped, flags=re.IGNORECASE | re.DOTALL).strip()
        if cleaned.startswith("{") and cleaned.endswith("}"):
            candidates.append(cleaned)

    parsed: list[dict[str, Any]] = []
    for raw in candidates:
        try:
            obj = json.loads(raw)
        except json.JSONDecodeError:
            continue
        if not isinstance(obj, dict):
            continue
        name = obj.get("name")
        args = obj.get("arguments", {})
        if isinstance(name, str) and name in _KNOWN_TOOL_NAMES:
            if isinstance(args, str):
                try:
                    args = json.loads(args)
                except json.JSONDecodeError:
                    args = {}
            parsed.append({"name": name, "arguments": args if isinstance(args, dict) else {}})
    return parsed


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
    approval_mode: str = "ask",
    request_approval: ApprovalFn | None = None,
    turn_number: int = 1,
) -> list[dict[str, Any]]:
    """Run up to 20 ReAct iterations, streaming tokens, approvals, and tool calls over WebSocket.

    Returns the list of newly generated assistant/tool messages to persist.
    """
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": f"{SYSTEM_PROMPT}\n\nProject root: {project_root.name}"},
        *history,
        {"role": "user", "content": user_text},
    ]
    generated_messages: list[dict[str, Any]] = []
    had_tool_success = False
    turn_snapshot_sha: str | None = None
    git_warning_sent = False
    mode = approval_mode if approval_mode in ("ask", "auto", "yolo") else "ask"

    async def _ensure_turn_snapshot() -> str | None:
        nonlocal turn_snapshot_sha, git_warning_sent
        if turn_snapshot_sha is not None:
            return turn_snapshot_sha
        if not has_git_repo(project_root):
            if not git_warning_sent:
                git_warning_sent = True
                await emit(
                    {
                        "type": "git_warning",
                        "chat_id": chat_id,
                        "message": "Git repository is not initialized.",
                    }
                )
            return None
        sha = await asyncio.to_thread(create_git_snapshot, project_root, chat_id, turn_number)
        if sha:
            turn_snapshot_sha = sha
            await emit({"type": "snapshot", "chat_id": chat_id, "sha": sha})
        return turn_snapshot_sha

    for _iteration in range(settings.max_agent_iterations):
        if cancel_event and cancel_event.is_set():
            break

        await emit({"type": "mascot_state", "state": "thinking"})

        assistant_text_parts: list[str] = []
        pending_text_parts: list[str] = []
        flushed_text = False
        collected_tool_calls: list[dict[str, Any]] = []

        async for chunk in ollama_client.chat_stream(
            model=model,
            messages=messages,
            tools=AGENT_TOOL_SCHEMAS,
            context_length=context_length,
        ):
            if cancel_event and cancel_event.is_set():
                break

            delta, chunk_calls = _extract_chunk_fields(chunk)
            if delta:
                assistant_text_parts.append(delta)
                if not flushed_text:
                    pending_text_parts.append(delta)
                    preview = "".join(pending_text_parts).lstrip()
                    if preview:
                        could_be_fallback = preview[0] in "{<`"
                        still_plausible = True
                        if preview.startswith("<") and len(preview) >= 11 and not preview.startswith("<tool_call>"):
                            still_plausible = False
                        elif len(preview) > 200 and '"name"' not in preview and "<tool_call>" not in preview:
                            still_plausible = False

                        if not could_be_fallback or not still_plausible:
                            await emit({"type": "token", "chat_id": chat_id, "delta": "".join(pending_text_parts)})
                            pending_text_parts.clear()
                            flushed_text = True
                else:
                    await emit({"type": "token", "chat_id": chat_id, "delta": delta})
            if chunk_calls:
                collected_tool_calls.extend(chunk_calls)

        assistant_content = "".join(assistant_text_parts)

        if not collected_tool_calls and assistant_content:
            fallback_calls = _parse_fallback_tool_calls(assistant_content)
            if fallback_calls:
                collected_tool_calls.extend(fallback_calls)
                assistant_content = ""
                pending_text_parts.clear()

        if pending_text_parts:
            await emit({"type": "token", "chat_id": chat_id, "delta": "".join(pending_text_parts)})
            pending_text_parts.clear()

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
                if tool_name == "edit_file":
                    path = str(tool_args["path"])
                    old_text = str(tool_args["old_text"])
                    new_text = str(tool_args["new_text"])
                    preview = await asyncio.to_thread(
                        preview_edit_file_details, project_root, path, old_text, new_text
                    )
                    edited_content: str | None = None
                    if mode == "ask" and request_approval is not None:
                        decision_payload = await request_approval(
                            {
                                "call_id": call_id,
                                "tool_name": "edit_file",
                                "args": tool_args,
                                "path": path,
                                "diff": preview["diff"],
                                "old_content": preview["old_content"],
                                "new_content": preview["new_content"],
                            }
                        )
                        decision = str(decision_payload.get("decision") or "reject").lower()
                        if decision != "apply":
                            reject_msg = f"User rejected the edit to {path!r}."
                            await emit(
                                {
                                    "type": "tool_result",
                                    "call_id": call_id,
                                    "result": None,
                                    "error": reject_msg,
                                }
                            )
                            tool_msg = {
                                "role": "tool",
                                "content": f"Rejected: {reject_msg}",
                                "tool_call_id": call_id,
                            }
                            messages.append(tool_msg)
                            generated_messages.append(tool_msg)
                            continue
                        raw_edited = decision_payload.get("edited_content")
                        if isinstance(raw_edited, str):
                            edited_content = raw_edited

                    snap_sha = await _ensure_turn_snapshot()
                    edit_result = await asyncio.to_thread(
                        edit_file, project_root, path, old_text, new_text, edited_content
                    )
                    if snap_sha:
                        edit_result["snapshot_sha"] = snap_sha
                    result_str = json.dumps(edit_result, indent=2, ensure_ascii=False)
                elif tool_name == "run_command":
                    cmd = str(tool_args.get("cmd") or tool_args.get("command") or "")
                    cwd = str(tool_args.get("cwd") or ".")
                    try:
                        validate_command(cmd)
                        work_dir = resolve_project_path(project_root, cwd)
                    except SecurityError as sec_exc:
                        raise ToolExecutionError(str(sec_exc)) from sec_exc
                    if not work_dir.exists() or not work_dir.is_dir():
                        raise ToolExecutionError(f"Working directory does not exist: {cwd!r}")

                    if mode in ("ask", "auto") and request_approval is not None:
                        decision_payload = await request_approval(
                            {
                                "call_id": call_id,
                                "tool_name": "run_command",
                                "args": tool_args,
                                "cmd": cmd,
                                "cwd": cwd,
                            }
                        )
                        decision = str(decision_payload.get("decision") or "reject").lower()
                        if decision not in ("apply", "run"):
                            reject_msg = f"User rejected running command: {cmd!r}."
                            await emit(
                                {
                                    "type": "tool_result",
                                    "call_id": call_id,
                                    "result": None,
                                    "error": reject_msg,
                                }
                            )
                            tool_msg = {
                                "role": "tool",
                                "content": f"Rejected: {reject_msg}",
                                "tool_call_id": call_id,
                            }
                            messages.append(tool_msg)
                            generated_messages.append(tool_msg)
                            continue

                    cmd_result = await asyncio.to_thread(run_command, project_root, cmd, cwd, 60.0)
                    result_str = json.dumps(cmd_result, indent=2, ensure_ascii=False)
                else:
                    result = await asyncio.to_thread(
                        execute_read_only_tool, project_root, tool_name, tool_args
                    )
                    result_str = (
                        result
                        if isinstance(result, str)
                        else json.dumps(result, indent=2, ensure_ascii=False)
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
            except (ToolExecutionError, KeyError, TypeError) as exc:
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

    if turn_snapshot_sha:
        for msg in reversed(generated_messages):
            if msg.get("role") == "assistant":
                msg["snapshot_sha"] = turn_snapshot_sha
                break

    await emit({"type": "mascot_state", "state": "happy" if had_tool_success else "idle"})
    await emit({"type": "done", "chat_id": chat_id, "snapshot_sha": turn_snapshot_sha})
    return generated_messages
