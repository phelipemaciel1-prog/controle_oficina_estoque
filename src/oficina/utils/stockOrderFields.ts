import type { ServiceOrder } from '../types';

export interface StockEquipmentOrderSource {
  rg?: string;
  cdd?: string;
  logomarca?: string;
  modelo?: string;
  etiqueta?: string;
  patrimonio?: string;
  tag_comment?: string;
  condicao?: string;
  os?: string;
}

export type StockOrderFields = Pick<
  ServiceOrder,
  | 'osOrcamento'
  | 'rg'
  | 'cdd'
  | 'marca'
  | 'modelo'
  | 'referenciaAmbev'
  | 'observacoes'
  | 'stockOrigin'
  | 'stockCondicao'
>;

export function getStockOrderFields(equipment: StockEquipmentOrderSource): StockOrderFields {
  return {
    osOrcamento: '',
    rg: equipment.rg || '',
    cdd: equipment.cdd || '',
    marca: equipment.logomarca || '',
    modelo: equipment.modelo || '',
    referenciaAmbev: equipment.etiqueta || equipment.patrimonio || '',
    observacoes: equipment.tag_comment ? `[Estoque] ${equipment.tag_comment}` : '',
    stockOrigin: true,
    stockCondicao: equipment.condicao || 'Em manutenção',
  };
}
