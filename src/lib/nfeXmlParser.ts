import { jsPDF } from 'jspdf';
import autoTableImport from 'jspdf-autotable';
import JsBarcode from 'jsbarcode';

const autoTable =
  (autoTableImport as unknown as { default?: typeof autoTableImport }).default || autoTableImport;

export interface DecodedNFeKey {
  rawDigits: string;
  isComplete: boolean;
  isValidLength: boolean;
  isValidCheckDigit: boolean;
  cUF: string;
  uf: string;
  aamm: string;
  yearMonth: string; // YYYY-MM
  monthYearBr: string; // MM/YYYY
  cnpjRaw: string;
  cnpjFormatted: string;
  modelo: string;
  modeloLabel: string;
  serie: string;
  nfNumber: string;
  nfNumberPadded: string;
  tpEmis: string;
  cNF: string;
  dvExpected: number;
  dvActual: number;
}

export interface NFeParty {
  nome: string;
  fantasia?: string;
  documento: string;
  ie?: string;
  endereco?: string;
  municipio?: string;
  uf?: string;
  cep?: string;
}

export interface NFeItem {
  codigo: string;
  descricao: string;
  ncm: string;
  cfop: string;
  unidade: string;
  quantidade: string;
  valorUnitario: string;
  valorTotal: string;
}

export interface ParsedNFeData {
  chaveAcesso: string;
  decodedKey: DecodedNFeKey | null;
  nNF: string;
  serie: string;
  modelo: string;
  natOp: string;
  tpNF: '0' | '1' | '';
  tpNFLabel: string;
  issueDate: string; // YYYY-MM-DD
  issueDateTimeBr: string;
  protocolo: string;
  dhRecbto: string;
  emitente: NFeParty;
  destinatario: NFeParty;
  transportadora: {
    nome: string;
    documento: string;
    placa: string;
    volumes: string;
    especie: string;
    pesoBruto: string;
    pesoLiquido: string;
  };
  totais: {
    vProd: string;
    vFrete: string;
    vDesc: string;
    vICMS: string;
    vIPI: string;
    vNF: string;
  };
  itens: NFeItem[];
  infCpl: string;
  suggestedNotes: string;
  suggestedTypeHint: 'RETORNO' | 'ARMAZENAGEM' | null;
}

const IBGE_UF_MAP: Record<string, string> = {
  '11': 'RO',
  '12': 'AC',
  '13': 'AM',
  '14': 'RR',
  '15': 'PA',
  '16': 'AP',
  '17': 'TO',
  '21': 'MA',
  '22': 'PI',
  '23': 'CE',
  '24': 'RN',
  '25': 'PB',
  '26': 'PE',
  '27': 'AL',
  '28': 'SE',
  '29': 'BA',
  '31': 'MG',
  '32': 'ES',
  '33': 'RJ',
  '35': 'SP',
  '41': 'PR',
  '42': 'SC',
  '43': 'RS',
  '50': 'MS',
  '51': 'MT',
  '52': 'GO',
  '53': 'DF',
};

export function formatCnpjCpf(doc: string): string {
  const d = doc.replace(/\D/g, '');
  if (d.length === 14) {
    return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12, 14)}`;
  }
  if (d.length === 11) {
    return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9, 11)}`;
  }
  return doc;
}

export function formatChaveGroups(chave: string): string {
  const d = chave.replace(/\D/g, '');
  return d.replace(/(.{4})/g, '$1 ').trim();
}

