import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  ClipboardCheck,
  ClipboardList,
  FileClock,
  FileSpreadsheet,
  FileText,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Recycle,
  ScanBarcode,
  Search,
  Settings,
  Sun,
  Wifi,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import { AlertsDrawer } from './components/AlertsDrawer';
import { AuditLogModal } from './components/AuditLogModal';
import { EquipmentDetailModal } from './components/EquipmentDetailModal';
import { FieldAuditView } from './components/FieldAuditView';
import { ExitsView } from './components/ExitsView';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { ImportView } from './components/ImportView';
import { InventoryView } from './components/InventoryView';
import { LoginView } from './components/LoginView';
import { OficinaView } from './oficina/OficinaView';
import { ReportsView } from './components/ReportsView';
import { ScannerOcrView } from './components/ScannerOcrView';
import { ScrapFiscalView } from './components/ScrapFiscalView';
import { SettingsBackupView } from './components/SettingsBackupView';
import { StockDashboard } from './components/StockDashboard';
import { apiFetch, getAuthToken, setAuthToken, useLiveSync } from './lib/api';
import type {
  AuthUser,
  CatalogItem,
  CompanySettings,
  OperationalAlerts,
  StockColumnsAdminConfig,
  ThemeSettings,
} from './types';

type NavTab =
  | 'estoque'
  | 'oficina'
  | 'auditoria'
  | 'importar'
  | 'scanner'
  | 'inventario'
  | 'sucatas'
  | 'saidas'
  | 'relatorios'
  | 'configuracoes';

const DEFAULT_COMPANY: CompanySettings = {
  name: 'ESTOQUE TEC. MOVIMENTAÇÃO',
  cnpj: '',
  address: '',
  phone: '',
  logoDataUrl: '',
};

