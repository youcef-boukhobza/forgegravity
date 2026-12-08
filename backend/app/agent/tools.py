"""Sandboxed agent tools for Forgegravity."""

from __future__ import annotations

import difflib
import os
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any

from app.agent.prompts import AGENT_TOOL_SCHEMAS, FALLBACK_TOOL_SYSTEM_PROMPT
from app.config import settings
from app.security import SecurityError, is_binary_bytes, resolve_project_path, validate_command

_IGNORED_DIRS = {
    ".git",
    "node_modules",
    ".venv",
    "venv",
    "__pycache__",
    ".pytest_cache",
    "dist",
    "build",
    ".next",
}


class ToolExecutionError(RuntimeError):
    """Raised when a tool encounters a structured error."""


def list_dir(project_root: Path, path: str = ".") -> list[dict[str, Any]]:
    """List directory entries inside the project sandbox."""
    target = resolve_project_path(project_root, path or ".")
    if not target.exists():
        raise ToolExecutionError(f"Directory does not exist: {path!r}")
    if not target.is_dir():
        raise ToolExecutionError(f"Path is not a directory: {path!r}")

    entries: list[dict[str, Any]] = []
    for child in sorted(target.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower())):
        if child.name in _IGNORED_DIRS:
            continue
        try:
            resolved_child = child.resolve()
        except (OSError, RuntimeError, ValueError):
            continue
        if not resolved_child.is_relative_to(Path(project_root).resolve()):
            continue
        is_dir = child.is_dir()
        entries.append(
            {
                "name": child.name,
                "type": "dir" if is_dir else "file",
                "size": 0 if is_dir else child.stat().st_size,
            }
        )
    return entries


def _decode_text_file(raw: bytes, path: str) -> tuple[str, str, str]:
    """Decode supported text encodings and report BOM/newline style."""
    bom = ""
    if raw.startswith(b"\xef\xbb\xbf"):
        bom = "utf-8-sig"
        try:
            return raw.decode("utf-8-sig"), bom, "\r\n" if b"\r\n" in raw else "\n"
        except UnicodeDecodeError as exc:
            raise ToolExecutionError(f"File is not valid UTF-8 text: {path!r}") from exc
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        bom = "utf-16"
        try:
            text = raw.decode("utf-16")
            return text, bom, "\r\n" if "\r\n" in text else "\n"
        except UnicodeDecodeError as exc:
            raise ToolExecutionError(f"File is not valid UTF-16 text: {path!r}") from exc
    odd_bytes = raw[1::2]
    even_bytes = raw[0::2]
    odd_zero_ratio = sum(byte == 0 for byte in odd_bytes) / len(odd_bytes) if odd_bytes else 0
    even_zero_ratio = sum(byte == 0 for byte in even_bytes) / len(even_bytes) if even_bytes else 1
    if len(odd_bytes) > 0 and odd_zero_ratio >= 0.5 and even_zero_ratio <= 0.3:
        bom = "utf-16-le"
        try:
            padded = raw if len(raw) % 2 == 0 else raw + b"\x00"
            text = padded.decode("utf-16-le")
            return text, bom, "\r\n" if "\r\n" in text else "\n"
        except UnicodeDecodeError as exc:
            raise ToolExecutionError(f"File is not valid UTF-16 text: {path!r}") from exc
    if b"\x00" in raw[:4096]:
        raise ToolExecutionError(f"Binary files are not supported: {path!r}")
    try:
        text = raw.decode("utf-8")
        return text, bom, "\r\n" if b"\r\n" in raw else "\n"
    except UnicodeDecodeError:
        try:
            text = raw.decode("cp1252")
            return text, bom, "\r\n" if b"\r\n" in raw else "\n"
        except UnicodeDecodeError as exc:
            raise ToolExecutionError(f"File encoding is not supported: {path!r}") from exc


def read_file(project_root: Path, path: str, start_line: int | None = None, end_line: int | None = None) -> str:
    """Read text inside the sandbox, optionally limited to a 1-based line range."""
    target = resolve_project_path(project_root, path)
    if not target.exists():
        raise ToolExecutionError(f"File does not exist: {path!r}")
    if not target.is_file():
        raise ToolExecutionError(f"Path is not a file: {path!r}")

    size = target.stat().st_size
    if size > settings.max_read_bytes:
        raise ToolExecutionError(
            f"File exceeds maximum read size of {settings.max_read_bytes} bytes ({size} bytes): {path!r}"
        )

    raw = target.read_bytes()
    text, _bom, _newline = _decode_text_file(raw, path)
    if start_line is None and end_line is None:
        return text
    start = max(1, int(start_line or 1))
    end = max(start, int(end_line or len(text.splitlines())))
    lines = text.splitlines()
    return "\n".join(lines[start - 1:end])


