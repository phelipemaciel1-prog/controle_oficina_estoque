import React, { useEffect, useState } from 'react';
import { CheckSquare, Printer, Square, X } from 'lucide-react';

export interface PrintSheetSections {
  fichaTecnica: boolean;
  marcacao: boolean;
  fiscal: boolean;
  observacoes: boolean;
  oficina: boolean;
  historico: boolean;
}

const STORAGE_KEY = 'tec_print_sheet_sections_v1';

export const DEFAULT_PRINT_SECTIONS: PrintSheetSections = {
  fichaTecnica: true,
  marcacao: true,
  fiscal: true,
  observacoes: true,
  oficina: true,
  historico: false,
};

export function loadSavedPrintSections(): PrintSheetSections {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PRINT_SECTIONS };
    const parsed = JSON.parse(raw) as Partial<PrintSheetSections>;
    return {
      fichaTecnica: parsed.fichaTecnica ?? true,
      marcacao: parsed.marcacao ?? true,
      fiscal: parsed.fiscal ?? true,
      observacoes: parsed.observacoes ?? true,
      oficina: parsed.oficina ?? true,
      historico: parsed.historico ?? false,
    };
  } catch {
    return { ...DEFAULT_PRINT_SECTIONS };
  }
}

interface PrintOptionsModalProps {
  open: boolean;
  rg: string;
  onClose: () => void;
  onConfirm: (sections: PrintSheetSections) => void;
}

const SECTION_ITEMS: Array<{
  key: keyof PrintSheetSections;
  label: string;
  desc: string;
}> = [
  {
    key: 'fichaTecnica',
    label: 'Ficha Técnica',
    desc: 'Dados principais do equipamento (RG, CDD, marca, modelo, etiqueta, status, condição).',
  },
  {
    key: 'marcacao',
    label: 'Marcação / Observação Operacional',
    desc: 'Tag de marcação atual e comentário destacado no estoque.',
  },
  {
    key: 'fiscal',
    label: 'Controle Fiscal',
    desc: 'Registros de NF de Retorno e NF de Armazenagem vinculados.',
  },
  {
    key: 'observacoes',
    label: 'Observações Técnicas',
    desc: 'Notas e ocorrências registradas pelos operadores e técnicos.',
  },
  {
    key: 'oficina',
    label: 'Oficina (OS)',
    desc: 'Ordens de Serviço, parecer técnico e peças da Oficina vinculadas ao RG.',
  },
  {
    key: 'historico',
    label: 'Histórico de Movimentação',
    desc: 'Linha do tempo detalhada de alterações e eventos (desmarcado por padrão).',
  },
];

export const PrintOptionsModal: React.FC<PrintOptionsModalProps> = ({
  open,
  rg,
  onClose,
  onConfirm,
}) => {
  const [sections, setSections] = useState<PrintSheetSections>(() => loadSavedPrintSections());

  useEffect(() => {
    if (open) {
      setSections(loadSavedPrintSections());
    }
  }, [open]);

  if (!open) return null;

  const toggle = (key: keyof PrintSheetSections) => {
    setSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleConfirm = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sections));
    } catch {
      // ignore storage errors
    }
    onConfirm(sections);
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div
          style={{ backgroundColor: 'var(--tec-primary)' }}
          className="px-5 py-3.5 text-white flex items-center justify-between"
        >
          <div className="flex items-center gap-2">
            <Printer className="w-4 h-4" />
            <div>
              <h3 className="text-sm font-bold">Opções de Impressão (PDF)</h3>
              <p className="text-[11px] text-white/80 font-mono">RG {rg}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-white/15 text-white/90"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-600 dark:text-slate-300 font-medium">
              Escolha quais seções incluir na ficha PDF:
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() =>
                  setSections({
                    fichaTecnica: true,
                    marcacao: true,
                    fiscal: true,
                    observacoes: true,
                    oficina: true,
                    historico: true,
                  })
                }
                className="text-blue-600 dark:text-blue-400 hover:underline font-semibold"
              >
                Todas
              </button>
              <button
                type="button"
                onClick={() => setSections({ ...DEFAULT_PRINT_SECTIONS })}
                className="text-slate-500 dark:text-slate-400 hover:underline font-semibold"
              >
                Padrão
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            {SECTION_ITEMS.map((item) => {
              const checked = sections[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => toggle(item.key)}
                  className={`w-full text-left flex items-start gap-2.5 p-2.5 rounded-xl border transition-colors ${
                    checked
                      ? 'border-blue-500/60 bg-blue-50/60 dark:bg-blue-950/30'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 opacity-80'
                  }`}
                >
                  {checked ? (
                    <CheckSquare className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {item.label}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                      {item.desc}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            style={{ backgroundColor: 'var(--tec-button-bg)' }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg shadow"
          >
            <Printer className="w-3.5 h-3.5" />
            Gerar PDF Agora
          </button>
        </div>
      </div>
    </div>
  );
};
