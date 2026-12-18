"""M2 (projects), M3 (UX, mentions, compress, appearance), and Text-Based Tool Calling tests."""

from __future__ import annotations

import json
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import pytest
from conftest import make_authed_client as TestClient
from sqlmodel import Session, select

from app.agent.git_snapshots import init_git_repo
from app.agent.loop import (
    parse_fallback_tool_calls_with_status,
    run_react_loop,
    smart_route_with_mode,
)
from app.db import get_engine, init_db
from app.main import app
from app.models import Chat, ChatFile, Message, Project
from app.recommender import OllamaModelInfo


def test_text_based_tool_call_parsing_xml() -> None:
    raw = '<tool_call>\n{"name": "list_dir", "arguments": {"path": "app"}}\n</tool_call>'
    calls, invalid = parse_fallback_tool_calls_with_status(raw)
    assert invalid is False
    assert calls == [{"name": "list_dir", "arguments": {"path": "app"}}]


def test_text_based_tool_call_parsing_json_block() -> None:
    raw = 'I will inspect the directory:\n```json\n{"name": "read_file", "arguments": {"path": "README.md"}}\n```'
    calls, invalid = parse_fallback_tool_calls_with_status(raw)
    assert invalid is False
    assert calls == [{"name": "read_file", "arguments": {"path": "README.md"}}]


def test_text_based_tool_call_parsing_action_format() -> None:
    raw = 'Thought: check files\nAction: search_files\nAction Input: {"pattern": "def main", "glob": "**/*.py"}'
    calls, invalid = parse_fallback_tool_calls_with_status(raw)
    assert invalid is False
    assert calls == [{"name": "search_files", "arguments": {"pattern": "def main", "glob": "**/*.py"}}]


def test_text_based_tool_call_invalid_returns_raw() -> None:
    malformed = "<tool_call>\n{invalid json here\n</tool_call>"
    calls, invalid = parse_fallback_tool_calls_with_status(malformed)
    assert calls == []
    assert invalid is True


class _ModeRecordingOllamaClient:
    """Fake Ollama client recording `tools` argument and returning text-based XML tool calls when tools=None."""

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []
        self.turn = 0

    async def chat_stream(
        self,
        model: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        context_length: int = 32768,
    ) -> AsyncIterator[dict[str, Any]]:
        self.turn += 1
        self.calls.append({"model": model, "tools": tools, "system": messages[0]["content"]})
        if tools is None:
            if self.turn == 1:
                yield {"message": {"content": '<tool_call>{"name": "list_dir", "arguments": {"path": "."}}</tool_call>'}}
            else:
                yield {"message": {"content": "Text-based directory listing complete."}}
        else:
            if self.turn == 1:
                yield {
                    "message": {
                        "content": "",
                        "tool_calls": [{"function": {"name": "list_dir", "arguments": {"path": "."}}}],
                    }
                }
            else:
                yield {"message": {"content": "Native directory listing complete."}}


@pytest.mark.asyncio
async def test_loop_uses_correct_tool_mode(tmp_path: Path) -> None:
    (tmp_path / "hello.py").write_text("print('hi')\n", encoding="utf-8")

    # 1. Native mode passes tool schemas
    native_client = _ModeRecordingOllamaClient()
    native_events: list[dict[str, Any]] = []
    native_msgs = await run_react_loop(
        chat_id=1,
        user_text="list files",
        project_root=tmp_path,
        model="qwen2.5-coder:7b",
        context_length=32768,
        ollama_client=native_client,  # type: ignore[arg-type]
        history=[],
        emit=lambda e: _collect(native_events, e),
        supports_native_tools=True,
    )
    assert native_client.calls[0]["tools"] is not None
    assert native_msgs[-1]["tool_mode"] == "native"
    assert any(e.get("type") == "done" and e.get("tool_mode") == "native" for e in native_events)

    # 2. Text-based mode omits tools= from Ollama call and injects FALLBACK_TOOL_SYSTEM_PROMPT
    text_client = _ModeRecordingOllamaClient()
    text_events: list[dict[str, Any]] = []
    text_msgs = await run_react_loop(
        chat_id=2,
        user_text="list files",
        project_root=tmp_path,
        model="deepseek-coder:6.7b",
        context_length=16384,
        ollama_client=text_client,  # type: ignore[arg-type]
        history=[],
        emit=lambda e: _collect(text_events, e),
        supports_native_tools=False,
    )
    assert text_client.calls[0]["tools"] is None
    assert "<tool_call>" in text_client.calls[0]["system"]
    assert text_msgs[-1]["tool_mode"] == "text_based"
    assert any(e.get("type") == "tool_result" and "hello.py" in (e.get("result") or "") for e in text_events)


