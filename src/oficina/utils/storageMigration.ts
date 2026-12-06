import {
  ServiceOrder,
  AppConfig,
  DEFAULT_CONFIG,
  INITIAL_PARTS,
  DEFAULT_FEATURE_TOGGLES,
  DEFAULT_TECHNICIANS,
  DEFAULT_REFRIGERATION_CHECKLIST,
  DEFAULT_QR_LABEL_TYPES,
  DEFAULT_OFICINA_COLUMNS,
  OficinaColumnConfig,
} from '../types';

export const ORDERS_STORAGE_KEY = 'c_oficina_orders_v9';
export const PARTS_STORAGE_KEY = 'c_oficina_parts_v9';
export const CONFIG_STORAGE_KEY = 'c_oficina_config_v3';

const LEGACY_ORDER_KEYS = [
  'c_oficina_orders_v9',
  'c_oficina_orders_v8',
  'c_oficina_orders_v7',
  'c_oficina_orders_v6',
  'c_oficina_orders_v5',
  'c_oficina_orders_v4',
  'c_oficina_orders_v3',
  'c_oficina_orders_v2',
  'c_oficina_orders_v1',
  'c_oficina_orders',
];

const LEGACY_PARTS_KEYS = [
  'c_oficina_parts_v9',
  'c_oficina_parts_v8',
  'c_oficina_parts_v7',
  'c_oficina_parts_v6',
  'c_oficina_parts_v5',
  'c_oficina_parts_v4',
  'c_oficina_parts_v3',
  'c_oficina_parts_v2',
  'c_oficina_parts_v1',
  'c_oficina_parts',
];

const LEGACY_CONFIG_KEYS = [
  'c_oficina_config_v3',
  'c_oficina_config_v2',
  'c_oficina_config_v1',
  'c_oficina_config',
];

export function normalizeOrderRecord(
  raw: Partial<ServiceOrder> | Record<string, unknown>,
  idx: number
): ServiceOrder {
  const record: Record<string, unknown> = { ...raw };
  const normalizeKey = (key: string) =>
    key
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]/g, '');
  const normalizedKeys = new Map(
    Object.keys(record).map(
      (key) => [normalizeKey(key), key] as const
    )
  );
  const value = (key: string): unknown => {
    if (record[key] !== undefined) return record[key];
    const actualKey = normalizedKeys.get(normalizeKey(key));
    return actualKey === undefined ? undefined : record[actualKey];
  };
  const text = (key: string, fallback = ''): string => {
    const result = value(key);
    return result === undefined || result === null || result === '' ? fallback : String(result);
  };
  const array = <T,>(key: string): T[] => {
    const result = value(key);
    return Array.isArray(result) ? result as T[] : [];
  };

  return {
    id: text('id') || `migrated-${Date.now()}-${idx}`,
    dataAvaliacao: text('dataAvaliacao'),
    dataFinalizacao: text('dataFinalizacao'),
    cdd: text('cdd'),
    osOrcamento: text('osOrcamento'),
    rg: text('rg'),
    marca: text('marca'),
    modelo: text('modelo'),
    parecerTecnico: text('parecerTecnico'),
    statusChecklist: text('statusChecklist'),
    osReprocesso: text('osReprocesso'),
    statusOS: text('statusOS'),
    pecasObservacao: text('pecasObservacao'),
    referenciaAmbev: text('referenciaAmbev'),
    pecasSelecionadas: array<string>('pecasSelecionadas'),
    resumoPecas: text('resumoPecas'),
    observacoes: text('observacoes'),
    situacaoAtual: text('situacaoAtual', 'EM ABERTO'),
    anexos: array<NonNullable<ServiceOrder['anexos']>[number]>('anexos'),
    tecnicoResponsavel: text('tecnicoResponsavel'),
    checklistTecnico: array<string>('checklistTecnico'),
    temperaturaFinal: text('temperaturaFinal'),
    historico: array<NonNullable<ServiceOrder['historico']>[number]>('historico'),
    estoqueBaixado: array<string>('estoqueBaixado'),
    stockOrigin: Boolean(value('stockOrigin')),
    stockCondicao: text('stockCondicao'),
    integratedSources: Array.isArray(value('integratedSources'))
      ? array<Record<string, unknown>>('integratedSources').map((source, sourceIdx) =>
          normalizeOrderRecord(source, sourceIdx)
        )
      : undefined,
  };
}