def search_files(
    project_root: Path,
    pattern: str,
    glob: str = "**/*",
) -> list[dict[str, Any]]:
    """Search files inside the project sandbox for `pattern` (max 50 matches)."""
    root = Path(project_root).resolve()
    if not pattern:
        raise ToolExecutionError("Search pattern cannot be empty.")

    try:
        regex = re.compile(pattern)
    except re.error:
        regex = re.compile(re.escape(pattern))

    results: list[dict[str, Any]] = []
    glob_pattern = glob or "**/*"
    if glob_pattern.startswith("/") or glob_pattern.startswith("\\") or glob_pattern.startswith("~"):
        raise SecurityError("Search globs must be relative to the project root.")
    if ".." in glob_pattern.replace("\\", "/").split("/") or re.match(r"^[A-Za-z]:", glob_pattern):
        raise SecurityError("Search globs must not contain parent traversal or drive paths.")

    try:
        candidates = sorted(root.glob(glob_pattern))
    except (NotImplementedError, RuntimeError, ValueError) as exc:
        raise ToolExecutionError(f"Invalid search glob: {glob_pattern!r}") from exc

    for file_path in candidates:
        try:
            resolved = file_path.resolve()
            resolved.relative_to(root)
        except (OSError, RuntimeError, ValueError):
            continue
        if not resolved.is_relative_to(root):
            continue
        file_path = resolved
        if not file_path.is_file():
            continue
        if any(part in _IGNORED_DIRS for part in file_path.relative_to(root).parts):
            continue
        if file_path.stat().st_size > settings.max_file_bytes:
            continue

        raw = file_path.read_bytes()
        if is_binary_bytes(raw[:4096]):
            continue
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            continue

        rel = file_path.relative_to(root).as_posix()
        for line_no, line in enumerate(text.splitlines(), start=1):
            if regex.search(line):
                results.append(
                    {
                        "path": rel,
                        "line": line_no,
                        "text": line[:300],
                    }
                )
                if len(results) >= settings.max_search_results:
                    return results

    return results


def preview_edit_file_details(project_root: Path, path: str, old_text: str, new_text: str) -> dict[str, Any]:
    """Validate an edit_file target and return old/new content and unified diff without writing."""
    content = read_file(project_root, path)
    if not old_text:
        raise ToolExecutionError("old_text must be non-empty.")

    normalized_content = content.replace("\r\n", "\n").replace("\r", "\n")
    normalized_old = old_text.replace("\r\n", "\n").replace("\r", "\n")
    normalized_new = new_text.replace("\r\n", "\n").replace("\r", "\n")
    occurrences = normalized_content.count(normalized_old)
    if occurrences == 0:
        raise ToolExecutionError(f"old_text was not found in {path!r}.")
    if occurrences > 1:
        raise ToolExecutionError(
            f"Ambiguous edit: old_text appears {occurrences} times in {path!r}; provide more context."
        )

    updated_normalized = normalized_content.replace(normalized_old, normalized_new, 1)
    newline = "\r\n" if "\r\n" in content else "\n"
    updated = updated_normalized.replace("\n", newline)
    diff_lines = difflib.unified_diff(
        content.splitlines(keepends=True),
        updated.splitlines(keepends=True),
        fromfile=f"a/{path}",
        tofile=f"b/{path}",
    )
    return {
        "path": path,
        "old_content": content,
        "new_content": updated,
        "diff": "".join(diff_lines),
    }


def preview_edit_file(project_root: Path, path: str, old_text: str, new_text: str) -> str:
    """Validate an edit_file target and return a unified diff without writing.

    Rejects ambiguous edits where `old_text` does not appear exactly once.
    """
    return str(preview_edit_file_details(project_root, path, old_text, new_text)["diff"])


