import React, { useState, useMemo, useEffect } from 'react';
import * as XLSX from 'xlsx';
import {
  ServiceOrder,
  AppConfig,
  DEFAULT_SITUATION_COLORS,
  DEFAULT_TECHNICIANS,
  DEFAULT_OFICINA_COLUMNS,
  OficinaColumnConfig,
  isOrderCompleted,
  getRowSituationStyle,
  getEffectiveFeatures,
} from '../types';
import { DateInput } from './DateInput';
import {
  Search,
  Edit2,
  Trash2,
  Eye,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  CheckCircle2,
  RotateCcw,
  FilterX,
  FileSpreadsheet,
  Layers,
  Printer,
  Paperclip,
  AlertCircle,
  X,
  ZoomIn,
  ZoomOut,
  History,
  MessageCircle,
  QrCode,
} from 'lucide-react';

interface CompletedTableViewProps {
  orders: ServiceOrder[];
  config: AppConfig;
  onEdit: (order: ServiceOrder) => void;
  onDelete: (id: string) => void;
  onViewSummary: (order: ServiceOrder) => void;
  onReopen: (order: ServiceOrder) => void;
  onInlineUpdate: (
    orderId: string,
    field: keyof ServiceOrder,
    value: string
  ) => string | null;
  onBulkUpdate: (
    ids: string[],
    updates: Partial<ServiceOrder>
  ) => void;
  onBulkReopen: (ids: string[]) => void;
  onBulkDelete: (ids: string[]) => void;
  onPrintSelected: (selectedOrders: ServiceOrder[]) => void;
  tableZoom: number;
  onChangeZoom: (zoom: number) => void;
  onOpenRgHistory?: (rg: string, currentOrderId?: string) => void;
  onOpenQrLabel?: (order: ServiceOrder) => void;
  onOpenBatchQrLabels?: (orders: ServiceOrder[]) => void;
  onOpenWhatsApp?: (order: ServiceOrder) => void;
  focusedRg?: string | null;
  canEdit?: boolean;
  canReopen?: boolean;
  canDelete?: boolean;
}

type EditableField =
  | 'dataAvaliacao'
  | 'dataFinalizacao'
  | 'cdd'
  | 'osOrcamento'
  | 'osReprocesso'
  | 'rg'
  | 'marca'
  | 'modelo'
  | 'parecerTecnico'
  | 'statusChecklist'
  | 'statusOS'
  | 'situacaoAtual'
  | 'tecnicoResponsavel'
  | 'resumoPecas'
  | 'observacoes'
  | 'temperaturaFinal';

function parseBrDate(val: string): number {
  const clean = (val || '').trim();
  const match = clean.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
  if (!match) return 0;
  const day = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const yearRaw = match[3] ? parseInt(match[3], 10) : 2026;
  const year = yearRaw < 100 ? 2000 + yearRaw : yearRaw;
  return year * 10000 + month * 100 + day;
}

function getPageNumbers(current: number, total: number): number[] {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const start = Math.max(1, Math.min(current - 2, total - 4));
  const end = Math.min(total, start + 4);
  const pages: number[] = [];
  for (let i = start; i <= end; i++) pages.push(i);
  return pages;
}

