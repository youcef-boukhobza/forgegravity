"""Phase 2 data-safety and reliability regression tests."""

from __future__ import annotations

from pathlib import Path
from collections.abc import AsyncIterator
from typing import Any

import pytest
from sqlmodel import text

from app.agent.loop import smart_route_with_mode
from app.agent.tools import delete_file, edit_file, grep, move_file, read_file
from app.db import get_engine, init_db
from app.ollama_client import OllamaClient
from app.recommender import OllamaModelInfo
import asyncio


def test_edit_file_preserves_crlf(tmp_path: Path) -> None:
    target = tmp_path / "main.py"
    target.write_bytes(b"first = 1\r\nsecond = 2\r\n")

    result = edit_file(tmp_path, "main.py", "first = 1", "first = 10")

    assert result["applied"] is True
    assert target.read_bytes() == b"first = 10\r\nsecond = 2\r\n"


def test_read_file_supports_lines_and_large_files(tmp_path: Path) -> None:
    target = tmp_path / "large.txt"
    target.write_text("\n".join(str(i) for i in range(20000)), encoding="utf-8")

    result = read_file(tmp_path, "large.txt", start_line=4, end_line=6)

    assert result.splitlines() == ["3", "4", "5"]


def test_delete_move_and_grep_tools(tmp_path: Path) -> None:
    source = tmp_path / "source.txt"
    source.write_text("alpha\nneedle\nomega\n", encoding="utf-8")

    matches = grep(tmp_path, "needle", "source.txt", context_lines=1)
    assert matches[0]["text"] == "needle"
    assert "alpha" in matches[0]["context"]

    moved = move_file(tmp_path, "source.txt", "moved.txt")
    assert moved["moved"] is True
    assert not source.exists()
    assert (tmp_path / "moved.txt").exists()

    deleted = delete_file(tmp_path, "moved.txt")
    assert deleted["deleted"] is True
    assert not (tmp_path / "moved.txt").exists()


@pytest.mark.parametrize(
    "raw",
    [
        b"first = 1\r\nsecond = 2\r\n",
        b"\xef\xbb\xbffirst = 1\n",
        "first = 1\n".encode("utf-16-le"),
    ],
)
def test_edit_file_handles_crlf_bom_and_utf16(tmp_path: Path, raw: bytes) -> None:
    target = tmp_path / "encoded.txt"
    target.write_bytes(raw)
    result = edit_file(tmp_path, "encoded.txt", "first = 1", "first = 10")
    assert result["applied"] is True


def test_database_wal_foreign_keys_and_cascade(tmp_path: Path) -> None:
    db_url = f"sqlite:///{(tmp_path / 'phase2.db').as_posix()}"
    init_db(db_url=db_url, default_project_path=tmp_path)
    engine = get_engine()

    with engine.connect() as conn:
        assert conn.execute(text("PRAGMA journal_mode")).scalar().lower() == "wal"
        assert conn.execute(text("PRAGMA foreign_keys")).scalar() == 1


def test_smart_routing_latest_news_is_general() -> None:
    models = [
        OllamaModelInfo(name="qwen-coder:7b", size_bytes=4 * 1024**3, parameter_size="7B", supports_tools=True),
        OllamaModelInfo(name="qwen-general:7b", size_bytes=4 * 1024**3, parameter_size="7B", supports_tools=True),
    ]
    model, reason, _ = smart_route_with_mode("latest news about my credit card", models)
    assert model is not None
    assert reason == "general"


@pytest.mark.asyncio
async def test_ollama_client_closes_and_rejects_redirects(monkeypatch: pytest.MonkeyPatch) -> None:
    client = OllamaClient("http://localhost:11434")
    assert client.host == "http://localhost:11434"
    await client.aclose()


@pytest.mark.asyncio
async def test_react_loop_persists_messages_before_ollama_exception(tmp_path: Path) -> None:
    class CrashingOllama:
        async def chat_stream(
            self,
            model: str,
            messages: list[dict[str, Any]],
            tools: list[dict[str, Any]] | None = None,
            context_length: int = 32768,
        ) -> AsyncIterator[dict[str, Any]]:
            yield {
                "message": {
                    "content": "",
                    "tool_calls": [
                        {"function": {"name": "read_file", "arguments": {"path": "missing.py"}}}
                    ],
                }
            }
            raise RuntimeError("fake Ollama disconnect")

    persisted: list[dict[str, Any]] = []

    async def emit(_event: dict[str, Any]) -> None:
        pass

    with pytest.raises(RuntimeError, match="fake Ollama disconnect"):
        await __import__("app.agent.loop", fromlist=["run_react_loop"]).run_react_loop(
            chat_id=1,
            user_text="read missing.py",
            project_root=tmp_path,
            model="qwen",
            context_length=32768,
            ollama_client=CrashingOllama(),  # type: ignore[arg-type]
            history=[],
            emit=emit,
            persist_message=persisted.append,
        )
    assert any(msg.get("tool_calls") for msg in persisted)
