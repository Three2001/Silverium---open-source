import * as net from 'node:net';
import * as path from 'node:path';
import { IS_WINDOWS } from './linuxSupport';
import { getRuntimeVaultDir, loadConfig } from './storage';
import { readRuntimeTelemetry } from './runtimePatterns';
import type { LiveCharacterPiecesResult } from '../../src/shared/types';

const STUDIO_PIPE_PATH = '\\\\.\\pipe\\silverium-studio';

export interface StudioPipeStatus {
  ok: boolean;
  runtimeVersion?: string;
  pid?: number;
  pakPlatformReady?: boolean;
  unmountReady?: boolean;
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
  refreshedInPlace?: boolean;
  renamedPackages?: number;
  reloadedPackages?: number;
  swappedComponents?: number;
  updatedMaterials?: number;
  error?: string;
}

export interface MountedPakEntry {
  path: string;
  priority: number;
  startup: boolean;
}

export interface LiveSwapProbeResponse {
  ok: boolean;
  objectCount?: number;
  functionMatches?: number;
  logPath?: string;
  error?: string;
}

const RETRY_DELAYS_MS = [15, 35, 70, 140];
const RETRYABLE_ERROR_CODES = new Set(['ENOENT', 'EBUSY', 'EAGAIN', 'EPIPE', 'ECONNREFUSED']);

interface PipeAttemptResult<T> {
  data: T | null;
  retryableError?: boolean;
  errorCode?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveStudioTcpEndpoint(): { port: number; token: string } | null {
  try {
    const cfg = loadConfig();
    const primary = readRuntimeTelemetry(cfg.win64PluginsPath);
    const fallback = readRuntimeTelemetry(getRuntimeVaultDir());
    const candidates = [primary, fallback].filter(
      (t): t is NonNullable<typeof t> =>
        Boolean(
          t &&
            typeof t.studioTcpPort === 'number' &&
            t.studioTcpPort > 0 &&
            t.studioAuthToken
        )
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

function sendRawSocketCommandOnce<T>(
  connectFn: () => net.Socket,
  payload: Record<string, unknown>,
  timeoutMs: number
): Promise<PipeAttemptResult<T>> {
  return new Promise((resolve) => {
    let data = '';
    let settled = false;

    const finish = (retryableError = false, errorCode?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      client.destroy();
      const trimmed = data.trim();
      if (!trimmed) {
        resolve({ data: null, retryableError, errorCode });
        return;
      }
      try {
        resolve({ data: JSON.parse(trimmed) as T });
      } catch {
        resolve({ data: null, retryableError: false, errorCode: 'INVALID_JSON' });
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
        resolve({ data: null, retryableError: false, errorCode: 'TIMEOUT' });
      }
    }, Math.max(100, timeoutMs));

    client.on('data', (chunk) => {
      data += chunk.toString('utf-8');
      if (data.includes('\n')) {
        finish();
      }
    });

    client.on('end', () => finish());
    client.on('close', () => finish());
    client.on('error', (err: NodeJS.ErrnoException) => {
      if (data.trim()) {
        finish();
      } else {
        const code = err?.code || '';
        const retryable = RETRYABLE_ERROR_CODES.has(code);
        finish(retryable, code || 'PIPE_ERROR');
      }
    });
  });
}

async function sendWithRetry<T>(
  connectFn: () => net.Socket,
  payload: Record<string, unknown>,
  timeoutMs: number
): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const res = await sendRawSocketCommandOnce<T>(connectFn, payload, remaining);
    if (res.data !== null) return res.data;
    if (!res.retryableError || attempt >= RETRY_DELAYS_MS.length) {
      return null;
    }
    const waitMs = RETRY_DELAYS_MS[attempt];
    if (Date.now() + waitMs >= deadline) {
      return null;
    }
    await sleep(waitMs);
  }
  return null;
}

async function sendStudioPipeCommand<T>(
  payload: Record<string, unknown>,
  timeoutMs = 3000
): Promise<T | null> {
  if (IS_WINDOWS) {
    const namedPipeRes = await sendWithRetry<T>(
      () => net.createConnection(STUDIO_PIPE_PATH),
      payload,
      timeoutMs
    );
    if (namedPipeRes) return namedPipeRes;
  }

  // Cross-Wine / Linux loopback TCP bridge (also works as fallback on Windows)
  const tcp = resolveStudioTcpEndpoint();
  if (!tcp) return null;

  return sendWithRetry<T>(
    () => net.createConnection({ host: '127.0.0.1', port: tcp.port }),
    { ...payload, token: tcp.token },
    timeoutMs
  );
}

function buildPakPathFields(
  pakPath: string,
  win64Dir?: string
): { pakPath?: string; pakRelPath?: string } {
  // Already a Wine/Windows or UE-relative path (e.g. returned by list_mounted)
  if (
    /^[a-zA-Z]:[\\/]/.test(pakPath) ||
    pakPath.startsWith('\\\\') ||
    pakPath.startsWith('../') ||
    pakPath.startsWith('..\\')
  ) {
    return { pakPath };
  }
  const effectiveWin64 = win64Dir || loadConfig().win64PluginsPath || '';
  if (effectiveWin64) {
    const rel = path.relative(path.resolve(effectiveWin64), path.resolve(pakPath));
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      const pakRelPath = rel.replace(/\\/g, '/');
      return IS_WINDOWS ? { pakPath, pakRelPath } : { pakRelPath };
    }
  }
  return { pakPath };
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
  options?: { refresh?: boolean; win64Dir?: string }
): Promise<{
  attempted: number;
  mounted: number;
  lastPriority?: number;
  refreshedInPlace?: boolean;
  reloadedPackages?: number;
  swappedComponents?: number;
  error?: string;
}> {
  const pakFiles = deployedFiles.filter((f) => path.extname(f).toLowerCase() === '.pak');
  if (pakFiles.length === 0) {
    return { attempted: 0, mounted: 0 };
  }

  const shouldRefreshEnd = options?.refresh !== false;
  let mounted = 0;
  let lastPriority: number | undefined;
  let refreshedInPlace = false;
  let reloadedPackages = 0;
  let swappedComponents = 0;
  let lastError: string | undefined;

  for (let i = 0; i < pakFiles.length; i += 1) {
    const pakPath = pakFiles[i];
    const isLast = i === pakFiles.length - 1;
    const doRefresh = shouldRefreshEnd && isLast;
    const res = await sendStudioPipeCommand<StudioHotMountResult>(
      {
        cmd: 'mount_hot',
        ...buildPakPathFields(pakPath, options?.win64Dir),
        refresh: doRefresh,
      },
      doRefresh ? 15000 : 9000
    );
    if (res?.ok) {
      mounted += 1;
      lastPriority = res.priority;
      reloadedPackages += res.reloadedPackages ?? 0;
      swappedComponents += res.swappedComponents ?? 0;
      if (doRefresh) {
        refreshedInPlace = res.refreshedInPlace === true;
      }
    } else if (res?.error) {
      lastError = res.error;
    } else {
      lastError = 'Studio pipe unavailable or timed out (verify Silver Palace is still running).';
    }
  }

  return {
    attempted: pakFiles.length,
    mounted,
    lastPriority,
    refreshedInPlace,
    reloadedPackages,
    swappedComponents,
    error: mounted === pakFiles.length ? undefined : lastError,
  };
}

