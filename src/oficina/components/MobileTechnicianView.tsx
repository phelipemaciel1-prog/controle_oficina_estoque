import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import QRCode from 'qrcode';
import { createWorker } from 'tesseract.js';
import {
  Camera,
  Check,
  CheckCircle2,
  Eye,
  Filter,
  Image as ImageIcon,
  LogOut,
  Printer,
  QrCode as QrCodeIcon,
  RefreshCw,
  ScanBarcode,
  Search,
  Sparkles,
  StopCircle,
  Thermometer,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  captureZoomedOcrCanvas,
  extractRgFocusedText,
  parseScannedQrPayload,
} from '../../lib/ocrRg';
import { playScannerTone, unlockScannerAudio } from '../../lib/scannerAudio';
import type { AuthUser, CatalogItem } from '../../types';
import {
  ATTACHMENT_SLOTS,
  AppConfig,
  AttachmentSlotKey,
  OrderAttachmentMeta,
  ServiceOrder,
  getNowTimestampPtBr,
  getTodayFormatted,
  isOrderCompleted,
} from '../types';
import {
  buildAttachmentFileName,
  deleteAttachmentFile,
  getAttachmentFile,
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

type UnifiedTechItem = {
  key: string;
  rg: string;
  etiqueta: string;
  cdd: string;
  marca: string;
  modelo: string;
  osNumber: string;
  situacao: string;
  parecer: string;
  observacoes: string;
  isStockOnly: boolean;
  order?: ServiceOrder;
  stockEq?: StockMaintenanceEquipment;
  attachmentsCount: number;
  updatedAt: string;
};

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
  const isRestrictedTech = user.role === 'TECNICO';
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

  // Photo viewer state
  const [previewPhoto, setPreviewPhoto] = useState<{
    url: string;
    fileName: string;
    label: string;
  } | null>(null);
  const [loadingPreviewSlot, setLoadingPreviewSlot] = useState<AttachmentSlotKey | null>(null);

  // Scanner state (Camera + OCR + Manual)
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [scanRgInput, setScanRgInput] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraErr, setCameraErr] = useState('');
  const [ocrBusy, setOcrBusy] = useState(false);
  const scanVideoRef = useRef<HTMLVideoElement | null>(null);
  const scanCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scanControlsRef = useRef<IScannerControls | null>(null);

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

  useEffect(() => {
    return () => {
      if (previewPhoto?.url) {
        URL.revokeObjectURL(previewPhoto.url);
      }
    };
  }, [previewPhoto]);

  const stopScanCamera = useCallback(() => {
    try {
      scanControlsRef.current?.stop();
    } catch {
      // ignore
    }
    scanControlsRef.current = null;
    if (scanVideoRef.current?.srcObject) {
      const stream = scanVideoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach((t) => t.stop());
      scanVideoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    if (!isScannerOpen) stopScanCamera();
  }, [isScannerOpen, stopScanCamera]);

  // Form state for active modal
  const [formData, setFormData] = useState<ServiceOrder | null>(null);
  const [originalOs, setOriginalOs] = useState('');

  // Optional quick suggestions for Parecer Técnico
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

  const openOrderRgSet = useMemo(() => {
    const set = new Set<string>();
    for (const o of openOrders) {
      const k = (o.rg || '').trim().toUpperCase();
      if (k) set.add(k);
    }
    return set;
  }, [openOrders]);

  const stockMaintWithoutOs = useMemo(
    () => allStockMaint.filter((eq) => !openOrderRgSet.has((eq.rg || '').trim().toUpperCase())),
    [allStockMaint, openOrderRgSet]
  );

  const adminRgFilterSet = useMemo(() => {
    if (!isRestrictedTech || config.technicianFilterMode !== 'SELECIONADOS') return null;
    return new Set(
      (config.technicianVisibleRgs || [])
        .map((r) => String(r || '').trim().toUpperCase())
        .filter(Boolean)
    );
  }, [isRestrictedTech, config.technicianFilterMode, config.technicianVisibleRgs]);

  const baseItems = useMemo<UnifiedTechItem[]>(() => {
    const list: UnifiedTechItem[] = [];

    for (const o of openOrders) {
      list.push({
        key: `os-${o.id}`,
        rg: o.rg || '',
        etiqueta: o.referenciaAmbev || '',
        cdd: o.cdd || '',
        marca: o.marca || '',
        modelo: o.modelo || '',
        osNumber: o.osOrcamento || o.osReprocesso || '',
        situacao: o.situacaoAtual || 'EM ABERTO',
        parecer: o.parecerTecnico || 'AGUARDANDO DIAGNÓSTICO',
        observacoes: o.observacoes || '',
        isStockOnly: false,
        order: o,
        attachmentsCount: (o.anexos || []).length,
        updatedAt: o.dataAvaliacao || '',
      });
    }

    for (const eq of stockMaintWithoutOs) {
      list.push({
        key: `stock-${eq.rg}`,
        rg: eq.rg || '',
        etiqueta: eq.etiqueta || '',
        cdd: eq.cdd || '',
        marca: eq.logomarca || '',
        modelo: eq.modelo || '',
        osNumber: eq.os || '',
        situacao: 'EM MANUTENÇÃO (ESTOQUE)',
        parecer: eq.tag_comment || 'AGUARDANDO AVALIAÇÃO TÉCNICA',
        observacoes: eq.tag_comment || '',
        isStockOnly: true,
        stockEq: eq,
        attachmentsCount: 0,
        updatedAt: eq.updated_at || eq.data_estoque || '',
      });
    }

    if (!adminRgFilterSet) return list;
    return list.filter((item) => adminRgFilterSet.has(item.rg.trim().toUpperCase()));
  }, [openOrders, stockMaintWithoutOs, adminRgFilterSet]);

  const withOsCount = useMemo(() => baseItems.filter((i) => !i.isStockOnly).length, [baseItems]);
  const stockOnlyCount = useMemo(() => baseItems.filter((i) => i.isStockOnly).length, [baseItems]);

  const unifiedList = useMemo<UnifiedTechItem[]>(() => {
    const q = search.trim().toLowerCase();
    return baseItems.filter((item) => {
      if (filterMode === 'COM_OS' && item.isStockOnly) return false;
      if (filterMode === 'SEM_OS' && !item.isStockOnly) return false;
      if (!q) return true;
      return (
        item.rg.toLowerCase().includes(q) ||
        item.etiqueta.toLowerCase().includes(q) ||
        item.osNumber.toLowerCase().includes(q) ||
        item.cdd.toLowerCase().includes(q) ||
        item.marca.toLowerCase().includes(q) ||
        item.modelo.toLowerCase().includes(q) ||
        item.parecer.toLowerCase().includes(q) ||
        item.observacoes.toLowerCase().includes(q)
      );
    });
  }, [baseItems, search, filterMode]);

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
        parecerTecnico: '',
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

  const applyScannedCode = useCallback(
    (rawCode: string) => {
      const parsed = parseScannedQrPayload(rawCode.trim());
      const target = (parsed.rg || rawCode.trim()).trim();
      if (!target) return;
      playScannerTone('valid');
      setSearch(target);
      stopScanCamera();
      setIsScannerOpen(false);
      setScanRgInput('');

      const exact = baseItems.find(
        (i) =>
          i.rg.trim().toUpperCase() === target.toUpperCase() ||
          i.etiqueta.trim().toUpperCase() === target.toUpperCase()
      );
      if (exact) {
        handleOpenItem(exact);
      }
    },
    [baseItems, stopScanCamera]
  );

  const startScanCamera = async () => {
    unlockScannerAudio();
    stopScanCamera();
    setCameraErr('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraErr('Câmera bloqueada. No celular via Wi-Fi, acesse pelo endereço HTTPS seguro.');
      return;
    }
    try {
      setCameraActive(true);
      const hints = new Map();
      hints.set(DecodeHintType.POSSIBLE_FORMATS, [
        BarcodeFormat.CODE_128,
        BarcodeFormat.CODE_39,
        BarcodeFormat.EAN_13,
        BarcodeFormat.ITF,
        BarcodeFormat.QR_CODE,
      ]);
      const reader = new BrowserMultiFormatReader(hints);
      const controls = await reader.decodeFromConstraints(
        { video: { facingMode: { ideal: 'environment' } } },
        scanVideoRef.current!,
        (result) => {
          if (!result) return;
          const txt = result.getText().trim();
          if (txt) applyScannedCode(txt);
        }
      );
      scanControlsRef.current = controls;
    } catch (err) {
      stopScanCamera();
      setCameraErr(err instanceof Error ? err.message : 'Não foi possível abrir a câmera.');
    }
  };

  const handleOcrCapture = async () => {
    if (!scanVideoRef.current || !scanCanvasRef.current) return;
    unlockScannerAudio();
    setOcrBusy(true);
    setCameraErr('');
    try {
      captureZoomedOcrCanvas(scanVideoRef.current, scanCanvasRef.current, 1.4);
      const worker = await createWorker('eng');
      const { data } = await worker.recognize(scanCanvasRef.current);
      await worker.terminate();
      const extracted = extractRgFocusedText(data.text || '');
      if (!extracted) {
        playScannerTone('not_found');
        setCameraErr('Não foi possível ler o RG na faixa. Aproxime e tente novamente.');
      } else {
        applyScannedCode(extracted);
      }
    } catch (err) {
      playScannerTone('not_found');
      setCameraErr(err instanceof Error ? err.message : 'Falha na leitura OCR.');
    } finally {
      setOcrBusy(false);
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
      setToastMsg(`Foto anexada (${(saveRes.size / 1024).toFixed(0)} KB) e salva com nitidez!`);
      setTimeout(() => setToastMsg(''), 3000);
    } catch {
      setToastMsg('Erro ao comprimir e salvar foto.');
    } finally {
      setUploadingSlot(null);
    }
  };

  const handlePreviewSlotPhoto = async (slot: AttachmentSlotKey, label: string, meta: OrderAttachmentMeta) => {
    if (!formData) return;
    setLoadingPreviewSlot(slot);
    try {
      const rec = await getAttachmentFile(formData.id, slot);
      if (!rec?.blob) {
        setToastMsg('Imagem ainda não sincronizada neste aparelho.');
        setTimeout(() => setToastMsg(''), 2500);
        return;
      }
      if (previewPhoto?.url) URL.revokeObjectURL(previewPhoto.url);
      const url = URL.createObjectURL(rec.blob);
      setPreviewPhoto({ url, fileName: meta.fileName || rec.fileName, label });
    } catch {
      setToastMsg('Não foi possível abrir a imagem.');
      setTimeout(() => setToastMsg(''), 2500);
    } finally {
      setLoadingPreviewSlot(null);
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
      const currentOs = isRestrictedTech ? originalOs : (formData.osOrcamento || '').trim();
      let updatedOrder: ServiceOrder = {
        ...formData,
        osOrcamento: isRestrictedTech ? originalOs : formData.osOrcamento,
        tecnicoResponsavel: formData.tecnicoResponsavel || user.full_name,
      };

      if (forceConclude && !isRestrictedTech) {
        updatedOrder.situacaoAtual = 'CONCLUIDO';
        updatedOrder.statusOS = 'OK';
        updatedOrder.dataFinalizacao = updatedOrder.dataFinalizacao || getTodayFormatted();
      }

      if (!isRestrictedTech && currentOs && currentOs !== originalOs) {
        await renameOrderAttachmentsLocally(updatedOrder.id, originalOs, currentOs, updatedOrder.rg);
        await updateServerOsNumber(updatedOrder.id, originalOs, currentOs, updatedOrder.rg);
        updatedOrder = {
          ...updatedOrder,
          anexos: (updatedOrder.anexos || []).map((a) => ({
            ...a,
            fileName: buildAttachmentFileName(updatedOrder, a.slot, a.fileName),
          })),
          historico: [
            ...(updatedOrder.historico || []),
            {
              at: nowStamp,
              action: 'OS Orçamento alterada',
              detail: `De "${originalOs || '(sem OS)'}" para "${currentOs}" por ${user.full_name}`,
            },
          ],
        };
      }

      await syncTechnicianParecerToServer({
        orderId: updatedOrder.id,
        rg: updatedOrder.rg,
        parecerTecnico: updatedOrder.parecerTecnico,
        situacao: updatedOrder.situacaoAtual,
        observacoes: updatedOrder.observacoes,
        temperaturaFinal: updatedOrder.temperaturaFinal,
      });

      updatedOrder.historico = [
        ...(updatedOrder.historico || []),
        {
          at: nowStamp,
          action: forceConclude && !isRestrictedTech ? `Concluída por ${user.full_name}` : `Atualizada por ${user.full_name}`,
          detail: `Parecer: ${updatedOrder.parecerTecnico || '-'}${!isRestrictedTech && updatedOrder.situacaoAtual ? ` | Situação: ${updatedOrder.situacaoAtual}` : ''}`,
        },
      ];

      onSaveOrder(updatedOrder);
      playScannerTone('valid');
      setToastMsg('Parecer e fotos salvos e sincronizados!');
      setTimeout(() => {
        setToastMsg('');
        setSelectedItem(null);
        setFormData(null);
      }, 1000);
    } catch {
      setToastMsg('Erro ao salvar parecer e fotos.');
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
              <div className="font-bold text-sm leading-tight truncate">Oficina do Técnico</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate flex items-center gap-1.5">
                <span>{user.full_name}</span>
                {adminRgFilterSet && (
                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 text-[10px] font-semibold">
                    <Filter className="w-2.5 h-2.5" />
                    Filtrado ({adminRgFilterSet.size})
                  </span>
                )}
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
              title="Atualizar lista"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            {onExitToFullView && !isRestrictedTech && (
              <button
                type="button"
                onClick={onExitToFullView}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800"
                title="Voltar para visão completa"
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
            placeholder="Pesquisar RG, etiqueta, modelo, OS ou CDD..."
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
        <div className="mt-2 flex items-center gap-1.5 overflow-x-auto pb-0.5 text-[11px] font-semibold">
          <button
            type="button"
            onClick={() => setFilterMode('TODOS')}
            className={`px-3 py-1 rounded-full whitespace-nowrap transition-colors ${
              filterMode === 'TODOS'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            Todos ({baseItems.length})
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
            Com OS ({withOsCount})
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
            Sem OS Manual ({stockOnlyCount})
          </button>
        </div>
      </header>

      {/* Floating feedback toast */}
      {toastMsg && (
        <div className="fixed top-16 left-4 right-4 z-50 p-3 rounded-xl bg-slate-900/95 text-white text-xs font-semibold shadow-2xl flex items-center gap-2 border border-slate-700">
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
                <div className="min-w-0">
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
                        Sem OS
                      </span>
                    )}
                    {item.etiqueta && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-mono text-[10px]">
                        Etiq: {item.etiqueta}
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

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="px-2 py-0.5 rounded-md bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 font-semibold truncate max-w-full">
                  Parecer: {item.parecer || 'Aguardando parecer'}
                </span>
              </div>
            </div>
          ))
        )}
      </main>

      {/* Technician Action Sheet / Modal */}
      {selectedItem && formData && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex flex-col justify-end sm:justify-center p-0 sm:p-4">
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
                  {formData.referenciaAmbev && (
                    <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200">
                      Etiq: {formData.referenciaAmbev}
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-500 truncate mt-0.5">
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
              {/* OS Number: strictly read-only for TECNICO */}
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 uppercase mb-1">
                  Número da OS (Orçamento)
                </label>
                {isRestrictedTech ? (
                  <div className="w-full px-3 py-2 text-sm font-mono font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300">
                    {formData.osOrcamento || 'Sem OS definida (somente leitura)'}
                  </div>
                ) : (
                  <>
                    <input
                      type="text"
                      value={formData.osOrcamento}
                      onChange={(e) => setFormData({ ...formData, osOrcamento: e.target.value })}
                      placeholder="Digite o número da OS manual..."
                      className="w-full px-3 py-2 text-sm font-mono font-semibold rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    {formData.osOrcamento !== originalOs && (
                      <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1">
                        Ao salvar, os anexos serão renomeados para o novo número ({formData.osOrcamento || 'OS'}) e a alteração será registrada no histórico.
                      </p>
                    )}
                  </>
                )}
              </div>

              {/* Parecer Técnico: digitação livre, sem necessidade de seleção */}
              <div className="space-y-1.5">
                <label className="block font-bold text-slate-700 dark:text-slate-300 uppercase">
                  Parecer Técnico (Digite livremente)
                </label>
                <textarea
                  rows={2}
                  value={formData.parecerTecnico}
                  onChange={(e) => setFormData({ ...formData, parecerTecnico: e.target.value })}
                  placeholder="Digite aqui o parecer técnico do equipamento..."
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                {parecerCatalog.length > 0 && (
                  <div className="pt-0.5">
                    <span className="text-[10px] text-slate-400 uppercase font-semibold block mb-1">
                      Atalhos opcionais:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {parecerCatalog.map((p) => {
                        const active = formData.parecerTecnico === p.name;
                        return (
                          <button
                            key={p.name}
                            type="button"
                            onClick={() => setFormData({ ...formData, parecerTecnico: p.name })}
                            className={`px-2 py-1 rounded-lg text-[11px] font-semibold transition border ${
                              active
                                ? 'bg-blue-600 text-white border-blue-600'
                                : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {p.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Situação Atual — oculto para perfil TECNICO */}
              {!isRestrictedTech && (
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
              )}

              {/* 4 Camera Slots with Auto-Compression (<= 98 KB) and Image Preview */}
              <div className="space-y-2 pt-1 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-700 dark:text-slate-300 uppercase text-xs flex items-center gap-1.5">
                    <Camera className="w-4 h-4 text-blue-600" />
                    Fotos da Oficina (até 98 KB / Nitidez mantida)
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {ATTACHMENT_SLOTS.map((slotDef) => {
                    const existing = (formData.anexos || []).find((a) => a.slot === slotDef.key);
                    const isUploading = uploadingSlot === slotDef.key;
                    const isLoadingPreview = loadingPreviewSlot === slotDef.key;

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
                          <label className="flex-1 py-1.5 px-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-center font-bold text-[11px] cursor-pointer flex items-center justify-center gap-1 shadow-sm active:scale-95 transition">
                            <Camera className="w-3.5 h-3.5" />
                            <span>{isUploading ? 'Salvando...' : existing ? 'Trocar' : 'Foto'}</span>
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

                          <label
                            className="p-1.5 bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer hover:bg-slate-200 transition"
                            title="Escolher da galeria"
                          >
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
                              disabled={isLoadingPreview}
                              onClick={() => handlePreviewSlotPhoto(slotDef.key, slotDef.label, existing)}
                              className="p-1.5 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 rounded-lg hover:bg-emerald-100"
                              title="Visualizar foto"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          )}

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
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 uppercase mb-1 flex items-center gap-1">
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
                    readOnly={isRestrictedTech}
                    value={formData.tecnicoResponsavel || user.full_name}
                    onChange={(e) => setFormData({ ...formData, tecnicoResponsavel: e.target.value })}
                    className={`w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs ${
                      isRestrictedTech
                        ? 'bg-slate-100 dark:bg-slate-800/60 text-slate-500'
                        : 'bg-white dark:bg-slate-800'
                    }`}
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
                  placeholder="Observações extras..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
              </div>
            </div>

            {/* Sheet Footer: TECNICO não pode concluir a OS */}
            <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveModal(false)}
                className="flex-1 py-3 px-4 rounded-xl text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-md disabled:opacity-50 active:scale-95 transition"
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
              >
                <Check className="w-4 h-4" />
                <span>{saving ? 'Salvando...' : 'Salvar Parecer e Fotos'}</span>
              </button>

              {!isRestrictedTech && (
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
              )}
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Image Lightbox */}
      {previewPhoto && (
        <div
          className="fixed inset-0 z-[70] bg-slate-950/90 flex flex-col items-center justify-center p-4"
          onClick={() => setPreviewPhoto(null)}
        >
          <div
            className="w-full max-w-lg bg-slate-900 rounded-2xl border border-slate-700 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 flex items-center justify-between border-b border-slate-800 text-white">
              <div className="min-w-0">
                <div className="font-bold text-xs uppercase text-blue-400">{previewPhoto.label}</div>
                <div className="text-[11px] font-mono text-slate-300 truncate">{previewPhoto.fileName}</div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-2 bg-black flex items-center justify-center max-h-[75vh] overflow-auto">
              <img
                src={previewPhoto.url}
                alt={previewPhoto.fileName}
                className="max-w-full max-h-[70vh] object-contain rounded-lg"
              />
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

      {/* Scanner Modal (Câmera QR/Barras + OCR + Digitação) */}
      {isScannerOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-sm w-full p-5 space-y-3 shadow-2xl border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <span className="font-bold text-sm flex items-center gap-1.5 text-slate-900 dark:text-white">
                <ScanBarcode className="w-4 h-4 text-blue-600" />
                Localizar por Câmera ou RG
              </span>
              <button
                type="button"
                onClick={() => {
                  stopScanCamera();
                  setIsScannerOpen(false);
                }}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {!cameraActive ? (
              <button
                type="button"
                onClick={startScanCamera}
                className="w-full py-2.5 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center justify-center gap-2 shadow"
              >
                <Camera className="w-4 h-4" />
                <span>Abrir Câmera (QR, Barras ou Placa RG)</span>
              </button>
            ) : (
              <div className="space-y-2">
                <div className="relative rounded-xl overflow-hidden bg-black">
                  <video ref={scanVideoRef} className="w-full max-h-56 object-cover" muted playsInline />
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="w-4/5 h-14 border-2 border-emerald-400 rounded-lg shadow-[0_0_0_9999px_rgba(0,0,0,0.3)]" />
                  </div>
                  <canvas ref={scanCanvasRef} className="hidden" />
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={ocrBusy}
                    onClick={handleOcrCapture}
                    className="flex-1 py-2 px-3 rounded-xl bg-emerald-600 text-white font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{ocrBusy ? 'Lendo RG...' : 'Ler Placa (OCR)'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={stopScanCamera}
                    className="px-3 py-2 rounded-xl bg-slate-700 text-white font-bold text-xs flex items-center gap-1"
                  >
                    <StopCircle className="w-3.5 h-3.5" />
                    <span>Parar</span>
                  </button>
                </div>
              </div>
            )}

            {cameraErr && (
              <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-[11px]">
                {cameraErr}
              </div>
            )}

            <input
              type="text"
              value={scanRgInput}
              onChange={(e) => setScanRgInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && scanRgInput.trim()) {
                  applyScannedCode(scanRgInput);
                }
              }}
              placeholder="Ou digite o RG / Etiqueta..."
              className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            />
            <button
              type="button"
              onClick={() => {
                if (scanRgInput.trim()) applyScannedCode(scanRgInput);
              }}
              className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs shadow"
            >
              Buscar Equipamento
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
