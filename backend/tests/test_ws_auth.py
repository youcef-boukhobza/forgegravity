"""WebSocket Origin, Host, and session token authentication tests."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.main import app


def _valid_token() -> str:
    return str(app.state.session_token)


def test_ws_accepts_127_0_0_1_origin_with_valid_token() -> None:
    token = _valid_token()
    with TestClient(app, base_url="http://127.0.0.1:8090") as ws_client:
        with ws_client.websocket_connect(
            f"/ws?token={token}",
            headers={"Host": "127.0.0.1:8090", "Origin": "http://127.0.0.1:8090"},
        ) as ws:
            ws.send_json({"type": "ping"})
            assert ws.receive_json()["type"] == "pong"


def test_ws_accepts_localhost_origin_with_valid_token() -> None:
    token = _valid_token()
    with TestClient(app, base_url="http://localhost:8090") as ws_client:
        with ws_client.websocket_connect(
            f"/ws?token={token}",
            headers={"Host": "localhost:8090", "Origin": "http://localhost:8090"},
        ) as ws:
            ws.send_json({"type": "ping"})
            assert ws.receive_json()["type"] == "pong"


def test_ws_accepts_vite_dev_origin() -> None:
    token = _valid_token()
    with TestClient(app, base_url="http://127.0.0.1:8090") as ws_client:
        with ws_client.websocket_connect(
            f"/ws?token={token}",
            headers={"Host": "127.0.0.1:8090", "Origin": "http://localhost:5173"},
        ) as ws:
            ws.send_json({"type": "ping"})
            assert ws.receive_json()["type"] == "pong"


def test_ws_rejects_invalid_token() -> None:
    with TestClient(app, base_url="http://127.0.0.1:8090") as ws_client:
        with pytest.raises(WebSocketDisconnect) as exc_info:
            with ws_client.websocket_connect(
                "/ws?token=wrong-token",
                headers={"Host": "127.0.0.1:8090", "Origin": "http://127.0.0.1:8090"},
            ):
                pass
        assert exc_info.value.code == 1008


def test_ws_rejects_missing_token() -> None:
    with TestClient(app, base_url="http://127.0.0.1:8090") as ws_client:
        with pytest.raises(WebSocketDisconnect) as exc_info:
            with ws_client.websocket_connect(
                "/ws",
                headers={"Host": "127.0.0.1:8090", "Origin": "http://127.0.0.1:8090"},
            ):
                pass
        assert exc_info.value.code == 1008


def test_ws_rejects_evil_origin() -> None:
    token = _valid_token()
    with TestClient(app, base_url="http://127.0.0.1:8090") as ws_client:
        with pytest.raises(WebSocketDisconnect) as exc_info:
            with ws_client.websocket_connect(
                f"/ws?token={token}",
                headers={"Host": "127.0.0.1:8090", "Origin": "http://evil.com"},
            ):
                pass
        assert exc_info.value.code == 1008
