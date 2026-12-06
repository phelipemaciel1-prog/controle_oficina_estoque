import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import * as XLSX from 'xlsx';
import { syncEquipmentCatalogs } from './db.ts';
import { ensureTecDirectories, writeSystemLog } from './paths.ts';

export interface ParsedLogSmartRow {
  rg: string;
  cdd: string;
  logomarca: string;
  modelo: string;
  etiqueta: string;
  status: string;
  condicao: string;
  sta: string;
  data_estoque: string;
  hu: string;
  contrato: string;
  nf: string;
  os: string;
  descricao: string;
  endereco: string;
  quantidade: number;
  reservado: number;
  saldo: number;
  data_fabricacao: string;
  patrimonio: string;
  voltagem: string;
  legenda: string;
  cliente_nacional: string;
  canal: string;
  conectividade: string;
  raw: Record<string, string | number>;
}

const COMPARABLE_FIELDS: Array<{ field: keyof ParsedLogSmartRow; label: string }> = [
  { field: 'cdd', label: 'CDD' },
  { field: 'rg', label: 'RG' },
  { field: 'logomarca', label: 'Logomarca' },
  { field: 'modelo', label: 'Modelo' },
  { field: 'etiqueta', label: 'Etiqueta' },
  { field: 'status', label: 'Status' },
  { field: 'condicao', label: 'Condição' },
  { field: 'sta', label: 'STA' },
  { field: 'data_estoque', label: 'Data Estoque' },
  { field: 'hu', label: 'HU' },
  { field: 'contrato', label: 'Contrato' },
  { field: 'nf', label: 'NF' },
  { field: 'os', label: 'OS' },
  { field: 'descricao', label: 'Descrição' },
  { field: 'endereco', label: 'Endereço' },
  { field: 'quantidade', label: 'Quantidade' },
  { field: 'reservado', label: 'Reservado' },
  { field: 'saldo', label: 'Saldo' },
  { field: 'data_fabricacao', label: 'Data Fabricação' },
  { field: 'patrimonio', label: 'Patrimônio' },
  { field: 'voltagem', label: 'Voltagem' },
  { field: 'legenda', label: 'Legenda' },
  { field: 'cliente_nacional', label: 'Cliente Nacional' },
  { field: 'canal', label: 'Canal' },
  { field: 'conectividade', label: 'Conectividade' },
];

function normalizeHeaderKey(key: string): string {
  return key
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const HEADER_TO_FIELD: Record<string, keyof ParsedLogSmartRow> = {
  sta: 'sta',
  cdd: 'cdd',
  dataestoque: 'data_estoque',
  dataentradaestoque: 'data_estoque',
  hu: 'hu',
  contrato: 'contrato',
  rg: 'rg',
  nf: 'nf',
  nflogsmart: 'nf',
  os: 'os',
  equipamento: 'modelo',
  modelo: 'modelo',
  descricao: 'descricao',
  endereco: 'endereco',
  quantidade: 'quantidade',
  reservado: 'reservado',
  saldo: 'saldo',
  status: 'status',
  condicao: 'condicao',
  datafabricacao: 'data_fabricacao',
  logomarca: 'logomarca',
  marca: 'logomarca',
  etiqueta: 'etiqueta',
  patrimonio: 'patrimonio',
  voltagem: 'voltagem',
  legenda: 'legenda',
  clientenacional: 'cliente_nacional',
  cliente: 'cliente_nacional',
  canal: 'canal',
  conectividade: 'conectividade',
};

function cleanCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return '';
    const d = String(val.getUTCDate()).padStart(2, '0');
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const y = val.getUTCFullYear();
    return `${d}/${m}/${y}`;
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return '';
    if (Number.isInteger(val)) {
      return val.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 0 });
    }
    return String(val).replace(/\.0+$/, '');
  }
  let s = String(val)
    .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, ' ')
    .trim();
  // Strip Excel leading apostrophe prefix (e.g. '2221927801988-2)
  while (s.startsWith("'")) {
    s = s.slice(1).trim();
  }
  // Strip trailing .0 from numeric strings like 2221927801988.0
  if (/^\d+\.0+$/.test(s)) {
    s = s.replace(/\.0+$/, '');
  }
  return s;
}

