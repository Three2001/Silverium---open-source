import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { path7za } from '7zip-bin';
import type {
  GameLiveStatus,
  LaunchTarget,
  PakLoaderStatus,
  RuntimeTelemetryReport,
  SilveriumConfig,
} from '../../src/shared/types';
import {
  copyFileWithElevation,
  ensureDirSync,
  getBundled7zPath,
  getBundledRuntimeDir,
  getRuntimeVaultDir,
  getTempDir,
  loadConfig,
  loadLibraryDb,
  removePathWithElevation,
  runElevatedPowerShell,
} from './storage';
import {
  readRuntimeTelemetry,
  SILVERIUM_PATTERNS_FILENAME,
  SILVERIUM_TELEMETRY_FILENAME,
  syncPatternsToDisk,
} from './runtimePatterns';
import * as discordRpc from './discordRpc';
import { isOverlayOpen } from './overlayWindow';
import { getStudioPipeStatus } from './studioPipe';

const execFileAsync = promisify(execFile);

const SHIPPING_PROCESS_NAME = 'SilverPalaceClient-Win64-Shipping';
const SILVERIUM_RUNTIME_ASI = 'SilveriumRuntime.asi';
const BLOCKED_OR_LEGACY_WIN64_FILES = [
  'version.dll',
  'dxgi.dll',
  'universalsigbypasser.asi',
  'sigbypasser.log',
  'everlight.asi',
  'everlight.dll',
  'aurora.asi',
  'aurora.dll',
];

const SILVERIUM_RUNTIME_RELEASE_URL =
  'https://github.com/Three2001/Silverium---open-source/releases/latest/download/SilveriumRuntime.asi';
const SILVERIUM_RUNTIME_RAW_URL =
  'https://raw.githubusercontent.com/Three2001/Silverium---open-source/main/resources/runtime/SilveriumRuntime.asi';
const ULTIMATE_ASI_LOADER_URL =
  'https://github.com/ThirteenAG/Ultimate-ASI-Loader/releases/latest/download/Ultimate-ASI-Loader_x64.zip';

const SHIELD_RETRY_DELAYS_MS = [8, 20, 45, 95, 180, 350, 700];

interface VaultAssetCacheEntry {
  mtimeMs: number;
  size: number;
  sha256: string;
}

let lastReloadAt: number | undefined;
let cachedStatus: GameLiveStatus | null = null;
let pollTimer: NodeJS.Timeout | null = null;
let launchGuardianTimer: NodeJS.Timeout | null = null;
let shieldRetryTimers: NodeJS.Timeout[] = [];
let shieldBurstScheduled = false;
let win64DirWatcher: fs.FSWatcher | null = null;
let watchedWin64Path = '';
let lastInMemoryAsiVerified = false;
let lastVerifiedPid: number | undefined;
let runningProcessMismatchPath: string | null = null;
const vaultAssetCache = new Map<string, VaultAssetCacheEntry>();

function readRpcErrorSafe(): string | undefined {
  const maybeFn = (discordRpc as { getDiscordRpcError?: () => string | undefined })
    .getDiscordRpcError;
  return typeof maybeFn === 'function' ? maybeFn() : undefined;
}

function sha256FileSync(filePath: string): string | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  } catch {
    return null;
  }
}

function getCachedVaultAssetSpec(filePath: string): VaultAssetCacheEntry | null {
  try {
    const st = fs.statSync(filePath);
    const prev = vaultAssetCache.get(filePath);
    if (prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size) {
      return prev;
    }
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
    const next: VaultAssetCacheEntry = { mtimeMs: st.mtimeMs, size: st.size, sha256 };
    vaultAssetCache.set(filePath, next);
    return next;
  } catch {
    return null;
  }
}

function isDirectoryWritableSync(dirPath: string): boolean {
  try {
    if (!fs.existsSync(dirPath)) return false;
    const probe = path.join(dirPath, `.silverium-acl-${process.pid}.tmp`);
    fs.writeFileSync(probe, 'ok', 'utf-8');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

function readLatestRuntimeTelemetry(win64Dir?: string): RuntimeTelemetryReport | null {
  const primary = readRuntimeTelemetry(win64Dir);
  const fallback = readRuntimeTelemetry(getRuntimeVaultDir());
  if (primary && fallback) {
    return (fallback.timestamp || '') > (primary.timestamp || '') ? fallback : primary;
  }
  return primary || fallback;
}

function hasVerifiedUalWinmm(dirPath: string): boolean {
  const dllHash = sha256FileSync(path.join(dirPath, 'winmm.dll'));
  const stampPath = path.join(dirPath, 'ual-winmm.sha256');
  if (!dllHash || !fs.existsSync(stampPath)) return false;
  return fs.readFileSync(stampPath, 'utf-8').trim() === dllHash;
}

function getExpectedUalWinmmHash(): string | null {
  for (const dir of [getBundledRuntimeDir(), getRuntimeVaultDir()]) {
    if (dir && hasVerifiedUalWinmm(dir)) {
      return fs.readFileSync(path.join(dir, 'ual-winmm.sha256'), 'utf-8').trim();
    }
  }
  return null;
}

function findFileRecursiveSync(
  dir: string,
  predicate: (fileName: string) => boolean
): string | null {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFileRecursiveSync(full, predicate);
      if (found) return found;
    } else if (entry.isFile() && predicate(entry.name)) {
      return full;
    }
  }
  return null;
}

async function extractZipToDir(zipPath: string, destDir: string): Promise<void> {
  ensureDirSync(destDir);
  const unpacked7za = path7za.replace('app.asar', 'app.asar.unpacked');
  const bundled7z = getBundled7zPath();
  for (const bin of [unpacked7za, path7za, bundled7z]) {
    if (!bin || !fs.existsSync(bin)) continue;
    try {
      await execFileAsync(bin, ['x', zipPath, `-o${destDir}`, '-y'], {
        windowsHide: true,
        timeout: 45000,
      });
      return;
    } catch {
      // fallback to PowerShell
    }
  }

  const zEsc = zipPath.replace(/'/g, "''");
  const dEsc = destDir.replace(/'/g, "''");
  await execFileAsync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      `Expand-Archive -LiteralPath '${zEsc}' -DestinationPath '${dEsc}' -Force`,
    ],
    { windowsHide: true, timeout: 45000 }
  );
}

