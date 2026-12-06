import 'dotenv/config';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import express from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import {
  ALL_PERMISSIONS,
  auditorMayAccessPath,
  type AuthenticatedRequest,
  extractTokenFromRequest,
  generateSessionToken,
  hashPassword,
  mayJoinSync,
  requireAdmin,
  requireAnyPermission,
  requirePermission,
  resolveEffectivePermissions,
  ROLE_DEFAULT_PERMISSIONS,
  type UserRole,
  type PermissionKey,
  verifyPassword,
} from './server/auth.ts';
import { getWorkshopOrderRgs, normalizeOrderRgForLookup } from './src/oficina/utils/orderIntegration.ts';
import type { ServiceOrder } from './src/oficina/types.ts';
import {
  createFullBackup,
  createSyncSnapshotBackup,
  inspectBackupZip,
  restoreFromBackupBuffer,
  startBackupScheduler,
} from './server/backup.ts';
import {
  ALL_EQUIPMENT_COLUMNS,
  APP_VERSION,
  DEFAULT_USER_COLUMNS,
  getDb,
  recordAuditLog,
  reopenDb,
  syncEquipmentCatalogs,
} from './server/db.ts';
import { ensureLocalHttpsCertificate, getLanIpv4Addresses } from './server/httpsCert.ts';
import {
  ensureTecDirectories,
  copyTecDataDirectory,
  getBackupDirectory,
  getTecPaths,
  renameFileWithoutOverwrite,
  resolveBackupHistoryPath,
  resolveSafeSubpath,
  setBackupDirectory,
  writeSystemLog,
} from './server/paths.ts';
import {
  getRemoteTunnelConfig,
  getRemoteTunnelStatus,
  installCloudflaredBinary,
  saveRemoteTunnelConfig,
  startRemoteTunnel,
  stopRemoteTunnel,
} from './server/tunnel.ts';
import {
  approveAllImportVersionDiffs,
  createLogSmartImportVersion,
  resolveImportDiff,
} from './server/xlsxDiff.ts';
import {
  createAuditBackup,
  getAuditConfig,
  getAuditAttachment,
  listAuditRecords,
  moveAuditDirectory,
  saveAuditConfig,
  saveAuditRecord,
} from './server/audit.ts';

const AVAILABLE_PORTS = [3000, 5000, 8000, 8080, 8888];

function getConfiguredServerPort(): number {
  const paths = ensureTecDirectories();
  const cfgFile = path.join(paths.configuracoes, 'server_config.json');
  if (fs.existsSync(cfgFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
      const p = Number(parsed?.port);
      if (Number.isInteger(p) && p >= 1024 && p <= 65535) return p;
    } catch {
      // ignore invalid config
    }
  }
  return 3000;
}

const PORT = Number(process.env.PORT || getConfiguredServerPort() || 3000);

const app = express();
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

const uploadMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 250 * 1024 * 1024 },
});

ensureTecDirectories();
getDb();

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
let httpsServer: https.Server | null = null;
let wssHttps: WebSocketServer | null = null;

function broadcastSync(domain: string, action: string, entityId?: string | number, actor?: string) {
  const payload = JSON.stringify({
    type: 'sync',
    domain,
    action,
    entityId: entityId ?? null,
    actor: actor || 'Sistema',
    timestamp: new Date().toISOString(),
  });
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
  if (wssHttps) {
    for (const client of wssHttps.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  }
}

function authorizeSyncSocket(socket: WebSocket, request: http.IncomingMessage) {
  const token = new URL(request.url || '/', 'http://localhost').searchParams.get('token') || '';
  const row = getDb().prepare(`
    SELECT u.role, u.is_active, s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?
  `).get(token) as { role: UserRole; is_active: number; expires_at: string } | undefined;
  if (!row || !row.is_active || new Date(row.expires_at).getTime() < Date.now() || !mayJoinSync(row.role)) {
    socket.close(1008, 'Acesso WebSocket não autorizado.');
    return;
  }
  socket.send(JSON.stringify({ type: 'connected', timestamp: new Date().toISOString() }));
}

wss.on('connection', authorizeSyncSocket);

wss.on('error', (err) => {
  console.error('[TEC] Erro no WebSocketServer:', err.message);
});

// Authentication middleware for /api/* except login & public bootstrap
function authenticateMiddleware(req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) {
  const token = extractTokenFromRequest(req);
  if (!token) {
    res.status(401).json({ error: 'Autenticação necessária.' });
    return;
  }

  const db = getDb();
  const row = db
    .prepare(`
      SELECT s.token, s.expires_at, u.id, u.username, u.full_name, u.role, u.permissions_json, u.is_active
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token = ?
    `)
    .get(token) as
    | {
        token: string;
        expires_at: string;
        id: number;
        username: string;
        full_name: string;
        role: UserRole;
        permissions_json: string | null;
        is_active: number;
      }
    | undefined;

  if (!row) {
    res.status(401).json({ error: 'Sessão inválida ou expirada.' });
    return;
  }

  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    res.status(401).json({ error: 'Sessão expirada. Faça login novamente.' });
    return;
  }

  if (!row.is_active) {
    res.status(403).json({ error: 'Usuário bloqueado pelo administrador.' });
    return;
  }

  req.authToken = token;
  req.user = {
    id: row.id,
    username: row.username,
    full_name: row.full_name,
    role: row.role,
    permissions: resolveEffectivePermissions(row.role, row.permissions_json),
    is_active: Boolean(row.is_active),
  };

  next();
}

app.use('/api', (req, res, next) => {
  const apiPath = req.originalUrl.split('?')[0].replace(/^\/api/, '');
  if (apiPath === '/auth/login' || apiPath === '/settings/bootstrap') return next();
  const token = extractTokenFromRequest(req);
  if (!token) return next();
  const row = getDb().prepare(`SELECT u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?`).get(token) as
    | { role: UserRole } | undefined;
  if (row?.role === 'AUDITOR' && !auditorMayAccessPath(apiPath)) {
    res.status(403).json({ error: 'O perfil Auditor possui acesso exclusivo ao módulo Auditoria Campo.' });
    return;
  }
  next();
});

function requireAuditAccess(req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) {
  if (
    !req.user ||
    (!['ADMINISTRADOR', 'SUPERVISOR', 'AUDITOR'].includes(req.user.role) &&
      !req.user.permissions.includes('view_audit'))
  ) {
    res.status(403).json({ error: 'Permissão insuficiente para acessar Auditoria Campo.' });
    return;
  }
  next();
}

app.get('/api/audit/config', authenticateMiddleware, requireAuditAccess, (_req, res) => {
  res.json(getAuditConfig());
});
app.put('/api/audit/config', authenticateMiddleware, requireAuditAccess, (req: AuthenticatedRequest, res) => {
  if (!['ADMINISTRADOR', 'SUPERVISOR'].includes(req.user!.role)) {
    res.status(403).json({ error: 'Somente Administrador ou Supervisor pode configurar a auditoria.' });
    return;
  }
  saveAuditConfig(req.body);
  res.json({ ok: true });
});
app.put('/api/audit/directory', authenticateMiddleware, requireAuditAccess, (req: AuthenticatedRequest, res) => {
  if (!['ADMINISTRADOR', 'SUPERVISOR'].includes(req.user!.role)) {
    res.status(403).json({ error: 'Somente Administrador ou Supervisor pode alterar a pasta da auditoria.' });
    return;
  }
  try { res.json({ directory: moveAuditDirectory(String(req.body.directory || '')) }); }
  catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : 'Falha ao mover auditoria.' }); }
});
app.get('/api/audit/records', authenticateMiddleware, requireAuditAccess, (req, res) => {
  res.json({ records: listAuditRecords({ from: String(req.query.from || ''), to: String(req.query.to || ''), pdv: String(req.query.pdv || '') }) });
});
app.post('/api/audit/backup', authenticateMiddleware, requireAuditAccess, (req: AuthenticatedRequest, res) => {
  if (!['ADMINISTRADOR', 'SUPERVISOR'].includes(req.user!.role)) {
    res.status(403).json({ error: 'Somente Administrador ou Supervisor pode criar backups.' });
    return;
  }
  try { res.status(201).json(createAuditBackup()); }
  catch (error) { res.status(500).json({ error: error instanceof Error ? error.message : 'Falha no backup.' }); }
});
app.post('/api/audit/records', authenticateMiddleware, requireAuditAccess, (req: AuthenticatedRequest, res) => {
  try {
    const id = saveAuditRecord(req.body, req.user!.full_name);
    res.status(201).json({ id });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Falha ao salvar auditoria.' });
  }
});
app.get('/api/audit/attachments/:id', authenticateMiddleware, requireAuditAccess, (req, res) => {
  const attachment = getAuditAttachment(Number(req.params.id));
  if (!attachment || !fs.existsSync(attachment.path)) { res.status(404).json({ error: 'Foto não encontrada.' }); return; }
  res.type(attachment.mime_type).sendFile(path.resolve(attachment.path));
});

// Public bootstrap (theme + company name/logo for login screen)
app.get('/api/settings/bootstrap', (_req, res) => {
  const db = getDb();
  const rows = db.prepare("SELECT key, value_json FROM app_settings WHERE key IN ('company', 'theme')").all() as Array<{
    key: string;
    value_json: string;
  }>;
  const result: Record<string, unknown> = {};
  for (const r of rows) {
    try {
      result[r.key] = JSON.parse(r.value_json);
    } catch {
      result[r.key] = {};
    }
  }
  res.json(result);
});

// Login / Logout / Me
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body as { username?: string; password?: string };
  if (!username || !password) {
    res.status(400).json({ error: 'Informe usuário e senha.' });
    return;
  }

  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?)').get(username.trim()) as
    | {
        id: number;
        username: string;
        full_name: string;
        password_hash: string;
        role: UserRole;
        permissions_json: string | null;
        is_active: number;
      }
    | undefined;

  if (!user || !verifyPassword(password, user.password_hash)) {
    res.status(401).json({ error: 'Usuário ou senha inválidos.' });
    return;
  }

  if (!user.is_active) {
    res.status(403).json({ error: 'Usuário bloqueado. Procure um administrador.' });
    return;
  }

  const token = generateSessionToken();
  const now = new Date();
  const expires = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  db.prepare('INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
    token,
    user.id,
    expires.toISOString(),
    now.toISOString()
  );

  writeSystemLog('INFO', `Login realizado: ${user.username}`);

  res.json({
    token,
    user: {
      id: user.id,
      username: user.username,
      full_name: user.full_name,
      role: user.role,
      permissions: resolveEffectivePermissions(user.role, user.permissions_json),
      is_active: true,
    },
  });
});

app.post('/api/auth/logout', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
  if (req.authToken) {
    getDb().prepare('DELETE FROM sessions WHERE token = ?').run(req.authToken);
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

// User Preferences (Columns order, visibility, presets)
app.get('/api/preferences/columns', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const row = db
    .prepare("SELECT value_json FROM user_preferences WHERE user_id = ? AND pref_key = 'table_columns'")
    .get(req.user!.id) as { value_json: string } | undefined;

  if (!row) {
    res.json({
      visibleColumns: DEFAULT_USER_COLUMNS,
      columnOrder: ALL_EQUIPMENT_COLUMNS.map((c) => c.key),
      presets: [],
    });
    return;
  }

  try {
    res.json(JSON.parse(row.value_json));
  } catch {
    res.json({
      visibleColumns: DEFAULT_USER_COLUMNS,
      columnOrder: ALL_EQUIPMENT_COLUMNS.map((c) => c.key),
      presets: [],
    });
  }
});

app.put('/api/preferences/columns', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
  const { visibleColumns, columnOrder, presets } = req.body as {
    visibleColumns?: string[];
    columnOrder?: string[];
    presets?: Array<{ id: string; name: string; columns: string[] }>;
  };

  const payload = {
    visibleColumns: Array.isArray(visibleColumns) && visibleColumns.length > 0 ? visibleColumns : DEFAULT_USER_COLUMNS,
    columnOrder: Array.isArray(columnOrder) && columnOrder.length > 0 ? columnOrder : ALL_EQUIPMENT_COLUMNS.map((c) => c.key),
    presets: Array.isArray(presets) ? presets : [],
  };

  const now = new Date().toISOString();
  getDb()
    .prepare(`
      INSERT INTO user_preferences (user_id, pref_key, value_json, updated_at)
      VALUES (?, 'table_columns', ?, ?)
      ON CONFLICT(user_id, pref_key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
    `)
    .run(req.user!.id, JSON.stringify(payload), now);

  res.json(payload);
});

app.get('/api/preferences/theme', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
  const row = getDb()
    .prepare("SELECT value_json FROM user_preferences WHERE user_id = ? AND pref_key = 'user_theme'")
    .get(req.user!.id) as { value_json: string } | undefined;
  if (!row) {
    res.json({ theme: null });
    return;
  }
  try {
    res.json({ theme: JSON.parse(row.value_json) });
  } catch {
    res.json({ theme: null });
  }
});

app.put('/api/preferences/theme', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
  const payload = req.body && typeof req.body === 'object' ? req.body : {};
  const now = new Date().toISOString();
  getDb()
    .prepare(`
      INSERT INTO user_preferences (user_id, pref_key, value_json, updated_at)
      VALUES (?, 'user_theme', ?, ?)
      ON CONFLICT(user_id, pref_key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
    `)
    .run(req.user!.id, JSON.stringify(payload), now);
  res.json({ ok: true, theme: payload });
});

// Equipments listing, KPIs & search
const ALLOWED_SORT_COLUMNS = new Set([
  'cdd',
  'rg',
  'logomarca',
  'modelo',
  'etiqueta',
  'status',
  'condicao',
  'data_estoque',
  'data_fabricacao',
  'patrimonio',
  'voltagem',
  'nf',
  'os',
  'hu',
  'endereco',
  'updated_at',
]);

app.get('/api/equipments', authenticateMiddleware, requirePermission('view_stock'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const q = String(req.query.q || '').trim();
  const cdd = String(req.query.cdd || '').trim();
  const status = String(req.query.status || '').trim();
  const condicao = String(req.query.condicao || '').trim();
  const logomarca = String(req.query.logomarca || '').trim();
  const tagFilter = String(req.query.tagFilter || '').trim();
  const scrapOnly = req.query.scrapOnly === '1' || req.query.scrapOnly === 'true';
  const pendingFiscalOnly = req.query.pendingFiscalOnly === '1' || req.query.pendingFiscalOnly === 'true';
  const sortRaw = String(req.query.sort || 'rg');
  const sort = ALLOWED_SORT_COLUMNS.has(sortRaw) ? sortRaw : 'rg';
  const dir = String(req.query.dir || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
  const fetchAll = req.query.all === '1' || req.query.all === 'true';
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(200, Math.max(10, Number(req.query.pageSize || 50)));

  const whereParts: string[] = ['e.is_active = 1'];
  const params: unknown[] = [];

  if (q) {
    const normQ = q
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    const like = `%${normQ}%`;
    whereParts.push('(NORM_PT(e.rg) LIKE ? OR NORM_PT(e.etiqueta) LIKE ? OR NORM_PT(e.modelo) LIKE ? OR NORM_PT(e.logomarca) LIKE ? OR NORM_PT(e.patrimonio) LIKE ? OR NORM_PT(e.descricao) LIKE ? OR NORM_PT(e.nf) LIKE ? OR NORM_PT(e.os) LIKE ? OR NORM_PT(e.hu) LIKE ? OR NORM_PT(e.tag_comment) LIKE ?)');
    params.push(like, like, like, like, like, like, like, like, like, like);
  }
  if (cdd && cdd !== 'TODOS') {
    whereParts.push('NORM_PT(e.cdd) = NORM_PT(?)');
    params.push(cdd);
  }
  if (status && status !== 'TODOS') {
    whereParts.push('NORM_PT(e.status) = NORM_PT(?)');
    params.push(status);
  }
  if (condicao && condicao !== 'TODOS') {
    if (condicao === 'SEM_CONDICAO') {
      whereParts.push("TRIM(COALESCE(e.condicao, '')) = ''");
    } else {
      whereParts.push('NORM_PT(e.condicao) = NORM_PT(?)');
      params.push(condicao);
    }
  }
  if (logomarca && logomarca !== 'TODOS') {
    whereParts.push('NORM_PT(e.logomarca) = NORM_PT(?)');
    params.push(logomarca);
  }
  if (tagFilter && tagFilter !== 'TODOS') {
    if (tagFilter === 'MARCADOS') {
      whereParts.push("TRIM(COALESCE(e.tag_type, '')) != ''");
    } else if (tagFilter === 'SEM_MARCACAO') {
      whereParts.push("TRIM(COALESCE(e.tag_type, '')) = ''");
    } else {
      whereParts.push('e.tag_type = ?');
      params.push(tagFilter);
    }
  }
  if (scrapOnly) {
    whereParts.push(
      "(NORM_PT(e.status) LIKE '%descart%' OR NORM_PT(e.status) LIKE '%sucat%' OR NORM_PT(e.condicao) LIKE '%sucat%')"
    );
  }
  if (pendingFiscalOnly) {
    whereParts.push(`(
      NOT EXISTS (
        SELECT 1 FROM fiscal_records fr1
        WHERE fr1.equipment_rg = e.rg AND fr1.nf_type = 'RETORNO' AND fr1.status IN ('Conferida', 'Documento anexado', 'Emitida', 'Não se aplica')
      )
      OR NOT EXISTS (
        SELECT 1 FROM fiscal_records fr2
        WHERE fr2.equipment_rg = e.rg AND fr2.nf_type = 'ARMAZENAGEM' AND fr2.status IN ('Conferida', 'Documento anexado', 'Emitida', 'Não se aplica')
      )
    )`);
  }

  const whereSql = whereParts.join(' AND ');

  const totalRow = db.prepare(`SELECT COUNT(*) as total FROM equipments e WHERE ${whereSql}`).get(...params) as {
    total: number;
  };

  let itemsQuery = `
    SELECT e.*,
      (SELECT COUNT(*) FROM observations o WHERE o.equipment_rg = e.rg) as obs_count,
      (SELECT COUNT(*) FROM attachments a WHERE a.equipment_rg = e.rg) as attachment_count,
      (SELECT status FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_status,
      (SELECT nf_number FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'RETORNO' ORDER BY fr.id DESC LIMIT 1) as nf_retorno_num,
      (SELECT status FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'ARMAZENAGEM' ORDER BY fr.id DESC LIMIT 1) as nf_armazenagem_status,
      (SELECT nf_number FROM fiscal_records fr WHERE fr.equipment_rg = e.rg AND fr.nf_type = 'ARMAZENAGEM' ORDER BY fr.id DESC LIMIT 1) as nf_armazenagem_num
    FROM equipments e
    WHERE ${whereSql}
    ORDER BY e.${sort} ${dir}, e.id ASC
  `;

  let items: unknown[];
  if (fetchAll) {
    items = db.prepare(itemsQuery).all(...params);
  } else {
    const offset = (page - 1) * pageSize;
    items = db.prepare(`${itemsQuery} LIMIT ? OFFSET ?`).all(...params, pageSize, offset);
  }
  let workshopScanError = '';
  let workshopOrderRgs = new Set<string>();
  try {
    const state = db
      .prepare("SELECT value_json FROM oficina_state WHERE key = 'orders'")
      .get() as { value_json: string } | undefined;
    if (state) {
      const orders: unknown = JSON.parse(state.value_json);
      if (!Array.isArray(orders)) {
        throw new Error('A lista de OS da Oficina não é válida.');
      }
      const validOrders = orders.filter(
        (order): order is ServiceOrder =>
          typeof order === 'object' && order !== null && !Array.isArray(order)
      );
      workshopOrderRgs = getWorkshopOrderRgs(validOrders);
    }
  } catch (error) {
    workshopScanError = `Não foi possível verificar as OS da Oficina: ${
      error instanceof Error ? error.message : 'erro desconhecido'
    }`;
  }
  items = (items as Array<Record<string, unknown>>).map((item) => ({
    ...item,
    in_workshop: workshopOrderRgs.has(normalizeOrderRgForLookup(String(item.rg || ''))),
  }));

  // Build non-status WHERE clause so status KPI cards match active search/CDD/condition/brand/tag/scrap/fiscal filters
  const nonStatusWhereParts: string[] = ['e.is_active = 1'];
  const nonStatusParams: unknown[] = [];
  if (q) {
    const normQ = q
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    const like = `%${normQ}%`;
    nonStatusWhereParts.push('(NORM_PT(e.rg) LIKE ? OR NORM_PT(e.etiqueta) LIKE ? OR NORM_PT(e.modelo) LIKE ? OR NORM_PT(e.logomarca) LIKE ? OR NORM_PT(e.patrimonio) LIKE ? OR NORM_PT(e.descricao) LIKE ? OR NORM_PT(e.nf) LIKE ? OR NORM_PT(e.os) LIKE ? OR NORM_PT(e.hu) LIKE ? OR NORM_PT(e.tag_comment) LIKE ?)');
    nonStatusParams.push(like, like, like, like, like, like, like, like, like, like);
  }
  if (cdd && cdd !== 'TODOS') {
    nonStatusWhereParts.push('NORM_PT(e.cdd) = NORM_PT(?)');
    nonStatusParams.push(cdd);
  }
  if (condicao && condicao !== 'TODOS') {
    if (condicao === 'SEM_CONDICAO') {
      nonStatusWhereParts.push("TRIM(COALESCE(e.condicao, '')) = ''");
    } else {
      nonStatusWhereParts.push('NORM_PT(e.condicao) = NORM_PT(?)');
      nonStatusParams.push(condicao);
    }
  }
  if (logomarca && logomarca !== 'TODOS') {
    nonStatusWhereParts.push('NORM_PT(e.logomarca) = NORM_PT(?)');
    nonStatusParams.push(logomarca);
  }
  if (tagFilter && tagFilter !== 'TODOS') {
    if (tagFilter === 'MARCADOS') {
      nonStatusWhereParts.push("TRIM(COALESCE(e.tag_type, '')) != ''");
    } else if (tagFilter === 'SEM_MARCACAO') {
      nonStatusWhereParts.push("TRIM(COALESCE(e.tag_type, '')) = ''");
    } else {
      nonStatusWhereParts.push('e.tag_type = ?');
      nonStatusParams.push(tagFilter);
    }
  }
  if (scrapOnly) {
    nonStatusWhereParts.push(
      "(NORM_PT(e.status) LIKE '%descart%' OR NORM_PT(e.status) LIKE '%sucat%' OR NORM_PT(e.condicao) LIKE '%sucat%')"
    );
  }
  if (pendingFiscalOnly) {
    nonStatusWhereParts.push(`(
      NOT EXISTS (
        SELECT 1 FROM fiscal_records fr1
        WHERE fr1.equipment_rg = e.rg AND fr1.nf_type = 'RETORNO' AND fr1.status IN ('Conferida', 'Documento anexado', 'Emitida', 'Não se aplica')
      )
      OR NOT EXISTS (
        SELECT 1 FROM fiscal_records fr2
        WHERE fr2.equipment_rg = e.rg AND fr2.nf_type = 'ARMAZENAGEM' AND fr2.status IN ('Conferida', 'Documento anexado', 'Emitida', 'Não se aplica')
      )
    )`);
  }
  const nonStatusSql = nonStatusWhereParts.join(' AND ');

  const statusCounts = db
    .prepare(`SELECT e.status, COUNT(*) as count FROM equipments e WHERE ${nonStatusSql} GROUP BY e.status ORDER BY count DESC`)
    .all(...nonStatusParams) as Array<{ status: string; count: number }>;

  const cddCounts = db
    .prepare(`SELECT e.cdd, COUNT(*) as count FROM equipments e WHERE ${nonStatusSql} GROUP BY e.cdd ORDER BY e.cdd ASC`)
    .all(...nonStatusParams) as Array<{ cdd: string; count: number }>;

  const filteredTotal = (
    db.prepare(`SELECT COUNT(*) as c FROM equipments e WHERE ${nonStatusSql}`).get(...nonStatusParams) as { c: number }
  ).c;

  const totalActive = (db.prepare('SELECT COUNT(*) as c FROM equipments WHERE is_active = 1').get() as { c: number }).c;

  res.json({
    items,
    workshopScanError,
    total: totalRow.total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(totalRow.total / pageSize)),
    summary: {
      totalActive,
      filteredTotal,
      statusCounts,
      cddCounts,
    },
  });
});