const DEFAULT_THEME: ThemeSettings = {
  mode: 'light',
  primary: '#1E40AF',
  secondary: '#0F766E',
  background: '#F4F5F7',
  surface: '#FFFFFF',
  menuBg: '#FFFFFF',
  buttonBg: '#1E40AF',
};

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('estoque');
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);

  const [company, setCompany] = useState<CompanySettings>(DEFAULT_COMPANY);
  const [theme, setTheme] = useState<ThemeSettings>(DEFAULT_THEME);
  const [stockColumnsConfig, setStockColumnsConfig] = useState<StockColumnsAdminConfig>({});
  const [catalogs, setCatalogs] = useState<CatalogItem[]>([]);
  const [syncTrigger, setSyncTrigger] = useState(0);

  // Modal equipment sheet & topbar drawers
  const [openRg, setOpenRg] = useState<string | null>(null);
  const [openRgTab, setOpenRgTab] = useState<
    'dados' | 'observacoes' | 'anexos' | 'fiscal' | 'oficina' | 'historico'
  >('dados');
  const [focusedOficinaRg, setFocusedOficinaRg] = useState<string | null>(null);
  const [preselectedExportRgs, setPreselectedExportRgs] = useState<string[]>([]);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [alertsDrawerOpen, setAlertsDrawerOpen] = useState(false);
  const [auditModalOpen, setAuditModalOpen] = useState(false);
  const [alerts, setAlerts] = useState<OperationalAlerts | null>(null);
  const [alertsLoading, setAlertsLoading] = useState(false);

  // Apply theme CSS variables and dark mode class
  useEffect(() => {
    const root = document.documentElement;
    if (theme.mode === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.style.setProperty('--tec-primary', theme.primary || '#1E40AF');
    root.style.setProperty('--tec-secondary', theme.secondary || '#0F766E');
    root.style.setProperty('--tec-button-bg', theme.buttonBg || theme.primary || '#1E40AF');
    if (theme.mode === 'light') {
      root.style.setProperty('--tec-bg', theme.background || '#F4F5F7');
      root.style.setProperty('--tec-surface', theme.surface || '#FFFFFF');
      root.style.setProperty('--tec-menu-bg', theme.menuBg || '#FFFFFF');
    } else {
      root.style.setProperty('--tec-bg', '#0F172A');
      root.style.setProperty('--tec-surface', '#1E293B');
      root.style.setProperty('--tec-menu-bg', '#111827');
    }
  }, [theme]);

  const loadBootstrap = useCallback(async () => {
    try {
      const boot = await apiFetch<{ company?: CompanySettings; theme?: ThemeSettings }>('/api/settings/bootstrap');
      if (boot.company) setCompany({ ...DEFAULT_COMPANY, ...boot.company });
      if (boot.theme) setTheme({ ...DEFAULT_THEME, ...boot.theme });
    } catch {
      // ignore
    }
  }, []);

  const loadAuthenticatedContext = useCallback(async (overrideUserId?: number, overrideRole?: string) => {
    try {
      const [catRes, setRes, userThemeRes] = await Promise.all([
        apiFetch<{ catalogs: CatalogItem[] }>('/api/catalogs'),
        apiFetch<{
          settings: {
            company?: CompanySettings;
            theme?: ThemeSettings;
            stock_columns_config?: StockColumnsAdminConfig;
          };
        }>('/api/settings'),
        apiFetch<{ theme: Partial<ThemeSettings> | null }>('/api/preferences/theme').catch(() => ({
          theme: null,
        })),
      ]);
      setCatalogs(catRes.catalogs);
      if (setRes.settings.company) setCompany({ ...DEFAULT_COMPANY, ...setRes.settings.company });
      setStockColumnsConfig(setRes.settings.stock_columns_config || {});

      const baseTheme: ThemeSettings = setRes.settings.theme
        ? { ...DEFAULT_THEME, ...setRes.settings.theme }
        : DEFAULT_THEME;

      const uid = overrideUserId ?? user?.id;
      const role = overrideRole ?? user?.role;
      let localOverride: Partial<ThemeSettings> | null = null;
      if (uid) {
        try {
          const saved =
            localStorage.getItem(`tec_user_theme_v1_${uid}`) ||
            (role === 'TECNICO' ? localStorage.getItem('tec_tecnico_theme_v1') : null);
          if (saved) localOverride = JSON.parse(saved);
        } catch {
          // ignore
        }
      }

      if (userThemeRes?.theme && Object.keys(userThemeRes.theme).length > 0) {
        const merged = { ...baseTheme, ...userThemeRes.theme };
        setTheme(merged);
        if (uid) {
          try {
            localStorage.setItem(`tec_user_theme_v1_${uid}`, JSON.stringify(merged));
          } catch {
            // ignore
          }
        }
      } else if (localOverride) {
        setTheme({ ...baseTheme, ...localOverride });
      } else {
        setTheme(baseTheme);
      }
    } catch {
      // ignore
    }
  }, [user?.id, user?.role]);

  useEffect(() => {
    loadBootstrap();
    const token = getAuthToken();
    if (!token) {
      setAuthChecked(true);
      return;
    }
    apiFetch<{ user: AuthUser }>('/api/auth/me')
      .then((res) => {
        setUser(res.user);
        if (res.user.role === 'TECNICO') {
          setActiveTab('oficina');
        } else if (res.user.role === 'AUDITOR') {
          setActiveTab('auditoria');
          return;
        }
        return loadAuthenticatedContext(res.user.id, res.user.role);
      })
      .catch(() => {
        setAuthToken(null);
        setUser(null);
      })
      .finally(() => setAuthChecked(true));
  }, [loadBootstrap, loadAuthenticatedContext]);

  const loadAlerts = useCallback(async () => {
    setAlertsLoading(true);
    try {
      const res = await apiFetch<OperationalAlerts>('/api/alerts');
      setAlerts(res);
    } catch {
      // ignore alert polling failure
    } finally {
      setAlertsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user || user.role === 'AUDITOR') return;
    loadAlerts();
    const interval = window.setInterval(loadAlerts, 60000);
    return () => window.clearInterval(interval);
  }, [user, syncTrigger, loadAlerts]);

  useEffect(() => {
    if (!user || user.role === 'AUDITOR') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setGlobalSearchOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user]);

  const { connected: wsConnected } = useLiveSync(Boolean(user && user.role !== 'AUDITOR'), () => {
    setSyncTrigger((n) => n + 1);
    loadAuthenticatedContext();
  });

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    loadBootstrap();
  };

  const persistPersonalTheme = useCallback(
    async (next: ThemeSettings, targetUserId?: number) => {
      setTheme(next);
      const uid = targetUserId ?? user?.id;
      if (uid) {
        try {
          localStorage.setItem(`tec_user_theme_v1_${uid}`, JSON.stringify(next));
        } catch {
          // ignore
        }
      }
      if (user || targetUserId) {
        try {
          await apiFetch('/api/preferences/theme', { method: 'PUT', body: JSON.stringify(next) });
        } catch {
          // ignore offline
        }
      }
    },
    [user]
  );

  const toggleQuickDarkMode = async () => {
    const next: ThemeSettings = { ...theme, mode: theme.mode === 'dark' ? 'light' : 'dark' };
    if (user?.role === 'AUDITOR') setTheme(next);
    else await persistPersonalTheme(next);
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-slate-500">
        Conectando ao servidor ESTOQUE TEC. MOVIMENTAÇÃO...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginView
        company={company}
        onSuccess={(u) => {
          setUser(u);
          if (u.role === 'TECNICO') {
            setActiveTab('oficina');
          } else if (u.role === 'AUDITOR') {
            setActiveTab('auditoria');
          }
          if (u.role !== 'AUDITOR') loadAuthenticatedContext(u.id, u.role);
        }}
      />
    );
  }

  const isAdmin = user.role === 'ADMINISTRADOR';
  const isAuditor = user.role === 'AUDITOR';
  const isTecnico = user.role === 'TECNICO';
  const isFullAccess = isAdmin || user.role === 'SUPERVISOR';
  const hasPerm = (p: AuthUser['permissions'][number]) =>
    isFullAccess || user.permissions.includes(p);

  const allNavItems: Array<{
    id: NavTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    visible: boolean;
  }> = [
    { id: 'estoque', label: 'Painel de Estoque', icon: LayoutDashboard, visible: !isTecnico && !isAuditor && hasPerm('view_stock') },
    { id: 'auditoria', label: 'Auditoria Campo', icon: ClipboardList, visible: isAuditor || hasPerm('view_audit') },
    { id: 'oficina', label: 'Oficina (OS)', icon: Wrench, visible: !isAuditor && hasPerm('view_oficina') },
    {
      id: 'importar',
      label: 'Importar Log Smart',
      icon: FileSpreadsheet,
      visible: !isAuditor && !isTecnico && (hasPerm('import_logsmart') || hasPerm('approve_import')),
    },
    { id: 'scanner', label: 'Scanner / OCR', icon: ScanBarcode, visible: !isTecnico && !isAuditor && hasPerm('run_inventory') },
    { id: 'inventario', label: 'Inventário', icon: ClipboardCheck, visible: !isTecnico && !isAuditor && hasPerm('run_inventory') },
    { id: 'sucatas', label: 'Sucatas & Fiscal', icon: Recycle, visible: !isTecnico && !isAuditor && (hasPerm('manage_scrap') || hasPerm('manage_fiscal')) },
    { id: 'saidas', label: 'Histórico de Saídas', icon: History, visible: !isTecnico && !isAuditor && hasPerm('record_exit') },
    {
      id: 'relatorios',
      label: 'Relatórios & PDF',
      icon: FileText,
      visible: !isTecnico && !isAuditor && (hasPerm('export_reports') || hasPerm('print_reports')),
    },
    {
      id: 'configuracoes',
      label: isTecnico ? 'Cores do Painel' : 'Configurações & Backup',
      icon: Settings,
      visible: !isAuditor,
    },
  ];

  const navItems = allNavItems.filter((n) => n.visible);
  const safeActiveTab = navItems.some((n) => n.id === activeTab) ? activeTab : navItems[0]?.id || 'oficina';
  const activeNavObj = navItems.find((n) => n.id === safeActiveTab) || navItems[0];

  return (
    <div className="min-h-screen flex flex-col md:flex-row text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside
        className="no-print hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 border-r border-slate-200 dark:border-slate-800 z-30"
        style={{ backgroundColor: 'var(--tec-menu-bg)' }}
      >
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-3">
          {company.logoDataUrl ? (
            <img src={company.logoDataUrl} alt="Logo" className="w-9 h-9 rounded-lg object-contain bg-white border" />
          ) : (
            <div
              className="w-9 h-9 rounded-lg flex items-center justify-center text-white font-display font-bold text-sm shrink-0"
              style={{ backgroundColor: 'var(--tec-primary)' }}
            >
              TEC
            </div>
          )}

          <div className="min-w-0">
            <div className="font-display font-bold text-xs leading-tight truncate" title="ESTOQUE TEC. MOVIMENTAÇÃO">
              ESTOQUE TEC. MOVIMENTAÇÃO
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{company.name}</div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors text-left ${
                  active
                    ? 'text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
                style={active ? { backgroundColor: 'var(--tec-primary)' } : undefined}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
          <div className="flex items-center justify-between px-2 py-1 rounded bg-slate-100 dark:bg-slate-800/60">
            <span className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
              {isAuditor ? <ClipboardList className="w-3.5 h-3.5 text-blue-600" /> : wsConnected ? (
                <Wifi className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-amber-600" />
              )}
              {isAuditor ? 'Dados de auditoria isolados' : wsConnected ? 'Sincronizado (Wi-Fi)' : 'Reconectando...'}
            </span>
            <button
              type="button"
              onClick={toggleQuickDarkMode}
              className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700"
              title="Alternar Claro / Escuro"
            >
              {theme.mode === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
          </div>
          <div className="flex items-center justify-between px-2">
            <div className="min-w-0">
              <div className="font-medium truncate">{user.full_name}</div>
              <div className="text-[10px] text-slate-500 font-mono">{user.role}</div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Sair"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="print-main flex-1 md:pl-64 flex flex-col min-h-screen pb-16 md:pb-0">
        {/* Top Bar */}
        <header className="no-print sticky top-0 z-20 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="md:hidden text-[10px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400 truncate">
              ESTOQUE TEC. MOVIMENTAÇÃO
            </div>
            <h1 className="font-display font-bold text-base sm:text-lg truncate">
              {activeNavObj?.label}
            </h1>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!isTecnico && !isAuditor && (
              <>
                <button
                  type="button"
                  onClick={() => setGlobalSearchOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300"
                  title="Busca Global (Ctrl+K)"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Busca Global</span>
                  <kbd className="hidden lg:inline px-1.5 py-0.5 text-[10px] rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono">
                    Ctrl+K
                  </kbd>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    loadAlerts();
                    setAlertsDrawerOpen(true);
                  }}
                  className="relative p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                  title="Alertas Operacionais"
                >
                  <Bell className="w-4 h-4" />
                  {(alerts?.totalAlerts ?? 0) > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {alerts!.totalAlerts > 99 ? '99+' : alerts!.totalAlerts}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setAuditModalOpen(true)}
                  className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                  title="Histórico de Alterações & Auditoria"
                >
                  <FileClock className="w-4 h-4" />
                </button>
              </>
            )}

            <div className="flex items-center gap-2 md:hidden">
              <span className="text-[11px] font-mono text-slate-500 hidden sm:inline">{user.username}</span>
              {!isAuditor && <button
                type="button"
                onClick={toggleQuickDarkMode}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700"
              >
                {theme.mode === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>}
            </div>
          </div>
        </header>

        <main className="flex-1 p-3 sm:p-5 max-w-[1600px] w-full mx-auto">
          {activeTab === 'estoque' && hasPerm('view_stock') && !isAuditor && (
            <StockDashboard
              user={user}
              company={company}
              catalogs={catalogs}
              syncTrigger={syncTrigger}
              stockColumnsConfig={stockColumnsConfig}
              onRefreshSettings={() => loadAuthenticatedContext(user.id, user.role)}
              onOpenEquipment={(rg) => {
                setOpenRgTab('dados');
                setOpenRg(rg);
              }}
              onQuickExportSelected={(rgs) => {
                setPreselectedExportRgs(rgs);
                setActiveTab('relatorios');
              }}
            />
          )}

          {activeTab === 'auditoria' && (isAuditor || hasPerm('view_audit')) && <FieldAuditView user={user} />}

          {activeTab === 'oficina' && hasPerm('view_oficina') && (
            <OficinaView
              user={user}
              company={company}
              catalogs={catalogs}
              syncTrigger={syncTrigger}
              focusedRg={focusedOficinaRg}
              onClearFocusedRg={() => setFocusedOficinaRg(null)}
              onOpenEquipmentInStock={(rg) => {
                setOpenRgTab('dados');
                setOpenRg(rg);
              }}
              onStockUpdated={() => setSyncTrigger((n) => n + 1)}
            />
          )}

          {activeTab === 'importar' && !isAuditor && (hasPerm('import_logsmart') || hasPerm('approve_import')) && <ImportView user={user} syncTrigger={syncTrigger} />}

          {activeTab === 'scanner' && !isAuditor && hasPerm('run_inventory') && (
            <ScannerOcrView
              company={company}
              syncTrigger={syncTrigger}
              onOpenEquipment={(rg) => {
                setOpenRgTab('dados');
                setOpenRg(rg);
              }}
              onOpenOficina={(rg) => {
                setFocusedOficinaRg(rg);
                setActiveTab('oficina');
              }}
            />
          )}

          {activeTab === 'inventario' && !isAuditor && hasPerm('run_inventory') && (
            <InventoryView
              user={user}
              catalogs={catalogs}
              syncTrigger={syncTrigger}
              onOpenEquipment={(rg) => {
                setOpenRgTab('dados');
                setOpenRg(rg);
              }}
            />
          )}

          {activeTab === 'sucatas' && !isAuditor && (hasPerm('manage_scrap') || hasPerm('manage_fiscal')) && (
            <ScrapFiscalView
              syncTrigger={syncTrigger}
              onOpenFiscalSheet={(rg) => {
                setOpenRgTab('fiscal');
                setOpenRg(rg);
              }}
            />
          )}

          {activeTab === 'saidas' && !isAuditor && hasPerm('record_exit') && (
            <ExitsView
              user={user}
              syncTrigger={syncTrigger}
              onOpenEquipment={(rg) => {
                setOpenRgTab('historico');
                setOpenRg(rg);
              }}
            />
          )}

          {activeTab === 'relatorios' && !isAuditor && (hasPerm('export_reports') || hasPerm('print_reports')) && (
            <ReportsView
              company={company}
              catalogs={catalogs}
              preselectedRgs={preselectedExportRgs}
              stockColumnsConfig={stockColumnsConfig}
            />
          )}

          {safeActiveTab === 'configuracoes' && (
            <SettingsBackupView
              user={user}
              company={company}
              theme={theme}
              catalogs={catalogs}
              onApplyLocalTheme={(nextTheme) => {
                void persistPersonalTheme(nextTheme);
              }}
              onRefreshAll={() => {
                loadAuthenticatedContext(user.id, user.role);
                setSyncTrigger((n) => n + 1);
              }}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className={`no-print md:hidden fixed bottom-0 inset-x-0 z-30 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 grid ${isAuditor ? 'grid-cols-2' : isTecnico ? 'grid-cols-3' : 'grid-cols-5'} h-16`}>
        {(isAuditor
          ? [{ id: 'auditoria' as NavTab, label: 'Auditoria', icon: ClipboardList, visible: true }]
          : isTecnico
          ? [
              { id: 'oficina' as NavTab, label: 'Oficina', icon: Wrench, visible: hasPerm('view_oficina') },
              { id: 'configuracoes' as NavTab, label: 'Cores', icon: Settings, visible: true },
            ]
          : [
              { id: 'estoque' as NavTab, label: 'Estoque', icon: LayoutDashboard, visible: hasPerm('view_stock') },
              { id: 'scanner' as NavTab, label: 'Scanner', icon: ScanBarcode, visible: hasPerm('run_inventory') },
              { id: 'inventario' as NavTab, label: 'Inventário', icon: ClipboardCheck, visible: hasPerm('run_inventory') },
              { id: 'importar' as NavTab, label: 'Planilha', icon: FileSpreadsheet, visible: hasPerm('import_logsmart') || hasPerm('approve_import') },
            ]
        ).filter((item) => item.visible).map((item) => {
          const Icon = item.icon;
          const active = safeActiveTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileMoreOpen(false);
              }}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span>{item.label}</span>
            </button>
          );
        })}
        {isTecnico || isAuditor ? (
          <button
            type="button"
            onClick={handleLogout}
            className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-rose-600"
          >
            <LogOut className="w-5 h-5" />
            <span>Sair</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setMobileMoreOpen((v) => !v)}
            className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-slate-500"
          >
            <Menu className="w-5 h-5" />
            <span>Mais</span>
          </button>
        )}
      </nav>

      {/* Mobile More Drawer */}
      {mobileMoreOpen && !isTecnico && !isAuditor && (
        <div className="md:hidden fixed inset-0 z-40 bg-slate-950/50 flex items-end">
          <div className="w-full bg-white dark:bg-slate-900 rounded-t-2xl p-4 space-y-2 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
              <span className="font-display font-semibold text-sm">Módulos & Sistema</span>
              <button type="button" onClick={() => setMobileMoreOpen(false)}>
                <X className="w-5 h-5" />
              </button>
            </div>
            {[
              {
                id: 'auditoria' as NavTab,
                label: 'Auditoria Campo',
                icon: ClipboardList,
                visible: hasPerm('view_audit'),
              },
              {
                id: 'oficina' as NavTab,
                label: 'Oficina (Controle de OS)',
                icon: Wrench,
                visible: hasPerm('view_oficina'),
              },
              { id: 'sucatas' as NavTab, label: 'Sucatas & Controle Fiscal', icon: Recycle, visible: hasPerm('manage_scrap') || hasPerm('manage_fiscal') },
              { id: 'saidas' as NavTab, label: 'Histórico de Saídas', icon: History, visible: hasPerm('record_exit') },
              {
                id: 'relatorios' as NavTab,
                label: 'Relatórios & PDF',
                icon: FileText,
                visible: hasPerm('export_reports') || hasPerm('print_reports'),
              },
              { id: 'configuracoes' as NavTab, label: 'Configurações, Wi-Fi & Backup', icon: Settings, visible: true },
            ]
              .filter((item) => item.visible)
              .map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMoreOpen(false);
                    }}
                    className="w-full flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Icon className="w-4 h-4 text-blue-600" />
                    {item.label}
                  </button>
                );
              })}
            <button
              type="button"
              onClick={handleLogout}
              className="w-full flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
            >
              <LogOut className="w-4 h-4" />
              Sair ({user.full_name})
            </button>
          </div>
        </div>
      )}

      {/* Global Technical Sheet Modal */}
      <EquipmentDetailModal
        rg={openRg}
        initialTab={openRgTab}
        user={user}
        company={company}
        catalogs={catalogs}
        syncTrigger={syncTrigger}
        onClose={() => setOpenRg(null)}
        onUpdated={() => setSyncTrigger((n) => n + 1)}
        onOpenInOficina={(targetRg) => {
          setOpenRg(null);
          setFocusedOficinaRg(targetRg);
          setActiveTab('oficina');
        }}
      />

      <GlobalSearchModal
        isOpen={globalSearchOpen}
        onClose={() => setGlobalSearchOpen(false)}
        onOpenEquipment={(rg) => {
          setOpenRgTab('dados');
          setOpenRg(rg);
        }}
        onOpenOficina={(rg) => {
          setFocusedOficinaRg(rg);
          setActiveTab('oficina');
        }}
      />

      <AlertsDrawer
        isOpen={alertsDrawerOpen}
        onClose={() => setAlertsDrawerOpen(false)}
        alerts={alerts}
        loading={alertsLoading}
        onRefresh={loadAlerts}
        onOpenEquipment={(rg) => {
          setOpenRgTab('dados');
          setOpenRg(rg);
        }}
        onOpenOficina={(rg) => {
          setFocusedOficinaRg(rg);
          setActiveTab('oficina');
        }}
        onNavigate={(tab) => setActiveTab(tab)}
      />

      <AuditLogModal
        isOpen={auditModalOpen}
        onClose={() => setAuditModalOpen(false)}
        onOpenEquipment={(rg) => {
          setOpenRgTab('dados');
          setOpenRg(rg);
        }}
      />
    </div>
  );
}
