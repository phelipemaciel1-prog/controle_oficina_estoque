import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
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

export async function copyTecDataDirectory(
  sourceRoot: string,
  newRoot: string,
  copyDatabase: (destinationPath: string) => Promise<void>
): Promise<TecPaths> {
  if (!path.isAbsolute(newRoot)) {
    throw new Error('Informe um caminho absoluto para a nova pasta de dados.');
  }

  const source = path.resolve(sourceRoot);
  const target = path.resolve(newRoot);
  if (path.dirname(target) === target) {
    throw new Error('Escolha uma pasta específica, não a raiz de uma unidade.');
  }
  if (isWithinDirectory(source, target) || isWithinDirectory(target, source)) {
    throw new Error('A nova pasta não pode ficar dentro da pasta atual nem conter a pasta atual.');
  }
  const appRoot = path.resolve(process.cwd());
  if (isWithinDirectory(appRoot, target)) {
    throw new Error('Escolha uma pasta fora dos arquivos do programa.');
  }
  if (fs.existsSync(target)) {
    if (!fs.statSync(target).isDirectory()) {
      throw new Error('O destino informado não é uma pasta.');
    }
    if (fs.readdirSync(target).length > 0) {
      throw new Error('A nova pasta precisa estar vazia para evitar sobrescrever dados existentes.');
    }
  }

  const sourcePaths = getTecPaths(source);
  const databasePath = path.join(sourcePaths.banco_de_dados, 'tec_estoque.db');
  if (!fs.existsSync(databasePath)) {
    throw new Error('O banco de dados atual não foi encontrado; a pasta não foi alterada.');
  }

  fs.mkdirSync(path.dirname(target), { recursive: true });
  const staging = path.join(
    path.dirname(target),
    `.${path.basename(target)}.migration-${randomUUID()}`
  );
  const databaseRelativePath = path.relative(source, databasePath);
  try {
    fs.cpSync(source, staging, {
      recursive: true,
      filter: (sourcePath) => {
        const relative = path.relative(source, sourcePath);
        return ![
          databaseRelativePath,
          `${databaseRelativePath}-wal`,
          `${databaseRelativePath}-shm`,
          `${databaseRelativePath}-journal`,
        ].includes(relative);
      },
    });

    const stagedDatabasePath = path.join(
      getTecPaths(staging).banco_de_dados,
      'tec_estoque.db'
    );
    await copyDatabase(stagedDatabasePath);
    if (!fs.existsSync(stagedDatabasePath) || fs.statSync(stagedDatabasePath).size === 0) {
      throw new Error('A cópia do banco de dados não foi validada.');
    }

    if (fs.existsSync(target)) {
      if (fs.readdirSync(target).length > 0) {
        throw new Error('O destino recebeu arquivos durante a cópia; nenhum dado foi substituído.');
      }
      fs.rmdirSync(target);
    }
    fs.renameSync(staging, target);
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  }

  return getTecPaths(target);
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

export function renameFileWithoutOverwrite(oldPath: string, newPath: string): boolean {
  const source = path.resolve(oldPath);
  const target = path.resolve(newPath);
  if (source === target) return false;
  if (!fs.existsSync(source)) {
    throw new Error(`Arquivo vinculado não encontrado: ${path.basename(source)}.`);
  }
  if (fs.existsSync(target)) {
    throw new Error(`Já existe um arquivo chamado ${path.basename(target)}.`);
  }
  fs.renameSync(source, target);
  return true;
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