// Create single equipment
app.post('/api/equipments', authenticateMiddleware, requireAnyPermission(['create_stock', 'edit_stock']), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const body = req.body as Record<string, unknown>;
  const rg = String(body.rg || '').trim();
  if (!rg) {
    res.status(400).json({ error: 'O campo RG é obrigatório.' });
    return;
  }

  const existing = db.prepare('SELECT id, is_active FROM equipments WHERE rg = ?').get(rg) as
    | { id: number; is_active: number }
    | undefined;
  if (existing && existing.is_active === 1) {
    res.status(409).json({ error: `Já existe um equipamento ativo cadastrado com o RG ${rg}.` });
    return;
  }

  const now = new Date().toISOString();
  if (existing && existing.is_active === 0) {
    db.prepare(`
      UPDATE equipments SET
        cdd = ?, logomarca = ?, modelo = ?, etiqueta = ?, status = ?, condicao = ?,
        descricao = ?, endereco = ?, patrimonio = ?, voltagem = ?, nf = ?, os = ?, hu = ?,
        contrato = ?, sta = ?, data_estoque = ?, data_fabricacao = ?,
        custom_fields_json = ?, is_active = 1, updated_at = ?, updated_by = ?
      WHERE rg = ?
    `).run(
      String(body.cdd || ''),
      String(body.logomarca || ''),
      String(body.modelo || ''),
      String(body.etiqueta || ''),
      String(body.status || 'Disponível'),
      String(body.condicao || 'Em manutenção'),
      String(body.descricao || ''),
      String(body.endereco || ''),
      String(body.patrimonio || ''),
      String(body.voltagem || ''),
      String(body.nf || ''),
      String(body.os || ''),
      String(body.hu || ''),
      String(body.contrato || ''),
      String(body.sta || ''),
      String(body.data_estoque || now.slice(0, 10).split('-').reverse().join('/')),
      String(body.data_fabricacao || ''),
      JSON.stringify(body.custom_fields || {}),
      now,
      req.user!.full_name,
      rg
    );
  } else {
    db.prepare(`
      INSERT INTO equipments (
        rg, cdd, logomarca, modelo, etiqueta, status, condicao, sta, data_estoque, hu,
        contrato, nf, os, descricao, endereco, quantidade, reservado, saldo, data_fabricacao,
        patrimonio, voltagem, legenda, cliente_nacional, canal, conectividade,
        logsmart_raw_json, tec_overrides_json, locked_fields_json, custom_fields_json,
        is_active, created_at, updated_at, updated_by
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, 1, 0, 1, ?,
        ?, ?, ?, ?, ?, ?,
        '{}', '{}', '[]', ?,
        1, ?, ?, ?
      )
    `).run(
      rg,
      String(body.cdd || ''),
      String(body.logomarca || ''),
      String(body.modelo || ''),
      String(body.etiqueta || ''),
      String(body.status || 'Disponível'),
      String(body.condicao || 'Em manutenção'),
      String(body.sta || ''),
      String(body.data_estoque || now.slice(0, 10).split('-').reverse().join('/')),
      String(body.hu || ''),
      String(body.contrato || ''),
      String(body.nf || ''),
      String(body.os || ''),
      String(body.descricao || ''),
      String(body.endereco || ''),
      String(body.data_fabricacao || ''),
      String(body.patrimonio || ''),
      String(body.voltagem || ''),
      String(body.legenda || ''),
      String(body.cliente_nacional || 'Não'),
      String(body.canal || 'Off'),
      String(body.conectividade || 'Não'),
      JSON.stringify(body.custom_fields || {}),
      now,
      now,
      req.user!.full_name
    );
  }

  db.prepare(`
    INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
    VALUES (?, 'CADASTRO_MANUAL', 'Equipamento cadastrado manualmente no TEC', ?, ?, ?, ?)
  `).run(rg, JSON.stringify({ cdd: body.cdd, status: body.status }), req.user!.id, req.user!.full_name, now);

  recordAuditLog(db, {
    module: 'ESTOQUE',
    action: 'CADASTRO_EQUIPAMENTO',
    entityRg: rg,
    summary: `Equipamento RG ${rg} cadastrado manualmente (${String(body.modelo || '-')})`,
    userId: req.user!.id,
    userName: req.user!.full_name,
  });

  broadcastSync('equipments', 'create', rg, req.user!.full_name);
  res.status(201).json({ rg });
});

function getUnifiedRgData(db: ReturnType<typeof getDb>, rg: string) {
  const equipment = db.prepare('SELECT * FROM equipments WHERE rg = ?').get(rg);
  const observations = db
    .prepare('SELECT * FROM observations WHERE equipment_rg = ? ORDER BY created_at DESC, id DESC')
    .all(rg);
  const movements = db
    .prepare('SELECT * FROM movement_logs WHERE equipment_rg = ? ORDER BY created_at DESC, id DESC LIMIT 100')
    .all(rg);
  const attachments = db
    .prepare('SELECT * FROM attachments WHERE equipment_rg = ? ORDER BY created_at DESC, id DESC')
    .all(rg);
  const fiscalRecords = db
    .prepare('SELECT * FROM fiscal_records WHERE equipment_rg = ? ORDER BY nf_type ASC, created_at DESC')
    .all(rg);
  const inventoryHistory = db
    .prepare(`
      SELECT s.*, i.code as inventory_code, i.title as inventory_title, i.inventory_type
      FROM inventory_scans s
      JOIN inventories i ON i.id = s.inventory_id
      WHERE s.rg = ?
      ORDER BY s.scanned_at DESC
    `)
    .all(rg);
  const exits = db
    .prepare('SELECT * FROM exit_history WHERE equipment_rg = ? ORDER BY created_at DESC')
    .all(rg);

  let oficinaOrders: Array<Record<string, unknown>> = [];
  const ordersRow = db.prepare("SELECT value_json FROM oficina_state WHERE key = 'orders'").get() as
    | { value_json: string }
    | undefined;
  if (ordersRow) {
    try {
      const parsed = JSON.parse(ordersRow.value_json);
      if (Array.isArray(parsed)) {
        const targetNorm = rg.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
        oficinaOrders = parsed.filter((o) => {
          const orderRg = String((o as Record<string, unknown>)?.rg || '').trim();
          const orderNorm = orderRg.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
          return orderRg === rg || (targetNorm && orderNorm === targetNorm);
        });
      }
    } catch {
      // ignore invalid json
    }
  }

  const orderIds = oficinaOrders.map((o) => String(o.id || '')).filter(Boolean);
  let oficinaAttachments: Array<Record<string, unknown>> = [];
  if (orderIds.length > 0) {
    const placeholders = orderIds.map(() => '?').join(',');
    oficinaAttachments = db
      .prepare(
        `SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE order_id IN (${placeholders}) OR rg = ? ORDER BY uploaded_at DESC`
      )
      .all(...orderIds, rg) as Array<Record<string, unknown>>;
  } else {
    oficinaAttachments = db
      .prepare(
        'SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE rg = ? ORDER BY uploaded_at DESC'
      )
      .all(rg) as Array<Record<string, unknown>>;
  }

  return {
    equipment: equipment || null,
    observations,
    movements,
    attachments,
    fiscalRecords,
    inventoryHistory,
    exits,
    oficinaOrders,
    oficinaAttachments,
  };
}

// Unified RG Prontuario (Stock + Oficina + Attachments)
app.get('/api/equipments/:rg/unified', authenticateMiddleware, requireAnyPermission(['view_stock', 'view_oficina']), (req, res) => {
  const db = getDb();
  const rg = decodeURIComponent(String(req.params.rg)).trim();
  const data = getUnifiedRgData(db, rg);
  if (!data.equipment && data.oficinaOrders.length === 0) {
    res.status(404).json({ error: `Nenhum registro encontrado para o RG ${rg}.` });
    return;
  }
  res.json(data);
});

// Single equipment technical sheet
app.get('/api/equipments/:rg', authenticateMiddleware, requirePermission('view_stock'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rg = decodeURIComponent(String(req.params.rg));
  const data = getUnifiedRgData(db, rg);
  if (!data.equipment) {
    res.status(404).json({ error: `Equipamento RG ${rg} não encontrado.` });
    return;
  }

  res.json(data);
});

// Update single equipment
const EDITABLE_EQUIP_FIELDS = [
  'cdd',
  'logomarca',
  'modelo',
  'etiqueta',
  'status',
  'condicao',
  'sta',
  'data_estoque',
  'hu',
  'contrato',
  'nf',
  'os',
  'descricao',
  'endereco',
  'quantidade',
  'reservado',
  'saldo',
  'data_fabricacao',
  'patrimonio',
  'voltagem',
  'legenda',
  'cliente_nacional',
  'canal',
  'conectividade',
  'tag_type',
  'tag_comment',
  'tag_highlight',
];

app.put('/api/equipments/:rg', authenticateMiddleware, requirePermission('edit_stock'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rg = decodeURIComponent(String(req.params.rg));
  const existing = db.prepare('SELECT * FROM equipments WHERE rg = ?').get(rg) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: `Equipamento RG ${rg} não encontrado.` });
    return;
  }

  const body = req.body as Record<string, unknown>;
  let overrides: Record<string, unknown> = {};
  let lockedFields: string[] = [];
  let customFields: Record<string, unknown> = {};
  try {
    overrides = JSON.parse(String(existing.tec_overrides_json || '{}'));
    lockedFields = JSON.parse(String(existing.locked_fields_json || '[]'));
    customFields = JSON.parse(String(existing.custom_fields_json || '{}'));
  } catch {
    // ignore parse failures
  }

  const changes: Array<{ field: string; from: unknown; to: unknown }> = [];
  const setClauses: string[] = [];
  const params: unknown[] = [];

  for (const field of EDITABLE_EQUIP_FIELDS) {
    if (body[field] === undefined) continue;
    const prev = existing[field];
    const nextVal = body[field];
    if (String(prev ?? '') !== String(nextVal ?? '')) {
      changes.push({ field, from: prev, to: nextVal });
      setClauses.push(`${field} = ?`);
      params.push(nextVal);
      overrides[field] = nextVal;
      if (body.lockOverrides !== false && !lockedFields.includes(field)) {
        lockedFields.push(field);
      }
    }
  }

  if (body.custom_fields && typeof body.custom_fields === 'object') {
    customFields = { ...customFields, ...(body.custom_fields as Record<string, unknown>) };
    setClauses.push('custom_fields_json = ?');
    params.push(JSON.stringify(customFields));
  }

  if (Array.isArray(body.locked_fields)) {
    lockedFields = body.locked_fields.map(String);
  }

  const now = new Date().toISOString();
  setClauses.push('tec_overrides_json = ?', 'locked_fields_json = ?', 'updated_at = ?', 'updated_by = ?');
  params.push(JSON.stringify(overrides), JSON.stringify(lockedFields), now, req.user!.full_name, rg);

  db.prepare(`UPDATE equipments SET ${setClauses.join(', ')} WHERE rg = ?`).run(...params);

  if (changes.length > 0) {
    const summaryText = changes.map((c) => `${c.field}: "${c.from}" -> "${c.to}"`).join('; ');
    db.prepare(`
      INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
      VALUES (?, 'EDICAO_TEC', ?, ?, ?, ?, ?)
    `).run(rg, summaryText, JSON.stringify(changes), req.user!.id, req.user!.full_name, now);
    recordAuditLog(db, {
      module: 'ESTOQUE',
      action: 'EDICAO_EQUIPAMENTO',
      entityRg: rg,
      summary: summaryText,
      details: changes,
      userId: req.user!.id,
      userName: req.user!.full_name,
    });
  }

  broadcastSync('equipments', 'update', rg, req.user!.full_name);
  res.json({ ok: true, changes });
});

// Batch edit equipments
app.post('/api/equipments/batch-update', authenticateMiddleware, requirePermission('batch_edit'), (req: AuthenticatedRequest, res) => {
  const { rgs, updates, observation } = req.body as {
    rgs?: string[];
    updates?: Record<string, string>;
    observation?: string;
  };
  if (!Array.isArray(rgs) || rgs.length === 0) {
    res.status(400).json({ error: 'Selecione ao menos um equipamento.' });
    return;
  }

  const db = getDb();
  const now = new Date().toISOString();
  const allowedBatch = ['status', 'condicao', 'cdd', 'endereco', 'logomarca'];
  const fieldsToApply = Object.entries(updates || {}).filter(
    ([k, v]) => allowedBatch.includes(k) && v !== undefined && String(v).trim() !== ''
  );

  if (fieldsToApply.length === 0 && !observation?.trim()) {
    res.status(400).json({ error: 'Nenhuma alteração informada para edição em lote.' });
    return;
  }

  const tx = db.transaction(() => {
    for (const rg of rgs) {
      const existing = db.prepare('SELECT * FROM equipments WHERE rg = ? AND is_active = 1').get(rg) as
        | Record<string, unknown>
        | undefined;
      if (!existing) continue;

      if (fieldsToApply.length > 0) {
        let lockedFields: string[] = [];
        let overrides: Record<string, unknown> = {};
        try {
          lockedFields = JSON.parse(String(existing.locked_fields_json || '[]'));
          overrides = JSON.parse(String(existing.tec_overrides_json || '{}'));
        } catch {
          // ignore
        }
        const sets: string[] = [];
        const params: unknown[] = [];
        const desc: string[] = [];
        for (const [k, v] of fieldsToApply) {
          sets.push(`${k} = ?`);
          params.push(v);
          overrides[k] = v;
          if (!lockedFields.includes(k)) lockedFields.push(k);
          desc.push(`${k}: "${existing[k]}" -> "${v}"`);
        }
        sets.push('tec_overrides_json = ?', 'locked_fields_json = ?', 'updated_at = ?', 'updated_by = ?');
        params.push(JSON.stringify(overrides), JSON.stringify(lockedFields), now, req.user!.full_name, rg);
        db.prepare(`UPDATE equipments SET ${sets.join(', ')} WHERE rg = ?`).run(...params);

        db.prepare(`
          INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
          VALUES (?, 'EDICAO_LOTE', ?, ?, ?, ?, ?)
        `).run(rg, desc.join('; '), JSON.stringify(updates), req.user!.id, req.user!.full_name, now);
      }

      if (observation && observation.trim()) {
        db.prepare(`
          INSERT INTO observations (equipment_rg, content, author_id, author_name, created_at)
          VALUES (?, ?, ?, ?, ?)
        `).run(rg, observation.trim(), req.user!.id, req.user!.full_name, now);
      }
    }
  });

  tx();
  broadcastSync('equipments', 'batch_update', rgs.length, req.user!.full_name);
  res.json({ ok: true, count: rgs.length });
});

// Batch mark / comment / color highlight equipments
app.post(
  '/api/equipments/batch-mark',
  authenticateMiddleware,
  requireAnyPermission(['edit_stock', 'batch_edit']),
  (req: AuthenticatedRequest, res) => {
    const { rgs, tag_type, tag_comment, tag_highlight } = req.body as {
      rgs?: string[];
      tag_type?: string;
      tag_comment?: string;
      tag_highlight?: boolean | number;
    };
    if (!Array.isArray(rgs) || rgs.length === 0) {
      res.status(400).json({ error: 'Selecione ao menos um equipamento.' });
      return;
    }

    const cleanTag = String(tag_type || '').trim();
    const cleanComment = cleanTag ? String(tag_comment || '').trim() : '';
    const highlightVal = cleanTag && (tag_highlight === true || tag_highlight === 1) ? 1 : 0;
    const now = new Date().toISOString();
    const db = getDb();

    const upd = db.prepare(`
      UPDATE equipments
      SET tag_type = ?, tag_comment = ?, tag_highlight = ?, updated_at = ?, updated_by = ?
      WHERE rg = ?
    `);
    const insLog = db.prepare(`
      INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
      VALUES (?, 'MARCACAO_LOTE', ?, ?, ?, ?, ?)
    `);

    const tx = db.transaction(() => {
      for (const rg of rgs) {
        upd.run(cleanTag, cleanComment, highlightVal, now, req.user!.full_name, rg);
        insLog.run(
          rg,
          cleanTag
            ? `Marcação aplicada: ${cleanTag}${cleanComment ? ` — ${cleanComment}` : ''}`
            : 'Marcação removida do equipamento',
          JSON.stringify({ tag_type: cleanTag, tag_comment: cleanComment, tag_highlight: highlightVal }),
          req.user!.id,
          req.user!.full_name,
          now
        );
      }
    });

    tx();
    broadcastSync('equipments', 'batch_mark', rgs.length, req.user!.full_name);
    res.json({ ok: true, count: rgs.length });
  }
);

// Batch delete equipments directly from stock dashboard
app.post(
  '/api/equipments/batch-delete',
  authenticateMiddleware,
  requireAnyPermission(['delete_stock', 'batch_edit']),
  (req: AuthenticatedRequest, res) => {
    const { rgs } = req.body as { rgs?: string[] };
    if (!Array.isArray(rgs) || rgs.length === 0) {
      res.status(400).json({ error: 'Selecione ao menos um equipamento para excluir.' });
      return;
    }

    const db = getDb();
    const now = new Date().toISOString();
    const delStmt = db.prepare('DELETE FROM equipments WHERE rg = ?');
    const logStmt = db.prepare(`
      INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
      VALUES (?, 'EXCLUSAO_LOTE', 'Equipamento excluído diretamente pelo painel de estoque', '{}', ?, ?, ?)
    `);

    let deletedCount = 0;
    const tx = db.transaction(() => {
      for (const rg of rgs) {
        const info = delStmt.run(rg);
        if (info.changes > 0) {
          deletedCount++;
          logStmt.run(rg, req.user!.id, req.user!.full_name, now);
        }
      }
    });

    tx();
    recordAuditLog(db, {
      module: 'ESTOQUE',
      action: 'EXCLUSAO_LOTE',
      summary: `${deletedCount} equipamento(s) excluído(s) do painel de estoque`,
      details: { rgs },
      userId: req.user!.id,
      userName: req.user!.full_name,
    });
    broadcastSync('equipments', 'batch_delete', deletedCount, req.user!.full_name);
    res.json({ ok: true, deletedCount });
  }
);

