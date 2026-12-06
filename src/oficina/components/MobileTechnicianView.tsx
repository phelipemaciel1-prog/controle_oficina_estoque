import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertCircle,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  FolderOpen,
  Image as ImageIcon,
  LogOut,
  Plus,
  Printer,
  QrCode as QrCodeIcon,
  RefreshCw,
  ScanBarcode,
  Search,
  Thermometer,
  Trash2,
  Upload,
  Volume2,
  Wrench,
  X,
} from 'lucide-react';
import { playScannerTone } from '../../lib/scannerAudio';
import type { AuthUser, CatalogItem } from '../../types';
import {
  ATTACHMENT_SLOTS,
  AppConfig,
  AttachmentSlotKey,
  DEFAULT_SITUATION_COLORS,
  OrderAttachmentMeta,
  ServiceOrder,
  getNowTimestampPtBr,
  getTodayFormatted,
  isOrderCompleted,
} from '../types';
import {
  buildAttachmentFileName,
  deleteAttachmentFile,
  renameOrderAttachmentsLocally,
  saveAttachmentFile,
} from '../utils/attachmentsDb';
import {
  StockMaintenanceEquipment,
  syncTechnicianParecerToServer,
  updateServerOsNumber,
} from '../utils/networkSync';

interface MobileTechnicianViewProps {
  user: AuthUser;
  orders: ServiceOrder[];
  stockMaintenance?: StockMaintenanceEquipment[];
  stockMaintenanceEquipments?: StockMaintenanceEquipment[];
  config: AppConfig;
  catalogs: CatalogItem[];
  onSaveOrder: (order: ServiceOrder) => void;
  onRefresh: () => void;
  onExitToFullView?: () => void;
  onLogout?: () => void;
}

