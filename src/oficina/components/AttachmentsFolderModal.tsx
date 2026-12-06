import React, { useEffect, useState, useMemo } from 'react';
import {
  ServiceOrder,
  OrderAttachmentMeta,
  AttachmentSlotKey,
  ATTACHMENT_SLOTS,
} from '../types';
import {
  StoredAttachmentRecord,
  LocalFolderFileItem,
  getAllAttachmentRecords,
  isFileSystemFolderSupported,
  getLinkedLocalFolder,
  pickAndSaveLocalFolder,
  clearLinkedLocalFolder,
  syncAllAttachmentsToLocalFolder,
  listFilesFromLinkedFolder,
  fetchServerAttachmentList,
  getServerAttachmentRawUrl,
  getAttachmentFile,
} from '../utils/attachmentsDb';
import type { ServerAttachmentListItem } from '../utils/networkSync';
import {
  X,
  FolderOpen,
  FolderPlus,
  RefreshCw,
  Search,
  Eye,
  Download,
  FileText,
  Image as ImageIcon,
  ArrowLeft,
  HardDrive,
  CheckCircle2,
  AlertCircle,
  Edit2,
  Unlink,
  Check,
} from 'lucide-react';

interface AttachmentsFolderModalProps {
  isOpen: boolean;
  onClose: () => void;
  orders: ServiceOrder[];
  onOpenAttachment: (orderId: string, meta: OrderAttachmentMeta) => void;
  onEditOrder?: (order: ServiceOrder) => void;
  // Optional picker mode when opened from OrderModal for a specific slot
  pickTargetSlot?: AttachmentSlotKey | null;
  onPickFileForSlot?: (slot: AttachmentSlotKey, file: File) => void;
}

