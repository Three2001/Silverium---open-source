import * as net from 'node:net';
import * as path from 'node:path';
import { IS_WINDOWS } from './linuxSupport';
import { getRuntimeVaultDir, loadConfig } from './storage';
import { readRuntimeTelemetry } from './runtimePatterns';

const STUDIO_PIPE_PATH = '\\\\.\\pipe\\silverium-studio';

export interface StudioPipeStatus {
  ok: boolean;
  runtimeVersion?: string;
  pid?: number;
  pakPlatformReady?: boolean;
  mountedPaks?: number;
  hotMountedPaks?: number;
  nextPriority?: number;
  studioTcpPort?: number;
  error?: string;
}

export interface StudioHotMountResult {
  ok: boolean;
  priority?: number;
  pakPath?: string;
  error?: string;
}

function resolveStudioTcpEndpoint(): { port: number; token: string } | null {
  try {
    const cfg = loadConfig();
    const primary = readRuntimeTelemetry(cfg.win64PluginsPath);
    const fallback = readRuntimeTelemetry(getRuntimeVaultDir());
    const candidates = [primary, fallback].filter(
      (t): t is NonNullable<typeof t> =>
        Boolean(t && typeof t.studioTcpPort === 'number' && t.studioTcpPort > 0 && t.studioAuthToken)
    );
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
    return {
      port: candidates[0].studioTcpPort!,
      token: candidates[0].studioAuthToken!,
    };
  } catch {
    return null;
  }
}

function sendRawSocketCommand<T>(
  connectFn: () => net.Socket,
  payload: Record<string, unknown>,
  timeoutMs = 3000
): Promise<T | null> {
  return new Promise((resolve) => {
    let data = '';
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      client.destroy();
      const trimmed = data.trim();
      if (!trimmed) {
        resolve(null);
        return;
      }
      try {
        resolve(JSON.parse(trimmed) as T);
      } catch {
        resolve(null);
      }
    };

    const client = connectFn();
    client.once('connect', () => {
      client.write(`${JSON.stringify(payload)}\n`);
    });

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        client.destroy();
        resolve(null);
      }
    }, timeoutMs);

    client.on('data', (chunk) => {
      data += chunk.toString('utf-8');
      if (data.includes('\n')) {
        finish();
      }
    });

    client.on('end', finish);
    client.on('close', finish);
    client.on('error', () => {
      if (data.trim()) {
        finish();
      } else if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(null);
      }
    });
  });
}

async function sendStudioPipeCommand<T>(
  payload: Record<string, unknown>,
  timeoutMs = 3000
): Promise<T | null> {
  if (IS_WINDOWS) {
    const namedPipeRes = await sendRawSocketCommand<T>(
      () => net.createConnection(STUDIO_PIPE_PATH),
      payload,
      timeoutMs
    );
    if (namedPipeRes) return namedPipeRes;
  }

  // Cross-Wine / Linux loopback TCP bridge (also works as fallback on Windows)
  const tcp = resolveStudioTcpEndpoint();
  if (!tcp) return null;

  return sendRawSocketCommand<T>(
    () => net.createConnection({ host: '127.0.0.1', port: tcp.port }),
    { ...payload, token: tcp.token },
    timeoutMs
  );
}

export async function getStudioPipeStatus(): Promise<StudioPipeStatus | null> {
  return sendStudioPipeCommand<StudioPipeStatus>({ cmd: 'status' }, 1200);
}

export async function sendStudioKeyPulse(
  vkCode: number,
  scanCode = 0,
  mods: number[] = []
): Promise<{ ok: boolean; error?: string }> {
  const res = await sendStudioPipeCommand<{ ok: boolean; error?: string }>(
    {
      cmd: 'send_key',
      vk: vkCode,
      scan: scanCode,
      ...(mods.length > 0 ? { mods } : {}),
    },
    1500
  );
  if (!res) {
    return { ok: false, error: 'Pipe unavailable' };
  }
  return res;
}

export async function hotMountPakFiles(
  deployedFiles: string[],
  win64Dir?: string
): Promise<{
  attempted: number;
  mounted: number;
  lastPriority?: number;
}> {
  const pakFiles = deployedFiles.filter((f) => path.extname(f).toLowerCase() === '.pak');
  if (pakFiles.length === 0) {
    return { attempted: 0, mounted: 0 };
  }

  const pipeStatus = await getStudioPipeStatus();
  if (!pipeStatus?.ok || !pipeStatus.pakPlatformReady) {
    return { attempted: pakFiles.length, mounted: 0 };
  }

  const resolvedWin64 = win64Dir ? path.resolve(win64Dir) : '';
  let mounted = 0;
  let lastPriority: number | undefined;

  for (const pakPath of pakFiles) {
    const payload: Record<string, unknown> = { cmd: 'mount_hot' };
    if (resolvedWin64) {
      const rel = path.relative(resolvedWin64, path.resolve(pakPath));
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        payload.pakRelPath = rel.replace(/\\/g, '/');
      }
    }
    if (!payload.pakRelPath || IS_WINDOWS) {
      payload.pakPath = pakPath;
    }

    const res = await sendStudioPipeCommand<StudioHotMountResult>(payload, 4500);
    if (res?.ok) {
      mounted += 1;
      lastPriority = res.priority;
    }
  }

  return {
    attempted: pakFiles.length,
    mounted,
    lastPriority,
  };
}