def edit_file(
    project_root: Path,
    path: str,
    old_text: str,
    new_text: str,
    edited_content: str | None = None,
) -> dict[str, Any]:
    """Apply a surgical replacement (or user-edited content override) to a sandboxed file."""
    target = resolve_project_path(project_root, path)
    raw_original = target.read_bytes()
    old_content, bom, newline = _decode_text_file(raw_original, path)
    if edited_content is not None:
        if len(edited_content.encode("utf-8")) > settings.max_file_bytes:
            raise ToolExecutionError(
                f"Edited file exceeds maximum size of {settings.max_file_bytes} bytes: {path!r}"
            )
        updated = edited_content
        diff_lines = difflib.unified_diff(
            old_content.splitlines(keepends=True),
            updated.splitlines(keepends=True),
            fromfile=f"a/{path}",
            tofile=f"b/{path}",
        )
        diff_str = "".join(diff_lines)
    else:
        details = preview_edit_file_details(project_root, path, old_text, new_text)
        updated = details["new_content"]
        diff_str = details["diff"]

    if bom == "utf-16":
        encoded = updated.encode("utf-16")
    elif bom == "utf-16-le":
        encoded = updated.encode("utf-16-le")
    elif bom == "utf-8-sig":
        encoded = b"\xef\xbb\xbf" + updated.encode("utf-8")
    else:
        try:
            encoded = updated.encode("utf-8")
        except UnicodeEncodeError:
            encoded = updated.encode("cp1252")
    target.write_bytes(encoded)
    return {
        "path": path,
        "old_content": old_content,
        "new_content": updated,
        "diff": diff_str,
        "applied": True,
    }


def create_file(
    project_root: Path,
    path: str,
    content: str,
) -> dict[str, Any]:
    """Create a new UTF-8 file inside `project_root`; fails if it already exists."""
    target = resolve_project_path(project_root, path)
    if target.exists():
        raise ToolExecutionError(f"File already exists: {path!r}")

    encoded = content.encode("utf-8")
    if len(encoded) > settings.max_file_bytes:
        raise ToolExecutionError(
            f"File exceeds maximum size of {settings.max_file_bytes} bytes: {path!r}"
        )

    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(encoded)
    diff_lines = difflib.unified_diff(
        [],
        content.splitlines(keepends=True),
        fromfile="/dev/null",
        tofile=f"b/{path}",
    )
    return {
        "path": path,
        "old_content": "",
        "new_content": content,
        "diff": "".join(diff_lines),
        "created": True,
        "applied": True,
        "bytes": len(encoded),
    }


def write_file(
    project_root: Path,
    path: str,
    content: str,
) -> dict[str, Any]:
    """Write or replace the full UTF-8 content of a file inside `project_root`."""
    target = resolve_project_path(project_root, path)
    encoded = content.encode("utf-8")
    if len(encoded) > settings.max_file_bytes:
        raise ToolExecutionError(
            f"File exceeds maximum size of {settings.max_file_bytes} bytes: {path!r}"
        )

    old_content = ""
    if target.exists() and target.is_file():
        old_content = read_file(project_root, path)

    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(encoded)
    diff_lines = difflib.unified_diff(
        old_content.splitlines(keepends=True),
        content.splitlines(keepends=True),
        fromfile=f"a/{path}" if old_content else "/dev/null",
        tofile=f"b/{path}",
    )
    return {
        "path": path,
        "old_content": old_content,
        "new_content": content,
        "diff": "".join(diff_lines),
        "written": True,
        "applied": True,
        "bytes": len(encoded),
    }


def delete_file(project_root: Path, path: str) -> dict[str, Any]:
    """Delete one contained file after approval is handled by the caller."""
    target = resolve_project_path(project_root, path)
    if not target.exists():
        raise ToolExecutionError(f"File does not exist: {path!r}")
    if not target.is_file():
        raise ToolExecutionError(f"Path is not a file: {path!r}")
    target.unlink()
    return {"path": path, "deleted": True}


def move_file(project_root: Path, source: str, destination: str) -> dict[str, Any]:
    """Move or rename a contained file."""
    source_target = resolve_project_path(project_root, source)
    dest_target = resolve_project_path(project_root, destination)
    if not source_target.exists() or not source_target.is_file():
        raise ToolExecutionError(f"Source file does not exist: {source!r}")
    if dest_target.exists():
        raise ToolExecutionError(f"Destination already exists: {destination!r}")
    dest_target.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(source_target), str(dest_target))
    return {"source": source, "destination": destination, "moved": True}


def grep(
    project_root: Path,
    pattern: str,
    glob: str = "**/*",
    context_lines: int = 0,
) -> list[dict[str, Any]]:
    """Search text files and include bounded surrounding lines."""
    if not pattern:
        raise ToolExecutionError("Search pattern cannot be empty.")
    regex = re.compile(pattern)
    context = max(0, min(int(context_lines), 20))
    root = Path(project_root).resolve()
    matches: list[dict[str, Any]] = []

    try:
        candidates = sorted(root.glob(glob or "**/*"))
    except (NotImplementedError, RuntimeError, ValueError) as exc:
        raise ToolExecutionError(f"Invalid search glob: {glob!r}") from exc

    for file_path in candidates:
        try:
            resolved = file_path.resolve()
            resolved.relative_to(root)
        except (OSError, RuntimeError, ValueError):
            continue
        if not resolved.is_file():
            continue
        if resolved.stat().st_size > settings.max_read_bytes:
            continue
        try:
            text, _bom, _newline = _decode_text_file(resolved.read_bytes(), resolved.as_posix())
        except ToolExecutionError:
            continue
        lines = text.splitlines()
        for index, line in enumerate(lines):
            if not regex.search(line):
                continue
            start = max(0, index - context)
            end = min(len(lines), index + context + 1)
            matches.append(
                {
                    "path": resolved.relative_to(root).as_posix(),
                    "line": index + 1,
                    "text": line,
                    "context": "\n".join(lines[start:end]),
                }
            )
            if len(matches) >= settings.max_search_results:
                return matches
    return matches