// Add unlimited observation
app.post('/api/equipments/:rg/observations', authenticateMiddleware, requirePermission('edit_stock'), (req: AuthenticatedRequest, res) => {
  const rg = decodeURIComponent(String(req.params.rg));
  const content = String(req.body?.content || '').trim();
  if (!content) {
    res.status(400).json({ error: 'Escreva o texto da observação.' });
    return;
  }

  const db = getDb();
  const now = new Date().toISOString();
  const info = db
    .prepare('INSERT INTO observations (equipment_rg, content, author_id, author_name, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(rg, content, req.user!.id, req.user!.full_name, now);

  db.prepare(`
    INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
    VALUES (?, 'OBSERVACAO', ?, '{}', ?, ?, ?)
  `).run(rg, `Observação adicionada: ${content.slice(0, 120)}`, req.user!.id, req.user!.full_name, now);

  broadcastSync('equipments', 'observation', rg, req.user!.full_name);
  res.status(201).json({
    id: Number(info.lastInsertRowid),
    equipment_rg: rg,
    content,
    author_name: req.user!.full_name,
    created_at: now,
  });
});

app.put('/api/observations/:id', authenticateMiddleware, requirePermission('edit_stock'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const content = String(req.body?.content || '').trim();
  if (!content) {
    res.status(400).json({ error: 'Escreva o texto da observação.' });
    return;
  }
  const db = getDb();
  const existing = db.prepare('SELECT * FROM observations WHERE id = ?').get(id) as
    | { equipment_rg: string; content: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Observação não encontrada.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE observations SET content = ? WHERE id = ?').run(content, id);
  db.prepare(`
    INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
    VALUES (?, 'OBSERVACAO_EDITADA', ?, '{}', ?, ?, ?)
  `).run(existing.equipment_rg, `Observação editada: ${content.slice(0, 120)}`, req.user!.id, req.user!.full_name, now);

  broadcastSync('equipments', 'observation_update', existing.equipment_rg, req.user!.full_name);
  res.json({ ok: true });
});

app.delete('/api/observations/:id', authenticateMiddleware, requirePermission('edit_stock'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const existing = db.prepare('SELECT * FROM observations WHERE id = ?').get(id) as
    | { equipment_rg: string; content: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Observação não encontrada.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('DELETE FROM observations WHERE id = ?').run(id);
  db.prepare(`
    INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
    VALUES (?, 'OBSERVACAO_EXCLUIDA', ?, '{}', ?, ?, ?)
  `).run(existing.equipment_rg, `Observação excluída: ${existing.content.slice(0, 100)}`, req.user!.id, req.user!.full_name, now);

  broadcastSync('equipments', 'observation_delete', existing.equipment_rg, req.user!.full_name);
  res.json({ ok: true });
});

// Attachments (JPG, JPEG, PNG, PDF, XML)
app.post(
  '/api/equipments/:rg/attachments',
  authenticateMiddleware,
  requireAnyPermission(['manage_attachments', 'manage_fiscal']),
  uploadMemory.array('files', 20),
  (req: AuthenticatedRequest, res) => {
    const rg = decodeURIComponent(String(req.params.rg));
    const category = String(req.body?.category || 'DOCUMENTO').toUpperCase();
    const isFiscalCategory = category.startsWith('NF_');
    const hasAttachmentsPerm = req.user!.role === 'ADMINISTRADOR' || req.user!.permissions.includes('manage_attachments');
    if (!isFiscalCategory && !hasAttachmentsPerm) {
      res.status(403).json({ error: 'Sem permissão para enviar anexos gerais.' });
      return;
    }
    const files = (req.files as Express.Multer.File[]) || [];
    if (files.length === 0) {
      res.status(400).json({ error: 'Nenhum arquivo enviado.' });
      return;
    }

    const allowedExt = new Set(['.jpg', '.jpeg', '.png', '.pdf', '.xml']);
    const paths = ensureTecDirectories();
    const db = getDb();
    const now = new Date().toISOString();
    const saved: Array<Record<string, unknown>> = [];

    for (const file of files) {
      const ext = path.extname(file.originalname).toLowerCase();
      if (!allowedExt.has(ext)) {
        res.status(400).json({ error: `Extensão não permitida (${file.originalname}). Aceitos: JPG, JPEG, PNG, PDF, XML.` });
        return;
      }

      const isPhoto = category === 'FOTO' || ['.jpg', '.jpeg', '.png'].includes(ext);
      const baseFolder = isPhoto ? paths.fotografias : paths.documentos;
      const folderPrefix = isPhoto ? 'fotografias' : 'documentos';
      const safeRg = rg.replace(/[^a-zA-Z0-9_-]/g, '_');
      const rgFolder = path.join(baseFolder, safeRg);
      fs.mkdirSync(rgFolder, { recursive: true });

      const storedName = `${Date.now()}_${file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const absTarget = path.join(rgFolder, storedName);
      fs.writeFileSync(absTarget, file.buffer);

      const relPath = `${folderPrefix}/${safeRg}/${storedName}`;
      const info = db
        .prepare(`
          INSERT INTO attachments (equipment_rg, category, original_name, stored_name, rel_path, mime_type, size_bytes, uploaded_by, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          rg,
          category,
          file.originalname,
          storedName,
          relPath,
          file.mimetype || 'application/octet-stream',
          file.size,
          req.user!.full_name,
          now
        );

      saved.push({
        id: Number(info.lastInsertRowid),
        equipment_rg: rg,
        category,
        original_name: file.originalname,
        rel_path: relPath,
        mime_type: file.mimetype,
        size_bytes: file.size,
        uploaded_by: req.user!.full_name,
        created_at: now,
      });
    }

    db.prepare(`
      INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
      VALUES (?, 'ANEXO', ?, '{}', ?, ?, ?)
    `).run(rg, `${files.length} arquivo(s) anexado(s) (${category})`, req.user!.id, req.user!.full_name, now);

    broadcastSync('attachments', 'upload', rg, req.user!.full_name);
    res.status(201).json({ attachments: saved });
  }
);

app.get('/api/attachments/:id/file', authenticateMiddleware, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const row = db.prepare('SELECT * FROM attachments WHERE id = ?').get(Number(req.params.id)) as
    | {
        id: number;
        original_name: string;
        rel_path: string;
        mime_type: string;
      }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Arquivo não encontrado.' });
    return;
  }
  const paths = getTecPaths();
  const abs = resolveSafeSubpath(paths.root, row.rel_path);
  if (!fs.existsSync(abs)) {
    res.status(404).json({ error: 'Arquivo físico ausente no servidor.' });
    return;
  }

  const download = req.query.download === '1';
  res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
  res.setHeader(
    'Content-Disposition',
    `${download ? 'attachment' : 'inline'}; filename="${encodeURIComponent(row.original_name)}"`
  );
  fs.createReadStream(abs).pipe(res);
});

app.delete('/api/attachments/:id', authenticateMiddleware, requirePermission('manage_attachments'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM attachments WHERE id = ?').get(id) as
    | { equipment_rg: string; rel_path: string; original_name: string }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Anexo não encontrado.' });
    return;
  }
  const paths = getTecPaths();
  try {
    const abs = resolveSafeSubpath(paths.root, row.rel_path);
    if (fs.existsSync(abs)) fs.unlinkSync(abs);
  } catch {
    // ignore unlink issues
  }
  db.prepare('DELETE FROM attachments WHERE id = ?').run(id);
  broadcastSync('attachments', 'delete', row.equipment_rg, req.user!.full_name);
  res.json({ ok: true });
});

