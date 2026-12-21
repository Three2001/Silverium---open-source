import * as net from 'node:net';
import * as path from 'node:path';

const STUDIO_PIPE_PATH = '\\\\.\\pipe\\silverium-studio';

export interface StudioPipeStatus {
  ok: boolean;
  runtimeVersion?: string;
  pid?: number;
  pakPlatformReady?: boolean;
  mountedPaks?: number;
  hotMountedPaks?: number;
  nextPriority?: number;
  error?: string;
}

export interface StudioHotMountResult {
  ok: boolean;
  priority?: number;
  pakPath?: string;
  error?: string;
}

function sendStudioPipeCommand<T>(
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

    const client = net.createConnection(STUDIO_PIPE_PATH, () => {
      client.write(JSON.stringify(payload));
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

export async function hotMountPakFiles(deployedFiles: string[]): Promise<{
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

  let mounted = 0;
  let lastPriority: number | undefined;

  for (const pakPath of pakFiles) {
    const res = await sendStudioPipeCommand<StudioHotMountResult>(
      { cmd: 'mount_hot', pakPath },
      4500
    );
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