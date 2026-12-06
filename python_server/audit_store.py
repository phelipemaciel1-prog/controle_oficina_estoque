import base64
import json
import os
import shutil
import sqlite3
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional

from paths import get_tec_paths

DEFAULT_AUDIT_CONFIG: Dict[str, Any] = {
    "companyName": "AUDITORIA REFRIMAXX (CAMPO)",
    "questions": {
        "facade": True, "product": True, "connections": True, "connectionsClean": True,
        "labels": True, "labelsCorrect": True, "customerSatisfied": True,
        "customerContact": True, "lastAsepsisDate": True, "ticketNumber": True, "observations": True,
    },
    "labels": {
        "visitDate": "Data da visita", "pdvName": "Nome do PDV", "address": "Endereço", "cnpj": "CNPJ",
        "responsible": "Nome do responsável", "phone": "Telefone", "facade": "Foto da fachada",
        "product": "Foto do produto", "connections": "Foto das conexões / mangueiras",
        "connectionsClean": "Conexões / mangueiras estão limpas?", "labels": "Foto das etiquetas",
        "labelsCorrect": "Etiquetas estão no local correto?", "customerSatisfied": "Cliente satisfeito?",
        "customerContact": "Contato do cliente", "lastAsepsisDate": "Data da última assepsia",
        "ticketNumber": "Chamado", "observations": "Observações", "auditorReport": "Laudo do auditor",
        "complementaryFiles": "Arquivos complementares (PDF)", "identitySection": "Identificação do PDV",
        "checklistSection": "Checklist da auditoria", "reportSection": "Laudo do auditor",
        "complementaryFilesSection": "Arquivos complementares", "photosSection": "Registro fotográfico",
        "photosContinuation": "Registro fotográfico (continuação)", "reportSubtitle": "RELATÓRIO DE AUDITORIA DE CAMPO",
        "dataSection": "DADOS", "checklistNameColumn": "VERIFICAÇÃO", "checklistValueColumn": "RESULTADO",
        "auditor": "Auditor", "generatedAt": "Gerado em", "page": "Página",
    },
    "pdfAccentColor": "#1e4073",
    "pdfLogoDataUrl": "",
}


def audit_directory() -> Path:
    root = Path(get_tec_paths()["root"])
    marker = root / "auditoria_campo_refrimaxx_location.json"
    try:
        configured = json.loads(marker.read_text(encoding="utf-8")).get("directory")
        if isinstance(configured, str) and os.path.isabs(configured):
            return Path(configured).resolve()
    except (OSError, ValueError, TypeError):
        pass
    return root / "auditoria_campo_refrimaxx"


def open_audit_db(directory: Optional[Path] = None) -> sqlite3.Connection:
    target = directory or audit_directory()
    (target / "attachments").mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target / "audit.db"))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.executescript("""
        CREATE TABLE IF NOT EXISTS audit_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT, visit_date TEXT NOT NULL,
            pdv_name TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '',
            cnpj TEXT NOT NULL DEFAULT '', responsible TEXT NOT NULL DEFAULT '',
            phone TEXT NOT NULL DEFAULT '', answers_json TEXT NOT NULL DEFAULT '{}',
            created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS audit_attachments (
            id INTEGER PRIMARY KEY AUTOINCREMENT, record_id INTEGER NOT NULL,
            filename TEXT NOT NULL, stored_name TEXT NOT NULL, mime_type TEXT NOT NULL,
            FOREIGN KEY(record_id) REFERENCES audit_records(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS audit_config (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
    """)
    conn.execute("INSERT OR IGNORE INTO audit_config(key,value_json) VALUES ('config',?)",
                 (json.dumps(DEFAULT_AUDIT_CONFIG),))
    conn.commit()
    return conn


