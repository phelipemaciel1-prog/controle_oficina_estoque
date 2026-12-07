import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import type Database from 'better-sqlite3';
import { getDb, getDbPath, reopenDb } from './db.ts';
import {
  ensureTecDirectories,
  getBackupDirectory,
  resolveBackupHistoryPath,
  writeSystemLog,
} from './paths.ts';

const BACKUP_FOLDERS = [
  'fotografias',
  'documentos',
  'planilhas',
  'inventarios',
  'relatorios',
  'configuracoes',
  'oficina_anexos',
  'certs',
] as const;

export function createSyncSnapshotBackup(
  db: Database.Database,
  actorName: string,
  notes: string
): { filename: string; sizeBytes: number; createdAt: string } {
  const paths = ensureTecDirectories();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `tec_backup_auto_${stamp}_${Math.floor(Math.random() * 900 + 100)}.zip`;
  const zipPath = path.join(getBackupDirectory(), filename);
  const dbPath = getDbPath();
  fs.mkdirSync(path.dirname(zipPath), { recursive: true });

  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    // ignore wal checkpoint warning
  }

  const zip = new AdmZip();
  if (fs.existsSync(dbPath)) {
    zip.addLocalFile(dbPath, 'banco_de_dados', 'tec_estoque.db');
  }

  for (const folder of BACKUP_FOLDERS) {
    const absFolder = path.join(paths.root, folder);
    if (fs.existsSync(absFolder)) {
      zip.addLocalFolder(absFolder, folder);
    }
  }

  const manifest = {
    app: 'ESTOQUE TEC. MOVIMENTAÇÃO',
    version: '2.8.10',
    createdAt: new Date().toISOString(),
    createdBy: actorName,
    backupType: 'AUTOMATICO',
    notes,
  };
  zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
  zip.writeZip(zipPath);

  const stats = fs.statSync(zipPath);
  const now = new Date().toISOString();
  try {
    db.prepare(`
      INSERT INTO backup_history (filename, rel_path, size_bytes, backup_type, created_by, created_at, notes)
      VALUES (?, ?, ?, 'AUTOMATICO', ?, ?, ?)
    `).run(filename, zipPath, stats.size, actorName, now, notes);
    applyBackupRetention(db);
  } catch {
    // Table might not exist yet during very first migration; file backup is still safely on disk
  }
  writeSystemLog('INFO', `Backup automático criado: ${filename}`, { notes, sizeBytes: stats.size });
  return { filename, sizeBytes: stats.size, createdAt: now };
}

