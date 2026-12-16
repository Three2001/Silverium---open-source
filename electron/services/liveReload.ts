import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  GameLiveStatus,
  LaunchTarget,
  PakLoaderStatus,
  SilveriumConfig,
} from '../../src/shared/types';
import {
  copyFileWithElevation,
  ensureDirSync,
  getBundledRuntimeDir,
  getRuntimeVaultDir,
  getTempDir,
  loadConfig,
  loadLibraryDb,
  removePathWithElevation,
} from './storage';
import { isDiscordRpcConnected } from './discordRpc';
import { isOverlayOpen } from './overlayWindow';

const execFileAsync = promisify(execFile);

const SHIPPING_PROCESS_NAME = 'SilverPalaceClient-Win64-Shipping';
// Note: version.dll and dxgi.dll are blocked by Silver Palace ACE; winmm.dll / dsound.dll are allowed.
const ALLOWED_ASI_PROXY_DLLS = ['winmm.dll', 'dsound.dll', 'dinput8.dll'];
const BLOCKED_PROXY_DLLS = ['version.dll'];

const UNIVERSAL_SIG_BYPASS_URL =
  'https://github.com/rm-NoobInCoding/UniversalSigBypasser/releases/download/v1.2/SigBypasser_v1.2.zip';
const ULTIMATE_ASI_LOADER_URL =
  'https://github.com/ThirteenAG/Ultimate-ASI-Loader/releases/latest/download/Ultimate-ASI-Loader_x64.zip';

let lastReloadAt: number | undefined;
let cachedStatus: GameLiveStatus | null = null;
let pollTimer: NodeJS.Timeout | null = null;
let launchGuardianTimer: NodeJS.Timeout | null = null;
let lastInMemoryAsiVerified = false;

function sha256FileSync(filePath: string): string | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  } catch {
    return null;
  }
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

