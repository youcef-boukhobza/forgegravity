"""Sandboxed agent tools for Forgegravity."""

from __future__ import annotations

import difflib
import hashlib
import os
import re
import shutil
import signal
import subprocess
import threading
import tempfile
import time
import fnmatch
from pathlib import Path
from typing import Any, Callable

from app.agent.prompts import AGENT_TOOL_SCHEMAS, FALLBACK_TOOL_SYSTEM_PROMPT
from app.config import settings
from app.security import SecurityError, is_binary_bytes, parse_command, resolve_project_path, validate_command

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
_MAX_COMMAND_OUTPUT_BYTES = 16_000
_SERVER_COMMAND_PATTERNS = [
    re.compile(r"\bnode(?:\.exe)?(?:\s|$)", re.IGNORECASE),
    re.compile(r"\bpython(?:\d+(?:\.\d+)?)?(?:\.exe)?\s+-m\s+http\.server\b", re.IGNORECASE),
    re.compile(r"\bpython(?:\d+(?:\.\d+)?)?(?:\.exe)?\s+-m\s+flask\b", re.IGNORECASE),
    re.compile(r"\bpython(?:\d+(?:\.\d+)?)?(?:\.exe)?\s+-m\s+uvicorn\b", re.IGNORECASE),
    re.compile(r"\bflask\s+run\b", re.IGNORECASE),
    re.compile(r"\buvicorn\b", re.IGNORECASE),
    re.compile(r"\bgunicorn\b", re.IGNORECASE),
    re.compile(r"\brails\s+[sS]erver?\b"),
    re.compile(r"\bmanage\.py\s+runserver\b", re.IGNORECASE),
    re.compile(r"\bnpm(?:\.cmd)?\s+run\s+(dev|serve|start)\b", re.IGNORECASE),
    re.compile(r"\bnpm(?:\.cmd)?\s+(start|dev)\b", re.IGNORECASE),
    re.compile(r"\bvite\b", re.IGNORECASE),
    re.compile(r"\bnext\s+dev\b", re.IGNORECASE),
    re.compile(r"\bnuxt\s+dev\b", re.IGNORECASE),
    re.compile(r"\bng\s+serve\b", re.IGNORECASE),
    re.compile(r"\bdocker\s+compose\s+up\b", re.IGNORECASE),
]
_BACKGROUND_PROCESSES: dict[int, subprocess.Popen] = {}
_BACKGROUND_PROCESSES_LOCK = threading.Lock()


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
    results: list[dict[str, Any]] = []
    glob_pattern = glob or "**/*"
    if glob_pattern.startswith("/") or glob_pattern.startswith("\\") or glob_pattern.startswith("~"):
        raise SecurityError("Search globs must be relative to the project root.")
    if ".." in glob_pattern.replace("\\", "/").split("/") or re.match(r"^[A-Za-z]:", glob_pattern):
        raise SecurityError("Search globs must not contain parent traversal or drive paths.")
    if len(pattern) > 4096:
        raise ToolExecutionError("Search regex exceeds the 4096-character limit.")
    try:
        regex = re.compile(pattern)
    except re.error:
        raise ToolExecutionError("Invalid search regex.")
    deadline = time.monotonic() + 5.0
    file_count = 0
    for dirpath, dirnames, filenames in os.walk(root):
        if time.monotonic() >= deadline:
            break
        dirnames[:] = sorted(
            d for d in dirnames
            if d not in _IGNORED_DIRS
            and not d.lower().startswith(".git")
        )
        for filename in sorted(filenames):
            if time.monotonic() >= deadline:
                break
            file_path = Path(dirpath) / filename
            try:
                rel = file_path.relative_to(root).as_posix()
                resolved = file_path.resolve()
                if not resolved.is_relative_to(root) or not resolved.is_file():
                    continue
            except (OSError, RuntimeError, ValueError):
                continue
            if not fnmatch.fnmatch(rel, glob_pattern):
                continue
            if any(part in _IGNORED_DIRS for part in resolved.relative_to(root).parts):
                continue
            file_count += 1
            if file_count > 10000:
                return results
            if resolved.stat().st_size > settings.max_file_bytes:
                continue
            raw = resolved.read_bytes()
            if is_binary_bytes(raw[:4096]):
                continue
            try:
                text = raw.decode("utf-8")
            except UnicodeDecodeError:
                continue
            for line_no, line in enumerate(text.splitlines(), start=1):
                if regex.search(line):
                    results.append({"path": rel, "line": line_no, "text": line[:300]})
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


