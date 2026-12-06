import type { CSSProperties } from 'react';

export type AttachmentSlotKey =
  | 'CHECKLIST'
  | 'EQUIP'
  | 'RG'
  | 'EQUIP_PRONTO'
  | 'OUTROS_1'
  | 'OUTROS_2'
  | 'OUTROS_3';

export interface OrderAttachmentMeta {
  slot: AttachmentSlotKey;
  fileName: string;
  originalName: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
}

export const ATTACHMENT_SLOTS: { key: AttachmentSlotKey; label: string; suffix: string }[] = [
  { key: 'CHECKLIST', label: 'Checklist (PDF / Foto)', suffix: 'CHECKLIST' },
  { key: 'EQUIP', label: 'Foto do Equipamento', suffix: 'EQUIP' },
  { key: 'RG', label: 'Foto / Doc. do RG', suffix: 'RG' },
  { key: 'EQUIP_PRONTO', label: 'Equipamento Pronto', suffix: 'EQUIP_PRONTO' },
  { key: 'OUTROS_1', label: 'Outros 1', suffix: 'OUTROS_1' },
  { key: 'OUTROS_2', label: 'Outros 2', suffix: 'OUTROS_2' },
  { key: 'OUTROS_3', label: 'Outros 3', suffix: 'OUTROS_3' },
];

export interface OrderHistoryEntry {
  at: string;
  action: string;
  detail?: string;
}

export interface PartStockInfo {
  quantity: number;
  minStock: number;
  location?: string;
}

export interface FeatureTogglesConfig {
  rgHistory: boolean;
  slaTracking: boolean;
  whatsappQuickShare: boolean;
  technicianAndTimeline: boolean;
  partsInventory: boolean;
  refrigerationChecklistAndQr: boolean;
  backupReminder: boolean;
}

export const DEFAULT_FEATURE_TOGGLES: FeatureTogglesConfig = {
  rgHistory: true,
  slaTracking: true,
  whatsappQuickShare: true,
  technicianAndTimeline: true,
  partsInventory: true,
  refrigerationChecklistAndQr: true,
  backupReminder: true,
};

export const DEFAULT_TECHNICIANS: string[] = [
  'TÉCNICO 01',
  'TÉCNICO 02',
  'EQUIPE REFRIGERAÇÃO',
  'EQUIPE PINTURA / ESTÉTICA',
];

export const DEFAULT_REFRIGERATION_CHECKLIST: string[] = [
  'Teste de Pressão / Estanqueidade',
  'Limpeza do Condensador e Evaporador',
  'Carga / Reoperação de Gás Verificada',
  'Teste de Compressor e Relé / Protetor',
  'Teste de Controlador / Sensor / Degelo',
  'Higienização Completa e Vedação (Gaxeta)',
  'Teste Final de Temperatura Mínima (24h)',
];

export const DEFAULT_QR_LABEL_TYPES: string[] = [
  'SUCATA',
  'TROCA DE PEÇA',
  'HIGIENIZAÇÃO',
  'MANUTENÇÃO CORRETIVA',
  'MANUTENÇÃO PREVENTIVA',
  'PINTURA / ESTÉTICA',
  'REPROCESSO',
  'PRONTO / LIBERADO',
];

export interface ServiceOrder {
  id: string;
  dataAvaliacao: string;
  dataFinalizacao?: string;
  cdd: string;
  osOrcamento: string;
  rg: string;
  marca: string;
  modelo: string;
  parecerTecnico: string;
  statusChecklist: string;
  osReprocesso: string;
  statusOS: string;
  pecasObservacao: string;
  referenciaAmbev: string;
  pecasSelecionadas: string[];
  resumoPecas: string;
  observacoes: string;
  situacaoAtual: string;
  anexos?: OrderAttachmentMeta[];
  tecnicoResponsavel?: string;
  checklistTecnico?: string[];
  temperaturaFinal?: string;
  historico?: OrderHistoryEntry[];
  estoqueBaixado?: string[];
  stockOrigin?: boolean;
  stockCondicao?: string;
}

