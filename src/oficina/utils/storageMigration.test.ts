import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeOrderRecord } from './storageMigration';

test('normalizes legacy order field casing and separators for the stock indicator', () => {
  const normalized = normalizeOrderRecord(
    {
      RG: 'RG-123.45',
      STATUS_OS: 'AGUARDANDO PEÇAS',
      SITUACAO_ATUAL: 'EM EXECUÇÃO',
    },
    0
  );

  assert.equal(normalized.rg, 'RG-123.45');
  assert.equal(normalized.statusOS, 'AGUARDANDO PEÇAS');
  assert.equal(normalized.situacaoAtual, 'EM EXECUÇÃO');
});

test('preserves canonical fields while filling missing legacy status values', () => {
  const normalized = normalizeOrderRecord(
    { rg: 'RG-1', situacaoAtual: 'EM ABERTO', statusOS: 'ABERTA' },
    0
  );

  assert.equal(normalized.rg, 'RG-1');
  assert.equal(normalized.situacaoAtual, 'EM ABERTO');
  assert.equal(normalized.statusOS, 'ABERTA');
});