export function computeMod11CheckDigit(digits43: string): number {
  let sum = 0;
  let weight = 2;
  for (let i = digits43.length - 1; i >= 0; i--) {
    sum += Number(digits43[i]) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const rem = sum % 11;
  return rem < 2 ? 0 : 11 - rem;
}

export function decodeNFeAccessKey(rawKey: string): DecodedNFeKey | null {
  const rawDigits = String(rawKey || '').replace(/\D/g, '');
  if (!rawDigits) return null;

  if (rawDigits.length !== 44) {
    return {
      rawDigits,
      isComplete: false,
      isValidLength: false,
      isValidCheckDigit: false,
      cUF: '',
      uf: '',
      aamm: '',
      yearMonth: '',
      monthYearBr: '',
      cnpjRaw: '',
      cnpjFormatted: '',
      modelo: '',
      modeloLabel: '',
      serie: '',
      nfNumber: '',
      nfNumberPadded: '',
      tpEmis: '',
      cNF: '',
      dvExpected: -1,
      dvActual: -1,
    };
  }

  const cUF = rawDigits.slice(0, 2);
  const uf = IBGE_UF_MAP[cUF] || cUF;
  const aamm = rawDigits.slice(2, 6);
  const yy = aamm.slice(0, 2);
  const mm = aamm.slice(2, 4);
  const yearMonth = `20${yy}-${mm}`;
  const monthYearBr = `${mm}/20${yy}`;
  const cnpjRaw = rawDigits.slice(6, 20);
  const cnpjFormatted = formatCnpjCpf(cnpjRaw);
  const modelo = rawDigits.slice(20, 22);
  const modeloLabel = modelo === '55' ? 'NF-e (55)' : modelo === '65' ? 'NFC-e (65)' : `Mod. ${modelo}`;
  const serieRaw = rawDigits.slice(22, 25);
  const serie = serieRaw.replace(/^0+/, '') || '0';
  const nfNumberPadded = rawDigits.slice(25, 34);
  const nfNumber = nfNumberPadded.replace(/^0+/, '') || '0';
  const tpEmis = rawDigits.slice(34, 35);
  const cNF = rawDigits.slice(35, 43);
  const dvActual = Number(rawDigits.slice(43, 44));
  const dvExpected = computeMod11CheckDigit(rawDigits.slice(0, 43));

  const mmNum = Number(mm);
  const isValidCheckDigit = dvActual === dvExpected && mmNum >= 1 && mmNum <= 12;

  return {
    rawDigits,
    isComplete: true,
    isValidLength: true,
    isValidCheckDigit,
    cUF,
    uf,
    aamm,
    yearMonth,
    monthYearBr,
    cnpjRaw,
    cnpjFormatted,
    modelo,
    modeloLabel,
    serie,
    nfNumber,
    nfNumberPadded,
    tpEmis,
    cNF,
    dvExpected,
    dvActual,
  };
}

// --- Pure lightweight XML tree parser (works identically in Browser & Node/tsx) ---

interface SimpleXmlNode {
  name: string;
  attrs: Record<string, string>;
  text: string;
  children: SimpleXmlNode[];
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&amp;/g, '&');
}

function localTagName(rawName: string): string {
  const idx = rawName.indexOf(':');
  return idx >= 0 ? rawName.slice(idx + 1) : rawName;
}

function parseAttributes(attrStr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrStr)) !== null) {
    attrs[localTagName(m[1])] = decodeXmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

function parseXmlToTree(xml: string): SimpleXmlNode {
  const root: SimpleXmlNode = { name: '__root__', attrs: {}, text: '', children: [] };
  const stack: SimpleXmlNode[] = [root];

  const cleaned = xml
    .replace(/^\uFEFF/, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const tokenRe = /<!\[CDATA\[[\s\S]*?\]\]>|<\/?[a-zA-Z0-9_:-]+(?:\s+[^<>]*?)?\s*\/?>|[^<]+/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(cleaned)) !== null) {
    const token = match[0];
    const current = stack[stack.length - 1];

    if (token.startsWith('<![CDATA[')) {
      current.text += token.slice(9, -3);
      continue;
    }

    if (token.startsWith('</')) {
      const closingName = localTagName(token.slice(2, -1).trim());
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].name === closingName) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    if (token.startsWith('<')) {
      const selfClosing = token.endsWith('/>');
      const inner = token.slice(1, selfClosing ? -2 : -1).trim();
      const spaceIdx = inner.search(/\s/);
      const rawTagName = spaceIdx >= 0 ? inner.slice(0, spaceIdx) : inner;
      const attrPart = spaceIdx >= 0 ? inner.slice(spaceIdx + 1) : '';
      const node: SimpleXmlNode = {
        name: localTagName(rawTagName),
        attrs: parseAttributes(attrPart),
        text: '',
        children: [],
      };
      current.children.push(node);
      if (!selfClosing) {
        stack.push(node);
      }
      continue;
    }

    current.text += decodeXmlEntities(token);
  }

  return root;
}

function findFirst(node: SimpleXmlNode | undefined, tagName: string): SimpleXmlNode | undefined {
  if (!node) return undefined;
  for (const child of node.children) {
    if (child.name === tagName) return child;
  }
  for (const child of node.children) {
    const found = findFirst(child, tagName);
    if (found) return found;
  }
  return undefined;
}

