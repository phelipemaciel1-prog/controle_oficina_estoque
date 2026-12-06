import type { ServiceOrder } from '../types';

export interface OrderMergeConflict {
  field: keyof ServiceOrder;
  label: string;
  existingValue: string;
  incomingValue: string;
}

const mergeReviewFields: Array<{ field: keyof ServiceOrder; label: string }> = [
  { field: 'dataAvaliacao', label: 'Data da avaliação' },
  { field: 'dataFinalizacao', label: 'Data de finalização' },
  { field: 'cdd', label: 'CDD' },
  { field: 'osOrcamento', label: 'OS Orçamento' },
  { field: 'osReprocesso', label: 'OS Reprocesso' },
  { field: 'rg', label: 'RG' },
  { field: 'marca', label: 'Marca' },
  { field: 'modelo', label: 'Modelo' },
  { field: 'parecerTecnico', label: 'Parecer técnico' },
  { field: 'statusChecklist', label: 'Status do checklist' },
  { field: 'statusOS', label: 'Status da OS' },
  { field: 'pecasObservacao', label: 'Observação de peças' },
  { field: 'referenciaAmbev', label: 'Referência' },
  { field: 'pecasSelecionadas', label: 'Peças selecionadas' },
  { field: 'resumoPecas', label: 'Resumo de peças' },
  { field: 'observacoes', label: 'Observações' },
  { field: 'situacaoAtual', label: 'Situação atual' },
  { field: 'tecnicoResponsavel', label: 'Técnico responsável' },
  { field: 'checklistTecnico', label: 'Checklist técnico' },
  { field: 'temperaturaFinal', label: 'Temperatura final' },
  { field: 'estoqueBaixado', label: 'Peças baixadas do estoque' },
  { field: 'stockOrigin', label: 'Origem no estoque' },
  { field: 'stockCondicao', label: 'Condição no estoque' },
];

function formatFieldValue(value: unknown): string {
  if (Array.isArray(value)) return value.length ? value.join(', ') : '';
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
  return String(value ?? '').trim();
}

export function normalizeOrderKey(value: string | null | undefined): string {
  return String(value || '').trim().toUpperCase();
}

export function normalizeOrderRg(value: string | null | undefined): string {
  return String(value || '').trim().toUpperCase();
}

export function normalizeOrderRgForLookup(value: string | null | undefined): string {
  return normalizeOrderRg(value).replace(/[^A-Z0-9]/g, '');
}