// Fiscal records (NF de Retorno & NF de Armazenagem)
app.post('/api/equipments/:rg/fiscal', authenticateMiddleware, requirePermission('manage_fiscal'), (req: AuthenticatedRequest, res) => {
  const rg = decodeURIComponent(String(req.params.rg));
  const { nf_type, nf_number, access_key, issue_date, status, notes, pdf_attachment_id, xml_attachment_id } = req.body as {
    nf_type: 'RETORNO' | 'ARMAZENAGEM';
    nf_number?: string;
    access_key?: string;
    issue_date?: string;
    status?: string;
    notes?: string;
    pdf_attachment_id?: number | null;
    xml_attachment_id?: number | null;
  };

  if (nf_type !== 'RETORNO' && nf_type !== 'ARMAZENAGEM') {
    res.status(400).json({ error: 'Tipo de NF inválido. Use RETORNO ou ARMAZENAGEM.' });
    return;
  }

  const db = getDb();
  const now = new Date().toISOString();
  const info = db
    .prepare(`
      INSERT INTO fiscal_records (
        equipment_rg, nf_type, nf_number, access_key, issue_date, status, notes,
        pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      rg,
      nf_type,
      String(nf_number || '').trim(),
      String(access_key || '').trim(),
      String(issue_date || '').trim(),
      String(status || 'Pendente'),
      String(notes || '').trim(),
      pdf_attachment_id ?? null,
      xml_attachment_id ?? null,
      req.user!.full_name,
      now,
      now
    );

  db.prepare(`
    INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
    VALUES (?, 'FISCAL', ?, ?, ?, ?, ?)
  `).run(
    rg,
    `NF ${nf_type} #${nf_number || 'S/N'} (${status || 'Pendente'}) registrada`,
    JSON.stringify({ nf_type, nf_number, status }),
    req.user!.id,
    req.user!.full_name,
    now
  );

  broadcastSync('fiscal', 'create', rg, req.user!.full_name);
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

app.post(
  '/api/equipments/batch-fiscal',
  authenticateMiddleware,
  requirePermission('manage_fiscal'),
  uploadMemory.fields([
    { name: 'pdf_file', maxCount: 1 },
    { name: 'xml_file', maxCount: 1 },
  ]),
  (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, string | undefined>;
    let rgs: string[] = [];
    try {
      const parsed = JSON.parse(String(body.rgs || '[]'));
      if (Array.isArray(parsed)) {
        rgs = parsed.map((r) => String(r).trim()).filter(Boolean);
      }
    } catch {
      rgs = [];
    }
    if (rgs.length === 0) {
      res.status(400).json({ error: 'Nenhum equipamento selecionado.' });
      return;
    }

    const nfType = String(body.nf_type || '').toUpperCase();
    if (nfType !== 'RETORNO' && nfType !== 'ARMAZENAGEM') {
      res.status(400).json({ error: 'Tipo de NF inválido. Use RETORNO ou ARMAZENAGEM.' });
      return;
    }

    const filesMap = (req.files || {}) as Record<string, Express.Multer.File[]>;
    const pdfFile = filesMap.pdf_file?.[0] || null;
    const xmlFile = filesMap.xml_file?.[0] || null;

    if (pdfFile && path.extname(pdfFile.originalname).toLowerCase() !== '.pdf') {
      res.status(400).json({ error: 'O anexo de PDF precisa ter extensão .pdf.' });
      return;
    }
    if (xmlFile && path.extname(xmlFile.originalname).toLowerCase() !== '.xml') {
      res.status(400).json({ error: 'O anexo de XML precisa ter extensão .xml.' });
      return;
    }

    const nfNumber = String(body.nf_number || '').trim();
    const accessKey = String(body.access_key || '').trim();
    const issueDate = String(body.issue_date || '').trim();
    const status = String(body.status || 'Pendente').trim() || 'Pendente';
    const notes = String(body.notes || '').trim();

    const paths = ensureTecDirectories();
    const db = getDb();
    const now = new Date().toISOString();
    const stamp = Date.now();

    const tx = db.transaction(() => {
      const insertAtt = db.prepare(`
        INSERT INTO attachments (equipment_rg, category, original_name, stored_name, rel_path, mime_type, size_bytes, uploaded_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertFiscal = db.prepare(`
        INSERT INTO fiscal_records (
          equipment_rg, nf_type, nf_number, access_key, issue_date, status, notes,
          pdf_attachment_id, xml_attachment_id, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertLog = db.prepare(`
        INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
        VALUES (?, 'FISCAL_LOTE', ?, ?, ?, ?, ?)
      `);

      for (const rg of rgs) {
        const safeRg = rg.replace(/[^a-zA-Z0-9_-]/g, '_');
        const rgFolder = path.join(paths.documentos, safeRg);
        if (pdfFile || xmlFile) {
          fs.mkdirSync(rgFolder, { recursive: true });
        }

        let pdfId: number | null = null;
        if (pdfFile) {
          const storedName = `${stamp}_${pdfFile.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
          const absTarget = path.join(rgFolder, storedName);
          fs.writeFileSync(absTarget, pdfFile.buffer);
          const relPath = `documentos/${safeRg}/${storedName}`;
          const cat = nfType === 'RETORNO' ? 'NF_RETORNO_PDF' : 'NF_ARMAZENAGEM_PDF';
          const info = insertAtt.run(
            rg,
            cat,
            pdfFile.originalname,
            storedName,
            relPath,
            pdfFile.mimetype || 'application/pdf',
            pdfFile.size,
            req.user!.full_name,
            now
          );
          pdfId = Number(info.lastInsertRowid);
        }

        let xmlId: number | null = null;
        if (xmlFile) {
          const storedName = `${stamp}_${xmlFile.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
          const absTarget = path.join(rgFolder, storedName);
          fs.writeFileSync(absTarget, xmlFile.buffer);
          const relPath = `documentos/${safeRg}/${storedName}`;
          const cat = nfType === 'RETORNO' ? 'NF_RETORNO_XML' : 'NF_ARMAZENAGEM_XML';
          const info = insertAtt.run(
            rg,
            cat,
            xmlFile.originalname,
            storedName,
            relPath,
            xmlFile.mimetype || 'application/xml',
            xmlFile.size,
            req.user!.full_name,
            now
          );
          xmlId = Number(info.lastInsertRowid);
        }

        insertFiscal.run(
          rg,
          nfType,
          nfNumber,
          accessKey,
          issueDate,
          status,
          notes,
          pdfId,
          xmlId,
          req.user!.full_name,
          now,
          now
        );

        insertLog.run(
          rg,
          `NF ${nfType} #${nfNumber || 'S/N'} (${status}) vinculada em lote`,
          JSON.stringify({ nf_type: nfType, nf_number: nfNumber, status, batchCount: rgs.length }),
          req.user!.id,
          req.user!.full_name,
          now
        );
      }

      recordAuditLog(db, {
        module: 'ESTOQUE',
        action: 'NF_LOTE',
        summary: `NF ${nfType} #${nfNumber || 'S/N'} anexada em lote para ${rgs.length} equipamento(s)`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
    });

    tx();
    broadcastSync('fiscal', 'batch_create', nfNumber || nfType, req.user!.full_name);
    res.status(201).json({ ok: true, count: rgs.length });
  }
);

app.put('/api/fiscal/:id', authenticateMiddleware, requirePermission('manage_fiscal'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const existing = db.prepare('SELECT * FROM fiscal_records WHERE id = ?').get(id) as
    | { equipment_rg: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Registro fiscal não encontrado.' });
    return;
  }

  const { nf_number, access_key, issue_date, status, notes, pdf_attachment_id, xml_attachment_id } = req.body as Record<string, unknown>;
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE fiscal_records SET
      nf_number = COALESCE(?, nf_number),
      access_key = COALESCE(?, access_key),
      issue_date = COALESCE(?, issue_date),
      status = COALESCE(?, status),
      notes = COALESCE(?, notes),
      pdf_attachment_id = COALESCE(?, pdf_attachment_id),
      xml_attachment_id = COALESCE(?, xml_attachment_id),
      updated_by = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    nf_number !== undefined ? String(nf_number) : null,
    access_key !== undefined ? String(access_key) : null,
    issue_date !== undefined ? String(issue_date) : null,
    status !== undefined ? String(status) : null,
    notes !== undefined ? String(notes) : null,
    pdf_attachment_id !== undefined ? pdf_attachment_id : null,
    xml_attachment_id !== undefined ? xml_attachment_id : null,
    req.user!.full_name,
    now,
    id
  );

  broadcastSync('fiscal', 'update', existing.equipment_rg, req.user!.full_name);
  res.json({ ok: true });
});

app.delete('/api/fiscal/:id', authenticateMiddleware, requirePermission('manage_fiscal'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const existing = db.prepare('SELECT equipment_rg FROM fiscal_records WHERE id = ?').get(id) as
    | { equipment_rg: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Registro fiscal não encontrado.' });
    return;
  }
  db.prepare('DELETE FROM fiscal_records WHERE id = ?').run(id);
  broadcastSync('fiscal', 'delete', existing.equipment_rg, req.user!.full_name);
  res.json({ ok: true });
});

// Log Smart Imports & Conference
app.get('/api/imports', authenticateMiddleware, requirePermission('view_stock'), (_req, res) => {
  const db = getDb();
  const now = new Date().toISOString();
  // Auto-heal versions that have zero pending diffs but remained EM_CONFERENCIA or PARCIAL
  db.prepare(`
    UPDATE import_versions
    SET status = 'APROVADA', approved_at = COALESCE(approved_at, ?)
    WHERE status != 'APROVADA'
      AND (SELECT COUNT(*) FROM import_diffs d WHERE d.version_id = import_versions.id AND d.resolution = 'PENDENTE') = 0
  `).run(now);

  const versions = db
    .prepare(`
      SELECT v.*,
        (SELECT COUNT(*) FROM import_diffs d WHERE d.version_id = v.id AND d.resolution = 'PENDENTE') as pending_count
      FROM import_versions v
      ORDER BY v.version_number DESC
    `)
    .all();
  res.json({ versions });
});

app.post(
  '/api/imports/upload',
  authenticateMiddleware,
  requirePermission('import_logsmart'),
  uploadMemory.single('file'),
  (req: AuthenticatedRequest, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Selecione uma planilha .xlsx, .xls ou .csv do Log Smart.' });
      return;
    }

    try {
      const db = getDb();
      const autoBackup = createSyncSnapshotBackup(
        db,
        req.user!.full_name,
        `Backup automático pré-importação (${file.originalname})`
      );
      const result = createLogSmartImportVersion(db, file.buffer, file.originalname, req.user!.full_name);
      recordAuditLog(db, {
        module: 'IMPORTACAO',
        action: 'IMPORTACAO_PLANILHA',
        entityId: result.versionId,
        summary: `Planilha "${file.originalname}" importada (v${result.versionNumber}) com backup automático ${autoBackup.filename}`,
        details: result.summary,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });
      broadcastSync('imports', 'upload', result.versionId, req.user!.full_name);
      broadcastSync('backups', 'create', autoBackup.filename, req.user!.full_name);
      res.status(201).json({ ...result, autoBackupFilename: autoBackup.filename });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao processar planilha.' });
    }
  }
);

app.get('/api/imports/:versionId/diffs', authenticateMiddleware, requirePermission('view_stock'), (req, res) => {
  const versionId = Number(req.params.versionId);
  const diffType = String(req.query.diffType || '').trim();
  const resolution = String(req.query.resolution || '').trim();
  const db = getDb();

  const version = db.prepare('SELECT * FROM import_versions WHERE id = ?').get(versionId);
  if (!version) {
    res.status(404).json({ error: 'Versão de importação não encontrada.' });
    return;
  }

  const where = ['version_id = ?'];
  const params: unknown[] = [versionId];
  if (diffType && diffType !== 'TODOS') {
    where.push('diff_type = ?');
    params.push(diffType);
  }
  if (resolution && resolution !== 'TODOS') {
    where.push('resolution = ?');
    params.push(resolution);
  }

  const diffs = db
    .prepare(`SELECT * FROM import_diffs WHERE ${where.join(' AND ')} ORDER BY id ASC`)
    .all(...params);

  res.json({ version, diffs });
});

app.post('/api/imports/diffs/:diffId/resolve', authenticateMiddleware, requirePermission('approve_import'), (req: AuthenticatedRequest, res) => {
  const diffId = Number(req.params.diffId);
  const { resolution } = req.body as {
    resolution: 'ACEITAR' | 'REJEITAR_MANTER_TEC' | 'CONFIRMAR_SAIDA' | 'MANTER_CADASTRO' | 'INVESTIGAR';
  };
  try {
    resolveImportDiff(getDb(), diffId, resolution, req.user!.id, req.user!.full_name);
    broadcastSync('imports', 'resolve', diffId, req.user!.full_name);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Falha ao aplicar decisão.' });
  }
});

app.post('/api/imports/:versionId/batch-resolve', authenticateMiddleware, requirePermission('approve_import'), (req: AuthenticatedRequest, res) => {
  const versionId = Number(req.params.versionId);
  const { diffIds, resolution } = req.body as {
    diffIds?: number[];
    resolution: 'ACEITAR' | 'REJEITAR_MANTER_TEC' | 'CONFIRMAR_SAIDA' | 'MANTER_CADASTRO' | 'INVESTIGAR';
  };
  const db = getDb();
  const ids =
    Array.isArray(diffIds) && diffIds.length > 0
      ? diffIds
      : (
          db
            .prepare("SELECT id FROM import_diffs WHERE version_id = ? AND resolution = 'PENDENTE'")
            .all(versionId) as Array<{ id: number }>
        ).map((r) => r.id);

  for (const id of ids) {
    resolveImportDiff(db, id, resolution, req.user!.id, req.user!.full_name);
  }

  broadcastSync('imports', 'batch_resolve', versionId, req.user!.full_name);
  res.json({ ok: true, count: ids.length });
});

app.post('/api/imports/:versionId/approve-all', authenticateMiddleware, requirePermission('approve_import'), (req: AuthenticatedRequest, res) => {
  const versionId = Number(req.params.versionId);
  const { absentAction } = (req.body || {}) as { absentAction?: 'MANTER_CADASTRO' | 'CONFIRMAR_SAIDA' };
  const resolvedCount = approveAllImportVersionDiffs(
    getDb(),
    versionId,
    absentAction === 'CONFIRMAR_SAIDA' ? 'CONFIRMAR_SAIDA' : 'MANTER_CADASTRO',
    req.user!.id,
    req.user!.full_name
  );
  broadcastSync('imports', 'approve_all', versionId, req.user!.full_name);
  broadcastSync('equipments', 'import_approve', versionId, req.user!.full_name);
  res.json({ ok: true, resolvedCount });
});

// Inventory module (Semanal / Trimestral / Especial)
app.get('/api/inventories', authenticateMiddleware, requirePermission('view_stock'), (_req, res) => {
  const db = getDb();
  const sessions = db
    .prepare(`
      SELECT i.*,
        (SELECT COUNT(DISTINCT s.rg) FROM inventory_scans s WHERE s.inventory_id = i.id AND s.scan_status = 'ENCONTRADO') as found_count,
        (SELECT COUNT(*) FROM inventory_scans s WHERE s.inventory_id = i.id AND s.scan_status = 'NAO_CADASTRADO') as unregistered_count,
        (SELECT COUNT(*) FROM inventory_scans s WHERE s.inventory_id = i.id) as total_scans
      FROM inventories i
      ORDER BY i.id DESC
    `)
    .all();
  res.json({ inventories: sessions });
});

function parseMultiFilter(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return Array.from(
      new Set(
        raw
          .map((v) => String(v || '').trim())
          .filter((v) => v && v.toUpperCase() !== 'TODOS')
      )
    );
  }
  const s = String(raw || '').trim();
  if (!s || s.toUpperCase() === 'TODOS') return [];
  if (s.startsWith('[')) {
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) return parseMultiFilter(parsed);
    } catch {
      // fallback to split
    }
  }
  return Array.from(
    new Set(
      s
        .split(',')
        .map((v) => v.trim())
        .filter((v) => v && v.toUpperCase() !== 'TODOS')
    )
  );
}

function appendMultiInClause(column: string, values: string[], params: unknown[]): string {
  if (values.length === 0) return '';
  if (values.length === 1) {
    params.push(values[0]);
    return ` AND ${column} = ?`;
  }
  params.push(...values);
  return ` AND ${column} IN (${values.map(() => '?').join(', ')})`;
}

app.post('/api/inventories', authenticateMiddleware, requirePermission('run_inventory'), (req: AuthenticatedRequest, res) => {
  const { title, inventory_type, cdd_filter, brand_filter, status_filter, condition_filter, responsible_name, participants, notes } = req.body as {
    title?: string;
    inventory_type?: string;
    cdd_filter?: string | string[];
    brand_filter?: string | string[];
    status_filter?: string | string[];
    condition_filter?: string | string[];
    responsible_name?: string;
    participants?: string[];
    notes?: string;
  };
  const db = getDb();
  const cddVals = parseMultiFilter(cdd_filter);
  const brandVals = parseMultiFilter(brand_filter);
  const statusVals = parseMultiFilter(status_filter);
  const condVals = parseMultiFilter(condition_filter);

  const cdd = cddVals.length > 0 ? cddVals.join(', ') : 'TODOS';
  const brand = brandVals.length > 0 ? brandVals.join(', ') : 'TODOS';
  const status = statusVals.length > 0 ? statusVals.join(', ') : 'TODOS';
  const condition = condVals.length > 0 ? condVals.join(', ') : 'TODOS';

  let countSql = 'SELECT COUNT(*) as c FROM equipments WHERE is_active = 1';
  const countParams: unknown[] = [];
  countSql += appendMultiInClause('cdd', cddVals, countParams);
  countSql += appendMultiInClause('logomarca', brandVals, countParams);
  countSql += appendMultiInClause('status', statusVals, countParams);
  countSql += appendMultiInClause('condicao', condVals, countParams);
  const expectedCount = db.prepare(countSql).get(...countParams) as { c: number };

  const now = new Date();
  const code = `INV-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;

  const info = db
    .prepare(`
      INSERT INTO inventories (
        code, title, inventory_type, cdd_filter, brand_filter, status_filter, condition_filter, status, responsible_name, participants_json,
        expected_count, notes, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ABERTO', ?, ?, ?, ?, ?, ?)
    `)
    .run(
      code,
      (title || `Inventário ${inventory_type || 'SEMANAL'}`).trim(),
      inventory_type || 'SEMANAL',
      cdd,
      brand,
      status,
      condition,
      (responsible_name || req.user!.full_name).trim(),
      JSON.stringify(Array.isArray(participants) && participants.length > 0 ? participants : [req.user!.full_name]),
      expectedCount.c,
      String(notes || '').trim(),
      req.user!.full_name,
      now.toISOString()
    );

  const id = Number(info.lastInsertRowid);
  broadcastSync('inventories', 'create', id, req.user!.full_name);
  res.status(201).json({ id, code });
});

app.get('/api/inventories/:id', authenticateMiddleware, requirePermission('view_stock'), (req, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const inv = db.prepare('SELECT * FROM inventories WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!inv) {
    res.status(404).json({ error: 'Inventário não encontrado.' });
    return;
  }

  const cddVals = parseMultiFilter(inv.cdd_filter);
  const brandVals = parseMultiFilter(inv.brand_filter);
  const statusVals = parseMultiFilter(inv.status_filter);
  const condVals = parseMultiFilter(inv.condition_filter);

  let eqSql = 'SELECT id, rg, cdd, logomarca, modelo, etiqueta, status, condicao FROM equipments WHERE is_active = 1';
  const eqParams: unknown[] = [];
  eqSql += appendMultiInClause('cdd', cddVals, eqParams);
  eqSql += appendMultiInClause('logomarca', brandVals, eqParams);
  eqSql += appendMultiInClause('status', statusVals, eqParams);
  eqSql += appendMultiInClause('condicao', condVals, eqParams);
  eqSql += ' ORDER BY cdd, rg';
  const expectedEquipments = db.prepare(eqSql).all(...eqParams) as Array<Record<string, unknown>>;

  const scans = db
    .prepare('SELECT * FROM inventory_scans WHERE inventory_id = ? ORDER BY scanned_at DESC, id DESC')
    .all(id) as Array<Record<string, unknown>>;

  const duplicateLogs = db
    .prepare('SELECT * FROM inventory_duplicate_logs WHERE inventory_id = ? ORDER BY attempted_at DESC, id DESC')
    .all(id) as Array<Record<string, unknown>>;

  const confirmedScans = scans.filter((s) => s.review_status !== 'PARA_CONFERIR' && s.review_status !== 'DESCARTADO');
  const reviewQueue = scans.filter((s) => s.review_status === 'PARA_CONFERIR');
  const scannedRgSet = new Set<string>(confirmedScans.map((s) => String(s.rg)));

  const missingEquipments = expectedEquipments.filter((eq) => !scannedRgSet.has(String(eq.rg)));
  const foundEquipments = expectedEquipments.filter((eq) => scannedRgSet.has(String(eq.rg)));
  const unregisteredScans = confirmedScans.filter((s) => s.scan_status === 'NAO_CADASTRADO');

  res.json({
    inventory: inv,
    stats: {
      expected: expectedEquipments.length,
      found: foundEquipments.length,
      missing: missingEquipments.length,
      unregistered: unregisteredScans.length,
      pendingReview: reviewQueue.length,
      duplicates: duplicateLogs.length,
    },
    scans: confirmedScans,
    reviewQueue,
    duplicateLogs,
    missingEquipments,
    foundEquipments,
    unregisteredScans,
  });
});

app.put('/api/inventories/:id/status', authenticateMiddleware, requirePermission('run_inventory'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const { status } = req.body as { status: 'ABERTO' | 'PAUSADO' | 'EM_CONFERENCIA' | 'CONCLUIDO' };
  const db = getDb();
  const now = new Date().toISOString();

  if (status === 'PAUSADO') {
    db.prepare('UPDATE inventories SET status = ?, paused_at = ? WHERE id = ?').run(status, now, id);
  } else if (status === 'CONCLUIDO') {
    db.prepare('UPDATE inventories SET status = ?, closed_at = ? WHERE id = ?').run(status, now, id);
  } else {
    db.prepare('UPDATE inventories SET status = ? WHERE id = ?').run(status, id);
  }

  broadcastSync('inventories', 'status', id, req.user!.full_name);
  res.json({ ok: true });
});

function parseScannedCodeInput(rawCode: string): string {
  const trimmed = String(rawCode || '').trim();
  if (!trimmed) return '';
  // Support legacy Oficina QR label payloads ("OS Orçamento: ...\nRG: 0001815195-0\n...")
  const rgLineMatch = trimmed.match(/(?:^|\n|\r)\s*RG\s*[:=-]\s*([^\n\r]+)/i);
  if (rgLineMatch && rgLineMatch[1]) {
    const val = rgLineMatch[1].trim();
    if (val && val !== '-') return val;
  }
  return trimmed;
}

function findClosestEquipmentsByRg(db: ReturnType<typeof getDb>, code: string) {
  const cleanDigits = code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (cleanDigits.length < 3) return [];
  const rows = db
    .prepare('SELECT rg, cdd, logomarca, modelo, etiqueta, status, condicao FROM equipments WHERE is_active = 1')
    .all() as Array<Record<string, unknown>>;
  const scored: Array<{ eq: Record<string, unknown>; score: number }> = [];
  for (const r of rows) {
    const rRg = String(r.rg || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    const rEtiq = String(r.etiqueta || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    let score = 0;
    if (rRg === cleanDigits || rEtiq === cleanDigits) score = 100;
    else if (rRg.includes(cleanDigits) || cleanDigits.includes(rRg)) score = 80;
    else if (cleanDigits.length >= 4 && rRg.endsWith(cleanDigits.slice(-5))) score = 70;
    else if (cleanDigits.length >= 4 && rEtiq.includes(cleanDigits)) score = 65;
    else {
      // shared prefix/suffix
      let common = 0;
      const minLen = Math.min(rRg.length, cleanDigits.length);
      for (let i = 0; i < minLen; i++) {
        if (rRg[i] === cleanDigits[i]) common++;
      }
      if (common >= Math.max(4, minLen - 2)) score = 45 + common;
    }
    if (score >= 45) scored.push({ eq: r, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 6).map((s) => s.eq);
}

app.post('/api/inventories/:id/scan', authenticateMiddleware, requirePermission('run_inventory'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const { rg, read_method, found_cdd, notes, allowUnregistered, reviewOnly, overrideDuplicate, overrideReason } = req.body as {
    rg?: string;
    read_method?: 'CODIGO_BARRAS' | 'QR_CODE' | 'OCR' | 'MANUAL';
    found_cdd?: string;
    notes?: string;
    allowUnregistered?: boolean;
    reviewOnly?: boolean;
    overrideDuplicate?: boolean;
    overrideReason?: string;
  };
  const cleanCode = parseScannedCodeInput(String(rg || ''));
  if (!cleanCode) {
    res.status(400).json({ error: 'Informe o RG ou código de etiqueta lido.' });
    return;
  }

  const db = getDb();
  const inv = db.prepare('SELECT * FROM inventories WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!inv) {
    res.status(404).json({ error: 'Sessão de inventário não encontrada.' });
    return;
  }
  if (inv.status !== 'ABERTO') {
    res.status(400).json({ error: `Inventário está em status "${inv.status}". Reabra para continuar bipando.` });
    return;
  }

  const normClean = cleanCode.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const eq =
    (db.prepare('SELECT * FROM equipments WHERE is_active = 1 AND (rg = ? OR etiqueta = ?)').get(cleanCode, cleanCode) as
      | Record<string, unknown>
      | undefined) ||
    (normClean.length >= 4
      ? (db
          .prepare("SELECT * FROM equipments WHERE is_active = 1 AND (REPLACE(UPPER(rg), '-', '') = ? OR REPLACE(UPPER(etiqueta), '-', '') = ?)")
          .get(normClean, normClean) as Record<string, unknown> | undefined)
      : undefined);

  if (!eq && !allowUnregistered && !reviewOnly) {
    const closestMatches = findClosestEquipmentsByRg(db, cleanCode);
    res.status(404).json({
      notFound: true,
      scannedCode: cleanCode,
      error: `RG/Etiqueta "${cleanCode}" não encontrado no cadastro do Estoque.`,
      closestMatches,
    });
    return;
  }

  const resolvedRg = eq ? String(eq.rg) : cleanCode;
  const now = new Date().toISOString();

  const existingScan = db
    .prepare("SELECT * FROM inventory_scans WHERE inventory_id = ? AND rg = ? AND review_status NOT IN ('DESCARTADO')")
    .get(id, resolvedRg) as Record<string, unknown> | undefined;

  if (existingScan) {
    const canOverride =
      req.user!.role === 'ADMINISTRADOR' ||
      req.user!.role === 'SUPERVISOR' ||
      req.user!.permissions.includes('approve_inventory');

    if (!overrideDuplicate || !canOverride) {
      db.prepare(`
        INSERT INTO inventory_duplicate_logs (inventory_id, rg, first_scanned_by, first_scanned_at, attempted_by, attempted_at, was_overridden, override_reason)
        VALUES (?, ?, ?, ?, ?, ?, 0, '')
      `).run(id, resolvedRg, String(existingScan.scanned_by), String(existingScan.scanned_at), req.user!.full_name, now);

      db.prepare(
        'UPDATE inventory_scans SET duplicate_count = COALESCE(duplicate_count, 0) + 1, last_duplicate_at = ?, last_duplicate_by = ? WHERE id = ?'
      ).run(now, req.user!.full_name, existingScan.id);

      broadcastSync('inventories', 'duplicate_attempt', id, req.user!.full_name);

      res.status(409).json({
        duplicate: true,
        canOverride,
        error: `DUPLICIDADE BLOQUEADA: Equipamento RG ${resolvedRg} já foi bipado por ${existingScan.scanned_by} em ${new Date(String(existingScan.scanned_at)).toLocaleString('pt-BR')}.`,
        existingScan,
        equipment: eq || null,
      });
      return;
    }

    if (!String(overrideReason || '').trim()) {
      res.status(400).json({ error: 'Informe a justificativa para liberar a releitura autorizada.' });
      return;
    }

    db.prepare(`
      INSERT INTO inventory_duplicate_logs (inventory_id, rg, first_scanned_by, first_scanned_at, attempted_by, attempted_at, was_overridden, override_reason)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?)
    `).run(
      id,
      resolvedRg,
      String(existingScan.scanned_by),
      String(existingScan.scanned_at),
      req.user!.full_name,
      now,
      String(overrideReason || '').trim()
    );

    db.prepare(
      'UPDATE inventory_scans SET duplicate_count = COALESCE(duplicate_count, 0) + 1, last_duplicate_at = ?, last_duplicate_by = ?, override_reason = ?, notes = ? WHERE id = ?'
    ).run(
      now,
      req.user!.full_name,
      String(overrideReason || '').trim(),
      [String(existingScan.notes || ''), `Releitura autorizada: ${String(overrideReason || '').trim()}`]
        .filter(Boolean)
        .join(' | '),
      existingScan.id
    );

    recordAuditLog(db, {
      module: 'INVENTARIO',
      action: 'DUPLICIDADE_AUTORIZADA',
      entityRg: resolvedRg,
      entityId: id,
      summary: `Releitura autorizada no inventário ${inv.code}: ${String(overrideReason || '').trim()}`,
      userId: req.user!.id,
      userName: req.user!.full_name,
    });
    broadcastSync('inventories', 'scan', id, req.user!.full_name);
    res.json({
      scanId: Number(existingScan.id),
      rg: resolvedRg,
      scanStatus: String(existingScan.scan_status),
      overriddenDuplicate: true,
      equipment: eq || null,
    });
    return;
  }

  const scanStatus = eq
    ? inv.cdd_filter !== 'TODOS' && String(eq.cdd) !== String(inv.cdd_filter)
      ? 'DIVERGENTE'
      : 'ENCONTRADO'
    : 'NAO_CADASTRADO';
  const reviewStatus = reviewOnly ? 'PARA_CONFERIR' : eq ? 'CONFIRMADO' : 'NAO_CADASTRADO_CONFIRMADO';

  const info = db
    .prepare(`
      INSERT INTO inventory_scans (inventory_id, rg, scan_status, read_method, found_cdd, notes, scanned_by, scanned_at, resolved_action, review_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDENTE', ?)
    `)
    .run(
      id,
      resolvedRg,
      scanStatus,
      read_method || 'MANUAL',
      found_cdd || (eq ? String(eq.cdd) : ''),
      String(notes || '').trim(),
      req.user!.full_name,
      now,
      reviewStatus
    );

  if (eq && reviewStatus === 'CONFIRMADO') {
    db.prepare(`
      INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
      VALUES (?, 'INVENTARIO_LEITURA', ?, ?, ?, ?, ?)
    `).run(
      resolvedRg,
      `Confirmado no inventário ${inv.code} (${read_method || 'MANUAL'})`,
      JSON.stringify({ inventory_id: id, scanStatus }),
      req.user!.id,
      req.user!.full_name,
      now
    );
  }

  recordAuditLog(db, {
    module: 'INVENTARIO',
    action: reviewStatus === 'PARA_CONFERIR' ? 'LEITURA_PARA_CONFERIR' : 'LEITURA_INVENTARIO',
    entityRg: resolvedRg,
    entityId: id,
    summary: `Leitura "${resolvedRg}" (${scanStatus} / ${reviewStatus}) via ${read_method || 'MANUAL'}`,
    userId: req.user!.id,
    userName: req.user!.full_name,
  });

  broadcastSync('inventories', 'scan', id, req.user!.full_name);
  res.status(201).json({
    scanId: Number(info.lastInsertRowid),
    rg: resolvedRg,
    scanStatus,
    reviewStatus,
    equipment: eq || null,
  });
});

// Resolve item in Inventory Review Queue ("Leituras para conferir")
app.put(
  '/api/inventories/:id/review/:scanId',
  authenticateMiddleware,
  requirePermission('run_inventory'),
  (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const scanId = Number(req.params.scanId);
    const { action, targetRg, notes } = req.body as {
      action: 'VINCULAR_RG' | 'CONFIRMAR_NAO_CADASTRADO' | 'DESCARTAR';
      targetRg?: string;
      notes?: string;
    };
    const db = getDb();
    const scan = db
      .prepare('SELECT * FROM inventory_scans WHERE id = ? AND inventory_id = ?')
      .get(scanId, id) as Record<string, unknown> | undefined;
    if (!scan) {
      res.status(404).json({ error: 'Leitura em revisão não encontrada.' });
      return;
    }

    const now = new Date().toISOString();
    if (action === 'DESCARTAR') {
      db.prepare("UPDATE inventory_scans SET review_status = 'DESCARTADO', resolved_action = 'DESCARTADO', notes = ? WHERE id = ?").run(
        String(notes || scan.notes || ''),
        scanId
      );
    } else if (action === 'CONFIRMAR_NAO_CADASTRADO') {
      db.prepare(
        "UPDATE inventory_scans SET review_status = 'NAO_CADASTRADO_CONFIRMADO', scan_status = 'NAO_CADASTRADO', notes = ? WHERE id = ?"
      ).run(String(notes || scan.notes || ''), scanId);
    } else if (action === 'VINCULAR_RG') {
      const cleanTarget = String(targetRg || '').trim();
      const eq = db.prepare('SELECT * FROM equipments WHERE is_active = 1 AND rg = ?').get(cleanTarget) as
        | Record<string, unknown>
        | undefined;
      if (!eq) {
        res.status(404).json({ error: `RG ${cleanTarget} não encontrado no estoque.` });
        return;
      }
      const dup = db
        .prepare("SELECT id FROM inventory_scans WHERE inventory_id = ? AND rg = ? AND id != ? AND review_status NOT IN ('DESCARTADO')")
        .get(id, String(eq.rg), scanId);
      if (dup) {
        res.status(409).json({ error: `O RG ${eq.rg} já foi contado neste inventário.` });
        return;
      }
      db.prepare(
        "UPDATE inventory_scans SET rg = ?, scan_status = 'ENCONTRADO', found_cdd = ?, review_status = 'CONFIRMADO', notes = ? WHERE id = ?"
      ).run(String(eq.rg), String(eq.cdd || ''), String(notes || scan.notes || ''), scanId);
    }

    broadcastSync('inventories', 'review', id, req.user!.full_name);
    res.json({ ok: true });
  }
);

app.post('/api/inventories/:id/apply-conference', authenticateMiddleware, requirePermission('approve_inventory'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const { registerUnregistered, markMissingAsInvestigate } = req.body as {
    registerUnregistered?: boolean;
    markMissingAsInvestigate?: boolean;
  };
  const db = getDb();
  const inv = db.prepare('SELECT * FROM inventories WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!inv) {
    res.status(404).json({ error: 'Inventário não encontrado.' });
    return;
  }

  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    if (registerUnregistered) {
      const unreg = db
        .prepare(
          "SELECT * FROM inventory_scans WHERE inventory_id = ? AND scan_status = 'NAO_CADASTRADO' AND review_status = 'NAO_CADASTRADO_CONFIRMADO' AND resolved_action = 'PENDENTE'"
        )
        .all(id) as Array<Record<string, unknown>>;
      for (const s of unreg) {
        const rg = String(s.rg);
        const exists = db.prepare('SELECT id FROM equipments WHERE rg = ?').get(rg);
        if (!exists) {
          db.prepare(`
            INSERT INTO equipments (rg, cdd, logomarca, modelo, etiqueta, status, condicao, is_active, created_at, updated_at, updated_by)
            VALUES (?, ?, 'NÃO INFORMADO', 'CADASTRADO VIA INVENTÁRIO', '', 'Disponível', 'Em manutenção', 1, ?, ?, ?)
          `).run(rg, String(s.found_cdd || inv.cdd_filter || 'CDD GAMA'), now, now, req.user!.full_name);
        }
        db.prepare("UPDATE inventory_scans SET resolved_action = 'CADASTRAR_NOVO' WHERE id = ?").run(s.id);
      }
    }

    if (markMissingAsInvestigate) {
      const cddFilter = String(inv.cdd_filter || 'TODOS');
      const expected = (
        cddFilter === 'TODOS'
          ? db.prepare('SELECT rg FROM equipments WHERE is_active = 1').all()
          : db.prepare('SELECT rg FROM equipments WHERE is_active = 1 AND cdd = ?').all(cddFilter)
      ) as Array<{ rg: string }>;
      const scannedSet = new Set(
        (
          db
            .prepare("SELECT rg FROM inventory_scans WHERE inventory_id = ? AND review_status NOT IN ('PARA_CONFERIR', 'DESCARTADO')")
            .all(id) as Array<{ rg: string }>
        ).map((r) => r.rg)
      );
      for (const eq of expected) {
        if (!scannedSet.has(eq.rg)) {
          db.prepare(`
            INSERT INTO observations (equipment_rg, content, author_id, author_name, created_at)
            VALUES (?, ?, ?, ?, ?)
          `).run(eq.rg, `Divergência de inventário (${inv.code}): não localizado na contagem física.`, req.user!.id, req.user!.full_name, now);
        }
      }
    }

    db.prepare("UPDATE inventories SET status = 'CONCLUIDO', closed_at = ?, applied_to_stock = 1 WHERE id = ?").run(now, id);
  });

  tx();
  broadcastSync('inventories', 'conclude', id, req.user!.full_name);
  broadcastSync('equipments', 'inventory_conference', id, req.user!.full_name);
  res.json({ ok: true });
});

// Scanner quick lookup by RG / Etiqueta / QR payload
app.get('/api/scanner/lookup', authenticateMiddleware, requireAnyPermission(['view_stock', 'view_oficina']), (req, res) => {
  const raw = String(req.query.code || '').trim();
  const code = parseScannedCodeInput(raw);
  if (!code) {
    res.status(400).json({ error: 'Informe um código RG ou etiqueta.' });
    return;
  }
  const db = getDb();
  const normCode = code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const eq =
    db.prepare('SELECT * FROM equipments WHERE is_active = 1 AND (rg = ? OR etiqueta = ?)').get(code, code) ||
    (normCode.length >= 4
      ? db
          .prepare("SELECT * FROM equipments WHERE is_active = 1 AND (REPLACE(UPPER(rg), '-', '') = ? OR REPLACE(UPPER(etiqueta), '-', '') = ?)")
          .get(normCode, normCode)
      : undefined);
  const closestMatches = eq ? [] : findClosestEquipmentsByRg(db, code);
  res.json({ found: Boolean(eq), parsedCode: code, equipment: eq || null, closestMatches });
});

// Exit History (Histórico de Saídas)
app.get('/api/exits', authenticateMiddleware, requirePermission('view_stock'), (req, res) => {
  const q = String(req.query.q || '').trim();
  const db = getDb();
  if (q) {
    const like = `%${q}%`;
    const exits = db
      .prepare(`
        SELECT * FROM exit_history
        WHERE equipment_rg LIKE ? OR modelo LIKE ? OR logomarca LIKE ? OR responsible LIKE ? OR reason LIKE ?
        ORDER BY exit_date DESC, id DESC
      `)
      .all(like, like, like, like, like);
    res.json({ exits });
    return;
  }
  const exits = db.prepare('SELECT * FROM exit_history ORDER BY exit_date DESC, id DESC').all();
  res.json({ exits });
});

app.post('/api/equipments/:rg/exit', authenticateMiddleware, requirePermission('record_exit'), (req: AuthenticatedRequest, res) => {
  const rg = decodeURIComponent(String(req.params.rg));
  const { exit_date, responsible, reason, observations } = req.body as {
    exit_date?: string;
    responsible?: string;
    reason?: string;
    observations?: string;
  };
  if (!reason?.trim() || !responsible?.trim()) {
    res.status(400).json({ error: 'Informe responsável e motivo da saída.' });
    return;
  }

  const db = getDb();
  const eq = db.prepare('SELECT * FROM equipments WHERE rg = ? AND is_active = 1').get(rg) as
    | Record<string, unknown>
    | undefined;
  if (!eq) {
    res.status(404).json({ error: `Equipamento ativo RG ${rg} não encontrado.` });
    return;
  }

  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    db.prepare('UPDATE equipments SET is_active = 0, updated_at = ?, updated_by = ? WHERE rg = ?').run(
      now,
      req.user!.full_name,
      rg
    );
    db.prepare(`
      INSERT INTO exit_history (
        equipment_rg, cdd, logomarca, modelo, etiqueta, status_at_exit, condicao_at_exit,
        exit_date, responsible, reason, observations, snapshot_json, recorded_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      rg,
      String(eq.cdd || ''),
      String(eq.logomarca || ''),
      String(eq.modelo || ''),
      String(eq.etiqueta || ''),
      String(eq.status || ''),
      String(eq.condicao || ''),
      exit_date || now.slice(0, 10),
      responsible.trim(),
      reason.trim(),
      String(observations || '').trim(),
      JSON.stringify(eq),
      req.user!.full_name,
      now
    );
    db.prepare(`
      INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
      VALUES (?, 'SAIDA_ESTOQUE', ?, ?, ?, ?, ?)
    `).run(
      rg,
      `Saída registrada por ${responsible.trim()} — Motivo: ${reason.trim()}`,
      JSON.stringify({ exit_date, responsible, reason }),
      req.user!.id,
      req.user!.full_name,
      now
    );
  });

  tx();
  broadcastSync('equipments', 'exit', rg, req.user!.full_name);
  broadcastSync('exits', 'create', rg, req.user!.full_name);
  res.json({ ok: true });
});

app.post('/api/exits/:id/restore', authenticateMiddleware, requirePermission('record_exit'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const exitRow = db.prepare('SELECT * FROM exit_history WHERE id = ?').get(id) as
    | { equipment_rg: string }
    | undefined;
  if (!exitRow) {
    res.status(404).json({ error: 'Registro de saída não encontrado.' });
    return;
  }

  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    db.prepare('UPDATE equipments SET is_active = 1, updated_at = ?, updated_by = ? WHERE rg = ?').run(
      now,
      req.user!.full_name,
      exitRow.equipment_rg
    );
    db.prepare('DELETE FROM exit_history WHERE id = ?').run(id);
    db.prepare(`
      INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
      VALUES (?, 'RETORNO_ESTOQUE', 'Equipamento reativado ao estoque ativo a partir do Histórico de Saídas', '{}', ?, ?, ?)
    `).run(exitRow.equipment_rg, req.user!.id, req.user!.full_name, now);
  });

  tx();
  broadcastSync('equipments', 'restore_exit', exitRow.equipment_rg, req.user!.full_name);
  broadcastSync('exits', 'delete', id, req.user!.full_name);
  res.json({ ok: true });
});

