import React, { useCallback, useEffect, useMemo, useState } from 'react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Barcode,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Cog,
  Edit3,
  Eye,
  Plus,
  Printer,
  QrCode,
  Receipt,
  RotateCcw,
  Search,
  Square,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  type ColumnDef,
  DEFAULT_VISIBLE_COLUMNS,
  getEquipmentCellValue,
  isBlockedEquipment,
  MASTER_COLUMNS,
} from '../lib/columns';
import {
  EQUIPMENT_TAG_OPTIONS,
  type AuthUser,
  type CatalogItem,
  type ColumnPreferences,
  type CompanySettings,
  type Equipment,
  type EquipmentTagType,
  type StockColumnsAdminConfig,
} from '../types';
import type { ServiceOrder } from '../oficina/types';
import { getWorkshopOrderRgs, normalizeOrderRgForLookup } from '../oficina/utils/orderIntegration';
import { loadOrdersWithMigration, normalizeOrderRecord } from '../oficina/utils/storageMigration';
import { BarcodeLabelModal } from './BarcodeLabelModal';
import { BatchFiscalModal } from './BatchFiscalModal';
import { ColumnConfiguratorModal } from './ColumnConfiguratorModal';

interface StockDashboardProps {
  user: AuthUser;
  company: CompanySettings;
  catalogs: CatalogItem[];
  syncTrigger: number;
  stockColumnsConfig?: StockColumnsAdminConfig;
  onRefreshSettings?: () => void;
  onOpenEquipment: (rg: string) => void;
  onQuickExportSelected: (selectedRgs: string[]) => void;
}

interface EquipmentsResponse {
  items: Equipment[];
  workshopScanError?: string;
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  summary: {
    totalActive: number;
    statusCounts: Array<{ status: string; count: number }>;
    cddCounts: Array<{ cdd: string; count: number }>;
  };
}