def get_config() -> Dict[str, Any]:
    conn = open_audit_db()
    row = conn.execute("SELECT value_json FROM audit_config WHERE key='config'").fetchone()
    conn.close()
    config = dict(DEFAULT_AUDIT_CONFIG)
    stored = json.loads(row["value_json"])
    config.update(stored)
    config["questions"] = {**DEFAULT_AUDIT_CONFIG["questions"], **config.get("questions", {})}
    config["labels"] = {**DEFAULT_AUDIT_CONFIG["labels"], **config.get("labels", {})}
    return config


def save_config(config: Dict[str, Any]) -> None:
    conn = open_audit_db()
    row = conn.execute("SELECT value_json FROM audit_config WHERE key='config'").fetchone()
    stored = json.loads(row["value_json"]) if row else {}
    result = {**DEFAULT_AUDIT_CONFIG, **stored, **config}
    result["questions"] = {
        **DEFAULT_AUDIT_CONFIG["questions"], **stored.get("questions", {}), **config.get("questions", {})
    }
    result["labels"] = {
        **DEFAULT_AUDIT_CONFIG["labels"], **stored.get("labels", {}), **config.get("labels", {})
    }
    conn.execute("INSERT INTO audit_config(key,value_json) VALUES ('config',?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
                 (json.dumps(result, ensure_ascii=False),))
    conn.commit()
    conn.close()


def list_records(filters: Dict[str, str]) -> list[dict]:
    conn = open_audit_db()
    rows = conn.execute("""
        SELECT * FROM audit_records WHERE (?='' OR visit_date>=?) AND (?='' OR visit_date<=?)
        AND (?='' OR pdv_name LIKE '%' || ? || '%') ORDER BY visit_date DESC,id DESC
    """, (filters.get("from", ""), filters.get("from", ""), filters.get("to", ""),
          filters.get("to", ""), filters.get("pdv", ""), filters.get("pdv", ""))).fetchall()
    result = []
    for row in rows:
        result.append({
            "id": row["id"], "visitDate": row["visit_date"], "pdvName": row["pdv_name"],
            "address": row["address"], "cnpj": row["cnpj"], "responsible": row["responsible"],
            "phone": row["phone"], "answers": json.loads(row["answers_json"]),
            "createdBy": row["created_by"], "createdAt": row["created_at"],
            "attachments": [dict(a) for a in conn.execute(
                "SELECT id,filename,mime_type FROM audit_attachments WHERE record_id=? ORDER BY id",
                (row["id"],)).fetchall()],
        })
    conn.close()
    return result


def save_record(data: Dict[str, Any], actor: str) -> int:
    prepared = []
    for item in data.get("attachments", []):
        if not isinstance(item, dict) or not item.get("data"):
            continue
        mime_type = str(item.get("type", "")).lower()
        if mime_type not in ("image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"):
            raise ValueError("Anexe uma foto JPEG, PNG, WebP, GIF ou arquivo PDF.")
        raw = str(item["data"]).split(",", 1)[-1]
        content = base64.b64decode(raw, validate=True)
        if len(content) > 10 * 1024 * 1024:
            raise ValueError("Cada foto deve ter no máximo 10 MB.")
        stored = uuid.uuid4().hex + Path(str(item.get("name", "foto"))).suffix[:12]
        prepared.append((content, stored, str(item.get("name", "foto")), mime_type))

    conn = open_audit_db()
    now = datetime.now(timezone.utc).isoformat()
    values = (data.get("visitDate") or now[:10], data.get("pdvName", ""), data.get("address", ""),
              data.get("cnpj", ""), data.get("responsible", ""), data.get("phone", ""),
              json.dumps(data.get("answers", {}), ensure_ascii=False))
    record_id = int(data.get("id") or 0)
    folder = audit_directory() / "attachments"
    written = []
    try:
        with conn:
            if record_id:
                cursor = conn.execute("""UPDATE audit_records SET visit_date=?,pdv_name=?,address=?,cnpj=?,
                    responsible=?,phone=?,answers_json=?,updated_at=? WHERE id=?""", (*values, now, record_id))
                if cursor.rowcount == 0:
                    raise ValueError("Auditoria não encontrada.")
            else:
                cursor = conn.execute("""INSERT INTO audit_records(visit_date,pdv_name,address,cnpj,responsible,phone,
                    answers_json,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)""",
                    (*values, actor, now, now))
                record_id = int(cursor.lastrowid)
            for content, stored, filename, mime_type in prepared:
                (folder / stored).write_bytes(content)
                written.append(folder / stored)
                conn.execute("INSERT INTO audit_attachments(record_id,filename,stored_name,mime_type) VALUES (?,?,?,?)",
                             (record_id, filename, stored, mime_type))
        return record_id
    except Exception:
        for file in written:
            file.unlink(missing_ok=True)
        raise
    finally:
        conn.close()


