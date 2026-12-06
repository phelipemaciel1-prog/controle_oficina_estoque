import React, { useEffect, useMemo, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';
import {
  AlertCircle,
  Barcode,
  Download,
  FileDown,
  Grid,
  Printer,
  QrCode,
  Square,
  X,
} from 'lucide-react';
import type { CompanySettings, Equipment } from '../types';
import {
  downloadPrintableHtmlFile,
  isEmbeddedIframe,
  printPrintableElement,
} from '../oficina/utils/printHelper';

interface BarcodeLabelModalProps {
  isOpen: boolean;
  onClose: () => void;
  equipments: Equipment[];
  company: CompanySettings;
  initialViewMode?: 'BARCODE' | 'QR' | 'BOTH';
}

type LabelViewMode = 'BARCODE' | 'QR' | 'BOTH';
type FontScale = 'small' | 'medium' | 'large';

const HEADER_STORAGE_KEY = 'tec_stock_label_header_v1';

function buildBarcodePng(value: string): string {
  const clean = String(value || '').trim();
  if (!clean) return '';
  try {
    const canvas = document.createElement('canvas');
    JsBarcode(canvas, clean, {
      format: 'CODE128',
      displayValue: false,
      margin: 2,
      height: 54,
      width: 2,
      background: '#ffffff',
      lineColor: '#0f172a',
    });
    return canvas.toDataURL('image/png');
  } catch {
    return '';
  }
}

export const BarcodeLabelModal: React.FC<BarcodeLabelModalProps> = ({
  isOpen,
  onClose,
  equipments,
  company,
  initialViewMode = 'BARCODE',
}) => {
  const limitedEquipments = useMemo(() => (equipments || []).slice(0, 10), [equipments]);

  const [headerText, setHeaderText] = useState<string>(() => {
    try {
      return localStorage.getItem(HEADER_STORAGE_KEY) || company?.name || 'ESTOQUE TEC.';
    } catch {
      return company?.name || 'ESTOQUE TEC.';
    }
  });
  const [viewMode, setViewMode] = useState<LabelViewMode>(initialViewMode);
  const [fontScale, setFontScale] = useState<FontScale>('medium');
  const [layoutMode, setLayoutMode] = useState<'single' | 'pimaco4083'>('single');
  const [startSlot, setStartSlot] = useState<number>(1);
  const [showCutGuides, setShowCutGuides] = useState<boolean>(false);
  const [iframePrintHint, setIframePrintHint] = useState<boolean>(false);

  const [barcodeUrls, setBarcodeUrls] = useState<Record<string, string>>({});
  const [qrUrls, setQrUrls] = useState<Record<string, string>>({});
  const printableRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setViewMode(initialViewMode);
    setLayoutMode(limitedEquipments.length > 1 ? 'pimaco4083' : 'single');
    setStartSlot(1);
    setIframePrintHint(false);
  }, [isOpen, initialViewMode, limitedEquipments.length]);

  const handleHeaderChange = (val: string) => {
    setHeaderText(val);
    try {
      localStorage.setItem(HEADER_STORAGE_KEY, val);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (!isOpen || limitedEquipments.length === 0) {
      setBarcodeUrls({});
      setQrUrls({});
      return;
    }

    let cancelled = false;
    const nextBarcodes: Record<string, string> = {};
    for (const eq of limitedEquipments) {
      nextBarcodes[eq.rg] = buildBarcodePng(eq.rg);
    }
    setBarcodeUrls(nextBarcodes);

    Promise.all(
      limitedEquipments.map(async (eq) => {
        const qrPayload = [
          `RG: ${eq.rg}`,
          eq.logomarca ? `Logo: ${eq.logomarca}` : '',
          eq.modelo ? `Modelo: ${eq.modelo}` : '',
          eq.etiqueta ? `Etiqueta: ${eq.etiqueta}` : '',
          eq.cdd ? `CDD: ${eq.cdd}` : '',
        ]
          .filter(Boolean)
          .join('\n');
        const url = await QRCode.toDataURL(qrPayload, {
          width: 240,
          margin: 1,
          errorCorrectionLevel: 'M',
        });
        return [eq.rg, url] as const;
      })
    )
      .then((entries) => {
        if (cancelled) return;
        const map: Record<string, string> = {};
        for (const [rg, url] of entries) map[rg] = url;
        setQrUrls(map);
      })
      .catch(() => {
        if (!cancelled) setQrUrls({});
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, limitedEquipments]);

  if (!isOpen || limitedEquipments.length === 0) return null;

  const maxStartSlot = Math.max(1, 11 - limitedEquipments.length);
  const effectiveStartSlot = Math.min(startSlot, maxStartSlot);

  const sheetSlots: (Equipment | null)[] = Array.from({ length: 10 }, (_, slotIdx) => {
    const offset = slotIdx - (effectiveStartSlot - 1);
    if (offset >= 0 && offset < limitedEquipments.length) {
      return limitedEquipments[offset];
    }
    return null;
  });

  const handlePrint = async () => {
    const pageCss =
      layoutMode === 'pimaco4083' ? 'size: letter portrait; margin: 0;' : 'margin: 10mm;';
    const res = await printPrintableElement(printableRef.current, {
      title:
        layoutMode === 'pimaco4083'
          ? 'Etiquetas Estoque Pimaco 4083'
          : `Etiqueta RG ${limitedEquipments[0]?.rg || ''}`,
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
          ? 'Etiquetas Estoque Pimaco 4083 (Carta)'
          : `Etiqueta RG ${limitedEquipments[0]?.rg || ''}`,
      fileName:
        layoutMode === 'pimaco4083'
          ? `etiquetas_estoque_pimaco_4083_${new Date().toISOString().slice(0, 10)}.html`
          : `etiqueta_rg_${limitedEquipments[0]?.rg.replace(/[^a-zA-Z0-9_-]/g, '_')}.html`,
      pageCss,
    });
  };

  const handleDownloadImage = (eq: Equipment, kind: 'barcode' | 'qr') => {
    const src = kind === 'qr' ? qrUrls[eq.rg] : barcodeUrls[eq.rg];
    if (!src) return;
    const link = document.createElement('a');
    link.href = src;
    link.download = `${kind === 'qr' ? 'QR' : 'BARRAS'}_RG_${eq.rg.replace(/[^a-zA-Z0-9_-]/g, '_')}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const fontClasses = (() => {
    if (fontScale === 'small') {
      return {
        header: 'text-[6.5pt]',
        rg: 'text-[10.5pt]',
        meta: 'text-[7pt]',
        etq: 'text-[7.5pt]',
      };
    }
    if (fontScale === 'large') {
      return {
        header: 'text-[8pt]',
        rg: 'text-[14pt]',
        meta: 'text-[8.5pt]',
        etq: 'text-[9.5pt]',
      };
    }
    return {
      header: 'text-[7.2pt]',
      rg: 'text-[12pt]',
      meta: 'text-[7.8pt]',
      etq: 'text-[8.5pt]',
    };
  })();

  const renderCard = (eq: Equipment, compactPimaco = true) => {
    const barcodeSrc = barcodeUrls[eq.rg];
    const qrSrc = qrUrls[eq.rg];
    const cleanEtiqueta = (eq.etiqueta || '').trim();

    return (
      <div
        className={`w-full h-full bg-white text-slate-900 flex flex-col justify-between overflow-hidden ${
          compactPimaco ? 'p-[2.2mm]' : 'p-4 border-2 border-slate-900 rounded-xl'
        }`}
      >
        {/* Top strip: Company Logo + Editable Header */}
        <div className="flex items-center justify-between border-b border-slate-300 pb-[0.8mm] gap-1.5 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            {company.logoDataUrl && (
              <img
                src={company.logoDataUrl}
                alt="Logo"
                className={`${compactPimaco ? 'w-[4.8mm] h-[4.8mm]' : 'w-6 h-6'} object-contain shrink-0`}
              />
            )}
            <span className={`${compactPimaco ? fontClasses.header : 'text-xs'} font-black uppercase tracking-tight truncate`}>
              {headerText || company?.name || 'ESTOQUE TEC.'}
            </span>
          </div>
          {eq.cdd && (
            <span
              className={`${
                compactPimaco ? 'text-[6pt] px-[1.4mm] py-[0.3mm]' : 'text-[10px] px-2 py-0.5'
              } font-bold bg-slate-900 text-white rounded shrink-0`}
            >
              {eq.cdd}
            </span>
          )}
        </div>

        {/* Center Content */}
        {viewMode === 'QR' ? (
          <div className={`flex items-center ${compactPimaco ? 'gap-[2.5mm]' : 'gap-3'} flex-1 min-h-0 py-[1mm]`}>
            <div
              className={`${
                compactPimaco ? 'w-[28mm] h-[28mm]' : 'w-28 h-28'
              } bg-white border border-slate-300 rounded flex items-center justify-center shrink-0 overflow-hidden`}
            >
              {qrSrc ? (
                <img src={qrSrc} alt={`QR RG ${eq.rg}`} className="w-full h-full object-contain" />
              ) : (
                <span className="text-[8px] text-slate-400">QR...</span>
              )}
            </div>
            <div className="flex-1 min-w-0 flex flex-col justify-center gap-0.5">
              <div className="text-[6.5pt] font-bold uppercase text-slate-500">RG Equipamento</div>
              <div className={`${compactPimaco ? fontClasses.rg : 'text-lg'} font-mono font-black text-slate-900 truncate`}>
                {eq.rg}
              </div>
              <div className={`${compactPimaco ? fontClasses.meta : 'text-xs'} font-bold text-slate-800 truncate`}>
                {eq.logomarca || '—'}
              </div>
              <div className={`${compactPimaco ? fontClasses.meta : 'text-xs'} text-slate-700 truncate`}>
                {eq.modelo || '—'}
              </div>
              {cleanEtiqueta && (
                <div className={`${compactPimaco ? fontClasses.etq : 'text-xs'} font-mono font-bold text-slate-900 truncate`}>
                  {cleanEtiqueta}
                </div>
              )}
            </div>
          </div>
        ) : viewMode === 'BOTH' ? (
          <div className="flex-1 min-h-0 flex items-center gap-[2mm] py-[0.8mm]">
            <div
              className={`${
                compactPimaco ? 'w-[22mm] h-[22mm]' : 'w-24 h-24'
              } bg-white border border-slate-300 rounded flex items-center justify-center shrink-0 overflow-hidden`}
            >
              {qrSrc ? (
                <img src={qrSrc} alt={`QR RG ${eq.rg}`} className="w-full h-full object-contain" />
              ) : (
                <span className="text-[8px] text-slate-400">QR...</span>
              )}
            </div>
            <div className="flex-1 min-w-0 flex flex-col justify-between h-full">
              <div>
                <div className={`${compactPimaco ? fontClasses.rg : 'text-base'} font-mono font-black text-slate-900 leading-tight truncate`}>
                  RG {eq.rg}
                </div>
                <div className={`${compactPimaco ? fontClasses.meta : 'text-xs'} font-bold text-slate-800 truncate`}>
                  {eq.logomarca || '—'}{eq.modelo ? ` • ${eq.modelo}` : ''}
                </div>
                {cleanEtiqueta && (
                  <div className={`${compactPimaco ? fontClasses.etq : 'text-xs'} font-mono font-bold text-slate-900 truncate`}>
                    {cleanEtiqueta}
                  </div>
                )}
              </div>
              {barcodeSrc && (
                <div className="w-full flex flex-col items-center">
                  <img
                    src={barcodeSrc}
                    alt={`Código de Barras ${eq.rg}`}
                    className={`${compactPimaco ? 'h-[11mm]' : 'h-12'} w-full object-contain`}
                  />
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col justify-between py-[0.8mm]">
            <div className="flex items-baseline justify-between gap-2">
              <div className={`${compactPimaco ? fontClasses.rg : 'text-lg'} font-mono font-black text-slate-900 leading-tight truncate`}>
                RG {eq.rg}
              </div>
              {cleanEtiqueta && (
                <div className={`${compactPimaco ? fontClasses.etq : 'text-sm'} font-mono font-bold text-slate-900 shrink-0`}>
                  {cleanEtiqueta}
                </div>
              )}
            </div>

            <div className={`${compactPimaco ? fontClasses.meta : 'text-xs'} font-bold text-slate-800 truncate`}>
              {eq.logomarca || '—'}
              {eq.modelo ? ` · ${eq.modelo}` : ''}
            </div>

            <div className="flex-1 flex flex-col items-center justify-center min-h-0">
              {barcodeSrc ? (
                <img
                  src={barcodeSrc}
                  alt={`Código de Barras ${eq.rg}`}
                  className={`${compactPimaco ? 'h-[16mm]' : 'h-16'} w-full object-contain`}
                />
              ) : (
                <div className="text-[10px] text-slate-400">Gerando código...</div>
              )}
            </div>
          </div>
        )}

        {/* Footer line */}
        <div className="border-t border-slate-200 pt-[0.6mm] flex items-center justify-between text-[6.5pt] font-mono text-slate-600 shrink-0">
          <span>RG: {eq.rg}</span>
          {cleanEtiqueta ? <span>{cleanEtiqueta}</span> : <span>{eq.status || ''}</span>}
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm z-[60] flex items-center justify-center p-2 sm:p-4 overflow-y-auto print-only-root">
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

      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-5xl max-h-[94vh] flex flex-col overflow-hidden border border-slate-200 dark:border-slate-800 print-only-root">
        {/* Header Toolbar */}
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="no-print text-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0"
        >
          <div className="flex items-center gap-2.5">
            <div
              style={{ backgroundColor: 'var(--tec-button-bg)' }}
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            >
              {viewMode === 'QR' ? <QrCode className="w-5 h-5" /> : <Barcode className="w-5 h-5" />}
            </div>
            <div>
              <h3 className="text-base font-bold">
                {limitedEquipments.length === 1
                  ? `Etiqueta de Identificação — RG ${limitedEquipments[0].rg}`
                  : `Etiquetas Pimaco 4083 (${limitedEquipments.length}/10)`}
              </h3>
              <p className="text-xs text-white/80">
                Padrão Pimaco 4083 (50,8 × 101,6 mm) · Alterne entre Código de Barras e QR Code a qualquer momento
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadPrintableHtml}
              className="px-3 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow"
            >
              <FileDown className="w-4 h-4" />
              <span>Baixar p/ Imprimir</span>
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimir {layoutMode === 'pimaco4083' ? 'Folha Pimaco 4083' : 'Etiqueta'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="text-white/80 hover:text-white p-1.5 rounded-lg hover:bg-white/10"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Options Bar */}
        <div className="no-print bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 px-5 py-3 space-y-3 shrink-0 text-xs">
          {iframePrintHint && (
            <div className="flex items-center justify-between gap-2 font-semibold text-amber-900 bg-amber-100 border border-amber-300 rounded-xl px-3 py-2">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  Caso o navegador bloqueie a impressão nesta janela, use <strong>"Baixar p/ Imprimir"</strong> e abra o arquivo HTML no Chrome/Edge.
                </span>
              </div>
              <button type="button" onClick={() => setIframePrintHint(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {equipments.length > 10 && (
            <div className="flex items-center gap-2 font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl px-3 py-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>A folha Pimaco 4083 comporta até 10 etiquetas. Exibindo os 10 primeiros RGs selecionados.</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">
                Modo de Visualização
              </label>
              <div className="flex rounded-lg border border-slate-300 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => setViewMode('BARCODE')}
                  className={`flex-1 py-1.5 px-2 font-semibold flex items-center justify-center gap-1 ${
                    viewMode === 'BARCODE'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Barcode className="w-3.5 h-3.5" />
                  Barras
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('QR')}
                  className={`flex-1 py-1.5 px-2 font-semibold flex items-center justify-center gap-1 ${
                    viewMode === 'QR'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  Ver no QR
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('BOTH')}
                  className={`flex-1 py-1.5 px-2 font-semibold ${
                    viewMode === 'BOTH'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  Ambos
                </button>
              </div>
            </div>

            <div>
              <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">
                Cabeçalho da Etiqueta
              </label>
              <input
                type="text"
                value={headerText}
                onChange={(e) => handleHeaderChange(e.target.value)}
                placeholder={company?.name || 'ESTOQUE TEC.'}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-semibold"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">
                Tamanho da Fonte
              </label>
              <select
                value={fontScale}
                onChange={(e) => setFontScale(e.target.value as FontScale)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-semibold"
              >
                <option value="small">Pequeno</option>
                <option value="medium">Médio (Padrão)</option>
                <option value="large">Grande</option>
              </select>
            </div>

            <div>
              <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">
                Layout de Impressão
              </label>
              <div className="flex rounded-lg border border-slate-300 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => setLayoutMode('single')}
                  className={`flex-1 py-1.5 px-2 font-semibold flex items-center justify-center gap-1 ${
                    layoutMode === 'single'
                      ? 'bg-amber-500 text-white'
                      : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <Square className="w-3 h-3" />
                  Individual
                </button>
                <button
                  type="button"
                  onClick={() => setLayoutMode('pimaco4083')}
                  className={`flex-1 py-1.5 px-2 font-semibold flex items-center justify-center gap-1 ${
                    layoutMode === 'pimaco4083'
                      ? 'bg-amber-500 text-white'
                      : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <Grid className="w-3 h-3" />
                  Pimaco 4083
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            {layoutMode === 'pimaco4083' ? (
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                  <span>Iniciar na posição:</span>
                  <select
                    value={effectiveStartSlot}
                    onChange={(e) => setStartSlot(Number(e.target.value))}
                    className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
                  >
                    {Array.from({ length: maxStartSlot }, (_, i) => i + 1).map((pos) => (
                      <option key={pos} value={pos}>
                        Posição {pos} de 10
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showCutGuides}
                    onChange={(e) => setShowCutGuides(e.target.checked)}
                    className="accent-blue-600"
                  />
                  <span>Mostrar guias de corte na impressão</span>
                </label>
              </div>
            ) : (
              <div className="text-slate-500 dark:text-slate-400">
                Visualização rápida para conferência ou download PNG individual.
              </div>
            )}

            {limitedEquipments.length === 1 && (
              <div className="flex items-center gap-2">
                {barcodeUrls[limitedEquipments[0].rg] && (
                  <button
                    type="button"
                    onClick={() => handleDownloadImage(limitedEquipments[0], 'barcode')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
                  >
                    <Download className="w-3 h-3" />
                    PNG Cód. Barras
                  </button>
                )}
                {qrUrls[limitedEquipments[0].rg] && (
                  <button
                    type="button"
                    onClick={() => handleDownloadImage(limitedEquipments[0], 'qr')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
                  >
                    <Download className="w-3 h-3" />
                    PNG QR Code
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Printable Sheet Preview */}
        <div className="flex-1 overflow-auto bg-slate-200 dark:bg-slate-950 p-4 print:bg-white print:p-0 print:overflow-visible">
          <div ref={printableRef}>
            {layoutMode === 'pimaco4083' ? (
              <div className="flex flex-col items-center print:block">
                <p className="no-print text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-2">
                  Impressora: Papel <strong>Carta (Letter)</strong> · Escala <strong>100%</strong> · Margens: Nenhuma.
                </p>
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
                    {sheetSlots.map((slotEq, slotIdx) => (
                      <div
                        key={slotIdx}
                        style={{
                          width: '101.6mm',
                          height: '50.8mm',
                          boxSizing: 'border-box',
                        }}
                        className={
                          slotEq
                            ? showCutGuides
                              ? 'border border-dashed border-slate-400 rounded-[2mm] overflow-hidden'
                              : 'border border-dashed border-slate-300 print:border-transparent rounded-[2mm] overflow-hidden'
                            : 'border border-dashed border-slate-200 print:border-transparent flex items-center justify-center'
                        }
                      >
                        {slotEq ? (
                          renderCard(slotEq, true)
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
                  limitedEquipments.length === 1
                    ? 'flex justify-center py-2'
                    : 'grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-3xl mx-auto print:grid-cols-2 print:gap-3'
                }
              >
                {limitedEquipments.map((eq) => (
                  <div key={eq.rg} className="w-full max-w-[380px] mx-auto">
                    {renderCard(eq, false)}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="no-print px-5 py-3 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs shrink-0">
          <span className="text-slate-500 dark:text-slate-400 font-medium">
            Pimaco 4083: 2 colunas × 5 linhas (101,6 × 50,8 mm em Carta)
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
