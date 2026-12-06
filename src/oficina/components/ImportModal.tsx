import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { ServiceOrder, AppConfig, getTodayFormatted, formatDateDDMMYYYY, isOrderCompleted } from '../types';
import { X, Upload, Download, FileSpreadsheet, Check, AlertCircle } from 'lucide-react';
import {
  findOrderBudgetDuplicates,
  getOrderMergeConflicts,
  orderRgsConflict,
} from '../utils/orderIntegration';

export interface OrderIntegrationPlan {
  incomingOrder: ServiceOrder;
  targetId: string;
}

interface ImportDuplicate {
  incomingOrder: ServiceOrder;
  candidates: ServiceOrder[];
}

type DuplicateDecision = { action: 'integrate'; targetId: string } | { action: 'skip' };

interface ImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImport: (orders: ServiceOrder[], mode: 'append' | 'replace', integrations: OrderIntegrationPlan[]) => void;
  existingOrders: ServiceOrder[];
  config: AppConfig;
  partsList: string[];
}

function normalizeHeader(str: string): string {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function formatExcelCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }
  return String(val).trim();
}

export const ImportModal: React.FC<ImportModalProps> = ({
  isOpen,
  onClose,
  onImport,
  existingOrders,
  config,
  partsList,
}) => {
  const [parsedOrders, setParsedOrders] = useState<ServiceOrder[]>([]);
  const [duplicateRows, setDuplicateRows] = useState<ImportDuplicate[]>([]);
  const [duplicateDecisions, setDuplicateDecisions] = useState<Record<string, DuplicateDecision>>({});
  const [skippedDuplicates, setSkippedDuplicates] = useState(0);
  const [fileName, setFileName] = useState('');
  const [csvText, setCsvText] = useState('');
  const [importMode, setImportMode] = useState<'append' | 'replace'>('append');
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [lastRawRows, setLastRawRows] = useState<unknown[][] | null>(null);

  if (!isOpen) return null;

  const handleDownloadTemplate = () => {
    const wb = XLSX.utils.book_new();

    const templateHeaders = [
      'Data Avaliação',
      'Data Finalização',
      'CDD',
      'OS Orçamento',
      'OS Reprocesso',
      'RG',
      'Logo',
      'Modelo',
      'Parecer Técnico',
      'Status Checklist',
      'Status da OS',
      'Situação Atual',
      'Resumo Peças',
      'Peças (Observação)',
      'Referência',
      'Observações',
    ];

    const sampleRow1 = [
      '29/11',
      '',
      config.cdds[0] || 'CDD GAMA',
      '14200100',
      '14200999',
      '2210207360091-4',
      'BUDWEISER',
      'VN28RCD064',
      'TROCA DE PEÇA',
      'CHECKLIST FEITO',
      'AG. RETORNO MTF',
      'AGUARDANDO RETORNO MTF',
      'COMPRESSOR - VN, GAXETA',
      '1 compressor VN + 1 gaxeta porta',
      '',
      'Aguardando liberação MTF',
    ];

    const sampleRow2 = [
      '25/11',
      '29/11/2026',
      config.cdds[1] || 'CDD BRASILIA',
      '14199500',
      '14199800',
      '2210207360088-1',
      'BRAHMA',
      'VN50R',
      'HIGIENIZAÇÃO',
      'OK',
      'ENCERRADA',
      'CONCLUIDO',
      'HIGIENIZAÇÃO SEM TROCA DE PEÇAS',
      '',
      '',
      'Equipamento finalizado e testado',
    ];

    const wsOrders = XLSX.utils.aoa_to_sheet([templateHeaders, sampleRow1, sampleRow2]);
    wsOrders['!cols'] = templateHeaders.map(() => ({ wch: 22 }));
    XLSX.utils.book_append_sheet(wb, wsOrders, 'Controle de OS');

    const maxLen = Math.max(
      config.cdds.length,
      config.pareceres.length,
      config.statusList.length,
      config.statusChecklistList.length,
      config.situacoes.length,
      config.marcas.length,
      partsList.length
    );

    const refRows: string[][] = [
      ['CDDs', 'Pareceres Técnicos', 'Status da OS', 'Status Checklist', 'Situação Atual', 'Logos', 'Catálogo de Peças'],
    ];
    for (let i = 0; i < maxLen; i++) {
      refRows.push([
        config.cdds[i] || '',
        config.pareceres[i] || '',
        config.statusList[i] || '',
        config.statusChecklistList[i] || '',
        config.situacoes[i] || '',
        config.marcas[i] || '',
        partsList[i] || '',
      ]);
    }
    const wsRef = XLSX.utils.aoa_to_sheet(refRows);
    wsRef['!cols'] = [
      { wch: 18 },
      { wch: 28 },
      { wch: 24 },
      { wch: 22 },
      { wch: 24 },
      { wch: 26 },
      { wch: 42 },
    ];
    XLSX.utils.book_append_sheet(wb, wsRef, 'Opções e Peças');

    XLSX.writeFile(wb, 'modelo_controle_oficina_tec_mov.xlsx');
  };

  const rowsToOrders = (
    rows: unknown[][],
    mode: 'append' | 'replace'
  ): { orders: ServiceOrder[]; dups: number; duplicates: ImportDuplicate[] } => {
    if (!rows || rows.length === 0) return { orders: [], dups: 0, duplicates: [] };

    let headerIdx = -1;
    for (let r = 0; r < Math.min(rows.length, 10); r++) {
      const nonEmpty = (rows[r] || []).filter(c => formatExcelCell(c) !== '').length;
      if (nonEmpty >= 3) {
        headerIdx = r;
        break;
      }
    }
    if (headerIdx === -1) return { orders: [], dups: 0, duplicates: [] };

    const headers = (rows[headerIdx] || []).map(h => normalizeHeader(formatExcelCell(h)));
    const findCol = (aliases: string[]): number => {
      for (const alias of aliases) {
        const idx = headers.findIndex(h => h === alias || h.includes(alias));
        if (idx !== -1) return idx;
      }
      return -1;
    };

    const colData = findCol(['dataavaliacao', 'datadaavaliacao', 'data']);
    const colFinal = findCol(['datafinalizacao', 'finalizacao', 'dtfinalizacao']);
    const colCdd = findCol(['cdd']);
    const colOsOrc = findCol(['osorcamento', 'osdeorcamento', 'orcamento']);
    const colOsRep = findCol(['osreprocesso', 'osdoreprocesso', 'reprocesso']);
    const colRg = findCol(['rg', 'rgequipamento']);
    const colMarca = findCol(['marcalogomarca', 'logomarca', 'logo', 'marca']);
    const colModelo = findCol(['modelo']);
    const colParecer = findCol(['parecertecnico', 'parecer']);
    const colChecklist = findCol(['statuschecklist', 'checklist']);
    const colStatusOS = findCol(['statusdaos', 'statusos', 'status']);
    const colSit = findCol(['situacaoatual', 'situacao']);
    const colResumo = findCol(['resumopecas', 'resumodepecas', 'resumo']);
    const colPecasObs = findCol(['pecasobservacao', 'pecasobs', 'pecas']);
    const colRef = findCol(['referenciaambev', 'referencia']);
    const colObs = findCol(['observacoes', 'observacao', 'obs']);

    const seenOrcs = new Set<string>();
    const results: ServiceOrder[] = [];
    const duplicates: ImportDuplicate[] = [];
    let dups = 0;

    for (let r = headerIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const getVal = (idx: number, fallbackIdx?: number): string => {
        if (idx !== -1) return formatExcelCell(row[idx]);
        if (fallbackIdx !== undefined) return formatExcelCell(row[fallbackIdx]);
        return '';
      };

      const osOrcamento = getVal(colOsOrc, 3);
      const osReprocesso = getVal(colOsRep, 4);
      const rg = getVal(colRg, 5);
      const cdd = getVal(colCdd, 2);

      if (!osOrcamento && !osReprocesso && !rg && !cdd) continue;

      const orcKey = osOrcamento.trim().toUpperCase();

      const resumoPecas = getVal(colResumo);
      const pecasObs = getVal(colPecasObs);
      const statusOS = getVal(colStatusOS) || 'ABERTA / ENTRADA';
      const situacaoAtual = getVal(colSit) || 'EM ABERTO';

      const order: ServiceOrder = {
        id: `import-${Date.now()}-${r}`,
        dataAvaliacao: formatDateDDMMYYYY(getVal(colData, 0)) || getTodayFormatted(),
        dataFinalizacao: formatDateDDMMYYYY(getVal(colFinal)),
        cdd: cdd || '',
        osOrcamento,
        osReprocesso,
        rg,
        marca: getVal(colMarca) || '',
        modelo: getVal(colModelo) || '',
        parecerTecnico: getVal(colParecer) || '',
        statusChecklist: getVal(colChecklist) || '',
        statusOS,
        pecasObservacao: pecasObs,
        referenciaAmbev: getVal(colRef),
        pecasSelecionadas: resumoPecas
          ? resumoPecas
              .split(',')
              .map(s => s.trim())
              .filter(Boolean)
          : [],
        resumoPecas: resumoPecas || pecasObs,
        observacoes: getVal(colObs),
        situacaoAtual,
        anexos: [],
      };

      if (isOrderCompleted(order)) {
        if (!order.dataFinalizacao) {
          order.dataFinalizacao = getTodayFormatted();
        }
        order.situacaoAtual = 'CONCLUIDO';
      }

      if (config.bloquearOsDuplicada && orcKey) {
        if (mode === 'append') {
          const candidates = findOrderBudgetDuplicates([...existingOrders, ...results], order);
          if (candidates.length > 0) {
            duplicates.push({ incomingOrder: order, candidates });
            continue;
          }
        } else if (seenOrcs.has(orcKey)) {
          dups++;
          continue;
        }
        seenOrcs.add(orcKey);
      }

      results.push(order);
    }

    return { orders: results, dups, duplicates };
  };

  const applyRows = (rows: unknown[][], mode: 'append' | 'replace') => {
    const { orders, dups, duplicates } = rowsToOrders(rows, mode);
    setSkippedDuplicates(dups);
    setDuplicateRows(duplicates);
    setDuplicateDecisions({});
    if (orders.length === 0 && duplicates.length === 0) {
      setErrorMsg(
        dups > 0
          ? `Todas as ${dups} linhas encontradas já existem cadastradas (OS duplicada bloqueada).`
          : 'Nenhuma linha válida encontrada na planilha. Verifique as colunas ou baixe o modelo.'
      );
      setParsedOrders([]);
    } else {
      setErrorMsg('');
      setParsedOrders(orders);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');
    setSuccessMsg('');
    setFileName(file.name);

    const reader = new FileReader();
    reader.onload = event => {
      try {
        const data = event.target?.result;
        if (!data) {
          setErrorMsg('Não foi possível ler o arquivo selecionado.');
          return;
        }
        const workbook = XLSX.read(data, { type: 'array', cellDates: true });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        const rows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, defval: '' });
        setLastRawRows(rows);
        applyRows(rows, importMode);
      } catch (err) {
        console.error(err);
        setErrorMsg('Erro ao ler a planilha XLSX/CSV. Verifique se o arquivo não está corrompido.');
        setParsedOrders([]);
        setDuplicateRows([]);
        setDuplicateDecisions({});
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleTextChange = (text: string) => {
    setCsvText(text);
    setErrorMsg('');
    if (!text.trim()) {
      if (!fileName) {
        setParsedOrders([]);
        setDuplicateRows([]);
        setDuplicateDecisions({});
        setLastRawRows(null);
      }
      return;
    }

    const lines = text.split(/\r?\n/).filter(l => l.trim().length > 0);
    if (lines.length < 2) {
      setParsedOrders([]);
      setDuplicateRows([]);
      setDuplicateDecisions({});
      return;
    }

    const separator = lines[0].includes('\t') ? '\t' : lines[0].includes(';') ? ';' : ',';
    const rows = lines.map(line =>
      line.split(separator).map(cell => cell.replace(/^"|"$/g, '').trim())
    );
    setLastRawRows(rows);
    applyRows(rows, importMode);
  };

  const handleModeChange = (nextMode: 'append' | 'replace') => {
    setImportMode(nextMode);
    if (lastRawRows) {
      applyRows(lastRawRows, nextMode);
    }
  };

  const handleProcessImport = () => {
    const unresolvedDuplicates = duplicateRows.filter(
      ({ incomingOrder }) => !duplicateDecisions[incomingOrder.id]
    );
    if (unresolvedDuplicates.length > 0) {
      setErrorMsg('Revise cada OS duplicada: escolha uma integração segura ou marque para ignorar.');
      return;
    }

    const integrations = duplicateRows.flatMap(({ incomingOrder }) => {
      const decision = duplicateDecisions[incomingOrder.id];
      return decision?.action === 'integrate'
        ? [{ incomingOrder, targetId: decision.targetId }]
        : [];
    });
    if (parsedOrders.length === 0 && integrations.length === 0) {
      setErrorMsg('Selecione um arquivo .xlsx / .csv válido ou cole os dados com cabeçalho.');
      return;
    }

    onImport(parsedOrders, importMode, integrations);
    setSuccessMsg(
      `${parsedOrders.length} OS importada(s); ${integrations.length} duplicata(s) integrada(s).`
    );
    setTimeout(() => {
      setSuccessMsg('');
      setParsedOrders([]);
      setDuplicateRows([]);
      setDuplicateDecisions({});
      setLastRawRows(null);
      setSkippedDuplicates(0);
      setFileName('');
      setCsvText('');
      onClose();
    }, 1200);
  };

  const canProcessImport =
    (parsedOrders.length > 0 ||
      duplicateRows.some(
        ({ incomingOrder }) => duplicateDecisions[incomingOrder.id]?.action === 'integrate'
      )) &&
    duplicateRows.every(({ incomingOrder }) => Boolean(duplicateDecisions[incomingOrder.id]));

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden border border-transparent dark:border-slate-800">
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="text-white px-5 sm:px-6 py-4 flex items-center justify-between"
        >
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 bg-emerald-500 rounded-xl flex items-center justify-center text-white shadow shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold">Importar Planilha (XLSX / XLS / CSV)</h3>
              <p className="text-xs text-emerald-300">
                Baixe o modelo em Excel para preencher ou importe sua planilha; OS duplicadas podem ser revisadas e integradas sem apagar a origem.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-300 hover:text-white p-1.5 rounded-lg hover:bg-white/10 transition"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-5 text-slate-700 dark:text-slate-200 max-h-[82vh] overflow-y-auto">
          {successMsg && (
            <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 p-3.5 rounded-xl font-bold text-sm flex items-center space-x-2">
              <Check className="w-5 h-5 text-emerald-600 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="bg-rose-50 border border-rose-200 text-rose-800 p-3.5 rounded-xl font-semibold text-xs sm:text-sm flex items-center space-x-2">
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Download Template */}
          <div className="bg-slate-50 dark:bg-slate-800/60 p-4 rounded-xl border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100">Modelo Excel (.xlsx) para Preenchimento</h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Contém todas as colunas + aba de referência com opções e catálogo de peças
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              style={{ backgroundColor: 'var(--tec-primary)' }}
              className="hover:opacity-90 text-white px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center space-x-1.5 shadow transition shrink-0"
            >
              <Download className="w-4 h-4 text-amber-400" />
              <span>Baixar Modelo XLSX</span>
            </button>
          </div>

          {/* File Upload */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase">
              Selecionar Arquivo Excel (.xlsx, .xls) ou CSV
            </label>
            <input
              type="file"
              accept=".xlsx,.xls,.csv,.txt"
              onChange={handleFileUpload}
              className="w-full text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-2 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-amber-500 file:text-white hover:file:bg-amber-600 cursor-pointer"
            />
            {fileName && (
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Arquivo carregado: <span className="text-slate-900 dark:text-slate-100">{fileName}</span>
              </p>
            )}
          </div>

          {/* Paste CSV/TSV */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase">
              Ou Cole Dados do Excel / CSV (com cabeçalho na 1ª linha)
            </label>
            <textarea
              rows={4}
              placeholder="Cole aqui linhas copiadas diretamente do Excel ou separadas por ;"
              value={csvText}
              onChange={e => handleTextChange(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-3 text-xs font-mono text-slate-700 dark:text-slate-200 focus:outline-none focus:border-amber-500"
            />
          </div>

          {/* Mode + Preview */}
          <div className="bg-slate-50 dark:bg-slate-800/60 p-4 rounded-xl border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center space-x-4 text-xs font-semibold">
              <label className="flex items-center space-x-1.5 cursor-pointer">
                <input
                  type="radio"
                  name="importMode"
                  checked={importMode === 'append'}
                  onChange={() => handleModeChange('append')}
                  className="accent-amber-500"
                />
                <span>Adicionar aos registros atuais</span>
              </label>
              <label className="flex items-center space-x-1.5 cursor-pointer">
                <input
                  type="radio"
                  name="importMode"
                  checked={importMode === 'replace'}
                  onChange={() => handleModeChange('replace')}
                  className="accent-rose-600"
                />
                <span className="text-rose-700 dark:text-rose-400">Substituir base atual</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {skippedDuplicates > 0 && (
                <span className="text-xs font-bold bg-amber-100 text-amber-800 px-2.5 py-1 rounded-lg">
                  {skippedDuplicates} duplicadas ignoradas
                </span>
              )}
              {parsedOrders.length > 0 && (
                <span className="text-xs font-bold bg-emerald-100 text-emerald-800 px-3 py-1 rounded-lg">
                  {parsedOrders.length} OS prontas
                </span>
              )}
              {duplicateRows.length > 0 && (
                <span className="text-xs font-bold bg-sky-100 text-sky-800 px-3 py-1 rounded-lg">
                  {duplicateRows.length} duplicata(s) para revisar
                </span>
              )}
            </div>
          </div>

          {duplicateRows.length > 0 && (
            <section className="space-y-3 rounded-xl border border-sky-200 bg-sky-50/60 p-4 dark:border-sky-900 dark:bg-sky-950/20">
              <div>
                <h4 className="text-sm font-bold text-sky-900 dark:text-sky-200">OS duplicadas encontradas</h4>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                  Revise os valores antes de integrar. Conflitos mantêm a versão original disponível; RGs preenchidos e diferentes bloqueiam a integração.
                </p>
              </div>
              {duplicateRows.map(({ incomingOrder, candidates }) => {
                const decision = duplicateDecisions[incomingOrder.id];
                const selectedTargetId = decision?.action === 'integrate' ? decision.targetId : '';
                const selectedTarget = candidates.find((candidate) => candidate.id === selectedTargetId);
                const conflicts = selectedTarget
                  ? getOrderMergeConflicts(selectedTarget, incomingOrder)
                  : [];
                return (
                  <div key={incomingOrder.id} className="space-y-2 rounded-lg border border-sky-200 bg-white p-3 dark:border-sky-900 dark:bg-slate-900">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <strong>Planilha: OS {incomingOrder.osOrcamento || '-'} · RG {incomingOrder.rg || 'não informado'}</strong>
                      <span className={decision?.action === 'integrate' ? 'font-semibold text-emerald-700 dark:text-emerald-300' : decision?.action === 'skip' ? 'font-semibold text-slate-500' : 'font-semibold text-amber-700 dark:text-amber-300'}>
                        {decision?.action === 'integrate' ? 'Será integrada' : decision?.action === 'skip' ? 'Marcada para ignorar' : 'Decisão necessária'}
                      </span>
                    </div>
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-semibold text-slate-500">OS já cadastrada para integrar</span>
                      <select
                        value={selectedTargetId}
                        onChange={(event) => {
                          const targetId = event.target.value;
                          setDuplicateDecisions((previous) => {
                            const next = { ...previous };
                            if (targetId) next[incomingOrder.id] = { action: 'integrate', targetId };
                            else delete next[incomingOrder.id];
                            return next;
                          });
                        }}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                      >
                        <option value="">Escolher destino ou marcar para ignorar</option>
                        {candidates.map((candidate) => {
                          const rgMismatch = orderRgsConflict(candidate, incomingOrder);
                          return (
                            <option key={candidate.id} value={candidate.id} disabled={rgMismatch}>
                              OS {candidate.osOrcamento || '-'} · RG {candidate.rg || 'não informado'} · {candidate.cdd || '-'}
                              {rgMismatch ? ' (RG divergente — bloqueada)' : ''}
                            </option>
                          );
                        })}
                      </select>
                    </label>
                    {selectedTarget && (
                      <div className="space-y-1 rounded-lg bg-slate-50 p-2 text-[11px] dark:bg-slate-800/70">
                        {conflicts.length > 0 ? (
                          conflicts.map((conflict) => (
                            <p key={conflict.field}>
                              <strong>{conflict.label}:</strong> atual “{conflict.existingValue}” · planilha “{conflict.incomingValue}”
                            </p>
                          ))
                        ) : (
                          <p>Sem conflitos entre valores preenchidos; os campos vazios serão complementados.</p>
                        )}
                        <p className="pt-1 text-slate-500">
                          Origem preservada com {incomingOrder.historico?.length || 0} entradas de histórico e {incomingOrder.anexos?.length || 0} anexos.
                        </p>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setDuplicateDecisions((previous) => ({
                          ...previous,
                          [incomingOrder.id]: { action: 'skip' },
                        }))
                      }
                      className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      Ignorar esta duplicata
                    </button>
                  </div>
                );
              })}
            </section>
          )}

          <div className="flex items-center justify-end space-x-3 pt-4 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl text-sm font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleProcessImport}
              disabled={!canProcessImport}
              style={{ backgroundColor: 'var(--tec-button-bg)' }}
              className="px-6 py-2.5 hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl text-sm font-bold shadow-md transition flex items-center space-x-1.5"
            >
              <Upload className="w-4 h-4" />
              <span>Importar {parsedOrders.length} · Integrar {duplicateRows.filter(({ incomingOrder }) => duplicateDecisions[incomingOrder.id]?.action === 'integrate').length}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
