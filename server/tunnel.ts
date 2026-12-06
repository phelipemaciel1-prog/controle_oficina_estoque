import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import QRCode from 'qrcode';
import { getDb } from './db.ts';
import { ensureTecDirectories, writeSystemLog } from './paths.ts';

export interface RemoteTunnelConfig {
  autoStart: boolean;
  tunnelToken: string;
  customFixedUrl: string;
}

export interface RemoteTunnelStatus {
  running: boolean;
  starting: boolean;
  installing: boolean;
  installed: boolean;
  binaryPath: string | null;
  publicUrl: string | null;
  qrDataUrl: string | null;
  mode: 'quick' | 'token';
  autoStart: boolean;
  hasToken: boolean;
  customFixedUrl: string;
  lastError: string | null;
  startedAt: string | null;
}

let tunnelProcess: ChildProcess | null = null;
let currentPublicUrl: string | null = null;
let tunnelStarting = false;
let tunnelInstalling = false;
let tunnelLastError: string | null = null;
let tunnelStartedAt: string | null = null;
let tunnelMode: 'quick' | 'token' = 'quick';

export function getRemoteTunnelConfig(): RemoteTunnelConfig {
  try {
    const db = getDb();
    const row = db
      .prepare("SELECT value_json FROM app_settings WHERE key = 'remote_tunnel_config'")
      .get() as { value_json: string } | undefined;
    if (row?.value_json) {
      const parsed = JSON.parse(row.value_json);
      return {
        autoStart: Boolean(parsed?.autoStart),
        tunnelToken: typeof parsed?.tunnelToken === 'string' ? parsed.tunnelToken.trim() : '',
        customFixedUrl: typeof parsed?.customFixedUrl === 'string' ? parsed.customFixedUrl.trim() : '',
      };
    }
  } catch {
    // fallback defaults
  }
  return { autoStart: false, tunnelToken: '', customFixedUrl: '' };
}

