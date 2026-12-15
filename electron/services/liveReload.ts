import * as fs from 'node:fs';
import * as path from 'node:path';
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
  getBundledRuntimeDir,
  loadConfig,
  loadLibraryDb,
  removePathWithElevation,
} from './storage';
import { isDiscordRpcConnected } from './discordRpc';
import { isOverlayOpen } from './overlayWindow';

const execFileAsync = promisify(execFile);

const SHIPPING_PROCESS_NAME = 'SilverPalaceClient-Win64-Shipping';
const ASI_PROXY_DLLS = ['version.dll', 'winmm.dll', 'dsound.dll', 'dinput8.dll', 'dxgi.dll'];

let lastReloadAt: number | undefined;
let cachedStatus: GameLiveStatus | null = null;
let pollTimer: NodeJS.Timeout | null = null;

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

  const bundledDir = getBundledRuntimeDir();
  const bundledRuntimeAvailable = Boolean(bundledDir);

  let asiLoaderFile: string | undefined;
  let sigBypassPluginFile: string | undefined;

  if (cfg.win64PluginsPath && fs.existsSync(cfg.win64PluginsPath)) {
    try {
      const rootFiles = fs.readdirSync(cfg.win64PluginsPath);
      asiLoaderFile = rootFiles.find((f) => ASI_PROXY_DLLS.includes(f.toLowerCase()));

      const pluginsSub = path.join(cfg.win64PluginsPath, 'Plugins');
      const subFiles = fs.existsSync(pluginsSub) ? fs.readdirSync(pluginsSub) : [];
      const allFiles = [...rootFiles, ...subFiles];

      sigBypassPluginFile = allFiles.find((f) =>
        /(silverium|sigbypass|pakbypass|utocbypass|pakloader|everlight).*\.asi$/i.test(f)
      ) || allFiles.find((f) => /\.asi$/i.test(f));
    } catch {
      // ignore read errors
    }
  }

  const asiLoaderPresent = Boolean(asiLoaderFile);
  const sigBypassPluginPresent = Boolean(sigBypassPluginFile);
  const canLoadUnsignedPaks = asiLoaderPresent && sigBypassPluginPresent;

  let advice = 'Silverium Pak Runtime active — unsigned UE5 .pak / .utoc mods will mount in-game.';
  if (!canLoadUnsignedPaks) {
    if (bundledRuntimeAvailable) {
      advice =
        'Silverium Pak Runtime is ready in your vault — click "Deploy Pak Runtime" or Launch Game in Hybrid mode.';
    } else {
      advice =
        'Drop your Win64 ASI proxy (e.g. version.dll / winmm.dll) + Pak SigBypass .asi into %APPDATA%\\Silverium\\Runtime (or install via Archive) so UE5 mounts unsigned .pak mods.';
    }
  }

  return {
    bundledRuntimeAvailable,
    asiLoaderPresent,
    asiLoaderFile,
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
  const runtimeDir = getBundledRuntimeDir();
  if (!runtimeDir) {
    return {
      ok: false,
      deployedFiles: [],
      status: getPakLoaderStatus(cfg),
      error: 'No runtime DLL/ASI files found in resources/runtime or %APPDATA%\\Silverium\\Runtime.',
    };
  }
  if (!cfg.win64PluginsPath) {
    return {
      ok: false,
      deployedFiles: [],
      status: getPakLoaderStatus(cfg),
      error: 'Win64 directory not configured. Click "Locate Game Folder" in Settings.',
    };
  }

  const deployedFiles: string[] = [];
  const entries = fs.readdirSync(runtimeDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile() || !/\.(dll|asi|ini)$/i.test(entry.name)) continue;
    const src = path.join(runtimeDir, entry.name);
    const dst = /\.asi$/i.test(entry.name)
      ? path.join(cfg.win64PluginsPath, 'Plugins', entry.name)
      : path.join(cfg.win64PluginsPath, entry.name);
    const res = await copyFileWithElevation(src, dst);
    if (!res.ok) {
      return {
        ok: false,
        deployedFiles,
        status: getPakLoaderStatus(cfg),
        error: res.error || `Failed to deploy ${entry.name}`,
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
  const cfg = cfgInput || loadConfig();
  const runtimeDir = getBundledRuntimeDir();
  if (!runtimeDir || !cfg.win64PluginsPath || !fs.existsSync(cfg.win64PluginsPath)) return;

  try {
    const entries = fs.readdirSync(runtimeDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !/\.(dll|asi|ini)$/i.test(entry.name)) continue;
      const candidates = [
        path.join(cfg.win64PluginsPath, entry.name),
        path.join(cfg.win64PluginsPath, 'Plugins', entry.name),
      ];
      for (const target of candidates) {
        if (fs.existsSync(target)) {
          await removePathWithElevation(target);
        }
      }
    }
  } catch {
    // ignore cleanup errors
  }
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

  try {
    const psCmd = `$p = Get-Process -Name '${SHIPPING_PROCESS_NAME}' -ErrorAction SilentlyContinue | Select-Object -First 1; if ($p) { $p.Id }`;
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-Command', psCmd],
      { windowsHide: true, timeout: 3500 }
    );
    const trimmed = stdout.trim();
    if (trimmed && /^\d+$/.test(trimmed)) {
      running = true;
      pid = Number.parseInt(trimmed, 10);
    }
  } catch {
    // Process not running or PowerShell check timed out
  }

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
}

export async function triggerF10Reload(
  mode?: 'postmessage' | 'sendinput',
  onStatusChange?: (status: GameLiveStatus) => void
): Promise<{ ok: boolean; method: string; error?: string }> {
  const cfg = loadConfig();
  const effectiveMode = mode || cfg.reloadKeyMode || 'postmessage';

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
          'Windows blocked F10 because Silver Palace is running as Administrator. Run Silverium as Admin or press F10 in-game.',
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

  // Auto-deploy bundled Silverium Pak Runtime in Hybrid mode if .pak mods are enabled
  const pakStatus = getPakLoaderStatus(cfg);
  if (
    mode === 'hybrid' &&
    pakStatus.pakModsEnabled > 0 &&
    !pakStatus.canLoadUnsignedPaks &&
    pakStatus.bundledRuntimeAvailable
  ) {
    await deployBundledPakRuntime(cfg);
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
          : 'Opened Official Launcher (Authenticated session — click Start Game in launcher).';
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

  // Restores hidden/tray Launcher.exe windows via Win32 EnumWindows + spawns via ShellExecute
  const psCmd = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class SilveriumWindowWake {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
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