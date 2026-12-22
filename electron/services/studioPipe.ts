import * as net from 'node:net';
import * as path from 'node:path';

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
const RETRYABLE_ERROR_CODES = new Set(['ENOENT', 'EBUSY', 'EAGAIN', 'EPIPE']);

interface PipeAttemptResult<T> {
  data: T | null;
  retryableError?: boolean;
  errorCode?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sendStudioPipeCommandOnce<T>(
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

    const client = net.createConnection(STUDIO_PIPE_PATH, () => {
      client.write(JSON.stringify(payload));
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

async function sendStudioPipeCommand<T>(
  payload: Record<string, unknown>,
  timeoutMs = 3000
): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const res = await sendStudioPipeCommandOnce<T>(payload, remaining);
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

export async function getStudioPipeStatus(): Promise<StudioPipeStatus | null> {
  return sendStudioPipeCommand<StudioPipeStatus>({ cmd: 'status' }, 1200);
}

export async function sendStudioKeyPulse(
  vkCode: number,
  scanCode = 0
): Promise<{ ok: boolean; error?: string }> {
  const res = await sendStudioPipeCommand<{ ok: boolean; error?: string }>(
    { cmd: 'send_key', vk: vkCode, scan: scanCode },
    1500
  );
  if (!res) {
    return { ok: false, error: 'Pipe unavailable' };
  }
  return res;
}

export async function hotMountPakFiles(
  deployedFiles: string[],
  options?: { refresh?: boolean }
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
      { cmd: 'mount_hot', pakPath, refresh: doRefresh },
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
  options?: { refresh?: boolean }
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
      { cmd: 'unmount_hot', pakPath, refresh: doRefresh },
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