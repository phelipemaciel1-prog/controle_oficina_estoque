import React, { useState, useEffect, useMemo, useRef } from 'react';
import { apiFetch } from '../../lib/api';
import type { Equipment } from '../../types';
import {
  ServiceOrder,
  AppConfig,
  AttachmentSlotKey,
  ATTACHMENT_SLOTS,
  OrderAttachmentMeta,
  DEFAULT_TECHNICIANS,
  DEFAULT_REFRIGERATION_CHECKLIST,
  getTodayFormatted,
  getNowTimestampPtBr,
  getEffectiveFeatures,
  getOrderOpenDays,
  parseBrDateToDate,
  isOrderCompleted,
} from '../types';
import { findOrderBudgetDuplicates, normalizeOrderRg } from '../utils/orderIntegration';
import { getStockOrderFields, type StockOrderFields } from '../utils/stockOrderFields';
import {
  buildAttachmentFileName,
  saveAttachmentFile,
  deleteAttachmentFile,
  getAttachmentFile,
  extractDroppedFile,
  extractPastedFileFromClipboard,
  readClipboardApiImage,
  getLinkedLocalFolder,
} from '../utils/attachmentsDb';
import { DateInput } from './DateInput';
import {
  X,
  Check,
  Search,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Paperclip,
  Eye,
  Trash2,
  Download,
  Upload,
  FolderOpen,
  ClipboardPaste,
  History,
  MessageCircle,
  QrCode,
  Thermometer,
  Clock,
} from 'lucide-react';

interface OrderModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (order: ServiceOrder) => void;
  onRequestMerge: (order: ServiceOrder, candidates: ServiceOrder[]) => void;
  initialOrder?: ServiceOrder | null;
  existingOrders: ServiceOrder[];
  partsList: string[];
  config: AppConfig;
  onOpenAttachment: (orderId: string, meta: OrderAttachmentMeta) => void;
  onOpenFolderForSlot?: (
    slot: AttachmentSlotKey,
    onPicked: (file: File) => void
  ) => void;
  onOpenFolderManager?: () => void;
  onOpenRgHistory?: (rg: string, currentOrderId?: string) => void;
  onOpenQrLabel?: (order: ServiceOrder) => void;
  onOpenWhatsApp?: (order: ServiceOrder) => void;
  canEdit?: boolean;
  canConclude?: boolean;
}

function mergeOptions(list: string[], currentValue?: string): string[] {
  const clean = (currentValue || '').trim();
  if (!clean) return list;
  if (list.some(item => item.toUpperCase() === clean.toUpperCase())) return list;
  return [clean, ...list];
}

function normalizeStockLookupRg(value: string): string {
  return value.trim().replace(/[^a-z0-9]/gi, '').toUpperCase();
}

