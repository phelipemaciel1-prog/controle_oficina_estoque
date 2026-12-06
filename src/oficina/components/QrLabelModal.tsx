import React, { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  ServiceOrder,
  AppConfig,
  DEFAULT_QR_LABEL_TYPES,
} from '../types';
import {
  printPrintableElement,
  downloadPrintableHtmlFile,
  isEmbeddedIframe,
} from '../utils/printHelper';
import {
  X,
  QrCode,
  Printer,
  Download,
  Tag,
  Grid,
  Square,
  Edit3,
  AlertCircle,
  FileDown,
} from 'lucide-react';

interface QrLabelModalProps {
  isOpen: boolean;
  onClose: () => void;
  orders: ServiceOrder[];
  config: AppConfig;
  systemTitle: string;
  customLogo?: string;
}

interface LabelDraft {
  id: string;
  osOrcamento: string;
  osReprocesso: string;
  rg: string;
  logo: string;
  modelo: string;
  cdd: string;
  dataAvaliacao: string;
  classification: string;
  note: string;
}

function inferDefaultClassification(order: ServiceOrder): string {
  const parecer = (order.parecerTecnico || '').trim();
  if (parecer) return parecer;
  const resumo = (order.resumoPecas || '').toUpperCase();
  if (resumo.includes('SUCATA')) return 'SUCATA';
  if (resumo.includes('HIGIENIZA')) return 'HIGIENIZAÇÃO';
  if ((order.pecasSelecionadas || []).length > 0 || resumo) return 'TROCA DE PEÇA';
  if ((order.osReprocesso || '').trim()) return 'REPROCESSO';
  return 'TROCA DE PEÇA';
}