function findDirect(node: SimpleXmlNode | undefined, tagName: string): SimpleXmlNode | undefined {
  if (!node) return undefined;
  return node.children.find((c) => c.name === tagName);
}

function findAllDirect(node: SimpleXmlNode | undefined, tagName: string): SimpleXmlNode[] {
  if (!node) return [];
  return node.children.filter((c) => c.name === tagName);
}

function textOf(node: SimpleXmlNode | undefined, tagName?: string): string {
  const target = tagName ? findFirst(node, tagName) : node;
  return (target?.text || '').trim();
}

function formatMoneyBr(raw: string): string {
  const n = Number(String(raw || '').replace(',', '.'));
  if (!Number.isFinite(n)) return '0,00';
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatQtyBr(raw: string): string {
  const n = Number(String(raw || '').replace(',', '.'));
  if (!Number.isFinite(n)) return raw || '0';
  return n.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
}

function parseIssueDateParts(raw: string): { isoDate: string; brDateTime: string } {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { isoDate: '', brDateTime: '' };
  const datePart = trimmed.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
    const [y, m, d] = datePart.split('-');
    const timePart = trimmed.length >= 19 ? trimmed.slice(11, 19) : '';
    return {
      isoDate: datePart,
      brDateTime: timePart ? `${d}/${m}/${y} ${timePart}` : `${d}/${m}/${y}`,
    };
  }
  return { isoDate: '', brDateTime: trimmed };
}

function extractParty(partyNode: SimpleXmlNode | undefined, addrTagName: string): NFeParty {
  const addr = findDirect(partyNode, addrTagName);
  const docRaw = textOf(partyNode, 'CNPJ') || textOf(partyNode, 'CPF');
  const xLgr = textOf(addr, 'xLgr');
  const nro = textOf(addr, 'nro');
  const xBairro = textOf(addr, 'xBairro');
  const xMun = textOf(addr, 'xMun');
  const uf = textOf(addr, 'UF');
  const cepRaw = textOf(addr, 'CEP');
  const cep = cepRaw.length === 8 ? `${cepRaw.slice(0, 5)}-${cepRaw.slice(5)}` : cepRaw;

  const enderecoParts = [
    xLgr ? `${xLgr}${nro ? `, ${nro}` : ''}` : '',
    xBairro,
    xMun && uf ? `${xMun}/${uf}` : xMun || uf,
  ].filter(Boolean);

  return {
    nome: textOf(partyNode, 'xNome'),
    fantasia: textOf(partyNode, 'xFant'),
    documento: formatCnpjCpf(docRaw),
    ie: textOf(partyNode, 'IE'),
    endereco: enderecoParts.join(' - '),
    municipio: xMun,
    uf,
    cep,
  };
}

