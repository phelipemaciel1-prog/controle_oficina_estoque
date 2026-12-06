import React, { useRef, useState } from 'react';
import { ServiceOrder } from '../types';
import {
  printPrintableElement,
  downloadPrintableHtmlFile,
  isEmbeddedIframe,
} from '../utils/printHelper';
import { X, Printer, LayoutList, FileText, FileDown, AlertCircle } from 'lucide-react';

interface PrintOrdersModalProps {
  isOpen: boolean;
  onClose: () => void;
  orders: ServiceOrder[];
  systemTitle: string;
  customLogo?: string;
}

export const PrintOrdersModal: React.FC<PrintOrdersModalProps> = ({
  isOpen,
  onClose,
  orders,
  systemTitle,
  customLogo,
}) => {
  const [layoutMode, setLayoutMode] = useState<'table' | 'cards'>('table');
  const [iframePrintHint, setIframePrintHint] = useState(false);
  const printableRef = useRef<HTMLDivElement | null>(null);

  if (!isOpen) return null;

  const handlePrint = async () => {
    const res = await printPrintableElement(printableRef.current, {
      title: `Relatório de OS (${orders.length}) — ${systemTitle}`,
      pageCss: 'size: A4 landscape; margin: 10mm;',
    });
    if (res.inIframe || isEmbeddedIframe()) {
      setIframePrintHint(true);
    }
  };

  const handleDownloadPrintableHtml = () => {
    downloadPrintableHtmlFile(printableRef.current, {
      title: `Relatório de OS (${orders.length}) — ${systemTitle}`,
      fileName: `impressao_os_${new Date().toISOString().slice(0, 10)}.html`,
      pageCss: 'size: A4 landscape; margin: 10mm;',
    });
  };

  return (
    <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-sm z-50 flex items-center justify-center p-2 sm:p-4 overflow-y-auto print-only-root">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden border border-transparent dark:border-slate-800 print-only-root">
        {/* Non-print Modal Toolbar */}
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="no-print text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3"
        >
          <div>
            <h3 className="text-base sm:text-lg font-bold">
              Imprimir Linhas Selecionadas ({orders.length} OS)
            </h3>
            <p className="text-xs text-amber-300">
              Escolha o formato de impressão e clique em Imprimir
            </p>
          </div>

          <div className="flex items-center space-x-2">
            <div className="bg-slate-800 rounded-lg p-1 flex items-center space-x-1 text-xs font-bold">
              <button
                type="button"
                onClick={() => setLayoutMode('table')}
                className={`px-2.5 py-1.5 rounded-md flex items-center space-x-1 transition ${
                  layoutMode === 'table' ? 'bg-amber-500 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                <LayoutList className="w-3.5 h-3.5" />
                <span>Tabela</span>
              </button>
              <button
                type="button"
                onClick={() => setLayoutMode('cards')}
                className={`px-2.5 py-1.5 rounded-md flex items-center space-x-1 transition ${
                  layoutMode === 'cards' ? 'bg-amber-500 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Fichas</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleDownloadPrintableHtml}
              className="px-3 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 shadow"
              title="Baixar página pronta para abrir e imprimir no Chrome/Edge"
            >
              <FileDown className="w-4 h-4" />
              <span>Baixar p/ Imprimir</span>
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center space-x-1.5 shadow"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimir Agora</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-300 hover:text-white rounded-lg hover:bg-white/10"
            >
              <X className="w-6 h-6" />
            </button>
          </div>
        </div>

        {iframePrintHint && (
          <div className="no-print mx-5 mt-3 flex items-center justify-between gap-2 text-xs font-bold text-amber-900 bg-amber-100 border border-amber-300 rounded-xl px-3.5 py-2">
            <div className="flex items-center space-x-2">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                Se a janela de impressão não abriu dentro desta pré-visualização, clique em{' '}
                <strong>"Baixar p/ Imprimir"</strong> acima e abra o arquivo baixado no navegador, ou use o sistema instalado no PC.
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

        {/* Printable Content */}
        <div ref={printableRef} className="p-5 sm:p-6 overflow-y-auto flex-1 bg-white text-slate-900 print-only-root">
          <div className="border-b-2 border-slate-800 pb-3 mb-4 flex items-center justify-between gap-3">
            <div className="flex items-center space-x-3">
              {customLogo && (
                <img src={customLogo} alt="Logo" className="h-10 w-auto object-contain" />
              )}
              <div>
                <h1 className="text-lg font-black uppercase">{systemTitle}</h1>
                <p className="text-xs text-slate-600">
                  Relatório de Ordens de Serviço Selecionadas ({orders.length} registros)
                </p>
              </div>
            </div>
            <div className="text-right text-xs text-slate-600">
              Impresso em: {new Date().toLocaleString('pt-BR')}
            </div>
          </div>

          {layoutMode === 'table' ? (
            <table className="w-full text-left border-collapse border border-slate-300 text-[11px]">
              <thead>
                <tr className="bg-slate-100 font-bold text-slate-800">
                  <th className="border border-slate-300 p-1.5">Data</th>
                  <th className="border border-slate-300 p-1.5">Finaliz.</th>
                  <th className="border border-slate-300 p-1.5">CDD</th>
                  <th className="border border-slate-300 p-1.5">OS Orç.</th>
                  <th className="border border-slate-300 p-1.5">OS Reproc.</th>
                  <th className="border border-slate-300 p-1.5">RG</th>
                  <th className="border border-slate-300 p-1.5">Logo / Modelo</th>
                  <th className="border border-slate-300 p-1.5">Parecer</th>
                  <th className="border border-slate-300 p-1.5">Status OS</th>
                  <th className="border border-slate-300 p-1.5">Situação</th>
                  <th className="border border-slate-300 p-1.5">Peças / Obs</th>
                </tr>
              </thead>
              <tbody>
                {orders.map(o => (
                  <tr key={o.id} className="break-inside-avoid">
                    <td className="border border-slate-300 p-1.5">{o.dataAvaliacao || '-'}</td>
                    <td className="border border-slate-300 p-1.5">{o.dataFinalizacao || '-'}</td>
                    <td className="border border-slate-300 p-1.5 font-semibold">{o.cdd || '-'}</td>
                    <td className="border border-slate-300 p-1.5 font-mono font-bold">{o.osOrcamento || '-'}</td>
                    <td className="border border-slate-300 p-1.5 font-mono font-bold">{o.osReprocesso || '-'}</td>
                    <td className="border border-slate-300 p-1.5 font-mono">{o.rg || '-'}</td>
                    <td className="border border-slate-300 p-1.5">
                      <strong>{o.marca || '-'}</strong> {o.modelo ? `(${o.modelo})` : ''}
                    </td>
                    <td className="border border-slate-300 p-1.5">{o.parecerTecnico || '-'}</td>
                    <td className="border border-slate-300 p-1.5">{o.statusOS || '-'}</td>
                    <td className="border border-slate-300 p-1.5">{o.situacaoAtual || '-'}</td>
                    <td className="border border-slate-300 p-1.5">
                      {[o.resumoPecas, o.observacoes].filter(Boolean).join(' | ') || '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {orders.map(o => (
                <div
                  key={o.id}
                  className="border border-slate-300 rounded-xl p-3.5 text-xs space-y-2 break-inside-avoid"
                >
                  <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                    <span className="font-mono font-black text-sm">
                      OS Orç: {o.osOrcamento || '-'} {o.osReprocesso ? `• Reproc: ${o.osReprocesso}` : ''}
                    </span>
                    <span className="font-bold px-2 py-0.5 bg-slate-100 rounded">{o.cdd}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <div><strong>RG:</strong> {o.rg || '-'}</div>
                    <div><strong>Data:</strong> {o.dataAvaliacao || '-'} {o.dataFinalizacao ? `/ Fim: ${o.dataFinalizacao}` : ''}</div>
                    <div><strong>Logo:</strong> {o.marca || '-'}</div>
                    <div><strong>Modelo:</strong> {o.modelo || '-'}</div>
                    <div><strong>Parecer:</strong> {o.parecerTecnico || '-'}</div>
                    <div><strong>Checklist:</strong> {o.statusChecklist || '-'}</div>
                    <div><strong>Status OS:</strong> {o.statusOS || '-'}</div>
                    <div><strong>Situação:</strong> {o.situacaoAtual || '-'}</div>
                  </div>
                  {(o.resumoPecas || o.observacoes) && (
                    <div className="pt-1.5 border-t border-slate-100">
                      {o.resumoPecas && <div><strong>Peças:</strong> {o.resumoPecas}</div>}
                      {o.observacoes && <div><strong>Obs:</strong> {o.observacoes}</div>}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
