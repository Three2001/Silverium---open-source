import * as fs from 'node:fs';

export interface FastDownloadParams {
  url: string;
  destPath: string;
  headers?: Record<string, string>;
  onProgress?: (receivedBytes: number, totalBytes: number) => void;
  signal?: AbortSignal;
  parallelThresholdBytes?: number;
  stallTimeoutMs?: number;
  maxRetries?: number;
}

export interface FastDownloadResult {
  totalBytes: number;
  usedParallelRanges: boolean;
}

const DEFAULT_PARALLEL_THRESHOLD = 8 * 1024 * 1024; // 8 MB
const DEFAULT_STALL_TIMEOUT_MS = 25_000;
const PROGRESS_THROTTLE_MS = 120;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createAbortWithStallTimeout(
  parentSignal: AbortSignal | undefined,
  stallTimeoutMs: number
): { signal: AbortSignal; reset: () => void; cleanup: () => void } {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;

  const onParentAbort = () => {
    controller.abort(parentSignal?.reason ?? new Error('Download aborted'));
  };
  if (parentSignal) {
    if (parentSignal.aborted) {
      onParentAbort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  const reset = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      controller.abort(new Error(`Download stalled for ${Math.round(stallTimeoutMs / 1000)}s`));
    }, stallTimeoutMs);
  };

  const cleanup = () => {
    if (timer) clearTimeout(timer);
    timer = undefined;
    if (parentSignal) {
      parentSignal.removeEventListener('abort', onParentAbort);
    }
  };

  reset();
  return { signal: controller.signal, reset, cleanup };
}

async function probeRemote(
  url: string,
  headers: Record<string, string>,
  parentSignal?: AbortSignal
): Promise<{ finalUrl: string; totalBytes: number; supportsRanges: boolean }> {
  const ctrl = new AbortController();
  const onParentAbort = () => ctrl.abort(parentSignal?.reason);
  if (parentSignal) {
    if (parentSignal.aborted) onParentAbort();
    else parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: 'HEAD',
      headers,
      redirect: 'follow',
      signal: ctrl.signal,
    });
    if (!res.ok) {
      return { finalUrl: res.url || url, totalBytes: 0, supportsRanges: false };
    }
    const acceptRanges = (res.headers.get('accept-ranges') || '').toLowerCase();
    const contentEncoding = (res.headers.get('content-encoding') || '').toLowerCase();
    const lenHeader = res.headers.get('content-length');
    const totalBytes = lenHeader ? Number.parseInt(lenHeader, 10) : 0;
    const supportsRanges =
      acceptRanges.includes('bytes') &&
      Number.isFinite(totalBytes) &&
      totalBytes > 0 &&
      (!contentEncoding || contentEncoding === 'identity');
    return {
      finalUrl: res.url || url,
      totalBytes: Number.isFinite(totalBytes) && totalBytes > 0 ? totalBytes : 0,
      supportsRanges,
    };
  } catch {
    return { finalUrl: url, totalBytes: 0, supportsRanges: false };
  } finally {
    clearTimeout(timer);
    if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
  }
}

