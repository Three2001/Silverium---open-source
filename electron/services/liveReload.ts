import { shell } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { path7za } from '7zip-bin';
import type {
  FullRepairReport,
  GameLiveStatus,
  LaunchTarget,
  PakLoaderDiagnosticCode,
  PakLoaderStatus,
  RuntimeTelemetryReport,
  SilveriumConfig,
} from '../../src/shared/types';
import {
  copyFileWithElevation,
  detectSilverPalacePaths,
  discoverBoundSilverPalaceGameRoots,
  ensureDirSync,
  getBundled7zPath,
  getBundledRuntimeDir,
  getRuntimeVaultDir,
  getTempDir,
  loadConfig,
  loadLibraryDb,
  locateGameRoot,
  removePathWithElevation,
  runElevatedPowerShell,
  saveConfig,
} from './storage';
import {
  readRuntimeTelemetry,
  SILVERIUM_PATTERNS_FILENAME,
  SILVERIUM_TELEMETRY_FILENAME,
  syncPatternsToDisk,
} from './runtimePatterns';
import * as discordRpc from './discordRpc';
import { isOverlayOpen } from './overlayWindow';
import { getStudioPipeStatus, sendStudioKeyPulse } from './studioPipe';
import { ensureLiveGraphicsInisSafe, syncGraphicsStackForMode } from './graphicsEnhancer';
import {
  buildEpicLaunchUri,
  discoverWindowsEpicSilverPalace,
  isEpicGameInstall,
  isWindowsEpicLauncherInstalled,
  SILVER_PALACE_EPIC_APP_ID,
} from './epicSupport';
import {
  applyWinePrefixDllOverrides,
  detectLinuxRunners,
  ensureExecutableBit,
  extractArchiveLinux,
  forceCloseLinuxSilverPalaceProcesses,
  inferWinePrefixFromPath,
  IS_LINUX,
  IS_WINDOWS,
  killLinuxZombieProcesses,
  launchGameOnLinux,
  pulseLinuxKeyFallback,
  queryLinuxWineGameProcess,
  WINE_OVERRIDABLE_PROXY_DLLS,
} from './linuxSupport';
import type { LinuxDetectedRunner } from '../../src/shared/types';

const execFileAsync = promisify(execFile);

const SHIPPING_PROCESS_NAME = 'SilverPalaceClient-Win64-Shipping';
const SILVERIUM_RUNTIME_ASI = 'SilveriumRuntime.asi';
const RUNTIME_LOCAL_CACHE_DIRNAME = '.silverium-runtime';
const BURST_SHIELD_INTERVAL_MS = 25;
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
const HEADLESS_STARTUP_GRACE_MS = 90_000;
const MIN_STARTUP_GRACE_MS = 25_000;

interface VaultAssetCacheEntry {
  mtimeMs: number;
  size: number;
  sha256: string;
}

let lastReloadAt: number | undefined;
let cachedStatus: GameLiveStatus | null = null;
let pollTimer: NodeJS.Timeout | null = null;
let launchGuardianTimer: NodeJS.Timeout | null = null;
let burstShieldTimer: NodeJS.Timeout | null = null;
let burstShieldUntilMs = 0;
let shieldRetryTimers: NodeJS.Timeout[] = [];
let shieldBurstScheduled = false;
let win64DirWatcher: fs.FSWatcher | null = null;
let watchedWin64Path = '';
let lastInMemoryAsiVerified = false;
let lastVerifiedPid: number | undefined;
let lastLoadedWinmmSource: 'win64' | 'system32' | 'none' | 'unknown' = 'unknown';
let activeProcessHasWindow = false;
let activeProcessAgeMs = 0;
let runningProcessMismatchPath: string | null = null;
let lastObservedMismatchWin64: string | null = null;
let autoHealedFromGhostPath = false;
let smartAppControlCache: { checkedAt: number; enforced: boolean } | null = null;
let processElevatedCache: boolean | null = null;
let bundledVaultSyncStamp = '';
const observedPidFirstSeenMs = new Map<number, number>();
const vaultAssetCache = new Map<string, VaultAssetCacheEntry>();
let cachedLinuxRunners: { fetchedAt: number; prefix: string; list: LinuxDetectedRunner[] } | null = null;

function getCachedLinuxRunners(winePrefix?: string): LinuxDetectedRunner[] | undefined {
  if (!IS_LINUX) return undefined;
  const key = winePrefix || '';
  if (
    cachedLinuxRunners &&
    cachedLinuxRunners.prefix === key &&
    Date.now() - cachedLinuxRunners.fetchedAt < 30_000
  ) {
    return cachedLinuxRunners.list;
  }
  const list = detectLinuxRunners(winePrefix);
  cachedLinuxRunners = { fetchedAt: Date.now(), prefix: key, list };
  return list;
}

function getEpicStatusFields(cfg: SilveriumConfig): {
  epicDetected: boolean;
  epicAppName?: string;
} {
  const detected =
    isEpicGameInstall(cfg) || (IS_WINDOWS && Boolean(discoverWindowsEpicSilverPalace()));
  const appName = cfg.epicAppName || (detected ? SILVER_PALACE_EPIC_APP_ID : undefined);
  return { epicDetected: detected, ...(appName ? { epicAppName: appName } : {}) };
}

function isTelemetryFreshForRunningProcess(telemetry: RuntimeTelemetryReport | null): boolean {
  if (!telemetry || !telemetry.timestamp) return false;
  const ts = Date.parse(telemetry.timestamp);
  if (!Number.isFinite(ts)) return false;
  const maxAgeMs = Math.max(activeProcessAgeMs + 30_000, 120_000);
  return Date.now() - ts <= maxAgeMs;
}

function readRpcErrorSafe(): string | undefined {
  const maybeFn = (discordRpc as { getDiscordRpcError?: () => string | undefined })
    .getDiscordRpcError;
  return typeof maybeFn === 'function' ? maybeFn() : undefined;
}

function encodePowerShellCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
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

function stripZoneIdentifierSync(filePath: string): void {
  if (!IS_WINDOWS) return;
  try {
    fs.unlinkSync(`${filePath}:Zone.Identifier`);
  } catch {
    // stream does not exist or filesystem does not support ADS
  }
}

function isCurrentProcessElevatedSync(): boolean {
  if (!IS_WINDOWS) return false;
  if (processElevatedCache !== null) return processElevatedCache;
  try {
    execFileSync('net.exe', ['session'], { windowsHide: true, timeout: 1500, stdio: 'ignore' });
    processElevatedCache = true;
  } catch {
    processElevatedCache = false;
  }
  return processElevatedCache;
}

function checkSmartAppControlEnforcedSync(forceFresh = false): boolean {
  if (!IS_WINDOWS) return false;
  if (
    !forceFresh &&
    smartAppControlCache &&
    Date.now() - smartAppControlCache.checkedAt < 30_000
  ) {
    return smartAppControlCache.enforced;
  }
  let enforced = false;
  try {
    const out = execFileSync(
      'reg.exe',
      [
        'query',
        'HKLM\\SYSTEM\\CurrentControlSet\\Control\\CI\\Policy',
        '/v',
        'VerifiedAndReputablePolicyState',
      ],
      { windowsHide: true, timeout: 1500, encoding: 'utf-8' }
    );
    const match = out.match(/VerifiedAndReputablePolicyState\s+REG_DWORD\s+0x([0-9a-f]+)/i);
    if (match && Number.parseInt(match[1], 16) === 1) {
      enforced = true;
    }
  } catch {
    enforced = false;
  }
  smartAppControlCache = { checkedAt: Date.now(), enforced };
  return enforced;
}

function copyFileAtomicSync(srcPath: string, dstPath: string): void {
  ensureDirSync(path.dirname(dstPath));
  const tmpPath = `${dstPath}.tmp.${process.pid}`;
  fs.copyFileSync(srcPath, tmpPath);
  stripZoneIdentifierSync(tmpPath);
  try {
    if (fs.existsSync(dstPath)) fs.chmodSync(dstPath, 0o666);
  } catch {
    // ignore
  }
  fs.renameSync(tmpPath, dstPath);
  stripZoneIdentifierSync(dstPath);
}

function syncBundledRuntimeToVaultSync(forceFresh = false): void {
  try {
    const bundled = getBundledRuntimeDir();
    const vaultDir = getRuntimeVaultDir();
    if (
      !bundled ||
      path.resolve(bundled).toLowerCase() === path.resolve(vaultDir).toLowerCase()
    ) {
      return;
    }

    const bundledAsi = path.join(bundled, SILVERIUM_RUNTIME_ASI);
    const bundledWinmm = path.join(bundled, 'winmm.dll');
    const statStamp = (p: string) => {
      try {
        const s = fs.statSync(p);
        return `${s.size}:${s.mtimeMs}`;
      } catch {
        return 'missing';
      }
    };
    const stamp = `${statStamp(bundledAsi)}|${statStamp(bundledWinmm)}|${statStamp(
      path.join(vaultDir, SILVERIUM_RUNTIME_ASI)
    )}|${statStamp(path.join(vaultDir, 'winmm.dll'))}`;
    if (!forceFresh && stamp === bundledVaultSyncStamp) return;

    ensureDirSync(vaultDir);
    let updated = false;

    const asiDest = path.join(vaultDir, SILVERIUM_RUNTIME_ASI);
    if (fs.existsSync(bundledAsi)) {
      const srcHash = sha256FileSync(bundledAsi)?.toLowerCase();
      const dstHash = sha256FileSync(asiDest)?.toLowerCase();
      if (srcHash && srcHash !== dstHash) {
        copyFileAtomicSync(bundledAsi, asiDest);
        updated = true;
      }
    }

    const winmmDest = path.join(vaultDir, 'winmm.dll');
    const stampDest = path.join(vaultDir, 'ual-winmm.sha256');
    if (hasVerifiedUalWinmm(bundled)) {
      const srcWinmmHash = sha256FileSync(bundledWinmm)?.toLowerCase();
      const dstWinmmHash = sha256FileSync(winmmDest)?.toLowerCase();
      if (srcWinmmHash && (srcWinmmHash !== dstWinmmHash || !hasVerifiedUalWinmm(vaultDir))) {
        copyFileAtomicSync(bundledWinmm, winmmDest);
        const tmpStamp = `${stampDest}.tmp.${process.pid}`;
        fs.writeFileSync(tmpStamp, srcWinmmHash, 'utf-8');
        fs.renameSync(tmpStamp, stampDest);
        updated = true;
      }
    }

    if (updated) {
      vaultAssetCache.clear();
    }
    bundledVaultSyncStamp = `${statStamp(bundledAsi)}|${statStamp(bundledWinmm)}|${statStamp(
      asiDest
    )}|${statStamp(winmmDest)}`;
  } catch {
    // non-fatal; async fetch path handles missing files
  }
}

function stageSameVolumeRuntimeCacheSync(
  win64Dir: string,
  vaultDir: string
): { winmmCache: string; asiCache: string } | null {
  try {
    const cacheDir = path.join(win64Dir, RUNTIME_LOCAL_CACHE_DIRNAME);
    ensureDirSync(cacheDir);
    const winmmSrc = path.join(vaultDir, 'winmm.dll');
    const asiSrc = path.join(vaultDir, SILVERIUM_RUNTIME_ASI);
    const winmmSpec = getCachedVaultAssetSpec(winmmSrc);
    const asiSpec = getCachedVaultAssetSpec(asiSrc);
    if (!winmmSpec || !asiSpec) return null;

    const winmmCache = path.join(cacheDir, 'winmm.dll');
    const asiCache = path.join(cacheDir, SILVERIUM_RUNTIME_ASI);

    if (!doesTargetMatchSpec(winmmCache, winmmSpec, false)) {
      copyFileAtomicSync(winmmSrc, winmmCache);
    }
    if (!doesTargetMatchSpec(asiCache, asiSpec, false)) {
      copyFileAtomicSync(asiSrc, asiCache);
    }
    return { winmmCache, asiCache };
  } catch {
    return null;
  }
}