export function mergeWithDefaultConfig(raw: Partial<AppConfig> | null | undefined): AppConfig {
  if (!raw) return DEFAULT_CONFIG;
  return {
    ...DEFAULT_CONFIG,
    ...raw,
    cdds: Array.isArray(raw.cdds) && raw.cdds.length > 0 ? raw.cdds : DEFAULT_CONFIG.cdds,
    pareceres:
      Array.isArray(raw.pareceres) && raw.pareceres.length > 0
        ? raw.pareceres
        : DEFAULT_CONFIG.pareceres,
    statusList:
      Array.isArray(raw.statusList) && raw.statusList.length > 0
        ? raw.statusList
        : DEFAULT_CONFIG.statusList,
    statusChecklistList:
      Array.isArray(raw.statusChecklistList) && raw.statusChecklistList.length > 0
        ? raw.statusChecklistList
        : DEFAULT_CONFIG.statusChecklistList,
    situacoes:
      Array.isArray(raw.situacoes) && raw.situacoes.length > 0
        ? raw.situacoes
        : DEFAULT_CONFIG.situacoes,
    marcas: Array.isArray(raw.marcas) && raw.marcas.length > 0 ? raw.marcas : DEFAULT_CONFIG.marcas,
    modelos:
      Array.isArray(raw.modelos) && raw.modelos.length > 0 ? raw.modelos : DEFAULT_CONFIG.modelos,
    tituloSistema: raw.tituloSistema || DEFAULT_CONFIG.tituloSistema,
    subtituloSistema:
      !raw.subtituloSistema ||
      raw.subtituloSistema === 'Gestão de Ordens de Serviço & Catálogo de Peças Ambev'
        ? DEFAULT_CONFIG.subtituloSistema
        : raw.subtituloSistema,
    bloquearOsDuplicada:
      typeof raw.bloquearOsDuplicada === 'boolean'
        ? raw.bloquearOsDuplicada
        : DEFAULT_CONFIG.bloquearOsDuplicada,
    itensPorPaginaPadrao: raw.itensPorPaginaPadrao || DEFAULT_CONFIG.itensPorPaginaPadrao,
    customLogo: raw.customLogo || '',
    themeColors: {
      ...DEFAULT_CONFIG.themeColors!,
      ...(raw.themeColors || {}),
    },
    situationColors: {
      ...DEFAULT_CONFIG.situationColors!,
      ...(raw.situationColors || {}),
    },
    tableZoom:
      typeof raw.tableZoom === 'number' && raw.tableZoom >= 60 && raw.tableZoom <= 150
        ? raw.tableZoom
        : DEFAULT_CONFIG.tableZoom,
    features: {
      ...DEFAULT_FEATURE_TOGGLES,
      ...(raw.features || {}),
    },
    slaWarningDays:
      typeof raw.slaWarningDays === 'number' && raw.slaWarningDays >= 1
        ? raw.slaWarningDays
        : DEFAULT_CONFIG.slaWarningDays,
    slaCriticalDays:
      typeof raw.slaCriticalDays === 'number' && raw.slaCriticalDays >= 1
        ? raw.slaCriticalDays
        : DEFAULT_CONFIG.slaCriticalDays,
    warrantyAlertDays:
      typeof raw.warrantyAlertDays === 'number' && raw.warrantyAlertDays >= 1
        ? raw.warrantyAlertDays
        : DEFAULT_CONFIG.warrantyAlertDays,
    technicians:
      Array.isArray(raw.technicians) && raw.technicians.length > 0
        ? raw.technicians
        : DEFAULT_TECHNICIANS,
    refrigerationChecklistItems:
      Array.isArray(raw.refrigerationChecklistItems) && raw.refrigerationChecklistItems.length > 0
        ? raw.refrigerationChecklistItems
        : DEFAULT_REFRIGERATION_CHECKLIST,
    qrLabelTypes:
      Array.isArray(raw.qrLabelTypes) && raw.qrLabelTypes.length > 0
        ? raw.qrLabelTypes
        : DEFAULT_QR_LABEL_TYPES,
    partsStock:
      raw.partsStock && typeof raw.partsStock === 'object' ? raw.partsStock : {},
    autoDeductPartsStock:
      typeof raw.autoDeductPartsStock === 'boolean'
        ? raw.autoDeductPartsStock
        : DEFAULT_CONFIG.autoDeductPartsStock,
    backupReminderDays:
      typeof raw.backupReminderDays === 'number' && raw.backupReminderDays >= 1
        ? raw.backupReminderDays
        : DEFAULT_CONFIG.backupReminderDays,
    whatsappIncludeExtraDetails:
      raw.whatsappCleanFormatMigrated && typeof raw.whatsappIncludeExtraDetails === 'boolean'
        ? raw.whatsappIncludeExtraDetails
        : false,
    whatsappCleanFormatMigrated: true,
    lastManualBackupAt: raw.lastManualBackupAt || '',
    technicianFilterMode:
      raw.technicianFilterMode === 'SELECIONADOS' ? 'SELECIONADOS' : 'TODOS',
    technicianVisibleRgs: Array.isArray(raw.technicianVisibleRgs)
      ? raw.technicianVisibleRgs.map((r) => String(r || '').trim().toUpperCase()).filter(Boolean)
      : [],
    oficinaColumns: mergeOficinaColumns(raw.oficinaColumns),
  };
}