async function downloadRangeChunk(
  fh: fs.promises.FileHandle,
  url: string,
  headers: Record<string, string>,
  start: number,
  end: number,
  stallTimeoutMs: number,
  maxRetries: number,
  parentSignal: AbortSignal | undefined,
  onChunkDelta: (deltaBytes: number) => void
): Promise<'ok' | 'no-range'> {
  const expectedLen = end - start + 1;
  let lastErr: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let written = 0;
    const guard = createAbortWithStallTimeout(parentSignal, stallTimeoutMs);
    try {
      const res = await fetch(url, {
        headers: {
          ...headers,
          Range: `bytes=${start}-${end}`,
        },
        redirect: 'follow',
        signal: guard.signal,
      });

      if (res.status === 200) {
        await res.body?.cancel().catch(() => {});
        return 'no-range';
      }
      if (res.status !== 206 || !res.body) {
        await res.body?.cancel().catch(() => {});
        throw new Error(`HTTP ${res.status} for byte range ${start}-${end}`);
      }

      const reader = res.body.getReader();
      try {
        while (true) {
          guard.reset();
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;

          const remaining = expectedLen - written;
          if (remaining <= 0) break;
          const sliceLen = Math.min(value.byteLength, remaining);
          const buf = Buffer.from(value.buffer, value.byteOffset, sliceLen);

          let offsetInBuf = 0;
          while (offsetInBuf < buf.byteLength) {
            const { bytesWritten } = await fh.write(
              buf,
              offsetInBuf,
              buf.byteLength - offsetInBuf,
              start + written + offsetInBuf
            );
            offsetInBuf += bytesWritten;
          }
          written += sliceLen;
          onChunkDelta(sliceLen);
        }
      } finally {
        reader.releaseLock();
      }

      if (written !== expectedLen) {
        throw new Error(`Incomplete range ${start}-${end}: got ${written}/${expectedLen} bytes`);
      }
      return 'ok';
    } catch (err) {
      if (written > 0) {
        onChunkDelta(-written);
      }
      lastErr = err;
      if (parentSignal?.aborted) throw err;
      if (attempt < maxRetries) {
        await sleep(300 * (attempt + 1));
      }
    } finally {
      guard.cleanup();
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

async function downloadSingleStream(
  url: string,
  destPath: string,
  headers: Record<string, string>,
  stallTimeoutMs: number,
  maxRetries: number,
  parentSignal: AbortSignal | undefined,
  onProgress?: (receivedBytes: number, totalBytes: number) => void
): Promise<number> {
  let lastErr: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const guard = createAbortWithStallTimeout(parentSignal, stallTimeoutMs);
    let stream: fs.WriteStream | null = null;
    try {
      const res = await fetch(url, {
        headers,
        redirect: 'follow',
        signal: guard.signal,
      });
      if (!res.ok || !res.body) {
        throw new Error(`Download failed with HTTP ${res.status}`);
      }

      const lenHeader = res.headers.get('content-length');
      const totalBytes = lenHeader ? Number.parseInt(lenHeader, 10) : 0;
      const safeTotal = Number.isFinite(totalBytes) && totalBytes > 0 ? totalBytes : 0;

      stream = fs.createWriteStream(destPath, { highWaterMark: 1024 * 1024 });
      const reader = res.body.getReader();
      let receivedBytes = 0;
      let lastEmitTime = 0;

      try {
        while (true) {
          guard.reset();
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;

          const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
          if (!stream.write(buf)) {
            await new Promise<void>((resolve, reject) => {
              const onDrain = () => {
                stream!.removeListener('error', onErr);
                resolve();
              };
              const onErr = (e: Error) => {
                stream!.removeListener('drain', onDrain);
                reject(e);
              };
              stream!.once('drain', onDrain);
              stream!.once('error', onErr);
            });
          }

          receivedBytes += buf.byteLength;
          if (onProgress) {
            const now = Date.now();
            if (now - lastEmitTime >= PROGRESS_THROTTLE_MS) {
              lastEmitTime = now;
              onProgress(receivedBytes, safeTotal);
            }
          }
        }
      } finally {
        reader.releaseLock();
      }

      await new Promise<void>((resolve, reject) => {
        stream!.once('error', reject);
        stream!.end(() => resolve());
      });
      stream = null;

      onProgress?.(receivedBytes, safeTotal || receivedBytes);
      return safeTotal || receivedBytes;
    } catch (err) {
      if (stream) {
        stream.destroy();
        stream = null;
      }
      lastErr = err;
      if (parentSignal?.aborted) throw err;
      if (attempt < maxRetries) {
        await sleep(350 * (attempt + 1));
      }
    } finally {
      guard.cleanup();
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export async function downloadFileFast(
  params: FastDownloadParams
): Promise<FastDownloadResult> {
  const baseHeaders: Record<string, string> = {
    ...(params.headers || {}),
    'Accept-Encoding': 'identity',
  };
  const threshold = params.parallelThresholdBytes ?? DEFAULT_PARALLEL_THRESHOLD;
  const stallTimeoutMs = params.stallTimeoutMs ?? DEFAULT_STALL_TIMEOUT_MS;
  const maxRetries = params.maxRetries ?? 2;

  const probe = await probeRemote(params.url, baseHeaders, params.signal);
  const canParallel = probe.supportsRanges && probe.totalBytes >= threshold;

  if (canParallel) {
    const numChunks = probe.totalBytes >= 80 * 1024 * 1024 ? 6 : 4;
    const chunkSize = Math.ceil(probe.totalBytes / numChunks);
    const ranges: Array<{ start: number; end: number }> = [];
    for (let i = 0; i < numChunks; i++) {
      const start = i * chunkSize;
      if (start >= probe.totalBytes) break;
      const end = Math.min(probe.totalBytes - 1, start + chunkSize - 1);
      ranges.push({ start, end });
    }

    let receivedBytes = 0;
    let lastEmitTime = 0;
    const onChunkDelta = (delta: number) => {
      receivedBytes = Math.max(0, receivedBytes + delta);
      if (params.onProgress) {
        const now = Date.now();
        if (now - lastEmitTime >= PROGRESS_THROTTLE_MS) {
          lastEmitTime = now;
          params.onProgress(Math.min(receivedBytes, probe.totalBytes), probe.totalBytes);
        }
      }
    };

    const rangeAbort = new AbortController();
    const onParentAbort = () => rangeAbort.abort(params.signal?.reason);
    if (params.signal) {
      if (params.signal.aborted) onParentAbort();
      else params.signal.addEventListener('abort', onParentAbort, { once: true });
    }

    let fh: fs.promises.FileHandle | null = null;
    try {
      fh = await fs.promises.open(params.destPath, 'w+');
      const results = await Promise.all(
        ranges.map((r) =>
          downloadRangeChunk(
            fh!,
            probe.finalUrl,
            baseHeaders,
            r.start,
            r.end,
            stallTimeoutMs,
            Math.max(maxRetries, 3),
            rangeAbort.signal,
            (delta) => onChunkDelta(delta)
          ).then((status) => {
            if (status === 'no-range') {
              rangeAbort.abort(new Error('SERVER_NO_RANGE'));
            }
            return status;
          })
        )
      );
      await fh.close();
      fh = null;

      if (results.every((s) => s === 'ok')) {
        params.onProgress?.(probe.totalBytes, probe.totalBytes);
        return { totalBytes: probe.totalBytes, usedParallelRanges: true };
      }
    } catch (err) {
      if (fh) {
        await fh.close().catch(() => {});
        fh = null;
      }
      if (params.signal?.aborted) throw err;
      // Fall through cleanly to single-stream download on non-206 or range failure.
    } finally {
      if (params.signal) params.signal.removeEventListener('abort', onParentAbort);
    }
  }

  const totalBytes = await downloadSingleStream(
    probe.finalUrl,
    params.destPath,
    baseHeaders,
    stallTimeoutMs,
    maxRetries,
    params.signal,
    params.onProgress
  );
  return { totalBytes, usedParallelRanges: false };
}
