"""CLI entry point (`forgegravity` / `fg`) to launch the desktop app or local server."""

from __future__ import annotations

import argparse
import os
import sys
import threading
import time
import webbrowser
from pathlib import Path

import uvicorn

from app.config import settings


def _probe_host(host: str) -> str:
    return "127.0.0.1" if host in ("0.0.0.0", "::") else host


def _wait_for_server(host: str, port: int, timeout: float = 15.0) -> bool:
    """Poll /api/health until the local server responds with HTTP 200."""
    import httpx

    deadline = time.monotonic() + timeout
    url = f"http://{_probe_host(host)}:{port}/api/health"
    while time.monotonic() < deadline:
        try:
            resp = httpx.get(url, timeout=0.5)
            if resp.status_code == 200:
                return True
        except Exception:
            pass
        time.sleep(0.2)
    return False


def _run_uvicorn_in_thread(host: str, port: int) -> tuple[uvicorn.Server, threading.Thread]:
    from app.main import app as fastapi_app

    config = uvicorn.Config(
        fastapi_app,
        host=host,
        port=port,
        log_level="warning",
        access_log=False,
    )
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    return server, thread


def _run_pywebview(host: str, port: int) -> int:
    import webview

    server, _thread = _run_uvicorn_in_thread(host, port)
    if not _wait_for_server(host, port):
        print("ERROR: Server failed to start", file=sys.stderr)
        server.should_exit = True
        return 1

    url = f"http://{_probe_host(host)}:{port}/"
    window_ref: list[webview.Window] = []

    class Api:
        def pick_folder(self) -> str | None:
            if not window_ref:
                return None
            dialog_type = getattr(getattr(webview, "FileDialog", None), "FOLDER", webview.FOLDER_DIALOG)
            result = window_ref[0].create_file_dialog(dialog_type)
            if result and len(result) > 0:
                return str(result[0])
            return None

    api = Api()
    window = webview.create_window(
        "Forgegravity",
        url,
        width=1400,
        height=900,
        min_size=(900, 600),
        js_api=api,
        background_color="#0A0E17",
    )
    window_ref.append(window)

    try:
        webview.start(gui="edgechromium", debug=False)
    finally:
        server.should_exit = True
    return 0


def _run_server(host: str, port: int, *, open_browser: bool, reload: bool) -> int:
    is_frozen = bool(getattr(sys, "frozen", False))
    if open_browser:
        def _open() -> None:
            if _wait_for_server(host, port):
                webbrowser.open(f"http://{_probe_host(host)}:{port}/")

        threading.Thread(target=_open, daemon=True).start()

    if reload and not is_frozen:
        uvicorn.run(
            "app.main:app",
            host=host,
            port=port,
            reload=True,
        )
    else:
        from app.main import app as fastapi_app

        uvicorn.run(
            fastapi_app,
            host=host,
            port=port,
            reload=False,
        )
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="forgegravity",
        description="Launch the Forgegravity local AI coding agent.",
    )
    parser.add_argument(
        "project_path",
        nargs="?",
        default=".",
        help="Path to the project directory (defaults to current working directory).",
    )
    parser.add_argument("--host", default=settings.host, help="Bind host.")
    parser.add_argument("--port", type=int, default=settings.port, help="Bind port.")
    parser.add_argument("--reload", action="store_true", help="Enable auto-reload.")
    parser.add_argument("--allow-network-bind", action="store_true", help="Allow binding to a non-loopback host.")
    parser.add_argument("--browser", action="store_true", help="Open in default browser (legacy mode).")
    parser.add_argument("--no-browser", action="store_true", help="Server only: do not open a window or browser.")
    args = parser.parse_args(argv)

    loopback_hosts = {"127.0.0.1", "localhost", "::1"}
    if args.host.lower() not in loopback_hosts and not args.allow_network_bind:
        parser.error("Refusing non-loopback bind; pass --allow-network-bind explicitly.")
    if args.host.lower() not in loopback_hosts:
        print(f"WARNING: Forgegravity is exposing an HTTP server on {args.host}:{args.port}.")

    os.environ["FORGEGRAVITY_DEFAULT_PROJECT"] = str(Path(args.project_path).resolve())

    if args.no_browser:
        return _run_server(args.host, args.port, open_browser=False, reload=args.reload)

    if args.browser or args.reload:
        return _run_server(args.host, args.port, open_browser=not args.no_browser, reload=args.reload)

    try:
        import webview  # noqa: F401
    except ImportError:
        print("WARN: pywebview not installed, falling back to browser", file=sys.stderr)
        return _run_server(args.host, args.port, open_browser=True, reload=False)

    return _run_pywebview(args.host, args.port)


if __name__ == "__main__":
    raise SystemExit(main())
