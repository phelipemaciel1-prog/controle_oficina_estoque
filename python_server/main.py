import atexit
import base64
import csv
import io
import json
import os
import platform
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import threading
import time
import unicodedata
import urllib.parse
import urllib.request
import webbrowser
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, date, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path
from typing import Any, Dict, List, Optional, Set

import openpyxl
try:
    import xlrd  # type: ignore
except Exception:
    xlrd = None
import qrcode
import uvicorn
from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from auth import ALL_PERMISSIONS, ROLE_DEFAULT_PERMISSIONS, auditor_may_access_path, generate_token, hash_password, may_join_sync, resolve_permissions, verify_password
from database import (
    APP_VERSION,
    ALL_EQUIPMENT_COLUMNS,
    DEFAULT_USER_COLUMNS,
    create_full_backup,
    create_sync_snapshot_backup,
    copy_tec_data_directory,
    get_connection,
    get_db_path,
    init_db,
    norm_pt_sql,
    record_audit_log,
    restore_full_backup,
    sync_equipment_catalogs,
)
from https_cert import ensure_local_https_certificate, get_lan_ipv4_addresses
from paths import (
    ensure_tec_directories,
    get_app_base_dir,
    get_backup_directory,
    get_bundled_resource_dir,
    get_tec_paths,
    rename_file_without_overwrite,
    resolve_safe_subpath,
    save_configured_root,
    set_backup_directory,
)
from audit_store import (
    attachment_path as get_audit_attachment_path,
    audit_directory,
    create_backup as create_audit_backup,
    get_config as get_audit_config,
    list_records as list_audit_records,
    move_directory as move_audit_directory,
    save_config as save_audit_config,
    save_record as save_audit_record,
)
from workshop_markers import get_active_workshop_rg_set, normalize_rg_for_lookup

import argparse

AVAILABLE_PORTS = [3000, 5000, 8000, 8080, 8888]


def _get_configured_port() -> int:
    paths = ensure_tec_directories()
    cfg_file = Path(paths["configuracoes"]) / "server_config.json"
    if cfg_file.exists():
        try:
            data = json.loads(cfg_file.read_text(encoding="utf-8"))
            p = int(data.get("port", 3000))
            if 1024 <= p <= 65535:
                return p
        except Exception:
            pass
    return 3000


def _is_port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind(("0.0.0.0", port))
            return True
        except OSError:
            return False


def _resolve_startup_port() -> int:
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--port", type=int, default=None)
    args, _ = parser.parse_known_args()
    env_port = os.environ.get("TEC_PORT") or os.environ.get("PORT")
    preferred = args.port or (int(env_port) if env_port else _get_configured_port())
    for candidate in [preferred, *AVAILABLE_PORTS]:
        if 1024 <= candidate <= 65535 and _is_port_free(candidate):
            return candidate
    return preferred


PORT = _resolve_startup_port()

ensure_tec_directories()
init_db()

app = FastAPI(title="ESTOQUE TEC. MOVIMENTAÇÃO")


@app.get("/api/system/health")
def system_health():
    return {"ok": True, "version": APP_VERSION}


class SyncManager:
    def __init__(self) -> None:
        self.clients: Set[WebSocket] = set()

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self.clients.add(ws)
        await ws.send_text(json.dumps({"type": "connected", "timestamp": datetime.now(timezone.utc).isoformat()}))

    def disconnect(self, ws: WebSocket) -> None:
        self.clients.discard(ws)

    async def broadcast(self, domain: str, action: str, entity_id: Any = None, actor: str = "Sistema") -> None:
        payload = json.dumps({
            "type": "sync",
            "domain": domain,
            "action": action,
            "entityId": entity_id,
            "actor": actor,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        })
        dead = []
        for c in list(self.clients):
            try:
                await c.send_text(payload)
            except Exception:
                dead.append(c)
        for d in dead:
            self.clients.discard(d)


ws_manager = SyncManager()


def get_current_user(request: Request) -> Dict[str, Any]:
    auth_header = request.headers.get("authorization", "")
    token = auth_header[7:].strip() if auth_header.startswith("Bearer ") else request.query_params.get("token", "").strip()
    if not token:
        raise HTTPException(status_code=401, detail="Autenticação necessária.")
    conn = get_connection()
    row = conn.execute(
        """
        SELECT s.token, s.expires_at, u.id, u.username, u.full_name, u.role, u.permissions_json, u.is_active
        FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?
        """,
        (token,),
    ).fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=401, detail="Sessão inválida ou expirada.")
    if not row["is_active"]:
        raise HTTPException(status_code=403, detail="Usuário bloqueado.")
    if row["role"] == "AUDITOR" and not auditor_may_access_path(request.url.path):
        raise HTTPException(status_code=403, detail="O perfil Auditor possui acesso exclusivo ao módulo Auditoria Campo.")
    return {
        "id": row["id"],
        "username": row["username"],
        "full_name": row["full_name"],
        "role": row["role"],
        "permissions": resolve_permissions(row["role"], row["permissions_json"]),
        "is_active": bool(row["is_active"]),
        "token": token,
    }


def require_perm(perm: str):
    def checker(user: Dict[str, Any] = Depends(get_current_user)):
        if user["role"] == "ADMINISTRADOR" or perm in user["permissions"]:
            return user
        raise HTTPException(status_code=403, detail=f"Permissão insuficiente ({perm}).")
    return checker


def require_any_perm(perms: List[str]):
    def checker(user: Dict[str, Any] = Depends(get_current_user)):
        if user["role"] == "ADMINISTRADOR" or any(p in user["permissions"] for p in perms):
            return user
        raise HTTPException(status_code=403, detail="Permissão insuficiente.")
    return checker


