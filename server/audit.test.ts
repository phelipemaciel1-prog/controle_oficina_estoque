import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ALL_PERMISSIONS, auditorMayAccessPath, mayJoinSync, resolveEffectivePermissions, ROLE_DEFAULT_PERMISSIONS } from './auth.ts';
import { createAuditBackup, getAuditConfig, listAuditRecords, moveAuditDirectory, saveAuditConfig, saveAuditRecord } from './audit.ts';

const root = path.resolve('.test-audit-data');

test('audit records remain in a separate store and support filters and attachments', () => {
  const prior = process.env.TEC_DATA_DIR;
  process.env.TEC_DATA_DIR = root;
  try {
    const config = getAuditConfig().config;
    assert.equal(config.companyName, 'AUDITORIA REFRIMAXX (CAMPO)');
    assert.equal(config.labels.dataSection, 'DADOS');
    assert.equal(config.labels.ticketNumber, 'Chamado');
    assert.equal(config.labels.observations, 'Observações');
    saveAuditConfig({ labels: { dataSection: 'INFORMAÇÕES' } });
    saveAuditConfig({ companyName: 'AUDITORIA PERSONALIZADA' });
    const updatedConfig = getAuditConfig().config;
    assert.equal(updatedConfig.companyName, 'AUDITORIA PERSONALIZADA');
    assert.equal(updatedConfig.labels.dataSection, 'INFORMAÇÕES');
    assert.equal(updatedConfig.labels.checklistNameColumn, 'VERIFICAÇÃO');
    const id = saveAuditRecord({
      visitDate: '2026-12-01', pdvName: 'PDV Centro',
      answers: { customerSatisfied: true, auditorReport: 'Equipamento em boas condições.' },
      attachments: [
        { name: 'facade:loja.jpg', type: 'image/jpeg', data: Buffer.from('photo').toString('base64') },
        { name: 'laudo-auditoria-2026-12-01.pdf', type: 'application/pdf', data: Buffer.from('%PDF-test').toString('base64') },
      ],
    }, 'Auditor');
    const result = listAuditRecords({ from: '2026-12-01', to: '', pdv: 'Centro' });
    assert.equal(result.length, 1);
    assert.equal(result[0].id, id);
    assert.equal(result[0].answers.customerSatisfied, true);
    assert.equal(result[0].answers.auditorReport, 'Equipamento em boas condições.');
    assert.equal(result[0].attachments[0].filename, 'facade:loja.jpg');
    assert.equal(result[0].attachments[1].mime_type, 'application/pdf');
    const backup = createAuditBackup();
    assert.equal(fs.existsSync(path.join(backup.path, backup.filename)), true);
    assert.equal(listAuditRecords({ from: '', to: '', pdv: 'ausente' }).length, 0);
    assert.equal(fs.existsSync(path.join(root, 'banco_de_dados', 'tec_estoque.db')), false);
  } finally {
    delete process.env.TEC_DATA_DIR;
    if (prior) process.env.TEC_DATA_DIR = prior;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('auditor authorization allows only identity and audit endpoints', () => {
  assert.equal(auditorMayAccessPath('/audit/records'), true);
  assert.equal(auditorMayAccessPath('/auth/me'), true);
  assert.equal(auditorMayAccessPath('/equipments'), false);
  assert.equal(auditorMayAccessPath('/audit-logs'), false);
  assert.equal(mayJoinSync('AUDITOR'), false);
  assert.equal(mayJoinSync('SUPERVISOR'), true);
});

test('audit access is grantable while Auditor remains isolated and Supervisor has all modules', () => {
  assert.equal(ALL_PERMISSIONS.includes('view_audit'), true);
  assert.equal(ROLE_DEFAULT_PERMISSIONS.SUPERVISOR.includes('view_audit'), true);
  assert.deepEqual(resolveEffectivePermissions('OPERADOR', '["view_audit"]'), ['view_audit']);
  assert.deepEqual(resolveEffectivePermissions('AUDITOR', '["view_stock","view_audit"]'), []);
  const supervisorPermissions = resolveEffectivePermissions('SUPERVISOR', '["view_stock"]');
  assert.equal(supervisorPermissions.includes('view_audit'), true);
  assert.equal(supervisorPermissions.includes('view_oficina'), true);
  assert.equal(supervisorPermissions.includes('manage_users'), false);
});

test('changing audit directory copies data and leaves the source intact', () => {
  const prior = process.env.TEC_DATA_DIR;
  process.env.TEC_DATA_DIR = root;
  try {
    const id = saveAuditRecord({ visitDate: '2026-12-02', pdvName: 'PDV Norte' }, 'Auditor');
    const destination = path.join(root, 'external-audit');
    moveAuditDirectory(destination);
    assert.equal(fs.existsSync(path.join(root, 'auditoria_campo_refrimaxx', 'audit.db')), true);
    assert.equal(listAuditRecords({ from: '', to: '', pdv: 'Norte' })[0].id, id);
  } finally {
    delete process.env.TEC_DATA_DIR;
    if (prior) process.env.TEC_DATA_DIR = prior;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
