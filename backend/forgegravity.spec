# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller spec for building Forgegravity as a portable single-file Windows EXE."""

from pathlib import Path

from PyInstaller.utils.hooks import collect_data_files

backend_dir = Path(SPECPATH).resolve()
repo_root = backend_dir.parent
frontend_dist = repo_root / "frontend" / "dist"
icon_path = repo_root / "assets" / "brand" / "icon.ico"

if not (frontend_dist / "index.html").exists():
    raise FileNotFoundError(
        f"Frontend build not found at {frontend_dist}. "
        "Run 'npm --prefix frontend run build' before running PyInstaller."
    )

datas = [
    (str(frontend_dist), "frontend/dist"),
]
datas += collect_data_files("certifi")
for _pkg in ("webview", "pythonnet", "clr_loader"):
    try:
        datas += collect_data_files(_pkg)
    except Exception:
        pass

hiddenimports = [
    # Forgegravity app modules
    "app.main",
    "app.cli",
    "app.config",
    "app.db",
    "app.models",
    "app.security",
    "app.ollama_client",
    "app.hardware",
    "app.recommender",
    "app.routes.api",
    "app.agent.loop",
    "app.agent.tools",
    "app.agent.prompts",
    "app.agent.git_snapshots",
    # Uvicorn dynamic imports
    "uvicorn",
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.protocols.http.httptools_impl",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.protocols.websockets.websockets_impl",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "uvicorn.lifespan.off",
    # Core runtime dependencies
    "fastapi",
    "starlette",
    "pydantic",
    "pydantic_core",
    "pydantic_settings",
    "sqlmodel",
    "sqlalchemy",
    "sqlalchemy.sql.default_comparator",
    "ollama",
    "httpx",
    "httpcore",
    "anyio",
    "anyio._backends._asyncio",
    "websockets",
    "psutil",
    "pynvml",
    "h11",
    "httptools",
    "watchfiles",
    "yaml",
    "dotenv",
    "click",
    "colorama",
    # Desktop window (pywebview + Edge WebView2 / pythonnet)
    "webview",
    "webview.util",
    "webview.platforms.edgechromium",
    "webview.platforms.winforms",
    "webview.platforms.cef",
    "webview.platforms.gtk",
    "webview.platforms.qt",
    "clr",
    "clr_loader",
    "pythonnet",
    "bottle",
    "proxy_tools",
]

a = Analysis(
    [str(backend_dir / "app" / "cli.py")],
    pathex=[str(backend_dir)],
    binaries=[],
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=["pytest", "pytest_asyncio", "_pytest", "ruff"],
    noarchive=False,
    optimize=0,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name="forgegravity",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon=str(icon_path) if icon_path.exists() else None,
)
