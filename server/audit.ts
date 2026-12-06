import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import AdmZip from 'adm-zip';
import Database from 'better-sqlite3';
import { getTecPaths } from './paths.ts';

export type AuditConfig = {
  companyName: string;
  questions: Record<string, boolean>;
  labels: Record<string, string>;
  pdfAccentColor: string;
  pdfLogoDataUrl: string;
};

export const DEFAULT_AUDIT_CONFIG: AuditConfig = {
  companyName: 'AUDITORIA REFRIMAXX (CAMPO)',
  questions: {
    facade: true, product: true, connections: true, connectionsClean: true,
    labels: true, labelsCorrect: true, customerSatisfied: true,
    customerContact: true, lastAsepsisDate: true, ticketNumber: true, observations: true,
  },
  labels: {
    visitDate: 'Data da visita', pdvName: 'Nome do PDV', address: 'Endereço', cnpj: 'CNPJ',
    responsible: 'Nome do responsável', phone: 'Telefone', facade: 'Foto da fachada',
    product: 'Foto do produto', connections: 'Foto das conexões / mangueiras',
    connectionsClean: 'Conexões / mangueiras estão limpas?', labels: 'Foto das etiquetas',
    labelsCorrect: 'Etiquetas estão no local correto?', customerSatisfied: 'Cliente satisfeito?',
    customerContact: 'Contato do cliente', lastAsepsisDate: 'Data da última assepsia',
    ticketNumber: 'Chamado', observations: 'Observações', auditorReport: 'Laudo do auditor',
    complementaryFiles: 'Arquivos complementares (PDF)', identitySection: 'Identificação do PDV',
    checklistSection: 'Checklist da auditoria', reportSection: 'Laudo do auditor',
    complementaryFilesSection: 'Arquivos complementares', photosSection: 'Registro fotográfico',
    photosContinuation: 'Registro fotográfico (continuação)', reportSubtitle: 'RELATÓRIO DE AUDITORIA DE CAMPO',
    dataSection: 'DADOS', checklistNameColumn: 'VERIFICAÇÃO', checklistValueColumn: 'RESULTADO',
    auditor: 'Auditor', generatedAt: 'Gerado em', page: 'Página',
  },
  pdfAccentColor: '#1e4073',
  pdfLogoDataUrl: '',
};

type AuditConfigPatch = Partial<Omit<AuditConfig, 'questions' | 'labels'>> & {
  questions?: Record<string, boolean>;
  labels?: Record<string, string>;
};

function mergeAuditConfig(stored: AuditConfigPatch, updates: AuditConfigPatch = {}): AuditConfig {
  return {
    ...DEFAULT_AUDIT_CONFIG,
    ...stored,
    ...updates,
    questions: {
      ...DEFAULT_AUDIT_CONFIG.questions,
      ...stored.questions,
      ...updates.questions,
    },
    labels: {
      ...DEFAULT_AUDIT_CONFIG.labels,
      ...stored.labels,
      ...updates.labels,
    },
  };
}

export function auditDirectory(): string {
  const defaultDir = path.join(getTecPaths().root, 'auditoria_campo_refrimaxx');
  const marker = path.join(getTecPaths().root, 'auditoria_campo_refrimaxx_location.json');
  try {
    const configured = JSON.parse(fs.readFileSync(marker, 'utf8')).directory;
    if (typeof configured === 'string' && path.isAbsolute(configured)) return path.resolve(configured);
  } catch { /* use the independent default directory */ }
  return defaultDir;
}

function openAuditDb(directory = auditDirectory()): Database.Database {
  fs.mkdirSync(path.join(directory, 'attachments'), { recursive: true });
  const db = new Database(path.join(directory, 'audit.db'));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(`CREATE TABLE IF NOT EXISTS audit_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT, visit_date TEXT NOT NULL, pdv_name TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '', cnpj TEXT NOT NULL DEFAULT '', responsible TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '', answers_json TEXT NOT NULL DEFAULT '{}', created_by TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  ); CREATE TABLE IF NOT EXISTS audit_config (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS audit_attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, record_id INTEGER NOT NULL, filename TEXT NOT NULL,
    stored_name TEXT NOT NULL, mime_type TEXT NOT NULL, FOREIGN KEY(record_id) REFERENCES audit_records(id) ON DELETE CASCADE
  );`);
  db.prepare('INSERT OR IGNORE INTO audit_config(key, value_json) VALUES (?, ?)').run('config', JSON.stringify(DEFAULT_AUDIT_CONFIG));
  return db;
}

