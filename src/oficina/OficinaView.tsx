import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  Package,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Smartphone,
  Wrench,
  X,
} from 'lucide-react';
import type { AuthUser, CatalogItem, CompanySettings } from '../types';
import {
  type AppConfig,
  type AttachmentSlotKey,
  DEFAULT_CONFIG,
  getNowTimestampPtBr,
  getTodayFormatted,
  isOrderCompleted,
  type OrderAttachmentMeta,
  type ServiceOrder,
} from './types';
import {
  buildAttachmentFileName,
  deleteAllOrderAttachments,
  renameOrderAttachmentsLocally,
  saveAutoBackupSnapshot,
} from './utils/attachmentsDb';
import {
  fetchServerSyncState,
  pushServerSyncState,
  shouldApplyServerWorkshopState,
  shouldAutoPushWorkshopState,
  shouldForceInitialWorkshopSync,
  shouldPreserveLocalWorkshopOrders,
  shouldSeedUninitializedWorkshopServer,
  type StockMaintenanceEquipment,
  syncStockConditionFromOficina,
  syncTechnicianParecerToServer,
  updateServerOsNumber,
} from './utils/networkSync';
import {
  CONFIG_STORAGE_KEY,
  loadConfigWithMigration,
  loadOrdersWithMigration,
  loadPartsWithMigration,
  mergeWithDefaultConfig,
  normalizeOrderRecord,
  ORDERS_STORAGE_KEY,
  PARTS_STORAGE_KEY,
} from './utils/storageMigration';
import {
  findOrderBudgetDuplicates,
  mergeDuplicateOrder,
  orderRgsConflict,
  removeOrdersAndRestoreSources,
} from './utils/orderIntegration';
import { getStockOrderFields } from './utils/stockOrderFields';
import { AttachmentViewerModal } from './components/AttachmentViewerModal';
import { AttachmentsFolderModal } from './components/AttachmentsFolderModal';
import { BackupModal } from './components/BackupModal';
import { CompletedTableView } from './components/CompletedTableView';
import { DashboardView } from './components/DashboardView';
import { EquipmentHistoryModal } from './components/EquipmentHistoryModal';
import { ImportModal, type OrderIntegrationPlan } from './components/ImportModal';
import { OrderMergeReviewModal } from './components/OrderMergeReviewModal';
import { OrderModal } from './components/OrderModal';
import { OSSummaryModal } from './components/OSSummaryModal';
import { PartsCatalogView } from './components/PartsCatalogView';
import { PrintOrdersModal } from './components/PrintOrdersModal';
import { QrLabelModal } from './components/QrLabelModal';
import { SettingsModal } from './components/SettingsModal';
import { SystemManualModal } from './components/SystemManualModal';
import { TableView } from './components/TableView';
import { WhatsAppShareModal } from './components/WhatsAppShareModal';
import { MobileTechnicianView } from './components/MobileTechnicianView';

interface OficinaViewProps {
  user: AuthUser;
  syncTrigger: number;
  onOpenEquipmentInStock: (rg: string) => void;
  onStockUpdated: () => void;
  focusedRg?: string | null;
  onClearFocusedRg?: () => void;
  company?: CompanySettings;
  catalogs?: CatalogItem[];
}

type OficinaSubTab = 'open' | 'completed' | 'catalog' | 'dashboard';

const SYNC_TS_KEY = 'c_oficina_server_updated_at';

interface PendingOrderMerge {
  sourceOrder: ServiceOrder;
  candidates: ServiceOrder[];
}

function normalizeRgKey(val: string): string {
  return String(val || '').trim().toUpperCase();
}