function restoreFileViaHardlinkOrAtomicRenameSync(
  cacheSrc: string | null,
  vaultSrc: string,
  dstPath: string
): boolean {
  try {
    try {
      if (fs.existsSync(dstPath)) {
        fs.chmodSync(dstPath, 0o666);
        fs.unlinkSync(dstPath);
      }
    } catch {
      // ignore if already gone; linkSync/renameSync below handles or reports
    }
    if (cacheSrc && fs.existsSync(cacheSrc)) {
      try {
        fs.linkSync(cacheSrc, dstPath);
        return true;
      } catch {
        // fall through to atomic temp copy + rename (e.g. exFAT/FAT32 or EEXIST)
      }
    }
    const source = cacheSrc && fs.existsSync(cacheSrc) ? cacheSrc : vaultSrc;
    copyFileAtomicSync(source, dstPath);
    return true;
  } catch {
    return false;
  }
}

function stripZoneIdentifiersInDirSync(dirPath: string): void {
  try {
    if (!fs.existsSync(dirPath)) return;
    for (const entry of fs.readdirSync(dirPath)) {
      if (/\.(dll|asi)$/i.test(entry)) {
        stripZoneIdentifierSync(path.join(dirPath, entry));
      }
    }
  } catch {
    // ignore
  }
}

