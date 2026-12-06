import React, { useCallback, useEffect, useState } from 'react';
import { FileCheck2, Receipt, Recycle, Search } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { Equipment } from '../types';

interface ScrapFiscalViewProps {
  syncTrigger: number;
  onOpenFiscalSheet: (rg: string) => void;
}

export const ScrapFiscalView: React.FC<ScrapFiscalViewProps> = ({ syncTrigger, onOpenFiscalSheet }) => {
  const [items, setItems] = useState<Equipment[]>([]);
  const [q, setQ] = useState('');
  const [pendingOnly, setPendingOnly] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadScrap = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        scrapOnly: '1',
        pendingFiscalOnly: pendingOnly ? '1' : '0',
        q,
        all: '1',
      });
      const res = await apiFetch<{ items: Equipment[] }>(`/api/equipments?${params.toString()}`);
      setItems(res.items);
    } finally {
      setLoading(false);
    }
  }, [q, pendingOnly]);

  useEffect(() => {
    loadScrap();
  }, [loadScrap, syncTrigger]);

  const retornoOk = items.filter(
    (i) =>
      i.nf_retorno_status &&
      ['Conferida', 'Documento anexado', 'Emitida', 'Não se aplica'].includes(i.nf_retorno_status)
  ).length;
  const armazenagemOk = items.filter(
    (i) =>
      i.nf_armazenagem_status &&
      ['Conferida', 'Documento anexado', 'Emitida', 'Não se aplica'].includes(i.nf_armazenagem_status)
  ).length;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500 uppercase font-medium flex items-center gap-1.5">
            <Recycle className="w-4 h-4 text-slate-500" />
            Equipamentos em Sucata / Descarte
          </div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums">{items.length}</div>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500 uppercase font-medium flex items-center gap-1.5">
            <Receipt className="w-4 h-4 text-blue-600" />
            NF de Retorno Regularizada
          </div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-blue-700 dark:text-blue-400">
            {retornoOk}
          </div>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500 uppercase font-medium flex items-center gap-1.5">
            <FileCheck2 className="w-4 h-4 text-emerald-600" />
            NF de Armazenagem Regularizada
          </div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            {armazenagemOk}
          </div>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filtrar sucatas por RG, etiqueta, marca ou modelo..."
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
        </div>
        <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer select-none">
          <input
            type="checkbox"
            checked={pendingOnly}
            onChange={(e) => setPendingOnly(e.target.checked)}
            className="rounded border-slate-300"
          />
          Exibir apenas sucatas com pendência fiscal (NF Retorno / Armazenagem)
        </label>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-[11px] uppercase text-slate-500">
                <th className="px-3 py-2.5">CDD</th>
                <th className="px-3 py-2.5">RG</th>
                <th className="px-3 py-2.5">Marca / Modelo</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5">NF de Retorno</th>
                <th className="px-3 py-2.5">NF de Armazenagem</th>
                <th className="px-3 py-2.5 text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    Carregando controle de sucatas...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    Nenhuma sucata encontrada neste filtro.
                  </td>
                </tr>
              ) : (
                items.map((eq) => (
                  <tr key={eq.rg} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-3 py-2.5 whitespace-nowrap">{eq.cdd}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-mono font-medium">{eq.rg}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {eq.logomarca} · {eq.modelo}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-xs">{eq.status}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-xs">
                      <span
                        className={
                          eq.nf_retorno_status && eq.nf_retorno_status !== 'Pendente'
                            ? 'text-emerald-600 font-medium'
                            : 'text-amber-600 font-medium'
                        }
                      >
                        {eq.nf_retorno_status || 'Pendente'}
                        {eq.nf_retorno_num ? ` (#${eq.nf_retorno_num})` : ''}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-xs">
                      <span
                        className={
                          eq.nf_armazenagem_status && eq.nf_armazenagem_status !== 'Pendente'
                            ? 'text-emerald-600 font-medium'
                            : 'text-amber-600 font-medium'
                        }
                      >
                        {eq.nf_armazenagem_status || 'Pendente'}
                        {eq.nf_armazenagem_num ? ` (#${eq.nf_armazenagem_num})` : ''}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onOpenFiscalSheet(eq.rg)}
                        className="px-3 py-1 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        Gerenciar NFs
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
