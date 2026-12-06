# -*- mode: python ; coding: utf-8 -*-
from pathlib import Path

project_root = Path(".").resolve()

a = Analysis(
    [str(project_root / "python_server" / "main.py")],
    pathex=[str(project_root / "python_server")],
    binaries=[],
    datas=[
        (str(project_root / "dist"), "dist"),
        (str(project_root / "server" / "seed_logsmart.json"), "server"),
    ],
    hiddenimports=[
        "uvicorn.logging",
        "uvicorn.loops",
        "uvicorn.loops.auto",
        "uvicorn.protocols",
        "uvicorn.protocols.http",
        "uvicorn.protocols.http.auto",
        "uvicorn.protocols.websockets",
        "uvicorn.protocols.websockets.auto",
        "uvicorn.protocols.websockets.websockets_impl",
        "uvicorn.lifespan",
        "uvicorn.lifespan.on",
        "websockets",
        "openpyxl",
        "xlrd",
        "qrcode",
        "PIL",
        "cryptography",
        "cryptography.x509",
        "cryptography.hazmat.primitives.asymmetric.rsa",
    ],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name="ControleEstoqueTEC",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch="x86_64",
)
