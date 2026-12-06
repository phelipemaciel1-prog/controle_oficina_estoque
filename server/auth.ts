import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export type UserRole = 'ADMINISTRADOR' | 'SUPERVISOR' | 'OPERADOR' | 'TECNICO' | 'CONSULTA' | 'AUDITOR';

export type PermissionKey =
  | 'view_stock'
  | 'create_stock'
  | 'edit_stock'
  | 'batch_edit'
  | 'delete_stock'
  | 'import_logsmart'
  | 'approve_import'
  | 'manage_attachments'
  | 'manage_fiscal'
  | 'manage_scrap'
  | 'run_inventory'
  | 'approve_inventory'
  | 'record_exit'
  | 'export_reports'
  | 'print_reports'
  | 'view_oficina'
  | 'view_audit'
  | 'create_os'
  | 'edit_os'
  | 'conclude_os'
  | 'reopen_os'
  | 'delete_os'
  | 'manage_parts'
  | 'manage_backups'
  | 'manage_settings'
  | 'manage_users'
  | 'reset_user_passwords'
  | 'system_update';

export const ALL_PERMISSIONS: PermissionKey[] = [
  'view_stock',
  'create_stock',
  'edit_stock',
  'batch_edit',
  'delete_stock',
  'import_logsmart',
  'approve_import',
  'manage_attachments',
  'manage_fiscal',
  'manage_scrap',
  'run_inventory',
  'approve_inventory',
  'record_exit',
  'export_reports',
  'print_reports',
  'view_oficina',
  'view_audit',
  'create_os',
  'edit_os',
  'conclude_os',
  'reopen_os',
  'delete_os',
  'manage_parts',
  'manage_backups',
  'manage_settings',
  'manage_users',
  'reset_user_passwords',
  'system_update',
];

export const ROLE_DEFAULT_PERMISSIONS: Record<UserRole, PermissionKey[]> = {
  ADMINISTRADOR: [...ALL_PERMISSIONS],
  SUPERVISOR: [
    'view_stock',
    'create_stock',
    'edit_stock',
    'batch_edit',
    'delete_stock',
    'import_logsmart',
    'approve_import',
    'manage_attachments',
    'manage_fiscal',
    'manage_scrap',
    'run_inventory',
    'approve_inventory',
    'record_exit',
    'export_reports',
    'print_reports',
    'view_oficina',
    'view_audit',
    'create_os',
    'edit_os',
    'conclude_os',
    'reopen_os',
    'delete_os',
    'manage_parts',
    'manage_backups',
    'reset_user_passwords',
  ],
  OPERADOR: [
    'view_stock',
    'create_stock',
    'edit_stock',
    'manage_attachments',
    'manage_fiscal',
    'manage_scrap',
    'run_inventory',
    'export_reports',
    'print_reports',
    'view_oficina',
    'create_os',
    'edit_os',
    'conclude_os',
  ],
  TECNICO: [
    'view_oficina',
    'edit_os',
    'manage_attachments',
  ],
  CONSULTA: ['view_stock', 'export_reports', 'print_reports', 'view_oficina'],
  AUDITOR: [],
};

export interface AuthUser {
  id: number;
  username: string;
  full_name: string;
  role: UserRole;
  permissions: PermissionKey[];
  is_active: boolean;
}

export function auditorMayAccessPath(pathname: string): boolean {
  return pathname === '/auth/me' || pathname === '/auth/logout' || pathname.startsWith('/audit/');
}

export function mayJoinSync(role: UserRole): boolean {
  return role !== 'AUDITOR';
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
  authToken?: string;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function resolveEffectivePermissions(role: UserRole, customJson?: string | null): PermissionKey[] {
  const base = ROLE_DEFAULT_PERMISSIONS[role] || ROLE_DEFAULT_PERMISSIONS.CONSULTA;
  if (role === 'AUDITOR') return [];
  if (!customJson) return [...base];
  try {
    const parsed = JSON.parse(customJson);
    if (Array.isArray(parsed)) {
      const resolved = parsed.filter((p): p is PermissionKey => ALL_PERMISSIONS.includes(p));
      return role === 'SUPERVISOR'
        ? [...new Set([...base, ...resolved])]
        : resolved;
    }
  } catch {
    // Fallback to role defaults
  }
  return [...base];
}

export function extractTokenFromRequest(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  if (typeof req.query.token === 'string' && req.query.token.trim()) {
    return req.query.token.trim();
  }
  return null;
}

export function requirePermission(permission: PermissionKey) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Sessão não autenticada.' });
      return;
    }
    if (req.user.role === 'ADMINISTRADOR' || req.user.permissions.includes(permission)) {
      next();
      return;
    }
    res.status(403).json({
      error: `Permissão insuficiente (${permission}) para o perfil ${req.user.role}.`,
    });
  };
}

export function requireAnyPermission(permissions: PermissionKey[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Sessão não autenticada.' });
      return;
    }
    if (
      req.user.role === 'ADMINISTRADOR' ||
      permissions.some((p) => req.user!.permissions.includes(p))
    ) {
      next();
      return;
    }
    res.status(403).json({
      error: `Permissão insuficiente para o perfil ${req.user.role}.`,
    });
  };
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    res.status(401).json({ error: 'Sessão não autenticada.' });
    return;
  }
  if (req.user.role !== 'ADMINISTRADOR') {
    res.status(403).json({ error: 'Acesso restrito exclusivamente ao Administrador.' });
    return;
  }
  next();
}
