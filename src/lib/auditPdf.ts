import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

export type AuditPdfPhoto = {
  caption: string;
  dataUrl: string;
};

export type AuditLabels = {
  visitDate: string;
  pdvName: string;
  address: string;
  cnpj: string;
  responsible: string;
  phone: string;
  facade: string;
  product: string;
  connections: string;
  connectionsClean: string;
  labels: string;
  labelsCorrect: string;
  customerSatisfied: string;
  customerContact: string;
  lastAsepsisDate: string;
  ticketNumber: string;
  observations: string;
  auditorReport: string;
  complementaryFiles: string;
  identitySection: string;
  checklistSection: string;
  reportSection: string;
  complementaryFilesSection: string;
  photosSection: string;
  photosContinuation: string;
  reportSubtitle: string;
  dataSection: string;
  checklistNameColumn: string;
  checklistValueColumn: string;
  auditor: string;
  generatedAt: string;
  page: string;
};

export const DEFAULT_AUDIT_LABELS: AuditLabels = {
  visitDate: 'Data da visita',
  pdvName: 'Nome do PDV',
  address: 'Endereço',
  cnpj: 'CNPJ',
  responsible: 'Nome do responsável',
  phone: 'Telefone',
  facade: 'Foto da fachada',
  product: 'Foto do produto',
  connections: 'Foto das conexões / mangueiras',
  connectionsClean: 'Conexões / mangueiras estão limpas?',
  labels: 'Foto das etiquetas',
  labelsCorrect: 'Etiquetas estão no local correto?',
  customerSatisfied: 'Cliente satisfeito?',
  customerContact: 'Contato do cliente',
  lastAsepsisDate: 'Data da última assepsia',
  ticketNumber: 'Chamado',
  observations: 'Observações',
  auditorReport: 'Laudo do auditor',
  complementaryFiles: 'Arquivos complementares (PDF)',
  identitySection: 'Identificação do PDV',
  checklistSection: 'Checklist da auditoria',
  reportSection: 'Laudo do auditor',
  complementaryFilesSection: 'Arquivos complementares',
  photosSection: 'Registro fotográfico',
  photosContinuation: 'Registro fotográfico (continuação)',
  reportSubtitle: 'RELATÓRIO DE AUDITORIA DE CAMPO',
  dataSection: 'DADOS',
  checklistNameColumn: 'VERIFICAÇÃO',
  checklistValueColumn: 'RESULTADO',
  auditor: 'Auditor',
  generatedAt: 'Gerado em',
  page: 'Página',
};

export type AuditPdfInput = {
  companyName: string;
  pdfLogoDataUrl?: string;
  pdfAccentColor: string;
  visitDate: string;
  pdvName: string;
  address: string;
  cnpj: string;
  responsible: string;
  phone: string;
  createdBy: string;
  labels: AuditLabels;
  checklist: Array<{ label: string; value: string }>;
  auditorReport: string;
  attachmentNames: string[];
  photos: AuditPdfPhoto[];
};

const clean = (value: string | undefined) => value?.trim() || '—';

function colorFromHex(value: string): [number, number, number] {
  const match = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(value);
  return match ? [Number.parseInt(match[1], 16), Number.parseInt(match[2], 16), Number.parseInt(match[3], 16)] : [30, 64, 115];
}

function textColorFor(background: [number, number, number]): [number, number, number] {
  const luminance = (background[0] * 299 + background[1] * 587 + background[2] * 114) / 1000;
  return luminance > 155 ? [15, 23, 42] : [255, 255, 255];
}

export function formatAuditPdfFieldLabel(value: string): string {
  const label = value.replace(/\?/g, '').trim().replace(/:+$/, '');
  return `${label}:`;
}

