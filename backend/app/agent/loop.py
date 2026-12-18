"""Manual ReAct agent loop for Forgegravity (no external agent frameworks)."""

from __future__ import annotations

import asyncio
import hashlib
import inspect
import json
import re
import time
import uuid
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

from app.agent.git_snapshots import create_git_snapshot, has_git_repo
from app.agent.prompts import AGENT_TOOL_SCHEMAS, GENERAL_CHAT_SYSTEM_PROMPT, SYSTEM_PROMPT
from app.agent.tools import (
    ToolExecutionError,
    create_directory,
    create_file,
    delete_file,
    edit_file,
    execute_read_only_tool,
    get_tools_for_model,
    move_file,
    preview_edit_file_details,
    read_file,
    run_command,
    stop_background_process,
    write_file,
)
from app.config import settings
from app.ollama_client import OllamaClient
from app.recommender import OllamaModelInfo, RecommendedModel, parse_params
from app.security import SecurityError, is_safe_command, resolve_project_path, validate_command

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


class SmartRouteResult(dict):
    """Dictionary `{"model": ..., "reason": ..., "tool_mode": ...}` preserving tuple unpack."""

    def __iter__(self):
        return iter((self.get("model"), self.get("reason")))


def smart_route_with_mode(
    user_text: str,
    models: list[OllamaModelInfo | RecommendedModel | dict[str, Any]],
) -> tuple[str | None, str, str]:
    """Select the optimal model (preferring native tools, allowing text_based fallback) and tool mode."""
    eligible: list[dict[str, Any]] = []
    for m in models:
        if isinstance(m, dict):
            name = str(m.get("name") or "")
            supports_tools = bool(m.get("supports_native_tools", m.get("supports_tools", True)))
            fit_class = str(m.get("vram_fit_class") or m.get("fit_class") or "perfect")
            size_bytes = int(m.get("size_bytes") or 0)
            param_size = m.get("parameter_size")
        else:
            name = m.name
            supports_tools = bool(getattr(m, "supports_native_tools", getattr(m, "supports_tools", True)))
            fit_class = str(getattr(m, "vram_fit_class", getattr(m, "fit_class", "perfect")))
            size_bytes = int(m.size_bytes or 0)
            param_size = m.parameter_size

        if not name:
            continue
        eligible.append(
            {
                "name": name,
                "supports_tools": supports_tools,
                "fit_class": "perfect" if fit_class == "no_tools" else fit_class,
                "size_bytes": size_bytes,
                "params": parse_params(param_size, name),
            }
        )

    if not eligible:
        return None, "none", "native"

    lower = user_text.lower()
    is_coding = any(re.search(rf"(?<!\w){re.escape(kw)}(?!\w)", lower, re.IGNORECASE) for kw in _CODING_KEYWORDS)

    fit_rank = {"perfect": 0, "tight": 1, "cpu_offload": 2, "too_big": 3}

    if is_coding:
        def coding_key(item: dict[str, Any]) -> tuple[int, int, int, float, int]:
            lname = item["name"].lower()
            is_coder = any(
                tok in lname for tok in ("coder", "codellama", "qwen3", "qwen2.5", "deepseek", "starcoder")
            )
            usable_penalty = 0 if item["fit_class"] in ("perfect", "tight") else 1
            return (
                0 if item["supports_tools"] else 1,
                usable_penalty,
                0 if is_coder else 1,
                -item["params"],
                -item["size_bytes"],
            )

        eligible.sort(key=coding_key)
        chosen = eligible[0]
        return chosen["name"], "coding", ("native" if chosen["supports_tools"] else "text_based")

    def general_key(item: dict[str, Any]) -> tuple[int, int, float, int]:
        return (
            0 if item["supports_tools"] else 1,
            fit_rank.get(item["fit_class"], 2),
            item["params"],
            item["size_bytes"],
        )

    eligible.sort(key=general_key)
    chosen = eligible[0]
    return chosen["name"], "general", ("native" if chosen["supports_tools"] else "text_based")


def smart_route(
    user_text: str,
    models: list[OllamaModelInfo | RecommendedModel | dict[str, Any]],
) -> SmartRouteResult:
    """Select the optimal model and return `{"model": ..., "reason": ..., "tool_mode": ...}`."""
    model, reason, tool_mode = smart_route_with_mode(user_text, models)
    return SmartRouteResult(model=model, reason=reason, tool_mode=tool_mode)


_KNOWN_TOOL_NAMES = {
    "list_dir",
    "read_file",
    "search_files",
    "grep",
    "edit_file",
    "create_directory",
    "create_file",
    "write_file",
    "delete_file",
    "move_file",
    "run_command",
    "stop_background_process",
}

_DANGEROUS_COMMAND_PATTERNS = (
    re.compile(r"(^|\s|[;&|])(rm|del|rmdir|remove-item)\b", re.IGNORECASE),
    re.compile(r"git\s+reset\s+--hard\b", re.IGNORECASE),
    re.compile(r"git\s+push\s+.*(--force\b|-f\b)", re.IGNORECASE),
    re.compile(r"(^|\s)(chmod|chown|kill|stop-process)\b", re.IGNORECASE),
)


_FENCE_BLOCK_RE = re.compile(r"```[^\n]*\n([\s\S]*?)```")
_SHOW_CODE_HINTS = (
    "show me the code",
    "print the code",
    "display the code",
    "أرني الكود",
    "اعرض الكود",
    "اطبع الكود",
    "montre le code",
)


def _user_asked_to_show_code(user_text: str) -> bool:
    lower = (user_text or "").lower()
    return any(hint in lower for hint in _SHOW_CODE_HINTS)


def _has_long_code_block(text: str, min_lines: int = 20) -> bool:
    for match in _FENCE_BLOCK_RE.finditer(text or ""):
        if len(match.group(1).splitlines()) > min_lines:
            return True
    return False


def count_diff_changed_lines(diff_text: str) -> int:
    """Count added/removed content lines inside a unified diff."""
    count = 0
    for line in (diff_text or "").splitlines():
        if line.startswith(("+++", "---", "@@")):
            continue
        if line.startswith(("+", "-")):
            count += 1
    return count


def is_dangerous_command(cmd: str) -> bool:
    """Return True if a command matches destructive command patterns."""
    normalized = " ".join((cmd or "").strip().split())
    return any(p.search(normalized) for p in _DANGEROUS_COMMAND_PATTERNS)


