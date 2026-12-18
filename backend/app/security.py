"""Security primitives: path sandboxing and command denylist enforcement."""

from __future__ import annotations

import re
import shlex
import secrets
from pathlib import Path, PurePosixPath, PureWindowsPath


class SecurityError(ValueError):
    """Raised when a path or command violates the Forgegravity sandbox."""


SESSION_TOKEN = secrets.token_urlsafe(32)

_METACHAR_RE = re.compile(r"[;&|><`]|\$\(|\r|\n")
_SHELL_EXPANSION_RE = re.compile(r"%[^%\r\n]+%|\$[A-Za-z_][A-Za-z0-9_]*|\$\{[^}\r\n]+\}")
_SAFE_NPM_SCRIPTS: frozenset[str] = frozenset({
    "test",
    "test:unit",
    "test:e2e",
    "test:offline",
    "build",
    "lint",
    "typecheck",
    "check",
    "format:check",
    "dev",
    "start",
    "serve",
})
_NPM_BUILTINS: frozenset[str] = frozenset({
    "init",
    "install",
    "i",
    "create",
    "add",
    "uninstall",
    "remove",
    "update",
    "outdated",
    "list",
    "ls",
    "info",
    "view",
    "audit",
})

_DENYLIST_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\b(sudo|runas)\b", re.I), "Privilege escalation is blocked."),
    (re.compile(r"\brm\b.*(?:-r|--recursive).*(?:-f|--force)|\brm\b.*(?:-f|--force).*(?:-r|--recursive)", re.I),
     "Recursive forced deletion is blocked."),
    (re.compile(r"\brm\s+-[^\s]*[rf][^\s]*\s+(?:/|~/?|\.\.?|[A-Za-z]:[/\\\\]|\\\\\\\\)", re.I),
     "Recursive deletion outside the project is blocked."),
    (re.compile(r"\b(?:del|erase|rmdir|rd)\b.*(?:/s|/q).*([A-Za-z]:[/\\\\]|\\\\\\\\|/$|~)", re.I),
     "Recursive Windows deletion is blocked."),
    (re.compile(r"\bRemove-Item\b.*(?:-Recurse|-r).*?(?:-Force|-f)", re.I),
     "Recursive PowerShell deletion is blocked."),
    (re.compile(r"\bfind\b.*-delete\b", re.I), "find -delete is blocked."),
    (re.compile(r"\b(?:format|diskpart)\b", re.I), "Disk administration is blocked."),
    (re.compile(r"\b(?:shutdown|reboot)\b", re.I), "System shutdown/reboot is blocked."),
    (re.compile(r"\b(?:reg(?:\.exe)?|sc(?:\.exe)?|setx)\b.*(?:add|delete|set)\b", re.I),
     "Registry/service edits are blocked."),
    (re.compile(r"\b(?:curl|wget)\b.*\|\s*(?:sh|bash|zsh|pwsh|powershell|iex)\b", re.I),
     "Piping remote downloads into a shell is blocked."),
    (re.compile(r"\bcurl\b.*(?:-d\s*@|-F\s*[^=]*=@)", re.I), "Uploading local files is blocked."),
    (re.compile(r"\b(?:scp|nc|ncat|netcat)\b", re.I), "Remote file transfer/network listeners are blocked."),
    (re.compile(r"\bgit\s+reset\s+--hard\b|\bgit\s+clean\b.*-[^ \n]*[fdx]", re.I),
     "Destructive git reset/clean is blocked."),
    (re.compile(r"\bgit\s+push\b.*(?:--force\b|-f\b|\+\w+)", re.I), "Force-push is blocked."),
    (re.compile(r"\bchmod\b.*(?:-R\b.*777\b|777\b.*-R\b)|\bchmod\s+777\b", re.I),
     "World-writable recursive permissions are blocked."),
    (re.compile(r"\bgit\b.*(?:--output(?:=|\b)|(?:^|\s)-c(?:\s|=)|--ext-diff\b|--exec-path(?:=|\b)|--config-env(?:=|\b))", re.I),
     "Git external/config/output flags are blocked."),
    (re.compile(r"\b(?:Get-Content)\b", re.I), "Direct file reading commands are restricted."),
    (re.compile(r"\b(?:Remove-Item|del|erase)\b", re.I), "File deletion commands require approval and explicit tooling."),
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


def resolve_project_path(project_root: str | Path, target: str = ".", *, for_write: bool = False) -> Path:
    """Resolve `target` strictly inside `project_root`.

    Rejects explicit absolute paths and path traversal (`..`) escaping the root.
    """
    root = Path(project_root).resolve()
    cleaned = (target or ".").strip()

    if _is_explicit_absolute(cleaned):
        raise SecurityError(f"Absolute paths are not allowed: {target!r}")
    if cleaned == "~" or cleaned.startswith("~/") or cleaned.startswith("~\\"):
        raise SecurityError(f"Home-directory paths are not allowed: {target!r}")
    normalized_parts = cleaned.replace("\\", "/").split("/")
    if for_write and any(part.lower() == ".git" for part in normalized_parts):
        raise SecurityError(".git paths are blocked.")
    if ".." in normalized_parts:
        raise SecurityError(f"Parent-directory traversal is not allowed: {target!r}")
    if re.match(r"^[A-Za-z]:", cleaned):
        raise SecurityError(f"Drive paths are not allowed: {target!r}")

    candidate = (root / cleaned).resolve()
    if not candidate.is_relative_to(root):
        raise SecurityError(f"Path escapes project sandbox: {target!r}")

    return candidate


