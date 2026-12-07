import io
import json
import os
import sqlite3
import shutil
import tempfile
import unicodedata
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import Any, Dict, Optional

from auth import hash_password
from paths import ensure_tec_directories, get_app_base_dir, get_backup_directory, get_bundled_resource_dir

APP_VERSION = "2.8.10"
CURRENT_SCHEMA_VERSION = 2

DEFAULT_USER_COLUMNS = ["cdd", "rg", "logomarca", "modelo", "etiqueta", "status", "condicao", "data_estoque"]
BACKUP_FOLDERS = (
    "fotografias",
    "documentos",
    "planilhas",
    "inventarios",
    "relatorios",
    "configuracoes",
    "oficina_anexos",
    "certs",
)
ALL_EQUIPMENT_COLUMNS = [
    "cdd", "rg", "logomarca", "modelo", "etiqueta", "status", "condicao",
    "descricao", "endereco", "patrimonio", "voltagem", "nf", "os", "hu",
    "contrato", "sta", "data_estoque", "data_fabricacao", "quantidade",
    "reservado", "saldo", "legenda", "cliente_nacional", "canal", "conectividade",
]


def norm_pt_sql(value: Any) -> str:
    if value is None:
        return ""
    s = unicodedata.normalize("NFD", str(value).strip())
    return "".join(ch for ch in s if unicodedata.category(ch) != "Mn").lower()


def get_db_path() -> Path:
    paths = ensure_tec_directories()
    return Path(paths["banco_de_dados"]) / "tec_estoque.db"