export function isWorkshopOrderOpen(order: ServiceOrder): boolean {
  const lifecycle = [order.situacaoAtual, order.statusOS]
    .join(' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  const explicitlyInProgress =
    /\b(EXECUCAO|ANDAMENTO|REPARO|MANUTENCAO|TESTE|HIGIENIZACAO|PINTURA|AGUARDANDO|ABERTO|ANALISE|REPROCESSO|ORCAMENTO|CHECKLIST|RETORNO|PECAS)\b/.test(
      lifecycle
    );
  return explicitlyInProgress || !/\bCONCLUID[OA]\b/.test(lifecycle);
}

export function getWorkshopOrderRgs(orders: ServiceOrder[]): Set<string> {
  const ordersWithNumber = orders.filter(
    (order) =>
      Boolean(
        String(order.osOrcamento ?? '').trim() ||
          String(order.osReprocesso ?? '').trim()
      ) &&
      isWorkshopOrderOpen(order)
  );
  return new Set(
    ordersWithNumber
      .map((order) => normalizeOrderRgForLookup(order.rg))
      .filter(Boolean)
  );
}

export function findOrderBudgetDuplicates(
  orders: ServiceOrder[],
  candidate: ServiceOrder
): ServiceOrder[] {
  const key = normalizeOrderKey(candidate.osOrcamento);
  if (!key) return [];
  return orders.filter(
    (order) =>
      order.id !== candidate.id &&
      normalizeOrderKey(order.osOrcamento) === key
  );
}

export function orderRgsConflict(
  existing: ServiceOrder,
  incoming: ServiceOrder
): boolean {
  const existingRg = normalizeOrderRg(existing.rg);
  const incomingRg = normalizeOrderRg(incoming.rg);
  return Boolean(existingRg && incomingRg && existingRg !== incomingRg);
}

export function getOrderMergeConflicts(
  existing: ServiceOrder,
  incoming: ServiceOrder
): OrderMergeConflict[] {
  return mergeReviewFields.flatMap(({ field, label }) => {
    const existingValue = formatFieldValue(existing[field]);
    const incomingValue = formatFieldValue(incoming[field]);
    return existingValue && incomingValue && existingValue !== incomingValue
      ? [{ field, label, existingValue, incomingValue }]
      : [];
  });
}

function keepExistingOrFill<T extends string | undefined>(
  existing: T,
  incoming: T
): T {
  return existing?.trim() ? existing : incoming;
}

function uniqueValues(existing: string[] | undefined, incoming: string[] | undefined): string[] {
  return [...new Set([...(existing || []), ...(incoming || [])])];
}

export function mergeDuplicateOrder(
  existing: ServiceOrder,
  incoming: ServiceOrder,
  at: string,
  userName: string
): ServiceOrder {
  if (orderRgsConflict(existing, incoming)) {
    throw new Error('Não é possível integrar OS com RGs diferentes.');
  }

  const merged: ServiceOrder = {
    ...incoming,
    ...existing,
    dataAvaliacao: keepExistingOrFill(existing.dataAvaliacao, incoming.dataAvaliacao),
    dataFinalizacao: keepExistingOrFill(existing.dataFinalizacao, incoming.dataFinalizacao),
    cdd: keepExistingOrFill(existing.cdd, incoming.cdd),
    osOrcamento: keepExistingOrFill(existing.osOrcamento, incoming.osOrcamento),
    osReprocesso: keepExistingOrFill(existing.osReprocesso, incoming.osReprocesso),
    rg: keepExistingOrFill(existing.rg, incoming.rg),
    marca: keepExistingOrFill(existing.marca, incoming.marca),
    modelo: keepExistingOrFill(existing.modelo, incoming.modelo),
    parecerTecnico: keepExistingOrFill(existing.parecerTecnico, incoming.parecerTecnico),
    statusChecklist: keepExistingOrFill(existing.statusChecklist, incoming.statusChecklist),
    statusOS: keepExistingOrFill(existing.statusOS, incoming.statusOS),
    pecasObservacao: keepExistingOrFill(existing.pecasObservacao, incoming.pecasObservacao),
    referenciaAmbev: keepExistingOrFill(existing.referenciaAmbev, incoming.referenciaAmbev),
    pecasSelecionadas: uniqueValues(existing.pecasSelecionadas, incoming.pecasSelecionadas),
    resumoPecas: keepExistingOrFill(existing.resumoPecas, incoming.resumoPecas),
    observacoes: keepExistingOrFill(existing.observacoes, incoming.observacoes),
    situacaoAtual: keepExistingOrFill(existing.situacaoAtual, incoming.situacaoAtual),
    tecnicoResponsavel: keepExistingOrFill(existing.tecnicoResponsavel, incoming.tecnicoResponsavel),
    checklistTecnico: uniqueValues(existing.checklistTecnico, incoming.checklistTecnico),
    temperaturaFinal: keepExistingOrFill(existing.temperaturaFinal, incoming.temperaturaFinal),
    estoqueBaixado: uniqueValues(existing.estoqueBaixado, incoming.estoqueBaixado),
    stockOrigin: existing.stockOrigin ?? incoming.stockOrigin,
    stockCondicao: keepExistingOrFill(existing.stockCondicao, incoming.stockCondicao),
    anexos: existing.anexos || [],
    historico: [
      ...(existing.historico || []),
      { at, action: `OS duplicada integrada por ${userName}`, detail: `Registro de origem ${incoming.id} preservado.` },
    ],
    integratedSources: [...(existing.integratedSources || []), incoming],
  };

  return merged;
}

export function removeOrdersAndRestoreSources(
  orders: ServiceOrder[],
  orderIds: Set<string>
): ServiceOrder[] {
  const removedOrders = orders.filter((order) => orderIds.has(order.id));
  const remainingOrders = orders.filter((order) => !orderIds.has(order.id));
  const remainingIds = new Set(remainingOrders.map((order) => order.id));
  const restoredSources = removedOrders
    .flatMap((order) => order.integratedSources || [])
    .filter((source) => {
      if (remainingIds.has(source.id)) return false;
      remainingIds.add(source.id);
      return true;
    });

  return [...remainingOrders, ...restoredSources];
}
