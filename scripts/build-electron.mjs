import { build } from 'esbuild';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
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

async function ensureNativePakRuntime() {
  const winmmPath = join(runtimeDir, 'winmm.dll');
  const asiPath = join(runtimeDir, 'UniversalSigBypasser.asi');
  if (existsSync(winmmPath) && existsSync(asiPath)) {
    console.log('[build-electron] Native UE5 Pak Runtime (winmm.dll + UniversalSigBypasser.asi) ready.');
    return;
  }

  console.log('[build-electron] Fetching UE5 Pak Runtime (winmm.dll + UniversalSigBypasser.asi)...');
  const tmpDir = resolve(rootDir, '.tmp-runtime-fetch');
  try {
    rmSync(tmpDir, { recursive: true, force: true });

    // SigBypasser_v1.2.zip contains BOTH Ultimate ASI Loader x64 (dsound.dll) and UniversalSigBypasser.asi
    const bypassTmp = join(tmpDir, 'bypasser');
    await downloadAndExtractZip(
      'https://github.com/rm-NoobInCoding/UniversalSigBypasser/releases/download/v1.2/SigBypasser_v1.2.zip',
      bypassTmp
    );

    const foundAsi = findFileRecursive(bypassTmp, (n) => /\.asi$/i.test(n));
    if (foundAsi) {
      copyFileSync(foundAsi, asiPath);
    }

    // Rename the bundled x64 Ultimate ASI Loader DLL -> winmm.dll (allowed by Silver Palace)
    const bundledLoaderDll = findFileRecursive(bypassTmp, (n) => /\.dll$/i.test(n));
    if (bundledLoaderDll) {
      copyFileSync(bundledLoaderDll, winmmPath);
    } else if (!existsSync(winmmPath)) {
      const loaderTmp = join(tmpDir, 'loader');
      await downloadAndExtractZip(
        'https://github.com/ThirteenAG/Ultimate-ASI-Loader/releases/latest/download/Ultimate-ASI-Loader_x64.zip',
        loaderTmp
      );
      const fallbackDll = findFileRecursive(loaderTmp, (n) => /\.dll$/i.test(n));
      if (fallbackDll) {
        copyFileSync(fallbackDll, winmmPath);
      }
    }

    console.log(
      `[build-electron] Bundled winmm.dll (${existsSync(winmmPath)}) + UniversalSigBypasser.asi (${existsSync(asiPath)})`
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