def require_admin(user: Dict[str, Any] = Depends(get_current_user)):
    if user["role"] != "ADMINISTRADOR":
        raise HTTPException(status_code=403, detail="Acesso restrito exclusivamente ao Administrador.")
    return user


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    token = ws.query_params.get("token", "").strip()
    conn = get_connection()
    row = conn.execute("""
        SELECT u.role, u.is_active, s.expires_at FROM sessions s
        JOIN users u ON u.id=s.user_id WHERE s.token=?
    """, (token,)).fetchone()
    conn.close()
    expired = True
    if row:
        try:
            expires_at = datetime.fromisoformat(str(row["expires_at"]).replace("Z", "+00:00"))
            expired = expires_at < datetime.now(timezone.utc)
        except ValueError:
            expired = True
    if not row or not row["is_active"] or not may_join_sync(row["role"]) or expired:
        await ws.close(code=1008)
        return
    await ws_manager.connect(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(ws)


@app.get("/api/settings/bootstrap")
def settings_bootstrap():
    conn = get_connection()
    rows = conn.execute("SELECT key, value_json FROM app_settings WHERE key IN ('company', 'theme')").fetchall()
    conn.close()
    return {r["key"]: json.loads(r["value_json"]) for r in rows}


@app.post("/api/auth/login")
async def login(payload: Dict[str, Any]):
    username = str(payload.get("username", "")).strip()
    password = str(payload.get("password", ""))
    conn = get_connection()
    user = conn.execute("SELECT * FROM users WHERE LOWER(username) = LOWER(?)", (username,)).fetchone()
    if not user or not verify_password(password, user["password_hash"]):
        conn.close()
        raise HTTPException(status_code=401, detail="Usuário ou senha inválidos.")
    if not user["is_active"]:
        conn.close()
        raise HTTPException(status_code=403, detail="Usuário bloqueado.")
    token = generate_token()
    now = datetime.now(timezone.utc)
    expires = now + timedelta(hours=24)
    conn.execute(
        "INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
        (token, user["id"], expires.isoformat(), now.isoformat()),
    )
    conn.commit()
    conn.close()
    return {
        "token": token,
        "user": {
            "id": user["id"],
            "username": user["username"],
            "full_name": user["full_name"],
            "role": user["role"],
            "permissions": resolve_permissions(user["role"], user["permissions_json"]),
            "is_active": True,
        },
    }


@app.post("/api/auth/logout")
def logout(user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_connection()
    conn.execute("DELETE FROM sessions WHERE token = ?", (user["token"],))
    conn.commit()
    conn.close()
    return {"ok": True}


@app.get("/api/auth/me")
def me(user: Dict[str, Any] = Depends(get_current_user)):
    return {"user": user}


@app.get("/api/preferences/columns")
def get_col_prefs(user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_connection()
    row = conn.execute(
        "SELECT value_json FROM user_preferences WHERE user_id = ? AND pref_key = 'table_columns'",
        (user["id"],),
    ).fetchone()
    conn.close()
    if not row:
        return {"visibleColumns": DEFAULT_USER_COLUMNS, "columnOrder": ALL_EQUIPMENT_COLUMNS, "presets": []}
    return json.loads(row["value_json"])


@app.put("/api/preferences/columns")
def put_col_prefs(payload: Dict[str, Any], user: Dict[str, Any] = Depends(get_current_user)):
    now = datetime.now(timezone.utc).isoformat()
    data = {
        "visibleColumns": payload.get("visibleColumns") or DEFAULT_USER_COLUMNS,
        "columnOrder": payload.get("columnOrder") or ALL_EQUIPMENT_COLUMNS,
        "presets": payload.get("presets") or [],
    }
    conn = get_connection()
    conn.execute(
        """
        INSERT INTO user_preferences (user_id, pref_key, value_json, updated_at) VALUES (?, 'table_columns', ?, ?)
        ON CONFLICT(user_id, pref_key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
        """,
        (user["id"], json.dumps(data), now),
    )
    conn.commit()
    conn.close()
    return data


@app.get("/api/preferences/theme")
def get_theme_pref(user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_connection()
    row = conn.execute(
        "SELECT value_json FROM user_preferences WHERE user_id = ? AND pref_key = 'user_theme'",
        (user["id"],),
    ).fetchone()
    conn.close()
    if not row:
        return {"theme": None}
    try:
        return {"theme": json.loads(row["value_json"])}
    except Exception:
        return {"theme": None}


@app.put("/api/preferences/theme")
def put_theme_pref(payload: Dict[str, Any], user: Dict[str, Any] = Depends(get_current_user)):
    now = datetime.now(timezone.utc).isoformat()
    data = payload if isinstance(payload, dict) else {}
    conn = get_connection()
    conn.execute(
        """
        INSERT INTO user_preferences (user_id, pref_key, value_json, updated_at) VALUES (?, 'user_theme', ?, ?)
        ON CONFLICT(user_id, pref_key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
        """,
        (user["id"], json.dumps(data), now),
    )
    conn.commit()
    conn.close()
    return {"ok": True, "theme": data}


@app.get("/api/equipments")
def list_equipments(
    q: str = "",
    cdd: str = "TODOS",
    status: str = "TODOS",
    condicao: str = "TODOS",
    logomarca: str = "TODOS",
    tagFilter: str = "TODOS",
    scrapOnly: str = "0",
    pendingFiscalOnly: str = "0",
    sort: str = "rg",
    dir: str = "asc",
    all: str = "0",
    page: int = 1,
    pageSize: int = 50,
    _user: Dict[str, Any] = Depends(require_perm("view_stock")),
):
    allowed_sort = {
        "cdd", "rg", "logomarca", "modelo", "etiqueta", "status", "condicao",
        "data_estoque", "data_fabricacao", "patrimonio", "voltagem", "nf", "os", "hu", "endereco", "updated_at",
    }
    sort_col = sort if sort in allowed_sort else "rg"
    direction = "DESC" if dir.lower() == "desc" else "ASC"
    where = ["e.is_active = 1"]
    params: List[Any] = []
    if q.strip():
        from database import norm_pt_sql
        like = f"%{norm_pt_sql(q.strip())}%"
        where.append("(NORM_PT(e.rg) LIKE ? OR NORM_PT(e.etiqueta) LIKE ? OR NORM_PT(e.modelo) LIKE ? OR NORM_PT(e.logomarca) LIKE ? OR NORM_PT(e.patrimonio) LIKE ? OR NORM_PT(e.descricao) LIKE ? OR NORM_PT(e.nf) LIKE ? OR NORM_PT(e.os) LIKE ? OR NORM_PT(e.hu) LIKE ? OR NORM_PT(e.tag_comment) LIKE ?)")
        params.extend([like] * 10)
    if cdd and cdd != "TODOS":
        where.append("NORM_PT(e.cdd) = NORM_PT(?)")
        params.append(cdd)
    if status and status != "TODOS":
        where.append("NORM_PT(e.status) = NORM_PT(?)")
        params.append(status)
    if condicao and condicao != "TODOS":
        if condicao == "SEM_CONDICAO":
            where.append("TRIM(COALESCE(e.condicao, '')) = ''")
        else:
            where.append("NORM_PT(e.condicao) = NORM_PT(?)")
            params.append(condicao)
    if logomarca and logomarca != "TODOS":
        where.append("NORM_PT(e.logomarca) = NORM_PT(?)")
        params.append(logomarca)
    if tagFilter and tagFilter != "TODOS":
        if tagFilter == "MARCADOS":
            where.append("TRIM(COALESCE(e.tag_type, '')) != ''")
        elif tagFilter == "SEM_MARCACAO":
            where.append("TRIM(COALESCE(e.tag_type, '')) = ''")
        else:
            where.append("e.tag_type = ?")
            params.append(tagFilter)
    if scrapOnly in ("1", "true"):
        where.append("(NORM_PT(e.status) LIKE '%descart%' OR NORM_PT(e.status) LIKE '%sucat%' OR NORM_PT(e.condicao) LIKE '%sucat%')")
    if pendingFiscalOnly in ("1", "true"):
        where.append(
            "(NOT EXISTS (SELECT 1 FROM fiscal_records f1 WHERE f1.equipment_rg = e.rg AND f1.nf_type='RETORNO' AND f1.status IN ('Conferida','Documento anexado','Emitida','Não se aplica')) OR NOT EXISTS (SELECT 1 FROM fiscal_records f2 WHERE f2.equipment_rg = e.rg AND f2.nf_type='ARMAZENAGEM' AND f2.status IN ('Conferida','Documento anexado','Emitida','Não se aplica')))"
        )

    where_sql = " AND ".join(where)
    conn = get_connection()
    total = conn.execute(f"SELECT COUNT(*) FROM equipments e WHERE {where_sql}", params).fetchone()[0]

    base_sql = f"""
        SELECT e.*,
          (SELECT COUNT(*) FROM observations o WHERE o.equipment_rg = e.rg) as obs_count,
          (SELECT COUNT(*) FROM attachments a WHERE a.equipment_rg = e.rg) as attachment_count,
          (SELECT status FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_status,
          (SELECT nf_number FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_num,
          (SELECT status FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'ARMAZENAGEM' ORDER BY fr.id DESC LIMIT 1) as nf_armazenagem_status,
          (SELECT nf_number FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'ARMAZENAGEM' ORDER BY fr.id DESC LIMIT 1) as nf_armazenagem_num
        FROM equipments e WHERE {where_sql} ORDER BY e.{sort_col} {direction}, e.id ASC
    """
    if all in ("1", "true"):
        rows = [dict(r) for r in conn.execute(base_sql, params).fetchall()]
    else:
        offset = (max(1, page) - 1) * pageSize
        rows = [dict(r) for r in conn.execute(f"{base_sql} LIMIT ? OFFSET ?", [*params, pageSize, offset]).fetchall()]

    workshop_scan_error = ""
    workshop_rgs: Set[str] = set()
    workshop_row = conn.execute(
        "SELECT value_json FROM oficina_state WHERE key = 'orders'"
    ).fetchone()
    if workshop_row:
        try:
            workshop_orders = json.loads(workshop_row["value_json"])
            if not isinstance(workshop_orders, list):
                raise ValueError("A lista de OS da Oficina não é válida.")
            workshop_rgs = get_active_workshop_rg_set(workshop_orders)
        except (TypeError, ValueError, json.JSONDecodeError) as exc:
            workshop_scan_error = f"Não foi possível verificar as OS da Oficina: {exc}"
    for equipment in rows:
        equipment["in_workshop"] = normalize_rg_for_lookup(equipment.get("rg")) in workshop_rgs

    non_status_where = ["e.is_active = 1"]
    non_status_params: List[Any] = []
    if q.strip():
        like = f"%{norm_pt_sql(q.strip())}%"
        non_status_where.append("(NORM_PT(e.rg) LIKE ? OR NORM_PT(e.etiqueta) LIKE ? OR NORM_PT(e.modelo) LIKE ? OR NORM_PT(e.logomarca) LIKE ? OR NORM_PT(e.patrimonio) LIKE ? OR NORM_PT(e.descricao) LIKE ? OR NORM_PT(e.nf) LIKE ? OR NORM_PT(e.os) LIKE ? OR NORM_PT(e.hu) LIKE ? OR NORM_PT(e.tag_comment) LIKE ?)")
        non_status_params.extend([like] * 10)
    if cdd and cdd != "TODOS":
        non_status_where.append("NORM_PT(e.cdd) = NORM_PT(?)")
        non_status_params.append(cdd)
    if condicao and condicao != "TODOS":
        if condicao == "SEM_CONDICAO":
            non_status_where.append("TRIM(COALESCE(e.condicao, '')) = ''")
        else:
            non_status_where.append("NORM_PT(e.condicao) = NORM_PT(?)")
            non_status_params.append(condicao)
    if logomarca and logomarca != "TODOS":
        non_status_where.append("NORM_PT(e.logomarca) = NORM_PT(?)")
        non_status_params.append(logomarca)
    if tagFilter and tagFilter != "TODOS":
        if tagFilter == "MARCADOS":
            non_status_where.append("TRIM(COALESCE(e.tag_type, '')) != ''")
        elif tagFilter == "SEM_MARCACAO":
            non_status_where.append("TRIM(COALESCE(e.tag_type, '')) = ''")
        else:
            non_status_where.append("e.tag_type = ?")
            non_status_params.append(tagFilter)
    if scrapOnly in ("1", "true"):
        non_status_where.append("(NORM_PT(e.status) LIKE '%descart%' OR NORM_PT(e.status) LIKE '%sucat%' OR NORM_PT(e.condicao) LIKE '%sucat%')")
    if pendingFiscalOnly in ("1", "true"):
        non_status_where.append(
            "(NOT EXISTS (SELECT 1 FROM fiscal_records f1 WHERE f1.equipment_rg = e.rg AND f1.nf_type='RETORNO' AND f1.status IN ('Conferida','Documento anexado','Emitida','Não se aplica')) OR NOT EXISTS (SELECT 1 FROM fiscal_records f2 WHERE f2.equipment_rg = e.rg AND f2.nf_type='ARMAZENAGEM' AND f2.status IN ('Conferida','Documento anexado','Emitida','Não se aplica')))"
        )

    non_status_sql = " AND ".join(non_status_where)
    status_counts = [dict(r) for r in conn.execute(f"SELECT e.status, COUNT(*) as count FROM equipments e WHERE {non_status_sql} GROUP BY e.status ORDER BY count DESC", non_status_params).fetchall()]
    cdd_counts = [dict(r) for r in conn.execute(f"SELECT e.cdd, COUNT(*) as count FROM equipments e WHERE {non_status_sql} GROUP BY e.cdd ORDER BY e.cdd ASC", non_status_params).fetchall()]
    filtered_total = conn.execute(f"SELECT COUNT(*) FROM equipments e WHERE {non_status_sql}", non_status_params).fetchone()[0]
    total_active = conn.execute("SELECT COUNT(*) FROM equipments WHERE is_active = 1").fetchone()[0]
    conn.close()

    return {
        "items": rows,
        "total": total,
        "page": page,
        "pageSize": pageSize,
        "totalPages": max(1, (total + pageSize - 1) // pageSize),
        "workshopScanError": workshop_scan_error,
        "summary": {
            "totalActive": total_active,
            "filteredTotal": filtered_total,
            "statusCounts": status_counts,
            "cddCounts": cdd_counts,
        },
    }


@app.post("/api/equipments", status_code=201)
async def create_equipment(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_any_perm(["create_stock", "edit_stock"]))):
    rg = str(payload.get("rg", "")).strip()
    if not rg:
        raise HTTPException(status_code=400, detail="RG é obrigatório.")
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    existing = conn.execute("SELECT id, is_active FROM equipments WHERE rg = ?", (rg,)).fetchone()
    if existing and existing["is_active"] == 1:
        conn.close()
        raise HTTPException(status_code=409, detail=f"RG {rg} já cadastrado.")
    if existing:
        conn.execute(
            "UPDATE equipments SET cdd=?, logomarca=?, modelo=?, etiqueta=?, status=?, condicao=?, descricao=?, voltagem=?, is_active=1, updated_at=?, updated_by=? WHERE rg=?",
            (payload.get("cdd", ""), payload.get("logomarca", ""), payload.get("modelo", ""), payload.get("etiqueta", ""), payload.get("status", "Disponível"), payload.get("condicao", ""), payload.get("descricao", ""), payload.get("voltagem", ""), now, user["full_name"], rg),
        )
    else:
        conn.execute(
            "INSERT INTO equipments (rg, cdd, logomarca, modelo, etiqueta, status, condicao, descricao, voltagem, cliente_nacional, canal, conectividade, is_active, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)",
            (rg, payload.get("cdd", ""), payload.get("logomarca", ""), payload.get("modelo", ""), payload.get("etiqueta", ""), payload.get("status", "Disponível"), payload.get("condicao", ""), payload.get("descricao", ""), payload.get("voltagem", ""), payload.get("cliente_nacional", "Não"), payload.get("canal", "Off"), payload.get("conectividade", "Não"), now, now, user["full_name"]),
        )
    conn.execute("INSERT INTO movement_logs (equipment_rg, action_type, summary, user_id, user_name, created_at) VALUES (?, 'CADASTRO_MANUAL', 'Equipamento cadastrado no TEC', ?, ?, ?)", (rg, user["id"], user["full_name"], now))
    record_audit_log(conn, "ESTOQUE", "CADASTRO_EQUIPAMENTO", f"Equipamento RG {rg} cadastrado ({payload.get('modelo', '')})", user["full_name"], entity_rg=rg, user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast("equipments", "create", rg, user["full_name"])
    return {"rg": rg}


def ensure_oficina_attachments_schema(conn: sqlite3.Connection) -> None:
    try:
        cols_info = conn.execute("PRAGMA table_info(oficina_attachments)").fetchall()
        of_cols = {r[1] for r in cols_info}
        if of_cols:
            if "rg" not in of_cols:
                conn.execute("ALTER TABLE oficina_attachments ADD COLUMN rg TEXT NOT NULL DEFAULT ''")
            if "uploaded_by" not in of_cols:
                conn.execute("ALTER TABLE oficina_attachments ADD COLUMN uploaded_by TEXT NOT NULL DEFAULT 'Sistema'")
            if "created_at" not in of_cols:
                conn.execute("ALTER TABLE oficina_attachments ADD COLUMN created_at TEXT NOT NULL DEFAULT ''")
            conn.commit()
    except Exception:
        pass


def _get_unified_rg_data(conn: sqlite3.Connection, rg: str) -> Dict[str, Any]:
    ensure_oficina_attachments_schema(conn)
    eq = conn.execute("SELECT * FROM equipments WHERE rg = ?", (rg,)).fetchone()
    obs = [dict(r) for r in conn.execute("SELECT * FROM observations WHERE equipment_rg = ? ORDER BY created_at DESC", (rg,)).fetchall()]
    movs = [dict(r) for r in conn.execute("SELECT * FROM movement_logs WHERE equipment_rg = ? ORDER BY created_at DESC LIMIT 100", (rg,)).fetchall()]
    atts = [dict(r) for r in conn.execute("SELECT * FROM attachments WHERE equipment_rg = ? ORDER BY created_at DESC", (rg,)).fetchall()]
    fis = [dict(r) for r in conn.execute("SELECT * FROM fiscal_records WHERE equipment_rg = ? ORDER BY nf_type ASC, created_at DESC", (rg,)).fetchall()]
    inv_hist = [
        dict(r)
        for r in conn.execute(
            "SELECT s.*, i.code as inventory_code, i.title as inventory_title, i.inventory_type FROM inventory_scans s JOIN inventories i ON i.id = s.inventory_id WHERE s.rg = ? ORDER BY s.scanned_at DESC",
            (rg,),
        ).fetchall()
    ]
    exits = [dict(r) for r in conn.execute("SELECT * FROM exit_history WHERE equipment_rg = ? ORDER BY created_at DESC", (rg,)).fetchall()]

    oficina_orders: List[Dict[str, Any]] = []
    ord_row = conn.execute("SELECT value_json FROM oficina_state WHERE key = 'orders'").fetchone()
    if ord_row:
        try:
            parsed = json.loads(ord_row["value_json"])
            if isinstance(parsed, list):
                target_norm = re.sub(r"[^a-zA-Z0-9]", "", rg).upper()
                for o in parsed:
                    if isinstance(o, dict):
                        o_rg = str(o.get("rg") or "").strip()
                        o_norm = re.sub(r"[^a-zA-Z0-9]", "", o_rg).upper()
                        if o_rg == rg or (target_norm and o_norm == target_norm):
                            oficina_orders.append(o)
        except Exception:
            pass

    order_ids = [str(o.get("id") or "") for o in oficina_orders if o.get("id")]
    of_atts: List[Dict[str, Any]] = []
    try:
        if order_ids:
            ph = ",".join("?" for _ in order_ids)
            of_atts = [
                dict(r)
                for r in conn.execute(
                    f"SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE order_id IN ({ph}) OR rg = ? ORDER BY uploaded_at DESC",
                    (*order_ids, rg),
                ).fetchall()
            ]
        else:
            of_atts = [
                dict(r)
                for r in conn.execute(
                    "SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE rg = ? ORDER BY uploaded_at DESC",
                    (rg,),
                ).fetchall()
            ]
    except Exception:
        try:
            of_atts = [
                {
                    "order_id": r["order_id"],
                    "slot": r["slot"],
                    "file_name": r["file_name"],
                    "mime_type": r["mime_type"],
                    "size_bytes": r["size_bytes"],
                    "uploaded_at": r["uploaded_at"],
                    "rg": "",
                    "uploaded_by": "Sistema",
                }
                for r in conn.execute("SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at FROM oficina_attachments ORDER BY uploaded_at DESC").fetchall()
            ]
        except Exception:
            of_atts = []

    return {
        "equipment": dict(eq) if eq else None,
        "observations": obs,
        "movements": movs,
        "attachments": atts,
        "fiscalRecords": fis,
        "inventoryHistory": inv_hist,
        "exits": exits,
        "oficinaOrders": oficina_orders,
        "oficinaAttachments": of_atts,
    }


@app.get("/api/equipments/{rg}/unified")
def get_equipment_unified(rg: str, _user: Dict[str, Any] = Depends(require_any_perm(["view_stock", "view_oficina"]))):
    decoded = urllib.parse.unquote(rg).strip()
    conn = get_connection()
    data = _get_unified_rg_data(conn, decoded)
    conn.close()
    if not data["equipment"] and not data["oficinaOrders"]:
        raise HTTPException(status_code=404, detail=f"Nenhum registro encontrado para o RG {decoded}.")
    return data


@app.get("/api/equipments/{rg:path}")
def get_equipment(rg: str, _user: Dict[str, Any] = Depends(require_perm("view_stock"))):
    decoded = urllib.parse.unquote(rg)
    if decoded.endswith("/unified"):
        decoded_rg = decoded[: -len("/unified")]
        conn = get_connection()
        data = _get_unified_rg_data(conn, decoded_rg)
        conn.close()
        if not data["equipment"] and not data["oficinaOrders"]:
            raise HTTPException(status_code=404, detail=f"Nenhum registro encontrado para o RG {decoded_rg}.")
        return data
    conn = get_connection()
    data = _get_unified_rg_data(conn, decoded)
    conn.close()
    if not data["equipment"]:
        raise HTTPException(status_code=404, detail="Equipamento não encontrado.")
    return data


@app.put("/api/equipments/{rg:path}")
async def update_equipment(rg: str, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("edit_stock"))):
    decoded = urllib.parse.unquote(rg)
    conn = get_connection()
    eq = conn.execute("SELECT * FROM equipments WHERE rg = ?", (decoded,)).fetchone()
    if not eq:
        conn.close()
        raise HTTPException(status_code=404, detail="Equipamento não encontrado.")
    editable = [
        "cdd", "logomarca", "modelo", "etiqueta", "status", "condicao", "sta", "data_estoque", "hu", "contrato",
        "nf", "os", "descricao", "endereco", "data_fabricacao", "patrimonio", "voltagem", "legenda",
        "cliente_nacional", "canal", "conectividade", "tag_type", "tag_comment", "tag_highlight",
    ]
    sets, params = [], []
    for f in editable:
        if f in payload:
            sets.append(f"{f} = ?")
            params.append(payload[f])
    if "custom_fields" in payload:
        sets.append("custom_fields_json = ?")
        params.append(json.dumps(payload["custom_fields"]))
    now = datetime.now(timezone.utc).isoformat()
    sets.extend(["updated_at = ?", "updated_by = ?"])
    params.extend([now, user["full_name"], decoded])
    conn.execute(f"UPDATE equipments SET {', '.join(sets)} WHERE rg = ?", params)
    conn.execute("INSERT INTO movement_logs (equipment_rg, action_type, summary, user_id, user_name, created_at) VALUES (?, 'EDICAO_TEC', 'Ficha técnica atualizada no TEC', ?, ?, ?)", (decoded, user["id"], user["full_name"], now))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("equipments", "update", decoded, user["full_name"])
    return {"ok": True}


@app.post("/api/equipments/batch-update")
async def batch_update(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("batch_edit"))):
    rgs = payload.get("rgs") or []
    updates = payload.get("updates") or {}
    obs = str(payload.get("observation") or "").strip()
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    for rg in rgs:
        sets, params = [], []
        for k in ("status", "condicao", "cdd"):
            if updates.get(k):
                sets.append(f"{k} = ?")
                params.append(updates[k])
        if sets:
            sets.extend(["updated_at = ?", "updated_by = ?"])
            params.extend([now, user["full_name"], rg])
            conn.execute(f"UPDATE equipments SET {', '.join(sets)} WHERE rg = ?", params)
        if obs:
            conn.execute("INSERT INTO observations (equipment_rg, content, author_id, author_name, created_at) VALUES (?, ?, ?, ?, ?)", (rg, obs, user["id"], user["full_name"], now))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("equipments", "batch_update", len(rgs), user["full_name"])
    return {"ok": True, "count": len(rgs)}


@app.post("/api/equipments/batch-mark")
async def batch_mark(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_any_perm(["edit_stock", "batch_edit"]))):
    rgs = payload.get("rgs") or []
    if not rgs:
        raise HTTPException(status_code=400, detail="Selecione ao menos um equipamento.")
    clean_tag = str(payload.get("tag_type") or "").strip()
    clean_comment = str(payload.get("tag_comment") or "").strip() if clean_tag else ""
    highlight_val = 1 if (clean_tag and payload.get("tag_highlight") in (True, 1, "1")) else 0
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    for rg in rgs:
        conn.execute(
            "UPDATE equipments SET tag_type = ?, tag_comment = ?, tag_highlight = ?, updated_at = ?, updated_by = ? WHERE rg = ?",
            (clean_tag, clean_comment, highlight_val, now, user["full_name"], rg),
        )
        summary = f"Marcação aplicada: {clean_tag}" + (f" — {clean_comment}" if clean_comment else "") if clean_tag else "Marcação removida do equipamento"
        conn.execute(
            "INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at) VALUES (?, 'MARCACAO_LOTE', ?, ?, ?, ?, ?)",
            (rg, summary, json.dumps({"tag_type": clean_tag, "tag_comment": clean_comment, "tag_highlight": highlight_val}), user["id"], user["full_name"], now),
        )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("equipments", "batch_mark", len(rgs), user["full_name"])
    return {"ok": True, "count": len(rgs)}


@app.post("/api/equipments/batch-delete")
async def batch_delete(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_any_perm(["delete_stock", "edit_stock", "batch_edit"]))):
    rgs = payload.get("rgs") or []
    if not rgs:
        raise HTTPException(status_code=400, detail="Selecione ao menos um equipamento para excluir.")
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    deleted_count = 0
    for rg in rgs:
        cur = conn.execute("DELETE FROM equipments WHERE rg = ?", (rg,))
        if cur.rowcount > 0:
            deleted_count += 1
            conn.execute(
                "INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at) VALUES (?, 'EXCLUSAO_LOTE', 'Equipamento excluído diretamente pelo painel de estoque', '{}', ?, ?, ?)",
                (rg, user["id"], user["full_name"], now),
            )
    record_audit_log(conn, "ESTOQUE", "EXCLUSAO_LOTE", f"{deleted_count} equipamento(s) excluído(s) do estoque", user["full_name"], details={"rgs": rgs}, user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast("equipments", "batch_delete", deleted_count, user["full_name"])
    return {"ok": True, "deletedCount": deleted_count}


@app.post("/api/equipments/{rg:path}/observations", status_code=201)
async def add_observation(rg: str, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("edit_stock"))):
    decoded = urllib.parse.unquote(rg)
    content = str(payload.get("content", "")).strip()
    if not content:
        raise HTTPException(status_code=400, detail="Texto obrigatório.")
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    conn.execute("INSERT INTO observations (equipment_rg, content, author_id, author_name, created_at) VALUES (?, ?, ?, ?, ?)", (decoded, content, user["id"], user["full_name"], now))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("equipments", "observation", decoded, user["full_name"])
    return {"ok": True}


@app.put("/api/observations/{obs_id}")
async def update_observation(obs_id: int, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("edit_stock"))):
    content = str(payload.get("content", "")).strip()
    if not content:
        raise HTTPException(status_code=400, detail="Texto obrigatório.")
    conn = get_connection()
    row = conn.execute("SELECT equipment_rg FROM observations WHERE id = ?", (obs_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Observação não encontrada.")
    now = datetime.now(timezone.utc).isoformat()
    conn.execute("UPDATE observations SET content = ? WHERE id = ?", (content, obs_id))
    conn.execute("INSERT INTO movement_logs (equipment_rg, action_type, summary, user_id, user_name, created_at) VALUES (?, 'OBSERVACAO_EDITADA', ?, ?, ?, ?)", (row["equipment_rg"], f"Observação editada: {content[:120]}", user["id"], user["full_name"], now))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("equipments", "observation_update", row["equipment_rg"], user["full_name"])
    return {"ok": True}


@app.delete("/api/observations/{obs_id}")
async def delete_observation(obs_id: int, user: Dict[str, Any] = Depends(require_perm("edit_stock"))):
    conn = get_connection()
    row = conn.execute("SELECT equipment_rg, content FROM observations WHERE id = ?", (obs_id,)).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Observação não encontrada.")
    now = datetime.now(timezone.utc).isoformat()
    conn.execute("DELETE FROM observations WHERE id = ?", (obs_id,))
    conn.execute("INSERT INTO movement_logs (equipment_rg, action_type, summary, user_id, user_name, created_at) VALUES (?, 'OBSERVACAO_EXCLUIDA', ?, ?, ?, ?)", (row["equipment_rg"], f"Observação excluída: {row['content'][:100]}", user["id"], user["full_name"], now))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("equipments", "observation_delete", row["equipment_rg"], user["full_name"])
    return {"ok": True}


@app.post("/api/equipments/{rg:path}/attachments", status_code=201)
async def upload_attachments(
    rg: str,
    category: str = Form("DOCUMENTO"),
    files: List[UploadFile] = File(...),
    user: Dict[str, Any] = Depends(require_any_perm(["manage_attachments", "manage_fiscal"])),
):
    cat_upper = category.upper()
    if not cat_upper.startswith("NF_") and user.get("role") != "ADMINISTRADOR" and "manage_attachments" not in (user.get("permissions") or []):
        raise HTTPException(status_code=403, detail="Sem permissão para enviar anexos gerais.")
    decoded = urllib.parse.unquote(rg)
    paths = ensure_tec_directories()
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    saved = []
    for f in files:
        data = await f.read()
        ext = Path(f.filename or "file").suffix.lower()
        is_photo = category.upper() == "FOTO" or ext in (".jpg", ".jpeg", ".png")
        base_folder = Path(paths["fotografias"] if is_photo else paths["documentos"])
        prefix = "fotografias" if is_photo else "documentos"
        safe_rg = "".join(c if c.isalnum() or c in "-_" else "_" for c in decoded)
        rg_dir = base_folder / safe_rg
        rg_dir.mkdir(parents=True, exist_ok=True)
        stored_name = f"{int(datetime.now().timestamp()*1000)}_{f.filename}"
        (rg_dir / stored_name).write_bytes(data)
        rel_path = f"{prefix}/{safe_rg}/{stored_name}"
        cur = conn.execute(
            "INSERT INTO attachments (equipment_rg, category, original_name, stored_name, rel_path, mime_type, size_bytes, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (decoded, category.upper(), f.filename, stored_name, rel_path, f.content_type or "application/octet-stream", len(data), user["full_name"], now),
        )
        saved.append({"id": cur.lastrowid, "original_name": f.filename, "rel_path": rel_path})
    conn.commit()
    conn.close()
    await ws_manager.broadcast("attachments", "upload", decoded, user["full_name"])
    return {"attachments": saved}


@app.get("/api/attachments/{att_id}/file")
def get_attachment_file(att_id: int, download: str = "0", _user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_connection()
    row = conn.execute("SELECT * FROM attachments WHERE id = ?", (att_id,)).fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="Arquivo não encontrado.")
    abs_path = Path(get_tec_paths()["root"]) / row["rel_path"]
    if not abs_path.exists():
        raise HTTPException(status_code=404, detail="Arquivo físico ausente.")
    disp = "attachment" if download == "1" else "inline"
    return FileResponse(str(abs_path), media_type=row["mime_type"], headers={"Content-Disposition": f'{disp}; filename="{row["original_name"]}"'})


@app.delete("/api/attachments/{att_id}")
async def delete_attachment(att_id: int, user: Dict[str, Any] = Depends(require_perm("manage_attachments"))):
    conn = get_connection()
    row = conn.execute("SELECT * FROM attachments WHERE id = ?", (att_id,)).fetchone()
    if row:
        p = Path(get_tec_paths()["root"]) / row["rel_path"]
        if p.exists():
            p.unlink()
        conn.execute("DELETE FROM attachments WHERE id = ?", (att_id,))
        conn.commit()
    conn.close()
    await ws_manager.broadcast("attachments", "delete", att_id, user["full_name"])
    return {"ok": True}


@app.post("/api/equipments/{rg:path}/fiscal", status_code=201)
async def add_fiscal(rg: str, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("manage_fiscal"))):
    decoded = urllib.parse.unquote(rg)
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    cur = conn.execute(
        "INSERT INTO fiscal_records (equipment_rg, nf_type, nf_number, access_key, issue_date, status, notes, pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (decoded, payload["nf_type"], payload.get("nf_number", ""), payload.get("access_key", ""), payload.get("issue_date", ""), payload.get("status", "Pendente"), payload.get("notes", ""), payload.get("pdf_attachment_id"), payload.get("xml_attachment_id"), user["full_name"], now, now),
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("fiscal", "create", decoded, user["full_name"])
    return {"id": cur.lastrowid}


@app.post("/api/equipments/batch-fiscal", status_code=201)
async def batch_fiscal(
    rgs: str = Form("[]"),
    nf_type: str = Form("RETORNO"),
    nf_number: str = Form(""),
    access_key: str = Form(""),
    issue_date: str = Form(""),
    status: str = Form("Pendente"),
    notes: str = Form(""),
    pdf_file: Optional[UploadFile] = File(None),
    xml_file: Optional[UploadFile] = File(None),
    user: Dict[str, Any] = Depends(require_perm("manage_fiscal")),
):
    try:
        rg_list = [str(x).strip() for x in (json.loads(rgs) or []) if str(x).strip()]
    except Exception:
        rg_list = []
    if not rg_list:
        raise HTTPException(status_code=400, detail="Nenhum equipamento selecionado.")
    nf_t = nf_type.strip().upper()
    if nf_t not in ("RETORNO", "ARMAZENAGEM"):
        raise HTTPException(status_code=400, detail="Tipo de NF inválido.")

    pdf_bytes = await pdf_file.read() if pdf_file else None
    xml_bytes = await xml_file.read() if xml_file else None
    pdf_orig = pdf_file.filename if pdf_file else ""
    xml_orig = xml_file.filename if xml_file else ""
    if pdf_file and Path(pdf_orig).suffix.lower() != ".pdf":
        raise HTTPException(status_code=400, detail="O anexo de PDF precisa ter extensão .pdf.")
    if xml_file and Path(xml_orig).suffix.lower() != ".xml":
        raise HTTPException(status_code=400, detail="O anexo de XML precisa ter extensão .xml.")

    paths = ensure_tec_directories()
    docs_base = Path(paths["documentos"])
    now = datetime.now(timezone.utc).isoformat()
    stamp = int(datetime.now().timestamp() * 1000)
    nf_num = nf_number.strip()
    acc_key = access_key.strip()
    iss_dt = issue_date.strip()
    st_val = status.strip() or "Pendente"
    notes_val = notes.strip()

    conn = get_connection()
    for rg in rg_list:
        safe_rg = "".join(c if c.isalnum() or c in "-_" else "_" for c in rg)
        rg_dir = docs_base / safe_rg
        if pdf_bytes is not None or xml_bytes is not None:
            rg_dir.mkdir(parents=True, exist_ok=True)

        pdf_id = None
        if pdf_bytes is not None:
            safe_name = "".join(c if c.isalnum() or c in "._-" else "_" for c in pdf_orig) or "nota.pdf"
            stored_name = f"{stamp}_{safe_name}"
            (rg_dir / stored_name).write_bytes(pdf_bytes)
            rel_path = f"documentos/{safe_rg}/{stored_name}"
            cat = "NF_RETORNO_PDF" if nf_t == "RETORNO" else "NF_ARMAZENAGEM_PDF"
            cur_att = conn.execute(
                "INSERT INTO attachments (equipment_rg, category, original_name, stored_name, rel_path, mime_type, size_bytes, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (rg, cat, pdf_orig, stored_name, rel_path, "application/pdf", len(pdf_bytes), user["full_name"], now),
            )
            pdf_id = cur_att.lastrowid

        xml_id = None
        if xml_bytes is not None:
            safe_name = "".join(c if c.isalnum() or c in "._-" else "_" for c in xml_orig) or "nota.xml"
            stored_name = f"{stamp}_{safe_name}"
            (rg_dir / stored_name).write_bytes(xml_bytes)
            rel_path = f"documentos/{safe_rg}/{stored_name}"
            cat = "NF_RETORNO_XML" if nf_t == "RETORNO" else "NF_ARMAZENAGEM_XML"
            cur_att = conn.execute(
                "INSERT INTO attachments (equipment_rg, category, original_name, stored_name, rel_path, mime_type, size_bytes, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (rg, cat, xml_orig, stored_name, rel_path, "application/xml", len(xml_bytes), user["full_name"], now),
            )
            xml_id = cur_att.lastrowid

        conn.execute(
            "INSERT INTO fiscal_records (equipment_rg, nf_type, nf_number, access_key, issue_date, status, notes, pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (rg, nf_t, nf_num, acc_key, iss_dt, st_val, notes_val, pdf_id, xml_id, user["full_name"], now, now),
        )
        conn.execute(
            "INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at) VALUES (?, 'FISCAL_LOTE', ?, ?, ?, ?, ?)",
            (rg, f"NF {nf_t} #{nf_num or 'S/N'} ({st_val}) vinculada em lote", json.dumps({"nf_type": nf_t, "nf_number": nf_num, "status": st_val, "batchCount": len(rg_list)}), user["id"], user["full_name"], now),
        )

    record_audit_log(conn, "ESTOQUE", "NF_LOTE", f"NF {nf_t} #{nf_num or 'S/N'} anexada em lote para {len(rg_list)} equipamento(s)", user["full_name"], user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast("fiscal", "batch_create", nf_num or nf_t, user["full_name"])
    return {"ok": True, "count": len(rg_list)}


@app.put("/api/fiscal/{fid}")
async def update_fiscal(fid: int, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("manage_fiscal"))):
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    conn.execute("UPDATE fiscal_records SET status = COALESCE(?, status), updated_by = ?, updated_at = ? WHERE id = ?", (payload.get("status"), user["full_name"], now, fid))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("fiscal", "update", fid, user["full_name"])
    return {"ok": True}


@app.delete("/api/fiscal/{fid}")
async def delete_fiscal(fid: int, user: Dict[str, Any] = Depends(require_perm("manage_fiscal"))):
    conn = get_connection()
    conn.execute("DELETE FROM fiscal_records WHERE id = ?", (fid,))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("fiscal", "delete", fid, user["full_name"])
    return {"ok": True}


@app.get("/api/imports")
def list_imports(_user: Dict[str, Any] = Depends(require_perm("view_stock"))):
    conn = get_connection()
    now = datetime.now(timezone.utc).isoformat()
    conn.execute(
        """
        UPDATE import_versions
        SET status = 'APROVADA', approved_at = COALESCE(approved_at, ?)
        WHERE status != 'APROVADA'
          AND (SELECT COUNT(*) FROM import_diffs d WHERE d.version_id = import_versions.id AND d.resolution = 'PENDENTE') = 0
        """,
        (now,),
    )
    conn.commit()
    rows = [
        dict(r)
        for r in conn.execute(
            "SELECT v.*, (SELECT COUNT(*) FROM import_diffs d WHERE d.version_id = v.id AND d.resolution = 'PENDENTE') as pending_count FROM import_versions v ORDER BY v.version_number DESC"
        ).fetchall()
    ]
    conn.close()
    return {"versions": rows}


def _norm_header(h: str) -> str:
    s = unicodedata.normalize("NFD", str(h or ""))
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    return "".join(ch for ch in s.lower() if ch.isalnum())


def _clean_cell(val: Any) -> str:
    if val is None:
        return ""
    if isinstance(val, (datetime, date)):
        return val.strftime("%d/%m/%Y")
    if isinstance(val, float):
        if val.is_integer():
            return str(int(val))
        return re.sub(r"\.0+$", "", str(val))
    if isinstance(val, int):
        return str(val)
    s = str(val).replace("\u00a0", " ").replace("\ufeff", "").replace("\u200b", "").strip()
    while s.startswith("'"):
        s = s[1:].strip()
    if re.match(r"^\d+\.0+$", s):
        s = re.sub(r"\.0+$", "", s)
    return s


def _clean_compare(val: Any) -> str:
    return re.sub(r"\s+", " ", _clean_cell(val))


def _norm_rg_exact(rg: str) -> str:
    return re.sub(r"\s+", "", _clean_cell(rg)).upper()


def _norm_rg_loose(rg: str) -> str:
    alnum = re.sub(r"[^a-zA-Z0-9]", "", _clean_cell(rg)).upper()
    return alnum.lstrip("0") or alnum


class _HtmlTableParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.rows: List[List[str]] = []
        self._in_row = False
        self._in_cell = False
        self._curr_row: List[str] = []
        self._curr_cell: List[str] = []

    def handle_starttag(self, tag: str, attrs: Any) -> None:
        t = tag.lower()
        if t == "tr":
            self._in_row = True
            self._curr_row = []
        elif t in ("td", "th") and self._in_row:
            self._in_cell = True
            self._curr_cell = []

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in ("td", "th") and self._in_cell:
            self._curr_row.append("".join(self._curr_cell).strip())
            self._in_cell = False
        elif t == "tr" and self._in_row:
            if any(c.strip() for c in self._curr_row):
                self.rows.append(self._curr_row)
            self._in_row = False

    def handle_data(self, data: str) -> None:
        if self._in_cell:
            self._curr_cell.append(data)


def _extract_matrix_from_upload(content: bytes, filename: str) -> List[List[Any]]:
    ext = Path(filename or "").suffix.lower()
    head = content[:64].lstrip()

    # 1. HTML table disguised as .xls (very common in Log Smart / ERP exports)
    head_lower = content[:1024].lower()
    if b"<table" in head_lower or b"<html" in head_lower:
        parser = _HtmlTableParser()
        decoded = None
        for enc in ("utf-8-sig", "latin-1", "cp1252"):
            try:
                decoded = content.decode(enc)
                break
            except Exception:
                continue
        if decoded:
            parser.feed(decoded)
            if len(parser.rows) >= 2:
                return parser.rows

    # 2. SpreadsheetML XML (.xls XML 2003)
    if b"<workbook" in head_lower or (head.startswith(b"<?xml") and b"<row" in content[:4096].lower()):
        try:
            root = ET.fromstring(content.decode("utf-8-sig", errors="ignore"))
            rows_xml: List[List[str]] = []
            for row_el in root.iter():
                if row_el.tag.lower().endswith("row"):
                    r_vals: List[str] = []
                    for cell_el in row_el:
                        if cell_el.tag.lower().endswith("cell"):
                            txt = "".join(cell_el.itertext()).strip()
                            r_vals.append(txt)
                    if any(v for v in r_vals):
                        rows_xml.append(r_vals)
            if len(rows_xml) >= 2:
                return rows_xml
        except Exception:
            pass

    # 3. Binary .xls (OLE2 compound doc)
    if (ext == ".xls" or content[:4] == b"\xd0\xcf\x11\xe0") and xlrd is not None:
        try:
            book = xlrd.open_workbook(file_contents=content)
            sheet = book.sheet_by_index(0)
            matrix: List[List[Any]] = []
            for r in range(sheet.nrows):
                row_vals: List[Any] = []
                for c in range(sheet.ncols):
                    cell = sheet.cell(r, c)
                    if cell.ctype == xlrd.XL_CELL_DATE:
                        dt_tuple = xlrd.xldate_as_tuple(cell.value, book.datemode)
                        row_vals.append(f"{dt_tuple[2]:02d}/{dt_tuple[1]:02d}/{dt_tuple[0]:04d}")
                    elif cell.ctype == xlrd.XL_CELL_NUMBER and float(cell.value).is_integer():
                        row_vals.append(int(cell.value))
                    else:
                        row_vals.append(cell.value)
                matrix.append(row_vals)
            return matrix
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Erro ao ler arquivo .xls: {exc}")

    # 4. CSV
    if ext == ".csv":
        text = content.decode("utf-8-sig", errors="replace")
        delim = ";" if text.count(";") > text.count(",") else ","
        return list(csv.reader(io.StringIO(text), delimiter=delim))

    # 5. XLSX (ZIP)
    try:
        wb = openpyxl.load_workbook(io.BytesIO(content), data_only=True)
        ws = wb.active
        return [list(r) for r in ws.iter_rows(values_only=True)]
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Não foi possível ler a planilha ({ext or 'arquivo'}): {exc}")


@app.post("/api/imports/upload", status_code=201)
async def upload_import(file: UploadFile = File(...), user: Dict[str, Any] = Depends(require_perm("import_logsmart"))):
    content = await file.read()
    rows_iter = _extract_matrix_from_upload(content, file.filename or "")
    if len(rows_iter) < 2:
        raise HTTPException(status_code=400, detail="Planilha vazia ou sem dados válidos.")

    col_map = {
        "sta": "sta", "cdd": "cdd", "dataestoque": "data_estoque", "dataentradaestoque": "data_estoque",
        "hu": "hu", "contrato": "contrato", "rg": "rg", "nf": "nf", "nflogsmart": "nf", "os": "os",
        "equipamento": "modelo", "modelo": "modelo", "descricao": "descricao", "endereco": "endereco",
        "quantidade": "quantidade", "reservado": "reservado", "saldo": "saldo",
        "status": "status", "condicao": "condicao", "datafabricacao": "data_fabricacao",
        "logomarca": "logomarca", "marca": "logomarca", "etiqueta": "etiqueta",
        "patrimonio": "patrimonio", "voltagem": "voltagem", "legenda": "legenda",
        "clientenacional": "cliente_nacional", "cliente": "cliente_nacional",
        "canal": "canal", "conectividade": "conectividade",
    }

    # Auto-detect header row in first 25 rows
    header_idx = 0
    fallback_idx = -1
    for i in range(min(25, len(rows_iter))):
        has_rg = False
        known = 0
        for c in rows_iter[i]:
            k = _norm_header(_clean_cell(c))
            if k == "rg":
                has_rg = True
            if k in col_map:
                known += 1
        if has_rg and known >= 2:
            header_idx = i
            break
        if has_rg and fallback_idx < 0:
            fallback_idx = i
    else:
        if fallback_idx >= 0:
            header_idx = fallback_idx

    headers = [_clean_cell(h) or f"col_{idx}" for idx, h in enumerate(rows_iter[header_idx])]
    parsed: Dict[str, Dict[str, Any]] = {}
    for row in rows_iter[header_idx + 1:]:
        item: Dict[str, Any] = {"raw": {}}
        for idx, val in enumerate(row):
            h = headers[idx] if idx < len(headers) else f"col_{idx}"
            sval = _clean_cell(val)
            item["raw"][h] = sval
            mapped = col_map.get(_norm_header(h))
            if mapped:
                item[mapped] = sval
        rg = _clean_cell(item.get("rg", ""))
        if not rg or _norm_header(rg) == "rg":
            continue
        item["rg"] = rg
        parsed[rg] = item

    if not parsed:
        raise HTTPException(status_code=400, detail="Nenhum registro com coluna RG válida foi encontrado na planilha.")

    conn = get_connection()
    try:
        create_sync_snapshot_backup(conn, user["full_name"], f"Backup automático pré-importação Log Smart ({file.filename})")
    except Exception:
        pass
    max_v = conn.execute("SELECT COALESCE(MAX(version_number), 0) FROM import_versions").fetchone()[0]
    next_v = max_v + 1
    now = datetime.now(timezone.utc).isoformat()
    active_rows = [dict(r) for r in conn.execute("SELECT * FROM equipments WHERE is_active = 1").fetchall()]

    exact_map: Dict[str, Dict[str, Any]] = {}
    loose_map: Dict[str, Optional[Dict[str, Any]]] = {}
    for eq in active_rows:
        db_rg = str(eq["rg"])
        exact_map[db_rg] = eq
        exact_map[_norm_rg_exact(db_rg)] = eq
        loose = _norm_rg_loose(db_rg)
        if loose:
            loose_map[loose] = None if loose in loose_map else eq

    comparable_fields = [
        ("cdd", "CDD"), ("logomarca", "Logomarca"), ("modelo", "Modelo"), ("etiqueta", "Etiqueta"),
        ("status", "Status"), ("condicao", "Condição"), ("sta", "STA"), ("data_estoque", "Data Estoque"),
        ("hu", "HU"), ("contrato", "Contrato"), ("nf", "NF"), ("os", "OS"), ("descricao", "Descrição"),
        ("endereco", "Endereço"), ("data_fabricacao", "Data Fabricação"), ("patrimonio", "Patrimônio"),
        ("voltagem", "Voltagem"), ("legenda", "Legenda"), ("cliente_nacional", "Cliente Nacional"),
        ("canal", "Canal"), ("conectividade", "Conectividade"),
    ]

    diffs = []
    seen_db_rgs: Set[str] = set()
    novos = ausentes = alterados = sem_mudanca = 0
    for rg, inc in parsed.items():
        ex = exact_map.get(rg) or exact_map.get(_norm_rg_exact(rg))
        if not ex:
            cand = loose_map.get(_norm_rg_loose(rg))
            if cand:
                ex = cand
        if not ex:
            novos += 1
            diffs.append((rg, "NOVO", "[]", "{}", json.dumps(inc)))
            continue

        canonical_rg = str(ex["rg"])
        seen_db_rgs.add(canonical_rg)
        changed = []
        for f, lbl in comparable_fields:
            if f not in inc:
                continue
            nv = _clean_compare(inc.get(f, ""))
            ov = _clean_compare(ex.get(f, ""))
            if nv != ov:
                changed.append({"field": f, "label": lbl, "previousValue": ov, "newValue": nv, "tecCurrentValue": ov, "isLockedInTec": False})
        if changed:
            alterados += 1
            diffs.append((canonical_rg, "ALTERADO", json.dumps(changed), json.dumps(ex), json.dumps({**inc, "rg": canonical_rg})))
        else:
            sem_mudanca += 1

    for ex in active_rows:
        db_rg = str(ex["rg"])
        if db_rg not in seen_db_rgs:
            ausentes += 1
            diffs.append((db_rg, "AUSENTE", "[]", json.dumps(ex), "{}"))

    summary = {"novos": novos, "ausentes": ausentes, "alterados": alterados, "sem_mudanca": sem_mudanca}
    status_ver = "APROVADA" if not diffs else "EM_CONFERENCIA"
    approved_at = now if not diffs else None
    cur = conn.execute(
        "INSERT INTO import_versions (version_number, filename, stored_path, total_rows, status, summary_json, uploaded_by, created_at, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (next_v, file.filename, file.filename, len(parsed), status_ver, json.dumps(summary), user["full_name"], now, approved_at),
    )
    ver_id = cur.lastrowid
    for rg, dt, cf, pd, nd in diffs:
        conn.execute(
            "INSERT INTO import_diffs (version_id, rg, diff_type, changed_fields_json, previous_data_json, new_data_json, resolution) VALUES (?, ?, ?, ?, ?, ?, 'PENDENTE')",
            (ver_id, rg, dt, cf, pd, nd),
        )
    record_audit_log(conn, "IMPORTACAO", "UPLOAD_LOGSMART", f"Importação v{next_v} ({file.filename}) enviada", user["full_name"], entity_id=ver_id, details=summary, user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast("imports", "upload", ver_id, user["full_name"])
    return {"versionId": ver_id, "versionNumber": next_v, "totalRows": len(parsed), "status": status_ver, "summary": summary}


@app.get("/api/imports/{ver_id}/diffs")
def get_diffs(ver_id: int, diffType: str = "TODOS", resolution: str = "TODOS", _user: Dict[str, Any] = Depends(require_perm("view_stock"))):
    conn = get_connection()
    where = ["version_id = ?"]
    params: List[Any] = [ver_id]
    if diffType and diffType != "TODOS":
        where.append("diff_type = ?")
        params.append(diffType)
    if resolution and resolution != "TODOS":
        where.append("resolution = ?")
        params.append(resolution)
    diffs = [dict(r) for r in conn.execute(f"SELECT * FROM import_diffs WHERE {' AND '.join(where)} ORDER BY id ASC", params).fetchall()]
    conn.close()
    return {"diffs": diffs}


def _apply_diff_resolution(conn: sqlite3.Connection, diff_id: int, resolution: str, actor_name: str):
    diff = conn.execute("SELECT * FROM import_diffs WHERE id = ?", (diff_id,)).fetchone()
    if not diff:
        return
    now = datetime.now(timezone.utc).isoformat()
    rg = diff["rg"]
    dt = diff["diff_type"]
    nd = json.loads(diff["new_data_json"] or "{}")
    allowed_fields = {
        "cdd", "logomarca", "modelo", "etiqueta", "status", "condicao", "sta", "data_estoque",
        "hu", "contrato", "nf", "os", "descricao", "endereco", "data_fabricacao", "patrimonio",
        "voltagem", "legenda", "cliente_nacional", "canal", "conectividade",
    }
    if dt == "NOVO" and resolution == "ACEITAR":
        existing = conn.execute("SELECT id FROM equipments WHERE rg = ?", (rg,)).fetchone()
        if existing:
            conn.execute(
                """
                UPDATE equipments SET
                  cdd=?, logomarca=?, modelo=?, etiqueta=?, status=?, condicao=?, sta=?, data_estoque=?,
                  hu=?, contrato=?, nf=?, os=?, descricao=?, endereco=?, data_fabricacao=?, patrimonio=?,
                  voltagem=?, legenda=?, cliente_nacional=?, canal=?, conectividade=?, logsmart_raw_json=?,
                  source_version_id=?, is_active=1, updated_at=?, updated_by=?
                WHERE rg=?
                """,
                (
                    nd.get("cdd", ""), nd.get("logomarca", ""), nd.get("modelo", ""), nd.get("etiqueta", ""),
                    nd.get("status", "Disponível"), nd.get("condicao", ""), nd.get("sta", ""), nd.get("data_estoque", ""),
                    nd.get("hu", ""), nd.get("contrato", ""), nd.get("nf", ""), nd.get("os", ""),
                    nd.get("descricao", ""), nd.get("endereco", ""), nd.get("data_fabricacao", ""), nd.get("patrimonio", ""),
                    nd.get("voltagem", ""), nd.get("legenda", ""), nd.get("cliente_nacional", ""), nd.get("canal", ""),
                    nd.get("conectividade", ""), json.dumps(nd.get("raw", {})), diff["version_id"], now, actor_name, rg,
                ),
            )
        else:
            conn.execute(
                """
                INSERT INTO equipments (
                  rg, cdd, logomarca, modelo, etiqueta, status, condicao, sta, data_estoque, hu,
                  contrato, nf, os, descricao, endereco, data_fabricacao, patrimonio, voltagem,
                  legenda, cliente_nacional, canal, conectividade, logsmart_raw_json, source_version_id,
                  is_active, created_at, updated_at, updated_by
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
                """,
                (
                    rg, nd.get("cdd", ""), nd.get("logomarca", ""), nd.get("modelo", ""), nd.get("etiqueta", ""),
                    nd.get("status", "Disponível"), nd.get("condicao", ""), nd.get("sta", ""), nd.get("data_estoque", ""),
                    nd.get("hu", ""), nd.get("contrato", ""), nd.get("nf", ""), nd.get("os", ""),
                    nd.get("descricao", ""), nd.get("endereco", ""), nd.get("data_fabricacao", ""), nd.get("patrimonio", ""),
                    nd.get("voltagem", ""), nd.get("legenda", ""), nd.get("cliente_nacional", ""), nd.get("canal", ""),
                    nd.get("conectividade", ""), json.dumps(nd.get("raw", {})), diff["version_id"], now, now, actor_name,
                ),
            )
    elif dt == "ALTERADO" and resolution == "ACEITAR":
        changed = json.loads(diff["changed_fields_json"] or "[]")
        sets, params = [], []
        for ch in changed:
            fld = ch.get("field")
            if fld in allowed_fields:
                sets.append(f"{fld} = ?")
                params.append(ch.get("newValue", ""))
        sets.extend(["logsmart_raw_json = ?", "source_version_id = ?", "updated_at = ?", "updated_by = ?"])
        params.extend([json.dumps(nd.get("raw", {})), diff["version_id"], now, actor_name, rg])
        conn.execute(f"UPDATE equipments SET {', '.join(sets)} WHERE rg = ?", params)
    elif dt == "AUSENTE" and resolution == "CONFIRMAR_SAIDA":
        ex = conn.execute("SELECT * FROM equipments WHERE rg = ?", (rg,)).fetchone()
        if ex:
            conn.execute("UPDATE equipments SET is_active = 0, updated_at = ?, updated_by = ? WHERE rg = ?", (now, actor_name, rg))
            conn.execute(
                "INSERT INTO exit_history (equipment_rg, cdd, logomarca, modelo, etiqueta, exit_date, responsible, reason, observations, recorded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'Saída confirmada via planilha', '', ?, ?)",
                (rg, ex["cdd"], ex["logomarca"], ex["modelo"], ex["etiqueta"], now[:10], actor_name, actor_name, now),
            )
    conn.execute("UPDATE import_diffs SET resolution = ?, resolved_by = ?, resolved_at = ? WHERE id = ?", (resolution, actor_name, now, diff_id))
    pending_count = conn.execute(
        "SELECT COUNT(*) FROM import_diffs WHERE version_id = ? AND resolution = 'PENDENTE'",
        (diff["version_id"],),
    ).fetchone()[0]
    conn.execute(
        "UPDATE import_versions SET status = ?, approved_at = ? WHERE id = ?",
        ("APROVADA" if pending_count == 0 else "PARCIAL", now if pending_count == 0 else None, diff["version_id"]),
    )


@app.post("/api/imports/diffs/{diff_id}/resolve")
async def resolve_diff(diff_id: int, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("approve_import"))):
    conn = get_connection()
    _apply_diff_resolution(conn, diff_id, payload["resolution"], user["full_name"])
    sync_equipment_catalogs(conn)
    conn.commit()
    conn.close()
    await ws_manager.broadcast("imports", "resolve", diff_id, user["full_name"])
    return {"ok": True}


@app.post("/api/imports/{ver_id}/batch-resolve")
async def batch_resolve_diffs(ver_id: int, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("approve_import"))):
    conn = get_connection()
    ids = payload.get("diffIds") or [r["id"] for r in conn.execute("SELECT id FROM import_diffs WHERE version_id = ? AND resolution = 'PENDENTE'", (ver_id,)).fetchall()]
    for did in ids:
        _apply_diff_resolution(conn, did, payload["resolution"], user["full_name"])
    sync_equipment_catalogs(conn)
    conn.commit()
    conn.close()
    await ws_manager.broadcast("imports", "batch_resolve", ver_id, user["full_name"])
    return {"ok": True, "count": len(ids)}


@app.post("/api/imports/{ver_id}/approve-all")
async def approve_all_diffs(ver_id: int, payload: Dict[str, Any] = None, user: Dict[str, Any] = Depends(require_perm("approve_import"))):
    absent_action = "CONFIRMAR_SAIDA" if (payload or {}).get("absentAction") == "CONFIRMAR_SAIDA" else "MANTER_CADASTRO"
    conn = get_connection()
    pending = conn.execute(
        "SELECT id, diff_type FROM import_diffs WHERE version_id = ? AND resolution = 'PENDENTE'",
        (ver_id,),
    ).fetchall()
    for row in pending:
        res = absent_action if row["diff_type"] == "AUSENTE" else "ACEITAR"
        _apply_diff_resolution(conn, row["id"], res, user["full_name"])
    now = datetime.now(timezone.utc).isoformat()
    conn.execute(
        "UPDATE import_versions SET status = 'APROVADA', approved_at = COALESCE(approved_at, ?) WHERE id = ?",
        (now, ver_id),
    )
    sync_equipment_catalogs(conn)
    conn.commit()
    conn.close()
    await ws_manager.broadcast("imports", "approve_all", ver_id, user["full_name"])
    await ws_manager.broadcast("equipments", "import_approve", ver_id, user["full_name"])
    return {"ok": True, "resolvedCount": len(pending)}


@app.get("/api/inventories")
def list_inventories(_user: Dict[str, Any] = Depends(require_perm("view_stock"))):
    conn = get_connection()
    rows = [
        dict(r)
        for r in conn.execute(
            "SELECT i.*, (SELECT COUNT(DISTINCT s.rg) FROM inventory_scans s WHERE s.inventory_id = i.id AND s.scan_status = 'ENCONTRADO') as found_count, (SELECT COUNT(*) FROM inventory_scans s WHERE s.inventory_id = i.id AND s.scan_status = 'NAO_CADASTRADO') as unregistered_count FROM inventories i ORDER BY i.id DESC"
        ).fetchall()
    ]
    conn.close()
    return {"inventories": rows}


def _parse_multi_filter(raw: Any) -> List[str]:
    if isinstance(raw, list):
        out: List[str] = []
        seen = set()
        for item in raw:
            val = str(item or "").strip()
            if val and val.upper() != "TODOS" and val not in seen:
                seen.add(val)
                out.append(val)
        return out
    s = str(raw or "").strip()
    if not s or s.upper() == "TODOS":
        return []
    if s.startswith("["):
        try:
            parsed = json.loads(s)
            if isinstance(parsed, list):
                return _parse_multi_filter(parsed)
        except Exception:
            pass
    out = []
    seen = set()
    for part in s.split(","):
        val = part.strip()
        if val and val.upper() != "TODOS" and val not in seen:
            seen.add(val)
            out.append(val)
    return out


def _append_multi_in_clause(column: str, values: List[str], params: List[Any]) -> str:
    if not values:
        return ""
    if len(values) == 1:
        params.append(values[0])
        return f" AND {column} = ?"
    params.extend(values)
    placeholders = ", ".join("?" for _ in values)
    return f" AND {column} IN ({placeholders})"


@app.post("/api/inventories", status_code=201)
async def create_inventory(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("run_inventory"))):
    cdd_vals = _parse_multi_filter(payload.get("cdd_filter"))
    brand_vals = _parse_multi_filter(payload.get("brand_filter"))
    status_vals = _parse_multi_filter(payload.get("status_filter"))
    cond_vals = _parse_multi_filter(payload.get("condition_filter"))

    cdd = ", ".join(cdd_vals) if cdd_vals else "TODOS"
    brand = ", ".join(brand_vals) if brand_vals else "TODOS"
    status = ", ".join(status_vals) if status_vals else "TODOS"
    cond = ", ".join(cond_vals) if cond_vals else "TODOS"

    conn = get_connection()
    count_sql = "SELECT COUNT(*) FROM equipments WHERE is_active = 1"
    params: List[Any] = []
    count_sql += _append_multi_in_clause("cdd", cdd_vals, params)
    count_sql += _append_multi_in_clause("logomarca", brand_vals, params)
    count_sql += _append_multi_in_clause("status", status_vals, params)
    count_sql += _append_multi_in_clause("condicao", cond_vals, params)
    expected = conn.execute(count_sql, tuple(params)).fetchone()[0]
    now = datetime.now(timezone.utc)
    code = f"INV-{now.strftime('%Y%m%d-%H%M%S')}"
    cur = conn.execute(
        "INSERT INTO inventories (code, title, inventory_type, cdd_filter, brand_filter, status_filter, condition_filter, status, responsible_name, expected_count, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'ABERTO', ?, ?, ?, ?)",
        (code, payload.get("title") or "Inventário TEC", payload.get("inventory_type", "SEMANAL"), cdd, brand, status, cond, payload.get("responsible_name") or user["full_name"], expected, user["full_name"], now.isoformat()),
    )
    conn.commit()
    inv_id = cur.lastrowid
    conn.close()
    await ws_manager.broadcast("inventories", "create", inv_id, user["full_name"])
    return {"id": inv_id, "code": code}


