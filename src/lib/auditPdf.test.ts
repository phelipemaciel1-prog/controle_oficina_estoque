import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuditPdf, DEFAULT_AUDIT_LABELS, formatAuditPdfFieldLabel } from './auditPdf';

test('creates a printable audit PDF with the auditor report and attached photos', () => {
  const pdf = createAuditPdf({
    companyName: 'Auditoria Campo',
    pdfLogoDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/rmoAAAAASUVORK5CYII=',
    pdfAccentColor: '#1e4073',
    visitDate: '2026-12-06',
    pdvName: 'PDV Centro',
    address: 'Rua Central, 10',
    cnpj: '00.000.000/0001-00',
    responsible: 'Responsável',
    phone: '(61) 99999-0000',
    createdBy: 'Auditor',
    labels: DEFAULT_AUDIT_LABELS,
    checklist: [{ label: 'Cliente satisfeito?', value: 'Sim' }],
    auditorReport: 'Equipamento em boas condições. Retornar no próximo ciclo.',
    attachmentNames: ['ordem.pdf'],
    photos: [{
      caption: 'Foto da fachada - fachada.png',
      dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/rmoAAAAASUVORK5CYII=',
    }],
  });

  const output = pdf.output('arraybuffer');
  assert.equal(new TextDecoder().decode(output.slice(0, 4)), '%PDF');
  assert.ok(output.byteLength > 1000);
});

test('formats report field names with colons instead of question marks', () => {
  assert.equal(formatAuditPdfFieldLabel('Cliente satisfeito?'), 'Cliente satisfeito:');
  assert.equal(formatAuditPdfFieldLabel('DADOS:'), 'DADOS:');
});