// Catalogs (Status, Condição, Marca, CDD, Modelo, Campos Personalizados)
app.get('/api/catalogs', authenticateMiddleware, (_req, res) => {
  const db = getDb();
  syncEquipmentCatalogs(db);
  const rawCatalogs = db
    .prepare('SELECT * FROM catalogs WHERE is_active = 1 ORDER BY catalog_type ASC, sort_order ASC, name ASC')
    .all() as Array<{ catalog_type: string; name: string }>;

  const seen = new Set<string>();
  const catalogs = rawCatalogs.filter((c) => {
    const key = `${c.catalog_type}:${String(c.name || '').trim().toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  res.json({ catalogs });
});

app.post('/api/catalogs', authenticateMiddleware, requirePermission('manage_settings'), (req: AuthenticatedRequest, res) => {
  const { catalog_type, name, color, metadata } = req.body as {
    catalog_type: string;
    name: string;
    color?: string;
    metadata?: Record<string, unknown>;
  };
  if (!catalog_type || !name?.trim()) {
    res.status(400).json({ error: 'Informe tipo e nome do item.' });
    return;
  }
  const db = getDb();
  const info = db
    .prepare(`
      INSERT INTO catalogs (catalog_type, name, color, metadata_json, sort_order, is_active)
      VALUES (?, ?, ?, ?, 99, 1)
      ON CONFLICT(catalog_type, name) DO UPDATE SET color = excluded.color, metadata_json = excluded.metadata_json, is_active = 1
    `)
    .run(catalog_type, name.trim(), color || '#475569', JSON.stringify(metadata || {}));

  broadcastSync('catalogs', 'upsert', catalog_type, req.user!.full_name);
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

app.put('/api/catalogs/:id', authenticateMiddleware, requirePermission('manage_settings'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const { name, color, metadata } = req.body as {
    name?: string;
    color?: string;
    metadata?: Record<string, unknown>;
  };
  const db = getDb();
  const existing = db.prepare('SELECT * FROM catalogs WHERE id = ?').get(id) as
    | { catalog_type: string; name: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Item de catálogo não encontrado.' });
    return;
  }
  db.prepare(`
    UPDATE catalogs SET
      name = COALESCE(?, name),
      color = COALESCE(?, color),
      metadata_json = COALESCE(?, metadata_json)
    WHERE id = ?
  `).run(name?.trim() || null, color || null, metadata ? JSON.stringify(metadata) : null, id);

  broadcastSync('catalogs', 'update', id, req.user!.full_name);
  res.json({ ok: true });
});

app.delete('/api/catalogs/:id', authenticateMiddleware, requirePermission('manage_settings'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  getDb().prepare('UPDATE catalogs SET is_active = 0 WHERE id = ?').run(id);
  broadcastSync('catalogs', 'delete', id, req.user!.full_name);
  res.json({ ok: true });
});

// App Settings (Company, Theme, Inventory rules, Backup config)
app.get('/api/settings', authenticateMiddleware, (_req, res) => {
  const rows = getDb().prepare('SELECT * FROM app_settings').all() as Array<{
    key: string;
    value_json: string;
    updated_at: string;
  }>;
  const settings: Record<string, unknown> = {};
  for (const r of rows) {
    try {
      settings[r.key] = JSON.parse(r.value_json);
    } catch {
      settings[r.key] = {};
    }
  }
  res.json({ settings });
});

app.put('/api/settings/:key', authenticateMiddleware, requirePermission('manage_settings'), (req: AuthenticatedRequest, res) => {
  const key = String(req.params.key);
  const now = new Date().toISOString();
  getDb()
    .prepare(`
      INSERT INTO app_settings (key, value_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
    `)
    .run(key, JSON.stringify(req.body), now);

  broadcastSync('settings', 'update', key, req.user!.full_name);
  res.json({ ok: true });
});

// Users & Permissions management
app.get('/api/users', authenticateMiddleware, requireAnyPermission(['manage_users', 'reset_user_passwords']), (_req, res) => {
  const users = getDb()
    .prepare('SELECT id, username, full_name, role, permissions_json, is_active, created_at, updated_at FROM users ORDER BY id ASC')
    .all() as Array<{
    id: number;
    username: string;
    full_name: string;
    role: UserRole;
    permissions_json: string | null;
    is_active: number;
    created_at: string;
    updated_at: string;
  }>;

  res.json({
    users: users.map((u) => ({
      ...u,
      is_active: Boolean(u.is_active),
      permissions: resolveEffectivePermissions(u.role, u.permissions_json),
    })),
    allPermissions: ALL_PERMISSIONS,
    roleDefaults: ROLE_DEFAULT_PERMISSIONS,
  });
});

app.post('/api/users', authenticateMiddleware, requirePermission('manage_users'), (req: AuthenticatedRequest, res) => {
  const { username, full_name, password, role, permissions } = req.body as {
    username?: string;
    full_name?: string;
    password?: string;
    role?: UserRole;
    permissions?: string[];
  };
  if (!username?.trim() || !full_name?.trim() || !password || password.length < 4) {
    res.status(400).json({ error: 'Informe usuário, nome completo e senha com ao menos 4 caracteres.' });
    return;
  }
  const requestedRole = String(role || 'OPERADOR');
  if (!Object.keys(ROLE_DEFAULT_PERMISSIONS).includes(requestedRole)) {
    res.status(400).json({ error: 'Perfil de usuário inválido.' });
    return;
  }
  if (requestedRole === 'ADMINISTRADOR' && req.user!.role !== 'ADMINISTRADOR') {
    res.status(403).json({ error: 'Somente um Administrador pode criar outro Administrador.' });
    return;
  }

  const db = getDb();
  const exists = db.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)').get(username.trim());
  if (exists) {
    res.status(409).json({ error: 'Nome de usuário já cadastrado.' });
    return;
  }

  const now = new Date().toISOString();
  const safePermissions: PermissionKey[] | null =
    requestedRole === 'AUDITOR'
      ? []
      : Array.isArray(permissions)
        ? permissions.filter(
            (permission): permission is PermissionKey =>
              ALL_PERMISSIONS.includes(permission as PermissionKey)
          )
        : null;
  const info = db
    .prepare(`
      INSERT INTO users (username, full_name, password_hash, role, permissions_json, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)
    `)
    .run(
      username.trim(),
      full_name.trim(),
      hashPassword(password),
      requestedRole,
      safePermissions === null ? null : JSON.stringify(safePermissions),
      now,
      now
    );

  broadcastSync('users', 'create', Number(info.lastInsertRowid), req.user!.full_name);
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

app.put('/api/users/:id/password', authenticateMiddleware, requireAnyPermission(['manage_users', 'reset_user_passwords']), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'ID de usuário inválido.' });
    return;
  }
  const { password } = req.body as { password?: unknown };
  if (typeof password !== 'string' || password.length < 4 || password.length > 128) {
    res.status(400).json({ error: 'A nova senha deve ter entre 4 e 128 caracteres.' });
    return;
  }

  const db = getDb();
  const target = db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(id) as
    | { id: number; username: string; role: UserRole }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'Usuário não encontrado.' });
    return;
  }

  if (target.role === 'ADMINISTRADOR' && req.user!.role !== 'ADMINISTRADOR') {
    res.status(403).json({ error: 'Apenas Administradores podem alterar a senha de um Administrador.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(hashPassword(password), now, id);
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(id, req.authToken || '');

  broadcastSync('users', 'update', id, req.user!.full_name);
  res.json({ ok: true });
});

app.put('/api/users/:id', authenticateMiddleware, requirePermission('manage_users'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'ID de usuário inválido.' });
    return;
  }
  const { full_name, password, role, permissions, is_active } = req.body as {
    full_name?: string;
    password?: string;
    role?: UserRole;
    permissions?: string[] | null;
    is_active?: boolean;
  };
  const db = getDb();
  const target = db.prepare('SELECT id, role FROM users WHERE id = ?').get(id) as
    | { id: number; role: UserRole }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'Usuário não encontrado.' });
    return;
  }
  if (target.role === 'ADMINISTRADOR' && req.user!.role !== 'ADMINISTRADOR') {
    res.status(403).json({ error: 'Apenas Administradores podem alterar contas de Administradores.' });
    return;
  }
  if (role === 'ADMINISTRADOR' && req.user!.role !== 'ADMINISTRADOR') {
    res.status(403).json({ error: 'Apenas Administradores podem atribuir o perfil Administrador.' });
    return;
  }
  if (role && !Object.keys(ROLE_DEFAULT_PERMISSIONS).includes(role)) {
    res.status(400).json({ error: 'Perfil de usuário inválido.' });
    return;
  }

  const now = new Date().toISOString();

  if (id === req.user!.id && is_active === false) {
    res.status(400).json({ error: 'Você não pode bloquear o próprio usuário logado.' });
    return;
  }

  const sets: string[] = ['updated_at = ?'];
  const params: unknown[] = [now];
  if (full_name?.trim()) {
    sets.push('full_name = ?');
    params.push(full_name.trim());
  }
  if (role) {
    sets.push('role = ?');
    params.push(role);
  }
  if (role === 'AUDITOR') {
    sets.push('permissions_json = ?');
    params.push(JSON.stringify([]));
  } else if (permissions !== undefined) {
    sets.push('permissions_json = ?');
    params.push(
      Array.isArray(permissions)
        ? JSON.stringify(
            permissions.filter(
              (permission): permission is PermissionKey =>
                ALL_PERMISSIONS.includes(permission as PermissionKey)
            )
          )
        : null
    );
  }
  if (is_active !== undefined) {
    sets.push('is_active = ?');
    params.push(is_active ? 1 : 0);
  }
  if (typeof password === 'string' && password.length >= 4 && password.length <= 128) {
    sets.push('password_hash = ?');
    params.push(hashPassword(password));
  }
  params.push(id);

  db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...params);

  broadcastSync('users', 'update', id, req.user!.full_name);
  res.json({ ok: true });
});

function getHttpsConfig(): { enabled: boolean; port: number } {
  const db = getDb();
  const row = db.prepare("SELECT value_json FROM app_settings WHERE key = 'https_config'").get() as
    | { value_json: string }
    | undefined;
  if (row) {
    try {
      const parsed = JSON.parse(row.value_json);
      const port = Number(parsed?.port);
      return {
        enabled: parsed?.enabled !== false,
        port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : 3443,
      };
    } catch {
      // default
    }
  }
  return { enabled: true, port: 3443 };
}

function getCurrentSystemVersion(): string {
  const db = getDb();
  const row = db.prepare("SELECT value_json FROM app_settings WHERE key = 'current_version'").get() as
    | { value_json: string }
    | undefined;
  if (row) {
    try {
      const val = JSON.parse(row.value_json);
      if (typeof val === 'string' && val.trim()) return val.trim();
    } catch {
      // fallback
    }
  }
  return APP_VERSION;
}

// Network info & QR Code for Wi-Fi mobile access (HTTP + Local HTTPS) + Configurable paths & ports
app.get('/api/system/network-info', authenticateMiddleware, async (req: AuthenticatedRequest, res) => {
  const configuredPort = getConfiguredServerPort();
  const httpsCfg = getHttpsConfig();
  const certStatus = ensureLocalHttpsCertificate(false);
  const rawIps = getLanIpv4Addresses();

  const lanIps = rawIps.map(({ interface: iface, ip }) => ({
    interface: iface,
    ip,
    url: `http://${ip}:${PORT}`,
    configuredUrl: `http://${ip}:${configuredPort}`,
    httpsUrl: `https://${ip}:${httpsCfg.port}`,
  }));

  const hostHeader = req.get('host');
  const protocol = req.protocol || 'http';
  const primaryUrl = lanIps[0]?.url || (hostHeader ? `${protocol}://${hostHeader}` : `http://localhost:${PORT}`);
  const configuredPrimaryUrl = lanIps[0]?.configuredUrl || `http://localhost:${configuredPort}`;
  const httpsPrimaryUrl = lanIps[0]?.httpsUrl || `https://localhost:${httpsCfg.port}`;

  const qrDataUrl = await QRCode.toDataURL(primaryUrl, { width: 220, margin: 1 });
  const httpsQrDataUrl = await QRCode.toDataURL(httpsPrimaryUrl, { width: 220, margin: 1 });

  res.json({
    port: PORT,
    configuredPort,
    availablePorts: AVAILABLE_PORTS,
    primaryUrl,
    configuredPrimaryUrl,
    qrDataUrl,
    httpsEnabled: httpsCfg.enabled,
    httpsPort: httpsCfg.port,
    httpsActive: Boolean(httpsServer?.listening),
    httpsPrimaryUrl,
    httpsQrDataUrl,
    certificate: {
      exists: certStatus.exists,
      fingerprint: certStatus.fingerprint,
      expiresAt: certStatus.expiresAt,
      sans: certStatus.sans,
    },
    currentVersion: getCurrentSystemVersion(),
    lanIps,
    paths: req.user?.role === 'ADMINISTRADOR' ? getTecPaths() : undefined,
  });
});

app.get('/api/system/certificate', (_req, res) => {
  const status = ensureLocalHttpsCertificate(false);
  if (!fs.existsSync(status.certPath)) {
    res.status(404).json({ error: 'Certificado HTTPS local ainda não foi gerado.' });
    return;
  }
  res.setHeader('Content-Type', 'application/x-x509-ca-cert');
  res.setHeader('Content-Disposition', 'attachment; filename="tec_local_certificado.crt"');
  res.sendFile(status.certPath);
});

app.post('/api/system/certificate/regenerate', authenticateMiddleware, requireAdmin, (req: AuthenticatedRequest, res) => {
  const status = ensureLocalHttpsCertificate(true);
  recordAuditLog(getDb(), {
    module: 'SISTEMA',
    action: 'CERTIFICADO_HTTPS',
    summary: 'Certificado HTTPS local regenerado com IPs atualizados da rede',
    details: status.sans,
    userId: req.user!.id,
    userName: req.user!.full_name,
  });
  res.json({ ok: true, certificate: status });
});

