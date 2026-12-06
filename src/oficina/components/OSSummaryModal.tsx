import React, { useRef, useState } from 'react';
import {
  ServiceOrder,
  AppConfig,
  OrderAttachmentMeta,
  isOrderCompleted,
  getEffectiveFeatures,
  getOrderOpenDays,
  buildWhatsAppOrderMessage,
} from '../types';
import { getAttachmentFile } from '../utils/attachmentsDb';
import {
  printPrintableElement,
  downloadPrintableHtmlFile,
} from '../utils/printHelper';
import {
  X,
  Wrench,
  Package,
  FileText,
  CheckCircle2,
  Printer,
  Copy,
  Check,
  Calendar,
  Paperclip,
  Eye,
  Download,
  MessageCircle,
  QrCode,
  History,
  Clock,
  UserCheck,
  Thermometer,
  FileDown,
} from 'lucide-react';

interface OSSummaryModalProps {
  isOpen: boolean;
  onClose: () => void;
  order: ServiceOrder | null;
  config: AppConfig;
  onOpenAttachment: (orderId: string, meta: OrderAttachmentMeta) => void;
  onOpenRgHistory?: (rg: string, currentOrderId?: string) => void;
  onOpenQrLabel?: (order: ServiceOrder) => void;
  onOpenWhatsApp?: (order: ServiceOrder) => void;
}

