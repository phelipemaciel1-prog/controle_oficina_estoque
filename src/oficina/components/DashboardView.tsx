import React from 'react';
import {
  ServiceOrder,
  AppConfig,
  isOrderCompleted,
  getEffectiveFeatures,
  getOrderOpenDays,
} from '../types';
import {
  ClipboardList,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Wrench,
  Building2,
  Tag,
  Timer,
  History,
  UserCheck,
  Package,
} from 'lucide-react';

interface DashboardViewProps {
  orders: ServiceOrder[];
  config: AppConfig;
}

export const DashboardView: React.FC<DashboardViewProps> = ({ orders, config }) => {
  const features = getEffectiveFeatures(config);
  const slaWarn = config.slaWarningDays ?? 5;

  const total = orders.length;
  const completedOrders = orders.filter(isOrderCompleted);
  const openOrders = orders.filter(o => !isOrderCompleted(o));
  const completedCount = completedOrders.length;
  const openCount = openOrders.length;

  const agRetorno = openOrders.filter(
    o => (o.statusOS || '').toUpperCase().includes('RETORNO')
  ).length;
  const withoutOsCount = openOrders.filter(
    o => !(o.osOrcamento || '').trim() && !(o.osReprocesso || '').trim()
  ).length;
  const sucatas = orders.filter(o => (o.parecerTecnico || '').toUpperCase().includes('SUCATA')).length;

  // Dynamic breakdowns
  const cddMap = new Map<string, number>();
  const parecerMap = new Map<string, number>();
  const marcaMap = new Map<string, number>();
  const techMap = new Map<string, number>();
  const rgCountMap = new Map<string, number>();

  for (const o of orders) {
    const cddKey = (o.cdd || 'NÃO INFORMADO').trim().toUpperCase();
    cddMap.set(cddKey, (cddMap.get(cddKey) || 0) + 1);

    const parecerKey = (o.parecerTecnico || 'NÃO INFORMADO').trim().toUpperCase();
    parecerMap.set(parecerKey, (parecerMap.get(parecerKey) || 0) + 1);

    const marcaKey = (o.marca || 'NÃO INFORMADA').trim().toUpperCase();
    marcaMap.set(marcaKey, (marcaMap.get(marcaKey) || 0) + 1);

    if (features.technicianAndTimeline && (o.tecnicoResponsavel || '').trim()) {
      const tk = o.tecnicoResponsavel!.trim().toUpperCase();
      techMap.set(tk, (techMap.get(tk) || 0) + 1);
    }

    if (features.rgHistory && (o.rg || '').trim()) {
      const rk = o.rg.trim().toUpperCase();
      rgCountMap.set(rk, (rgCountMap.get(rk) || 0) + 1);
    }
  }

  let slaOverdueCount = 0;
  let openDaysSum = 0;
  let openDaysCount = 0;
  if (features.slaTracking) {
    for (const o of openOrders) {
      const d = getOrderOpenDays(o.dataAvaliacao);
      if (d !== null) {
        openDaysSum += d;
        openDaysCount++;
        if (d >= slaWarn) slaOverdueCount++;
      }
    }
  }
  const avgOpenDays = openDaysCount > 0 ? Math.round(openDaysSum / openDaysCount) : 0;

  const recurrentRgCount = Array.from(rgCountMap.values()).filter(c => c > 1).length;
  const lowStockCount = features.partsInventory
    ? Object.values(config.partsStock || {}).filter(
        st => st.minStock > 0 && st.quantity <= st.minStock
      ).length
    : 0;

  const topCdds = Array.from(cddMap.entries()).sort((a, b) => b[1] - a[1]);
  const topPareceres = Array.from(parecerMap.entries()).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const topMarcas = Array.from(marcaMap.entries()).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const topTechs = Array.from(techMap.entries()).sort((a, b) => b[1] - a[1]).slice(0, 6);

  return (
    <div className="space-y-4">
      {/* Top Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Em Aberto</p>
            <h3 className="text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-1">{openCount}</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">De {total} totais</p>
          </div>
          <div className="w-10 h-10 bg-blue-50 dark:bg-blue-950/40 rounded-xl flex items-center justify-center text-blue-600 dark:text-blue-400">
            <ClipboardList className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium text-amber-700 dark:text-amber-400 uppercase tracking-wider">Sem OS (Orç./Reproc.)</p>
            <h3 className="text-2xl font-display font-bold tabular-nums text-amber-600 dark:text-amber-400 mt-1">{withoutOsCount}</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Em aberto sem nº OS</p>
          </div>
          <div className="w-10 h-10 bg-amber-50 dark:bg-amber-950/40 rounded-xl flex items-center justify-center text-amber-600 dark:text-amber-400">
            <AlertTriangle className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Concluídos</p>
            <h3 className="text-2xl font-display font-bold tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">{completedCount}</h3>
            <p className="text-xs text-emerald-600 dark:text-emerald-400 mt-0.5">
              {total > 0 ? Math.round((completedCount / total) * 100) : 0}% do total
            </p>
          </div>
          <div className="w-10 h-10 bg-emerald-50 dark:bg-emerald-950/40 rounded-xl flex items-center justify-center text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Ag. Retorno</p>
            <h3 className="text-2xl font-display font-bold tabular-nums text-amber-600 dark:text-amber-400 mt-1">{agRetorno}</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Ag. aprovação/retorno</p>
          </div>
          <div className="w-10 h-10 bg-amber-50 dark:bg-amber-950/40 rounded-xl flex items-center justify-center text-amber-600 dark:text-amber-400">
            <Clock className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Sucatas</p>
            <h3 className="text-2xl font-display font-bold tabular-nums text-rose-600 dark:text-rose-400 mt-1">{sucatas}</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Marcadas como sucata</p>
          </div>
          <div className="w-10 h-10 bg-rose-50 dark:bg-rose-950/40 rounded-xl flex items-center justify-center text-rose-600 dark:text-rose-400">
            <AlertTriangle className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Configurable Operational Module KPIs */}
      {(features.slaTracking || features.rgHistory || features.partsInventory) && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {features.slaTracking && (
            <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 uppercase">SLA · Prazo em Aberto</p>
                <div className="flex items-baseline gap-2 mt-1">
                  <h4 className="text-2xl font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">{slaOverdueCount}</h4>
                  <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">OS ≥ {slaWarn} dias</span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Média em aberto: {avgOpenDays} dias</p>
              </div>
              <div className="w-10 h-10 bg-amber-50 dark:bg-amber-950/40 rounded-xl flex items-center justify-center text-amber-600 dark:text-amber-400">
                <Timer className="w-5 h-5" />
              </div>
            </div>
          )}

          {features.rgHistory && (
            <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 uppercase">RGs Reincidentes</p>
                <h4 className="text-2xl font-display font-bold tabular-nums text-blue-700 dark:text-blue-400 mt-1">{recurrentRgCount}</h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Equipamentos com 2+ passagens</p>
              </div>
              <div className="w-10 h-10 bg-blue-50 dark:bg-blue-950/40 rounded-xl flex items-center justify-center text-blue-600 dark:text-blue-400">
                <History className="w-5 h-5" />
              </div>
            </div>
          )}

          {features.partsInventory && (
            <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 uppercase">Estoque Crítico de Peças</p>
                <h4 className={`text-2xl font-display font-bold tabular-nums mt-1 ${lowStockCount > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                  {lowStockCount}
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Peças no mínimo ou zeradas</p>
              </div>
              <div className="w-10 h-10 bg-emerald-50 dark:bg-emerald-950/40 rounded-xl flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                <Package className="w-5 h-5" />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Secondary Stats & Breakdowns */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* CDD Breakdown */}
        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800">
          <div className="flex items-center space-x-2.5 mb-3">
            <div className="w-8 h-8 bg-blue-50 dark:bg-blue-950/40 rounded-lg flex items-center justify-center text-blue-600 dark:text-blue-400">
              <Building2 className="w-4 h-4" />
            </div>
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">Distribuição por CDD</h3>
          </div>
          <div className="space-y-3">
            {topCdds.map(([cdd, count]) => (
              <div key={cdd}>
                <div className="flex justify-between text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  <span>{cdd}</span>
                  <span className="tabular-nums">
                    {count} ({total > 0 ? Math.round((count / total) * 100) : 0}%)
                  </span>
                </div>
                <div className="w-full bg-slate-100 dark:bg-slate-800 h-2 rounded-full overflow-hidden">
                  <div
                    className="bg-blue-600 h-full rounded-full transition-all duration-500"
                    style={{ width: `${total > 0 ? (count / total) * 100 : 0}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Parecer Técnico Breakdown */}
        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800">
          <div className="flex items-center space-x-2.5 mb-3">
            <div className="w-8 h-8 bg-amber-50 dark:bg-amber-950/40 rounded-lg flex items-center justify-center text-amber-600 dark:text-amber-400">
              <Wrench className="w-4 h-4" />
            </div>
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">Parecer Técnico</h3>
          </div>
          <div className="space-y-2">
            {topPareceres.map(([parecer, count]) => (
              <div key={parecer} className="flex justify-between items-center p-2 bg-slate-50 dark:bg-slate-800/60 rounded-lg">
                <span className="font-medium text-slate-700 dark:text-slate-200 text-xs truncate pr-2">{parecer}</span>
                <span className="bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-bold tabular-nums px-2 py-0.5 rounded text-xs shrink-0">
                  {count}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Top Marcas */}
        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800">
          <div className="flex items-center space-x-2.5 mb-3">
            <div className="w-8 h-8 bg-emerald-50 dark:bg-emerald-950/40 rounded-lg flex items-center justify-center text-emerald-600 dark:text-emerald-400">
              <Tag className="w-4 h-4" />
            </div>
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">Principais Logos</h3>
          </div>
          <div className="space-y-2">
            {topMarcas.map(([marca, count]) => (
              <div key={marca} className="flex justify-between items-center p-2 bg-slate-50 dark:bg-slate-800/60 rounded-lg">
                <span className="font-medium text-slate-700 dark:text-slate-200 text-xs truncate pr-2">{marca}</span>
                <span className="bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 font-bold tabular-nums px-2 py-0.5 rounded text-xs shrink-0">
                  {count}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Technicians Breakdown */}
      {features.technicianAndTimeline && topTechs.length > 0 && (
        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800">
          <div className="flex items-center space-x-2.5 mb-3">
            <div className="w-8 h-8 bg-indigo-50 dark:bg-indigo-950/40 rounded-lg flex items-center justify-center text-indigo-600 dark:text-indigo-400">
              <UserCheck className="w-4 h-4" />
            </div>
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">Ordens de Serviço por Técnico Responsável</h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {topTechs.map(([tech, count]) => (
              <div key={tech} className="flex justify-between items-center p-2.5 bg-slate-50 dark:bg-slate-800/60 rounded-lg border border-slate-100 dark:border-slate-700">
                <span className="font-semibold text-slate-700 dark:text-slate-200 text-xs truncate pr-2">{tech}</span>
                <span className="bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 font-bold tabular-nums px-2 py-0.5 rounded text-xs shrink-0">
                  {count} OS
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