def _parse_scanned_code_input(raw_code: str) -> str:
    trimmed = str(raw_code or "").strip()
    if not trimmed:
        return ""
    m = re.search(r"(?:^|\n|\r)\s*RG\s*[:=-]\s*([^\n\r]+)", trimmed, flags=re.IGNORECASE)
    if m and m.group(1):
        val = m.group(1).strip()
        if val and val != "-":
            return val
    return trimmed


def _find_closest_equipments_by_rg(conn: sqlite3.Connection, code: str) -> List[Dict[str, Any]]:
    clean_digits = re.sub(r"[^a-zA-Z0-9]", "", code).upper()
    if len(clean_digits) < 3:
        return []
    rows = conn.execute("SELECT rg, cdd, logomarca, modelo, etiqueta, status, condicao FROM equipments WHERE is_active = 1").fetchall()
    scored = []
    for r in rows:
        r_dict = dict(r)
        r_rg = re.sub(r"[^a-zA-Z0-9]", "", str(r_dict.get("rg") or "")).upper()
        r_etiq = re.sub(r"[^a-zA-Z0-9]", "", str(r_dict.get("etiqueta") or "")).upper()
        score = 0
        if r_rg == clean_digits or r_etiq == clean_digits:
            score = 100
        elif clean_digits in r_rg or (r_rg and r_rg in clean_digits):
            score = 80
        elif len(clean_digits) >= 4 and r_rg.endswith(clean_digits[-5:]):
            score = 70
        elif len(clean_digits) >= 4 and clean_digits in r_etiq:
            score = 65
        else:
            min_len = min(len(r_rg), len(clean_digits))
            common = sum(1 for i in range(min_len) if r_rg[i] == clean_digits[i])
            if common >= max(4, min_len - 2):
                score = 45 + common
        if score >= 45:
            scored.append((score, r_dict))
    scored.sort(key=lambda x: x[0], reverse=True)
    return [item[1] for item in scored[:6]]