export interface ThemeColors {
  headerBg: string;
  accentColor: string;
  pageBg: string;
}

export interface SituationColorPair {
  bg: string;
  border: string;
  text: string;
}

export interface SituationColorsConfig {
  aberto: SituationColorPair;
  retorno: SituationColorPair;
  pecas: SituationColorPair;
  andamento: SituationColorPair;
  reprocesso: SituationColorPair;
  concluido: SituationColorPair;
  sucata: SituationColorPair;
}

export interface AppConfig {
  cdds: string[];
  pareceres: string[];
  statusList: string[];
  statusChecklistList: string[];
  situacoes: string[];
  marcas: string[];
  modelos: string[];
  bloquearOsDuplicada: boolean;
  itensPorPaginaPadrao: number;
  tituloSistema: string;
  subtituloSistema: string;
  customLogo?: string;
  themeColors?: ThemeColors;
  situationColors?: SituationColorsConfig;
  tableZoom?: number;
  features?: FeatureTogglesConfig;
  slaWarningDays?: number;
  slaCriticalDays?: number;
  warrantyAlertDays?: number;
  technicians?: string[];
  refrigerationChecklistItems?: string[];
  qrLabelTypes?: string[];
  partsStock?: Record<string, PartStockInfo>;
  autoDeductPartsStock?: boolean;
  backupReminderDays?: number;
  whatsappIncludeExtraDetails?: boolean;
  whatsappCleanFormatMigrated?: boolean;
  lastManualBackupAt?: string;
  technicianFilterMode?: 'TODOS' | 'SELECIONADOS';
  technicianVisibleRgs?: string[];
  oficinaColumns?: OficinaColumnConfig[];
}

export type OficinaColumnKey =
  | 'dataAvaliacao'
  | 'dataFinalizacao'
  | 'cdd'
  | 'osOrcamento'
  | 'osReprocesso'
  | 'rg'
  | 'marca'
  | 'modelo'
  | 'parecerTecnico'
  | 'statusChecklist'
  | 'statusOS'
  | 'situacaoAtual'
  | 'tecnicoResponsavel'
  | 'resumoPecas'
  | 'observacoes'
  | 'temperaturaFinal';

export interface OficinaColumnConfig {
  key: OficinaColumnKey;
  label: string;
  visible: boolean;
}

export const DEFAULT_OFICINA_COLUMNS: OficinaColumnConfig[] = [
  { key: 'dataAvaliacao', label: 'Data', visible: true },
  { key: 'dataFinalizacao', label: 'Dt. Finaliz.', visible: true },
  { key: 'cdd', label: 'CDD', visible: true },
  { key: 'osOrcamento', label: 'OS Orçamento', visible: true },
  { key: 'osReprocesso', label: 'OS Reprocesso', visible: true },
  { key: 'rg', label: 'RG', visible: true },
  { key: 'marca', label: 'Logo', visible: true },
  { key: 'modelo', label: 'Modelo', visible: true },
  { key: 'parecerTecnico', label: 'Parecer', visible: true },
  { key: 'statusChecklist', label: 'Checklist', visible: true },
  { key: 'statusOS', label: 'Status OS', visible: true },
  { key: 'situacaoAtual', label: 'Situação', visible: true },
  { key: 'tecnicoResponsavel', label: 'Técnico', visible: true },
  { key: 'resumoPecas', label: 'Resumo Peças', visible: true },
  { key: 'observacoes', label: 'Observações', visible: false },
  { key: 'temperaturaFinal', label: 'Temp. Final', visible: false },
];

export function getEffectiveFeatures(config?: Partial<AppConfig>): FeatureTogglesConfig {
  return {
    ...DEFAULT_FEATURE_TOGGLES,
    ...(config?.features || {}),
  };
}