export const CompletedTableView: React.FC<CompletedTableViewProps> = ({
  orders,
  config,
  onEdit,
  onDelete,
  onViewSummary,
  onReopen,
  onInlineUpdate,
  onBulkUpdate,
  onBulkReopen,
  onBulkDelete,
  onPrintSelected,
  tableZoom,
  onChangeZoom,
  onOpenRgHistory,
  onOpenQrLabel,
  onOpenBatchQrLabels,
  onOpenWhatsApp,
  focusedRg,
  canEdit = true,
  canReopen = true,
  canDelete = true,
}) => {
  const [searchQuery, setSearchQuery] = useState(focusedRg || '');
  const prevFocusedRgRef = React.useRef<string | null | undefined>(focusedRg);

  useEffect(() => {
    if (focusedRg && focusedRg !== prevFocusedRgRef.current) {
      setSearchQuery(focusedRg);
      setCurrentPage(1);
    } else if (!focusedRg && prevFocusedRgRef.current) {
      setSearchQuery(prev => (prev === prevFocusedRgRef.current ? '' : prev));
      setCurrentPage(1);
    }
    prevFocusedRgRef.current = focusedRg;
  }, [focusedRg]);

  // Header filters
  const [filterDataAval, setFilterDataAval] = useState('');
  const [filterDataFinal, setFilterDataFinal] = useState('');
  const [filterCDD, setFilterCDD] = useState('');
  const [filterOS, setFilterOS] = useState('');
  const [filterReprocesso, setFilterReprocesso] = useState('');
  const [filterRG, setFilterRG] = useState('');
  const [filterMarca, setFilterMarca] = useState('');
  const [filterModelo, setFilterModelo] = useState('');
  const [filterParecer, setFilterParecer] = useState('');
  const [filterChecklist, setFilterChecklist] = useState('');
  const [filterStatusOS, setFilterStatusOS] = useState('');
  const [filterSituacao, setFilterSituacao] = useState('');
  const [filterTecnico, setFilterTecnico] = useState('');

  // Sorting
  const [sortField, setSortField] = useState<keyof ServiceOrder>('dataFinalizacao');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState<number>(config.itensPorPaginaPadrao || 15);

  useEffect(() => {
    setItemsPerPage(config.itensPorPaginaPadrao || 15);
    setCurrentPage(1);
  }, [config.itensPorPaginaPadrao]);

  // Inline editing & Multi-selection
  const [editingCell, setEditingCell] = useState<{
    id: string;
    field: EditableField;
    value: string;
  } | null>(null);
  const [inlineError, setInlineError] = useState<string>('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkField, setBulkField] = useState<keyof ServiceOrder>('parecerTecnico');
  const [bulkValue, setBulkValue] = useState<string>('');

  const completedOrders = useMemo(() => orders.filter(isOrderCompleted), [orders]);
  const situationColors = config.situationColors || DEFAULT_SITUATION_COLORS;
  const features = useMemo(() => getEffectiveFeatures(config), [config]);

  const rgCountsMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const o of orders) {
      const k = (o.rg || '').trim().toUpperCase();
      if (k) map.set(k, (map.get(k) || 0) + 1);
    }
    return map;
  }, [orders]);

  useEffect(() => {
    const compSet = new Set(completedOrders.map(o => o.id));
    setSelectedIds(prev => prev.filter(id => compSet.has(id)));
  }, [completedOrders]);

  const uniqueValues = useMemo(() => {
    const collect = (arr: string[], extractor: (o: ServiceOrder) => string) => {
      const set = new Set<string>(arr.filter(Boolean));
      for (const o of completedOrders) {
        const v = (extractor(o) || '').trim();
        if (v) set.add(v);
      }
      return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    };

    return {
      cdds: collect(config.cdds, o => o.cdd),
      marcas: collect(config.marcas, o => o.marca),
      pareceres: collect(config.pareceres, o => o.parecerTecnico),
      checklists: collect(config.statusChecklistList, o => o.statusChecklist),
      statusList: collect([], o => o.statusOS),
      situacoes: collect([], o => o.situacaoAtual),
      tecnicos: collect(config.technicians || DEFAULT_TECHNICIANS, o => o.tecnicoResponsavel || ''),
    };
  }, [completedOrders, config]);

  const hasActiveFilters = Boolean(
    searchQuery ||
      filterDataAval ||
      filterDataFinal ||
      filterCDD ||
      filterOS ||
      filterReprocesso ||
      filterRG ||
      filterMarca ||
      filterModelo ||
      filterParecer ||
      filterChecklist ||
      filterStatusOS ||
      filterSituacao ||
      filterTecnico
  );

  const clearAllFilters = () => {
    setSearchQuery('');
    setFilterDataAval('');
    setFilterDataFinal('');
    setFilterCDD('');
    setFilterOS('');
    setFilterReprocesso('');
    setFilterRG('');
    setFilterMarca('');
    setFilterModelo('');
    setFilterParecer('');
    setFilterChecklist('');
    setFilterStatusOS('');
    setFilterSituacao('');
    setFilterTecnico('');
    setCurrentPage(1);
  };

  const handleSort = (field: keyof ServiceOrder) => {
    if (sortField === field) {
      setSortDirection(prev => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
    setCurrentPage(1);
  };

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return completedOrders.filter(o => {
      const matchesGlobal =
        !q ||
        (o.osOrcamento || '').toLowerCase().includes(q) ||
        (o.osReprocesso || '').toLowerCase().includes(q) ||
        (o.rg || '').toLowerCase().includes(q) ||
        (o.cdd || '').toLowerCase().includes(q) ||
        (o.marca || '').toLowerCase().includes(q) ||
        (o.modelo || '').toLowerCase().includes(q) ||
        (o.parecerTecnico || '').toLowerCase().includes(q) ||
        (o.tecnicoResponsavel || '').toLowerCase().includes(q) ||
        (o.resumoPecas || '').toLowerCase().includes(q);

      const matchesDataAval = (o.dataAvaliacao || '').toLowerCase().includes(filterDataAval.toLowerCase());
      const matchesDataFinal = (o.dataFinalizacao || '').toLowerCase().includes(filterDataFinal.toLowerCase());
      const matchesCDD = !filterCDD || (o.cdd || '').toLowerCase() === filterCDD.toLowerCase();
      const matchesOS = (o.osOrcamento || '').toLowerCase().includes(filterOS.toLowerCase());
      const matchesRep = (o.osReprocesso || '').toLowerCase().includes(filterReprocesso.toLowerCase());
      const matchesRG = (o.rg || '').toLowerCase().includes(filterRG.toLowerCase());
      const matchesMarca = !filterMarca || (o.marca || '').toLowerCase() === filterMarca.toLowerCase();
      const matchesModelo = (o.modelo || '').toLowerCase().includes(filterModelo.toLowerCase());
      const matchesParecer =
        !filterParecer || (o.parecerTecnico || '').toLowerCase() === filterParecer.toLowerCase();
      const matchesChecklist =
        !filterChecklist || (o.statusChecklist || '').toLowerCase() === filterChecklist.toLowerCase();
      const matchesStatusOS =
        !filterStatusOS || (o.statusOS || '').toLowerCase() === filterStatusOS.toLowerCase();
      const matchesSit =
        !filterSituacao || (o.situacaoAtual || '').toLowerCase() === filterSituacao.toLowerCase();
      const matchesTec =
        !filterTecnico || (o.tecnicoResponsavel || '').toLowerCase() === filterTecnico.toLowerCase();

      return (
        matchesGlobal &&
        matchesDataAval &&
        matchesDataFinal &&
        matchesCDD &&
        matchesOS &&
        matchesRep &&
        matchesRG &&
        matchesMarca &&
        matchesModelo &&
        matchesParecer &&
        matchesChecklist &&
        matchesStatusOS &&
        matchesSit &&
        matchesTec
      );
    });
  }, [
    completedOrders,
    searchQuery,
    filterDataAval,
    filterDataFinal,
    filterCDD,
    filterOS,
    filterReprocesso,
    filterRG,
    filterMarca,
    filterModelo,
    filterParecer,
    filterChecklist,
    filterStatusOS,
    filterSituacao,
    filterTecnico,
  ]);

  const sortedOrders = useMemo(() => {
    return [...filteredOrders].sort((a, b) => {
      if (sortField === 'dataAvaliacao' || sortField === 'dataFinalizacao') {
        const da = parseBrDate(String(a[sortField] || a.dataAvaliacao || ''));
        const db = parseBrDate(String(b[sortField] || b.dataAvaliacao || ''));
        return sortDirection === 'asc' ? da - db : db - da;
      }
      const aVal = (a[sortField] || '').toString().trim();
      const bVal = (b[sortField] || '').toString().trim();
      const cmp = aVal.localeCompare(bVal, 'pt-BR', { numeric: true, sensitivity: 'base' });
      return sortDirection === 'asc' ? cmp : -cmp;
    });
  }, [filteredOrders, sortField, sortDirection]);

  const totalPages = Math.max(1, Math.ceil(sortedOrders.length / itemsPerPage));

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const startIndex = (currentPage - 1) * itemsPerPage;
  const currentOrders = sortedOrders.slice(startIndex, startIndex + itemsPerPage);
  const pageNumbers = getPageNumbers(currentPage, totalPages);

  const selectedOrders = useMemo(() => {
    const idSet = new Set(selectedIds);
    return sortedOrders.filter(o => idSet.has(o.id));
  }, [sortedOrders, selectedIds]);

  const allCurrentPageSelected =
    currentOrders.length > 0 && currentOrders.every(o => selectedIds.includes(o.id));

  const toggleSelectRow = (id: string) => {
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const toggleSelectPage = () => {
    const pageIds = currentOrders.map(o => o.id);
    if (allCurrentPageSelected) {
      const pageSet = new Set(pageIds);
      setSelectedIds(prev => prev.filter(id => !pageSet.has(id)));
    } else {
      setSelectedIds(prev => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const selectAllFiltered = () => {
    setSelectedIds(sortedOrders.map(o => o.id));
  };

  const startInlineEdit = (order: ServiceOrder, field: EditableField) => {
    setInlineError('');
    setEditingCell({
      id: order.id,
      field,
      value: String(order[field] || ''),
    });
  };

  const commitInlineEdit = (overrideValue?: string) => {
    if (!editingCell) return;
    const nextVal = overrideValue !== undefined ? overrideValue : editingCell.value;
    const err = onInlineUpdate(editingCell.id, editingCell.field, nextVal);
    if (err) {
      setInlineError(err);
      return;
    }
    setEditingCell(null);
  };

  const renderSelectOptionsForBulk = (): string[] | null => {
    switch (bulkField) {
      case 'cdd':
        return config.cdds;
      case 'parecerTecnico':
        return config.pareceres;
      case 'statusChecklist':
        return config.statusChecklistList;
      case 'statusOS':
        return config.statusList;
      case 'situacaoAtual':
        return config.situacoes;
      case 'marca':
        return config.marcas;
      case 'tecnicoResponsavel':
        return config.technicians || DEFAULT_TECHNICIANS;
      default:
        return null;
    }
  };

  const bulkOptions = renderSelectOptionsForBulk();

  const handleApplyBulk = () => {
    if (selectedIds.length === 0 || !bulkValue.trim()) return;
    onBulkUpdate(selectedIds, { [bulkField]: bulkValue });
    setBulkValue('');
  };

  const SortIcon = ({ field }: { field: keyof ServiceOrder }) => {
    if (sortField !== field) return <ArrowUpDown className="w-3 h-3 opacity-35 shrink-0" />;
    return sortDirection === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-blue-600 shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-blue-600 shrink-0" />
    );
  };

  const renderInlineSelect = (
    order: ServiceOrder,
    field: EditableField,
    options: string[],
    displayNode: React.ReactNode
  ) => {
    if (!canEdit) {
      return <div className="px-1 -mx-1 py-0.5">{displayNode}</div>;
    }
    const isEditing = editingCell?.id === order.id && editingCell?.field === field;
    const currentVal = String(order[field] || '');
    const mergedOptions =
      currentVal && !options.includes(currentVal) ? [currentVal, ...options] : options;

    if (isEditing) {
      return (
        <select
          autoFocus
          value={editingCell.value}
          onChange={e => commitInlineEdit(e.target.value)}
          onBlur={() => setEditingCell(null)}
          onKeyDown={e => {
            if (e.key === 'Escape') setEditingCell(null);
          }}
          className="w-full min-w-[110px] bg-white dark:bg-slate-900 border-2 border-emerald-500 rounded-md px-1.5 py-1 text-xs font-bold text-slate-900 dark:text-slate-100 shadow-sm focus:outline-none"
        >
          <option value="">(Vazio)</option>
          {mergedOptions.map(opt => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      );
    }

    return (
      <div
        onClick={() => startInlineEdit(order, field)}
        title="Clique para editar diretamente"
        className="cursor-pointer rounded px-1 -mx-1 py-0.5 hover:ring-1 hover:ring-emerald-500/80 transition"
      >
        {displayNode}
      </div>
    );
  };

  const renderInlineInput = (
    order: ServiceOrder,
    field: EditableField,
    displayNode: React.ReactNode,
    inputClass = 'w-24'
  ) => {
    if (!canEdit) {
      return <div className="px-1 -mx-1 py-0.5">{displayNode}</div>;
    }
    const isEditing = editingCell?.id === order.id && editingCell?.field === field;
    if (isEditing) {
      if (field === 'dataAvaliacao' || field === 'dataFinalizacao') {
        return (
          <DateInput
            compact
            autoFocus
            value={editingCell.value}
            onChange={val => setEditingCell({ ...editingCell, value: val })}
            onCommit={val => commitInlineEdit(val)}
            onCancel={() => setEditingCell(null)}
          />
        );
      }
      return (
        <input
          type="text"
          autoFocus
          value={editingCell.value}
          onChange={e => setEditingCell({ ...editingCell, value: e.target.value })}
          onBlur={() => commitInlineEdit()}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitInlineEdit();
            } else if (e.key === 'Escape') {
              setEditingCell(null);
            }
          }}
          className={`${inputClass} bg-white dark:bg-slate-900 border-2 border-emerald-500 rounded-md px-1.5 py-0.5 text-xs font-bold text-slate-900 dark:text-slate-100 shadow-sm focus:outline-none`}
        />
      );
    }

    return (
      <div
        onClick={() => startInlineEdit(order, field)}
        title="Clique para editar diretamente"
        className="cursor-pointer rounded px-1 -mx-1 py-0.5 hover:ring-1 hover:ring-emerald-500/80 transition"
      >
        {displayNode}
      </div>
    );
  };

  return (
    <div className="space-y-3">
      {/* Global Search Bar — padrão Controle de Estoque */}
      <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
          <CheckCircle2 className="w-4 h-4" />
          <span>Concluídas ({completedOrders.length})</span>
        </div>

        <div className="relative flex-1 max-w-2xl">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Buscar em concluídos (OS Orçamento, OS Reprocesso, RG, Marca, Modelo...)"
            value={searchQuery}
            onChange={e => {
              setSearchQuery(e.target.value);
              setCurrentPage(1);
            }}
            className="w-full pl-9 pr-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 justify-end">
          {/* Zoom Controls */}
          <div className="inline-flex items-center bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-0.5 text-xs">
            <button
              type="button"
              onClick={() => onChangeZoom(tableZoom - 10)}
              disabled={tableZoom <= 65}
              className="p-1 rounded text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700 disabled:opacity-40 transition"
              title="Diminuir Zoom da Tela de OS"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <select
              value={tableZoom}
              onChange={e => onChangeZoom(Number(e.target.value))}
              title="Zoom da tela de OS"
              className="bg-transparent px-1.5 py-0.5 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-none cursor-pointer"
            >
              {[70, 80, 90, 100, 110, 120, 130, 140].map(z => (
                <option key={z} value={z}>
                  {z}%
                </option>
              ))}
              {![70, 80, 90, 100, 110, 120, 130, 140].includes(tableZoom) && (
                <option value={tableZoom}>{tableZoom}%</option>
              )}
            </select>
            <button
              type="button"
              onClick={() => onChangeZoom(tableZoom + 10)}
              disabled={tableZoom >= 140}
              className="p-1 rounded text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700 disabled:opacity-40 transition"
              title="Aumentar Zoom da Tela de OS"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            {tableZoom !== 100 && (
              <button
                type="button"
                onClick={() => onChangeZoom(100)}
                className="px-2 py-0.5 ml-0.5 rounded text-[11px] font-bold bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-100"
                title="Voltar zoom para 100%"
              >
                100%
              </button>
            )}
          </div>

          {hasActiveFilters && (
            <button
              onClick={clearAllFilters}
              className="inline-flex items-center justify-center space-x-1.5 bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 text-rose-700 dark:text-rose-300 font-semibold px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 text-xs transition"
            >
              <FilterX className="w-3.5 h-3.5" />
              <span>Limpar Filtros</span>
            </button>
          )}
        </div>
      </div>

      {inlineError && (
        <div className="bg-rose-50 border border-rose-300 text-rose-800 px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between gap-2">
          <div className="flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{inlineError}</span>
          </div>
          <button
            onClick={() => setInlineError('')}
            className="text-rose-600 hover:text-rose-900 p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Bulk Action Bar */}
      {selectedIds.length > 0 && (
        <div className="bg-slate-900 border border-slate-700 text-white p-3.5 rounded-xl shadow-md flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center space-x-1.5 bg-emerald-600 text-white font-black px-3 py-1.5 rounded-lg">
              <Layers className="w-4 h-4" />
              <span>{selectedIds.length} selecionada(s)</span>
            </span>
            {sortedOrders.length > selectedIds.length && (
              <button
                onClick={selectAllFiltered}
                className="px-2.5 py-1.5 bg-emerald-800 hover:bg-emerald-700 rounded-lg font-bold transition"
              >
                Selecionar todas filtradas ({sortedOrders.length})
              </button>
            )}
            <button
              onClick={() => setSelectedIds([])}
              className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg font-bold transition"
            >
              Limpar seleção
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {canEdit && (
              <>
                <span className="font-bold text-emerald-200">Alterar em massa:</span>
                <select
                  value={bulkField}
                  onChange={e => {
                    setBulkField(e.target.value as keyof ServiceOrder);
                    setBulkValue('');
                  }}
                  className="bg-slate-800 border border-slate-600 rounded-lg px-2.5 py-1.5 text-white font-semibold focus:outline-none"
                >
                  <option value="parecerTecnico">Parecer Técnico</option>
                  <option value="statusChecklist">Status Checklist</option>
                  <option value="statusOS">Status da OS</option>
                  <option value="situacaoAtual">Situação Atual</option>
                  {features.technicianAndTimeline && (
                    <option value="tecnicoResponsavel">Técnico Responsável</option>
                  )}
                  <option value="cdd">CDD</option>
                  <option value="marca">Logo</option>
                  <option value="dataFinalizacao">Data Finalização</option>
                </select>

                {bulkOptions ? (
                  <select
                    value={bulkValue}
                    onChange={e => setBulkValue(e.target.value)}
                    className="bg-slate-800 border border-slate-600 rounded-lg px-2.5 py-1.5 text-white font-semibold max-w-[200px] focus:outline-none"
                  >
                    <option value="">Escolha o novo valor...</option>
                    {bulkOptions.map(opt => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : bulkField === 'dataFinalizacao' ? (
                  <div className="w-36">
                    <DateInput value={bulkValue} onChange={setBulkValue} />
                  </div>
                ) : (
                  <input
                    type="text"
                    placeholder="Digite o novo valor..."
                    value={bulkValue}
                    onChange={e => setBulkValue(e.target.value)}
                    className="bg-slate-800 border border-slate-600 rounded-lg px-2.5 py-1.5 text-white placeholder-slate-400 focus:outline-none w-40"
                  />
                )}

                <button
                  onClick={handleApplyBulk}
                  disabled={!bulkValue.trim()}
                  className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 disabled:opacity-40 text-white rounded-lg font-bold transition"
                >
                  Aplicar
                </button>
              </>
            )}

            {canReopen && (
              <button
                onClick={() => onBulkReopen(selectedIds)}
                className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-bold flex items-center space-x-1 transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reabrir</span>
              </button>
            )}

            <button
              onClick={() => onPrintSelected(selectedOrders)}
              className="px-3 py-1.5 bg-sky-600 hover:bg-sky-700 text-white rounded-lg font-bold flex items-center space-x-1 transition"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Imprimir Linhas</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const cols = (
                  config.oficinaColumns && config.oficinaColumns.length > 0
                    ? config.oficinaColumns
                    : DEFAULT_OFICINA_COLUMNS
                ).filter(
                  (c) =>
                    c.visible &&
                    (features.technicianAndTimeline || c.key !== 'tecnicoResponsavel')
                );
                const sheetCols = cols.length > 0 ? cols : DEFAULT_OFICINA_COLUMNS.filter((c) => c.visible);
                const rows = selectedOrders.map((o) => {
                  const row: Record<string, string> = {};
                  for (const c of sheetCols) {
                    const val = (o as unknown as Record<string, unknown>)[c.key];
                    row[c.label] = val !== undefined && val !== null ? String(val) : '';
                  }
                  return row;
                });
                const ws = XLSX.utils.json_to_sheet(rows);
                const wb = XLSX.utils.book_new();
                XLSX.utils.book_append_sheet(wb, ws, 'Oficina_Concluidas');
                XLSX.writeFile(wb, `Oficina_Concluidas_Selecao_${new Date().toISOString().slice(0, 10)}.xlsx`);
              }}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold flex items-center space-x-1 transition"
              title="Baixar planilha Excel (.xlsx) apenas com os itens selecionados"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Planilha (.xlsx)</span>
            </button>

            {features.refrigerationChecklistAndQr && onOpenBatchQrLabels && (
              <button
                type="button"
                onClick={() => {
                  if (selectedOrders.length > 10) {
                    setInlineError(
                      `O padrão Pimaco 4083 comporta até 10 etiquetas por folha (você selecionou ${selectedOrders.length} linhas). Selecione no máximo 10.`
                    );
                    return;
                  }
                  setInlineError('');
                  onOpenBatchQrLabels(selectedOrders);
                }}
                className={`px-3 py-1.5 rounded-lg font-bold flex items-center space-x-1 transition ${
                  selectedOrders.length > 10
                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                    : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                }`}
                title="Imprimir etiquetas QR em lote no formato Pimaco 4083 (máx. 10 por folha)"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>Etiquetas Pimaco 4083 ({selectedOrders.length}/10)</span>
              </button>
            )}

            {canDelete && (
              <button
                onClick={() => onBulkDelete(selectedIds)}
                className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-bold flex items-center space-x-1 transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Excluir</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Mobile Cards (< md) */}
      <div className="md:hidden space-y-3" style={{ zoom: tableZoom / 100 } as React.CSSProperties}>
        {currentOrders.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-8 text-center text-slate-400 font-medium border border-slate-100 dark:border-slate-800">
            Nenhuma ordem concluída encontrada.
          </div>
        ) : (
          currentOrders.map(order => {
            const style = getRowSituationStyle(order, situationColors);
            const checked = selectedIds.includes(order.id);
            const attCount = (order.anexos || []).length;
            const rgKey = (order.rg || '').trim().toUpperCase();
            const rgCount = rgKey ? rgCountsMap.get(rgKey) || 0 : 0;

            return (
              <div
                key={order.id}
                style={style.cardStyle}
                className="rounded-2xl p-4 shadow-sm border space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start space-x-2.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSelectRow(order.id)}
                      className="mt-1 accent-emerald-600 w-4 h-4"
                    />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold px-2 py-0.5 rounded bg-sky-100 text-sky-800">
                          {order.cdd || '-'}
                        </span>
                        <span className="text-xs font-bold text-emerald-700">
                          Fim: {order.dataFinalizacao || order.dataAvaliacao || '-'}
                        </span>
                      </div>
                      <h4 className="font-bold text-slate-900 text-sm mt-1">
                        {order.marca || '-'} <span className="font-medium text-slate-600">{order.modelo}</span>
                      </h4>
                    </div>
                  </div>
                  <span
                    style={style.badgeStyle}
                    className="text-[11px] font-bold px-2 py-1 rounded-lg shrink-0"
                  >
                    {order.statusOS}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs bg-white/80 p-2.5 rounded-xl border border-slate-200/70">
                  <div>
                    <span className="block text-[10px] font-bold text-slate-400 uppercase">OS Orçamento</span>
                    <span className="font-mono font-bold text-amber-700">{order.osOrcamento || '-'}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] font-bold text-slate-400 uppercase">OS Reprocesso</span>
                    <span className="font-mono font-bold text-indigo-700">{order.osReprocesso || '-'}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] font-bold text-slate-400 uppercase">RG</span>
                    <div className="flex items-center gap-1 flex-wrap">
                      <span className="font-mono text-slate-700">{order.rg || '-'}</span>
                      {features.rgHistory && onOpenRgHistory && order.rg && rgCount > 1 && (
                        <button
                          type="button"
                          onClick={() => onOpenRgHistory(order.rg, order.id)}
                          className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800"
                        >
                          {rgCount}x
                        </button>
                      )}
                    </div>
                  </div>
                  <div>
                    <span className="block text-[10px] font-bold text-slate-400 uppercase">Parecer</span>
                    <span className="font-bold text-slate-800">{order.parecerTecnico || '-'}</span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-slate-200/70">
                  <span className="text-[11px] font-semibold text-slate-500 flex items-center space-x-1">
                    <Paperclip className="w-3.5 h-3.5" />
                    <span>{attCount}/7 anexos</span>
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    {features.whatsappQuickShare && onOpenWhatsApp && (
                      <button
                        onClick={() => onOpenWhatsApp(order)}
                        className="p-2 bg-emerald-50 border border-emerald-200 hover:bg-emerald-600 hover:text-white text-emerald-700 rounded-lg"
                        title="WhatsApp"
                      >
                        <MessageCircle className="w-4 h-4" />
                      </button>
                    )}
                    {features.refrigerationChecklistAndQr && onOpenQrLabel && (
                      <button
                        onClick={() => onOpenQrLabel(order)}
                        className="p-2 bg-white border border-slate-200 hover:bg-slate-800 hover:text-white text-slate-700 rounded-lg"
                        title="Etiqueta QR"
                      >
                        <QrCode className="w-4 h-4" />
                      </button>
                    )}
                    {canReopen && (
                      <button
                        onClick={() => onReopen(order)}
                        className="px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-amber-500 hover:text-white text-slate-700 rounded-lg text-xs font-bold flex items-center space-x-1"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reabrir</span>
                      </button>
                    )}
                    <button
                      onClick={() => onViewSummary(order)}
                      className="p-2 bg-white border border-slate-200 hover:bg-emerald-600 hover:text-white text-slate-700 rounded-lg"
                      title="Ver Resumo"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    {canEdit && (
                      <button
                        onClick={() => onEdit(order)}
                        className="p-2 bg-white border border-slate-200 hover:bg-amber-500 hover:text-white text-slate-700 rounded-lg"
                        title="Editar"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                    )}
                    {canDelete && (
                      <button
                        onClick={() => onDelete(order.id)}
                        className="p-2 bg-white border border-slate-200 hover:bg-rose-500 hover:text-white text-slate-700 rounded-lg"
                        title="Excluir"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Desktop Table (>= md) — padrão Controle de Estoque */}
      {(() => {
        const activeColumns: OficinaColumnConfig[] = (
          config.oficinaColumns && config.oficinaColumns.length > 0
            ? config.oficinaColumns
            : DEFAULT_OFICINA_COLUMNS
        ).filter(
          (c) =>
            c.visible &&
            (features.technicianAndTimeline || c.key !== 'tecnicoResponsavel')
        );
        const tableCols =
          activeColumns.length > 0
            ? activeColumns
            : DEFAULT_OFICINA_COLUMNS.filter((c) => c.visible);

        const renderHeaderCol = (col: OficinaColumnConfig) => {
          const sortable = col.key !== 'resumoPecas' && col.key !== 'observacoes' && col.key !== 'temperaturaFinal';
          let extraCls = '';
          if (col.key === 'osOrcamento') {
            extraCls = 'bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300';
          } else if (col.key === 'osReprocesso') {
            extraCls = 'bg-indigo-50/70 dark:bg-indigo-950/30 text-indigo-800 dark:text-indigo-300';
          }
          return (
            <th
              key={col.key}
              onClick={sortable ? () => handleSort(col.key) : undefined}
              className={`py-2.5 px-2 ${sortable ? 'cursor-pointer hover:text-slate-900 dark:hover:text-white select-none' : ''} whitespace-nowrap ${extraCls}`}
            >
              <div className="flex items-center space-x-1">
                <span>{col.label}</span>
                {sortable && <SortIcon field={col.key} />}
              </div>
            </th>
          );
        };

        const renderFilterCol = (col: OficinaColumnConfig) => {
          switch (col.key) {
            case 'dataAvaliacao':
              return (
                <th key={col.key} className="p-1.5">
                  <input
                    type="text"
                    placeholder="Aval..."
                    value={filterDataAval}
                    onChange={e => { setFilterDataAval(e.target.value); setCurrentPage(1); }}
                    className="w-16 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1.5 py-1 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-blue-500"
                  />
                </th>
              );
            case 'dataFinalizacao':
              return (
                <th key={col.key} className="p-1.5">
                  <input
                    type="text"
                    placeholder="Fim..."
                    value={filterDataFinal}
                    onChange={e => { setFilterDataFinal(e.target.value); setCurrentPage(1); }}
                    className="w-20 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1.5 py-1 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-blue-500"
                  />
                </th>
              );
            case 'cdd':
              return (
                <th key={col.key} className="p-1.5">
                  <select
                    value={filterCDD}
                    onChange={e => { setFilterCDD(e.target.value); setCurrentPage(1); }}
                    className="w-24 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Todos</option>
                    {uniqueValues.cdds.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </th>
              );
            case 'osOrcamento':
              return (
                <th key={col.key} className="p-1.5">
                  <input
                    type="text"
                    placeholder="Orç..."
                    value={filterOS}
                    onChange={e => { setFilterOS(e.target.value); setCurrentPage(1); }}
                    className="w-24 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-2 py-1 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-blue-500"
                  />
                </th>
              );
            case 'osReprocesso':
              return (
                <th key={col.key} className="p-1.5">
                  <input
                    type="text"
                    placeholder="Reproc..."
                    value={filterReprocesso}
                    onChange={e => { setFilterReprocesso(e.target.value); setCurrentPage(1); }}
                    className="w-24 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-2 py-1 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-blue-500"
                  />
                </th>
              );
            case 'rg':
              return (
                <th key={col.key} className="p-1.5">
                  <input
                    type="text"
                    placeholder="RG..."
                    value={filterRG}
                    onChange={e => { setFilterRG(e.target.value); setCurrentPage(1); }}
                    className="w-28 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-2 py-1 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-blue-500"
                  />
                </th>
              );
            case 'marca':
              return (
                <th key={col.key} className="p-1.5">
                  <select
                    value={filterMarca}
                    onChange={e => { setFilterMarca(e.target.value); setCurrentPage(1); }}
                    className="w-28 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Todas</option>
                    {uniqueValues.marcas.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                </th>
              );
            case 'modelo':
              return (
                <th key={col.key} className="p-1.5">
                  <input
                    type="text"
                    placeholder="Modelo..."
                    value={filterModelo}
                    onChange={e => { setFilterModelo(e.target.value); setCurrentPage(1); }}
                    className="w-24 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-2 py-1 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-blue-500"
                  />
                </th>
              );
            case 'parecerTecnico':
              return (
                <th key={col.key} className="p-1.5">
                  <select
                    value={filterParecer}
                    onChange={e => { setFilterParecer(e.target.value); setCurrentPage(1); }}
                    className="w-28 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Todos</option>
                    {uniqueValues.pareceres.map(p => <option key={p} value={p}>{p}</option>)}
                  </select>
                </th>
              );
            case 'statusChecklist':
              return (
                <th key={col.key} className="p-1.5">
                  <select
                    value={filterChecklist}
                    onChange={e => { setFilterChecklist(e.target.value); setCurrentPage(1); }}
                    className="w-20 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Todos</option>
                    {uniqueValues.checklists.map(sc => <option key={sc} value={sc}>{sc}</option>)}
                  </select>
                </th>
              );
            case 'statusOS':
              return (
                <th key={col.key} className="p-1.5">
                  <select
                    value={filterStatusOS}
                    onChange={e => { setFilterStatusOS(e.target.value); setCurrentPage(1); }}
                    className="w-24 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Todos</option>
                    {uniqueValues.statusList.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </th>
              );
            case 'situacaoAtual':
              return (
                <th key={col.key} className="p-1.5">
                  <select
                    value={filterSituacao}
                    onChange={e => { setFilterSituacao(e.target.value); setCurrentPage(1); }}
                    className="w-24 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Todas</option>
                    {uniqueValues.situacoes.map(sit => <option key={sit} value={sit}>{sit}</option>)}
                  </select>
                </th>
              );
            case 'tecnicoResponsavel':
              return (
                <th key={col.key} className="p-1.5">
                  <select
                    value={filterTecnico}
                    onChange={e => { setFilterTecnico(e.target.value); setCurrentPage(1); }}
                    className="w-24 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Todos</option>
                    {uniqueValues.tecnicos.map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                </th>
              );
            default:
              return <th key={col.key} className="p-1.5"></th>;
          }
        };

        const renderBodyCell = (
          order: ServiceOrder,
          col: OficinaColumnConfig,
          rowStyle: ReturnType<typeof getRowSituationStyle>,
          rgCount: number
        ) => {
          switch (col.key) {
            case 'dataAvaliacao':
              return (
                <td key={col.key} className="py-2 px-2 text-slate-600 whitespace-nowrap">
                  {renderInlineInput(order, 'dataAvaliacao', <span>{order.dataAvaliacao || '-'}</span>, 'w-16')}
                </td>
              );
            case 'dataFinalizacao':
              return (
                <td key={col.key} className="py-2 px-2 font-bold text-emerald-800 whitespace-nowrap">
                  {renderInlineInput(
                    order,
                    'dataFinalizacao',
                    <span>{order.dataFinalizacao || order.dataAvaliacao || '-'}</span>,
                    'w-20'
                  )}
                </td>
              );
            case 'cdd':
              return (
                <td key={col.key} className="py-2 px-2 whitespace-nowrap">
                  {renderInlineSelect(
                    order,
                    'cdd',
                    config.cdds,
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-white/80 text-indigo-800 border border-indigo-200">
                      {order.cdd || '-'}
                    </span>
                  )}
                </td>
              );
            case 'osOrcamento':
              return (
                <td key={col.key} className="py-2 px-2 font-mono font-bold text-amber-800 whitespace-nowrap">
                  {renderInlineInput(order, 'osOrcamento', <span>{order.osOrcamento || '-'}</span>, 'w-24')}
                </td>
              );
            case 'osReprocesso':
              return (
                <td key={col.key} className="py-2 px-2 font-mono font-bold text-indigo-700 whitespace-nowrap">
                  {renderInlineInput(order, 'osReprocesso', <span>{order.osReprocesso || '-'}</span>, 'w-24')}
                </td>
              );
            case 'rg':
              return (
                <td key={col.key} className="py-2 px-2 font-mono text-slate-700 whitespace-nowrap">
                  <div className="flex items-center space-x-1">
                    {renderInlineInput(order, 'rg', <span>{order.rg || '-'}</span>, 'w-28')}
                    {features.rgHistory && onOpenRgHistory && order.rg && (
                      <button
                        type="button"
                        onClick={() => onOpenRgHistory(order.rg, order.id)}
                        title={`Ver prontuário deste RG (${rgCount} registro(s))`}
                        className={`px-1 py-0.5 rounded text-[10px] font-sans font-extrabold inline-flex items-center space-x-0.5 transition ${
                          rgCount > 1
                            ? 'bg-amber-100 text-amber-900 border border-amber-300 hover:bg-amber-500 hover:text-white'
                            : 'text-slate-400 hover:text-indigo-700 hover:bg-indigo-50'
                        }`}
                      >
                        <History className="w-3 h-3" />
                        {rgCount > 1 && <span>{rgCount}</span>}
                      </button>
                    )}
                  </div>
                </td>
              );
            case 'marca':
              return (
                <td key={col.key} className="py-2 px-2 font-bold text-slate-900 max-w-[130px]">
                  {renderInlineSelect(
                    order,
                    'marca',
                    config.marcas,
                    <span className="block truncate" title={order.marca}>
                      {order.marca || '-'}
                    </span>
                  )}
                </td>
              );
            case 'modelo':
              return (
                <td key={col.key} className="py-2 px-2 text-slate-700 max-w-[120px]">
                  {renderInlineInput(
                    order,
                    'modelo',
                    <span className="block truncate" title={order.modelo}>
                      {order.modelo || '-'}
                    </span>,
                    'w-24'
                  )}
                </td>
              );
            case 'parecerTecnico':
              return (
                <td key={col.key} className="py-2 px-2 whitespace-nowrap">
                  {renderInlineSelect(
                    order,
                    'parecerTecnico',
                    config.pareceres,
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-white/80 text-slate-800 border border-slate-200">
                      {order.parecerTecnico || '-'}
                    </span>
                  )}
                </td>
              );
            case 'statusChecklist':
              return (
                <td key={col.key} className="py-2 px-2 whitespace-nowrap text-[11px] font-semibold text-slate-700">
                  {renderInlineSelect(
                    order,
                    'statusChecklist',
                    config.statusChecklistList,
                    <span>{order.statusChecklist || '-'}</span>
                  )}
                </td>
              );
            case 'statusOS':
              return (
                <td key={col.key} className="py-2 px-2 whitespace-nowrap">
                  {renderInlineSelect(
                    order,
                    'statusOS',
                    config.statusList,
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-white/85 text-emerald-900 border border-emerald-300">
                      {order.statusOS || '-'}
                    </span>
                  )}
                </td>
              );
            case 'situacaoAtual':
              return (
                <td key={col.key} className="py-2 px-2 whitespace-nowrap">
                  {renderInlineSelect(
                    order,
                    'situacaoAtual',
                    config.situacoes,
                    <span
                      style={rowStyle.badgeStyle}
                      className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold"
                    >
                      {order.situacaoAtual || 'CONCLUIDO'}
                    </span>
                  )}
                </td>
              );
            case 'tecnicoResponsavel':
              return (
                <td key={col.key} className="py-2 px-2 whitespace-nowrap text-[11px] font-bold text-indigo-800">
                  {renderInlineSelect(
                    order,
                    'tecnicoResponsavel',
                    config.technicians || DEFAULT_TECHNICIANS,
                    <span>{order.tecnicoResponsavel || '-'}</span>
                  )}
                </td>
              );
            case 'resumoPecas':
              return (
                <td key={col.key} className="py-2 px-2 text-slate-600 max-w-[180px]">
                  {renderInlineInput(
                    order,
                    'resumoPecas',
                    <span className="block truncate" title={order.resumoPecas}>
                      {order.resumoPecas || '-'}
                    </span>,
                    'w-40'
                  )}
                </td>
              );
            case 'observacoes':
              return (
                <td key={col.key} className="py-2 px-2 text-slate-600 max-w-[180px]">
                  {renderInlineInput(
                    order,
                    'observacoes',
                    <span className="block truncate" title={order.observacoes}>
                      {order.observacoes || '-'}
                    </span>,
                    'w-40'
                  )}
                </td>
              );
            case 'temperaturaFinal':
              return (
                <td key={col.key} className="py-2 px-2 text-slate-700 font-mono whitespace-nowrap">
                  {renderInlineInput(
                    order,
                    'temperaturaFinal',
                    <span>{order.temperaturaFinal || '-'}</span>,
                    'w-16'
                  )}
                </td>
              );
            default:
              return <td key={col.key} className="py-2 px-2">-</td>;
          }
        };

        return (
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse" style={{ zoom: tableZoom / 100 } as React.CSSProperties}>
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 text-[11px] uppercase tracking-wider font-semibold">
                <th className="py-2.5 px-2.5 w-8 text-center">
                  <input
                    type="checkbox"
                    checked={allCurrentPageSelected}
                    onChange={toggleSelectPage}
                    title="Selecionar todos desta página"
                    className="accent-blue-600 w-4 h-4 cursor-pointer"
                  />
                </th>
                {tableCols.map(renderHeaderCol)}
                <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Ações</th>
              </tr>

              {/* Filter Row */}
              <tr className="bg-slate-100/80 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs">
                <th className="p-1.5"></th>
                {tableCols.map(renderFilterCol)}
                <th className="p-1.5"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 text-xs font-medium text-slate-700">
              {currentOrders.length === 0 ? (
                <tr>
                  <td
                    colSpan={tableCols.length + 2}
                    className="text-center py-12 text-slate-400 font-medium text-sm"
                  >
                    Nenhuma ordem concluída encontrada.
                  </td>
                </tr>
              ) : (
                currentOrders.map(order => {
                  const rowStyle = getRowSituationStyle(order, situationColors);
                  const isChecked = selectedIds.includes(order.id);
                  const attCount = (order.anexos || []).length;
                  const rgKey = (order.rg || '').trim().toUpperCase();
                  const rgCount = rgKey ? rgCountsMap.get(rgKey) || 0 : 0;

                  return (
                    <tr
                      key={order.id}
                      style={rowStyle.rowStyle}
                      className={`transition ${
                        isChecked ? 'ring-2 ring-inset ring-emerald-500' : ''
                      }`}
                    >
                      <td
                        onClick={e => {
                          if (e.target === e.currentTarget) toggleSelectRow(order.id);
                        }}
                        className="py-2 px-2.5 text-center cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectRow(order.id)}
                          aria-label={`Selecionar OS ${order.osOrcamento || order.rg}`}
                          className="accent-emerald-600 w-4 h-4 cursor-pointer"
                        />
                      </td>
                      {tableCols.map((col) => renderBodyCell(order, col, rowStyle, rgCount))}
                      <td className="py-2 px-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center space-x-1">
                          {features.whatsappQuickShare && onOpenWhatsApp && (
                            <button
                              onClick={() => onOpenWhatsApp(order)}
                              className="p-1.5 bg-emerald-50 border border-emerald-200 hover:bg-emerald-600 hover:text-white text-emerald-700 rounded-lg transition"
                              title="Enviar / Copiar resumo para WhatsApp"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {features.refrigerationChecklistAndQr && onOpenQrLabel && (
                            <button
                              onClick={() => onOpenQrLabel(order)}
                              className="p-1.5 bg-white/90 border border-slate-200 hover:bg-slate-800 hover:text-white text-slate-700 rounded-lg transition"
                              title="Etiqueta QR Code"
                            >
                              <QrCode className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            onClick={() => onEdit(order)}
                            className={`px-1.5 py-1 rounded-lg text-[11px] font-bold flex items-center space-x-0.5 transition ${
                              attCount > 0
                                ? 'bg-indigo-100 text-indigo-800 hover:bg-indigo-600 hover:text-white'
                                : 'bg-white/80 text-slate-500 border border-slate-200 hover:bg-slate-200'
                            }`}
                            title="Anexos (PDF / Fotos)"
                          >
                            <Paperclip className="w-3 h-3" />
                            <span>{attCount}</span>
                          </button>
                          {canReopen && (
                            <button
                              onClick={() => onReopen(order)}
                              className="p-1.5 bg-white/90 border border-slate-200 hover:bg-amber-500 hover:text-white text-slate-600 rounded-lg transition"
                              title="Reabrir OS (Voltar para Controle Geral)"
                            >
                              <RotateCcw className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            onClick={() => onViewSummary(order)}
                            className="p-1.5 bg-white/90 border border-slate-200 hover:bg-emerald-600 hover:text-white text-slate-600 rounded-lg transition"
                            title="Ver Resumo / Anexos"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {canEdit && (
                            <button
                              onClick={() => onEdit(order)}
                              className="p-1.5 bg-white/90 border border-slate-200 hover:bg-amber-500 hover:text-white text-slate-600 rounded-lg transition"
                              title="Editar Completo"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              onClick={() => onDelete(order.id)}
                              className="p-1.5 bg-white/90 border border-slate-200 hover:bg-rose-500 hover:text-white text-slate-600 rounded-lg transition"
                              title="Excluir"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="bg-slate-50/70 dark:bg-slate-900/50 px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-3 text-xs text-slate-600 dark:text-slate-300 font-medium">
            <span>
              Mostrando {sortedOrders.length > 0 ? startIndex + 1 : 0} a{' '}
              {Math.min(startIndex + itemsPerPage, sortedOrders.length)} de {sortedOrders.length} concluídos
            </span>
            <div className="flex items-center space-x-1.5">
              <span>Por página:</span>
              <select
                value={itemsPerPage}
                onChange={e => {
                  setItemsPerPage(Number(e.target.value));
                  setCurrentPage(1);
                }}
                className="bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none focus:border-blue-500"
              >
                <option value={15}>15</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </div>
          </div>

          <div className="flex items-center space-x-1">
            <button
              onClick={() => setCurrentPage(1)}
              disabled={currentPage === 1}
              className="p-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition"
              title="Primeira Página"
            >
              <ChevronsLeft className="w-4 h-4" />
            </button>
            <button
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="p-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition"
              title="Página Anterior"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            {pageNumbers.map(num => (
              <button
                key={num}
                onClick={() => setCurrentPage(num)}
                style={
                  num === currentPage
                    ? { backgroundColor: 'var(--tec-button-bg)', borderColor: 'var(--tec-button-bg)' }
                    : undefined
                }
                className={`min-w-[30px] h-8 px-2 rounded-lg text-xs font-bold border transition ${
                  num === currentPage
                    ? 'text-white shadow-sm'
                    : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100'
                }`}
              >
                {num}
              </button>
            ))}

            <button
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="p-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition"
              title="Próxima Página"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              onClick={() => setCurrentPage(totalPages)}
              disabled={currentPage === totalPages}
              className="p-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition"
              title="Última Página"
            >
              <ChevronsRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
        );
      })()}
    </div>
  );
};