export function createAuditPdf(input: AuditPdfInput): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const generatedAt = new Date().toLocaleString('pt-BR');
  const visitDate = input.visitDate.split('-').reverse().join('/');
  const accent = colorFromHex(input.pdfAccentColor);
  const accentText = textColorFor(accent);

  doc.setFillColor(...accent);
  doc.rect(0, 0, pageWidth, 31, 'F');
  let titleX = margin;
  if (input.pdfLogoDataUrl) {
    const boxX = margin;
    const boxY = 5;
    const boxSize = 21;
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(boxX, boxY, boxSize, boxSize, 2, 2, 'F');
    const logo = doc.getImageProperties(input.pdfLogoDataUrl);
    const scale = Math.min(17 / logo.width, 17 / logo.height);
    const logoWidth = logo.width * scale;
    const logoHeight = logo.height * scale;
    const format = input.pdfLogoDataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG';
    doc.addImage(
      input.pdfLogoDataUrl,
      format,
      boxX + (boxSize - logoWidth) / 2,
      boxY + (boxSize - logoHeight) / 2,
      logoWidth,
      logoHeight
    );
    titleX = margin + boxSize + 6;
  }
  doc.setTextColor(...accentText);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  const titleLines = doc.splitTextToSize(clean(input.companyName).toLocaleUpperCase('pt-BR'), pageWidth - titleX - margin);
  doc.text(titleLines.slice(0, 1), titleX, 12);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(input.labels.reportSubtitle, titleX, 19);
  doc.text(
    `${formatAuditPdfFieldLabel(input.labels.visitDate)} ${visitDate}   |   ${formatAuditPdfFieldLabel(input.labels.auditor)} ${clean(input.createdBy)}`,
    titleX,
    26
  );

  let currentY = 38;
  const section = (title: string) => {
    doc.setFillColor(239, 246, 255);
    doc.roundedRect(margin, currentY - 4.5, contentWidth, 8, 1.5, 1.5, 'F');
    doc.setFillColor(...accent);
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

  section(input.labels.identitySection);
  autoTable(doc, {
    startY: currentY,
    margin: { left: margin, right: margin },
    tableWidth: contentWidth,
    head: [[input.labels.dataSection]],
    body: [
      [`${formatAuditPdfFieldLabel(input.labels.visitDate)} ${visitDate}`],
      [`${formatAuditPdfFieldLabel(input.labels.pdvName)} ${clean(input.pdvName)}`],
      [`${formatAuditPdfFieldLabel(input.labels.address)} ${clean(input.address)}`],
      [`${formatAuditPdfFieldLabel(input.labels.cnpj)} ${clean(input.cnpj)}`],
      [`${formatAuditPdfFieldLabel(input.labels.responsible)} ${clean(input.responsible)}`],
      [`${formatAuditPdfFieldLabel(input.labels.phone)} ${clean(input.phone)}`],
    ],
    styles: { font: 'helvetica', fontSize: 8, cellPadding: 2.4, textColor: [30, 41, 59] },
    headStyles: { fillColor: accent, textColor: accentText, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });
  currentY = lastTableY() + 8;

  if (input.checklist.length) {
    section(input.labels.checklistSection);
    autoTable(doc, {
      startY: currentY,
      margin: { left: margin, right: margin },
      tableWidth: contentWidth,
      head: [[input.labels.checklistNameColumn, input.labels.checklistValueColumn]],
      body: input.checklist.map((item) => [formatAuditPdfFieldLabel(item.label), clean(item.value)]),
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.5, textColor: [30, 41, 59] },
      headStyles: { fillColor: accent, textColor: accentText, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: { 0: { cellWidth: 112 }, 1: { cellWidth: 'auto' } },
    });
    currentY = lastTableY() + 8;
  }

  section(input.labels.reportSection);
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
    section(input.labels.complementaryFilesSection);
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
    section(input.labels.photosSection);
    const cardWidth = (contentWidth - 8) / 2;
    const cardHeight = 66;
    const imageHeight = 49;
    input.photos.forEach((photo, index) => {
      const column = index % 2;
      if (column === 0 && currentY + cardHeight > pageHeight - 18) {
        doc.addPage();
        currentY = 18;
        section(input.labels.photosContinuation);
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
    doc.text(`${clean(input.companyName)} - ${formatAuditPdfFieldLabel(input.labels.generatedAt)} ${generatedAt}`, margin, pageHeight - 7);
    doc.text(`${formatAuditPdfFieldLabel(input.labels.page)} ${page}/${pageCount}`, pageWidth - margin, pageHeight - 7, { align: 'right' });
  }

  return doc;
}