export const StockDashboard: React.FC<StockDashboardProps> = ({
  user,
  company,
  catalogs,
  syncTrigger,
  stockColumnsConfig,
  onRefreshSettings,
  onOpenEquipment,
  onQuickExportSelected,
}) => {
  const [data, setData] = useState<EquipmentsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [workshopOrderRgs, setWorkshopOrderRgs] = useState<Set<string>>(new Set());
  const [workshopOrdersError, setWorkshopOrdersError] = useState('');
  const [workshopOrdersRevision, setWorkshopOrdersRevision] = useState(0);
  const [printMenuOpen, setPrintMenuOpen] = useState(false);
  const [printingPdf, setPrintingPdf] = useState(false);

  // Filters & query
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [cdd, setCdd] = useState('TODOS');
  const [status, setStatus] = useState('TODOS');
  const [condicao, setCondicao] = useState('TODOS');
  const [logomarca, setLogomarca] = useState('TODOS');
  const [tagFilter, setTagFilter] = useState('TODOS');
  const [sort, setSort] = useState('rg');
  const [dir, setDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  // Selection
  const [selectedRgs, setSelectedRgs] = useState<string[]>([]);

  // Columns preferences
  const [colPrefs, setColPrefs] = useState<ColumnPreferences>({
    visibleColumns: DEFAULT_VISIBLE_COLUMNS,
    columnOrder: MASTER_COLUMNS.map((c) => c.key),
    presets: [],
  });
  const [colModalOpen, setColModalOpen] = useState(false);
  const [dragCol, setDragCol] = useState<string | null>(null);

  // Batch, Mark, Delete & Create Modals
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchUpdates, setBatchUpdates] = useState({ status: '', condicao: '', cdd: '', observation: '' });
  const [markModalRgs, setMarkModalRgs] = useState<string[] | null>(null);
  const [markTagType, setMarkTagType] = useState<EquipmentTagType>('SAIDA_CONTINGENCIA');
  const [markComment, setMarkComment] = useState('');
  const [markHighlight, setMarkHighlight] = useState(true);
  const [markSaving, setMarkSaving] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deletingBatch, setDeletingBatch] = useState(false);
  const [batchFiscalOpen, setBatchFiscalOpen] = useState(false);
  const [batchFeedback, setBatchFeedback] = useState('');
  const [labelModalItems, setLabelModalItems] = useState<Equipment[]>([]);
  const [labelInitialMode, setLabelInitialMode] = useState<'BARCODE' | 'QR'>('BARCODE');
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [newEquip, setNewEquip] = useState({
    rg: '',
    cdd: 'CDD GAMA',
    logomarca: 'STELLA ARTOIS',
    modelo: '',
    etiqueta: '',
    status: 'Disponível',
    condicao: 'Em manutenção',
    descricao: '',
    voltagem: '220',
  });

  const isAdmin = user.role === 'ADMINISTRADOR';
  const canCreate = isAdmin || user.permissions.includes('create_stock');
  const canEdit = isAdmin || user.permissions.includes('edit_stock');
  const canBatch = isAdmin || user.permissions.includes('batch_edit');
  const canFiscal = isAdmin || user.permissions.includes('manage_fiscal');
  const canDelete = isAdmin || user.permissions.includes('delete_stock');
  const canExport = isAdmin || user.permissions.includes('export_reports');
  const canPrint = isAdmin || user.permissions.includes('print_reports');

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQ(q);
      setPage(1);
    }, 250);
    return () => window.clearTimeout(t);
  }, [q]);

  const loadPreferences = useCallback(async () => {
    try {
      const prefs = await apiFetch<ColumnPreferences>('/api/preferences/columns');
      setColPrefs(prefs);
    } catch {
      // use defaults
    }
  }, []);

  useEffect(() => {
    loadPreferences();
  }, [loadPreferences]);

  const loadEquipments = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        q: debouncedQ,
        cdd,
        status,
        condicao,
        logomarca,
        tagFilter,
        sort,
        dir,
        page: String(page),
        pageSize: String(pageSize),
      });
      const resp = await apiFetch<EquipmentsResponse>(`/api/equipments?${params.toString()}`);
      setData(resp);
      if (resp.workshopScanError) {
        setWorkshopOrdersError(resp.workshopScanError);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao carregar estoque.');
    } finally {
      setLoading(false);
    }
  }, [debouncedQ, cdd, status, condicao, logomarca, tagFilter, sort, dir, page, pageSize]);

  useEffect(() => {
    loadEquipments();
  }, [loadEquipments, syncTrigger]);

  useEffect(() => {
    const handleOrdersStorageChange = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith('c_oficina_orders_')) {
        setWorkshopOrdersRevision((revision) => revision + 1);
      }
    };
    window.addEventListener('storage', handleOrdersStorageChange);
    return () => window.removeEventListener('storage', handleOrdersStorageChange);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const localRgs = getWorkshopOrderRgs(loadOrdersWithMigration([]));
    setWorkshopOrderRgs(localRgs);
    setWorkshopOrdersError('');
    apiFetch<{ orders: ServiceOrder[] }>('/api/oficina/state')
      .then((state) => {
        if (!Array.isArray(state.orders)) {
          throw new Error('Resposta da Oficina inválida.');
        }
        if (cancelled) return;
        const normalizedOrders = state.orders.map((order, index) =>
          normalizeOrderRecord(order, index)
        );
        const serverRgs = getWorkshopOrderRgs(normalizedOrders);
        setWorkshopOrderRgs(new Set([...localRgs, ...serverRgs]));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setWorkshopOrdersError(
          err instanceof Error
            ? `Não foi possível verificar OS abertas na Oficina: ${err.message}`
            : 'Não foi possível verificar OS abertas na Oficina.'
        );
      });
    return () => {
      cancelled = true;
    };
  }, [syncTrigger, workshopOrdersRevision]);

  const dedupeCatalog = useCallback((items: CatalogItem[]) => {
    const seen = new Set<string>();
    return items.filter((item) => {
      const key = item.name.trim().toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, []);

  const statusCatalog = useMemo(
    () => dedupeCatalog(catalogs.filter((c) => c.catalog_type === 'STATUS')),
    [catalogs, dedupeCatalog]
  );
  const condicaoCatalog = useMemo(
    () => dedupeCatalog(catalogs.filter((c) => c.catalog_type === 'CONDICAO')),
    [catalogs, dedupeCatalog]
  );
  const cddCatalog = useMemo(
    () => dedupeCatalog(catalogs.filter((c) => c.catalog_type === 'CDD')),
    [catalogs, dedupeCatalog]
  );
  const marcaCatalog = useMemo(
    () => dedupeCatalog(catalogs.filter((c) => c.catalog_type === 'MARCA')),
    [catalogs, dedupeCatalog]
  );
  const customFieldCatalogs = useMemo(
    () => catalogs.filter((c) => c.catalog_type === 'CAMPO_PERSONALIZADO'),
    [catalogs]
  );
  const mergedTagOptions = useMemo(() => {
    const dynamicTags = catalogs.filter((c) => c.catalog_type === 'MARCACAO_ESTOQUE');
    const seen = new Set(EQUIPMENT_TAG_OPTIONS.map((t) => t.value.toLowerCase()));
    const list = EQUIPMENT_TAG_OPTIONS.map((t) => ({ ...t }));
    for (const d of dynamicTags) {
      if (!seen.has(d.name.toLowerCase())) {
        seen.add(d.name.toLowerCase());
        list.push({
          value: d.name,
          label: d.name,
          rowClass: 'bg-cyan-50/80 dark:bg-cyan-950/30 hover:bg-cyan-100/70 dark:hover:bg-cyan-950/45 border-l-4 border-l-cyan-500',
          badgeClass: 'bg-cyan-100 text-cyan-900 border-cyan-300 dark:bg-cyan-950/60 dark:text-cyan-200 dark:border-cyan-700',
        });
      }
    }
    return list;
  }, [catalogs]);

  const statusColorMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of statusCatalog) map.set(s.name, s.color);
    return map;
  }, [statusCatalog]);

  const orderedVisibleColumns = useMemo(() => {
    const labelOverrides = stockColumnsConfig?.labels || {};
    const allDefs: ColumnDef[] = [
      ...MASTER_COLUMNS.map((c) => ({ ...c, label: labelOverrides[c.key] || c.label })),
      ...customFieldCatalogs.map((c) => {
        const key = `custom:${c.name}`;
        return {
          key,
          label: labelOverrides[key] || c.name,
          defaultVisible: false,
          sortable: false,
        };
      }),
    ];
    const isDefaultVis =
      colPrefs.presets.length === 0 &&
      colPrefs.visibleColumns.length === DEFAULT_VISIBLE_COLUMNS.length &&
      DEFAULT_VISIBLE_COLUMNS.every((k, idx) => colPrefs.visibleColumns[idx] === k);
    const effectiveVis =
      isDefaultVis && Array.isArray(stockColumnsConfig?.defaultVisible) && stockColumnsConfig!.defaultVisible!.length > 0
        ? stockColumnsConfig!.defaultVisible!
        : colPrefs.visibleColumns;
    const effectiveOrder =
      isDefaultVis && Array.isArray(stockColumnsConfig?.defaultOrder) && stockColumnsConfig!.defaultOrder!.length > 0
        ? stockColumnsConfig!.defaultOrder!
        : colPrefs.columnOrder;

    const visSet = new Set(effectiveVis);
    const ordered = effectiveOrder.filter((k) => visSet.has(k));
    for (const k of effectiveVis) {
      if (!ordered.includes(k)) ordered.push(k);
    }
    return ordered
      .map((k) => allDefs.find((d) => d.key === k))
      .filter((d): d is ColumnDef => Boolean(d));
  }, [colPrefs, customFieldCatalogs, stockColumnsConfig]);

  const saveColumnPreferences = async (next: ColumnPreferences) => {
    setColPrefs(next);
    await apiFetch('/api/preferences/columns', {
      method: 'PUT',
      body: JSON.stringify(next),
    });
  };

  const saveAdminColumnsConfig = async (cfg: StockColumnsAdminConfig) => {
    await apiFetch('/api/settings/stock_columns_config', {
      method: 'PUT',
      body: JSON.stringify(cfg),
    });
    onRefreshSettings?.();
  };

  const handleHeaderDrop = async (targetKey: string) => {
    if (!dragCol || dragCol === targetKey) return;
    const vis = orderedVisibleColumns.map((c) => c.key);
    const fromIdx = vis.indexOf(dragCol);
    const toIdx = vis.indexOf(targetKey);
    if (fromIdx < 0 || toIdx < 0) return;

    const nextVis = [...vis];
    const [moved] = nextVis.splice(fromIdx, 1);
    nextVis.splice(toIdx, 0, moved);

    const remainingOrder = colPrefs.columnOrder.filter((k) => !nextVis.includes(k));
    await saveColumnPreferences({
      ...colPrefs,
      visibleColumns: nextVis,
      columnOrder: [...nextVis, ...remainingOrder],
    });
    setDragCol(null);
  };

  const handleSort = (colKey: string) => {
    if (sort === colKey) {
      setDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSort(colKey);
      setDir('asc');
    }
    setPage(1);
  };

  const toggleSelectAllOnPage = () => {
    const pageRgs = (data?.items || []).map((i) => i.rg);
    const allSelected = pageRgs.length > 0 && pageRgs.every((rg) => selectedRgs.includes(rg));
    if (allSelected) {
      setSelectedRgs((prev) => prev.filter((rg) => !pageRgs.includes(rg)));
    } else {
      setSelectedRgs((prev) => Array.from(new Set([...prev, ...pageRgs])));
    }
  };

  const toggleSelectRow = (rg: string) => {
    setSelectedRgs((prev) => (prev.includes(rg) ? prev.filter((x) => x !== rg) : [...prev, rg]));
  };

  const handleBatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/equipments/batch-update', {
      method: 'POST',
      body: JSON.stringify({
        rgs: selectedRgs,
        updates: {
          status: batchUpdates.status,
          condicao: batchUpdates.condicao,
          cdd: batchUpdates.cdd,
        },
        observation: batchUpdates.observation,
      }),
    });
    setBatchModalOpen(false);
    setBatchUpdates({ status: '', condicao: '', cdd: '', observation: '' });
    setSelectedRgs([]);
    await loadEquipments();
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/equipments', {
      method: 'POST',
      body: JSON.stringify(newEquip),
    });
    setCreateModalOpen(false);
    setNewEquip({
      rg: '',
      cdd: 'CDD GAMA',
      logomarca: 'STELLA ARTOIS',
      modelo: '',
      etiqueta: '',
      status: 'Disponível',
      condicao: 'Em manutenção',
      descricao: '',
      voltagem: '220',
    });
    await loadEquipments();
  };

  const openMarkModal = (rgs: string[], existingEq?: Equipment) => {
    setMarkModalRgs(rgs);
    if (existingEq && existingEq.tag_type) {
      setMarkTagType(existingEq.tag_type as EquipmentTagType);
      setMarkComment(existingEq.tag_comment || '');
      setMarkHighlight(existingEq.tag_highlight === 1);
    } else {
      setMarkTagType('SAIDA_CONTINGENCIA');
      setMarkComment('');
      setMarkHighlight(true);
    }
  };

  const handleMarkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!markModalRgs || markModalRgs.length === 0) return;
    setMarkSaving(true);
    setError('');
    try {
      await apiFetch('/api/equipments/batch-mark', {
        method: 'POST',
        body: JSON.stringify({
          rgs: markModalRgs,
          tag_type: markTagType,
          tag_comment: markComment.trim(),
          tag_highlight: markHighlight,
        }),
      });
      setMarkModalRgs(null);
      setSelectedRgs((prev) => (markModalRgs.length > 1 ? [] : prev));
      await loadEquipments();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao marcar equipamentos.');
    } finally {
      setMarkSaving(false);
    }
  };

  const handleBatchDeleteConfirm = async () => {
    if (selectedRgs.length === 0) return;
    setDeletingBatch(true);
    setError('');
    try {
      await apiFetch('/api/equipments/batch-delete', {
        method: 'POST',
        body: JSON.stringify({ rgs: selectedRgs }),
      });
      setDeleteConfirmOpen(false);
      setSelectedRgs([]);
      await loadEquipments();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir equipamentos selecionados.');
    } finally {
      setDeletingBatch(false);
    }
  };

  const hasActiveFilters =
    Boolean(q) || cdd !== 'TODOS' || status !== 'TODOS' || condicao !== 'TODOS' || logomarca !== 'TODOS' || tagFilter !== 'TODOS';

  const resetAllFilters = () => {
    setQ('');
    setDebouncedQ('');
    setCdd('TODOS');
    setStatus('TODOS');
    setCondicao('TODOS');
    setLogomarca('TODOS');
    setTagFilter('TODOS');
    setPage(1);
  };

  const summary = data?.summary;
  const pageItems = data?.items || [];
  const allOnPageSelected = pageItems.length > 0 && pageItems.every((i) => selectedRgs.includes(i.rg));

  const handleOpenBatchLabels = async (mode: 'BARCODE' | 'QR' = 'BARCODE') => {
    if (selectedRgs.length === 0) return;
    setLabelInitialMode(mode);
    const selSet = new Set(selectedRgs);
    const matchedOnPage = pageItems.filter((i) => selSet.has(i.rg));
    if (matchedOnPage.length === selectedRgs.length || matchedOnPage.length >= 10) {
      setLabelModalItems(matchedOnPage.slice(0, 10));
      return;
    }
    try {
      const resp = await apiFetch<EquipmentsResponse>('/api/equipments?all=1');
      const allMatched = resp.items.filter((i) => selSet.has(i.rg));
      setLabelModalItems((allMatched.length > 0 ? allMatched : matchedOnPage).slice(0, 10));
    } catch {
      setLabelModalItems(matchedOnPage.slice(0, 10));
    }
  };

  const handlePrintDashboardPdf = async (scope: 'page' | 'all' | 'selected') => {
    setPrintMenuOpen(false);
    setPrintingPdf(true);
    try {
      let rowsToPrint: Equipment[] = pageItems;
      if (scope === 'all') {
        const params = new URLSearchParams({
          q: debouncedQ,
          cdd,
          status,
          condicao,
          logomarca,
          tagFilter,
          sort,
          dir,
          all: '1',
        });
        const resp = await apiFetch<EquipmentsResponse>(`/api/equipments?${params.toString()}`);
        rowsToPrint = resp.items;
      } else if (scope === 'selected') {
        const params = new URLSearchParams({
          sort,
          dir,
          all: '1',
        });
        const resp = await apiFetch<EquipmentsResponse>(`/api/equipments?${params.toString()}`);
        const selSet = new Set(selectedRgs);
        rowsToPrint = resp.items.filter((i) => selSet.has(i.rg));
      }

      const cols = orderedVisibleColumns;
      const useLandscape = cols.length > 5;
      const doc = new jsPDF({
        orientation: useLandscape ? 'landscape' : 'portrait',
        unit: 'mm',
        format: 'a4',
      });

      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const marginX = 8;
      const printableW = pageWidth - marginX * 2;
      const nowStr = new Date().toLocaleString('pt-BR');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(15, 23, 42);
      doc.text('ESTOQUE TEC. MOVIMENTAÇÃO — Painel Inicial', marginX, 10);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      const cleanAddress =
        company.address && company.address.trim() !== 'Brasília / Gama - DF' ? company.address.trim() : '';
      const headerMeta = [company.name, cleanAddress, `Emitido em ${nowStr}`, `Por: ${user.full_name}`]
        .filter(Boolean)
        .join(' · ');
      doc.text(headerMeta, marginX, 14.5);

      const activeFilters = [
        debouncedQ ? `Busca: "${debouncedQ}"` : '',
        cdd !== 'TODOS' ? `CDD: ${cdd}` : '',
        status !== 'TODOS' ? `Status: ${status}` : '',
        condicao !== 'TODOS' ? `Condição: ${condicao}` : '',
        logomarca !== 'TODOS' ? `Marca: ${logomarca}` : '',
        scope === 'page'
          ? `Escopo: Página ${page} (${rowsToPrint.length} itens)`
          : scope === 'selected'
          ? `Escopo: Selecionados (${rowsToPrint.length} itens)`
          : `Escopo: Lista Filtrada (${rowsToPrint.length} itens)`,
      ]
        .filter(Boolean)
        .join(' | ');
      doc.text(activeFilters, marginX, 19);

      const kpiText = [
        `Total Ativos: ${summary?.totalActive ?? rowsToPrint.length}`,
        ...(summary?.statusCounts || []).slice(0, 5).map((sc) => `${sc.status}: ${sc.count}`),
      ].join('   ·   ');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(30, 64, 175);
      doc.text(kpiText, marginX, 24);

      const colCount = cols.length + 1;
      let fontSize = 7.8;
      let cellPadding: number | { top: number; right: number; bottom: number; left: number } = 1.4;
      if (colCount > 16) {
        fontSize = 4.2;
        cellPadding = { top: 0.6, right: 0.4, bottom: 0.6, left: 0.4 };
      } else if (colCount > 10) {
        fontSize = 5.8;
        cellPadding = { top: 0.9, right: 0.7, bottom: 0.9, left: 0.7 };
      } else if (colCount > 7) {
        fontSize = 6.8;
        cellPadding = { top: 1.1, right: 0.9, bottom: 1.1, left: 0.9 };
      }

      autoTable(doc, {
        startY: 27,
        margin: { left: marginX, right: marginX, top: 8, bottom: 8 },
        tableWidth: printableW,
        head: [['#', ...cols.map((c) => c.label)]],
        body: rowsToPrint.map((eq, idx) => [
          String(scope === 'page' ? (page - 1) * pageSize + idx + 1 : idx + 1),
          ...cols.map((c) => getEquipmentCellValue(eq, c.key) || '—'),
        ]),
        styles: {
          font: 'helvetica',
          fontSize,
          cellPadding,
          textColor: [15, 23, 42],
          lineWidth: 0.08,
          lineColor: [203, 213, 225],
          valign: 'middle',
          overflow: 'linebreak',
        },
        headStyles: {
          fillColor: [241, 245, 249],
          textColor: [15, 23, 42],
          fontStyle: 'bold',
          lineWidth: 0.12,
          lineColor: [148, 163, 184],
        },
        columnStyles: {
          0: { cellWidth: 8, halign: 'right', textColor: [100, 116, 139] },
        },
      });

      const totalPages = doc.getNumberOfPages();
      for (let i = 1; i <= totalPages; i++) {
        doc.setPage(i);
        doc.setFontSize(7);
        doc.setTextColor(100, 116, 139);
        doc.text(
          `ESTOQUE TEC. MOVIMENTAÇÃO · Painel Inicial · Página ${i} de ${totalPages}`,
          marginX,
          pageHeight - 3.5
        );
      }

      doc.save(`ESTOQUE_TEC_Tela_Inicial_${new Date().toISOString().slice(0, 10)}.pdf`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao gerar impressão da tela inicial.');
    } finally {
      setPrintingPdf(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Print-only Header */}
      <div className="hidden print:block border-b border-slate-300 pb-2 mb-2">
        <div className="text-base font-bold">ESTOQUE TEC. MOVIMENTAÇÃO — Painel de Estoque</div>
        <div className="text-xs text-slate-600">
          {[
            company.name,
            `Emitido em ${new Date().toLocaleString('pt-BR')}`,
            cdd !== 'TODOS' ? `CDD: ${cdd}` : '',
            status !== 'TODOS' ? `Status: ${status}` : '',
            condicao !== 'TODOS' ? `Condição: ${condicao}` : '',
            logomarca !== 'TODOS' ? `Marca: ${logomarca}` : '',
            debouncedQ ? `Busca: "${debouncedQ}"` : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
      </div>

      {/* KPI Status Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <button
          type="button"
          onClick={() => {
            setStatus('TODOS');
            setPage(1);
          }}
          className={`text-left p-3 rounded-xl border transition-colors bg-white dark:bg-slate-900 ${
            status === 'TODOS'
              ? 'border-blue-600 ring-1 ring-blue-600/30'
              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
          }`}
        >
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Total Ativos
          </div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {summary?.totalActive ?? '—'}
          </div>
        </button>

        {(summary?.statusCounts || []).slice(0, 5).map((sc) => {
          const color = statusColorMap.get(sc.status) || '#475569';
          const isActiveFilter = status === sc.status;
          return (
            <button
              key={sc.status}
              type="button"
              onClick={() => {
                setStatus(isActiveFilter ? 'TODOS' : sc.status);
                setPage(1);
              }}
              className={`text-left p-3 rounded-xl border transition-colors bg-white dark:bg-slate-900 ${
                isActiveFilter
                  ? 'border-blue-600 ring-1 ring-blue-600/30'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate">
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                <span className="truncate">{sc.status}</span>
              </div>
              <div className="mt-1 text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {sc.count}
              </div>
            </button>
          );
        })}
      </div>

      {/* Filter & Actions Bar */}
      <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-3">
        <div className="flex flex-col lg:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Pesquisar por RG, etiqueta, modelo, logomarca ou patrimônio..."
              className="w-full pl-9 pr-8 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            {q && (
              <button
                type="button"
                onClick={() => setQ('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
            <select
              value={cdd}
              onChange={(e) => {
                setCdd(e.target.value);
                setPage(1);
              }}
              className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="TODOS">CDD: Todos</option>
              {cddCatalog.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
              className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="TODOS">Status: Todos</option>
              {statusCatalog.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              value={condicao}
              onChange={(e) => {
                setCondicao(e.target.value);
                setPage(1);
              }}
              className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="TODOS">Condição: Todas</option>
              {condicaoCatalog.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
              <option value="SEM_CONDICAO">Sem condição informada</option>
            </select>

            <select
              value={logomarca}
              onChange={(e) => {
                setLogomarca(e.target.value);
                setPage(1);
              }}
              className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="TODOS">Marca: Todas</option>
              {marcaCatalog.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              value={tagFilter}
              onChange={(e) => {
                setTagFilter(e.target.value);
                setPage(1);
              }}
              className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="TODOS">Marcação: Todas</option>
              <option value="MARCADOS">Somente Marcados</option>
              {mergedTagOptions.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
              <option value="SEM_MARCACAO">Sem Marcação</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setColModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Columns3 className="w-3.5 h-3.5" />
              Personalizar Colunas ({orderedVisibleColumns.length})
            </button>

            {canPrint && (
              <div className="relative">
                <button
                  type="button"
                  disabled={printingPdf}
                  onClick={() => setPrintMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap disabled:opacity-50"
                >
                  <Printer className="w-3.5 h-3.5" />
                  {printingPdf ? 'Gerando PDF...' : 'Imprimir Tela'}
                  <ChevronDown className="w-3.5 h-3.5 opacity-60" />
                </button>
                {printMenuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-20"
                      onClick={() => setPrintMenuOpen(false)}
                      aria-hidden="true"
                    />
                    <div className="absolute left-0 mt-1 w-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg z-30 p-1.5 text-xs space-y-1">
                      <button
                        type="button"
                        onClick={() => handlePrintDashboardPdf('page')}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                      >
                        PDF — O que está na tela ({pageItems.length} itens)
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePrintDashboardPdf('all')}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                      >
                        PDF — Todos filtrados ({data?.total ?? 0} itens)
                      </button>
                      {selectedRgs.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handlePrintDashboardPdf('selected')}
                          className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 font-medium text-blue-600 dark:text-blue-400"
                        >
                          PDF — Somente selecionados ({selectedRgs.length})
                        </button>
                      )}
                      <div className="border-t border-slate-200 dark:border-slate-800 my-1" />
                      <button
                        type="button"
                        onClick={() => {
                          setPrintMenuOpen(false);
                          window.setTimeout(() => window.print(), 60);
                        }}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                      >
                        Imprimir direto na impressora (Ctrl+P)
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {canCreate && (
              <button
                type="button"
                onClick={() => setCreateModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white rounded-lg whitespace-nowrap"
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                Novo Equipamento
              </button>
            )}

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Limpar Filtros
              </button>
            )}

            {selectedRgs.length > 0 && (
              <>
                {(canEdit || canBatch) && (
                  <button
                    type="button"
                    onClick={() => openMarkModal(selectedRgs)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-cyan-600 text-white hover:bg-cyan-700 whitespace-nowrap"
                  >
                    <Tag className="w-3.5 h-3.5" />
                    Marcar / Comentar ({selectedRgs.length})
                  </button>
                )}
                {canBatch && (
                  <button
                    type="button"
                    onClick={() => setBatchModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-600 text-white hover:bg-amber-700 whitespace-nowrap"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Editar Lote ({selectedRgs.length})
                  </button>
                )}
                {canFiscal && (
                  <button
                    type="button"
                    onClick={() => setBatchFiscalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 whitespace-nowrap"
                    title="Anexar NF (XML, Chave e PDF) para todos os equipamentos selecionados"
                  >
                    <Receipt className="w-3.5 h-3.5" />
                    Anexar NF em Lote ({selectedRgs.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleOpenBatchLabels('BARCODE')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
                  title="Imprimir folha Pimaco 4083 (Código de Barras ou QR Code)"
                >
                  <Barcode className="w-3.5 h-3.5" />
                  Etiquetas Pimaco ({Math.min(selectedRgs.length, 10)})
                </button>
                {canExport && (
                  <button
                    type="button"
                    onClick={() => onQuickExportSelected(selectedRgs)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 whitespace-nowrap"
                  >
                    Exportar Selecionados ({selectedRgs.length})
                  </button>
                )}
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => setDeleteConfirmOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-red-600 text-white hover:bg-red-700 whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Excluir Selecionados ({selectedRgs.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedRgs([])}
                  className="text-xs text-slate-500 hover:text-slate-700 px-2 py-1"
                >
                  Limpar seleção
                </button>
              </>
            )}
          </div>

          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Exibindo {pageItems.length} de {data?.total ?? 0} registros
          </div>
        </div>
      </div>

      {batchFeedback && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 text-sm text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
          <span>{batchFeedback}</span>
          <button type="button" onClick={() => setBatchFeedback('')} className="text-emerald-700 dark:text-emerald-300">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {workshopOrdersError && (
        <div role="status" className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-sm text-amber-800 dark:text-amber-200">
          {workshopOrdersError} A indicação junto ao RG pode estar desatualizada.
        </div>
      )}

      {/* Main Equipment Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60">
                <th className="no-print w-10 px-3 py-2.5">
                  <button
                    type="button"
                    onClick={toggleSelectAllOnPage}
                    className="text-slate-500 hover:text-slate-900 dark:hover:text-white"
                    title="Selecionar todos desta página"
                  >
                    {allOnPageSelected ? (
                      <CheckSquare className="w-4 h-4 text-blue-600" />
                    ) : (
                      <Square className="w-4 h-4" />
                    )}
                  </button>
                </th>
                {orderedVisibleColumns.map((col) => {
                  const isSorted = sort === col.key;
                  return (
                    <th
                      key={col.key}
                      draggable
                      onDragStart={() => setDragCol(col.key)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => handleHeaderDrop(col.key)}
                      className="px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 whitespace-nowrap select-none cursor-grab active:cursor-grabbing"
                      title="Arraste para reordenar coluna ou clique para ordenar"
                    >
                      <button
                        type="button"
                        onClick={() => col.sortable && handleSort(col.key)}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                      >
                        <span>{col.label}</span>
                        {col.sortable &&
                          (isSorted ? (
                            dir === 'asc' ? (
                              <ArrowUp className="w-3 h-3 text-blue-600" />
                            ) : (
                              <ArrowDown className="w-3 h-3 text-blue-600" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3 opacity-30" />
                          ))}
                      </button>
                    </th>
                  );
                })}
                <th className="no-print px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 text-right whitespace-nowrap">
                  Ficha
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {loading && pageItems.length === 0 ? (
                <tr>
                  <td colSpan={orderedVisibleColumns.length + 2} className="px-4 py-12 text-center text-slate-500">
                    Carregando equipamentos do servidor...
                  </td>
                </tr>
              ) : pageItems.length === 0 ? (
                <tr>
                  <td colSpan={orderedVisibleColumns.length + 2} className="px-4 py-12 text-center text-slate-500">
                    Nenhum equipamento encontrado com os filtros aplicados.
                  </td>
                </tr>
              ) : (
                pageItems.map((eq) => {
                  const blocked = isBlockedEquipment(eq);
                  const isSelected = selectedRgs.includes(eq.rg);
                  const stColor = statusColorMap.get(eq.status) || '#475569';
                  const tagMeta = mergedTagOptions.find((t) => t.value === eq.tag_type);
                  const useTagRowColor = Boolean(tagMeta && eq.tag_highlight === 1);
                  return (
                    <tr
                      key={eq.rg}
                      className={`transition-colors ${
                        useTagRowColor && tagMeta
                          ? tagMeta.rowClass
                          : blocked
                          ? 'bg-red-50/70 dark:bg-red-950/25 hover:bg-red-100/70 dark:hover:bg-red-950/40'
                          : isSelected
                          ? 'bg-blue-50/60 dark:bg-blue-950/25'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="no-print px-3 py-2.5">
                        <button
                          type="button"
                          onClick={() => toggleSelectRow(eq.rg)}
                          className="text-slate-500 hover:text-blue-600"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4 text-blue-600" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      </td>

                      {orderedVisibleColumns.map((col) => {
                        const val = getEquipmentCellValue(eq, col.key);
                        if (col.key === 'rg') {
                          return (
                            <td key={col.key} className="px-3 py-2.5 whitespace-nowrap">
                              <div className="flex flex-col gap-0.5">
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => onOpenEquipment(eq.rg)}
                                    className="font-mono font-medium text-blue-700 dark:text-blue-400 hover:underline tabular-nums"
                                  >
                                    {val}
                                  </button>
                                  {(eq.in_workshop || workshopOrderRgs.has(normalizeOrderRgForLookup(eq.rg))) && (
                                    <span
                                      role="img"
                                      aria-label="Equipamento em atendimento na Oficina"
                                      title="Equipamento em atendimento na Oficina"
                                      className="inline-flex items-center gap-1 rounded-full border border-orange-300 bg-orange-100 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-orange-900 dark:border-orange-700 dark:bg-orange-950/60 dark:text-orange-200"
                                    >
                                      <Cog className="h-4 w-4" />
                                      Oficina
                                    </span>
                                  )}
                                  {blocked && (
                                    <span
                                      title="Equipamento BLOQUEADO"
                                      className="inline-flex items-center gap-0.5 text-[10px] font-bold uppercase text-red-700 dark:text-red-300"
                                    >
                                      <AlertTriangle className="w-3 h-3" />
                                      BLOQ
                                    </span>
                                  )}
                                  {tagMeta && (
                                    <span
                                      title={eq.tag_comment || tagMeta.label}
                                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${tagMeta.badgeClass}`}
                                    >
                                      <Tag className="w-2.5 h-2.5" />
                                      {tagMeta.label}
                                    </span>
                                  )}
                                </div>
                                {eq.tag_comment && (
                                  <div className="text-[11px] text-slate-700 dark:text-slate-300 max-w-xs truncate" title={eq.tag_comment}>
                                    {eq.tag_comment}
                                  </div>
                                )}
                              </div>
                            </td>
                          );
                        }
                        if (col.key === 'status') {
                          return (
                            <td key={col.key} className="px-3 py-2.5 whitespace-nowrap">
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: stColor }} />
                                {val}
                              </span>
                            </td>
                          );
                        }
                        return (
                          <td
                            key={col.key}
                            className={`px-3 py-2.5 whitespace-nowrap text-slate-800 dark:text-slate-200 ${
                              col.mono ? 'font-mono tabular-nums text-[13px]' : ''
                            }`}
                          >
                            {val || '—'}
                          </td>
                        );
                      })}

                      <td className="no-print px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setLabelInitialMode('QR');
                              setLabelModalItems([eq]);
                            }}
                            title="Ver no QR code / Etiqueta Pimaco"
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                          </button>
                          {(canEdit || canBatch) && (
                            <button
                              type="button"
                              onClick={() => openMarkModal([eq.rg], eq)}
                              title="Marcar / comentar equipamento"
                              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border ${
                                eq.tag_type
                                  ? 'border-cyan-400 text-cyan-700 dark:text-cyan-300 bg-cyan-50/70 dark:bg-cyan-950/30'
                                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              <Tag className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onOpenEquipment(eq.rg)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Abrir
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="no-print px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
          <div className="flex items-center gap-2">
            <span>Por página:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value={50}>50</option>
              <option value={100}>100</option>
              <option value={200}>200</option>
            </select>
          </div>
          <div className="flex items-center gap-2 tabular-nums">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="p-1.5 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span>
              Página {page} de {data?.totalPages ?? 1}
            </span>
            <button
              type="button"
              disabled={!data || page >= data.totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="p-1.5 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      <ColumnConfiguratorModal
        open={colModalOpen}
        prefs={colPrefs}
        customFieldCatalogs={customFieldCatalogs}
        isAdmin={isAdmin}
        adminConfig={stockColumnsConfig}
        onClose={() => setColModalOpen(false)}
        onSave={saveColumnPreferences}
        onSaveAdminConfig={saveAdminColumnsConfig}
      />

      {/* Batch Edit Modal */}
      {batchModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleBatchSubmit}
            className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-semibold text-base">
                Edição em Lote ({selectedRgs.length} equipamentos)
              </h3>
              <button type="button" onClick={() => setBatchModalOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-medium mb-1">Alterar Status (opcional)</label>
                <select
                  value={batchUpdates.status}
                  onChange={(e) => setBatchUpdates((p) => ({ ...p, status: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="">Manter atual</option>
                  {statusCatalog.map((s) => (
                    <option key={s.id} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Alterar Condição (opcional)</label>
                <select
                  value={batchUpdates.condicao}
                  onChange={(e) => setBatchUpdates((p) => ({ ...p, condicao: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="">Manter atual</option>
                  {condicaoCatalog.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Alterar CDD (opcional)</label>
                <select
                  value={batchUpdates.cdd}
                  onChange={(e) => setBatchUpdates((p) => ({ ...p, cdd: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="">Manter atual</option>
                  {cddCatalog.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Adicionar Observação em Lote (opcional)</label>
                <textarea
                  rows={2}
                  value={batchUpdates.observation}
                  onChange={(e) => setBatchUpdates((p) => ({ ...p, observation: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  placeholder="Ex: Conferido na baia 3 da oficina"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBatchModalOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium text-white rounded-lg"
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
              >
                Aplicar Alterações
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create Equipment Modal */}
      {createModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleCreateSubmit}
            className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-semibold text-base">Cadastrar Novo Equipamento</h3>
              <button type="button" onClick={() => setCreateModalOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div>
                <label className="block text-xs font-medium mb-1">RG *</label>
                <input
                  required
                  value={newEquip.rg}
                  onChange={(e) => setNewEquip((p) => ({ ...p, rg: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Etiqueta</label>
                <input
                  value={newEquip.etiqueta}
                  onChange={(e) => setNewEquip((p) => ({ ...p, etiqueta: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">CDD</label>
                <select
                  value={newEquip.cdd}
                  onChange={(e) => setNewEquip((p) => ({ ...p, cdd: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {cddCatalog.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Logomarca</label>
                <input
                  value={newEquip.logomarca}
                  onChange={(e) => setNewEquip((p) => ({ ...p, logomarca: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Modelo</label>
                <input
                  value={newEquip.modelo}
                  onChange={(e) => setNewEquip((p) => ({ ...p, modelo: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Status</label>
                <select
                  value={newEquip.status}
                  onChange={(e) => setNewEquip((p) => ({ ...p, status: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {statusCatalog.map((s) => (
                    <option key={s.id} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Condição</label>
                <select
                  value={newEquip.condicao}
                  onChange={(e) => setNewEquip((p) => ({ ...p, condicao: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {condicaoCatalog.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Voltagem</label>
                <input
                  value={newEquip.voltagem}
                  onChange={(e) => setNewEquip((p) => ({ ...p, voltagem: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium mb-1">Descrição</label>
                <input
                  value={newEquip.descricao}
                  onChange={(e) => setNewEquip((p) => ({ ...p, descricao: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateModalOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium text-white rounded-lg"
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
              >
                Cadastrar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Mark / Comment / Highlight Modal */}
      {markModalRgs && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleMarkSubmit}
            className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-semibold text-base flex items-center gap-2">
                <Tag className="w-4 h-4 text-cyan-600" />
                Marcar & Comentar ({markModalRgs.length} {markModalRgs.length === 1 ? 'equipamento' : 'equipamentos'})
              </h3>
              <button type="button" onClick={() => setMarkModalRgs(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-medium mb-1">Categoria da Marcação</label>
                <div className="grid grid-cols-1 gap-2 max-h-56 overflow-y-auto pr-1">
                  {mergedTagOptions.map((opt) => (
                    <label
                      key={opt.value}
                      className={`flex items-center gap-2.5 p-2.5 rounded-lg border cursor-pointer text-xs font-medium ${
                        markTagType === opt.value
                          ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <input
                        type="radio"
                        name="markTagType"
                        checked={markTagType === opt.value}
                        onChange={() => setMarkTagType(opt.value)}
                      />
                      <span className={`px-2 py-0.5 rounded border text-[11px] ${opt.badgeClass}`}>{opt.label}</span>
                    </label>
                  ))}
                  <label
                    className={`flex items-center gap-2.5 p-2.5 rounded-lg border cursor-pointer text-xs font-medium ${
                      markTagType === ''
                        ? 'border-red-500 bg-red-50/50 dark:bg-red-950/20'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <input
                      type="radio"
                      name="markTagType"
                      checked={markTagType === ''}
                      onChange={() => setMarkTagType('')}
                    />
                    <span className="text-slate-600 dark:text-slate-300">Remover marcação e cor</span>
                  </label>
                </div>
              </div>

              {markTagType !== '' && (
                <>
                  <div>
                    <label className="block text-xs font-medium mb-1">Comentário (exibido na lista)</label>
                    <textarea
                      rows={3}
                      value={markComment}
                      onChange={(e) => setMarkComment(e.target.value)}
                      placeholder="Ex: Saiu em contingência para evento, aguardando conferência de OS..."
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>

                  <label className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 cursor-pointer text-xs font-medium">
                    <input
                      type="checkbox"
                      checked={markHighlight}
                      onChange={(e) => setMarkHighlight(e.target.checked)}
                      className="w-4 h-4 rounded"
                    />
                    <span>Destacar equipamento com outra cor na tabela do painel</span>
                  </label>
                </>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setMarkModalRgs(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={markSaving}
                className="px-4 py-2 text-xs font-medium text-white rounded-lg disabled:opacity-60"
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
              >
                {markSaving ? 'Salvando...' : 'Salvar Marcação'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Batch Delete Confirmation Modal */}
      {deleteConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl border border-red-200 dark:border-red-900 p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-semibold text-base text-red-700 dark:text-red-400 flex items-center gap-2">
                <Trash2 className="w-4 h-4" />
                Excluir {selectedRgs.length} {selectedRgs.length === 1 ? 'Equipamento' : 'Equipamentos'}
              </h3>
              <button type="button" onClick={() => setDeleteConfirmOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Tem certeza que deseja excluir permanentemente <strong>{selectedRgs.length}</strong> equipamento(s) selecionado(s) do painel de estoque?
            </p>
            <div className="max-h-28 overflow-y-auto p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-700 dark:text-slate-300">
              {selectedRgs.slice(0, 20).join(', ')}
              {selectedRgs.length > 20 ? ` e mais ${selectedRgs.length - 20}...` : ''}
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deletingBatch}
                onClick={() => setDeleteConfirmOpen(false)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingBatch}
                onClick={handleBatchDeleteConfirm}
                className="px-4 py-2 text-xs font-medium text-white rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60"
              >
                {deletingBatch ? 'Excluindo...' : 'Confirmar Exclusão'}
              </button>
            </div>
          </div>
        </div>
      )}
      <BarcodeLabelModal
        isOpen={labelModalItems.length > 0}
        onClose={() => setLabelModalItems([])}
        equipments={labelModalItems}
        company={company}
        initialViewMode={labelInitialMode}
      />

      <BatchFiscalModal
        open={batchFiscalOpen}
        selectedRgs={selectedRgs}
        onClose={() => setBatchFiscalOpen(false)}
        onSuccess={(count, nfLabel) => {
          setBatchFiscalOpen(false);
          setSelectedRgs([]);
          setBatchFeedback(`${nfLabel} anexada com sucesso para ${count} equipamento(s)!`);
          loadEquipments();
        }}
      />
    </div>
  );
};
