import json
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
import zipfile

from database import create_full_backup, get_db_path, restore_full_backup
from paths import ensure_tec_directories, get_backup_directory, set_backup_directory


class BackupDirectoryTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.original_data_dir = os.environ.get("TEC_DATA_DIR")
        os.environ["TEC_DATA_DIR"] = str(Path(self.temp_dir.name) / "data")

    def tearDown(self):
        if self.original_data_dir is None:
            os.environ.pop("TEC_DATA_DIR", None)
        else:
            os.environ["TEC_DATA_DIR"] = self.original_data_dir
        self.temp_dir.cleanup()

    def test_selected_location_is_persisted_and_used(self):
        paths = ensure_tec_directories()
        selected = Path(self.temp_dir.name) / "offsite-backups"

        self.assertEqual(set_backup_directory(str(selected)), str(selected.resolve()))
        self.assertEqual(get_backup_directory(), str(selected.resolve()))
        self.assertEqual(
            (Path(paths["root"]) / "backup_location.txt").read_text(encoding="utf-8"),
            str(selected.resolve()),
        )

    def test_rejects_backup_destination_inside_data_folders(self):
        paths = ensure_tec_directories()
        with self.assertRaises(ValueError):
            set_backup_directory(str(Path(paths["fotografias"]) / "backups"))
        with self.assertRaises(ValueError):
            set_backup_directory(Path(self.temp_dir.name).anchor)

    def test_keeps_legacy_default_when_no_location_is_saved(self):
        paths = ensure_tec_directories()
        self.assertEqual(get_backup_directory(), paths["backups"])

    def test_full_archive_contains_stock_and_workshop_files(self):
        paths = ensure_tec_directories()
        backup_dir = Path(self.temp_dir.name) / "combined"
        set_backup_directory(str(backup_dir))
        (Path(paths["fotografias"]) / "stock-photo.jpg").write_bytes(b"stock")
        (Path(paths["oficina_anexos"]) / "os-1" / "invoice.pdf").parent.mkdir(parents=True)
        (Path(paths["oficina_anexos"]) / "os-1" / "invoice.pdf").write_bytes(b"workshop")
        conn = sqlite3.connect(":memory:")
        conn.row_factory = sqlite3.Row
        conn.execute(
            "CREATE TABLE backup_history (id INTEGER PRIMARY KEY, filename TEXT, rel_path TEXT, size_bytes INTEGER, "
            "backup_type TEXT, created_by TEXT, created_at TEXT, notes TEXT)"
        )

        result = create_full_backup(conn, "MANUAL", "tester")

        with zipfile.ZipFile(backup_dir / result["filename"]) as archive:
            names = archive.namelist()
        self.assertIn("banco_de_dados/tec_estoque.db", names)
        self.assertIn("fotografias/stock-photo.jpg", names)
        self.assertIn("oficina_anexos/os-1/invoice.pdf", names)
        conn.close()

    def test_full_restore_recovers_workshop_orders_and_attachments(self):
        paths = ensure_tec_directories()
        backup_dir = Path(self.temp_dir.name) / "combined"
        set_backup_directory(str(backup_dir))
        db_path = get_db_path()
        attachment_path = Path(paths["oficina_anexos"]) / "os-1" / "invoice.pdf"
        attachment_path.parent.mkdir(parents=True)
        attachment_path.write_bytes(b"workshop attachment")

        conn = sqlite3.connect(str(db_path))
        conn.row_factory = sqlite3.Row
        conn.execute(
            "CREATE TABLE backup_history (id INTEGER PRIMARY KEY, filename TEXT, rel_path TEXT, size_bytes INTEGER, "
            "backup_type TEXT, created_by TEXT, created_at TEXT, notes TEXT)"
        )
        conn.execute("CREATE TABLE oficina_state (key TEXT PRIMARY KEY, value_json TEXT, updated_at TEXT)")
        conn.execute(
            "INSERT INTO oficina_state (key, value_json, updated_at) VALUES (?, ?, ?)",
            ("orders", json.dumps([{"id": "os-1", "rg": "RG-123"}]), "antes"),
        )
        conn.execute(
            "CREATE TABLE oficina_attachments (order_id TEXT, slot TEXT, file_name TEXT)"
        )
        conn.execute(
            "INSERT INTO oficina_attachments (order_id, slot, file_name) VALUES (?, ?, ?)",
            ("os-1", "EQUIP", "invoice.pdf"),
        )
        conn.commit()
        result = create_full_backup(conn, "MANUAL", "tester")
        archive_bytes = (backup_dir / result["filename"]).read_bytes()

        conn.execute(
            "UPDATE oficina_state SET value_json = ? WHERE key = 'orders'",
            (json.dumps([]),),
        )
        conn.commit()
        conn.close()
        attachment_path.unlink()

        restored = restore_full_backup(archive_bytes)

        self.assertTrue(restored["databaseRestored"])
        self.assertEqual(restored["filesRestored"], 1)
        self.assertEqual(attachment_path.read_bytes(), b"workshop attachment")
        check_conn = sqlite3.connect(str(db_path))
        rows = check_conn.execute("SELECT value_json FROM oficina_state WHERE key = 'orders'").fetchone()
        self.assertEqual(json.loads(rows[0]), [{"id": "os-1", "rg": "RG-123"}])
        self.assertEqual(
            tuple(check_conn.execute("SELECT order_id, slot FROM oficina_attachments").fetchone()),
            ("os-1", "EQUIP"),
        )
        check_conn.close()


if __name__ == "__main__":
    unittest.main()
