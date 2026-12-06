import React, { useState, useMemo } from 'react';
import * as XLSX from 'xlsx';
import { AppConfig, PartStockInfo, getEffectiveFeatures } from '../types';
import {
  Search,
  Sparkles,
  Plus,
  X,
  Tag,
  Check,
  Trash2,
  AlertCircle,
  PackageCheck,
  AlertTriangle,
  Download,
  Minus,
} from 'lucide-react';

interface PartsCatalogViewProps {
  parts: string[];
  config: AppConfig;
  canManageParts?: boolean;
  onAddPart: (partName: string) => void;
  onRemovePart: (partName: string) => void;
  onUpdatePartStock: (partName: string, stock: PartStockInfo) => void;
}

export const PartsCatalogView: React.FC<PartsCatalogViewProps> = ({
  parts,
  config,
  canManageParts = true,
  onAddPart,
  onRemovePart,
  onUpdatePartStock,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [onlyLowStock, setOnlyLowStock] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [newPartName, setNewPartName] = useState('');
  const [newPartCategory, setNewPartCategory] = useState('Geral');
  const [errorMsg, setErrorMsg] = useState('');

  const features = useMemo(() => getEffectiveFeatures(config), [config]);
  const partsStock = useMemo(() => config.partsStock || {}, [config.partsStock]);

  const getStockForPart = (partName: string): PartStockInfo => {
    return partsStock[partName] || { quantity: 0, minStock: 0 };
  };

  const lowStockParts = useMemo(() => {
    if (!features.partsInventory) return [];
    return parts.filter(p => {
      const st = partsStock[p];
      if (!st) return false;
      return st.minStock > 0 && st.quantity <= st.minStock;
    });
  }, [parts, partsStock, features.partsInventory]);

  const filteredParts = useMemo(() => {
    return parts.filter(p => {
      const matchesSearch = p.toLowerCase().includes(searchTerm.toLowerCase());
      if (!matchesSearch) return false;
      if (onlyLowStock && features.partsInventory) {
        const st = partsStock[p];
        return Boolean(st && st.minStock > 0 && st.quantity <= st.minStock);
      }
      return true;
    });
  }, [parts, searchTerm, onlyLowStock, features.partsInventory, partsStock]);

  const handleCreatePart = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPartName.trim()) {
      setErrorMsg('Informe o nome da peça.');
      return;
    }
    const formatted = newPartName.trim().toUpperCase();
    if (parts.some(p => p.toUpperCase() === formatted)) {
      setErrorMsg('Esta peça já está cadastrada no catálogo!');
      return;
    }
    onAddPart(formatted);
    setNewPartName('');
    setErrorMsg('');
    setIsModalOpen(false);
  };

  const handleExportPurchaseList = () => {
    const list = lowStockParts.length > 0 ? lowStockParts : parts;
    const rows = [
      ['Peça', 'Estoque Atual', 'Estoque Mínimo', 'Sugestão de Compra'],
      ...list.map(p => {
        const st = getStockForPart(p);
        const suggested = Math.max(0, st.minStock * 2 - st.quantity);
        return [p, st.quantity, st.minStock, suggested];
      }),
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Estoque Peças');
    XLSX.writeFile(wb, `lista_compras_pecas_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="space-y-4">
      {/* Header & Actions — padrão Controle de Estoque */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center space-x-2 text-blue-700 dark:text-blue-400 font-semibold text-xs mb-1">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Catálogo Oficial de Peças ({parts.length} itens)</span>
          </div>
          <h2 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
            Catálogo de Peças {features.partsInventory ? '& Estoque' : '& Checklist'}
          </h2>
          <p className="text-slate-500 dark:text-slate-400 text-xs mt-0.5 max-w-2xl">
            {features.partsInventory
              ? 'Gerencie o catálogo oficial, controle quantidades em estoque e gere lista de reposição automaticamente.'
              : 'Gerencie o catálogo oficial de peças e cadastre novos itens personalizados para seleção nas Ordens de Serviço.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {features.partsInventory && (
            <button
              type="button"
              onClick={handleExportPurchaseList}
              className="border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 px-3 py-1.5 rounded-lg font-medium text-xs flex items-center space-x-1.5 transition"
              title="Exportar planilha com peças abaixo do mínimo / estoque"
            >
              <Download className="w-3.5 h-3.5 text-emerald-600" />
              <span>Lista de Compras</span>
            </button>
          )}
          {canManageParts && (
            <button
              onClick={() => {
                setErrorMsg('');
                setIsModalOpen(true);
              }}
              style={{ backgroundColor: 'var(--tec-button-bg)' }}
              className="text-white px-3.5 py-1.5 rounded-lg font-medium text-xs flex items-center justify-center space-x-1.5 shadow-sm hover:opacity-95 transition"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nova Peça</span>
            </button>
          )}
        </div>
      </div>

      {/* Search Bar & Stock Filters */}
      <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex items-center flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3" />
          <input
            type="text"
            placeholder="Buscar peça ou componente na lista oficial..."
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-14 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
          />
          {searchTerm && (
            <button
              onClick={() => setSearchTerm('')}
              className="absolute right-2 text-xs font-semibold text-slate-500 hover:text-slate-800 px-2 py-1 rounded bg-slate-100 dark:bg-slate-700 dark:text-slate-200"
            >
              Limpar
            </button>
          )}
        </div>

        {features.partsInventory && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setOnlyLowStock(v => !v)}
              className={`px-3 py-2 rounded-lg text-xs font-semibold border flex items-center space-x-1.5 transition ${
                onlyLowStock
                  ? 'bg-rose-600 text-white border-rose-700'
                  : lowStockParts.length > 0
                  ? 'bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-300 border-amber-200 dark:border-amber-800 hover:bg-amber-100'
                  : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Estoque Baixo ({lowStockParts.length})</span>
            </button>
          </div>
        )}
      </div>

      {/* Parts Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {filteredParts.map((part, idx) => {
          const stock = getStockForPart(part);
          const isLow = stock.minStock > 0 && stock.quantity <= stock.minStock;
          const isZero = stock.minStock > 0 && stock.quantity <= 0;

          return (
            <div
              key={`${part}-${idx}`}
              className={`bg-white dark:bg-slate-900 p-4 rounded-xl border flex flex-col justify-between gap-3 transition group ${
                features.partsInventory && isZero
                  ? 'border-rose-300 dark:border-rose-800 bg-rose-50/20'
                  : features.partsInventory && isLow
                  ? 'border-amber-300 dark:border-amber-800 bg-amber-50/20'
                  : 'border-slate-200 dark:border-slate-800 hover:border-blue-400'
              }`}
            >
              <div className="flex items-start justify-between space-x-3">
                <div className="flex items-start space-x-3 min-w-0 flex-1">
                  <div className="w-9 h-9 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-400 rounded-lg flex items-center justify-center font-bold text-xs shrink-0 mt-0.5 tabular-nums">
                    #{idx + 1}
                  </div>
                  <div className="flex-1 min-w-0">
                    <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100 uppercase tracking-tight break-words">
                      {part}
                    </h4>
                    <p className="text-xs text-slate-400 mt-1 flex items-center space-x-1">
                      <Tag className="w-3 h-3 text-slate-400" />
                      <span>Componente Oficial / Checklist</span>
                    </p>
                  </div>
                </div>
                {canManageParts && (
                  <button
                    onClick={() => onRemovePart(part)}
                    className="p-1.5 text-slate-300 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition opacity-70 group-hover:opacity-100 shrink-0"
                    title="Remover peça do catálogo"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>

              {features.partsInventory && (
                <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center space-x-1.5">
                    <span className="font-bold text-slate-500 dark:text-slate-400">Qtd:</span>
                    {canManageParts && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdatePartStock(part, {
                            ...stock,
                            quantity: Math.max(0, stock.quantity - 1),
                          })
                        }
                        className="w-6 h-6 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                    )}
                    <input
                      type="number"
                      min={0}
                      disabled={!canManageParts}
                      value={stock.quantity}
                      onChange={e =>
                        onUpdatePartStock(part, {
                          ...stock,
                          quantity: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-12 text-center bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg py-0.5 font-extrabold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500 disabled:opacity-70"
                    />
                    {canManageParts && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdatePartStock(part, {
                            ...stock,
                            quantity: stock.quantity + 1,
                          })
                        }
                        className="w-6 h-6 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    )}
                  </div>

                  <div className="flex items-center space-x-1.5">
                    <span className="font-bold text-slate-500 dark:text-slate-400">Mín:</span>
                    <input
                      type="number"
                      min={0}
                      disabled={!canManageParts}
                      value={stock.minStock}
                      onChange={e =>
                        onUpdatePartStock(part, {
                          ...stock,
                          minStock: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-12 text-center bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg py-0.5 font-bold text-slate-700 dark:text-slate-200 focus:outline-none focus:border-amber-500 disabled:opacity-70"
                    />
                    {isZero ? (
                      <span className="px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 font-extrabold text-[10px]">
                        Zerado
                      </span>
                    ) : isLow ? (
                      <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-extrabold text-[10px]">
                        Baixo
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-bold text-[10px] inline-flex items-center space-x-0.5">
                        <PackageCheck className="w-3 h-3" />
                        <span>OK</span>
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Modal Cadastrar Peça */}
      {isModalOpen && canManageParts && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 dark:border dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div style={{ backgroundColor: 'var(--tec-primary)' }} className="text-white px-6 py-4 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold">Cadastrar Nova Peça</h3>
                <p className="text-xs text-amber-300">Adicione um novo item ao catálogo do checklist</p>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-slate-300 hover:text-white p-1 rounded-lg hover:bg-white/10 transition"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            <form onSubmit={handleCreatePart} className="p-6 space-y-4">
              {errorMsg && (
                <div className="flex items-center space-x-2 text-xs font-bold text-rose-700 dark:text-rose-200 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-xl px-3 py-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">
                  Nome / Descrição da Peça
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ex: PLACA CONTROLADORA VN50..."
                  value={newPartName}
                  onChange={e => {
                    setNewPartName(e.target.value);
                    if (errorMsg) setErrorMsg('');
                  }}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">Categoria</label>
                <select
                  value={newPartCategory}
                  onChange={e => setNewPartCategory(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500"
                >
                  <option value="Geral">Componente Geral</option>
                  <option value="Refrigeração">Refrigeração &amp; Gás</option>
                  <option value="Elétrica">Elétrica &amp; Controladores</option>
                  <option value="Estética">Estética &amp; Adesivos</option>
                </select>
              </div>

              <div className="flex items-center justify-end space-x-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl text-sm font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-sm font-bold shadow-md transition transform active:scale-95 flex items-center space-x-1.5"
                >
                  <Check className="w-4 h-4" />
                  <span>Salvar Peça</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