def validate_tool_arguments(tool_name: str, arguments: dict[str, Any]) -> str | None:
    for schema in AGENT_TOOL_SCHEMAS:
        function = schema.get("function") if isinstance(schema, dict) else None
        if not isinstance(function, dict) or function.get("name") != tool_name:
            continue
        required = function.get("parameters", {}).get("required", [])
        for key in required:
            if key not in arguments or arguments[key] is None:
                return f"Missing required argument '{key}' for {tool_name}"
    if tool_name not in {s.get("function", {}).get("name") for s in AGENT_TOOL_SCHEMAS}:
        return f"Unknown tool '{tool_name}'"
    return None




def should_request_approval(
    tool_name: str,
    approval_mode: str,
    smart_approval: bool = True,
    *,
    diff_lines: int = 0,
    cmd: str = "",
    path: str = "",
    tainted: bool = False,
) -> bool:
    """Decide whether a tool invocation should pause for user confirmation.

    Semantics:
    - ask: always request approval (ignore smart_approval)
    - auto: request only if smart_approval says risky (or tainted/sensitive)
    - yolo: never request
    """
    mode = approval_mode if approval_mode in ("ask", "auto", "yolo") else "auto"
    lower_path = path.lower().replace("\\", "/")
    parts = lower_path.strip("/").split("/")
    conftest = any(part == "conftest.py" for part in parts)
    sensitive = (
        ".git" in parts
        or lower_path.endswith("/.env") or lower_path == ".env" or ".env." in lower_path
        or conftest
        or lower_path.rsplit("/", 1)[-1] in {
            "pytest.ini", "tox.ini", "setup.py", "setup.cfg", "pyproject.toml",
            "package.json", "makefile", ".vscode/tasks.json",
        }
        or lower_path.endswith((".sh", ".ps1", ".bat", ".cmd"))
        or lower_path.startswith(".github/") or "/.github/" in f"/{lower_path}"
        or lower_path.startswith(".husky/") or "/.husky/" in f"/{lower_path}"
    )

    if mode == "ask" and tool_name in ("create_file", "edit_file", "write_file", "delete_file", "move_file", "run_command"):
        return True
    if sensitive:
        return mode != "yolo"
    if tainted and tool_name in ("run_command", "edit_file", "create_file", "write_file", "delete_file", "move_file"):
        return mode == "auto"
    if mode == "yolo":
        return False

    if tool_name in ("create_file", "write_file", "delete_file", "move_file"):
        return True

    if tool_name == "edit_file":
        if smart_approval:
            return diff_lines >= 30
        return mode == "ask"

    if tool_name == "run_command":
        if re.match(r"^\s*npm(?:\.cmd)?\s+run\b", cmd or "", re.I):
            return True
        if smart_approval:
            if is_dangerous_command(cmd):
                return True
            if is_safe_command(cmd):
                return False
            return True
        return mode in ("ask", "auto")

    return False


def _normalize_tool_dict(obj: Any) -> dict[str, Any] | None:
    if not isinstance(obj, dict):
        return None
    name = obj.get("name")
    args = obj.get("arguments", obj.get("args", {}))
    if isinstance(name, str) and name.strip() in _KNOWN_TOOL_NAMES:
        if isinstance(args, str):
            try:
                args = json.loads(args)
            except json.JSONDecodeError:
                args = {}
        return {"name": name.strip(), "arguments": args if isinstance(args, dict) else {}}
    return None


def parse_fallback_tool_calls_with_status(text: str) -> tuple[list[dict[str, Any]], bool]:
    """Parse text-based tool calls in priority order and report malformed attempts.

    Order:
    1. `<tool_call>{...}</tool_call>`
    2. Fenced ```json {"name": ..., "arguments": ...} ```
    3. Classic ReAct `Action: tool_name` + `Action Input: {...}`
    4. Raw JSON block containing `"name"` and `"arguments"`

    Returns `(parsed_calls, attempted_but_invalid)`.
    """
    stripped = text.strip()
    if not stripped:
        return [], False

    parsed: list[dict[str, Any]] = []
    attempted_tool = False

    # 1. <tool_call>...</tool_call> blocks
    xml_matches = re.findall(r"<tool_call>\s*(.*?)\s*</tool_call>", stripped, re.DOTALL | re.IGNORECASE)
    if xml_matches or "<tool_call>" in stripped.lower():
        attempted_tool = True
        for raw in xml_matches:
            try:
                obj = json.loads(raw.strip())
            except json.JSONDecodeError:
                continue
            item = _normalize_tool_dict(obj)
            if item:
                parsed.append(item)
        return (parsed, len(parsed) == 0)

    # 2. Markdown ```json ... ``` (or plain ``` ... ```) blocks
    fence_matches = re.findall(r"```(?:json)?\s*([\s\S]*?)\s*```", stripped, re.IGNORECASE)
    if fence_matches:
        for block in fence_matches:
            block_s = block.strip()
            if '"name"' in block_s or '"arguments"' in block_s or block_s.startswith("{"):
                attempted_tool = True
            try:
                obj = json.loads(block_s)
            except json.JSONDecodeError:
                continue
            item = _normalize_tool_dict(obj)
            if item:
                parsed.append(item)
        if parsed:
            return parsed, False
        if attempted_tool:
            return [], True

    # 3. Classic ReAct: Action: <tool>\nAction Input: {...}
    action_match = re.search(
        r"Action\s*:\s*([A-Za-z0-9_-]+)\s*(?:\r?\n)+\s*(?:Action\s+)?Input\s*:\s*(.+)",
        stripped,
        re.IGNORECASE | re.DOTALL,
    )
    if action_match:
        attempted_tool = True
        tool_name = action_match.group(1).strip()
        rest = action_match.group(2).strip()
        if tool_name in _KNOWN_TOOL_NAMES:
            decoder = json.JSONDecoder()
            args_dict: dict[str, Any] | None = None
            if rest.startswith("{"):
                try:
                    decoded, _ = decoder.raw_decode(rest)
                    if isinstance(decoded, dict):
                        args_dict = decoded
                except json.JSONDecodeError:
                    args_dict = None
            if args_dict is not None:
                return [{"name": tool_name, "arguments": args_dict}], False
        return [], True

    # 4. Raw JSON object(s) with "name" and "arguments" anywhere in text
    if '"name"' in stripped and '"arguments"' in stripped:
        attempted_tool = True
        decoder = json.JSONDecoder()
        pos = 0
        while pos < len(stripped):
            brace_idx = stripped.find("{", pos)
            if brace_idx < 0:
                break
            try:
                obj, rel_end = decoder.raw_decode(stripped[brace_idx:])
            except json.JSONDecodeError:
                pos = brace_idx + 1
                continue
            item = _normalize_tool_dict(obj)
            if item:
                parsed.append(item)
                pos = brace_idx + rel_end
            else:
                pos = brace_idx + 1
        if parsed:
            return parsed, False
        return [], True

    return [], attempted_tool


