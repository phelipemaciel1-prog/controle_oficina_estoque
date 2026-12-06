import React, { useCallback, useEffect, useState } from 'react';
import { FileClock, Filter, RefreshCw, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AuditLogEntry } from '../types';

interface AuditLogModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenEquipment?: (rg: string) => void;
}

const MODULES = ['TODOS', 'ESTOQUE', 'OFICINA', 'INVENTARIO', 'IMPORTACAO', 'SISTEMA'];

export const AuditLogModal: React.FC<AuditLogModalProps> = ({
  isOpen,
  onClose,
  onOpenEquipment,
}) => {
  const [moduleFilter, setModuleFilter] = useState('TODOS');
  const [rgFilter, setRgFilter] = useState('');
  const [userFilter, setUserFilter] = useState('');
  const [queryFilter, setQueryFilter] = useState('');
  const [fromFilter, setFromFilter] = useState('');
  const [toFilter, setToFilter] = useState('');
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        module: moduleFilter,
        rg: rgFilter.trim(),
        user: userFilter.trim(),
        q: queryFilter.trim(),
        from: fromFilter,
        to: toFilter,
        limit: '150',
      });
      const res = await apiFetch<{ logs: AuditLogEntry[]; total: number }>(
        `/api/audit-logs?${params.toString()}`
      );
      setLogs(res.logs || []);
      setTotal(res.total || 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar histórico de auditoria.');
    } finally {
      setLoading(false);
    }
  }, [moduleFilter, rgFilter, userFilter, queryFilter, fromFilter, toFilter]);

  useEffect(() => {
    if (!isOpen) return;
    loadLogs();
  }, [isOpen, loadLogs]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[70] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
      <div className="w-full max-w-5xl max-h-[92vh] bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden">
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="px-5 py-3.5 text-white flex items-center justify-between shrink-0"
        >
          <div className="flex items-center gap-2.5">
            <FileClock className="w-5 h-5 text-amber-300" />
            <div>
              <h3 className="text-base font-bold">Histórico de Alterações & Auditoria</h3>
              <p className="text-xs text-white/80">
                Rastreabilidade unificada de Estoque, Oficina, Inventário, Importações e Sistema ({total} registros)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/15"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Filters */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-2.5 text-xs shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <Filter className="w-3.5 h-3.5 text-slate-500 mr-1" />
            {MODULES.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setModuleFilter(m)}
                className={`px-2.5 py-1 rounded-lg font-semibold border ${
                  moduleFilter === m
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2">
            <input
              type="text"
              value={queryFilter}
              onChange={(e) => setQueryFilter(e.target.value)}
              placeholder="Buscar descrição / ação..."
              className="lg:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
            <input
              type="text"
              value={rgFilter}
              onChange={(e) => setRgFilter(e.target.value)}
              placeholder="Filtrar RG..."
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
            />
            <input
              type="text"
              value={userFilter}
              onChange={(e) => setUserFilter(e.target.value)}
              placeholder="Usuário..."
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
            <input
              type="date"
              value={fromFilter}
              onChange={(e) => setFromFilter(e.target.value)}
              title="Data inicial"
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
            <div className="flex gap-1.5">
              <input
                type="date"
                value={toFilter}
                onChange={(e) => setToFilter(e.target.value)}
                title="Data final"
                className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <button
                type="button"
                onClick={loadLogs}
                disabled={loading}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 text-white font-semibold hover:bg-slate-700"
                title="Atualizar"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>
        </div>

        {/* Table */}
        <div className="flex-1 overflow-auto p-4">
          {error && (
            <div className="mb-3 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {logs.length === 0 && !loading ? (
            <div className="py-12 text-center text-xs text-slate-500">
              Nenhum registro de auditoria encontrado para os filtros atuais.
            </div>
          ) : (
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    <th className="px-3 py-2.5">Data / Hora</th>
                    <th className="px-3 py-2.5">Módulo</th>
                    <th className="px-3 py-2.5">Ação</th>
                    <th className="px-3 py-2.5">RG</th>
                    <th className="px-3 py-2.5">Resumo</th>
                    <th className="px-3 py-2.5">Usuário</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {logs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-3 py-2 whitespace-nowrap text-slate-500 tabular-nums">
                        {new Date(log.created_at).toLocaleString('pt-BR')}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap font-bold text-slate-700 dark:text-slate-200">
                        {log.module}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap font-mono text-blue-700 dark:text-blue-400">
                        {log.action}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap font-mono">
                        {log.rg ? (
                          onOpenEquipment ? (
                            <button
                              type="button"
                              onClick={() => {
                                onOpenEquipment(log.rg);
                                onClose();
                              }}
                              className="text-blue-600 dark:text-blue-400 hover:underline font-bold"
                            >
                              {log.rg}
                            </button>
                          ) : (
                            log.rg
                          )
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-2 text-slate-800 dark:text-slate-200 max-w-md">
                        {log.summary}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap text-slate-600 dark:text-slate-300">
                        {log.user_name}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