def copy_tec_data_directory(new_root: str) -> Dict[str, str]:
    if not os.path.isabs(new_root):
        raise ValueError("Informe um caminho absoluto para a nova pasta de dados.")

    source_root = Path(ensure_tec_directories()["root"]).resolve()
    target_root = Path(new_root).expanduser().resolve()
    if target_root == Path(target_root.anchor):
        raise ValueError("Escolha uma pasta específica, não a raiz de uma unidade.")
    if target_root == source_root:
        return ensure_tec_directories(str(source_root))
    if source_root in target_root.parents or target_root in source_root.parents:
        raise ValueError("A nova pasta não pode ficar dentro da pasta atual nem conter a pasta atual.")

    app_root = get_app_base_dir().resolve()
    if target_root == app_root or app_root in target_root.parents:
        raise ValueError("Escolha uma pasta fora dos arquivos do programa.")
    if target_root.exists():
        if not target_root.is_dir():
            raise ValueError("O destino informado não é uma pasta.")
        if any(target_root.iterdir()):
            raise ValueError("A nova pasta precisa estar vazia para evitar sobrescrever dados existentes.")

    source_db_path = get_db_path().resolve()
    if not source_db_path.is_file():
        raise ValueError("O banco de dados atual não foi encontrado; a pasta não foi alterada.")

    target_root.parent.mkdir(parents=True, exist_ok=True)
    staging_root = target_root.with_name(
        f".{target_root.name}.migration-{uuid.uuid4().hex}"
    )
    try:
        relative_db_path = source_db_path.relative_to(source_root)

        def ignore_sqlite_sidecars(directory: str, names: list[str]) -> list[str]:
            if Path(directory).resolve() != source_db_path.parent:
                return []
            return [
                name
                for name in names
                if name in {
                    relative_db_path.name,
                    f"{relative_db_path.name}-wal",
                    f"{relative_db_path.name}-shm",
                    f"{relative_db_path.name}-journal",
                }
            ]

        shutil.copytree(source_root, staging_root, ignore=ignore_sqlite_sidecars)
        staged_db_path = staging_root / relative_db_path
        staged_db_path.parent.mkdir(parents=True, exist_ok=True)
        source_conn = sqlite3.connect(str(source_db_path), timeout=30)
        target_conn = sqlite3.connect(str(staged_db_path), timeout=30)
        try:
            source_conn.backup(target_conn)
            integrity = target_conn.execute("PRAGMA integrity_check").fetchone()
            if not integrity or integrity[0] != "ok":
                raise ValueError("A cópia do banco de dados não passou na validação de integridade.")
        finally:
            target_conn.close()
            source_conn.close()

        if target_root.exists():
            if any(target_root.iterdir()):
                raise ValueError("O destino recebeu arquivos durante a cópia; nenhum dado foi substituído.")
            target_root.rmdir()
        os.replace(staging_root, target_root)
    except Exception:
        if staging_root.exists():
            shutil.rmtree(staging_root)
        raise

    return ensure_tec_directories(str(target_root))


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(str(get_db_path()), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.create_function("NORM_PT", 1, norm_pt_sql)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def create_sync_snapshot_backup(conn: sqlite3.Connection, actor_name: str, notes: str) -> Optional[dict]:
    paths = ensure_tec_directories()
    db_path = get_db_path()
    if not db_path.exists():
        return None
    try:
        conn.execute("PRAGMA wal_checkpoint(PASSIVE)")
    except Exception:
        pass
    stamp = datetime.now().strftime("%Y-%m-%d_%H-%M-%S_%f")
    fname = f"tec_snapshot_{stamp}.zip"
    backup_dir = Path(get_backup_directory())
    backup_dir.mkdir(parents=True, exist_ok=True)
    zip_path = backup_dir / fname
    temp_db_path = backup_dir / f"tmp_snapshot_{stamp}.db"
    snapshot = sqlite3.connect(str(temp_db_path))
    try:
        conn.backup(snapshot)
    finally:
        snapshot.close()
    try:
        with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.write(temp_db_path, "banco_de_dados/tec_estoque.db")
            for folder in BACKUP_FOLDERS:
                fdir = Path(paths["root"]) / folder
                if fdir.exists():
                    for file in fdir.rglob("*"):
                        if file.is_file():
                            zf.write(file, f"{folder}/{file.relative_to(fdir)}")
            manifest = {
                "app": "ESTOQUE TEC. MOVIMENTAÇÃO",
                "version": APP_VERSION,
                "createdAt": datetime.now(timezone.utc).isoformat(),
                "createdBy": actor_name,
                "notes": notes,
            }
            zf.writestr("manifest.json", json.dumps(manifest, indent=2))
    except Exception:
        if zip_path.exists():
            zip_path.unlink()
        raise
    finally:
        temp_db_path.unlink(missing_ok=True)
    size = zip_path.stat().st_size
    now = datetime.now(timezone.utc).isoformat()
    try:
        conn.execute(
            "INSERT INTO backup_history (filename, rel_path, size_bytes, backup_type, created_by, created_at, notes) VALUES (?, ?, ?, 'PRE_MIGRACAO', ?, ?, ?)",
            (fname, str(zip_path), size, actor_name, now, notes),
        )
    except Exception:
        pass
    return {"filename": fname, "sizeBytes": size, "createdAt": now}


def create_full_backup(
    conn: sqlite3.Connection,
    backup_type: str,
    actor_name: str,
    notes: str = "",
) -> dict:
    paths = ensure_tec_directories()
    backup_dir = Path(get_backup_directory())
    backup_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y-%m-%d_%H-%M-%S_%f")
    fname = f"tec_backup_{stamp}_{os.getpid()}.zip"
    zip_path = backup_dir / fname
    temp_db_path = backup_dir / f"tmp_{stamp}_{os.getpid()}.db"
    snapshot = sqlite3.connect(str(temp_db_path))
    try:
        conn.backup(snapshot)
    finally:
        snapshot.close()

    try:
        with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.write(temp_db_path, "banco_de_dados/tec_estoque.db")
            for folder in BACKUP_FOLDERS:
                fdir = Path(paths["root"]) / folder
                if fdir.exists():
                    for file in fdir.rglob("*"):
                        if file.is_file():
                            zf.write(file, f"{folder}/{file.relative_to(fdir)}")
            manifest = {
                "app": "ESTOQUE TEC. MOVIMENTAÇÃO",
                "version": APP_VERSION,
                "createdAt": datetime.now(timezone.utc).isoformat(),
                "createdBy": actor_name,
                "backupType": backup_type,
                "notes": notes,
            }
            zf.writestr("manifest.json", json.dumps(manifest, indent=2))
    except Exception:
        if zip_path.exists():
            zip_path.unlink()
        raise
    finally:
        temp_db_path.unlink(missing_ok=True)

    size = zip_path.stat().st_size
    now = datetime.now(timezone.utc).isoformat()
    conn.execute(
        "INSERT INTO backup_history (filename, rel_path, size_bytes, backup_type, created_by, created_at, notes) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (fname, str(zip_path), size, backup_type, actor_name, now, notes),
    )
    conn.commit()
    if backup_type == "AUTOMATICO":
        _apply_backup_retention(conn)
    return {"filename": fname, "sizeBytes": size, "createdAt": now, "backupType": backup_type}


def restore_full_backup(archive_bytes: bytes) -> dict:
    paths = ensure_tec_directories()
    data_root = Path(paths["root"]).resolve()
    db_path = get_db_path()

    try:
        archive = zipfile.ZipFile(io.BytesIO(archive_bytes), "r")
    except zipfile.BadZipFile as exc:
        raise ValueError("Arquivo de backup ZIP inválido.") from exc

    with archive:
        names = archive.namelist()
        db_member_name = "banco_de_dados/tec_estoque.db"
        if db_member_name not in names:
            raise ValueError("Backup inválido: banco de dados ausente.")
        if archive.testzip() is not None:
            raise ValueError("Backup inválido: um ou mais arquivos estão corrompidos.")

        files_to_restore: list[tuple[zipfile.ZipInfo, Path]] = []
        allowed_folders = set(BACKUP_FOLDERS)
        for member in archive.infolist():
            if member.is_dir():
                continue
            member_name = member.filename.replace("\\", "/")
            relative_path = PurePosixPath(member_name)
            if relative_path.is_absolute() or any(part in ("", ".", "..") for part in relative_path.parts):
                raise ValueError("Backup inválido: caminho de arquivo inseguro.")
            if not relative_path.parts or relative_path.parts[0] not in allowed_folders:
                continue
            if len(relative_path.parts) < 2:
                raise ValueError("Backup inválido: caminho de arquivo incompleto.")

            target = (data_root / Path(*relative_path.parts)).resolve()
            if data_root not in target.parents:
                raise ValueError("Backup inválido: caminho fora da pasta de dados.")
            files_to_restore.append((member, target))

        database_bytes = archive.read(db_member_name)
        restored_files = 0
        for member, target in files_to_restore:
            target.parent.mkdir(parents=True, exist_ok=True)
            temp_path: Optional[Path] = None
            try:
                with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as temp_file:
                    temp_path = Path(temp_file.name)
                    temp_file.write(archive.read(member))
                os.replace(temp_path, target)
            finally:
                if temp_path is not None and temp_path.exists():
                    temp_path.unlink()
            restored_files += 1

        db_path.parent.mkdir(parents=True, exist_ok=True)
        for suffix in ("-wal", "-shm"):
            sidecar = Path(f"{db_path}{suffix}")
            if sidecar.exists():
                sidecar.unlink()
        temp_db_path: Optional[Path] = None
        try:
            with tempfile.NamedTemporaryFile(dir=db_path.parent, delete=False) as temp_db:
                temp_db_path = Path(temp_db.name)
                temp_db.write(database_bytes)
            os.replace(temp_db_path, db_path)
        finally:
            if temp_db_path is not None and temp_db_path.exists():
                temp_db_path.unlink()

    return {"databaseRestored": True, "filesRestored": restored_files}


def _apply_backup_retention(conn: sqlite3.Connection) -> None:
    row = conn.execute("SELECT value_json FROM app_settings WHERE key = 'backup_config'").fetchone()
    retention = 14
    if row:
        try:
            configured = int(json.loads(row["value_json"]).get("retentionCount", retention))
            if configured >= 3:
                retention = min(configured, 60)
        except (TypeError, ValueError, json.JSONDecodeError):
            pass
    rows = conn.execute(
        "SELECT id, filename, rel_path FROM backup_history WHERE backup_type = 'AUTOMATICO' ORDER BY created_at DESC"
    ).fetchall()
    for item in rows[retention:]:
        target = Path(item["rel_path"])
        if not target.is_absolute():
            target = Path(ensure_tec_directories()["backups"]) / Path(item["filename"]).name
        try:
            if not target.parent.exists():
                continue
            if target.exists():
                target.unlink()
            conn.execute("DELETE FROM backup_history WHERE id = ?", (item["id"],))
        except OSError:
            continue
    conn.commit()


def record_audit_log(
    conn: sqlite3.Connection,
    module: str,
    action: str,
    summary: str,
    user_name: str,
    entity_rg: str = "",
    entity_id: Any = "",
    details: Any = None,
    user_id: Optional[int] = None,
) -> None:
    try:
        now = datetime.now(timezone.utc).isoformat()
        conn.execute(
            """
            INSERT INTO audit_logs (module, action, entity_rg, entity_id, summary, details_json, user_id, user_name, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (module, action, str(entity_rg or ""), str(entity_id or ""), summary, json.dumps(details or {}), user_id, user_name or "Sistema", now),
        )
    except Exception:
        pass


def init_db() -> None:
    db_path = get_db_path()
    had_existing_db = db_path.exists() and db_path.stat().st_size > 4096
    conn = get_connection()

    if had_existing_db:
        try:
            has_settings = conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='app_settings'").fetchone()
            stored_ver = 0
            if has_settings:
                row = conn.execute("SELECT value_json FROM app_settings WHERE key = 'schema_version'").fetchone()
                if row:
                    stored_ver = int(json.loads(row[0]))
            if stored_ver < CURRENT_SCHEMA_VERSION:
                create_sync_snapshot_backup(conn, "Sistema (Pré-Migração)", f"Backup automático pré-migração v{stored_ver} -> v{CURRENT_SCHEMA_VERSION}")
        except Exception:
            pass

    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username TEXT NOT NULL UNIQUE,
          full_name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'OPERADOR',
          permissions_json TEXT,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sessions (
          token TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL,
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS equipments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          rg TEXT NOT NULL UNIQUE,
          cdd TEXT NOT NULL DEFAULT '',
          logomarca TEXT NOT NULL DEFAULT '',
          modelo TEXT NOT NULL DEFAULT '',
          etiqueta TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'Disponível',
          condicao TEXT NOT NULL DEFAULT '',
          sta TEXT NOT NULL DEFAULT '',
          data_estoque TEXT NOT NULL DEFAULT '',
          hu TEXT NOT NULL DEFAULT '',
          contrato TEXT NOT NULL DEFAULT '',
          nf TEXT NOT NULL DEFAULT '',
          os TEXT NOT NULL DEFAULT '',
          descricao TEXT NOT NULL DEFAULT '',
          endereco TEXT NOT NULL DEFAULT '',
          quantidade REAL NOT NULL DEFAULT 1,
          reservado REAL NOT NULL DEFAULT 0,
          saldo REAL NOT NULL DEFAULT 1,
          data_fabricacao TEXT NOT NULL DEFAULT '',
          patrimonio TEXT NOT NULL DEFAULT '',
          voltagem TEXT NOT NULL DEFAULT '',
          legenda TEXT NOT NULL DEFAULT '',
          cliente_nacional TEXT NOT NULL DEFAULT '',
          canal TEXT NOT NULL DEFAULT '',
          conectividade TEXT NOT NULL DEFAULT '',
          logsmart_raw_json TEXT NOT NULL DEFAULT '{}',
          tec_overrides_json TEXT NOT NULL DEFAULT '{}',
          locked_fields_json TEXT NOT NULL DEFAULT '[]',
          custom_fields_json TEXT NOT NULL DEFAULT '{}',
          source_version_id INTEGER,
          is_active INTEGER NOT NULL DEFAULT 1,
          tag_type TEXT NOT NULL DEFAULT '',
          tag_comment TEXT NOT NULL DEFAULT '',
          tag_highlight INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          updated_by TEXT NOT NULL DEFAULT 'Sistema'
        );

        CREATE TABLE IF NOT EXISTS observations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          equipment_rg TEXT NOT NULL,
          content TEXT NOT NULL,
          author_id INTEGER,
          author_name TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS movement_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          equipment_rg TEXT NOT NULL,
          action_type TEXT NOT NULL,
          summary TEXT NOT NULL,
          details_json TEXT NOT NULL DEFAULT '{}',
          user_id INTEGER,
          user_name TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS audit_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          module TEXT NOT NULL,
          action TEXT NOT NULL,
          entity_rg TEXT NOT NULL DEFAULT '',
          entity_id TEXT NOT NULL DEFAULT '',
          summary TEXT NOT NULL,
          details_json TEXT NOT NULL DEFAULT '{}',
          user_id INTEGER,
          user_name TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS attachments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          equipment_rg TEXT NOT NULL,
          category TEXT NOT NULL,
          original_name TEXT NOT NULL,
          stored_name TEXT NOT NULL,
          rel_path TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          size_bytes INTEGER NOT NULL DEFAULT 0,
          uploaded_by TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS fiscal_records (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          equipment_rg TEXT NOT NULL,
          nf_type TEXT NOT NULL,
          nf_number TEXT NOT NULL DEFAULT '',
          access_key TEXT NOT NULL DEFAULT '',
          issue_date TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'Pendente',
          notes TEXT NOT NULL DEFAULT '',
          pdf_attachment_id INTEGER,
          xml_attachment_id INTEGER,
          updated_by TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS import_versions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          version_number INTEGER NOT NULL,
          filename TEXT NOT NULL,
          stored_path TEXT NOT NULL DEFAULT '',
          total_rows INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'EM_CONFERENCIA',
          summary_json TEXT NOT NULL DEFAULT '{}',
          uploaded_by TEXT NOT NULL,
          created_at TEXT NOT NULL,
          approved_at TEXT
        );

        CREATE TABLE IF NOT EXISTS import_diffs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          version_id INTEGER NOT NULL,
          rg TEXT NOT NULL,
          diff_type TEXT NOT NULL,
          changed_fields_json TEXT NOT NULL DEFAULT '[]',
          previous_data_json TEXT NOT NULL DEFAULT '{}',
          new_data_json TEXT NOT NULL DEFAULT '{}',
          resolution TEXT NOT NULL DEFAULT 'PENDENTE',
          resolved_by TEXT,
          resolved_at TEXT,
          FOREIGN KEY (version_id) REFERENCES import_versions(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS inventories (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          code TEXT NOT NULL UNIQUE,
          title TEXT NOT NULL,
          inventory_type TEXT NOT NULL DEFAULT 'SEMANAL',
          cdd_filter TEXT NOT NULL DEFAULT 'TODOS',
          status TEXT NOT NULL DEFAULT 'ABERTO',
          responsible_name TEXT NOT NULL,
          participants_json TEXT NOT NULL DEFAULT '[]',
          expected_count INTEGER NOT NULL DEFAULT 0,
          notes TEXT NOT NULL DEFAULT '',
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL,
          paused_at TEXT,
          closed_at TEXT,
          applied_to_stock INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS inventory_scans (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          inventory_id INTEGER NOT NULL,
          rg TEXT NOT NULL,
          scan_status TEXT NOT NULL,
          read_method TEXT NOT NULL DEFAULT 'MANUAL',
          found_cdd TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          scanned_by TEXT NOT NULL,
          scanned_at TEXT NOT NULL,
          resolved_action TEXT NOT NULL DEFAULT 'PENDENTE',
          review_status TEXT NOT NULL DEFAULT 'CONFIRMADO',
          duplicate_count INTEGER NOT NULL DEFAULT 0,
          last_duplicate_at TEXT,
          last_duplicate_by TEXT,
          override_reason TEXT NOT NULL DEFAULT '',
          FOREIGN KEY (inventory_id) REFERENCES inventories(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS inventory_duplicate_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          inventory_id INTEGER NOT NULL,
          rg TEXT NOT NULL,
          first_scanned_by TEXT NOT NULL,
          first_scanned_at TEXT NOT NULL,
          attempted_by TEXT NOT NULL,
          attempted_at TEXT NOT NULL,
          was_overridden INTEGER NOT NULL DEFAULT 0,
          override_reason TEXT NOT NULL DEFAULT '',
          FOREIGN KEY (inventory_id) REFERENCES inventories(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS exit_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          equipment_rg TEXT NOT NULL,
          cdd TEXT NOT NULL DEFAULT '',
          logomarca TEXT NOT NULL DEFAULT '',
          modelo TEXT NOT NULL DEFAULT '',
          etiqueta TEXT NOT NULL DEFAULT '',
          status_at_exit TEXT NOT NULL DEFAULT '',
          condicao_at_exit TEXT NOT NULL DEFAULT '',
          exit_date TEXT NOT NULL,
          responsible TEXT NOT NULL,
          reason TEXT NOT NULL,
          observations TEXT NOT NULL DEFAULT '',
          snapshot_json TEXT NOT NULL DEFAULT '{}',
          recorded_by TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS catalogs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          catalog_type TEXT NOT NULL,
          name TEXT NOT NULL,
          color TEXT NOT NULL DEFAULT '#64748B',
          metadata_json TEXT NOT NULL DEFAULT '{}',
          sort_order INTEGER NOT NULL DEFAULT 0,
          is_active INTEGER NOT NULL DEFAULT 1,
          UNIQUE(catalog_type, name)
        );

        CREATE TABLE IF NOT EXISTS app_settings (
          key TEXT PRIMARY KEY,
          value_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS user_preferences (
          user_id INTEGER NOT NULL,
          pref_key TEXT NOT NULL,
          value_json TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (user_id, pref_key),
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS backup_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          filename TEXT NOT NULL,
          rel_path TEXT NOT NULL,
          size_bytes INTEGER NOT NULL DEFAULT 0,
          backup_type TEXT NOT NULL DEFAULT 'MANUAL',
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL,
          notes TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS system_updates (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          version TEXT NOT NULL,
          package_name TEXT NOT NULL,
          package_type TEXT NOT NULL,
          status TEXT NOT NULL,
          backup_filename TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          applied_by TEXT NOT NULL,
          applied_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS oficina_state (
          key TEXT PRIMARY KEY,
          value_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS oficina_attachments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          order_id TEXT NOT NULL,
          slot TEXT NOT NULL,
          file_name TEXT NOT NULL,
          mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
          size_bytes INTEGER NOT NULL DEFAULT 0,
          rel_path TEXT NOT NULL,
          uploaded_at TEXT NOT NULL,
          rg TEXT NOT NULL DEFAULT '',
          uploaded_by TEXT NOT NULL DEFAULT 'Sistema',
          created_at TEXT NOT NULL DEFAULT '',
          UNIQUE(order_id, slot)
        );
        """
    )

    eq_cols = {r["name"] for r in conn.execute("PRAGMA table_info(equipments)").fetchall()}
    if "cliente_nacional" not in eq_cols:
        conn.execute("ALTER TABLE equipments ADD COLUMN cliente_nacional TEXT NOT NULL DEFAULT ''")
        if "cliente" in eq_cols and "nacional" in eq_cols:
            conn.execute(
                """
                UPDATE equipments
                SET cliente_nacional = CASE WHEN COALESCE(cliente, '') != '' THEN cliente ELSE 'Não' END,
                    canal = CASE WHEN nacional IN ('On', 'Off') THEN nacional ELSE canal END
                WHERE cliente_nacional = ''
                """
            )
    elif "cliente" in eq_cols and "nacional" in eq_cols:
        conn.execute(
            """
            UPDATE equipments
            SET cliente_nacional = CASE WHEN COALESCE(cliente, '') != '' THEN cliente ELSE 'Não' END,
                canal = CASE WHEN nacional IN ('On', 'Off') AND canal IN ('Não', 'Sim', '') THEN nacional ELSE canal END
            WHERE cliente_nacional = ''
            """
        )

    if "tag_type" not in eq_cols:
        conn.execute("ALTER TABLE equipments ADD COLUMN tag_type TEXT NOT NULL DEFAULT ''")
    if "tag_comment" not in eq_cols:
        conn.execute("ALTER TABLE equipments ADD COLUMN tag_comment TEXT NOT NULL DEFAULT ''")
    if "tag_highlight" not in eq_cols:
        conn.execute("ALTER TABLE equipments ADD COLUMN tag_highlight INTEGER NOT NULL DEFAULT 0")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_equipments_tag_type ON equipments(tag_type)")

    scan_cols = {r["name"] for r in conn.execute("PRAGMA table_info(inventory_scans)").fetchall()}
    if "review_status" not in scan_cols:
        conn.execute("ALTER TABLE inventory_scans ADD COLUMN review_status TEXT NOT NULL DEFAULT 'CONFIRMADO'")
    if "duplicate_count" not in scan_cols:
        conn.execute("ALTER TABLE inventory_scans ADD COLUMN duplicate_count INTEGER NOT NULL DEFAULT 0")
    if "last_duplicate_at" not in scan_cols:
        conn.execute("ALTER TABLE inventory_scans ADD COLUMN last_duplicate_at TEXT")
    if "last_duplicate_by" not in scan_cols:
        conn.execute("ALTER TABLE inventory_scans ADD COLUMN last_duplicate_by TEXT")
    if "override_reason" not in scan_cols:
        conn.execute("ALTER TABLE inventory_scans ADD COLUMN override_reason TEXT NOT NULL DEFAULT ''")

    of_cols = {r["name"] for r in conn.execute("PRAGMA table_info(oficina_attachments)").fetchall()}
    if "rg" not in of_cols:
        conn.execute("ALTER TABLE oficina_attachments ADD COLUMN rg TEXT NOT NULL DEFAULT ''")
    if "uploaded_by" not in of_cols:
        conn.execute("ALTER TABLE oficina_attachments ADD COLUMN uploaded_by TEXT NOT NULL DEFAULT 'Sistema'")
    if "created_at" not in of_cols:
        conn.execute("ALTER TABLE oficina_attachments ADD COLUMN created_at TEXT NOT NULL DEFAULT ''")

    inv_cols = {r["name"] for r in conn.execute("PRAGMA table_info(inventories)").fetchall()}
    if "brand_filter" not in inv_cols:
        conn.execute("ALTER TABLE inventories ADD COLUMN brand_filter TEXT NOT NULL DEFAULT 'TODOS'")
    if "status_filter" not in inv_cols:
        conn.execute("ALTER TABLE inventories ADD COLUMN status_filter TEXT NOT NULL DEFAULT 'TODOS'")
    if "condition_filter" not in inv_cols:
        conn.execute("ALTER TABLE inventories ADD COLUMN condition_filter TEXT NOT NULL DEFAULT 'TODOS'")
    conn.commit()

    for pref in conn.execute("SELECT user_id, value_json FROM user_preferences WHERE pref_key = 'visible_columns'").fetchall():
        try:
            cols = json.loads(pref["value_json"])
            if isinstance(cols, list) and ("cliente" in cols or "nacional" in cols):
                mapped = []
                for c in cols:
                    nc = "cliente_nacional" if c in ("cliente", "nacional") else c
                    if nc not in mapped:
                        mapped.append(nc)
                conn.execute(
                    "UPDATE user_preferences SET value_json = ? WHERE user_id = ? AND pref_key = 'visible_columns'",
                    (json.dumps(mapped), pref["user_id"]),
                )
        except Exception:
            pass

    now = datetime.now(timezone.utc).isoformat()
    conn.execute(
        "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('schema_version', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        (json.dumps(CURRENT_SCHEMA_VERSION), now),
    )

    if conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0:
        defaults = [
            ("admin", "Administrador TEC", hash_password("tec1234"), "ADMINISTRADOR"),
            ("supervisor", "Supervisor Oficina", hash_password("sup1234"), "SUPERVISOR"),
            ("operador", "Operador Estoque", hash_password("op1234"), "OPERADOR"),
            ("consulta", "Consulta Estoque", hash_password("con1234"), "CONSULTA"),
        ]
        for uname, fname, phash, role in defaults:
            conn.execute(
                "INSERT INTO users (username, full_name, password_hash, role, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)",
                (uname, fname, phash, role, now, now),
            )

    default_settings = {
        "company": {
            "name": "ESTOQUE TEC. MOVIMENTAÇÃO",
            "cnpj": "",
            "address": "",
            "phone": "",
            "logoDataUrl": "",
        },
        "theme": {
            "mode": "light",
            "primary": "#1E40AF",
            "secondary": "#0F766E",
            "background": "#F4F5F7",
            "surface": "#FFFFFF",
            "menuBg": "#FFFFFF",
            "buttonBg": "#1E40AF",
        },
        "backup_config": {"autoDailyEnabled": True, "autoHour": "23:00", "retentionCount": 14, "lastAutoBackupDate": ""},
        "alerts_config": {"maintenanceAlertDays": 7, "lowPartThreshold": 2},
        "https_config": {"enabled": True, "port": 3443},
        "current_version": APP_VERSION,
    }
    for k, v in default_settings.items():
        conn.execute(
            "INSERT OR IGNORE INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)",
            (k, json.dumps(v), now),
        )

    for st, col in [
        ("Disponível", "#15803D"), ("Aguardando OS de Reprocesso", "#D97706"),
        ("Aguardando Check List", "#0369A1"), ("Reservado", "#6D28D9"),
        ("BLOQUEADO", "#DC2626"), ("Descartado", "#475569"),
        ("Laudo Reprovado", "#B91C1C"), ("Aguardando Aprovação de Descarte", "#9A3412"),
        ("Em manutenção", "#C2410C"), ("Sucata", "#334155"),
    ]:
        conn.execute("INSERT OR IGNORE INTO catalogs (catalog_type, name, color) VALUES ('STATUS', ?, ?)", (st, col))
    for cd, col in [
        ("Liberado", "#15803D"), ("Em manutenção", "#D97706"),
        ("Retrabalhado", "#0369A1"), ("Retido Hub", "#7C3AED"),
        ("Descarte", "#475569"), ("Bloqueado", "#DC2626"),
        ("Novo", "#059669"), ("Sucata", "#334155"),
    ]:
        conn.execute("INSERT OR IGNORE INTO catalogs (catalog_type, name, color) VALUES ('CONDICAO', ?, ?)", (cd, col))

    sync_equipment_catalogs(conn)
    conn.commit()
    conn.close()


def sync_equipment_catalogs(conn: sqlite3.Connection) -> None:
    default_conditions = [
        ("Liberado", "#15803D"),
        ("Em manutenção", "#D97706"),
        ("Retrabalhado", "#0369A1"),
        ("Retido Hub", "#7C3AED"),
        ("Descarte", "#475569"),
        ("Bloqueado", "#DC2626"),
        ("Novo", "#059669"),
        ("Sucata", "#334155"),
    ]
    for name, color in default_conditions:
        exists = conn.execute(
            "SELECT id FROM catalogs WHERE catalog_type = 'CONDICAO' AND LOWER(TRIM(name)) = LOWER(TRIM(?))",
            (name,),
        ).fetchone()
        if not exists:
            conn.execute(
                "INSERT OR IGNORE INTO catalogs (catalog_type, name, color, metadata_json, sort_order, is_active) VALUES ('CONDICAO', ?, ?, '{}', 99, 1)",
                (name, color),
            )

    if conn.execute("SELECT COUNT(*) FROM catalogs WHERE catalog_type = 'MARCACAO_ESTOQUE'").fetchone()[0] == 0:
        for idx, (name, color) in enumerate([
            ("Equipamento em Observação", "#D97706"),
            ("Equipamento para Retrabalho", "#C2410C"),
            ("Aguardando Avaliação", "#0284C7"),
            ("Equipamento Prioritário", "#DC2626"),
            ("Possível Divergência", "#9333EA"),
            ("Verificar com Gestor", "#2563EB"),
        ]):
            conn.execute(
                "INSERT OR IGNORE INTO catalogs (catalog_type, name, color, metadata_json, sort_order, is_active) VALUES ('MARCACAO_ESTOQUE', ?, ?, '{}', ?, 1)",
                (name, color, idx + 1),
            )

    if conn.execute("SELECT COUNT(*) FROM catalogs WHERE catalog_type = 'OFICINA_SITUACAO'").fetchone()[0] == 0:
        for idx, (name, color) in enumerate([
            ("Aguardando Avaliação", "#0284C7"),
            ("Em Manutenção", "#D97706"),
            ("Aguardando Peça", "#C2410C"),
            ("Em Testes", "#7C3AED"),
            ("Liberado / Pronto", "#15803D"),
            ("Sem Conserto / Sucata", "#DC2626"),
        ]):
            conn.execute(
                "INSERT OR IGNORE INTO catalogs (catalog_type, name, color, metadata_json, sort_order, is_active) VALUES ('OFICINA_SITUACAO', ?, ?, '{}', ?, 1)",
                (name, color, idx + 1),
            )

    pairs = [
        ("condicao", "CONDICAO", "#475569"),
        ("status", "STATUS", "#475569"),
        ("cdd", "CDD", "#1E40AF"),
        ("logomarca", "MARCA", "#334155"),
        ("modelo", "MODELO", "#475569"),
        ("tag_type", "MARCACAO_ESTOQUE", "#D97706"),
    ]
    for col, ctype, color in pairs:
        rows = conn.execute(
            f"SELECT DISTINCT TRIM({col}) as val FROM equipments WHERE is_active = 1 AND TRIM({col}) != ''"
        ).fetchall()
        for r in rows:
            val = r["val"]
            exists = conn.execute(
                "SELECT id FROM catalogs WHERE catalog_type = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))",
                (ctype, val),
            ).fetchone()
            if not exists:
                conn.execute(
                    "INSERT OR IGNORE INTO catalogs (catalog_type, name, color, metadata_json, sort_order, is_active) VALUES (?, ?, ?, '{}', 99, 1)",
                    (ctype, val, color),
                )
