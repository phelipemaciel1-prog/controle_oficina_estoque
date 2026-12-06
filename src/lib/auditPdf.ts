import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

export type AuditPdfPhoto = {
  caption: string;
  dataUrl: string;
};

export type AuditPdfInput = {
  companyName: string;
  visitDate: string;
  pdvName: string;
  address: string;
  cnpj: string;
  responsible: string;
  phone: string;
  createdBy: string;
  checklist: Array<{ label: string; value: string }>;
  auditorReport: string;
  attachmentNames: string[];
  photos: AuditPdfPhoto[];
};

const clean = (value: string | undefined) => value?.trim() || '—';

export function createAuditPdf(input: AuditPdfInput): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const generatedAt = new Date().toLocaleString('pt-BR');
  const visitDate = input.visitDate.split('-').reverse().join('/');

  doc.setFillColor(15, 41, 68);
  doc.rect(0, 0, pageWidth, 31, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(clean(input.companyName), margin, 12);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text('RELATÓRIO DE AUDITORIA DE CAMPO', margin, 19);
  doc.setTextColor(219, 234, 254);
  doc.text(`Visita: ${visitDate}   |   Auditor: ${clean(input.createdBy)}`, margin, 26);

  let currentY = 38;
  const section = (title: string) => {
    doc.setFillColor(239, 246, 255);
    doc.roundedRect(margin, currentY - 4.5, contentWidth, 8, 1.5, 1.5, 'F');
    doc.setFillColor(37, 99, 235);
    doc.rect(margin, currentY - 4.5, 1.5, 8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(30, 64, 115);
    doc.text(title, margin + 4, currentY + 0.8);
    currentY += 7;
  };
  const lastTableY = () =>
    (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ??
    currentY + 18;

  section('IDENTIFICAÇÃO DO PDV');
  autoTable(doc, {
    startY: currentY,
    margin: { left: margin, right: margin },
    tableWidth: contentWidth,
    head: [['CAMPO', 'INFORMAÇÃO', 'CAMPO', 'INFORMAÇÃO']],
    body: [
      ['Data da visita', visitDate, 'CNPJ', clean(input.cnpj)],
      ['PDV', clean(input.pdvName), 'Responsável', clean(input.responsible)],
      ['Endereço', clean(input.address), 'Telefone', clean(input.phone)],
    ],
    styles: { font: 'helvetica', fontSize: 8, cellPadding: 2.4, textColor: [30, 41, 59] },
    headStyles: { fillColor: [30, 64, 115], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: { 0: { cellWidth: 26 }, 1: { cellWidth: 65 }, 2: { cellWidth: 26 }, 3: { cellWidth: 'auto' } },
  });
  currentY = lastTableY() + 8;

  if (input.checklist.length) {
    section('CHECKLIST DA AUDITORIA');
    autoTable(doc, {
      startY: currentY,
      margin: { left: margin, right: margin },
      tableWidth: contentWidth,
      head: [['VERIFICAÇÃO', 'RESULTADO']],
      body: input.checklist.map((item) => [item.label, clean(item.value)]),
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.5, textColor: [30, 41, 59] },
      headStyles: { fillColor: [30, 64, 115], textColor: 255, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: { 0: { cellWidth: 112 }, 1: { cellWidth: 'auto' } },
    });
    currentY = lastTableY() + 8;
  }

  section('LAUDO DO AUDITOR');
  autoTable(doc, {
    startY: currentY,
    margin: { left: margin, right: margin },
    tableWidth: contentWidth,
    body: [[clean(input.auditorReport)]],
    styles: { font: 'helvetica', fontSize: 9, cellPadding: 4, textColor: [30, 41, 59], overflow: 'linebreak' },
    bodyStyles: { fillColor: [248, 250, 252], minCellHeight: 16 },
  });
  currentY = lastTableY() + 8;

  if (input.attachmentNames.length) {
    section('ARQUIVOS COMPLEMENTARES');
    autoTable(doc, {
      startY: currentY,
      margin: { left: margin, right: margin },
      tableWidth: contentWidth,
      body: input.attachmentNames.map((name) => [name]),
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 2, textColor: [51, 65, 85] },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    });
    currentY = lastTableY() + 8;
  }

  if (input.photos.length) {
    section('REGISTRO FOTOGRÁFICO');
    const cardWidth = (contentWidth - 8) / 2;
    const cardHeight = 66;
    const imageHeight = 49;
    input.photos.forEach((photo, index) => {
      const column = index % 2;
      if (column === 0 && currentY + cardHeight > pageHeight - 18) {
        doc.addPage();
        currentY = 18;
        section('REGISTRO FOTOGRÁFICO (CONTINUAÇÃO)');
      }
      const x = margin + column * (cardWidth + 8);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(x, currentY, cardWidth, cardHeight, 2, 2, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(51, 65, 85);
      doc.text(doc.splitTextToSize(clean(photo.caption), cardWidth - 8).slice(0, 1), x + 4, currentY + 6);

      const properties = doc.getImageProperties(photo.dataUrl);
      const maxWidth = cardWidth - 10;
      const maxHeight = imageHeight;
      const scale = Math.min(maxWidth / properties.width, maxHeight / properties.height);
      const imageWidth = properties.width * scale;
      const fittedHeight = properties.height * scale;
      const imageX = x + (cardWidth - imageWidth) / 2;
      const imageY = currentY + 10 + (imageHeight - fittedHeight) / 2;
      const format = photo.dataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG';
      doc.addImage(photo.dataUrl, format, imageX, imageY, imageWidth, fittedHeight);

      if (column === 1 || index === input.photos.length - 1) currentY += cardHeight + 7;
    });
  }

  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(`${clean(input.companyName)} - Gerado em ${generatedAt}`, margin, pageHeight - 7);
    doc.text(`Página ${page}/${pageCount}`, pageWidth - margin, pageHeight - 7, { align: 'right' });
  }

  return doc;
}