function findBoundLauncherMismatchWin64(cfg: SilveriumConfig): string | null {
  if (!IS_WINDOWS || !cfg.win64PluginsPath) return null;
  try {
    const boundRoots = discoverBoundSilverPalaceGameRoots(
      cfg.launcherPath ? [cfg.launcherPath] : []
    );
    const configuredLower = path.resolve(cfg.win64PluginsPath).toLowerCase();
    for (const root of boundRoots) {
      const candidateWin64 = path.join(root, 'SilverPalace', 'Binaries', 'Win64');
      if (
        path.resolve(candidateWin64).toLowerCase() !== configuredLower &&
        fs.existsSync(path.join(candidateWin64, `${SHIPPING_PROCESS_NAME}.exe`))
      ) {
        return candidateWin64;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function readLatestRuntimeTelemetry(
  win64Dir?: string,
  targetPid?: number
): RuntimeTelemetryReport | null {
  const primary = readRuntimeTelemetry(win64Dir);
  const fallback = readRuntimeTelemetry(getRuntimeVaultDir());
  if (targetPid) {
    if (primary && primary.pid === targetPid) return primary;
    if (fallback && fallback.pid === targetPid) return fallback;
  }
  if (primary && fallback) {
    return (fallback.timestamp || '') > (primary.timestamp || '') ? fallback : primary;
  }
  return primary || fallback;
}

function hasVerifiedUalWinmm(dirPath: string): boolean {
  const dllHash = sha256FileSync(path.join(dirPath, 'winmm.dll'));
  const stampPath = path.join(dirPath, 'ual-winmm.sha256');
  if (!dllHash || !fs.existsSync(stampPath)) return false;
  return fs.readFileSync(stampPath, 'utf-8').trim().toLowerCase() === dllHash.toLowerCase();
}

function getTrustedUalWinmmHashes(): Set<string> {
  const trusted = new Set<string>();
  for (const dir of [getBundledRuntimeDir(), getRuntimeVaultDir()]) {
    if (!dir) continue;
    const stampPath = path.join(dir, 'ual-winmm.sha256');
    const dllPath = path.join(dir, 'winmm.dll');
    try {
      if (fs.existsSync(stampPath)) {
        const stamp = fs.readFileSync(stampPath, 'utf-8').trim().toLowerCase();
        if (stamp) trusted.add(stamp);
      }
      const dllHash = sha256FileSync(dllPath);
      if (dllHash && hasVerifiedUalWinmm(dir)) {
        trusted.add(dllHash.toLowerCase());
      }
    } catch {
      // ignore
    }
  }
  return trusted;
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
  if (!IS_WINDOWS) {
    await extractArchiveLinux(
      zipPath,
      destDir,
      [unpacked7za, path7za, bundled7z].filter((p): p is string => Boolean(p))
    );
    return;
  }
  for (const bin of [unpacked7za, path7za, bundled7z]) {
    if (!bin || !fs.existsSync(bin)) continue;
    ensureExecutableBit(bin);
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
  const encoded = encodePowerShellCommand(
    `Expand-Archive -LiteralPath '${zEsc}' -DestinationPath '${dEsc}' -Force`
  );
  await execFileAsync('powershell.exe', ['-NoProfile', '-EncodedCommand', encoded], {
    windowsHide: true,
    timeout: 45000,
  });
}

async function fetchRuntimeIntoVaultIfMissing(): Promise<string | null> {
  syncBundledRuntimeToVaultSync(true);
  const vaultDir = getRuntimeVaultDir();
  ensureDirSync(vaultDir);

  const winmmDest = path.join(vaultDir, 'winmm.dll');
  const stampDest = path.join(vaultDir, 'ual-winmm.sha256');
  const asiDest = path.join(vaultDir, SILVERIUM_RUNTIME_ASI);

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
    vaultAssetCache.clear();
    return vaultDir;
  }

  const tmpDir = path.join(getTempDir(), `rt-fetch-${Date.now()}`);
  ensureDirSync(tmpDir);

  try {
    if (!hasVerifiedUalWinmm(vaultDir)) {
      const res = await fetch(ULTIMATE_ASI_LOADER_URL, {
        headers: { 'User-Agent': 'Silverium/1.7.1' },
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
      const hash = sha256FileSync(winmmDest)?.toLowerCase();
      if (hash) fs.writeFileSync(stampDest, hash, 'utf-8');
    }

    if (!fs.existsSync(asiDest)) {
      for (const candidateUrl of [SILVERIUM_RUNTIME_RAW_URL, SILVERIUM_RUNTIME_RELEASE_URL]) {
        try {
          const res = await fetch(candidateUrl, {
            headers: { 'User-Agent': 'Silverium/1.7.1' },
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

  vaultAssetCache.clear();
  return hasVerifiedUalWinmm(vaultDir) && fs.existsSync(asiDest) ? vaultDir : null;
}

function clearShieldRetryTimers(): void {
  for (const t of shieldRetryTimers) {
    clearTimeout(t);
  }
  shieldRetryTimers = [];
  shieldBurstScheduled = false;
}

function doesTargetMatchSpec(
  targetPath: string,
  spec: VaultAssetCacheEntry,
  verifyHash = false
): boolean {
  try {
    const st = fs.statSync(targetPath);
    if (st.size !== spec.size) return false;
    if (!verifyHash) return true;
    return sha256FileSync(targetPath)?.toLowerCase() === spec.sha256.toLowerCase();
  } catch {
    return false;
  }
}

function attemptWin64RestoreOnce(verifyHash = false): boolean {
  const cfg = loadConfig();
  if ((cfg.moddingMode || 'hybrid') !== 'hybrid') return true;
  if (cachedStatus?.running && lastInMemoryAsiVerified) return true;

  const win64Dir = cfg.win64PluginsPath;
  if (!win64Dir || !fs.existsSync(path.join(win64Dir, `${SHIPPING_PROCESS_NAME}.exe`))) {
    return true;
  }

  syncBundledRuntimeToVaultSync(false);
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

  const cached = stageSameVolumeRuntimeCacheSync(win64Dir, vaultDir);
  let allRestored = true;
  if (needWinmm) {
    if (!restoreFileViaHardlinkOrAtomicRenameSync(cached?.winmmCache || null, winmmSrc, winmmDst)) {
      allRestored = false;
    }
  }
  if (needAsi) {
    if (!restoreFileViaHardlinkOrAtomicRenameSync(cached?.asiCache || null, asiSrc, asiDst)) {
      allRestored = false;
    }
  }
  return allRestored;
}

function stopPreLaunchBurstShield(): void {
  if (burstShieldTimer) {
    clearInterval(burstShieldTimer);
    burstShieldTimer = null;
  }
  burstShieldUntilMs = 0;
}

function activatePreLaunchBurstShield(durationMs = 60_000): void {
  const targetUntil = Date.now() + durationMs;
  if (targetUntil > burstShieldUntilMs) {
    burstShieldUntilMs = targetUntil;
  }
  if (burstShieldTimer) return;
  burstShieldTimer = setInterval(() => {
    if (Date.now() > burstShieldUntilMs || (cachedStatus?.running && lastInMemoryAsiVerified)) {
      stopPreLaunchBurstShield();
      return;
    }
    const cfg = loadConfig();
    if ((cfg.moddingMode || 'hybrid') !== 'hybrid') {
      stopPreLaunchBurstShield();
      return;
    }
    attemptWin64RestoreOnce(false);
  }, BURST_SHIELD_INTERVAL_MS);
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
  obsoletePaths: string[],
  options?: { fullRepair?: boolean }
): Promise<{ ok: boolean; error?: string; defenderExcluded?: boolean }> {
  const pakModsTarget = pakModsDir || path.join(win64Dir, 'SilveriumMods');
  const dotLocalPath = path.join(win64Dir, `${SHIPPING_PROCESS_NAME}.exe.local`);
  const cleanupPaths = [...obsoletePaths];
  if (fs.existsSync(dotLocalPath)) {
    cleanupPaths.push(dotLocalPath);
  }

  const isElevated = isCurrentProcessElevatedSync();
  const fullRepair = Boolean(options?.fullRepair);
  let defenderExcluded = false;

  if (isElevated) {
    try {
      ensureDirSync(win64Dir);
      ensureDirSync(pakModsTarget);
      const cacheDir = path.join(win64Dir, RUNTIME_LOCAL_CACHE_DIRNAME);
      ensureDirSync(cacheDir);

      for (const obs of cleanupPaths) {
        if (fs.existsSync(obs)) {
          fs.rmSync(obs, { recursive: true, force: true });
        }
      }

      const cached = stageSameVolumeRuntimeCacheSync(win64Dir, getRuntimeVaultDir());
      for (const { src, dst } of filesToCopy) {
        const baseLower = path.basename(dst).toLowerCase();
        const cacheSrc =
          baseLower === 'winmm.dll'
            ? cached?.winmmCache || null
            : baseLower === SILVERIUM_RUNTIME_ASI.toLowerCase()
              ? cached?.asiCache || null
              : null;
        if (!restoreFileViaHardlinkOrAtomicRenameSync(cacheSrc, src, dst)) {
          throw new Error(`Could not write ${path.basename(dst)} to ${win64Dir}`);
        }
      }

      stripZoneIdentifiersInDirSync(win64Dir);
      stripZoneIdentifiersInDirSync(cacheDir);

      for (const dir of [win64Dir, pakModsTarget]) {
        try {
          await execFileAsync('icacls.exe', [dir, '/grant', '*S-1-5-32-545:(OI)(CI)M', '/Q'], {
            windowsHide: true,
            timeout: 8000,
          });
        } catch {
          // best-effort ACL update
        }
      }

      if (fullRepair) {
        const esc = (p: string) => p.replace(/'/g, "''");
        try {
          await execFileAsync(
            'powershell.exe',
            [
              '-NoProfile',
              '-EncodedCommand',
              encodePowerShellCommand(
                `Add-MpPreference -ExclusionPath '${esc(win64Dir)}' -ErrorAction Stop`
              ),
            ],
            { windowsHide: true, timeout: 5000 }
          );
          defenderExcluded = true;
        } catch {
          defenderExcluded = false;
        }
      }
      return { ok: true, defenderExcluded };
    } catch {
      // fall through to elevated PowerShell script
    }
  }

  const win64Writable = isDirectoryWritableSync(win64Dir);
  let pakModsWritable = false;
  if (win64Writable) {
    try {
      ensureDirSync(pakModsTarget);
      pakModsWritable = isDirectoryWritableSync(pakModsTarget);
    } catch {
      pakModsWritable = false;
    }
  }

  if ((!IS_WINDOWS || !fullRepair) && win64Writable && pakModsWritable) {
    try {
      for (const obs of cleanupPaths) {
        if (fs.existsSync(obs)) {
          fs.rmSync(obs, { recursive: true, force: true });
        }
      }
      const cached = stageSameVolumeRuntimeCacheSync(win64Dir, getRuntimeVaultDir());
      for (const { src, dst } of filesToCopy) {
        const baseLower = path.basename(dst).toLowerCase();
        const cacheSrc =
          baseLower === 'winmm.dll'
            ? cached?.winmmCache || null
            : baseLower === SILVERIUM_RUNTIME_ASI.toLowerCase()
              ? cached?.asiCache || null
              : null;
        if (!restoreFileViaHardlinkOrAtomicRenameSync(cacheSrc, src, dst)) {
          throw new Error(`Could not write ${path.basename(dst)} to ${win64Dir}`);
        }
      }
      stripZoneIdentifiersInDirSync(win64Dir);
      return { ok: true, defenderExcluded: false };
    } catch (err) {
      if (!IS_WINDOWS) {
        return {
          ok: false,
          error: `Could not deploy runtime files to "${win64Dir}": ${err instanceof Error ? err.message : String(err)}`,
        };
      }
      // fall through to elevated deploy
    }
  }

  if (!IS_WINDOWS) {
    return {
      ok: false,
      error: `Win64 directory "${win64Dir}" is not writable. Check folder ownership and permissions.`,
    };
  }

  const esc = (p: string) => p.replace(/'/g, "''");
  const cacheDir = path.join(win64Dir, RUNTIME_LOCAL_CACHE_DIRNAME);
  const psLines: string[] = [
    `[System.IO.Directory]::CreateDirectory('${esc(win64Dir)}') | Out-Null`,
    `[System.IO.Directory]::CreateDirectory('${esc(pakModsTarget)}') | Out-Null`,
    `[System.IO.Directory]::CreateDirectory('${esc(cacheDir)}') | Out-Null`,
    `& icacls.exe '${esc(win64Dir)}' /grant '*S-1-5-32-545:(OI)(CI)M' /Q | Out-Null`,
    `& icacls.exe '${esc(pakModsTarget)}' /grant '*S-1-5-32-545:(OI)(CI)M' /Q | Out-Null`,
  ];

  for (const obs of cleanupPaths) {
    psLines.push(
      `if (Test-Path -LiteralPath '${esc(obs)}') { Remove-Item -LiteralPath '${esc(obs)}' -Recurse -Force }`
    );
  }
  for (const { src, dst } of filesToCopy) {
    const cacheDst = path.join(cacheDir, path.basename(dst));
    psLines.push(`Copy-Item -LiteralPath '${esc(src)}' -Destination '${esc(cacheDst)}' -Force`);
    psLines.push(`Copy-Item -LiteralPath '${esc(src)}' -Destination '${esc(dst)}' -Force`);
  }
  psLines.push(
    `Get-ChildItem -LiteralPath '${esc(win64Dir)}' -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in '.dll','.asi' } | ForEach-Object { try { Unblock-File -LiteralPath $_.FullName -ErrorAction SilentlyContinue } catch {} }`,
    `Get-ChildItem -LiteralPath '${esc(cacheDir)}' -File -ErrorAction SilentlyContinue | ForEach-Object { try { Unblock-File -LiteralPath $_.FullName -ErrorAction SilentlyContinue } catch {} }`
  );
  if (fullRepair) {
    psLines.push(
      `try { Add-MpPreference -ExclusionPath '${esc(win64Dir)}' -ErrorAction Stop } catch {}`
    );
  }

  const elevatedRes = await runElevatedPowerShell(psLines.join('\n'));
  if (!elevatedRes.ok) {
    for (const obs of cleanupPaths) {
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
  return { ok: true, defenderExcluded: false };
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
  const deployRes = await deployWin64FilesAndGrantAcl(
    cfg.win64PluginsPath,
    cfg.ue5PakModsPath,
    [{ src: winmmSrc, dst }],
    obsoletePaths
  );
  if (deployRes.ok && IS_LINUX) {
    const prefix =
      cfg.linuxRunner?.winePrefix ||
      inferWinePrefixFromPath(cfg.win64PluginsPath) ||
      inferWinePrefixFromPath(cfg.launcherPath);
    await applyWinePrefixDllOverrides(prefix, ['winmm'], cfg.linuxRunner?.protonOrWineBinary);
  }
  return deployRes;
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
  syncBundledRuntimeToVaultSync(false);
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
        const trustedHashes = getTrustedUalWinmmHashes();
        const deployedHash = sha256FileSync(
          path.join(cfg.win64PluginsPath, asiLoaderFile)
        )?.toLowerCase();
        if (trustedHashes.size > 0 && (!deployedHash || !trustedHashes.has(deployedHash))) {
          hasStaleWinmmDll = true;
        }
      }

      sigBypassPluginFile = rootFiles.find(
        (f) => f.toLowerCase() === SILVERIUM_RUNTIME_ASI.toLowerCase()
      );
      if (sigBypassPluginFile) {
        const vaultAsi = path.join(getRuntimeVaultDir(), SILVERIUM_RUNTIME_ASI);
        const bundledDir = getBundledRuntimeDir();
        const bundledAsi = bundledDir ? path.join(bundledDir, SILVERIUM_RUNTIME_ASI) : '';
        const trustedAsiHashes = new Set<string>();
        const bHash = bundledAsi ? sha256FileSync(bundledAsi) : null;
        const vHash = sha256FileSync(vaultAsi);
        if (bHash) trustedAsiHashes.add(bHash.toLowerCase());
        else if (vHash) trustedAsiHashes.add(vHash.toLowerCase());

        const deployedAsiHash = sha256FileSync(
          path.join(cfg.win64PluginsPath, sigBypassPluginFile)
        )?.toLowerCase();
        if (
          trustedAsiHashes.size > 0 &&
          deployedAsiHash &&
          !trustedAsiHashes.has(deployedAsiHash)
        ) {
          hasStaleAsiBinary = true;
        }
      }
    } catch {
      // ignore read errors
    }
  }

  const runningPid = cachedStatus?.running ? cachedStatus.pid : undefined;
  const telemetry = readLatestRuntimeTelemetry(
    cfg.win64PluginsPath,
    IS_WINDOWS ? runningPid : undefined
  );
  const telemetryMatchesRunningPid = Boolean(
    runningPid &&
      telemetry &&
      (IS_WINDOWS ? telemetry.pid === runningPid : isTelemetryFreshForRunningProcess(telemetry))
  );
  const inMemoryActive = Boolean(
    runningPid &&
      (lastVerifiedPid === runningPid || lastInMemoryAsiVerified || telemetryMatchesRunningPid)
  );

  const fpakPatched = telemetry?.fpakPatched;
  const iostorePatched = telemetry?.iostorePatched;
  const unmountProtected = Boolean(telemetry?.unmountHooked || telemetry?.mountHooked);

  const patternMismatch = Boolean(
    telemetryMatchesRunningPid &&
      telemetry &&
      (!telemetry.fpakPatched || !telemetry.iostorePatched || !telemetry.mountHooked)
  );

  const smartAppControlBlocked = checkSmartAppControlEnforcedSync(false);
  const boundMismatchWin64 = !inMemoryActive ? findBoundLauncherMismatchWin64(cfg) : null;
  const asiLoaderPresent = Boolean(asiLoaderFile);
  const sigBypassPluginPresent = Boolean(sigBypassPluginFile);
  const cleanOnDisk =
    asiLoaderPresent &&
    sigBypassPluginPresent &&
    !hasBlockedProxyDll &&
    !hasLegacyBypassAsi &&
    !hasStaleWinmmDll &&
    !hasStaleAsiBinary &&
    !runningProcessMismatchPath;

  const startupAttaching = Boolean(
    runningPid &&
      !inMemoryActive &&
      cleanOnDisk &&
      ((!activeProcessHasWindow && activeProcessAgeMs < HEADLESS_STARTUP_GRACE_MS) ||
        activeProcessAgeMs < MIN_STARTUP_GRACE_MS)
  );

  const gameRunningWithoutAsi = Boolean(runningPid) && !inMemoryActive && !startupAttaching;
  const filesDeployedCleanly = cleanOnDisk && !gameRunningWithoutAsi;
  const canLoadUnsignedPaks = filesDeployedCleanly && !smartAppControlBlocked;

  let diagnosticCode: PakLoaderDiagnosticCode = 'ok';
  let mismatchPath: string | undefined;
  let advice =
    inMemoryActive && !patternMismatch
      ? `Active in game memory (PID ${runningPid}) - ${telemetry?.mountedPaks ?? pakModsEnabled} .pak container(s) mounted.`
      : startupAttaching
        ? `Silver Palace starting (PID ${runningPid}), waiting for engine to load ${SILVERIUM_RUNTIME_ASI}...`
        : `winmm.dll + ${SILVERIUM_RUNTIME_ASI} staged & shielded in Binaries\\Win64 - launch via Play so mods mount automatically.`;

  if (runningProcessMismatchPath) {
    diagnosticCode = 'path-mismatch';
    mismatchPath = runningProcessMismatchPath;
    advice = autoHealedFromGhostPath
      ? `Auto-detected your real game folder at "${runningProcessMismatchPath}". Restart Silver Palace once via Play so mods mount.`
      : `Game is running from "${runningProcessMismatchPath}" instead of your Settings path! Click "Force Close & Repair Loader" to switch to that folder and redeploy.`;
  } else if (smartAppControlBlocked) {
    diagnosticCode = 'smart-app-control-blocked';
    advice =
      'Windows Smart App Control is enforced on this PC and blocks unsigned .dll/.asi loaders (including winmm.dll). Open Windows Security -> App & browser control -> Smart App Control settings to disable it, then click "Force Close & Repair Loader".';
  } else if (patternMismatch && telemetry) {
    advice = `SilveriumRuntime v${telemetry.runtimeVersion} attached (PID ${telemetry.pid}), unmatched hooks: [${telemetry.unmatchedTargets.join(', ')}]. Click Updates in the sidebar.`;
  } else if (hasLegacyBypassAsi || hasBlockedProxyDll) {
    diagnosticCode = 'stale-files';
    advice =
      'Conflicting proxy/Aurora file detected in Binaries\\Win64. Click "Force Close & Repair Loader" to clean it and redeploy.';
  } else if (hasStaleWinmmDll || hasStaleAsiBinary) {
    diagnosticCode = 'stale-files';
    advice =
      'Outdated runtime DLL/ASI detected in Binaries\\Win64. Click "Verify Pak Loader" (or "Force Close & Repair Loader") to update.';
  } else if (gameRunningWithoutAsi) {
    if (IS_LINUX) {
      diagnosticCode =
        lastLoadedWinmmSource === 'system32' ? 'system32-winmm-fallback' : 'asi-blocked-after-winmm';
      advice =
        lastLoadedWinmmSource === 'system32'
          ? 'Silver Palace loaded Wine builtin winmm.dll instead of Binaries/Win64/winmm.dll. Click "Force Close & Repair Loader" to re-apply Wine prefix DllOverrides (winmm=n,b) and restart.'
          : 'Silver Palace is running under Wine/Proton without SilveriumRuntime attached. Click "Force Close & Repair Loader" to close the game, verify WINEDLLOVERRIDES="winmm=n,b" in your prefix, and relaunch.';
    } else if (lastLoadedWinmmSource === 'system32') {
      diagnosticCode = 'system32-winmm-fallback';
      advice =
        'Silver Palace loaded Windows System32 winmm.dll instead of Binaries\\Win64\\winmm.dll (usually caused by a launcher sweep race or AV lock). Click "Force Close & Repair Loader" to close the game and re-arm the instant hardlink shield.';
    } else if (lastLoadedWinmmSource === 'win64') {
      diagnosticCode = 'asi-blocked-after-winmm';
      advice =
        'Binaries\\Win64\\winmm.dll loaded, but SilveriumRuntime.asi was blocked from executing. Click "Force Close & Repair Loader" to unblock the files and add a Windows Security exclusion for Binaries\\Win64.';
    } else {
      diagnosticCode = 'asi-blocked-after-winmm';
      advice =
        'Silver Palace launched without SilveriumRuntime attached. Click "Force Close & Repair Loader" to close the game, unblock files, add Windows Security exclusions, and redeploy.';
    }
  } else if (boundMismatchWin64 && !inMemoryActive) {
    diagnosticCode = 'launcher-binding-mismatch';
    mismatchPath = boundMismatchWin64;
    advice = `Official Launcher points to "${boundMismatchWin64}", which differs from your Settings path. Click "Verify Pak Loader" to align the game path.`;
  } else if (!filesDeployedCleanly) {
    diagnosticCode = 'missing-files';
    advice =
      'Click "Install Pak Loader" (or Play in Modded mode) to deploy winmm.dll + SilveriumRuntime.asi into Binaries\\Win64.';
  }

  return {
    bundledRuntimeAvailable: true,
    asiLoaderPresent,
    asiLoaderFile: hasBlockedProxyDll
      ? 'Conflicting Proxy DLL (click Verify)'
      : hasStaleWinmmDll
        ? 'winmm.dll (Update Ready - click Verify)'
        : asiLoaderFile,
    sigBypassPluginPresent,
    sigBypassPluginFile: hasLegacyBypassAsi
      ? 'UniversalSigBypasser.asi (Outdated)'
      : hasStaleAsiBinary
        ? `${SILVERIUM_RUNTIME_ASI} (Update Ready - click Verify)`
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
    diagnosticCode,
    loadedWinmmSource: lastLoadedWinmmSource,
    smartAppControlBlocked,
    gameRunningUnattached: gameRunningWithoutAsi,
    mismatchPath,
  };
}

async function forceCloseSilverPalaceProcesses(): Promise<{
  closedCount: number;
  ok: boolean;
  error?: string;
}> {
  if (IS_LINUX) {
    const res = await forceCloseLinuxSilverPalaceProcesses(SHIPPING_PROCESS_NAME);
    if (res.ok) {
      lastVerifiedPid = undefined;
      lastInMemoryAsiVerified = false;
      lastLoadedWinmmSource = 'unknown';
    }
    return res;
  }

  const closeScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$targets = @('${SHIPPING_PROCESS_NAME}', 'SilverPalaceClient')
$procs = @(Get-Process -Name $targets -ErrorAction SilentlyContinue)
$count = $procs.Count
foreach ($p in $procs) {
  try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } catch {}
}
if ($count -gt 0) {
  try { & taskkill.exe /F /T /IM '${SHIPPING_PROCESS_NAME}.exe' 2>$null | Out-Null } catch {}
  try { & taskkill.exe /F /T /IM 'SilverPalaceClient.exe' 2>$null | Out-Null } catch {}
}
Write-Output $count
`;

  let closedCount = 0;
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-EncodedCommand', encodePowerShellCommand(closeScript)],
      { windowsHide: true, timeout: 8000 }
    );
    closedCount = Number.parseInt(stdout.trim(), 10) || 0;
  } catch {
    // will check remaining processes below
  }

  const hasRemaining = async (): Promise<boolean> => {
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-EncodedCommand',
          encodePowerShellCommand(
            `@(Get-Process -Name '${SHIPPING_PROCESS_NAME}','SilverPalaceClient' -ErrorAction SilentlyContinue).Count`
          ),
        ],
        { windowsHide: true, timeout: 4000 }
      );
      return (Number.parseInt(stdout.trim(), 10) || 0) > 0;
    } catch {
      return false;
    }
  };

  if ((await hasRemaining()) && !isCurrentProcessElevatedSync()) {
    await runElevatedPowerShell(`
      Get-Process -Name '${SHIPPING_PROCESS_NAME}','SilverPalaceClient' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
      try { & taskkill.exe /F /T /IM '${SHIPPING_PROCESS_NAME}.exe' 2>$null | Out-Null } catch {}
      try { & taskkill.exe /F /T /IM 'SilverPalaceClient.exe' 2>$null | Out-Null } catch {}
    `);
  }

  const deadline = Date.now() + 4500;
  while (Date.now() < deadline) {
    if (!(await hasRemaining())) {
      lastVerifiedPid = undefined;
      lastInMemoryAsiVerified = false;
      lastLoadedWinmmSource = 'unknown';
      return { closedCount, ok: true };
    }
    await new Promise((r) => setTimeout(r, 150));
  }

  return {
    closedCount,
    ok: false,
    error: 'Silver Palace process is still exiting. Wait a moment and try again.',
  };
}

export async function deployBundledPakRuntime(
  cfgInput?: SilveriumConfig,
  options?: { forceCloseGame?: boolean; fullRepair?: boolean }
): Promise<{
  ok: boolean;
  deployedFiles: string[];
  status: PakLoaderStatus;
  error?: string;
  gameClosed?: boolean;
  closedCount?: number;
  switchedGamePath?: string;
  defenderExcluded?: boolean;
  smartAppControlBlocked?: boolean;
}> {
  let cfg = cfgInput || loadConfig();
  const forceCloseGame = Boolean(options?.forceCloseGame);
  const fullRepair = Boolean(options?.fullRepair);

  let switchedGamePath: string | undefined;
  let gameClosed = false;
  let closedCount = 0;

  if (forceCloseGame) {
    await queryGameStatus(true);
  }

  if (fullRepair) {
    let mismatchTarget = runningProcessMismatchPath || lastObservedMismatchWin64;
    if (!mismatchTarget && !lastVerifiedPid) {
      const boundWin64 = findBoundLauncherMismatchWin64(cfg);
      const currentHasTelemetry = Boolean(
        cfg.win64PluginsPath &&
          fs.existsSync(path.join(cfg.win64PluginsPath, SILVERIUM_TELEMETRY_FILENAME))
      );
      if (boundWin64 && !currentHasTelemetry) {
        mismatchTarget = boundWin64;
      }
    }
    if (
      mismatchTarget &&
      fs.existsSync(path.join(mismatchTarget, `${SHIPPING_PROCESS_NAME}.exe`)) &&
      (!cfg.win64PluginsPath ||
        path.resolve(mismatchTarget).toLowerCase() !==
          path.resolve(cfg.win64PluginsPath).toLowerCase())
    ) {
      cfg = locateGameRoot(mismatchTarget);
      switchedGamePath = cfg.win64PluginsPath;
      runningProcessMismatchPath = null;
      lastObservedMismatchWin64 = null;
    }
  }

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

  if (forceCloseGame) {
    const closeRes = await forceCloseSilverPalaceProcesses();
    closedCount = closeRes.closedCount;
    gameClosed = closedCount > 0;
    if (!closeRes.ok) {
      return {
        ok: false,
        deployedFiles: [],
        status: getPakLoaderStatus(cfg),
        error: closeRes.error,
        gameClosed,
        closedCount,
        switchedGamePath,
      };
    }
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
      gameClosed,
      closedCount,
      switchedGamePath,
    };
  }

  if (!runtimeDir || !fs.existsSync(path.join(runtimeDir, SILVERIUM_RUNTIME_ASI))) {
    return {
      ok: false,
      deployedFiles: [],
      status: getPakLoaderStatus(cfg),
      error: 'SilveriumRuntime.asi was not found in resources/runtime or Runtime Vault.',
      gameClosed,
      closedCount,
      switchedGamePath,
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
    obsoletePaths,
    { fullRepair }
  );
  if (!deployRes.ok) {
    return {
      ok: false,
      deployedFiles: [],
      status: getPakLoaderStatus(cfg),
      error: deployRes.error || 'Failed to deploy Silverium Pak Runtime.',
      gameClosed,
      closedCount,
      switchedGamePath,
    };
  }

  vaultAssetCache.clear();
  for (const { src, dst } of filesToCopy) {
    const expectedHash = sha256FileSync(src)?.toLowerCase();
    const actualHash = sha256FileSync(dst)?.toLowerCase();
    if (!expectedHash || !actualHash || expectedHash !== actualHash) {
      return {
        ok: false,
        deployedFiles: [],
        status: getPakLoaderStatus(cfg),
        error: `${path.basename(dst)} was removed or altered right after deployment. Add "${cfg.win64PluginsPath}" to your Antivirus / Windows Security exclusions and retry.`,
        gameClosed,
        closedCount,
        switchedGamePath,
        defenderExcluded: deployRes.defenderExcluded,
      };
    }
  }

  await syncPatternsToDisk(cfg);
  deployedFiles.push(path.join(cfg.win64PluginsPath, SILVERIUM_PATTERNS_FILENAME));

  if (IS_LINUX) {
    const prefix =
      cfg.linuxRunner?.winePrefix ||
      inferWinePrefixFromPath(cfg.win64PluginsPath) ||
      inferWinePrefixFromPath(cfg.launcherPath);
    await applyWinePrefixDllOverrides(prefix, ['winmm'], cfg.linuxRunner?.protonOrWineBinary);
  }

  ensureWin64RuntimeWatcher(cfg);
  startLaunchRuntimeGuardian();
  activatePreLaunchBurstShield(60_000);

  if (forceCloseGame) {
    await queryGameStatus(true);
  }

  const smartAppControlBlocked = checkSmartAppControlEnforcedSync(forceCloseGame || fullRepair);
  const freshStatus = getPakLoaderStatus(cfg);
  if (cachedStatus) {
    cachedStatus.pakLoader = freshStatus;
  }

  return {
    ok: true,
    deployedFiles,
    status: freshStatus,
    gameClosed,
    closedCount,
    switchedGamePath,
    defenderExcluded: deployRes.defenderExcluded,
    smartAppControlBlocked,
  };
}

function measureDirPakBytesSync(dirPath: string): number {
  let total = 0;
  try {
    if (!fs.existsSync(dirPath)) return 0;
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += measureDirPakBytesSync(full);
      } else if (entry.isFile() && /\.(pak|utoc|ucas)$/i.test(entry.name)) {
        try {
          total += fs.statSync(full).size;
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }
  return total;
}

export function resolveBestActiveGameRootForRepair(cfg: SilveriumConfig): {
  win64Path?: string;
  switchedFrom?: string;
} {
  const candidates = new Map<string, number>();
  const addWin64 = (win64Dir: string | null | undefined, bonus: number) => {
    if (!win64Dir) return;
    const resolved = path.resolve(win64Dir);
    if (!fs.existsSync(path.join(resolved, `${SHIPPING_PROCESS_NAME}.exe`))) return;
    const key = resolved.toLowerCase();
    const gameRoot = path.resolve(resolved, '..', '..', '..');
    const contentPakBytes = measureDirPakBytesSync(path.join(gameRoot, 'SilverPalace', 'Content', 'Paks'));
    const persistentPakBytes = measureDirPakBytesSync(
      path.join(gameRoot, 'SilverPalace', 'Saved', 'PersistentDownloadDir')
    );
    const sizeGbScore = Math.min(500, Math.round((contentPakBytes + persistentPakBytes) / (1024 * 1024 * 100)));
    const prev = candidates.get(key) ?? -1;
    const total = bonus + sizeGbScore;
    if (total > prev) {
      candidates.set(key, total);
    }
  };

  addWin64(cfg.win64PluginsPath, 100);
  if (runningProcessMismatchPath) addWin64(runningProcessMismatchPath, 2000);
  if (lastObservedMismatchWin64) addWin64(lastObservedMismatchWin64, 1500);

  if (IS_WINDOWS) {
    for (const root of discoverBoundSilverPalaceGameRoots(cfg.launcherPath ? [cfg.launcherPath] : [])) {
      addWin64(path.join(root, 'SilverPalace', 'Binaries', 'Win64'), 1000);
    }
    const detected = detectSilverPalacePaths(cfg);
    addWin64(detected.win64PluginsPath, 250);
  }

  let bestKey: string | undefined;
  let bestScore = -1;
  for (const [k, score] of candidates.entries()) {
    if (score > bestScore) {
      bestScore = score;
      bestKey = k;
    }
  }
  if (!bestKey) return { win64Path: cfg.win64PluginsPath };

  const currentLower = cfg.win64PluginsPath ? path.resolve(cfg.win64PluginsPath).toLowerCase() : '';
  if (bestKey !== currentLower) {
    return { win64Path: bestKey, switchedFrom: cfg.win64PluginsPath };
  }
  return { win64Path: cfg.win64PluginsPath };
}

export async function forceCloseLauncherAndGameProcesses(): Promise<number> {
  const baseRes = await forceCloseSilverPalaceProcesses();
  let closed = baseRes.closedCount || 0;

  if (IS_WINDOWS) {
    const script = `
$count = 0
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
  ($_.Name -match '^(Launcher|hesdk_monitor)\\.exe$') -and ($_.ExecutablePath -match 'SilverPalaceLauncher')
} | ForEach-Object {
  try {
    Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    $count++
  } catch {}
}
Write-Output $count
`;
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-EncodedCommand', encodePowerShellCommand(script)],
        { windowsHide: true, timeout: 6000 }
      );
      closed += Number.parseInt(stdout.trim(), 10) || 0;
    } catch {
      // ignore non-fatal launcher close errors
    }
  }
  return closed;
}

function checkVcRedistPresentSync(): boolean {
  if (!IS_WINDOWS) return true;
  const sys32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  return (
    fs.existsSync(path.join(sys32, 'vcruntime140.dll')) &&
    fs.existsSync(path.join(sys32, 'msvcp140.dll'))
  );
}

export async function fullRepairSilverium(cfgInput?: SilveriumConfig): Promise<FullRepairReport> {
  const steps: string[] = [];
  const warnings: string[] = [];
  let cfg = cfgInput || loadConfig();

  // 1) Force close stuck game & Official Launcher tray sweepers.
  const closedProcesses = await forceCloseLauncherAndGameProcesses();
  steps.push(
    closedProcesses > 0
      ? `Closed ${closedProcesses} stuck game/launcher process(es).`
      : 'Verified no stuck game or launcher processes are running.'
  );

  // 2) Disambiguate dual installs (empty stub vs real game directory).
  const best = resolveBestActiveGameRootForRepair(cfg);
  let switchedGamePath: string | undefined;
  if (best.win64Path && best.switchedFrom !== undefined) {
    cfg = locateGameRoot(best.win64Path);
    switchedGamePath = cfg.win64PluginsPath;
    runningProcessMismatchPath = null;
    lastObservedMismatchWin64 = null;
    steps.push(`Switched active game folder to "${cfg.win64PluginsPath}".`);
  } else if (cfg.win64PluginsPath) {
    steps.push(`Verified active game folder at "${cfg.win64PluginsPath}".`);
  }

  // 3) Ensure Modded (Hybrid) mode is enabled so pak loader runs.
  if ((cfg.moddingMode || 'hybrid') !== 'hybrid') {
    cfg = saveConfig({ moddingMode: 'hybrid', lastModdedMode: 'hybrid' });
    steps.push('Switched active mode to Modded (Hybrid).');
  }

  // 4) Remove conflicting third-party proxy DLLs that collide with winmm.dll,
  // isolate stray ReShade .addon/.addon64 files, and clear leftover manual ReShade proxies.
  if (cfg.win64PluginsPath && fs.existsSync(cfg.win64PluginsPath)) {
    const extraConflicts = ['dinput8.dll', 'dwmapi.dll', 'dsound.dll'];
    for (const conflict of extraConflicts) {
      const target = path.join(cfg.win64PluginsPath, conflict);
      if (fs.existsSync(target)) {
        try {
          await removePathWithElevation(target);
          steps.push(`Removed conflicting loader proxy "${conflict}".`);
        } catch {
          warnings.push(`Could not remove "${conflict}" from Binaries\\Win64.`);
        }
      }
    }

    let movedAddons = 0;
    const disabledAddonsDir = path.join(cfg.win64PluginsPath, 'DisabledAddons');
    let rootEntries: string[] = [];
    try {
      rootEntries = fs.readdirSync(cfg.win64PluginsPath);
    } catch {
      rootEntries = [];
    }
    for (const entry of rootEntries) {
      if (!/\.(addon|addon64)$/i.test(entry)) continue;
      const srcAddon = path.join(cfg.win64PluginsPath, entry);
      const dstAddon = path.join(disabledAddonsDir, entry);
      try {
        if (!fs.existsSync(disabledAddonsDir)) {
          fs.mkdirSync(disabledAddonsDir, { recursive: true });
        }
        if (fs.existsSync(dstAddon)) {
          fs.unlinkSync(dstAddon);
        }
        fs.renameSync(srcAddon, dstAddon);
        movedAddons += 1;
      } catch {
        warnings.push(`Could not move incompatible ReShade add-on "${entry}" to DisabledAddons.`);
      }
    }
    if (movedAddons > 0) {
      steps.push(
        `Moved ${movedAddons} incompatible ReShade .addon file(s) to Binaries\\Win64\\DisabledAddons.`
      );
    }

    const legacyReshadeProxies = [
      'dxgi.dll',
      'd3d9.dll',
      'd3d10.dll',
      'd3d11.dll',
      'd3d12.dll',
      'd3d12-ReShade64.dll',
      'opengl32.dll',
    ];
    for (const proxyName of legacyReshadeProxies) {
      const target = path.join(cfg.win64PluginsPath, proxyName);
      if (!fs.existsSync(target)) continue;
      let isReshadeProxy = false;
      try {
        const buf = fs.readFileSync(target);
        isReshadeProxy = buf.toString('latin1').toLowerCase().includes('reshade');
      } catch {
        isReshadeProxy = false;
      }
      if (!isReshadeProxy) continue;
      try {
        await removePathWithElevation(target);
        steps.push(`Removed leftover manual ReShade proxy "${proxyName}".`);
      } catch {
        warnings.push(`Could not remove leftover manual ReShade proxy "${proxyName}".`);
      }
    }
  }

  // 5) Freshly re-sync Runtime Vault + redeploy winmm.dll & SilveriumRuntime.asi with hash check.
  syncBundledRuntimeToVaultSync(true);
  vaultAssetCache.clear();
  const deployRes = await deployBundledPakRuntime(cfg, {
    forceCloseGame: false,
    fullRepair: true,
  });

  if (deployRes.ok) {
    steps.push('Verified winmm.dll and SilveriumRuntime.asi SHA-256 hashes in Binaries\\Win64.');
    steps.push('Rebuilt same-volume hardlink shield and refreshed Win64 permissions.');
  } else {
    warnings.push(deployRes.error || 'Runtime redeployment failed.');
  }

  // 6) Add Windows Defender exclusion for Runtime Vault as well.
  let defenderExcluded = Boolean(deployRes.defenderExcluded);
  if (IS_WINDOWS && deployRes.ok) {
    const vaultDir = getRuntimeVaultDir();
    try {
      const esc = (p: string) => p.replace(/'/g, "''");
      const cmd = `Add-MpPreference -ExclusionPath '${esc(vaultDir)}' -ErrorAction Stop`;
      await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-EncodedCommand', encodePowerShellCommand(cmd)],
        { windowsHide: true, timeout: 4000 }
      );
      defenderExcluded = true;
      steps.push('Verified Windows Security exclusions for Binaries\\Win64 and Runtime Vault.');
    } catch {
      if (defenderExcluded) {
        steps.push('Added Windows Security exclusion for Binaries\\Win64.');
      } else {
        warnings.push(
          'Could not add automatic Windows Security exclusion. Add Binaries\\Win64 manually if antivirus removes .asi files.'
        );
      }
    }
  }

  // 7) Linux Wine/Proton direct user.reg DllOverrides repair.
  let wineOverridesApplied: boolean | undefined;
  if (IS_LINUX) {
    const prefix =
      cfg.linuxRunner?.winePrefix ||
      inferWinePrefixFromPath(cfg.win64PluginsPath) ||
      inferWinePrefixFromPath(cfg.launcherPath);
    if (prefix) {
      const ov = await applyWinePrefixDllOverrides(
        prefix,
        ['winmm'],
        cfg.linuxRunner?.protonOrWineBinary
      );
      wineOverridesApplied = ov.ok;
      if (ov.ok) {
        steps.push('Updated Wine/Proton user.reg DllOverrides for winmm=native,builtin.');
      } else {
        warnings.push(ov.error || 'Could not update Wine prefix DllOverrides.');
      }
    }
  }

  // 8) Environment health checks.
  try {
    const psoRes = await clearStaleUe5PipelineCacheIfNeeded(cfg, true);
    if (psoRes.cleared.length > 0) {
      steps.push(
        `Cleared ${psoRes.cleared.length} stale UE5 pipeline cache file(s) so Silver Palace rebuilds fresh post-patch shaders.`
      );
    }
  } catch {
    // non-fatal
  }

  const vcRedistPresent = checkVcRedistPresentSync();
  if (!vcRedistPresent) {
    warnings.push(
      'Microsoft Visual C++ 2015-2022 (x64) runtime was not found in System32. Install vc_redist.x64.exe if third-party .asi plugins fail to load.'
    );
  }
  const smartAppControlBlocked = Boolean(deployRes.smartAppControlBlocked);
  if (smartAppControlBlocked) {
    warnings.push(
      'Windows Smart App Control is enforced and blocks unsigned .dll/.asi loaders. Turn it off in Windows Security -> App & browser control.'
    );
  }

  const finalStatus = getPakLoaderStatus(cfg);
  return {
    ok: deployRes.ok,
    closedProcesses,
    switchedGamePath,
    activeWin64Path: cfg.win64PluginsPath,
    runtimeVerified: deployRes.ok,
    defenderExcluded,
    wineOverridesApplied,
    vcRedistPresent,
    smartAppControlBlocked,
    restagedModsCount: 0,
    steps,
    warnings,
    status: finalStatus,
    error: deployRes.error,
  };
}

export async function withdrawBundledPakRuntime(cfgInput?: SilveriumConfig): Promise<void> {
  if (launchGuardianTimer) {
    clearInterval(launchGuardianTimer);
    launchGuardianTimer = null;
  }
  stopPreLaunchBurstShield();
  stopWin64Watcher();

  const cfg = cfgInput || loadConfig();
  if (!cfg.win64PluginsPath || !fs.existsSync(cfg.win64PluginsPath)) return;

  const localCacheDir = path.join(cfg.win64PluginsPath, RUNTIME_LOCAL_CACHE_DIRNAME);
  if (fs.existsSync(localCacheDir)) {
    await removePathWithElevation(localCacheDir);
  }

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
    if (!cachedStatus?.running || !lastInMemoryAsiVerified) {
      restoreWin64RuntimeInstantSync(false);
    }
  }, 250);
}

function buildPathsDetected(cfg: SilveriumConfig) {
  const win64HasShippingExe = Boolean(
    cfg.win64PluginsPath &&
      fs.existsSync(path.join(cfg.win64PluginsPath, `${SHIPPING_PROCESS_NAME}.exe`))
  );
  return {
    launcher: Boolean(cfg.launcherPath && fs.existsSync(cfg.launcherPath)),
    shippingExe: Boolean(cfg.shippingExePath && fs.existsSync(cfg.shippingExePath)),
    xxmiMods: Boolean(cfg.xxmiModsPath && fs.existsSync(cfg.xxmiModsPath)),
    ue5Paks: Boolean(cfg.ue5PakModsPath && win64HasShippingExe),
    ue5Config: Boolean(cfg.ue5ConfigDir && fs.existsSync(cfg.ue5ConfigDir)),
    win64Plugins: win64HasShippingExe,
    gameClientExe: Boolean(cfg.gameClientExePath && fs.existsSync(cfg.gameClientExePath)),
    xxmiLauncherExe: Boolean(cfg.xxmiLauncherExePath && fs.existsSync(cfg.xxmiLauncherExePath)),
    managedLibrary: Boolean(cfg.managedLibraryPath && fs.existsSync(cfg.managedLibraryPath)),
  };
}

let pendingStatusQuery: Promise<GameLiveStatus> | null = null;

export function queryGameStatus(forceFresh = false): Promise<GameLiveStatus> {
  if (pendingStatusQuery) {
    if (forceFresh) {
      return pendingStatusQuery.catch(() => {}).then(() => queryGameStatusInternal());
    }
    return pendingStatusQuery;
  }
  const req = queryGameStatusInternal();
  pendingStatusQuery = req;
  const clear = () => {
    if (pendingStatusQuery === req) pendingStatusQuery = null;
  };
  void req.then(clear, clear);
  return req;
}

async function queryGameStatusInternal(): Promise<GameLiveStatus> {
  let cfg = loadConfig();
  ensureWin64RuntimeWatcher(cfg);
  if ((cfg.moddingMode || 'hybrid') === 'hybrid') {
    startLaunchRuntimeGuardian();
  }

  let running = false;
  let pid: number | undefined;
  let asiLoadedInProcess = false;
  let detectedExePath = '';
  let processHasWindow = false;
  let psAgeMs = 0;
  let winmmSource: 'win64' | 'system32' | 'none' | 'unknown' = 'unknown';
  let launcherActive = false;
  const zombiePids: number[] = [];

  if (IS_LINUX) {
    const linuxProc = queryLinuxWineGameProcess(SHIPPING_PROCESS_NAME);
    running = linuxProc.running;
    pid = linuxProc.pid;
    asiLoadedInProcess = linuxProc.asiLoadedInProcess;
    winmmSource = linuxProc.loadedWinmmSource;
    launcherActive = linuxProc.launcherActive;
    detectedExePath = linuxProc.detectedExePath;
    processHasWindow = linuxProc.processHasWindow;
    psAgeMs = linuxProc.ageMs;
    zombiePids.push(...linuxProc.zombiePids);
    if (linuxProc.detectedWinePrefix && !cfg.linuxRunner?.winePrefix) {
      cfg = saveConfig({
        linuxRunner: {
          runnerType: cfg.linuxRunner?.runnerType || 'auto',
          ...(cfg.linuxRunner || {}),
          winePrefix: linuxProc.detectedWinePrefix.replace(/\/+$/, ''),
        },
      });
    }
  } else {
    try {
      const psCmd = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$launcherActive = [bool](Get-Process -Name 'Launcher','SilverPalaceClient' -ErrorAction SilentlyContinue)
$procs = @(Get-Process -Name '${SHIPPING_PROCESS_NAME}' -ErrorAction SilentlyContinue)
if ($procs.Count -gt 0) {
  $now = Get-Date
  $cimMap = @{}
  try {
    Get-CimInstance Win32_Process -Filter "Name='${SHIPPING_PROCESS_NAME}.exe'" -ErrorAction SilentlyContinue | ForEach-Object {
      $cimMap[[int]$_.ProcessId] = $_
    }
  } catch {}

  $getAgeSec = {
    param($p)
    try { return ($now - $p.StartTime).TotalSeconds } catch {}
    $cim = $cimMap[[int]$p.Id]
    if ($cim -and $cim.CreationDate) {
      try { return ($now - $cim.CreationDate).TotalSeconds } catch {}
    }
    return 0
  }

  $active = $procs | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if (-not $active) {
    $active = $procs | Where-Object { (& $getAgeSec $_) -lt 120 } | Select-Object -First 1
  }
  if (-not $active -and $procs.Count -eq 1 -and (& $getAgeSec $procs[0]) -lt 120) {
    $active = $procs[0]
  }

  $zombies = $procs | Where-Object {
    $_.MainWindowHandle -eq 0 -and (-not $active -or $_.Id -ne $active.Id)
  } | ForEach-Object { $_.Id }
  $zList = ($zombies -join ',')

  if ($active) {
    $hasAsi = $false
    $winmmSrc = 'none'
    $exePath = ''
    try { $exePath = [string]$active.Path } catch {}
    if (-not $exePath -and $cimMap[[int]$active.Id] -and $cimMap[[int]$active.Id].ExecutablePath) {
      $exePath = [string]$cimMap[[int]$active.Id].ExecutablePath
    }
    if (-not $exePath) {
      try {
        Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class SilveriumProcQuery {
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool QueryFullProcessImageNameW(IntPtr hProc, uint flags, StringBuilder buf, ref uint size);
  [DllImport("kernel32.dll")]
  public static extern bool CloseHandle(IntPtr h);
  public static string GetExePath(uint pid) {
    IntPtr h = OpenProcess(0x1000, false, pid);
    if (h == IntPtr.Zero) return "";
    try {
      StringBuilder sb = new StringBuilder(1024);
      uint sz = (uint)sb.Capacity;
      if (QueryFullProcessImageNameW(h, 0, sb, ref sz)) return sb.ToString();
      return "";
    } finally {
      CloseHandle(h);
    }
  }
}
"@ -ErrorAction SilentlyContinue
        $exePath = [SilveriumProcQuery]::GetExePath([uint32]$active.Id)
      } catch {}
    }
    try {
      $procMods = $active.Modules
      foreach ($m in $procMods) {
        $mn = $m.ModuleName.ToLower()
        if ($mn -eq 'silveriumruntime.asi') {
          $hasAsi = $true
        } elseif ($mn -eq 'winmm.dll') {
          $mf = ([string]$m.FileName).ToLower()
          if ($mf -like '*\system32\winmm.dll' -or $mf -like '*\syswow64\winmm.dll') {
            $winmmSrc = 'system32'
          } elseif ($mf) {
            $winmmSrc = 'win64'
          }
        }
      }
    } catch {
      $winmmSrc = 'unknown'
    }
    $hasWin = ($active.MainWindowHandle -ne 0)
    $ageMs = [int][Math]::Max(0, [Math]::Round((& $getAgeSec $active) * 1000))
    Write-Output "$($active.Id)|$hasAsi|$zList|$exePath|$hasWin|$ageMs|$winmmSrc|$launcherActive"
  } else {
    Write-Output "0|false|$zList||false|0|unknown|$launcherActive"
  }
} elseif ($launcherActive) {
  Write-Output "0|false|||false|0|unknown|True"
}`;
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-EncodedCommand', encodePowerShellCommand(psCmd)],
      { windowsHide: true, timeout: 4500 }
    );
    const trimmed = stdout.trim();
    if (trimmed) {
      const [pidPart, asiPart, zombiePart, exePart, hasWinPart, ageMsPart, winmmSrcPart, launcherPart] =
        trimmed.split('|');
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
        processHasWindow = hasWinPart?.trim().toLowerCase() === 'true';
        psAgeMs = Number.parseInt(ageMsPart || '0', 10) || 0;
        const wLower = (winmmSrcPart || '').trim().toLowerCase();
        winmmSource =
          wLower === 'system32' || wLower === 'win64' || wLower === 'none' ? wLower : 'unknown';
      }
      launcherActive = launcherPart?.trim().toLowerCase() === 'true';
    }
    } catch {
      // Process not running or PowerShell check timed out
    }
  }

  if (launcherActive && !running && (cfg.moddingMode || 'hybrid') === 'hybrid') {
    activatePreLaunchBurstShield(30_000);
  }

  if (!running) {
    lastVerifiedPid = undefined;
    lastInMemoryAsiVerified = false;
    lastLoadedWinmmSource = 'unknown';
    activeProcessHasWindow = false;
    activeProcessAgeMs = 0;
    observedPidFirstSeenMs.clear();
  } else if (pid) {
    lastLoadedWinmmSource = winmmSource;
    if (!observedPidFirstSeenMs.has(pid)) {
      observedPidFirstSeenMs.set(pid, Date.now());
    }
    const firstSeenMs = observedPidFirstSeenMs.get(pid) || Date.now();
    activeProcessHasWindow = processHasWindow;
    activeProcessAgeMs = Math.max(psAgeMs, Date.now() - firstSeenMs);
  }

  runningProcessMismatchPath = null;
  autoHealedFromGhostPath = false;
  if (running && detectedExePath && cfg.win64PluginsPath) {
    const actualWin64 = path.dirname(detectedExePath);
    const actualLower = path.resolve(actualWin64).toLowerCase();
    const configuredLower = path.resolve(cfg.win64PluginsPath).toLowerCase();
    if (actualLower !== configuredLower) {
      runningProcessMismatchPath = actualWin64;
      if (fs.existsSync(path.join(actualWin64, `${SHIPPING_PROCESS_NAME}.exe`))) {
        lastObservedMismatchWin64 = actualWin64;
      }
      const configuredHasExe = fs.existsSync(
        path.join(cfg.win64PluginsPath, `${SHIPPING_PROCESS_NAME}.exe`)
      );
      if (!configuredHasExe) {
        cfg = locateGameRoot(actualWin64);
        await syncPatternsToDisk(cfg);
        autoHealedFromGhostPath = true;
      }
    }
  }

  const telemetry = readLatestRuntimeTelemetry(
    cfg.win64PluginsPath,
    IS_WINDOWS ? pid : undefined
  );
  const verifiedByTelemetry = Boolean(
    running &&
      pid &&
      telemetry &&
      (IS_WINDOWS ? telemetry.pid === pid : isTelemetryFreshForRunningProcess(telemetry))
  );

  let verifiedByPipe = false;
  if (running && pid && !asiLoadedInProcess && !verifiedByTelemetry && lastVerifiedPid !== pid) {
    const pipeSt = await getStudioPipeStatus();
    if (pipeSt?.ok && (IS_LINUX || !pipeSt.pid || pipeSt.pid === pid)) {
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
    platform: process.platform,
    ...getEpicStatusFields(cfg),
    detectedRunners: getCachedLinuxRunners(cfg.linuxRunner?.winePrefix),
  };
  cachedStatus.pakLoader = getPakLoaderStatus(cfg);
  return cachedStatus;
}

export async function killZombieProcesses(): Promise<{
  ok: boolean;
  killed: number;
  error?: string;
}> {
  if (IS_LINUX) {
    const res = await killLinuxZombieProcesses(SHIPPING_PROCESS_NAME);
    await queryGameStatus(true);
    return res;
  }
  try {
    const psCmd = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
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
      ['-NoProfile', '-EncodedCommand', encodePowerShellCommand(psCmd)],
      { windowsHide: true, timeout: 5000 }
    );
    const killed = Number.parseInt(stdout.trim(), 10) || 0;
    await queryGameStatus(true);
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
    platform: process.platform,
    ...getEpicStatusFields(cfg),
    detectedRunners: getCachedLinuxRunners(cfg.linuxRunner?.winePrefix),
  };
}

export function startGameStatusPolling(
  onUpdate: (status: GameLiveStatus) => void,
  intervalMs = 4000
): void {
  stopGameStatusPolling();
  startLaunchRuntimeGuardian();
  let lastKey = '';
  let tickInProgress = false;
  const tick = async () => {
    if (tickInProgress) return;
    tickInProgress = true;
    try {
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
    } catch {
      // ignore transient polling errors
    } finally {
      tickInProgress = false;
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
  stopPreLaunchBurstShield();
  stopWin64Watcher();
}

const VK_LOOKUP: Record<string, { vk: number; scan: number }> = {
  f1: { vk: 0x70, scan: 0x3b },
  f2: { vk: 0x71, scan: 0x3c },
  f3: { vk: 0x72, scan: 0x3d },
  f4: { vk: 0x73, scan: 0x3e },
  f5: { vk: 0x74, scan: 0x3f },
  f6: { vk: 0x75, scan: 0x40 },
  f7: { vk: 0x76, scan: 0x41 },
  f8: { vk: 0x77, scan: 0x42 },
  f9: { vk: 0x78, scan: 0x43 },
  f10: { vk: 0x79, scan: 0x44 },
  f11: { vk: 0x7a, scan: 0x57 },
  f12: { vk: 0x7b, scan: 0x58 },
  up: { vk: 0x26, scan: 0x48 },
  down: { vk: 0x28, scan: 0x50 },
  left: { vk: 0x25, scan: 0x4b },
  right: { vk: 0x27, scan: 0x4d },
  home: { vk: 0x24, scan: 0x47 },
  end: { vk: 0x23, scan: 0x4f },
  insert: { vk: 0x2d, scan: 0x52 },
  delete: { vk: 0x2e, scan: 0x53 },
  pageup: { vk: 0x21, scan: 0x49 },
  pagedown: { vk: 0x22, scan: 0x51 },
  tab: { vk: 0x09, scan: 0x0f },
  space: { vk: 0x20, scan: 0x39 },
  enter: { vk: 0x0d, scan: 0x1c },
  esc: { vk: 0x1b, scan: 0x01 },
  '/': { vk: 0xbf, scan: 0x35 },
  '\\': { vk: 0xdc, scan: 0x2b },
  '[': { vk: 0xdb, scan: 0x1a },
  ']': { vk: 0xdd, scan: 0x1b },
  ';': { vk: 0xba, scan: 0x27 },
  "'": { vk: 0xde, scan: 0x28 },
  '`': { vk: 0xc0, scan: 0x29 },
  '-': { vk: 0xbd, scan: 0x0c },
  '=': { vk: 0xbb, scan: 0x0d },
  ',': { vk: 0xbc, scan: 0x33 },
  '.': { vk: 0xbe, scan: 0x34 },
  '0': { vk: 0x30, scan: 0x0b },
  '1': { vk: 0x31, scan: 0x02 },
  '2': { vk: 0x32, scan: 0x03 },
  '3': { vk: 0x33, scan: 0x04 },
  '4': { vk: 0x34, scan: 0x05 },
  '5': { vk: 0x35, scan: 0x06 },
  '6': { vk: 0x36, scan: 0x07 },
  '7': { vk: 0x37, scan: 0x08 },
  '8': { vk: 0x38, scan: 0x09 },
  '9': { vk: 0x39, scan: 0x0a },
};

function resolveWin32Key(keyToken: string): { vk: number; scan: number; mods: number[] } | null {
  const parts = keyToken
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const mods: number[] = [];
  let mainTok = parts[parts.length - 1];
  for (let i = 0; i < parts.length - 1; i++) {
    const m = parts[i].toLowerCase();
    if (m === 'ctrl' || m === 'control' || m === 'commandorcontrol') mods.push(0x11);
    else if (m === 'alt') mods.push(0x12);
    else if (m === 'shift') mods.push(0x10);
  }
  const low = mainTok.toLowerCase();
  if (VK_LOOKUP[low]) return { ...VK_LOOKUP[low], mods };
  if (/^[a-z]$/i.test(mainTok)) {
    const code = mainTok.toUpperCase().charCodeAt(0);
    return { vk: code, scan: 0, mods };
  }
  return null;
}

export async function pulseGameKey(
  rawKey: string
): Promise<{ ok: boolean; error?: string }> {
  const spec = resolveWin32Key(rawKey);
  if (!spec) {
    return { ok: false, error: `Unsupported key name: "${rawKey}"` };
  }

  // Fast path: SilveriumRuntime.asi accepts send_key (including modifier keys & cross-Wine TCP)
  const pipeRes = await sendStudioKeyPulse(spec.vk, spec.scan, spec.mods);
  if (pipeRes.ok) {
    return { ok: true };
  }

  if (!IS_WINDOWS) {
    return pulseLinuxKeyFallback(rawKey);
  }

  // Universal fallback: focus Silver Palace and send hardware scan-code + VK keystroke via SendInput
  const modDownLines = spec.mods.map((m) => `  [SilveriumKeyPulse]::TapVk(${m}, 0, $false)`).join('\n');
  const modUpLines = [...spec.mods]
    .reverse()
    .map((m) => `  [SilveriumKeyPulse]::TapVk(${m}, 0, $true)`)
    .join('\n');

  const psScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class SilveriumKeyPulse {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint uCode, uint uMapType);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public const uint KEYEVENTF_KEYUP = 0x0002;
  public const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
  public static void TapVk(int vk, int scan, bool isUp) {
    uint s = scan > 0 ? (uint)scan : MapVirtualKey((uint)vk, 0);
    uint flags = isUp ? KEYEVENTF_KEYUP : 0;
    if (vk == 0x25 || vk == 0x26 || vk == 0x27 || vk == 0x28 || vk == 0x24 || vk == 0x23 || vk == 0x2D || vk == 0x2E || vk == 0x21 || vk == 0x22) {
      flags |= KEYEVENTF_EXTENDEDKEY;
    }
    keybd_event((byte)vk, (byte)s, flags, UIntPtr.Zero);
  }
}
"@
$proc = Get-Process -Name '${SHIPPING_PROCESS_NAME}' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $proc) {
  Write-Output 'NOT_RUNNING'
  exit 0
}
[SilveriumKeyPulse]::SetForegroundWindow($proc.MainWindowHandle) | Out-Null
Start-Sleep -Milliseconds 65
${modDownLines}
[SilveriumKeyPulse]::TapVk(${spec.vk}, ${spec.scan}, $false)
Start-Sleep -Milliseconds 50
[SilveriumKeyPulse]::TapVk(${spec.vk}, ${spec.scan}, $true)
${modUpLines}
Write-Output 'OK'
`;

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-EncodedCommand', encodePowerShellCommand(psScript)],
      { windowsHide: true, timeout: 6000 }
    );
    const out = stdout.trim();
    if (out.includes('NOT_RUNNING')) {
      return { ok: false, error: 'Silver Palace is not running yet.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: `Could not send "${rawKey}" to Silver Palace.` };
  }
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
          'UE5 .pak outfits swap live automatically when toggled. Use Live Sync to refresh active packages, or F10 for XXMI shader mods.',
      };
    }
  }

  if (!IS_WINDOWS) {
    const pipeRes = await sendStudioKeyPulse(0x79, 0x44);
    if (pipeRes.ok) {
      lastReloadAt = Date.now();
      if (onStatusChange) onStatusChange(getCachedGameStatus());
      return { ok: true, method: 'runtime-ipc' };
    }
    const fallbackRes = await pulseLinuxKeyFallback('F10');
    if (fallbackRes.ok) {
      lastReloadAt = Date.now();
      if (onStatusChange) onStatusChange(getCachedGameStatus());
      return { ok: true, method: 'xdotool' };
    }
    return { ok: false, method: effectiveMode, error: fallbackRes.error };
  }

  const psScript =
    effectiveMode === 'sendinput'
      ? `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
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
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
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
      ['-NoProfile', '-EncodedCommand', encodePowerShellCommand(psScript)],
      { windowsHide: true, timeout: 6000 }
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
  } catch {
    return {
      ok: false,
      method: effectiveMode,
      error: 'Could not send F10 reload signal to Silver Palace.',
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

function findNewestPatchShaderMtimeMs(paksDir: string, maxDepth = 3): number {
  let newest = 0;
  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile()) {
        const lower = ent.name.toLowerCase();
        if (
          (lower.includes('shaderbytecode') && lower.endsWith('.ucas')) ||
          (lower.includes('pakchunk0-project') && lower.endsWith('.pak'))
        ) {
          try {
            const mt = fs.statSync(full).mtimeMs;
            if (mt > newest) newest = mt;
          } catch {
            // ignore
          }
        }
      }
    }
  };
  if (fs.existsSync(paksDir)) {
    walk(paksDir, 0);
  }
  return newest;
}

export async function clearStaleUe5PipelineCacheIfNeeded(
  cfg: SilveriumConfig,
  force = false
): Promise<{ cleared: string[] }> {
  const cleared: string[] = [];
  const savedDir = cfg.ue5ConfigDir
    ? path.resolve(cfg.ue5ConfigDir, '..', '..')
    : cfg.win64PluginsPath
      ? path.resolve(cfg.win64PluginsPath, '..', '..', 'Saved')
      : '';
  if (!savedDir || !fs.existsSync(savedDir)) {
    return { cleared };
  }

  const candidates: string[] = [];
  for (const dir of [savedDir, path.join(savedDir, 'CollectedPSOs')]) {
    if (!fs.existsSync(dir)) continue;
    try {
      for (const name of fs.readdirSync(dir)) {
        if (name.toLowerCase().endsWith('.upipelinecache')) {
          candidates.push(path.join(dir, name));
        }
      }
    } catch {
      // ignore
    }
  }
  if (candidates.length === 0) {
    return { cleared };
  }

  const newestPatchMtimeMs = force
    ? Number.POSITIVE_INFINITY
    : findNewestPatchShaderMtimeMs(path.join(savedDir, 'PersistentDownloadDir', 'Paks'), 3);

  for (const filePath of candidates) {
    try {
      const stat = fs.statSync(filePath);
      if (!force && !(newestPatchMtimeMs > stat.mtimeMs)) {
        continue;
      }
      try {
        fs.rmSync(filePath, { force: true });
      } catch {
        const res = await removePathWithElevation(filePath);
        if (!res.ok) continue;
      }
      cleared.push(filePath);
    } catch {
      // ignore unreadable cache
    }
  }
  return { cleared };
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
    const deployRes = await deployBundledPakRuntime(cfg);
    if (!deployRes.ok) {
      return {
        ok: false,
        error:
          deployRes.error ||
          'Could not deploy Pak Loader to Binaries\\Win64. Verify your game folder in Settings.',
      };
    }
    ensureWin64RuntimeWatcher(cfg);
    startLaunchRuntimeGuardian();
    activatePreLaunchBurstShield(60_000);
  } else if (
    mode === 'xxmi-only' &&
    Boolean(cfg.graphics?.optiscalerEnabled || cfg.graphics?.reshadeEnabled)
  ) {
    const ualRes = await ensureUalLoaderDeployed(cfg);
    if (!ualRes.ok) {
      return {
        ok: false,
        error:
          ualRes.error ||
          'Could not deploy winmm.dll to Binaries\\Win64. Verify your game folder in Settings.',
      };
    }
  }

  try {
    await clearStaleUe5PipelineCacheIfNeeded(cfg, false);
  } catch {
    // non-fatal
  }

  if (mode !== 'safe' && (cfg.graphics?.reshadeEnabled || cfg.graphics?.optiscalerEnabled)) {
    try {
      const win64Dir = cfg.win64PluginsPath || '';
      const missingOpti = Boolean(
        cfg.graphics?.optiscalerEnabled &&
          win64Dir &&
          !fs.existsSync(path.join(win64Dir, 'OptiScaler.asi'))
      );
      const missingReshade = Boolean(
        cfg.graphics?.reshadeEnabled &&
          win64Dir &&
          !fs.existsSync(path.join(win64Dir, 'ReShade64.dll')) &&
          !fs.existsSync(path.join(win64Dir, 'ReShade64.asi'))
      );
      if (missingOpti || missingReshade) {
        await syncGraphicsStackForMode(mode, cfg);
      }
    } catch {
      // non-fatal
    }
    try {
      await ensureLiveGraphicsInisSafe(cfg);
    } catch {
      // non-fatal
    }
  }

  let usedTarget: LaunchTarget = requested;
  let exePath = '';
  let args = customArgs;
  let note: string | undefined;
  const epicInfo = IS_WINDOWS ? discoverWindowsEpicSilverPalace() : null;
  const epicDetected = isEpicGameInstall(cfg) || Boolean(epicInfo);
  const epicAppName = epicInfo?.appName || cfg.epicAppName || SILVER_PALACE_EPIC_APP_ID;
  const epicLauncherReady = IS_WINDOWS && isWindowsEpicLauncherInstalled();

  const tryLaunchWindowsEpic = async (): Promise<{
    ok: boolean;
    launchedExe?: string;
    usedTarget?: LaunchTarget;
    note?: string;
    error?: string;
  } | null> => {
    if (!IS_WINDOWS || !epicLauncherReady) return null;
    try {
      const uri = buildEpicLaunchUri(epicAppName);
      await shell.openExternal(uri);
      return {
        ok: true,
        launchedExe: 'Epic Games Launcher',
        usedTarget: 'epic',
        note:
          mode === 'safe'
            ? 'Opened Silver Palace via Epic Games Launcher (Vanilla mode, 0 mod files on disk).'
            : 'Pak Loader shielded & active! Launching Silver Palace via Epic Games Launcher.',
      };
    } catch (err) {
      return {
        ok: false,
        error: `Could not open Epic Games Launcher URI: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  };

  if (requested === 'epic') {
    if (IS_LINUX) {
      usedTarget = 'epic';
      const db = loadLibraryDb(cfg);
      const activeAsiMods = db.mods.filter(
        (m) => m.enabled && !m.suspendedByMode && m.format === 'win64-asi'
      );
      const extraDllOverrides: string[] = [];
      for (const m of activeAsiMods) {
        for (const f of m.deployedFiles || []) {
          const base = path.basename(f).toLowerCase();
          if (base.endsWith('.dll')) {
            const stem = base.slice(0, -4);
            if (WINE_OVERRIDABLE_PROXY_DLLS.has(stem)) {
              extraDllOverrides.push(stem);
            }
          }
        }
      }
      const needWinmmOverride =
        mode === 'hybrid' ||
        activeAsiMods.length > 0 ||
        (mode === 'xxmi-only' &&
          Boolean(cfg.graphics?.optiscalerEnabled || cfg.graphics?.reshadeEnabled));
      return launchGameOnLinux({
        exePath: clientExe || launcherExe || 'SilverPalaceClient.exe',
        args: customArgs,
        usedTarget: 'epic',
        cfg: {
          ...cfg,
          epicAppName,
          linuxRunner: {
            ...(cfg.linuxRunner || {}),
            runnerType:
              cfg.linuxRunner?.runnerType && cfg.linuxRunner.runnerType !== 'auto'
                ? cfg.linuxRunner.runnerType
                : 'heroic',
          },
        },
        needWinmmOverride,
        extraDllOverrides,
      });
    }
    const epicRes = await tryLaunchWindowsEpic();
    if (epicRes) return epicRes;
    if (launcherExe) {
      usedTarget = 'launcher';
      exePath = launcherExe;
      args = customArgs || '--from-shortcut';
      note = 'Epic Games Launcher not detected locally. Opened local Silver Palace launcher instead.';
    } else {
      return {
        ok: false,
        error: 'Epic Games Launcher was not found. Install Epic Games Launcher or browse to Launcher.exe in Settings.',
      };
    }
  } else if (requested === 'auto') {
    if (mode !== 'safe' && spmiReady && xxmiExe) {
      usedTarget = 'xxmi';
      exePath = xxmiExe;
      args = customArgs || '--nogui --xxmi SPMI';
    } else if (!launcherExe && epicDetected && IS_WINDOWS && epicLauncherReady) {
      const epicRes = await tryLaunchWindowsEpic();
      if (epicRes) return epicRes;
    } else if (launcherExe) {
      usedTarget = 'launcher';
      exePath = launcherExe;
      args = customArgs || '--from-shortcut';
      note =
        mode === 'safe'
          ? 'Opened Official Launcher (Safe Mode, 0 mod files on disk).'
          : 'Pak Loader shielded & active! Keep Silverium open and click Start Game in the Official Launcher.';
    } else if (clientExe) {
      return {
        ok: false,
        error:
          'Official Launcher.exe was not found. Browse to Launcher.exe in Settings (or select Epic Games Store) so Silver Palace launches with a valid login session token.',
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
        note = 'Opened XXMI Launcher, SPMI importer is not installed yet.';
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
        'Launched SilverPalaceClient.exe directly. Note: client closes unless passed an active Launcher session token.';
    }
  }

  if (IS_LINUX) {
    const db = loadLibraryDb(cfg);
    const activeAsiMods = db.mods.filter(
      (m) => m.enabled && !m.suspendedByMode && m.format === 'win64-asi'
    );
    const extraDllOverrides: string[] = [];
    for (const m of activeAsiMods) {
      for (const f of m.deployedFiles || []) {
        const base = path.basename(f).toLowerCase();
        if (base.endsWith('.dll')) {
          const stem = base.slice(0, -4);
          if (WINE_OVERRIDABLE_PROXY_DLLS.has(stem)) {
            extraDllOverrides.push(stem);
          }
        }
      }
    }
    const needWinmmOverride =
      mode === 'hybrid' ||
      activeAsiMods.length > 0 ||
      (mode === 'xxmi-only' &&
        Boolean(cfg.graphics?.optiscalerEnabled || cfg.graphics?.reshadeEnabled));
    const runnerCfg = cfg.linuxRunner;
    const canLaunchWithoutLocalExe = Boolean(
      (runnerCfg?.runnerType === 'steam' && runnerCfg.steamAppId?.trim()) ||
        (runnerCfg?.runnerType === 'lutris' && runnerCfg.lutrisSlug?.trim()) ||
        (runnerCfg?.runnerType === 'heroic' &&
          cfg.win64PluginsPath &&
          fs.existsSync(path.join(cfg.win64PluginsPath, 'EOSSDK-Win64-Shipping.dll'))) ||
        (runnerCfg?.runnerType === 'custom' &&
          runnerCfg.customLaunchCommand?.trim() &&
          !runnerCfg.customLaunchCommand.includes('{exe}'))
    );
    if ((!exePath || !fs.existsSync(exePath)) && !canLaunchWithoutLocalExe) {
      return {
        ok: false,
        error: `Executable not found for "${requested}". Click "Locate Game Folder" or configure Steam AppID / Lutris slug / Custom Command in Settings -> Linux Runner.`,
      };
    }
    return launchGameOnLinux({
      exePath: exePath || clientExe || launcherExe || 'SilverPalace.exe',
      args,
      usedTarget,
      cfg,
      needWinmmOverride,
      extraDllOverrides,
      baseNote: note,
    });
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
  const exeBase = path.basename(exePath);

  const psScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
try {
  try {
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
  } catch {}
  ${
    args
      ? `Start-Process -FilePath '${esc(exePath)}' -WorkingDirectory '${esc(workDir)}' -ArgumentList '${esc(args)}'`
      : `Start-Process -FilePath '${esc(exePath)}' -WorkingDirectory '${esc(workDir)}'`
  }
  Write-Output 'LAUNCH_OK'
} catch {
  Write-Output ('LAUNCH_ERR:' + $_.Exception.Message)
}
`;

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-EncodedCommand', encodePowerShellCommand(psScript)],
      { windowsHide: true, timeout: 60000 }
    );
    const out = stdout.trim();
    if (out.startsWith('LAUNCH_ERR:')) {
      const detail = out.slice('LAUNCH_ERR:'.length).trim();
      if (/cancel|elevation|1223|740|access is denied/i.test(detail)) {
        return {
          ok: false,
          error: `UAC prompt for ${exeBase} was cancelled or blocked. If Official Launcher is already open in your system tray, open it there and click Start Game.`,
        };
      }
      return {
        ok: false,
        error: `Could not launch ${exeBase}: ${detail}`,
      };
    }

    return {
      ok: true,
      launchedExe: exeBase,
      usedTarget,
      note,
    };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    if (/timed out|etimedout/i.test(raw)) {
      return {
        ok: false,
        error: `Timed out waiting for Windows UAC confirmation to open ${exeBase}.`,
      };
    }
    return {
      ok: false,
      error: `Failed to start ${exeBase}. Check if it is already open in your system tray.`,
    };
  }
}
