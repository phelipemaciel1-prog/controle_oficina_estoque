import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCheck,
  FileSpreadsheet,
  History,
  Lock,
  LogOut,
  Search,
  ShieldAlert,
  UploadCloud,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AuthUser, ImportDiff, ImportVersion } from '../types';

interface ImportViewProps {
  user: AuthUser;
  syncTrigger: number;
}

export const ImportView: React.FC<ImportViewProps> = ({ user, syncTrigger }) => {
  const [versions, setVersions] = useState<ImportVersion[]>([]);
  const [selectedVersionId, setSelectedVersionId] = useState<number | null>(null);
  const [diffs, setDiffs] = useState<ImportDiff[]>([]);
  const [diffTypeFilter, setDiffTypeFilter] = useState<string>('TODOS');
  const [resolutionFilter, setResolutionFilter] = useState<string>('PENDENTE');
  const [diffSearch, setDiffSearch] = useState('');
  const [absentPolicy, setAbsentPolicy] = useState<'MANTER_CADASTRO' | 'CONFIRMAR_SAIDA'>('MANTER_CADASTRO');
  const [uploading, setUploading] = useState(false);
  const [approvingAll, setApprovingAll] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const canImport = user.role === 'ADMINISTRADOR' || user.permissions.includes('import_logsmart');
  const canApprove = user.role === 'ADMINISTRADOR' || user.permissions.includes('approve_import');

  const loadVersions = useCallback(async () => {
    try {
      const res = await apiFetch<{ versions: ImportVersion[] }>('/api/imports');
      setVersions(res.versions);
      if (!selectedVersionId && res.versions.length > 0) {
        const pendingFirst = res.versions.find((v) => v.pending_count > 0) || res.versions[0];
        setSelectedVersionId(pendingFirst.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao listar versões.');
    }
  }, [selectedVersionId]);

  const loadDiffs = useCallback(async () => {
    if (!selectedVersionId) return;
    try {
      const params = new URLSearchParams({
        diffType: diffTypeFilter,
        resolution: resolutionFilter,
      });
      const res = await apiFetch<{ diffs: ImportDiff[] }>(
        `/api/imports/${selectedVersionId}/diffs?${params.toString()}`
      );
      setDiffs(res.diffs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar divergências.');
    }
  }, [selectedVersionId, diffTypeFilter, resolutionFilter]);

  useEffect(() => {
    loadVersions();
  }, [loadVersions, syncTrigger]);

  useEffect(() => {
    loadDiffs();
  }, [loadDiffs, syncTrigger]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError('');
    setMessage('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiFetch<{
        versionId: number;
        versionNumber: number;
        totalRows: number;
        summary: { novos: number; ausentes: number; alterados: number; sem_mudanca?: number };
      }>('/api/imports/upload', {
        method: 'POST',
        body: fd,
      });
      setMessage(
        `Planilha v${res.versionNumber} processada (${res.totalRows} linhas): ${res.summary.novos} novos, ${res.summary.alterados} alterados, ${res.summary.ausentes} ausentes, ${res.summary.sem_mudanca ?? 0} já cadastrados sem mudança.`
      );
      setSelectedVersionId(res.versionId);
      setResolutionFilter('PENDENTE');
      await loadVersions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha na importação.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleResolveSingle = async (
    diffId: number,
    resolution: 'ACEITAR' | 'REJEITAR_MANTER_TEC' | 'CONFIRMAR_SAIDA' | 'MANTER_CADASTRO' | 'INVESTIGAR'
  ) => {
    setError('');
    await apiFetch(`/api/imports/diffs/${diffId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ resolution }),
    });
    await loadVersions();
    await loadDiffs();
  };

  const handleBatchApproveFiltered = async (
    resolution: 'ACEITAR' | 'REJEITAR_MANTER_TEC' | 'MANTER_CADASTRO'
  ) => {
    if (!selectedVersionId || visibleDiffs.length === 0) return;
    setError('');
    await apiFetch(`/api/imports/${selectedVersionId}/batch-resolve`, {
      method: 'POST',
      body: JSON.stringify({
        diffIds: visibleDiffs.filter((d) => d.resolution === 'PENDENTE').map((d) => d.id),
        resolution,
      }),
    });
    await loadVersions();
    await loadDiffs();
  };

  const handleApproveEntireVersion = async () => {
    if (!selectedVersionId) return;
    setApprovingAll(true);
    setError('');
    try {
      const res = await apiFetch<{ resolvedCount: number }>(`/api/imports/${selectedVersionId}/approve-all`, {
        method: 'POST',
        body: JSON.stringify({ absentAction: absentPolicy }),
      });
      setMessage(`Conferência concluída: ${res.resolvedCount} pendência(s) aplicadas e versão marcada como APROVADA.`);
      await loadVersions();
      await loadDiffs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao concluir conferência.');
    } finally {
      setApprovingAll(false);
    }
  };

  const selectedVersion = versions.find((v) => v.id === selectedVersionId);

  const selectedSummary = useMemo(() => {
    if (!selectedVersion) return { novos: 0, alterados: 0, ausentes: 0, sem_mudanca: 0 };
    try {
      return JSON.parse(selectedVersion.summary_json || '{}') as Record<string, number>;
    } catch {
      return { novos: 0, alterados: 0, ausentes: 0, sem_mudanca: 0 };
    }
  }, [selectedVersion]);

  const visibleDiffs = useMemo(() => {
    const q = diffSearch.trim().toLowerCase();
    if (!q) return diffs;
    return diffs.filter(
      (d) =>
        d.rg.toLowerCase().includes(q) ||
        d.new_data_json.toLowerCase().includes(q) ||
        d.previous_data_json.toLowerCase().includes(q)
    );
  }, [diffs, diffSearch]);

  const getVersionStatusLabel = (v: ImportVersion) => {
    if (v.pending_count === 0 || v.status === 'APROVADA') {
      return { text: 'APROVADA', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' };
    }
    if (v.status === 'PARCIAL') {
      return {
        text: `PARCIAL (${v.pending_count} pend.)`,
        cls: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300',
      };
    }
    return {
      text: `EM CONFERÊNCIA (${v.pending_count})`,
      cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
    };
  };

  return (
    <div className="space-y-4">
      {/* Upload Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-blue-600" />
            Importação e Conferência de Planilha Log Smart (.xlsx / .xls / .csv)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Envie a planilha exportada do Log Smart. O sistema compara os RGs com o estoque atual do TEC sem duplicar equipamentos já cadastrados.
          </p>
        </div>

        {canImport && (
          <label
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium text-white cursor-pointer shrink-0"
            style={{ backgroundColor: 'var(--tec-button-bg)' }}
          >
            <UploadCloud className="w-4 h-4" />
            {uploading ? 'Processando...' : 'Importar Planilha (.xlsx / .xls)'}
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleFileUpload}
              disabled={uploading}
              className="hidden"
            />
          </label>
        )}
      </div>

      {message && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 text-sm text-emerald-800 dark:text-emerald-200">
          {message}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Version History Sidebar */}
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex items-center gap-2 font-display font-semibold text-sm">
            <History className="w-4 h-4 text-slate-500" />
            Histórico de Versões
          </div>
          <div className="space-y-2 max-h-[600px] overflow-y-auto pr-1">
            {versions.map((v) => {
              let sum: Record<string, number> = {};
              try {
                sum = JSON.parse(v.summary_json || '{}');
              } catch {
                sum = {};
              }
              const active = v.id === selectedVersionId;
              const badge = getVersionStatusLabel(v);
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setSelectedVersionId(v.id)}
                  className={`w-full text-left p-3 rounded-lg border transition-colors ${
                    active
                      ? 'border-blue-600 bg-blue-50/60 dark:bg-blue-950/30'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                      Versão v{v.version_number}
                    </span>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${badge.cls}`}>
                      {badge.text}
                    </span>
                  </div>
                  <div className="text-xs text-slate-700 dark:text-slate-300 truncate mt-1">{v.filename}</div>
                  <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                    {v.total_rows} lidos · {sum.novos ?? 0} novos · {sum.alterados ?? 0} alt · {sum.ausentes ?? 0} aus
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    {new Date(v.created_at).toLocaleString('pt-BR')} · {v.uploaded_by}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Conference Workspace */}
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <div>
              <h3 className="font-display font-semibold text-sm">
                CONFERÊNCIA DE IMPORTAÇÃO {selectedVersion ? `· v${selectedVersion.version_number}` : ''}
              </h3>
              <p className="text-xs text-slate-500">
                Revise as divergências ou aprove toda a conferência em um clique.
              </p>
            </div>

            {selectedVersion && canApprove && selectedVersion.pending_count > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={absentPolicy}
                  onChange={(e) => setAbsentPolicy(e.target.value as 'MANTER_CADASTRO' | 'CONFIRMAR_SAIDA')}
                  className="px-2 py-1.5 text-[11px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  title="O que fazer com RGs ausentes na planilha ao aprovar tudo"
                >
                  <option value="MANTER_CADASTRO">Ausentes: Manter no TEC</option>
                  <option value="CONFIRMAR_SAIDA">Ausentes: Confirmar Saída</option>
                </select>
                <button
                  type="button"
                  disabled={approvingAll}
                  onClick={handleApproveEntireVersion}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  {approvingAll ? 'Aprovando...' : 'Aprovar Toda a Conferência'}
                </button>
              </div>
            )}
          </div>

          {selectedVersion && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
              <div className="p-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/20">
                <div className="text-[11px] text-emerald-700 dark:text-emerald-300">Novos na Planilha</div>
                <div className="text-lg font-bold tabular-nums">{selectedSummary.novos ?? 0}</div>
              </div>
              <div className="p-2.5 rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50/60 dark:bg-blue-950/20">
                <div className="text-[11px] text-blue-700 dark:text-blue-300">Campos Alterados</div>
                <div className="text-lg font-bold tabular-nums">{selectedSummary.alterados ?? 0}</div>
              </div>
              <div className="p-2.5 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/60 dark:bg-amber-950/20">
                <div className="text-[11px] text-amber-700 dark:text-amber-300">Ausentes na Planilha</div>
                <div className="text-lg font-bold tabular-nums">{selectedSummary.ausentes ?? 0}</div>
              </div>
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40">
                <div className="text-[11px] text-slate-500">Já no TEC (Iguais)</div>
                <div className="text-lg font-bold tabular-nums">{selectedSummary.sem_mudanca ?? 0}</div>
              </div>
            </div>
          )}

          {/* Filters */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={diffSearch}
                onChange={(e) => setDiffSearch(e.target.value)}
                placeholder="Filtrar divergência por RG, modelo ou marca..."
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>

            <select
              value={diffTypeFilter}
              onChange={(e) => setDiffTypeFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="TODOS">Tipo: Todos</option>
              <option value="NOVO">Novos na planilha</option>
              <option value="ALTERADO">Alterados</option>
              <option value="AUSENTE">Ausentes da planilha</option>
            </select>

            <select
              value={resolutionFilter}
              onChange={(e) => setResolutionFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="PENDENTE">Apenas Pendentes</option>
              <option value="TODOS">Todos os Status</option>
            </select>
          </div>

          {canApprove && visibleDiffs.some((d) => d.resolution === 'PENDENTE') && (
            <div className="flex flex-wrap items-center gap-2 bg-slate-50 dark:bg-slate-800/50 p-2.5 rounded-lg">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Ações rápidas ({visibleDiffs.filter((d) => d.resolution === 'PENDENTE').length} exibidos):
              </span>
              <button
                type="button"
                onClick={() => handleBatchApproveFiltered('ACEITAR')}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded bg-emerald-600 text-white hover:bg-emerald-700"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Aceitar Filtrados
              </button>
              <button
                type="button"
                onClick={() => handleBatchApproveFiltered('REJEITAR_MANTER_TEC')}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-slate-300 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800"
              >
                <Lock className="w-3.5 h-3.5" />
                Manter Padrão TEC nos Filtrados
              </button>
            </div>
          )}

          <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
            {visibleDiffs.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500">
                {selectedVersion && selectedVersion.pending_count === 0
                  ? 'Versão 100% conferida e aprovada! Nenhuma pendência restante.'
                  : 'Nenhuma divergência neste filtro para a versão selecionada.'}
              </div>
            ) : (
              visibleDiffs.map((d) => {
                const changed = JSON.parse(d.changed_fields_json || '[]') as Array<{
                  field: string;
                  label: string;
                  previousValue: string;
                  newValue: string;
                  tecCurrentValue: string;
                  isLockedInTec: boolean;
                }>;
                const newData = JSON.parse(d.new_data_json || '{}') as Record<string, unknown>;
                const prevData = JSON.parse(d.previous_data_json || '{}') as Record<string, unknown>;

                return (
                  <div
                    key={d.id}
                    className="border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                          RG {d.rg}
                        </span>
                        <span className="text-xs font-semibold text-blue-700 dark:text-blue-300">
                          ·{' '}
                          {d.diff_type === 'NOVO'
                            ? 'Equipamento novo na planilha'
                            : d.diff_type === 'AUSENTE'
                            ? 'Não aparece mais na planilha'
                            : 'Campos alterados'}
                        </span>
                      </div>
                      <span className="text-xs font-medium text-slate-500">
                        Decisão: <strong>{d.resolution}</strong>
                      </span>
                    </div>

                    {d.diff_type === 'NOVO' && (
                      <div className="text-xs text-slate-600 dark:text-slate-300 grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-50 dark:bg-slate-800/40 p-2.5 rounded-lg">
                        <div>CDD: {String(newData.cdd || '—')}</div>
                        <div>Marca: {String(newData.logomarca || '—')}</div>
                        <div>Modelo: {String(newData.modelo || '—')}</div>
                        <div>Status: {String(newData.status || '—')}</div>
                      </div>
                    )}

                    {d.diff_type === 'AUSENTE' && (
                      <div className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 p-2.5 rounded-lg flex items-center gap-2">
                        <ShieldAlert className="w-4 h-4 shrink-0" />
                        <span>
                          Cadastro atual: {String(prevData.cdd || '')} · {String(prevData.logomarca || '')} ·{' '}
                          {String(prevData.modelo || '')} · Status: {String(prevData.status || '')}. O TEC não exclui automaticamente.
                        </span>
                      </div>
                    )}

                    {d.diff_type === 'ALTERADO' && (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-100 dark:border-slate-800 rounded-lg text-xs">
                        {changed.map((ch) => (
                          <div key={ch.field} className="grid grid-cols-1 sm:grid-cols-4 gap-2 p-2">
                            <div className="font-medium flex items-center gap-1">
                              {ch.label}
                              {ch.isLockedInTec && (
                                <span title="Campo protegido manualmente no TEC">
                                  <Lock className="w-3 h-3 text-amber-600" />
                                </span>
                              )}
                            </div>
                            <div className="text-slate-500">Anterior: {ch.previousValue || '—'}</div>
                            <div className="text-blue-700 dark:text-blue-300 font-medium">
                              Novo Log Smart: {ch.newValue || '—'}
                            </div>
                            <div className="text-slate-700 dark:text-slate-200">
                              Atual TEC: {ch.tecCurrentValue || '—'}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {canApprove && d.resolution === 'PENDENTE' && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {d.diff_type === 'NOVO' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleResolveSingle(d.id, 'ACEITAR')}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Cadastrar no TEC
                            </button>
                            <button
                              type="button"
                              onClick={() => handleResolveSingle(d.id, 'REJEITAR_MANTER_TEC')}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
                            >
                              <X className="w-3.5 h-3.5" />
                              Ignorar
                            </button>
                          </>
                        )}

                        {d.diff_type === 'ALTERADO' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleResolveSingle(d.id, 'ACEITAR')}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Aceitar da Planilha
                            </button>
                            <button
                              type="button"
                              onClick={() => handleResolveSingle(d.id, 'REJEITAR_MANTER_TEC')}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
                            >
                              <Lock className="w-3.5 h-3.5" />
                              Rejeitar e Manter Valor TEC
                            </button>
                          </>
                        )}

                        {d.diff_type === 'AUSENTE' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleResolveSingle(d.id, 'CONFIRMAR_SAIDA')}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg bg-red-600 text-white hover:bg-red-700"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                              Confirmar Saída
                            </button>
                            <button
                              type="button"
                              onClick={() => handleResolveSingle(d.id, 'MANTER_CADASTRO')}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Manter Cadastro no TEC
                            </button>
                            <button
                              type="button"
                              onClick={() => handleResolveSingle(d.id, 'INVESTIGAR')}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-300 text-amber-700 dark:text-amber-300"
                            >
                              <Search className="w-3.5 h-3.5" />
                              Investigar
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