export async function createFullBackup(
  db: Database.Database,
  backupType: 'MANUAL' | 'AUTOMATICO',
  actorName: string,
  notes = ''
) {
  const paths = ensureTecDirectories();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const suffix = Math.floor(Math.random() * 900_000 + 100_000);
  const filename = `tec_backup_${stamp}_${suffix}.zip`;
  const backupDirectory = getBackupDirectory();
  const zipPath = path.join(backupDirectory, filename);
  const tempDbCopy = path.join(backupDirectory, `tmp_${stamp}_${suffix}.db`);
  fs.mkdirSync(backupDirectory, { recursive: true });
  const equipCount = (db.prepare('SELECT COUNT(*) as c FROM equipments WHERE is_active = 1').get() as { c: number }).c;
  const manifest = {
    app: 'ESTOQUE TEC. MOVIMENTAÇÃO',
    version: '2.8.10',
    createdAt: new Date().toISOString(),
    createdBy: actorName,
    backupType,
    activeEquipments: equipCount,
  };
  try {
    await db.backup(tempDbCopy);
    const zip = new AdmZip();
    zip.addLocalFile(tempDbCopy, 'banco_de_dados', 'tec_estoque.db');

    for (const folder of BACKUP_FOLDERS) {
      const absFolder = path.join(paths.root, folder);
      if (fs.existsSync(absFolder)) {
        zip.addLocalFolder(absFolder, folder);
      }
    }

    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
    zip.writeZip(zipPath);
  } catch (err) {
    if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
    throw err;
  } finally {
    if (fs.existsSync(tempDbCopy)) fs.unlinkSync(tempDbCopy);
  }

  const stats = fs.statSync(zipPath);
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO backup_history (filename, rel_path, size_bytes, backup_type, created_by, created_at, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(filename, zipPath, stats.size, backupType, actorName, now, notes);

  applyBackupRetention(db);
  writeSystemLog('INFO', `Backup ${backupType} criado: ${filename}`, { sizeBytes: stats.size });

  return {
    filename,
    sizeBytes: stats.size,
    createdAt: now,
    backupType,
    manifest,
  };
}

export function applyBackupRetention(db: Database.Database): void {
  const row = db.prepare("SELECT value_json FROM app_settings WHERE key = 'backup_config'").get() as
    | { value_json: string }
    | undefined;
  let retention = 14;
  if (row) {
    try {
      const cfg = JSON.parse(row.value_json);
      if (Number(cfg.retentionCount) >= 3) retention = Number(cfg.retentionCount);
    } catch {
      // default retention
    }
  }

  const autoRows = db
    .prepare("SELECT id, filename, rel_path FROM backup_history WHERE backup_type = 'AUTOMATICO' ORDER BY created_at DESC")
    .all() as Array<{ id: number; filename: string; rel_path: string }>;

  if (autoRows.length > retention) {
    const excess = autoRows.slice(retention);
    for (const item of excess) {
      let target: string;
      try {
        target = resolveBackupHistoryPath(item.filename, item.rel_path);
      } catch (err) {
        writeSystemLog('ERROR', 'Caminho de backup inválido durante a retenção', {
          filename: item.filename,
          error: String(err),
        });
        continue;
      }
      try {
        if (!fs.existsSync(path.dirname(target))) continue;
        if (fs.existsSync(target)) fs.unlinkSync(target);
        db.prepare('DELETE FROM backup_history WHERE id = ?').run(item.id);
      } catch (err) {
        writeSystemLog('ERROR', 'Falha ao remover backup antigo por retenção', {
          filename: item.filename,
          error: String(err),
        });
      }
    }
  }
}

export function inspectBackupZip(buffer: Buffer) {
  const zip = new AdmZip(buffer);
  const entries = zip.getEntries();
  const entryNames = entries.map((e) => e.entryName);
  const hasDb = entryNames.some((n) => n === 'banco_de_dados/tec_estoque.db');
  const manifestEntry = zip.getEntry('manifest.json');
  if (!hasDb) {
    throw new Error('Arquivo inválido: banco_de_dados/tec_estoque.db não encontrado no pacote ZIP.');
  }
  let manifest: Record<string, unknown> = {};
  if (manifestEntry) {
    manifest = JSON.parse(manifestEntry.getData().toString('utf8'));
  }
  return {
    valid: true,
    totalEntries: entries.length,
    hasDatabase: hasDb,
    manifest,
  };
}

export async function restoreFromBackupBuffer(buffer: Buffer, actorName: string) {
  const check = inspectBackupZip(buffer);
  const currentDb = getDb();
  await createFullBackup(currentDb, 'MANUAL', actorName, 'Snapshot automático pré-restauração');

  const paths = ensureTecDirectories();
  const zip = new AdmZip(buffer);
  const dbEntry = zip.getEntry('banco_de_dados/tec_estoque.db');
  if (!dbEntry) {
    throw new Error('Banco SQLite ausente no arquivo de backup.');
  }

  // Close current SQLite connection before replacing file
  currentDb.close();
  const dbPath = getDbPath();
  for (const suffix of ['', '-wal', '-shm']) {
    const p = `${dbPath}${suffix}`;
    if (fs.existsSync(p)) {
      fs.unlinkSync(p);
    }
  }
  fs.writeFileSync(dbPath, dbEntry.getData());

  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    const normalized = entry.entryName.replace(/\\/g, '/');
    const folder = normalized.split('/')[0];
    if (!BACKUP_FOLDERS.includes(folder as (typeof BACKUP_FOLDERS)[number])) continue;
    const targetPath = path.resolve(paths.root, normalized);
    if (!targetPath.startsWith(path.resolve(paths.root) + path.sep)) continue;
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, entry.getData());
  }

  reopenDb();
  writeSystemLog('INFO', `Backup restaurado por ${actorName}`, check.manifest);
  return check;
}

export function startBackupScheduler(): NodeJS.Timeout {
  return setInterval(async () => {
    try {
      const db = getDb();
      const row = db.prepare("SELECT value_json FROM app_settings WHERE key = 'backup_config'").get() as
        | { value_json: string }
        | undefined;
      if (!row) return;
      const cfg = JSON.parse(row.value_json);
      if (!cfg.autoDailyEnabled) return;

      const now = new Date();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      if (cfg.lastAutoBackupDate === today) return;

      const [targetHourStr, targetMinStr] = String(cfg.autoHour || '23:00').split(':');
      const targetHour = Number(targetHourStr ?? 23);
      const targetMin = Number(targetMinStr ?? 0);

      if (now.getHours() > targetHour || (now.getHours() === targetHour && now.getMinutes() >= targetMin)) {
        await createFullBackup(db, 'AUTOMATICO', 'Agendador Diário', 'Backup automático diário');
        cfg.lastAutoBackupDate = today;
        db.prepare("UPDATE app_settings SET value_json = ?, updated_at = ? WHERE key = 'backup_config'").run(
          JSON.stringify(cfg),
          now.toISOString()
        );
      }
    } catch (err) {
      writeSystemLog('ERROR', 'Falha no agendador de backup automático', { error: String(err) });
    }
  }, 60_000);
}
