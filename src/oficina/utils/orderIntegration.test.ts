import assert from 'node:assert/strict';
import test from 'node:test';
import type { ServiceOrder } from '../types';
import {
  findOrderBudgetDuplicates,
  getWorkshopOrderRgs,
  getOrderMergeConflicts,
  isWorkshopOrderOpen,
  mergeDuplicateOrder,
  normalizeOrderRgForLookup,
  orderRgsConflict,
  removeOrdersAndRestoreSources,
} from './orderIntegration';
import { getStockOrderFields } from './stockOrderFields';
import { normalizeOrderRecord } from './storageMigration';

function order(overrides: Partial<ServiceOrder> = {}): ServiceOrder {
  return {
    id: 'existing',
    dataAvaliacao: '01/12/2026',
    dataFinalizacao: '',
    cdd: 'CDD A',
    osOrcamento: 'OS-100',
    osReprocesso: '',
    rg: 'RG-1',
    marca: 'Marca antiga',
    modelo: 'Modelo',
    parecerTecnico: '',
    statusChecklist: '',
    statusOS: 'ABERTA / ENTRADA',
    pecasObservacao: '',
    referenciaAmbev: '',
    pecasSelecionadas: [],
    resumoPecas: '',
    observacoes: '',
    situacaoAtual: 'EM ABERTO',
    anexos: [],
    historico: [],
    ...overrides,
  };
}

test('matches duplicate budget numbers without matching orders by RG alone', () => {
  const sameBudgetNumber = order({ id: 'other', osOrcamento: ' os-100 ' });
  const sameRgDifferentBudget = order({ id: 'different', osOrcamento: 'OS-101' });

  assert.deepEqual(
    findOrderBudgetDuplicates([sameBudgetNumber, sameRgDifferentBudget], order()),
    [sameBudgetNumber]
  );
});

test('blocks integration only when both non-empty normalized RGs disagree', () => {
  assert.equal(orderRgsConflict(order({ rg: ' rg-1 ' }), order({ id: 'incoming', rg: 'RG-1' })), false);
  assert.equal(orderRgsConflict(order(), order({ id: 'incoming', rg: '' })), false);
  assert.equal(orderRgsConflict(order(), order({ id: 'incoming', rg: 'RG-2' })), true);
});

test('matches stock and workshop RGs when formatting separators differ', () => {
  assert.equal(normalizeOrderRgForLookup(' rg-123.45 '), normalizeOrderRgForLookup('RG 12345'));
  assert.equal(normalizeOrderRgForLookup('RG-001'), 'RG001');
  assert.equal(normalizeOrderRgForLookup(''), '');
});

test('completed workshop status always removes the stock marker, including plural labels', () => {
  assert.equal(isWorkshopOrderOpen(order({ situacaoAtual: 'CONCLUIDO', statusOS: 'EM EXECUÇÃO / REPARO' })), false);
  assert.equal(isWorkshopOrderOpen(order({ situacaoAtual: 'CONCLUIDO', statusOS: 'ENCERRADA' })), false);
  assert.equal(isWorkshopOrderOpen(order({ situacaoAtual: 'EM REPARO', statusOS: 'CONCLUÍDOS NA OFICINA' })), false);
  assert.equal(isWorkshopOrderOpen(order({ situacaoAtual: 'OK', statusOS: 'AGUARDANDO PEÇAS' })), true);
  assert.equal(isWorkshopOrderOpen(order({ situacaoAtual: 'PRONTO PARA RETIRADA', statusOS: 'OK' })), true);
  assert.equal(isWorkshopOrderOpen(order({ situacaoAtual: 'CONCLUÍDA' })), false);
});

