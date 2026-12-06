import React, { useState, useEffect } from 'react';
import {
  AppConfig,
  DEFAULT_CONFIG,
  DEFAULT_THEME_COLORS,
  DEFAULT_SITUATION_COLORS,
  DEFAULT_FEATURE_TOGGLES,
  DEFAULT_TECHNICIANS,
  DEFAULT_REFRIGERATION_CHECKLIST,
  DEFAULT_QR_LABEL_TYPES,
  DEFAULT_OFICINA_COLUMNS,
  FeatureTogglesConfig,
  SituationColorsConfig,
} from '../types';
import { mergeOficinaColumns } from '../utils/storageMigration';
import {
  X,
  Settings,
  Plus,
  Trash2,
  Check,
  RotateCcw,
  AlertCircle,
  Edit2,
  Sliders,
  Palette,
  ImagePlus,
  ToggleRight,
  ArrowUp,
  ArrowDown,
  Eye,
  EyeOff,
} from 'lucide-react';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: AppConfig;
  onSaveConfig: (
    newConfig: AppConfig,
    renames?: { field: ListCategoryKey; from: string; to: string }[]
  ) => void;
}

export type ListCategoryKey =
  | 'pareceres'
  | 'statusList'
  | 'situacoes'
  | 'statusChecklistList'
  | 'cdds'
  | 'marcas'
  | 'modelos'
  | 'technicians'
  | 'refrigerationChecklistItems'
  | 'qrLabelTypes';

const CATEGORY_LABELS: { key: ListCategoryKey; title: string; preserveCase?: boolean }[] = [
  { key: 'pareceres', title: 'Pareceres Técnicos' },
  { key: 'statusList', title: 'Status da OS' },
  { key: 'situacoes', title: 'Situação Atual' },
  { key: 'statusChecklistList', title: 'Status Checklist' },
  { key: 'cdds', title: 'CDDs Disponíveis' },
  { key: 'marcas', title: 'Logo' },
  { key: 'modelos', title: 'Modelos Padrão' },
  { key: 'technicians', title: 'Técnicos Responsáveis' },
  { key: 'refrigerationChecklistItems', title: 'Itens Checklist Refrigeração', preserveCase: true },
  { key: 'qrLabelTypes', title: 'Tipos p/ Etiqueta QR' },
];

const SITUATION_COLOR_LABELS: { key: keyof SituationColorsConfig; label: string }[] = [
  { key: 'aberto', label: 'Em Aberto / Fila' },
  { key: 'retorno', label: 'Ag. Retorno / Aprovação' },
  { key: 'pecas', label: 'Aguardando Peças' },
  { key: 'andamento', label: 'Em Andamento / Execução' },
  { key: 'reprocesso', label: 'Em Reprocesso' },
  { key: 'concluido', label: 'Concluído / Encerrado' },
  { key: 'sucata', label: 'Sucata / Cancelado' },
];

