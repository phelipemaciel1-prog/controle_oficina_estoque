import React, { useEffect, useMemo, useState } from 'react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Table,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { apiFetch } from '../lib/api';
import {
  DEFAULT_VISIBLE_COLUMNS,
  LOGSMART_CARGA_COLUMNS,
  MASTER_COLUMNS,
  getEquipmentCellValue,
} from '../lib/columns';
import { fetchServerSyncState } from '../oficina/utils/networkSync';
import { isOrderCompleted, type ServiceOrder } from '../oficina/types';
import type {
  CatalogItem,
  CompanySettings,
  Equipment,
  ExitRecord,
  ImportDiff,
  ImportVersion,
  InventorySession,
  StockColumnsAdminConfig,
} from '../types';

type ReportMode =
  | 'COMPLETO'
  | 'SELECIONADOS'
  | 'FILTRADO'
  | 'POR_MARCA'
  | 'POR_CDD'
  | 'INVENTARIO'
  | 'DIVERGENCIAS'
  | 'SAIDAS'
  | 'FISCAL_SUCATAS'
  | 'OFICINA_CUSTOM';

interface ReportsViewProps {
  company: CompanySettings;
  catalogs: CatalogItem[];
  preselectedRgs: string[];
  stockColumnsConfig?: StockColumnsAdminConfig;
}

const PDF_COLUMN_WEIGHTS: Record<string, number> = {
  sta: 13.5,
  cdd: 9.5,
  data_estoque: 7.5,
  hu: 6.8,
  contrato: 10.5,
  rg: 11.5,
  nf: 9.0,
  os: 8.5,
  modelo: 15.5,
  descricao: 21.0,
  endereco: 11.5,
  quantidade: 6.8,
  reservado: 6.6,
  saldo: 5.2,
  status: 13.5,
  condicao: 9.5,
  data_fabricacao: 8.5,
  logomarca: 11.5,
  etiqueta: 11.0,
  patrimonio: 8.5,
  voltagem: 6.2,
  legenda: 9.0,
  cliente_nacional: 8.5,
  canal: 5.5,
  conectividade: 8.2,
  nf_retorno_num: 9.0,
  nf_armazenagem_num: 9.5,
};

const EQUIPMENT_MODES: ReportMode[] = [
  'COMPLETO',
  'SELECIONADOS',
  'FILTRADO',
  'POR_MARCA',
  'POR_CDD',
  'FISCAL_SUCATAS',
];

const OFICINA_REPORT_COLUMNS: Array<{ key: string; label: string }> = [
  { key: 'rg', label: 'RG' },
  { key: 'osOrcamento', label: 'OS Orçamento' },
  { key: 'osReprocesso', label: 'OS Reprocesso' },
  { key: 'cdd', label: 'CDD' },
  { key: 'marca', label: 'Logomarca' },
  { key: 'modelo', label: 'Modelo' },
  { key: 'referenciaAmbev', label: 'Etiqueta' },
  { key: 'stockStatus', label: 'Status Estoque' },
  { key: 'stockCondicao', label: 'Condição Estoque' },
  { key: 'situacaoAtual', label: 'Situação Oficina' },
  { key: 'statusOS', label: 'Status OS' },
  { key: 'parecerTecnico', label: 'Parecer Técnico' },
  { key: 'tecnicoResponsavel', label: 'Técnico Resp.' },
  { key: 'anexosCount', label: 'Qtd Fotos' },
  { key: 'temperaturaFinal', label: 'Temp. Final' },
  { key: 'dataAvaliacao', label: 'Data Avaliação' },
  { key: 'dataFinalizacao', label: 'Data Finalização' },
  { key: 'observacoes', label: 'Observações' },
];

const DEFAULT_OFICINA_REPORT_COLS = [
  'rg',
  'osOrcamento',
  'cdd',
  'marca',
  'modelo',
  'situacaoAtual',
  'parecerTecnico',
  'tecnicoResponsavel',
  'anexosCount',
  'dataAvaliacao',
];