export const AttachmentsFolderModal: React.FC<AttachmentsFolderModalProps> = ({
  isOpen,
  onClose,
  orders,
  onOpenAttachment,
  onEditOrder,
  pickTargetSlot = null,
  onPickFileForSlot,
}) => {
  const [activeView, setActiveView] = useState<'system' | 'pc_folder'>('system');
  const [records, setRecords] = useState<StoredAttachmentRecord[]>([]);
  const [serverItems, setServerItems] = useState<ServerAttachmentListItem[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});

  // Linked PC folder state
  const fsSupported = isFileSystemFolderSupported();
  const [linkedFolderName, setLinkedFolderName] = useState<string>('');
  const [pcFiles, setPcFiles] = useState<LocalFolderFileItem[]>([]);
  const [pcThumbUrls, setPcThumbUrls] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setStatusMsg('');
    setErrorMsg('');
    setSelectedOrderId(null);

    if (pickTargetSlot) {
      setActiveView('pc_folder');
    }

    let cancelled = false;
    const createdUrls: string[] = [];

    getAllAttachmentRecords()
      .then(list => {
        if (cancelled) return;
        setRecords(list);
        const map: Record<string, string> = {};
        for (const rec of list) {
          if (rec.mimeType.startsWith('image/')) {
            const url = URL.createObjectURL(rec.blob);
            createdUrls.push(url);
            map[rec.id] = url;
          }
        }
        setThumbUrls(map);
      })
      .catch(err => console.error(err));

    fetchServerAttachmentList()
      .then(list => {
        if (!cancelled) setServerItems(list);
      })
      .catch(() => {});

    getLinkedLocalFolder()
      .then(async handle => {
        if (cancelled) return;
        if (handle) {
          setLinkedFolderName(handle.name);
          try {
            const res = await listFilesFromLinkedFolder();
            if (!cancelled && res) {
              setPcFiles(res.files);
              const pMap: Record<string, string> = {};
              for (const f of res.files) {
                if (f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name)) {
                  const u = URL.createObjectURL(f.file);
                  createdUrls.push(u);
                  pMap[f.name] = u;
                }
              }
              setPcThumbUrls(pMap);
            }
          } catch {
            // Permission may need user click
          }
        } else {
          setLinkedFolderName('');
          setPcFiles([]);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      createdUrls.forEach(u => URL.revokeObjectURL(u));
    };
  }, [isOpen, pickTargetSlot]);

  const orderMap = useMemo(() => {
    const map = new Map<string, ServiceOrder>();
    for (const o of orders) map.set(o.id, o);
    return map;
  }, [orders]);

  type MergedAttachmentEntry = {
    id: string;
    orderId: string;
    slot: AttachmentSlotKey;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    uploadedAt: string;
    localRecord?: StoredAttachmentRecord;
    rawUrl: string;
  };

  const groupedByOrder = useMemo(() => {
    const itemMap = new Map<string, MergedAttachmentEntry>();

    for (const rec of records) {
      itemMap.set(rec.id, {
        id: rec.id,
        orderId: rec.orderId,
        slot: rec.slot,
        fileName: rec.fileName,
        mimeType: rec.mimeType,
        sizeBytes: rec.blob.size,
        uploadedAt: rec.uploadedAt,
        localRecord: rec,
        rawUrl: getServerAttachmentRawUrl(rec.orderId, rec.slot, false),
      });
    }

    for (const srv of serverItems) {
      const id = `${srv.order_id}::${srv.slot}`;
      if (!itemMap.has(id)) {
        itemMap.set(id, {
          id,
          orderId: srv.order_id,
          slot: srv.slot,
          fileName: srv.file_name,
          mimeType: srv.mime_type || 'application/octet-stream',
          sizeBytes: srv.size_bytes || 0,
          uploadedAt: srv.uploaded_at || new Date().toISOString(),
          rawUrl: getServerAttachmentRawUrl(srv.order_id, srv.slot, false),
        });
      }
    }

    const map = new Map<
      string,
      {
        orderId: string;
        order: ServiceOrder | undefined;
        items: MergedAttachmentEntry[];
      }
    >();

    for (const entry of itemMap.values()) {
      const existing = map.get(entry.orderId);
      if (existing) {
        existing.items.push(entry);
      } else {
        map.set(entry.orderId, {
          orderId: entry.orderId,
          order: orderMap.get(entry.orderId),
          items: [entry],
        });
      }
    }

    const q = search.trim().toLowerCase();
    return Array.from(map.values())
      .filter(group => {
        if (!q) return true;
        const o = group.order;
        const matchOrder =
          o &&
          ((o.osOrcamento || '').toLowerCase().includes(q) ||
            (o.osReprocesso || '').toLowerCase().includes(q) ||
            (o.rg || '').toLowerCase().includes(q) ||
            (o.marca || '').toLowerCase().includes(q) ||
            (o.cdd || '').toLowerCase().includes(q));
        const matchFiles = group.items.some(i => i.fileName.toLowerCase().includes(q));
        return Boolean(matchOrder || matchFiles);
      })
      .sort((a, b) => {
        const aName = a.order?.osOrcamento || a.order?.rg || a.orderId;
        const bName = b.order?.osOrcamento || b.order?.rg || b.orderId;
        return aName.localeCompare(bName, 'pt-BR', { numeric: true });
      });
  }, [records, serverItems, orderMap, search]);

  const filteredPcFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return pcFiles;
    return pcFiles.filter(f => f.name.toLowerCase().includes(q));
  }, [pcFiles, search]);

  if (!isOpen) return null;

  const refreshPcFolderFiles = async () => {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await listFilesFromLinkedFolder();
      if (res) {
        setLinkedFolderName(res.folderName);
        setPcFiles(res.files);
        setPcThumbUrls(prev => {
          Object.values(prev).forEach(u => URL.revokeObjectURL(u));
          const next: Record<string, string> = {};
          for (const f of res.files) {
            if (f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name)) {
              next[f.name] = URL.createObjectURL(f.file);
            }
          }
          return next;
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao listar arquivos da pasta.');
    } finally {
      setBusy(false);
    }
  };

  const handleLinkFolder = async () => {
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const handle = await pickAndSaveLocalFolder();
      if (handle) {
        setLinkedFolderName(handle.name);
        setStatusMsg(`Pasta "${handle.name}" vinculada! Novos anexos serão salvos nela automaticamente.`);
        await refreshPcFolderFiles();
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setErrorMsg(err instanceof Error ? err.message : 'Não foi possível vincular a pasta.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSyncAllToPc = async () => {
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await syncAllAttachmentsToLocalFolder();
      setLinkedFolderName(res.folderName);
      setStatusMsg(
        `${res.synced} arquivo(s) gravado(s) na pasta "${res.folderName}". Agora você pode abrir a pasta pelo Windows Explorer normalmente!`
      );
      await refreshPcFolderFiles();
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setErrorMsg(err instanceof Error ? err.message : 'Erro ao sincronizar anexos para a pasta.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleUnlinkFolder = async () => {
    await clearLinkedLocalFolder();
    setLinkedFolderName('');
    setPcFiles([]);
    setStatusMsg('Vínculo com a pasta removido.');
  };

  const handleDownloadEntry = async (entry: {
    orderId: string;
    slot: AttachmentSlotKey;
    fileName: string;
    localRecord?: StoredAttachmentRecord;
  }) => {
    const rec = entry.localRecord || (await getAttachmentFile(entry.orderId, entry.slot));
    if (!rec) return;
    const url = URL.createObjectURL(rec.blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = entry.fileName || rec.fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const activeGroup = selectedOrderId
    ? groupedByOrder.find(g => g.orderId === selectedOrderId) || null
    : null;

  const targetSlotLabel = pickTargetSlot
    ? ATTACHMENT_SLOTS.find(s => s.key === pickTargetSlot)?.label || pickTargetSlot
    : '';

  return (
    <div className="no-print fixed inset-0 bg-slate-900/65 backdrop-blur-sm z-[60] flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white dark:bg-slate-900 dark:border dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-5xl h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="text-white px-5 sm:px-6 py-4 flex items-center justify-between gap-3 shrink-0"
        >
          <div className="flex items-center space-x-3 min-w-0">
            <div className="w-10 h-10 bg-amber-500 rounded-xl flex items-center justify-center text-white shadow shrink-0">
              <FolderOpen className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-bold truncate">
                {pickTargetSlot
                  ? `Procurar Imagem / PDF para: ${targetSlotLabel}`
                  : 'Pasta de Anexos & Pasta do Computador'}
              </h3>
              <p className="text-xs text-amber-300 truncate">
                Navegue pelas pastas de cada OS (sincronizadas no servidor LAN) ou vincule uma pasta real do Windows
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-300 hover:text-white p-1.5 rounded-lg hover:bg-white/10 transition shrink-0"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        {/* View Tabs + Search */}
        <div className="px-4 sm:px-6 py-3 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3 shrink-0">
          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={() => {
                setActiveView('system');
                setSelectedOrderId(null);
              }}
              style={activeView === 'system' ? { backgroundColor: 'var(--tec-button-bg)' } : undefined}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center space-x-1.5 transition ${
                activeView === 'system'
                  ? 'text-white shadow-sm'
                  : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <FolderOpen className="w-4 h-4 text-amber-400" />
              <span>Pastas por OS ({groupedByOrder.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveView('pc_folder')}
              style={activeView === 'pc_folder' ? { backgroundColor: 'var(--tec-button-bg)' } : undefined}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center space-x-1.5 transition ${
                activeView === 'pc_folder'
                  ? 'text-white shadow-sm'
                  : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <HardDrive className="w-4 h-4 text-emerald-400" />
              <span>
                Pasta do PC {linkedFolderName ? `(${linkedFolderName})` : ''}
              </span>
            </button>
          </div>

          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Buscar por OS, RG, Logo ou nome do arquivo..."
              className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl pl-9 pr-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-100 focus:outline-none focus:border-amber-500"
            />
          </div>
        </div>

        {/* Status / Error Messages */}
        {(statusMsg || errorMsg) && (
          <div className="px-4 sm:px-6 pt-3 shrink-0 space-y-2">
            {statusMsg && (
              <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center space-x-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{statusMsg}</span>
              </div>
            )}
            {errorMsg && (
              <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center space-x-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-white dark:bg-slate-900">
          {activeView === 'system' ? (
            activeGroup ? (
              /* Inside an OS folder */
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                  <div className="flex items-center space-x-3">
                    <button
                      type="button"
                      onClick={() => setSelectedOrderId(null)}
                      className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center space-x-1"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>Voltar às Pastas</span>
                    </button>
                    <div>
                      <h4 className="text-sm sm:text-base font-black text-slate-900 dark:text-slate-100">
                        Pasta OS {activeGroup.order?.osOrcamento || activeGroup.order?.rg || activeGroup.orderId}
                      </h4>
                      {activeGroup.order && (
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {activeGroup.order.cdd} • {activeGroup.order.marca} {activeGroup.order.modelo} • RG:{' '}
                          {activeGroup.order.rg || '-'}
                        </p>
                      )}
                    </div>
                  </div>

                  {activeGroup.order && onEditOrder && !pickTargetSlot && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onEditOrder(activeGroup.order!);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center space-x-1"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      <span>Abrir OS</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {activeGroup.items.map(rec => {
                    const isImg = rec.mimeType.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(rec.fileName);
                    const thumb = thumbUrls[rec.id] || (isImg ? rec.rawUrl : '');
                    const meta: OrderAttachmentMeta = {
                      slot: rec.slot,
                      fileName: rec.fileName,
                      originalName: rec.fileName,
                      mimeType: rec.mimeType,
                      size: rec.sizeBytes,
                      uploadedAt: rec.uploadedAt,
                    };

                    return (
                      <div
                        key={rec.id}
                        className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 overflow-hidden flex flex-col justify-between shadow-sm"
                      >
                        <div
                          onClick={() => onOpenAttachment(rec.orderId, meta)}
                          className="h-44 bg-slate-200/70 dark:bg-slate-800/80 flex items-center justify-center cursor-pointer overflow-hidden relative group"
                        >
                          {isImg && thumb ? (
                            <img
                              src={thumb}
                              alt={rec.fileName}
                              className="w-full h-full object-contain group-hover:scale-105 transition"
                            />
                          ) : (
                            <div className="flex flex-col items-center text-slate-500 dark:text-slate-400 space-y-1">
                              <FileText className="w-12 h-12 text-rose-500" />
                              <span className="text-xs font-bold uppercase">Documento PDF</span>
                            </div>
                          )}
                        </div>
                        <div className="p-3 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-700 space-y-2">
                          <div>
                            <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate" title={rec.fileName}>
                              {rec.fileName}
                            </p>
                            <p className="text-[11px] text-slate-400">
                              {(rec.sizeBytes / 1024).toFixed(1)} KB •{' '}
                              {new Date(rec.uploadedAt).toLocaleDateString('pt-BR')}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {pickTargetSlot && onPickFileForSlot ? (
                              <button
                                type="button"
                                onClick={async () => {
                                  const resolved = rec.localRecord || (await getAttachmentFile(rec.orderId, rec.slot));
                                  if (!resolved) return;
                                  const f = new File([resolved.blob], rec.fileName, { type: rec.mimeType });
                                  onPickFileForSlot(pickTargetSlot, f);
                                  onClose();
                                }}
                                className="flex-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center space-x-1"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Usar Este</span>
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => onOpenAttachment(rec.orderId, meta)}
                              className="flex-1 px-2.5 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-600 hover:text-white text-indigo-700 dark:text-indigo-300 text-xs font-bold flex items-center justify-center space-x-1 transition"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Abrir</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDownloadEntry(rec)}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-600 hover:text-white text-emerald-700 dark:text-emerald-300 text-xs font-bold transition"
                              title="Baixar arquivo"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : groupedByOrder.length === 0 ? (
              <div className="text-center py-14 text-slate-400 space-y-2">
                <FolderOpen className="w-12 h-12 mx-auto text-slate-300 dark:text-slate-600" />
                <p className="text-sm font-bold text-slate-500 dark:text-slate-300">
                  Nenhuma pasta com anexos encontrada no sistema.
                </p>
                <p className="text-xs">
                  Abra uma OS para anexar arquivos ou clique na aba <strong>Pasta do PC</strong> para procurar em uma pasta do seu computador.
                </p>
              </div>
            ) : (
              /* List of OS folders */
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {groupedByOrder.map(group => {
                  const o = group.order;
                  return (
                    <button
                      key={group.orderId}
                      type="button"
                      onClick={() => setSelectedOrderId(group.orderId)}
                      className="text-left rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 hover:bg-amber-50/60 dark:hover:bg-slate-800 hover:border-amber-300 p-4 transition flex items-start space-x-3 group"
                    >
                      <div className="w-11 h-11 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0 group-hover:bg-amber-500 group-hover:text-white transition">
                        <FolderOpen className="w-6 h-6" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-black text-slate-900 dark:text-slate-100 truncate">
                          OS {o?.osOrcamento || o?.rg || group.orderId}
                        </p>
                        <p className="text-xs text-slate-600 dark:text-slate-400 truncate">
                          {o ? `${o.cdd || '-'} • ${o.marca || '-'}` : 'OS removida / arquivada'}
                        </p>
                        <span className="inline-block mt-1.5 text-[11px] font-bold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2 py-0.5 rounded-md text-slate-700 dark:text-slate-200">
                          {group.items.length} arquivo(s)
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )
          ) : (
            /* PC Folder View */
            <div className="space-y-4">
              <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-extrabold text-slate-900 dark:text-slate-100 flex items-center space-x-2">
                    <HardDrive className="w-4 h-4 text-emerald-600" />
                    <span>
                      {linkedFolderName
                        ? `Pasta do PC vinculada: "${linkedFolderName}"`
                        : 'Vincule uma pasta real do seu Windows / PC'}
                    </span>
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                    Ao vincular uma pasta do seu computador, todos os novos anexos das OS também são salvos lá como arquivos normais (ex: <code>14200100_EQUIP.jpg</code>) e você pode abrir a pasta manualmente no Windows ou procurar fotos por aqui.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {fsSupported && (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleLinkFolder}
                        style={{ backgroundColor: 'var(--tec-button-bg)' }}
                        className="px-3.5 py-2 hover:opacity-90 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 transition"
                      >
                        <FolderPlus className="w-4 h-4 text-amber-400" />
                        <span>{linkedFolderName ? 'Trocar Pasta' : 'Escolher Pasta no PC'}</span>
                      </button>

                      {linkedFolderName && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={refreshPcFolderFiles}
                            className="px-3 py-2 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-bold flex items-center space-x-1.5 transition"
                          >
                            <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
                            <span>Atualizar Pasta</span>
                          </button>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={handleSyncAllToPc}
                            className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 transition"
                          >
                            <Download className="w-4 h-4" />
                            <span>Salvar Todos os Anexos na Pasta</span>
                          </button>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={handleUnlinkFolder}
                            className="p-2 bg-white border border-slate-200 hover:bg-rose-50 hover:text-rose-600 text-slate-500 rounded-xl transition"
                            title="Desvincular pasta"
                          >
                            <Unlink className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </>
                  )}

                  {pickTargetSlot && onPickFileForSlot && (
                    <label className="px-3.5 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 cursor-pointer transition shadow-sm">
                      <FolderOpen className="w-4 h-4" />
                      <span>Procurar no Windows Explorer</span>
                      <input
                        type="file"
                        accept="image/*,application/pdf,.pdf,.png,.jpg,.jpeg,.webp"
                        className="hidden"
                        onChange={e => {
                          const f = e.target.files?.[0];
                          if (f) {
                            onPickFileForSlot(pickTargetSlot, f);
                            onClose();
                          }
                          e.target.value = '';
                        }}
                      />
                    </label>
                  )}
                </div>
              </div>

              {!fsSupported && (
                <div className="bg-amber-50 border border-amber-200 text-amber-900 p-4 rounded-xl text-xs font-semibold">
                  Seu navegador atual não permite sincronização direta com pasta do Windows. Abra o programa no <strong>Google Chrome</strong> ou <strong>Microsoft Edge</strong> no PC para vincular uma pasta local automaticamente.
                </div>
              )}

              {linkedFolderName && (
                <>
                  {filteredPcFiles.length === 0 ? (
                    <div className="text-center py-10 text-slate-400 space-y-2 border-2 border-dashed border-slate-200 rounded-2xl">
                      <ImageIcon className="w-10 h-10 mx-auto text-slate-300" />
                      <p className="text-sm font-semibold text-slate-500">
                        Nenhuma imagem ou PDF encontrado na pasta "{linkedFolderName}".
                      </p>
                      <p className="text-xs">
                        Clique em <strong>Atualizar Pasta</strong> (para liberar leitura se acabou de abrir) ou em <strong>Salvar Todos os Anexos na Pasta</strong>.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                      {filteredPcFiles.map(item => {
                        const thumb = pcThumbUrls[item.name];
                        const isPdf = item.type === 'application/pdf' || /\.pdf$/i.test(item.name);

                        return (
                          <div
                            key={item.name}
                            className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col justify-between shadow-sm"
                          >
                            <div className="h-32 bg-slate-100 flex items-center justify-center overflow-hidden">
                              {thumb ? (
                                <img
                                  src={thumb}
                                  alt={item.name}
                                  className="w-full h-full object-contain"
                                />
                              ) : (
                                <div className="flex flex-col items-center text-slate-500">
                                  <FileText className="w-9 h-9 text-rose-500" />
                                  <span className="text-[10px] font-bold mt-1">
                                    {isPdf ? 'PDF' : 'ARQUIVO'}
                                  </span>
                                </div>
                              )}
                            </div>
                            <div className="p-2.5 border-t border-slate-100 space-y-2">
                              <p className="text-xs font-bold text-slate-800 truncate" title={item.name}>
                                {item.name}
                              </p>
                              {pickTargetSlot && onPickFileForSlot ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onPickFileForSlot(pickTargetSlot, item.file);
                                    onClose();
                                  }}
                                  className="w-full py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center space-x-1"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>Anexar na OS</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const url = URL.createObjectURL(item.file);
                                    const a = document.createElement('a');
                                    a.href = url;
                                    a.download = item.name;
                                    a.click();
                                    URL.revokeObjectURL(url);
                                  }}
                                  className="w-full py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center justify-center space-x-1"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>Baixar Cópia</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
