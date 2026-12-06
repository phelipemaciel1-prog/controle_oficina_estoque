import fs from 'node:fs';
import path from 'node:path';
import { TextDecoder } from 'node:util';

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

function isWithinDirectory(baseDir: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(baseDir), path.resolve(candidate));
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function resolveCanonicalPath(candidate: string): string {
  let existing = path.resolve(candidate);
  const missingParts: string[] = [];
  while (!fs.existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) break;
    missingParts.unshift(path.basename(existing));
    existing = parent;
  }
  return path.resolve(fs.realpathSync(existing), ...missingParts);
}

function validateBackupDirectory(directory: string, paths: TecPaths): string {
  if (!path.isAbsolute(directory)) {
    throw new Error('Informe um caminho absoluto para a pasta de backup.');
  }
  const canonical = resolveCanonicalPath(directory);
  if (path.dirname(canonical) === canonical) {
    throw new Error('Escolha uma pasta específica, não a raiz de uma unidade.');
  }
  const isInDataRoot = isWithinDirectory(paths.root, canonical);
  const isInDefaultBackup = isWithinDirectory(paths.backups, canonical);
  const containsDataRoot = isWithinDirectory(canonical, paths.root);
  if ((isInDataRoot && !isInDefaultBackup) || containsDataRoot) {
    throw new Error('Escolha a pasta padrão de backups ou uma pasta fora de C:\\TEC_Dados para evitar incluir backups dentro dos próprios arquivos.');
  }
  return canonical;
}

export function getBackupDirectory(): string {
  const paths = ensureTecDirectories();
  const locationFile = path.join(paths.root, 'backup_location.txt');
  if (!fs.existsSync(locationFile)) return paths.backups;
  const contents = fs.readFileSync(locationFile);
  let configured: string;
  try {
    configured = new TextDecoder('utf-8', { fatal: true }).decode(contents).trim();
  } catch {
    configured = new TextDecoder('windows-1252').decode(contents).trim();
  }
  if (!configured) throw new Error('O caminho configurado para backups está vazio.');
  return validateBackupDirectory(configured, paths);
}

export function setBackupDirectory(directory: string): string {
  const paths = ensureTecDirectories();
  if (!directory.trim()) throw new Error('Informe a pasta onde os backups serão salvos.');
  const trimmed = directory.trim();
  const resolved = validateBackupDirectory(trimmed, paths);
  fs.mkdirSync(resolved, { recursive: true });
  const probe = path.join(resolved, `.tec-backup-write-test-${process.pid}-${Date.now()}`);
  try {
    fs.writeFileSync(probe, 'ok', { flag: 'wx' });
  } catch {
    throw new Error('Não foi possível gravar na pasta selecionada. Verifique o caminho e as permissões do servidor.');
  } finally {
    if (fs.existsSync(probe)) fs.unlinkSync(probe);
  }
  const locationFile = path.join(paths.root, 'backup_location.txt');
  const temporary = `${locationFile}.tmp`;
  fs.writeFileSync(temporary, resolved, 'utf8');
  fs.renameSync(temporary, locationFile);
  return resolved;
}

export function resolveBackupHistoryPath(filename: string, relPath: string): string {
  const paths = ensureTecDirectories();
  const storedPath = String(relPath || '');
  const resolved = path.isAbsolute(storedPath)
    ? path.resolve(storedPath)
    : path.resolve(paths.backups, path.basename(filename));
  if (path.basename(resolved) !== path.basename(filename)) {
    throw new Error('Caminho de backup inválido.');
  }
  return resolved;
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