export function getAuditConfig() {
  const directory = auditDirectory();
  const db = openAuditDb(directory);
  const row = db.prepare("SELECT value_json FROM audit_config WHERE key = 'config'").get() as { value_json: string };
  db.close();
  return { config: mergeAuditConfig(JSON.parse(row.value_json)), directory };
}

export function saveAuditConfig(config: AuditConfigPatch) {
  const directory = auditDirectory();
  const db = openAuditDb(directory);
  const row = db.prepare("SELECT value_json FROM audit_config WHERE key = 'config'").get() as { value_json: string };
  const stored = JSON.parse(row.value_json) as AuditConfigPatch;
  db.prepare("INSERT INTO audit_config(key, value_json) VALUES ('config', ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json")
    .run(JSON.stringify(mergeAuditConfig(stored, config)));
  db.close();
}

export function listAuditRecords(filters: { from?: string; to?: string; pdv?: string } = {}) {
  const db = openAuditDb();
  const rows = db.prepare(`SELECT * FROM audit_records
    WHERE (? = '' OR visit_date >= ?) AND (? = '' OR visit_date <= ?)
    AND (? = '' OR pdv_name LIKE '%' || ? || '%') ORDER BY visit_date DESC, id DESC`)
    .all(filters.from || '', filters.from || '', filters.to || '', filters.to || '', filters.pdv || '', filters.pdv || '') as Array<Record<string, any>>;
  const result = rows.map((row) => ({
    id: row.id, visitDate: row.visit_date, pdvName: row.pdv_name, address: row.address,
    cnpj: row.cnpj, responsible: row.responsible, phone: row.phone,
    answers: JSON.parse(row.answers_json), createdBy: row.created_by, createdAt: row.created_at,
    attachments: db
      .prepare('SELECT id, filename, mime_type FROM audit_attachments WHERE record_id = ? ORDER BY id')
      .all(row.id) as Array<{ id: number; filename: string; mime_type: string }>,
  }));
  db.close();
  return result;
}

export function saveAuditRecord(input: any, actor: string) {
  const attachments = (input.attachments || []).filter((file: any) => file?.data && typeof file.data === 'string').map((file: any) => {
    const mimeType = String(file.type || '').toLowerCase();
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'].includes(mimeType)) {
      throw new Error('Anexe uma foto JPEG, PNG, WebP, GIF ou arquivo PDF.');
    }
    const bytes = Buffer.from(file.data.replace(/^data:[^,]+,/, ''), 'base64');
    if (bytes.length > 10 * 1024 * 1024) throw new Error('Cada foto deve ter no máximo 10 MB.');
    return {
      bytes, mimeType, filename: String(file.name || 'foto'),
      stored: `${crypto.randomUUID()}${path.extname(String(file.name || '').replace(/[^\w.-]/g, '_')).slice(0, 12)}`,
    };
  });
  const db = openAuditDb();
  const now = new Date().toISOString();
  const values = [input.visitDate || new Date().toISOString().slice(0, 10), input.pdvName || '', input.address || '',
    input.cnpj || '', input.responsible || '', input.phone || '', JSON.stringify(input.answers || {})];
  const id = Number(input.id || 0);
  const directory = auditDirectory();
  const writtenFiles: string[] = [];
  try {
    return db.transaction(() => {
      let recordId = id;
      if (recordId) {
        db.prepare(`UPDATE audit_records SET visit_date=?, pdv_name=?, address=?, cnpj=?, responsible=?, phone=?,
          answers_json=?, updated_at=? WHERE id=?`).run(...values, now, recordId);
        if (!db.prepare('SELECT id FROM audit_records WHERE id=?').get(recordId)) throw new Error('Auditoria não encontrada.');
      } else {
        const result = db.prepare(`INSERT INTO audit_records (visit_date,pdv_name,address,cnpj,responsible,phone,answers_json,created_by,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?)`).run(...values, actor, now, now);
        recordId = Number(result.lastInsertRowid);
      }
      for (const file of attachments) {
        const filepath = path.join(directory, 'attachments', file.stored);
        fs.writeFileSync(filepath, file.bytes, { flag: 'wx' });
        writtenFiles.push(filepath);
        db.prepare('INSERT INTO audit_attachments(record_id,filename,stored_name,mime_type) VALUES (?,?,?,?)')
          .run(recordId, file.filename, file.stored, file.mimeType);
      }
      return recordId;
    })();
  } catch (error) {
    for (const filepath of writtenFiles) fs.rmSync(filepath, { force: true });
    throw error;
  } finally {
    db.close();
  }
}