def run_command(
    project_root: Path,
    cmd: str,
    cwd: str = ".",
    timeout: float = 60.0,
) -> dict[str, Any]:
    """Validate and execute a shell command inside `project_root` with a 60s timeout."""
    try:
        validate_command(cmd)
        work_dir = resolve_project_path(project_root, cwd or ".")
    except SecurityError as exc:
        raise ToolExecutionError(str(exc)) from exc

    if not work_dir.exists() or not work_dir.is_dir():
        raise ToolExecutionError(f"Working directory does not exist or is not a directory: {cwd!r}")

    scrubbed_env = {
        key: value
        for key, value in os.environ.items()
        if not re.search(r"(key|token|secret|password|credential|aws_|azure_|gcloud)", key, re.I)
    }
    popen_kwargs: dict[str, Any] = {
        "cwd": str(work_dir),
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.PIPE,
        "stderr": subprocess.PIPE,
        "text": True,
        "encoding": "utf-8",
        "errors": "replace",
        "env": scrubbed_env,
    }
    if os.name == "nt":
        popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    else:
        popen_kwargs["start_new_session"] = True

    try:
        proc = subprocess.Popen(cmd, shell=True, **popen_kwargs)
        stdout, stderr = proc.communicate(timeout=min(float(timeout), float(settings.command_timeout_seconds)))
    except subprocess.TimeoutExpired as exc:
        if os.name == "nt":
            subprocess.run(
                ["taskkill", "/T", "/F", "/PID", str(proc.pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=10,
            )
        else:
            os.killpg(proc.pid, 15)
        proc.wait(timeout=5)
        raise ToolExecutionError(f"Command timed out after {int(timeout)}s: {cmd!r}") from exc

    return {
        "command": cmd,
        "cwd": cwd or ".",
        "returncode": proc.returncode,
        "stdout": (stdout or "")[:16000],
        "stderr": (stderr or "")[:16000],
    }


def get_tools_for_model(
    model_name: str,
    supports_native_tools: bool,
) -> tuple[str, list[dict[str, Any]] | str]:
    """Select either native JSON tool schemas or the text-based ReAct prompt."""
    _ = model_name
    if supports_native_tools:
        return ("native", AGENT_TOOL_SCHEMAS)
    return ("text_based", FALLBACK_TOOL_SYSTEM_PROMPT)


def list_project_files(
    project_root: Path,
    query: str = "",
    limit: int = 200,
) -> list[str]:
    """List relative non-ignored text/source file paths inside `project_root`."""
    root = Path(project_root).resolve()
    if not root.exists() or not root.is_dir():
        return []
    q = (query or "").strip().lower()
    matches: list[str] = []
    for file_path in sorted(root.rglob("*")):
        if not file_path.is_file():
            continue
        try:
            resolved = file_path.resolve()
            resolved.relative_to(root)
        except (OSError, RuntimeError, ValueError):
            continue
        rel_parts = file_path.relative_to(root).parts
        if any(part in _IGNORED_DIRS for part in rel_parts):
            continue
        rel = file_path.relative_to(root).as_posix()
        if q and q not in rel.lower():
            continue
        matches.append(rel)
        if len(matches) >= limit:
            break
    return matches


def execute_read_only_tool(project_root: Path, name: str, args: dict[str, Any]) -> Any:
    """Dispatch read-only tools inside `project_root`."""
    try:
        if name == "list_dir":
            return list_dir(project_root, str(args.get("path", ".")))
        if name == "read_file":
            return read_file(project_root, str(args["path"]))
        if name == "search_files":
            return search_files(
                project_root,
                str(args["pattern"]),
                str(args.get("glob", "**/*")),
            )
    except (SecurityError, KeyError, TypeError) as exc:
        raise ToolExecutionError(str(exc)) from exc

    raise ToolExecutionError(f"Tool {name!r} is not available in read-only dispatcher.")
