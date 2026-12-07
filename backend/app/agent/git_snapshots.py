"""Git repository helpers for pre-edit snapshots and one-click undo."""

from __future__ import annotations

import re
import subprocess
from pathlib import Path
from typing import Any

from app.agent.tools import ToolExecutionError

_SHA_RE = re.compile(r"^[0-9a-fA-F]{7,40}$")
_GIT_IDENTITY_FLAGS = ["-c", "user.name=Forgegravity", "-c", "user.email=forgegravity@local"]


def has_git_repo(project_root: str | Path) -> bool:
    """Return True if `.git` exists at the root of `project_root`."""
    return (Path(project_root).resolve() / ".git").exists()


def _run_git(project_root: Path, args: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", *args],
        cwd=str(project_root),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=30,
    )


def init_git_repo(project_root: str | Path) -> dict[str, Any]:
    """Initialize a git repository at `project_root` with an initial snapshot commit."""
    root = Path(project_root).resolve()
    init_res = _run_git(root, ["init"])
    if init_res.returncode != 0:
        raise ToolExecutionError(f"git init failed: {init_res.stderr.strip() or init_res.stdout.strip()}")

    _run_git(root, ["add", "-A"])
    commit_res = _run_git(
        root,
        [*_GIT_IDENTITY_FLAGS, "commit", "--allow-empty", "-m", "chore: initial forgegravity snapshot"],
    )
    if commit_res.returncode != 0:
        raise ToolExecutionError(
            f"git initial commit failed: {commit_res.stderr.strip() or commit_res.stdout.strip()}"
        )

    head_res = _run_git(root, ["rev-parse", "HEAD"])
    sha = head_res.stdout.strip() if head_res.returncode == 0 else None
    return {"ok": True, "has_git": True, "sha": sha}


def create_git_snapshot(project_root: str | Path, chat_id: int, turn: int) -> str | None:
    """Create a pre-edit git snapshot commit (`snapshot: <chat_id> turn <turn>`) and return its SHA.

    Returns None when the project has no `.git` directory.
    """
    root = Path(project_root).resolve()
    if not has_git_repo(root):
        return None

    add_res = _run_git(root, ["add", "-A"])
    if add_res.returncode != 0:
        raise ToolExecutionError(f"git add failed: {add_res.stderr.strip() or add_res.stdout.strip()}")

    commit_msg = f"snapshot: {chat_id} turn {turn}"
    commit_res = _run_git(
        root,
        [*_GIT_IDENTITY_FLAGS, "commit", "--allow-empty", "-m", commit_msg],
    )
    if commit_res.returncode != 0:
        raise ToolExecutionError(
            f"git snapshot commit failed: {commit_res.stderr.strip() or commit_res.stdout.strip()}"
        )

    head_res = _run_git(root, ["rev-parse", "HEAD"])
    if head_res.returncode != 0:
        raise ToolExecutionError(f"git rev-parse HEAD failed: {head_res.stderr.strip()}")
    return head_res.stdout.strip()


def undo_git_snapshot(project_root: str | Path, sha: str) -> dict[str, Any]:
    """Hard-reset the repository back to `sha`."""
    root = Path(project_root).resolve()
    if not has_git_repo(root):
        raise ToolExecutionError("Git repository is not initialized. Initialize Git first.")
    if not _SHA_RE.fullmatch((sha or "").strip()):
        raise ToolExecutionError(f"Invalid snapshot SHA: {sha!r}")

    target_sha = sha.strip()
    reset_res = _run_git(root, ["reset", "--hard", target_sha])
    if reset_res.returncode != 0:
        raise ToolExecutionError(
            f"git reset --hard failed: {reset_res.stderr.strip() or reset_res.stdout.strip()}"
        )
    return {"ok": True, "sha": target_sha}