app.put('/api/system/https-config', authenticateMiddleware, requireAdmin, (req: AuthenticatedRequest, res) => {
  const enabled = req.body?.enabled !== false;
  const portNum = Number(req.body?.port ?? 3443);
  if (!Number.isInteger(portNum) || portNum < 1024 || portNum > 65535 || portNum === PORT) {
    res.status(400).json({ error: `Informe uma porta HTTPS válida entre 1024 e 65535 (diferente da porta HTTP ${PORT}).` });
    return;
  }
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO app_settings (key, value_json, updated_at)
    VALUES ('https_config', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
  `).run(JSON.stringify({ enabled, port: portNum }), now);
  recordAuditLog(db, {
    module: 'SISTEMA',
    action: 'CONFIG_HTTPS',
    summary: `Configuração HTTPS local atualizada (${enabled ? `Ativo na porta ${portNum}` : 'Desativado'})`,
    userId: req.user!.id,
    userName: req.user!.full_name,
  });
  res.json({ ok: true, enabled, port: portNum, requiresRestart: true });
});

app.put('/api/system/port', authenticateMiddleware, requirePermission('manage_settings'), async (req, res) => {
  const portNum = Number((req.body as { port?: number | string })?.port);
  if (!Number.isInteger(portNum) || portNum < 1024 || portNum > 65535) {
    res.status(400).json({ error: 'Informe uma porta válida entre 1024 e 65535.' });
    return;
  }
  const paths = ensureTecDirectories();
  const cfgFile = path.join(paths.configuracoes, 'server_config.json');
  fs.writeFileSync(
    cfgFile,
    JSON.stringify({ port: portNum, availablePorts: AVAILABLE_PORTS, updatedAt: new Date().toISOString() }, null, 2),
    'utf8'
  );
  writeSystemLog('INFO', `Porta padrão configurada alterada para ${portNum}`);
  res.json({ ok: true, configuredPort: portNum });
});

app.put('/api/system/paths', authenticateMiddleware, requireAdmin, async (req, res) => {
  const { root } = req.body as { root?: string };
  if (!root?.trim()) {
    res.status(400).json({ error: 'Informe um diretório raiz válido.' });
    return;
  }
  const currentRoot = getTecPaths().root;
  const resolved = path.resolve(root.trim());
  if (process.env.TEC_DATA_DIR?.trim() && resolved !== path.resolve(currentRoot)) {
    res.status(400).json({
      error: 'A pasta de dados está definida pela variável TEC_DATA_DIR e não pode ser alterada por esta tela.',
    });
    return;
  }
  try {
    const paths = await copyTecDataDirectory(currentRoot, root.trim(), async (destinationPath) => {
      await getDb().backup(destinationPath);
    });
    const markerPath = path.resolve(process.cwd(), 'tec_paths.json');
    const temporaryMarker = `${markerPath}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporaryMarker, JSON.stringify({ root: paths.root }, null, 2), 'utf8');
      fs.renameSync(temporaryMarker, markerPath);
    } finally {
      if (fs.existsSync(temporaryMarker)) fs.unlinkSync(temporaryMarker);
    }
    reopenDb();
    res.json({ ok: true, paths });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Falha inesperada ao copiar a pasta de dados.';
    res.status(400).json({ error: `Não foi possível copiar os dados para a nova pasta: ${message}` });
  }
});

// Free External Internet Access (Cloudflare Tunnel)
app.get('/api/system/remote-tunnel', authenticateMiddleware, requirePermission('manage_settings'), async (_req, res) => {
  try {
    const status = await getRemoteTunnelStatus();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao consultar túnel externo.' });
  }
});

app.post('/api/system/remote-tunnel/install', authenticateMiddleware, requirePermission('manage_settings'), async (_req, res) => {
  try {
    await installCloudflaredBinary();
    const status = await getRemoteTunnelStatus();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Falha ao baixar cloudflared.' });
  }
});

app.post('/api/system/remote-tunnel/start', authenticateMiddleware, requirePermission('manage_settings'), async (req: AuthenticatedRequest, res) => {
  try {
    const body = (req.body || {}) as { autoStart?: boolean; tunnelToken?: string; customFixedUrl?: string };
    if (body.autoStart !== undefined || body.tunnelToken !== undefined || body.customFixedUrl !== undefined) {
      saveRemoteTunnelConfig({
        ...(body.autoStart !== undefined ? { autoStart: body.autoStart } : {}),
        ...(body.tunnelToken !== undefined ? { tunnelToken: body.tunnelToken } : {}),
        ...(body.customFixedUrl !== undefined ? { customFixedUrl: body.customFixedUrl } : {}),
      });
    }
    const status = await startRemoteTunnel(PORT);
    recordAuditLog(getDb(), {
      module: 'SISTEMA',
      action: 'ACESSO_EXTERNO_INICIADO',
      summary: `Acesso externo ativado (${status.publicUrl || 'Túnel Cloudflare'})`,
      userId: req.user!.id,
      userName: req.user!.full_name,
    });
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Falha ao iniciar acesso externo.' });
  }
});

app.post('/api/system/remote-tunnel/stop', authenticateMiddleware, requirePermission('manage_settings'), async (req: AuthenticatedRequest, res) => {
  try {
    if (req.body?.disableAutoStart) {
      saveRemoteTunnelConfig({ autoStart: false });
    }
    stopRemoteTunnel();
    recordAuditLog(getDb(), {
      module: 'SISTEMA',
      action: 'ACESSO_EXTERNO_PARADO',
      summary: 'Acesso externo encerrado pelo administrador',
      userId: req.user!.id,
      userName: req.user!.full_name,
    });
    const status = await getRemoteTunnelStatus();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Falha ao parar acesso externo.' });
  }
});

app.put('/api/system/remote-tunnel/config', authenticateMiddleware, requirePermission('manage_settings'), async (req, res) => {
  try {
    const body = (req.body || {}) as { autoStart?: boolean; tunnelToken?: string; customFixedUrl?: string };
    saveRemoteTunnelConfig({
      autoStart: body.autoStart,
      tunnelToken: body.tunnelToken,
      customFixedUrl: body.customFixedUrl,
    });
    const status = await getRemoteTunnelStatus();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Falha ao salvar configuração de acesso externo.' });
  }
});

// Self-Update System (Admin only)
app.get('/api/system/updates', authenticateMiddleware, requireAdmin, (_req, res) => {
  const db = getDb();
  const history = db.prepare('SELECT * FROM system_updates ORDER BY id DESC LIMIT 50').all();
  res.json({
    currentVersion: getCurrentSystemVersion(),
    dataDirectory: getTecPaths().root,
    updates: history,
  });
});

app.post(
  '/api/system/update',
  authenticateMiddleware,
  requireAdmin,
  requirePermission('system_update'),
  uploadMemory.single('file'),
  async (req: AuthenticatedRequest, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Selecione o arquivo .zip ou .exe baixado do GitHub.' });
      return;
    }

    const db = getDb();
    const paths = ensureTecDirectories();
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext !== '.zip' && ext !== '.exe') {
      res.status(400).json({ error: 'Formato inválido. Envie o pacote .zip do artefato ou o arquivo .exe.' });
      return;
    }
    if (file.buffer.length < 1024) {
      res.status(400).json({ error: 'Arquivo corrompido ou vazio.' });
      return;
    }

    // 1. Validate magic header
    let packageVersion = `${getCurrentSystemVersion()}+upd`;
    let detectedEntries: string[] = [];
    if (ext === '.zip') {
      if (file.buffer[0] !== 0x50 || file.buffer[1] !== 0x4b) {
        res.status(400).json({ error: 'O arquivo .zip enviado não possui assinatura ZIP válida.' });
        return;
      }
      try {
        const zip = new AdmZip(file.buffer);
        const rawEntries = zip.getEntries();
        detectedEntries = rawEntries.map((e) => e.entryName.replace(/\\/g, '/').replace(/^\/+/, ''));
        if (detectedEntries.length === 0) {
          throw new Error('Pacote ZIP vazio.');
        }
        const firstSegs = detectedEntries.map((n) => n.split('/')[0]).filter(Boolean);
        const commonPrefix = firstSegs.length > 0 && firstSegs.every((s) => s === firstSegs[0]) ? firstSegs[0] + '/' : '';
        const normalizedEntries = detectedEntries.map((n) => (commonPrefix && n.startsWith(commonPrefix) ? n.slice(commonPrefix.length) : n));

        for (const cand of ['manifest.json', 'package.json']) {
          const entry = rawEntries.find((e) => {
            const cn = e.entryName.replace(/\\/g, '/').replace(/^\/+/, '');
            const norm = commonPrefix && cn.startsWith(commonPrefix) ? cn.slice(commonPrefix.length) : cn;
            return norm === cand;
          });
          if (entry) {
            try {
              const parsed = JSON.parse(entry.getData().toString('utf8'));
              if (parsed?.version) {
                packageVersion = String(parsed.version);
                break;
              }
            } catch {}
          }
        }

        const hasValidAppPayload = normalizedEntries.some(
          (n) =>
            n.endsWith('.exe') ||
            n.includes('dist/') ||
            n.includes('server.ts') ||
            n.includes('python_server/') ||
            n.includes('src/') ||
            n === 'package.json' ||
            n === 'manifest.json'
        );
        if (!hasValidAppPayload) {
          throw new Error('O pacote ZIP não contém arquivos válidos do sistema ESTOQUE TEC.');
        }
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Pacote ZIP inválido.' });
        return;
      }
    } else {
      // PE .exe check ('MZ')
      if (file.buffer[0] !== 0x4d || file.buffer[1] !== 0x5a) {
        res.status(400).json({ error: 'O arquivo .exe enviado não é um executável Windows válido.' });
        return;
      }
    }

    // 2. Always create automatic full backup before staging/applying update
    let backupResult: { filename: string; sizeBytes: number; createdAt: string };
    try {
      backupResult = await createFullBackup(
        db,
        'AUTOMATICO',
        req.user!.full_name,
        `Backup automático pré-atualização (${file.originalname})`
      );
    } catch (err) {
      res.status(500).json({
        error: `Falha ao criar backup de segurança antes da atualização. Nenhuma alteração foi feita: ${
          err instanceof Error ? err.message : String(err)
        }`,
      });
      return;
    }

    const now = new Date().toISOString();
    const stamp = now.replace(/[:.]/g, '-').slice(0, 19);
    const stageDir = path.join(paths.updates, `stage_${stamp}`);
    const previousVersion = getCurrentSystemVersion();

    try {
      fs.mkdirSync(stageDir, { recursive: true });
      const pkgTarget = path.join(stageDir, path.basename(file.originalname));
      fs.writeFileSync(pkgTarget, file.buffer);

      // Extract program payload ONLY to stageDir/app (never touching paths.root TEC data!)
      const stagedAppDir = path.join(stageDir, 'program_files');
      fs.mkdirSync(stagedAppDir, { recursive: true });
      let setupExeTarget: string | null = null;

      const extractBundleBuffer = (buf: Buffer) => {
        const zip = new AdmZip(buf);
        const rawEntries = zip.getEntries().filter((e) => !e.isDirectory);
        const nestedSetup = rawEntries.find((e) => /setup.*\.exe$/i.test(path.basename(e.entryName)));
        if (nestedSetup) {
          setupExeTarget = path.join(stagedAppDir, path.basename(nestedSetup.entryName));
          fs.writeFileSync(setupExeTarget, nestedSetup.getData());
          return;
        }
        const nestedBundle = rawEntries.find((e) => e.entryName.toLowerCase().endsWith('controleestoquetec-windows-x64.zip'));
        if (nestedBundle) {
          extractBundleBuffer(nestedBundle.getData());
          return;
        }
        const cleanNames = rawEntries.map((e) => e.entryName.replace(/\\/g, '/').replace(/^\/+/, ''));
        const firstSegs = cleanNames.map((n) => n.split('/')[0]).filter(Boolean);
        const commonPrefix = firstSegs.length > 0 && firstSegs.every((s) => s === firstSegs[0]) ? firstSegs[0] + '/' : '';

        for (const entry of rawEntries) {
          const cn = entry.entryName.replace(/\\/g, '/').replace(/^\/+/, '');
          const norm = commonPrefix && cn.startsWith(commonPrefix) ? cn.slice(commonPrefix.length) : cn;
          if (
            !norm ||
            norm.startsWith('TEC/') ||
            norm.startsWith('TEC_Dados/') ||
            norm.startsWith('node_modules/') ||
            norm === '.env' ||
            norm.endsWith('.db')
          ) {
            continue;
          }
          if (norm.toLowerCase().endsWith('controleestoquetec.exe')) {
            fs.writeFileSync(path.join(stagedAppDir, 'ControleEstoqueTEC.exe'), entry.getData());
            continue;
          }
          const dest = resolveSafeSubpath(stagedAppDir, norm);
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, entry.getData());
        }
      };

      if (ext === '.zip') {
        extractBundleBuffer(file.buffer);
      } else if (/setup/i.test(file.originalname)) {
        setupExeTarget = path.join(stagedAppDir, path.basename(file.originalname));
        fs.copyFileSync(pkgTarget, setupExeTarget);
      } else {
        fs.copyFileSync(pkgTarget, path.join(stagedAppDir, 'ControleEstoqueTEC.exe'));
      }

      // Generate Windows atomic swap + auto-restart script
      const appDir = process.cwd();
      const swapBat = path.join(stageDir, 'aplicar_atualizacao_e_reiniciar.bat');
      const rollbackHint = path.join(paths.backups, backupResult.filename);
      const isWin = process.platform === 'win32';
      const shortcutCommandWin = `if exist "${appDir}\\iniciar_servidor.bat" (
  powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut([Environment]::GetFolderPath('Desktop') + '\\ESTOQUE TEC. MOVIMENTACAO.lnk'); $s.TargetPath = '${appDir}\\iniciar_servidor.bat'; $s.WorkingDirectory = '${appDir}'; if (Test-Path '${appDir}\\ControleEstoqueTEC.exe') { $s.IconLocation = '${appDir}\\ControleEstoqueTEC.exe,0' }; $s.Save()" >nul 2>&1
) else if exist "${appDir}\\ControleEstoqueTEC.exe" (
  powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut([Environment]::GetFolderPath('Desktop') + '\\ESTOQUE TEC. MOVIMENTACAO.lnk'); $s.TargetPath = '${appDir}\\ControleEstoqueTEC.exe'; $s.WorkingDirectory = '${appDir}'; $s.IconLocation = '${appDir}\\ControleEstoqueTEC.exe,0'; $s.Save()" >nul 2>&1
) else if exist "${appDir}\\windows_scripts\\iniciar_servidor.bat" (
  powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut([Environment]::GetFolderPath('Desktop') + '\\ESTOQUE TEC. MOVIMENTACAO.lnk'); $s.TargetPath = '${appDir}\\windows_scripts\\iniciar_servidor.bat'; $s.WorkingDirectory = '${appDir}'; $s.Save()" >nul 2>&1
) else (
  powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut([Environment]::GetFolderPath('Desktop') + '\\ESTOQUE TEC. MOVIMENTACAO.lnk'); $s.TargetPath = 'cmd.exe'; $s.Arguments = '/c npm run start'; $s.WorkingDirectory = '${appDir}'; $s.Save()" >nul 2>&1
)`;
      const restartCommandWin = `if exist "${appDir}\\iniciar_servidor.bat" (
  start "" "${appDir}\\iniciar_servidor.bat"
) else if exist "${appDir}\\ControleEstoqueTEC.exe" (
  start "" "${appDir}\\ControleEstoqueTEC.exe"
) else (
  start "" /D "${appDir}" cmd /c "npm run start"
)`;
      const scriptContent = setupExeTarget
        ? `@echo off\r\ntitle ESTOQUE TEC - Atualizando Sistema\r\ntimeout /t 2 /nobreak >nul\r\ntaskkill /F /PID ${process.pid} >nul 2>&1\r\ntaskkill /F /IM ControleEstoqueTEC.exe >nul 2>&1\r\ntimeout /t 2 /nobreak >nul\r\nstart /wait "" "${setupExeTarget}" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART\r\n${shortcutCommandWin}\r\n${restartCommandWin}\r\n`
        : `@echo off\r\ntitle ESTOQUE TEC - Aplicando Atualizacao Segura\r\ntimeout /t 2 /nobreak >nul\r\ntaskkill /F /PID ${process.pid} >nul 2>&1\r\ntaskkill /F /IM ControleEstoqueTEC.exe >nul 2>&1\r\ntimeout /t 2 /nobreak >nul\r\necho TEST > "${appDir}\\.__write_test.tmp" 2>nul\r\nif exist "${appDir}\\.__write_test.tmp" (\r\n  del "${appDir}\\.__write_test.tmp" >nul 2>&1\r\n  xcopy /E /I /Y "${stagedAppDir}\\*" "${appDir}\\" >nul 2>&1\r\n) else (\r\n  powershell -NoProfile -Command "Start-Process cmd -Verb RunAs -Wait -ArgumentList '/c xcopy /E /I /Y \\"${stagedAppDir}\\*\\" \\"${appDir}\\\\\\"'" >nul 2>&1\r\n)\r\nif errorlevel 1 (\r\n  echo Falha ao copiar novos arquivos. Dados preservados em "${paths.root}". Backup: "${rollbackHint}".\r\n  exit /b 1\r\n)\r\n${shortcutCommandWin}\r\n${restartCommandWin}\r\n`;
      fs.writeFileSync(swapBat, scriptContent, 'utf8');

      // On non-Windows hosts, apply non-data staged files immediately
      if (!isWin) {
        const copyStagedSafely = (srcDir: string, destDir: string) => {
          for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
            const name = entry.name;
            if (['TEC', 'TEC_Dados', 'node_modules', '.env'].includes(name) || name.endsWith('.db')) {
              continue;
            }
            const srcPath = path.join(srcDir, name);
            const destPath = path.join(destDir, name);
            if (entry.isDirectory()) {
              fs.mkdirSync(destPath, { recursive: true });
              copyStagedSafely(srcPath, destPath);
            } else if (entry.isFile()) {
              fs.mkdirSync(path.dirname(destPath), { recursive: true });
              fs.copyFileSync(srcPath, destPath);
            }
          }
        };
        copyStagedSafely(stagedAppDir, appDir);
      }

      // Also update version marker in settings and log update history
      db.prepare(`
        INSERT INTO app_settings (key, value_json, updated_at)
        VALUES ('current_version', ?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
      `).run(JSON.stringify(packageVersion), now);

      const ins = db
        .prepare(`
          INSERT INTO system_updates (version, package_name, package_type, status, backup_filename, notes, applied_by, applied_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          packageVersion,
          file.originalname,
          ext.replace('.', '').toUpperCase(),
          isWin ? 'APLICADA_REINICIANDO' : 'APLICADA',
          backupResult.filename,
          `Atualização aplicada automaticamente a partir de ${stageDir}. Pasta de dados preservada em ${paths.root}.`,
          req.user!.full_name,
          now
        );

      recordAuditLog(db, {
        module: 'SISTEMA',
        action: 'ATUALIZACAO_SISTEMA',
        entityId: Number(ins.lastInsertRowid),
        summary: `Atualização "${file.originalname}" aplicada automaticamente (backup: ${backupResult.filename})`,
        userId: req.user!.id,
        userName: req.user!.full_name,
      });

      writeSystemLog('INFO', 'Atualização aplicada com backup automático', {
        package: file.originalname,
        backup: backupResult.filename,
        stageDir,
        autoRestart: isWin,
      });

      broadcastSync('system', 'update', packageVersion, req.user!.full_name);
      res.status(201).json({
        ok: true,
        updateId: Number(ins.lastInsertRowid),
        previousVersion,
        version: packageVersion,
        backupFilename: backupResult.filename,
        dataDirectoryPreserved: paths.root,
        stageDir,
        swapScript: swapBat,
        autoRestarting: isWin,
        message: isWin
          ? 'Backup de segurança criado e atualização iniciada automaticamente. Aguarde ~5 segundos enquanto o servidor reinicia.'
          : 'Backup de segurança criado e atualização aplicada com sucesso sem tocar na pasta de dados.',
      });

      if (isWin) {
        setTimeout(() => {
          try {
            const child = spawn('cmd.exe', ['/c', swapBat], {
              detached: true,
              stdio: 'ignore',
              windowsHide: true,
            });
            child.unref();
          } catch {
            // fallback: script remains in stageDir
          }
        }, 1200);
      }
    } catch (err) {
      // Automatic rollback in case staging failed
      try {
        const backupPath = path.join(paths.backups, backupResult.filename);
        if (fs.existsSync(backupPath)) {
          await restoreFromBackupBuffer(fs.readFileSync(backupPath), 'Rollback Automático de Atualização');
        }
      } catch {
        // ignore nested rollback error
      }
      getDb().prepare(`
        INSERT INTO system_updates (version, package_name, package_type, status, backup_filename, notes, applied_by, applied_at)
        VALUES (?, ?, ?, 'FALHOU_REVERTIDA', ?, ?, ?, ?)
      `).run(
        previousVersion,
        file.originalname,
        ext.replace('.', '').toUpperCase(),
        backupResult.filename,
        err instanceof Error ? err.message : String(err),
        req.user!.full_name,
        now
      );
      res.status(500).json({
        error: `Falha ao aplicar atualização. O sistema reverteu automaticamente para a versão anterior e preservou o backup ${backupResult.filename}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      });
    }
  }
);

app.post('/api/system/updates/:id/rollback', authenticateMiddleware, requireAdmin, async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const row = db.prepare('SELECT * FROM system_updates WHERE id = ?').get(id) as
    | { id: number; backup_filename: string; package_name: string }
    | undefined;
  if (!row || !row.backup_filename) {
    res.status(404).json({ error: 'Registro de atualização ou backup vinculado não encontrado.' });
    return;
  }
  const paths = ensureTecDirectories();
  const backupPath = resolveSafeSubpath(paths.backups, path.basename(row.backup_filename));
  if (!fs.existsSync(backupPath)) {
    res.status(404).json({ error: `Arquivo de backup ${row.backup_filename} não encontrado no disco.` });
    return;
  }
  await restoreFromBackupBuffer(fs.readFileSync(backupPath), req.user!.full_name);
  getDb().prepare("UPDATE system_updates SET status = 'REVERTIDA_MANUAL' WHERE id = ?").run(id);
  broadcastSync('backups', 'restore', row.backup_filename, req.user!.full_name);
  res.json({ ok: true, restoredBackup: row.backup_filename });
});

