import React, { useState } from 'react';
import { Lock, LogIn, ShieldCheck, User } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import type { AuthUser, CompanySettings } from '../types';

interface LoginViewProps {
  company: CompanySettings;
  onSuccess: (user: AuthUser) => void;
}

export const LoginView: React.FC<LoginViewProps> = ({ company, onSuccess }) => {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      setAuthToken(data.token);
      onSuccess(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha na autenticação.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-8 bg-slate-100 dark:bg-slate-950">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm p-6 sm:p-8">
        <div className="flex items-center gap-3 mb-6">
          {company.logoDataUrl ? (
            <img
              src={company.logoDataUrl}
              alt="Logo"
              className="w-11 h-11 rounded-lg object-contain border border-slate-200 dark:border-slate-700 bg-white"
            />
          ) : (
            <div
              className="w-11 h-11 rounded-lg flex items-center justify-center text-white font-display font-bold text-lg shrink-0"
              style={{ backgroundColor: 'var(--tec-primary)' }}
            >
              TEC
            </div>
          )}
          <div className="min-w-0">
            <h1 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
              ESTOQUE TEC. MOVIMENTAÇÃO
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {company.name || 'Sistema Interno de Oficina'}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Usuário
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                autoFocus
                className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                placeholder="Digite seu usuário"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Senha
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                placeholder="Digite sua senha"
              />
            </div>
          </div>

          {error && (
            <div className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-lg text-sm font-medium text-white flex items-center justify-center gap-2 transition-opacity disabled:opacity-60 cursor-pointer"
            style={{ backgroundColor: 'var(--tec-button-bg)' }}
          >
            <LogIn className="w-4 h-4" />
            {loading ? 'Autenticando...' : 'Entrar no Sistema'}
          </button>
        </form>

        <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 mb-2">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            Acessos iniciais configurados no servidor local:
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-[11px] font-mono text-slate-600 dark:text-slate-400">
            <button
              type="button"
              onClick={() => {
                setUsername('admin');
                setPassword('tec1234');
              }}
              className="text-left px-2 py-1 rounded border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              admin / tec1234
            </button>
            <button
              type="button"
              onClick={() => {
                setUsername('supervisor');
                setPassword('sup1234');
              }}
              className="text-left px-2 py-1 rounded border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              supervisor / sup1234
            </button>
            <button
              type="button"
              onClick={() => {
                setUsername('operador');
                setPassword('op1234');
              }}
              className="text-left px-2 py-1 rounded border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              operador / op1234
            </button>
            <button
              type="button"
              onClick={() => {
                setUsername('consulta');
                setPassword('con1234');
              }}
              className="text-left px-2 py-1 rounded border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              consulta / con1234
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