function cleanCompareValue(val: unknown): string {
  return cleanCell(val).replace(/\s+/g, ' ');
}

function normalizeRgExact(rg: string): string {
  return cleanCell(rg).replace(/\s+/g, '').toUpperCase();
}

function normalizeRgLoose(rg: string): string {
  const alnum = cleanCell(rg).replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const stripped = alnum.replace(/^0+/, '');
  return stripped || alnum;
}

function cleanNumber(val: unknown, fallback: number): number {
  if (val === null || val === undefined || val === '') return fallback;
  const s = cleanCell(val).replace(',', '.');
  if (!s) return fallback;
  const n = Number(s);
  return Number.isFinite(n) ? n : fallback;
}

function detectHeaderRowIndex(matrix: unknown[][]): number {
  const limit = Math.min(25, matrix.length);
  let fallbackRgRow = -1;
  for (let i = 0; i < limit; i++) {
    const row = matrix[i];
    if (!Array.isArray(row)) continue;
    let hasRg = false;
    let knownCount = 0;
    for (const cell of row) {
      const key = normalizeHeaderKey(cleanCell(cell));
      if (!key) continue;
      if (key === 'rg') hasRg = true;
      if (HEADER_TO_FIELD[key]) knownCount++;
    }
    if (hasRg && knownCount >= 2) return i;
    if (hasRg && fallbackRgRow < 0) fallbackRgRow = i;
  }
  return fallbackRgRow >= 0 ? fallbackRgRow : 0;
}

export function parseLogSmartBuffer(buffer: Buffer, filename = ''): ParsedLogSmartRow[] {
  let wb: XLSX.WorkBook;
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.csv') {
    const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
    wb = XLSX.read(text, { type: 'string', cellDates: true });
  } else {
    wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  }
  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    throw new Error('Planilha sem abas válidas.');
  }
  const sheet = wb.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: true });
  if (matrix.length < 2) {
    throw new Error('Planilha vazia ou sem linhas de dados.');
  }

  const headerIdx = detectHeaderRowIndex(matrix);
  const headerCells = (matrix[headerIdx] || []).map((c, idx) => {
    const label = cleanCell(c);
    return label || `col_${idx}`;
  });

  const parsedMap = new Map<string, ParsedLogSmartRow>();

  for (let rIdx = headerIdx + 1; rIdx < matrix.length; rIdx++) {
    const rowArr = matrix[rIdx];
    if (!Array.isArray(rowArr)) continue;

    const item: ParsedLogSmartRow = {
      rg: '',
      cdd: '',
      logomarca: '',
      modelo: '',
      etiqueta: '',
      status: 'Disponível',
      condicao: '',
      sta: '',
      data_estoque: '',
      hu: '',
      contrato: '',
      nf: '',
      os: '',
      descricao: '',
      endereco: '',
      quantidade: 1,
      reservado: 0,
      saldo: 1,
      data_fabricacao: '',
      patrimonio: '',
      voltagem: '',
      legenda: '',
      cliente_nacional: '',
      canal: '',
      conectividade: '',
      raw: {},
    };

    for (let cIdx = 0; cIdx < headerCells.length; cIdx++) {
      const k = headerCells[cIdx];
      const v = cIdx < rowArr.length ? rowArr[cIdx] : '';
      const cleanVal = cleanCell(v);
      item.raw[k] = cleanVal;
      const mapped = HEADER_TO_FIELD[normalizeHeaderKey(k)];
      if (!mapped || mapped === 'raw') continue;
      if (mapped === 'quantidade') item.quantidade = cleanNumber(v, 1);
      else if (mapped === 'reservado') item.reservado = cleanNumber(v, 0);
      else if (mapped === 'saldo') item.saldo = cleanNumber(v, 1);
      else item[mapped] = cleanVal;
    }

    const normRg = cleanCell(item.rg);
    if (!normRg || normalizeHeaderKey(normRg) === 'rg') continue;
    item.rg = normRg;
    parsedMap.set(normRg, item);
  }

  const rows = Array.from(parsedMap.values());
  if (rows.length === 0) {
    throw new Error('Nenhum registro com coluna RG válida foi encontrado na planilha.');
  }
  return rows;
}

