"""Git repository helpers for pre-edit snapshots and one-click undo."""

from __future__ import annotations

import re
import subprocess
import os
import tempfile
from pathlib import Path
from typing import Any

from app.agent.tools import ToolExecutionError

_SHA_RE = re.compile(r"^[0-9a-fA-F]{7,40}$")
_GIT_IDENTITY_FLAGS = ["-c", "user.name=Forgegravity", "-c", "user.email=forgegravity@local"]


def has_git_repo(project_root: str | Path) -> bool:
    """Return True if `.git` exists at the root of `project_root`."""
    return (Path(project_root).resolve() / ".git").exists()


def _run_git(project_root: Path, args: list[str]) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    env["GIT_TERMINAL_PROMPT"] = "0"
    return subprocess.run(
        ["git", "-c", "core.fsmonitor=false", "-c", "core.hooksPath="+os.devnull, *args],
        cwd=str(project_root),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=30,
        env=env,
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

    fd, index_path = tempfile.mkstemp(prefix="forgegravity-index-", suffix=".tmp")
    os.close(fd)
    os.unlink(index_path)
    env = os.environ.copy()
    env["GIT_INDEX_FILE"] = index_path
    env["GIT_TERMINAL_PROMPT"] = "0"
    try:
        read_res = subprocess.run(
            ["git", "-c", "core.fsmonitor=false", "-c", "core.hooksPath="+os.devnull, "read-tree", "HEAD"],
            cwd=str(root), env=env, capture_output=True, text=True, check=False,
        )
        if read_res.returncode != 0:
            raise ToolExecutionError(f"git read-tree HEAD failed: {read_res.stderr.strip()}")
        add_res = subprocess.run(
            ["git", "-c", "core.fsmonitor=false", "-c", "core.hooksPath="+os.devnull, "add", "-A"],
            cwd=str(root), env=env, capture_output=True, text=True, check=False,
        )
        if add_res.returncode != 0:
            raise ToolExecutionError(f"git add -A failed: {add_res.stderr.strip()}")
        write_res = subprocess.run(
            ["git", "write-tree"], cwd=str(root), env=env,
            capture_output=True, text=True, check=False,
        )
        if write_res.returncode != 0:
            raise ToolExecutionError(f"git write-tree failed: {write_res.stderr.strip()}")
        tree = write_res.stdout.strip()
        message = f"snapshot: {chat_id} turn {turn}"
        commit_res = subprocess.run(
            ["git", "-c", "commit.gpgsign=false", "-c", "core.hooksPath="+os.devnull,
             "-c", "user.name=Forgegravity", "-c", "user.email=forgegravity@local",
             "commit-tree", tree, "-m", message],
            cwd=str(root), env=env, capture_output=True, text=True, check=False,
            timeout=30,
        )
        if commit_res.returncode != 0:
            raise ToolExecutionError(f"git commit-tree failed: {commit_res.stderr.strip()}")
        sha = commit_res.stdout.strip()
    finally:
        try:
            os.unlink(index_path)
        except FileNotFoundError:
            pass
    ref = f"refs/forgegravity/{int(chat_id)}/{int(turn)}"
    update_res = _run_git(root, ["update-ref", ref, sha])
    if update_res.returncode != 0:
        raise ToolExecutionError(f"git update-ref failed: {update_res.stderr.strip() or update_res.stdout.strip()}")
    prune_git_snapshot_refs(root, chat_id)
    return sha


def prune_git_snapshot_refs(project_root: Path, chat_id: int | None = None) -> None:
    prefix = f"refs/forgegravity/{int(chat_id)}/" if chat_id is not None else "refs/forgegravity/"
    res = _run_git(project_root, ["for-each-ref", "--sort=-creatordate", "--format=%(refname)", prefix])
    refs = [line.strip() for line in res.stdout.splitlines() if line.strip()]
    for ref in refs[50:]:
        _run_git(project_root, ["update-ref", "-d", ref])


def delete_chat_snapshot_refs(project_root: str | Path, chat_id: int) -> None:
    root = Path(project_root).resolve()
    if not has_git_repo(root):
        return
    prefix = f"refs/forgegravity/{int(chat_id)}/"
    res = _run_git(root, ["for-each-ref", "--format=%(refname)", prefix])
    for ref in res.stdout.splitlines():
        if ref.strip():
            _run_git(root, ["update-ref", "-d", ref.strip()])


def undo_git_snapshot(project_root: str | Path, sha: str, confirm_dirty: bool = False) -> dict[str, Any]:
    """Restore snapshot differences without resetting the user's branch."""
    root = Path(project_root).resolve()
    if not has_git_repo(root):
        raise ToolExecutionError("Git repository is not initialized. Initialize Git first.")
    if not _SHA_RE.fullmatch((sha or "").strip()):
        raise ToolExecutionError(f"Invalid snapshot SHA: {sha!r}")

    target_sha = sha.strip()

    refs_res = _run_git(root, ["for-each-ref", "--format=%(objectname)", "refs/forgegravity/"])
    allowed = {line.strip() for line in refs_res.stdout.splitlines() if line.strip()}
    verify_res = _run_git(root, ["rev-parse", f"{target_sha}^{{commit}}"])
    resolved = verify_res.stdout.strip()
    if verify_res.returncode != 0 or resolved not in allowed:
        raise ToolExecutionError(f"Invalid snapshot SHA: {sha!r}")
    target_sha = resolved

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
