"""CLI entry point (`forgegravity` / `fg`) to launch the local server."""

from __future__ import annotations

import argparse
import os
import sys
import webbrowser
from pathlib import Path

import uvicorn

from app.config import settings


def main() -> None:
    parser = argparse.ArgumentParser(
        prog="forgegravity",
        description="Launch the Forgegravity local AI coding agent server.",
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
    parser.add_argument("--no-browser", action="store_true", help="Do not open a browser.")
    args = parser.parse_args()

    loopback_hosts = {"127.0.0.1", "localhost", "::1"}
    if args.host.lower() not in loopback_hosts and not args.allow_network_bind:
        parser.error("Refusing non-loopback bind; pass --allow-network-bind explicitly.")
    if args.host.lower() not in loopback_hosts:
        print(f"WARNING: Forgegravity is exposing an HTTP server on {args.host}:{args.port}.")

    os.environ["FORGEGRAVITY_DEFAULT_PROJECT"] = str(Path(args.project_path).resolve())

    if not args.no_browser:
        webbrowser.open(f"http://{args.host}:{args.port}/")

    is_frozen = bool(getattr(sys, "frozen", False))
    if args.reload and not is_frozen:
        uvicorn.run(
            "app.main:app",
            host=args.host,
            port=args.port,
            reload=True,
        )
    else:
        from app.main import app as fastapi_app

        uvicorn.run(
            fastapi_app,
            host=args.host,
            port=args.port,
            reload=False,
        )


if __name__ == "__main__":
    main()