@app.get("/api/inventories/{inv_id}")
def get_inventory(inv_id: int, _user: Dict[str, Any] = Depends(require_perm("view_stock"))):
    conn = get_connection()
    inv = conn.execute("SELECT * FROM inventories WHERE id = ?", (inv_id,)).fetchone()
    if not inv:
        conn.close()
        raise HTTPException(status_code=404, detail="Inventário não encontrado.")
    cdd_vals = _parse_multi_filter(inv["cdd_filter"])
    brand_vals = _parse_multi_filter(inv["brand_filter"] if "brand_filter" in inv.keys() else "TODOS")
    status_vals = _parse_multi_filter(inv["status_filter"] if "status_filter" in inv.keys() else "TODOS")
    cond_vals = _parse_multi_filter(inv["condition_filter"] if "condition_filter" in inv.keys() else "TODOS")
    eq_sql = "SELECT id, rg, cdd, logomarca, modelo, etiqueta, status, condicao FROM equipments WHERE is_active = 1"
    params: List[Any] = []
    eq_sql += _append_multi_in_clause("cdd", cdd_vals, params)
    eq_sql += _append_multi_in_clause("logomarca", brand_vals, params)
    eq_sql += _append_multi_in_clause("status", status_vals, params)
    eq_sql += _append_multi_in_clause("condicao", cond_vals, params)
    eq_sql += " ORDER BY cdd, rg"
    expected = [dict(r) for r in conn.execute(eq_sql, tuple(params)).fetchall()]
    scans = [dict(r) for r in conn.execute("SELECT * FROM inventory_scans WHERE inventory_id = ? ORDER BY scanned_at DESC, id DESC", (inv_id,)).fetchall()]
    duplicate_logs = [dict(r) for r in conn.execute("SELECT * FROM inventory_duplicate_logs WHERE inventory_id = ? ORDER BY attempted_at DESC, id DESC", (inv_id,)).fetchall()]
    conn.close()
    confirmed = [s for s in scans if s.get("review_status") not in ("PARA_CONFERIR", "DESCARTADO")]
    review_queue = [s for s in scans if s.get("review_status") == "PARA_CONFERIR"]
    scanned_rgs = {s["rg"] for s in confirmed}
    missing = [e for e in expected if e["rg"] not in scanned_rgs]
    found = [e for e in expected if e["rg"] in scanned_rgs]
    unreg = [s for s in confirmed if s["scan_status"] == "NAO_CADASTRADO"]
    return {
        "inventory": dict(inv),
        "stats": {
            "expected": len(expected),
            "found": len(found),
            "missing": len(missing),
            "unregistered": len(unreg),
            "pendingReview": len(review_queue),
            "duplicates": len(duplicate_logs),
        },
        "scans": confirmed,
        "reviewQueue": review_queue,
        "duplicateLogs": duplicate_logs,
        "missingEquipments": missing,
        "foundEquipments": found,
        "unregisteredScans": unreg,
    }


@app.put("/api/inventories/{inv_id}/status")
async def update_inv_status(inv_id: int, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("run_inventory"))):
    conn = get_connection()
    now = datetime.now(timezone.utc).isoformat()
    st = payload["status"]
    if st == "PAUSADO":
        conn.execute("UPDATE inventories SET status = ?, paused_at = ? WHERE id = ?", (st, now, inv_id))
    elif st == "CONCLUIDO":
        conn.execute("UPDATE inventories SET status = ?, closed_at = ? WHERE id = ?", (st, now, inv_id))
    else:
        conn.execute("UPDATE inventories SET status = ? WHERE id = ?", (st, inv_id))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("inventories", "status", inv_id, user["full_name"])
    return {"ok": True}


@app.post("/api/inventories/{inv_id}/scan", status_code=201)
async def scan_inventory(inv_id: int, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("run_inventory"))):
    clean_code = _parse_scanned_code_input(str(payload.get("rg", "")))
    if not clean_code:
        raise HTTPException(status_code=400, detail="Informe o RG ou código de etiqueta lido.")
    conn = get_connection()
    inv = conn.execute("SELECT * FROM inventories WHERE id = ?", (inv_id,)).fetchone()
    if not inv:
        conn.close()
        raise HTTPException(status_code=404, detail="Sessão de inventário não encontrada.")
    if inv["status"] != "ABERTO":
        conn.close()
        raise HTTPException(status_code=400, detail=f"Inventário está em status {inv['status']}. Reabra para continuar bipando.")

    norm_clean = re.sub(r"[^a-zA-Z0-9]", "", clean_code).upper()
    eq = conn.execute("SELECT * FROM equipments WHERE is_active = 1 AND (rg = ? OR etiqueta = ?)", (clean_code, clean_code)).fetchone()
    if not eq and len(norm_clean) >= 4:
        eq = conn.execute(
            "SELECT * FROM equipments WHERE is_active = 1 AND (REPLACE(UPPER(rg), '-', '') = ? OR REPLACE(UPPER(etiqueta), '-', '') = ?)",
            (norm_clean, norm_clean),
        ).fetchone()

    allow_unreg = bool(payload.get("allowUnregistered"))
    review_only = bool(payload.get("reviewOnly"))
    if not eq and not allow_unreg and not review_only:
        closest = _find_closest_equipments_by_rg(conn, clean_code)
        conn.close()
        return JSONResponse(
            status_code=404,
            content={
                "notFound": True,
                "scannedCode": clean_code,
                "error": f'RG/Etiqueta "{clean_code}" não encontrado no cadastro do Estoque.',
                "closestMatches": closest,
            },
        )

    resolved_rg = str(eq["rg"]) if eq else clean_code
    now = datetime.now(timezone.utc).isoformat()
    dup = conn.execute(
        "SELECT * FROM inventory_scans WHERE inventory_id = ? AND rg = ? AND review_status NOT IN ('DESCARTADO')",
        (inv_id, resolved_rg),
    ).fetchone()
    if dup:
        can_override = user["role"] in ("ADMINISTRADOR", "SUPERVISOR") or "approve_inventory" in user["permissions"]
        override_dup = bool(payload.get("overrideDuplicate"))
        override_reason = str(payload.get("overrideReason") or "").strip()
        if not override_dup or not can_override:
            conn.execute(
                "INSERT INTO inventory_duplicate_logs (inventory_id, rg, first_scanned_by, first_scanned_at, attempted_by, attempted_at, was_overridden, override_reason) VALUES (?, ?, ?, ?, ?, ?, 0, '')",
                (inv_id, resolved_rg, dup["scanned_by"], dup["scanned_at"], user["full_name"], now),
            )
            conn.execute(
                "UPDATE inventory_scans SET duplicate_count = COALESCE(duplicate_count, 0) + 1, last_duplicate_at = ?, last_duplicate_by = ? WHERE id = ?",
                (now, user["full_name"], dup["id"]),
            )
            conn.commit()
            conn.close()
            await ws_manager.broadcast("inventories", "duplicate_attempt", inv_id, user["full_name"])
            return JSONResponse(
                status_code=409,
                content={
                    "duplicate": True,
                    "canOverride": can_override,
                    "error": f"DUPLICIDADE BLOQUEADA: RG {resolved_rg} já foi bipado por {dup['scanned_by']}.",
                    "existingScan": dict(dup),
                    "equipment": dict(eq) if eq else None,
                },
            )
        if not override_reason:
            conn.close()
            raise HTTPException(status_code=400, detail="Informe a justificativa para liberar a releitura autorizada.")
        conn.execute(
            "INSERT INTO inventory_duplicate_logs (inventory_id, rg, first_scanned_by, first_scanned_at, attempted_by, attempted_at, was_overridden, override_reason) VALUES (?, ?, ?, ?, ?, ?, 1, ?)",
            (inv_id, resolved_rg, dup["scanned_by"], dup["scanned_at"], user["full_name"], now, override_reason),
        )
        merged_notes = " | ".join(x for x in [str(dup["notes"] or ""), f"Releitura autorizada: {override_reason}"] if x)
        conn.execute(
            "UPDATE inventory_scans SET duplicate_count = COALESCE(duplicate_count, 0) + 1, last_duplicate_at = ?, last_duplicate_by = ?, override_reason = ?, notes = ? WHERE id = ?",
            (now, user["full_name"], override_reason, merged_notes, dup["id"]),
        )
        record_audit_log(conn, "INVENTARIO", "DUPLICIDADE_AUTORIZADA", f"Releitura autorizada ({override_reason})", user["full_name"], entity_rg=resolved_rg, entity_id=inv_id, user_id=user["id"])
        conn.commit()
        conn.close()
        await ws_manager.broadcast("inventories", "scan", inv_id, user["full_name"])
        return {"scanId": dup["id"], "rg": resolved_rg, "scanStatus": dup["scan_status"], "overriddenDuplicate": True, "equipment": dict(eq) if eq else None}

    scan_status = (
        ("DIVERGENTE" if inv["cdd_filter"] != "TODOS" and str(eq["cdd"]) != str(inv["cdd_filter"]) else "ENCONTRADO")
        if eq
        else "NAO_CADASTRADO"
    )
    review_status = "PARA_CONFERIR" if review_only else ("CONFIRMADO" if eq else "NAO_CADASTRADO_CONFIRMADO")
    read_method = str(payload.get("read_method") or "MANUAL")
    cur = conn.execute(
        "INSERT INTO inventory_scans (inventory_id, rg, scan_status, read_method, found_cdd, notes, scanned_by, scanned_at, resolved_action, review_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDENTE', ?)",
        (inv_id, resolved_rg, scan_status, read_method, payload.get("found_cdd") or (eq["cdd"] if eq else ""), str(payload.get("notes") or "").strip(), user["full_name"], now, review_status),
    )
    record_audit_log(conn, "INVENTARIO", "LEITURA_PARA_CONFERIR" if review_status == "PARA_CONFERIR" else "LEITURA_INVENTARIO", f'Leitura "{resolved_rg}" ({scan_status} / {review_status})', user["full_name"], entity_rg=resolved_rg, entity_id=inv_id, user_id=user["id"])
    conn.commit()
    scan_id = cur.lastrowid
    conn.close()
    await ws_manager.broadcast("inventories", "scan", inv_id, user["full_name"])
    return {"scanId": scan_id, "rg": resolved_rg, "scanStatus": scan_status, "reviewStatus": review_status, "equipment": dict(eq) if eq else None}


@app.put("/api/inventories/{inv_id}/review/{scan_id}")
async def review_inventory_scan(inv_id: int, scan_id: int, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("run_inventory"))):
    action = str(payload.get("action") or "")
    target_rg = str(payload.get("targetRg") or "").strip()
    notes = str(payload.get("notes") or "")
    conn = get_connection()
    scan = conn.execute("SELECT * FROM inventory_scans WHERE id = ? AND inventory_id = ?", (scan_id, inv_id)).fetchone()
    if not scan:
        conn.close()
        raise HTTPException(status_code=404, detail="Leitura em revisão não encontrada.")
    if action == "DESCARTAR":
        conn.execute("UPDATE inventory_scans SET review_status = 'DESCARTADO', resolved_action = 'DESCARTADO', notes = ? WHERE id = ?", (notes or scan["notes"], scan_id))
    elif action == "CONFIRMAR_NAO_CADASTRADO":
        conn.execute("UPDATE inventory_scans SET review_status = 'NAO_CADASTRADO_CONFIRMADO', scan_status = 'NAO_CADASTRADO', notes = ? WHERE id = ?", (notes or scan["notes"], scan_id))
    elif action == "VINCULAR_RG":
        eq = conn.execute("SELECT * FROM equipments WHERE is_active = 1 AND rg = ?", (target_rg,)).fetchone()
        if not eq:
            conn.close()
            raise HTTPException(status_code=404, detail=f"RG {target_rg} não encontrado no estoque.")
        dup = conn.execute("SELECT id FROM inventory_scans WHERE inventory_id = ? AND rg = ? AND id != ? AND review_status NOT IN ('DESCARTADO')", (inv_id, eq["rg"], scan_id)).fetchone()
        if dup:
            conn.close()
            raise HTTPException(status_code=409, detail=f"O RG {eq['rg']} já foi contado neste inventário.")
        conn.execute("UPDATE inventory_scans SET rg = ?, scan_status = 'ENCONTRADO', found_cdd = ?, review_status = 'CONFIRMADO', notes = ? WHERE id = ?", (eq["rg"], eq["cdd"], notes or scan["notes"], scan_id))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("inventories", "review", inv_id, user["full_name"])
    return {"ok": True}


@app.post("/api/inventories/{inv_id}/apply-conference")
async def apply_inv_conference(inv_id: int, user: Dict[str, Any] = Depends(require_perm("approve_inventory"))):
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    conn.execute("UPDATE inventories SET status = 'CONCLUIDO', closed_at = ?, applied_to_stock = 1 WHERE id = ?", (now, inv_id))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("inventories", "conclude", inv_id, user["full_name"])
    return {"ok": True}


@app.get("/api/scanner/lookup")
def scanner_lookup(code: str = "", _user: Dict[str, Any] = Depends(require_any_perm(["view_stock", "view_oficina"]))):
    parsed = _parse_scanned_code_input(code)
    conn = get_connection()
    norm_code = re.sub(r"[^a-zA-Z0-9]", "", parsed).upper()
    eq = conn.execute("SELECT * FROM equipments WHERE is_active = 1 AND (rg = ? OR etiqueta = ?)", (parsed, parsed)).fetchone()
    if not eq and len(norm_code) >= 4:
        eq = conn.execute(
            "SELECT * FROM equipments WHERE is_active = 1 AND (REPLACE(UPPER(rg), '-', '') = ? OR REPLACE(UPPER(etiqueta), '-', '') = ?)",
            (norm_code, norm_code),
        ).fetchone()
    closest = [] if eq else _find_closest_equipments_by_rg(conn, parsed)
    conn.close()
    return {"found": bool(eq), "parsedCode": parsed, "equipment": dict(eq) if eq else None, "closestMatches": closest}


@app.get("/api/exits")
def list_exits(q: str = "", _user: Dict[str, Any] = Depends(require_perm("view_stock"))):
    conn = get_connection()
    if q.strip():
        like = f"%{q.strip()}%"
        rows = [dict(r) for r in conn.execute("SELECT * FROM exit_history WHERE equipment_rg LIKE ? OR modelo LIKE ? OR responsible LIKE ? OR reason LIKE ? ORDER BY exit_date DESC", (like, like, like, like)).fetchall()]
    else:
        rows = [dict(r) for r in conn.execute("SELECT * FROM exit_history ORDER BY exit_date DESC").fetchall()]
    conn.close()
    return {"exits": rows}


