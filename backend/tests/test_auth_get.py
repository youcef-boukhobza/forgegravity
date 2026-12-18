"""Authentication and Host header validation regression tests (T07)."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.db import init_db
from app.main import app


def _setup_db(tmp_path: Path, name: str = "auth-get.db") -> None:
    init_db(
        db_url=f"sqlite:///{(tmp_path / name).as_posix()}",
        default_project_path=tmp_path,
    )


def test_get_projects_without_token_rejected(tmp_path: Path) -> None:
    _setup_db(tmp_path)
    with TestClient(app, base_url="http://127.0.0.1:8000") as unauth_client:
        res = unauth_client.get("/api/projects")
        assert res.status_code in (401, 403)


def test_get_projects_with_token_accepted(tmp_path: Path) -> None:
    _setup_db(tmp_path)
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        boot = client.get("/api/bootstrap")
        assert boot.status_code == 200
        token = boot.json()["session_token"]
        res = client.get("/api/projects", headers={"X-Forgegravity-Token": token})
        assert res.status_code == 200


def test_host_testserver_does_not_bypass_token(tmp_path: Path) -> None:
    _setup_db(tmp_path)
    with TestClient(app, base_url="http://testserver") as client:
        res = client.get("/api/projects", headers={"Host": "testserver"})
        assert res.status_code in (401, 403)


def test_host_ipv6_localhost_accepted(tmp_path: Path) -> None:
    _setup_db(tmp_path)
    with TestClient(app, base_url="http://[::1]") as client:
        boot = client.get("/api/bootstrap", headers={"Host": "[::1]"})
        assert boot.status_code == 200
        token = boot.json()["session_token"]
        res = client.get(
            "/api/projects",
            headers={"Host": "[::1]", "X-Forgegravity-Token": token},
        )
        assert res.status_code == 200


def test_host_ipv6_with_port_accepted(tmp_path: Path) -> None:
    _setup_db(tmp_path)
    with TestClient(app, base_url="http://[::1]:8000") as client:
        boot = client.get("/api/bootstrap", headers={"Host": "[::1]:8000"})
        assert boot.status_code == 200
        token = boot.json()["session_token"]
        res = client.get(
            "/api/projects",
            headers={"Host": "[::1]:8000", "X-Forgegravity-Token": token},
        )
        assert res.status_code == 200


def test_host_evil_rejected(tmp_path: Path) -> None:
    _setup_db(tmp_path)
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        res = client.get("/api/health", headers={"Host": "evil.com"})
        assert res.status_code == 403