export function saveRemoteTunnelConfig(next: Partial<RemoteTunnelConfig>): RemoteTunnelConfig {
  const prev = getRemoteTunnelConfig();
  const merged: RemoteTunnelConfig = {
    autoStart: next.autoStart !== undefined ? Boolean(next.autoStart) : prev.autoStart,
    tunnelToken: next.tunnelToken !== undefined ? String(next.tunnelToken).trim() : prev.tunnelToken,
    customFixedUrl:
      next.customFixedUrl !== undefined ? String(next.customFixedUrl).trim() : prev.customFixedUrl,
  };
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO app_settings (key, value_json, updated_at)
    VALUES ('remote_tunnel_config', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
  `).run(JSON.stringify(merged), now);
  return merged;
}

export function findCloudflaredBinary(): string | null {
  const paths = ensureTecDirectories();
  const toolsDir = path.join(paths.root, 'tools');
  const exeName = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  const candidates = [
    path.join(toolsDir, exeName),
    path.join(process.cwd(), exeName),
  ];

  if (process.platform === 'win32') {
    candidates.push(
      'C:\\Program Files\\cloudflared\\cloudflared.exe',
      'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe'
    );
  } else {
    candidates.push('/usr/local/bin/cloudflared', '/usr/bin/cloudflared');
  }

  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      return cand;
    }
  }

  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const res = spawnSync(cmd, ['cloudflared'], { encoding: 'utf8', timeout: 3000 });
    if (res.status === 0 && res.stdout) {
      const first = res.stdout.split(/\r?\n/).find((l) => l.trim().length > 0);
      if (first && fs.existsSync(first.trim())) {
        return first.trim();
      }
    }
  } catch {
    // ignore
  }

  return null;
}

export async function installCloudflaredBinary(): Promise<string> {
  const existing = findCloudflaredBinary();
  if (existing) return existing;

  if (tunnelInstalling) {
    throw new Error('Download do cloudflared já está em andamento.');
  }

  tunnelInstalling = true;
  tunnelLastError = null;
  try {
    const paths = ensureTecDirectories();
    const toolsDir = path.join(paths.root, 'tools');
    fs.mkdirSync(toolsDir, { recursive: true });

    let downloadUrl = '';
    let exeName = 'cloudflared';
    if (process.platform === 'win32') {
      downloadUrl =
        process.arch === 'ia32'
          ? 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-386.exe'
          : 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe';
      exeName = 'cloudflared.exe';
    } else if (process.platform === 'darwin') {
      downloadUrl =
        process.arch === 'arm64'
          ? 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-arm64.tgz'
          : 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-amd64.tgz';
    } else {
      downloadUrl =
        process.arch === 'arm64'
          ? 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64'
          : 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64';
    }

    if (downloadUrl.endsWith('.tgz')) {
      throw new Error('No macOS, instale via: brew install cloudflared');
    }

    const targetPath = path.join(toolsDir, exeName);
    const tmpPath = path.join(toolsDir, `${exeName}.download`);

    const resp = await fetch(downloadUrl, {
      redirect: 'follow',
      signal: AbortSignal.timeout(120000),
    });
    if (!resp.ok || !resp.body) {
      throw new Error(`Falha ao baixar cloudflared (HTTP ${resp.status}).`);
    }

    const fileStream = fs.createWriteStream(tmpPath);
    await pipeline(Readable.fromWeb(resp.body as unknown as import('stream/web').ReadableStream), fileStream);

    if (fs.statSync(tmpPath).size < 1024 * 1024) {
      fs.unlinkSync(tmpPath);
      throw new Error('Arquivo cloudflared baixado está incompleto.');
    }

    if (fs.existsSync(targetPath)) {
      fs.unlinkSync(targetPath);
    }
    fs.renameSync(tmpPath, targetPath);
    if (process.platform !== 'win32') {
      fs.chmodSync(targetPath, 0o755);
    }

    writeSystemLog('INFO', 'cloudflared instalado automaticamente em tools', { targetPath });
    return targetPath;
  } catch (err) {
    tunnelLastError = err instanceof Error ? err.message : String(err);
    throw err;
  } finally {
    tunnelInstalling = false;
  }
}

export async function startRemoteTunnel(localPort: number): Promise<RemoteTunnelStatus> {
  if (tunnelProcess && !tunnelProcess.killed && currentPublicUrl) {
    return getRemoteTunnelStatus();
  }

  stopRemoteTunnel();
  tunnelStarting = true;
  tunnelLastError = null;

  try {
    let bin = findCloudflaredBinary();
    if (!bin) {
      bin = await installCloudflaredBinary();
    }

    const cfg = getRemoteTunnelConfig();
    const useToken = Boolean(cfg.tunnelToken);
    tunnelMode = useToken ? 'token' : 'quick';

    const args = useToken
      ? ['tunnel', '--no-autoupdate', '--protocol', 'http2', 'run', '--token', cfg.tunnelToken]
      : ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', `http://127.0.0.1:${localPort}`];

    const child = spawn(bin, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    tunnelProcess = child;

    if (useToken) {
      currentPublicUrl = cfg.customFixedUrl || 'https://tunnel-cloudflare-ativo';
      tunnelStartedAt = new Date().toISOString();
      tunnelStarting = false;
      return getRemoteTunnelStatus();
    }

    const url = await new Promise<string>((resolve, reject) => {
      let settled = false;
      let logTail = '';
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('Tempo limite ao aguardar endereço público do Cloudflare Tunnel. Verifique sua conexão com a internet.'));
        }
      }, 25000);

      const handleChunk = (buf: Buffer) => {
        const text = buf.toString('utf8');
        logTail = (logTail + text).slice(-2000);
        const match = text.match(/https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/);
        if (match && !settled) {
          settled = true;
          clearTimeout(timeout);
          resolve(match[0]);
        }
      };

      child.stdout?.on('data', handleChunk);
      child.stderr?.on('data', handleChunk);

      child.once('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(err);
        }
      });

      child.once('exit', (code) => {
        if (tunnelProcess === child) {
          tunnelProcess = null;
          currentPublicUrl = null;
          tunnelStartedAt = null;
        }
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error(`cloudflared encerrou (código ${code ?? 'desconhecido'}). ${logTail.slice(-240)}`));
        }
      });
    });

    currentPublicUrl = url;
    tunnelStartedAt = new Date().toISOString();
    writeSystemLog('INFO', 'Túnel de acesso externo Cloudflare ativo', { url });
    return getRemoteTunnelStatus();
  } catch (err) {
    tunnelLastError = err instanceof Error ? err.message : String(err);
    stopRemoteTunnel();
    throw err;
  } finally {
    tunnelStarting = false;
  }
}

export function stopRemoteTunnel(): void {
  if (tunnelProcess) {
    try {
      tunnelProcess.kill('SIGTERM');
    } catch {
      // ignore
    }
    tunnelProcess = null;
  }
  currentPublicUrl = null;
  tunnelStartedAt = null;
  tunnelStarting = false;
}

export async function getRemoteTunnelStatus(): Promise<RemoteTunnelStatus> {
  const cfg = getRemoteTunnelConfig();
  const bin = findCloudflaredBinary();
  const running = Boolean(tunnelProcess && !tunnelProcess.killed);
  const effectiveUrl = running ? currentPublicUrl || (cfg.tunnelToken ? cfg.customFixedUrl : null) : null;
  let qrDataUrl: string | null = null;
  if (effectiveUrl && effectiveUrl.startsWith('http')) {
    try {
      qrDataUrl = await QRCode.toDataURL(effectiveUrl, { width: 220, margin: 1 });
    } catch {
      qrDataUrl = null;
    }
  }

  return {
    running,
    starting: tunnelStarting,
    installing: tunnelInstalling,
    installed: Boolean(bin),
    binaryPath: bin,
    publicUrl: effectiveUrl,
    qrDataUrl,
    mode: tunnelMode,
    autoStart: cfg.autoStart,
    hasToken: Boolean(cfg.tunnelToken),
    customFixedUrl: cfg.customFixedUrl,
    lastError: tunnelLastError,
    startedAt: tunnelStartedAt,
  };
}
