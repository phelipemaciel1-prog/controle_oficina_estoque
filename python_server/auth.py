import hashlib
import hmac
import json
import os
import secrets
from typing import List

ALL_PERMISSIONS: List[str] = [
    "view_stock",
    "create_stock",
    "edit_stock",
    "batch_edit",
    "delete_stock",
    "import_logsmart",
    "approve_import",
    "manage_attachments",
    "manage_fiscal",
    "manage_scrap",
    "run_inventory",
    "approve_inventory",
    "record_exit",
    "export_reports",
    "print_reports",
    "view_oficina",
    "view_audit",
    "create_os",
    "edit_os",
    "conclude_os",
    "reopen_os",
    "delete_os",
    "manage_parts",
    "manage_backups",
    "manage_settings",
    "manage_users",
    "reset_user_passwords",
    "system_update",
]

ROLE_DEFAULT_PERMISSIONS = {
    "ADMINISTRADOR": list(ALL_PERMISSIONS),
    "SUPERVISOR": [
        "view_stock",
        "create_stock",
        "edit_stock",
        "batch_edit",
        "delete_stock",
        "import_logsmart",
        "approve_import",
        "manage_attachments",
        "manage_fiscal",
        "manage_scrap",
        "run_inventory",
        "approve_inventory",
        "record_exit",
        "export_reports",
        "print_reports",
        "view_oficina",
        "view_audit",
        "create_os",
        "edit_os",
        "conclude_os",
        "reopen_os",
        "delete_os",
        "manage_parts",
        "manage_backups",
        "reset_user_passwords",
    ],
    "OPERADOR": [
        "view_stock",
        "create_stock",
        "edit_stock",
        "manage_attachments",
        "manage_fiscal",
        "manage_scrap",
        "run_inventory",
        "export_reports",
        "print_reports",
        "view_oficina",
        "create_os",
        "edit_os",
        "conclude_os",
    ],
    "TECNICO": [
        "view_oficina",
        "edit_os",
        "manage_attachments",
    ],
    "CONSULTA": ["view_stock", "export_reports", "print_reports", "view_oficina"],
    "AUDITOR": [],
}

def auditor_may_access_path(path: str) -> bool:
    return path in ("/api/auth/me", "/api/auth/logout") or path.startswith("/api/audit/")

def may_join_sync(role: str) -> bool:
    return role != "AUDITOR"


def hash_password(password: str) -> str:
    salt = os.urandom(16).hex()
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt.encode("utf-8"), n=16384, r=8, p=1, dklen=64)
    return f"{salt}:{dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    parts = stored_hash.split(":")
    if len(parts) != 2:
        return False
    salt, hex_key = parts
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt.encode("utf-8"), n=16384, r=8, p=1, dklen=64)
    return hmac.compare_digest(dk.hex(), hex_key)


def generate_token() -> str:
    return secrets.token_hex(32)


def resolve_permissions(role: str, permissions_json: str | None) -> List[str]:
    base = ROLE_DEFAULT_PERMISSIONS.get(role, ROLE_DEFAULT_PERMISSIONS["CONSULTA"])
    if role == "AUDITOR":
        return []
    if not permissions_json:
        return list(base)
    try:
        parsed = json.loads(permissions_json)
        if isinstance(parsed, list):
            resolved = [p for p in parsed if p in ALL_PERMISSIONS]
            if role == "SUPERVISOR":
                return list(dict.fromkeys([*base, *resolved]))
            return resolved
    except Exception:
        pass
    return list(base)