export async function unmountPakFiles(
  paths: string[],
  options?: { refresh?: boolean; win64Dir?: string }
): Promise<{
  attempted: number;
  unmounted: number;
  refreshedInPlace?: boolean;
  reloadedPackages?: number;
  swappedComponents?: number;
  error?: string;
}> {
  const pakFiles = paths.filter((f) => path.extname(f).toLowerCase() === '.pak');
  if (pakFiles.length === 0) {
    return { attempted: 0, unmounted: 0 };
  }

  const shouldRefreshEnd = options?.refresh !== false;
  let unmounted = 0;
  let refreshedInPlace = false;
  let reloadedPackages = 0;
  let swappedComponents = 0;
  let lastError: string | undefined;

  for (let i = 0; i < pakFiles.length; i += 1) {
    const pakPath = pakFiles[i];
    const isLast = i === pakFiles.length - 1;
    const doRefresh = shouldRefreshEnd && isLast;
    const res = await sendStudioPipeCommand<StudioHotMountResult>(
      {
        cmd: 'unmount_hot',
        ...buildPakPathFields(pakPath, options?.win64Dir),
        refresh: doRefresh,
      },
      doRefresh ? 15000 : 9000
    );
    if (res?.ok) {
      unmounted += 1;
      reloadedPackages += res.reloadedPackages ?? 0;
      swappedComponents += res.swappedComponents ?? 0;
      if (doRefresh) {
        refreshedInPlace = res.refreshedInPlace === true;
      }
    } else if (res?.error) {
      lastError = res.error;
    } else {
      lastError = 'Studio pipe unavailable or timed out (verify Silver Palace is still running).';
    }
  }

  return {
    attempted: pakFiles.length,
    unmounted,
    refreshedInPlace,
    reloadedPackages,
    swappedComponents,
    error: unmounted === pakFiles.length ? undefined : lastError,
  };
}

export async function refreshLivePackages(): Promise<StudioHotMountResult | null> {
  return sendStudioPipeCommand<StudioHotMountResult>({ cmd: 'refresh_live' }, 18000);
}

export async function listMountedPaks(): Promise<MountedPakEntry[] | null> {
  const res = await sendStudioPipeCommand<{ ok: boolean; paks?: MountedPakEntry[] }>(
    { cmd: 'list_mounted' },
    3000
  );
  if (!res?.ok || !Array.isArray(res.paks)) {
    return null;
  }
  return res.paks;
}

export async function runLiveSwapProbe(): Promise<LiveSwapProbeResponse> {
  const res = await sendStudioPipeCommand<LiveSwapProbeResponse>({ cmd: 'ue_probe' }, 20000);
  if (!res) {
    return { ok: false, error: 'Studio pipe unavailable or probe timed out' };
  }
  return res;
}

export async function listLiveCharacterPieces(): Promise<LiveCharacterPiecesResult> {
  const res = await sendStudioPipeCommand<LiveCharacterPiecesResult>({ cmd: 'list_pieces' }, 8000);
  if (!res) {
    return { ok: false, components: [], error: 'Game is not running or Studio pipe is unavailable.' };
  }
  return res;
}

export async function setLiveCharacterPiece(params: {
  compId: string;
  slotIndex: number;
  visible: boolean;
}): Promise<{ ok: boolean; visible?: boolean; error?: string }> {
  const res = await sendStudioPipeCommand<{ ok: boolean; visible?: boolean; error?: string }>(
    {
      cmd: 'set_piece',
      compId: params.compId,
      slotIndex: params.slotIndex,
      visible: params.visible,
    },
    5000
  );
  if (!res) {
    return { ok: false, error: 'Studio pipe unavailable.' };
  }
  return res;
}

export async function resetLiveCharacterPieces(): Promise<{
  ok: boolean;
  restored?: number;
  error?: string;
}> {
  const res = await sendStudioPipeCommand<{ ok: boolean; restored?: number; error?: string }>(
    { cmd: 'reset_pieces' },
    6000
  );
  if (!res) {
    return { ok: false, error: 'Studio pipe unavailable.' };
  }
  return res;
}
