"""CLI entry point (`forgegravity` / `fg`) to launch the local server."""

from __future__ import annotations

import argparse
import os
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
    args = parser.parse_args()

    os.environ["FORGEGRAVITY_DEFAULT_PROJECT"] = str(Path(args.project_path).resolve())

    uvicorn.run(
        "app.main:app",
        host=args.host,
        port=args.port,
        reload=args.reload,
    )


if __name__ == "__main__":
    main()
