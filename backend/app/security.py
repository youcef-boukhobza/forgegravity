"""Security primitives: path sandboxing and command denylist enforcement."""

from __future__ import annotations

import re
from pathlib import Path, PurePosixPath, PureWindowsPath


class SecurityError(ValueError):
    """Raised when a path or command violates the Forgegravity sandbox."""


_DENYLIST_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"(^|\s|[;&|])sudo(\s|$)", re.IGNORECASE), "Usage of 'sudo' is blocked."),
    (
        re.compile(r"rm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r|--recursive\s+--force)\s+(/\*?|~|\$HOME)(\s|$)"),
        "Destructive recursive root/home deletion is blocked.",
    ),
    (
        re.compile(r"rm\s+-[a-zA-Z]*r[a-zA-Z]*\s+-[a-zA-Z]*f[a-zA-Z]*\s+(/\*?|~|\$HOME)(\s|$)"),
        "Destructive recursive root/home deletion is blocked.",
    ),
    (
        re.compile(r"git\s+push\s+.*(--force\b|-f\b)", re.IGNORECASE),
        "Force-pushing with git is blocked.",
    ),
    (
        re.compile(r"(curl|wget)\b.*\|\s*(sh|bash|zsh|pwsh|powershell)\b", re.IGNORECASE),
        "Piping remote downloads directly into a shell is blocked.",
    ),
    (
        re.compile(r"chmod\s+(-[a-zA-Z]*R[a-zA-Z]*\s+)?777\b"),
        "Setting world-writable 777 permissions is blocked.",
    ),
    (
        re.compile(r"\b(mkfs(\.[a-z0-9]+)?|dd\s+if=.*of=/dev/)", re.IGNORECASE),
        "Low-level disk formatting/writing commands are blocked.",
    ),
)


def _is_explicit_absolute(raw_path: str) -> bool:
    if not raw_path:
        return False
    if raw_path.startswith(("/", "\\")):
        return True
    if PurePosixPath(raw_path).is_absolute() or PureWindowsPath(raw_path).is_absolute():
        return True
    if len(raw_path) >= 2 and raw_path[1] == ":" and raw_path[0].isalpha():
        return True
    return False


def resolve_project_path(project_root: str | Path, target: str = ".") -> Path:
    """Resolve `target` strictly inside `project_root`.

    Rejects explicit absolute paths and path traversal (`..`) escaping the root.
    """
    root = Path(project_root).resolve()
    cleaned = (target or ".").strip()

    if _is_explicit_absolute(cleaned):
        raise SecurityError(f"Absolute paths are not allowed: {target!r}")

    candidate = (root / cleaned).resolve()
    if not candidate.is_relative_to(root):
        raise SecurityError(f"Path escapes project sandbox: {target!r}")

    return candidate


def validate_command(cmd: str) -> None:
    """Reject commands matching the security denylist."""
    normalized = " ".join((cmd or "").strip().split())
    if not normalized:
        raise SecurityError("Command cannot be empty.")

    for pattern, reason in _DENYLIST_PATTERNS:
        if pattern.search(normalized):
            raise SecurityError(f"Command blocked by security policy: {reason}")


def is_binary_bytes(sample: bytes) -> bool:
    """Detect likely binary file content via NUL bytes."""
    return b"\x00" in sample