def _parent_file_conflict_message(project_root: Path, target: Path, path: str) -> str | None:
    """Return a clear error message if any parent segment of `target` exists as a file."""
    root = Path(project_root).resolve()
    for parent in target.parents:
        if parent == root or not parent.is_relative_to(root):
            break
        if parent.exists() and parent.is_file():
            rel_parent = parent.relative_to(root).as_posix()
            return (
                f"Cannot create '{path}': parent '{rel_parent}' exists as a FILE "
                "(not a directory). Use create_directory first, or choose a different path."
            )
    return None


def create_directory(project_root: Path, path: str) -> dict[str, Any]:
    """Create a directory (and parents if needed) inside `project_root`."""
    target = resolve_project_path(project_root, path, for_write=True)
    if target.exists() and not target.is_dir():
        return {"ok": False, "error": f"'{path}' exists as a file, not a directory"}
    try:
        target.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        parent_err = _parent_file_conflict_message(project_root, target, path)
        if parent_err:
            return {"ok": False, "error": parent_err}
        return {"ok": False, "error": f"Failed to create directory '{path}': {exc}"}
    rel = target.relative_to(Path(project_root).resolve()).as_posix()
    return {"ok": True, "path": rel}


def _atomic_write_bytes(target: Path, encoded: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{target.name}.", suffix=".tmp", dir=str(target.parent))
    try:
        with os.fdopen(fd, "wb") as tmp:
            tmp.write(encoded)
            tmp.flush()
            os.fsync(tmp.fileno())
        os.replace(tmp_name, target)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def edit_file(
    project_root: Path,
    path: str,
    old_text: str,
    new_text: str,
    edited_content: str | None = None,
    expected_content_hash: str | None = None,
) -> dict[str, Any]:
    """Apply a surgical replacement (or user-edited content override) to a sandboxed file."""
    target = resolve_project_path(project_root, path, for_write=True)
    try:
        raw_original = target.read_bytes()
    except OSError as exc:
        parent_err = _parent_file_conflict_message(project_root, target, path)
        if parent_err:
            raise ToolExecutionError(parent_err) from exc
        raise ToolExecutionError(f"Failed to edit '{path}': {exc}") from exc
    if expected_content_hash is not None:
        actual_hash = hashlib.sha256(raw_original).hexdigest()
        if actual_hash != expected_content_hash:
            raise ToolExecutionError("file changed since preview; re-read it")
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
    try:
        _atomic_write_bytes(target, encoded)
    except OSError as exc:
        parent_err = _parent_file_conflict_message(project_root, target, path)
        if parent_err:
            raise ToolExecutionError(parent_err) from exc
        raise ToolExecutionError(f"Failed to edit '{path}': {exc}") from exc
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
    target = resolve_project_path(project_root, path, for_write=True)
    if target.exists():
        raise ToolExecutionError(f"File already exists: {path!r}")

    encoded = content.encode("utf-8")
    if len(encoded) > settings.max_file_bytes:
        raise ToolExecutionError(
            f"File exceeds maximum size of {settings.max_file_bytes} bytes: {path!r}"
        )

    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        _atomic_write_bytes(target, encoded)
    except OSError as exc:
        parent_err = _parent_file_conflict_message(project_root, target, path)
        if parent_err:
            raise ToolExecutionError(parent_err) from exc
        raise ToolExecutionError(f"Failed to create '{path}': {exc}") from exc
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
    target = resolve_project_path(project_root, path, for_write=True)
    bom = ""
    newline = "\n"
    if target.exists() and target.is_file():
        raw_original = target.read_bytes()
        _old_content, bom, newline = _decode_text_file(raw_original, path)
    normalized = content.replace("\r\n", "\n").replace("\r", "\n")
    normalized = normalized.replace("\n", newline)
    if bom == "utf-16":
        encoded = normalized.encode("utf-16")
    elif bom == "utf-16-le":
        encoded = normalized.encode("utf-16-le")
    elif bom == "utf-8-sig":
        encoded = b"\xef\xbb\xbf" + normalized.encode("utf-8")
    else:
        encoded = normalized.encode("utf-8")
    if len(encoded) > settings.max_file_bytes:
        raise ToolExecutionError(
            f"File exceeds maximum size of {settings.max_file_bytes} bytes: {path!r}"
        )

    old_content = ""
    if target.exists() and target.is_file():
        old_content = read_file(project_root, path)

    try:
        _atomic_write_bytes(target, encoded)
    except OSError as exc:
        parent_err = _parent_file_conflict_message(project_root, target, path)
        if parent_err:
            raise ToolExecutionError(parent_err) from exc
        raise ToolExecutionError(f"Failed to write '{path}': {exc}") from exc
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
    target = resolve_project_path(project_root, path, for_write=True)
    if not target.exists():
        raise ToolExecutionError(f"File does not exist: {path!r}")
    if not target.is_file():
        raise ToolExecutionError(f"Path is not a file: {path!r}")
    target.unlink()
    return {"path": path, "deleted": True}


def move_file(project_root: Path, source: str, destination: str) -> dict[str, Any]:
    """Move or rename a contained file."""
    source_target = resolve_project_path(project_root, source, for_write=True)
    dest_target = resolve_project_path(project_root, destination, for_write=True)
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
    if len(pattern) > 4096:
        raise ToolExecutionError("Search regex exceeds the 4096-character limit.")
    try:
        regex = re.compile(pattern)
    except re.error as exc:
        raise ToolExecutionError("Invalid search regex.") from exc
    context = max(0, min(int(context_lines), 20))
    root = Path(project_root).resolve()
    matches: list[dict[str, Any]] = []
    glob_pattern = glob or "**/*"
    deadline = time.monotonic() + 5.0
    file_count = 0
    for dirpath, dirnames, filenames in os.walk(root):
        if time.monotonic() >= deadline:
            break
        dirnames[:] = sorted(d for d in dirnames if d not in _IGNORED_DIRS)
        for filename in sorted(filenames):
            if time.monotonic() >= deadline:
                break
            file_path = Path(dirpath) / filename
            try:
                rel = file_path.relative_to(root).as_posix()
                resolved = file_path.resolve()
                if not resolved.is_relative_to(root) or not resolved.is_file():
                    continue
            except (OSError, RuntimeError, ValueError):
                continue
            if not fnmatch.fnmatch(rel, glob_pattern):
                continue
            file_count += 1
            if file_count > 10000:
                return matches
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
                matches.append({
                    "path": rel,
                    "line": index + 1,
                    "text": line,
                    "context": "\n".join(lines[start:end]),
                })
                if len(matches) >= settings.max_search_results:
                    return matches
    return matches


def run_command(
    project_root: Path,
    cmd: str,
    cwd: str = ".",
    timeout: float | None = None,
    cancel_event: Any | None = None,
    on_chunk: Callable[[str, str], None] | None = None,
) -> dict[str, Any]:
    """Run a project command via argv, leaving only known servers in background."""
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
        "env": scrubbed_env,
    }
    if os.name == "nt":
        popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    else:
        popen_kwargs["start_new_session"] = True

    argv = parse_command(cmd)
    if os.name == "nt" and argv:
        resolved = shutil.which(argv[0])
        if resolved:
            argv[0] = resolved
    if argv and argv[0].lower() == "echo":
        text = " ".join(argv[1:])
        return {"command": cmd, "cwd": cwd or ".", "returncode": 0, "stdout": text + "\n", "stderr": ""}
    try:
        proc = subprocess.Popen(argv, shell=False, **popen_kwargs)
    except OSError as exc:
        raise ToolExecutionError(f"Could not start command {cmd!r}: {exc}") from exc

    output, output_lock, readers = _start_output_readers(proc, on_chunk=on_chunk)
    if _is_server_command(cmd):
        try:
            proc.wait(timeout=0.5)
        except subprocess.TimeoutExpired:
            _register_background_process(proc)
            return _background_process_result(cmd, cwd, proc, output, output_lock)
        _join_output_readers(readers)
        res = _command_result(cmd, cwd, proc, output, output_lock)
        res["background"] = False
        return res

    requested_timeout = (
        float(timeout)
        if timeout is not None
        else float(settings.command_timeout_seconds)
    )
    effective_timeout = min(requested_timeout, 600.0)
    deadline = time.monotonic() + effective_timeout
    cancelled = False
    timed_out = False
    while proc.poll() is None:
        if cancel_event is not None and cancel_event.is_set():
            _terminate_process_tree(proc)
            cancelled = True
            break
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            _terminate_process_tree(proc)
            timed_out = True
            break
        try:
            proc.wait(timeout=min(0.1, remaining))
        except subprocess.TimeoutExpired:
            continue

    _join_output_readers(readers)
    result = _command_result(cmd, cwd, proc, output, output_lock)
    if timed_out:
        result["timed_out"] = True
        result["message"] = f"timed out after {effective_timeout:g}s and was terminated"
    if cancelled:
        result["cancelled"] = True
        result["message"] = "Command was cancelled and terminated."
    return result