test('marks RGs for active workshop orders with a budget or reprocess number', () => {
  const marked = getWorkshopOrderRgs([
    order({ id: 'budget', rg: 'RG-100', osOrcamento: 'ORC-1', osReprocesso: '' }),
    order({ id: 'reprocess', rg: 'RG.200', osOrcamento: '', osReprocesso: 'REP-2' }),
    order({ id: 'no-number', rg: 'RG-300', osOrcamento: '', osReprocesso: '' }),
    order({ id: 'completed', rg: 'RG-400', osOrcamento: 'ORC-4', situacaoAtual: 'CONCLUÍDO', statusOS: '' }),
    order({ id: 'stale-progress', rg: 'RG-500', osOrcamento: 'ORC-5', situacaoAtual: 'CONCLUÍDO', statusOS: 'EM EXECUÇÃO' }),
    order({ id: 'completed-plural', rg: 'RG-600', osOrcamento: 'ORC-6', statusOS: 'CONCLUÍDOS' }),
  ]);

  assert.deepEqual([...marked], ['RG100', 'RG200']);
});

test('recognizes imported accented OS headings when scanning existing workshop orders', () => {
  const importedOrder = normalizeOrderRecord(
    { ID: 'imported', RG: 'RG-987', 'OS Orçamento': 987 },
    0
  );

  assert.equal(importedOrder.osOrcamento, '987');
  assert.deepEqual([...getWorkshopOrderRgs([importedOrder])], ['RG987']);
});

test('previews conflicts and preserves the full source record while filling empty fields', () => {
  const source = order({
    id: 'source',
    cdd: 'CDD B',
    marca: 'Marca nova',
    osReprocesso: 'RP-4',
    pecasSelecionadas: ['Compressor'],
    anexos: [{ slot: 'EQUIP', fileName: 'foto.jpg', originalName: 'foto.jpg', mimeType: 'image/jpeg', size: 12, uploadedAt: 'agora' }],
    historico: [{ at: 'ontem', action: 'Entrada na Oficina' }],
    observacoes: 'Observação da origem',
  });
  const existing = order();

  assert.deepEqual(getOrderMergeConflicts(existing, source).map((field) => field.label), [
    'CDD',
    'Marca',
  ]);
  const merged = mergeDuplicateOrder(existing, source, 'hoje', 'Operador');

  assert.equal(merged.id, existing.id);
  assert.equal(merged.cdd, 'CDD A');
  assert.equal(merged.marca, 'Marca antiga');
  assert.equal(merged.osReprocesso, 'RP-4');
  assert.equal(merged.observacoes, 'Observação da origem');
  assert.deepEqual(merged.pecasSelecionadas, ['Compressor']);
  assert.deepEqual(merged.anexos, existing.anexos);
  assert.deepEqual(merged.integratedSources, [source]);
  assert.deepEqual(merged.integratedSources?.[0].historico, source.historico);
  assert.deepEqual(merged.integratedSources?.[0].anexos, source.anexos);
  assert.deepEqual(existing.historico, []);
  assert.throws(
    () => mergeDuplicateOrder(existing, order({ id: 'wrong-rg', rg: 'RG-2' }), 'hoje', 'Operador'),
    /RGs diferentes/
  );
});

test('restores integrated originals when the primary OS is removed', () => {
  const original = order({ id: 'source', anexos: [{ slot: 'RG', fileName: 'rg.pdf', originalName: 'rg.pdf', mimeType: 'application/pdf', size: 20, uploadedAt: 'agora' }] });
  const primary = order({ integratedSources: [original] });

  assert.deepEqual(removeOrdersAndRestoreSources([primary], new Set([primary.id])), [original]);
});

test('copies stock equipment details without importing its budget OS number', () => {
  const fields = getStockOrderFields({
    rg: 'RG-1',
    cdd: 'CDD A',
    logomarca: 'Marca',
    modelo: 'Modelo',
    etiqueta: 'Etiqueta-1',
    patrimonio: 'Patrimônio-1',
    tag_comment: 'Em manutenção',
    condicao: 'Em manutenção',
    os: 'ORCAMENTO-123',
  });

  assert.equal(fields.osOrcamento, '');
  assert.equal(fields.rg, 'RG-1');
  assert.equal(fields.cdd, 'CDD A');
  assert.equal(fields.marca, 'Marca');
  assert.equal(fields.modelo, 'Modelo');
  assert.equal(fields.referenciaAmbev, 'Etiqueta-1');
  assert.equal(fields.observacoes, '[Estoque] Em manutenção');
  assert.equal(fields.stockOrigin, true);
});