// Download complete Windows Python FastAPI + GitHub EXE kit (ADM only)
app.get('/api/system/download-windows-kit', authenticateMiddleware, requireAdmin, (_req, res) => {
  const zip = new AdmZip();
  const foldersToInclude = ['src', 'public', 'python_server', 'windows_scripts', 'docs', '.github', 'server'];
  for (const folder of foldersToInclude) {
    const abs = path.resolve(process.cwd(), folder);
    if (fs.existsSync(abs)) {
      zip.addLocalFolder(
        abs,
        folder,
        (filename) =>
          !filename.includes('__pycache__') &&
          !filename.endsWith('.pyc') &&
          !filename.endsWith('seed_logsmart.json')
      );
    }
  }
  const rootFiles = ['package.json', 'server.ts', 'index.html', 'vite.config.ts', 'tsconfig.json', '.gitignore', '.env.example', 'metadata.json', 'README.md'];
  for (const rf of rootFiles) {
    const abs = path.resolve(process.cwd(), rf);
    if (fs.existsSync(abs)) {
      zip.addLocalFile(abs, '');
    }
  }
  const buf = zip.toBuffer();
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="ESTOQUE_TEC_MOVIMENTACAO_GitHub_EXE.zip"');
  res.send(buf);
});

// Global Audit Log (Estoque + Oficina + Inventario + Sistema)
app.get('/api/audit-logs', authenticateMiddleware, requireAnyPermission(['view_stock', 'view_oficina']), (req, res) => {
  const db = getDb();
  const q = String(req.query.q || '').trim().toLowerCase();
  const moduleFilter = String(req.query.module || '').trim().toUpperCase();
  const userFilter = String(req.query.user || '').trim().toLowerCase();
  const rgFilter = String(req.query.rg || '').trim().toLowerCase();
  const fromDate = String(req.query.from || '').trim();
  const toDate = String(req.query.to || '').trim();
  const limit = Math.min(500, Math.max(20, Number(req.query.limit || 200)));

  const auditRows = db
    .prepare('SELECT id, module, action, entity_rg as rg, entity_id, summary, details_json, user_name, created_at FROM audit_logs ORDER BY id DESC LIMIT 400')
    .all() as Array<Record<string, unknown>>;

  const movementRows = db
    .prepare("SELECT id, 'ESTOQUE' as module, action_type as action, equipment_rg as rg, '' as entity_id, summary, details_json, user_name, created_at FROM movement_logs ORDER BY id DESC LIMIT 300")
    .all() as Array<Record<string, unknown>>;

  const combined = [...auditRows, ...movementRows].sort((a, b) =>
    String(b.created_at || '').localeCompare(String(a.created_at || ''))
  );

  const filtered = combined.filter((row) => {
    if (moduleFilter && moduleFilter !== 'TODOS' && String(row.module || '').toUpperCase() !== moduleFilter) return false;
    if (userFilter && !String(row.user_name || '').toLowerCase().includes(userFilter)) return false;
    if (rgFilter && !String(row.rg || '').toLowerCase().includes(rgFilter)) return false;
    if (fromDate && String(row.created_at || '').slice(0, 10) < fromDate) return false;
    if (toDate && String(row.created_at || '').slice(0, 10) > toDate) return false;
    if (q) {
      const hay = `${row.module} ${row.action} ${row.rg} ${row.summary} ${row.user_name}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  res.json({ logs: filtered.slice(0, limit), total: filtered.length });
});

// Operational Alerts (overdue OS, low stock parts, prolonged maintenance equipments)
app.get('/api/alerts', authenticateMiddleware, requireAnyPermission(['view_stock', 'view_oficina']), (_req, res) => {
  const db = getDb();
  let maintenanceAlertDays = 7;
  let lowPartThreshold = 2;
  const cfgRow = db.prepare("SELECT value_json FROM app_settings WHERE key = 'alerts_config'").get() as
    | { value_json: string }
    | undefined;
  if (cfgRow) {
    try {
      const parsed = JSON.parse(cfgRow.value_json);
      if (Number(parsed?.maintenanceAlertDays) > 0) maintenanceAlertDays = Number(parsed.maintenanceAlertDays);
      if (Number(parsed?.lowPartThreshold) >= 0) lowPartThreshold = Number(parsed.lowPartThreshold);
    } catch {
      // default
    }
  }

  const nowMs = Date.now();
  const todayIso = new Date().toISOString().slice(0, 10);

  // 1. Overdue OS in Oficina
  const overdueOs: Array<{ id: string; osOrcamento: string; rg: string; marca: string; modelo: string; situacao: string; reason: string }> = [];
  let lowParts: Array<{ name: string; quantity?: number; reason: string }> = [];
  const ordersRow = db.prepare("SELECT value_json FROM oficina_state WHERE key = 'orders'").get() as
    | { value_json: string }
    | undefined;
  if (ordersRow) {
    try {
      const orders = JSON.parse(ordersRow.value_json);
      if (Array.isArray(orders)) {
        for (const raw of orders) {
          const o = raw as Record<string, unknown>;
          const concl = String(o.statusOS || '').toUpperCase().includes('CONCLU') || Boolean(o.dataConclusao);
          if (concl) continue;
          const prev = String(o.previsaoEntrega || o.dataPrevisao || '').trim();
          const dataAv = String(o.dataAvaliacao || '').trim();
          let isOverdue = false;
          let reason = '';
          if (prev && /^\d{4}-\d{2}-\d{2}$/.test(prev) && prev < todayIso) {
            isOverdue = true;
            reason = `Previsão vencida (${prev})`;
          } else if (dataAv && /^\d{4}-\d{2}-\d{2}$/.test(dataAv)) {
            const ageDays = Math.floor((nowMs - new Date(dataAv).getTime()) / (86400 * 1000));
            if (ageDays > maintenanceAlertDays) {
              isOverdue = true;
              reason = `Aberta há ${ageDays} dias`;
            }
          }
          if (isOverdue) {
            overdueOs.push({
              id: String(o.id || ''),
              osOrcamento: String(o.osOrcamento || ''),
              rg: String(o.rg || ''),
              marca: String(o.marca || ''),
              modelo: String(o.modelo || ''),
              situacao: String(o.situacao || ''),
              reason,
            });
          }
        }
      }
    } catch {
      // ignore invalid json
    }
  }

  // Check Oficina config/parts inventory for low stock parts if quantities stored in config or parts catalog
  const partsCatalogRows = db
    .prepare("SELECT name, metadata_json FROM catalogs WHERE catalog_type IN ('PECA', 'PECA_ESTOQUE') AND is_active = 1")
    .all() as Array<{ name: string; metadata_json: string }>;
  for (const p of partsCatalogRows) {
    try {
      const meta = JSON.parse(p.metadata_json || '{}');
      const qty = Number(meta.quantidade ?? meta.qty);
      const minQty = Number(meta.minimo ?? lowPartThreshold);
      if (!Number.isNaN(qty) && qty <= minQty) {
        lowParts.push({ name: p.name, quantity: qty, reason: `Saldo ${qty} (mín. ${minQty})` });
      }
    } catch {
      // ignore
    }
  }

  // 2. Equipments in Maintenance > X days
  const maintRows = db
    .prepare(`
      SELECT rg, cdd, logomarca, modelo, status, condicao, updated_at, data_estoque
      FROM equipments
      WHERE is_active = 1 AND (NORM_PT(condicao) LIKE '%manutencao%' OR NORM_PT(status) LIKE '%manutencao%')
    `)
    .all() as Array<Record<string, unknown>>;

  const prolongedMaintenance: Array<{ rg: string; cdd: string; logomarca: string; modelo: string; days: number }> = [];
  for (const eq of maintRows) {
    const refDate = String(eq.updated_at || '');
    const t = refDate ? new Date(refDate).getTime() : 0;
    const days = t ? Math.floor((nowMs - t) / (86400 * 1000)) : 0;
    if (days >= maintenanceAlertDays) {
      prolongedMaintenance.push({
        rg: String(eq.rg),
        cdd: String(eq.cdd || ''),
        logomarca: String(eq.logomarca || ''),
        modelo: String(eq.modelo || ''),
        days,
      });
    }
  }

  // 3. Pending inventory review & unresolved Log Smart imports
  const pendingReviewScans = (
    db.prepare("SELECT COUNT(*) as c FROM inventory_scans WHERE review_status = 'PARA_CONFERIR'").get() as { c: number }
  ).c;
  const pendingImportDiffs = (
    db.prepare("SELECT COUNT(*) as c FROM import_diffs WHERE resolution = 'PENDENTE'").get() as { c: number }
  ).c;

  res.json({
    config: { maintenanceAlertDays, lowPartThreshold },
    overdueOs,
    lowParts,
    prolongedMaintenance,
    pendingReviewScans,
    pendingImportDiffs,
    totalAlerts: overdueOs.length + lowParts.length + prolongedMaintenance.length + (pendingReviewScans > 0 ? 1 : 0),
  });
});

// Global unified search across Active Stock, Exits, and Oficina OS
app.get('/api/global-search', authenticateMiddleware, requireAnyPermission(['view_stock', 'view_oficina']), (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) {
    res.json({ equipments: [], exits: [], oficinaOrders: [] });
    return;
  }
  const db = getDb();
  const normQ = q
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const like = `%${normQ}%`;

  const equipments = db
    .prepare(`
      SELECT rg, cdd, logomarca, modelo, etiqueta, status, condicao, patrimonio
      FROM equipments
      WHERE is_active = 1
        AND (NORM_PT(rg) LIKE ? OR NORM_PT(etiqueta) LIKE ? OR NORM_PT(modelo) LIKE ? OR NORM_PT(logomarca) LIKE ? OR NORM_PT(patrimonio) LIKE ? OR NORM_PT(os) LIKE ?)
      ORDER BY rg ASC
      LIMIT 20
    `)
    .all(like, like, like, like, like, like);

  const exits = db
    .prepare(`
      SELECT id, equipment_rg as rg, cdd, logomarca, modelo, exit_date, responsible, reason
      FROM exit_history
      WHERE NORM_PT(equipment_rg) LIKE ? OR NORM_PT(modelo) LIKE ? OR NORM_PT(responsible) LIKE ?
      ORDER BY exit_date DESC
      LIMIT 10
    `)
    .all(like, like, like);

  let oficinaOrders: Array<Record<string, unknown>> = [];
  const ordersRow = db.prepare("SELECT value_json FROM oficina_state WHERE key = 'orders'").get() as
    | { value_json: string }
    | undefined;
  if (ordersRow) {
    try {
      const parsed = JSON.parse(ordersRow.value_json);
      if (Array.isArray(parsed)) {
        oficinaOrders = parsed
          .filter((raw) => {
            const o = raw as Record<string, unknown>;
            const hay = `${o.osOrcamento || ''} ${o.osReprocesso || ''} ${o.rg || ''} ${o.marca || ''} ${o.modelo || ''} ${o.cdd || ''} ${o.situacao || ''} ${o.resumoPecas || ''}`
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '')
              .toLowerCase();
            return hay.includes(normQ);
          })
          .slice(0, 20);
      }
    } catch {
      // ignore
    }
  }

  res.json({ equipments, exits, oficinaOrders });
});

// Backup & Restore routes
app.get('/api/backups', authenticateMiddleware, requirePermission('view_stock'), (_req, res) => {
  const rows = getDb()
    .prepare('SELECT id, filename, size_bytes, backup_type, created_by, created_at, notes FROM backup_history ORDER BY created_at DESC')
    .all();
  res.json({ backups: rows });
});

app.get('/api/backups/location', authenticateMiddleware, requirePermission('manage_backups'), (_req, res) => {
  try {
    res.json({ directory: getBackupDirectory() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Não foi possível ler a pasta de backup.' });
  }
});

app.put('/api/backups/location', authenticateMiddleware, requirePermission('manage_backups'), (req, res) => {
  try {
    const directory = setBackupDirectory(String(req.body?.directory || ''));
    res.json({ ok: true, directory });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Pasta de backup inválida.' });
  }
});

app.post('/api/backups/create', authenticateMiddleware, requirePermission('manage_backups'), async (req: AuthenticatedRequest, res) => {
  try {
    const result = await createFullBackup(getDb(), 'MANUAL', req.user!.full_name, String(req.body?.notes || 'Backup manual'));
    broadcastSync('backups', 'create', result.filename, req.user!.full_name);
    res.status(201).json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao criar backup.' });
  }
});

app.get('/api/backups/:filename/download', authenticateMiddleware, requirePermission('manage_backups'), (req, res) => {
  const filename = path.basename(String(req.params.filename));
  const row = getDb()
    .prepare('SELECT filename, rel_path FROM backup_history WHERE filename = ? ORDER BY created_at DESC LIMIT 1')
    .get(filename) as { filename: string; rel_path: string } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Arquivo de backup não encontrado.' });
    return;
  }
  let abs: string;
  try {
    abs = resolveBackupHistoryPath(row.filename, row.rel_path);
  } catch {
    res.status(400).json({ error: 'Caminho de backup inválido.' });
    return;
  }
  if (!fs.existsSync(abs)) {
    res.status(404).json({ error: 'Arquivo de backup não encontrado.' });
    return;
  }
  res.download(abs, filename);
});

app.post(
  '/api/backups/inspect',
  authenticateMiddleware,
  requirePermission('manage_backups'),
  uploadMemory.single('file'),
  (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Envie um arquivo .zip de backup.' });
      return;
    }
    try {
      res.json(inspectBackupZip(req.file.buffer));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Backup inválido.' });
    }
  }
);

app.post(
  '/api/backups/restore',
  authenticateMiddleware,
  requirePermission('manage_backups'),
  uploadMemory.single('file'),
  async (req: AuthenticatedRequest, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Envie o arquivo .zip para restaurar.' });
      return;
    }
    try {
      const result = await restoreFromBackupBuffer(req.file.buffer, req.user!.full_name);
      broadcastSync('backups', 'restore', 'full', req.user!.full_name);
      res.json({ ok: true, result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Falha na restauração do backup.' });
    }
  }
);

// ==================== OFICINA (OS) & INTEGRACAO COM ESTOQUE ====================

function sanitizeOficinaPart(value: string): string {
  return String(value || '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 80);
}

function getOficinaStateRows(db: ReturnType<typeof getDb>) {
  const rows = db.prepare('SELECT key, value_json, updated_at FROM oficina_state').all() as Array<{
    key: string;
    value_json: string;
    updated_at: string;
  }>;
  const map: Record<string, string> = {};
  for (const r of rows) {
    map[r.key] = r.value_json;
  }
  const safeParse = <T,>(raw: string | undefined, fallback: T): T => {
    if (!raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  };
  let initialized = safeParse<boolean>(map.initialized, false);
  let updatedAt = safeParse<number>(map.updatedAt, 0);
  let orders = safeParse<unknown[]>(map.orders, []);
  let parts = safeParse<string[]>(map.parts, []);
  let config = safeParse<Record<string, unknown> | null>(map.config, null);

  if (!initialized) {
    const legacyCandidates = [
      path.join(getTecPaths().root, 'oficina-db.json'),
      path.resolve(process.cwd(), 'data', 'oficina-db.json'),
    ];
    for (const candidate of legacyCandidates) {
      if (fs.existsSync(candidate)) {
        try {
          const rawLegacy = JSON.parse(fs.readFileSync(candidate, 'utf8'));
          if (rawLegacy && typeof rawLegacy === 'object') {
            initialized = Boolean(rawLegacy.initialized ?? true);
            updatedAt = Number(rawLegacy.updatedAt || Date.now());
            orders = Array.isArray(rawLegacy.orders) ? rawLegacy.orders : [];
            parts = Array.isArray(rawLegacy.parts) ? rawLegacy.parts : [];
            config = rawLegacy.config && typeof rawLegacy.config === 'object' ? rawLegacy.config : null;
            const now = new Date().toISOString();
            const upsert = db.prepare(`
              INSERT INTO oficina_state (key, value_json, updated_at) VALUES (?, ?, ?)
              ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
            `);
            upsert.run('initialized', JSON.stringify(initialized), now);
            upsert.run('updatedAt', JSON.stringify(updatedAt), now);
            upsert.run('orders', JSON.stringify(orders), now);
            upsert.run('parts', JSON.stringify(parts), now);
            upsert.run('config', JSON.stringify(config), now);
            break;
          }
        } catch {
          // ignore unreadable legacy file
        }
      }
    }
  }

  return { initialized, updatedAt, orders, parts, config };
}

app.get('/api/oficina/state', authenticateMiddleware, requireAnyPermission(['view_oficina', 'view_stock']), (_req, res) => {
  const db = getDb();
  const state = getOficinaStateRows(db);
  const stockMaintenanceEquipments = db
    .prepare(`
      SELECT rg, cdd, logomarca, modelo, etiqueta, status, condicao, os, data_estoque, tag_comment, updated_at
      FROM equipments
      WHERE is_active = 1
        AND (NORM_PT(condicao) LIKE '%manutencao%' OR NORM_PT(status) LIKE '%manutencao%')
      ORDER BY updated_at DESC, rg ASC
    `)
    .all();

  const stockCatalogHints = {
    cdds: (db.prepare("SELECT DISTINCT TRIM(cdd) as v FROM equipments WHERE is_active = 1 AND TRIM(cdd) != ''").all() as Array<{ v: string }>).map((r) => r.v),
    marcas: (db.prepare("SELECT DISTINCT TRIM(logomarca) as v FROM equipments WHERE is_active = 1 AND TRIM(logomarca) != ''").all() as Array<{ v: string }>).map((r) => r.v),
    modelos: (db.prepare("SELECT DISTINCT TRIM(modelo) as v FROM equipments WHERE is_active = 1 AND TRIM(modelo) != ''").all() as Array<{ v: string }>).map((r) => r.v),
  };

  const serverAttachmentList = db
    .prepare('SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments ORDER BY uploaded_at DESC')
    .all();

  res.json({
    ...state,
    stockMaintenanceEquipments,
    stockCatalogHints,
    serverAttachmentList,
  });
});

app.put(
  '/api/oficina/state',
  authenticateMiddleware,
  requireAnyPermission(['create_os', 'edit_os', 'conclude_os', 'reopen_os', 'delete_os', 'manage_parts', 'edit_stock', 'batch_edit']),
  (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      orders?: Array<Record<string, unknown>>;
      parts?: string[];
      config?: Record<string, unknown> | null;
    };
    if (!body || !Array.isArray(body.orders) || !Array.isArray(body.parts)) {
      res.status(400).json({ error: 'Payload inválido para estado da Oficina.' });
      return;
    }

    const db = getDb();
    const prevState = getOficinaStateRows(db);
    const prevOrders = Array.isArray(prevState.orders) ? (prevState.orders as Array<Record<string, unknown>>) : [];
    const prevMap = new Map(prevOrders.map((o) => [String(o.id || ''), o]));
    const nextMap = new Map(body.orders.map((o) => [String(o.id || ''), o]));

    const now = new Date().toISOString();
    const nextUpdatedAt = Date.now();
    const upsert = db.prepare(`
      INSERT INTO oficina_state (key, value_json, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
    `);
    const tx = db.transaction(() => {
      upsert.run('initialized', JSON.stringify(true), now);
      upsert.run('updatedAt', JSON.stringify(nextUpdatedAt), now);
      upsert.run('orders', JSON.stringify(body.orders), now);
      upsert.run('parts', JSON.stringify(body.parts), now);
      upsert.run('config', JSON.stringify(body.config ?? null), now);

      for (const [oid, nextO] of nextMap.entries()) {
        const prevO = prevMap.get(oid);
        const rg = String(nextO.rg || '').trim();
        const osLabel = String(nextO.osOrcamento || oid);
        if (!prevO) {
          recordAuditLog(db, {
            module: 'OFICINA',
            action: 'OS_CRIADA',
            entityRg: rg,
            entityId: oid,
            summary: `OS ${osLabel} criada na Oficina${rg ? ` (RG ${rg})` : ''}`,
            userId: req.user!.id,
            userName: req.user!.full_name,
          });
        } else if (JSON.stringify(prevO) !== JSON.stringify(nextO)) {
          const wasConcl = String(prevO.statusOS || '').toUpperCase().includes('CONCLU') || Boolean(prevO.dataConclusao);
          const isConcl = String(nextO.statusOS || '').toUpperCase().includes('CONCLU') || Boolean(nextO.dataConclusao);
          const action = !wasConcl && isConcl ? 'OS_CONCLUIDA' : wasConcl && !isConcl ? 'OS_REABERTA' : 'OS_EDITADA';
          recordAuditLog(db, {
            module: 'OFICINA',
            action,
            entityRg: rg,
            entityId: oid,
            summary: `${action === 'OS_CONCLUIDA' ? 'OS concluída' : action === 'OS_REABERTA' ? 'OS reaberta' : 'OS atualizada'}: ${osLabel}${rg ? ` (RG ${rg})` : ''}`,
            userId: req.user!.id,
            userName: req.user!.full_name,
          });
        }
      }
      for (const [oid, prevO] of prevMap.entries()) {
        if (!nextMap.has(oid)) {
          recordAuditLog(db, {
            module: 'OFICINA',
            action: 'OS_EXCLUIDA',
            entityRg: String(prevO.rg || ''),
            entityId: oid,
            summary: `OS ${String(prevO.osOrcamento || oid)} excluída da Oficina`,
            userId: req.user!.id,
            userName: req.user!.full_name,
          });
        }
      }
    });
    tx();

    broadcastSync('oficina', 'update', 'state', req.user!.full_name);
    res.json({ ok: true, updatedAt: nextUpdatedAt });
  }
);

app.post(
  '/api/oficina/sync-stock-condition',
  authenticateMiddleware,
  requireAnyPermission(['edit_stock', 'conclude_os', 'manage_scrap']),
  (req: AuthenticatedRequest, res) => {
    const { rg, condicao, status, obs } = req.body as {
      rg?: string;
      condicao?: string;
      status?: string;
      obs?: string;
    };
    const cleanRg = String(rg || '').trim();
    if (!cleanRg || !condicao?.trim()) {
      res.status(400).json({ error: 'Informe RG e nova condição para atualizar o Estoque.' });
      return;
    }

    const db = getDb();
    const eq = db.prepare('SELECT rg, condicao, status FROM equipments WHERE rg = ? AND is_active = 1').get(cleanRg) as
      | { rg: string; condicao: string; status: string }
      | undefined;
    if (!eq) {
      res.status(404).json({ error: `Equipamento RG ${cleanRg} não encontrado no estoque ativo.` });
      return;
    }

    const now = new Date().toISOString();
    const nextStatus = status?.trim() || eq.status;
    db.prepare('UPDATE equipments SET condicao = ?, status = ?, updated_at = ?, updated_by = ? WHERE rg = ?').run(
      condicao.trim(),
      nextStatus,
      now,
      req.user!.full_name,
      cleanRg
    );
    syncEquipmentCatalogs(db);

    db.prepare(`
      INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_name, created_at)
      VALUES (?, 'OFICINA_RETORNO', ?, ?, ?, ?)
    `).run(
      cleanRg,
      `Oficina atualizou condição para "${condicao.trim()}"${obs ? ` · ${obs}` : ''}`,
      JSON.stringify({ previousCondicao: eq.condicao, condicao: condicao.trim(), previousStatus: eq.status, status: nextStatus }),
      req.user!.full_name,
      now
    );

    recordAuditLog(db, {
      module: 'OFICINA',
      action: 'SINCRONIZAR_ESTOQUE',
      entityRg: cleanRg,
      summary: `Condição atualizada no Estoque para "${condicao.trim()}" via Oficina`,
      userId: req.user!.id,
      userName: req.user!.full_name,
    });

    broadcastSync('equipments', 'update', cleanRg, req.user!.full_name);
    res.json({ ok: true, rg: cleanRg, condicao: condicao.trim(), status: nextStatus });
  }
);

app.post(
  '/api/oficina/order/update-os-number',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os']),
  (req: AuthenticatedRequest, res) => {
    const { orderId, oldOs, newOs, rg } = req.body as {
      orderId?: string;
      oldOs?: string;
      newOs?: string;
      rg?: string;
    };
    const cleanOrderId = String(orderId || '').trim();
    const cleanOldOs = String(oldOs || '').trim();
    const cleanNewOs = String(newOs || '').trim();
    const cleanRg = String(rg || '').trim();

    if (!cleanOrderId || !cleanNewOs) {
      res.status(400).json({ error: 'Informe orderId e o novo número de OS.' });
      return;
    }

    const db = getDb();
    const paths = ensureTecDirectories();
    const now = new Date().toISOString();

    const attRows = db
      .prepare('SELECT id, slot, file_name, rel_path, mime_type FROM oficina_attachments WHERE order_id = ?')
      .all(cleanOrderId) as Array<{ id: number; slot: string; file_name: string; rel_path: string; mime_type: string }>;

    let renamedCount = 0;
    const renameErrors: string[] = [];
    for (const att of attRows) {
      let movedFile = false;
      let oldAbs = '';
      let newAbs = '';
      try {
        const ext = path.extname(att.file_name) || '.jpg';
        const safeOs = cleanNewOs.replace(/[^a-zA-Z0-9_-]/g, '') || 'OS';
        const newFileName = `${safeOs}_${att.slot}${ext}`;
        const newRelPath = `${sanitizeOficinaPart(cleanOrderId)}_${sanitizeOficinaPart(att.slot)}_${newFileName}`;

        oldAbs = resolveSafeSubpath(paths.oficina_anexos, att.rel_path);
        newAbs = resolveSafeSubpath(paths.oficina_anexos, newRelPath);

        movedFile = renameFileWithoutOverwrite(oldAbs, newAbs);

        db.prepare('UPDATE oficina_attachments SET file_name = ?, rel_path = ? WHERE id = ?').run(
          newFileName,
          newRelPath,
          att.id
        );
        renamedCount++;
      } catch (err) {
        if (movedFile && oldAbs && newAbs) {
          try {
            renameFileWithoutOverwrite(newAbs, oldAbs);
          } catch (rollbackError) {
            renameErrors.push(
              `${att.file_name}: ${String(err)}; também não foi possível restaurar o nome anterior: ${String(rollbackError)}`
            );
            continue;
          }
        }
        renameErrors.push(`${att.file_name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (cleanRg) {
      const eq = db.prepare('SELECT id, rg, os FROM equipments WHERE rg = ? AND is_active = 1').get(cleanRg) as
        | { id: number; rg: string; os: string }
        | undefined;
      if (eq) {
        db.prepare('UPDATE equipments SET os = ?, updated_at = ?, updated_by = ? WHERE rg = ?').run(
          cleanNewOs,
          now,
          req.user!.full_name,
          cleanRg
        );

        db.prepare(`
          INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_name, created_at)
          VALUES (?, 'OFICINA_NUMERO_OS', ?, ?, ?, ?)
        `).run(
          cleanRg,
          `OS alterada de "${cleanOldOs || '-'}" para "${cleanNewOs}" na Oficina`,
          JSON.stringify({ previousOs: cleanOldOs, newOs: cleanNewOs, orderId: cleanOrderId }),
          req.user!.full_name,
          now
        );
      }
    }

    recordAuditLog(db, {
      module: 'OFICINA',
      action: 'ALTERACAO_NUMERO_OS',
      entityRg: cleanRg || undefined,
      entityId: cleanOrderId,
      summary:       `Número da OS alterado de "${cleanOldOs || '-'}" para "${cleanNewOs}" (${renamedCount} anexo(s) renomeados; ${renameErrors.length} falha(s))`,
      userId: req.user!.id,
      userName: req.user!.full_name,
    });

    broadcastSync('oficina', 'update', cleanOrderId, req.user!.full_name);
    res.json({ ok: renameErrors.length === 0, orderId: cleanOrderId, newOs: cleanNewOs, renamedCount, errors: renameErrors });
  }
);

app.post(
  '/api/oficina/sync-technician-parecer',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os']),
  (req: AuthenticatedRequest, res) => {
    const { orderId, rg, parecerTecnico, situacao, observacoes, temperaturaFinal } = req.body as {
      orderId?: string;
      rg?: string;
      parecerTecnico?: string;
      situacao?: string;
      observacoes?: string;
      temperaturaFinal?: string;
    };
    const cleanRg = String(rg || '').trim();
    const cleanOrderId = String(orderId || '').trim();
    const cleanParecer = String(parecerTecnico || '').trim();
    const cleanSituacao = String(situacao || '').trim();
    const cleanObs = String(observacoes || '').trim();

    const db = getDb();
    const now = new Date().toISOString();

    if (cleanRg) {
      const eq = db.prepare('SELECT id, rg, tag_comment FROM equipments WHERE rg = ? AND is_active = 1').get(cleanRg) as
        | { id: number; rg: string; tag_comment: string }
        | undefined;
      if (eq) {
        const prevTag = String(eq.tag_comment || '').trim();
        const oficinaPart = `[Oficina: ${cleanParecer || cleanSituacao}]${cleanObs ? ` ${cleanObs}` : ''}`;
        const cleanedPrev = prevTag.replace(/\[Oficina:[^\]]*\].*$/, '').replace(/[\s|·-]+$/, '').trim();
        const comment = cleanedPrev ? `${cleanedPrev} | ${oficinaPart}` : oficinaPart;
        db.prepare('UPDATE equipments SET tag_comment = ?, updated_at = ?, updated_by = ? WHERE rg = ?').run(
          comment,
          now,
          req.user!.full_name,
          cleanRg
        );

        db.prepare(`
          INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_name, created_at)
          VALUES (?, 'OFICINA_PARECER', ?, ?, ?, ?)
        `).run(
          cleanRg,
          `Parecer Técnico da Oficina: ${cleanParecer || '-'} (${cleanSituacao || '-'})${cleanObs ? ` · Obs: ${cleanObs}` : ''}`,
          JSON.stringify({ parecerTecnico: cleanParecer, situacao: cleanSituacao, observacoes: cleanObs, temperaturaFinal, orderId: cleanOrderId }),
          req.user!.full_name,
          now
        );
      }
    }

    recordAuditLog(db, {
      module: 'OFICINA',
      action: 'PARECER_TECNICO',
      entityRg: cleanRg || undefined,
      entityId: cleanOrderId,
      summary: `Parecer registrado por ${req.user!.full_name}: "${cleanParecer || '-'}" (${cleanSituacao || '-'})${cleanRg ? ` no RG ${cleanRg}` : ''}`,
      userId: req.user!.id,
      userName: req.user!.full_name,
    });

    if (cleanRg) {
      broadcastSync('equipments', 'update', cleanRg, req.user!.full_name);
    }
    broadcastSync('oficina', 'update', cleanOrderId, req.user!.full_name);
    res.json({ ok: true });
  }
);

app.get('/api/oficina/attachments/list', authenticateMiddleware, requireAnyPermission(['view_oficina', 'view_stock']), (req, res) => {
  const orderId = String(req.query.orderId || '').trim();
  const rg = String(req.query.rg || '').trim();
  const db = getDb();
  let rows: Array<Record<string, unknown>> = [];
  if (orderId) {
    rows = db
      .prepare('SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE order_id = ? ORDER BY uploaded_at DESC')
      .all(orderId) as Array<Record<string, unknown>>;
  } else if (rg) {
    rows = db
      .prepare('SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE rg = ? ORDER BY uploaded_at DESC')
      .all(rg) as Array<Record<string, unknown>>;
  } else {
    rows = db
      .prepare('SELECT order_id, slot, file_name, mime_type, size_bytes, uploaded_at, rg, uploaded_by FROM oficina_attachments ORDER BY uploaded_at DESC LIMIT 500')
      .all() as Array<Record<string, unknown>>;
  }
  res.json({ attachments: rows });
});

app.get('/api/oficina/attachments/:orderId/:slot/raw', authenticateMiddleware, (req, res) => {
  const orderId = String(req.params.orderId || '').trim();
  const slot = String(req.params.slot || '').trim();
  const db = getDb();
  const row = db
    .prepare('SELECT order_id, slot, file_name, mime_type, rel_path, uploaded_at FROM oficina_attachments WHERE order_id = ? AND slot = ?')
    .get(orderId, slot) as
    | { order_id: string; slot: string; file_name: string; mime_type: string; rel_path: string; uploaded_at: string }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Anexo da oficina não encontrado.' });
    return;
  }
  const paths = ensureTecDirectories();
  const abs = resolveSafeSubpath(paths.oficina_anexos, row.rel_path);
  if (!fs.existsSync(abs)) {
    res.status(404).json({ error: 'Arquivo físico do anexo não encontrado.' });
    return;
  }
  const download = req.query.download === '1';
  res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
  res.setHeader(
    'Content-Disposition',
    `${download ? 'attachment' : 'inline'}; filename="${encodeURIComponent(row.file_name)}"`
  );
  res.setHeader('Cache-Control', 'private, max-age=300');
  fs.createReadStream(abs).pipe(res);
});

app.get('/api/oficina/attachments/:orderId/:slot', authenticateMiddleware, requireAnyPermission(['view_oficina', 'view_stock']), (req, res) => {
  const orderId = String(req.params.orderId || '').trim();
  const slot = String(req.params.slot || '').trim();
  const db = getDb();
  const row = db
    .prepare('SELECT order_id, slot, file_name, mime_type, rel_path, uploaded_at, rg, uploaded_by FROM oficina_attachments WHERE order_id = ? AND slot = ?')
    .get(orderId, slot) as
    | { order_id: string; slot: string; file_name: string; mime_type: string; rel_path: string; uploaded_at: string; rg?: string; uploaded_by?: string }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Anexo da oficina não encontrado.' });
    return;
  }
  const paths = ensureTecDirectories();
  const abs = resolveSafeSubpath(paths.oficina_anexos, row.rel_path);
  if (!fs.existsSync(abs)) {
    res.status(404).json({ error: 'Arquivo físico do anexo não encontrado.' });
    return;
  }
  const buf = fs.readFileSync(abs);
  const dataUrl = `data:${row.mime_type || 'application/octet-stream'};base64,${buf.toString('base64')}`;
  res.json({
    ok: true,
    orderId: row.order_id,
    slot: row.slot,
    fileName: row.file_name,
    mimeType: row.mime_type,
    uploadedAt: row.uploaded_at,
    rg: row.rg || '',
    uploadedBy: row.uploaded_by || 'Sistema',
    dataUrl,
  });
});

function saveOficinaAttachmentToDisk(
  orderId: string,
  slot: string,
  buf: Buffer,
  fileName: string,
  mimeType: string,
  rg: string,
  actorName: string
) {
  if (buf.length > 25 * 1024 * 1024) {
    throw new Error('Anexo excede o limite máximo de 25 MB.');
  }
  const safeFileName = sanitizeOficinaPart(fileName || `${orderId}_${slot}.bin`) || `${Date.now()}.bin`;
  const storedRel = `${sanitizeOficinaPart(orderId)}_${sanitizeOficinaPart(slot)}_${safeFileName}`;
  const paths = ensureTecDirectories();
  const abs = resolveSafeSubpath(paths.oficina_anexos, storedRel);
  fs.writeFileSync(abs, buf);

  const now = new Date().toISOString();
  const db = getDb();
  db.prepare(`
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
  `).run(orderId, slot, safeFileName, mimeType || 'application/octet-stream', buf.length, storedRel, now, rg, actorName, now);

  recordAuditLog(db, {
    module: 'OFICINA',
    action: 'ANEXO_OFICINA',
    entityRg: rg,
    entityId: orderId,
    summary: `Anexo salvo na Oficina (${slot}): ${safeFileName}`,
    userName: actorName,
  });

  broadcastSync('oficina', 'attachment', orderId, actorName);
  return { ok: true, orderId, slot, fileName: safeFileName, mimeType, size: buf.length, uploadedAt: now, rg, uploadedBy: actorName };
}

// Multipart upload (ideal for mobile camera photos without base64 JSON inflation)
app.post(
  '/api/oficina/attachments/:orderId/:slot/upload',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os', 'manage_attachments', 'edit_stock']),
  uploadMemory.single('file'),
  (req: AuthenticatedRequest, res) => {
    const orderId = String(req.params.orderId || '').trim();
    const slot = String(req.params.slot || '').trim();
    const rg = String(req.body?.rg || '').trim();
    const file = req.file;
    if (!orderId || !slot || !file) {
      res.status(400).json({ error: 'Envie o arquivo e informe orderId/slot.' });
      return;
    }
    try {
      const saved = saveOficinaAttachmentToDisk(
        orderId,
        slot,
        file.buffer,
        file.originalname,
        file.mimetype || 'application/octet-stream',
        rg,
        req.user!.full_name
      );
      res.json(saved);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao salvar anexo.' });
    }
  }
);

app.put(
  '/api/oficina/attachments/:orderId/:slot',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'create_os', 'manage_attachments', 'edit_stock']),
  (req: AuthenticatedRequest, res) => {
    const orderId = String(req.params.orderId || '').trim();
    const slot = String(req.params.slot || '').trim();
    const { fileName, mimeType, dataUrl, rg } = req.body as {
      fileName?: string;
      mimeType?: string;
      dataUrl?: string;
      rg?: string;
    };
    if (!orderId || !slot || !dataUrl) {
      res.status(400).json({ error: 'Dados do anexo da oficina incompletos.' });
      return;
    }
    const commaIdx = dataUrl.indexOf(',');
    const base64Part = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    const buf = Buffer.from(base64Part, 'base64');
    try {
      const saved = saveOficinaAttachmentToDisk(
        orderId,
        slot,
        buf,
        fileName || `${orderId}_${slot}.bin`,
        mimeType || 'application/octet-stream',
        String(rg || '').trim(),
        req.user!.full_name
      );
      res.json(saved);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erro ao salvar anexo.' });
    }
  }
);