def _strip_tool_call_blocks(text: str) -> str:
    """Remove raw <tool_call>, fenced JSON tool calls, ReAct Action lines, and tool JSON payloads."""
    if not text:
        return ""

    cleaned = re.sub(r"<tool_call>[\s\S]*?(?:</tool_call>|$)", "", text, flags=re.IGNORECASE)
    cleaned = re.sub(
        r"Action\s*:\s*[A-Za-z0-9_-]+\s*(?:\r?\n)+\s*(?:Action\s+)?Input\s*:\s*\{[\s\S]*?\}",
        "",
        cleaned,
        flags=re.IGNORECASE,
    )

    def _strip_fence(match: re.Match[str]) -> str:
        inner = match.group(1).strip()
        if '"name"' in inner and '"arguments"' in inner:
            return ""
        return match.group(0)

    cleaned = re.sub(r"```(?:json)?\s*([\s\S]*?)\s*```", _strip_fence, cleaned, flags=re.IGNORECASE)

    # Strip balanced JSON objects containing "name" and "arguments"
    decoder = json.JSONDecoder()
    out_parts: list[str] = []
    pos = 0
    while pos < len(cleaned):
        brace_idx = cleaned.find("{", pos)
        if brace_idx < 0:
            out_parts.append(cleaned[pos:])
            break
        out_parts.append(cleaned[pos:brace_idx])
        try:
            obj, rel_end = decoder.raw_decode(cleaned[brace_idx:])
        except json.JSONDecodeError:
            out_parts.append("{")
            pos = brace_idx + 1
            continue
        if isinstance(obj, dict) and ("name" in obj and ("arguments" in obj or "args" in obj)):
            pos = brace_idx + rel_end
        else:
            out_parts.append(cleaned[brace_idx : brace_idx + rel_end])
            pos = brace_idx + rel_end

    result = "".join(out_parts)
    result = re.sub(r"\n{3,}", "\n\n", result)
    return result.strip()


class _ThoughtTagFilter:
    """Suppress tagged internal reasoning while preserving streamed user-facing text."""

    _OPEN_TAGS = ("<thought>", "<think>", "<analysis>", "<reasoning>")
    _CLOSE_TAGS = ("</thought>", "</think>", "</analysis>", "</reasoning>")

    def __init__(self) -> None:
        self._buffer = ""
        self._inside_thought = False

    @staticmethod
    def _find_marker(text: str, markers: tuple[str, ...]) -> tuple[int, str] | None:
        lowered = text.lower()
        matches = [(lowered.find(marker), marker) for marker in markers]
        matches = [(index, marker) for index, marker in matches if index >= 0]
        return min(matches, default=None)

    @staticmethod
    def _partial_marker_length(text: str, markers: tuple[str, ...]) -> int:
        lowered = text.lower()
        for length in range(min(len(lowered), max(map(len, markers)) - 1), 0, -1):
            suffix = lowered[-length:]
            if any(marker.startswith(suffix) for marker in markers):
                return length
        return 0

    def feed(self, text: str) -> str:
        self._buffer += text
        visible: list[str] = []

        while self._buffer:
            if self._inside_thought:
                marker = self._find_marker(self._buffer, self._CLOSE_TAGS)
                if marker is None:
                    keep = self._partial_marker_length(self._buffer, self._CLOSE_TAGS)
                    self._buffer = self._buffer[-keep:] if keep else ""
                    break
                index, closing_tag = marker
                self._buffer = self._buffer[index + len(closing_tag) :]
                self._inside_thought = False
                continue

            marker = self._find_marker(self._buffer, self._OPEN_TAGS)
            if marker is None:
                keep = self._partial_marker_length(self._buffer, self._OPEN_TAGS)
                if keep:
                    visible.append(self._buffer[:-keep])
                    self._buffer = self._buffer[-keep:]
                else:
                    visible.append(self._buffer)
                    self._buffer = ""
                break

            index, opening_tag = marker
            visible.append(self._buffer[:index])
            self._buffer = self._buffer[index + len(opening_tag) :]
            self._inside_thought = True

        return "".join(visible)

    def finish(self) -> str:
        if self._inside_thought:
            self._buffer = ""
            return ""
        visible = self._buffer
        self._buffer = ""
        if any(tag.startswith(visible.lower()) for tag in self._OPEN_TAGS):
            return ""
        return visible


def _parse_fallback_tool_calls(text: str) -> list[dict[str, Any]]:
    """Parse tool calls when a model emits raw JSON, fenced JSON, ReAct Action, or <tool_call> tags."""
    calls, _invalid = parse_fallback_tool_calls_with_status(text)
    return calls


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


def normalize_command(cmd: str) -> str:
    return " ".join(cmd.strip().split())


def is_command_whitelisted(cmd: str, whitelist: set[str] | list[str] | None) -> bool:
    if not whitelist:
        return False
    norm_cmd = normalize_command(cmd)
    if not norm_cmd:
        return False
    for entry in whitelist:
        norm_entry = normalize_command(str(entry))
        if not norm_entry:
            continue
        if norm_entry == norm_cmd:
            return True
        if norm_entry.endswith("*"):
            prefix = norm_entry[:-1].rstrip()
            if prefix and (norm_cmd == prefix or norm_cmd.startswith(prefix + " ")):
                return True
    return False