async function fetchRuntimeIntoVaultIfMissing(): Promise<string | null> {
  const existing = getBundledRuntimeDir();
  if (
    existing &&
    hasVerifiedUalWinmm(existing) &&
    fs.existsSync(path.join(existing, 'UniversalSigBypasser.asi'))
  ) {
    return existing;
  }

  const vaultDir = getRuntimeVaultDir();
  ensureDirSync(vaultDir);
  const winmmDest = path.join(vaultDir, 'winmm.dll');
  const stampDest = path.join(vaultDir, 'ual-winmm.sha256');
  const asiDest = path.join(vaultDir, 'UniversalSigBypasser.asi');

  // Remove any old blocked version.dll in vault
  const oldVer = path.join(vaultDir, 'version.dll');
  if (fs.existsSync(oldVer)) {
    try {
      fs.unlinkSync(oldVer);
    } catch {
      // ignore
    }
  }

  if (hasVerifiedUalWinmm(vaultDir) && fs.existsSync(asiDest)) {
    return vaultDir;
  }

  const tmpDir = path.join(getTempDir(), `rt-fetch-${Date.now()}`);
  ensureDirSync(tmpDir);

  const downloadZipAndExtract = async (url: string, subName: string) => {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Silverium/1.2.0' },
      redirect: 'follow',
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
    const subDir = path.join(tmpDir, subName);
    ensureDirSync(subDir);
    const zipPath = path.join(subDir, 'pkg.zip');
    fs.writeFileSync(zipPath, Buffer.from(await res.arrayBuffer()));
    const zEsc = zipPath.replace(/'/g, "''");
    const dEsc = subDir.replace(/'/g, "''");
    await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `Expand-Archive -LiteralPath '${zEsc}' -DestinationPath '${dEsc}' -Force`,
      ],
      { windowsHide: true, timeout: 30000 }
    );
    return subDir;
  };

  try {
    if (!hasVerifiedUalWinmm(vaultDir)) {
      const loaderDir = await downloadZipAndExtract(ULTIMATE_ASI_LOADER_URL, 'loader');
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
      const asiDir = await downloadZipAndExtract(UNIVERSAL_SIG_BYPASS_URL, 'bypasser');
      const asi = findFileRecursiveSync(
        asiDir,
        (n) => n.toLowerCase() === 'universalsigbypasser.asi'
      );
      if (asi) fs.copyFileSync(asi, asiDest);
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
  let hasBlockedVersionDll = false;
  let hasStaleWinmmDll = false;

  if (cfg.win64PluginsPath && fs.existsSync(cfg.win64PluginsPath)) {
    try {
      const rootFiles = fs.readdirSync(cfg.win64PluginsPath);
      hasBlockedVersionDll = rootFiles.some((f) =>
        BLOCKED_PROXY_DLLS.includes(f.toLowerCase())
      );
      asiLoaderFile = rootFiles.find((f) =>
        ALLOWED_ASI_PROXY_DLLS.includes(f.toLowerCase())
      );
      if (asiLoaderFile && asiLoaderFile.toLowerCase() === 'winmm.dll') {
        const expectedHash = getExpectedUalWinmmHash();
        const deployedHash = sha256FileSync(path.join(cfg.win64PluginsPath, asiLoaderFile));
        if (expectedHash && deployedHash !== expectedHash) {
          hasStaleWinmmDll = true;
        }
      }

      // ThirteenAG Ultimate ASI Loader scans Binaries\Win64\, scripts\, and plugins\
      sigBypassPluginFile = rootFiles.find((f) =>
        /(universalsigbypasser|silverium|sigbypass|pakbypass|utocbypass|pakloader).*\.asi$/i.test(
          f
        )
      );
    } catch {
      // ignore read errors
    }
  }

  const asiLoaderPresent = Boolean(asiLoaderFile);
  const sigBypassPluginPresent = Boolean(sigBypassPluginFile);
  const gameRunningWithoutAsi = Boolean(cachedStatus?.running) && !lastInMemoryAsiVerified;
  const canLoadUnsignedPaks =
    asiLoaderPresent &&
    sigBypassPluginPresent &&
    !hasBlockedVersionDll &&
    !hasStaleWinmmDll &&
    !gameRunningWithoutAsi;

  let advice = lastInMemoryAsiVerified
    ? `Verified in memory! ${asiLoaderFile} + ${sigBypassPluginFile} are loaded inside SilverPalaceClient-Win64-Shipping.exe.`
    : `winmm.dll + ${sigBypassPluginFile || 'UniversalSigBypasser.asi'} deployed in Binaries\\Win64 — restart Silver Palace after toggling .pak mods.`;

  if (gameRunningWithoutAsi && asiLoaderPresent) {
    advice =
      'WARNING: winmm.dll is loaded, but 0 .asi plugins initialized in SilverPalaceClient-Win64-Shipping.exe. Close game and click "Deploy Pak Runtime" to refresh Ultimate ASI Loader.';
  } else if (hasStaleWinmmDll) {
    advice =
      'Outdated/non-UAL winmm.dll detected in Binaries\\Win64 — click "Deploy Pak Runtime" to replace with official ThirteenAG x64 Ultimate ASI Loader.';
  } else if (hasBlockedVersionDll) {
    advice =
      'Blocked version.dll detected in Binaries\\Win64 — click "Deploy Pak Runtime" to swap it for Silver Palace-compatible winmm.dll.';
  } else if (!canLoadUnsignedPaks) {
    advice =
      'Click "Deploy Pak Runtime" (or Launch Game in Hybrid mode) to install winmm.dll + UniversalSigBypasser.asi into Binaries\\Win64.';
  }

  return {
    bundledRuntimeAvailable: true,
    asiLoaderPresent,
    asiLoaderFile: hasBlockedVersionDll
      ? 'version.dll (Blocked — needs winmm.dll)'
      : hasStaleWinmmDll
        ? 'winmm.dll (Outdated — click Deploy)'
        : asiLoaderFile,
    sigBypassPluginPresent,
    sigBypassPluginFile,
    pakModsEnabled,
    canLoadUnsignedPaks,
    advice,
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

  // Clean up any blocked version.dll in Binaries\Win64 first!
  for (const blocked of BLOCKED_PROXY_DLLS) {
    const blockedPath = path.join(cfg.win64PluginsPath, blocked);
    if (fs.existsSync(blockedPath)) {
      await removePathWithElevation(blockedPath);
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
      error: `Could not prepare Pak Runtime: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!runtimeDir || !fs.existsSync(runtimeDir)) {
    return {
      ok: false,
      deployedFiles: [],
      status: getPakLoaderStatus(cfg),
      error: 'Pak Runtime files were not found in resources/runtime or AppData.',
    };
  }

  const deployedFiles: string[] = [];
  // Deploy winmm.dll + UniversalSigBypasser.asi directly into Binaries\Win64\ (UAL pass-1 scan root)
  for (const fileName of ['winmm.dll', 'UniversalSigBypasser.asi']) {
    const src = path.join(runtimeDir, fileName);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(cfg.win64PluginsPath, fileName);
    const res = await copyFileWithElevation(src, dst);
    if (!res.ok) {
      return {
        ok: false,
        deployedFiles,
        status: getPakLoaderStatus(cfg),
        error: res.error || `Failed to deploy ${fileName}`,
      };
    }
    deployedFiles.push(dst);
  }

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
  const cfg = cfgInput || loadConfig();
  if (!cfg.win64PluginsPath || !fs.existsSync(cfg.win64PluginsPath)) return;

  const namesToClean = new Set<string>([
    'winmm.dll',
    'version.dll',
    'UniversalSigBypasser.asi',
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

function startLaunchRuntimeGuardian(cfg: SilveriumConfig): void {
  if (launchGuardianTimer) {
    clearInterval(launchGuardianTimer);
    launchGuardianTimer = null;
  }
  let ticks = 0;
  // Re-restores winmm.dll for 90s in case Official Launcher sweeps Binaries\Win64 before user clicks Start
  launchGuardianTimer = setInterval(() => {
    ticks += 1;
    const currentCfg = loadConfig();
    if (ticks > 45 || (currentCfg.moddingMode || 'hybrid') !== 'hybrid') {
      if (launchGuardianTimer) clearInterval(launchGuardianTimer);
      launchGuardianTimer = null;
      return;
    }
    const st = getPakLoaderStatus(currentCfg);
    if (!st.canLoadUnsignedPaks) {
      void deployBundledPakRuntime(currentCfg);
    }
  }, 2000);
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
  let running = false;
  let pid: number | undefined;
  let asiLoadedInProcess = false;

  try {
    const psCmd = `
$p = Get-Process -Name '${SHIPPING_PROCESS_NAME}' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($p) {
  $hasAsi = $false
  try {
    $mods = $p.Modules | ForEach-Object { $_.ModuleName.ToLower() }
    if ($mods -contains 'universalsigbypasser.asi' -or ($mods | Where-Object { $_ -like '*.asi' })) {
      $hasAsi = $true
    }
  } catch {}
  Write-Output "$($p.Id)|$hasAsi"
}`;
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-Command', psCmd],
      { windowsHide: true, timeout: 3500 }
    );
    const trimmed = stdout.trim();
    if (trimmed) {
      const [pidPart, asiPart] = trimmed.split('|');
      if (pidPart && /^\d+$/.test(pidPart)) {
        running = true;
        pid = Number.parseInt(pidPart, 10);
        asiLoadedInProcess = asiPart?.trim().toLowerCase() === 'true';
      }
    }
  } catch {
    // Process not running or PowerShell check timed out
  }

  lastInMemoryAsiVerified = running && asiLoadedInProcess;

  const status: GameLiveStatus = {
    running,
    pid,
    processName: `${SHIPPING_PROCESS_NAME}.exe`,
    pathsDetected: buildPathsDetected(cfg),
    lastReloadAt,
    spmiReady: isXxmiSpmiInstalled(cfg),
    overlayOpen: isOverlayOpen(),
    rpcConnected: isDiscordRpcConnected(),
    moddingMode: cfg.moddingMode || 'hybrid',
    pakLoader: getPakLoaderStatus(cfg),
  };
  cachedStatus = status;
  return status;
}

export function getCachedGameStatus(): GameLiveStatus {
  const cfg = loadConfig();
  return {
    running: cachedStatus?.running ?? false,
    pid: cachedStatus?.pid,
    processName: `${SHIPPING_PROCESS_NAME}.exe`,
    pathsDetected: buildPathsDetected(cfg),
    lastReloadAt,
    spmiReady: isXxmiSpmiInstalled(cfg),
    overlayOpen: isOverlayOpen(),
    rpcConnected: isDiscordRpcConnected(),
    moddingMode: cfg.moddingMode || 'hybrid',
    pakLoader: getPakLoaderStatus(cfg),
  };
}

export function startGameStatusPolling(
  onUpdate: (status: GameLiveStatus) => void,
  intervalMs = 4000
): void {
  stopGameStatusPolling();
  let lastKey = '';
  const tick = async () => {
    const status = await queryGameStatus();
    const key = JSON.stringify({
      running: status.running,
      pid: status.pid,
      pathsDetected: status.pathsDetected,
      lastReloadAt: status.lastReloadAt,
      spmiReady: status.spmiReady,
      overlayOpen: status.overlayOpen,
      rpcConnected: status.rpcConnected,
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
          'UE5 .pak mods mount at game boot — restart Silver Palace to apply .pak changes (F10 hot-reload is for XXMI shader mods).',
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
$proc = Get-Process -Name '${SHIPPING_PROCESS_NAME}' -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $proc -or $proc.MainWindowHandle -eq 0) {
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
$proc = Get-Process -Name '${SHIPPING_PROCESS_NAME}' -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $proc -or $proc.MainWindowHandle -eq 0) {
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
        error: `${SHIPPING_PROCESS_NAME}.exe is not currently running.`,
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

  // Deploy official ThirteenAG winmm.dll + UniversalSigBypasser.asi and guard against Launcher file sweeps!
  if (mode === 'hybrid') {
    await deployBundledPakRuntime(cfg);
    startLaunchRuntimeGuardian(cfg);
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
          : 'winmm.dll + SigBypass active! Click Start Game in the Official Launcher.';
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