function parseDateBrOrIso(val: string): number {
  const s = String(val || '').trim();
  if (!s) return 0;
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return new Date(`${br[3]}-${br[2]}-${br[1]}T00:00:00`).getTime() || 0;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return new Date(`${iso[1]}-${iso[2]}-${iso[3]}T00:00:00`).getTime() || 0;
  return 0;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  company,
  catalogs,
  preselectedRgs,
  stockColumnsConfig,
}) => {
  const [mode, setMode] = useState<ReportMode>(preselectedRgs.length > 0 ? 'SELECIONADOS' : 'COMPLETO');
  const [cdd, setCdd] = useState('TODOS');
  const [status, setStatus] = useState('TODOS');
  const [condicao, setCondicao] = useState('TODOS');
  const [logomarca, setLogomarca] = useState('TODOS');

  const [oficinaSituacao, setOficinaSituacao] = useState('TODOS');
  const [oficinaComOs, setOficinaComOs] = useState<'TODOS' | 'COM_OS' | 'SEM_OS'>('TODOS');
  const [oficinaComFotos, setOficinaComFotos] = useState<'TODOS' | 'COM_FOTOS' | 'SEM_FOTOS'>('TODOS');
  const [oficinaParecerSearch, setOficinaParecerSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedOficinaCols, setSelectedOficinaCols] = useState<string[]>(DEFAULT_OFICINA_REPORT_COLS);

  const [columnOrder, setColumnOrder] = useState<'CARGA' | 'PAINEL'>('CARGA');
  const [selectedCols, setSelectedCols] = useState<string[]>(LOGSMART_CARGA_COLUMNS);
  const [includeLetterhead, setIncludeLetterhead] = useState(false);

  const [inventories, setInventories] = useState<InventorySession[]>([]);
  const [selectedInvId, setSelectedInvId] = useState<number | ''>('');
  const [versions, setVersions] = useState<ImportVersion[]>([]);
  const [selectedVerId, setSelectedVerId] = useState<number | ''>('');

  const [rawEquipments, setRawEquipments] = useState<Equipment[] | null>(null);
  const [previewRows, setPreviewRows] = useState<Array<Record<string, string>>>([]);
  const [previewHeaders, setPreviewHeaders] = useState<Array<{ key: string; label: string }>>([]);
  const [previewPageSize, setPreviewPageSize] = useState<number>(200);
  const [previewPage, setPreviewPage] = useState<number>(1);
  const [loading, setLoading] = useState(false);

  const cddList = useMemo(() => catalogs.filter((c) => c.catalog_type === 'CDD'), [catalogs]);
  const statusList = useMemo(() => catalogs.filter((c) => c.catalog_type === 'STATUS'), [catalogs]);
  const condList = useMemo(() => catalogs.filter((c) => c.catalog_type === 'CONDICAO'), [catalogs]);
  const marcaList = useMemo(() => catalogs.filter((c) => c.catalog_type === 'MARCA'), [catalogs]);

  const orderedMasterColumns = useMemo(() => {
    const labelOverrides = stockColumnsConfig?.labels || {};
    const withLabels = MASTER_COLUMNS.map((c) => ({
      ...c,
      label: labelOverrides[c.key] || c.label,
    }));
    if (columnOrder === 'PAINEL') return withLabels;
    const rank = new Map(LOGSMART_CARGA_COLUMNS.map((k, idx) => [k, idx]));
    return [...withLabels].sort((a, b) => {
      const ra = rank.has(a.key) ? (rank.get(a.key) as number) : 999;
      const rb = rank.has(b.key) ? (rank.get(b.key) as number) : 999;
      return ra - rb;
    });
  }, [columnOrder, stockColumnsConfig]);

  useEffect(() => {
    apiFetch<{ inventories: InventorySession[] }>('/api/inventories').then((r) => {
      setInventories(r.inventories);
      if (r.inventories.length > 0) setSelectedInvId(r.inventories[0].id);
    });
    apiFetch<{ versions: ImportVersion[] }>('/api/imports').then((r) => {
      setVersions(r.versions);
      if (r.versions.length > 0) setSelectedVerId(r.versions[0].id);
    });
  }, []);

  // Dynamically sync preview columns if user toggles columns while a stock preview is open
  useEffect(() => {
    if (!rawEquipments || !EQUIPMENT_MODES.includes(mode)) return;
    const activeDefs = orderedMasterColumns.filter((c) => selectedCols.includes(c.key));
    const headers = activeDefs.map((c) => ({ key: c.key, label: c.label }));
    const rows = rawEquipments.map((eq) => {
      const r: Record<string, string> = {};
      for (const h of headers) {
        r[h.key] = getEquipmentCellValue(eq, h.key);
      }
      return r;
    });
    setPreviewHeaders(headers);
    setPreviewRows(rows);
  }, [rawEquipments, orderedMasterColumns, selectedCols, mode]);

  const buildDataset = async (): Promise<{
    headers: Array<{ key: string; label: string }>;
    rows: Array<Record<string, string>>;
    subtitle: string;
    equipments?: Equipment[];
  }> => {
    if (mode === 'SAIDAS') {
      const res = await apiFetch<{ exits: ExitRecord[] }>('/api/exits');
      const headers = [
        { key: 'exit_date', label: 'Data Saída' },
        { key: 'equipment_rg', label: 'RG' },
        { key: 'cdd', label: 'CDD' },
        { key: 'logomarca', label: 'Logomarca' },
        { key: 'modelo', label: 'Modelo' },
        { key: 'etiqueta', label: 'Etiqueta' },
        { key: 'responsible', label: 'Responsável' },
        { key: 'reason', label: 'Motivo' },
        { key: 'observations', label: 'Observações' },
      ];
      const rows = res.exits.map((e) => ({
        exit_date: e.exit_date,
        equipment_rg: e.equipment_rg,
        cdd: e.cdd,
        logomarca: e.logomarca,
        modelo: e.modelo,
        etiqueta: e.etiqueta,
        responsible: e.responsible,
        reason: e.reason,
        observations: e.observations,
      }));
      return { headers, rows, subtitle: 'Relatório de Histórico de Saídas' };
    }

    if (mode === 'DIVERGENCIAS' && selectedVerId) {
      const res = await apiFetch<{ diffs: ImportDiff[] }>(
        `/api/imports/${selectedVerId}/diffs?diffType=TODOS&resolution=TODOS`
      );
      const headers = [
        { key: 'rg', label: 'RG' },
        { key: 'diff_type', label: 'Tipo Divergência' },
        { key: 'resolution', label: 'Decisão' },
        { key: 'resolved_by', label: 'Conferido Por' },
        { key: 'resolved_at', label: 'Data Conferência' },
      ];
      const rows = res.diffs.map((d) => ({
        rg: d.rg,
        diff_type: d.diff_type,
        resolution: d.resolution,
        resolved_by: d.resolved_by || '—',
        resolved_at: d.resolved_at ? new Date(d.resolved_at).toLocaleString('pt-BR') : '—',
      }));
      return { headers, rows, subtitle: `Relatório de Divergências (Importação #${selectedVerId})` };
    }

    if (mode === 'INVENTARIO' && selectedInvId) {
      const res = await apiFetch<{
        inventory: InventorySession;
        foundEquipments: Array<Record<string, string>>;
        missingEquipments: Array<Record<string, string>>;
      }>(`/api/inventories/${selectedInvId}`);
      const headers = [
        { key: 'situacao', label: 'Situação Contagem' },
        { key: 'rg', label: 'RG' },
        { key: 'cdd', label: 'CDD' },
        { key: 'logomarca', label: 'Logomarca' },
        { key: 'modelo', label: 'Modelo' },
        { key: 'etiqueta', label: 'Etiqueta' },
        { key: 'status', label: 'Status' },
      ];
      const rows = [
        ...res.foundEquipments.map((f) => ({ situacao: 'ENCONTRADO', ...f })),
        ...res.missingEquipments.map((m) => ({ situacao: 'PENDENTE / AUSENTE', ...m })),
      ];
      return {
        headers,
        rows,
        subtitle: `Relatório de Inventário (${res.inventory.code} - ${res.inventory.title})`,
      };
    }

    if (mode === 'OFICINA_CUSTOM') {
      const [oficinaRes, eqRes] = await Promise.all([
        fetchServerSyncState(),
        apiFetch<{ items: Equipment[] }>('/api/equipments?all=1'),
      ]);

      const eqByRg = new Map<string, Equipment>();
      for (const eq of eqRes.items) {
        const key = String(eq.rg || '').trim().toUpperCase();
        if (key) eqByRg.set(key, eq);
      }

      const ordersList: ServiceOrder[] = oficinaRes?.orders || [];
      const openOrderRgSet = new Set(
        ordersList.filter((o) => !isOrderCompleted(o)).map((o) => String(o.rg || '').trim().toUpperCase())
      );

      type MergedOficinaRow = {
        rg: string;
        osOrcamento: string;
        osReprocesso: string;
        cdd: string;
        marca: string;
        modelo: string;
        referenciaAmbev: string;
        stockStatus: string;
        stockCondicao: string;
        situacaoAtual: string;
        statusOS: string;
        parecerTecnico: string;
        tecnicoResponsavel: string;
        anexosCount: number;
        temperaturaFinal: string;
        dataAvaliacao: string;
        dataFinalizacao: string;
        observacoes: string;
        completed: boolean;
      };

      const mergedRows: MergedOficinaRow[] = ordersList.map((o) => {
        const eq = eqByRg.get(String(o.rg || '').trim().toUpperCase());
        return {
          rg: o.rg || '',
          osOrcamento: o.osOrcamento || '',
          osReprocesso: o.osReprocesso || '',
          cdd: o.cdd || eq?.cdd || '',
          marca: o.marca || eq?.logomarca || '',
          modelo: o.modelo || eq?.modelo || '',
          referenciaAmbev: o.referenciaAmbev || eq?.etiqueta || '',
          stockStatus: eq?.status || '',
          stockCondicao: eq?.condicao || o.stockCondicao || '',
          situacaoAtual: o.situacaoAtual || 'EM ABERTO',
          statusOS: o.statusOS || '',
          parecerTecnico: o.parecerTecnico || '',
          tecnicoResponsavel: o.tecnicoResponsavel || '',
          anexosCount: (o.anexos || []).length,
          temperaturaFinal: o.temperaturaFinal || '',
          dataAvaliacao: o.dataAvaliacao || '',
          dataFinalizacao: o.dataFinalizacao || '',
          observacoes: o.observacoes || '',
          completed: isOrderCompleted(o),
        };
      });

      // Inclui equipamentos em manutenção no Estoque ainda sem ordem aberta na Oficina
      for (const eq of oficinaRes?.stockMaintenanceEquipments || []) {
        const key = String(eq.rg || '').trim().toUpperCase();
        if (!key || openOrderRgSet.has(key)) continue;
        mergedRows.push({
          rg: eq.rg || '',
          osOrcamento: eq.os || '',
          osReprocesso: '',
          cdd: eq.cdd || '',
          marca: eq.logomarca || '',
          modelo: eq.modelo || '',
          referenciaAmbev: eq.etiqueta || '',
          stockStatus: eq.status || '',
          stockCondicao: eq.condicao || 'Em manutenção',
          situacaoAtual: 'EM MANUTENÇÃO (SEM OS)',
          statusOS: 'SEM OS',
          parecerTecnico: eq.tag_comment || 'AGUARDANDO AVALIAÇÃO',
          tecnicoResponsavel: '',
          anexosCount: 0,
          temperaturaFinal: '',
          dataAvaliacao: eq.data_estoque || '',
          dataFinalizacao: '',
          observacoes: eq.tag_comment || '',
          completed: false,
        });
      }

      const fromTs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : 0;
      const toTs = dateTo ? new Date(`${dateTo}T23:59:59`).getTime() : 0;
      const parecerNeedle = oficinaParecerSearch.trim().toLowerCase();

      const filtered = mergedRows.filter((r) => {
        if (cdd !== 'TODOS' && r.cdd.toUpperCase() !== cdd.toUpperCase()) return false;
        if (logomarca !== 'TODOS' && r.marca.toUpperCase() !== logomarca.toUpperCase()) return false;
        if (status !== 'TODOS' && r.stockStatus.toUpperCase() !== status.toUpperCase()) return false;
        if (condicao !== 'TODOS' && r.stockCondicao.toUpperCase() !== condicao.toUpperCase()) return false;

        if (oficinaSituacao === 'ABERTAS' && r.completed) return false;
        else if (oficinaSituacao === 'CONCLUIDAS' && !r.completed) return false;
        else if (
          oficinaSituacao !== 'TODOS' &&
          oficinaSituacao !== 'ABERTAS' &&
          oficinaSituacao !== 'CONCLUIDAS' &&
          r.situacaoAtual.toUpperCase() !== oficinaSituacao.toUpperCase()
        ) {
          return false;
        }

        const hasOs = Boolean(r.osOrcamento.trim() || r.osReprocesso.trim());
        if (oficinaComOs === 'COM_OS' && !hasOs) return false;
        if (oficinaComOs === 'SEM_OS' && hasOs) return false;

        if (oficinaComFotos === 'COM_FOTOS' && r.anexosCount === 0) return false;
        if (oficinaComFotos === 'SEM_FOTOS' && r.anexosCount > 0) return false;

        if (
          parecerNeedle &&
          !r.parecerTecnico.toLowerCase().includes(parecerNeedle) &&
          !r.observacoes.toLowerCase().includes(parecerNeedle) &&
          !r.tecnicoResponsavel.toLowerCase().includes(parecerNeedle)
        ) {
          return false;
        }

        if (fromTs || toTs) {
          const ts = parseDateBrOrIso(r.dataAvaliacao);
          if (fromTs && (!ts || ts < fromTs)) return false;
          if (toTs && (!ts || ts > toTs)) return false;
        }
        return true;
      });

      const activeCols = OFICINA_REPORT_COLUMNS.filter((c) => selectedOficinaCols.includes(c.key));
      const headers = activeCols.length > 0 ? activeCols : [{ key: 'rg', label: 'RG' }];
      const rows = filtered.map((item) => {
        const out: Record<string, string> = {};
        for (const h of headers) {
          const val = (item as Record<string, unknown>)[h.key];
          out[h.key] = val !== undefined && val !== null ? String(val) : '';
        }
        return out;
      });

      return {
        headers,
        rows,
        subtitle: `Oficina & Estoque Personalizável · Situação: ${oficinaSituacao} · CDD: ${cdd} · Registros: ${rows.length}`,
      };
    }

    const params = new URLSearchParams({ all: '1' });
    if (mode === 'FILTRADO' || mode === 'POR_CDD') {
      if (cdd !== 'TODOS') params.set('cdd', cdd);
    }
    if (mode === 'FILTRADO') {
      if (status !== 'TODOS') params.set('status', status);
      if (condicao !== 'TODOS') params.set('condicao', condicao);
    }
    if (mode === 'FILTRADO' || mode === 'POR_MARCA') {
      if (logomarca !== 'TODOS') params.set('logomarca', logomarca);
    }
    if (mode === 'FISCAL_SUCATAS') {
      params.set('scrapOnly', '1');
    }

    const res = await apiFetch<{ items: Equipment[] }>(`/api/equipments?${params.toString()}`);
    let list = res.items;
    if (mode === 'SELECIONADOS' && preselectedRgs.length > 0) {
      const set = new Set(preselectedRgs);
      list = list.filter((i) => set.has(i.rg));
    }

    const activeDefs = orderedMasterColumns.filter((c) => selectedCols.includes(c.key));
    const headers = activeDefs.map((c) => ({ key: c.key, label: c.label }));
    const rows = list.map((eq) => {
      const r: Record<string, string> = {};
      for (const h of headers) {
        r[h.key] = getEquipmentCellValue(eq, h.key);
      }
      return r;
    });

    const subtitle = `Tipo: ${mode} · CDD: ${cdd} · Status: ${status} · Marca: ${logomarca} · Registros: ${rows.length}`;
    return { headers, rows, subtitle, equipments: list };
  };

  const handlePreview = async () => {
    setLoading(true);
    try {
      const ds = await buildDataset();
      setRawEquipments(ds.equipments ?? null);
      setPreviewHeaders(ds.headers);
      setPreviewRows(ds.rows);
      setPreviewPage(1);
    } finally {
      setLoading(false);
    }
  };

  const handleExportExcel = async () => {
    setLoading(true);
    try {
      const ds = await buildDataset();
      const sheetData = ds.rows.map((r) => {
        const obj: Record<string, string> = {};
        for (const h of ds.headers) obj[h.label] = r[h.key] ?? '';
        return obj;
      });
      const ws = XLSX.utils.json_to_sheet(sheetData);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'TEC_Relatorio');
      XLSX.writeFile(wb, `TEC_Relatorio_${mode}_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } finally {
      setLoading(false);
    }
  };

  const handleExportCsv = async () => {
    setLoading(true);
    try {
      const ds = await buildDataset();
      const esc = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = [
        ds.headers.map((h) => esc(h.label)).join(';'),
        ...ds.rows.map((r) => ds.headers.map((h) => esc(r[h.key] ?? '')).join(';')),
      ];
      const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `TEC_Relatorio_${mode}_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setLoading(false);
    }
  };

  const handleExportPdf = async () => {
    setLoading(true);
    try {
      const ds = await buildDataset();
      const colCount = ds.headers.length;
      const useLandscape = !includeLetterhead || colCount > 5;
      const doc = new jsPDF({
        orientation: useLandscape ? 'landscape' : 'portrait',
        unit: 'mm',
        format: 'a4',
      });

      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const nowStr = new Date().toLocaleString('pt-BR');

      let startY = 6;
      const marginX = includeLetterhead ? 10 : 4;
      const printableW = pageWidth - marginX * 2;

      if (includeLetterhead) {
        if (company.logoDataUrl) {
          try {
            doc.addImage(company.logoDataUrl, 'PNG', 10, 8, 16, 16);
          } catch {
            // ignore invalid image
          }
        }
        const textLeft = company.logoDataUrl ? 30 : 10;
        doc.setFontSize(13);
        doc.setFont('helvetica', 'bold');
        doc.text(company.name || 'ESTOQUE TEC. MOVIMENTAÇÃO', textLeft, 13);

        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'normal');
        const cleanAddress =
          company.address && company.address.trim() !== 'Brasília / Gama - DF' ? company.address.trim() : '';
        const companyLine = [
          company.cnpj ? `CNPJ: ${company.cnpj}` : '',
          cleanAddress,
          company.phone ? `Tel: ${company.phone}` : '',
        ]
          .filter(Boolean)
          .join(' · ');
        if (companyLine) doc.text(companyLine, textLeft, 18);

        doc.text(`ESTOQUE TEC. MOVIMENTAÇÃO · Emitido em ${nowStr}`, textLeft, companyLine ? 23 : 19);
        doc.text(ds.subtitle, 10, 29);
        startY = 33;
      }

      // Compute clean spreadsheet sizing so ALL selected columns fit cleanly like Planilha de Carga
      let fontSize = 7.8;
      let cellPadding: number | { top: number; right: number; bottom: number; left: number } = 1.4;
      if (colCount > 16) {
        fontSize = 3.85;
        cellPadding = { top: 0.55, right: 0.35, bottom: 0.55, left: 0.35 };
      } else if (colCount > 11) {
        fontSize = 5.0;
        cellPadding = { top: 0.85, right: 0.6, bottom: 0.85, left: 0.6 };
      } else if (colCount > 7) {
        fontSize = 6.5;
        cellPadding = { top: 1.1, right: 0.9, bottom: 1.1, left: 0.9 };
      }

      const columnStyles: Record<number, { cellWidth: number }> = {};
      if (colCount >= 8) {
        const weights = ds.headers.map((h) => PDF_COLUMN_WEIGHTS[h.key] ?? 9.0);
        const totalWeight = weights.reduce((sum, w) => sum + w, 0) || 1;
        weights.forEach((w, idx) => {
          columnStyles[idx] = { cellWidth: (w / totalWeight) * printableW };
        });
      }

      autoTable(doc, {
        startY,
        margin: { left: marginX, right: marginX, top: 6, bottom: 7 },
        tableWidth: printableW,
        head: [ds.headers.map((h) => h.label)],
        body: ds.rows.map((r) => ds.headers.map((h) => r[h.key] ?? '')),
        styles: {
          font: 'helvetica',
          fontSize,
          cellPadding,
          textColor: [15, 23, 42],
          lineWidth: 0.08,
          lineColor: [226, 232, 240],
          valign: 'middle',
          overflow: 'linebreak',
        },
        headStyles: includeLetterhead
          ? {
              fillColor: [30, 64, 175],
              textColor: 255,
              fontStyle: 'bold',
            }
          : {
              fillColor: [248, 250, 252],
              textColor: [15, 23, 42],
              fontStyle: 'bold',
              lineWidth: 0.12,
              lineColor: [148, 163, 184],
            },
        alternateRowStyles: includeLetterhead ? { fillColor: [248, 250, 252] } : undefined,
        columnStyles,
        didDrawPage: (data) => {
          doc.setFontSize(6.5);
          doc.setTextColor(100, 116, 139);
          doc.text(
            `Página ${data.pageNumber}`,
            pageWidth - marginX - 14,
            pageHeight - 3
          );
        },
      });

      const prefix = includeLetterhead ? 'TEC_Relatorio_Timbrado' : 'TEC_Planilha_Carga';
      doc.save(`${prefix}_${mode}_${new Date().toISOString().slice(0, 10)}.pdf`);
    } finally {
      setLoading(false);
    }
  };

  // Pagination calculations for table preview
  const effectivePageSize = previewPageSize === 0 ? Math.max(1, previewRows.length) : previewPageSize;
  const totalPreviewPages = Math.max(1, Math.ceil(previewRows.length / effectivePageSize));
  const safePreviewPage = Math.min(previewPage, totalPreviewPages);
  const startIndex = previewRows.length === 0 ? 0 : (safePreviewPage - 1) * effectivePageSize;
  const endIndex = previewPageSize === 0 ? previewRows.length : Math.min(previewRows.length, startIndex + effectivePageSize);
  const visiblePreviewRows =
    previewPageSize === 0 ? previewRows : previewRows.slice(startIndex, endIndex);

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div>
          <h2 className="font-display font-semibold text-base flex items-center gap-2">
            <FileText className="w-5 h-5 text-blue-600" />
            Relatórios e Exportações (PDF Planilha de Carga, Excel .xlsx e CSV)
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Visualize todos os registros (paginados de 200 em 200 ou todos na tela), escolha exatamente quais colunas incluir e exporte o PDF limpo no padrão da Planilha de Carga do Log Smart.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block font-medium mb-1">Tipo de Relatório</label>
            <select
              value={mode}
              onChange={(e) => {
                setMode(e.target.value as ReportMode);
                setRawEquipments(null);
                setPreviewRows([]);
              }}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="COMPLETO">1. Estoque Completo</option>
              <option value="SELECIONADOS">2. Selecionados no Painel ({preselectedRgs.length})</option>
              <option value="FILTRADO">3. Estoque Filtrado</option>
              <option value="POR_MARCA">4. Por Marca (Logomarca)</option>
              <option value="POR_CDD">5. Por CDD</option>
              <option value="INVENTARIO">6. Inventário</option>
              <option value="DIVERGENCIAS">7. Divergências de Importação</option>
              <option value="SAIDAS">8. Histórico de Saídas</option>
              <option value="FISCAL_SUCATAS">9. Controle Fiscal &amp; Sucatas</option>
              <option value="OFICINA_CUSTOM">10. Oficina &amp; Estoque Personalizável</option>
            </select>
          </div>

          {(mode === 'FILTRADO' || mode === 'POR_CDD' || mode === 'OFICINA_CUSTOM') && (
            <div>
              <label className="block font-medium mb-1">CDD</label>
              <select
                value={cdd}
                onChange={(e) => setCdd(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="TODOS">Todos</option>
                {cddList.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {(mode === 'FILTRADO' || mode === 'OFICINA_CUSTOM') && (
            <>
              <div>
                <label className="block font-medium mb-1">Status no Estoque</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="TODOS">Todos</option>
                  {statusList.map((s) => (
                    <option key={s.id} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Condição no Estoque</label>
                <select
                  value={condicao}
                  onChange={(e) => setCondicao(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="TODOS">Todas</option>
                  {condList.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {(mode === 'FILTRADO' || mode === 'POR_MARCA' || mode === 'OFICINA_CUSTOM') && (
            <div>
              <label className="block font-medium mb-1">Logomarca</label>
              <select
                value={logomarca}
                onChange={(e) => setLogomarca(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="TODOS">Todas</option>
                {marcaList.map((m) => (
                  <option key={m.id} value={m.name}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {mode === 'OFICINA_CUSTOM' && (
            <>
              <div>
                <label className="block font-medium mb-1">Situação na Oficina</label>
                <select
                  value={oficinaSituacao}
                  onChange={(e) => setOficinaSituacao(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="TODOS">Todas (Abertas + Concluídas)</option>
                  <option value="ABERTAS">Somente Em Aberto</option>
                  <option value="CONCLUIDAS">Somente Concluídas</option>
                  <option value="EM MANUTENÇÃO (SEM OS)">Estoque em Manut. sem OS</option>
                  <option value="AGUARDANDO PEÇA">Aguardando Peça</option>
                  <option value="EM ANDAMENTO">Em Andamento</option>
                  <option value="PRONTO PARA RETIRADA">Pronto para Retirada</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Vínculo de OS</label>
                <select
                  value={oficinaComOs}
                  onChange={(e) => setOficinaComOs(e.target.value as 'TODOS' | 'COM_OS' | 'SEM_OS')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="TODOS">Com OS e Sem OS</option>
                  <option value="COM_OS">Somente Com Nº de OS</option>
                  <option value="SEM_OS">Somente Sem Nº de OS</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Anexos / Fotos</label>
                <select
                  value={oficinaComFotos}
                  onChange={(e) =>
                    setOficinaComFotos(e.target.value as 'TODOS' | 'COM_FOTOS' | 'SEM_FOTOS')
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="TODOS">Todos</option>
                  <option value="COM_FOTOS">Somente Com Fotos</option>
                  <option value="SEM_FOTOS">Somente Sem Fotos</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Parecer / Técnico / Obs.</label>
                <input
                  type="text"
                  value={oficinaParecerSearch}
                  onChange={(e) => setOficinaParecerSearch(e.target.value)}
                  placeholder="Filtrar texto do parecer..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Data Inicial</label>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Data Final</label>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
            </>
          )}

          {mode === 'INVENTARIO' && (
            <div>
              <label className="block font-medium mb-1">Sessão de Inventário</label>
              <select
                value={selectedInvId}
                onChange={(e) => setSelectedInvId(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {inventories.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.code} · {i.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          {mode === 'DIVERGENCIAS' && (
            <div>
              <label className="block font-medium mb-1">Versão de Importação</label>
              <select
                value={selectedVerId}
                onChange={(e) => setSelectedVerId(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    v{v.version_number} · {v.filename}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Column Picker */}
        {EQUIPMENT_MODES.includes(mode) && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Colunas incluídas na visualização e exportação ({selectedCols.length}):
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setColumnOrder('CARGA');
                    setSelectedCols(LOGSMART_CARGA_COLUMNS);
                  }}
                  className="text-blue-600 hover:underline font-medium"
                >
                  Padrão Planilha de Carga (25)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setColumnOrder('PAINEL');
                    setSelectedCols(DEFAULT_VISIBLE_COLUMNS);
                  }}
                  className="text-blue-600 hover:underline"
                >
                  Principais do Painel (8)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setColumnOrder('CARGA');
                    setSelectedCols(MASTER_COLUMNS.map((c) => c.key));
                  }}
                  className="text-blue-600 hover:underline"
                >
                  Todas (28 colunas)
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedCols(['rg'])}
                  className="text-slate-500 hover:underline"
                >
                  Limpar (Só RG)
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {orderedMasterColumns.map((col) => {
                const active = selectedCols.includes(col.key);
                return (
                  <button
                    key={col.key}
                    type="button"
                    onClick={() =>
                      setSelectedCols((prev) =>
                        prev.includes(col.key)
                          ? prev.length > 1
                            ? prev.filter((x) => x !== col.key)
                            : prev
                          : [...prev, col.key]
                      )
                    }
                    className={`px-2 py-1 text-[11px] rounded border transition-colors ${
                      active
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-medium'
                        : 'border-slate-200 dark:border-slate-800 text-slate-500'
                    }`}
                  >
                    {col.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Column Picker for OFICINA_CUSTOM */}
        {mode === 'OFICINA_CUSTOM' && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Colunas do Relatório Personalizável da Oficina ({selectedOficinaCols.length}):
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setSelectedOficinaCols(DEFAULT_OFICINA_REPORT_COLS)}
                  className="text-blue-600 hover:underline font-medium"
                >
                  Padrão Oficina (10)
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedOficinaCols(OFICINA_REPORT_COLUMNS.map((c) => c.key))}
                  className="text-blue-600 hover:underline"
                >
                  Todas ({OFICINA_REPORT_COLUMNS.length})
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {OFICINA_REPORT_COLUMNS.map((col) => {
                const active = selectedOficinaCols.includes(col.key);
                return (
                  <button
                    key={col.key}
                    type="button"
                    onClick={() =>
                      setSelectedOficinaCols((prev) =>
                        prev.includes(col.key)
                          ? prev.length > 1
                            ? prev.filter((x) => x !== col.key)
                            : prev
                          : [...prev, col.key]
                      )
                    }
                    className={`px-2 py-1 text-[11px] rounded border transition-colors ${
                      active
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-medium'
                        : 'border-slate-200 dark:border-slate-800 text-slate-500'
                    }`}
                  >
                    {col.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={handlePreview}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Eye className="w-4 h-4" />
              Visualizar na Tela
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Baixar Excel (.xlsx)
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Table className="w-4 h-4" />
              Baixar CSV
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white rounded-lg"
              style={{ backgroundColor: 'var(--tec-button-bg)' }}
            >
              <Download className="w-4 h-4" />
              {includeLetterhead ? 'Gerar PDF Timbrado' : 'Gerar PDF (Planilha de Carga)'}
            </button>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeLetterhead}
              onChange={(e) => setIncludeLetterhead(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-700"
            />
            Incluir cabeçalho timbrado da empresa
          </label>
        </div>
      </div>

      {previewRows.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {/* Preview Header & Pagination Bar */}
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold">
                Pré-visualização em Planilha ({previewRows.length} registros)
              </span>
              <span className="text-slate-500 tabular-nums">
                {previewPageSize === 0
                  ? `Exibindo todos os ${previewRows.length} registros`
                  : `Exibindo ${startIndex + 1} a ${endIndex} de ${previewRows.length}`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden">
                {[
                  { size: 200, label: '200 / pág' },
                  { size: 500, label: '500 / pág' },
                  { size: 0, label: `Ver Todos (${previewRows.length})` },
                ].map((opt) => (
                  <button
                    key={opt.size}
                    type="button"
                    onClick={() => {
                      setPreviewPageSize(opt.size);
                      setPreviewPage(1);
                    }}
                    className={`px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      previewPageSize === opt.size
                        ? 'bg-blue-600 text-white'
                        : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {previewPageSize > 0 && totalPreviewPages > 1 && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={safePreviewPage <= 1}
                    onClick={() => setPreviewPage(1)}
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                    title="Primeira página"
                  >
                    <ChevronsLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={safePreviewPage <= 1}
                    onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                    title="Página anterior"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-2 font-mono text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                    {safePreviewPage} / {totalPreviewPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePreviewPage >= totalPreviewPages}
                    onClick={() => setPreviewPage((p) => Math.min(totalPreviewPages, p + 1))}
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                    title="Próxima página"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={safePreviewPage >= totalPreviewPages}
                    onClick={() => setPreviewPage(totalPreviewPages)}
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                    title="Última página"
                  >
                    <ChevronsRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="overflow-x-auto max-h-[540px]">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800 z-10">
                <tr className="border-b border-slate-200 dark:border-slate-700">
                  <th className="px-2.5 py-2 font-semibold whitespace-nowrap text-slate-400 w-10">#</th>
                  {previewHeaders.map((h) => (
                    <th key={h.key} className="px-3 py-2 font-semibold whitespace-nowrap">
                      {h.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {visiblePreviewRows.map((row, idx) => (
                  <tr key={startIndex + idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-2.5 py-1.5 whitespace-nowrap font-mono text-[11px] text-slate-400 tabular-nums">
                      {startIndex + idx + 1}
                    </td>
                    {previewHeaders.map((h) => (
                      <td key={h.key} className="px-3 py-1.5 whitespace-nowrap">
                        {row[h.key] || '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