export function getAuditAttachment(id: number) {
  const db = openAuditDb();
  const row = db.prepare('SELECT filename,stored_name,mime_type FROM audit_attachments WHERE id=?').get(id) as any;
  db.close();
  if (!row) return null;
  return { ...row, path: path.join(auditDirectory(), 'attachments', row.stored_name) };
}

export function createAuditBackup() {
  const directory = auditDirectory();
  const db = openAuditDb(directory);
  db.pragma('wal_checkpoint(TRUNCATE)');
  db.close();
  const backupDirectory = path.join(directory, 'backups');
  fs.mkdirSync(backupDirectory, { recursive: true });
  const filename = `auditoria_${new Date().toISOString().replace(/[:.]/g, '-')}.zip`;
  const archive = new AdmZip();
  archive.addLocalFile(path.join(directory, 'audit.db'));
  const attachments = path.join(directory, 'attachments');
  if (fs.existsSync(attachments)) archive.addLocalFolder(attachments, 'attachments');
  archive.writeZip(path.join(backupDirectory, filename));
  return { filename, path: backupDirectory };
}

export function moveAuditDirectory(newDirectory: string) {
  if (!path.isAbsolute(newDirectory)) throw new Error('Informe um caminho absoluto.');
  const target = path.resolve(newDirectory);
  if (target === path.parse(target).root) throw new Error('Escolha uma pasta específica.');
  const source = auditDirectory();
  const isWithin = (base: string, candidate: string) => {
    const relative = path.relative(base, candidate);
    return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
  };
  if (source !== target && (isWithin(source, target) || isWithin(target, source))) {
    throw new Error('A pasta da auditoria não pode conter nem ficar dentro da pasta atual.');
  }
  if (source !== target && fs.existsSync(source)) {
    const sourceDbPath = path.join(source, 'audit.db');
    const targetDbPath = path.join(target, 'audit.db');
    const sourceDb = openAuditDb(source);
    sourceDb.pragma('wal_checkpoint(TRUNCATE)');
    sourceDb.close();
    if (fs.existsSync(targetDbPath) && fs.existsSync(sourceDbPath) &&
        !fs.readFileSync(sourceDbPath).equals(fs.readFileSync(targetDbPath))) {
      throw new Error('O destino já contém outro banco de auditoria; nenhum dado foi substituído.');
    }
    fs.mkdirSync(target, { recursive: true });
    const copy = (from: string, to: string) => {
      for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
        const src = path.join(from, entry.name), dest = path.join(to, entry.name);
        if (entry.isDirectory()) { fs.mkdirSync(dest, { recursive: true }); copy(src, dest); }
        else if (['audit.db-wal', 'audit.db-shm', 'audit.db-journal'].includes(entry.name)) continue;
        else if (entry.name === 'audit.db' && fs.existsSync(dest)) continue;
        else if (!fs.existsSync(dest)) fs.copyFileSync(src, dest);
        else if (fs.readFileSync(src).compare(fs.readFileSync(dest)) !== 0) throw new Error(`Arquivo conflitante no destino: ${entry.name}`);
      }
    };
    copy(source, target);
    const verify = new Database(path.join(target, 'audit.db'));
    const integrity = verify.pragma('integrity_check', { simple: true });
    verify.close();
    if (integrity !== 'ok') throw new Error('A cópia do banco de auditoria não passou na validação.');
  }
  fs.mkdirSync(target, { recursive: true });
  const marker = path.join(getTecPaths().root, 'auditoria_campo_refrimaxx_location.json');
  fs.writeFileSync(marker, JSON.stringify({ directory: target }, null, 2), 'utf8');
  return target;
}