async def _collect(target: list[dict[str, Any]], evt: dict[str, Any]) -> None:
    target.append(evt)


def test_smart_forge_works_with_text_based() -> None:
    only_text_models = [
        OllamaModelInfo(
            name="deepseek-coder:6.7b",
            size_bytes=int(3.6 * (1024**3)),
            parameter_size="7B",
            supports_tools=False,
        ),
        OllamaModelInfo(
            name="starcoder2:3b",
            size_bytes=int(1.8 * (1024**3)),
            parameter_size="3B",
            supports_tools=False,
        ),
    ]
    model, reason, mode = smart_route_with_mode("fix bug in parser.py", only_text_models)
    assert model == "deepseek-coder:6.7b"
    assert reason == "coding"
    assert mode == "text_based"


def test_open_project_creates_record(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    proj_a = tmp_path / "proj_a"
    proj_a.mkdir()
    init_git_repo(proj_a)

    monkeypatch.setenv("FORGEGRAVITY_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("FORGEGRAVITY_DEFAULT_PROJECT", str(tmp_path))
    init_db(db_url=f"sqlite:///{(tmp_path / 'm2_open.db').as_posix()}", default_project_path=tmp_path)

    with TestClient(app) as client:
        res = client.post("/api/projects/open", json={"path": str(proj_a)})
        assert res.status_code == 200
        body = res.json()
        assert body["name"] == "proj_a"
        assert body["has_git"] is True
        assert body["needs_git_init"] is False

        with Session(get_engine()) as session:
            db_proj = session.exec(select(Project).where(Project.name == "proj_a")).first()
            assert db_proj is not None
            assert Path(db_proj.path) == proj_a.resolve()


def test_open_project_without_git_flags(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    no_git = tmp_path / "plain_folder"
    no_git.mkdir()
    (no_git / "app.py").write_text("x = 1\n", encoding="utf-8")

    monkeypatch.setenv("FORGEGRAVITY_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("FORGEGRAVITY_DEFAULT_PROJECT", str(tmp_path))
    init_db(db_url=f"sqlite:///{(tmp_path / 'm2_nogit.db').as_posix()}", default_project_path=tmp_path)

    with TestClient(app) as client:
        res = client.post("/api/projects/open", json={"path": str(no_git)})
        assert res.status_code == 200
        data = res.json()
        assert data["has_git"] is False
        assert data["needs_git_init"] is True

        init_res = client.post(f"/api/projects/{data['project_id']}/init-git")
        assert init_res.status_code == 200
        assert init_res.json()["has_git"] is True
        assert (no_git / ".git").exists()


def test_switch_project_loads_its_chats(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    p1 = tmp_path / "alpha"
    p2 = tmp_path / "beta"
    p1.mkdir()
    p2.mkdir()

    monkeypatch.setenv("FORGEGRAVITY_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("FORGEGRAVITY_DEFAULT_PROJECT", str(p1))
    init_db(db_url=f"sqlite:///{(tmp_path / 'm2_switch.db').as_posix()}", default_project_path=p1)

    with TestClient(app) as client:
        r1 = client.post("/api/projects/open", json={"path": str(p1)}).json()
        r2 = client.post("/api/projects/open", json={"path": str(p2)}).json()

        c1 = client.post("/api/chats", json={"project_id": r1["project_id"], "title": "Alpha Chat"}).json()
        c2 = client.post("/api/chats", json={"project_id": r2["project_id"], "title": "Beta Chat"}).json()

        chats_1 = client.get(f"/api/chats?project_id={r1['project_id']}").json()
        chats_2 = client.get(f"/api/chats?project_id={r2['project_id']}").json()
        assert [c["id"] for c in chats_1] == [c1["id"]]
        assert [c["id"] for c in chats_2] == [c2["id"]]


def test_command_palette_filters_by_typing(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    proj = tmp_path / "palette_proj"
    (proj / "src").mkdir(parents=True)
    (proj / "src" / "router.py").write_text("# router\n", encoding="utf-8")
    (proj / "README.md").write_text("# readme\n", encoding="utf-8")

    monkeypatch.setenv("FORGEGRAVITY_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("FORGEGRAVITY_DEFAULT_PROJECT", str(proj))
    init_db(db_url=f"sqlite:///{(tmp_path / 'm3_palette.db').as_posix()}", default_project_path=proj)

    with TestClient(app) as client:
        opened = client.post("/api/projects/open", json={"path": str(proj)}).json()
        files_resp = client.get(f"/api/projects/{opened['project_id']}/files?q=router")
        assert files_resp.status_code == 200
        assert files_resp.json()["files"] == ["src/router.py"]


def test_compress_conversation_reduces_tokens(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("FORGEGRAVITY_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("FORGEGRAVITY_DEFAULT_PROJECT", str(tmp_path))
    init_db(db_url=f"sqlite:///{(tmp_path / 'm3_compress.db').as_posix()}", default_project_path=tmp_path)

    with TestClient(app) as client:
        chat = client.post("/api/chats", json={"title": "Long Chat"}).json()
        cid = chat["id"]

        with Session(get_engine()) as session:
            for idx in range(8):
                role = "user" if idx % 2 == 0 else "assistant"
                session.add(Message(chat_id=cid, role=role, content=f"Detailed message number {idx} " * 15))
            session.commit()

        before = client.get(f"/api/chats/{cid}/messages").json()
        assert len(before) == 8

        resp = client.post(f"/api/chats/{cid}/compress")
        assert resp.status_code == 200
        payload = resp.json()
        assert payload["compressed"] is True
        assert payload["message_count"] == 4  # 1 summary system message + last 3 messages

        after = client.get(f"/api/chats/{cid}/messages").json()
        assert len(after) == 4
        assert after[0]["role"] == "system"

        with Session(get_engine()) as session:
            db_chat = session.get(Chat, cid)
            assert db_chat is not None and db_chat.compressed_backup
            backup = json.loads(db_chat.compressed_backup)
            assert len(backup) == 8


def test_mention_adds_pinned_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    proj = tmp_path / "mention_proj"
    proj.mkdir()
    (proj / "main.py").write_text("def run(): pass\n", encoding="utf-8")

    monkeypatch.setenv("FORGEGRAVITY_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("FORGEGRAVITY_DEFAULT_PROJECT", str(proj))
    init_db(db_url=f"sqlite:///{(tmp_path / 'm3_mention.db').as_posix()}", default_project_path=proj)

    with TestClient(app) as client:
        opened = client.post("/api/projects/open", json={"path": str(proj)}).json()
        chat = client.post("/api/chats", json={"project_id": opened["project_id"], "title": "Mention"}).json()
        cid = chat["id"]

        pin_res = client.post(f"/api/chats/{cid}/files", json={"path": "main.py", "pinned": True})
        assert pin_res.status_code == 200
        assert pin_res.json()["pinned"] is True

        list_res = client.get(f"/api/chats/{cid}/files")
        assert list_res.status_code == 200
        assert any(f["path"] == "main.py" and f["pinned"] is True for f in list_res.json())

        with Session(get_engine()) as session:
            row = session.get(ChatFile, (cid, "main.py"))
            assert row is not None and row.pinned is True


def test_theme_preference_persists(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("FORGEGRAVITY_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("FORGEGRAVITY_DEFAULT_PROJECT", str(tmp_path))
    init_db(db_url=f"sqlite:///{(tmp_path / 'm3_theme.db').as_posix()}", default_project_path=tmp_path)

    with TestClient(app) as client:
        patch_res = client.patch(
            "/api/settings",
            json={"theme": "light", "font_size": "large", "mascot_sounds": True},
        )
        assert patch_res.status_code == 200
        data = patch_res.json()
        assert data["theme"] == "light"
        assert data["font_size"] == "large"
        assert data["mascot"]["sounds"] is True

        get_res = client.get("/api/settings").json()
        assert get_res["theme"] == "light"
        assert get_res["font_size"] == "large"
        assert get_res["mascot"]["sounds"] is True