@app.post("/api/equipments/{rg:path}/exit")
async def record_exit(rg: str, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("record_exit"))):
    decoded = urllib.parse.unquote(rg)
    conn = get_connection()
    eq = conn.execute("SELECT * FROM equipments WHERE rg = ? AND is_active = 1", (decoded,)).fetchone()
    if not eq:
        conn.close()
        raise HTTPException(status_code=404, detail="Equipamento não encontrado.")
    now = datetime.now(timezone.utc).isoformat()
    conn.execute("UPDATE equipments SET is_active = 0, updated_at = ?, updated_by = ? WHERE rg = ?", (now, user["full_name"], decoded))
    conn.execute(
        "INSERT INTO exit_history (equipment_rg, cdd, logomarca, modelo, etiqueta, exit_date, responsible, reason, observations, recorded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (decoded, eq["cdd"], eq["logomarca"], eq["modelo"], eq["etiqueta"], payload.get("exit_date", now[:10]), payload.get("responsible", user["full_name"]), payload.get("reason", ""), payload.get("observations", ""), user["full_name"], now),
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("exits", "create", decoded, user["full_name"])
    return {"ok": True}


@app.post("/api/exits/{eid}/restore")
async def restore_exit(eid: int, user: Dict[str, Any] = Depends(require_perm("record_exit"))):
    conn = get_connection()
    row = conn.execute("SELECT equipment_rg FROM exit_history WHERE id = ?", (eid,)).fetchone()
    if row:
        now = datetime.now(timezone.utc).isoformat()
        conn.execute("UPDATE equipments SET is_active = 1, updated_at = ?, updated_by = ? WHERE rg = ?", (now, user["full_name"], row["equipment_rg"]))
        conn.execute("DELETE FROM exit_history WHERE id = ?", (eid,))
        conn.commit()
    conn.close()
    await ws_manager.broadcast("exits", "restore", eid, user["full_name"])
    return {"ok": True}


@app.get("/api/catalogs")
def get_catalogs(_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_connection()
    sync_equipment_catalogs(conn)
    conn.commit()
    raw_rows = [dict(r) for r in conn.execute("SELECT * FROM catalogs WHERE is_active = 1 ORDER BY catalog_type, sort_order, name").fetchall()]
    conn.close()
    seen: Set[str] = set()
    rows = []
    for c in raw_rows:
        key = f"{c['catalog_type']}:{str(c['name'] or '').strip().lower()}"
        if key in seen:
            continue
        seen.add(key)
        rows.append(c)
    return {"catalogs": rows}


@app.post("/api/catalogs", status_code=201)
async def upsert_catalog(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("manage_settings"))):
    conn = get_connection()
    cur = conn.execute(
        "INSERT INTO catalogs (catalog_type, name, color, metadata_json, sort_order, is_active) VALUES (?, ?, ?, ?, 99, 1) ON CONFLICT(catalog_type, name) DO UPDATE SET color = excluded.color, metadata_json = excluded.metadata_json, is_active = 1",
        (payload["catalog_type"], str(payload["name"]).strip(), payload.get("color", "#475569"), json.dumps(payload.get("metadata") or {})),
    )
    conn.commit()
    cid = cur.lastrowid
    conn.close()
    await ws_manager.broadcast("catalogs", "upsert", payload["name"], user["full_name"])
    return {"id": cid}


@app.put("/api/catalogs/{cid}")
async def update_catalog(cid: int, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("manage_settings"))):
    conn = get_connection()
    existing = conn.execute("SELECT id FROM catalogs WHERE id = ?", (cid,)).fetchone()
    if not existing:
        conn.close()
        raise HTTPException(status_code=404, detail="Item de catálogo não encontrado.")
    conn.execute(
        "UPDATE catalogs SET name = COALESCE(?, name), color = COALESCE(?, color), metadata_json = COALESCE(?, metadata_json) WHERE id = ?",
        (str(payload["name"]).strip() if payload.get("name") else None, payload.get("color"), json.dumps(payload["metadata"]) if "metadata" in payload else None, cid),
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("catalogs", "update", cid, user["full_name"])
    return {"ok": True}


@app.delete("/api/catalogs/{cid}")
async def delete_catalog(cid: int, user: Dict[str, Any] = Depends(require_perm("manage_settings"))):
    conn = get_connection()
    conn.execute("UPDATE catalogs SET is_active = 0 WHERE id = ?", (cid,))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("catalogs", "delete", cid, user["full_name"])
    return {"ok": True}


@app.get("/api/settings")
def get_settings(_user: Dict[str, Any] = Depends(get_current_user)):
    conn = get_connection()
    rows = conn.execute("SELECT key, value_json FROM app_settings").fetchall()
    conn.close()
    return {"settings": {r["key"]: json.loads(r["value_json"]) for r in rows}}


@app.put("/api/settings/{key}")
async def put_setting(key: str, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("manage_settings"))):
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    conn.execute(
        "INSERT INTO app_settings VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        (key, json.dumps(payload), now),
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("settings", "update", key, user["full_name"])
    return {"ok": True}


@app.get("/api/users")
def list_users(_user: Dict[str, Any] = Depends(require_any_perm(["manage_users", "reset_user_passwords"]))):
    conn = get_connection()
    rows = conn.execute("SELECT id, username, full_name, role, permissions_json, is_active FROM users ORDER BY id").fetchall()
    conn.close()
    return {
        "users": [
            {
                "id": r["id"],
                "username": r["username"],
                "full_name": r["full_name"],
                "role": r["role"],
                "is_active": bool(r["is_active"]),
                "permissions": resolve_permissions(r["role"], r["permissions_json"]),
            }
            for r in rows
        ],
        "allPermissions": ALL_PERMISSIONS,
        "roleDefaults": ROLE_DEFAULT_PERMISSIONS,
    }


@app.post("/api/users", status_code=201)
async def create_user(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("manage_users"))):
    uname = str(payload.get("username", "")).strip()
    fname = str(payload.get("full_name", "")).strip()
    pw = str(payload.get("password", ""))
    role = payload.get("role", "OPERADOR")
    if not uname or not fname or len(pw) < 4:
        raise HTTPException(status_code=400, detail="Informe usuário, nome completo e senha com ao menos 4 caracteres.")
    if not isinstance(role, str) or role not in ROLE_DEFAULT_PERMISSIONS:
        raise HTTPException(status_code=400, detail="Perfil de usuário inválido.")
    if role == "ADMINISTRADOR" and user["role"] != "ADMINISTRADOR":
        raise HTTPException(status_code=403, detail="Somente um Administrador pode criar outro Administrador.")
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    exists = conn.execute("SELECT id FROM users WHERE LOWER(username) = LOWER(?)", (uname,)).fetchone()
    if exists:
        conn.close()
        raise HTTPException(status_code=409, detail="Nome de usuário já cadastrado.")
    requested_perms = payload.get("permissions")
    perms = [] if role == "AUDITOR" else (
        [permission for permission in requested_perms if permission in ALL_PERMISSIONS]
        if isinstance(requested_perms, list)
        else None
    )
    perms_json = json.dumps(perms) if perms is not None else None
    cur = conn.execute(
        "INSERT INTO users (username, full_name, password_hash, role, permissions_json, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)",
        (uname, fname, hash_password(pw), role, perms_json, now, now),
    )
    conn.commit()
    uid = cur.lastrowid
    conn.close()
    await ws_manager.broadcast("users", "create", uid, user["full_name"])
    return {"id": uid}


@app.put("/api/users/{uid}/password")
async def update_user_password(
    uid: int,
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["manage_users", "reset_user_passwords"])),
):
    new_pw = payload.get("password")
    if not isinstance(new_pw, str) or len(new_pw) < 4 or len(new_pw) > 128:
        raise HTTPException(status_code=400, detail="A nova senha deve ter entre 4 e 128 caracteres.")
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    target = conn.execute("SELECT id, role FROM users WHERE id = ?", (uid,)).fetchone()
    if not target:
        conn.close()
        raise HTTPException(status_code=404, detail="Usuário não encontrado.")
    if target["role"] == "ADMINISTRADOR" and user["role"] != "ADMINISTRADOR":
        conn.close()
        raise HTTPException(status_code=403, detail="Apenas Administradores podem alterar a senha de um Administrador.")
    conn.execute("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?", (hash_password(new_pw), now, uid))
    conn.execute("DELETE FROM sessions WHERE user_id = ? AND token != ?", (uid, user.get("token", "")))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("users", "update", uid, user["full_name"])
    return {"ok": True}


@app.put("/api/users/{uid}")
async def update_user(uid: int, payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_perm("manage_users"))):
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    target = conn.execute("SELECT id, role FROM users WHERE id = ?", (uid,)).fetchone()
    if not target:
        conn.close()
        raise HTTPException(status_code=404, detail="Usuário não encontrado.")
    if target["role"] == "ADMINISTRADOR" and user["role"] != "ADMINISTRADOR":
        conn.close()
        raise HTTPException(status_code=403, detail="Apenas Administradores podem alterar contas de Administradores.")
    if payload.get("role") == "ADMINISTRADOR" and user["role"] != "ADMINISTRADOR":
        conn.close()
        raise HTTPException(status_code=403, detail="Apenas Administradores podem atribuir o perfil Administrador.")
    if uid == user["id"] and payload.get("is_active") is False:
        conn.close()
        raise HTTPException(status_code=400, detail="Você não pode bloquear o próprio usuário logado.")
    sets = ["updated_at = ?"]
    params: List[Any] = [now]
    if isinstance(payload.get("full_name"), str) and payload["full_name"].strip():
        sets.append("full_name = ?")
        params.append(payload["full_name"].strip())
    requested_role = payload.get("role")
    if requested_role:
        if not isinstance(requested_role, str) or requested_role not in ROLE_DEFAULT_PERMISSIONS:
            conn.close()
            raise HTTPException(status_code=400, detail="Perfil de usuário inválido.")
        sets.append("role = ?")
        params.append(requested_role)
    if requested_role == "AUDITOR":
        sets.append("permissions_json = ?")
        params.append(json.dumps([]))
    elif "permissions" in payload:
        perms = payload["permissions"]
        safe_perms = [permission for permission in perms if permission in ALL_PERMISSIONS] if isinstance(perms, list) else None
        sets.append("permissions_json = ?")
        params.append(json.dumps(safe_perms) if safe_perms is not None else None)
    if "is_active" in payload:
        sets.append("is_active = ?")
        params.append(1 if payload["is_active"] else 0)
    pw = payload.get("password")
    if isinstance(pw, str) and 4 <= len(pw) <= 128:
        sets.append("password_hash = ?")
        params.append(hash_password(pw))
    params.append(uid)
    conn.execute(f"UPDATE users SET {', '.join(sets)} WHERE id = ?", tuple(params))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("users", "update", uid, user["full_name"])
    return {"ok": True}


def _get_https_config() -> Dict[str, Any]:
    conn = get_connection()
    row = conn.execute("SELECT value_json FROM app_settings WHERE key = 'https_config'").fetchone()
    conn.close()
    if row:
        try:
            parsed = json.loads(row["value_json"])
            p = int(parsed.get("port", 3443))
            return {"enabled": parsed.get("enabled", True) is not False, "port": p if 1024 <= p <= 65535 else 3443}
        except Exception:
            pass
    return {"enabled": True, "port": 3443}


def _get_current_version() -> str:
    if getattr(sys, "frozen", False):
        return APP_VERSION
    conn = get_connection()
    row = conn.execute("SELECT value_json FROM app_settings WHERE key = 'current_version'").fetchone()
    conn.close()
    if row:
        try:
            v = json.loads(row["value_json"])
            if isinstance(v, str) and v.strip():
                return v.strip()
        except Exception:
            pass
    return APP_VERSION


def _make_qr_data_url(url: str) -> str:
    img = qrcode.make(url)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


@app.get("/api/system/network-info")
def network_info(user: Dict[str, Any] = Depends(get_current_user)):
    configured_port = _get_configured_port()
    https_cfg = _get_https_config()
    cert_status = ensure_local_https_certificate(False)
    lan_ips = []
    for item in get_lan_ipv4_addresses():
        ip = item["ip"]
        lan_ips.append({
            "interface": item["interface"],
            "ip": ip,
            "url": f"http://{ip}:{PORT}",
            "configuredUrl": f"http://{ip}:{configured_port}",
            "httpsUrl": f"https://{ip}:{https_cfg['port']}",
        })
    primary = lan_ips[0]["url"] if lan_ips else f"http://localhost:{PORT}"
    configured_primary = lan_ips[0]["configuredUrl"] if lan_ips else f"http://localhost:{configured_port}"
    https_primary = lan_ips[0]["httpsUrl"] if lan_ips else f"https://localhost:{https_cfg['port']}"
    return {
        "port": PORT,
        "configuredPort": configured_port,
        "availablePorts": AVAILABLE_PORTS,
        "primaryUrl": primary,
        "configuredPrimaryUrl": configured_primary,
        "qrDataUrl": _make_qr_data_url(primary),
        "httpsEnabled": https_cfg["enabled"],
        "httpsPort": https_cfg["port"],
        "httpsActive": bool(https_cfg["enabled"] and cert_status.get("exists")),
        "httpsPrimaryUrl": https_primary,
        "httpsQrDataUrl": _make_qr_data_url(https_primary),
        "certificate": {
            "exists": cert_status.get("exists", False),
            "fingerprint": cert_status.get("fingerprint", ""),
            "expiresAt": cert_status.get("expiresAt", ""),
            "sans": cert_status.get("sans", []),
        },
        "currentVersion": _get_current_version(),
        "lanIps": lan_ips,
        "paths": get_tec_paths() if user["role"] == "ADMINISTRADOR" else None,
    }


@app.get("/api/system/certificate")
def download_certificate():
    status = ensure_local_https_certificate(False)
    cert_path = Path(status["certPath"])
    if not cert_path.exists():
        raise HTTPException(status_code=404, detail="Certificado HTTPS local não encontrado.")
    return FileResponse(str(cert_path), media_type="application/x-x509-ca-cert", filename="tec_local_certificado.crt")


@app.post("/api/system/certificate/regenerate")
def regenerate_certificate(user: Dict[str, Any] = Depends(require_admin)):
    status = ensure_local_https_certificate(True)
    conn = get_connection()
    record_audit_log(conn, "SISTEMA", "CERTIFICADO_HTTPS", "Certificado HTTPS local regenerado com IPs atualizados", user["full_name"], details=status.get("sans"), user_id=user["id"])
    conn.commit()
    conn.close()
    return {"ok": True, "certificate": status}


@app.put("/api/system/https-config")
def update_https_config(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_admin)):
    enabled = payload.get("enabled", True) is not False
    port_num = int(payload.get("port", 3443))
    if port_num < 1024 or port_num > 65535 or port_num == PORT:
        raise HTTPException(status_code=400, detail=f"Informe uma porta HTTPS válida entre 1024 e 65535 (diferente da porta HTTP {PORT}).")
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    conn.execute(
        "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('https_config', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        (json.dumps({"enabled": enabled, "port": port_num}), now),
    )
    record_audit_log(conn, "SISTEMA", "CONFIG_HTTPS", f"Configuração HTTPS local atualizada ({'Ativo na porta ' + str(port_num) if enabled else 'Desativado'})", user["full_name"], user_id=user["id"])
    conn.commit()
    conn.close()
    return {"ok": True, "enabled": enabled, "port": port_num, "requiresRestart": True}


@app.put("/api/system/port")
def update_port(payload: Dict[str, Any], _user: Dict[str, Any] = Depends(require_perm("manage_settings"))):
    try:
        port_num = int(payload.get("port", 3000))
    except Exception:
        raise HTTPException(status_code=400, detail="Porta inválida.")
    if port_num < 1024 or port_num > 65535:
        raise HTTPException(status_code=400, detail="Informe uma porta entre 1024 e 65535.")
    paths = ensure_tec_directories()
    cfg_file = Path(paths["configuracoes"]) / "server_config.json"
    cfg_file.write_text(
        json.dumps({"port": port_num, "availablePorts": AVAILABLE_PORTS, "updatedAt": datetime.now(timezone.utc).isoformat()}, indent=2),
        encoding="utf-8",
    )
    return {"ok": True, "configuredPort": port_num}


@app.put("/api/system/paths")
def update_paths(payload: Dict[str, Any], _user: Dict[str, Any] = Depends(require_admin)):
    root = str(payload.get("root", "")).strip()
    if not root:
        raise HTTPException(status_code=400, detail="Caminho inválido.")
    if os.environ.get("TEC_DATA_DIR", "").strip() and Path(root).resolve() != Path(get_tec_paths()["root"]).resolve():
        raise HTTPException(
            status_code=400,
            detail="A pasta de dados está definida pela variável TEC_DATA_DIR e não pode ser alterada por esta tela.",
        )
    try:
        paths = copy_tec_data_directory(root)
        save_configured_root(paths["root"])
    except (OSError, ValueError, sqlite3.Error) as exc:
        raise HTTPException(status_code=400, detail=f"Não foi possível copiar os dados para a nova pasta: {exc}") from exc
    return {"ok": True, "paths": paths}


# Free External Internet Access (Cloudflare Tunnel)
_tunnel_lock = threading.Lock()
_tunnel_proc: Optional[subprocess.Popen] = None
_tunnel_url: Optional[str] = None
_tunnel_starting: bool = False
_tunnel_installing: bool = False
_tunnel_error: Optional[str] = None
_tunnel_started_at: Optional[str] = None
_tunnel_mode: str = "quick"


def _get_remote_tunnel_config() -> Dict[str, Any]:
    try:
        conn = get_connection()
        row = conn.execute("SELECT value_json FROM app_settings WHERE key = 'remote_tunnel_config'").fetchone()
        conn.close()
        if row and row["value_json"]:
            parsed = json.loads(row["value_json"])
            return {
                "autoStart": bool(parsed.get("autoStart", False)),
                "tunnelToken": str(parsed.get("tunnelToken") or "").strip(),
                "customFixedUrl": str(parsed.get("customFixedUrl") or "").strip(),
            }
    except Exception:
        pass
    return {"autoStart": False, "tunnelToken": "", "customFixedUrl": ""}


def _save_remote_tunnel_config(patch: Dict[str, Any]) -> Dict[str, Any]:
    prev = _get_remote_tunnel_config()
    merged = {
        "autoStart": bool(patch["autoStart"]) if "autoStart" in patch and patch["autoStart"] is not None else prev["autoStart"],
        "tunnelToken": str(patch["tunnelToken"]).strip() if "tunnelToken" in patch and patch["tunnelToken"] is not None else prev["tunnelToken"],
        "customFixedUrl": str(patch["customFixedUrl"]).strip() if "customFixedUrl" in patch and patch["customFixedUrl"] is not None else prev["customFixedUrl"],
    }
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    conn.execute(
        "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('remote_tunnel_config', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        (json.dumps(merged), now),
    )
    conn.commit()
    conn.close()
    return merged


def _find_cloudflared_binary() -> Optional[str]:
    paths = ensure_tec_directories()
    exe_name = "cloudflared.exe" if os.name == "nt" else "cloudflared"
    candidates = [
        Path(paths["root"]) / "tools" / exe_name,
        get_app_base_dir() / exe_name,
    ]
    if os.name == "nt":
        candidates.extend([
            Path("C:/Program Files/cloudflared/cloudflared.exe"),
            Path("C:/Program Files (x86)/cloudflared/cloudflared.exe"),
        ])
    else:
        candidates.extend([Path("/usr/local/bin/cloudflared"), Path("/usr/bin/cloudflared")])
    for cand in candidates:
        if cand.exists():
            return str(cand)
    found = shutil.which("cloudflared")
    return found


def _install_cloudflared_binary() -> str:
    global _tunnel_installing, _tunnel_error
    existing = _find_cloudflared_binary()
    if existing:
        return existing
    if _tunnel_installing:
        raise RuntimeError("Download do cloudflared já está em andamento.")
    _tunnel_installing = True
    _tunnel_error = None
    try:
        paths = ensure_tec_directories()
        tools_dir = Path(paths["root"]) / "tools"
        tools_dir.mkdir(parents=True, exist_ok=True)
        machine = platform.machine().lower()
        if os.name == "nt":
            url = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-386.exe" if "86" in machine and "64" not in machine else "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
            exe_name = "cloudflared.exe"
        elif sys.platform == "darwin":
            raise RuntimeError("No macOS, instale via: brew install cloudflared")
        else:
            url = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64" if ("arm" in machine or "aarch64" in machine) else "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64"
            exe_name = "cloudflared"
        target = tools_dir / exe_name
        tmp = tools_dir / f"{exe_name}.download"
        req = urllib.request.Request(url, headers={"User-Agent": "EstoqueTec/2.6"})
        with urllib.request.urlopen(req, timeout=120) as resp, open(tmp, "wb") as out_f:
            shutil.copyfileobj(resp, out_f)
        if tmp.stat().st_size < 1024 * 1024:
            tmp.unlink(missing_ok=True)
            raise RuntimeError("Arquivo cloudflared baixado está incompleto.")
        if target.exists():
            target.unlink()
        tmp.replace(target)
        if os.name != "nt":
            os.chmod(target, 0o755)
        return str(target)
    except Exception as err:
        _tunnel_error = str(err)
        raise
    finally:
        _tunnel_installing = False


def _stop_remote_tunnel() -> None:
    global _tunnel_proc, _tunnel_url, _tunnel_started_at, _tunnel_starting
    with _tunnel_lock:
        if _tunnel_proc is not None:
            try:
                _tunnel_proc.terminate()
                _tunnel_proc.wait(timeout=3)
            except Exception:
                try:
                    _tunnel_proc.kill()
                except Exception:
                    pass
            _tunnel_proc = None
        _tunnel_url = None
        _tunnel_started_at = None
        _tunnel_starting = False