export function mergeOficinaColumns(
  rawCols: OficinaColumnConfig[] | undefined | null
): OficinaColumnConfig[] {
  if (!Array.isArray(rawCols) || rawCols.length === 0) {
    return DEFAULT_OFICINA_COLUMNS.map((c) => ({ ...c }));
  }
  const byKey = new Map(DEFAULT_OFICINA_COLUMNS.map((c) => [c.key, c]));
  const result: OficinaColumnConfig[] = [];
  const seen = new Set<string>();
  for (const col of rawCols) {
    if (!col || !byKey.has(col.key) || seen.has(col.key)) continue;
    seen.add(col.key);
    const def = byKey.get(col.key)!;
    result.push({
      key: def.key,
      label: String(col.label || def.label).trim() || def.label,
      visible: typeof col.visible === 'boolean' ? col.visible : def.visible,
    });
  }
  for (const def of DEFAULT_OFICINA_COLUMNS) {
    if (!seen.has(def.key)) result.push({ ...def });
  }
  return result;
}

export function loadOrdersWithMigration(fallbackOrders: ServiceOrder[]): ServiceOrder[] {
  for (const key of LEGACY_ORDER_KEYS) {
    try {
      const saved = localStorage.getItem(key);
      if (!saved) continue;
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((item, idx) => normalizeOrderRecord(item, idx));
      }
    } catch {
      // continue scanning
    }
  }
  return fallbackOrders;
}

export function loadPartsWithMigration(): string[] {
  for (const key of LEGACY_PARTS_KEYS) {
    try {
      const saved = localStorage.getItem(key);
      if (!saved) continue;
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    } catch {
      // continue scanning
    }
  }
  return INITIAL_PARTS;
}

export function loadConfigWithMigration(): AppConfig {
  for (const key of LEGACY_CONFIG_KEYS) {
    try {
      const saved = localStorage.getItem(key);
      if (!saved) continue;
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed === 'object') {
        return mergeWithDefaultConfig(parsed);
      }
    } catch {
      // continue scanning
    }
  }
  return DEFAULT_CONFIG;
}

export interface LegacySnapshotFound {
  sourceKey: string;
  orders: ServiceOrder[];
}

export function scanAllLegacyOrdersInStorage(): LegacySnapshotFound[] {
  const found: LegacySnapshotFound[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (key.includes('order') && key !== ORDERS_STORAGE_KEY) {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            found.push({
              sourceKey: key,
              orders: parsed.map((o, idx) => normalizeOrderRecord(o, idx)),
            });
          }
        } catch {
          // skip
        }
      }
    }
  } catch {
    // ignore
  }
  return found;
}
