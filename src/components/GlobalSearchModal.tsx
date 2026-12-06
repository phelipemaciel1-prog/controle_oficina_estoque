import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, History, Package, Search, Wrench, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { Equipment, ExitRecord } from '../types';

interface GlobalSearchResult {
  equipments: Equipment[];
  exits: ExitRecord[];
  oficinaOrders: Array<Record<string, unknown>>;
}

interface GlobalSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenEquipment: (rg: string) => void;
  onOpenOficina: (rg: string) => void;
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  isOpen,
  onClose,
  onOpenEquipment,
  onOpenOficina,
}) => {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<GlobalSearchResult | null>(null);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setTimeout(() => inputRef.current?.focus(), 40);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setResult(null);
      setError('');
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError('');
      try {
        const res = await apiFetch<GlobalSearchResult>(
          `/api/global-search?q=${encodeURIComponent(trimmed)}`
        );
        if (!cancelled) setResult(res);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Erro na busca global.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, isOpen]);

  if (!isOpen) return null;

  const totalCount =
    (result?.equipments.length ?? 0) +
    (result?.exits.length ?? 0) +
    (result?.oficinaOrders.length ?? 0);

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/60 backdrop-blur-sm flex items-start justify-center p-4 pt-12 sm:pt-16"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[82vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2.5">
          <Search className="w-5 h-5 text-blue-600 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Busca global: digite RG, etiqueta, patrimônio, OS, NF, modelo, cliente ou peça..."
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-xs px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              Limpar
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {!query.trim() && (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 space-y-1">
              <p className="font-semibold text-slate-700 dark:text-slate-200">
                Pesquisa Unificada (Ctrl+K)
              </p>
              <p>
                Busca simultaneamente no Estoque Ativo, Histórico de Saídas e Ordens de Serviço da Oficina.
              </p>
            </div>
          )}

          {loading && (
            <div className="py-8 text-center text-xs text-slate-500">Buscando em todo o sistema...</div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {!loading && result && totalCount === 0 && (
            <div className="py-10 text-center text-xs text-slate-500">
              Nenhum registro encontrado para &quot;{query.trim()}&quot;.
            </div>
          )}

          {!loading && result && result.equipments.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                <Package className="w-3.5 h-3.5" />
                Estoque Ativo ({result.equipments.length})
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                {result.equipments.map((eq) => (
                  <button
                    key={eq.rg}
                    type="button"
                    onClick={() => {
                      onOpenEquipment(eq.rg);
                      onClose();
                    }}
                    className="w-full text-left px-3.5 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/60 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                        RG {eq.rg}{' '}
                        <span className="font-sans font-medium text-slate-500 dark:text-slate-400">
                          · {eq.cdd} · {eq.logomarca} {eq.modelo}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        Etiqueta: {eq.etiqueta || '—'} · Status: {eq.status || '—'} · Condição: {eq.condicao || '—'}
                      </div>
                    </div>
                    <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {!loading && result && result.oficinaOrders.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                <Wrench className="w-3.5 h-3.5" />
                Oficina (OS) ({result.oficinaOrders.length})
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                {result.oficinaOrders.map((os, idx) => {
                  const osRg = String(os.rg || '');
                  const osNum = String(os.osOrcamento || os.osReprocesso || 'S/N');
                  const id = String(os.id || idx);
                  return (
                    <div
                      key={id}
                      className="px-3.5 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/60 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                          OS {osNum} · RG {osRg || '—'}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {String(os.marca || '')} {String(os.modelo || '')} · {String(os.situacaoAtual || '')} ·{' '}
                          {String(os.parecerTecnico || '')}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {osRg && (
                          <button
                            type="button"
                            onClick={() => {
                              onOpenOficina(osRg);
                              onClose();
                            }}
                            className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-semibold"
                          >
                            Ver na Oficina
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {!loading && result && result.exits.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                <History className="w-3.5 h-3.5" />
                Histórico de Saídas ({result.exits.length})
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                {result.exits.map((ex) => (
                  <button
                    key={ex.id}
                    type="button"
                    onClick={() => {
                      onOpenEquipment(ex.equipment_rg);
                      onClose();
                    }}
                    className="w-full text-left px-3.5 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/60 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                        RG {ex.equipment_rg}{' '}
                        <span className="font-sans font-medium text-slate-500">
                          · Saída em {ex.exit_date} · {ex.responsible}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        Motivo: {ex.reason} · {ex.logomarca} {ex.modelo}
                      </div>
                    </div>
                    <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