def _start_output_readers(
    proc: subprocess.Popen,
    on_chunk: Callable[[str, str], None] | None = None,
) -> tuple[dict[str, bytearray], threading.Lock, list[threading.Thread]]:
    output = {"stdout": bytearray(), "stderr": bytearray()}
    output_lock = threading.Lock()
    readers: list[threading.Thread] = []

    def drain(name: str, stream: Any) -> None:
        pending = bytearray()
        last_flush = time.monotonic()

        def flush_pending() -> None:
            nonlocal last_flush
            if on_chunk is not None and pending:
                text = bytes(pending).decode("utf-8", errors="replace")
                pending.clear()
                last_flush = time.monotonic()
                try:
                    on_chunk(name, text)
                except Exception:
                    pass

        while True:
            chunk = stream.read1(4096) if hasattr(stream, "read1") else stream.read(4096)
            if not chunk:
                flush_pending()
                return
            with output_lock:
                remaining = _MAX_COMMAND_OUTPUT_BYTES - len(output[name])
                if remaining > 0:
                    output[name].extend(chunk[:remaining])
            if on_chunk is not None:
                pending.extend(chunk)
                if len(pending) >= 4096 or (time.monotonic() - last_flush) >= 0.1:
                    flush_pending()

    for name in ("stdout", "stderr"):
        stream = getattr(proc, name)
        if stream is None:
            continue
        reader = threading.Thread(target=drain, args=(name, stream), daemon=True)
        reader.start()
        readers.append(reader)

    return output, output_lock, readers


