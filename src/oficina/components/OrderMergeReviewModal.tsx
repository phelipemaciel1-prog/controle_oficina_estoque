import React, { useMemo, useState } from 'react';
import { AlertTriangle, Check, X } from 'lucide-react';
import type { ServiceOrder } from '../types';
import { getOrderMergeConflicts, orderRgsConflict } from '../utils/orderIntegration';

interface OrderMergeReviewModalProps {
  sourceOrder: ServiceOrder;
  candidates: ServiceOrder[];
  onCancel: () => void;
  onIntegrate: (targetId: string) => void;
}

export const OrderMergeReviewModal: React.FC<OrderMergeReviewModalProps> = ({
  sourceOrder,
  candidates,
  onCancel,
  onIntegrate,
}) => {
  const safeCandidates = useMemo(
    () => candidates.filter((candidate) => !orderRgsConflict(candidate, sourceOrder)),
    [candidates, sourceOrder]
  );
  const [targetId, setTargetId] = useState(
    safeCandidates.length === 1 ? safeCandidates[0].id : ''
  );
  const target = candidates.find((candidate) => candidate.id === targetId);
  const conflicts = target ? getOrderMergeConflicts(target, sourceOrder) : [];
  const hasAnySafeCandidate = safeCandidates.length > 0;

  return (
    <div className="no-print fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-3xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between bg-slate-800 px-5 py-4 text-white">
          <div>
            <h3 className="font-bold">Revisar integração de OS duplicada</h3>
            <p className="mt-1 text-xs text-slate-300">
              OS {sourceOrder.osOrcamento || '-'} · RG {sourceOrder.rg || 'não informado'}
            </p>
          </div>
          <button type="button" onClick={onCancel} title="Fechar" className="rounded p-1 hover:bg-white/10">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="max-h-[70vh] space-y-4 overflow-y-auto p-5 text-sm text-slate-700 dark:text-slate-200">
          {!hasAnySafeCandidate && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-300 bg-rose-50 p-3 text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                A integração está bloqueada: todos os registros encontrados têm um RG preenchido diferente.
              </span>
            </div>
          )}

          {hasAnySafeCandidate && (
            <label className="block">
              <span className="mb-1 block text-xs font-semibold uppercase text-slate-500">Manter como OS principal</span>
              <select
                value={targetId}
                onChange={(event) => setTargetId(event.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="">Selecione a OS já cadastrada</option>
                {candidates.map((candidate) => {
                  const rgMismatch = orderRgsConflict(candidate, sourceOrder);
                  return (
                    <option key={candidate.id} value={candidate.id} disabled={rgMismatch}>
                      OS {candidate.osOrcamento || '-'} · RG {candidate.rg || 'não informado'} · {candidate.cdd || '-'}
                      {rgMismatch ? ' (RG divergente — bloqueada)' : ''}
                    </option>
                  );
                })}
              </select>
            </label>
          )}

          {target && (
            <>
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                Campos preenchidos diferentes serão mantidos na OS original integrada. Na OS principal, valores existentes prevalecem e campos vazios recebem os dados da origem. Histórico e anexos da origem continuam recuperáveis.
              </div>
              {conflicts.length > 0 ? (
                <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 dark:bg-slate-800">
                      <tr>
                        <th className="px-3 py-2">Campo</th>
                        <th className="px-3 py-2">OS principal</th>
                        <th className="px-3 py-2">Registro de origem</th>
                      </tr>
                    </thead>
                    <tbody>
                      {conflicts.map((conflict) => (
                        <tr key={conflict.field} className="border-t border-slate-200 align-top dark:border-slate-700">
                          <th className="px-3 py-2 font-semibold">{conflict.label}</th>
                          <td className="max-w-[14rem] whitespace-pre-wrap break-words px-3 py-2">{conflict.existingValue}</td>
                          <td className="max-w-[14rem] whitespace-pre-wrap break-words px-3 py-2">{conflict.incomingValue}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">
                  Não há conflitos de valores preenchidos; os campos vazios serão complementados.
                </p>
              )}
              <p className="text-xs text-slate-500">
                Registro de origem: {sourceOrder.historico?.length || 0} entradas de histórico e {sourceOrder.anexos?.length || 0} anexos.
              </p>
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 p-4 dark:border-slate-800">
          <button type="button" onClick={onCancel} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold dark:border-slate-700">
            Cancelar
          </button>
          <button
            type="button"
            disabled={!target || orderRgsConflict(target, sourceOrder)}
            onClick={() => target && onIntegrate(target.id)}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Check className="h-4 w-4" />
            Integrar sem apagar origem
          </button>
        </div>
      </div>
    </div>
  );
};