def validate_command(cmd: str) -> None:
    """Reject shell syntax and known destructive commands."""
    normalized = " ".join((cmd or "").strip().split())
    if not normalized:
        raise SecurityError("Command cannot be empty.")
    if _METACHAR_RE.search(cmd):
        raise SecurityError("Shell metacharacters are never safe and may not be allowlisted.")

    for pattern, reason in _DENYLIST_PATTERNS:
        if pattern.search(normalized):
            raise SecurityError(f"Command blocked by security policy: {reason}")

    try:
        args = shlex.split(normalized, posix=True)
    except ValueError as exc:
        raise SecurityError("Command quoting is malformed.") from exc
    if args:
        program = Path(args[0].strip("\"'")).name.lower()
        if program in ("npm", "npm.cmd"):
            if len(args) < 2:
                raise SecurityError("npm run requires an explicit allowlisted script.")
            sub = args[1].lower()
            if sub in ("run", "run-script", "r"):
                if len(args) < 3:
                    raise SecurityError("npm run requires an explicit allowlisted script.")
                script = args[2]
                if "*" in script:
                    raise SecurityError("Wildcard npm scripts are blocked.")
                if script.lower() not in _SAFE_NPM_SCRIPTS:
                    raise SecurityError(f"npm run {script} requires approval (not in safe allowlist)")
            elif sub in _NPM_BUILTINS:
                pass
            else:
                if "*" in args[1]:
                    raise SecurityError("Wildcard npm scripts are blocked.")
                if sub not in _SAFE_NPM_SCRIPTS:
                    raise SecurityError(f"npm run {args[1]} requires approval (not in safe allowlist)")
    for arg in args[1:]:
        if arg.startswith("-"):
            continue
        if _SHELL_EXPANSION_RE.search(arg):
            raise SecurityError(f"Environment-variable expansion is not allowed in arguments: {arg!r}")
        if _is_explicit_absolute(arg) or arg == "~" or arg.startswith("~/" ) or arg.startswith("~\\"):
            raise SecurityError(f"Command path must stay inside the project: {arg!r}")
        if ".." in arg.replace("\\", "/").split("/"):
            raise SecurityError(f"Command path must not use parent traversal: {arg!r}")


def parse_command(cmd: str) -> list[str]:
    """Parse a command with POSIX quoting or Windows-compatible whitespace splitting."""
    if not cmd or not cmd.strip():
        return []
    validate_command(cmd)
    try:
        if PureWindowsPath(cmd).drive:
            return shlex.split(cmd, posix=False)
    except ValueError:
        pass
    return shlex.split(cmd, posix=True)


_SAFE_COMMANDS: dict[str, frozenset[str]] = {
    "git": frozenset({"status", "diff", "log"}),
    "ls": frozenset(),
    "dir": frozenset(),
    "pwd": frozenset(),
    "pytest": frozenset(),
    "python": frozenset(),
    "cat": frozenset(),
    "head": frozenset(),
    "tail": frozenset(),
    "echo": frozenset(),
}

_GIT_FORBIDDEN_FLAGS = {
    "--output",
    "-c",
    "--ext-diff",
    "--exec-path",
    "--config-env",
}


def is_safe_command(cmd: str) -> bool:
    """Return True only for an exact, explicit command allowlist match."""
    try:
        validate_command(cmd)
        args = parse_command(cmd)
    except (SecurityError, ValueError):
        return False
    if not args:
        return False

    program = Path(args[0].strip("\"'")).name.lower()
    if program not in _SAFE_COMMANDS:
        return False
    if program == "pytest":
        allowed = {"-q", "--quiet", "-v", "--verbose", "-x", "--exitfirst", "-k", "-m", "--maxfail"}
        return all(arg in allowed or arg.startswith("-") and arg in allowed or not arg.startswith("-") for arg in args[1:])
    if program == "python":
        return len(args) >= 3 and args[1:] and args[1:3] == ["-m", "pytest"]
    if program == "git":
        if len(args) < 2:
            return False
        subcommand = args[1].lower()
        if subcommand not in _SAFE_COMMANDS["git"]:
            return False
        forbidden = {arg.lower().split("=", 1)[0] for arg in args[2:]}
        if forbidden & _GIT_FORBIDDEN_FLAGS:
            return False
        return True
    if program in ("cat", "head", "tail"):
        return len(args) == 2
    if program == "echo":
        return len(args) >= 1
    return len(args) == 1


def is_binary_bytes(sample: bytes) -> bool:
    """Detect likely binary file content via NUL bytes."""
    return b"\x00" in sample