export const MobileTechnicianView: React.FC<MobileTechnicianViewProps> = ({
  user,
  orders,
  stockMaintenance = [],
  stockMaintenanceEquipments = [],
  config,
  catalogs,
  onSaveOrder,
  onRefresh,
  onExitToFullView,
  onLogout,
}) => {
  const allStockMaint = stockMaintenance.length > 0 ? stockMaintenance : stockMaintenanceEquipments;
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'TODOS' | 'COM_OS' | 'SEM_OS'>('TODOS');
  const [selectedItem, setSelectedItem] = useState<{
    order?: ServiceOrder;
    stockEq?: StockMaintenanceEquipment;
  } | null>(null);

  const [saving, setSaving] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [uploadingSlot, setUploadingSlot] = useState<AttachmentSlotKey | null>(null);

  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [scanRgInput, setScanRgInput] = useState('');
  const [qrModalItem, setQrModalItem] = useState<UnifiedTechItem | null>(null);
  const [qrCodeUrl, setQrCodeUrl] = useState('');

  useEffect(() => {
    if (qrModalItem) {
      playScannerTone('valid');
      const payload = `RG:${qrModalItem.rg}|OS:${qrModalItem.osNumber || '-'}|CDD:${qrModalItem.cdd}|Marca:${qrModalItem.marca}|Modelo:${qrModalItem.modelo}`;
      QRCode.toDataURL(payload, { width: 280, margin: 2 })
        .then((url) => setQrCodeUrl(url))
        .catch(() => setQrCodeUrl(''));
    }
  }, [qrModalItem]);

  // Form state for active modal
  const [formData, setFormData] = useState<ServiceOrder | null>(null);
  const [originalOs, setOriginalOs] = useState('');

  // Catalog options
  const parecerCatalog = useMemo(() => {
    const fromCat = catalogs
      .filter((c) => c.catalog_type === 'OFICINA_PARECER' && c.is_active)
      .map((c) => ({ name: c.name, color: c.color }));
    if (fromCat.length > 0) return fromCat;
    return (config.pareceres || [
      'AGUARDANDO DIAGNÓSTICO',
      'REPARO CONCLUÍDO',
      'AGUARDANDO PEÇAS',
      'TESTE FINALIZADO (OK)',
      'CONDENADO / SUCATA',
    ]).map((name) => ({ name, color: '#3B82F6' }));
  }, [catalogs, config.pareceres]);

  const situacaoCatalog = useMemo(() => {
    const fromCat = catalogs
      .filter((c) => c.catalog_type === 'OFICINA_SITUACAO' && c.is_active)
      .map((c) => ({ name: c.name, color: c.color }));
    if (fromCat.length > 0) return fromCat;
    return (config.situacoes || [
      'EM ABERTO',
      'EM ANDAMENTO',
      'AGUARDANDO PEÇA',
      'PRONTO PARA RETIRADA',
      'CONCLUIDO',
    ]).map((name) => ({ name, color: '#10B981' }));
  }, [catalogs, config.situacoes]);

  // Unified items in maintenance
  const openOrders = useMemo(() => orders.filter((o) => !isOrderCompleted(o)), [orders]);

  const rgsWithOs = useMemo(() => {
    const set = new Set<string>();
    for (const o of orders) {
      if ((o.osOrcamento || '').trim() || (o.osReprocesso || '').trim()) {
        set.add((o.rg || '').trim().toUpperCase());
      }
    }
    return set;
  }, [orders]);

  const stockMaintWithoutOs = useMemo(
    () => allStockMaint.filter((eq) => !rgsWithOs.has((eq.rg || '').trim().toUpperCase())),
    [allStockMaint, rgsWithOs]
  );

  type UnifiedTechItem = {
    key: string;
    rg: string;
    cdd: string;
    marca: string;
    modelo: string;
    osNumber: string;
    situacao: string;
    parecer: string;
    isStockOnly: boolean;
    order?: ServiceOrder;
    stockEq?: StockMaintenanceEquipment;
    attachmentsCount: number;
    updatedAt: string;
  };

  const unifiedList = useMemo<UnifiedTechItem[]>(() => {
    const list: UnifiedTechItem[] = [];

    // 1. Orders from Oficina
    for (const o of openOrders) {
      list.push({
        key: `os-${o.id}`,
        rg: o.rg || '',
        cdd: o.cdd || '',
        marca: o.marca || '',
        modelo: o.modelo || '',
        osNumber: o.osOrcamento || o.osReprocesso || '',
        situacao: o.situacaoAtual || 'EM ABERTO',
        parecer: o.parecerTecnico || 'AGUARDANDO DIAGNÓSTICO',
        isStockOnly: false,
        order: o,
        attachmentsCount: (o.anexos || []).length,
        updatedAt: o.dataAvaliacao || '',
      });
    }

    // 2. Stock items in maintenance without OS
    for (const eq of stockMaintWithoutOs) {
      list.push({
        key: `stock-${eq.rg}`,
        rg: eq.rg || '',
        cdd: eq.cdd || '',
        marca: eq.logomarca || '',
        modelo: eq.modelo || '',
        osNumber: eq.os || '',
        situacao: 'EM MANUTENÇÃO (ESTOQUE)',
        parecer: eq.tag_comment || 'AGUARDANDO ABERTURA DE OS',
        isStockOnly: true,
        stockEq: eq,
        attachmentsCount: 0,
        updatedAt: eq.updated_at || eq.data_estoque || '',
      });
    }

    // Filter
    const q = search.trim().toLowerCase();
    return list.filter((item) => {
      if (filterMode === 'COM_OS' && item.isStockOnly) return false;
      if (filterMode === 'SEM_OS' && !item.isStockOnly) return false;
      if (!q) return true;
      return (
        item.rg.toLowerCase().includes(q) ||
        item.osNumber.toLowerCase().includes(q) ||
        item.cdd.toLowerCase().includes(q) ||
        item.marca.toLowerCase().includes(q) ||
        item.modelo.toLowerCase().includes(q) ||
        item.parecer.toLowerCase().includes(q)
      );
    });
  }, [openOrders, stockMaintWithoutOs, search, filterMode]);

  const handleOpenItem = (item: UnifiedTechItem) => {
    if (item.order) {
      setFormData({ ...item.order });
      setOriginalOs(item.order.osOrcamento || '');
      setSelectedItem({ order: item.order });
    } else if (item.stockEq) {
      const newOrd: ServiceOrder = {
        id: `os-${Date.now()}`,
        dataAvaliacao: item.stockEq.data_estoque || getTodayFormatted(),
        dataFinalizacao: '',
        cdd: item.stockEq.cdd || '',
        osOrcamento: item.stockEq.os || '',
        rg: item.stockEq.rg,
        marca: item.stockEq.logomarca || '',
        modelo: item.stockEq.modelo || '',
        parecerTecnico: 'AGUARDANDO DIAGNÓSTICO',
        statusChecklist: 'PENDENTE',
        osReprocesso: '',
        statusOS: 'ABERTA / ENTRADA',
        pecasObservacao: '',
        referenciaAmbev: item.stockEq.etiqueta || '',
        pecasSelecionadas: [],
        resumoPecas: '',
        observacoes: item.stockEq.tag_comment ? `[Estoque] ${item.stockEq.tag_comment}` : '',
        situacaoAtual: 'EM ABERTO',
        anexos: [],
        tecnicoResponsavel: user.full_name,
        checklistTecnico: [],
        temperaturaFinal: '',
        historico: [{ at: getNowTimestampPtBr(), action: `Atendido no celular por ${user.full_name}` }],
        estoqueBaixado: [],
        stockOrigin: true,
        stockCondicao: item.stockEq.condicao || 'Em manutenção',
      };
      setFormData(newOrd);
      setOriginalOs(item.stockEq.os || '');
      setSelectedItem({ stockEq: item.stockEq });
    }
  };

  const handleAttachCameraOrGallery = async (slot: AttachmentSlotKey, file: File | null) => {
    if (!file || !formData) return;
    setUploadingSlot(slot);
    try {
      const initialFileName = buildAttachmentFileName(formData, slot, file.name);
      const saveRes = await saveAttachmentFile(formData.id, slot, initialFileName, file, formData.rg);

      const newMeta: OrderAttachmentMeta = {
        slot,
        fileName: saveRes.fileName,
        originalName: file.name,
        mimeType: saveRes.mimeType || 'image/jpeg',
        size: saveRes.size,
        uploadedAt: new Date().toISOString(),
      };

      setFormData((prev) => {
        if (!prev) return prev;
        const filtered = (prev.anexos || []).filter((a) => a.slot !== slot);
        return { ...prev, anexos: [...filtered, newMeta] };
      });

      playScannerTone('valid');
      setToastMsg(`Foto anexada (${(saveRes.size / 1024).toFixed(0)} KB) e sincronizada!`);
      setTimeout(() => setToastMsg(''), 3000);
    } catch (err) {
      setToastMsg('Erro ao comprimir e salvar foto.');
    } finally {
      setUploadingSlot(null);
    }
  };

  const handleRemoveSlotPhoto = async (slot: AttachmentSlotKey) => {
    if (!formData) return;
    try {
      await deleteAttachmentFile(formData.id, slot);
      setFormData((prev) => {
        if (!prev) return prev;
        return { ...prev, anexos: (prev.anexos || []).filter((a) => a.slot !== slot) };
      });
      setToastMsg('Foto removida.');
      setTimeout(() => setToastMsg(''), 2500);
    } catch {
      // ignore
    }
  };

  const handleSaveModal = async (forceConclude = false) => {
    if (!formData) return;
    setSaving(true);
    try {
      const nowStamp = getNowTimestampPtBr();
      const currentOs = (formData.osOrcamento || '').trim();
      let updatedOrder = { ...formData };

      if (forceConclude) {
        updatedOrder.situacaoAtual = 'CONCLUIDO';
        updatedOrder.statusOS = 'OK';
        updatedOrder.dataFinalizacao = updatedOrder.dataFinalizacao || getTodayFormatted();
      }

      // 1. If OS number was changed, rename attachments and update stock
      if (originalOs && currentOs && currentOs !== originalOs) {
        await renameOrderAttachmentsLocally(updatedOrder.id, originalOs, currentOs, updatedOrder.rg);
        await updateServerOsNumber(updatedOrder.id, originalOs, currentOs, updatedOrder.rg);
        updatedOrder.historico = [
          ...(updatedOrder.historico || []),
          {
            at: nowStamp,
            action: 'OS Orçamento alterada',
            detail: `De "${originalOs}" para "${currentOs}" por ${user.full_name}`,
          },
        ];
      }

      // 2. Synchronize technician parecer and observations to stock & audit
      await syncTechnicianParecerToServer({
        orderId: updatedOrder.id,
        rg: updatedOrder.rg,
        parecerTecnico: updatedOrder.parecerTecnico,
        situacao: updatedOrder.situacaoAtual,
        observacoes: updatedOrder.observacoes,
        temperaturaFinal: updatedOrder.temperaturaFinal,
      });

      // 3. Update timeline
      updatedOrder.historico = [
        ...(updatedOrder.historico || []),
        {
          at: nowStamp,
          action: forceConclude ? `Concluída por ${user.full_name}` : `Atualizada por ${user.full_name}`,
          detail: `Parecer: ${updatedOrder.parecerTecnico || '-'} | Situação: ${updatedOrder.situacaoAtual || '-'}`,
        },
      ];

      onSaveOrder(updatedOrder);
      playScannerTone('valid');
      setToastMsg('Parecer e fotos sincronizados com sucesso!');
      setTimeout(() => {
        setToastMsg('');
        setSelectedItem(null);
        setFormData(null);
      }, 1200);
    } catch (err) {
      setToastMsg('Erro ao sincronizar parecer.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-20">
      {/* Mobile Top Bar */}
      <header className="sticky top-0 z-30 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 py-3 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center text-white font-bold text-xs shrink-0"
              style={{ backgroundColor: 'var(--tec-button-bg)' }}
            >
              <Wrench className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="font-bold text-sm leading-tight truncate">Painel do Técnico</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span>{user.full_name}</span>
                <span className="text-slate-400">·</span>
                <span className="font-mono text-[10px] text-blue-600 dark:text-blue-400">MÓVEL</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                playScannerTone('valid');
                setIsScannerOpen(true);
              }}
              className="p-2 rounded-lg border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100"
              title="Escanear RG / Código / QR via Câmera"
            >
              <ScanBarcode className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onRefresh}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100"
              title="Atualizar dados"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            {onExitToFullView && (
              <button
                type="button"
                onClick={onExitToFullView}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800"
                title="Ir para visão de mesa completa"
              >
                Completo
              </button>
            )}
            {onLogout && (
              <button
                type="button"
                onClick={onLogout}
                className="p-2 rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30"
                title="Sair"
              >
                <LogOut className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Search bar */}
        <div className="mt-2.5 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Pesquisar RG, OS, Modelo ou CDD..."
            className="w-full pl-9 pr-8 py-2 text-xs font-medium rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 p-0.5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Filter chips */}
        <div className="mt-2 flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-none text-[11px] font-semibold">
          <button
            type="button"
            onClick={() => setFilterMode('TODOS')}
            className={`px-3 py-1 rounded-full whitespace-nowrap transition-colors ${
              filterMode === 'TODOS'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            Todos ({openOrders.length + stockMaintWithoutOs.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('COM_OS')}
            className={`px-3 py-1 rounded-full whitespace-nowrap transition-colors ${
              filterMode === 'COM_OS'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            Com OS Aberta ({openOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('SEM_OS')}
            className={`px-3 py-1 rounded-full whitespace-nowrap transition-colors ${
              filterMode === 'SEM_OS'
                ? 'bg-amber-600 text-white shadow-sm'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            Estoque s/ OS ({stockMaintWithoutOs.length})
          </button>
        </div>
      </header>

      {/* Floating feedback toast */}
      {toastMsg && (
        <div className="fixed top-16 left-4 right-4 z-50 p-3 rounded-xl bg-slate-900/95 text-white text-xs font-semibold shadow-2xl flex items-center gap-2 border border-slate-700 animate-in fade-in slide-in-from-top-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="flex-1">{toastMsg}</span>
        </div>
      )}

      {/* List of Equipments */}
      <main className="p-3.5 space-y-2.5 max-w-xl mx-auto">
        {unifiedList.length === 0 ? (
          <div className="p-8 text-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 text-slate-500 text-xs">
            Nenhum equipamento em manutenção encontrado com os filtros atuais.
          </div>
        ) : (
          unifiedList.map((item) => (
            <div
              key={item.key}
              onClick={() => handleOpenItem(item)}
              className="p-3.5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 active:scale-[0.99] transition shadow-sm space-y-2 cursor-pointer hover:border-blue-400"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100">
                      {item.rg || 'SEM RG'}
                    </span>
                    {item.osNumber ? (
                      <span className="px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 font-mono text-[11px] font-bold">
                        OS: {item.osNumber}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200 text-[10px] font-extrabold uppercase tracking-wide">
                        Estoque s/ OS
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-300 font-medium mt-0.5">
                    {item.marca || 'Marca n/d'} · {item.modelo || 'Modelo n/d'}
                    {item.cdd && <span className="text-slate-400 dark:text-slate-500"> ({item.cdd})</span>}
                  </div>
                </div>

                <div className="shrink-0 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setQrModalItem(item);
                    }}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100"
                    title="Ver e Imprimir QR Code"
                  >
                    <QrCodeIcon className="w-3.5 h-3.5 text-blue-600" />
                  </button>
                  <div className="flex items-center gap-1 text-[11px] font-bold text-slate-500 bg-slate-100 dark:bg-slate-800 px-2 py-1 rounded-lg">
                    <Camera className="w-3.5 h-3.5" />
                    <span>{item.attachmentsCount}/4</span>
                  </div>
                </div>
              </div>

              {/* Status and Parecer badge */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold truncate max-w-[200px]">
                  {item.situacao}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 font-semibold truncate max-w-[200px]">
                  {item.parecer}
                </span>
              </div>
            </div>
          ))
        )}
      </main>

      {/* Technician Action Sheet / Modal */}
      {selectedItem && formData && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex flex-col justify-end sm:justify-center p-0 sm:p-4 animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden max-w-xl w-full mx-auto border border-slate-200 dark:border-slate-800">
            {/* Sheet Header */}
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/80 dark:bg-slate-800/50">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono font-bold text-base text-slate-900 dark:text-white">
                    RG: {formData.rg}
                  </span>
                  <span className="text-xs font-semibold px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300">
                    {formData.cdd || 'Sem CDD'}
                  </span>
                </div>
                <div className="text-xs text-slate-500 truncate">
                  {formData.marca || 'Marca'} · {formData.modelo || 'Modelo'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedItem(null);
                  setFormData(null);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-200/50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Sheet Body */}
            <div className="p-4 overflow-y-auto space-y-4 text-xs flex-1">
              {/* OS Orçamento field */}
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                  Número da OS (Orçamento)
                </label>
                <input
                  type="text"
                  value={formData.osOrcamento}
                  onChange={(e) => setFormData({ ...formData, osOrcamento: e.target.value })}
                  placeholder="Digite o número da OS manual..."
                  className="w-full px-3 py-2 text-sm font-mono font-semibold rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                {originalOs && formData.osOrcamento !== originalOs && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1">
                    Ao salvar, os anexos serão renomeados para o novo número ({formData.osOrcamento || 'OS'}) e a alteração será registrada no histórico.
                  </p>
                )}
              </div>

              {/* Parecer Técnico quick chips */}
              <div className="space-y-1.5">
                <label className="block font-bold text-slate-700 dark:text-slate-300 uppercase">
                  Parecer Técnico
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {parecerCatalog.map((p) => {
                    const active = formData.parecerTecnico === p.name;
                    return (
                      <button
                        key={p.name}
                        type="button"
                        onClick={() => setFormData({ ...formData, parecerTecnico: p.name })}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition border ${
                          active
                            ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                            : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-blue-400'
                        }`}
                      >
                        {p.name}
                      </button>
                    );
                  })}
                </div>
                <input
                  type="text"
                  value={formData.parecerTecnico}
                  onChange={(e) => setFormData({ ...formData, parecerTecnico: e.target.value })}
                  placeholder="Ou digite outro parecer..."
                  className="w-full mt-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              {/* Situação Atual chips */}
              <div className="space-y-1.5">
                <label className="block font-bold text-slate-700 dark:text-slate-300 uppercase">
                  Situação Atual
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {situacaoCatalog.map((s) => {
                    const active = formData.situacaoAtual === s.name;
                    return (
                      <button
                        key={s.name}
                        type="button"
                        onClick={() => setFormData({ ...formData, situacaoAtual: s.name })}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition border ${
                          active
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                            : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-400'
                        }`}
                      >
                        {s.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 4 Camera Slots with Auto-Compression (50-95 KB) */}
              <div className="space-y-2 pt-1 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-700 dark:text-slate-300 uppercase text-xs flex items-center gap-1.5">
                    <Camera className="w-4 h-4 text-blue-600" />
                    Fotos da Oficina (Compressão Leve 50-95 KB)
                  </label>
                  <span className="text-[10px] text-emerald-600 font-semibold">Nitidez mantida</span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {ATTACHMENT_SLOTS.map((slotDef) => {
                    const existing = (formData.anexos || []).find((a) => a.slot === slotDef.key);
                    const isUploading = uploadingSlot === slotDef.key;

                    return (
                      <div
                        key={slotDef.key}
                        className={`p-2.5 rounded-xl border flex flex-col justify-between gap-1.5 ${
                          existing
                            ? 'bg-blue-50/50 dark:bg-blue-950/20 border-blue-300 dark:border-blue-800'
                            : 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <div>
                          <div className="font-bold text-[11px] uppercase text-slate-600 dark:text-slate-300">
                            {slotDef.label}
                          </div>
                          {existing ? (
                            <div className="text-[10px] font-mono text-emerald-700 dark:text-emerald-400 truncate mt-0.5">
                              {(existing.size / 1024).toFixed(0)} KB · Salvo
                            </div>
                          ) : (
                            <div className="text-[10px] text-slate-400 mt-0.5">Sem foto</div>
                          )}
                        </div>

                        <div className="flex items-center gap-1 pt-1">
                          {/* 1-tap Phone Camera button */}
                          <label className="flex-1 py-1.5 px-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-center font-bold text-[11px] cursor-pointer flex items-center justify-center gap-1 shadow-sm active:scale-95 transition">
                            <Camera className="w-3.5 h-3.5" />
                            <span>{isUploading ? 'Salvando...' : existing ? 'Recapturar' : 'Câmera'}</span>
                            <input
                              type="file"
                              accept="image/*"
                              capture="environment"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0] || null;
                                handleAttachCameraOrGallery(slotDef.key, f);
                                e.target.value = '';
                              }}
                            />
                          </label>

                          {/* Gallery file picker button */}
                          <label className="p-1.5 bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer hover:bg-slate-200 transition">
                            <ImageIcon className="w-3.5 h-3.5" />
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0] || null;
                                handleAttachCameraOrGallery(slotDef.key, f);
                                e.target.value = '';
                              }}
                            />
                          </label>

                          {existing && (
                            <button
                              type="button"
                              onClick={() => handleRemoveSlotPhoto(slotDef.key)}
                              className="p-1.5 bg-rose-50 dark:bg-rose-950/50 text-rose-600 rounded-lg"
                              title="Remover foto"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Temperatura final & Observações */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 uppercase mb-1 flex items-center gap-1">
                    <Thermometer className="w-3.5 h-3.5 text-sky-600" />
                    Temp. Final
                  </label>
                  <input
                    type="text"
                    value={formData.temperaturaFinal || ''}
                    onChange={(e) => setFormData({ ...formData, temperaturaFinal: e.target.value })}
                    placeholder="Ex: 3.5 °C"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                    Técnico Resp.
                  </label>
                  <input
                    type="text"
                    value={formData.tecnicoResponsavel || user.full_name}
                    onChange={(e) => setFormData({ ...formData, tecnicoResponsavel: e.target.value })}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                  Observações do Técnico
                </label>
                <textarea
                  rows={2}
                  value={formData.observacoes || ''}
                  onChange={(e) => setFormData({ ...formData, observacoes: e.target.value })}
                  placeholder="Descreva o teste, peças trocadas ou observações..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
              </div>
            </div>

            {/* Sheet Footer with Big Action Buttons */}
            <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveModal(false)}
                className="flex-1 py-3 px-4 rounded-xl text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-md disabled:opacity-50 active:scale-95 transition"
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
              >
                <Check className="w-4 h-4" />
                <span>{saving ? 'Sincronizando...' : 'Salvar Parecer e Fotos'}</span>
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveModal(true)}
                className="py-3 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-1 shadow-md disabled:opacity-50 active:scale-95 transition"
                title="Concluir Ordem de Serviço"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Concluir OS</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* QR Code Modal */}
      {qrModalItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-2xl border border-slate-200 dark:border-slate-800 text-center">
            <div className="flex items-center justify-between">
              <span className="font-bold text-sm text-slate-800 dark:text-slate-200">Etiqueta QR Code</span>
              <button type="button" onClick={() => setQrModalItem(null)} className="p-1 rounded-lg text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200 inline-block mx-auto">
              {qrCodeUrl ? (
                <img src={qrCodeUrl} alt="QR Code" className="w-48 h-48 object-contain mx-auto" />
              ) : (
                <div className="w-48 h-48 flex items-center justify-center text-xs text-slate-400">Gerando QR...</div>
              )}
            </div>
            <div>
              <div className="font-mono font-bold text-base text-slate-900 dark:text-white">RG {qrModalItem.rg}</div>
              <div className="text-xs text-slate-500">{qrModalItem.marca} · {qrModalItem.modelo} {qrModalItem.osNumber && `· OS ${qrModalItem.osNumber}`}</div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  playScannerTone('valid');
                  const win = window.open('', '_blank');
                  if (win) {
                    win.document.write(`<html><head><title>QR RG ${qrModalItem.rg}</title></head><body style="text-align:center;font-family:sans-serif;padding:30px;"><img src="${qrCodeUrl}" style="width:300px;height:300px;"/><h2 style="font-family:monospace;">RG: ${qrModalItem.rg}</h2><p>${qrModalItem.marca} - ${qrModalItem.modelo}</p><script>window.print();</script></body></html>`);
                    win.document.close();
                  }
                }}
                className="flex-1 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow"
              >
                <Printer className="w-4 h-4" />
                <span>Imprimir / PDF</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Scanner Modal */}
      {isScannerOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-2xl border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <span className="font-bold text-sm flex items-center gap-1.5 text-slate-900 dark:text-white">
                <ScanBarcode className="w-4 h-4 text-blue-600" />
                Escanear RG / Código / QR
              </span>
              <button type="button" onClick={() => setIsScannerOpen(false)} className="p-1 rounded-lg text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500">Digite ou escaneie o número do RG ou da etiqueta para localizar imediatamente o equipamento na oficina.</p>
            <input
              type="text"
              autoFocus
              value={scanRgInput}
              onChange={(e) => setScanRgInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && scanRgInput.trim()) {
                  playScannerTone('valid');
                  setSearch(scanRgInput.trim());
                  setIsScannerOpen(false);
                  setScanRgInput('');
                }
              }}
              placeholder="Digite o RG (ex: 12345)..."
              className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            />
            <button
              type="button"
              onClick={() => {
                if (scanRgInput.trim()) {
                  playScannerTone('valid');
                  setSearch(scanRgInput.trim());
                  setIsScannerOpen(false);
                  setScanRgInput('');
                }
              }}
              className="w-full py-2.5 rounded-xl bg-blue-600 text-white font-bold text-xs shadow"
            >
              Buscar Equipamento
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
