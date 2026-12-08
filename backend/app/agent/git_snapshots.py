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

    stash_res = _run_git(root, ["-c", "commit.gpgsign=false", "stash", "create", f"forgegravity snapshot {chat_id} turn {turn}"])
    if stash_res.returncode != 0:
        raise ToolExecutionError(f"git stash create failed: {stash_res.stderr.strip() or stash_res.stdout.strip()}")
    sha = stash_res.stdout.strip()
    if not sha:
        head_res = _run_git(root, ["rev-parse", "HEAD"])
        if head_res.returncode != 0:
            raise ToolExecutionError(f"git rev-parse HEAD failed: {head_res.stderr.strip()}")
        sha = head_res.stdout.strip()
    ref = f"refs/forgegravity/{int(chat_id)}/{int(turn)}"
    update_res = _run_git(root, ["update-ref", ref, sha])
    if update_res.returncode != 0:
        raise ToolExecutionError(f"git update-ref failed: {update_res.stderr.strip() or update_res.stdout.strip()}")
    return sha


def undo_git_snapshot(project_root: str | Path, sha: str, confirm_dirty: bool = True) -> dict[str, Any]:
    """Restore snapshot differences without resetting the user's branch."""
    root = Path(project_root).resolve()
    if not has_git_repo(root):
        raise ToolExecutionError("Git repository is not initialized. Initialize Git first.")
    if not _SHA_RE.fullmatch((sha or "").strip()):
        raise ToolExecutionError(f"Invalid snapshot SHA: {sha!r}")

    target_sha = sha.strip()

    diff_res = _run_git(root, ["diff", "--name-status", target_sha, "--"])
    changed = diff_res.stdout.strip()
    working_res = _run_git(root, ["diff", "--name-status", "--"])
    dirty = working_res.stdout.strip()
    if dirty and not confirm_dirty:
        return {
            "ok": False,
            "sha": target_sha,
            "requires_confirmation": True,
            "diff": working_res.stdout,
            "snapshot_diff": changed,
        }

    paths_res = _run_git(root, ["diff", "--name-only", target_sha, "--"])
    paths = [line.strip() for line in paths_res.stdout.splitlines() if line.strip()]
    if paths:
        restore_res = _run_git(root, ["restore", "--source", target_sha, "--worktree", "--", *paths])
        if restore_res.returncode != 0:
            raise ToolExecutionError(f"git restore failed: {restore_res.stderr.strip() or restore_res.stdout.strip()}")

    untracked_res = _run_git(root, ["ls-files", "--others", "--exclude-standard"])
    snapshot_files_res = _run_git(root, ["ls-tree", "-r", "--name-only", target_sha])
    snapshot_files = set(snapshot_files_res.stdout.splitlines())
    removed: list[str] = []
    for rel in untracked_res.stdout.splitlines():
        if rel and rel not in snapshot_files:
            candidate = (root / rel).resolve()
            if candidate.is_relative_to(root) and candidate.is_file():
                candidate.unlink()
                removed.append(rel)

    return {"ok": True, "sha": target_sha, "removed": removed}