export function parseNFeXml(xmlContent: string): ParsedNFeData {
  if (!xmlContent || !xmlContent.trim()) {
    throw new Error('O arquivo XML está vazio.');
  }

  const tree = parseXmlToTree(xmlContent);
  const infNFe = findFirst(tree, 'infNFe');
  if (!infNFe) {
    throw new Error('Estrutura NF-e (<infNFe>) não encontrada neste arquivo XML.');
  }

  const ide = findDirect(infNFe, 'ide');
  const emitNode = findDirect(infNFe, 'emit');
  const destNode = findDirect(infNFe, 'dest');
  const transpNode = findDirect(infNFe, 'transp');
  const totalNode = findDirect(infNFe, 'total');
  const icmsTot = findDirect(totalNode, 'ICMSTot');
  const infAdic = findDirect(infNFe, 'infAdic');
  const infProt = findFirst(tree, 'infProt');

  const idAttr = infNFe.attrs.Id || infNFe.attrs.id || '';
  const chaveFromId = idAttr.replace(/^NFe/i, '').replace(/\D/g, '');
  const chaveFromProt = textOf(infProt, 'chNFe').replace(/\D/g, '');
  const chaveAcesso = chaveFromProt.length === 44 ? chaveFromProt : chaveFromId;
  const decodedKey = chaveAcesso ? decodeNFeAccessKey(chaveAcesso) : null;

  const nNF = textOf(ide, 'nNF') || decodedKey?.nfNumber || '';
  const serie = textOf(ide, 'serie') || decodedKey?.serie || '';
  const modelo = textOf(ide, 'mod') || decodedKey?.modelo || '55';
  const natOp = textOf(ide, 'natOp');
  const tpNFRaw = textOf(ide, 'tpNF');
  const tpNF: '0' | '1' | '' = tpNFRaw === '0' ? '0' : tpNFRaw === '1' ? '1' : '';
  const tpNFLabel = tpNF === '0' ? '0 - ENTRADA' : tpNF === '1' ? '1 - SAÍDA' : 'NF-e';

  const rawDhEmi = textOf(ide, 'dhEmi') || textOf(ide, 'dEmi');
  const { isoDate, brDateTime } = parseIssueDateParts(rawDhEmi);

  const protocolo = textOf(infProt, 'nProt');
  const rawDhRecbto = textOf(infProt, 'dhRecbto');
  const dhRecbto = parseIssueDateParts(rawDhRecbto).brDateTime;

  const emitente = extractParty(emitNode, 'enderEmit');
  const destinatario = extractParty(destNode, 'enderDest');

  const transporta = findDirect(transpNode, 'transporta');
  const veicTransp = findDirect(transpNode, 'veicTransp');
  const volNode = findDirect(transpNode, 'vol');
  const transportadora = {
    nome: textOf(transporta, 'xNome'),
    documento: formatCnpjCpf(textOf(transporta, 'CNPJ') || textOf(transporta, 'CPF')),
    placa: textOf(veicTransp, 'placa'),
    volumes: textOf(volNode, 'qVol'),
    especie: textOf(volNode, 'esp'),
    pesoBruto: textOf(volNode, 'pesoB'),
    pesoLiquido: textOf(volNode, 'pesoL'),
  };

  const totais = {
    vProd: formatMoneyBr(textOf(icmsTot, 'vProd')),
    vFrete: formatMoneyBr(textOf(icmsTot, 'vFrete')),
    vDesc: formatMoneyBr(textOf(icmsTot, 'vDesc')),
    vICMS: formatMoneyBr(textOf(icmsTot, 'vICMS')),
    vIPI: formatMoneyBr(textOf(icmsTot, 'vIPI')),
    vNF: formatMoneyBr(textOf(icmsTot, 'vNF')),
  };

  const detNodes = findAllDirect(infNFe, 'det');
  const itens: NFeItem[] = detNodes.map((det) => {
    const prod = findDirect(det, 'prod');
    return {
      codigo: textOf(prod, 'cProd'),
      descricao: textOf(prod, 'xProd'),
      ncm: textOf(prod, 'NCM'),
      cfop: textOf(prod, 'CFOP'),
      unidade: textOf(prod, 'uCom'),
      quantidade: formatQtyBr(textOf(prod, 'qCom')),
      valorUnitario: formatMoneyBr(textOf(prod, 'vUnCom')),
      valorTotal: formatMoneyBr(textOf(prod, 'vProd')),
    };
  });

  const infCpl = textOf(infAdic, 'infCpl');

  const notesParts = [
    emitente.nome ? `Emit: ${emitente.nome}` : '',
    destinatario.nome ? `Dest: ${destinatario.nome}` : '',
    natOp ? `Nat.Op: ${natOp}` : '',
    totais.vNF && totais.vNF !== '0,00' ? `Valor: R$ ${totais.vNF}` : '',
  ].filter(Boolean);

  const combinedText = `${natOp} ${infCpl}`.toUpperCase();
  let suggestedTypeHint: 'RETORNO' | 'ARMAZENAGEM' | null = null;
  if (/RETORNO|DEVOLU/.test(combinedText)) {
    suggestedTypeHint = 'RETORNO';
  } else if (/ARMAZENAGEM|DEPOSITO|DEPÓSITO/.test(combinedText)) {
    suggestedTypeHint = 'ARMAZENAGEM';
  }

  return {
    chaveAcesso,
    decodedKey,
    nNF,
    serie,
    modelo,
    natOp,
    tpNF,
    tpNFLabel,
    issueDate: isoDate,
    issueDateTimeBr: brDateTime,
    protocolo,
    dhRecbto,
    emitente,
    destinatario,
    transportadora,
    totais,
    itens,
    infCpl,
    suggestedNotes: notesParts.join(' | '),
    suggestedTypeHint,
  };
}