async function fetchRuntimeIntoVaultIfMissing(): Promise<string | null> {
  const bundled = getBundledRuntimeDir();
  const vaultDir = getRuntimeVaultDir();
  ensureDirSync(vaultDir);

  const winmmDest = path.join(vaultDir, 'winmm.dll');
  const stampDest = path.join(vaultDir, 'ual-winmm.sha256');
  const asiDest = path.join(vaultDir, SILVERIUM_RUNTIME_ASI);

  // Always sync bundled SilveriumRuntime.asi independently of winmm.dll so app updates
  // immediately upgrade %APPDATA%\Silverium\Runtime\SilveriumRuntime.asi.
  if (
    bundled &&
    path.resolve(bundled).toLowerCase() !== path.resolve(vaultDir).toLowerCase()
  ) {
    const bundledAsi = path.join(bundled, SILVERIUM_RUNTIME_ASI);
    if (fs.existsSync(bundledAsi)) {
      const srcHash = sha256FileSync(bundledAsi);
      const dstHash = sha256FileSync(asiDest);
      if (srcHash && srcHash !== dstHash) {
        fs.copyFileSync(bundledAsi, asiDest);
      }
    }
    if (hasVerifiedUalWinmm(bundled) && !hasVerifiedUalWinmm(vaultDir)) {
      fs.copyFileSync(path.join(bundled, 'winmm.dll'), winmmDest);
      fs.copyFileSync(path.join(bundled, 'ual-winmm.sha256'), stampDest);
    }
  }

  for (const oldFile of ['version.dll', 'UniversalSigBypasser.asi']) {
    const p = path.join(vaultDir, oldFile);
    if (fs.existsSync(p)) {
      try {
        fs.unlinkSync(p);
      } catch {
        // ignore
      }
    }
  }

  if (hasVerifiedUalWinmm(vaultDir) && fs.existsSync(asiDest)) {
    return vaultDir;
  }

  const tmpDir = path.join(getTempDir(), `rt-fetch-${Date.now()}`);
  ensureDirSync(tmpDir);

  try {
    if (!hasVerifiedUalWinmm(vaultDir)) {
      const res = await fetch(ULTIMATE_ASI_LOADER_URL, {
        headers: { 'User-Agent': 'Silverium/1.5.2' },
        redirect: 'follow',
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} fetching Ultimate ASI Loader`);
      const loaderDir = path.join(tmpDir, 'loader');
      ensureDirSync(loaderDir);
      const zipPath = path.join(loaderDir, 'pkg.zip');
      fs.writeFileSync(zipPath, Buffer.from(await res.arrayBuffer()));
      await extractZipToDir(zipPath, loaderDir);

      const dinput8 = findFileRecursiveSync(
        loaderDir,
        (n) => n.toLowerCase() === 'dinput8.dll'
      );
      if (!dinput8) {
        throw new Error('dinput8.dll missing from Ultimate-ASI-Loader_x64.zip');
      }
      fs.copyFileSync(dinput8, winmmDest);
      const hash = sha256FileSync(winmmDest);
      if (hash) fs.writeFileSync(stampDest, hash, 'utf-8');
    }

    if (!fs.existsSync(asiDest)) {
      for (const candidateUrl of [SILVERIUM_RUNTIME_RAW_URL, SILVERIUM_RUNTIME_RELEASE_URL]) {
        try {
          const res = await fetch(candidateUrl, {
            headers: { 'User-Agent': 'Silverium/1.5.2' },
            redirect: 'follow',
            signal: AbortSignal.timeout(20000),
          });
          if (res.ok) {
            const buf = Buffer.from(await res.arrayBuffer());
            if (buf.length > 4096 && buf[0] === 0x4d && buf[1] === 0x5a) {
              fs.writeFileSync(asiDest, buf);
              break;
            }
          }
        } catch {
          // try next URL
        }
      }
    }
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }

  return hasVerifiedUalWinmm(vaultDir) && fs.existsSync(asiDest) ? vaultDir : null;
}

function clearShieldRetryTimers(): void {
  for (const t of shieldRetryTimers) {
    clearTimeout(t);
  }
  shieldRetryTimers = [];
  shieldBurstScheduled = false;
}

function doesTargetMatchSpec(targetPath: string, spec: VaultAssetCacheEntry, verifyHash = false): boolean {
  try {
    const st = fs.statSync(targetPath);
    if (st.size !== spec.size) return false;
    if (!verifyHash) return true;
    return sha256FileSync(targetPath) === spec.sha256;
  } catch {
    return false;
  }
}

// Fast (<1ms) synchronous restore with automatic micro-retry burst if Windows holds
// winmm.dll in DELETE_PENDING while Official Launcher's startup sweep runs.
function attemptWin64RestoreOnce(verifyHash = false): boolean {
  const cfg = loadConfig();
  if ((cfg.moddingMode || 'hybrid') !== 'hybrid') return true;
  if (cachedStatus?.running) return true;

  const win64Dir = cfg.win64PluginsPath;
  if (!win64Dir || !fs.existsSync(path.join(win64Dir, `${SHIPPING_PROCESS_NAME}.exe`))) {
    return true;
  }

  const vaultDir = getRuntimeVaultDir();
  const winmmSrc = path.join(vaultDir, 'winmm.dll');
  const asiSrc = path.join(vaultDir, SILVERIUM_RUNTIME_ASI);
  const winmmSpec = getCachedVaultAssetSpec(winmmSrc);
  const asiSpec = getCachedVaultAssetSpec(asiSrc);
  if (!winmmSpec || !asiSpec) return true;

  const winmmDst = path.join(win64Dir, 'winmm.dll');
  const asiDst = path.join(win64Dir, SILVERIUM_RUNTIME_ASI);

  const needWinmm = !doesTargetMatchSpec(winmmDst, winmmSpec, verifyHash);
  const needAsi = !doesTargetMatchSpec(asiDst, asiSpec, verifyHash);
  if (!needWinmm && !needAsi) return true;

  let allRestored = true;
  if (needWinmm) {
    try {
      fs.copyFileSync(winmmSrc, winmmDst);
    } catch {
      allRestored = false;
    }
  }
  if (needAsi) {
    try {
      fs.copyFileSync(asiSrc, asiDst);
    } catch {
      allRestored = false;
    }
  }
  return allRestored;
}

function scheduleShieldRetryBurst(): void {
  if (shieldBurstScheduled) return;
  shieldBurstScheduled = true;

  for (let i = 0; i < SHIELD_RETRY_DELAYS_MS.length; i++) {
    const isLast = i === SHIELD_RETRY_DELAYS_MS.length - 1;
    const timer = setTimeout(() => {
      const ok = attemptWin64RestoreOnce(true);
      if (ok || isLast) {
        if (ok) clearShieldRetryTimers();
        else shieldBurstScheduled = false;
      }
    }, SHIELD_RETRY_DELAYS_MS[i]);
    shieldRetryTimers.push(timer);
  }
}

function restoreWin64RuntimeInstantSync(verifyHash = false): void {
  const ok = attemptWin64RestoreOnce(verifyHash);
  if (!ok) {
    scheduleShieldRetryBurst();
  }
}

function stopWin64Watcher(): void {
  clearShieldRetryTimers();
  if (win64DirWatcher) {
    try {
      win64DirWatcher.close();
    } catch {
      // ignore
    }
    win64DirWatcher = null;
  }
  watchedWin64Path = '';
}

export function ensureWin64RuntimeWatcher(cfgInput?: SilveriumConfig): void {
  const cfg = cfgInput || loadConfig();
  if ((cfg.moddingMode || 'hybrid') !== 'hybrid') {
    stopWin64Watcher();
    return;
  }

  const win64Dir = cfg.win64PluginsPath || '';
  if (!win64Dir || !fs.existsSync(path.join(win64Dir, `${SHIPPING_PROCESS_NAME}.exe`))) {
    stopWin64Watcher();
    return;
  }

  if (win64DirWatcher && watchedWin64Path.toLowerCase() === path.resolve(win64Dir).toLowerCase()) {
    return;
  }

  stopWin64Watcher();
  try {
    watchedWin64Path = path.resolve(win64Dir);
    win64DirWatcher = fs.watch(win64Dir, (_eventType, filename) => {
      if (!filename) {
        restoreWin64RuntimeInstantSync(true);
        return;
      }
      const lower = filename.toLowerCase();
      if (lower === 'winmm.dll' || lower === SILVERIUM_RUNTIME_ASI.toLowerCase()) {
        restoreWin64RuntimeInstantSync(true);
      }
    });
  } catch {
    // ignore watcher errors
  }
}

async function deployWin64FilesAndGrantAcl(
  win64Dir: string,
  pakModsDir: string | undefined,
  filesToCopy: Array<{ src: string; dst: string }>,
  obsoletePaths: string[]
): Promise<{ ok: boolean; error?: string }> {
  const win64Writable = isDirectoryWritableSync(win64Dir);
  const pakModsTarget = pakModsDir || path.join(win64Dir, 'SilveriumMods');
  let pakModsWritable = false;
  if (win64Writable) {
    try {
      ensureDirSync(pakModsTarget);
      pakModsWritable = isDirectoryWritableSync(pakModsTarget);
    } catch {
      pakModsWritable = false;
    }
  }

  if (win64Writable && pakModsWritable) {
    try {
      for (const obs of obsoletePaths) {
        if (fs.existsSync(obs)) {
          fs.rmSync(obs, { recursive: true, force: true });
        }
      }
      for (const { src, dst } of filesToCopy) {
        const expectedHash = sha256FileSync(src);
        const currentHash = sha256FileSync(dst);
        if (!expectedHash || currentHash !== expectedHash) {
          fs.copyFileSync(src, dst);
        }
      }
      return { ok: true };
    } catch {
      // Fall through to single consolidated UAC elevation if locked/restricted
    }
  }

  const esc = (p: string) => p.replace(/'/g, "''");
  const psLines: string[] = [
    `New-Item -ItemType Directory -Path '${esc(win64Dir)}' -Force | Out-Null`,
    `New-Item -ItemType Directory -Path '${esc(pakModsTarget)}' -Force | Out-Null`,
    // Grant BUILTIN\Users (*S-1-5-32-545) Modify rights on Win64 & SilveriumMods once so
    // unelevated <1ms fs.watch shield restores winmm.dll even inside C:\Program Files!
    `& icacls.exe '${esc(win64Dir)}' /grant '*S-1-5-32-545:(OI)(CI)M' /Q | Out-Null`,
    `& icacls.exe '${esc(pakModsTarget)}' /grant '*S-1-5-32-545:(OI)(CI)M' /Q | Out-Null`,
  ];

  for (const obs of obsoletePaths) {
    psLines.push(
      `if (Test-Path -LiteralPath '${esc(obs)}') { Remove-Item -LiteralPath '${esc(obs)}' -Recurse -Force }`
    );
  }
  for (const { src, dst } of filesToCopy) {
    psLines.push(`Copy-Item -LiteralPath '${esc(src)}' -Destination '${esc(dst)}' -Force`);
  }

  const elevatedRes = await runElevatedPowerShell(psLines.join('\n'));
  if (!elevatedRes.ok) {
    // Fallback file-by-file if icacls failed on an unusual filesystem (e.g. exFAT)
    for (const obs of obsoletePaths) {
      if (fs.existsSync(obs)) {
        await removePathWithElevation(obs);
      }
    }
    for (const { src, dst } of filesToCopy) {
      const copyRes = await copyFileWithElevation(src, dst);
      if (!copyRes.ok) {
        return { ok: false, error: copyRes.error || elevatedRes.error };
      }
    }
  }
  return { ok: true };
}

export async function ensureUalLoaderDeployed(
  cfgInput?: SilveriumConfig
): Promise<{ ok: boolean; error?: string }> {
  const cfg = cfgInput || loadConfig();
  if (!cfg.win64PluginsPath) {
    return { ok: false, error: 'Win64 directory not configured.' };
  }
  if (!fs.existsSync(path.join(cfg.win64PluginsPath, `${SHIPPING_PROCESS_NAME}.exe`))) {
    return {
      ok: false,
      error:
        'SilverPalaceClient-Win64-Shipping.exe not found in configured Win64 path. Click "Locate Game Folder" in Settings.',
    };
  }

  let runtimeDir: string | null = null;
  try {
    runtimeDir = await fetchRuntimeIntoVaultIfMissing();
  } catch (err) {
    return {
      ok: false,
      error: `Could not prepare Ultimate ASI Loader: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const winmmSrc = runtimeDir ? path.join(runtimeDir, 'winmm.dll') : '';
  if (!winmmSrc || !fs.existsSync(winmmSrc)) {
    return { ok: false, error: 'winmm.dll missing from Silverium Runtime Vault.' };
  }

  const obsoletePaths: string[] = [];
  for (const obsolete of BLOCKED_OR_LEGACY_WIN64_FILES) {
    for (const candidate of [
      path.join(cfg.win64PluginsPath, obsolete),
      path.join(cfg.win64PluginsPath, 'Plugins', obsolete),
    ]) {
      if (fs.existsSync(candidate)) obsoletePaths.push(candidate);
    }
  }

  const dst = path.join(cfg.win64PluginsPath, 'winmm.dll');
  return deployWin64FilesAndGrantAcl(
    cfg.win64PluginsPath,
    cfg.ue5PakModsPath,
    [{ src: winmmSrc, dst }],
    obsoletePaths
  );
}

export function isXxmiSpmiInstalled(cfg: SilveriumConfig): boolean {
  if (!cfg.xxmiModsPath) return false;
  const spmiRoot = path.dirname(cfg.xxmiModsPath);
  const indicators = [
    path.join(spmiRoot, 'd3d11.dll'),
    path.join(spmiRoot, 'd3dx.ini'),
    path.join(spmiRoot, '3DMigoto Loader.exe'),
  ];
  return indicators.some((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  });
}

export function getPakLoaderStatus(cfgInput?: SilveriumConfig): PakLoaderStatus {
  const cfg = cfgInput || loadConfig();
  const db = loadLibraryDb(cfg);
  const pakModsEnabled = db.mods.filter(
    (m) => m.enabled && !m.suspendedByMode && m.format === 'ue5-pak'
  ).length;

  let asiLoaderFile: string | undefined;
  let sigBypassPluginFile: string | undefined;
  let hasBlockedProxyDll = false;
  let hasLegacyBypassAsi = false;
  let hasStaleWinmmDll = false;
  let hasStaleAsiBinary = false;

  if (cfg.win64PluginsPath && fs.existsSync(cfg.win64PluginsPath)) {
    try {
      const rootFiles = fs.readdirSync(cfg.win64PluginsPath);
      hasBlockedProxyDll = rootFiles.some((f) =>
        [
          'version.dll',
          'dxgi.dll',
          'everlight.asi',
          'everlight.dll',
          'aurora.asi',
          'aurora.dll',
        ].includes(f.toLowerCase())
      );
      hasLegacyBypassAsi = rootFiles.some(
        (f) => f.toLowerCase() === 'universalsigbypasser.asi'
      );

      asiLoaderFile = rootFiles.find((f) => f.toLowerCase() === 'winmm.dll');
      if (asiLoaderFile) {
        const expectedHash = getExpectedUalWinmmHash();
        const deployedHash = sha256FileSync(path.join(cfg.win64PluginsPath, asiLoaderFile));
        if (expectedHash && deployedHash !== expectedHash) {
          hasStaleWinmmDll = true;
        }
      }

      sigBypassPluginFile = rootFiles.find(
        (f) => f.toLowerCase() === SILVERIUM_RUNTIME_ASI.toLowerCase()
      );
      if (sigBypassPluginFile) {
        const vaultAsi = path.join(getRuntimeVaultDir(), SILVERIUM_RUNTIME_ASI);
        const bundledDir = getBundledRuntimeDir();
        const refAsi =
          bundledDir && fs.existsSync(path.join(bundledDir, SILVERIUM_RUNTIME_ASI))
            ? path.join(bundledDir, SILVERIUM_RUNTIME_ASI)
            : vaultAsi;
        const expectedAsiHash = sha256FileSync(refAsi);
        const deployedAsiHash = sha256FileSync(
          path.join(cfg.win64PluginsPath, sigBypassPluginFile)
        );
        if (expectedAsiHash && deployedAsiHash && expectedAsiHash !== deployedAsiHash) {
          hasStaleAsiBinary = true;
        }
      }
    } catch {
      // ignore read errors
    }
  }

  const telemetry = readLatestRuntimeTelemetry(cfg.win64PluginsPath);
  const runningPid = cachedStatus?.running ? cachedStatus.pid : undefined;
  const telemetryMatchesRunningPid = Boolean(
    runningPid && telemetry && telemetry.pid === runningPid
  );
  const verifiedForRunningPid = Boolean(
    runningPid && (lastVerifiedPid === runningPid || lastInMemoryAsiVerified || telemetryMatchesRunningPid)
  );
  const inMemoryActive = Boolean(verifiedForRunningPid);

  const fpakPatched = telemetry?.fpakPatched;
  const iostorePatched = telemetry?.iostorePatched;
  const unmountProtected = Boolean(telemetry?.unmountHooked || telemetry?.mountHooked);

  const patternMismatch = Boolean(
    telemetryMatchesRunningPid &&
      telemetry &&
      (!telemetry.fpakPatched || !telemetry.iostorePatched || !telemetry.mountHooked)
  );

  const asiLoaderPresent = Boolean(asiLoaderFile);
  const sigBypassPluginPresent = Boolean(sigBypassPluginFile);
  const gameRunningWithoutAsi = Boolean(cachedStatus?.running) && !inMemoryActive;

  const filesDeployedCleanly =
    asiLoaderPresent &&
    sigBypassPluginPresent &&
    !hasBlockedProxyDll &&
    !hasLegacyBypassAsi &&
    !hasStaleWinmmDll &&
    !hasStaleAsiBinary &&
    !runningProcessMismatchPath &&
    !gameRunningWithoutAsi;

  const canLoadUnsignedPaks = filesDeployedCleanly;

  let advice =
    inMemoryActive && !patternMismatch
      ? `Active in game memory (PID ${runningPid}) — ${telemetry?.mountedPaks ?? pakModsEnabled} .pak container(s) mounted.`
      : `winmm.dll + ${SILVERIUM_RUNTIME_ASI} staged & shielded in Binaries\\Win64 — launch via Play so mods mount automatically.`;

  if (runningProcessMismatchPath) {
    advice = `Game is running from "${runningProcessMismatchPath}" instead of your Settings path! Click "Locate Game Folder" in Settings and pick that folder.`;
  } else if (patternMismatch && telemetry) {
    advice = `SilveriumRuntime v${telemetry.runtimeVersion} attached (PID ${telemetry.pid}) — unmatched hooks: [${telemetry.unmatchedTargets.join(', ')}]. Click Updates in the sidebar.`;
  } else if (hasLegacyBypassAsi || hasBlockedProxyDll) {
    advice =
      'Conflicting proxy/Aurora file detected in Binaries\\Win64 — close game & Aurora, then click "Verify Pak Loader".';
  } else if (hasStaleWinmmDll || hasStaleAsiBinary) {
    advice =
      'Outdated runtime DLL/ASI detected in Binaries\\Win64 — close Silver Palace and click "Verify Pak Loader" to update.';
  } else if (gameRunningWithoutAsi) {
    advice =
      'Silver Palace launched without SilveriumRuntime attached. Close the game, click "Verify Pak Loader" once to unlock folder permissions, and add Binaries\\Win64 to Windows Security exclusions if Antivirus blocked .asi loading.';
  } else if (!filesDeployedCleanly) {
    advice =
      'Click "Install Pak Loader" (or Play in Modded mode) to deploy winmm.dll + SilveriumRuntime.asi into Binaries\\Win64.';
  }

  return {
    bundledRuntimeAvailable: true,
    asiLoaderPresent,
    asiLoaderFile: hasBlockedProxyDll
      ? 'Conflicting Proxy DLL (click Verify)'
      : hasStaleWinmmDll
        ? 'winmm.dll (Modified — click Verify)'
        : asiLoaderFile,
    sigBypassPluginPresent,
    sigBypassPluginFile: hasLegacyBypassAsi
      ? 'UniversalSigBypasser.asi (Outdated)'
      : hasStaleAsiBinary
        ? `${SILVERIUM_RUNTIME_ASI} (Update Ready — click Verify)`
        : sigBypassPluginFile,
    pakModsEnabled,
    canLoadUnsignedPaks,
    advice,
    runtimeVersion: telemetry?.runtimeVersion,
    fpakPatched,
    iostorePatched,
    unmountProtected,
    mountedPakCount: telemetry?.mountedPaks,
    blockedUnmountCount: telemetry?.blockedUnmounts,
    patternMismatch,
  };
}

export async function deployBundledPakRuntime(cfgInput?: SilveriumConfig): Promise<{
  ok: boolean;
  deployedFiles: string[];
  status: PakLoaderStatus;
  error?: string;
}> {
  const cfg = cfgInput || loadConfig();
  if (!cfg.win64PluginsPath) {
    return {
      ok: false,
      deployedFiles: [],
      status: getPakLoaderStatus(cfg),
      error: 'Win64 directory not configured. Click "Locate Game Folder" in Settings.',
    };
  }

  if (!fs.existsSync(path.join(cfg.win64PluginsPath, `${SHIPPING_PROCESS_NAME}.exe`))) {
    return {
      ok: false,
      deployedFiles: [],
      status: getPakLoaderStatus(cfg),
      error: `SilverPalaceClient-Win64-Shipping.exe was not found inside "${cfg.win64PluginsPath}". Go to Settings -> Locate Game Folder and select your real Silver Palace folder.`,
    };
  }

  let runtimeDir: string | null = null;
  try {
    runtimeDir = await fetchRuntimeIntoVaultIfMissing();
  } catch (err) {
    return {
      ok: false,
      deployedFiles: [],
      status: getPakLoaderStatus(cfg),
      error: `Could not prepare Silverium Pak Runtime: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!runtimeDir || !fs.existsSync(path.join(runtimeDir, SILVERIUM_RUNTIME_ASI))) {
    return {
      ok: false,
      deployedFiles: [],
      status: getPakLoaderStatus(cfg),
      error: 'SilveriumRuntime.asi was not found in resources/runtime or Runtime Vault.',
    };
  }

  const obsoletePaths: string[] = [];
  for (const obsolete of BLOCKED_OR_LEGACY_WIN64_FILES) {
    for (const candidate of [
      path.join(cfg.win64PluginsPath, obsolete),
      path.join(cfg.win64PluginsPath, 'Plugins', obsolete),
    ]) {
      if (fs.existsSync(candidate)) obsoletePaths.push(candidate);
    }
  }

  const filesToCopy: Array<{ src: string; dst: string }> = [];
  const deployedFiles: string[] = [];
  for (const fileName of ['winmm.dll', SILVERIUM_RUNTIME_ASI]) {
    const src = path.join(runtimeDir, fileName);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(cfg.win64PluginsPath, fileName);
    filesToCopy.push({ src, dst });
    deployedFiles.push(dst);
  }

  const deployRes = await deployWin64FilesAndGrantAcl(
    cfg.win64PluginsPath,
    cfg.ue5PakModsPath,
    filesToCopy,
    obsoletePaths
  );
  if (!deployRes.ok) {
    return {
      ok: false,
      deployedFiles: [],
      status: getPakLoaderStatus(cfg),
      error: deployRes.error || 'Failed to deploy Silverium Pak Runtime.',
    };
  }

  await syncPatternsToDisk(cfg);
  deployedFiles.push(path.join(cfg.win64PluginsPath, SILVERIUM_PATTERNS_FILENAME));

  ensureWin64RuntimeWatcher(cfg);
  startLaunchRuntimeGuardian();

  return {
    ok: true,
    deployedFiles,
    status: getPakLoaderStatus(cfg),
  };
}

export async function withdrawBundledPakRuntime(cfgInput?: SilveriumConfig): Promise<void> {
  if (launchGuardianTimer) {
    clearInterval(launchGuardianTimer);
    launchGuardianTimer = null;
  }
  stopWin64Watcher();

  const cfg = cfgInput || loadConfig();
  if (!cfg.win64PluginsPath || !fs.existsSync(cfg.win64PluginsPath)) return;

  const namesToClean = new Set<string>([
    'winmm.dll',
    'version.dll',
    'dxgi.dll',
    'UniversalSigBypasser.asi',
    'SigBypasser.log',
    SILVERIUM_RUNTIME_ASI,
    SILVERIUM_PATTERNS_FILENAME,
    SILVERIUM_TELEMETRY_FILENAME,
    'SilveriumRuntime.log',
    'SilveriumProbe.txt',
  ]);

  const runtimeDir = getBundledRuntimeDir();
  if (runtimeDir && fs.existsSync(runtimeDir)) {
    try {
      for (const f of fs.readdirSync(runtimeDir)) {
        if (/\.(dll|asi|ini)$/i.test(f)) namesToClean.add(f);
      }
    } catch {
      // ignore
    }
  }

  const keepWinmmForGraphics =
    cfg.moddingMode === 'xxmi-only' &&
    Boolean(cfg.graphics?.optiscalerEnabled || cfg.graphics?.reshadeEnabled);

  if (keepWinmmForGraphics) {
    namesToClean.delete('winmm.dll');
  }

  for (const name of namesToClean) {
    for (const target of [
      path.join(cfg.win64PluginsPath, name),
      path.join(cfg.win64PluginsPath, 'Plugins', name),
    ]) {
      if (fs.existsSync(target)) {
        await removePathWithElevation(target);
      }
    }
  }
}

// Persistent lightweight 250ms offline shield so winmm.dll is restored even if the user
// launches directly from Official Launcher long after opening Silverium.
function startLaunchRuntimeGuardian(): void {
  if (launchGuardianTimer) return;
  launchGuardianTimer = setInterval(() => {
    const currentCfg = loadConfig();
    if ((currentCfg.moddingMode || 'hybrid') !== 'hybrid') {
      if (launchGuardianTimer) {
        clearInterval(launchGuardianTimer);
        launchGuardianTimer = null;
      }
      return;
    }
    if (!cachedStatus?.running) {
      restoreWin64RuntimeInstantSync(false);
    }
  }, 250);
}

function buildPathsDetected(cfg: SilveriumConfig) {
  return {
    launcher: Boolean(cfg.launcherPath && fs.existsSync(cfg.launcherPath)),
    shippingExe: Boolean(cfg.shippingExePath && fs.existsSync(cfg.shippingExePath)),
    xxmiMods: Boolean(cfg.xxmiModsPath && fs.existsSync(cfg.xxmiModsPath)),
    ue5Paks: Boolean(
      cfg.ue5PakModsPath &&
        (fs.existsSync(cfg.ue5PakModsPath) || fs.existsSync(path.dirname(cfg.ue5PakModsPath)))
    ),
    ue5Config: Boolean(cfg.ue5ConfigDir && fs.existsSync(cfg.ue5ConfigDir)),
  };
}

export async function queryGameStatus(): Promise<GameLiveStatus> {
  const cfg = loadConfig();
  ensureWin64RuntimeWatcher(cfg);
  if ((cfg.moddingMode || 'hybrid') === 'hybrid') {
    startLaunchRuntimeGuardian();
  }

  let running = false;
  let pid: number | undefined;
  let asiLoadedInProcess = false;
  let detectedExePath = '';
  const zombiePids: number[] = [];

  try {
    const psCmd = `
$procs = @(Get-Process -Name '${SHIPPING_PROCESS_NAME}' -ErrorAction SilentlyContinue)
if ($procs.Count -gt 0) {
  $now = Get-Date
  $cimMap = @{}
  try {
    Get-CimInstance Win32_Process -Filter "Name='${SHIPPING_PROCESS_NAME}.exe'" -ErrorAction SilentlyContinue | ForEach-Object {
      $cimMap[[int]$_.ProcessId] = $_
    }
  } catch {}

  $active = $procs | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if (-not $active) {
    $active = $procs | Where-Object {
      $ageSec = 999
      try {
        $ageSec = ($now - $_.StartTime).TotalSeconds
      } catch {
        $cim = $cimMap[[int]$_.Id]
        if ($cim -and $cim.CreationDate) {
          $ageSec = ($now - $cim.CreationDate).TotalSeconds
        } else {
          $ageSec = 0
        }
      }
      $ageSec -lt 90
    } | Select-Object -First 1
  }
  if (-not $active -and $procs.Count -eq 1) {
    $active = $procs[0]
  }

  $zombies = $procs | Where-Object {
    $_.MainWindowHandle -eq 0 -and (-not $active -or $_.Id -ne $active.Id)
  } | ForEach-Object { $_.Id }
  $zList = ($zombies -join ',')

  if ($active) {
    $hasAsi = $false
    $exePath = ''
    try { $exePath = $active.Path } catch {}
    if (-not $exePath -and $cimMap[[int]$active.Id]) {
      $exePath = [string]$cimMap[[int]$active.Id].ExecutablePath
    }
    try {
      $mods = $active.Modules | ForEach-Object { $_.ModuleName.ToLower() }
      if ($mods -contains 'silveriumruntime.asi') {
        $hasAsi = $true
      }
    } catch {}
    Write-Output "$($active.Id)|$hasAsi|$zList|$exePath"
  } else {
    Write-Output "0|false|$zList|"
  }
}`;
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-Command', psCmd],
      { windowsHide: true, timeout: 4000 }
    );
    const trimmed = stdout.trim();
    if (trimmed) {
      const [pidPart, asiPart, zombiePart, exePart] = trimmed.split('|');
      if (zombiePart) {
        for (const z of zombiePart.split(',')) {
          const parsed = Number.parseInt(z.trim(), 10);
          if (Number.isFinite(parsed) && parsed > 0) zombiePids.push(parsed);
        }
      }
      const parsedPid = Number.parseInt(pidPart || '0', 10);
      if (parsedPid > 0) {
        running = true;
        pid = parsedPid;
        asiLoadedInProcess = asiPart?.trim().toLowerCase() === 'true';
        detectedExePath = (exePart || '').trim();
      }
    }
  } catch {
    // Process not running or PowerShell check timed out
  }

  if (!running) {
    lastVerifiedPid = undefined;
    lastInMemoryAsiVerified = false;
  }

  runningProcessMismatchPath = null;
  if (running && detectedExePath && cfg.win64PluginsPath) {
    const actualWin64 = path.resolve(path.dirname(detectedExePath)).toLowerCase();
    const configuredWin64 = path.resolve(cfg.win64PluginsPath).toLowerCase();
    if (actualWin64 !== configuredWin64) {
      runningProcessMismatchPath = path.dirname(detectedExePath);
    }
  }

  const telemetry = readLatestRuntimeTelemetry(cfg.win64PluginsPath);
  const verifiedByTelemetry = Boolean(running && pid && telemetry && telemetry.pid === pid);

  let verifiedByPipe = false;
  if (running && pid && !asiLoadedInProcess && !verifiedByTelemetry && lastVerifiedPid !== pid) {
    const pipeSt = await getStudioPipeStatus();
    if (pipeSt?.ok && (!pipeSt.pid || pipeSt.pid === pid)) {
      verifiedByPipe = true;
    }
  }

  if (running && pid && (asiLoadedInProcess || verifiedByTelemetry || verifiedByPipe)) {
    lastVerifiedPid = pid;
  }

  lastInMemoryAsiVerified = Boolean(
    running &&
      pid &&
      (lastVerifiedPid === pid || asiLoadedInProcess || verifiedByTelemetry || verifiedByPipe)
  );

  cachedStatus = {
    running,
    pid,
    zombiePids: zombiePids.length > 0 ? zombiePids : undefined,
    processName: `${SHIPPING_PROCESS_NAME}.exe`,
    pathsDetected: buildPathsDetected(cfg),
    lastReloadAt,
    spmiReady: isXxmiSpmiInstalled(cfg),
    overlayOpen: isOverlayOpen(),
    rpcConnected: discordRpc.isDiscordRpcConnected(),
    rpcError: readRpcErrorSafe(),
    moddingMode: cfg.moddingMode || 'hybrid',
  };
  cachedStatus.pakLoader = getPakLoaderStatus(cfg);
  return cachedStatus;
}

export async function killZombieProcesses(): Promise<{
  ok: boolean;
  killed: number;
  error?: string;
}> {
  try {
    const psCmd = `
$killed = 0
Get-Process -Name '${SHIPPING_PROCESS_NAME}' -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowHandle -eq 0 } |
  ForEach-Object {
    Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
    $killed++
  }
Write-Output $killed
`;
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-Command', psCmd],
      { windowsHide: true, timeout: 5000 }
    );
    const killed = Number.parseInt(stdout.trim(), 10) || 0;
    await queryGameStatus();
    return { ok: true, killed };
  } catch (err) {
    return {
      ok: false,
      killed: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function getCachedGameStatus(): GameLiveStatus {
  const cfg = loadConfig();
  return {
    running: cachedStatus?.running ?? false,
    pid: cachedStatus?.pid,
    zombiePids: cachedStatus?.zombiePids,
    processName: `${SHIPPING_PROCESS_NAME}.exe`,
    pathsDetected: buildPathsDetected(cfg),
    lastReloadAt,
    spmiReady: isXxmiSpmiInstalled(cfg),
    overlayOpen: isOverlayOpen(),
    rpcConnected: discordRpc.isDiscordRpcConnected(),
    rpcError: readRpcErrorSafe(),
    moddingMode: cfg.moddingMode || 'hybrid',
    pakLoader: getPakLoaderStatus(cfg),
  };
}

export function startGameStatusPolling(
  onUpdate: (status: GameLiveStatus) => void,
  intervalMs = 4000
): void {
  stopGameStatusPolling();
  startLaunchRuntimeGuardian();
  let lastKey = '';
  const tick = async () => {
    const status = await queryGameStatus();
    const key = JSON.stringify({
      running: status.running,
      pid: status.pid,
      zombiePids: status.zombiePids,
      pathsDetected: status.pathsDetected,
      lastReloadAt: status.lastReloadAt,
      spmiReady: status.spmiReady,
      overlayOpen: status.overlayOpen,
      rpcConnected: status.rpcConnected,
      rpcError: status.rpcError,
      moddingMode: status.moddingMode,
      pakLoader: status.pakLoader,
    });
    if (key !== lastKey) {
      lastKey = key;
      onUpdate(status);
    }
  };
  void tick();
  pollTimer = setInterval(() => {
    void tick();
  }, intervalMs);
}

export function stopGameStatusPolling(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (launchGuardianTimer) {
    clearInterval(launchGuardianTimer);
    launchGuardianTimer = null;
  }
  stopWin64Watcher();
}

export async function triggerF10Reload(
  mode?: 'postmessage' | 'sendinput',
  onStatusChange?: (status: GameLiveStatus) => void
): Promise<{ ok: boolean; method: string; error?: string }> {
  const cfg = loadConfig();
  const effectiveMode = mode || cfg.reloadKeyMode || 'postmessage';

  if (!isXxmiSpmiInstalled(cfg)) {
    const db = loadLibraryDb(cfg);
    const hasActivePak = db.mods.some(
      (m) => m.enabled && !m.suspendedByMode && m.format === 'ue5-pak'
    );
    if (hasActivePak) {
      return {
        ok: false,
        method: effectiveMode,
        error:
          'Tip: For UE5 .pak skins, toggle your new outfit ON and click "Unstuck" in the in-game menu to respawn with the new skin! (F10 is for XXMI shader mods.)',
      };
    }
  }

  const psScript =
    effectiveMode === 'sendinput'
      ? `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class SilveriumKeyPulse {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public const byte VK_F10 = 0x79;
  public const uint KEYEVENTF_KEYUP = 0x0002;
}
"@
$proc = Get-Process -Name '${SHIPPING_PROCESS_NAME}' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $proc) {
  Write-Output 'NOT_RUNNING'
  exit 0
}
[SilveriumKeyPulse]::SetForegroundWindow($proc.MainWindowHandle) | Out-Null
Start-Sleep -Milliseconds 60
[SilveriumKeyPulse]::keybd_event([SilveriumKeyPulse]::VK_F10, 0x44, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 45
[SilveriumKeyPulse]::keybd_event([SilveriumKeyPulse]::VK_F10, 0x44, [SilveriumKeyPulse]::KEYEVENTF_KEYUP, [UIntPtr]::Zero)
Write-Output 'OK'
`
      : `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class SilveriumPostMsg {
  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
  public const uint WM_KEYDOWN = 0x0100;
  public const uint WM_KEYUP = 0x0101;
  public const int VK_F10 = 0x79;
}
"@
$proc = Get-Process -Name '${SHIPPING_PROCESS_NAME}' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $proc) {
  Write-Output 'NOT_RUNNING'
  exit 0
}
$sent = [SilveriumPostMsg]::PostMessage($proc.MainWindowHandle, [SilveriumPostMsg]::WM_KEYDOWN, [IntPtr][SilveriumPostMsg]::VK_F10, [IntPtr]0x00440001)
$errCode = [System.Runtime.InteropServices.Marshal]::GetLastWin32Error()
if (-not $sent -and $errCode -eq 5) {
  Write-Output 'UIPI_BLOCKED'
  exit 0
}
Start-Sleep -Milliseconds 35
[SilveriumPostMsg]::PostMessage($proc.MainWindowHandle, [SilveriumPostMsg]::WM_KEYUP, [IntPtr][SilveriumPostMsg]::VK_F10, [IntPtr]0xC0440001) | Out-Null
Write-Output 'OK'
`;

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-Command', psScript],
      { windowsHide: true, timeout: 5000 }
    );
    const out = stdout.trim();
    if (out.includes('NOT_RUNNING')) {
      return {
        ok: false,
        method: effectiveMode,
        error: `${SHIPPING_PROCESS_NAME}.exe does not have an active game window.`,
      };
    }
    if (out.includes('UIPI_BLOCKED')) {
      return {
        ok: false,
        method: effectiveMode,
        error:
          'Windows blocked F10 because Silver Palace is running elevated. Run Silverium as Administrator.',
      };
    }
    lastReloadAt = Date.now();
    if (onStatusChange) {
      onStatusChange(getCachedGameStatus());
    }
    return { ok: true, method: effectiveMode };
  } catch (err) {
    return {
      ok: false,
      method: effectiveMode,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function findXxmiExecutable(cfg: SilveriumConfig): string {
  const appData = process.env.APPDATA || '';
  const candidates = [
    cfg.xxmiLauncherExePath || '',
    appData ? path.join(appData, 'XXMI Launcher', 'Resources', 'Bin', 'XXMI Launcher.exe') : '',
    path.resolve(cfg.xxmiModsPath, '..', '..', 'Resources', 'Bin', 'XXMI Launcher.exe'),
    path.resolve(cfg.xxmiModsPath, '..', '..', 'XXMI Launcher.exe'),
    path.resolve(cfg.xxmiModsPath, '..', 'XXMI Launcher.exe'),
    path.resolve(cfg.xxmiModsPath, '..', '3DMigoto Loader.exe'),
  ];
  return candidates.find((c) => Boolean(c) && fs.existsSync(c)) || '';
}

function findClientExecutable(cfg: SilveriumConfig): string {
  if (cfg.gameClientExePath && fs.existsSync(cfg.gameClientExePath)) {
    return cfg.gameClientExePath;
  }
  if (cfg.shippingExePath && fs.existsSync(cfg.shippingExePath)) {
    return cfg.shippingExePath;
  }
  return '';
}

export async function launchGame(target?: LaunchTarget): Promise<{
  ok: boolean;
  launchedExe?: string;
  usedTarget?: LaunchTarget;
  note?: string;
  error?: string;
}> {
  const cfg = loadConfig();
  const requested: LaunchTarget = target || cfg.preferredLaunchTarget || 'auto';
  const mode = cfg.moddingMode || 'hybrid';
  const spmiReady = isXxmiSpmiInstalled(cfg);
  const xxmiExe = findXxmiExecutable(cfg);
  const clientExe = findClientExecutable(cfg);
  const launcherExe = cfg.launcherPath && fs.existsSync(cfg.launcherPath) ? cfg.launcherPath : '';
  const customArgs = (cfg.customLaunchArgs || '').trim();

  if (mode === 'hybrid') {
    await deployBundledPakRuntime(cfg);
    ensureWin64RuntimeWatcher(cfg);
    startLaunchRuntimeGuardian();
  } else if (
    mode === 'xxmi-only' &&
    Boolean(cfg.graphics?.optiscalerEnabled || cfg.graphics?.reshadeEnabled)
  ) {
    await ensureUalLoaderDeployed(cfg);
  }

  let usedTarget: LaunchTarget = requested;
  let exePath = '';
  let args = customArgs;
  let note: string | undefined;

  if (requested === 'auto') {
    if (mode !== 'safe' && spmiReady && xxmiExe) {
      usedTarget = 'xxmi';
      exePath = xxmiExe;
      args = customArgs || '--nogui --xxmi SPMI';
    } else if (launcherExe) {
      usedTarget = 'launcher';
      exePath = launcherExe;
      args = customArgs || '--from-shortcut';
      note =
        mode === 'safe'
          ? 'Opened Official Launcher (Safe Mode — 0 mod files on disk).'
          : 'Pak Loader shielded & active! Keep Silverium open and click Start Game in the Official Launcher.';
    } else if (clientExe) {
      return {
        ok: false,
        error:
          'Official Launcher.exe was not found. Browse to Launcher.exe in Settings so Silver Palace launches with a valid login session token.',
      };
    }
  } else if (requested === 'launcher') {
    if (launcherExe) {
      usedTarget = 'launcher';
      exePath = launcherExe;
      args = customArgs || '--from-shortcut';
    } else {
      return {
        ok: false,
        error: 'Official Launcher.exe not found. Select Launcher.exe in Settings -> Game Paths.',
      };
    }
  } else if (requested === 'xxmi') {
    if (xxmiExe) {
      usedTarget = 'xxmi';
      exePath = xxmiExe;
      if (spmiReady && !customArgs) {
        args = '--nogui --xxmi SPMI';
      } else if (!spmiReady) {
        note = 'Opened XXMI Launcher — SPMI importer is not installed yet.';
      }
    } else {
      return {
        ok: false,
        error: 'XXMI Launcher.exe not found. Check your XXMI path in Settings.',
      };
    }
  } else if (requested === 'client') {
    if (clientExe) {
      usedTarget = 'client';
      exePath = clientExe;
      note =
        'Launched SilverPalaceClient.exe directly — note: client closes unless passed an active Launcher session token.';
    }
  }

  if (!exePath || !fs.existsSync(exePath)) {
    return {
      ok: false,
      error: `Executable not found for "${requested}". Click "Re-Detect All Paths" or "Browse .exe" in Settings.`,
    };
  }

  const esc = (s: string) => s.replace(/'/g, "''");
  const workDir = path.dirname(exePath);
  const procStem = path.basename(exePath, path.extname(exePath));

  const psCmd = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class SilveriumWindowWake {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);

  public static bool WakeProcessWindows(uint targetPid) {
    bool woke = false;
    EnumWindows((hWnd, lParam) => {
      uint pid;
      GetWindowThreadProcessId(hWnd, out pid);
      if (pid == targetPid && GetWindowTextLength(hWnd) > 0) {
        ShowWindowAsync(hWnd, 9);
        SetForegroundWindow(hWnd);
        woke = true;
      }
      return true;
    }, IntPtr.Zero);
    return woke;
  }
}
"@
$existing = Get-Process -Name '${esc(procStem)}' -ErrorAction SilentlyContinue
foreach ($p in $existing) {
  if ($p.MainWindowHandle -ne 0) {
    [SilveriumWindowWake]::ShowWindowAsync($p.MainWindowHandle, 9) | Out-Null
    [SilveriumWindowWake]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
  } else {
    [SilveriumWindowWake]::WakeProcessWindows([uint32]$p.Id) | Out-Null
  }
}
${
  args
    ? `Start-Process -FilePath '${esc(exePath)}' -WorkingDirectory '${esc(workDir)}' -ArgumentList '${esc(args)}'`
    : `Start-Process -FilePath '${esc(exePath)}' -WorkingDirectory '${esc(workDir)}'`
}
`;

  try {
    await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psCmd], {
      windowsHide: true,
      timeout: 15000,
    });
    return {
      ok: true,
      launchedExe: path.basename(exePath),
      usedTarget,
      note,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/cancel|elevation|740|access is denied/i.test(msg)) {
      return {
        ok: false,
        error: 'Launch cancelled or blocked by UAC.',
      };
    }
    return {
      ok: false,
      error: msg,
    };
  }
}