import fs from 'fs';
import path from 'path';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

const pdfPath = path.resolve('public/assets/aistudio/relatorioEstoque_4820efe9.pdf');
const outPath = path.resolve('server/seed_logsmart.json');

const KNOWN_STATUSES = [
  'Aguardando Aprovação de Descarte',
  'Aguardando OS de Reprocesso',
  'Aguardando Check List',
  'Laudo Reprovado',
  'Disponível',
  'Descartado',
  'Reservado',
  'BLOQUEADO',
];

const KNOWN_CONDITIONS = [
  'Em manutenção',
  'Retrabalhado',
  'Retido Hub',
  'Descarte',
  'BLOQUEADO',
  'Novo',
];

async function extract() {
  const data = new Uint8Array(fs.readFileSync(pdfPath));
  const doc = await pdfjsLib.getDocument({ data }).promise;

  let headerYCut = Infinity;
  const rawRows = [];

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const items = content.items
      .filter((it) => it.str && it.str.trim().length > 0)
      .map((it) => ({
        text: it.str.trim(),
        x: it.transform[4],
        y: it.transform[5],
      }));

    if (p === 1) {
      const staHdr = items.find((it) => it.text.startsWith('STA'));
      if (staHdr) headerYCut = staHdr.y - 2.0;
    }

    // Anchors: every row begins with REFRIMAXX bottom-aligned at rowY
    const anchors = items
      .filter((it) => it.text.startsWith('REFRIMAXX'))
      .sort((a, b) => b.y - a.y);

    // Each row i owns items with: anchors[i].y - 1.5 <= item.y < (i === 0 ? topLimit : anchors[i-1].y - 1.5)
    const buckets = anchors.map((a, idx) => ({
      y: a.y,
      minY: a.y - 1.5,
      maxY: idx === 0 ? (p === 1 ? headerYCut : Infinity) : anchors[idx - 1].y - 1.5,
      items: [],
    }));

    for (const item of items) {
      if (p === 1 && item.y >= headerYCut) continue;
      for (const b of buckets) {
        if (item.y >= b.minY && item.y < b.maxY) {
          b.items.push(item);
          break;
        }
      }
    }

    for (const b of buckets) {
      // Group items within this row by X-column (within 10px X tolerance -> same column, top-to-bottom by -y)
      const colGroups = [];
      const sortedByX = [...b.items].sort((a, c) => a.x - c.x || c.y - a.y);
      for (const it of sortedByX) {
        const last = colGroups[colGroups.length - 1];
        if (last && Math.abs(last.x - it.x) <= 10) {
          last.items.push(it);
        } else {
          colGroups.push({ x: it.x, items: [it] });
        }
      }
      const parts = [];
      for (const cg of colGroups) {
        cg.items.sort((a, c) => c.y - a.y || a.x - c.x);
        parts.push(cg.items.map((i) => i.text).join(' '));
      }
      rawRows.push(parts.join(' ').replace(/\s+/g, ' ').trim());
    }
  }

  console.log(`Assembled rows: ${rawRows.length}`);

  const parsed = [];
  const failures = [];

  for (let idx = 0; idx < rawRows.length; idx++) {
    const line = rawRows[idx];

    const m1 = line.match(
      /^(REFRIMAXX\s*-\s*BRASÍLIA)\s+(CDD\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ]+)\s+(\d{2}\/\d{2}\/\d{4})\s+(\d+)\s+(AMBEV|AmbevAssinatura)\s+'([^\s]+)\s+([^\s]+\s*\/\s*\d+)\s+([^\s]+)\s+(.+)$/
    );
    if (!m1) {
      failures.push({ idx, reason: 'part1', line });
      continue;
    }

    const [, sta, cdd, dataEstoque, hu, contrato, rgRaw, nfRaw, os, rest1] = m1;
    const nf = nfRaw.replace(/\s+/g, ' ').trim();
    const rg = rgRaw.trim();

    const m2 = rest1.match(/^(.+?)\s+((?:AMB|ASS)[A-Z0-9]+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/);
    if (!m2) {
      failures.push({ idx, reason: 'part2', line });
      continue;
    }

    const [, equipAndDesc, endereco, qtd, reservado, saldo, rest2] = m2;

    let equipamento = equipAndDesc.trim();
    let descricao = equipAndDesc.trim();

    const words = equipAndDesc.trim().split(' ');
    let splitDone = false;
    for (let k = 1; k <= Math.floor(words.length / 2); k++) {
      const left = words.slice(0, k).join(' ');
      const right = words.slice(k).join(' ');
      if (right.startsWith(left)) {
        equipamento = left;
        descricao = right;
        splitDone = true;
        break;
      }
    }
    if (!splitDone) {
      const mEquip = equipAndDesc.match(
        /^([A-Z0-9À-Ú\.\-\/]+(?:\s+(?:BMAE|AA|AB|AG|CH|2V|3V|8V|R2|220V|1030|ED300|B|D))?)\s+((?:REFR|VB|VN|VR|GELADEIRA|MAQUINA|MÁQUINA|CERVEJEIRO|TORRE|CH\s+TORRE|EXPANSAO|EXPOSITORA|PRE\s+RESFRIADOR|PRÉ|CONGELADOR|POST\s+MIX|CIM\d+|G326|GRCR|LSC|VERTICAL).*)$/i
      );
      if (mEquip) {
        equipamento = mEquip[1].trim();
        descricao = mEquip[2].trim();
      } else if (words.length > 1 && /^[A-Z0-9\-\.\/]+$/.test(words[0])) {
        equipamento = words[0];
        descricao = words.slice(1).join(' ');
      }
    }

    const m3 = rest2.match(/^(.+?)\s+(\d{2}\/\d{2}\/\d{4})\s+(.+)$/);
    if (!m3) {
      failures.push({ idx, reason: 'part3', line });
      continue;
    }

    const [, statusAndCond, dataFab, rest3] = m3;
    let status = '';
    let condicao = '';
    for (const s of KNOWN_STATUSES) {
      if (statusAndCond.startsWith(s)) {
        status = s;
        condicao = statusAndCond.slice(s.length).trim();
        break;
      }
    }
    if (!status) {
      for (const c of KNOWN_CONDITIONS) {
        if (statusAndCond.endsWith(c)) {
          condicao = c;
          status = statusAndCond.slice(0, statusAndCond.length - c.length).trim();
          break;
        }
      }
    }
    if (!status) {
      failures.push({ idx, reason: 'statusCond: ' + statusAndCond, line });
      continue;
    }

    const mTail = rest3.match(/^(.+?)\s+(Não|Sim)\s+(On|Off)\s+(Não|Sim)$/);
    if (!mTail) {
      failures.push({ idx, reason: 'tail: ' + rest3, line });
      continue;
    }
    const [, beforeFlags, clienteNacional, canal, conectividade] = mTail;

    const parts = beforeFlags.split("'");
    if (parts.length < 4) {
      failures.push({ idx, reason: 'apostrophes: ' + beforeFlags, line });
      continue;
    }

    const logomarca = parts[0].trim();
    const etiqueta = parts[1].trim();
    const patrimonio = parts[2].trim();
    const voltAndLegenda = parts.slice(3).join("'").trim();
    const mVolt = voltAndLegenda.match(/^(\d{2,3})(?:\s+(.*))?$/);
    const voltagem = mVolt ? mVolt[1].trim() : voltAndLegenda;
    const legenda = mVolt && mVolt[2] ? mVolt[2].trim() : '';

    parsed.push({
      STA: sta.trim(),
      CDD: cdd.trim(),
      'Data Estoque': dataEstoque,
      HU: hu,
      Contrato: contrato,
      RG: rg,
      NF: nf,
      OS: os,
      Equipamento: equipamento,
      Descrição: descricao,
      Endereco: endereco,
      Quantidade: Number(qtd),
      Reservado: Number(reservado),
      Saldo: Number(saldo),
      Status: status,
      Condição: condicao,
      'Data Fabricação': dataFab,
      Logomarca: logomarca,
      Etiqueta: etiqueta,
      Patrimonio: patrimonio,
      Voltagem: voltagem,
      Legenda: legenda,
      'Cliente Nacional': clienteNacional,
      Canal: canal,
      Conectividade: conectividade,
    });
  }

  console.log(`Parsed: ${parsed.length}, Failures: ${failures.length}`);
  if (failures.length > 0) {
    console.log('Failures:', failures.slice(0, 10));
  }
  console.log('Sample 3 (wrapped):', parsed[3]);
  console.log('Sample last:', parsed[parsed.length - 1]);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(parsed, null, 2), 'utf-8');
}

extract().catch((err) => {
  console.error(err);
  process.exit(1);
});
