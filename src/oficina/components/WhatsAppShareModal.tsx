import React, { useEffect, useState } from 'react';
import { ServiceOrder, buildWhatsAppOrderMessage } from '../types';
import { X, MessageCircle, Copy, Check, ExternalLink } from 'lucide-react';

interface WhatsAppShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  order: ServiceOrder | null;
  defaultIncludeExtras?: boolean;
}

export const WhatsAppShareModal: React.FC<WhatsAppShareModalProps> = ({
  isOpen,
  onClose,
  order,
  defaultIncludeExtras = false,
}) => {
  const [includeExtras, setIncludeExtras] = useState(defaultIncludeExtras);
  const [message, setMessage] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (isOpen && order) {
      setIncludeExtras(defaultIncludeExtras);
      setMessage(buildWhatsAppOrderMessage(order, defaultIncludeExtras));
      setCopied(false);
    }
  }, [isOpen, order, defaultIncludeExtras]);

  if (!isOpen || !order) return null;

  const handleToggleExtras = (next: boolean) => {
    setIncludeExtras(next);
    setMessage(buildWhatsAppOrderMessage(order, next));
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };

  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(message)}`;

  return (
    <div className="no-print fixed inset-0 bg-slate-900/65 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden border border-transparent dark:border-slate-800">
        <div className="bg-emerald-700 text-white px-5 py-4 flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <div className="w-9 h-9 bg-white/15 rounded-xl flex items-center justify-center">
              <MessageCircle className="w-5 h-5 text-white" />
            </div>
            <div>
              <h3 className="text-base font-bold">Resumo para WhatsApp</h3>
              <p className="text-xs text-emerald-100">
                OS Orçamento, RG, Logo + OS Reprocesso e Status (se houver)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-emerald-100 hover:text-white p-1.5 rounded-lg hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-slate-700 dark:text-slate-200">
          <div className="flex items-center justify-between bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5">
            <label className="flex items-center space-x-2 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={includeExtras}
                onChange={e => handleToggleExtras(e.target.checked)}
                className="accent-emerald-600 w-4 h-4"
              />
              <span>Incluir detalhes extras (CDD, Parecer, Técnico, Peças, Obs.)</span>
            </label>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-1">
              Pré-visualização da Mensagem (editável antes de enviar)
            </label>
            <textarea
              rows={9}
              value={message}
              onChange={e => setMessage(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-3 text-xs sm:text-sm font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={handleCopy}
              className="px-4 py-2.5 bg-slate-800 hover:bg-slate-900 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center space-x-1.5 transition"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
              <span>{copied ? 'Copiado para colar no Zap!' : 'Copiar Resumo'}</span>
            </button>

            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center space-x-1.5 shadow transition"
            >
              <ExternalLink className="w-4 h-4" />
              <span>Abrir no WhatsApp</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