export const DEFAULT_THEME_COLORS: ThemeColors = {
  headerBg: '#1e3a5f',
  accentColor: '#f59e0b',
  pageBg: '#f1f5f9',
};

export const DEFAULT_SITUATION_COLORS: SituationColorsConfig = {
  aberto: { bg: '#ffffff', border: '#94a3b8', text: '#334155' },
  retorno: { bg: '#fffbeb', border: '#f59e0b', text: '#92400e' },
  pecas: { bg: '#fff7ed', border: '#f97316', text: '#9a3412' },
  andamento: { bg: '#f0f9ff', border: '#0ea5e9', text: '#075985' },
  reprocesso: { bg: '#eef2ff', border: '#6366f1', text: '#3730a3' },
  concluido: { bg: '#ecfdf5', border: '#10b981', text: '#065f46' },
  sucata: { bg: '#fff1f2', border: '#f43f5e', text: '#9f1239' },
};

export function isOrderCompleted(order: ServiceOrder): boolean {
  const sit = (order.situacaoAtual || '').trim().toUpperCase();
  const st = (order.statusOS || '').trim().toUpperCase();
  return (
    sit === 'CONCLUIDO' ||
    sit === 'CONCLUÍDO' ||
    sit === 'PRONTO PARA RETIRADA' ||
    st === 'ENCERRADA' ||
    st === 'OK' ||
    st === 'CONCLUIDO' ||
    st === 'CONCLUÍDO'
  );
}

