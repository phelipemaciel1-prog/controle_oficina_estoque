import json
import os
import sys
from pathlib import Path
from typing import Dict


def get_app_base_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent.parent


def get_bundled_resource_dir() -> Path:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(getattr(sys, "_MEIPASS"))
    return Path(__file__).resolve().parent.parent


def get_default_root() -> Path:
    env_dir = os.environ.get("TEC_DATA_DIR", "").strip()
    if env_dir:
        return Path(env_dir).resolve()

    base_dir = get_app_base_dir()
    local_tec = (base_dir / "TEC").resolve()
    if os.name == "nt":
        win_default = Path("C:\\TEC_Dados")
        local_db = local_tec / "banco_de_dados" / "tec_estoque.db"
        if win_default.exists() or not local_db.exists():
            return win_default.resolve()
    return local_tec


def get_configured_root() -> Path:
    env_dir = os.environ.get("TEC_DATA_DIR", "").strip()
    if env_dir:
        return Path(env_dir).resolve()

    base_dir = get_app_base_dir()
    for marker in (base_dir / "tec_paths.json", Path("C:\\TEC_Dados\\tec_paths.json")):
        if marker.exists():
            try:
                data = json.loads(marker.read_text(encoding="utf-8"))
                if isinstance(data.get("root"), str) and data["root"].strip():
                    return Path(data["root"].strip()).resolve()
            except Exception:
                pass
    return get_default_root()


def get_tec_paths(custom_root: str | None = None) -> Dict[str, str]:
    root = Path(custom_root).resolve() if custom_root else get_configured_root()
    return {
        "root": str(root),
        "servidor": str(root / "servidor"),
        "banco_de_dados": str(root / "banco_de_dados"),
        "planilhas": str(root / "planilhas"),
        "planilhas_importadas": str(root / "planilhas" / "importadas"),
        "planilhas_historico": str(root / "planilhas" / "historico"),
        "inventarios": str(root / "inventarios"),
        "documentos": str(root / "documentos"),
        "fotografias": str(root / "fotografias"),
        "relatorios": str(root / "relatorios"),
        "backups": str(root / "backups"),
        "configuracoes": str(root / "configuracoes"),
        "logs": str(root / "logs"),
        "oficina_anexos": str(root / "oficina_anexos"),
        "certs": str(root / "certs"),
        "updates": str(root / "updates"),
    }


def ensure_tec_directories(custom_root: str | None = None) -> Dict[str, str]:
    paths = get_tec_paths(custom_root)
    for p in paths.values():
        Path(p).mkdir(parents=True, exist_ok=True)
    return paths


def resolve_safe_subpath(base_dir: str, rel_path: str) -> Path:
    clean_rel = str(rel_path or "").lstrip("/\\")
    base = Path(base_dir).resolve()
    target = (base / clean_rel).resolve()
    if target != base and base not in target.parents:
        raise ValueError("Caminho de arquivo inválido.")
    return target