function renderBarcodeDataUrl(chave44: string): string | null {
  if (typeof document === 'undefined' || !/^\d{44}$/.test(chave44)) return null;
  try {
    const canvas = document.createElement('canvas');
    JsBarcode(canvas, chave44, {
      format: 'CODE128',
      width: 1.4,
      height: 44,
      displayValue: false,
      margin: 4,
    });
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

export function generateDanfeMirrorPdf(
  parsed: ParsedNFeData,
  options?: { equipmentRg?: string; nfType?: 'RETORNO' | 'ARMAZENAGEM' }
): { blob: Blob; file: File | null; filename: string } {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 12;
  const contentWidth = pageWidth - margin * 2;

  // Header Banner
  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.35);
  doc.rect(margin, 10, contentWidth, 26);

  // Left: Emitente
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text((parsed.emitente.nome || 'EMITENTE NÃO IDENTIFICADO').slice(0, 48), margin + 3, 15.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text(`CNPJ/CPF: ${parsed.emitente.documento || '—'}   IE: ${parsed.emitente.ie || '—'}`, margin + 3, 20.5);
  if (parsed.emitente.endereco) {
    const addrLines = doc.splitTextToSize(parsed.emitente.endereco, 88);
    doc.text(addrLines.slice(0, 2), margin + 3, 25);
  }

  // Center: DANFE Title
  doc.line(margin + 94, 10, margin + 94, 36);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('DANFE', margin + 114, 15.5, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.text('ESPELHO GERADO DO XML', margin + 114, 19.2, { align: 'center' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text(parsed.tpNFLabel, margin + 114, 24, { align: 'center' });
  doc.setFontSize(9);
  doc.text(`Nº ${parsed.nNF || 'S/N'}`, margin + 114, 29, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text(`Série ${parsed.serie || '0'}`, margin + 114, 33.5, { align: 'center' });

  // Right: Barcode + Access Key
  doc.line(margin + 134, 10, margin + 134, 36);
  const barcodeData = renderBarcodeDataUrl(parsed.chaveAcesso);
  if (barcodeData) {
    doc.addImage(barcodeData, 'PNG', margin + 136, 11.5, contentWidth - 138, 12);
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.text('CHAVE DE ACESSO NF-e', margin + 160, 17, { align: 'center' });
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.3);
  const chaveFormatted = formatChaveGroups(parsed.chaveAcesso) || 'CHAVE NÃO INFORMADA';
  doc.text(doc.splitTextToSize(chaveFormatted, contentWidth - 138), margin + 136, 27.5);

  let y = 39;

  // Natureza + Protocolo
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7.5, cellPadding: 1.8, lineColor: [100, 116, 139], lineWidth: 0.2 },
    body: [
      [
        { content: `NATUREZA DA OPERAÇÃO\n${parsed.natOp || '—'}`, colSpan: 2 },
        {
          content: `PROTOCOLO DE AUTORIZAÇÃO\n${parsed.protocolo || '—'}${parsed.dhRecbto ? ` · ${parsed.dhRecbto}` : ''}`,
        },
      ],
      [
        { content: `DATA / HORA EMISSÃO\n${parsed.issueDateTimeBr || parsed.issueDate || '—'}` },
        {
          content: `CONTROLE INTERNO\n${options?.nfType ? `NF de ${options.nfType}` : 'Controle Fiscal'}${
            options?.equipmentRg ? ` · RG ${options.equipmentRg}` : ''
          }`,
        },
        { content: `MODELO / SÉRIE\nMod. ${parsed.modelo || '55'} · Série ${parsed.serie || '0'}` },
      ],
    ],
  });
  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 20) + 3;

  // Destinatário
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7.5, cellPadding: 1.8, lineColor: [100, 116, 139], lineWidth: 0.2 },
    headStyles: { fillColor: [30, 64, 175], textColor: 255, fontSize: 7.5, fontStyle: 'bold' },
    head: [['DESTINATÁRIO / REMETENTE', 'CNPJ / CPF', 'INSCRIÇÃO ESTADUAL']],
    body: [
      [
        parsed.destinatario.nome || '—',
        parsed.destinatario.documento || '—',
        parsed.destinatario.ie || '—',
      ],
      [
        {
          content: `Endereço: ${parsed.destinatario.endereco || '—'}${
            parsed.destinatario.cep ? ` · CEP ${parsed.destinatario.cep}` : ''
          }`,
          colSpan: 3,
        },
      ],
    ],
  });
  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 20) + 3;

  // Totais e Transportadora
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7.3, cellPadding: 1.8, lineColor: [100, 116, 139], lineWidth: 0.2 },
    headStyles: { fillColor: [51, 65, 85], textColor: 255, fontSize: 7.3, fontStyle: 'bold' },
    head: [['V. PRODUTOS', 'V. FRETE', 'V. DESCONTO', 'V. ICMS', 'V. IPI', 'VALOR TOTAL NF']],
    body: [
      [
        `R$ ${parsed.totais.vProd}`,
        `R$ ${parsed.totais.vFrete}`,
        `R$ ${parsed.totais.vDesc}`,
        `R$ ${parsed.totais.vICMS}`,
        `R$ ${parsed.totais.vIPI}`,
        { content: `R$ ${parsed.totais.vNF}`, styles: { fontStyle: 'bold' } },
      ],
    ],
  });
  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 16) + 3;

  if (parsed.transportadora.nome || parsed.transportadora.volumes || parsed.transportadora.placa) {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      theme: 'grid',
      styles: { fontSize: 7.3, cellPadding: 1.8, lineColor: [100, 116, 139], lineWidth: 0.2 },
      headStyles: { fillColor: [71, 85, 105], textColor: 255, fontSize: 7.3, fontStyle: 'bold' },
      head: [['TRANSPORTADOR', 'CNPJ/CPF', 'PLACA', 'VOLUMES', 'PESO BRUTO']],
      body: [
        [
          parsed.transportadora.nome || '—',
          parsed.transportadora.documento || '—',
          parsed.transportadora.placa || '—',
          [parsed.transportadora.volumes, parsed.transportadora.especie].filter(Boolean).join(' ') || '—',
          parsed.transportadora.pesoBruto ? `${parsed.transportadora.pesoBruto} kg` : '—',
        ],
      ],
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 14) + 3;
  }

  // Produtos / Serviços
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7, cellPadding: 1.6, lineColor: [100, 116, 139], lineWidth: 0.2 },
    headStyles: { fillColor: [15, 118, 110], textColor: 255, fontSize: 7, fontStyle: 'bold' },
    head: [['CÓDIGO', 'DESCRIÇÃO DO PRODUTO / EQUIPAMENTO', 'NCM', 'CFOP', 'UN', 'QTD', 'V. UNIT', 'V. TOTAL']],
    body:
      parsed.itens.length > 0
        ? parsed.itens.map((it) => [
            it.codigo || '—',
            it.descricao || '—',
            it.ncm || '—',
            it.cfop || '—',
            it.unidade || '—',
            it.quantidade,
            it.valorUnitario,
            it.valorTotal,
          ])
        : [['—', 'Nenhum item detalhado no XML.', '—', '—', '—', '—', '—', '—']],
    columnStyles: {
      1: { cellWidth: 62 },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right' },
    },
  });
  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 25) + 3;

  if (parsed.infCpl) {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      theme: 'grid',
      styles: { fontSize: 7.2, cellPadding: 2, lineColor: [100, 116, 139], lineWidth: 0.2 },
      headStyles: { fillColor: [71, 85, 105], textColor: 255, fontSize: 7.2, fontStyle: 'bold' },
      head: [['INFORMAÇÕES COMPLEMENTARES DO XML']],
      body: [[parsed.infCpl]],
    });
  }

  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Espelho DANFE gerado localmente a partir do XML oficial · NF ${parsed.nNF || 'S/N'} · Página ${i} de ${totalPages}`,
      margin,
      doc.internal.pageSize.getHeight() - 7
    );
  }

  const safeNf = (parsed.nNF || 'SN').replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = `DANFE_NF_${safeNf}_${parsed.chaveAcesso ? parsed.chaveAcesso.slice(-8) : 'XML'}.pdf`;
  const arrayBuffer = doc.output('arraybuffer');
  const blob = new Blob([arrayBuffer], { type: 'application/pdf' });
  const file =
    typeof File !== 'undefined'
      ? new File([blob], filename, { type: 'application/pdf' })
      : null;

  return { blob, file, filename };
}