def attachment_path(attachment_id: int) -> Optional[tuple[Path, str, str]]:
    conn = open_audit_db()
    row = conn.execute("SELECT filename,stored_name,mime_type FROM audit_attachments WHERE id=?",
                       (attachment_id,)).fetchone()
    conn.close()
    if not row:
        return None
    return audit_directory() / "attachments" / row["stored_name"], row["filename"], row["mime_type"]

def create_backup() -> str:
    directory = audit_directory()
    conn = open_audit_db(directory)
    conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    conn.close()
    backups = directory / "backups"
    backups.mkdir(parents=True, exist_ok=True)
    filename = "auditoria_" + datetime.now().strftime("%Y-%m-%d_%H-%M-%S") + ".zip"
    destination = backups / filename
    with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.write(directory / "audit.db", "audit.db")
        attachments = directory / "attachments"
        for file in attachments.rglob("*"):
            if file.is_file():
                archive.write(file, str(Path("attachments") / file.relative_to(attachments)))
    return filename


def move_directory(new_directory: str) -> str:
    if not os.path.isabs(new_directory):
        raise ValueError("Informe um caminho absoluto.")
    target = Path(new_directory).resolve()
    if target == Path(target.anchor):
        raise ValueError("Escolha uma pasta específica.")
    source = audit_directory()
    if source != target and (source in target.parents or target in source.parents):
        raise ValueError("A pasta da auditoria não pode conter nem ficar dentro da pasta atual.")
    if source != target and source.exists():
        target.mkdir(parents=True, exist_ok=True)
        source_db_path = source / "audit.db"
        target_db_path = target / "audit.db"
        target_has_db = target_db_path.exists()
        source_conn = sqlite3.connect(str(source_db_path))
        target_conn = sqlite3.connect(str(target_db_path))
        try:
            if target_has_db:
                if list(source_conn.iterdump()) != list(target_conn.iterdump()):
                    raise ValueError("O destino já contém outro banco de auditoria; nenhum dado foi substituído.")
            else:
                source_conn.backup(target_conn)
            for folder in ("attachments", "backups"):
                source_folder = source / folder
                if not source_folder.exists():
                    continue
                for src in source_folder.rglob("*"):
                    relative = src.relative_to(source)
                    dest = target / relative
                    if src.is_dir():
                        dest.mkdir(parents=True, exist_ok=True)
                    elif dest.exists():
                        if src.read_bytes() != dest.read_bytes():
                            raise ValueError("Há arquivos diferentes com o mesmo nome no destino; os dados originais foram preservados.")
                    else:
                        dest.parent.mkdir(parents=True, exist_ok=True)
                        shutil.copy2(src, dest)
            integrity = target_conn.execute("PRAGMA integrity_check").fetchone()[0]
            if integrity != "ok":
                raise ValueError("A cópia do banco de auditoria não passou na validação.")
        finally:
            target_conn.close()
            source_conn.close()
    target.mkdir(parents=True, exist_ok=True)
    marker = Path(get_tec_paths()["root"]) / "auditoria_campo_refrimaxx_location.json"
    marker.write_text(json.dumps({"directory": str(target)}, indent=2), encoding="utf-8")
    return str(target)
