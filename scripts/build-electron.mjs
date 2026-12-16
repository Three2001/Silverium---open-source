import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const rootDir = resolve(process.cwd());
const outDir = resolve(rootDir, 'dist-electron');
const runtimeDir = resolve(rootDir, 'resources', 'runtime');

mkdirSync(outDir, { recursive: true });
mkdirSync(runtimeDir, { recursive: true });

// Remove legacy blocked version.dll if present in resources/runtime
const staleVersionDll = join(runtimeDir, 'version.dll');
if (existsSync(staleVersionDll)) {
  try {
    unlinkSync(staleVersionDll);
  } catch {
    // ignore
  }
}

function findFileRecursive(dir, predicate) {
  if (!existsSync(dir)) return null;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, predicate);
      if (found) return found;
    } else if (entry.isFile() && predicate(entry.name)) {
      return full;
    }
  }
  return null;
}

async function downloadAndExtractZip(url, destDir) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Silverium-Builder/1.2.0' },
    redirect: 'follow',
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  mkdirSync(destDir, { recursive: true });
  const zipPath = join(destDir, 'pkg.zip');
  writeFileSync(zipPath, buf);

  if (process.platform === 'win32') {
    const zEsc = zipPath.replace(/'/g, "''");
    const dEsc = destDir.replace(/'/g, "''");
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `Expand-Archive -LiteralPath '${zEsc}' -DestinationPath '${dEsc}' -Force`,
      ],
      { windowsHide: true }
    );
  }
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

async function ensureNativePakRuntime() {
  const winmmPath = join(runtimeDir, 'winmm.dll');
  const stampPath = join(runtimeDir, 'ual-winmm.sha256');
  const asiPath = join(runtimeDir, 'UniversalSigBypasser.asi');

  const validStamp =
    existsSync(winmmPath) &&
    existsSync(stampPath) &&
    readFileSync(stampPath, 'utf-8').trim() === sha256File(winmmPath);

  if (validStamp && existsSync(asiPath)) {
    console.log(
      '[build-electron] Official ThirteenAG winmm.dll + UniversalSigBypasser.asi verified in resources/runtime/'
    );
    return;
  }

  console.log(
    '[build-electron] Fetching official ThirteenAG Ultimate-ASI-Loader_x64.zip (dinput8.dll -> winmm.dll) + UniversalSigBypasser.asi...'
  );
  const tmpDir = resolve(rootDir, '.tmp-runtime-fetch');
  try {
    rmSync(tmpDir, { recursive: true, force: true });

    // 1. Official ThirteenAG x64 Ultimate ASI Loader: dinput8.dll -> winmm.dll
    const loaderTmp = join(tmpDir, 'loader');
    await downloadAndExtractZip(
      'https://github.com/ThirteenAG/Ultimate-ASI-Loader/releases/latest/download/Ultimate-ASI-Loader_x64.zip',
      loaderTmp
    );
    const officialDinput8 = findFileRecursive(
      loaderTmp,
      (n) => n.toLowerCase() === 'dinput8.dll'
    );
    if (!officialDinput8) {
      throw new Error('dinput8.dll not found inside Ultimate-ASI-Loader_x64.zip');
    }
    copyFileSync(officialDinput8, winmmPath);
    writeFileSync(stampPath, sha256File(winmmPath), 'utf-8');

    // 2. Extract ONLY UniversalSigBypasser.asi from SigBypasser_v1.2.zip (do NOT touch its dsound.dll)
    const bypassTmp = join(tmpDir, 'bypasser');
    await downloadAndExtractZip(
      'https://github.com/rm-NoobInCoding/UniversalSigBypasser/releases/download/v1.2/SigBypasser_v1.2.zip',
      bypassTmp
    );
    const foundAsi = findFileRecursive(
      bypassTmp,
      (n) => n.toLowerCase() === 'universalsigbypasser.asi'
    );
    if (foundAsi) {
      copyFileSync(foundAsi, asiPath);
    }

    console.log(
      `[build-electron] Bundled official winmm.dll (${existsSync(winmmPath)}) + UniversalSigBypasser.asi (${existsSync(asiPath)})`
    );
  } catch (err) {
    console.warn(
      '[build-electron] Runtime pre-fetch warning:',
      err instanceof Error ? err.message : String(err)
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

const sharedConfig = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  external: ['electron', '7zip-bin'],
  sourcemap: true,
  logLevel: 'info',
};

async function run() {
  await ensureNativePakRuntime();
  await Promise.all([
    build({
      ...sharedConfig,
      entryPoints: [resolve(rootDir, 'electron/main.ts')],
      outfile: resolve(outDir, 'main.cjs'),
    }),
    build({
      ...sharedConfig,
      entryPoints: [resolve(rootDir, 'electron/preload.ts')],
      outfile: resolve(outDir, 'preload.cjs'),
    }),
  ]);
  console.log('[build-electron] Bundled main.cjs and preload.cjs');
}

run().catch((err) => {
  console.error('[build-electron] Build failed:', err);
  process.exit(1);
});