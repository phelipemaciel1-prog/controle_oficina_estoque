import React, { useState } from 'react';
import { ArrowDown, ArrowUp, BookmarkPlus, Eye, EyeOff, RotateCcw, Trash2, X } from 'lucide-react';
import { DEFAULT_VISIBLE_COLUMNS, MASTER_COLUMNS } from '../lib/columns';
import type { CatalogItem, ColumnPreferences } from '../types';

interface ColumnConfiguratorModalProps {
  open: boolean;
  prefs: ColumnPreferences;
  customFieldCatalogs: CatalogItem[];
  onClose: () => void;
  onSave: (next: ColumnPreferences) => Promise<void>;
}

export const ColumnConfiguratorModal: React.FC<ColumnConfiguratorModalProps> = ({
  open,
  prefs,
  customFieldCatalogs,
  onClose,
  onSave,
}) => {
  const allDefs = [
    ...MASTER_COLUMNS,
    ...customFieldCatalogs.map((c) => ({
      key: `custom:${c.name}`,
      label: `${c.name} (Personalizado)`,
      defaultVisible: false,
      sortable: false,
    })),
  ];

  const [visible, setVisible] = useState<string[]>(prefs.visibleColumns);
  const [order, setOrder] = useState<string[]>(() => {
    const existing = new Set(prefs.columnOrder);
    const merged = [...prefs.columnOrder];
    for (const def of allDefs) {
      if (!existing.has(def.key)) merged.push(def.key);
    }
    return merged.filter((k) => allDefs.some((d) => d.key === k));
  });
  const [presets, setPresets] = useState(prefs.presets || []);
  const [presetName, setPresetName] = useState('');
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const toggleColumn = (key: string) => {
    setVisible((prev) => {
      if (prev.includes(key)) {
        if (prev.length === 1) return prev;
        return prev.filter((k) => k !== key);
      }
      return [...prev, key];
    });
  };

  const moveOrder = (key: string, dir: -1 | 1) => {
    setOrder((prev) => {
      const idx = prev.indexOf(key);
      if (idx < 0) return prev;
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const handleSavePreset = () => {
    const clean = presetName.trim();
    if (!clean) return;
    const orderedVisible = order.filter((k) => visible.includes(k));
    setPresets((prev) => [
      ...prev,
      { id: String(Date.now()), name: clean, columns: orderedVisible },
    ]);
    setPresetName('');
  };

  const handleRestoreDefault = () => {
    setVisible([...DEFAULT_VISIBLE_COLUMNS]);
    const rest = allDefs.map((d) => d.key).filter((k) => !DEFAULT_VISIBLE_COLUMNS.includes(k));
    setOrder([...DEFAULT_VISIBLE_COLUMNS, ...rest]);
  };

  const handleConfirm = async () => {
    setSaving(true);
    try {
      await onSave({
        visibleColumns: order.filter((k) => visible.includes(k)),
        columnOrder: order,
        presets,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xl">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100">
              Personalizar Colunas do Painel
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Escolha quais colunas do Log Smart ficam visíveis e ajuste a ordem (também é possível arrastar os cabeçalhos na tabela).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRestoreDefault}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restaurar Padrão (8 colunas)
            </button>
            <button
              type="button"
              onClick={() => setVisible(allDefs.map((d) => d.key))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Mostrar Todas ({allDefs.length})
            </button>
            {presets.map((p) => (
              <div
                key={p.id}
                className="inline-flex items-center rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40"
              >
                <button
                  type="button"
                  onClick={() => {
                    setVisible(p.columns);
                    const rest = order.filter((k) => !p.columns.includes(k));
                    setOrder([...p.columns, ...rest]);
                  }}
                  className="px-2.5 py-1 text-xs font-medium text-blue-800 dark:text-blue-200"
                >
                  {p.name}
                </button>
                <button
                  type="button"
                  onClick={() => setPresets((prev) => prev.filter((x) => x.id !== p.id))}
                  className="px-1.5 py-1 text-blue-600 hover:text-red-600"
                  title="Excluir modelo"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="Nome para salvar esta visão (ex: Conferência Fiscal)"
              className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <button
              type="button"
              onClick={handleSavePreset}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              Salvar Modelo
            </button>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
            {order.map((key, idx) => {
              const def = allDefs.find((d) => d.key === key);
              if (!def) return null;
              const isVis = visible.includes(key);
              return (
                <div
                  key={key}
                  className="flex items-center justify-between px-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-800/60"
                >
                  <button
                    type="button"
                    onClick={() => toggleColumn(key)}
                    className="flex items-center gap-2.5 text-left flex-1 min-w-0"
                  >
                    {isVis ? (
                      <Eye className="w-4 h-4 text-blue-600 shrink-0" />
                    ) : (
                      <EyeOff className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <span className={isVis ? 'font-medium text-slate-900 dark:text-slate-100' : 'text-slate-500'}>
                      {def.label}
                    </span>
                    {DEFAULT_VISIBLE_COLUMNS.includes(key) && (
                      <span className="text-[10px] font-mono text-slate-400">padrão</span>
                    )}
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveOrder(key, -1)}
                      className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30"
                      title="Mover para cima"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === order.length - 1}
                      onClick={() => moveOrder(key, 1)}
                      className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30"
                      title="Mover para baixo"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleConfirm}
            className="px-4 py-2 text-sm font-medium text-white rounded-lg"
            style={{ backgroundColor: 'var(--tec-button-bg)' }}
          >
            {saving ? 'Salvando...' : 'Aplicar Colunas'}
          </button>
        </div>
      </div>
    </div>
  );
};