export const OSSummaryModal: React.FC<OSSummaryModalProps> = ({
  isOpen,
  onClose,
  order,
  config,
  onOpenAttachment,
  onOpenRgHistory,
  onOpenQrLabel,
  onOpenWhatsApp,
}) => {
  const [copied, setCopied] = useState(false);
  const printableRef = useRef<HTMLDivElement | null>(null);

  if (!isOpen || !order) return null;

  const features = getEffectiveFeatures(config);
  const completed = isOrderCompleted(order);
  const openDays = features.slaTracking
    ? getOrderOpenDays(order.dataAvaliacao, completed ? order.dataFinalizacao : undefined)
    : null;
  const slaWarn = config.slaWarningDays ?? 5;
  const slaCrit = config.slaCriticalDays ?? 10;

  const partsList =
    order.pecasSelecionadas && order.pecasSelecionadas.length > 0
      ? order.pecasSelecionadas
      : order.resumoPecas
      ? order.resumoPecas
          .split(',')
          .map(s => s.trim())
          .filter(Boolean)
      : [];

  const anexos = order.anexos || [];
  const techChecklist = order.checklistTecnico || [];
  const timeline = order.historico || [];

  const handlePrint = async () => {
    await printPrintableElement(printableRef.current, {
      title: `Resumo OS ${order.osOrcamento || order.rg || ''}`,
      pageCss: 'size: A4 portrait; margin: 12mm;',
    });
  };

  const handleDownloadPrintableHtml = () => {
    downloadPrintableHtmlFile(printableRef.current, {
      title: `Resumo OS ${order.osOrcamento || order.rg || ''}`,
      fileName: `resumo_os_${(order.osOrcamento || order.rg || 'os').replace(/[^a-zA-Z0-9_-]/g, '_')}.html`,
      pageCss: 'size: A4 portrait; margin: 12mm;',
    });
  };

  const handleDownloadAttachment = async (meta: OrderAttachmentMeta) => {
    const rec = await getAttachmentFile(order.id, meta.slot);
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

  const handleCopy = async () => {
    const text = features.whatsappQuickShare
      ? buildWhatsAppOrderMessage(order, config.whatsappIncludeExtraDetails ?? false)
      : [
          `OS ORÇAMENTO: ${order.osOrcamento || '-'}`,
          `RG: ${order.rg || '-'}`,
          `EQUIPAMENTO: ${order.marca || ''} ${order.modelo || ''}`.trim(),
          order.osReprocesso ? `OS REPROCESSO: ${order.osReprocesso}` : '',
          order.statusOS ? `STATUS DA OS: ${order.statusOS}` : '',
          `CDD: ${order.cdd || '-'}`,
          `DATA AVALIAÇÃO: ${order.dataAvaliacao || '-'}`,
          `DATA FINALIZAÇÃO: ${order.dataFinalizacao || '-'}`,
          `PARECER TÉCNICO: ${order.parecerTecnico || '-'}`,
          `SITUAÇÃO ATUAL: ${order.situacaoAtual || '-'}`,
          `PEÇAS: ${order.resumoPecas || partsList.join(', ') || 'Sem troca de peças'}`,
          order.observacoes ? `OBSERVAÇÕES: ${order.observacoes}` : '',
        ]
          .filter(Boolean)
          .join('\n');

    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto print-only-root">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden border border-transparent dark:border-slate-800 print-only-root">
        {/* Header */}
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="text-white px-5 sm:px-6 py-4 flex items-center justify-between gap-3"
        >
          <div className="flex items-center space-x-3 min-w-0">
            <div
              style={{ backgroundColor: 'var(--tec-button-bg)' }}
              className="w-10 h-10 rounded-xl flex items-center justify-center font-bold text-white shadow shrink-0"
            >
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-bold truncate">Resumo da Ordem de Serviço</h3>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs font-mono">
                <span className="text-amber-300 font-bold">OS Orç.: {order.osOrcamento || '-'}</span>
                {order.osReprocesso && (
                  <span className="text-indigo-200 font-bold">
                    OS Reproc.: {order.osReprocesso}
                  </span>
                )}
                {features.slaTracking && openDays !== null && (
                  <span
                    className={`font-sans font-bold px-2 py-0.5 rounded text-[10px] ${
                      completed
                        ? 'bg-emerald-500/20 text-emerald-200'
                        : openDays >= slaCrit
                        ? 'bg-rose-500 text-white'
                        : openDays >= slaWarn
                        ? 'bg-amber-500 text-white'
                        : 'bg-white/15 text-slate-100'
                    }`}
                  >
                    {completed ? `Concluída em ${openDays}d` : `${openDays}d em aberto`}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="no-print flex items-center space-x-1.5 shrink-0">
            {features.whatsappQuickShare && onOpenWhatsApp && (
              <button
                onClick={() => onOpenWhatsApp(order)}
                className="bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-2 rounded-lg transition flex items-center space-x-1 text-xs font-bold"
                title="Enviar / Copiar resumo formatado para WhatsApp"
              >
                <MessageCircle className="w-4 h-4" />
                <span className="hidden sm:inline">WhatsApp</span>
              </button>
            )}
            {features.refrigerationChecklistAndQr && onOpenQrLabel && (
              <button
                onClick={() => onOpenQrLabel(order)}
                className="bg-slate-700 hover:bg-slate-600 text-white p-2 rounded-lg transition"
                title="Gerar Etiqueta QR Code"
              >
                <QrCode className="w-4 h-4 text-amber-300" />
              </button>
            )}
            <button
              onClick={handleCopy}
              className="bg-slate-700 hover:bg-slate-600 text-white px-2.5 py-2 rounded-lg transition flex items-center space-x-1 text-xs font-semibold"
              title="Copiar resumo"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
              <span className="hidden sm:inline">{copied ? 'Copiado!' : 'Copiar'}</span>
            </button>
            <button
              onClick={handleDownloadPrintableHtml}
              className="bg-slate-700 hover:bg-slate-600 text-white p-2 rounded-lg transition"
              title="Baixar ficha HTML para imprimir"
            >
              <FileDown className="w-4 h-4 text-sky-300" />
            </button>
            <button
              onClick={handlePrint}
              className="bg-slate-700 hover:bg-slate-600 text-white p-2 rounded-lg transition"
              title="Imprimir Resumo"
            >
              <Printer className="w-4 h-4" />
            </button>
            <button
              onClick={onClose}
              className="text-slate-300 hover:text-white p-1.5 rounded-lg hover:bg-white/10 transition"
            >
              <X className="w-6 h-6" />
            </button>
          </div>
        </div>

        {/* Content Body (kept printable white for consistent prints) */}
        <div ref={printableRef} className="p-4 sm:p-6 overflow-y-auto space-y-5 flex-1 bg-white text-slate-700">
          {/* Top Info Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
            <div>
              <span className="block text-[11px] font-bold text-slate-400 uppercase">OS Orçamento</span>
              <span className="text-sm font-mono font-black text-amber-700">{order.osOrcamento || '-'}</span>
            </div>
            <div>
              <span className="block text-[11px] font-bold text-slate-400 uppercase">OS Reprocesso</span>
              <span className="text-sm font-mono font-black text-indigo-700">{order.osReprocesso || 'N/A'}</span>
            </div>
            <div>
              <span className="block text-[11px] font-bold text-slate-400 uppercase">RG / Equipamento</span>
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-sm font-mono font-bold text-slate-800 break-all">{order.rg || '-'}</span>
                {features.rgHistory && onOpenRgHistory && order.rg && (
                  <button
                    type="button"
                    onClick={() => onOpenRgHistory(order.rg, order.id)}
                    className="no-print text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 hover:bg-indigo-600 hover:text-white inline-flex items-center space-x-1 transition"
                    title="Ver histórico completo deste RG"
                  >
                    <History className="w-3 h-3" />
                    <span>Prontuário</span>
                  </button>
                )}
              </div>
            </div>
            <div>
              <span className="block text-[11px] font-bold text-slate-400 uppercase">CDD</span>
              <span className="text-sm font-bold text-indigo-600">{order.cdd || '-'}</span>
            </div>
            <div>
              <span className="block text-[11px] font-bold text-slate-400 uppercase">Data Avaliação</span>
              <span className="text-sm font-bold text-slate-800 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                {order.dataAvaliacao || '-'}
              </span>
            </div>
            <div>
              <span className="block text-[11px] font-bold text-slate-400 uppercase">Data Finalização</span>
              <span className="text-sm font-bold text-emerald-700">
                {order.dataFinalizacao || (completed ? 'Concluído' : '-')}
              </span>
            </div>
            <div>
              <span className="block text-[11px] font-bold text-slate-400 uppercase">Logo</span>
              <span className="text-sm font-bold text-slate-800">{order.marca || '-'}</span>
            </div>
            <div>
              <span className="block text-[11px] font-bold text-slate-400 uppercase">Modelo</span>
              <span className="text-sm font-semibold text-slate-700">{order.modelo || '-'}</span>
            </div>

            {features.technicianAndTimeline && order.tecnicoResponsavel && (
              <div className="col-span-2 sm:col-span-4 pt-2 border-t border-slate-200 flex items-center space-x-2 text-xs">
                <UserCheck className="w-4 h-4 text-indigo-600" />
                <span className="font-bold text-slate-500 uppercase">Técnico Responsável:</span>
                <span className="font-black text-slate-800">{order.tecnicoResponsavel}</span>
              </div>
            )}
          </div>

          {/* Status & Parecer Técnico */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-amber-50/70 border border-amber-200 p-4 rounded-xl">
              <div className="flex items-center space-x-2 text-amber-800 font-bold text-xs uppercase mb-1">
                <Wrench className="w-4 h-4 text-amber-600" />
                <span>Parecer Técnico</span>
              </div>
              <div className="text-base font-black text-amber-900 mt-1">
                {order.parecerTecnico || '-'}
              </div>
              {order.statusChecklist && (
                <div className="text-xs font-semibold text-amber-800 mt-2">
                  Checklist: <span className="font-bold">{order.statusChecklist}</span>
                </div>
              )}
            </div>

            <div className={`border p-4 rounded-xl ${
              completed ? 'bg-emerald-50/70 border-emerald-200' : 'bg-sky-50/70 border-sky-200'
            }`}>
              <div className={`flex items-center space-x-2 font-bold text-xs uppercase mb-1 ${
                completed ? 'text-emerald-800' : 'text-sky-800'
              }`}>
                <CheckCircle2 className={`w-4 h-4 ${completed ? 'text-emerald-600' : 'text-sky-600'}`} />
                <span>Status da OS &amp; Situação Atual</span>
              </div>
              <div className={`text-base font-black mt-1 ${
                completed ? 'text-emerald-900' : 'text-sky-900'
              }`}>
                {order.statusOS || '-'}
              </div>
              <div className="text-xs font-bold mt-2 text-slate-700">
                Situação: <span className="uppercase">{order.situacaoAtual || 'EM ABERTO'}</span>
              </div>
            </div>
          </div>

          {/* Technical Refrigeration Checklist */}
          {features.refrigerationChecklistAndQr && (techChecklist.length > 0 || order.temperaturaFinal) && (
            <div className="border border-sky-200 rounded-xl p-4 bg-sky-50/40 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center space-x-2 text-sky-900 font-bold text-xs uppercase">
                  <Thermometer className="w-4 h-4 text-sky-600" />
                  <span>Checklist Técnico de Refrigeração</span>
                </div>
                {order.temperaturaFinal && (
                  <span className="px-2.5 py-1 rounded-lg bg-sky-100 text-sky-900 text-xs font-black">
                    Temperatura Final: {order.temperaturaFinal}
                  </span>
                )}
              </div>
              {techChecklist.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {techChecklist.map((item, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center space-x-1 bg-white border border-sky-200 text-sky-900 px-2.5 py-1 rounded-lg text-xs font-semibold"
                    >
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span>{item}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Attachments */}
          <div className="border border-slate-200 rounded-xl p-4 bg-white">
            <div className="flex items-center space-x-2 text-slate-800 font-bold text-sm uppercase mb-3">
              <Paperclip className="w-4 h-4 text-indigo-600" />
              <span>Arquivos Anexados ({anexos.length})</span>
            </div>
            {anexos.length === 0 ? (
              <p className="text-xs text-slate-400 italic">Nenhum arquivo anexado nesta OS.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {anexos.map(att => (
                  <div
                    key={att.slot}
                    className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                  >
                    <div className="min-w-0">
                      <span className="block text-[10px] font-bold text-slate-400 uppercase">{att.slot}</span>
                      <span className="block text-xs font-bold text-indigo-700 truncate" title={att.fileName}>
                        {att.fileName}
                      </span>
                    </div>
                    <div className="no-print flex items-center space-x-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenAttachment(order.id, att)}
                        className="px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold flex items-center space-x-1"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Abrir</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadAttachment(att)}
                        className="p-1.5 bg-emerald-50 hover:bg-emerald-600 hover:text-white text-emerald-700 rounded-lg"
                        title="Baixar"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Peças Selecionadas */}
          <div className="border border-slate-200 rounded-xl p-4 bg-white">
            <div className="flex items-center space-x-2 text-slate-800 font-bold text-sm uppercase mb-3">
              <Package className="w-4 h-4 text-amber-500" />
              <span>Peças Aplicadas / Selecionadas ({partsList.length})</span>
            </div>

            {partsList.length === 0 ? (
              <p className="text-xs text-slate-400 italic">
                Nenhuma peça selecionada (Higienização padrão ou aguardando levantamento).
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {partsList.map((part, idx) => (
                  <span
                    key={idx}
                    className="bg-amber-100 text-amber-900 font-bold text-xs px-3 py-1.5 rounded-lg border border-amber-300 shadow-sm"
                  >
                    {part}
                  </span>
                ))}
              </div>
            )}

            {order.resumoPecas && (
              <div className="mt-4 pt-3 border-t border-slate-100">
                <span className="block text-xs font-bold text-slate-400 uppercase mb-1">Resumo das Peças</span>
                <p className="text-xs font-semibold text-slate-700 bg-slate-50 p-3 rounded-lg border border-slate-100 font-mono">
                  {order.resumoPecas}
                </p>
              </div>
            )}
          </div>

          {/* Extras & Observações */}
          {(order.pecasObservacao || order.referenciaAmbev || order.observacoes) && (
            <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3">
              {order.pecasObservacao && (
                <div>
                  <span className="block text-xs font-bold text-slate-400 uppercase mb-0.5">
                    Peças (Detalhamento / Quantidade)
                  </span>
                  <p className="text-sm text-slate-800 font-medium">{order.pecasObservacao}</p>
                </div>
              )}
              {order.referenciaAmbev && (
                <div>
                  <span className="block text-xs font-bold text-slate-400 uppercase mb-0.5">
                    Referência / Código Interno
                  </span>
                  <p className="text-sm text-slate-800 font-medium">{order.referenciaAmbev}</p>
                </div>
              )}
              {order.observacoes && (
                <div>
                  <span className="block text-xs font-bold text-slate-400 uppercase mb-0.5">
                    Observações Gerais
                  </span>
                  <p className="text-sm text-slate-800 font-medium">{order.observacoes}</p>
                </div>
              )}
            </div>
          )}

          {/* Timeline */}
          {features.technicianAndTimeline && timeline.length > 0 && (
            <div className="border border-slate-200 rounded-xl p-4 bg-white space-y-2.5">
              <div className="flex items-center space-x-2 text-slate-800 font-bold text-xs uppercase">
                <Clock className="w-4 h-4 text-indigo-600" />
                <span>Linha do Tempo da OS ({timeline.length})</span>
              </div>
              <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                {timeline.map((entry, idx) => (
                  <div
                    key={idx}
                    className="flex items-start justify-between gap-2 text-xs bg-slate-50 px-3 py-2 rounded-lg border border-slate-100"
                  >
                    <div>
                      <span className="font-bold text-slate-800">{entry.action}</span>
                      {entry.detail && (
                        <span className="block text-[11px] text-slate-600">{entry.detail}</span>
                      )}
                    </div>
                    <span className="text-[11px] font-mono text-slate-400 shrink-0">{entry.at}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="no-print bg-slate-50 dark:bg-slate-900/90 px-6 py-4 border-t border-slate-100 dark:border-slate-800 flex justify-end">
          <button
            onClick={onClose}
            style={{ backgroundColor: 'var(--tec-primary)' }}
            className="px-5 py-2.5 hover:opacity-90 text-white rounded-xl text-sm font-bold shadow transition"
          >
            Fechar Resumo
          </button>
        </div>
      </div>
    </div>
  );
};