def _join_output_readers(readers: list[threading.Thread]) -> None:
    for reader in readers:
        reader.join(timeout=0.25)


def _decoded_output(
    output: dict[str, bytearray], output_lock: threading.Lock
) -> tuple[str, str]:
    with output_lock:
        stdout = bytes(output["stdout"]).decode("utf-8", errors="replace")
        stderr = bytes(output["stderr"]).decode("utf-8", errors="replace")
    return stdout, stderr


def _command_result(
    cmd: str,
    cwd: str,
    proc: subprocess.Popen,
    output: dict[str, bytearray],
    output_lock: threading.Lock,
) -> dict[str, Any]:
    stdout, stderr = _decoded_output(output, output_lock)
    return {
        "command": cmd,
        "cwd": cwd or ".",
        "returncode": proc.returncode,
        "stdout": stdout,
        "stderr": stderr,
    }


def _is_server_command(cmd: str) -> bool:
    return any(p.search(cmd) for p in _SERVER_COMMAND_PATTERNS)


_is_known_server_command = _is_server_command


def _register_background_process(proc: subprocess.Popen) -> None:
    with _BACKGROUND_PROCESSES_LOCK:
        _BACKGROUND_PROCESSES[proc.pid] = proc


def _background_process_result(
    cmd: str,
    cwd: str,
    proc: subprocess.Popen,
    output: dict[str, bytearray],
    output_lock: threading.Lock,
) -> dict[str, Any]:
    stdout, stderr = _decoded_output(output, output_lock)
    message = (
        "Process started successfully in the background "
        f"(PID: {proc.pid}). It is likely running on a port (e.g., 3000 or 5173)."
    )
    return {
        "command": cmd,
        "cwd": cwd or ".",
        "returncode": None,
        "stdout": stdout,
        "stderr": stderr,
        "background": True,
        "pid": proc.pid,
        "message": message,
    }


