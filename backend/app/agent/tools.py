"""Sandboxed agent tools for Forgegravity."""

from __future__ import annotations

import difflib
import re
from pathlib import Path
from typing import Any

from app.config import settings
from app.security import SecurityError, is_binary_bytes, resolve_project_path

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
        is_dir = child.is_dir()
        entries.append(
            {
                "name": child.name,
                "type": "dir" if is_dir else "file",
                "size": 0 if is_dir else child.stat().st_size,
            }
        )
    return entries


def read_file(project_root: Path, path: str) -> str:
    """Read a UTF-8 text file inside the project sandbox (max 100KB)."""
    target = resolve_project_path(project_root, path)
    if not target.exists():
        raise ToolExecutionError(f"File does not exist: {path!r}")
    if not target.is_file():
        raise ToolExecutionError(f"Path is not a file: {path!r}")

    size = target.stat().st_size
    if size > settings.max_file_bytes:
        raise ToolExecutionError(
            f"File exceeds maximum size of {settings.max_file_bytes} bytes ({size} bytes): {path!r}"
        )

    raw = target.read_bytes()
    if is_binary_bytes(raw[:8192]):
        raise ToolExecutionError(f"Binary files are not supported: {path!r}")

    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ToolExecutionError(f"File is not valid UTF-8 text: {path!r}") from exc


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

    for file_path in sorted(root.glob(glob_pattern)):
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


def preview_edit_file(project_root: Path, path: str, old_text: str, new_text: str) -> str:
    """Validate an edit_file target and return a unified diff without writing.

    Rejects ambiguous edits where `old_text` does not appear exactly once.
    """
    content = read_file(project_root, path)
    if not old_text:
        raise ToolExecutionError("old_text must be non-empty.")

    occurrences = content.count(old_text)
    if occurrences == 0:
        raise ToolExecutionError(f"old_text was not found in {path!r}.")
    if occurrences > 1:
        raise ToolExecutionError(
            f"Ambiguous edit: old_text appears {occurrences} times in {path!r}; provide more context."
        )

    updated = content.replace(old_text, new_text, 1)
    diff_lines = difflib.unified_diff(
        content.splitlines(keepends=True),
        updated.splitlines(keepends=True),
        fromfile=f"a/{path}",
        tofile=f"b/{path}",
    )
    return "".join(diff_lines)


def execute_read_only_tool(project_root: Path, name: str, args: dict[str, Any]) -> Any:
    """Dispatch M0 read-only tools inside `project_root`."""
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

    raise ToolExecutionError(f"Tool {name!r} is not available in this phase.")