app.delete(
  '/api/oficina/attachments/order/:orderId',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'delete_os', 'manage_attachments', 'edit_stock']),
  (req: AuthenticatedRequest, res) => {
    const orderId = String(req.params.orderId || '').trim();
    const db = getDb();
    const rows = db.prepare('SELECT rel_path FROM oficina_attachments WHERE order_id = ?').all(orderId) as Array<{ rel_path: string }>;
    const paths = ensureTecDirectories();
    for (const r of rows) {
      try {
        const abs = resolveSafeSubpath(paths.oficina_anexos, r.rel_path);
        if (fs.existsSync(abs)) fs.unlinkSync(abs);
      } catch {
        // ignore missing file
      }
    }
    db.prepare('DELETE FROM oficina_attachments WHERE order_id = ?').run(orderId);
    broadcastSync('oficina', 'attachment-delete', orderId, req.user!.full_name);
    res.json({ ok: true });
  }
);

app.delete(
  '/api/oficina/attachments/:orderId/:slot',
  authenticateMiddleware,
  requireAnyPermission(['edit_os', 'delete_os', 'manage_attachments', 'edit_stock']),
  (req: AuthenticatedRequest, res) => {
    const orderId = String(req.params.orderId || '').trim();
    const slot = String(req.params.slot || '').trim();
    const db = getDb();
    const row = db.prepare('SELECT rel_path FROM oficina_attachments WHERE order_id = ? AND slot = ?').get(orderId, slot) as
      | { rel_path: string }
      | undefined;
    if (row) {
      try {
        const abs = resolveSafeSubpath(ensureTecDirectories().oficina_anexos, row.rel_path);
        if (fs.existsSync(abs)) fs.unlinkSync(abs);
      } catch {
        // ignore missing file
      }
      db.prepare('DELETE FROM oficina_attachments WHERE order_id = ? AND slot = ?').run(orderId, slot);
    }
    broadcastSync('oficina', 'attachment-delete', orderId, req.user!.full_name);
    res.json({ ok: true });
  }
);

// Start daily automatic backup scheduler
startBackupScheduler();

// Vite middleware in dev / Static serving in production
async function bootstrapServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: process.env.DISABLE_HMR === 'true' ? false : { server },
        ...(process.env.DISABLE_HMR !== 'true' ? { hmr: { server } } : {}),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[TEC] Porta ${PORT} já está em uso.`);
      process.exit(1);
    }
    throw err;
  });

  const shutdown = () => {
    stopRemoteTunnel();
    wss.close();
    wssHttps?.close();
    httpsServer?.close();
    server.close(() => {
      process.exit(0);
    });
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  server.listen(PORT, '0.0.0.0', () => {
    writeSystemLog('INFO', `Servidor ESTOQUE TEC. MOVIMENTAÇÃO iniciado na porta ${PORT}`);
    console.log(`[TEC] ESTOQUE TEC. MOVIMENTAÇÃO ativo em http://localhost:${PORT}`);
    const tunnelCfg = getRemoteTunnelConfig();
    if (tunnelCfg.autoStart) {
      startRemoteTunnel(PORT).catch((err) => {
        writeSystemLog('WARN', 'Falha ao auto-iniciar túnel externo', { error: String(err) });
      });
    }
  });

  // Start optional parallel Local LAN HTTPS listener (preserves plain HTTP on port 3000 for healthchecks)
  const httpsCfg = getHttpsConfig();
  if (httpsCfg.enabled && httpsCfg.port !== PORT) {
    try {
      const certStatus = ensureLocalHttpsCertificate(false);
      if (certStatus.exists) {
        const key = fs.readFileSync(certStatus.keyPath, 'utf8');
        const cert = fs.readFileSync(certStatus.certPath, 'utf8');
        httpsServer = https.createServer({ key, cert }, app);
        httpsServer.on('error', (err) => {
          writeSystemLog('WARN', 'Aviso ao iniciar listener HTTPS local paralelo', { error: err.message });
        });
        httpsServer.listen(httpsCfg.port, '0.0.0.0', () => {
          wssHttps = new WebSocketServer({ server: httpsServer!, path: '/ws' });
          wssHttps.on('error', (err) => {
            writeSystemLog('WARN', 'Erro no WebSocket HTTPS local', { error: err.message });
          });
          wssHttps.on('connection', authorizeSyncSocket);
          writeSystemLog('INFO', `Servidor HTTPS LAN ativo na porta ${httpsCfg.port}`);
          console.log(`[TEC] HTTPS local disponível em https://localhost:${httpsCfg.port}`);
        });
      }
    } catch (err) {
      writeSystemLog('WARN', 'Não foi possível iniciar HTTPS local paralelo', { error: String(err) });
    }
  }
}

bootstrapServer();