export const OficinaView: React.FC<OficinaViewProps> = ({
  user,
  syncTrigger,
  onOpenEquipmentInStock,
  onStockUpdated,
  focusedRg,
  onClearFocusedRg,
  company,
  catalogs = [],
}) => {
  const [subTab, setSubTab] = useState<OficinaSubTab>('open');
  const [isMobileTechMode, setIsMobileTechMode] = useState<boolean>(() => user.role === 'TECNICO');
  const [orders, setOrders] = useState<ServiceOrder[]>(() => loadOrdersWithMigration([]));
  const [parts, setParts] = useState<string[]>(() => loadPartsWithMigration());
  const [config, setConfig] = useState<AppConfig>(() => loadConfigWithMigration());
  const [tableZoom, setTableZoom] = useState<number>(() => {
    const cfg = loadConfigWithMigration();
    return typeof cfg.tableZoom === 'number' ? cfg.tableZoom : 100;
  });

  const [stockMaintenance, setStockMaintenance] = useState<StockMaintenanceEquipment[]>([]);
  const [showMaintBannerList, setShowMaintBannerList] = useState(false);
  const [maintOnlyWithoutOs, setMaintOnlyWithoutOs] = useState(true);
  const [maintSearch, setMaintSearch] = useState('');
  const [onlyWithoutOs, setOnlyWithoutOs] = useState(false);
  const [syncStatus, setSyncStatus] = useState<'checking' | 'connected' | 'local-only'>('checking');
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string>(() =>
    new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  );
  const [toastMsg, setToastMsg] = useState('');
  const [stockConcludePrompt, setStockConcludePrompt] = useState<{
    rg: string;
    isScrap: boolean;
  } | null>(null);

  const isApplyingRemoteRef = useRef(false);
  const initialSyncStartedRef = useRef(false);
  const initialSyncCompletedRef = useRef(false);
  const lastServerUpdatedAtRef = useRef<number>((() => {
    try {
      return Number(localStorage.getItem(SYNC_TS_KEY) || '0') || 0;
    } catch {
      return 0;
    }
  })());
  const pushTimerRef = useRef<number | null>(null);
  const latestStateRef = useRef({ orders, parts, config });
  latestStateRef.current = { orders, parts, config };

  // Modals state
  const [isOrderModalOpen, setIsOrderModalOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<ServiceOrder | null>(null);
  const [isSummaryOpen, setIsSummaryOpen] = useState(false);
  const [summaryOrder, setSummaryOrder] = useState<ServiceOrder | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isBackupOpen, setIsBackupOpen] = useState(false);
  const [isManualOpen, setIsManualOpen] = useState(false);
  const [folderModalState, setFolderModalState] = useState<{
    isOpen: boolean;
    pickTargetSlot: AttachmentSlotKey | null;
    onPickCallback: ((file: File) => void) | null;
  }>({ isOpen: false, pickTargetSlot: null, onPickCallback: null });
  const [viewerState, setViewerState] = useState<{
    isOpen: boolean;
    orderId: string;
    meta: OrderAttachmentMeta | null;
  }>({ isOpen: false, orderId: '', meta: null });
  const [printOrders, setPrintOrders] = useState<ServiceOrder[] | null>(null);
  const [rgHistoryState, setRgHistoryState] = useState<{
    isOpen: boolean;
    rg: string;
    currentOrderId?: string;
  }>({ isOpen: false, rg: '', currentOrderId: undefined });
  const [qrLabelOrders, setQrLabelOrders] = useState<ServiceOrder[]>([]);
  const [whatsappOrder, setWhatsappOrder] = useState<ServiceOrder | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);
  const [pendingOrderMerge, setPendingOrderMerge] = useState<PendingOrderMerge | null>(null);

  const isAdmin = user.role === 'ADMINISTRADOR';
  const canCreateOs = isAdmin || user.permissions.includes('create_os');
  const canEditOs = isAdmin || user.permissions.includes('edit_os');
  const canConcludeOs = isAdmin || user.permissions.includes('conclude_os');
  const canReopenOs = isAdmin || user.permissions.includes('reopen_os');
  const canDeleteOs = isAdmin || user.permissions.includes('delete_os');
  const canManageParts = isAdmin || user.permissions.includes('manage_parts');
  const canEdit = canCreateOs || canEditOs || canConcludeOs || canReopenOs || canDeleteOs || canManageParts;

  useEffect(() => {
    const clean = normalizeRgKey(focusedRg || '');
    if (!clean) return;
    const hasOpen = orders.some((o) => !isOrderCompleted(o) && normalizeRgKey(o.rg) === clean);
    const hasDone = orders.some((o) => isOrderCompleted(o) && normalizeRgKey(o.rg) === clean);
    if (hasOpen) {
      setSubTab('open');
      setOnlyWithoutOs(false);
    } else if (hasDone) {
      setSubTab('completed');
    } else {
      setSubTab('open');
      setOnlyWithoutOs(false);
    }
  }, [focusedRg, orders]);

  const syncFromServer = useCallback(
    async (allowInitialSnapshot = false) => {
      if (pushTimerRef.current !== null) return;
      setIsSyncing(true);
      try {
        const srv = await fetchServerSyncState();
        if (!srv) {
          setSyncStatus('local-only');
          return;
        }
        setSyncStatus('connected');

        const maintList = srv.stockMaintenanceEquipments || [];
        setStockMaintenance(maintList);

        const workingOrders = latestStateRef.current.orders;
        const workingParts = latestStateRef.current.parts;
        let workingConfig = latestStateRef.current.config;

        if (!srv.initialized) {
          // Seed server strictly with existing local Oficina data (never auto-create OS from Stock)
          if (srv.stockCatalogHints) {
            workingConfig = mergeWithDefaultConfig({
              ...workingConfig,
              cdds: Array.from(new Set([...(workingConfig.cdds || []), ...srv.stockCatalogHints.cdds])),
              marcas: Array.from(new Set([...(workingConfig.marcas || []), ...srv.stockCatalogHints.marcas])),
              modelos: Array.from(new Set([...(workingConfig.modelos || []), ...srv.stockCatalogHints.modelos])),
            });
            isApplyingRemoteRef.current = true;
            setConfig(workingConfig);
          }

          if (
            canEdit &&
            shouldSeedUninitializedWorkshopServer(workingOrders.length, workingParts.length)
          ) {
            const pushed = await pushServerSyncState({
              orders: workingOrders,
              parts: workingParts,
              config: workingConfig,
            });
            if (pushed?.ok) {
              lastServerUpdatedAtRef.current = pushed.updatedAt;
              try {
                localStorage.setItem(SYNC_TS_KEY, String(pushed.updatedAt));
              } catch {
                // ignore
              }
            }
          }
          initialSyncCompletedRef.current = true;
          return;
        }

        const serverOrders = Array.isArray(srv.orders) ? srv.orders : [];
        const preserveLocalOrders = shouldPreserveLocalWorkshopOrders(
          workingOrders.length,
          serverOrders.length
        );
        const serverChanged =
          !preserveLocalOrders &&
          (shouldApplyServerWorkshopState(srv.updatedAt, lastServerUpdatedAtRef.current) ||
            (allowInitialSnapshot && srv.initialized));

        if (preserveLocalOrders && canEdit) {
          const pushed = await pushServerSyncState({
            orders: workingOrders,
            parts: workingParts,
            config: workingConfig,
          });
          if (pushed?.ok) {
            lastServerUpdatedAtRef.current = pushed.updatedAt;
            try {
              localStorage.setItem(SYNC_TS_KEY, String(pushed.updatedAt));
            } catch {
              // ignore
            }
          }
        }

        const baseOrders = serverChanged
          ? serverOrders.map((o, idx) => normalizeOrderRecord(o, idx))
          : workingOrders;
        const baseParts =
          serverChanged && Array.isArray(srv.parts) && srv.parts.length > 0 ? srv.parts : workingParts;
        let baseConfig =
          serverChanged && srv.config ? mergeWithDefaultConfig(srv.config) : workingConfig;

        if (srv.stockCatalogHints) {
          baseConfig = mergeWithDefaultConfig({
            ...baseConfig,
            cdds: Array.from(new Set([...(baseConfig.cdds || []), ...srv.stockCatalogHints.cdds])),
            marcas: Array.from(new Set([...(baseConfig.marcas || []), ...srv.stockCatalogHints.marcas])),
            modelos: Array.from(new Set([...(baseConfig.modelos || []), ...srv.stockCatalogHints.modelos])),
          });
        }

        if (serverChanged) {
          isApplyingRemoteRef.current = true;
          setOrders(baseOrders);
          setParts(baseParts);
          setConfig(baseConfig);
          lastServerUpdatedAtRef.current = srv.updatedAt;
          try {
            localStorage.setItem(SYNC_TS_KEY, String(srv.updatedAt));
          } catch {
            // ignore
          }
        }
        initialSyncCompletedRef.current = true;
      } finally {
        setIsSyncing(false);
      }
    },
    [canEdit]
  );

  useEffect(() => {
    const forceInitialSync = shouldForceInitialWorkshopSync(
      initialSyncStartedRef.current,
      latestStateRef.current.orders.length
    );
    initialSyncStartedRef.current = true;
    void syncFromServer(forceInitialSync);
  }, [syncFromServer, syncTrigger]);

  // Persist locally & debounce push to shared server
  useEffect(() => {
    try {
      localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(orders));
      localStorage.setItem(PARTS_STORAGE_KEY, JSON.stringify(parts));
      localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
      setLastSavedAt(new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }));
      void saveAutoBackupSnapshot(orders, parts, config);
    } catch {
      // ignore quota issues
    }

    if (isApplyingRemoteRef.current) {
      isApplyingRemoteRef.current = false;
      return;
    }

    if (!shouldAutoPushWorkshopState(initialSyncCompletedRef.current, canEdit)) return;

    if (pushTimerRef.current !== null) {
      window.clearTimeout(pushTimerRef.current);
    }
    pushTimerRef.current = window.setTimeout(async () => {
      pushTimerRef.current = null;
      const pushed = await pushServerSyncState(latestStateRef.current);
      if (pushed?.ok) {
        lastServerUpdatedAtRef.current = pushed.updatedAt;
        try {
          localStorage.setItem(SYNC_TS_KEY, String(pushed.updatedAt));
        } catch {
          // ignore
        }
      }
    }, 500);
  }, [orders, parts, config, canEdit]);

  const openOrders = useMemo(() => orders.filter((o) => !isOrderCompleted(o)), [orders]);
  const openOrdersCount = openOrders.length;
  const completedOrdersCount = useMemo(() => orders.filter((o) => isOrderCompleted(o)).length, [orders]);

  // Quantidade de equipamentos/OS em aberto na Oficina que ainda NÃO possuem OS Orçamento nem OS Reprocesso
  const openWithoutOsCount = useMemo(
    () =>
      openOrders.filter(
        (o) => !(o.osOrcamento || '').trim() && !(o.osReprocesso || '').trim()
      ).length,
    [openOrders]
  );

  const awaitingReturnCount = useMemo(
    () =>
      openOrders.filter(
        (o) =>
          (o.statusOS || '').toUpperCase().includes('RETORNO') ||
          (o.situacaoAtual || '').toUpperCase().includes('PEÇA') ||
          (o.situacaoAtual || '').toUpperCase().includes('PECA')
      ).length,
    [openOrders]
  );

  // RGs que já possuem ordem em aberto na Oficina
  const openOrderRgsInOficina = useMemo(() => {
    const set = new Set<string>();
    for (const o of openOrders) {
      const k = normalizeRgKey(o.rg);
      if (k) set.add(k);
    }
    return set;
  }, [openOrders]);

  // Equipamentos em manutenção no Estoque que ainda NÃO possuem ordem em aberto na Oficina
  const stockMaintWithoutOs = useMemo(
    () => stockMaintenance.filter((eq) => !openOrderRgsInOficina.has(normalizeRgKey(eq.rg))),
    [stockMaintenance, openOrderRgsInOficina]
  );

  const displayedMaintList = useMemo(() => {
    const base = maintOnlyWithoutOs ? stockMaintWithoutOs : stockMaintenance;
    const q = maintSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (eq) =>
        (eq.rg || '').toLowerCase().includes(q) ||
        (eq.cdd || '').toLowerCase().includes(q) ||
        (eq.logomarca || '').toLowerCase().includes(q) ||
        (eq.modelo || '').toLowerCase().includes(q)
    );
  }, [maintOnlyWithoutOs, stockMaintWithoutOs, stockMaintenance, maintSearch]);

  const stockMaintenanceRgs = useMemo(
    () => new Set(stockMaintenance.map((m) => normalizeRgKey(m.rg))),
    [stockMaintenance]
  );

  const deductPartsStockForOrders = (
    orderList: ServiceOrder[],
    currentConfig: AppConfig
  ): { updatedOrders: ServiceOrder[]; updatedConfig: AppConfig } => {
    if (!currentConfig.autoDeductPartsStock) {
      return { updatedOrders: orderList, updatedConfig: currentConfig };
    }
    const nextStock = { ...(currentConfig.partsStock || {}) };
    let stockTouched = false;
    const updatedOrders = orderList.map((o) => {
      if (!isOrderCompleted(o)) return o;
      const selected = o.pecasSelecionadas || [];
      const alreadyDeducted = new Set(o.estoqueBaixado || []);
      const newlyDeducted: string[] = [];

      selected.forEach((partName) => {
        if (!alreadyDeducted.has(partName) && nextStock[partName]) {
          const curQty = Number(nextStock[partName].quantity || 0);
          nextStock[partName] = {
            ...nextStock[partName],
            quantity: Math.max(0, curQty - 1),
          };
          newlyDeducted.push(partName);
          stockTouched = true;
        }
      });

      if (newlyDeducted.length === 0) return o;
      return {
        ...o,
        estoqueBaixado: [...alreadyDeducted, ...newlyDeducted],
      };
    });

    if (!stockTouched) return { updatedOrders: orderList, updatedConfig: currentConfig };
    return {
      updatedOrders,
      updatedConfig: {
        ...currentConfig,
        partsStock: nextStock,
      },
    };
  };

  const synchronizeRenamedOrderAttachments = async (
    orderId: string,
    oldOs: string,
    newOs: string,
    rg: string
  ) => {
    const results = await Promise.allSettled([
      renameOrderAttachmentsLocally(orderId, oldOs, newOs, rg),
      updateServerOsNumber(orderId, oldOs, newOs, rg),
    ] as const);
    const errors: string[] = [];
    if (results[0].status === 'rejected') {
      errors.push(results[0].reason instanceof Error ? results[0].reason.message : 'Falha ao renomear anexos locais.');
    }
    if (results[1].status === 'rejected') {
      errors.push(results[1].reason instanceof Error ? results[1].reason.message : 'Falha ao renomear anexos no servidor.');
    } else {
      const serverResult = results[1].value;
      if (serverResult.ok === false) {
        errors.push(...(serverResult.errors || ['O servidor não confirmou a renomeação dos anexos.']));
      } else if (serverResult.errors?.length) {
        errors.push(...serverResult.errors);
      }
    }
    if (errors.length > 0) {
      setToastMsg(`OS salva, mas houve problema ao renomear anexo(s): ${errors.join(' ')}`);
    }
  };

  const handleSaveOrder = (order: ServiceOrder) => {
    const exists = orders.some((o) => o.id === order.id);
    if (exists && !canEditOs) return;
    if (!exists && !canCreateOs && !(user.role === 'TECNICO' && order.stockOrigin)) return;

    const duplicateCandidates = config.bloquearOsDuplicada
      ? findOrderBudgetDuplicates(orders, order)
      : [];
    if (duplicateCandidates.length > 0) {
      setPendingOrderMerge({ sourceOrder: order, candidates: duplicateCandidates });
      return;
    }

    const existing = orders.find((o) => o.id === order.id);
    const oldOs = (existing?.osOrcamento || '').trim();
    const newOs = (order.osOrcamento || '').trim();
    let finalOrder: ServiceOrder = { ...order };
    const stamp = getNowTimestampPtBr();
    const extraHistory: ServiceOrder['historico'] = [];

    if (newOs && newOs !== oldOs && (existing || (order.anexos && order.anexos.length > 0))) {
      void synchronizeRenamedOrderAttachments(order.id, oldOs, newOs, order.rg);
      finalOrder = {
        ...finalOrder,
        anexos: (finalOrder.anexos || []).map((a) => ({
          ...a,
          fileName: buildAttachmentFileName(finalOrder, a.slot, a.fileName),
        })),
      };

      extraHistory.push({
        at: stamp,
        action: `OS Orçamento alterada por ${user.full_name}`,
        detail: `De "${oldOs || '(sem OS)'}" para "${newOs}" · Anexos e Estoque atualizados`,
      });
    }

    void syncTechnicianParecerToServer({
      orderId: finalOrder.id,
      rg: finalOrder.rg,
      parecerTecnico: finalOrder.parecerTecnico,
      situacao: finalOrder.situacaoAtual,
      observacoes: finalOrder.observacoes,
      temperaturaFinal: finalOrder.temperaturaFinal,
    });

    const historyEntry = {
      at: stamp,
      action: exists ? `Editada por ${user.full_name}` : `Criada por ${user.full_name}`,
      detail: `${finalOrder.situacaoAtual || 'EM ABERTO'}${finalOrder.tecnicoResponsavel ? ` • Técnico: ${finalOrder.tecnicoResponsavel}` : ''}`,
    };
    const withHistory: ServiceOrder = {
      ...finalOrder,
      historico: [...(finalOrder.historico || []), ...extraHistory, historyEntry],
    };

    const nextList = exists
      ? orders.map((o) => (o.id === withHistory.id ? withHistory : o))
      : [withHistory, ...orders];

    const { updatedOrders, updatedConfig } = deductPartsStockForOrders(nextList, config);
    setOrders(updatedOrders);
    if (updatedConfig !== config) setConfig(updatedConfig);

    if (isOrderCompleted(withHistory) && stockMaintenanceRgs.has(normalizeRgKey(withHistory.rg))) {
      const isScrap =
        (withHistory.parecerTecnico || '').toUpperCase().includes('SUCATA') ||
        (withHistory.situacaoAtual || '').toUpperCase().includes('SUCATA');
      setStockConcludePrompt({ rg: withHistory.rg, isScrap });
    }
  };

  const handleConfirmOrderMerge = (targetId: string) => {
    if (!pendingOrderMerge) return;
    const target = orders.find((order) => order.id === targetId);
    if (!target || orderRgsConflict(target, pendingOrderMerge.sourceOrder)) {
      setToastMsg('A OS principal mudou ou o RG diverge; a integração foi cancelada sem alterar registros.');
      setPendingOrderMerge(null);
      return;
    }

    const mergedTarget = mergeDuplicateOrder(
      target,
      pendingOrderMerge.sourceOrder,
      getNowTimestampPtBr(),
      user.full_name
    );
    setOrders((previous) =>
      previous
        .filter((order) => order.id !== pendingOrderMerge.sourceOrder.id)
        .map((order) => (order.id === targetId ? mergedTarget : order))
    );
    setToastMsg(
      `OS ${pendingOrderMerge.sourceOrder.osOrcamento || ''} integrada sem apagar os dados de origem.`
    );
    setPendingOrderMerge(null);
    setIsOrderModalOpen(false);
  };

  const handleImportOrders = (
    importedOrders: ServiceOrder[],
    mode: 'append' | 'replace',
    integrations: OrderIntegrationPlan[]
  ) => {
    let nextOrders = mode === 'replace' ? [...importedOrders] : [...importedOrders, ...orders];
    let integratedCount = 0;
    let rejectedCount = 0;

    for (const integration of integrations) {
      const target = nextOrders.find((order) => order.id === integration.targetId);
      if (!target || orderRgsConflict(target, integration.incomingOrder)) {
        rejectedCount += 1;
        continue;
      }

      const mergedTarget = mergeDuplicateOrder(
        target,
        integration.incomingOrder,
        getNowTimestampPtBr(),
        user.full_name
      );
      nextOrders = nextOrders
        .filter((order) => order.id !== integration.incomingOrder.id)
        .map((order) => (order.id === integration.targetId ? mergedTarget : order));
      integratedCount += 1;
    }

    setOrders(nextOrders);
    setToastMsg(
      `${importedOrders.length} OS importada(s); ${integratedCount} duplicata(s) integrada(s).` +
        (rejectedCount ? ` ${rejectedCount} integração(ões) cancelada(s) por divergência de RG ou destino indisponível.` : '')
    );
  };

  const handleInlineUpdate = (
    orderId: string,
    field: keyof ServiceOrder,
    value: string
  ): string | null => {
    if (!canEditOs) return 'Sem permissão para editar OS.';

    // Virtual stock item (equipamento do estoque em manutenção sem OS)
    if (orderId.startsWith('stock-virtual-')) {
      const virtRg = orderId.replace('stock-virtual-', '');
      const stockEq = stockMaintenance.find((e) => e.rg === virtRg);
      if (stockEq) {
        const newOrd: ServiceOrder = {
          ...getStockOrderFields(stockEq),
          id: `os-${Date.now()}`,
          dataAvaliacao: stockEq.data_estoque || getTodayFormatted(),
          dataFinalizacao: '',
          osOrcamento: field === 'osOrcamento' ? value : '',
          parecerTecnico: field === 'parecerTecnico' ? value : 'AGUARDANDO DIAGNÓSTICO',
          statusChecklist: 'PENDENTE',
          osReprocesso: field === 'osReprocesso' ? value : '',
          statusOS: field === 'statusOS' ? value : 'ABERTA / ENTRADA',
          pecasObservacao: '',
          pecasSelecionadas: [],
          resumoPecas: '',
          situacaoAtual: field === 'situacaoAtual' ? value : 'EM ABERTO',
          anexos: [],
          tecnicoResponsavel: field === 'tecnicoResponsavel' ? value : '',
          checklistTecnico: [],
          temperaturaFinal: '',
          historico: [{ at: getNowTimestampPtBr(), action: `Criada a partir do Estoque por ${user.full_name}` }],
          estoqueBaixado: [],
        };
        handleSaveOrder(newOrd);
        return null;
      }
    }

    if (field === 'osOrcamento' && config.bloquearOsDuplicada) {
      const currentOrder = orders.find((o) => o.id === orderId);
      if (currentOrder) {
        const incomingOrder = { ...currentOrder, osOrcamento: value };
        const candidates = findOrderBudgetDuplicates(orders, incomingOrder);
        if (candidates.length > 0) {
          setPendingOrderMerge({ sourceOrder: incomingOrder, candidates });
          return null;
        }
      }

      const cleanOs = value.trim().toLowerCase();
      if (
        cleanOs &&
        orders.some(
          (o) => o.id !== orderId && (o.osOrcamento || '').trim().toLowerCase() === cleanOs
        )
      ) {
        return `OS Orçamento "${value}" já cadastrada em outra ordem.`;
      }
    }

    const existingOrder = orders.find((o) => o.id === orderId);
    const oldOs = (existingOrder?.osOrcamento || '').trim();
    const osRenamed = field === 'osOrcamento' && value.trim() && value.trim() !== oldOs;
    if (osRenamed) {
      void synchronizeRenamedOrderAttachments(
        orderId,
        oldOs,
        value.trim(),
        existingOrder?.rg || ''
      );
    }
    if (field === 'parecerTecnico' || field === 'situacaoAtual') {
      void syncTechnicianParecerToServer({
        orderId,
        rg: existingOrder?.rg || '',
        parecerTecnico: field === 'parecerTecnico' ? value : existingOrder?.parecerTecnico,
        situacao: field === 'situacaoAtual' ? value : existingOrder?.situacaoAtual,
        observacoes: existingOrder?.observacoes,
        temperaturaFinal: existingOrder?.temperaturaFinal,
      });
    }

    const stamp = getNowTimestampPtBr();
    let finalizedOrder: ServiceOrder | null = null;
    const nextList = orders.map((o) => {
      if (o.id !== orderId) return o;
      const updated = { ...o, [field]: value };
      if (osRenamed && updated.anexos && updated.anexos.length > 0) {
        updated.anexos = updated.anexos.map((a) => ({
          ...a,
          fileName: buildAttachmentFileName(updated, a.slot, a.fileName),
        }));
      }
      if (isOrderCompleted(updated) && !updated.dataFinalizacao) {
        updated.dataFinalizacao = getTodayFormatted();
        finalizedOrder = updated;
      }
      updated.historico = [
        ...(o.historico || []),
        {
          at: stamp,
          action: osRenamed ? `OS Orçamento alterada por ${user.full_name}` : `Campo ${String(field)} alterado`,
          detail: osRenamed ? `De "${oldOs || '(sem OS)'}" para "${value.trim()}"` : value || '(vazio)',
        },
      ];
      return updated;
    });

    const { updatedOrders, updatedConfig } = deductPartsStockForOrders(nextList, config);
    setOrders(updatedOrders);
    if (updatedConfig !== config) setConfig(updatedConfig);

    if (finalizedOrder && stockMaintenanceRgs.has(normalizeRgKey((finalizedOrder as ServiceOrder).rg))) {
      const ord = finalizedOrder as ServiceOrder;
      const isScrap =
        (ord.parecerTecnico || '').toUpperCase().includes('SUCATA') ||
        (ord.situacaoAtual || '').toUpperCase().includes('SUCATA');
      setStockConcludePrompt({ rg: ord.rg, isScrap });
    }
    return null;
  };

  const handleConcludeOrder = (order: ServiceOrder) => {
    if (!canConcludeOs) return;
    const today = getTodayFormatted();
    const stamp = getNowTimestampPtBr();
    const nextList = orders.map((o) =>
      o.id === order.id
        ? {
            ...o,
            situacaoAtual: 'CONCLUIDO',
            statusOS: 'OK',
            dataFinalizacao: o.dataFinalizacao || today,
            historico: [
              ...(o.historico || []),
              { at: stamp, action: `Concluída por ${user.full_name}`, detail: `Finalizada em ${o.dataFinalizacao || today}` },
            ],
          }
        : o
    );
    const { updatedOrders, updatedConfig } = deductPartsStockForOrders(nextList, config);
    setOrders(updatedOrders);
    if (updatedConfig !== config) setConfig(updatedConfig);

    if (stockMaintenanceRgs.has(normalizeRgKey(order.rg))) {
      const isScrap = (order.parecerTecnico || '').toUpperCase().includes('SUCATA');
      setStockConcludePrompt({ rg: order.rg, isScrap });
    }
  };

  const handleReopenOrder = (order: ServiceOrder) => {
    if (!canReopenOs) return;
    const stamp = getNowTimestampPtBr();
    setOrders((prev) =>
      prev.map((o) =>
        o.id === order.id
          ? {
              ...o,
              situacaoAtual: 'EM ABERTO',
              statusOS: o.statusOS === 'OK' || o.statusOS === 'ENCERRADA' ? 'EM EXECUÇÃO / REPARO' : o.statusOS,
              historico: [...(o.historico || []), { at: stamp, action: `Reaberta por ${user.full_name}` }],
            }
          : o
      )
    );
  };

  const handleDeleteOrder = (id: string) => {
    if (!canDeleteOs) return;
    setConfirmDialog({
      title: 'Excluir Ordem de Serviço',
      message: 'Deseja realmente excluir esta OS e seus anexos da Oficina?',
      confirmLabel: 'Excluir OS',
      onConfirm: () => {
        setConfirmDialog(null);
        setOrders((prev) => removeOrdersAndRestoreSources(prev, new Set([id])));
        void deleteAllOrderAttachments(id);
      },
    });
  };

  const handleBulkUpdate = (ids: string[], updates: Partial<ServiceOrder>) => {
    if (!canEditOs) return;
    const idSet = new Set(ids);
    const stamp = getNowTimestampPtBr();
    const nextList = orders.map((o) => {
      if (!idSet.has(o.id)) return o;
      const merged = { ...o, ...updates };
      if (isOrderCompleted(merged) && !merged.dataFinalizacao) {
        merged.dataFinalizacao = getTodayFormatted();
      }
      merged.historico = [...(o.historico || []), { at: stamp, action: `Edição em massa (${user.full_name})` }];
      return merged;
    });
    const { updatedOrders, updatedConfig } = deductPartsStockForOrders(nextList, config);
    setOrders(updatedOrders);
    if (updatedConfig !== config) setConfig(updatedConfig);
  };

  const handleBulkConclude = (ids: string[]) => {
    if (!canConcludeOs) return;
    const idSet = new Set(ids);
    const today = getTodayFormatted();
    const stamp = getNowTimestampPtBr();
    const nextList = orders.map((o) =>
      idSet.has(o.id)
        ? {
            ...o,
            situacaoAtual: 'CONCLUIDO',
            statusOS: 'OK',
            dataFinalizacao: o.dataFinalizacao || today,
            historico: [...(o.historico || []), { at: stamp, action: `Conclusão em massa (${user.full_name})` }],
          }
        : o
    );
    const { updatedOrders, updatedConfig } = deductPartsStockForOrders(nextList, config);
    setOrders(updatedOrders);
    if (updatedConfig !== config) setConfig(updatedConfig);
  };

  const handleBulkReopen = (ids: string[]) => {
    if (!canReopenOs) return;
    const idSet = new Set(ids);
    const stamp = getNowTimestampPtBr();
    setOrders((prev) =>
      prev.map((o) =>
        idSet.has(o.id)
          ? {
              ...o,
              situacaoAtual: 'EM ABERTO',
              statusOS: o.statusOS === 'OK' || o.statusOS === 'ENCERRADA' ? 'EM EXECUÇÃO / REPARO' : o.statusOS,
              historico: [...(o.historico || []), { at: stamp, action: `Reabertura em massa (${user.full_name})` }],
            }
          : o
      )
    );
  };

  const handleBulkDelete = (ids: string[]) => {
    if (!canDeleteOs) return;
    setConfirmDialog({
      title: 'Excluir OS Selecionadas',
      message: `Deseja excluir ${ids.length} OS selecionada(s) permanentemente da Oficina?`,
      confirmLabel: `Excluir ${ids.length} OS`,
      onConfirm: () => {
        setConfirmDialog(null);
        const idSet = new Set(ids);
        setOrders((prev) => removeOrdersAndRestoreSources(prev, idSet));
        ids.forEach((id) => void deleteAllOrderAttachments(id));
      },
    });
  };

  const handleUpdateStockAfterConclude = async (condicaoTarget: 'Liberado' | 'Sucata') => {
    if (!stockConcludePrompt) return;
    const res = await syncStockConditionFromOficina({
      rg: stockConcludePrompt.rg,
      condicao: condicaoTarget,
      status: condicaoTarget === 'Sucata' ? 'Descartado' : 'Disponível',
      obs: `OS concluída na Oficina por ${user.full_name}`,
    });
    if (res?.ok) {
      setToastMsg(`RG ${res.rg} atualizado no Estoque para "${res.condicao}" (${res.status}).`);
      onStockUpdated();
      await syncFromServer();
    }
    setStockConcludePrompt(null);
  };

  const handleOpenOrCreateOrderForStockEq = (eq: StockMaintenanceEquipment) => {
    const rgKey = normalizeRgKey(eq.rg);
    const existing = orders.find((o) => normalizeRgKey(o.rg) === rgKey && !isOrderCompleted(o));
    if (existing) {
      setEditingOrder(existing);
      setIsOrderModalOpen(true);
      return;
    }
    if (!canCreateOs) {
      setToastMsg('Seu perfil não possui permissão para criar novas OS na Oficina.');
      return;
    }
    const newOrd: ServiceOrder = {
      ...getStockOrderFields(eq),
      id: `os-${Date.now()}`,
      dataAvaliacao: eq.data_estoque || getTodayFormatted(),
      dataFinalizacao: '',
      parecerTecnico: 'AGUARDANDO DIAGNÓSTICO',
      statusChecklist: 'PENDENTE',
      osReprocesso: '',
      statusOS: 'ABERTA / ENTRADA',
      pecasObservacao: '',
      pecasSelecionadas: [],
      resumoPecas: '',
      situacaoAtual: 'EM ABERTO',
      anexos: [],
      tecnicoResponsavel: '',
      checklistTecnico: [],
      temperaturaFinal: '',
      historico: [{ at: getNowTimestampPtBr(), action: 'OS criada manualmente na Oficina' }],
      estoqueBaixado: [],
    };
    setEditingOrder(newOrd);
    setIsOrderModalOpen(true);
  };

  const isTechnicianRole = user.role === 'TECNICO';
  const effectiveMobileTechMode = isTechnicianRole ? true : isMobileTechMode;

  return (
    <div className="space-y-4 text-slate-900 dark:text-slate-100">
      {/* KPI Strip — oculto para perfil TECNICO */}
      {!isTechnicianRole && (
      <div className="no-print grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <button
          type="button"
          onClick={() => {
            setSubTab('open');
            setOnlyWithoutOs(false);
          }}
          className={`text-left p-3 rounded-xl border transition-colors bg-white dark:bg-slate-900 ${
            subTab === 'open' && !onlyWithoutOs
              ? 'border-blue-600 ring-1 ring-blue-600/30'
              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
            OS em Aberto
          </div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {openOrdersCount}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubTab('open');
            setOnlyWithoutOs((prev) => (subTab === 'open' ? !prev : true));
          }}
          title="Filtrar na Oficina apenas equipamentos sem OS de Orçamento e sem OS de Reprocesso"
          className={`text-left p-3 rounded-xl border transition-colors bg-white dark:bg-slate-900 ${
            subTab === 'open' && onlyWithoutOs
              ? 'border-amber-500 ring-2 ring-amber-500/30 bg-amber-50/40 dark:bg-amber-950/20'
              : 'border-slate-200 dark:border-slate-800 hover:border-amber-400'
          }`}
        >
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-400 truncate">
            <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
            <span className="truncate">Sem OS (Orç./Reproc.)</span>
          </div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-amber-600 dark:text-amber-400">
            {openWithoutOsCount}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setShowMaintBannerList((prev) => !prev);
            setMaintOnlyWithoutOs(true);
          }}
          title="Equipamentos em manutenção no Estoque ainda sem OS (Orçamento ou Reprocesso) lançada na Oficina"
          className={`text-left p-3 rounded-xl border transition-colors bg-white dark:bg-slate-900 ${
            showMaintBannerList && maintOnlyWithoutOs
              ? 'border-blue-600 ring-1 ring-blue-600/30'
              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate">
            <span className="w-2 h-2 rounded-full bg-blue-600 shrink-0" />
            <span className="truncate">Estoque Manut. s/ OS</span>
          </div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-blue-700 dark:text-blue-400">
            {stockMaintWithoutOs.length}
          </div>
        </button>

        <div className="text-left p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate">
            <span className="w-2 h-2 rounded-full bg-orange-500 shrink-0" />
            <span className="truncate">Ag. Retorno / Peças</span>
          </div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {awaitingReturnCount}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setSubTab('completed')}
          className={`text-left p-3 rounded-xl border transition-colors bg-white dark:bg-slate-900 ${
            subTab === 'completed'
              ? 'border-blue-600 ring-1 ring-blue-600/30'
              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate">
            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
            <span className="truncate">OS Concluídas</span>
          </div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
            {completedOrdersCount}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('catalog')}
          className={`text-left p-3 rounded-xl border transition-colors bg-white dark:bg-slate-900 ${
            subTab === 'catalog'
              ? 'border-blue-600 ring-1 ring-blue-600/30'
              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate">
            <span className="w-2 h-2 rounded-full bg-indigo-500 shrink-0" />
            <span className="truncate">Peças no Catálogo</span>
          </div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {parts.length}
          </div>
        </button>
      </div>
      )}

      {/* Cabeçalho de ações e sub-abas — oculto para perfil TECNICO */}
      {!isTechnicianRole && (
      <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Sub-abas da Oficina */}
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'open' as OficinaSubTab, label: `OS em Aberto (${openOrdersCount})`, icon: ClipboardList },
              { id: 'completed' as OficinaSubTab, label: `OS Concluídas (${completedOrdersCount})`, icon: CheckCircle2 },
              { id: 'catalog' as OficinaSubTab, label: `Peças & Estoque (${parts.length})`, icon: Package },
              { id: 'dashboard' as OficinaSubTab, label: 'Dashboard Oficina', icon: BarChart3 },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = subTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSubTab(tab.id)}
                  style={active ? { backgroundColor: 'var(--tec-button-bg)' } : undefined}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    active
                      ? 'text-white shadow-sm'
                      : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {canCreateOs && (
              <button
                type="button"
                onClick={() => {
                  setEditingOrder(null);
                  setIsOrderModalOpen(true);
                }}
                style={{ backgroundColor: 'var(--tec-button-bg)' }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-white shadow-sm hover:opacity-95"
              >
                <Plus className="w-3.5 h-3.5" />
                Nova OS
              </button>
            )}
            {canCreateOs && (
              <button
                type="button"
                onClick={() => setIsImportOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                Importar XLSX
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                setFolderModalState({ isOpen: true, pickTargetSlot: null, onPickCallback: null })
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200"
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-600" />
              Anexos
            </button>
            <button
              type="button"
              onClick={() => setIsBackupOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200"
              title="Compatível com backups .json do Controle de Oficina"
            >
              <Archive className="w-3.5 h-3.5 text-sky-600" />
              Backup .json
            </button>
            <button
              type="button"
              onClick={() => setIsSettingsOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200"
            >
              <Settings className="w-3.5 h-3.5" />
              Configurar
            </button>
            <button
              type="button"
              onClick={() => setIsMobileTechMode((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                isMobileTechMode
                  ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                  : 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/40'
              }`}
              title="Abrir painel enxuto mobile para técnico"
            >
              <Smartphone className="w-3.5 h-3.5" />
              {isMobileTechMode ? 'Tabela Completa' : 'Painel Técnico Mobile'}
            </button>
            <button
              type="button"
              onClick={() => setIsManualOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200"
            >
              <BookOpen className="w-3.5 h-3.5 text-indigo-500" />
              Manual
            </button>
          </div>
        </div>

        {/* Barra de Referência Estoque -> Oficina (sem importação automática de OS) */}
        <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-slate-600 dark:text-slate-300">
            <Wrench className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span>
              <strong>Consulta Estoque (Em manutenção):</strong>{' '}
              <span className="font-semibold text-blue-700 dark:text-blue-400">
                {stockMaintWithoutOs.length}
              </span>{' '}
              sem OS na Oficina ({stockMaintenance.length} total em manutenção no Estoque).{' '}
              <span className="text-slate-400">Criação de OS é manual.</span>
            </span>
            <span
              className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                syncStatus === 'connected'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                  : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
              }`}
            >
              {syncStatus === 'connected' ? 'Sincronizado' : 'Local'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {stockMaintenance.length > 0 && (
              <button
                type="button"
                onClick={() => setShowMaintBannerList((v) => !v)}
                className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-700 font-medium"
              >
                {showMaintBannerList
                  ? 'Ocultar consulta do Estoque'
                  : `Consultar Estoque (${stockMaintWithoutOs.length} s/ OS)`}
              </button>
            )}
            <button
              type="button"
              disabled={isSyncing}
              onClick={() => syncFromServer()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 font-medium text-slate-700 dark:text-slate-200 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              Sincronizar
            </button>
          </div>
        </div>

        {showMaintBannerList && stockMaintenance.length > 0 && (
          <div className="border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 rounded-xl p-3 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMaintOnlyWithoutOs(true)}
                  className={`px-2.5 py-1 rounded-lg font-medium border ${
                    maintOnlyWithoutOs
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  Sem OS na Oficina ({stockMaintWithoutOs.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMaintOnlyWithoutOs(false)}
                  className={`px-2.5 py-1 rounded-lg font-medium border ${
                    !maintOnlyWithoutOs
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  Todos em manutenção ({stockMaintenance.length})
                </button>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={maintSearch}
                  onChange={(e) => setMaintSearch(e.target.value)}
                  placeholder="Filtrar RG, CDD, marca..."
                  className="w-full pl-8 pr-3 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            </div>

            {displayedMaintList.length === 0 ? (
              <div className="py-4 text-center text-slate-500 dark:text-slate-400">
                {maintOnlyWithoutOs
                  ? 'Todos os equipamentos em manutenção do Estoque já possuem OS de Orçamento ou Reprocesso na Oficina.'
                  : 'Nenhum equipamento encontrado para este filtro.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 max-h-60 overflow-y-auto">
                {displayedMaintList.map((eq) => {
                  const rgKey = normalizeRgKey(eq.rg);
                  const matchingOs = orders.find((o) => normalizeRgKey(o.rg) === rgKey && !isOrderCompleted(o));
                  const hasOsNum = Boolean(
                    matchingOs && ((matchingOs.osOrcamento || '').trim() || (matchingOs.osReprocesso || '').trim())
                  );
                  return (
                    <div
                      key={eq.rg}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg p-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-slate-900 dark:text-slate-100 truncate">
                          RG {eq.rg}{' '}
                          <span className="font-sans font-normal text-slate-500 dark:text-slate-400">
                            · {eq.cdd || '-'} · {eq.logomarca || '-'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {eq.modelo || '-'} ·{' '}
                          {hasOsNum ? (
                            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                              OS {matchingOs?.osOrcamento || matchingOs?.osReprocesso}
                            </span>
                          ) : matchingOs ? (
                            <span className="text-amber-600 dark:text-amber-400 font-semibold">
                              Na fila sem nº de OS
                            </span>
                          ) : (
                            <span className="text-amber-600 dark:text-amber-400 font-semibold">
                              Sem OS na Oficina
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleOpenOrCreateOrderForStockEq(eq)}
                          style={{ backgroundColor: 'var(--tec-button-bg)' }}
                          className="px-2 py-1 rounded text-white font-medium hover:opacity-90"
                        >
                          {matchingOs ? 'Abrir' : 'Criar OS'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenEquipmentInStock(eq.rg)}
                          className="p-1.5 rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Abrir ficha completa no Estoque"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
      )}

      {toastMsg && (
        <div className="no-print p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
          <span>{toastMsg}</span>
          <button type="button" onClick={() => setToastMsg('')} className="text-emerald-700 dark:text-emerald-300 hover:opacity-75">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {!isTechnicianRole && stockConcludePrompt && (
        <div className="no-print p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-xs text-amber-950 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <strong>Equipamento RG {stockConcludePrompt.rg}</strong> está como <em>Em manutenção</em> no Estoque. Deseja atualizar a condição dele agora?
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleUpdateStockAfterConclude('Liberado')}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
            >
              Marcar &quot;Liberado&quot; no Estoque
            </button>
            <button
              type="button"
              onClick={() => handleUpdateStockAfterConclude('Sucata')}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold"
            >
              Marcar &quot;Sucata&quot; no Estoque
            </button>
            <button
              type="button"
              onClick={() => setStockConcludePrompt(null)}
              className="px-3 py-1.5 rounded-lg border border-amber-400 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40 font-medium"
            >
              Manter como está
            </button>
          </div>
        </div>
      )}

      {!isTechnicianRole && focusedRg && (
        <div className="no-print p-3 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 text-xs text-blue-900 dark:text-blue-200 flex flex-wrap items-center justify-between gap-2">
          <span>
            Filtro direto do Estoque ativo para o equipamento <strong className="font-mono">RG {focusedRg}</strong>.
          </span>
          <button
            type="button"
            onClick={() => onClearFocusedRg?.()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-blue-300 dark:border-blue-700 font-semibold hover:bg-blue-100 dark:hover:bg-slate-700"
          >
            <X className="w-3.5 h-3.5" />
            Limpar filtro de RG
          </button>
        </div>
      )}

      {/* Painel Enxuto Mobile do Técnico OU Sub-abas normais da Oficina */}
      {effectiveMobileTechMode ? (
        <div className="space-y-4">
          <MobileTechnicianView
            orders={orders}
            config={config}
            user={user}
            catalogs={catalogs}
            stockMaintenanceEquipments={stockMaintWithoutOs}
            onSaveOrder={handleSaveOrder}
            onRefresh={() => syncFromServer()}
            onExitToFullView={isTechnicianRole ? undefined : () => setIsMobileTechMode(false)}
          />
        </div>
      ) : (
        <>
          {/* Conteúdo principal da sub-aba ativa */}
          {subTab === 'open' && (
            <TableView
              orders={orders}
              config={config}
              focusedRg={focusedRg}
              stockMaintenanceEquipments={stockMaintWithoutOs}
              onOpenOrCreateForStockEq={handleOpenOrCreateOrderForStockEq}
              canEdit={canEditOs}
              canConclude={canConcludeOs}
              canDelete={canDeleteOs}
              onlyWithoutOs={onlyWithoutOs}
              onChangeOnlyWithoutOs={setOnlyWithoutOs}
              onEdit={(order) => {
                setEditingOrder(order);
                setIsOrderModalOpen(true);
              }}
              onDelete={handleDeleteOrder}
              onViewSummary={(order) => {
                setSummaryOrder(order);
                setIsSummaryOpen(true);
              }}
              onConclude={handleConcludeOrder}
              onInlineUpdate={handleInlineUpdate}
              onBulkUpdate={handleBulkUpdate}
              onBulkConclude={handleBulkConclude}
              onBulkDelete={handleBulkDelete}
              onPrintSelected={(selected) => setPrintOrders(selected)}
              tableZoom={tableZoom}
              onChangeZoom={(z) => {
                setTableZoom(z);
                setConfig((prev) => ({ ...prev, tableZoom: z }));
              }}
              onOpenRgHistory={(rg, currentOrderId) =>
                setRgHistoryState({ isOpen: true, rg, currentOrderId })
              }
              onOpenQrLabel={(order) => setQrLabelOrders([order])}
              onOpenBatchQrLabels={(selected) => setQrLabelOrders(selected.slice(0, 10))}
              onOpenWhatsApp={(order) => setWhatsappOrder(order)}
            />
          )}

      {subTab === 'completed' && (
        <CompletedTableView
          orders={orders}
          config={config}
          focusedRg={focusedRg}
          canEdit={canEditOs}
          canReopen={canReopenOs}
          canDelete={canDeleteOs}
          onEdit={(order) => {
            setEditingOrder(order);
            setIsOrderModalOpen(true);
          }}
          onDelete={handleDeleteOrder}
          onViewSummary={(order) => {
            setSummaryOrder(order);
            setIsSummaryOpen(true);
          }}
          onReopen={handleReopenOrder}
          onInlineUpdate={handleInlineUpdate}
          onBulkUpdate={handleBulkUpdate}
          onBulkReopen={handleBulkReopen}
          onBulkDelete={handleBulkDelete}
          onPrintSelected={(selected) => setPrintOrders(selected)}
          tableZoom={tableZoom}
          onChangeZoom={(z) => {
            setTableZoom(z);
            setConfig((prev) => ({ ...prev, tableZoom: z }));
          }}
          onOpenRgHistory={(rg, currentOrderId) =>
            setRgHistoryState({ isOpen: true, rg, currentOrderId })
          }
          onOpenQrLabel={(order) => setQrLabelOrders([order])}
          onOpenBatchQrLabels={(selected) => setQrLabelOrders(selected.slice(0, 10))}
          onOpenWhatsApp={(order) => setWhatsappOrder(order)}
        />
      )}

      {subTab === 'catalog' && (
        <PartsCatalogView
          parts={parts}
          config={config}
          canManageParts={canManageParts}
          onAddPart={(partName) => {
            if (!canManageParts) return;
            const clean = partName.trim();
            if (!clean || parts.includes(clean)) return;
            setParts((prev) => [...prev, clean]);
          }}
          onRemovePart={(partName) => {
            if (!canManageParts) return;
            setParts((prev) => prev.filter((p) => p !== partName));
          }}
          onUpdatePartStock={(partName, info) => {
            if (!canManageParts) return;
            setConfig((prev) => ({
              ...prev,
              partsStock: {
                ...(prev.partsStock || {}),
                [partName]: info,
              },
            }));
          }}
        />
      )}

      {subTab === 'dashboard' && <DashboardView orders={orders} config={config} />}
        </>
      )}

      {/* Modais da Oficina */}
      <OrderModal
        isOpen={isOrderModalOpen}
        onClose={() => setIsOrderModalOpen(false)}
        onSave={handleSaveOrder}
        onRequestMerge={(sourceOrder, candidates) =>
          setPendingOrderMerge({ sourceOrder, candidates })
        }
        initialOrder={editingOrder}
        existingOrders={orders}
        partsList={parts}
        config={config}
        canEdit={editingOrder ? canEditOs : canCreateOs}
        canConclude={canConcludeOs}
        onOpenAttachment={(orderId, meta) => setViewerState({ isOpen: true, orderId, meta })}
        onOpenFolderManager={() =>
          setFolderModalState({ isOpen: true, pickTargetSlot: null, onPickCallback: null })
        }
        onOpenFolderForSlot={(slot, onPicked) =>
          setFolderModalState({ isOpen: true, pickTargetSlot: slot, onPickCallback: onPicked })
        }
        onOpenRgHistory={(rg, currentOrderId) =>
          setRgHistoryState({ isOpen: true, rg, currentOrderId })
        }
        onOpenQrLabel={(order) => setQrLabelOrders([order])}
        onOpenWhatsApp={(order) => setWhatsappOrder(order)}
      />

      <OSSummaryModal
        isOpen={isSummaryOpen}
        onClose={() => setIsSummaryOpen(false)}
        order={summaryOrder}
        config={config}
        onOpenAttachment={(orderId, meta) => setViewerState({ isOpen: true, orderId, meta })}
        onOpenRgHistory={(rg, currentOrderId) =>
          setRgHistoryState({ isOpen: true, rg, currentOrderId })
        }
        onOpenQrLabel={(order) => setQrLabelOrders([order])}
        onOpenWhatsApp={(order) => setWhatsappOrder(order)}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        config={config}
        onSaveConfig={(nextCfg) => setConfig(mergeWithDefaultConfig(nextCfg))}
      />

      <ImportModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        onImport={handleImportOrders}
        existingOrders={orders}
        config={config}
        partsList={parts}
      />

      {pendingOrderMerge && (
        <OrderMergeReviewModal
          key={pendingOrderMerge.sourceOrder.id}
          sourceOrder={pendingOrderMerge.sourceOrder}
          candidates={pendingOrderMerge.candidates.map(
            (candidate) => orders.find((order) => order.id === candidate.id) || candidate
          )}
          onCancel={() => setPendingOrderMerge(null)}
          onIntegrate={handleConfirmOrderMerge}
        />
      )}

      <BackupModal
        isOpen={isBackupOpen}
        onClose={() => setIsBackupOpen(false)}
        canManageBackups={isAdmin || user.permissions.includes('manage_backups')}
        orders={orders}
        parts={parts}
        config={config}
        lastSavedAt={lastSavedAt}
        onRestoreBackup={(data) => {
          setOrders(data.orders.map((o, idx) => normalizeOrderRecord(o, idx)));
          setParts(data.parts.length > 0 ? data.parts : parts);
          setConfig(mergeWithDefaultConfig(data.config));
          setToastMsg(`Backup da Oficina restaurado (${data.orders.length} OS).`);
        }}
        onBackupExported={(iso) => setConfig((prev) => ({ ...prev, lastManualBackupAt: iso }))}
      />

      <AttachmentViewerModal
        isOpen={viewerState.isOpen}
        onClose={() => setViewerState({ isOpen: false, orderId: '', meta: null })}
        orderId={viewerState.orderId}
        slot={viewerState.meta?.slot || null}
        fileName={viewerState.meta?.fileName || ''}
        mimeType={viewerState.meta?.mimeType || ''}
      />

      <PrintOrdersModal
        isOpen={!!printOrders}
        onClose={() => setPrintOrders(null)}
        orders={printOrders || []}
        systemTitle={company?.name || config.tituloSistema || DEFAULT_CONFIG.tituloSistema}
        customLogo={company?.logoDataUrl || config.customLogo}
      />

      <SystemManualModal
        isOpen={isManualOpen}
        onClose={() => setIsManualOpen(false)}
        systemTitle={company?.name || config.tituloSistema || DEFAULT_CONFIG.tituloSistema}
      />

      <AttachmentsFolderModal
        isOpen={folderModalState.isOpen}
        onClose={() =>
          setFolderModalState({ isOpen: false, pickTargetSlot: null, onPickCallback: null })
        }
        orders={orders}
        onOpenAttachment={(orderId, meta) => setViewerState({ isOpen: true, orderId, meta })}
        onEditOrder={(order) => {
          setEditingOrder(order);
          setIsOrderModalOpen(true);
        }}
        pickTargetSlot={folderModalState.pickTargetSlot}
        onPickFileForSlot={
          folderModalState.onPickCallback
            ? (_slot, file) => {
                folderModalState.onPickCallback?.(file);
              }
            : undefined
        }
      />

      <EquipmentHistoryModal
        isOpen={rgHistoryState.isOpen}
        onClose={() => setRgHistoryState({ isOpen: false, rg: '', currentOrderId: undefined })}
        rg={rgHistoryState.rg}
        orders={orders}
        warrantyAlertDays={config.warrantyAlertDays ?? 90}
        currentOrderId={rgHistoryState.currentOrderId}
        onSelectOrder={(order) => {
          setRgHistoryState({ isOpen: false, rg: '', currentOrderId: undefined });
          setEditingOrder(order);
          setIsOrderModalOpen(true);
        }}
      />

      <QrLabelModal
        isOpen={qrLabelOrders.length > 0}
        onClose={() => setQrLabelOrders([])}
        orders={qrLabelOrders}
        config={config}
        systemTitle={company?.name || config.tituloSistema || DEFAULT_CONFIG.tituloSistema}
        customLogo={company?.logoDataUrl || config.customLogo}
      />

      <WhatsAppShareModal
        isOpen={!!whatsappOrder}
        onClose={() => setWhatsappOrder(null)}
        order={whatsappOrder}
        defaultIncludeExtras={config.whatsappIncludeExtraDetails ?? false}
      />

      {confirmDialog && (
        <div className="no-print fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 dark:border dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div style={{ backgroundColor: 'var(--tec-primary)' }} className="text-white px-5 py-4 flex items-center justify-between">
              <div className="flex items-center space-x-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-400" />
                <h3 className="text-base font-bold">{confirmDialog.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setConfirmDialog(null)}
                className="text-slate-300 hover:text-white p-1 rounded-lg hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-5">
              <p className="text-sm text-slate-600 dark:text-slate-300 font-medium">{confirmDialog.message}</p>
              <div className="flex items-center justify-end space-x-3">
                <button
                  type="button"
                  onClick={() => setConfirmDialog(null)}
                  className="px-4 py-2 rounded-xl text-sm font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={confirmDialog.onConfirm}
                  className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-sm font-bold shadow transition"
                >
                  {confirmDialog.confirmLabel}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
