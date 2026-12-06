import type { Equipment } from '../types';

export interface ColumnDef {
  key: string;
  label: string;
  defaultVisible: boolean;
  mono?: boolean;
  sortable?: boolean;
}

export const MASTER_COLUMNS: ColumnDef[] = [
  { key: 'cdd', label: 'CDD', defaultVisible: true, sortable: true },
  { key: 'rg', label: 'RG', defaultVisible: true, mono: true, sortable: true },
  { key: 'logomarca', label: 'Logomarca', defaultVisible: true, sortable: true },
  { key: 'modelo', label: 'Modelo', defaultVisible: true, sortable: true },
  { key: 'etiqueta', label: 'Etiqueta', defaultVisible: true, mono: true, sortable: true },
  { key: 'status', label: 'Status', defaultVisible: true, sortable: true },
  { key: 'condicao', label: 'Condição', defaultVisible: true, sortable: true },
  { key: 'data_estoque', label: 'Data Entrada Estoque', defaultVisible: true, mono: true, sortable: true },
  { key: 'descricao', label: 'Descrição', defaultVisible: false },
  { key: 'endereco', label: 'Endereço', defaultVisible: false, mono: true, sortable: true },
  { key: 'patrimonio', label: 'Patrimônio', defaultVisible: false, mono: true, sortable: true },
  { key: 'voltagem', label: 'Voltagem', defaultVisible: false, mono: true, sortable: true },
  { key: 'nf', label: 'NF Log Smart', defaultVisible: false, mono: true, sortable: true },
  { key: 'os', label: 'OS', defaultVisible: false, mono: true, sortable: true },
  { key: 'hu', label: 'HU', defaultVisible: false, mono: true, sortable: true },
  { key: 'contrato', label: 'Contrato', defaultVisible: false },
  { key: 'sta', label: 'STA', defaultVisible: false },
  { key: 'data_fabricacao', label: 'Data Fabricação', defaultVisible: false, mono: true, sortable: true },
  { key: 'quantidade', label: 'Quantidade', defaultVisible: false, mono: true },
  { key: 'reservado', label: 'Reservado', defaultVisible: false, mono: true },
  { key: 'saldo', label: 'Saldo', defaultVisible: false, mono: true },
  { key: 'legenda', label: 'Legenda', defaultVisible: false },
  { key: 'cliente_nacional', label: 'Cliente Nacional', defaultVisible: false },
  { key: 'canal', label: 'Canal', defaultVisible: false },
  { key: 'conectividade', label: 'Conectividade', defaultVisible: false },
  { key: 'nf_retorno_num', label: 'NF Retorno', defaultVisible: false, mono: true },
  { key: 'nf_armazenagem_num', label: 'NF Armazenagem', defaultVisible: false, mono: true },
];

export const DEFAULT_VISIBLE_COLUMNS = [
  'cdd',
  'rg',
  'logomarca',
  'modelo',
  'etiqueta',
  'status',
  'condicao',
  'data_estoque',
];

export const LOGSMART_CARGA_COLUMNS = [
  'sta',
  'cdd',
  'data_estoque',
  'hu',
  'contrato',
  'rg',
  'nf',
  'os',
  'modelo',
  'descricao',
  'endereco',
  'quantidade',
  'reservado',
  'saldo',
  'status',
  'condicao',
  'data_fabricacao',
  'logomarca',
  'etiqueta',
  'patrimonio',
  'voltagem',
  'legenda',
  'cliente_nacional',
  'canal',
  'conectividade',
];

export function getEquipmentCellValue(eq: Equipment, key: string): string {
  if (key.startsWith('custom:')) {
    const customName = key.slice(7);
    try {
      const custom = JSON.parse(eq.custom_fields_json || '{}') as Record<string, string>;
      return String(custom[customName] ?? '');
    } catch {
      return '';
    }
  }
  const val = (eq as unknown as Record<string, unknown>)[key];
  if (val === null || val === undefined) return '';
  return String(val);
}

export function isScrapEquipment(eq: Pick<Equipment, 'status' | 'condicao'>): boolean {
  const s = `${eq.status || ''} ${eq.condicao || ''}`.toLowerCase();
  return s.includes('descart') || s.includes('sucat');
}

export function isBlockedEquipment(eq: Pick<Equipment, 'status' | 'condicao'>): boolean {
  const s = `${eq.status || ''} ${eq.condicao || ''}`.toLowerCase();
  return s.includes('bloquead');
}