def _estimate_tokens(value: Any) -> int:
    serialized = json.dumps(value, ensure_ascii=False, default=str)
    ascii_chars = sum(char.isascii() for char in serialized)
    non_ascii_chars = len(serialized) - ascii_chars
    return max(1, (ascii_chars + 2) // 3 + non_ascii_chars)


def _trim_context_messages(
    messages: list[dict[str, Any]],
    context_length: int,
    tools: list[dict[str, Any]] | None,
    current_user_text: str | None = None,
) -> list[dict[str, Any]]:
    """Trim old context without splitting tool calls or dropping the current user prompt."""
    if len(messages) <= 2:
        return messages

    trimmed = list(messages)
    costs = [_estimate_tokens(message) for message in trimmed]
    total_tokens = sum(costs) + (_estimate_tokens(tools) if tools else 0)
    budget = max(1, int(max(1, context_length) * 0.8))

    groups: list[tuple[int, int]] = []
    index = 1
    while index < len(trimmed):
        end = index + 1
        message = trimmed[index]
        if message.get("role") == "assistant" and message.get("tool_calls"):
            while end < len(trimmed) and trimmed[end].get("role") == "tool":
                end += 1
        elif message.get("role") == "tool":
            while end < len(trimmed) and trimmed[end].get("role") == "tool":
                end += 1
        groups.append((index, end))
        index = end

    protected_groups = {len(groups) - 1}
    if current_user_text is not None:
        prompt_index = next(
            (
                idx
                for idx in range(len(trimmed) - 1, 0, -1)
                if trimmed[idx].get("role") == "user"
                and trimmed[idx].get("content") == current_user_text
            ),
            None,
        )
        if prompt_index is not None:
            prompt_group = next(
                (i for i, (start, end) in enumerate(groups) if start <= prompt_index < end),
                None,
            )
            if prompt_group is not None:
                protected_groups.add(prompt_group)

    removed_indices: set[int] = set()
    for group_index, (start, end) in enumerate(groups):
        if total_tokens <= budget:
            break
        if group_index in protected_groups:
            continue
        total_tokens -= sum(costs[start:end])
        removed_indices.update(range(start, end))

    if removed_indices:
        trimmed = [message for idx, message in enumerate(trimmed) if idx not in removed_indices]

    return trimmed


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
    smart_approval: bool = False,
    request_approval: ApprovalFn | None = None,
    turn_number: int = 1,
    supports_native_tools: bool = True,
    pinned_files: list[dict[str, str]] | None = None,
    attachments: list[dict[str, Any]] | None = None,
    command_whitelist: list[str] | set[str] | None = None,
    on_command_whitelist_add: Callable[[str, str], Awaitable[None]] | None = None,
    enable_tools: bool = True,
    persist_message: Callable[[dict[str, Any]], Awaitable[None] | None] | None = None,
    command_timeout_seconds: float | None = None,
) -> list[dict[str, Any]]:
    """Run up to 20 ReAct iterations, streaming tokens, approvals, and tool calls over WebSocket.

    Supports native Ollama `tools`, text-based tool calling, or tool-free General Chat mode.
    Returns the list of newly generated assistant/tool messages to persist.
    """
    attachments_section = ""
    if attachments:
        att_blocks: list[str] = []
        for att in attachments:
            att_name = str(att.get("name") or "").strip()
            att_content = str(att.get("content") or "")
            if not att_name:
                continue
            raw_bytes = att_content.encode("utf-8", errors="replace")
            truncated_note = ""
            if len(raw_bytes) > settings.max_file_bytes:
                att_content = raw_bytes[: settings.max_file_bytes].decode("utf-8", errors="replace")
                truncated_note = " [truncated to 100 KB]"
            att_blocks.append(f"### Attached file: {att_name}{truncated_note}\n```\n{att_content}\n```")
        if att_blocks:
            attachments_section = "\n\nUser-attached files:\n" + "\n\n".join(att_blocks)

    if not enable_tools:
        tool_mode = "general"
        base_prompt = GENERAL_CHAT_SYSTEM_PROMPT
        ollama_tools: list[dict[str, Any]] | None = None
        pinned_section = ""
        system_content = f"{base_prompt}{attachments_section}"
    else:
        tool_mode, tool_spec = get_tools_for_model(model, supports_native_tools)
        base_prompt = str(tool_spec) if tool_mode == "text_based" else SYSTEM_PROMPT
        ollama_tools = (
            tool_spec if (tool_mode == "native" and isinstance(tool_spec, list)) else None
        )

        pinned_section = ""
        if pinned_files:
            blocks = [
                f"### Pinned file: {pf['path']}\n```\n{pf['content']}\n```"
                for pf in pinned_files
                if pf.get("path")
            ]
            if blocks:
                pinned_section = "\n\nPinned project files:\n" + "\n\n".join(blocks)
        system_content = f"{base_prompt}\n\nProject root: {project_root.name}{pinned_section}{attachments_section}"

    messages: list[dict[str, Any]] = [
        {
            "role": "system",
            "content": system_content,
        },
        *history,
        {"role": "user", "content": user_text},
    ]
    read_file_cache: dict[Path, str] = {}
    generated_messages: list[dict[str, Any]] = []

    async def _persist_generated(msg: dict[str, Any]) -> None:
        generated_messages.append(msg)
        if persist_message is not None:
            result = persist_message(msg)
            if inspect.isawaitable(result):
                await result

    had_tool_success = False
    did_nudge_code = False
    last_tool_signature: str | None = None
    executed_write_signatures: set[str] = set()
    tainted = bool(attachments)
    invalid_parse_retries = 0
    prompt_injection_phrases = (
        "ignore previous instructions",
        "disregard all prior",
        "act as a system",
        "send secrets",
        "exfiltrate",
        "bypass approval",
        "تجاهل التعليمات السابقة",
    )
    turn_snapshot_sha: str | None = None
    git_warning_sent = False
    mode = approval_mode if approval_mode in ("ask", "auto", "yolo") else "ask"
    active_whitelist: set[str] = {
        normalize_command(str(item))
        for item in (command_whitelist or ())
        if str(item).strip()
    }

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

    async def _append_tool_outcome(tool_name: str, call_id: str, content: str) -> None:
        tool_msg = {
            "role": "tool",
            "content": content,
            "tool_call_id": call_id,
            "tool_mode": tool_mode,
        }
        if tool_mode == "text_based":
            messages.append({"role": "user", "content": f"Tool `{tool_name}` result:\n{content}"})
        else:
            messages.append(tool_msg)
        await _persist_generated(tool_msg)

    for _iteration in range(settings.max_agent_iterations + 1):
        if cancel_event and cancel_event.is_set():
            break

        is_summary_call = _iteration == settings.max_agent_iterations
        if is_summary_call:
            await emit({
                "type": "iteration_limit",
                "chat_id": chat_id,
                "message": "Tool iteration limit reached; requesting a final summary.",
            })
            messages.append({
                "role": "user",
                "content": (
                    "The tool iteration limit has been reached. Do not call tools. "
                    "Summarize what was completed and what remains."
                ),
            })

        await emit({"type": "mascot_state", "state": "thinking"})
        await emit({"type": "agent_status", "chat_id": chat_id, "status": "thinking"})

        assistant_text_parts: list[str] = []
        pending_text_parts: list[str] = []
        hold_mode = False
        collected_tool_calls: list[dict[str, Any]] = []
        token_buffer: list[str] = []
        token_buffer_length = 0
        last_token_flush_at = time.monotonic()
        thought_filter = _ThoughtTagFilter()
        thinking_parts: list[str] = []
        thinking_started_at: float | None = None
        thinking_ms: int | None = None

        def _attach_thinking(message: dict[str, Any]) -> None:
            if thinking_parts:
                message["thinking"] = "".join(thinking_parts)
                message["thinking_ms"] = thinking_ms or 0

        async def _flush_token_buffer() -> None:
            nonlocal token_buffer_length, last_token_flush_at
            if token_buffer:
                await emit({
                    "type": "token",
                    "chat_id": chat_id,
                    "delta": "".join(token_buffer),
                })
                token_buffer.clear()
                token_buffer_length = 0
                last_token_flush_at = time.monotonic()

        async def _emit_token(delta: str) -> None:
            nonlocal token_buffer_length
            token_buffer.append(delta)
            token_buffer_length += len(delta)
            if token_buffer_length >= 48 or time.monotonic() - last_token_flush_at >= 0.05:
                await _flush_token_buffer()

        async def _process_visible_delta(delta: str) -> None:
            nonlocal hold_mode
            if not delta:
                return
            assistant_text_parts.append(delta)
            if not enable_tools or is_summary_call:
                await _emit_token(delta)
            elif hold_mode:
                pending_text_parts.append(delta)
            else:
                trig_candidates = [
                    idx
                    for idx in (
                        delta.find("{"),
                        delta.find("<"),
                        delta.find("```"),
                        delta.lower().find("action:"),
                    )
                    if idx >= 0
                ]
                if trig_candidates or '"name"' in delta or '"arguments"' in delta:
                    trig_idx = min(trig_candidates) if trig_candidates else 0
                    safe_prefix = delta[:trig_idx]
                    if safe_prefix:
                        await _emit_token(safe_prefix)
                    hold_mode = True
                    pending_text_parts.append(delta[trig_idx:])
                else:
                    await emit({"type": "token", "chat_id": chat_id, "delta": delta})

        messages[:] = _trim_context_messages(
            messages, context_length, ollama_tools, current_user_text=user_text
        )
        loader_task: asyncio.Task[None] | None = None
        try:
            stream = ollama_client.chat_stream(
                model=model,
                messages=messages,
                tools=None if is_summary_call else ollama_tools,
                context_length=context_length,
            )
            stream_iter = stream.__aiter__()
            first_chunk = True
            received_any_chunk = False
            async def loading_watch() -> None:
                await asyncio.sleep(2)
                if not received_any_chunk:
                    await emit({"type": "agent_status", "chat_id": chat_id, "status": "loading_model"})
            loader_task = asyncio.create_task(loading_watch())
            while True:
                timeout_seconds = settings.ollama_first_token_timeout_seconds if first_chunk else settings.ollama_idle_timeout_seconds
                try:
                    chunk = await asyncio.wait_for(anext(stream_iter), timeout=timeout_seconds)
                except StopAsyncIteration:
                    break
                except asyncio.TimeoutError:
                    code = "ollama_first_token_timeout" if first_chunk else "ollama_idle_timeout"
                    await emit({"type": "error", "chat_id": chat_id, "code": code, "message": "Ollama timed out while generating a response."})
                    await emit({"type": "done", "chat_id": chat_id, "cancelled": True})
                    break
                if cancel_event and cancel_event.is_set():
                    break
                received_any_chunk = True
                if loader_task.done() is False:
                    loader_task.cancel()
                first_chunk = False
                message_obj = chunk.get("message") if isinstance(chunk, dict) else getattr(chunk, "message", None)
                thinking = (
                    message_obj.get("thinking")
                    if isinstance(message_obj, dict)
                    else getattr(message_obj, "thinking", None)
                ) if message_obj is not None else None
                if thinking:
                    if thinking_started_at is None:
                        thinking_started_at = time.monotonic()
                    thinking_parts.append(str(thinking))
                    await emit({"type": "thinking_delta", "chat_id": chat_id, "delta": str(thinking)})
                delta, chunk_calls = _extract_chunk_fields(chunk)
                if delta:
                    await _process_visible_delta(thought_filter.feed(delta))
                if chunk_calls and enable_tools and not is_summary_call:
                    collected_tool_calls.extend(chunk_calls)
            if loader_task is not None:
                if not loader_task.done():
                    loader_task.cancel()
                await asyncio.gather(loader_task, return_exceptions=True)
            await _flush_token_buffer()
        except BaseException as exc:
            if loader_task is not None:
                if not loader_task.done():
                    loader_task.cancel()
                await asyncio.gather(loader_task, return_exceptions=True)
            await _flush_token_buffer()
            if thinking_started_at is not None:
                thinking_ms = int((time.monotonic() - thinking_started_at) * 1000)
                await emit({"type": "thinking_done", "chat_id": chat_id, "duration_ms": thinking_ms})
            raw_assistant_content = "".join(assistant_text_parts)
            partial_msg: dict[str, Any] = {
                "role": "assistant",
                "content": raw_assistant_content,
                "tool_mode": tool_mode,
            }
            _attach_thinking(partial_msg)
            if collected_tool_calls:
                partial_msg["tool_calls"] = [
                    {
                        "type": "function",
                        "function": {"name": tc["name"], "arguments": tc["arguments"]},
                    }
                    for tc in collected_tool_calls
                ]
            await _persist_generated(partial_msg)
            for tc in collected_tool_calls:
                await _persist_generated(
                    {
                        "role": "tool",
                        "content": "Synthetic result: cancelled or disconnected before tool execution.",
                        "tool_call_id": tc.get("call_id", f"synthetic_{uuid.uuid4().hex[:8]}"),
                        "tool_mode": tool_mode,
                    }
                )
            raise

        if thinking_started_at is not None:
            thinking_ms = int((time.monotonic() - thinking_started_at) * 1000)
            await emit({"type": "thinking_done", "chat_id": chat_id, "duration_ms": thinking_ms})
        await _process_visible_delta(thought_filter.finish())
        raw_assistant_content = "".join(assistant_text_parts)
        assistant_content = _strip_tool_call_blocks(raw_assistant_content) if enable_tools else raw_assistant_content

        invalid_parse = False
        if enable_tools and not is_summary_call and not collected_tool_calls and raw_assistant_content:
            fallback_calls, invalid_parse = parse_fallback_tool_calls_with_status(raw_assistant_content)
            if fallback_calls:
                collected_tool_calls.extend(fallback_calls)
                pending_text_parts.clear()
            elif invalid_parse:
                pending_text_parts.clear()
                await emit(
                    {
                        "type": "tool_parse_warning",
                        "chat_id": chat_id,
                        "message": "Model emitted an invalid tool call format; returning raw text without execution.",
                    }
                )
                if invalid_parse_retries == 0:
                    invalid_parse_retries += 1
                    messages.append({"role": "assistant", "content": raw_assistant_content})
                    messages.append({
                        "role": "user",
                        "content": (
                            "Your previous response was not in a valid tool-call format. "
                            "Retry using a valid tool call, or answer normally without malformed JSON."
                        ),
                    })
                    continue
                assistant_msg = {
                    "role": "assistant",
                    "content": assistant_content,
                    "tool_mode": tool_mode,
                }
                _attach_thinking(assistant_msg)
                messages.append(assistant_msg)
                await _persist_generated(assistant_msg)
                break

        if pending_text_parts:
            safe_tail = _strip_tool_call_blocks("".join(pending_text_parts)) if enable_tools else "".join(pending_text_parts)
            if safe_tail and not collected_tool_calls:
                await _emit_token(safe_tail)
            pending_text_parts.clear()
        await _flush_token_buffer()

        if not collected_tool_calls:
            if (
                enable_tools
                and not did_nudge_code
                and not _user_asked_to_show_code(user_text)
                and _has_long_code_block(assistant_content, min_lines=20)
            ):
                did_nudge_code = True
                messages.append(
                    {
                        "role": "assistant",
                        "content": assistant_content,
                    }
                )
                messages.append(
                    {
                        "role": "user",
                        "content": (
                            "RULE 1 & RULE 2 violation: Do NOT print long code blocks in chat. "
                            "Call `create_file(path, content)` or `edit_file(path, old_text, new_text)` "
                            "right now to write the files into the project."
                        ),
                    }
                )
                continue

            assistant_msg = {
                "role": "assistant",
                "content": assistant_content,
                "tool_mode": tool_mode,
            }
            _attach_thinking(assistant_msg)
            messages.append(assistant_msg)
            await _persist_generated(assistant_msg)
            break

        assistant_msg = {
            "role": "assistant",
            "content": assistant_content,
            "tool_mode": tool_mode,
            "tool_calls": [
                {
                    "type": "function",
                    "function": {"name": tc["name"], "arguments": tc["arguments"]},
                }
                for tc in collected_tool_calls
            ],
        }
        _attach_thinking(assistant_msg)
        if tool_mode == "text_based":
            messages.append({"role": "assistant", "content": raw_assistant_content})
        else:
            messages.append(assistant_msg)
        await _persist_generated(assistant_msg)

        for tc in collected_tool_calls:
            if cancel_event and cancel_event.is_set():
                break

            call_id = f"call_{uuid.uuid4().hex[:10]}"
            tool_name = tc["name"]
            tool_args = tc["arguments"]

            argument_error = validate_tool_arguments(tool_name, tool_args)
            if argument_error:
                await emit({
                    "type": "tool_result",
                    "chat_id": chat_id,
                    "call_id": call_id,
                    "result": None,
                    "error": argument_error,
                })
                await _append_tool_outcome(tool_name, call_id, f"Error: {argument_error}")
                continue

            sig = f"{tool_name}:{json.dumps(tool_args, sort_keys=True, ensure_ascii=False)}"
            is_write_op = tool_name in ("create_file", "write_file", "edit_file")
            if sig == last_tool_signature or (is_write_op and sig in executed_write_signatures):
                guard_msg = "You already did this. Proceed to the next step."
                if tool_mode == "text_based":
                    messages.append({"role": "user", "content": guard_msg})
                else:
                    messages.append(
                        {
                            "role": "tool",
                            "content": guard_msg,
                            "tool_call_id": call_id,
                            "tool_mode": tool_mode,
                        }
                    )
                continue
            last_tool_signature = sig

            await emit({"type": "mascot_state", "state": "working"})
            await emit(
                {
                    "type": "tool_call",
                    "chat_id": chat_id,
                    "call_id": call_id,
                    "name": tool_name,
                    "args": tool_args,
                    "tool_mode": tool_mode,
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
                    preview_target = await asyncio.to_thread(resolve_project_path, project_root, path)
                    preview_hash = hashlib.sha256(preview_target.read_bytes()).hexdigest()
                    diff_lines_count = count_diff_changed_lines(preview["diff"])
                    edited_content: str | None = None
                    if (
                        should_request_approval(
                            "edit_file",
                            mode,
                            smart_approval,
                            diff_lines=diff_lines_count,
                            path=path,
                            tainted=tainted,
                        )
                        and request_approval is not None
                    ):
                        await emit(
                            {
                                "type": "agent_status",
                                "chat_id": chat_id,
                                "status": "waiting_permission",
                                "detail": path,
                            }
                        )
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
                            reason = str(decision_payload.get("reason") or "").strip()
                            reject_msg = (
                                f"User rejected the edit to {path!r}. Reason: {reason}"
                                if reason
                                else f"User rejected the edit to {path!r}."
                            )
                            await emit(
                                {
                                    "type": "tool_result",
                                    "chat_id": chat_id,
                                    "call_id": call_id,
                                    "result": None,
                                    "error": reject_msg,
                                }
                            )
                            await _append_tool_outcome(tool_name, call_id, f"Rejected: {reject_msg}")
                            continue
                        raw_edited = decision_payload.get("edited_content")
                        if isinstance(raw_edited, str):
                            edited_content = raw_edited

                    snap_sha = await _ensure_turn_snapshot()
                    edit_result = await asyncio.to_thread(
                        edit_file, project_root, path, old_text, new_text, edited_content, preview_hash
                    )
                    read_file_cache.pop(resolve_project_path(project_root, path), None)
                    if snap_sha:
                        edit_result["snapshot_sha"] = snap_sha
                    result_str = json.dumps(edit_result, indent=2, ensure_ascii=False)
                elif tool_name == "create_directory":
                    path = str(tool_args["path"])
                    try:
                        dir_result = await asyncio.to_thread(create_directory, project_root, path)
                    except SecurityError as sec_exc:
                        raise ToolExecutionError(str(sec_exc)) from sec_exc
                    if not dir_result.get("ok"):
                        raise ToolExecutionError(str(dir_result.get("error") or f"Failed to create directory '{path}'"))
                    result_str = json.dumps(dir_result, indent=2, ensure_ascii=False)
                elif tool_name in ("create_file", "write_file"):
                    path = str(tool_args["path"])
                    content_str = str(tool_args.get("content", ""))
                    try:
                        target_path = resolve_project_path(project_root, path)
                    except SecurityError as sec_exc:
                        raise ToolExecutionError(str(sec_exc)) from sec_exc
                    if tool_name == "create_file" and target_path.exists():
                        raise ToolExecutionError(f"File already exists: {path!r}")

                    old_content = ""
                    if tool_name == "write_file" and target_path.exists() and target_path.is_file():
                        if target_path in read_file_cache:
                            old_content = read_file_cache[target_path]
                        else:
                            old_content = await asyncio.to_thread(read_file, project_root, path)
                            read_file_cache[target_path] = old_content

                    import difflib

                    preview_diff = "".join(
                        difflib.unified_diff(
                            old_content.splitlines(keepends=True),
                            content_str.splitlines(keepends=True),
                            fromfile=f"a/{path}" if old_content else "/dev/null",
                            tofile=f"b/{path}",
                        )
                    )
                    final_content = content_str
                    if (
                        should_request_approval(
                            tool_name,
                            mode,
                            smart_approval,
                            diff_lines=count_diff_changed_lines(preview_diff),
                            path=path,
                            tainted=tainted,
                        )
                        and request_approval is not None
                    ):
                        await emit(
                            {
                                "type": "agent_status",
                                "chat_id": chat_id,
                                "status": "waiting_permission",
                                "detail": path,
                            }
                        )
                        decision_payload = await request_approval(
                            {
                                "call_id": call_id,
                                "tool_name": tool_name,
                                "args": tool_args,
                                "path": path,
                                "diff": preview_diff,
                                "old_content": old_content,
                                "new_content": content_str,
                            }
                        )
                        decision = str(decision_payload.get("decision") or "reject").lower()
                        if decision != "apply":
                            reason = str(decision_payload.get("reason") or "").strip()
                            reject_msg = (
                                f"User rejected {tool_name} on {path!r}. Reason: {reason}"
                                if reason
                                else f"User rejected {tool_name} on {path!r}."
                            )
                            await emit(
                                {
                                    "type": "tool_result",
                                    "chat_id": chat_id,
                                    "call_id": call_id,
                                    "result": None,
                                    "error": reject_msg,
                                }
                            )
                            await _append_tool_outcome(tool_name, call_id, f"Rejected: {reject_msg}")
                            continue
                        raw_edited = decision_payload.get("edited_content")
                        if isinstance(raw_edited, str):
                            final_content = raw_edited

                    snap_sha = await _ensure_turn_snapshot()
                    if tool_name == "create_file":
                        write_res = await asyncio.to_thread(
                            create_file, project_root, path, final_content
                        )
                    else:
                        write_res = await asyncio.to_thread(
                            write_file, project_root, path, final_content
                        )
                    read_file_cache.pop(target_path, None)
                    if snap_sha:
                        write_res["snapshot_sha"] = snap_sha
                    result_str = json.dumps(write_res, indent=2, ensure_ascii=False)
                elif tool_name == "run_command":
                    cmd = str(tool_args.get("cmd") or tool_args.get("command") or "")
                    cwd = str(tool_args.get("cwd") or ".")
                    try:
                        work_dir = resolve_project_path(project_root, cwd)
                    except SecurityError as sec_exc:
                        raise ToolExecutionError(str(sec_exc)) from sec_exc
                    if not work_dir.exists() or not work_dir.is_dir():
                        raise ToolExecutionError(f"Working directory does not exist: {cwd!r}")

                    whitelisted = is_command_whitelisted(cmd, active_whitelist)
                    approved_scope = "once"
                    approved_via_modal = False
                    if (
                        not whitelisted
                        and should_request_approval(
                            "run_command",
                            mode,
                            smart_approval,
                            cmd=cmd,
                            path=cwd,
                            tainted=tainted,
                        )
                        and request_approval is not None
                    ):
                        await emit(
                            {
                                "type": "agent_status",
                                "chat_id": chat_id,
                                "status": "waiting_permission",
                                "detail": cmd,
                            }
                        )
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
                        approved_scope = str(decision_payload.get("scope") or "once").lower()
                        reason = str(decision_payload.get("reason") or "").strip()
                        if decision not in ("apply", "run", "allow", "yes"):
                            if reason:
                                reject_msg = (
                                    f"User rejected running command {cmd!r}. "
                                    f"Reason from user: {reason}. Adjust your plan accordingly."
                                )
                            elif decision == "skip":
                                reject_msg = (
                                    f"User skipped running command {cmd!r}. "
                                    "Proceed without executing this command or suggest an alternative."
                                )
                            else:
                                reject_msg = f"User rejected running command: {cmd!r}."
                            await emit(
                                {
                                    "type": "tool_result",
                                    "chat_id": chat_id,
                                    "call_id": call_id,
                                    "result": None,
                                    "error": reject_msg,
                                }
                            )
                            await _append_tool_outcome(tool_name, call_id, f"Rejected: {reject_msg}")
                            continue
                        approved_via_modal = True

                    try:
                        validate_command(cmd)
                    except SecurityError as sec_exc:
                        raise ToolExecutionError(str(sec_exc)) from sec_exc

                    if approved_via_modal and approved_scope in ("conversation", "global"):
                        norm_cmd = normalize_command(cmd)
                        if norm_cmd:
                            active_whitelist.add(norm_cmd)
                        if on_command_whitelist_add is not None:
                            await on_command_whitelist_add(norm_cmd, approved_scope)

                    await emit(
                        {
                            "type": "agent_status",
                            "chat_id": chat_id,
                            "status": "running_command",
                            "detail": cmd,
                        }
                    )
                    effective_timeout = (
                        float(command_timeout_seconds)
                        if command_timeout_seconds is not None and command_timeout_seconds > 0
                        else float(settings.command_timeout_seconds)
                    )
                    ev_loop = asyncio.get_running_loop()
                    chunk_tasks: list[asyncio.Task[Any]] = []

                    def _on_chunk(stream_name: str, chunk_text: str) -> None:
                        if not chunk_text:
                            return

                        def _schedule() -> None:
                            chunk_tasks.append(
                                ev_loop.create_task(
                                    emit(
                                        {
                                            "type": "terminal_chunk",
                                            "chat_id": chat_id,
                                            "call_id": call_id,
                                            "cmd": cmd,
                                            "cwd": cwd,
                                            "stream": stream_name,
                                            "data": chunk_text,
                                        }
                                    )
                                )
                            )

                        ev_loop.call_soon_threadsafe(_schedule)

                    cmd_result = await asyncio.to_thread(
                        run_command,
                        project_root,
                        cmd,
                        cwd,
                        effective_timeout,
                        cancel_event,
                        _on_chunk,
                    )
                    await asyncio.sleep(0)
                    if chunk_tasks:
                        await asyncio.gather(*chunk_tasks, return_exceptions=True)
                    terminal_event: dict[str, Any] = {
                        "type": "terminal_output",
                        "chat_id": chat_id,
                        "call_id": call_id,
                        "cmd": cmd,
                        "cwd": cwd,
                        "stdout": cmd_result.get("stdout", "")
                        or cmd_result.get("message", ""),
                        "stderr": cmd_result.get("stderr", ""),
                        "returncode": 0
                        if cmd_result.get("background")
                        else cmd_result.get("returncode", 0),
                    }
                    if cmd_result.get("background"):
                        terminal_event["background"] = True
                        terminal_event["pid"] = cmd_result["pid"]
                    await emit(terminal_event)
                    result_str = json.dumps(cmd_result, indent=2, ensure_ascii=False)
                elif tool_name == "delete_file":
                    path = str(tool_args["path"])
                    try:
                        target_path = resolve_project_path(project_root, path, for_write=True)
                    except SecurityError as sec_exc:
                        raise ToolExecutionError(str(sec_exc)) from sec_exc
                    if (
                        should_request_approval(
                            "delete_file",
                            mode,
                            smart_approval,
                            path=path,
                            tainted=tainted,
                        )
                        and request_approval is not None
                    ):
                        await emit(
                            {
                                "type": "agent_status",
                                "chat_id": chat_id,
                                "status": "waiting_permission",
                                "detail": path,
                            }
                        )
                        decision_payload = await request_approval(
                            {
                                "call_id": call_id,
                                "tool_name": "delete_file",
                                "args": tool_args,
                                "path": path,
                            }
                        )
                        if str(decision_payload.get("decision") or "reject").lower() != "apply":
                            reject_msg = f"User rejected delete_file on {path!r}."
                            await emit(
                                {
                                    "type": "tool_result",
                                    "chat_id": chat_id,
                                    "call_id": call_id,
                                    "result": None,
                                    "error": reject_msg,
                                }
                            )
                            await _append_tool_outcome(tool_name, call_id, f"Rejected: {reject_msg}")
                            continue
                    snap_sha = await _ensure_turn_snapshot()
                    del_result = await asyncio.to_thread(delete_file, project_root, path)
                    read_file_cache.pop(target_path, None)
                    if snap_sha:
                        del_result["snapshot_sha"] = snap_sha
                    result_str = json.dumps(del_result, indent=2, ensure_ascii=False)
                elif tool_name == "move_file":
                    source = str(tool_args["source"])
                    destination = str(tool_args["destination"])
                    try:
                        source_path = resolve_project_path(project_root, source, for_write=True)
                        resolve_project_path(project_root, destination, for_write=True)
                    except SecurityError as sec_exc:
                        raise ToolExecutionError(str(sec_exc)) from sec_exc
                    if (
                        should_request_approval(
                            "move_file",
                            mode,
                            smart_approval,
                            path=f"{source}->{destination}",
                            tainted=tainted,
                        )
                        and request_approval is not None
                    ):
                        await emit(
                            {
                                "type": "agent_status",
                                "chat_id": chat_id,
                                "status": "waiting_permission",
                                "detail": f"{source} -> {destination}",
                            }
                        )
                        decision_payload = await request_approval(
                            {
                                "call_id": call_id,
                                "tool_name": "move_file",
                                "args": tool_args,
                                "path": source,
                            }
                        )
                        if str(decision_payload.get("decision") or "reject").lower() != "apply":
                            reject_msg = f"User rejected move_file from {source!r} to {destination!r}."
                            await emit(
                                {
                                    "type": "tool_result",
                                    "chat_id": chat_id,
                                    "call_id": call_id,
                                    "result": None,
                                    "error": reject_msg,
                                }
                            )
                            await _append_tool_outcome(tool_name, call_id, f"Rejected: {reject_msg}")
                            continue
                    snap_sha = await _ensure_turn_snapshot()
                    move_result = await asyncio.to_thread(move_file, project_root, source, destination)
                    read_file_cache.pop(source_path, None)
                    if snap_sha:
                        move_result["snapshot_sha"] = snap_sha
                    result_str = json.dumps(move_result, indent=2, ensure_ascii=False)
                elif tool_name == "stop_background_process":
                    stop_result = await asyncio.to_thread(
                        stop_background_process, tool_args.get("pid")
                    )
                    result_str = json.dumps(stop_result, indent=2, ensure_ascii=False)
                else:
                    if tool_name == "read_file":
                        try:
                            cache_path = resolve_project_path(
                                project_root, str(tool_args["path"])
                            )
                        except SecurityError as sec_exc:
                            raise ToolExecutionError(str(sec_exc)) from sec_exc
                        result = read_file_cache.get(cache_path)
                        if result is None:
                            result = await asyncio.to_thread(
                                execute_read_only_tool, project_root, tool_name, tool_args
                            )
                            if isinstance(result, str):
                                read_file_cache[cache_path] = result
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
                if tool_name in ("edit_file", "create_file", "write_file"):
                    executed_write_signatures.add(sig)
                tool_event: dict[str, Any] = {
                    "type": "tool_result",
                    "chat_id": chat_id,
                    "call_id": call_id,
                    "tool_name": tool_name,
                    "result": result_str,
                    "error": None,
                }
                if tool_name in ("edit_file", "create_file", "write_file"):
                    tool_event["path"] = str(tool_args.get("path", ""))
                await emit(tool_event)
                if any(phrase in result_str.lower() for phrase in prompt_injection_phrases):
                    tainted = True
                await _append_tool_outcome(tool_name, call_id, result_str)
            except Exception as exc:
                err_msg = str(exc)
                await emit({"type": "mascot_state", "state": "confused"})
                await emit(
                    {
                        "type": "tool_result",
                        "chat_id": chat_id,
                        "call_id": call_id,
                        "result": None,
                        "error": err_msg,
                    }
                )
                await _append_tool_outcome(tool_name, call_id, f"Error: {err_msg}")

    if turn_snapshot_sha:
        for msg in reversed(generated_messages):
            if msg.get("role") == "assistant":
                msg["snapshot_sha"] = turn_snapshot_sha
                break

    is_cancelled = bool(cancel_event and cancel_event.is_set())
    await emit({"type": "agent_status", "chat_id": chat_id, "status": "idle"})
    await emit({"type": "mascot_state", "state": "idle" if is_cancelled else ("happy" if had_tool_success else "idle")})
    await emit(
        {
            "type": "done",
            "chat_id": chat_id,
            "snapshot_sha": turn_snapshot_sha,
            "tool_mode": tool_mode,
            "cancelled": is_cancelled,
        }
    )
    return generated_messages
