import React from 'react';
import {
  AlertTriangle,
  Bell,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  Package,
  RefreshCw,
  Wrench,
  X,
} from 'lucide-react';
import type { OperationalAlerts } from '../types';

interface AlertsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  alerts: OperationalAlerts | null;
  loading: boolean;
  onRefresh: () => void;
  onOpenEquipment: (rg: string) => void;
  onOpenOficina: (rg: string) => void;
  onNavigate: (tab: 'inventario' | 'importar' | 'oficina') => void;
}

export const AlertsDrawer: React.FC<AlertsDrawerProps> = ({
  isOpen,
  onClose,
  alerts,
  loading,
  onRefresh,
  onOpenEquipment,
  onOpenOficina,
  onNavigate,
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/50 backdrop-blur-sm flex justify-end"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white dark:bg-slate-900 h-full border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="px-4 py-3.5 text-white flex items-center justify-between shrink-0"
        >
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-amber-300" />
            <div>
              <h3 className="text-sm font-bold">Central de Alertas Operacionais</h3>
              <p className="text-[11px] text-white/80">
                {alerts ? `${alerts.totalAlerts} pendência(s) encontrada(s)` : 'Carregando...'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={loading}
              onClick={onRefresh}
              className="p-1.5 rounded-lg hover:bg-white/15"
              title="Atualizar alertas"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-white/15"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {!alerts && loading && (
            <div className="py-10 text-center text-slate-500">Verificando alertas do servidor...</div>
          )}

          {alerts && alerts.totalAlerts === 0 && (
            <div className="py-12 text-center text-slate-500 dark:text-slate-400 space-y-1">
              <p className="font-semibold text-emerald-700 dark:text-emerald-400">
                Tudo em dia!
              </p>
              <p>Nenhum alerta operacional ativo neste momento.</p>
            </div>
          )}

          {alerts && alerts.pendingReviewScans > 0 && (
            <button
              type="button"
              onClick={() => {
                onNavigate('inventario');
                onClose();
              }}
              className="w-full text-left p-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 flex items-center justify-between gap-2 hover:bg-amber-100/70"
            >
              <div className="flex items-center gap-2.5">
                <ClipboardCheck className="w-4 h-4 text-amber-600 shrink-0" />
                <div>
                  <div className="font-bold text-amber-900 dark:text-amber-200">
                    {alerts.pendingReviewScans} leitura(s) de inventário para conferir
                  </div>
                  <div className="text-[11px] text-amber-700 dark:text-amber-300">
                    Clique para abrir o Inventário e revisar os RGs pendentes.
                  </div>
                </div>
              </div>
            </button>
          )}

          {alerts && alerts.pendingImportDiffs > 0 && (
            <button
              type="button"
              onClick={() => {
                onNavigate('importar');
                onClose();
              }}
              className="w-full text-left p-3 rounded-xl border border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/30 flex items-center justify-between gap-2 hover:bg-blue-100/70"
            >
              <div className="flex items-center gap-2.5">
                <FileSpreadsheet className="w-4 h-4 text-blue-600 shrink-0" />
                <div>
                  <div className="font-bold text-blue-900 dark:text-blue-200">
                    {alerts.pendingImportDiffs} divergência(s) Log Smart aguardando aprovação
                  </div>
                  <div className="text-[11px] text-blue-700 dark:text-blue-300">
                    Clique para revisar as diferenças pendentes da planilha.
                  </div>
                </div>
              </div>
            </button>
          )}

          {alerts && alerts.overdueOs.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400">
                <Wrench className="w-3.5 h-3.5" />
                OS da Oficina em Alerta ({alerts.overdueOs.length})
              </div>
              <div className="space-y-1.5">
                {alerts.overdueOs.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50/60 dark:bg-rose-950/20 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-slate-900 dark:text-slate-100 truncate">
                        OS {item.osOrcamento || 'S/N'} · RG {item.rg || '—'}
                      </div>
                      <div className="text-[11px] text-rose-700 dark:text-rose-300 truncate">
                        {item.reason} · {item.marca} {item.modelo}
                      </div>
                    </div>
                    {item.rg && (
                      <button
                        type="button"
                        onClick={() => {
                          onOpenOficina(item.rg);
                          onClose();
                        }}
                        className="px-2.5 py-1 rounded-lg bg-amber-500 text-white font-semibold shrink-0"
                      >
                        Oficina
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {alerts && alerts.prolongedMaintenance.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                <Clock className="w-3.5 h-3.5" />
                Manutenção Prolongada &gt;= {alerts.config.maintenanceAlertDays}d ({alerts.prolongedMaintenance.length})
              </div>
              <div className="space-y-1.5">
                {alerts.prolongedMaintenance.map((eq) => (
                  <div
                    key={eq.rg}
                    className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-slate-900 dark:text-slate-100 truncate">
                        RG {eq.rg} · {eq.days} dias
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {eq.cdd} · {eq.logomarca} {eq.modelo}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onOpenEquipment(eq.rg);
                        onClose();
                      }}
                      className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 shrink-0"
                    >
                      Ficha
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {alerts && alerts.lowParts.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-orange-700 dark:text-orange-400">
                <Package className="w-3.5 h-3.5" />
                Peças com Estoque Baixo ({alerts.lowParts.length})
              </div>
              <div className="space-y-1.5">
                {alerts.lowParts.map((part, idx) => (
                  <div
                    key={`${part.name}-${idx}`}
                    className="p-2.5 rounded-xl border border-orange-200 dark:border-orange-900 bg-orange-50/50 dark:bg-orange-950/20 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                        {part.name}
                      </div>
                      <div className="text-[11px] text-orange-700 dark:text-orange-300">
                        {part.reason}
                        {typeof part.quantity === 'number' ? ` (Qtd: ${part.quantity})` : ''}
                      </div>
                    </div>
                    <AlertTriangle className="w-4 h-4 text-orange-500 shrink-0" />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