def _start_remote_tunnel(local_port: int) -> Dict[str, Any]:
    global _tunnel_proc, _tunnel_url, _tunnel_starting, _tunnel_error, _tunnel_started_at, _tunnel_mode
    if _tunnel_proc is not None and _tunnel_proc.poll() is None and _tunnel_url:
        return _get_remote_tunnel_status()
    _stop_remote_tunnel()
    _tunnel_starting = True
    _tunnel_error = None
    try:
        bin_path = _find_cloudflared_binary() or _install_cloudflared_binary()
        cfg = _get_remote_tunnel_config()
        token = cfg["tunnelToken"]
        _tunnel_mode = "token" if token else "quick"
        cmd = [bin_path, "tunnel", "--no-autoupdate", "--protocol", "http2", "run", "--token", token] if token else [bin_path, "tunnel", "--no-autoupdate", "--protocol", "http2", "--url", f"http://127.0.0.1:{local_port}"]
        kwargs: Dict[str, Any] = {
            "stdin": subprocess.DEVNULL,
            "stdout": subprocess.PIPE,
            "stderr": subprocess.STDOUT,
            "text": True,
            "encoding": "utf-8",
            "errors": "ignore",
        }
        if os.name == "nt":
            kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        proc = subprocess.Popen(cmd, **kwargs)
        _tunnel_proc = proc

        if token:
            _tunnel_url = cfg["customFixedUrl"] or "https://tunnel-cloudflare-ativo"
            _tunnel_started_at = datetime.now(timezone.utc).isoformat()
            return _get_remote_tunnel_status()

        found_url: Optional[str] = None
        tail_lines: List[str] = []
        url_event = threading.Event()

        def _reader() -> None:
            nonlocal found_url
            if proc.stdout is None:
                return
            for line in proc.stdout:
                tail_lines.append(line.strip())
                if len(tail_lines) > 30:
                    tail_lines.pop(0)
                m = re.search(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com", line)
                if m and found_url is None:
                    found_url = m.group(0)
                    url_event.set()

        t = threading.Thread(target=_reader, daemon=True)
        t.start()
        url_event.wait(timeout=25.0)
        if not found_url:
            _stop_remote_tunnel()
            raise RuntimeError("Tempo limite ao obter endereço público do Cloudflare Tunnel. Verifique sua internet.")
        _tunnel_url = found_url
        _tunnel_started_at = datetime.now(timezone.utc).isoformat()
        return _get_remote_tunnel_status()
    except Exception as err:
        _tunnel_error = str(err)
        _stop_remote_tunnel()
        raise
    finally:
        _tunnel_starting = False


def _get_remote_tunnel_status() -> Dict[str, Any]:
    cfg = _get_remote_tunnel_config()
    bin_path = _find_cloudflared_binary()
    running = _tunnel_proc is not None and _tunnel_proc.poll() is None
    eff_url = (_tunnel_url or (cfg["customFixedUrl"] if cfg["tunnelToken"] else None)) if running else None
    qr_url = _make_qr_data_url(eff_url) if eff_url and eff_url.startswith("http") else None
    return {
        "running": running,
        "starting": _tunnel_starting,
        "installing": _tunnel_installing,
        "installed": bool(bin_path),
        "binaryPath": bin_path,
        "publicUrl": eff_url,
        "qrDataUrl": qr_url,
        "mode": _tunnel_mode,
        "autoStart": cfg["autoStart"],
        "hasToken": bool(cfg["tunnelToken"]),
        "customFixedUrl": cfg["customFixedUrl"],
        "lastError": _tunnel_error,
        "startedAt": _tunnel_started_at,
    }


@app.get("/api/system/remote-tunnel")
def get_remote_tunnel_route(_user: Dict[str, Any] = Depends(require_perm("manage_settings"))):
    return _get_remote_tunnel_status()


@app.post("/api/system/remote-tunnel/install")
def install_remote_tunnel_route(_user: Dict[str, Any] = Depends(require_perm("manage_settings"))):
    try:
        _install_cloudflared_binary()
        return _get_remote_tunnel_status()
    except Exception as err:
        raise HTTPException(status_code=500, detail=str(err))


@app.post("/api/system/remote-tunnel/start")
def start_remote_tunnel_route(payload: Optional[Dict[str, Any]] = None, user: Dict[str, Any] = Depends(require_perm("manage_settings"))):
    try:
        body = payload or {}
        if any(k in body for k in ("autoStart", "tunnelToken", "customFixedUrl")):
            _save_remote_tunnel_config(body)
        status = _start_remote_tunnel(PORT)
        conn = get_connection()
        record_audit_log(conn, "SISTEMA", "ACESSO_EXTERNO_INICIADO", f"Acesso externo ativado ({status.get('publicUrl') or 'Túnel Cloudflare'})", user["full_name"], user_id=user["id"])
        conn.commit()
        conn.close()
        return status
    except Exception as err:
        raise HTTPException(status_code=500, detail=str(err))


@app.post("/api/system/remote-tunnel/stop")
def stop_remote_tunnel_route(payload: Optional[Dict[str, Any]] = None, user: Dict[str, Any] = Depends(require_perm("manage_settings"))):
    body = payload or {}
    if body.get("disableAutoStart"):
        _save_remote_tunnel_config({"autoStart": False})
    _stop_remote_tunnel()
    conn = get_connection()
    record_audit_log(conn, "SISTEMA", "ACESSO_EXTERNO_PARADO", "Acesso externo encerrado pelo administrador", user["full_name"], user_id=user["id"])
    conn.commit()
    conn.close()
    return _get_remote_tunnel_status()


@app.put("/api/system/remote-tunnel/config")
def save_remote_tunnel_config_route(payload: Dict[str, Any], _user: Dict[str, Any] = Depends(require_perm("manage_settings"))):
    _save_remote_tunnel_config(payload or {})
    return _get_remote_tunnel_status()


@app.get("/api/system/updates")
def list_system_updates(_user: Dict[str, Any] = Depends(require_admin)):
    conn = get_connection()
    rows = [dict(r) for r in conn.execute("SELECT * FROM system_updates ORDER BY id DESC LIMIT 50").fetchall()]
    conn.close()
    return {"currentVersion": _get_current_version(), "dataDirectory": get_tec_paths()["root"], "updates": rows}


@app.post("/api/system/update", status_code=201)
async def apply_system_update(file: UploadFile = File(...), user: Dict[str, Any] = Depends(require_admin)):
    raw = await file.read()
    fname = Path(file.filename or "update.zip").name
    ext = Path(fname).suffix.lower()
    if ext not in (".zip", ".exe"):
        raise HTTPException(status_code=400, detail="Formato inválido. Envie o arquivo .zip ou .exe.")
    if len(raw) < 1024:
        raise HTTPException(status_code=400, detail="Arquivo corrompido ou vazio.")
    pkg_version = ""
    if ext == ".zip":
        if not raw.startswith(b"PK"):
            raise HTTPException(status_code=400, detail="Assinatura ZIP inválida.")
        try:
            with zipfile.ZipFile(io.BytesIO(raw), "r") as zf:
                names = zf.namelist()
                if not names:
                    raise HTTPException(status_code=400, detail="Pacote ZIP vazio.")
                for mname in names:
                    norm_m = mname.replace("\\", "/").lstrip("/")
                    if norm_m.endswith(("manifest.json", "package.json")) and "/" not in norm_m.strip("/"):
                        try:
                            parsed = json.loads(zf.read(mname).decode("utf-8"))
                            if parsed.get("version"):
                                pkg_version = str(parsed["version"])
                                break
                        except Exception:
                            pass
        except HTTPException:
            raise
        except Exception as err:
            raise HTTPException(status_code=400, detail=f"Arquivo ZIP inválido ou corrompido: {err}")
    else:
        if not raw.startswith(b"MZ"):
            raise HTTPException(status_code=400, detail="Executável Windows (.exe) inválido.")
        if "setup" not in fname.lower():
            raise HTTPException(
                status_code=400,
                detail="Para confirmar a versão instalada, envie o pacote ControleEstoqueTEC-Windows-x64.zip ou o instalador Setup versionado da Release.",
            )

    conn = get_connection()
    backup_name = ""
    try:
        snap = create_sync_snapshot_backup(conn, user["full_name"], f"Backup automático pré-atualização ({fname})")
        backup_name = snap["filename"] if snap else ""
    except Exception as b_err:
        conn.close()
        raise HTTPException(status_code=500, detail=f"Falha ao criar backup de segurança pré-atualização: {b_err}")

    paths = ensure_tec_directories()
    now = datetime.now(timezone.utc).isoformat()
    stamp = now.replace(":", "-").replace(".", "-")[:19]
    stage_dir = Path(paths["updates"]) / f"stage_{stamp}"
    staged_app = stage_dir / "program_files"
    staged_app.mkdir(parents=True, exist_ok=True)
    pkg_path = stage_dir / fname
    pkg_path.write_bytes(raw)

    setup_exe_path: Optional[Path] = None

    def _extract_bundle_zip(zip_bytes: bytes) -> None:
        nonlocal setup_exe_path, pkg_version
        with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
            infolist = [m for m in zf.infolist() if not m.is_dir()]
            names = [m.filename.replace("\\", "/").lstrip("/") for m in infolist]
            # Prefer the portable package when the outer GitHub artifact contains both it and Setup.exe.
            nested_bundle = next((m for m in infolist if m.filename.lower().endswith("controleestoquetec-windows-x64.zip")), None)
            nested_setup = next((m for m in infolist if "setup" in Path(m.filename).name.lower() and m.filename.lower().endswith(".exe")), None)
            if nested_bundle is not None:
                _extract_bundle_zip(zf.read(nested_bundle.filename))
                return
            if nested_setup is not None:
                setup_target = staged_app / Path(nested_setup.filename).name
                setup_target.write_bytes(zf.read(nested_setup.filename))
                setup_exe_path = setup_target
                return

            first_segs = [n.split("/")[0] for n in names if "/" in n]
            common_prefix = (first_segs[0] + "/") if first_segs and all(s == first_segs[0] for s in first_segs) else ""

            for member in infolist:
                clean_name = member.filename.replace("\\", "/").lstrip("/")
                if common_prefix and clean_name.startswith(common_prefix):
                    clean_name = clean_name[len(common_prefix):]
                path_parts = [part.lower() for part in clean_name.split("/") if part]
                if (
                    not clean_name
                    or any(part in {"tec", "tec_dados", "node_modules"} for part in path_parts)
                    or Path(clean_name).suffix.lower() == ".db"
                    or Path(clean_name).name.lower() == ".env"
                ):
                    continue
                if clean_name == "manifest.json":
                    try:
                        parsed = json.loads(zf.read(member.filename).decode("utf-8"))
                        if parsed.get("version"):
                            pkg_version = str(parsed["version"])
                    except Exception:
                        pass
                # Achata dist/ControleEstoqueTEC.exe ou release_bundle/ControleEstoqueTEC.exe direto na raiz do staged_app
                if clean_name.lower().endswith("controleestoquetec.exe"):
                    target_exe = staged_app / "ControleEstoqueTEC.exe"
                    target_exe.write_bytes(zf.read(member.filename))
                    continue
                if clean_name.lower().endswith(".exe") and "setup" in Path(clean_name).name.lower():
                    setup_target = staged_app / Path(clean_name).name
                    setup_target.write_bytes(zf.read(member.filename))
                    setup_exe_path = setup_target
                    continue
                dest = resolve_safe_subpath(str(staged_app), clean_name)
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(zf.read(member.filename))

    try:
        if ext == ".zip":
            _extract_bundle_zip(raw)
        elif "setup" in fname.lower():
            setup_exe_path = staged_app / fname
            setup_exe_path.write_bytes(raw)
            version_match = re.search(r"setup[^0-9]*v?(\d+(?:\.\d+){1,3})", fname, re.IGNORECASE)
            if version_match:
                pkg_version = version_match.group(1)
        else:
            raise HTTPException(
                status_code=400,
                detail="Envie o pacote Windows ControleEstoqueTEC-Windows-x64.zip ou o instalador Setup versionado da Release.",
            )

        if setup_exe_path is not None:
            if not setup_exe_path.is_file() or setup_exe_path.read_bytes()[:2] != b"MZ":
                raise HTTPException(status_code=400, detail="O instalador do ZIP não é um executável Windows válido.")
            if not pkg_version:
                version_match = re.search(
                    r"setup[^0-9]*v?(\d+(?:\.\d+){1,3})",
                    setup_exe_path.name,
                    re.IGNORECASE,
                )
                if version_match:
                    pkg_version = version_match.group(1)
        else:
            bundled_exe = staged_app / "ControleEstoqueTEC.exe"
            if not bundled_exe.is_file() or bundled_exe.read_bytes()[:2] != b"MZ":
                raise HTTPException(
                    status_code=400,
                    detail="Este ZIP não contém o programa Windows atualizável. Baixe ControleEstoqueTEC-Windows-x64.zip em Releases; o ZIP de código-fonte do GitHub não instala o sistema.",
                )

        if not pkg_version:
            raise HTTPException(
                status_code=400,
                detail="Não foi possível identificar a versão deste pacote. Envie o ZIP da Release com manifest.json ou o Setup com versão no nome.",
            )

        app_dir = str(get_app_base_dir())
        swap_bat = stage_dir / "aplicar_atualizacao_e_reiniciar.bat"
        apply_script = stage_dir / "aplicar_arquivos_atualizacao.ps1"
        pid = os.getpid()
        update_log = str(Path(paths["logs"]) / "update_swap.log")
        apply_script.write_text(
            r"""param(
  [Parameter(Mandatory=$true)][string]$SourceDir,
  [Parameter(Mandatory=$true)][string]$DestinationDir,
  [Parameter(Mandatory=$true)][string]$LogPath
)
$ErrorActionPreference = 'Stop'
function Write-UpdateLog([string]$Message) {
  Add-Content -LiteralPath $LogPath -Value "[$(Get-Date -Format o)] $Message"
}
function Copy-UpdateFiles {
  $root = $SourceDir.TrimEnd('\')
  $files = @(Get-ChildItem -LiteralPath $root -File -Recurse | Where-Object {
    $relative = $_.FullName.Substring($root.Length).TrimStart('\')
    $parts = $relative -split '[\\/]'
    -not ($parts | Where-Object { $_ -in @('TEC', 'TEC_Dados', 'node_modules') }) -and
      $_.Extension -ine '.db' -and $_.Name -ine '.env'
  } | Sort-Object { if ($_.Name -ieq 'ControleEstoqueTEC.exe') { 1 } else { 0 } })
  foreach ($file in $files) {
    $relative = $file.FullName.Substring($root.Length).TrimStart('\')
    $target = Join-Path $DestinationDir $relative
    $targetDir = Split-Path -Parent $target
    New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
    $temporary = "$target.update-tmp"
    Copy-Item -LiteralPath $file.FullName -Destination $temporary -Force
    if ((Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash -ne
        (Get-FileHash -LiteralPath $temporary -Algorithm SHA256).Hash) {
      throw "Falha na verificação do arquivo $relative."
    }
    Move-Item -LiteralPath $temporary -Destination $target -Force
    if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne
        (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash) {
      throw "Falha ao confirmar o arquivo instalado $relative."
    }
  }
  if (-not (Test-Path -LiteralPath (Join-Path $DestinationDir 'ControleEstoqueTEC.exe'))) {
    throw 'O executável não foi encontrado após a cópia.'
  }
}
try {
  Copy-UpdateFiles
  Write-UpdateLog 'Arquivos copiados e verificados.'
  exit 0
} catch {
  Write-UpdateLog "Falha ao copiar arquivos: $_"
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    try {
      $arguments = '-NoProfile -ExecutionPolicy Bypass -File "{0}" -SourceDir "{1}" -DestinationDir "{2}" -LogPath "{3}"' -f $PSCommandPath, $SourceDir, $DestinationDir, $LogPath
      $process = Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -PassThru -ArgumentList $arguments
      exit $process.ExitCode
    } catch {
      Write-UpdateLog "Elevação cancelada ou falhou: $_"
    }
  }
  exit 1
}
""",
            encoding="utf-8",
        )
        bat_header = (
            f'@echo off\r\n'
            f'cd /d "{stage_dir}"\r\n'
            f'set "UPDATE_LOG={update_log}"\r\n'
            f'echo [%DATE% %TIME%] Iniciando aplicacao da atualizacao >> "%UPDATE_LOG%"\r\n'
        )
        shortcut_cmd = (
            f'if exist "{app_dir}\\iniciar_servidor.bat" (\r\n'
            f'  powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut([Environment]::GetFolderPath(\'Desktop\') + \'\\ESTOQUE TEC. MOVIMENTACAO.lnk\'); $s.TargetPath = \'{app_dir}\\iniciar_servidor.bat\'; $s.WorkingDirectory = \'{app_dir}\'; if (Test-Path \'{app_dir}\\ControleEstoqueTEC.exe\') {{ $s.IconLocation = \'{app_dir}\\ControleEstoqueTEC.exe,0\' }}; $s.Save()" >nul 2>&1\r\n'
            f') else if exist "{app_dir}\\ControleEstoqueTEC.exe" (\r\n'
            f'  powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut([Environment]::GetFolderPath(\'Desktop\') + \'\\ESTOQUE TEC. MOVIMENTACAO.lnk\'); $s.TargetPath = \'{app_dir}\\ControleEstoqueTEC.exe\'; $s.WorkingDirectory = \'{app_dir}\'; $s.IconLocation = \'{app_dir}\\ControleEstoqueTEC.exe,0\'; $s.Save()" >nul 2>&1\r\n'
            f') else (\r\n'
            f'  powershell -NoProfile -Command "$q = [char]34; $ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut([Environment]::GetFolderPath(\'Desktop\') + \'\\ESTOQUE TEC. MOVIMENTACAO.lnk\'); $s.TargetPath = \'{sys.executable}\'; $s.Arguments = $q + \'{Path(__file__).resolve()}\' + $q; $s.WorkingDirectory = \'{app_dir}\'; $s.Save()" >nul 2>&1\r\n'
            f')\r\n'
        )
        restart_cmd = (
            f'if exist "{app_dir}\\iniciar_servidor_silencioso.vbs" (\r\n'
            f'  start "" wscript.exe "{app_dir}\\iniciar_servidor_silencioso.vbs"\r\n'
            f') else if exist "{app_dir}\\iniciar_servidor.bat" (\r\n'
            f'  start "" "{app_dir}\\iniciar_servidor.bat"\r\n'
            f') else if exist "{app_dir}\\ControleEstoqueTEC.exe" (\r\n'
            f'  start "" "{app_dir}\\ControleEstoqueTEC.exe"\r\n'
            f') else (\r\n'
            f'  start "" "{sys.executable}" "{Path(__file__).resolve()}"\r\n'
            f')\r\n'
        )
        if setup_exe_path and setup_exe_path.exists():
            bat_content = (
                bat_header +
                f'title ESTOQUE TEC - Atualizando Sistema\r\n'
                f'timeout /t 2 /nobreak >nul\r\n'
                f'taskkill /F /PID {pid} >> "%UPDATE_LOG%" 2>&1\r\n'
                f'taskkill /F /IM ControleEstoqueTEC.exe >> "%UPDATE_LOG%" 2>&1\r\n'
                f'timeout /t 2 /nobreak >nul\r\n'
                f'start /wait "" "{setup_exe_path}" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART >> "%UPDATE_LOG%" 2>&1\r\n'
                f'if errorlevel 1 goto update_failed\r\n'
                f'{shortcut_cmd}'
                f'{restart_cmd}'
                f'echo [%DATE% %TIME%] Atualizacao concluida >> "%UPDATE_LOG%"\r\n'
                f'exit /b 0\r\n'
                f':update_failed\r\n'
                f'echo [%DATE% %TIME%] Instalador falhou (errorlevel %ERRORLEVEL%). Nao reiniciando a versao antiga. >> "%UPDATE_LOG%"\r\n'
                f'exit /b 1\r\n'
            )
        else:
            bat_content = (
                bat_header +
                f'title ESTOQUE TEC - Aplicando Atualizacao Segura\r\n'
                f'timeout /t 2 /nobreak >nul\r\n'
                f'taskkill /F /PID {pid} >> "%UPDATE_LOG%" 2>&1\r\n'
                f'taskkill /F /IM ControleEstoqueTEC.exe >> "%UPDATE_LOG%" 2>&1\r\n'
                f'timeout /t 2 /nobreak >nul\r\n'
                f'powershell -NoProfile -ExecutionPolicy Bypass -File "{apply_script}" -SourceDir "{staged_app}" -DestinationDir "{app_dir}" -LogPath "%UPDATE_LOG%"\r\n'
                f'if errorlevel 1 goto update_failed\r\n'
                f'{shortcut_cmd}'
                f'{restart_cmd}'
                f'echo [%DATE% %TIME%] Atualizacao concluida >> "%UPDATE_LOG%"\r\n'
                f'exit /b 0\r\n'
                f':update_failed\r\n'
                f'echo [%DATE% %TIME%] Aplicacao falhou. Nao reiniciando a versao antiga. >> "%UPDATE_LOG%"\r\n'
                f'exit /b 1\r\n'
            )
        swap_bat.write_text(bat_content, encoding="utf-8")

        if os.name != "nt":
            for src_item in staged_app.rglob("*"):
                if src_item.is_dir():
                    continue
                rel_p = src_item.relative_to(staged_app)
                if any(part in ("TEC", "TEC_Dados", "node_modules") for part in rel_p.parts) or rel_p.name.endswith(".db") or rel_p.name == ".env":
                    continue
                dest_item = Path(app_dir) / rel_p
                dest_item.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src_item, dest_item)

        conn.execute(
            "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('current_version', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
            (json.dumps(pkg_version), now),
        )
        cur = conn.execute(
            "INSERT INTO system_updates (version, package_name, package_type, status, backup_filename, notes, applied_by, applied_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                pkg_version,
                fname,
                ext.lstrip(".").upper(),
                "APLICADA_REINICIANDO" if os.name == "nt" else "APLICADA",
                backup_name,
                f"Atualização aplicada automaticamente em {stage_dir}. Dados preservados em {paths['root']}.",
                user["full_name"],
                now,
            ),
        )
        audit_detail = (
            f'Atualização "{fname}" validada; substituição e reinício iniciados'
            if os.name == "nt"
            else f'Atualização "{fname}" validada e aplicada'
        )
        record_audit_log(conn, "SISTEMA", "ATUALIZACAO_SISTEMA", audit_detail, user["full_name"], entity_id=cur.lastrowid, user_id=user["id"])
        conn.commit()
        uid = cur.lastrowid
        conn.close()
        await ws_manager.broadcast("system", "update", pkg_version, user["full_name"])

        if os.name == "nt":
            def _run_swap() -> None:
                try:
                    os.startfile(str(swap_bat))
                    _write_system_log("INFO", "Script de atualização iniciado automaticamente", str(swap_bat))
                except Exception as exc:
                    _write_system_log("ERROR", "Falha ao iniciar o script de atualização", str(exc))
            threading.Timer(1.2, _run_swap).start()

        return {
            "ok": True,
            "updateId": uid,
            "version": pkg_version,
            "backupFilename": backup_name,
            "dataDirectoryPreserved": paths["root"],
            "stageDir": str(stage_dir),
            "swapScript": str(swap_bat),
            "autoRestarting": os.name == "nt",
            "message": "Backup de segurança criado e atualização iniciada automaticamente. Aguarde ~5 segundos enquanto o servidor reinicia." if os.name == "nt" else "Backup de segurança criado e atualização aplicada com sucesso.",
        }
    except HTTPException:
        conn.close()
        raise
    except Exception as err:
        try:
            conn.execute(
                "INSERT INTO system_updates (version, package_name, package_type, status, backup_filename, notes, applied_by, applied_at) VALUES (?, ?, ?, 'FALHOU_REVERTIDA', ?, ?, ?, ?)",
                (_get_current_version(), fname, ext.lstrip(".").upper(), backup_name, str(err), user["full_name"], now),
            )
            conn.commit()
            conn.close()
        except Exception:
            pass
        raise HTTPException(status_code=500, detail=f"Falha ao processar atualização (seus dados em {paths['root']} e backup {backup_name} estão intactos): {err}")


