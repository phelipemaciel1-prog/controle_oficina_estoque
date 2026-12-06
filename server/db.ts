import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { hashPassword } from './auth.ts';
import { createSyncSnapshotBackup } from './backup.ts';
import { ensureTecDirectories, writeSystemLog } from './paths.ts';

export const APP_VERSION = '2.6.0';
export const CURRENT_SCHEMA_VERSION = 2;

export interface LogSmartSeedRecord {
  STA: string;
  CDD: string;
  'Data Estoque': string;
  HU: string;
  Contrato: string;
  RG: string;
  NF: string;
  OS: string;
  Equipamento: string;
  'Descrição': string;
  Endereco: string;
  Quantidade: number;
  Reservado: number;
  Saldo: number;
  Status: string;
  'Condição': string;
  'Data Fabricação': string;
  Logomarca: string;
  Etiqueta: string;
  Patrimonio: string;
  Voltagem: string;
  Legenda: string;
  'Cliente Nacional': string;
  Canal: string;
  Conectividade: string;
}

export const DEFAULT_USER_COLUMNS = ['cdd', 'rg', 'logomarca', 'modelo', 'etiqueta', 'status', 'condicao', 'data_estoque'];

export const ALL_EQUIPMENT_COLUMNS = [
  { key: 'cdd', label: 'CDD', logSmartKey: 'CDD' },
  { key: 'rg', label: 'RG', logSmartKey: 'RG' },
  { key: 'logomarca', label: 'Logomarca', logSmartKey: 'Logomarca' },
  { key: 'modelo', label: 'Modelo', logSmartKey: 'Equipamento' },
  { key: 'etiqueta', label: 'Etiqueta', logSmartKey: 'Etiqueta' },
  { key: 'status', label: 'Status', logSmartKey: 'Status' },
  { key: 'condicao', label: 'Condição', logSmartKey: 'Condição' },
  { key: 'data_estoque', label: 'Data Entrada Estoque', logSmartKey: 'Data Estoque' },
  { key: 'descricao', label: 'Descrição', logSmartKey: 'Descrição' },
  { key: 'endereco', label: 'Endereço', logSmartKey: 'Endereco' },
  { key: 'patrimonio', label: 'Patrimônio', logSmartKey: 'Patrimonio' },
  { key: 'voltagem', label: 'Voltagem', logSmartKey: 'Voltagem' },
  { key: 'nf', label: 'NF Log Smart', logSmartKey: 'NF' },
  { key: 'os', label: 'OS', logSmartKey: 'OS' },
  { key: 'hu', label: 'HU', logSmartKey: 'HU' },
  { key: 'contrato', label: 'Contrato', logSmartKey: 'Contrato' },
  { key: 'sta', label: 'STA', logSmartKey: 'STA' },
  { key: 'data_fabricacao', label: 'Data Fabricação', logSmartKey: 'Data Fabricação' },
  { key: 'quantidade', label: 'Quantidade', logSmartKey: 'Quantidade' },
  { key: 'reservado', label: 'Reservado', logSmartKey: 'Reservado' },
  { key: 'saldo', label: 'Saldo', logSmartKey: 'Saldo' },
  { key: 'legenda', label: 'Legenda', logSmartKey: 'Legenda' },
  { key: 'cliente_nacional', label: 'Cliente Nacional', logSmartKey: 'Cliente Nacional' },
  { key: 'canal', label: 'Canal', logSmartKey: 'Canal' },
  { key: 'conectividade', label: 'Conectividade', logSmartKey: 'Conectividade' },
];

let dbInstance: Database.Database | null = null;

export function getDbPath(): string {
  const paths = ensureTecDirectories();
  return path.join(paths.banco_de_dados, 'tec_estoque.db');
}

export function normalizePtSql(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function getDb(): Database.Database {
  if (!dbInstance) {
    const dbPath = getDbPath();
    const hadExistingDb = fs.existsSync(dbPath) && fs.statSync(dbPath).size > 4096;
    dbInstance = new Database(dbPath);
    dbInstance.pragma('journal_mode = WAL');
    dbInstance.pragma('foreign_keys = ON');
    dbInstance.function('NORM_PT', { deterministic: true }, normalizePtSql);
    initializeSchema(dbInstance, hadExistingDb);
    seedInitialDatabase(dbInstance);
  }
  return dbInstance;
}

export function reopenDb(): Database.Database {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore close errors
    }
    dbInstance = null;
  }
  return getDb();
}

