import React, { useEffect, useMemo, useState } from 'react';
import {
  ServiceOrder,
  isOrderCompleted,
  getOrderOpenDays,
  parseBrDateToDate,
} from '../types';
import { apiFetch } from '../../lib/api';
import type { Equipment, ExitRecord, FiscalRecord, MovementLog, Observation } from '../../types';
import {
  X,
  History,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Wrench,
  Package,
  Edit2,
  ClipboardList,
  FileText,
  Camera,
} from 'lucide-react';

interface UnifiedStockResponse {
  equipment: Equipment | null;
  observations: Observation[];
  movements: MovementLog[];
  attachments: Array<{ id: number }>;
  fiscalRecords: FiscalRecord[];
  exits: ExitRecord[];
}

interface EquipmentHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  rg: string;
  orders: ServiceOrder[];
  warrantyAlertDays: number;
  currentOrderId?: string;
  onSelectOrder?: (order: ServiceOrder) => void;
}

export const EquipmentHistoryModal: React.FC<EquipmentHistoryModalProps> = ({
  isOpen,
  onClose,
  rg,
  orders,
  warrantyAlertDays,
  currentOrderId,
  onSelectOrder,
}) => {
  const cleanRg = (rg || '').trim().toUpperCase();
  const [unified, setUnified] = useState<UnifiedStockResponse | null>(null);
  const [loadingStock, setLoadingStock] = useState(false);

  useEffect(() => {
    if (!isOpen || !cleanRg) {
      setUnified(null);
      return;
    }
    let cancelled = false;
    setLoadingStock(true);
    apiFetch<UnifiedStockResponse>(`/api/equipments/${encodeURIComponent(cleanRg)}/unified`)
      .then((res) => {
        if (!cancelled) setUnified(res);
      })
      .catch(() => {
        if (!cancelled) setUnified(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingStock(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, cleanRg]);

  const matchingOrders = useMemo(() => {
    if (!cleanRg) return [];
    const targetNorm = cleanRg.replace(/[^A-Z0-9]/g, '');
    return orders
      .filter((o) => {
        const oRg = (o.rg || '').trim().toUpperCase();
        const oNorm = oRg.replace(/[^A-Z0-9]/g, '');
        return oRg === cleanRg || (targetNorm && oNorm === targetNorm);
      })
      .sort((a, b) => {
        const da = parseBrDateToDate(a.dataFinalizacao || a.dataAvaliacao || '')?.getTime() || 0;
        const db = parseBrDateToDate(b.dataFinalizacao || b.dataAvaliacao || '')?.getTime() || 0;
        return db - da;
      });
  }, [orders, cleanRg]);

  const warrantyHit = useMemo(() => {
    const others = matchingOrders.filter((o) => o.id !== currentOrderId);
    for (const prev of others) {
      const refDate = prev.dataFinalizacao || prev.dataAvaliacao;
      const days = getOrderOpenDays(refDate);
      if (days !== null && days <= warrantyAlertDays) {
        return { order: prev, days };
      }
    }
    return null;
  }, [matchingOrders, currentOrderId, warrantyAlertDays]);

  if (!isOpen || !cleanRg) return null;

  const latestEquip = matchingOrders[0];
  const stockEq = unified?.equipment || null;

  return (
    <div className="no-print fixed inset-0 bg-slate-900/65 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white dark:bg-slate-900 dark:border dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="text-white px-5 sm:px-6 py-4 flex items-center justify-between gap-3"
        >
          <div className="flex items-center space-x-3 min-w-0">
            <div className="w-10 h-10 bg-amber-500 rounded-xl flex items-center justify-center shadow shrink-0">
              <History className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-bold truncate">
                Prontuário Unificado — RG {cleanRg}
              </h3>
              <p className="text-xs text-amber-200 truncate">
                {stockEq
                  ? `${stockEq.logomarca || '-'} ${stockEq.modelo || ''} • ${matchingOrders.length} OS na oficina`
                  : latestEquip
                  ? `${latestEquip.marca || '-'} ${latestEquip.modelo || ''} • ${matchingOrders.length} passagem(ns) na oficina`
                  : `${matchingOrders.length} registro(s) encontrado(s)`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-300 hover:text-white p-1.5 rounded-lg hover:bg-white/10 transition"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        <div className="p-4 sm:p-6 overflow-y-auto space-y-4 flex-1 text-slate-700 dark:text-slate-200">
          {warrantyHit && (
            <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 rounded-xl p-3.5 flex items-start space-x-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs leading-relaxed">
                <p className="font-extrabold uppercase text-amber-800 dark:text-amber-300">
                  Alerta de Reincidência / Garantia (últimos {warrantyAlertDays} dias)
                </p>
                <p className="mt-0.5">
                  Este RG passou pela oficina há <strong>{warrantyHit.days} dia(s)</strong> na OS{' '}
                  <strong className="font-mono">{warrantyHit.order.osOrcamento || '-'}</strong>
                  {warrantyHit.order.parecerTecnico
                    ? ` (${warrantyHit.order.parecerTecnico})`
                    : ''}
                  .
                </p>
              </div>
            </div>
          )}

          {/* Dados Unificados no Controle de Estoque */}
          <div className="rounded-xl border border-blue-200 dark:border-blue-900/70 bg-blue-50/50 dark:bg-blue-950/25 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-blue-900 dark:text-blue-300 flex items-center gap-1.5">
                <ClipboardList className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>Dados no Controle de Estoque</span>
              </h4>
              {loadingStock && (
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Carregando...</span>
              )}
            </div>

            {stockEq ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="bg-white dark:bg-slate-800/80 rounded-lg p-2 border border-slate-200 dark:border-slate-700">
                    <span className="block text-[10px] font-bold text-slate-400 uppercase">Status</span>
                    <span className="font-bold text-slate-900 dark:text-slate-100">{stockEq.status || '-'}</span>
                  </div>
                  <div className="bg-white dark:bg-slate-800/80 rounded-lg p-2 border border-slate-200 dark:border-slate-700">
                    <span className="block text-[10px] font-bold text-slate-400 uppercase">Condição</span>
                    <span className="font-bold text-slate-900 dark:text-slate-100">{stockEq.condicao || '-'}</span>
                  </div>
                  <div className="bg-white dark:bg-slate-800/80 rounded-lg p-2 border border-slate-200 dark:border-slate-700">
                    <span className="block text-[10px] font-bold text-slate-400 uppercase">CDD</span>
                    <span className="font-bold text-slate-900 dark:text-slate-100">{stockEq.cdd || '-'}</span>
                  </div>
                  <div className="bg-white dark:bg-slate-800/80 rounded-lg p-2 border border-slate-200 dark:border-slate-700">
                    <span className="block text-[10px] font-bold text-slate-400 uppercase">Etiqueta / Patr.</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {stockEq.etiqueta || stockEq.patrimonio || '-'}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                  <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                    Marca/Modelo: {stockEq.logomarca || '-'} {stockEq.modelo || ''}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1">
                    <FileText className="w-3 h-3 text-amber-600" />
                    {(unified?.observations || []).length} obs.
                  </span>
                  <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1">
                    <Camera className="w-3 h-3 text-indigo-600" />
                    {(unified?.attachments || []).length} anexo(s) Estoque
                  </span>
                  <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                    {(unified?.fiscalRecords || []).length} NF(s)
                  </span>
                  {(unified?.exits || []).length > 0 && (
                    <span className="px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-950/50 text-rose-800 dark:text-rose-200 border border-rose-200 dark:border-rose-800">
                      {unified?.exits.length} saída(s) registrada(s)
                    </span>
                  )}
                </div>

                {(unified?.movements || []).length > 0 && (
                  <div className="text-[11px] space-y-1 pt-1 border-t border-blue-200/70 dark:border-blue-900/50">
                    <div className="font-bold text-slate-600 dark:text-slate-300">Últimas movimentações no Estoque:</div>
                    {(unified?.movements || []).slice(0, 3).map((mv) => (
                      <div key={mv.id} className="flex items-center justify-between gap-2 text-slate-600 dark:text-slate-300">
                        <span className="truncate">
                          <strong className="font-mono text-blue-700 dark:text-blue-400">{mv.action_type}</strong>: {mv.summary}
                        </span>
                        <span className="text-[10px] text-slate-400 shrink-0 tabular-nums">
                          {new Date(mv.created_at).toLocaleDateString('pt-BR')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : !loadingStock ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                RG ainda não localizado no cadastro principal do Controle de Estoque.
              </p>
            ) : null}
          </div>

          {matchingOrders.length === 0 ? (
            <div className="text-center py-8 text-slate-400 text-sm font-medium">
              Nenhuma passagem registrada na Oficina para o RG {cleanRg}.
            </div>
          ) : (
            <div className="space-y-3">
              {matchingOrders.map((item) => {
                const done = isOrderCompleted(item);
                const isCurrent = item.id === currentOrderId;
                return (
                  <div
                    key={item.id}
                    className={`rounded-xl border p-4 space-y-2.5 ${
                      isCurrent
                        ? 'bg-amber-50/50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700 ring-1 ring-amber-300'
                        : done
                        ? 'bg-emerald-50/40 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800'
                        : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-black text-sm text-amber-800 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/60 px-2.5 py-0.5 rounded-md">
                          OS {item.osOrcamento || '-'}
                        </span>
                        {item.osReprocesso && (
                          <span className="font-mono font-bold text-xs text-indigo-800 dark:text-indigo-300 bg-indigo-100 dark:bg-indigo-950/60 px-2 py-0.5 rounded-md">
                            Reproc: {item.osReprocesso}
                          </span>
                        )}
                        <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                          {item.cdd || '-'}
                        </span>
                        {isCurrent && (
                          <span
                            style={{ backgroundColor: 'var(--tec-primary)' }}
                            className="text-[10px] font-black uppercase text-white px-2 py-0.5 rounded"
                          >
                            OS Atual
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex items-center space-x-1 text-[11px] font-bold px-2.5 py-0.5 rounded-md ${
                            done
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                              : 'bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300'
                          }`}
                        >
                          {done ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <Clock className="w-3.5 h-3.5" />
                          )}
                          <span>{item.situacaoAtual || item.statusOS || 'EM ABERTO'}</span>
                        </span>

                        {onSelectOrder && !isCurrent && (
                          <button
                            type="button"
                            onClick={() => {
                              onSelectOrder(item);
                              onClose();
                            }}
                            className="inline-flex items-center space-x-1 text-xs font-bold px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-amber-500 hover:text-white text-slate-700 dark:text-slate-200 transition"
                          >
                            <Edit2 className="w-3 h-3" />
                            <span>Abrir</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      <div>
                        <span className="block text-[10px] font-bold text-slate-400 uppercase">
                          Data Avaliação
                        </span>
                        <span className="font-semibold text-slate-800 dark:text-slate-100">
                          {item.dataAvaliacao || '-'}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold text-slate-400 uppercase">
                          Finalização
                        </span>
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                          {item.dataFinalizacao || (done ? 'Concluído' : 'Em aberto')}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold text-slate-400 uppercase">
                          Status OS
                        </span>
                        <span className="font-semibold text-slate-800 dark:text-slate-100">{item.statusOS || '-'}</span>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold text-slate-400 uppercase">
                          Técnico
                        </span>
                        <span className="font-semibold text-slate-800 dark:text-slate-100">
                          {item.tecnicoResponsavel || '-'}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs pt-1 border-t border-slate-200/70 dark:border-slate-700">
                      <span className="inline-flex items-center space-x-1 font-bold text-slate-700 dark:text-slate-200">
                        <Wrench className="w-3.5 h-3.5 text-amber-600" />
                        <span>Parecer: {item.parecerTecnico || '-'}</span>
                      </span>
                      {item.resumoPecas && (
                        <span className="inline-flex items-center space-x-1 text-slate-600 dark:text-slate-300">
                          <Package className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                          <span>Peças: {item.resumoPecas}</span>
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="px-6 py-3.5 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-100 dark:border-slate-800 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            style={{ backgroundColor: 'var(--tec-button-bg)' }}
            className="px-5 py-2 hover:opacity-90 text-white rounded-xl text-sm font-bold"
          >
            Fechar Prontuário
          </button>
        </div>
      </div>
    </div>
  );
};