@app.post("/api/system/updates/{uid}/rollback")
async def rollback_system_update(uid: int, user: Dict[str, Any] = Depends(require_admin)):
    conn = get_connection()
    row = conn.execute("SELECT * FROM system_updates WHERE id = ?", (uid,)).fetchone()
    if not row or not row["backup_filename"]:
        conn.close()
        raise HTTPException(status_code=404, detail="Backup vinculado não encontrado.")
    paths = ensure_tec_directories()
    bpath = resolve_safe_subpath(paths["backups"], Path(row["backup_filename"]).name)
    if not bpath.exists():
        conn.close()
        raise HTTPException(status_code=404, detail="Arquivo de backup ausente no disco.")
    with zipfile.ZipFile(bpath, "r") as zf:
        get_db_path().write_bytes(zf.read("banco_de_dados/tec_estoque.db"))
        for member in zf.infolist():
            if not member.is_dir() and member.filename.split("/")[0] in ("fotografias", "documentos", "planilhas", "inventarios", "relatorios", "configuracoes", "oficina_anexos", "certs"):
                t = Path(paths["root"]) / member.filename
                t.parent.mkdir(parents=True, exist_ok=True)
                t.write_bytes(zf.read(member.filename))
    conn.execute("UPDATE system_updates SET status = 'REVERTIDA_MANUAL' WHERE id = ?", (uid,))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("backups", "restore", row["backup_filename"], user["full_name"])
    return {"ok": True, "restoredBackup": row["backup_filename"]}


def require_audit_access(user: Dict[str, Any] = Depends(get_current_user)):
    if user["role"] not in ("AUDITOR", "SUPERVISOR", "ADMINISTRADOR") and "view_audit" not in user["permissions"]:
        raise HTTPException(status_code=403, detail="Permissão insuficiente para acessar Auditoria Campo.")
    return user


@app.get("/api/audit/config")
def get_audit_settings(user: Dict[str, Any] = Depends(require_audit_access)):
    return {"config": get_audit_config(), "directory": str(audit_directory())}


@app.put("/api/audit/config")
def put_audit_settings(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_audit_access)):
    if user["role"] not in ("ADMINISTRADOR", "SUPERVISOR"):
        raise HTTPException(status_code=403, detail="Somente Administrador ou Supervisor pode configurar a auditoria.")
    save_audit_config(payload)
    return {"ok": True}


@app.put("/api/audit/directory")
def put_audit_directory(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_audit_access)):
    if user["role"] not in ("ADMINISTRADOR", "SUPERVISOR"):
        raise HTTPException(status_code=403, detail="Somente Administrador ou Supervisor pode alterar a pasta da auditoria.")
    try:
        return {"directory": move_audit_directory(str(payload.get("directory", "")))}
    except (OSError, ValueError, sqlite3.Error) as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/audit/records")
def get_audit_records(from_date: str = Query("", alias="from"), to_date: str = Query("", alias="to"),
                      pdv: str = "", user: Dict[str, Any] = Depends(require_audit_access)):
    return {"records": list_audit_records({"from": from_date, "to": to_date, "pdv": pdv})}

@app.post("/api/audit/backup", status_code=201)
def post_audit_backup(user: Dict[str, Any] = Depends(require_audit_access)):
    if user["role"] not in ("ADMINISTRADOR", "SUPERVISOR"):
        raise HTTPException(status_code=403, detail="Somente Administrador ou Supervisor pode criar backups.")
    try:
        return {"filename": create_audit_backup(), "directory": str(audit_directory() / "backups")}
    except (OSError, sqlite3.Error) as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/api/audit/records", status_code=201)
def post_audit_record(payload: Dict[str, Any], user: Dict[str, Any] = Depends(require_audit_access)):
    try:
        return {"id": save_audit_record(payload, user["full_name"])}
    except (ValueError, OSError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/audit/attachments/{attachment_id}")
def get_audit_attachment(attachment_id: int, user: Dict[str, Any] = Depends(require_audit_access)):
    attachment = get_audit_attachment_path(attachment_id)
    if not attachment or not attachment[0].is_file():
        raise HTTPException(status_code=404, detail="Foto não encontrada.")
    return FileResponse(attachment[0], media_type=attachment[2], filename=attachment[1])


@app.get("/api/audit-logs")
def get_audit_logs(
    q: str = "",
    module: str = "",
    user: str = "",
    rg: str = "",
    limit: int = 200,
    _user: Dict[str, Any] = Depends(require_any_perm(["view_stock", "view_oficina"])),
):
    conn = get_connection()
    aud = [dict(r) for r in conn.execute("SELECT id, module, action, entity_rg as rg, entity_id, summary, details_json, user_name, created_at FROM audit_logs ORDER BY id DESC LIMIT 400").fetchall()]
    mov = [dict(r) for r in conn.execute("SELECT id, 'ESTOQUE' as module, action_type as action, equipment_rg as rg, '' as entity_id, summary, details_json, user_name, created_at FROM movement_logs ORDER BY id DESC LIMIT 300").fetchall()]
    conn.close()
    combined = sorted([*aud, *mov], key=lambda x: str(x.get("created_at") or ""), reverse=True)
    ql, mf, uf, rf = q.strip().lower(), module.strip().upper(), user.strip().lower(), rg.strip().lower()
    out = []
    for row in combined:
        if mf and mf != "TODOS" and str(row.get("module") or "").upper() != mf:
            continue
        if uf and uf not in str(row.get("user_name") or "").lower():
            continue
        if rf and rf not in str(row.get("rg") or "").lower():
            continue
        if ql and ql not in f"{row.get('module','')} {row.get('action','')} {row.get('rg','')} {row.get('summary','')} {row.get('user_name','')}".lower():
            continue
        out.append(row)
    return {"logs": out[: max(20, min(500, limit))], "total": len(out)}


@app.get("/api/alerts")
def get_operational_alerts(_user: Dict[str, Any] = Depends(require_any_perm(["view_stock", "view_oficina"]))):
    conn = get_connection()
    maint_days, low_part_thr = 7, 2
    cfg_row = conn.execute("SELECT value_json FROM app_settings WHERE key = 'alerts_config'").fetchone()
    if cfg_row:
        try:
            p = json.loads(cfg_row["value_json"])
            maint_days = int(p.get("maintenanceAlertDays", 7))
            low_part_thr = int(p.get("lowPartThreshold", 2))
        except Exception:
            pass
    today_iso = date.today().isoformat()
    overdue_os = []
    ord_row = conn.execute("SELECT value_json FROM oficina_state WHERE key = 'orders'").fetchone()
    if ord_row:
        try:
            for o in json.loads(ord_row["value_json"]):
                if not isinstance(o, dict):
                    continue
                if "CONCLU" in str(o.get("statusOS") or "").upper() or o.get("dataConclusao"):
                    continue
                prev = str(o.get("previsaoEntrega") or o.get("dataPrevisao") or "").strip()
                dav = str(o.get("dataAvaliacao") or "").strip()
                reason = ""
                if prev and len(prev) == 10 and prev < today_iso:
                    reason = f"Previsão vencida ({prev})"
                elif dav and len(dav) == 10:
                    try:
                        age = (date.today() - date.fromisoformat(dav)).days
                        if age > maint_days:
                            reason = f"Aberta há {age} dias"
                    except Exception:
                        pass
                if reason:
                    overdue_os.append({
                        "id": str(o.get("id") or ""),
                        "osOrcamento": str(o.get("osOrcamento") or ""),
                        "rg": str(o.get("rg") or ""),
                        "marca": str(o.get("marca") or ""),
                        "modelo": str(o.get("modelo") or ""),
                        "situacao": str(o.get("situacao") or ""),
                        "reason": reason,
                    })
        except Exception:
            pass
    low_parts = []
    for pr in conn.execute("SELECT name, metadata_json FROM catalogs WHERE catalog_type IN ('PECA', 'PECA_ESTOQUE') AND is_active = 1").fetchall():
        try:
            meta = json.loads(pr["metadata_json"] or "{}")
            qty = float(meta.get("quantidade", meta.get("qty")))
            mn = float(meta.get("minimo", low_part_thr))
            if qty <= mn:
                low_parts.append({"name": pr["name"], "quantity": qty, "reason": f"Saldo {qty:g} (mín. {mn:g})"})
        except Exception:
            pass
    prolonged_maint = []
    now_dt = datetime.now(timezone.utc)
    for eq in conn.execute("SELECT rg, cdd, logomarca, modelo, updated_at FROM equipments WHERE is_active = 1 AND (NORM_PT(condicao) LIKE '%manutencao%' OR NORM_PT(status) LIKE '%manutencao%')").fetchall():
        try:
            dt = datetime.fromisoformat(str(eq["updated_at"]).replace("Z", "+00:00"))
            days = (now_dt - dt).days
            if days >= maint_days:
                prolonged_maint.append({"rg": eq["rg"], "cdd": eq["cdd"], "logomarca": eq["logomarca"], "modelo": eq["modelo"], "days": days})
        except Exception:
            pass
    pending_rev = conn.execute("SELECT COUNT(*) FROM inventory_scans WHERE review_status = 'PARA_CONFERIR'").fetchone()[0]
    pending_diffs = conn.execute("SELECT COUNT(*) FROM import_diffs WHERE resolution = 'PENDENTE'").fetchone()[0]
    conn.close()
    return {
        "config": {"maintenanceAlertDays": maint_days, "lowPartThreshold": low_part_thr},
        "overdueOs": overdue_os,
        "lowParts": low_parts,
        "prolongedMaintenance": prolonged_maint,
        "pendingReviewScans": pending_rev,
        "pendingImportDiffs": pending_diffs,
        "totalAlerts": len(overdue_os) + len(low_parts) + len(prolonged_maint) + (1 if pending_rev > 0 else 0),
    }


@app.get("/api/global-search")
def global_search(q: str = "", _user: Dict[str, Any] = Depends(require_any_perm(["view_stock", "view_oficina"]))):
    nq = norm_pt_sql(q)
    if not nq:
        return {"equipments": [], "exits": [], "oficinaOrders": []}
    like = f"%{nq}%"
    conn = get_connection()
    eqs = [dict(r) for r in conn.execute("SELECT rg, cdd, logomarca, modelo, etiqueta, status, condicao, patrimonio FROM equipments WHERE is_active = 1 AND (NORM_PT(rg) LIKE ? OR NORM_PT(etiqueta) LIKE ? OR NORM_PT(modelo) LIKE ? OR NORM_PT(logomarca) LIKE ? OR NORM_PT(patrimonio) LIKE ? OR NORM_PT(os) LIKE ?) ORDER BY rg ASC LIMIT 20", (like,) * 6).fetchall()]
    exits = [dict(r) for r in conn.execute("SELECT id, equipment_rg as rg, cdd, logomarca, modelo, exit_date, responsible, reason FROM exit_history WHERE NORM_PT(equipment_rg) LIKE ? OR NORM_PT(modelo) LIKE ? OR NORM_PT(responsible) LIKE ? ORDER BY exit_date DESC LIMIT 10", (like, like, like)).fetchall()]
    oficina_orders = []
    ord_row = conn.execute("SELECT value_json FROM oficina_state WHERE key = 'orders'").fetchone()
    if ord_row:
        try:
            for o in json.loads(ord_row["value_json"]):
                if isinstance(o, dict):
                    hay = norm_pt_sql(f"{o.get('osOrcamento','')} {o.get('osReprocesso','')} {o.get('rg','')} {o.get('marca','')} {o.get('modelo','')} {o.get('cdd','')} {o.get('situacao','')} {o.get('resumoPecas','')}")
                    if nq in hay:
                        oficina_orders.append(o)
                        if len(oficina_orders) >= 20:
                            break
        except Exception:
            pass
    conn.close()
    return {"equipments": eqs, "exits": exits, "oficinaOrders": oficina_orders}


@app.get("/api/backups")
def list_backups(_user: Dict[str, Any] = Depends(require_perm("view_stock"))):
    conn = get_connection()
    rows = [dict(r) for r in conn.execute(
        "SELECT id, filename, size_bytes, backup_type, created_by, created_at, notes FROM backup_history ORDER BY created_at DESC"
    ).fetchall()]
    conn.close()
    return {"backups": rows}


@app.get("/api/backups/location")
def get_backup_location(_user: Dict[str, Any] = Depends(require_perm("manage_backups"))):
    try:
        return {"directory": get_backup_directory()}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.put("/api/backups/location")
def save_backup_location(payload: Dict[str, Any], _user: Dict[str, Any] = Depends(require_perm("manage_backups"))):
    try:
        directory = set_backup_directory(str(payload.get("directory") or ""))
        return {"ok": True, "directory": directory}
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/backups/create", status_code=201)
async def create_backup(payload: Dict[str, Any] = None, user: Dict[str, Any] = Depends(require_perm("manage_backups"))):
    conn = get_connection()
    try:
        result = create_full_backup(conn, "MANUAL", user["full_name"], str((payload or {}).get("notes", "")))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Falha ao criar backup completo: {exc}") from exc
    finally:
        conn.close()
    await ws_manager.broadcast("backups", "create", result["filename"], user["full_name"])
    return result


@app.get("/api/backups/{filename}/download")
def download_backup(filename: str, _user: Dict[str, Any] = Depends(require_perm("manage_backups"))):
    safe_name = Path(filename).name
    conn = get_connection()
    row = conn.execute(
        "SELECT filename, rel_path FROM backup_history WHERE filename = ? ORDER BY created_at DESC LIMIT 1",
        (safe_name,),
    ).fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="Backup não encontrado.")
    abs_path = Path(row["rel_path"])
    if not abs_path.is_absolute():
        abs_path = Path(get_tec_paths()["backups"]) / safe_name
    if not abs_path.exists():
        raise HTTPException(status_code=404, detail="Backup não encontrado.")
    return FileResponse(str(abs_path), media_type="application/zip", filename=abs_path.name)


@app.post("/api/backups/inspect")
async def inspect_backup(file: UploadFile = File(...), _user: Dict[str, Any] = Depends(require_perm("manage_backups"))):
    raw = await file.read()
    with zipfile.ZipFile(io.BytesIO(raw), "r") as zf:
        names = zf.namelist()
        if "banco_de_dados/tec_estoque.db" not in names:
            raise HTTPException(status_code=400, detail="Backup inválido.")
        manifest = json.loads(zf.read("manifest.json").decode("utf-8")) if "manifest.json" in names else {}
        return {"valid": True, "totalEntries": len(names), "manifest": manifest}


