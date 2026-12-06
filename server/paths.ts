import fs from 'node:fs';
import path from 'node:path';

export interface TecPaths {
  root: string;
  servidor: string;
  banco_de_dados: string;
  planilhas: string;
  planilhas_importadas: string;
  planilhas_historico: string;
  inventarios: string;
  documentos: string;
  fotografias: string;
  relatorios: string;
  backups: string;
  configuracoes: string;
  logs: string;
  oficina_anexos: string;
  certs: string;
  updates: string;
}

function getDefaultRoot(): string {
  if (process.env.TEC_DATA_DIR && process.env.TEC_DATA_DIR.trim()) {
    return path.resolve(process.env.TEC_DATA_DIR.trim());
  }
  const localTec = path.resolve(process.cwd(), 'TEC');
  if (process.platform === 'win32') {
    const winDefault = 'C:\\TEC_Dados';
    const localDb = path.join(localTec, 'banco_de_dados', 'tec_estoque.db');
    if (fs.existsSync(winDefault) || !fs.existsSync(localDb)) {
      return path.resolve(winDefault);
    }
  }
  return localTec;
}

function loadConfiguredRoot(): string {
  const overrideMarker = path.resolve(process.cwd(), 'tec_paths.json');
  if (fs.existsSync(overrideMarker)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(overrideMarker, 'utf8'));
      if (parsed && typeof parsed.root === 'string' && parsed.root.trim()) {
        return path.resolve(parsed.root.trim());
      }
    } catch {
      // Fallback to default root if marker is invalid
    }
  }
  return getDefaultRoot();
}

export function getTecPaths(customRoot?: string): TecPaths {
  const root = customRoot ? path.resolve(customRoot) : loadConfiguredRoot();
  return {
    root,
    servidor: path.join(root, 'servidor'),
    banco_de_dados: path.join(root, 'banco_de_dados'),
    planilhas: path.join(root, 'planilhas'),
    planilhas_importadas: path.join(root, 'planilhas', 'importadas'),
    planilhas_historico: path.join(root, 'planilhas', 'historico'),
    inventarios: path.join(root, 'inventarios'),
    documentos: path.join(root, 'documentos'),
    fotografias: path.join(root, 'fotografias'),
    relatorios: path.join(root, 'relatorios'),
    backups: path.join(root, 'backups'),
    configuracoes: path.join(root, 'configuracoes'),
    logs: path.join(root, 'logs'),
    oficina_anexos: path.join(root, 'oficina_anexos'),
    certs: path.join(root, 'certs'),
    updates: path.join(root, 'updates'),
  };
}

export function ensureTecDirectories(customRoot?: string): TecPaths {
  const paths = getTecPaths(customRoot);
  for (const dir of Object.values(paths)) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
  return paths;
}

export function resolveSafeSubpath(baseDir: string, relativePath: string): string {
  const cleanRel = relativePath.replace(/^([/\\])+/, '');
  const resolved = path.resolve(baseDir, cleanRel);
  const resolvedBase = path.resolve(baseDir);
  if (!resolved.startsWith(resolvedBase + path.sep) && resolved !== resolvedBase) {
    throw new Error('Caminho de arquivo inválido.');
  }
  return resolved;
}

export function writeSystemLog(level: 'INFO' | 'WARN' | 'ERROR', message: string, context?: unknown): void {
  try {
    const paths = ensureTecDirectories();
    const today = new Date().toISOString().slice(0, 10);
    const logFile = path.join(paths.logs, `tec-${today}.log`);
    const line = `[${new Date().toISOString()}] [${level}] ${message}${context ? ' ' + JSON.stringify(context) : ''}\n`;
    fs.appendFileSync(logFile, line, 'utf8');
  } catch {
    // Ignore logging errors to avoid interrupting core flows
  }
}
