import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
import zipfile

from database import create_full_backup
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


if __name__ == "__main__":
    unittest.main()