@app.post("/api/backups/restore")
async def restore_backup(file: UploadFile = File(...), user: Dict[str, Any] = Depends(require_perm("manage_backups"))):
    raw = await file.read()
    try:
        with zipfile.ZipFile(io.BytesIO(raw), "r") as zf:
            if "banco_de_dados/tec_estoque.db" not in zf.namelist():
                raise HTTPException(status_code=400, detail="Backup inválido: banco de dados ausente.")
    except zipfile.BadZipFile as exc:
        raise HTTPException(status_code=400, detail="Arquivo de backup ZIP inválido.") from exc

    safety_conn = get_connection()
    try:
        create_full_backup(
            safety_conn,
            "MANUAL",
            user["full_name"],
            f"Backup automático pré-restauração ({Path(file.filename or 'backup.zip').name})",
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Falha ao criar backup de segurança pré-restauração: {exc}") from exc
    finally:
        safety_conn.close()
    try:
        restore_full_backup(raw)
    except (OSError, ValueError, zipfile.BadZipFile) as exc:
        raise HTTPException(status_code=400, detail=f"Falha ao restaurar backup: {exc}") from exc
    await ws_manager.broadcast("backups", "restore", "full", user["full_name"])
    return {"ok": True}


# ==================== OFICINA (OS) & INTEGRACAO COM ESTOQUE ====================

def _sanitize_oficina_part(value: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._-]", "_", str(value or ""))
    return cleaned[:80]


def _resolve_oficina_file(rel_path: str) -> Path:
    base = Path(ensure_tec_directories()["oficina_anexos"]).resolve()
    target = (base / Path(rel_path).name).resolve()
    if target != base and base not in target.parents:
        raise HTTPException(status_code=400, detail="Caminho de anexo inválido.")
    return target


@app.get("/api/oficina/state")
def get_oficina_state(_user: Dict[str, Any] = Depends(require_any_perm(["view_oficina", "view_stock"]))):
    conn = get_connection()
    rows = conn.execute("SELECT key, value_json FROM oficina_state").fetchall()
    data_map = {r["key"]: r["value_json"] for r in rows}

    def safe_load(raw: Optional[str], fallback: Any) -> Any:
        if not raw:
            return fallback
        try:
            return json.loads(raw)
        except Exception:
            return fallback

    initialized = bool(safe_load(data_map.get("initialized"), False))
    updated_at = int(safe_load(data_map.get("updatedAt"), 0) or 0)
    orders = safe_load(data_map.get("orders"), [])
    parts = safe_load(data_map.get("parts"), [])
    config = safe_load(data_map.get("config"), None)

    if not initialized:
        paths = ensure_tec_directories()
        for candidate in (Path(paths["root"]) / "oficina-db.json", Path("data") / "oficina-db.json"):
            if candidate.exists():
                try:
                    raw_legacy = json.loads(candidate.read_text(encoding="utf-8"))
                    if isinstance(raw_legacy, dict):
                        initialized = bool(raw_legacy.get("initialized", True))
                        updated_at = int(raw_legacy.get("updatedAt") or int(datetime.now(timezone.utc).timestamp() * 1000))
                        orders = raw_legacy.get("orders") if isinstance(raw_legacy.get("orders"), list) else []
                        parts = raw_legacy.get("parts") if isinstance(raw_legacy.get("parts"), list) else []
                        config = raw_legacy.get("config") if isinstance(raw_legacy.get("config"), dict) else None
                        now = datetime.now(timezone.utc).isoformat()
                        for k, v in (
                            ("initialized", initialized),
                            ("updatedAt", updated_at),
                            ("orders", orders),
                            ("parts", parts),
                            ("config", config),
                        ):
                            conn.execute(
                                """
                                INSERT INTO oficina_state (key, value_json, updated_at) VALUES (?, ?, ?)
                                ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
                                """,
                                (k, json.dumps(v), now),
                            )
                        conn.commit()
                        break
                except Exception:
                    pass

    maint_rows = conn.execute(
        """
        SELECT rg, cdd, logomarca, modelo, etiqueta, status, condicao, os, data_estoque, tag_comment, updated_at
        FROM equipments
        WHERE is_active = 1
          AND (NORM_PT(condicao) LIKE '%manutencao%' OR NORM_PT(status) LIKE '%manutencao%')
        ORDER BY updated_at DESC, rg ASC
        """
    ).fetchall()
    cdds = [r[0] for r in conn.execute("SELECT DISTINCT TRIM(cdd) FROM equipments WHERE is_active = 1 AND TRIM(cdd) != ''").fetchall()]
    marcas = [r[0] for r in conn.execute("SELECT DISTINCT TRIM(logomarca) FROM equipments WHERE is_active = 1 AND TRIM(logomarca) != ''").fetchall()]
    modelos = [r[0] for r in conn.execute("SELECT DISTINCT TRIM(modelo) FROM equipments WHERE is_active = 1 AND TRIM(modelo) != ''").fetchall()]
    ensure_oficina_attachments_schema(conn)
    server_att_list: list = []
    try:
        server_att_list = [dict(r) for r in conn.execute("SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments ORDER BY uploaded_at DESC").fetchall()]
    except Exception:
        try:
            server_att_list = [
                {
                    "order_id": r["order_id"],
                    "slot": r["slot"],
                    "file_name": r["file_name"],
                    "mime_type": r["mime_type"],
                    "size_bytes": r["size_bytes"],
                    "uploaded_at": r["uploaded_at"],
                    "rg": "",
                    "uploaded_by": "Sistema",
                }
                for r in conn.execute("SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at FROM oficina_attachments ORDER BY uploaded_at DESC").fetchall()
            ]
        except Exception:
            server_att_list = []
    conn.close()

    return {
        "initialized": initialized,
        "updatedAt": updated_at,
        "orders": orders,
        "parts": parts,
        "config": config,
        "stockMaintenanceEquipments": [dict(r) for r in maint_rows],
        "stockCatalogHints": {"cdds": cdds, "marcas": marcas, "modelos": modelos},
        "serverAttachmentList": server_att_list,
    }


@app.put("/api/oficina/state")
async def save_oficina_state(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["create_os", "edit_os", "conclude_os", "reopen_os", "delete_os", "manage_parts", "edit_stock", "batch_edit"])),
):
    orders = payload.get("orders")
    parts = payload.get("parts")
    if not isinstance(orders, list) or not isinstance(parts, list):
        raise HTTPException(status_code=400, detail="Payload inválido para estado da Oficina.")
    now = datetime.now(timezone.utc).isoformat()
    next_updated_at = int(datetime.now(timezone.utc).timestamp() * 1000)
    conn = get_connection()
    for k, v in (
        ("initialized", True),
        ("updatedAt", next_updated_at),
        ("orders", orders),
        ("parts", parts),
        ("config", payload.get("config")),
    ):
        conn.execute(
            """
            INSERT INTO oficina_state (key, value_json, updated_at) VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
            """,
            (k, json.dumps(v), now),
        )
    record_audit_log(conn, "OFICINA", "OFICINA_STATE", f"Estado da Oficina salvo ({len(orders)} OS)", user["full_name"], user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast("oficina", "update", "state", user["full_name"])
    return {"ok": True, "updatedAt": next_updated_at}


@app.post("/api/oficina/sync-stock-condition")
async def sync_stock_condition_from_oficina(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_stock", "conclude_os", "manage_scrap"])),
):
    clean_rg = str(payload.get("rg") or "").strip()
    condicao = str(payload.get("condicao") or "").strip()
    status = str(payload.get("status") or "").strip()
    obs = str(payload.get("obs") or "").strip()
    if not clean_rg or not condicao:
        raise HTTPException(status_code=400, detail="Informe RG e nova condição para atualizar o Estoque.")
    conn = get_connection()
    eq = conn.execute("SELECT rg, condicao, status FROM equipments WHERE rg = ? AND is_active = 1", (clean_rg,)).fetchone()
    if not eq:
        conn.close()
        raise HTTPException(status_code=404, detail=f"Equipamento RG {clean_rg} não encontrado no estoque ativo.")
    now = datetime.now(timezone.utc).isoformat()
    next_status = status or eq["status"]
    conn.execute(
        "UPDATE equipments SET condicao = ?, status = ?, updated_at = ?, updated_by = ? WHERE rg = ?",
        (condicao, next_status, now, user["full_name"], clean_rg),
    )
    sync_equipment_catalogs(conn)
    conn.execute(
        """
        INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_name, created_at)
        VALUES (?, 'OFICINA_RETORNO', ?, ?, ?, ?)
        """,
        (
            clean_rg,
            f'Oficina atualizou condição para "{condicao}"' + (f" · {obs}" if obs else ""),
            json.dumps({"previousCondicao": eq["condicao"], "condicao": condicao, "previousStatus": eq["status"], "status": next_status}),
            user["full_name"],
            now,
        ),
    )
    record_audit_log(conn, "OFICINA", "SINCRONIZAR_ESTOQUE", f'Condição atualizada no Estoque para "{condicao}" via Oficina', user["full_name"], entity_rg=clean_rg, user_id=user["id"])
    conn.commit()
    conn.close()
    await ws_manager.broadcast("equipments", "update", clean_rg, user["full_name"])
    return {"ok": True, "rg": clean_rg, "condicao": condicao, "status": next_status}


@app.post("/api/oficina/order/update-os-number")
async def update_oficina_order_os_number(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os"])),
):
    clean_order_id = str(payload.get("orderId") or "").strip()
    clean_old_os = str(payload.get("oldOs") or "").strip()
    clean_new_os = str(payload.get("newOs") or "").strip()
    clean_rg = str(payload.get("rg") or "").strip()

    if not clean_order_id or not clean_new_os:
        raise HTTPException(status_code=400, detail="Informe orderId e o novo número de OS.")

    conn = get_connection()
    now = datetime.now(timezone.utc).isoformat()
    rows = conn.execute(
        "SELECT id, slot, file_name, rel_path, mime_type FROM oficina_attachments WHERE order_id = ?",
        (clean_order_id,),
    ).fetchall()

    renamed_count = 0
    rename_errors: List[str] = []
    safe_os = re.sub(r"[^a-zA-Z0-9_-]", "", clean_new_os) or "OS"
    for r in rows:
        moved_file = False
        try:
            ext = Path(r["file_name"]).suffix or ".jpg"
            new_file_name = f"{safe_os}_{r['slot']}{ext}"
            new_rel_path = f"{_sanitize_oficina_part(clean_order_id)}_{_sanitize_oficina_part(r['slot'])}_{new_file_name}"
            old_abs = _resolve_oficina_file(r["rel_path"])
            new_abs = _resolve_oficina_file(new_rel_path)
            moved_file = rename_file_without_overwrite(old_abs, new_abs)
            conn.execute(
                "UPDATE oficina_attachments SET file_name = ?, rel_path = ? WHERE id = ?",
                (new_file_name, new_rel_path, r["id"]),
            )
            renamed_count += 1
        except Exception as exc:
            if moved_file:
                try:
                    rename_file_without_overwrite(new_abs, old_abs)
                except OSError as rollback_error:
                    rename_errors.append(
                        f"{r['file_name']}: {exc}; também não foi possível restaurar o nome anterior: {rollback_error}"
                    )
                    continue
            rename_errors.append(f"{r['file_name']}: {exc}")

    if clean_rg:
        eq = conn.execute("SELECT id, rg, os FROM equipments WHERE rg = ? AND is_active = 1", (clean_rg,)).fetchone()
        if eq:
            conn.execute(
                "UPDATE equipments SET os = ?, updated_at = ?, updated_by = ? WHERE rg = ?",
                (clean_new_os, now, user["full_name"], clean_rg),
            )
            conn.execute(
                "INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_name, created_at) VALUES (?, 'OFICINA_NUMERO_OS', ?, ?, ?, ?)",
                (
                    clean_rg,
                    f'OS alterada de "{clean_old_os or "-"}" para "{clean_new_os}" na Oficina',
                    json.dumps({"previousOs": clean_old_os, "newOs": clean_new_os, "orderId": clean_order_id}),
                    user["full_name"],
                    now,
                ),
            )

    record_audit_log(
        conn,
        "OFICINA",
        "ALTERACAO_NUMERO_OS",
        f'Número da OS alterado de "{clean_old_os or "-"}" para "{clean_new_os}" ({renamed_count} anexo(s) renomeados; {len(rename_errors)} falha(s))',
        user["full_name"],
        entity_rg=clean_rg or None,
        entity_id=clean_order_id,
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    await ws_manager.broadcast("oficina", "update", clean_order_id, user["full_name"])
    return {
        "ok": not rename_errors,
        "orderId": clean_order_id,
        "newOs": clean_new_os,
        "renamedCount": renamed_count,
        "errors": rename_errors,
    }


@app.post("/api/oficina/sync-technician-parecer")
async def sync_technician_parecer(
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os"])),
):
    clean_rg = str(payload.get("rg") or "").strip()
    clean_order_id = str(payload.get("orderId") or "").strip()
    clean_parecer = str(payload.get("parecerTecnico") or "").strip()
    clean_situacao = str(payload.get("situacao") or "").strip()
    clean_obs = str(payload.get("observacoes") or "").strip()
    temp_final = str(payload.get("temperaturaFinal") or "").strip()

    conn = get_connection()
    now = datetime.now(timezone.utc).isoformat()

    if clean_rg:
        eq = conn.execute("SELECT id, rg, tag_comment FROM equipments WHERE rg = ? AND is_active = 1", (clean_rg,)).fetchone()
        if eq:
            comment = f"[Oficina: {clean_parecer or clean_situacao}]" + (f" {clean_obs}" if clean_obs else "")
            conn.execute(
                "UPDATE equipments SET tag_comment = ?, updated_at = ?, updated_by = ? WHERE rg = ?",
                (comment, now, user["full_name"], clean_rg),
            )
            conn.execute(
                "INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_name, created_at) VALUES (?, 'OFICINA_PARECER', ?, ?, ?, ?)",
                (
                    clean_rg,
                    f'Parecer Técnico da Oficina: {clean_parecer or "-"} ({clean_situacao or "-"})' + (f" · Obs: {clean_obs}" if clean_obs else ""),
                    json.dumps({"parecerTecnico": clean_parecer, "situacao": clean_situacao, "observacoes": clean_obs, "temperaturaFinal": temp_final, "orderId": clean_order_id}),
                    user["full_name"],
                    now,
                ),
            )

    record_audit_log(
        conn,
        "OFICINA",
        "PARECER_TECNICO",
        f'Parecer registrado por {user["full_name"]}: "{clean_parecer or "-"}" ({clean_situacao or "-"})' + (f" no RG {clean_rg}" if clean_rg else ""),
        user["full_name"],
        entity_rg=clean_rg or None,
        entity_id=clean_order_id,
        user_id=user["id"],
    )
    conn.commit()
    conn.close()
    if clean_rg:
        await ws_manager.broadcast("equipments", "update", clean_rg, user["full_name"])
    await ws_manager.broadcast("oficina", "update", clean_order_id, user["full_name"])
    return {"ok": True}


@app.get("/api/oficina/attachments/list")
def list_oficina_attachments(
    orderId: str = "",
    rg: str = "",
    _user: Dict[str, Any] = Depends(require_any_perm(["view_oficina", "view_stock"])),
):
    conn = get_connection()
    ensure_oficina_attachments_schema(conn)
    rows: list = []
    try:
        if orderId.strip():
            rows = [dict(r) for r in conn.execute("SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE order_id = ? ORDER BY uploaded_at DESC", (orderId.strip(),)).fetchall()]
        elif rg.strip():
            rows = [dict(r) for r in conn.execute("SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE rg = ? ORDER BY uploaded_at DESC", (rg.strip(),)).fetchall()]
        else:
            rows = [dict(r) for r in conn.execute("SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments ORDER BY uploaded_at DESC LIMIT 500").fetchall()]
    except Exception:
        try:
            if orderId.strip():
                raw_rows = conn.execute("SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at FROM oficina_attachments WHERE order_id = ? ORDER BY uploaded_at DESC", (orderId.strip(),)).fetchall()
            elif rg.strip():
                raw_rows = []
            else:
                raw_rows = conn.execute("SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at FROM oficina_attachments ORDER BY uploaded_at DESC LIMIT 500").fetchall()
            rows = [{**dict(r), "rg": "", "uploaded_by": "Sistema"} for r in raw_rows]
        except Exception:
            rows = []
    conn.close()
    return {"attachments": rows}


@app.get("/api/oficina/attachments/{order_id}/{slot}/raw")
def get_oficina_attachment_raw(
    order_id: str,
    slot: str,
    download: str = "0",
    _user: Dict[str, Any] = Depends(get_current_user),
):
    conn = get_connection()
    row = conn.execute(
        "SELECT order_id, slot, file_name, mime_type, rel_path FROM oficina_attachments WHERE order_id = ? AND slot = ?",
        (order_id.strip(), slot.strip()),
    ).fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="Anexo da oficina não encontrado.")
    abs_path = _resolve_oficina_file(row["rel_path"])
    if not abs_path.exists():
        raise HTTPException(status_code=404, detail="Arquivo físico do anexo não encontrado.")
    disp = "attachment" if download == "1" else "inline"
    return FileResponse(str(abs_path), media_type=row["mime_type"] or "application/octet-stream", headers={"Content-Disposition": f'{disp}; filename="{row["file_name"]}"'})


@app.get("/api/oficina/attachments/{order_id}/{slot}")
def get_oficina_attachment(
    order_id: str,
    slot: str,
    _user: Dict[str, Any] = Depends(require_any_perm(["view_oficina", "view_stock"])),
):
    conn = get_connection()
    row = conn.execute(
        "SELECT order_id, slot, file_name, mime_type, rel_path, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE order_id = ? AND slot = ?",
        (order_id.strip(), slot.strip()),
    ).fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="Anexo da oficina não encontrado.")
    abs_path = _resolve_oficina_file(row["rel_path"])
    if not abs_path.exists():
        raise HTTPException(status_code=404, detail="Arquivo físico do anexo não encontrado.")
    raw = abs_path.read_bytes()
    b64 = base64.b64encode(raw).decode("ascii")
    mime = row["mime_type"] or "application/octet-stream"
    return {
        "ok": True,
        "orderId": row["order_id"],
        "slot": row["slot"],
        "fileName": row["file_name"],
        "mimeType": mime,
        "uploadedAt": row["uploaded_at"],
        "rg": row["rg"] or "",
        "uploadedBy": row["uploaded_by"] or "Sistema",
        "dataUrl": f"data:{mime};base64,{b64}",
    }


def _save_oficina_attachment_to_disk(
    order_id: str,
    slot: str,
    raw: bytes,
    file_name: str,
    mime_type: str,
    rg: str,
    actor_name: str,
) -> Dict[str, Any]:
    if len(raw) > 25 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Anexo excede o limite máximo de 25 MB.")
    safe_name = _sanitize_oficina_part(file_name or f"{order_id}_{slot}.bin") or "anexo.bin"
    stored_rel = f"{_sanitize_oficina_part(order_id)}_{_sanitize_oficina_part(slot)}_{safe_name}"
    abs_path = _resolve_oficina_file(stored_rel)
    abs_path.write_bytes(raw)
    now = datetime.now(timezone.utc).isoformat()
    conn = get_connection()
    conn.execute(
        """
        INSERT INTO oficina_attachments (order_id, slot, file_name, mime_type, size_bytes, rel_path, uploaded_at, rg, uploaded_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(order_id, slot) DO UPDATE SET
          file_name = excluded.file_name,
          mime_type = excluded.mime_type,
          size_bytes = excluded.size_bytes,
          rel_path = excluded.rel_path,
          uploaded_at = excluded.uploaded_at,
          rg = excluded.rg,
          uploaded_by = excluded.uploaded_by
        """,
        (order_id.strip(), slot.strip(), safe_name, mime_type or "application/octet-stream", len(raw), stored_rel, now, rg, actor_name, now),
    )
    record_audit_log(conn, "OFICINA", "ANEXO_OFICINA", f"Anexo salvo na Oficina ({slot}): {safe_name}", actor_name, entity_rg=rg, entity_id=order_id)
    conn.commit()
    conn.close()
    return {"ok": True, "orderId": order_id, "slot": slot, "fileName": safe_name, "mimeType": mime_type, "size": len(raw), "uploadedAt": now, "rg": rg, "uploadedBy": actor_name}


@app.post("/api/oficina/attachments/{order_id}/{slot}/upload")
async def upload_oficina_attachment_multipart(
    order_id: str,
    slot: str,
    rg: str = Form(""),
    file: UploadFile = File(...),
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os", "manage_attachments", "edit_stock"])),
):
    raw = await file.read()
    res = _save_oficina_attachment_to_disk(
        order_id.strip(),
        slot.strip(),
        raw,
        file.filename or f"{order_id}_{slot}.bin",
        file.content_type or "application/octet-stream",
        rg.strip(),
        user["full_name"],
    )
    await ws_manager.broadcast("oficina", "attachment", order_id.strip(), user["full_name"])
    return res


@app.put("/api/oficina/attachments/{order_id}/{slot}")
async def put_oficina_attachment(
    order_id: str,
    slot: str,
    payload: Dict[str, Any],
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "create_os", "manage_attachments", "edit_stock"])),
):
    data_url = str(payload.get("dataUrl") or "")
    if not order_id.strip() or not slot.strip() or not data_url:
        raise HTTPException(status_code=400, detail="Dados do anexo da oficina incompletos.")
    b64_part = data_url.split(",", 1)[1] if "," in data_url else data_url
    try:
        raw = base64.b64decode(b64_part)
    except Exception:
        raise HTTPException(status_code=400, detail="Conteúdo base64 do anexo inválido.")
    res = _save_oficina_attachment_to_disk(
        order_id.strip(),
        slot.strip(),
        raw,
        str(payload.get("fileName") or f"{order_id}_{slot}.bin"),
        str(payload.get("mimeType") or "application/octet-stream"),
        str(payload.get("rg") or "").strip(),
        user["full_name"],
    )
    await ws_manager.broadcast("oficina", "attachment", order_id.strip(), user["full_name"])
    return res


@app.delete("/api/oficina/attachments/order/{order_id}")
async def delete_oficina_order_attachments(
    order_id: str,
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "delete_os", "manage_attachments", "edit_stock"])),
):
    conn = get_connection()
    rows = conn.execute("SELECT rel_path FROM oficina_attachments WHERE order_id = ?", (order_id.strip(),)).fetchall()
    for r in rows:
        try:
            abs_path = _resolve_oficina_file(r["rel_path"])
            if abs_path.exists():
                abs_path.unlink()
        except Exception:
            pass
    conn.execute("DELETE FROM oficina_attachments WHERE order_id = ?", (order_id.strip(),))
    conn.commit()
    conn.close()
    await ws_manager.broadcast("oficina", "attachment-delete", order_id.strip(), user["full_name"])
    return {"ok": True}


@app.delete("/api/oficina/attachments/{order_id}/{slot}")
async def delete_oficina_attachment(
    order_id: str,
    slot: str,
    user: Dict[str, Any] = Depends(require_any_perm(["edit_os", "delete_os", "manage_attachments", "edit_stock"])),
):
    conn = get_connection()
    row = conn.execute(
        "SELECT rel_path FROM oficina_attachments WHERE order_id = ? AND slot = ?",
        (order_id.strip(), slot.strip()),
    ).fetchone()
    if row:
        try:
            abs_path = _resolve_oficina_file(row["rel_path"])
            if abs_path.exists():
                abs_path.unlink()
        except Exception:
            pass
        conn.execute("DELETE FROM oficina_attachments WHERE order_id = ? AND slot = ?", (order_id.strip(), slot.strip()))
        conn.commit()
    conn.close()
    await ws_manager.broadcast("oficina", "attachment-delete", order_id.strip(), user["full_name"])
    return {"ok": True}


# Serve Vite production bundle
dist_dir = get_bundled_resource_dir() / "dist"
if dist_dir.exists():
    app.mount("/", StaticFiles(directory=str(dist_dir), html=True), name="static")


def open_browser_later():
    threading.Timer(1.5, lambda: webbrowser.open(f"http://localhost:{PORT}")).start()


def _write_system_log(level: str, message: str, details: str = "") -> None:
    try:
        paths = ensure_tec_directories()
        log_path = Path(paths["logs"]) / f"tec-{date.today().isoformat()}.log"
        line = f"[{datetime.now(timezone.utc).isoformat()}] [{level}] {message}"
        if details:
            line += f" {details}"
        with log_path.open("a", encoding="utf-8") as log_file:
            log_file.write(line + "\n")
    except OSError as exc:
        if sys.stderr is not None:
            print(f"[{level}] {message}; falha ao gravar log: {exc}", file=sys.stderr)


def _backup_scheduler_loop() -> None:
    while True:
        conn = None
        try:
            conn = get_connection()
            row = conn.execute("SELECT value_json FROM app_settings WHERE key = 'backup_config'").fetchone()
            if row:
                config = json.loads(row["value_json"])
                now = datetime.now()
                today = now.date().isoformat()
                if config.get("autoDailyEnabled") and config.get("lastAutoBackupDate") != today:
                    target_time = datetime.strptime(str(config.get("autoHour", "23:00")), "%H:%M").time()
                    if now.time() >= target_time:
                        create_full_backup(conn, "AUTOMATICO", "Agendador Diário", "Backup automático diário")
                        config["lastAutoBackupDate"] = today
                        conn.execute(
                            "UPDATE app_settings SET value_json = ?, updated_at = ? WHERE key = 'backup_config'",
                            (json.dumps(config), datetime.now(timezone.utc).isoformat()),
                        )
                        conn.commit()
        except Exception as exc:
            _write_system_log("ERROR", "Falha no agendador de backup automático", str(exc))
        finally:
            if conn is not None:
                conn.close()
        time.sleep(60)


def _write_active_port() -> None:
    try:
        paths = ensure_tec_directories()
        port_file = Path(paths["configuracoes"]) / "server_port.txt"
        temporary = port_file.with_suffix(".txt.tmp")
        temporary.write_text(str(PORT), encoding="utf-8")
        temporary.replace(port_file)
    except OSError as exc:
        _write_system_log("WARN", "Não foi possível registrar a porta do servidor", str(exc))


def _ensure_stdio_streams() -> None:
    for name in ("stdout", "stderr"):
        if getattr(sys, name, None) is None:
            setattr(sys, name, open(os.devnull, "w", encoding="utf-8"))


def _start_https_parallel_thread():
    https_cfg = _get_https_config()
    if not https_cfg["enabled"] or https_cfg["port"] == PORT:
        return
    try:
        cert = ensure_local_https_certificate(False)
        if cert.get("exists"):
            def _run_ssl():
                uvicorn.run(
                    app,
                    host="0.0.0.0",
                    port=https_cfg["port"],
                    ssl_keyfile=cert["keyPath"],
                    ssl_certfile=cert["certPath"],
                    log_level="warning",
                )
            threading.Thread(target=_run_ssl, daemon=True).start()
    except Exception:
        pass


if __name__ == "__main__":
    _ensure_stdio_streams()
    atexit.register(_stop_remote_tunnel)
    _write_active_port()
    threading.Thread(target=_backup_scheduler_loop, name="backup-scheduler", daemon=True).start()
    _start_https_parallel_thread()
    if _get_remote_tunnel_config().get("autoStart"):
        threading.Thread(target=lambda: _start_remote_tunnel(PORT), daemon=True).start()
    if os.environ.get("TEC_NO_BROWSER") != "1":
        open_browser_later()
    uvicorn.run(app, host="0.0.0.0", port=PORT)