export function getTodayFormatted(): string {
  return new Date().toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export function getNowTimestampPtBr(): string {
  return new Date().toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateDDMMYYYY(val: string): string {
  const clean = (val || '').trim();
  if (!clean) return '';

  // YYYY-MM-DD
  const iso = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    return `${iso[3].padStart(2, '0')}/${iso[2].padStart(2, '0')}/${iso[1]}`;
  }

  // DD/MM/YYYY or DD/MM/YY
  const brFull = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (brFull) {
    const year = brFull[3].length === 2 ? `20${brFull[3]}` : brFull[3];
    return `${brFull[1].padStart(2, '0')}/${brFull[2].padStart(2, '0')}/${year}`;
  }

  // DD/MM without year
  const brShort = clean.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (brShort) {
    return `${brShort[1].padStart(2, '0')}/${brShort[2].padStart(2, '0')}/${new Date().getFullYear()}`;
  }

  return clean;
}

export function parseBrDateToDate(val: string): Date | null {
  const clean = (val || '').trim();
  if (!clean) return null;

  const iso = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    const d = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const brFull = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (brFull) {
    const yr = brFull[3].length === 2 ? Number(`20${brFull[3]}`) : Number(brFull[3]);
    const d = new Date(yr, Number(brFull[2]) - 1, Number(brFull[1]));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const brShort = clean.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (brShort) {
    const today = new Date();
    let yr = today.getFullYear();
    let d = new Date(yr, Number(brShort[2]) - 1, Number(brShort[1]));
    if (d.getTime() - today.getTime() > 7 * 86400000) {
      yr -= 1;
      d = new Date(yr, Number(brShort[2]) - 1, Number(brShort[1]));
    }
    return Number.isNaN(d.getTime()) ? null : d;
  }

  return null;
}

export function getOrderOpenDays(startDateStr: string, endDateStr?: string): number | null {
  const start = parseBrDateToDate(startDateStr);
  if (!start) return null;
  const end = endDateStr ? parseBrDateToDate(endDateStr) : new Date();
  if (!end) return null;

  const startUtc = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
  const endUtc = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
  const diff = Math.floor((endUtc - startUtc) / 86400000);
  return diff < 0 ? 0 : diff;
}

export function buildWhatsAppOrderMessage(
  order: ServiceOrder,
  includeExtraDetails = false
): string {
  const lines: string[] = [
    `*OS Orçamento:* ${order.osOrcamento || '-'}`,
    `*RG:* ${order.rg || '-'}`,
    `*Logo:* ${order.marca || '-'}`,
  ];

  if ((order.osReprocesso || '').trim()) {
    lines.push(`*OS Reprocesso:* ${order.osReprocesso.trim()}`);
  }
  if ((order.statusOS || '').trim()) {
    lines.push(`*Status:* ${order.statusOS.trim()}`);
  }

  if (includeExtraDetails) {
    const extras: string[] = [];
    if ((order.modelo || '').trim()) {
      extras.push(`Modelo: ${order.modelo.trim()}`);
    }
    if ((order.situacaoAtual || '').trim()) {
      extras.push(`Situação: ${order.situacaoAtual.trim()}`);
    }
    if ((order.cdd || '').trim()) {
      extras.push(`CDD: ${order.cdd.trim()}`);
    }
    if ((order.parecerTecnico || '').trim()) {
      extras.push(`Parecer: ${order.parecerTecnico.trim()}`);
    }
    if ((order.tecnicoResponsavel || '').trim()) {
      extras.push(`Técnico: ${order.tecnicoResponsavel!.trim()}`);
    }
    if ((order.resumoPecas || '').trim()) {
      extras.push(`Peças: ${order.resumoPecas.trim()}`);
    }
    if ((order.temperaturaFinal || '').trim()) {
      extras.push(`Temp. Final: ${order.temperaturaFinal!.trim()}`);
    }
    if ((order.observacoes || '').trim()) {
      extras.push(`Obs.: ${order.observacoes.trim()}`);
    }
    if (extras.length > 0) {
      lines.push('');
      lines.push(...extras);
    }
  }

  return lines.join('\n');
}

export interface RowColorStyle {
  key: keyof SituationColorsConfig;
  rowStyle: CSSProperties;
  cardStyle: CSSProperties;
  badgeStyle: CSSProperties;
  label: string;
}

export function getRowSituationStyle(
  order: ServiceOrder,
  customColors?: SituationColorsConfig
): RowColorStyle {
  const colors = customColors || DEFAULT_SITUATION_COLORS;
  const sit = (order.situacaoAtual || '').trim().toUpperCase();
  const st = (order.statusOS || '').trim().toUpperCase();
  const par = (order.parecerTecnico || '').trim().toUpperCase();

  let key: keyof SituationColorsConfig = 'aberto';
  let label = 'Em Aberto / Fila';

  if (
    sit.includes('CANCEL') ||
    st.includes('CANCEL') ||
    sit.includes('SUCATA') ||
    par.includes('SUCATA')
  ) {
    key = 'sucata';
    label = 'Sucata / Cancelado';
  } else if (isOrderCompleted(order)) {
    key = 'concluido';
    label = 'Concluído / Encerrado';
  } else if (
    sit.includes('PEÇA') ||
    sit.includes('PECA') ||
    st.includes('PEÇA') ||
    st.includes('PECA')
  ) {
    key = 'pecas';
    label = 'Aguardando Peças';
  } else if (
    sit.includes('RETORNO') ||
    sit.includes('APROVA') ||
    st.includes('RETORNO') ||
    st.includes('APROVA')
  ) {
    key = 'retorno';
    label = 'Ag. Retorno / Aprovação';
  } else if (sit.includes('REPROCESSO') || st.includes('REPROCESSO')) {
    key = 'reprocesso';
    label = 'Em Reprocesso';
  } else if (
    sit.includes('ANDAMENTO') ||
    sit.includes('MANUTEN') ||
    sit.includes('TESTE') ||
    st.includes('EXECU') ||
    st.includes('HIGIEN') ||
    st.includes('PINTURA') ||
    st.includes('TESTE') ||
    st.includes('APROVADO')
  ) {
    key = 'andamento';
    label = 'Em Andamento / Execução';
  }

  const pair = colors[key] || DEFAULT_SITUATION_COLORS[key];

  return {
    key,
    label,
    rowStyle: {
      backgroundColor: pair.bg,
      borderLeft: `4px solid ${pair.border}`,
    },
    cardStyle: {
      backgroundColor: pair.bg,
      borderColor: pair.border,
      borderLeftWidth: '4px',
      borderLeftColor: pair.border,
    },
    badgeStyle: {
      backgroundColor: pair.bg,
      borderColor: pair.border,
      color: pair.text,
      borderWidth: '1px',
      borderStyle: 'solid',
    },
  };
}

export const DEFAULT_CONFIG: AppConfig = {
  cdds: [
    'CDD GAMA',
    'CDD BRASILIA',
    'CDD GOIANIA',
    'CDD ANAPOLIS',
  ],
  pareceres: [
    'AGUARDANDO DIAGNÓSTICO',
    'HIGIENIZAÇÃO',
    'PINTURA',
    'TROCA DE PEÇA',
    'PINTURA/PEÇA',
    'HIGIENIZAÇÃO + PINTURA',
    'HIGIENIZAÇÃO + TROCA DE PEÇA',
    'REOPERAÇÃO DE GÁS / REFRIGERAÇÃO',
    'REVISÃO ELÉTRICA',
    'MANUTENÇÃO PREVENTIVA',
    'MANUTENÇÃO CORRETIVA',
    'SUCATA',
  ],
  statusList: [
    'ABERTA / ENTRADA',
    'EM ANÁLISE TÉCNICA',
    'AG. CHECKLIST',
    'AG. RETORNO MTF',
    'AGUARDANDO APROVAÇÃO',
    'ORÇAMENTO APROVADO',
    'EM EXECUÇÃO / REPARO',
    'EM TESTES FINAIS',
    'ENCERRADA',
    'OK',
    'CANCELADA',
  ],
  statusChecklistList: [
    'PENDENTE',
    'AG. CHECKLIST',
    'DADOS INCOMPLETOS',
    'CHECKLIST FEITO',
    'OK',
    'NÃO FAZER',
  ],
  situacoes: [
    'EM ABERTO',
    'AGUARDANDO CHECKLIST',
    'AGUARDANDO RETORNO MTF',
    'AGUARDANDO PEÇAS',
    'EM ANDAMENTO',
    'EM REPROCESSO',
    'EM TESTE FINAL',
    'CONCLUIDO',
    'CANCELADO / SUCATA',
  ],
  marcas: [
    'AMBEV',
    'AMBEV BIMARCA',
    'ANTARCTICA',
    'BECKS',
    'BIMARCA',
    'BIMARCA ALL BLACK',
    'BIMARCA ALL BLACK CONECT',
    'BOHEMIA',
    'BRAHMA',
    'BRAHMA (É UM BEATS)',
    'BRAHMA DUPLO MALTE',
    'BUDWEISER',
    'BUDWEISER VERMELHO',
    'CERV ANTARCTICA',
    'COLORADO',
    'CORONA',
    'CORONA CONECTIVIDADE',
    'FLYING FISH CONECTIVIDADE',
    'FUSION ENERGY',
    'GUAR.ANTARC',
    'GUARANA',
    'GUARANÁ ANTARCTICA',
    'MICHELOB CONECTIVIDADE',
    'ORIGINAL',
    'ORIGINAL CONECTIVIDADE',
    'PATAGONIA',
    'PEPSI',
    'PEPSI ARGENTINA',
    'PEPSI BLACK',
    'PEPSI COLA',
    'SERRAMALTE',
    'SKOL',
    'SKOL BEATS',
    'SKOL BEATS PRETO',
    'SKOL BEATS PRETO CONECTIVIDADE',
    'SKOL OLIMPIADAS',
    'SPATEN',
    'SPATEN CONECTIVIDADE',
    'STELLA ARTOIS',
    'STELLA ARTOIS CONECTIVIDADE',
    'SUCOS DO BEM',
    'TRIMARCA',
    '(Não encontrado)',
  ],
  modelos: [
    'VN28R',
    'VN28RCD064',
    'VN50R',
    'VN50',
    'VB40',
    'VB43',
    'VB65',
    'VCV40',
    'VCRD560',
    'CHOPP',
  ],
  bloquearOsDuplicada: true,
  itensPorPaginaPadrao: 15,
  tituloSistema: 'CONTROLE DE OFICINA TEC. MOV.',
  subtituloSistema: 'Gestão de Ordens de Serviço & Catálogo de Peças',
  customLogo: '',
  themeColors: DEFAULT_THEME_COLORS,
  situationColors: DEFAULT_SITUATION_COLORS,
  tableZoom: 100,
  features: DEFAULT_FEATURE_TOGGLES,
  slaWarningDays: 5,
  slaCriticalDays: 10,
  warrantyAlertDays: 90,
  technicians: DEFAULT_TECHNICIANS,
  refrigerationChecklistItems: DEFAULT_REFRIGERATION_CHECKLIST,
  qrLabelTypes: DEFAULT_QR_LABEL_TYPES,
  partsStock: {},
  autoDeductPartsStock: true,
  backupReminderDays: 7,
  whatsappIncludeExtraDetails: false,
  whatsappCleanFormatMigrated: true,
  lastManualBackupAt: '',
  oficinaColumns: DEFAULT_OFICINA_COLUMNS,
};

export const CHECKLIST_PARTS: string[] = [
  'ADESIVOS / LOGOMARCA',
  'BACKLIGTH / TESTEIRA (POR ITEM) - MTF',
  'BANDEJA',
  'BARRA DE TORÇÃO / MOLA DA PORTA - MTF',
  'CAPACITOR / ELÉTRICOS DO COMPRESSOR',
  'CHICOTE DO GABINETE / SENSOR',
  'COLETOR',
  'COMPRESSOR - VB',
  'COMPRESSOR - VN',
  'CONDENSADOR',
  'CONTROLADOR',
  'DISPLAY - MTF',
  'DOBRADIÇA (Por item)',
  'EVAPORADOR',
  'FILTRO SECADOR E REOPERAÇÃO (GÁS)',
  'FONTE',
  'GAXETA',
  'GRADES (POR UNIDADE)',
  'HELICE',
  'HIGIENIZAÇÃO SEM TROCA DE PEÇAS',
  'ILUMINAÇÃO / LED (POR ITEM)',
  'INTERRUPTOR DE PORTA',
  'LINHA DE SUCÇÃO',
  'MANGUEIRA',
  'MICROMOTOR (MECANICO)',
  'MODULO DO CONTROLADOR',
  'MOLDURA VISOR (Por item)',
  'PÉ NIVELADOR DO GABINETE (Por item)',
  'PINTURA DO GABINETE',
  'PINTURA DO TANQUE',
  'PLAST PLUGUE / CABO DE FORÇA',
  'PROTETOR DO MICRO DA BANDEJA - MTF',
  'PUXADOR',
  'RELE PROTETOR DO COMPRESSOR',
  'RESISTÊNCIA',
  'SENSOR (Por item)',
  'SERPENTINA',
  'SUPORTE (Por item)',
  'TAMPA CANALETA',
  'TAMPA DA PORTA (Por item) - MTF',
  'TAMPA DO BACKLIGHT - MTF (Por item)',
  'TAMPA DO BACKLIGHT OUTRAS MARCAS (Por item)',
  'TERMOSTATO',
  'TUBO',
  'VALVULA SCHRADER',
  'VENEZIANA - MTF (Por Item)',
  'VENEZIANA - OUTRAS MARCAS (Por item)',
  'SUCATA (NÃO ENVIA PEÇA)',
];

export const INITIAL_PARTS = CHECKLIST_PARTS;