def _terminate_process_tree(proc: subprocess.Popen) -> None:
    if os.name == "nt":
        try:
            import psutil

            try:
                parent = psutil.Process(proc.pid)
                children = parent.children(recursive=True)
                targets = [*children, parent]
                for target in targets:
                    try:
                        target.terminate()
                    except psutil.NoSuchProcess:
                        pass
                _gone, alive = psutil.wait_procs(targets, timeout=5)
                for target in alive:
                    try:
                        target.kill()
                    except psutil.NoSuchProcess:
                        pass
                if alive:
                    psutil.wait_procs(alive, timeout=5)
                if proc.poll() is None:
                    proc.wait(timeout=5)
                return
            except psutil.NoSuchProcess:
                if proc.poll() is None:
                    proc.wait(timeout=5)
                return
        except Exception:
            pass

        result = subprocess.run(
            ["taskkill", "/T", "/F", "/PID", str(proc.pid)],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        if result.returncode != 0 and proc.poll() is None:
            detail = (result.stderr or result.stdout or "").strip()
            raise ToolExecutionError(
                f"Could not stop background process {proc.pid}: {detail or 'taskkill failed'}"
            )
        proc.wait(timeout=5)
        return

    try:
        os.killpg(proc.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        pass
    try:
        os.killpg(proc.pid, 0)
    except ProcessLookupError:
        pass
    else:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    proc.wait(timeout=5)


def stop_background_process(pid: int) -> dict[str, Any]:
    """Stop a process tree previously started by this tool in this backend session."""
    if isinstance(pid, bool) or not isinstance(pid, int) or pid <= 0:
        raise ToolExecutionError("PID must be a positive integer.")

    with _BACKGROUND_PROCESSES_LOCK:
        proc = _BACKGROUND_PROCESSES.get(pid)
        if proc is None:
            raise ToolExecutionError(
                f"Background process PID {pid} was not started by this session."
            )
        if proc.poll() is not None:
            _BACKGROUND_PROCESSES.pop(pid, None)
            return {"pid": pid, "stopped": False, "message": "Process had already exited."}

        _terminate_process_tree(proc)
        proc.wait(timeout=5)
        _BACKGROUND_PROCESSES.pop(pid, None)

    return {"pid": pid, "stopped": True}


def kill_all_background_processes() -> None:
    with _BACKGROUND_PROCESSES_LOCK:
        processes = list(_BACKGROUND_PROCESSES.values())
        _BACKGROUND_PROCESSES.clear()
    for proc in processes:
        if proc.poll() is None:
            try:
                _terminate_process_tree(proc)
            except Exception:
                continue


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
        if name == "grep":
            return grep(
                project_root,
                str(args["pattern"]),
                str(args.get("glob", "**/*")),
                int(args.get("context_lines", 0)),
            )
    except (SecurityError, KeyError, TypeError) as exc:
        raise ToolExecutionError(str(exc)) from exc

    raise ToolExecutionError(f"Tool {name!r} is not available in read-only dispatcher.")