const THEME_PRESETS = [
  { name: 'Padrão (Azul & Âmbar)', headerBg: '#1e3a5f', accentColor: '#f59e0b', pageBg: '#f1f5f9' },
  { name: 'Grafite & Esmeralda', headerBg: '#1e293b', accentColor: '#10b981', pageBg: '#f8fafc' },
  { name: 'Azul Corporativo', headerBg: '#0f2942', accentColor: '#0284c7', pageBg: '#f0f9ff' },
  { name: 'Industrial Escuro', headerBg: '#18181b', accentColor: '#ea580c', pageBg: '#f4f4f5' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  config,
  onSaveConfig,
}) => {
  const [localConfig, setLocalConfig] = useState<AppConfig>(config);
  const [newItem, setNewItem] = useState<{ type: ListCategoryKey; value: string }>({
    type: 'pareceres',
    value: '',
  });
  const [editingItem, setEditingItem] = useState<{
    key: ListCategoryKey;
    index: number;
    value: string;
    original: string;
  } | null>(null);
  const [propagateRename, setPropagateRename] = useState(true);
  const [pendingRenames, setPendingRenames] = useState<
    { field: ListCategoryKey; from: string; to: string }[]
  >([]);
  const [feedback, setFeedback] = useState<string>('');

  useEffect(() => {
    if (isOpen) {
      setLocalConfig({
        ...DEFAULT_CONFIG,
        ...config,
        cdds: [...(config.cdds || DEFAULT_CONFIG.cdds)],
        pareceres: [...(config.pareceres || DEFAULT_CONFIG.pareceres)],
        statusList: [...(config.statusList || DEFAULT_CONFIG.statusList)],
        statusChecklistList: [...(config.statusChecklistList || DEFAULT_CONFIG.statusChecklistList)],
        situacoes: [...(config.situacoes || DEFAULT_CONFIG.situacoes)],
        marcas: [...(config.marcas || DEFAULT_CONFIG.marcas)],
        modelos: [...(config.modelos || DEFAULT_CONFIG.modelos)],
        technicians: [...(config.technicians || DEFAULT_TECHNICIANS)],
        refrigerationChecklistItems: [
          ...(config.refrigerationChecklistItems || DEFAULT_REFRIGERATION_CHECKLIST),
        ],
        qrLabelTypes: [...(config.qrLabelTypes || DEFAULT_QR_LABEL_TYPES)],
        bloquearOsDuplicada: config.bloquearOsDuplicada ?? true,
        itensPorPaginaPadrao: config.itensPorPaginaPadrao || 15,
        tituloSistema: config.tituloSistema || DEFAULT_CONFIG.tituloSistema,
        subtituloSistema: config.subtituloSistema || DEFAULT_CONFIG.subtituloSistema,
        customLogo: config.customLogo || '',
        themeColors: {
          ...DEFAULT_THEME_COLORS,
          ...(config.themeColors || {}),
        },
        situationColors: {
          ...DEFAULT_SITUATION_COLORS,
          ...(config.situationColors || {}),
        },
        features: {
          ...DEFAULT_FEATURE_TOGGLES,
          ...(config.features || {}),
        },
        slaWarningDays: config.slaWarningDays ?? 5,
        slaCriticalDays: config.slaCriticalDays ?? 10,
        warrantyAlertDays: config.warrantyAlertDays ?? 90,
        backupReminderDays: config.backupReminderDays ?? 7,
        autoDeductPartsStock: config.autoDeductPartsStock ?? true,
        whatsappIncludeExtraDetails: config.whatsappIncludeExtraDetails ?? false,
        partsStock: config.partsStock || {},
        lastManualBackupAt: config.lastManualBackupAt || '',
        tableZoom: config.tableZoom ?? 100,
        technicianFilterMode: config.technicianFilterMode === 'SELECIONADOS' ? 'SELECIONADOS' : 'TODOS',
        technicianVisibleRgs: Array.isArray(config.technicianVisibleRgs) ? [...config.technicianVisibleRgs] : [],
        oficinaColumns: mergeOficinaColumns(config.oficinaColumns),
      });
      setFeedback('');
      setEditingItem(null);
      setPendingRenames([]);
      setNewItem(prev => ({ ...prev, value: '' }));
    }
  }, [isOpen, config]);

  if (!isOpen) return null;

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = ev => {
      const dataUrl = String(ev.target?.result || '');
      if (!dataUrl) return;

      // Resize raster images cleanly to keep localStorage lightweight
      if (file.type.startsWith('image/') && file.type !== 'image/svg+xml') {
        const img = new Image();
        img.onload = () => {
          const maxDim = 220;
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            setLocalConfig(prev => ({
              ...prev,
              customLogo: canvas.toDataURL('image/png'),
            }));
          } else {
            setLocalConfig(prev => ({ ...prev, customLogo: dataUrl }));
          }
        };
        img.src = dataUrl;
      } else {
        setLocalConfig(prev => ({ ...prev, customLogo: dataUrl }));
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const getListByKey = (key: ListCategoryKey): string[] => {
    return (localConfig[key] as string[] | undefined) || [];
  };

  const handleAdd = () => {
    const raw = newItem.value.trim();
    if (!raw) {
      setFeedback('Digite um nome antes de adicionar.');
      return;
    }
    const targetKey = newItem.type;
    const catMeta = CATEGORY_LABELS.find(c => c.key === targetKey);
    const val = catMeta?.preserveCase ? raw : raw.toUpperCase();
    const currentList = getListByKey(targetKey);
    if (currentList.some(item => item.toUpperCase() === val.toUpperCase())) {
      setFeedback(`"${val}" já existe nesta lista.`);
      return;
    }
    setLocalConfig({
      ...localConfig,
      [targetKey]: [...currentList, val],
    });
    setNewItem({ ...newItem, value: '' });
    setFeedback('');
  };

  const handleRemove = (type: ListCategoryKey, itemToRemove: string) => {
    const currentList = getListByKey(type);
    setLocalConfig({
      ...localConfig,
      [type]: currentList.filter(item => item !== itemToRemove),
    });
  };

  const startEdit = (key: ListCategoryKey, index: number, value: string) => {
    setEditingItem({ key, index, value, original: value });
    setFeedback('');
  };

  const confirmEdit = () => {
    if (!editingItem) return;
    const catMeta = CATEGORY_LABELS.find(c => c.key === editingItem.key);
    const raw = editingItem.value.trim();
    const trimmed = catMeta?.preserveCase ? raw : raw.toUpperCase();
    if (!trimmed) {
      setFeedback('O nome do item não pode ficar vazio.');
      return;
    }
    const list = getListByKey(editingItem.key);
    const existsOther = list.some(
      (item, idx) => idx !== editingItem.index && item.toUpperCase() === trimmed.toUpperCase()
    );
    if (existsOther) {
      setFeedback(`"${trimmed}" já existe nesta lista.`);
      return;
    }

    const updatedList = list.map((item, idx) => (idx === editingItem.index ? trimmed : item));
    setLocalConfig({ ...localConfig, [editingItem.key]: updatedList });

    if (propagateRename && editingItem.original !== trimmed) {
      setPendingRenames(prev => [
        ...prev,
        { field: editingItem.key, from: editingItem.original, to: trimmed },
      ]);
    }
    setEditingItem(null);
    setFeedback('');
  };

  const handleRestoreDefaults = () => {
    setLocalConfig({
      ...DEFAULT_CONFIG,
      cdds: [...DEFAULT_CONFIG.cdds],
      pareceres: [...DEFAULT_CONFIG.pareceres],
      statusList: [...DEFAULT_CONFIG.statusList],
      statusChecklistList: [...DEFAULT_CONFIG.statusChecklistList],
      situacoes: [...DEFAULT_CONFIG.situacoes],
      marcas: [...DEFAULT_CONFIG.marcas],
      modelos: [...DEFAULT_CONFIG.modelos],
      technicians: [...DEFAULT_TECHNICIANS],
      refrigerationChecklistItems: [...DEFAULT_REFRIGERATION_CHECKLIST],
      qrLabelTypes: [...DEFAULT_QR_LABEL_TYPES],
      customLogo: '',
      themeColors: { ...DEFAULT_THEME_COLORS },
      situationColors: { ...DEFAULT_SITUATION_COLORS },
      features: { ...DEFAULT_FEATURE_TOGGLES },
      partsStock: localConfig.partsStock || {},
      lastManualBackupAt: localConfig.lastManualBackupAt || '',
      technicianFilterMode: 'TODOS',
      technicianVisibleRgs: [],
    });
    setPendingRenames([]);
    setFeedback('Opções, cores, módulos e logo padrão restaurados. Clique em "Salvar Configurações" para confirmar.');
  };

  const handleRestoreColorsOnly = () => {
    setLocalConfig(prev => ({
      ...prev,
      themeColors: { ...DEFAULT_THEME_COLORS },
      situationColors: { ...DEFAULT_SITUATION_COLORS },
    }));
    setFeedback('Cores padrão restauradas.');
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveConfig(localConfig, pendingRenames);
    onClose();
  };

  const theme = localConfig.themeColors || DEFAULT_THEME_COLORS;
  const sitColors = localConfig.situationColors || DEFAULT_SITUATION_COLORS;
  const features: FeatureTogglesConfig = {
    ...DEFAULT_FEATURE_TOGGLES,
    ...(localConfig.features || {}),
  };

  const toggleFeature = (key: keyof FeatureTogglesConfig) => {
    setLocalConfig(prev => ({
      ...prev,
      features: {
        ...DEFAULT_FEATURE_TOGGLES,
        ...(prev.features || {}),
        [key]: !features[key],
      },
    }));
  };

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-6xl max-h-[94vh] flex flex-col overflow-hidden border border-transparent dark:border-slate-800">
        {/* Header */}
        <div
          style={{ backgroundColor: theme.headerBg }}
          className="text-white px-5 sm:px-6 py-4 flex items-center justify-between"
        >
          <div className="flex items-center space-x-3">
            <div
              style={{ backgroundColor: theme.accentColor }}
              className="w-10 h-10 rounded-xl flex items-center justify-center text-white shadow shrink-0"
            >
              <Settings className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold">Configurações Avançadas do Sistema</h3>
              <p className="text-xs text-amber-200">
                Logo, Cores Padrão, Edição de Opções e Preferências Gerais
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

        {/* Body */}
        <form onSubmit={handleSave} className="p-4 sm:p-6 overflow-y-auto space-y-6 flex-1 text-slate-700 dark:text-slate-200">
          {/* Logo & General Preferences */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Logo Card */}
            <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 space-y-3">
              <div className="flex items-center space-x-2 text-slate-800 dark:text-slate-100 font-bold text-xs uppercase">
                <ImagePlus className="w-4 h-4 text-amber-600" />
                <span>Logo Personalizada (Opcional)</span>
              </div>

              <div className="flex items-center space-x-3">
                <div className="w-16 h-16 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center overflow-hidden shrink-0">
                  {localConfig.customLogo ? (
                    <img
                      src={localConfig.customLogo}
                      alt="Logo"
                      className="w-full h-full object-contain p-1"
                    />
                  ) : (
                    <span className="text-[11px] font-bold text-slate-400 text-center px-1">
                      Sem Logo
                    </span>
                  )}
                </div>

                <div className="flex-1 space-y-2">
                  <label
                    style={{ backgroundColor: 'var(--tec-primary)' }}
                    className="inline-flex items-center space-x-1.5 px-3 py-2 hover:opacity-90 text-white rounded-xl text-xs font-bold cursor-pointer transition"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-amber-400" />
                    <span>{localConfig.customLogo ? 'Trocar Logo' : 'Adicionar Logo'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleLogoUpload}
                      className="hidden"
                    />
                  </label>
                  {localConfig.customLogo && (
                    <button
                      type="button"
                      onClick={() => setLocalConfig({ ...localConfig, customLogo: '' })}
                      className="block text-xs font-bold text-rose-600 hover:text-rose-800 dark:text-rose-400"
                    >
                      Remover Logo
                    </button>
                  )}
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Aparece no cabeçalho e na impressão de relatórios.
                  </p>
                </div>
              </div>
            </div>

            {/* General Preferences */}
            <div className="lg:col-span-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 space-y-3">
              <div className="flex items-center space-x-2 text-slate-800 dark:text-slate-100 font-bold text-xs uppercase">
                <Sliders className="w-4 h-4 text-amber-600" />
                <span>Preferências Gerais &amp; Cabeçalho</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-1">
                    Título do Programa
                  </label>
                  <input
                    type="text"
                    value={localConfig.tituloSistema}
                    onChange={e => setLocalConfig({ ...localConfig, tituloSistema: e.target.value })}
                    className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-1">
                    Subtítulo do Cabeçalho
                  </label>
                  <input
                    type="text"
                    value={localConfig.subtituloSistema}
                    onChange={e => setLocalConfig({ ...localConfig, subtituloSistema: e.target.value })}
                    className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-1">
                    Linhas por Página Padrão
                  </label>
                  <select
                    value={localConfig.itensPorPaginaPadrao}
                    onChange={e =>
                      setLocalConfig({ ...localConfig, itensPorPaginaPadrao: Number(e.target.value) })
                    }
                    className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-amber-500"
                  >
                    <option value={15}>15 itens por página</option>
                    <option value={50}>50 itens por página</option>
                    <option value={100}>100 itens por página</option>
                  </select>
                </div>

                <div className="flex flex-col justify-end space-y-2 pb-1">
                  <label className="flex items-center space-x-2 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={localConfig.bloquearOsDuplicada}
                      onChange={e =>
                        setLocalConfig({ ...localConfig, bloquearOsDuplicada: e.target.checked })
                      }
                      className="accent-amber-500 w-4 h-4"
                    />
                    <span>Bloquear OS duplicada</span>
                  </label>
                  <label className="flex items-center space-x-2 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={propagateRename}
                      onChange={e => setPropagateRename(e.target.checked)}
                      className="accent-indigo-600 w-4 h-4"
                    />
                    <span>Ao editar item, atualizar OS existentes</span>
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* Colors Customization */}
          <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center space-x-2 text-slate-800 dark:text-slate-100 font-bold text-xs uppercase">
                <Palette className="w-4 h-4 text-amber-600" />
                <span>Cores Padrão do Sistema &amp; Situações</span>
              </div>
              <button
                type="button"
                onClick={handleRestoreColorsOnly}
                className="text-xs font-bold text-slate-600 dark:text-slate-200 hover:text-slate-900 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-3 py-1.5 rounded-lg"
              >
                Restaurar Cores Padrão
              </button>
            </div>

            {/* Theme Presets & Pickers */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3.5 space-y-3">
                <span className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">
                  Cores do Tema Principal
                </span>
                <div className="flex flex-wrap gap-2">
                  {THEME_PRESETS.map(p => (
                    <button
                      key={p.name}
                      type="button"
                      onClick={() =>
                        setLocalConfig(prev => ({
                          ...prev,
                          themeColors: {
                            headerBg: p.headerBg,
                            accentColor: p.accentColor,
                            pageBg: p.pageBg,
                          },
                        }))
                      }
                      className="inline-flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-slate-400 text-[11px] font-bold text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800"
                    >
                      <span
                        className="w-3 h-3 rounded-full"
                        style={{ backgroundColor: p.headerBg }}
                      />
                      <span
                        className="w-3 h-3 rounded-full"
                        style={{ backgroundColor: p.accentColor }}
                      />
                      <span>{p.name}</span>
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-3 pt-1">
                  <label className="text-[11px] font-bold text-slate-600 flex flex-col gap-1">
                    <span>Cabeçalho</span>
                    <input
                      type="color"
                      value={theme.headerBg}
                      onChange={e =>
                        setLocalConfig(prev => ({
                          ...prev,
                          themeColors: { ...theme, headerBg: e.target.value },
                        }))
                      }
                      className="w-full h-9 rounded-lg border border-slate-200 cursor-pointer"
                    />
                  </label>
                  <label className="text-[11px] font-bold text-slate-600 flex flex-col gap-1">
                    <span>Destaque / Botões</span>
                    <input
                      type="color"
                      value={theme.accentColor}
                      onChange={e =>
                        setLocalConfig(prev => ({
                          ...prev,
                          themeColors: { ...theme, accentColor: e.target.value },
                        }))
                      }
                      className="w-full h-9 rounded-lg border border-slate-200 cursor-pointer"
                    />
                  </label>
                  <label className="text-[11px] font-bold text-slate-600 flex flex-col gap-1">
                    <span>Fundo da Tela</span>
                    <input
                      type="color"
                      value={theme.pageBg}
                      onChange={e =>
                        setLocalConfig(prev => ({
                          ...prev,
                          themeColors: { ...theme, pageBg: e.target.value },
                        }))
                      }
                      className="w-full h-9 rounded-lg border border-slate-200 cursor-pointer"
                    />
                  </label>
                </div>
              </div>

              {/* Situation Row Colors */}
              <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                <span className="block text-[11px] font-bold text-slate-500 uppercase">
                  Cores das Linhas por Situação (Fundo / Borda / Texto)
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto pr-1">
                  {SITUATION_COLOR_LABELS.map(({ key, label }) => {
                    const pair = sitColors[key] || DEFAULT_SITUATION_COLORS[key];
                    return (
                      <div
                        key={key}
                        style={{
                          backgroundColor: pair.bg,
                          borderLeft: `4px solid ${pair.border}`,
                        }}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200"
                      >
                        <span
                          style={{ color: pair.text }}
                          className="text-[11px] font-bold truncate"
                        >
                          {label}
                        </span>
                        <div className="flex items-center space-x-1 shrink-0">
                          <input
                            type="color"
                            title="Cor de fundo da linha"
                            value={pair.bg}
                            onChange={e =>
                              setLocalConfig(prev => ({
                                ...prev,
                                situationColors: {
                                  ...sitColors,
                                  [key]: { ...pair, bg: e.target.value },
                                },
                              }))
                            }
                            className="w-6 h-6 rounded border border-slate-300 cursor-pointer"
                          />
                          <input
                            type="color"
                            title="Cor da borda lateral"
                            value={pair.border}
                            onChange={e =>
                              setLocalConfig(prev => ({
                                ...prev,
                                situationColors: {
                                  ...sitColors,
                                  [key]: { ...pair, border: e.target.value },
                                },
                              }))
                            }
                            className="w-6 h-6 rounded border border-slate-300 cursor-pointer"
                          />
                          <input
                            type="color"
                            title="Cor do texto da etiqueta"
                            value={pair.text}
                            onChange={e =>
                              setLocalConfig(prev => ({
                                ...prev,
                                situationColors: {
                                  ...sitColors,
                                  [key]: { ...pair, text: e.target.value },
                                },
                              }))
                            }
                            className="w-6 h-6 rounded border border-slate-300 cursor-pointer"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Toggleable & Editable Modules Section */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center space-x-2 text-slate-800 font-bold text-xs uppercase">
                <ToggleRight className="w-4 h-4 text-amber-600" />
                <span>Módulos &amp; Recursos do Sistema (Ativar / Desativar / Editar)</span>
              </div>
              <span className="text-[11px] font-semibold text-slate-500">
                Desative o que não usar ou ajuste os prazos e regras abaixo
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              {/* 1. Prontuário RG */}
              <div className={`p-3 rounded-xl border bg-white space-y-2 ${features.rgHistory ? 'border-indigo-200' : 'border-slate-200 opacity-70'}`}>
                <label className="flex items-center justify-between gap-2 font-bold text-slate-800 cursor-pointer">
                  <span>1. Prontuário por RG &amp; Garantia</span>
                  <input
                    type="checkbox"
                    checked={features.rgHistory}
                    onChange={() => toggleFeature('rgHistory')}
                    className="accent-indigo-600 w-4 h-4"
                  />
                </label>
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                  <span>Alerta de reincidência até (dias):</span>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    disabled={!features.rgHistory}
                    value={localConfig.warrantyAlertDays ?? 90}
                    onChange={e =>
                      setLocalConfig({
                        ...localConfig,
                        warrantyAlertDays: Math.max(1, Number(e.target.value) || 90),
                      })
                    }
                    className="w-16 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-center font-bold text-slate-800"
                  />
                </div>
              </div>

              {/* 2. SLA */}
              <div className={`p-3 rounded-xl border bg-white space-y-2 ${features.slaTracking ? 'border-amber-200' : 'border-slate-200 opacity-70'}`}>
                <label className="flex items-center justify-between gap-2 font-bold text-slate-800 cursor-pointer">
                  <span>2. SLA / Dias em Aberto</span>
                  <input
                    type="checkbox"
                    checked={features.slaTracking}
                    onChange={() => toggleFeature('slaTracking')}
                    className="accent-amber-600 w-4 h-4"
                  />
                </label>
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                  <span>Amarelo (dias):</span>
                  <input
                    type="number"
                    min={1}
                    disabled={!features.slaTracking}
                    value={localConfig.slaWarningDays ?? 5}
                    onChange={e =>
                      setLocalConfig({
                        ...localConfig,
                        slaWarningDays: Math.max(1, Number(e.target.value) || 5),
                      })
                    }
                    className="w-14 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-center font-bold text-slate-800"
                  />
                  <span>Vermelho:</span>
                  <input
                    type="number"
                    min={1}
                    disabled={!features.slaTracking}
                    value={localConfig.slaCriticalDays ?? 10}
                    onChange={e =>
                      setLocalConfig({
                        ...localConfig,
                        slaCriticalDays: Math.max(1, Number(e.target.value) || 10),
                      })
                    }
                    className="w-14 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-center font-bold text-slate-800"
                  />
                </div>
              </div>

              {/* 3. WhatsApp */}
              <div className={`p-3 rounded-xl border bg-white space-y-2 ${features.whatsappQuickShare ? 'border-emerald-200' : 'border-slate-200 opacity-70'}`}>
                <label className="flex items-center justify-between gap-2 font-bold text-slate-800 cursor-pointer">
                  <span>3. Resumo rápido p/ WhatsApp</span>
                  <input
                    type="checkbox"
                    checked={features.whatsappQuickShare}
                    onChange={() => toggleFeature('whatsappQuickShare')}
                    className="accent-emerald-600 w-4 h-4"
                  />
                </label>
                <label className="flex items-center space-x-2 text-[11px] text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!features.whatsappQuickShare}
                    checked={localConfig.whatsappIncludeExtraDetails ?? false}
                    onChange={e =>
                      setLocalConfig({
                        ...localConfig,
                        whatsappIncludeExtraDetails: e.target.checked,
                      })
                    }
                    className="accent-emerald-600 w-3.5 h-3.5"
                  />
                  <span>Incluir detalhes extras abaixo de OS Orçamento / RG / Logo / Reprocesso / Status</span>
                </label>
              </div>

              {/* 4. Técnico & Timeline */}
              <div className={`p-3 rounded-xl border bg-white space-y-1.5 ${features.technicianAndTimeline ? 'border-indigo-200' : 'border-slate-200 opacity-70'}`}>
                <label className="flex items-center justify-between gap-2 font-bold text-slate-800 cursor-pointer">
                  <span>4. Técnico &amp; Linha do Tempo</span>
                  <input
                    type="checkbox"
                    checked={features.technicianAndTimeline}
                    onChange={() => toggleFeature('technicianAndTimeline')}
                    className="accent-indigo-600 w-4 h-4"
                  />
                </label>
                <p className="text-[11px] text-slate-500">
                  Coluna de Técnico Responsável + histórico automático. Edite os técnicos na lista abaixo.
                </p>
              </div>

              {/* 5. Estoque de Peças */}
              <div className={`p-3 rounded-xl border bg-white space-y-2 ${features.partsInventory ? 'border-emerald-200' : 'border-slate-200 opacity-70'}`}>
                <label className="flex items-center justify-between gap-2 font-bold text-slate-800 cursor-pointer">
                  <span>5. Estoque no Catálogo de Peças</span>
                  <input
                    type="checkbox"
                    checked={features.partsInventory}
                    onChange={() => toggleFeature('partsInventory')}
                    className="accent-emerald-600 w-4 h-4"
                  />
                </label>
                <label className="flex items-center space-x-2 text-[11px] text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!features.partsInventory}
                    checked={localConfig.autoDeductPartsStock ?? true}
                    onChange={e =>
                      setLocalConfig({
                        ...localConfig,
                        autoDeductPartsStock: e.target.checked,
                      })
                    }
                    className="accent-emerald-600 w-3.5 h-3.5"
                  />
                  <span>Dar baixa automática ao adicionar peça na OS</span>
                </label>
              </div>

              {/* 6. Checklist Refrigeração & QR */}
              <div className={`p-3 rounded-xl border bg-white space-y-1.5 ${features.refrigerationChecklistAndQr ? 'border-sky-200' : 'border-slate-200 opacity-70'}`}>
                <label className="flex items-center justify-between gap-2 font-bold text-slate-800 cursor-pointer">
                  <span>6. Checklist Refrigeração &amp; QR Code</span>
                  <input
                    type="checkbox"
                    checked={features.refrigerationChecklistAndQr}
                    onChange={() => toggleFeature('refrigerationChecklistAndQr')}
                    className="accent-sky-600 w-4 h-4"
                  />
                </label>
                <p className="text-[11px] text-slate-500">
                  Checklist técnico, temperatura final e etiqueta QR. Edite os itens na lista abaixo.
                </p>
              </div>

              {/* 7. Lembrete de Backup */}
              <div className={`p-3 rounded-xl border bg-white space-y-2 ${features.backupReminder ? 'border-amber-200' : 'border-slate-200 opacity-70'}`}>
                <label className="flex items-center justify-between gap-2 font-bold text-slate-800 cursor-pointer">
                  <span>7. Lembrete de Backup (.json)</span>
                  <input
                    type="checkbox"
                    checked={features.backupReminder}
                    onChange={() => toggleFeature('backupReminder')}
                    className="accent-amber-600 w-4 h-4"
                  />
                </label>
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                  <span>Avisar após (dias sem baixar):</span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    disabled={!features.backupReminder}
                    value={localConfig.backupReminderDays ?? 7}
                    onChange={e =>
                      setLocalConfig({
                        ...localConfig,
                        backupReminderDays: Math.max(1, Number(e.target.value) || 7),
                      })
                    }
                    className="w-16 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-center font-bold text-slate-800"
                  />
                </div>
              </div>

              {/* 8. Filtro de RGs para o Perfil Técnico */}
              <div className="p-3 rounded-xl border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 space-y-2 md:col-span-2 lg:col-span-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-800 dark:text-slate-100">
                      8. Filtro de RGs Visíveis para o Perfil Técnico
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Escolha se o usuário Técnico vê todos os equipamentos em manutenção ou apenas uma lista específica de RGs.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setLocalConfig((prev) => ({ ...prev, technicianFilterMode: 'TODOS' }))
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                        (localConfig.technicianFilterMode || 'TODOS') === 'TODOS'
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      Mostrar Todos
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setLocalConfig((prev) => ({ ...prev, technicianFilterMode: 'SELECIONADOS' }))
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                        localConfig.technicianFilterMode === 'SELECIONADOS'
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      Somente RGs Filtrados ({(localConfig.technicianVisibleRgs || []).length})
                    </button>
                  </div>
                </div>
                {localConfig.technicianFilterMode === 'SELECIONADOS' && (
                  <div className="space-y-1.5 pt-1">
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Lista de RGs liberados para o Técnico (separe por vírgula, espaço ou quebra de linha):
                    </label>
                    <textarea
                      rows={3}
                      value={(localConfig.technicianVisibleRgs || []).join(', ')}
                      onChange={(e) => {
                        const tokens = e.target.value
                          .split(/[\s,;]+/)
                          .map((t) => t.trim().toUpperCase())
                          .filter(Boolean);
                        setLocalConfig((prev) => ({
                          ...prev,
                          technicianVisibleRgs: Array.from(new Set(tokens)),
                        }));
                      }}
                      placeholder="Ex: 123456, 789012, RG-9988"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100"
                    />
                  </div>
                )}
              </div>
              {/* 9. Nomes, Ordem e Visibilidade das Colunas da Oficina */}
              <div className="p-3 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-900 space-y-2.5 md:col-span-2 lg:col-span-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-800 dark:text-slate-100">
                      9. Nomes, Ordem e Visibilidade das Colunas da Oficina
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Renomeie qualquer coluna, oculte/exiba campos e ajuste a posição de cada coluna nas tabelas da Oficina e planilhas exportadas.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setLocalConfig((prev) => ({
                        ...prev,
                        oficinaColumns: DEFAULT_OFICINA_COLUMNS.map((c) => ({ ...c })),
                      }))
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Restaurar Colunas Padrão
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-64 overflow-y-auto pr-1">
                  {(localConfig.oficinaColumns || DEFAULT_OFICINA_COLUMNS).map((col, idx, arr) => (
                    <div
                      key={col.key}
                      className="flex items-center gap-1.5 p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const next = [...arr];
                          next[idx] = { ...col, visible: !col.visible };
                          setLocalConfig((prev) => ({ ...prev, oficinaColumns: next }));
                        }}
                        className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 shrink-0"
                        title={col.visible ? 'Coluna visível' : 'Coluna oculta'}
                      >
                        {col.visible ? (
                          <Eye className="w-3.5 h-3.5 text-blue-600" />
                        ) : (
                          <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                        )}
                      </button>
                      <input
                        type="text"
                        value={col.label}
                        onChange={(e) => {
                          const next = [...arr];
                          next[idx] = { ...col, label: e.target.value };
                          setLocalConfig((prev) => ({ ...prev, oficinaColumns: next }));
                        }}
                        className="flex-1 min-w-0 px-2 py-1 text-xs font-semibold rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
                        title={`Chave: ${col.key}`}
                      />
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => {
                          if (idx === 0) return;
                          const next = [...arr];
                          const [moved] = next.splice(idx, 1);
                          next.splice(idx - 1, 0, moved);
                          setLocalConfig((prev) => ({ ...prev, oficinaColumns: next }));
                        }}
                        className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 shrink-0"
                        title="Mover para antes"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === arr.length - 1}
                        onClick={() => {
                          if (idx === arr.length - 1) return;
                          const next = [...arr];
                          const [moved] = next.splice(idx, 1);
                          next.splice(idx + 1, 0, moved);
                          setLocalConfig((prev) => ({ ...prev, oficinaColumns: next }));
                        }}
                        className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 shrink-0"
                        title="Mover para depois"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Add Item Bar */}
          <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
              <select
                value={newItem.type}
                onChange={e => {
                  setNewItem({ ...newItem, type: e.target.value as ListCategoryKey });
                  setFeedback('');
                }}
                className="bg-white border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-800 focus:outline-none focus:border-amber-500"
              >
                {CATEGORY_LABELS.map(cat => (
                  <option key={cat.key} value={cat.key}>
                    {cat.title}
                  </option>
                ))}
              </select>

              <input
                type="text"
                placeholder="Digite o novo item para adicionar..."
                value={newItem.value}
                onChange={e => {
                  setNewItem({ ...newItem, value: e.target.value });
                  if (feedback) setFeedback('');
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAdd();
                  }
                }}
                className="flex-1 bg-white border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-800 focus:outline-none focus:border-amber-500"
              />

              <button
                type="button"
                onClick={handleAdd}
                style={{ backgroundColor: theme.accentColor }}
                className="text-white px-4 py-2.5 rounded-xl font-bold text-sm flex items-center justify-center space-x-1.5 shadow transition shrink-0 hover:opacity-90"
              >
                <Plus className="w-4 h-4" />
                <span>Adicionar</span>
              </button>
            </div>

            {feedback && (
              <div className="flex items-center space-x-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
                <span>{feedback}</span>
              </div>
            )}
          </div>

          {/* Config Lists */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {CATEGORY_LABELS.map(({ key, title }) => {
              const itemsList = getListByKey(key);
              return (
              <div key={key} className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-sm flex flex-col">
                <div className="flex items-center justify-between mb-2.5">
                  <h4 className="text-xs font-bold text-slate-600 uppercase">{title}</h4>
                  <span className="text-[11px] font-bold bg-slate-100 text-slate-600 px-2 py-0.5 rounded-md">
                    {itemsList.length}
                  </span>
                </div>
                <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                  {itemsList.map((item, idx) => {
                    const isEditingThis =
                      editingItem && editingItem.key === key && editingItem.index === idx;

                    return (
                      <div
                        key={`${key}-${idx}`}
                        className="flex items-center justify-between bg-slate-50 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-800 gap-1.5"
                      >
                        {isEditingThis ? (
                          <div className="flex items-center gap-1 flex-1 min-w-0">
                            <input
                              type="text"
                              autoFocus
                              value={editingItem.value}
                              onChange={e =>
                                setEditingItem({ ...editingItem, value: e.target.value })
                              }
                              onKeyDown={e => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  confirmEdit();
                                } else if (e.key === 'Escape') {
                                  setEditingItem(null);
                                }
                              }}
                              className="flex-1 min-w-0 bg-white border border-amber-400 rounded px-2 py-0.5 text-xs font-bold text-slate-900 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={confirmEdit}
                              className="p-1 bg-emerald-600 text-white rounded hover:bg-emerald-700 shrink-0"
                              title="Confirmar edição"
                            >
                              <Check className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingItem(null)}
                              className="p-1 bg-slate-200 text-slate-700 rounded hover:bg-slate-300 shrink-0"
                              title="Cancelar"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <span className="truncate flex-1" title={item}>
                              {item}
                            </span>
                            <div className="flex items-center space-x-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => startEdit(key, idx, item)}
                                className="text-slate-400 hover:text-amber-600 transition p-0.5"
                                title="Editar item"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemove(key, item)}
                                className="text-slate-400 hover:text-rose-600 transition p-0.5"
                                title="Remover item"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
              );
            })}
          </div>

          {/* Footer Save */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={handleRestoreDefaults}
              className="px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold text-slate-600 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition flex items-center justify-center space-x-1.5"
            >
              <RotateCcw className="w-4 h-4 text-slate-500" />
              <span>Restaurar Tudo Padrão</span>
            </button>

            <div className="flex items-center justify-end space-x-3">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl text-sm font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                Cancelar
              </button>
              <button
                type="submit"
                style={{ backgroundColor: theme.accentColor }}
                className="px-6 py-2.5 text-white rounded-xl text-sm font-bold shadow-md transition transform active:scale-95 flex items-center space-x-1.5 hover:opacity-90"
              >
                <Check className="w-4 h-4" />
                <span>Salvar Configurações</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