export function createLogSmartImportVersion(
  db: Database.Database,
  fileBuffer: Buffer,
  originalFilename: string,
  actorName: string
) {
  const paths = ensureTecDirectories();
  const parsedRows = parseLogSmartBuffer(fileBuffer, originalFilename);
  const now = new Date().toISOString();

  const lastVersionRow = db
    .prepare('SELECT COALESCE(MAX(version_number), 0) as max_ver FROM import_versions')
    .get() as { max_ver: number };
  const nextVersionNumber = lastVersionRow.max_ver + 1;

  const safeName = `v${nextVersionNumber}_${Date.now()}_${originalFilename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const importedPath = path.join(paths.planilhas_importadas, safeName);
  const historyPath = path.join(paths.planilhas_historico, safeName);
  fs.writeFileSync(importedPath, fileBuffer);
  fs.writeFileSync(historyPath, fileBuffer);

  const activeRows = db
    .prepare('SELECT * FROM equipments WHERE is_active = 1')
    .all() as Array<Record<string, unknown>>;

  const activeByExactRg = new Map<string, Record<string, unknown>>();
  const activeByLooseRg = new Map<string, Record<string, unknown> | null>();

  for (const eq of activeRows) {
    const dbRg = String(eq.rg);
    activeByExactRg.set(dbRg, eq);
    activeByExactRg.set(normalizeRgExact(dbRg), eq);
    const loose = normalizeRgLoose(dbRg);
    if (loose) {
      if (activeByLooseRg.has(loose)) {
        activeByLooseRg.set(loose, null); // ambiguous
      } else {
        activeByLooseRg.set(loose, eq);
      }
    }
  }

  const newRgsSeen = new Set<string>();
  const diffsToInsert: Array<{
    rg: string;
    diff_type: 'NOVO' | 'AUSENTE' | 'ALTERADO';
    changed_fields: Array<{
      field: string;
      label: string;
      previousValue: unknown;
      newValue: unknown;
      tecCurrentValue: unknown;
      isLockedInTec: boolean;
    }>;
    previous_data: Record<string, unknown>;
    new_data: Record<string, unknown>;
  }> = [];

  let countNovos = 0;
  let countAusentes = 0;
  let countAlterados = 0;
  let countSemMudanca = 0;

  for (const incoming of parsedRows) {
    let existing =
      activeByExactRg.get(incoming.rg) ||
      activeByExactRg.get(normalizeRgExact(incoming.rg)) ||
      undefined;

    if (!existing) {
      const looseCandidate = activeByLooseRg.get(normalizeRgLoose(incoming.rg));
      if (looseCandidate) {
        existing = looseCandidate;
      }
    }

    if (!existing) {
      newRgsSeen.add(incoming.rg);
      countNovos++;
      diffsToInsert.push({
        rg: incoming.rg,
        diff_type: 'NOVO',
        changed_fields: [],
        previous_data: {},
        new_data: incoming as unknown as Record<string, unknown>,
      });
      continue;
    }

    const canonicalRg = String(existing.rg);
    newRgsSeen.add(canonicalRg);

    let previousRaw: Record<string, unknown> = {};
    try {
      previousRaw = JSON.parse(String(existing.logsmart_raw_json || '{}'));
    } catch {
      previousRaw = {};
    }

    let lockedFields: string[] = [];
    try {
      lockedFields = JSON.parse(String(existing.locked_fields_json || '[]'));
    } catch {
      lockedFields = [];
    }

    const changedFields: Array<{
      field: string;
      label: string;
      previousValue: unknown;
      newValue: unknown;
      tecCurrentValue: unknown;
      isLockedInTec: boolean;
    }> = [];

    for (const { field, label } of COMPARABLE_FIELDS) {
      if (field === 'rg') continue;
      const incomingVal = incoming[field];
      const currentVal = existing[field];
      const rawKeyMatch = Object.keys(previousRaw).find(
        (k) => HEADER_TO_FIELD[normalizeHeaderKey(k)] === field
      );
      const prevRawVal = rawKeyMatch ? previousRaw[rawKeyMatch] : currentVal;

      const strIncoming = cleanCompareValue(incomingVal);
      const strPrevRaw = cleanCompareValue(prevRawVal);
      const strCurrent = cleanCompareValue(currentVal);

      if (strIncoming !== strPrevRaw && strIncoming !== strCurrent) {
        changedFields.push({
          field,
          label,
          previousValue: strPrevRaw,
          newValue: strIncoming,
          tecCurrentValue: strCurrent,
          isLockedInTec: lockedFields.includes(field),
        });
      }
    }

    if (changedFields.length > 0) {
      countAlterados++;
      diffsToInsert.push({
        rg: canonicalRg,
        diff_type: 'ALTERADO',
        changed_fields: changedFields,
        previous_data: existing,
        new_data: { ...incoming, rg: canonicalRg } as unknown as Record<string, unknown>,
      });
    } else {
      countSemMudanca++;
    }
  }

  for (const eq of activeRows) {
    const dbRg = String(eq.rg);
    if (!newRgsSeen.has(dbRg)) {
      countAusentes++;
      diffsToInsert.push({
        rg: dbRg,
        diff_type: 'AUSENTE',
        changed_fields: [],
        previous_data: eq,
        new_data: {},
      });
    }
  }

  const summary = {
    novos: countNovos,
    ausentes: countAusentes,
    alterados: countAlterados,
    sem_mudanca: countSemMudanca,
  };

  const initialStatus = diffsToInsert.length === 0 ? 'APROVADA' : 'EM_CONFERENCIA';

  const insertVersion = db.prepare(`
    INSERT INTO import_versions (version_number, filename, stored_path, total_rows, status, summary_json, uploaded_by, created_at, approved_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertDiff = db.prepare(`
    INSERT INTO import_diffs (version_id, rg, diff_type, changed_fields_json, previous_data_json, new_data_json, resolution)
    VALUES (?, ?, ?, ?, ?, ?, 'PENDENTE')
  `);

  let versionId = 0;
  const tx = db.transaction(() => {
    const info = insertVersion.run(
      nextVersionNumber,
      originalFilename,
      safeName,
      parsedRows.length,
      initialStatus,
      JSON.stringify(summary),
      actorName,
      now,
      initialStatus === 'APROVADA' ? now : null
    );
    versionId = Number(info.lastInsertRowid);
    for (const d of diffsToInsert) {
      insertDiff.run(
        versionId,
        d.rg,
        d.diff_type,
        JSON.stringify(d.changed_fields),
        JSON.stringify(d.previous_data),
        JSON.stringify(d.new_data)
      );
    }
  });

  tx();
  writeSystemLog('INFO', `Importação Log Smart v${nextVersionNumber} (${originalFilename}) processada`, summary);

  return {
    versionId,
    versionNumber: nextVersionNumber,
    totalRows: parsedRows.length,
    status: initialStatus,
    summary,
  };
}

export function resolveImportDiff(
  db: Database.Database,
  diffId: number,
  resolution: 'ACEITAR' | 'REJEITAR_MANTER_TEC' | 'CONFIRMAR_SAIDA' | 'MANTER_CADASTRO' | 'INVESTIGAR',
  actorId: number | null,
  actorName: string
) {
  const diff = db.prepare('SELECT * FROM import_diffs WHERE id = ?').get(diffId) as Record<string, unknown> | undefined;
  if (!diff) {
    throw new Error('Divergência não encontrada.');
  }

  const now = new Date().toISOString();
  const rg = String(diff.rg);
  const diffType = String(diff.diff_type);
  const newData = JSON.parse(String(diff.new_data_json || '{}')) as ParsedLogSmartRow;
  const changedFields = JSON.parse(String(diff.changed_fields_json || '[]')) as Array<{
    field: string;
    label: string;
    previousValue: unknown;
    newValue: unknown;
    tecCurrentValue: unknown;
  }>;

  const runTx = db.transaction(() => {
    if (diffType === 'NOVO') {
      if (resolution === 'ACEITAR') {
        const existingInactive = db.prepare('SELECT id FROM equipments WHERE rg = ?').get(rg) as { id: number } | undefined;
        if (existingInactive) {
          db.prepare(`
            UPDATE equipments SET
              cdd = ?, logomarca = ?, modelo = ?, etiqueta = ?, status = ?, condicao = ?,
              sta = ?, data_estoque = ?, hu = ?, contrato = ?, nf = ?, os = ?, descricao = ?,
              endereco = ?, quantidade = ?, reservado = ?, saldo = ?, data_fabricacao = ?,
              patrimonio = ?, voltagem = ?, legenda = ?, cliente_nacional = ?, canal = ?,
              conectividade = ?, logsmart_raw_json = ?, source_version_id = ?, is_active = 1,
              updated_at = ?, updated_by = ?
            WHERE rg = ?
          `).run(
            newData.cdd || '',
            newData.logomarca || '',
            newData.modelo || '',
            newData.etiqueta || '',
            newData.status || 'Disponível',
            newData.condicao || '',
            newData.sta || '',
            newData.data_estoque || '',
            newData.hu || '',
            newData.contrato || '',
            newData.nf || '',
            newData.os || '',
            newData.descricao || '',
            newData.endereco || '',
            Number(newData.quantidade ?? 1),
            Number(newData.reservado ?? 0),
            Number(newData.saldo ?? 1),
            newData.data_fabricacao || '',
            newData.patrimonio || '',
            newData.voltagem || '',
            newData.legenda || '',
            newData.cliente_nacional || '',
            newData.canal || '',
            newData.conectividade || '',
            JSON.stringify(newData.raw || {}),
            diff.version_id,
            now,
            actorName,
            rg
          );
        } else {
          db.prepare(`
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
              ?, 1, ?, ?, ?
            )
          `).run(
            rg,
            newData.cdd || '',
            newData.logomarca || '',
            newData.modelo || '',
            newData.etiqueta || '',
            newData.status || 'Disponível',
            newData.condicao || '',
            newData.sta || '',
            newData.data_estoque || '',
            newData.hu || '',
            newData.contrato || '',
            newData.nf || '',
            newData.os || '',
            newData.descricao || '',
            newData.endereco || '',
            Number(newData.quantidade ?? 1),
            Number(newData.reservado ?? 0),
            Number(newData.saldo ?? 1),
            newData.data_fabricacao || '',
            newData.patrimonio || '',
            newData.voltagem || '',
            newData.legenda || '',
            newData.cliente_nacional || '',
            newData.canal || '',
            newData.conectividade || '',
            JSON.stringify(newData.raw || {}),
            diff.version_id,
            now,
            now,
            actorName
          );
        }

        db.prepare(`
          INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
          VALUES (?, 'IMPORTACAO_NOVO', 'Equipamento cadastrado via conferência de importação Log Smart', ?, ?, ?, ?)
        `).run(rg, JSON.stringify({ version_id: diff.version_id }), actorId, actorName, now);
      }
    } else if (diffType === 'ALTERADO') {
      const existing = db.prepare('SELECT * FROM equipments WHERE rg = ?').get(rg) as Record<string, unknown> | undefined;
      if (existing) {
        let lockedFields: string[] = [];
        try {
          lockedFields = JSON.parse(String(existing.locked_fields_json || '[]'));
        } catch {
          lockedFields = [];
        }

        if (resolution === 'ACEITAR') {
          const allowedCols = new Set(COMPARABLE_FIELDS.map((c) => String(c.field)));
          const setClauses: string[] = [];
          const params: unknown[] = [];

          for (const ch of changedFields) {
            if (!allowedCols.has(ch.field) || ch.field === 'rg') continue;
            setClauses.push(`${ch.field} = ?`);
            params.push(ch.newValue);
            lockedFields = lockedFields.filter((f) => f !== ch.field);
          }

          setClauses.push('logsmart_raw_json = ?', 'locked_fields_json = ?', 'source_version_id = ?', 'updated_at = ?', 'updated_by = ?');
          params.push(JSON.stringify(newData.raw || {}), JSON.stringify(lockedFields), diff.version_id, now, actorName, rg);

          db.prepare(`UPDATE equipments SET ${setClauses.join(', ')} WHERE rg = ?`).run(...params);

          db.prepare(`
            INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
            VALUES (?, 'IMPORTACAO_ACEITA', 'Alterações da planilha Log Smart aceitas na conferência', ?, ?, ?, ?)
          `).run(rg, JSON.stringify({ version_id: diff.version_id, changedFields }), actorId, actorName, now);
        } else if (resolution === 'REJEITAR_MANTER_TEC') {
          for (const ch of changedFields) {
            if (!lockedFields.includes(ch.field)) {
              lockedFields.push(ch.field);
            }
          }
          db.prepare('UPDATE equipments SET locked_fields_json = ?, updated_at = ?, updated_by = ? WHERE rg = ?').run(
            JSON.stringify(lockedFields),
            now,
            actorName,
            rg
          );
          db.prepare(`
            INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
            VALUES (?, 'IMPORTACAO_REJEITADA', 'Alteração da planilha rejeitada; valor próprio do TEC mantido', ?, ?, ?, ?)
          `).run(rg, JSON.stringify({ version_id: diff.version_id, lockedFields }), actorId, actorName, now);
        }
      }
    } else if (diffType === 'AUSENTE') {
      const existing = db.prepare('SELECT * FROM equipments WHERE rg = ?').get(rg) as Record<string, unknown> | undefined;
      if (existing) {
        if (resolution === 'CONFIRMAR_SAIDA') {
          db.prepare('UPDATE equipments SET is_active = 0, updated_at = ?, updated_by = ? WHERE rg = ?').run(now, actorName, rg);
          db.prepare(`
            INSERT INTO exit_history (
              equipment_rg, cdd, logomarca, modelo, etiqueta, status_at_exit, condicao_at_exit,
              exit_date, responsible, reason, observations, snapshot_json, recorded_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            rg,
            String(existing.cdd || ''),
            String(existing.logomarca || ''),
            String(existing.modelo || ''),
            String(existing.etiqueta || ''),
            String(existing.status || ''),
            String(existing.condicao || ''),
            now.slice(0, 10),
            actorName,
            'Saída confirmada via conferência de planilha Log Smart',
            'Equipamento não constava na nova planilha importada.',
            JSON.stringify(existing),
            actorName,
            now
          );
          db.prepare(`
            INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
            VALUES (?, 'SAIDA_CONFIRMADA', 'Saída confirmada na conferência de importação', ?, ?, ?, ?)
          `).run(rg, JSON.stringify({ version_id: diff.version_id }), actorId, actorName, now);
        } else if (resolution === 'MANTER_CADASTRO' || resolution === 'INVESTIGAR') {
          db.prepare(`
            INSERT INTO movement_logs (equipment_rg, action_type, summary, details_json, user_id, user_name, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `).run(
            rg,
            resolution === 'INVESTIGAR' ? 'MARCADO_INVESTIGACAO' : 'MANTIDO_NO_TEC',
            resolution === 'INVESTIGAR'
              ? 'Equipamento ausente na planilha marcado para investigação na oficina'
              : 'Equipamento ausente na planilha mantido manualmente no cadastro TEC',
            JSON.stringify({ version_id: diff.version_id }),
            actorId,
            actorName,
            now
          );
        }
      }
    }

    db.prepare('UPDATE import_diffs SET resolution = ?, resolved_by = ?, resolved_at = ? WHERE id = ?').run(
      resolution,
      actorName,
      now,
      diffId
    );

    const pendingCount = (
      db
        .prepare("SELECT COUNT(*) as c FROM import_diffs WHERE version_id = ? AND resolution = 'PENDENTE'")
        .get(diff.version_id) as { c: number }
    ).c;

    db.prepare('UPDATE import_versions SET status = ?, approved_at = ? WHERE id = ?').run(
      pendingCount === 0 ? 'APROVADA' : 'PARCIAL',
      pendingCount === 0 ? now : null,
      diff.version_id
    );
  });

  runTx();
  syncEquipmentCatalogs(db);
}

export function approveAllImportVersionDiffs(
  db: Database.Database,
  versionId: number,
  absentAction: 'MANTER_CADASTRO' | 'CONFIRMAR_SAIDA',
  actorId: number | null,
  actorName: string
): number {
  const pendingDiffs = db
    .prepare("SELECT id, diff_type FROM import_diffs WHERE version_id = ? AND resolution = 'PENDENTE'")
    .all(versionId) as Array<{ id: number; diff_type: string }>;

  for (const d of pendingDiffs) {
    const res =
      d.diff_type === 'AUSENTE' ? absentAction : 'ACEITAR';
    resolveImportDiff(db, d.id, res, actorId, actorName);
  }

  const now = new Date().toISOString();
  db.prepare("UPDATE import_versions SET status = 'APROVADA', approved_at = COALESCE(approved_at, ?) WHERE id = ?").run(
    now,
    versionId
  );

  return pendingDiffs.length;
}
