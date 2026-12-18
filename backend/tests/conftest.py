"""Shared pytest fixtures for authenticated local API testing."""

from __future__ import annotations

from collections.abc import Generator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.main import app


class AuthedTestClient(TestClient):
    """TestClient sending localhost Host header and session token for HTTP and WebSocket."""

    def __init__(self, app_obj: Any = app, base_url: str = "http://127.0.0.1:8000", **kwargs: Any) -> None:
        super().__init__(app_obj, base_url=base_url, **kwargs)
        self.headers.update({"X-Forgegravity-Token": app_obj.state.session_token})

    def websocket_connect(self, url: str, subprotocols: Any = None, **kwargs: Any) -> Any:
        headers = dict(kwargs.pop("headers", None) or {})
        headers.setdefault("host", "127.0.0.1:8000")
        headers.setdefault("x-forgegravity-token", self.app.state.session_token)  # type: ignore[attr-defined]
        return super().websocket_connect(url, subprotocols=subprotocols, headers=headers, **kwargs)


def make_authed_client(app_obj: Any = app, base_url: str = "http://127.0.0.1:8000") -> AuthedTestClient:
    """Create an authenticated TestClient configured for localhost."""
    return AuthedTestClient(app_obj, base_url=base_url)


@pytest.fixture
def app_instance() -> Any:
    return app


@pytest.fixture
def client(app_instance: Any) -> Generator[AuthedTestClient, None, None]:
    with TestClient(app_instance, base_url="http://127.0.0.1:8000") as bootstrap_client:
        res = bootstrap_client.get("/api/bootstrap")
        token = res.json().get("session_token") if res.status_code == 200 else None
    with AuthedTestClient(app_instance, base_url="http://127.0.0.1:8000") as test_client:
        if token:
            test_client.headers.update({"X-Forgegravity-Token": token})
        yield test_client