export const OrderModal: React.FC<OrderModalProps> = ({
  isOpen,
  onClose,
  onSave,
  onRequestMerge,
  initialOrder,
  existingOrders,
  partsList,
  config,
  onOpenAttachment,
  onOpenFolderForSlot,
  onOpenFolderManager,
  onOpenRgHistory,
  onOpenQrLabel,
  onOpenWhatsApp,
  canEdit = true,
  canConclude = true,
}) => {
  const createEmptyOrder = (): ServiceOrder => ({
    id: `os-${Date.now()}`,
    dataAvaliacao: getTodayFormatted(),
    dataFinalizacao: '',
    cdd: '',
    osOrcamento: '',
    rg: '',
    marca: '',
    modelo: '',
    parecerTecnico: '',
    statusChecklist: '',
    osReprocesso: '',
    statusOS: '',
    pecasObservacao: '',
    referenciaAmbev: '',
    pecasSelecionadas: [],
    resumoPecas: '',
    observacoes: '',
    situacaoAtual: '',
    anexos: [],
    tecnicoResponsavel: '',
    checklistTecnico: [],
    temperaturaFinal: '',
    historico: [],
    estoqueBaixado: [],
  });

  const [formData, setFormData] = useState<ServiceOrder>(createEmptyOrder);
  const [partSearch, setPartSearch] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [attachNotice, setAttachNotice] = useState('');
  const [uploadingSlot, setUploadingSlot] = useState<AttachmentSlotKey | null>(null);
  const [dragOverSlot, setDragOverSlot] = useState<AttachmentSlotKey | 'ZONE' | null>(null);
  const [targetPasteSlot, setTargetPasteSlot] = useState<AttachmentSlotKey>('EQUIP');
  const [linkedFolderName, setLinkedFolderName] = useState<string>('');
  const [stockLookupStatus, setStockLookupStatus] = useState<{
    rg: string;
    state: 'idle' | 'loading' | 'found' | 'not-found' | 'error';
    message?: string;
  }>({ rg: '', state: 'idle' });
  const stockLookupSequenceRef = useRef(0);
  const [stockAutoFill, setStockAutoFill] = useState<{
    rg: string;
    values: Partial<
      Pick<
        StockOrderFields,
        'cdd' | 'marca' | 'modelo' | 'referenciaAmbev' | 'observacoes' | 'stockOrigin' | 'stockCondicao'
      >
    >;
  } | null>(null);

  useEffect(() => {
    if (isOpen) {
      stockLookupSequenceRef.current += 1;
      setStockAutoFill(null);
      setStockLookupStatus({ rg: '', state: 'idle' });
      setPartSearch('');
      setErrorMsg('');
      setAttachNotice('');
      setUploadingSlot(null);
      setDragOverSlot(null);
      getLinkedLocalFolder()
        .then(h => setLinkedFolderName(h?.name || ''))
        .catch(() => setLinkedFolderName(''));
      if (initialOrder) {
        if (!existingOrders.some((order) => order.id === initialOrder.id) && initialOrder.stockOrigin) {
          setStockAutoFill({
            rg: normalizeOrderRg(initialOrder.rg),
            values: {
              cdd: initialOrder.cdd,
              marca: initialOrder.marca,
              modelo: initialOrder.modelo,
              referenciaAmbev: initialOrder.referenciaAmbev,
              observacoes: initialOrder.observacoes,
              stockOrigin: initialOrder.stockOrigin,
              stockCondicao: initialOrder.stockCondicao,
            },
          });
        }
        const parsedParts =
          initialOrder.pecasSelecionadas && initialOrder.pecasSelecionadas.length > 0
            ? initialOrder.pecasSelecionadas
            : initialOrder.resumoPecas
            ? initialOrder.resumoPecas
                .split(',')
                .map(s => s.trim())
                .filter(Boolean)
            : [];
        setFormData({
          ...initialOrder,
          pecasSelecionadas: parsedParts,
          dataFinalizacao: initialOrder.dataFinalizacao || '',
          osReprocesso: initialOrder.osReprocesso || '',
          pecasObservacao: initialOrder.pecasObservacao || '',
          referenciaAmbev: initialOrder.referenciaAmbev || '',
          observacoes: initialOrder.observacoes || '',
          statusChecklist: initialOrder.statusChecklist || '',
          situacaoAtual: initialOrder.situacaoAtual || '',
          anexos: initialOrder.anexos || [],
          tecnicoResponsavel: initialOrder.tecnicoResponsavel || '',
          checklistTecnico: initialOrder.checklistTecnico || [],
          temperaturaFinal: initialOrder.temperaturaFinal || '',
          historico: initialOrder.historico || [],
          estoqueBaixado: initialOrder.estoqueBaixado || [],
        });
      } else {
        setFormData(createEmptyOrder());
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOrder, isOpen]);

  const cddOptions = useMemo(() => mergeOptions(config.cdds, formData.cdd), [config.cdds, formData.cdd]);
  const marcaOptions = useMemo(() => mergeOptions(config.marcas, formData.marca), [config.marcas, formData.marca]);
  const parecerOptions = useMemo(
    () => mergeOptions(config.pareceres, formData.parecerTecnico),
    [config.pareceres, formData.parecerTecnico]
  );
  const checklistOptions = useMemo(
    () => mergeOptions(config.statusChecklistList, formData.statusChecklist),
    [config.statusChecklistList, formData.statusChecklist]
  );
  const statusOSOptions = useMemo(
    () => mergeOptions(config.statusList, formData.statusOS),
    [config.statusList, formData.statusOS]
  );
  const situacaoOptions = useMemo(
    () => mergeOptions(config.situacoes, formData.situacaoAtual),
    [config.situacoes, formData.situacaoAtual]
  );
  const technicianOptions = useMemo(
    () => mergeOptions(config.technicians || DEFAULT_TECHNICIANS, formData.tecnicoResponsavel),
    [config.technicians, formData.tecnicoResponsavel]
  );

  const features = useMemo(() => getEffectiveFeatures(config), [config]);

  const handleRgChange = (rg: string) => {
    stockLookupSequenceRef.current += 1;
    setStockLookupStatus({ rg: '', state: 'idle' });
    const previousAutoFill = stockAutoFill;
    if (previousAutoFill && normalizeOrderRg(rg) !== previousAutoFill.rg) {
      setStockAutoFill(null);
    }
    setFormData((current) => {
      const next = { ...current, rg };
      if (previousAutoFill && normalizeOrderRg(rg) !== previousAutoFill.rg) {
        const values = previousAutoFill.values;
        if (values.cdd && next.cdd === values.cdd) next.cdd = '';
        if (values.marca && next.marca === values.marca) next.marca = '';
        if (values.modelo && next.modelo === values.modelo) next.modelo = '';
        if (values.referenciaAmbev && next.referenciaAmbev === values.referenciaAmbev) {
          next.referenciaAmbev = '';
        }
        if (values.observacoes && next.observacoes === values.observacoes) next.observacoes = '';
        if (values.stockCondicao && next.stockCondicao === values.stockCondicao) next.stockCondicao = '';
        if (values.stockOrigin && next.stockOrigin === values.stockOrigin) next.stockOrigin = undefined;
      }
      return next;
    });
  };

  const handleRgBlur = async () => {
    const rg = formData.rg.trim();
    const normalizedRg = normalizeOrderRg(rg);
    if (
      !normalizedRg ||
      existingOrders.some((order) => order.id === formData.id) ||
      (stockLookupStatus.state === 'found' && normalizeOrderRg(stockLookupStatus.rg) === normalizedRg)
    ) {
      return;
    }

    const requestId = ++stockLookupSequenceRef.current;
    setStockLookupStatus({ rg, state: 'loading' });
    try {
      const response = await apiFetch<{ found: boolean; equipment: Equipment | null }>(
        `/api/scanner/lookup?code=${encodeURIComponent(rg)}`
      );
      if (requestId !== stockLookupSequenceRef.current) return;
      if (
        !response.found ||
        !response.equipment ||
        normalizeStockLookupRg(response.equipment.rg) !== normalizeStockLookupRg(rg)
      ) {
        setStockLookupStatus({
          rg,
          state: 'not-found',
          message: 'RG não localizado no estoque. A OS de orçamento continua sem preenchimento.',
        });
        return;
      }

      const stockFields = getStockOrderFields(response.equipment);
      const autoFilledValues: Partial<
        Pick<
          StockOrderFields,
          'cdd' | 'marca' | 'modelo' | 'referenciaAmbev' | 'observacoes' | 'stockOrigin' | 'stockCondicao'
        >
      > = {};
      if (!formData.cdd.trim() && stockFields.cdd) autoFilledValues.cdd = stockFields.cdd;
      if (!formData.marca.trim() && stockFields.marca) autoFilledValues.marca = stockFields.marca;
      if (!formData.modelo.trim() && stockFields.modelo) autoFilledValues.modelo = stockFields.modelo;
      if (!formData.referenciaAmbev.trim() && stockFields.referenciaAmbev) {
        autoFilledValues.referenciaAmbev = stockFields.referenciaAmbev;
      }
      if (!formData.observacoes.trim() && stockFields.observacoes) {
        autoFilledValues.observacoes = stockFields.observacoes;
      }
      if (!formData.stockCondicao?.trim() && stockFields.stockCondicao) {
        autoFilledValues.stockCondicao = stockFields.stockCondicao;
      }
      if (!formData.stockOrigin) autoFilledValues.stockOrigin = true;
      setFormData((current) => {
        if (normalizeOrderRg(current.rg) !== normalizedRg) return current;
        const next = { ...current };
        if (!next.cdd.trim() && stockFields.cdd) {
          next.cdd = stockFields.cdd;
        }
        if (!next.marca.trim() && stockFields.marca) {
          next.marca = stockFields.marca;
        }
        if (!next.modelo.trim() && stockFields.modelo) {
          next.modelo = stockFields.modelo;
        }
        if (!next.referenciaAmbev.trim() && stockFields.referenciaAmbev) {
          next.referenciaAmbev = stockFields.referenciaAmbev;
        }
        if (!next.observacoes.trim() && stockFields.observacoes) {
          next.observacoes = stockFields.observacoes;
        }
        if (!next.stockCondicao?.trim() && stockFields.stockCondicao) {
          next.stockCondicao = stockFields.stockCondicao;
        }
        if (!next.stockOrigin) {
          next.stockOrigin = true;
        }
        return next;
      });
      setStockAutoFill({ rg: normalizedRg, values: autoFilledValues });
      setStockLookupStatus({
        rg,
        state: 'found',
        message:
          'Dados cadastrais do estoque carregados pelo RG. A OS de orçamento deve ser informada manualmente ou importada.',
      });
    } catch (error) {
      if (requestId !== stockLookupSequenceRef.current) return;
      setStockLookupStatus({
        rg,
        state: 'error',
        message: error instanceof Error ? error.message : 'Falha ao consultar o estoque.',
      });
    }
  };

  const rgHistoryInfo = useMemo(() => {
    const cleanRg = (formData.rg || '').trim().toUpperCase();
    if (!cleanRg || cleanRg.length < 4 || !features.rgHistory) {
      return { count: 0, warrantyDaysAgo: null as number | null, lastOrder: null as ServiceOrder | null };
    }
    const matches = existingOrders
      .filter(o => o.id !== formData.id && (o.rg || '').trim().toUpperCase() === cleanRg)
      .sort((a, b) => {
        const da = parseBrDateToDate(a.dataFinalizacao || a.dataAvaliacao || '')?.getTime() || 0;
        const db = parseBrDateToDate(b.dataFinalizacao || b.dataAvaliacao || '')?.getTime() || 0;
        return db - da;
      });
    if (matches.length === 0) {
      return { count: 0, warrantyDaysAgo: null as number | null, lastOrder: null as ServiceOrder | null };
    }
    const latest = matches[0];
    const days = getOrderOpenDays(latest.dataFinalizacao || latest.dataAvaliacao || '');
    const warrantyLimit = config.warrantyAlertDays ?? 90;
    return {
      count: matches.length,
      warrantyDaysAgo: days !== null && days <= warrantyLimit ? days : null,
      lastOrder: latest,
    };
  }, [existingOrders, formData.rg, formData.id, features.rgHistory, config.warrantyAlertDays]);

  if (!isOpen) return null;

  const handleStatusOSChange = (newStatus: string) => {
    const upper = newStatus.trim().toUpperCase();
    const shouldComplete = ['ENCERRADA', 'OK', 'CONCLUIDO', 'CONCLUÍDO'].includes(upper);
    setFormData(prev => ({
      ...prev,
      statusOS: newStatus,
      situacaoAtual: shouldComplete
        ? 'CONCLUIDO'
        : prev.situacaoAtual === 'CONCLUIDO'
        ? 'EM ANDAMENTO'
        : prev.situacaoAtual,
      dataFinalizacao: shouldComplete
        ? prev.dataFinalizacao || getTodayFormatted()
        : prev.dataFinalizacao,
    }));
  };

  const handleSituacaoChange = (newSit: string) => {
    const upper = newSit.trim().toUpperCase();
    const shouldComplete =
      upper === 'CONCLUIDO' || upper === 'CONCLUÍDO' || upper === 'PRONTO PARA RETIRADA';
    const currentStatusUpper = (formData.statusOS || '').trim().toUpperCase();
    const isAlreadyClosedStatus = ['ENCERRADA', 'OK', 'CONCLUIDO', 'CONCLUÍDO'].includes(
      currentStatusUpper
    );

    setFormData(prev => ({
      ...prev,
      situacaoAtual: newSit,
      statusOS: shouldComplete && !isAlreadyClosedStatus ? 'ENCERRADA' : prev.statusOS,
      dataFinalizacao: shouldComplete
        ? prev.dataFinalizacao || getTodayFormatted()
        : prev.dataFinalizacao,
    }));
  };

  const handlePartToggle = (part: string) => {
    const exists = formData.pecasSelecionadas.includes(part);
    const updated = exists
      ? formData.pecasSelecionadas.filter(p => p !== part)
      : [...formData.pecasSelecionadas, part];
    setFormData({
      ...formData,
      pecasSelecionadas: updated,
      resumoPecas: updated.join(', '),
    });
  };

  const validateDuplicates = (): string | null => {
    if (!config.bloquearOsDuplicada) return null;

    const cleanOrc = (formData.osOrcamento || '').trim().toUpperCase();
    const cleanRep = (formData.osReprocesso || '').trim().toUpperCase();

    if (cleanOrc) {
      const dupOrc = existingOrders.find(
        o => o.id !== formData.id && (o.osOrcamento || '').trim().toUpperCase() === cleanOrc
      );
      if (dupOrc) {
        return `Já existe uma OS Orçamento cadastrada com o número "${formData.osOrcamento}" (RG: ${dupOrc.rg || '-'}, ${dupOrc.cdd || '-'}). Não é permitido cadastrar OS duplicada.`;
      }
    }

    if (cleanRep) {
      const dupRep = existingOrders.find(
        o => o.id !== formData.id && (o.osReprocesso || '').trim().toUpperCase() === cleanRep
      );
      if (dupRep) {
        return `Já existe uma OS Reprocesso cadastrada com o número "${formData.osReprocesso}" (OS Orç: ${dupRep.osOrcamento || '-'}).`;
      }
    }

    return null;
  };

  const buildFinalOrder = (forceConclude = false): ServiceOrder => {
    const base: ServiceOrder = forceConclude
      ? {
          ...formData,
          situacaoAtual: 'CONCLUIDO',
          statusOS: ['ENCERRADA', 'OK', 'CONCLUIDO'].includes(formData.statusOS.toUpperCase())
            ? formData.statusOS
            : 'ENCERRADA',
          dataFinalizacao: formData.dataFinalizacao || getTodayFormatted(),
        }
      : {
          ...formData,
          statusOS: formData.statusOS || 'ABERTA / ENTRADA',
          situacaoAtual: formData.situacaoAtual || 'EM ABERTO',
        };

    if (isOrderCompleted(base)) {
      if (!base.dataFinalizacao) {
        base.dataFinalizacao = getTodayFormatted();
      }
      if ((base.situacaoAtual || '').trim().toUpperCase() !== 'CONCLUIDO') {
        base.situacaoAtual = 'CONCLUIDO';
      }
    }

    if (features.technicianAndTimeline) {
      const prevHist = Array.isArray(base.historico) ? base.historico : [];
      if (!initialOrder) {
        base.historico = [
          {
            at: getNowTimestampPtBr(),
            action: 'OS Cadastrada',
            detail: [base.statusOS, base.situacaoAtual, base.tecnicoResponsavel]
              .filter(Boolean)
              .join(' • '),
          },
          ...prevHist,
        ];
      } else {
        const changes: string[] = [];
        if ((initialOrder.statusOS || '') !== (base.statusOS || '')) {
          changes.push(`Status: ${base.statusOS || '-'}`);
        }
        if ((initialOrder.situacaoAtual || '') !== (base.situacaoAtual || '')) {
          changes.push(`Situação: ${base.situacaoAtual || '-'}`);
        }
        if ((initialOrder.parecerTecnico || '') !== (base.parecerTecnico || '')) {
          changes.push(`Parecer: ${base.parecerTecnico || '-'}`);
        }
        if ((initialOrder.tecnicoResponsavel || '') !== (base.tecnicoResponsavel || '')) {
          changes.push(`Técnico: ${base.tecnicoResponsavel || '-'}`);
        }
        base.historico = [
          {
            at: getNowTimestampPtBr(),
            action: forceConclude ? 'OS Concluída' : 'OS Atualizada',
            detail: changes.length > 0 ? changes.join(' | ') : 'Edição salva pelo usuário',
          },
          ...prevHist,
        ];
      }
    }

    return base;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const order = buildFinalOrder(false);
    const budgetDuplicates = config.bloquearOsDuplicada
      ? findOrderBudgetDuplicates(existingOrders, order)
      : [];
    if (budgetDuplicates.length > 0) {
      onRequestMerge(order, budgetDuplicates);
      return;
    }
    const dupErr = validateDuplicates();
    if (dupErr) {
      setErrorMsg(dupErr);
      return;
    }
    onSave(order);
    onClose();
  };

  const handleSaveAndConclude = () => {
    const order = buildFinalOrder(true);
    const budgetDuplicates = config.bloquearOsDuplicada
      ? findOrderBudgetDuplicates(existingOrders, order)
      : [];
    if (budgetDuplicates.length > 0) {
      onRequestMerge(order, budgetDuplicates);
      return;
    }
    const dupErr = validateDuplicates();
    if (dupErr) {
      setErrorMsg(dupErr);
      return;
    }
    onSave(order);
    onClose();
  };

  const getNextAvailableSlot = (preferred?: AttachmentSlotKey): AttachmentSlotKey => {
    if (preferred) return preferred;
    const used = new Set((formData.anexos || []).map(a => a.slot));
    const firstEmpty = ATTACHMENT_SLOTS.find(s => !used.has(s.key));
    return firstEmpty ? firstEmpty.key : targetPasteSlot;
  };

  const handleAttachFile = async (slot: AttachmentSlotKey, file: File | undefined) => {
    if (!file || !canEdit) return;
    setUploadingSlot(slot);
    setErrorMsg('');
    setAttachNotice('');
    try {
      const initialFileName = buildAttachmentFileName(formData, slot, file.name);
      const saveRes = await saveAttachmentFile(formData.id, slot, initialFileName, file, formData.rg);
      const newMeta: OrderAttachmentMeta = {
        slot,
        fileName: saveRes.fileName,
        originalName: file.name,
        mimeType: saveRes.mimeType || 'application/octet-stream',
        size: saveRes.size,
        uploadedAt: new Date().toISOString(),
      };
      setFormData(prev => {
        const filtered = (prev.anexos || []).filter(a => a.slot !== slot);
        return { ...prev, anexos: [...filtered, newMeta] };
      });
      if (!saveRes.serverSynced) {
        setErrorMsg(
          `Anexo salvo localmente, porém não foi possível sincronizar no servidor LAN: ${saveRes.serverError || 'verifique a conexão com o servidor.'}`
        );
      } else {
        setAttachNotice(
          linkedFolderName
            ? `Arquivo "${saveRes.fileName}" anexado, sincronizado no servidor e salvo na pasta "${linkedFolderName}"!`
            : `Arquivo "${saveRes.fileName}" anexado e sincronizado no servidor com sucesso!`
        );
      }
    } catch (err) {
      console.error(err);
      setErrorMsg('Erro ao salvar o anexo no armazenamento local.');
    } finally {
      setUploadingSlot(null);
    }
  };

  const handleDropOnSlot = async (
    e: React.DragEvent,
    slot?: AttachmentSlotKey
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverSlot(null);
    const chosenSlot = slot || getNextAvailableSlot();
    const result = await extractDroppedFile(e.dataTransfer);
    if (result.ok) {
      await handleAttachFile(chosenSlot, result.file);
    } else {
      setErrorMsg(result.message);
    }
  };

  const handleModalPaste = async (e: React.ClipboardEvent) => {
    const pastedFile = extractPastedFileFromClipboard(e.clipboardData);
    if (!pastedFile) return;
    e.preventDefault();
    const chosenSlot = getNextAvailableSlot(targetPasteSlot);
    await handleAttachFile(chosenSlot, pastedFile);
  };

  const handlePasteButtonClick = async (slot: AttachmentSlotKey) => {
    setErrorMsg('');
    const file = await readClipboardApiImage();
    if (file) {
      await handleAttachFile(slot, file);
    } else {
      setTargetPasteSlot(slot);
      setAttachNotice(
        `Slot "${slot}" selecionado! Copie a imagem no WhatsApp Web ("Copiar imagem") e pressione Ctrl+V agora.`
      );
    }
  };

  const handleRemoveAttachment = async (slot: AttachmentSlotKey) => {
    try {
      await deleteAttachmentFile(formData.id, slot);
      setFormData(prev => ({
        ...prev,
        anexos: (prev.anexos || []).filter(a => a.slot !== slot),
      }));
    } catch (err) {
      console.error(err);
    }
  };

  const handleDownloadAttachment = async (meta: OrderAttachmentMeta) => {
    const rec = await getAttachmentFile(formData.id, meta.slot);
    if (!rec) return;
    const url = URL.createObjectURL(rec.blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = meta.fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const filteredPartsForModal = partsList.filter(p =>
    p.toLowerCase().includes(partSearch.toLowerCase())
  );

  const willMoveToCompleted = isOrderCompleted(formData);

  return (
    <div
      onPaste={handleModalPaste}
      className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
    >
      <div className="bg-white dark:bg-slate-900 dark:border dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-5xl max-h-[94vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div style={{ backgroundColor: 'var(--tec-primary)' }} className="text-white px-5 sm:px-6 py-4 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-bold">
                {!canEdit ? 'Visualizar Ordem de Serviço' : initialOrder ? 'Editar Ordem de Serviço' : 'Nova Ordem de Serviço'}
              </h3>
              {features.slaTracking && initialOrder && (() => {
                const days = getOrderOpenDays(
                  formData.dataAvaliacao,
                  isOrderCompleted(formData) ? formData.dataFinalizacao : undefined
                );
                if (days === null) return null;
                return (
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-white/15 text-amber-200">
                    {isOrderCompleted(formData) ? `Concluída em ${days}d` : `${days}d em aberto`}
                  </span>
                );
              })()}
            </div>
            <p className="text-xs text-amber-300 truncate">
              {!canEdit
                ? 'Modo somente visualização — seu perfil não permite editar OS'
                : initialOrder
                ? 'Edite os dados, peças e anexos da OS'
                : 'Campos limpos para preenchimento — bloqueio de OS duplicada ativo'}
            </p>
          </div>
          <div className="flex items-center space-x-1.5 shrink-0">
            {features.whatsappQuickShare && onOpenWhatsApp && (formData.osOrcamento || formData.rg) && (
              <button
                type="button"
                onClick={() => onOpenWhatsApp(formData)}
                className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center space-x-1 transition"
                title="Copiar / Enviar resumo para WhatsApp"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">WhatsApp</span>
              </button>
            )}
            {features.refrigerationChecklistAndQr && onOpenQrLabel && (formData.osOrcamento || formData.rg) && (
              <button
                type="button"
                onClick={() => onOpenQrLabel(formData)}
                className="px-2.5 py-1.5 bg-white/10 hover:bg-white/20 text-amber-200 rounded-lg text-xs font-bold flex items-center space-x-1 transition"
                title="Gerar Etiqueta QR Code"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">QR Code</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="text-slate-300 hover:text-white p-1.5 rounded-lg hover:bg-white/10 transition"
            >
              <X className="w-6 h-6" />
            </button>
          </div>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-6 overflow-y-auto space-y-5 flex-1 text-slate-700 dark:text-slate-200">
          {errorMsg && (
            <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 px-4 py-3 rounded-xl text-xs sm:text-sm font-bold flex items-center space-x-2">
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {willMoveToCompleted && (
            <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center space-x-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                Esta OS está marcada como concluída ({formData.statusOS} / {formData.situacaoAtual}) e ficará na aba{' '}
                <strong>Concluídos / Encerrados</strong>.
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">
                Data Avaliação (DD/MM/AAAA)
              </label>
              <DateInput
                value={formData.dataAvaliacao}
                onChange={val => canEdit && setFormData({ ...formData, dataAvaliacao: val })}
                placeholder="DD/MM/AAAA"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-emerald-700 dark:text-emerald-400 uppercase mb-1">
                Data Finalização (DD/MM/AAAA)
              </label>
              <DateInput
                value={formData.dataFinalizacao || ''}
                onChange={val => canEdit && setFormData({ ...formData, dataFinalizacao: val })}
                placeholder="DD/MM/AAAA"
                className="w-full bg-emerald-50/40 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl px-3 py-2 pr-9 text-sm font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">CDD</label>
              <select
                disabled={!canEdit}
                value={formData.cdd}
                onChange={e => setFormData({ ...formData, cdd: e.target.value })}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500 disabled:opacity-70"
              >
                <option value="">Selecione o CDD...</option>
                {cddOptions.map((c, idx) => (
                  <option key={idx} value={c}>{c}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-amber-700 dark:text-amber-400 uppercase mb-1">OS Orçamento *</label>
              <input
                type="text"
                disabled={!canEdit}
                value={formData.osOrcamento}
                onChange={e => {
                  setFormData({ ...formData, osOrcamento: e.target.value });
                  if (errorMsg) setErrorMsg('');
                }}
                className="w-full bg-amber-50/50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700 rounded-xl px-3 py-2 text-sm font-bold text-slate-900 dark:text-amber-100 focus:outline-none focus:border-amber-500 disabled:opacity-70"
                placeholder="Ex: 13831147"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-indigo-700 dark:text-indigo-400 uppercase mb-1">OS Reprocesso</label>
              <input
                type="text"
                disabled={!canEdit}
                value={formData.osReprocesso}
                onChange={e => {
                  setFormData({ ...formData, osReprocesso: e.target.value });
                  if (errorMsg) setErrorMsg('');
                }}
                className="w-full bg-indigo-50/50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 rounded-xl px-3 py-2 text-sm font-bold text-slate-900 dark:text-indigo-100 focus:outline-none focus:border-indigo-500 disabled:opacity-70"
                placeholder="Ex: 14163926"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">RG (Equipamento) *</label>
              <input
                type="text"
                disabled={!canEdit}
                value={formData.rg}
                onChange={e => handleRgChange(e.target.value)}
                onBlur={handleRgBlur}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500 disabled:opacity-70"
                placeholder="Ex: 2210207360091-4"
                required
              />
              {stockLookupStatus.state !== 'idle' &&
                normalizeOrderRg(stockLookupStatus.rg) === normalizeOrderRg(formData.rg) && (
                  <p
                    className={`mt-1 text-[11px] ${
                      stockLookupStatus.state === 'error'
                        ? 'text-red-600 dark:text-red-400'
                        : stockLookupStatus.state === 'not-found'
                          ? 'text-amber-700 dark:text-amber-300'
                          : stockLookupStatus.state === 'loading'
                            ? 'text-blue-700 dark:text-blue-300'
                            : 'text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    {stockLookupStatus.state === 'loading'
                      ? 'Buscando dados do estoque pelo RG...'
                      : stockLookupStatus.message}
                  </p>
                )}
              {features.rgHistory && rgHistoryInfo.count > 0 && (
                <div
                  className={`mt-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold flex items-center justify-between gap-2 ${
                    rgHistoryInfo.warrantyDaysAgo !== null
                      ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200'
                      : 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800 text-indigo-800 dark:text-indigo-200'
                  }`}
                >
                  <span className="flex items-center space-x-1 min-w-0">
                    {rgHistoryInfo.warrantyDaysAgo !== null ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    ) : (
                      <History className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                    )}
                    <span className="truncate">
                      {rgHistoryInfo.warrantyDaysAgo !== null
                        ? `Reincidência (${rgHistoryInfo.warrantyDaysAgo}d) • ${rgHistoryInfo.count} OS anterior(es)`
                        : `Histórico: ${rgHistoryInfo.count} passagem(ns)`}
                    </span>
                  </span>
                  {onOpenRgHistory && (
                    <button
                      type="button"
                      onClick={() => onOpenRgHistory(formData.rg, formData.id)}
                      className="underline hover:no-underline shrink-0"
                    >
                      Ver Prontuário
                    </button>
                  )}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">Logo</label>
              <select
                disabled={!canEdit}
                value={formData.marca}
                onChange={e => setFormData({ ...formData, marca: e.target.value })}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500 disabled:opacity-70"
              >
                <option value="">Selecione a logo...</option>
                {marcaOptions.map((m, idx) => (
                  <option key={idx} value={m}>{m}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">Modelo</label>
              <input
                type="text"
                disabled={!canEdit}
                list="modelos-sugestoes"
                value={formData.modelo}
                onChange={e => setFormData({ ...formData, modelo: e.target.value })}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500 disabled:opacity-70"
                placeholder="Ex: VN28RCD064"
              />
              <datalist id="modelos-sugestoes">
                {(config.modelos || []).map((mod, idx) => (
                  <option key={idx} value={mod} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">Parecer Técnico</label>
              <select
                disabled={!canEdit}
                value={formData.parecerTecnico}
                onChange={e => setFormData({ ...formData, parecerTecnico: e.target.value })}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500 disabled:opacity-70"
              >
                <option value="">Selecione o parecer...</option>
                {parecerOptions.map((p, idx) => (
                  <option key={idx} value={p}>{p}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">Status Checklist</label>
              <select
                disabled={!canEdit}
                value={formData.statusChecklist}
                onChange={e => setFormData({ ...formData, statusChecklist: e.target.value })}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500 disabled:opacity-70"
              >
                <option value="">Selecione o checklist...</option>
                {checklistOptions.map((sc, idx) => (
                  <option key={idx} value={sc}>{sc}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">Status da OS</label>
              <select
                disabled={!canEdit}
                value={formData.statusOS}
                onChange={e => handleStatusOSChange(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500 disabled:opacity-70"
              >
                <option value="">Selecione o status da OS...</option>
                {statusOSOptions.map((s, idx) => (
                  <option key={idx} value={s}>{s}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">Situação Atual</label>
              <select
                disabled={!canEdit}
                value={formData.situacaoAtual}
                onChange={e => handleSituacaoChange(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500 disabled:opacity-70"
              >
                <option value="">Selecione a situação...</option>
                {situacaoOptions.map((sit, idx) => (
                  <option key={idx} value={sit}>{sit}</option>
                ))}
              </select>
            </div>

            {features.technicianAndTimeline && (
              <div>
                <label className="block text-xs font-bold text-indigo-700 dark:text-indigo-400 uppercase mb-1">
                  Técnico Responsável
                </label>
                <select
                  disabled={!canEdit}
                  value={formData.tecnicoResponsavel || ''}
                  onChange={e => setFormData({ ...formData, tecnicoResponsavel: e.target.value })}
                  className="w-full bg-indigo-50/40 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 rounded-xl px-3 py-2 text-sm font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:border-indigo-500 disabled:opacity-70"
                >
                  <option value="">Sem técnico atribuído...</option>
                  {technicianOptions.map((tech, idx) => (
                    <option key={idx} value={tech}>{tech}</option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* 7 Optional Attachments Section */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-2xl p-4 bg-slate-50/70 dark:bg-slate-800/40 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100 uppercase flex items-center space-x-1.5">
                  <Paperclip className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <span>Anexos da OS (7 Slots — Arrastar, Colar do Zap ou Procurar na Pasta)</span>
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Salvos com o número da OS (ex: <code>{(formData.osOrcamento || 'OS')}_EQUIP.jpg</code>)
                  {linkedFolderName ? (
                    <span className="ml-1 text-emerald-700 dark:text-emerald-400 font-bold">
                      • Sincronizando com a pasta "{linkedFolderName}"
                    </span>
                  ) : null}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onOpenFolderManager && (
                  <button
                    type="button"
                    onClick={onOpenFolderManager}
                    className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs px-2.5 py-1.5 rounded-lg flex items-center space-x-1 transition"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-amber-600" />
                    <span>{linkedFolderName ? `Pasta: ${linkedFolderName}` : 'Vincular / Abrir Pasta'}</span>
                  </button>
                )}
                <span className="bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 font-bold text-xs px-2.5 py-1 rounded-lg">
                  {(formData.anexos || []).length} / 7 anexados
                </span>
              </div>
            </div>

            {attachNotice && (
              <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-between gap-2">
                <span>{attachNotice}</span>
                <button
                  type="button"
                  onClick={() => setAttachNotice('')}
                  className="text-emerald-700 dark:text-emerald-300 hover:text-emerald-900"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Quick Drop / Paste Banner */}
            {canEdit && (
              <div
                onDragOver={e => {
                  e.preventDefault();
                  setDragOverSlot('ZONE');
                }}
                onDragLeave={() => setDragOverSlot(null)}
                onDrop={e => handleDropOnSlot(e)}
                className={`rounded-xl border-2 border-dashed px-4 py-3 transition flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                  dragOverSlot === 'ZONE'
                    ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/30'
                    : 'border-indigo-200 dark:border-indigo-800 bg-indigo-50/40 dark:bg-indigo-950/20'
                }`}
              >
                <div className="text-xs text-slate-700 dark:text-slate-300">
                  <strong className="text-indigo-900 dark:text-indigo-300">Arraste uma imagem/PDF aqui</strong> (da pasta do PC ou do navegador) ou copie uma foto do WhatsApp Web e aperte{' '}
                  <kbd className="px-1.5 py-0.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded text-[11px] font-bold">
                    Ctrl+V
                  </kbd>
                </div>
                <div className="flex items-center space-x-1.5 text-xs shrink-0">
                  <span className="font-semibold text-slate-500 dark:text-slate-400">Destino Ctrl+V:</span>
                  <select
                    value={targetPasteSlot}
                    onChange={e => setTargetPasteSlot(e.target.value as AttachmentSlotKey)}
                    className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-none"
                  >
                    {ATTACHMENT_SLOTS.map(s => (
                      <option key={s.key} value={s.key}>
                        {s.suffix}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {ATTACHMENT_SLOTS.map(slotDef => {
                const existing = (formData.anexos || []).find(a => a.slot === slotDef.key);
                const isUploading = uploadingSlot === slotDef.key;
                const isDraggingHere = dragOverSlot === slotDef.key;

                return (
                  <div
                    key={slotDef.key}
                    onDragOver={e => {
                      if (!canEdit) return;
                      e.preventDefault();
                      e.stopPropagation();
                      setDragOverSlot(slotDef.key);
                    }}
                    onDragLeave={e => {
                      e.stopPropagation();
                      setDragOverSlot(null);
                    }}
                    onDrop={e => canEdit && handleDropOnSlot(e, slotDef.key)}
                    onClick={() => setTargetPasteSlot(slotDef.key)}
                    className={`rounded-xl border p-3 flex flex-col justify-between gap-2 transition ${
                      isDraggingHere
                        ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-500 ring-2 ring-amber-400'
                        : existing
                        ? 'bg-white dark:bg-slate-900 border-indigo-300 dark:border-indigo-700 shadow-sm'
                        : targetPasteSlot === slotDef.key
                        ? 'bg-white dark:bg-slate-900 border-indigo-200 dark:border-indigo-800'
                        : 'bg-white/60 dark:bg-slate-900/60 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">
                          {slotDef.label}
                        </span>
                        {canEdit && targetPasteSlot === slotDef.key && !existing && (
                          <span className="text-[9px] font-extrabold bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 px-1.5 py-0.5 rounded">
                            Ctrl+V
                          </span>
                        )}
                      </div>
                      {existing ? (
                        <p
                          className="text-xs font-bold text-indigo-700 dark:text-indigo-300 truncate mt-1"
                          title={existing.fileName}
                        >
                          {existing.fileName}
                        </p>
                      ) : (
                        <p className="text-[11px] text-slate-400 mt-1">
                          {isDraggingHere
                            ? 'Solte o arquivo aqui!'
                            : `${formData.osOrcamento || 'OS'}_${slotDef.suffix}`}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1 pt-1">
                      {canEdit && (
                        <>
                          <label className="flex-1 min-w-[78px] text-center px-2 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-amber-500 hover:text-white text-slate-700 dark:text-slate-200 text-[11px] font-bold cursor-pointer transition flex items-center justify-center space-x-1">
                            <Upload className="w-3 h-3" />
                            <span>{isUploading ? 'Salvando...' : existing ? 'Trocar' : 'Procurar'}</span>
                            <input
                              type="file"
                              accept="image/*,application/pdf,.pdf,.png,.jpg,.jpeg,.webp"
                              className="hidden"
                              onChange={e => {
                                const f = e.target.files?.[0];
                                handleAttachFile(slotDef.key, f);
                                e.target.value = '';
                              }}
                            />
                          </label>

                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              handlePasteButtonClick(slotDef.key);
                            }}
                            className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-sky-600 hover:text-white text-slate-700 dark:text-slate-200 transition"
                            title="Colar imagem copiada do WhatsApp / Print"
                          >
                            <ClipboardPaste className="w-3.5 h-3.5" />
                          </button>

                          {onOpenFolderForSlot && (
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                onOpenFolderForSlot(slotDef.key, file => {
                                  handleAttachFile(slotDef.key, file);
                                });
                              }}
                              className="p-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-500 hover:text-white text-amber-700 dark:text-amber-300 transition"
                              title="Procurar na Pasta de Anexos / Pasta do PC"
                            >
                              <FolderOpen className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </>
                      )}

                      {existing && (
                        <>
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              onOpenAttachment(formData.id, existing);
                            }}
                            className="p-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-600 hover:text-white text-indigo-700 dark:text-indigo-300 transition"
                            title="Abrir no Programa"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              handleDownloadAttachment(existing);
                            }}
                            className="p-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-600 hover:text-white text-emerald-700 dark:text-emerald-300 transition"
                            title="Baixar Arquivo"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                handleRemoveAttachment(slotDef.key);
                              }}
                              className="p-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-600 hover:text-white text-rose-600 dark:text-rose-400 transition"
                              title="Remover Anexo"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {(formData.integratedSources || []).length > 0 && (
            <section className="space-y-2 rounded-2xl border border-sky-200 bg-sky-50/60 p-4 dark:border-sky-900 dark:bg-sky-950/20">
              <h4 className="text-sm font-bold text-sky-900 dark:text-sky-200">
                Registros de origem integrados ({formData.integratedSources?.length})
              </h4>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Os dados originais continuam guardados. Anexos permanecem associados ao ID da OS de origem.
              </p>
              {formData.integratedSources?.map((source) => (
                <details key={source.id} className="rounded-lg border border-sky-200 bg-white p-3 dark:border-sky-900 dark:bg-slate-900">
                  <summary className="cursor-pointer text-xs font-semibold">
                    OS {source.osOrcamento || '-'} · RG {source.rg || '-'} · {source.cdd || '-'}
                  </summary>
                  <div className="mt-3 space-y-3">
                    {(source.anexos || []).length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {source.anexos?.map((attachment) => (
                          <button
                            key={`${source.id}-${attachment.slot}-${attachment.fileName}`}
                            type="button"
                            onClick={() => onOpenAttachment(source.id, attachment)}
                            className="inline-flex items-center gap-1 rounded border border-indigo-200 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50 dark:border-indigo-800 dark:text-indigo-300 dark:hover:bg-indigo-950/40"
                          >
                            <Eye className="h-3 w-3" />
                            {attachment.fileName}
                          </button>
                        ))}
                      </div>
                    )}
                    <details>
                      <summary className="cursor-pointer text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        Ver todos os campos e histórico originais
                      </summary>
                      <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded bg-slate-100 p-2 text-[10px] dark:bg-slate-800">
                        {JSON.stringify(source, null, 2)}
                      </pre>
                    </details>
                  </div>
                </details>
              ))}
            </section>
          )}

          {/* Multi-Select Parts Selection */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-2xl p-4 bg-slate-50/50 dark:bg-slate-800/30">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100 uppercase">Peças (Seleção Múltipla)</h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">Selecione os itens do checklist aplicados nesta OS</p>
              </div>
              <div className="bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 font-bold text-xs px-2.5 py-1 rounded-lg">
                {formData.pecasSelecionadas.length} selecionadas
              </div>
            </div>

            <div className="relative mb-3">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Filtrar peças do catálogo..."
                value={partSearch}
                onChange={e => setPartSearch(e.target.value)}
                className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl pl-9 pr-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="max-h-40 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 p-1">
              {filteredPartsForModal.map((part, idx) => {
                const selected = formData.pecasSelecionadas.includes(part);
                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => handlePartToggle(part)}
                    className={`flex items-center justify-between p-2 rounded-xl text-left text-xs font-semibold transition border ${
                      selected
                        ? 'bg-amber-500 text-white border-amber-600 shadow-sm'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    <span className="truncate pr-2">{part}</span>
                    {selected && <Check className="w-4 h-4 shrink-0 text-white" />}
                  </button>
                );
              })}
            </div>

            <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-700">
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">Resumo das Peças</label>
              <input
                type="text"
                disabled={!canEdit}
                value={formData.resumoPecas}
                onChange={e => setFormData({ ...formData, resumoPecas: e.target.value })}
                className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:border-amber-500 disabled:opacity-70"
                placeholder="Resumo gerado automaticamente ao marcar peças ou digite manualmente..."
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">
                Peças / Detalhamento (Obs.)
              </label>
              <input
                type="text"
                disabled={!canEdit}
                value={formData.pecasObservacao}
                onChange={e => setFormData({ ...formData, pecasObservacao: e.target.value })}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500 disabled:opacity-70"
                placeholder="Ex: 2 dobradiças, 1 gaxeta..."
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">
                Referência / Código Interno
              </label>
              <input
                type="text"
                disabled={!canEdit}
                value={formData.referenciaAmbev}
                onChange={e => setFormData({ ...formData, referenciaAmbev: e.target.value })}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500 disabled:opacity-70"
                placeholder="Código / referência interna..."
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">Observações</label>
            <textarea
              rows={2}
              disabled={!canEdit}
              value={formData.observacoes}
              onChange={e => setFormData({ ...formData, observacoes: e.target.value })}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500 disabled:opacity-70"
              placeholder="Observações adicionais..."
            />
          </div>

          {/* Refrigeration Technical Checklist & Final Temp */}
          {features.refrigerationChecklistAndQr && (
            <div className="border border-sky-200 dark:border-sky-900 rounded-2xl p-4 bg-sky-50/40 dark:bg-sky-950/20 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center space-x-2 text-sky-900 dark:text-sky-300 font-bold text-xs uppercase">
                  <Thermometer className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  <span>Checklist Técnico de Refrigeração &amp; Teste Final</span>
                </div>
                <div className="flex items-center space-x-2">
                  <label className="text-xs font-bold text-slate-600 dark:text-slate-300">Temp. Final:</label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={formData.temperaturaFinal || ''}
                    onChange={e => setFormData({ ...formData, temperaturaFinal: e.target.value })}
                    placeholder="Ex: -5,2°C ou +2°C"
                    className="w-36 bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800 rounded-lg px-2.5 py-1 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-sky-500 disabled:opacity-70"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {(config.refrigerationChecklistItems || DEFAULT_REFRIGERATION_CHECKLIST).map((item, idx) => {
                  const currentList = formData.checklistTecnico || [];
                  const checked = currentList.includes(item);
                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={!canEdit}
                      onClick={() => {
                        const next = checked
                          ? currentList.filter(x => x !== item)
                          : [...currentList, item];
                        setFormData({ ...formData, checklistTecnico: next });
                      }}
                      className={`flex items-center justify-between p-2 rounded-xl text-left text-xs font-semibold border transition ${
                        checked
                          ? 'bg-sky-600 text-white border-sky-700 shadow-sm'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-sky-300'
                      }`}
                    >
                      <span className="pr-2">{item}</span>
                      {checked && <Check className="w-4 h-4 shrink-0 text-white" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Order Timeline */}
          {features.technicianAndTimeline && (formData.historico || []).length > 0 && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-2xl p-4 bg-slate-50/60 dark:bg-slate-800/30 space-y-2">
              <div className="flex items-center space-x-2 text-slate-700 dark:text-slate-200 font-bold text-xs uppercase">
                <Clock className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <span>Linha do Tempo da OS ({(formData.historico || []).length})</span>
              </div>
              <div className="max-h-32 overflow-y-auto space-y-1.5 pr-1">
                {(formData.historico || []).map((entry, idx) => (
                  <div
                    key={idx}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="truncate">
                      <span className="font-bold text-slate-800 dark:text-slate-100">{entry.action}</span>
                      {entry.detail && (
                        <span className="text-slate-500 dark:text-slate-400 ml-2">— {entry.detail}</span>
                      )}
                    </div>
                    <span className="text-[11px] font-mono text-slate-400 shrink-0">{entry.at}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Footer Buttons */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
            <div>
              {canEdit && canConclude && !willMoveToCompleted && formData.osOrcamento.trim() && (
                <button
                  type="button"
                  onClick={handleSaveAndConclude}
                  className="w-full sm:w-auto px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-sm font-bold shadow transition flex items-center justify-center space-x-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Salvar e Concluir OS</span>
                </button>
              )}
            </div>
            <div className="flex items-center justify-end space-x-3">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl text-sm font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                {canEdit ? 'Cancelar' : 'Fechar'}
              </button>
              {canEdit && (
                <button
                  type="submit"
                  className="px-6 py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-sm font-bold shadow-md transition transform active:scale-95"
                >
                  Salvar Ordem de Serviço
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