export const QrLabelModal: React.FC<QrLabelModalProps> = ({
  isOpen,
  onClose,
  orders,
  config,
  systemTitle,
  customLogo,
}) => {
  const limitedOrders = useMemo(() => (orders || []).slice(0, 10), [orders]);

  const classificationOptions = useMemo(() => {
    const combined = [
      ...(config.qrLabelTypes && config.qrLabelTypes.length > 0
        ? config.qrLabelTypes
        : DEFAULT_QR_LABEL_TYPES),
      ...(config.pareceres || []),
    ];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of combined) {
      const clean = (item || '').trim();
      if (!clean) continue;
      const upper = clean.toUpperCase();
      if (!seen.has(upper)) {
        seen.add(upper);
        result.push(clean);
      }
    }
    return result;
  }, [config.qrLabelTypes, config.pareceres]);

  const [drafts, setDrafts] = useState<LabelDraft[]>([]);
  const [qrUrls, setQrUrls] = useState<Record<string, string>>({});
  const [layoutMode, setLayoutMode] = useState<'pimaco4083' | 'single'>('single');
  const [startSlot, setStartSlot] = useState<number>(1);
  const [showCutGuides, setShowCutGuides] = useState<boolean>(false);
  const [batchClassification, setBatchClassification] = useState<string>('');
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [iframePrintHint, setIframePrintHint] = useState<boolean>(false);
  const printableRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const initial: LabelDraft[] = limitedOrders.map(order => ({
      id: order.id,
      osOrcamento: order.osOrcamento || '',
      osReprocesso: order.osReprocesso || '',
      rg: order.rg || '',
      logo: order.marca || '',
      modelo: order.modelo || '',
      cdd: order.cdd || '',
      dataAvaliacao: order.dataAvaliacao || '',
      classification: inferDefaultClassification(order),
      note: order.statusOS || '',
    }));
    setDrafts(initial);
    setStartSlot(1);
    setLayoutMode(initial.length > 1 ? 'pimaco4083' : 'single');
    setBatchClassification('');
    setEditingIndex(initial.length === 1 ? 0 : null);
    setIframePrintHint(false);
  }, [isOpen, limitedOrders]);

  useEffect(() => {
    if (!isOpen || drafts.length === 0) {
      setQrUrls({});
      return;
    }

    let cancelled = false;
    Promise.all(
      drafts.map(async draft => {
        const payload = [
          `OS Orçamento: ${draft.osOrcamento || '-'}`,
          draft.osReprocesso ? `OS Reprocesso: ${draft.osReprocesso}` : '',
          `RG: ${draft.rg || '-'}`,
          `Logo: ${draft.logo || '-'}`,
          draft.modelo ? `Modelo: ${draft.modelo}` : '',
          draft.classification ? `Tipo/Parecer: ${draft.classification}` : '',
          draft.cdd ? `CDD: ${draft.cdd}` : '',
          draft.note ? `Status/Obs: ${draft.note}` : '',
          draft.dataAvaliacao ? `Entrada: ${draft.dataAvaliacao}` : '',
        ]
          .filter(Boolean)
          .join('\n');

        const url = await QRCode.toDataURL(payload, {
          width: 240,
          margin: 1,
          errorCorrectionLevel: 'M',
        });
        return [draft.id, url] as const;
      })
    )
      .then(entries => {
        if (cancelled) return;
        const next: Record<string, string> = {};
        for (const [id, url] of entries) next[id] = url;
        setQrUrls(next);
      })
      .catch(() => {
        if (!cancelled) setQrUrls({});
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, drafts]);

  if (!isOpen || drafts.length === 0) return null;

  const maxStartSlot = Math.max(1, 11 - drafts.length);
  const effectiveStartSlot = Math.min(startSlot, maxStartSlot);

  const updateDraft = (idx: number, patch: Partial<LabelDraft>) => {
    setDrafts(prev => prev.map((d, i) => (i === idx ? { ...d, ...patch } : d)));
  };

  const applyClassificationToAll = (val: string) => {
    setBatchClassification(val);
    if (!val.trim()) return;
    setDrafts(prev => prev.map(d => ({ ...d, classification: val.trim() })));
  };

  const handlePrint = async () => {
    const pageCss =
      layoutMode === 'pimaco4083' ? 'size: letter portrait; margin: 0;' : 'margin: 10mm;';
    const res = await printPrintableElement(printableRef.current, {
      title:
        layoutMode === 'pimaco4083'
          ? 'Etiquetas QR Pimaco 4083'
          : `Etiqueta QR OS ${drafts[0]?.osOrcamento || ''}`,
      pageCss,
    });
    if (res.inIframe || isEmbeddedIframe()) {
      setIframePrintHint(true);
    }
  };

  const handleDownloadPrintableHtml = () => {
    const pageCss =
      layoutMode === 'pimaco4083' ? 'size: letter portrait; margin: 0;' : 'margin: 10mm;';
    downloadPrintableHtmlFile(printableRef.current, {
      title:
        layoutMode === 'pimaco4083'
          ? 'Etiquetas QR Pimaco 4083 (Carta)'
          : `Etiqueta QR OS ${drafts[0]?.osOrcamento || ''}`,
      fileName:
        layoutMode === 'pimaco4083'
          ? `etiquetas_pimaco_4083_${new Date().toISOString().slice(0, 10)}.html`
          : `etiqueta_os_${(drafts[0]?.osOrcamento || 'qr').replace(/[^a-zA-Z0-9_-]/g, '_')}.html`,
      pageCss,
    });
  };

  const handleDownloadSingleQr = (draft: LabelDraft) => {
    const url = qrUrls[draft.id];
    if (!url) return;
    const link = document.createElement('a');
    link.href = url;
    link.download = `ETIQUETA_OS_${(draft.osOrcamento || draft.rg || 'QR').replace(/[^a-zA-Z0-9_-]/g, '_')}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Build 10 slots for Pimaco 4083 (2 columns x 5 rows = 10 labels on Carta 215.9 x 279.4 mm)
  const sheetSlots: (LabelDraft | null)[] = Array.from({ length: 10 }, (_, slotIdx) => {
    const draftOffset = slotIdx - (effectiveStartSlot - 1);
    if (draftOffset >= 0 && draftOffset < drafts.length) {
      return drafts[draftOffset];
    }
    return null;
  });

  const renderLabelCardContent = (draft: LabelDraft, compactPimaco = true) => {
    const qrSrc = qrUrls[draft.id];
    const classUpper = (draft.classification || '').trim().toUpperCase();
    const isScrap = classUpper.includes('SUCATA');
    const isHig = classUpper.includes('HIGIEN');

    return (
      <div
        className={`w-full h-full bg-white text-slate-900 flex flex-col justify-between overflow-hidden ${
          compactPimaco ? 'p-[2.2mm]' : 'p-4 border-2 border-slate-900 rounded-xl'
        }`}
      >
        {/* Top strip: Brand + CDD */}
        <div className="flex items-center justify-between border-b border-slate-300 pb-[1mm] gap-1.5 shrink-0">
          <div className="flex items-center space-x-1.5 min-w-0">
            {customLogo && (
              <img
                src={customLogo}
                alt="Logo"
                className={`${compactPimaco ? 'w-[4.5mm] h-[4.5mm]' : 'w-6 h-6'} object-contain shrink-0`}
              />
            )}
            <span
              className={`${
                compactPimaco ? 'text-[7.5pt]' : 'text-[11px]'
              } font-black uppercase tracking-tight truncate`}
            >
              {systemTitle}
            </span>
          </div>
          <span
            className={`${
              compactPimaco ? 'text-[6.5pt] px-[1.5mm] py-[0.3mm]' : 'text-[10px] px-2 py-0.5'
            } font-black bg-slate-900 text-white rounded shrink-0`}
          >
            {draft.cdd || 'OFICINA'}
          </span>
        </div>

        {/* Main row: QR + Data */}
        <div className={`flex items-center ${compactPimaco ? 'gap-[2.5mm]' : 'gap-3'} flex-1 min-h-0 py-[1mm]`}>
          <div
            className={`${
              compactPimaco ? 'w-[30mm] h-[30mm]' : 'w-28 h-28'
            } bg-white border border-slate-300 rounded flex items-center justify-center shrink-0 overflow-hidden`}
          >
            {qrSrc ? (
              <img src={qrSrc} alt="QR Code OS" className="w-full h-full object-contain" />
            ) : (
              <span className="text-[8px] text-slate-400 font-bold">QR...</span>
            )}
          </div>

          <div className="flex-1 min-w-0 flex flex-col justify-between h-full">
            {/* Classification / Parecer Badge */}
            {draft.classification && (
              <div
                className={`${
                  compactPimaco ? 'text-[7.5pt] px-[1.8mm] py-[0.5mm]' : 'text-xs px-2.5 py-1'
                } font-black uppercase tracking-wide rounded truncate text-center ${
                  isScrap
                    ? 'bg-rose-700 text-white'
                    : isHig
                      ? 'bg-sky-700 text-white'
                      : 'bg-slate-900 text-white'
                }`}
              >
                {draft.classification}
              </div>
            )}

            <div className="space-y-[0.5mm] min-w-0">
              <div className="flex items-baseline justify-between gap-1">
                <span className={`${compactPimaco ? 'text-[6.5pt]' : 'text-[9px]'} font-bold text-slate-500 uppercase`}>
                  OS Orç.
                </span>
                <span
                  className={`${
                    compactPimaco ? 'text-[11pt]' : 'text-base'
                  } font-mono font-black text-slate-900 truncate`}
                >
                  {draft.osOrcamento || '-'}
                </span>
              </div>

              {draft.osReprocesso && (
                <div className="flex items-baseline justify-between gap-1">
                  <span className={`${compactPimaco ? 'text-[6.5pt]' : 'text-[9px]'} font-bold text-slate-500 uppercase`}>
                    Reproc.
                  </span>
                  <span
                    className={`${
                      compactPimaco ? 'text-[8.5pt]' : 'text-xs'
                    } font-mono font-bold text-indigo-800 truncate`}
                  >
                    {draft.osReprocesso}
                  </span>
                </div>
              )}

              <div className="flex items-baseline justify-between gap-1">
                <span className={`${compactPimaco ? 'text-[6.5pt]' : 'text-[9px]'} font-bold text-slate-500 uppercase`}>
                  RG
                </span>
                <span
                  className={`${
                    compactPimaco ? 'text-[8.5pt]' : 'text-xs'
                  } font-mono font-bold text-slate-800 truncate`}
                >
                  {draft.rg || '-'}
                </span>
              </div>

              <div className="flex items-baseline justify-between gap-1">
                <span className={`${compactPimaco ? 'text-[6.5pt]' : 'text-[9px]'} font-bold text-slate-500 uppercase`}>
                  Logo
                </span>
                <span
                  className={`${
                    compactPimaco ? 'text-[8pt]' : 'text-xs'
                  } font-extrabold text-slate-900 truncate`}
                >
                  {draft.logo || '-'}
                  {draft.modelo ? ` • ${draft.modelo}` : ''}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom strip */}
        <div
          className={`border-t border-slate-200 pt-[0.8mm] flex items-center justify-between gap-1 shrink-0 ${
            compactPimaco ? 'text-[6.5pt]' : 'text-[10px]'
          } font-semibold text-slate-600`}
        >
          <span className="truncate">{draft.note || 'Controle de Oficina'}</span>
          <span className="shrink-0 font-mono">{draft.dataAvaliacao || ''}</span>
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-sm z-50 flex items-center justify-center p-2 sm:p-4 overflow-y-auto print-only-root">
      {layoutMode === 'pimaco4083' && (
        <style media="print">{`
          @page {
            size: letter portrait;
            margin: 0;
          }
          body {
            margin: 0 !important;
            padding: 0 !important;
          }
        `}</style>
      )}

      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-5xl max-h-[94vh] flex flex-col overflow-hidden border border-transparent dark:border-slate-800 print-only-root">
        {/* Header Toolbar */}
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="no-print text-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0"
        >
          <div className="flex items-center space-x-2.5">
            <div
              style={{ backgroundColor: 'var(--tec-button-bg)' }}
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            >
              <QrCode className="w-5 h-5 text-white" />
            </div>
            <div>
              <h3 className="text-base font-bold">
                {drafts.length === 1 && layoutMode === 'single'
                  ? `Etiqueta QR Code — OS ${drafts[0].osOrcamento || drafts[0].rg}`
                  : `Etiquetas QR Code — Padrão Pimaco 4083 (${drafts.length}/10)`}
              </h3>
              <p className="text-xs text-amber-200">
                {layoutMode === 'pimaco4083'
                  ? 'Folha Carta (50,8 × 101,6 mm — 2 col. × 5 lin.) • Edite o tipo (Sucata, Troca de Peça, Higienização...) antes de imprimir'
                  : 'Etiqueta individual desta linha • Edite os dados ou mude para Pimaco 4083 se quiser posicionar na folha'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="bg-slate-800 rounded-lg p-1 flex items-center space-x-1 text-xs font-bold">
              <button
                type="button"
                onClick={() => setLayoutMode('single')}
                className={`px-2.5 py-1.5 rounded-md flex items-center space-x-1 transition ${
                  layoutMode === 'single'
                    ? 'bg-amber-500 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Square className="w-3.5 h-3.5" />
                <span>Somente Linha</span>
              </button>
              <button
                type="button"
                onClick={() => setLayoutMode('pimaco4083')}
                className={`px-2.5 py-1.5 rounded-md flex items-center space-x-1 transition ${
                  layoutMode === 'pimaco4083'
                    ? 'bg-amber-500 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Grid className="w-3.5 h-3.5" />
                <span>Pimaco 4083 (10/folha)</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleDownloadPrintableHtml}
              className="px-3 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 shadow"
              title="Baixa um arquivo pronto para abrir no Chrome/Edge e imprimir se o preview bloquear a impressora"
            >
              <FileDown className="w-4 h-4" />
              <span>Baixar p/ Imprimir</span>
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 shadow"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimir {layoutMode === 'pimaco4083' ? 'Folha Pimaco 4083' : 'Etiqueta'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="text-slate-300 hover:text-white p-1.5 rounded-lg hover:bg-white/10"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Non-print Editor & Sheet Options */}
        <div className="no-print bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 px-5 py-3 space-y-3 shrink-0">
          {iframePrintHint && (
            <div className="flex items-center justify-between gap-2 text-xs font-bold text-amber-900 bg-amber-100 border border-amber-300 rounded-xl px-3 py-2">
              <div className="flex items-center space-x-2">
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  Se o navegador bloquear a caixa de impressão dentro desta pré-visualização, clique em{' '}
                  <strong>"Baixar p/ Imprimir"</strong> acima ou abra o sistema em uma guia direta / PC instalado.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIframePrintHint(false)}
                className="text-amber-700 hover:text-amber-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          {orders.length > 10 && (
            <div className="flex items-center space-x-2 text-xs font-bold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl px-3 py-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                O formato Pimaco 4083 comporta até 10 etiquetas por folha. Exibindo as primeiras 10 OS selecionadas.
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            {/* Batch Apply Classification */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-slate-700 dark:text-slate-200 flex items-center space-x-1">
                <Tag className="w-3.5 h-3.5 text-amber-600" />
                <span>Tipo/Parecer no QR:</span>
              </span>
              {drafts.length > 1 && (
                <div className="flex items-center space-x-1.5">
                  <select
                    value={batchClassification}
                    onChange={e => applyClassificationToAll(e.target.value)}
                    className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500"
                  >
                    <option value="">Aplicar mesmo tipo em todas...</option>
                    {classificationOptions.map(opt => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {layoutMode === 'pimaco4083' && (
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center space-x-1.5 font-bold text-slate-700 dark:text-slate-200">
                  <span>Iniciar na etiqueta:</span>
                  <select
                    value={effectiveStartSlot}
                    onChange={e => setStartSlot(Number(e.target.value))}
                    className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 font-bold text-slate-900 dark:text-slate-100"
                  >
                    {Array.from({ length: maxStartSlot }, (_, i) => i + 1).map(pos => (
                      <option key={pos} value={pos}>
                        Posição {pos} de 10
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex items-center space-x-1.5 font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showCutGuides}
                    onChange={e => setShowCutGuides(e.target.checked)}
                    className="accent-amber-600 w-3.5 h-3.5"
                  />
                  <span>Guias de corte na impressão</span>
                </label>
              </div>
            )}
          </div>

          {/* Per-label Editable List */}
          <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
            {drafts.map((draft, idx) => {
              const isExpanded = editingIndex === idx;
              return (
                <div
                  key={draft.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-xs space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center space-x-2 min-w-0">
                      <span className="w-5 h-5 rounded-full bg-slate-900 dark:bg-slate-700 text-white font-bold text-[10px] flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                        OS {draft.osOrcamento || '-'}
                      </span>
                      <span className="text-slate-400">•</span>
                      <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                        RG {draft.rg || '-'}
                      </span>
                      <span className="text-slate-400">•</span>
                      <span className="font-bold text-slate-800 dark:text-slate-200 truncate max-w-[120px]">
                        {draft.logo || '-'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 flex-1 justify-end">
                      <select
                        value={
                          classificationOptions.includes(draft.classification)
                            ? draft.classification
                            : '__CUSTOM__'
                        }
                        onChange={e => {
                          if (e.target.value !== '__CUSTOM__') {
                            updateDraft(idx, { classification: e.target.value });
                          }
                        }}
                        className="bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-1 font-bold text-slate-800 dark:text-slate-100 text-[11px] max-w-[165px]"
                      >
                        {classificationOptions.map(opt => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                        <option value="__CUSTOM__">(Personalizado)</option>
                      </select>

                      <input
                        type="text"
                        value={draft.classification}
                        onChange={e => updateDraft(idx, { classification: e.target.value })}
                        placeholder="Ex: SUCATA, TROCA DE PEÇA, HIGIENIZAÇÃO..."
                        className="bg-amber-50/70 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700 rounded-lg px-2.5 py-1 font-bold text-slate-900 dark:text-amber-100 text-[11px] w-44 focus:outline-none focus:border-amber-500"
                      />

                      <button
                        type="button"
                        onClick={() => setEditingIndex(isExpanded ? null : idx)}
                        className={`px-2 py-1 rounded-lg border text-[11px] font-bold flex items-center space-x-1 ${
                          isExpanded
                            ? 'bg-slate-800 text-white border-slate-800'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                        title="Editar todos os campos desta etiqueta"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>Editar</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDownloadSingleQr(draft)}
                        disabled={!qrUrls[draft.id]}
                        className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-700 dark:text-slate-200 text-[11px] font-bold flex items-center space-x-1"
                        title="Baixar imagem PNG deste QR Code"
                      >
                        <Download className="w-3 h-3" />
                        <span>PNG</span>
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2 pt-2 border-t border-slate-100">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase">
                          OS Orçamento
                        </label>
                        <input
                          type="text"
                          value={draft.osOrcamento}
                          onChange={e => updateDraft(idx, { osOrcamento: e.target.value })}
                          className="w-full border border-slate-200 rounded px-2 py-1 text-[11px] font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase">
                          OS Reprocesso
                        </label>
                        <input
                          type="text"
                          value={draft.osReprocesso}
                          onChange={e => updateDraft(idx, { osReprocesso: e.target.value })}
                          className="w-full border border-slate-200 rounded px-2 py-1 text-[11px] font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase">
                          RG
                        </label>
                        <input
                          type="text"
                          value={draft.rg}
                          onChange={e => updateDraft(idx, { rg: e.target.value })}
                          className="w-full border border-slate-200 rounded px-2 py-1 text-[11px] font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase">
                          Logo
                        </label>
                        <input
                          type="text"
                          value={draft.logo}
                          onChange={e => updateDraft(idx, { logo: e.target.value })}
                          className="w-full border border-slate-200 rounded px-2 py-1 text-[11px] font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase">
                          Modelo
                        </label>
                        <input
                          type="text"
                          value={draft.modelo}
                          onChange={e => updateDraft(idx, { modelo: e.target.value })}
                          className="w-full border border-slate-200 rounded px-2 py-1 text-[11px] font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase">
                          Rodapé / Obs.
                        </label>
                        <input
                          type="text"
                          value={draft.note}
                          onChange={e => updateDraft(idx, { note: e.target.value })}
                          className="w-full border border-slate-200 rounded px-2 py-1 text-[11px] font-bold"
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Printable Preview Area */}
        <div className="flex-1 overflow-auto bg-slate-200 dark:bg-slate-950 p-4 print:bg-white print:p-0 print:overflow-visible">
          <div ref={printableRef}>
            {layoutMode === 'pimaco4083' ? (
              <div className="flex flex-col items-center print:block">
                <p className="no-print text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-2">
                  Dica de impressão: Na janela da impressora, selecione Papel <strong>Carta (Letter)</strong> e Escala <strong>100% (Tamanho real)</strong> sem margens.
                </p>
                {/* Exact Pimaco 4083 Carta Sheet: 215.9mm x 279.4mm; top 12.7mm; left 4mm; 2x5 of 101.6mm x 50.8mm; h-gap 5.2mm */}
                <div
                  style={{
                    width: '215.9mm',
                    minHeight: '275mm',
                    paddingTop: '12.7mm',
                    paddingLeft: '4mm',
                    paddingRight: '4mm',
                    boxSizing: 'border-box',
                  }}
                  className="bg-white shadow-lg print:shadow-none mx-auto print:mx-0"
                >
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '101.6mm 101.6mm',
                      columnGap: '5.2mm',
                      gridAutoRows: '50.8mm',
                      rowGap: '0mm',
                    }}
                  >
                    {sheetSlots.map((slotDraft, slotIdx) => (
                      <div
                        key={slotIdx}
                        style={{
                          width: '101.6mm',
                          height: '50.8mm',
                          boxSizing: 'border-box',
                        }}
                        className={
                          slotDraft
                            ? showCutGuides
                              ? 'border border-dashed border-slate-400 rounded-[2mm] overflow-hidden'
                              : 'border border-dashed border-slate-300 print:border-transparent rounded-[2mm] overflow-hidden'
                            : 'border border-dashed border-slate-200 print:border-transparent flex items-center justify-center'
                        }
                      >
                        {slotDraft ? (
                          renderLabelCardContent(slotDraft, true)
                        ) : (
                          <span className="no-print text-[10px] font-bold text-slate-300 uppercase">
                            Posição {slotIdx + 1} (Vazia)
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div
                className={
                  drafts.length === 1
                    ? 'flex justify-center py-2'
                    : 'grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-3xl mx-auto print:grid-cols-2 print:gap-3'
                }
              >
                {drafts.map(draft => (
                  <div key={draft.id} className="w-full max-w-[360px] mx-auto">
                    {renderLabelCardContent(draft, false)}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="no-print px-5 py-3 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs shrink-0">
          <span className="text-slate-500 dark:text-slate-400 font-semibold">
            Pimaco 4083: 50,8 × 101,6 mm (10 etiquetas/folha Carta)
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl font-bold"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