export function recordAuditLog(
  db: Database.Database,
  opts: {
    module: 'ESTOQUE' | 'OFICINA' | 'INVENTARIO' | 'IMPORTACAO' | 'FISCAL' | 'SISTEMA' | 'USUARIOS';
    action: string;
    entityRg?: string;
    entityId?: string | number;
    summary: string;
    details?: unknown;
    userId?: number | null;
    userName: string;
  }
): void {
  try {
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO audit_logs (module, action, entity_rg, entity_id, summary, details_json, user_id, user_name, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      opts.module,
      opts.action,
      String(opts.entityRg || ''),
      opts.entityId !== undefined && opts.entityId !== null ? String(opts.entityId) : '',
      opts.summary,
      JSON.stringify(opts.details || {}),
      opts.userId ?? null,
      opts.userName || 'Sistema',
      now
    );
  } catch {
    // Non-blocking audit write
  }
}

export function initializeSchema(db: Database.Database, hadExistingDb = false): void {
  // Check existing schema version BEFORE running migrations on an existing DB
  if (hadExistingDb) {
    try {
      const hasSettings = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='app_settings'")
        .get();
      let storedSchemaVersion = 0;
      if (hasSettings) {
        const verRow = db.prepare("SELECT value_json FROM app_settings WHERE key = 'schema_version'").get() as
          | { value_json: string }
          | undefined;
        if (verRow) {
          storedSchemaVersion = Number(JSON.parse(verRow.value_json)) || 0;
        }
      }
      if (storedSchemaVersion < CURRENT_SCHEMA_VERSION) {
        createSyncSnapshotBackup(
          db,
          'Sistema (Pré-Migração)',
          `Backup automático pré-migração v${storedSchemaVersion} -> v${CURRENT_SCHEMA_VERSION}`
        );
      }
    } catch (err) {
      writeSystemLog('WARN', 'Aviso ao criar backup pré-migração', { error: String(err) });
    }
  }

  db.exec(`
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

    CREATE INDEX IF NOT EXISTS idx_equipments_active ON equipments(is_active);
    CREATE INDEX IF NOT EXISTS idx_equipments_cdd ON equipments(cdd);
    CREATE INDEX IF NOT EXISTS idx_equipments_status ON equipments(status);
    CREATE INDEX IF NOT EXISTS idx_equipments_logomarca ON equipments(logomarca);
    CREATE INDEX IF NOT EXISTS idx_equipments_etiqueta ON equipments(etiqueta);

    CREATE TABLE IF NOT EXISTS observations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      equipment_rg TEXT NOT NULL,
      content TEXT NOT NULL,
      author_id INTEGER,
      author_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_observations_rg ON observations(equipment_rg);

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

    CREATE INDEX IF NOT EXISTS idx_movements_rg ON movement_logs(equipment_rg);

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

    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_module ON audit_logs(module);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_rg ON audit_logs(entity_rg);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_name);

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

    CREATE INDEX IF NOT EXISTS idx_attachments_rg ON attachments(equipment_rg);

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

    CREATE INDEX IF NOT EXISTS idx_fiscal_rg ON fiscal_records(equipment_rg);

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

    CREATE INDEX IF NOT EXISTS idx_import_diffs_version ON import_diffs(version_id);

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

    CREATE INDEX IF NOT EXISTS idx_inv_scans_inv ON inventory_scans(inventory_id);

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

    CREATE INDEX IF NOT EXISTS idx_inv_dups_inv ON inventory_duplicate_logs(inventory_id);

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
  `);

  // Additive migrations on equipments
  const equipCols = db.prepare('PRAGMA table_info(equipments)').all() as Array<{ name: string }>;
  const colNames = new Set(equipCols.map((c) => c.name));
  if (!colNames.has('cliente_nacional')) {
    db.exec(`ALTER TABLE equipments ADD COLUMN cliente_nacional TEXT NOT NULL DEFAULT ''`);
    if (colNames.has('cliente') && colNames.has('nacional')) {
      db.exec(`
        UPDATE equipments
        SET cliente_nacional = CASE WHEN COALESCE(cliente, '') != '' THEN cliente ELSE 'Não' END,
            canal = CASE WHEN nacional IN ('On', 'Off') THEN nacional ELSE canal END
        WHERE cliente_nacional = ''
      `);
    }
  } else if (colNames.has('cliente') && colNames.has('nacional')) {
    db.exec(`
      UPDATE equipments
      SET cliente_nacional = CASE WHEN COALESCE(cliente, '') != '' THEN cliente ELSE 'Não' END,
          canal = CASE WHEN nacional IN ('On', 'Off') AND canal IN ('Não', 'Sim', '') THEN nacional ELSE canal END
      WHERE cliente_nacional = ''
    `);
  }

  if (!colNames.has('tag_type')) {
    db.exec(`ALTER TABLE equipments ADD COLUMN tag_type TEXT NOT NULL DEFAULT ''`);
  }
  if (!colNames.has('tag_comment')) {
    db.exec(`ALTER TABLE equipments ADD COLUMN tag_comment TEXT NOT NULL DEFAULT ''`);
  }
  if (!colNames.has('tag_highlight')) {
    db.exec(`ALTER TABLE equipments ADD COLUMN tag_highlight INTEGER NOT NULL DEFAULT 0`);
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_equipments_tag_type ON equipments(tag_type)');

  // Additive migrations on inventory_scans
  const scanCols = new Set(
    (db.prepare('PRAGMA table_info(inventory_scans)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!scanCols.has('review_status')) {
    db.exec(`ALTER TABLE inventory_scans ADD COLUMN review_status TEXT NOT NULL DEFAULT 'CONFIRMADO'`);
  }
  if (!scanCols.has('duplicate_count')) {
    db.exec(`ALTER TABLE inventory_scans ADD COLUMN duplicate_count INTEGER NOT NULL DEFAULT 0`);
  }
  if (!scanCols.has('last_duplicate_at')) {
    db.exec(`ALTER TABLE inventory_scans ADD COLUMN last_duplicate_at TEXT`);
  }
  if (!scanCols.has('last_duplicate_by')) {
    db.exec(`ALTER TABLE inventory_scans ADD COLUMN last_duplicate_by TEXT`);
  }
  if (!scanCols.has('override_reason')) {
    db.exec(`ALTER TABLE inventory_scans ADD COLUMN override_reason TEXT NOT NULL DEFAULT ''`);
  }

  // Additive migrations on oficina_attachments
  const ofAttCols = new Set(
    (db.prepare('PRAGMA table_info(oficina_attachments)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!ofAttCols.has('rg')) {
    db.exec(`ALTER TABLE oficina_attachments ADD COLUMN rg TEXT NOT NULL DEFAULT ''`);
  }
  if (!ofAttCols.has('uploaded_by')) {
    db.exec(`ALTER TABLE oficina_attachments ADD COLUMN uploaded_by TEXT NOT NULL DEFAULT 'Sistema'`);
  }
  if (!ofAttCols.has('created_at')) {
    db.exec(`ALTER TABLE oficina_attachments ADD COLUMN created_at TEXT NOT NULL DEFAULT ''`);
  }

  // Additive migrations on inventories (brand_filter, status_filter, condition_filter)
  const invCols = new Set(
    (db.prepare('PRAGMA table_info(inventories)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!invCols.has('brand_filter')) {
    db.exec(`ALTER TABLE inventories ADD COLUMN brand_filter TEXT NOT NULL DEFAULT 'TODOS'`);
  }
  if (!invCols.has('status_filter')) {
    db.exec(`ALTER TABLE inventories ADD COLUMN status_filter TEXT NOT NULL DEFAULT 'TODOS'`);
  }
  if (!invCols.has('condition_filter')) {
    db.exec(`ALTER TABLE inventories ADD COLUMN condition_filter TEXT NOT NULL DEFAULT 'TODOS'`);
  }

  const prefRows = db
    .prepare("SELECT user_id, value_json FROM user_preferences WHERE pref_key = 'visible_columns'")
    .all() as Array<{ user_id: number; value_json: string }>;
  const updPref = db.prepare("UPDATE user_preferences SET value_json = ? WHERE user_id = ? AND pref_key = 'visible_columns'");
  for (const row of prefRows) {
    try {
      const cols = JSON.parse(row.value_json);
      if (Array.isArray(cols) && (cols.includes('cliente') || cols.includes('nacional'))) {
        const mapped = Array.from(
          new Set(cols.map((c: string) => (c === 'cliente' || c === 'nacional' ? 'cliente_nacional' : c)))
        );
        updPref.run(JSON.stringify(mapped), row.user_id);
      }
    } catch {
      // ignore invalid json
    }
  }

  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO app_settings (key, value_json, updated_at)
    VALUES ('schema_version', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
  `).run(JSON.stringify(CURRENT_SCHEMA_VERSION), now);
}

export function seedInitialDatabase(db: Database.Database): void {
  const now = new Date().toISOString();

  const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  if (userCount === 0) {
    const insertUser = db.prepare(`
      INSERT INTO users (username, full_name, password_hash, role, permissions_json, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, NULL, 1, ?, ?)
    `);
    insertUser.run('admin', 'Administrador TEC', hashPassword('tec1234'), 'ADMINISTRADOR', now, now);
    insertUser.run('supervisor', 'Supervisor Oficina', hashPassword('sup1234'), 'SUPERVISOR', now, now);
    insertUser.run('operador', 'Operador Estoque', hashPassword('op1234'), 'OPERADOR', now, now);
    insertUser.run('consulta', 'Consulta Estoque', hashPassword('con1234'), 'CONSULTA', now, now);
  }

  const upsertSettingIfAbsent = db.prepare(
    'INSERT OR IGNORE INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)'
  );

  upsertSettingIfAbsent.run(
    'company',
    JSON.stringify({
      name: 'REFRIMAXX - BRASÍLIA · Oficina TEC',
      cnpj: '',
      address: '',
      phone: '',
      logoDataUrl: '',
    }),
    now
  );
  upsertSettingIfAbsent.run(
    'theme',
    JSON.stringify({
      mode: 'light',
      primary: '#1E40AF',
      secondary: '#0F766E',
      background: '#F4F5F7',
      surface: '#FFFFFF',
      menuBg: '#FFFFFF',
      buttonBg: '#1E40AF',
    }),
    now
  );
  upsertSettingIfAbsent.run(
    'inventory_rules',
    JSON.stringify({
      blockDuplicates: true,
      allowUnregisteredRegistration: true,
      requireConferenceBeforeApply: true,
      weeklyDay: 'Segunda-feira',
      quarterlyReminderDays: 90,
    }),
    now
  );
  upsertSettingIfAbsent.run(
    'backup_config',
    JSON.stringify({
      autoDailyEnabled: true,
      autoHour: '23:00',
      retentionCount: 14,
      lastAutoBackupDate: '',
    }),
    now
  );
  upsertSettingIfAbsent.run(
    'alerts_config',
    JSON.stringify({
      maintenanceAlertDays: 7,
      lowPartThreshold: 2,
    }),
    now
  );
  upsertSettingIfAbsent.run(
    'https_config',
    JSON.stringify({
      enabled: true,
      port: 3443,
    }),
    now
  );
  upsertSettingIfAbsent.run('current_version', JSON.stringify(APP_VERSION), now);

  const companyRow = db.prepare("SELECT value_json FROM app_settings WHERE key = 'company'").get() as
    | { value_json: string }
    | undefined;
  if (companyRow) {
    try {
      const parsed = JSON.parse(companyRow.value_json);
      if (parsed && typeof parsed.address === 'string' && parsed.address.trim() === 'Brasília / Gama - DF') {
        parsed.address = '';
        db.prepare("UPDATE app_settings SET value_json = ?, updated_at = ? WHERE key = 'company'").run(
          JSON.stringify(parsed),
          now
        );
      }
    } catch {
      // ignore invalid json
    }
  }

  const equipCount = (db.prepare('SELECT COUNT(*) as c FROM equipments').get() as { c: number }).c;
  if (equipCount === 0) {
    const seedPath = path.resolve(process.cwd(), 'server', 'seed_logsmart.json');
    if (fs.existsSync(seedPath)) {
      const rawText = fs.readFileSync(seedPath, 'utf8');
      const records: LogSmartSeedRecord[] = JSON.parse(rawText);

      const statusColors: Record<string, { color: string; isScrap?: boolean; isBlocked?: boolean }> = {
        'Disponível': { color: '#15803D' },
        'Aguardando OS de Reprocesso': { color: '#D97706' },
        'Aguardando Check List': { color: '#0369A1' },
        'Reservado': { color: '#6D28D9' },
        'BLOQUEADO': { color: '#DC2626', isBlocked: true },
        'Descartado': { color: '#475569', isScrap: true },
        'Laudo Reprovado': { color: '#B91C1C' },
        'Aguardando Aprovação de Descarte': { color: '#9A3412', isScrap: true },
        'Em manutenção': { color: '#C2410C' },
        'Sucata': { color: '#334155', isScrap: true },
      };

      const conditionColors: Record<string, string> = {
        'Liberado': '#15803D',
        'Em manutenção': '#D97706',
        'Retrabalhado': '#0369A1',
        'Retido Hub': '#7C3AED',
        'Descarte': '#475569',
        'Bloqueado': '#DC2626',
        'Novo': '#059669',
        'Sucata': '#334155',
      };

      const insertCatalog = db.prepare(`
        INSERT OR IGNORE INTO catalogs (catalog_type, name, color, metadata_json, sort_order, is_active)
        VALUES (?, ?, ?, ?, ?, 1)
      `);

      Object.entries(statusColors).forEach(([name, meta], idx) => {
        insertCatalog.run('STATUS', name, meta.color, JSON.stringify(meta), idx + 1);
      });
      Object.entries(conditionColors).forEach(([name, color], idx) => {
        insertCatalog.run('CONDICAO', name, color, '{}', idx + 1);
      });

      const brands = new Set<string>();
      const cdds = new Set<string>();
      const models = new Set<string>();

      const insertVersion = db.prepare(`
        INSERT INTO import_versions (version_number, filename, stored_path, total_rows, status, summary_json, uploaded_by, created_at, approved_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const versionInfo = insertVersion.run(
        1,
        'relatorioEstoque.pdf (Carga Inicial Oficial)',
        'relatorioEstoque_4820efe9.pdf',
        records.length,
        'APROVADA',
        JSON.stringify({ novos: records.length, ausentes: 0, alterados: 0 }),
        'Administrador TEC',
        now,
        now
      );
      const versionId = Number(versionInfo.lastInsertRowid);

      const insertEquip = db.prepare(`
        INSERT INTO equipments (
          rg, cdd, logomarca, modelo, etiqueta, status, condicao, sta, data_estoque, hu,
          contrato, nf, os, descricao, endereco, quantidade, reservado, saldo, data_fabricacao,
          patrimonio, voltagem, legenda, cliente_nacional, canal, conectividade,
          logsmart_raw_json, tec_overrides_json, locked_fields_json, custom_fields_json,
          source_version_id, is_active, created_at, updated_at, updated_by
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, '{}', '[]', '{}',
          ?, 1, ?, ?, 'Carga Inicial PDF'
        )
      `);

      const insertMovement = db.prepare(`
        INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
        VALUES (?, 'CARGA_INICIAL', 'Equipamento carregado na base inicial do Log Smart (v1)', '{}', 1, 'Administrador TEC', ?)
      `);

      const runTx = db.transaction(() => {
        for (const row of records) {
          if (row.Logomarca) brands.add(row.Logomarca);
          if (row.CDD) cdds.add(row.CDD);
          if (row.Equipamento) models.add(row.Equipamento);
          if (row.Status && !statusColors[row.Status]) {
            insertCatalog.run('STATUS', row.Status, '#475569', '{}', 99);
          }
          if (row['Condição'] && !conditionColors[row['Condição']]) {
            insertCatalog.run('CONDICAO', row['Condição'], '#475569', '{}', 99);
          }

          insertEquip.run(
            row.RG,
            row.CDD || '',
            row.Logomarca || '',
            row.Equipamento || '',
            row.Etiqueta || '',
            row.Status || 'Disponível',
            row['Condição'] || '',
            row.STA || '',
            row['Data Estoque'] || '',
            row.HU || '',
            row.Contrato || '',
            row.NF || '',
            row.OS || '',
            row['Descrição'] || '',
            row.Endereco || '',
            Number(row.Quantidade ?? 1),
            Number(row.Reservado ?? 0),
            Number(row.Saldo ?? 1),
            row['Data Fabricação'] || '',
            row.Patrimonio || '',
            row.Voltagem || '',
            row.Legenda || '',
            row['Cliente Nacional'] || '',
            row.Canal || '',
            row.Conectividade || '',
            JSON.stringify(row),
            versionId,
            now,
            now
          );
          insertMovement.run(row.RG, now);
        }

        let i = 1;
        for (const b of Array.from(brands).sort()) {
          insertCatalog.run('MARCA', b, '#334155', '{}', i++);
        }
        i = 1;
        for (const c of Array.from(cdds).sort()) {
          insertCatalog.run('CDD', c, '#1E40AF', '{}', i++);
        }
        i = 1;
        for (const m of Array.from(models).sort()) {
          insertCatalog.run('MODELO', m, '#475569', '{}', i++);
        }
      });

      runTx();
      writeSystemLog('INFO', `Carga inicial concluída com ${records.length} equipamentos.`);
    }
  }

  syncEquipmentCatalogs(db);
}

export function syncEquipmentCatalogs(db: Database.Database): void {
  const defaultConditions: Array<[string, string]> = [
    ['Liberado', '#15803D'],
    ['Em manutenção', '#D97706'],
    ['Retrabalhado', '#0369A1'],
    ['Retido Hub', '#7C3AED'],
    ['Descarte', '#475569'],
    ['Bloqueado', '#DC2626'],
    ['Novo', '#059669'],
    ['Sucata', '#334155'],
  ];
  const insertCat = db.prepare(`
    INSERT OR IGNORE INTO catalogs (catalog_type, name, color, metadata_json, sort_order, is_active)
    VALUES (?, ?, ?, ?, ?, 1)
  `);
  for (const [name, color] of defaultConditions) {
    const existsLower = db
      .prepare('SELECT id FROM catalogs WHERE catalog_type = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))')
      .get('CONDICAO', name);
    if (!existsLower) {
      insertCat.run('CONDICAO', name, color, '{}', 99);
    }
  }

  // Seed default editable Stock Markings (MARCACAO_ESTOQUE) if table has none for that type
  const existingMarkingsCount = (
    db.prepare("SELECT COUNT(*) as c FROM catalogs WHERE catalog_type = 'MARCACAO_ESTOQUE'").get() as { c: number }
  ).c;
  if (existingMarkingsCount === 0) {
    const defaultMarkings: Array<[string, string, string, number]> = [
      ['Saída em Contingência', '#D97706', 'SAIDA_CONTINGENCIA', 1],
      ['Outras Saídas', '#7C3AED', 'OUTRAS_SAIDAS', 2],
      ['Em Análise', '#0891B2', 'EM_ANALISE', 3],
    ];
    for (const [name, color, code, order] of defaultMarkings) {
      insertCat.run('MARCACAO_ESTOQUE', name, color, JSON.stringify({ code }), order);
    }
  }

  // Seed default editable Oficina catalogs (situations + pareceres) if none exist
  const existingOfSit = (
    db.prepare("SELECT COUNT(*) as c FROM catalogs WHERE catalog_type = 'OFICINA_SITUACAO'").get() as { c: number }
  ).c;
  if (existingOfSit === 0) {
    const sits: Array<[string, string, number]> = [
      ['ORÇAMENTO APROVADO', '#15803D', 1],
      ['AGUARDANDO APROVAÇÃO', '#D97706', 2],
      ['EM MANUTENÇÃO', '#1D4ED8', 3],
      ['AGUARDANDO PEÇA', '#7C3AED', 4],
      ['CONCLUÍDA', '#0F766E', 5],
      ['REPROVADO / SUCATA', '#DC2626', 6],
    ];
    for (const [name, color, order] of sits) {
      insertCat.run('OFICINA_SITUACAO', name, color, '{}', order);
    }
  }

  const pairs: Array<{ col: 'condicao' | 'status' | 'cdd' | 'logomarca' | 'modelo'; type: string; color: string }> = [
    { col: 'condicao', type: 'CONDICAO', color: '#475569' },
    { col: 'status', type: 'STATUS', color: '#475569' },
    { col: 'cdd', type: 'CDD', color: '#1E40AF' },
    { col: 'logomarca', type: 'MARCA', color: '#334155' },
    { col: 'modelo', type: 'MODELO', color: '#475569' },
  ];

  for (const { col, type, color } of pairs) {
    const distinctRows = db
      .prepare(`SELECT DISTINCT TRIM(${col}) as val FROM equipments WHERE is_active = 1 AND TRIM(${col}) != ''`)
      .all() as Array<{ val: string }>;
    for (const r of distinctRows) {
      const existsLower = db
        .prepare('SELECT id FROM catalogs WHERE catalog_type = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))')
        .get(type, r.val);
      if (!existsLower) {
        insertCat.run(type, r.val, color, '{}', 99);
      }
    }
  }
}

