import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { GameLiveStatus, LaunchTarget, SilveriumConfig } from '../../src/shared/types';
import { loadConfig } from './storage';
import { isDiscordRpcConnected } from './discordRpc';
import { isOverlayOpen } from './overlayWindow';

const execFileAsync = promisify(execFile);

const SHIPPING_PROCESS_NAME = 'SilverPalaceClient-Win64-Shipping';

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
  };
  cachedStatus = status;
  return status;
}

export function getCachedGameStatus(): GameLiveStatus {
  const cfg = loadConfig();
  if (cachedStatus) {
    return {
      ...cachedStatus,
      pathsDetected: buildPathsDetected(cfg),
      lastReloadAt,
      spmiReady: isXxmiSpmiInstalled(cfg),
      overlayOpen: isOverlayOpen(),
      rpcConnected: isDiscordRpcConnected(),
    };
  }
  return {
    running: false,
    processName: `${SHIPPING_PROCESS_NAME}.exe`,
    pathsDetected: buildPathsDetected(cfg),
    lastReloadAt,
    spmiReady: isXxmiSpmiInstalled(cfg),
    overlayOpen: isOverlayOpen(),
    rpcConnected: isDiscordRpcConnected(),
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
[SilveriumPostMsg]::PostMessage($proc.MainWindowHandle, [SilveriumPostMsg]::WM_KEYDOWN, [IntPtr][SilveriumPostMsg]::VK_F10, [IntPtr]0x00440001) | Out-Null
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
  const spmiReady = isXxmiSpmiInstalled(cfg);
  const xxmiExe = findXxmiExecutable(cfg);
  const clientExe = findClientExecutable(cfg);
  const launcherExe = cfg.launcherPath && fs.existsSync(cfg.launcherPath) ? cfg.launcherPath : '';
  const customArgs = (cfg.customLaunchArgs || '').trim();

  let usedTarget: LaunchTarget = requested;
  let exePath = '';
  let args = customArgs;
  let note: string | undefined;
  if (requested === 'auto') {
    if (spmiReady && xxmiExe) {
      usedTarget = 'xxmi';
      exePath = xxmiExe;
    } else if (launcherExe) {
      usedTarget = 'launcher';
      exePath = launcherExe;
      args = customArgs;
    } else if (clientExe) {
      usedTarget = 'client';
      exePath = clientExe;
      note =
        'Official Launcher not found — direct client launch may close immediately without a session token.';
    }
  } else if (requested === 'client') {
    if (clientExe) {
      usedTarget = 'client';
      exePath = clientExe;
    } else if (launcherExe) {
      usedTarget = 'launcher';
      exePath = launcherExe;
      args = customArgs;
      note = 'Direct client not found — fell back to Official Launcher.';
    }
  } else if (requested === 'launcher') {
    if (launcherExe) {
      usedTarget = 'launcher';
      exePath = launcherExe;
      args = customArgs;
    } else if (clientExe) {
      usedTarget = 'client';
      exePath = clientExe;
      note = 'Official Launcher not found — fell back to Direct Client.';
    }
  } else if (requested === 'xxmi') {
    if (xxmiExe) {
      usedTarget = 'xxmi';
      exePath = xxmiExe;
      if (!spmiReady) {
        note =
          'Opened XXMI Launcher — note: XXMI has not added SPMI yet; use Official Launcher for Day-1 .pak / .asi mods.';
      }
    } else if (launcherExe) {
      usedTarget = 'launcher';
      exePath = launcherExe;
      args = customArgs;
      note = 'XXMI Launcher not found — fell back to Official Launcher.';
    } else if (clientExe) {
      usedTarget = 'client';
      exePath = clientExe;
      note = 'XXMI Launcher not found — fell back to Direct Client.';
    }
  }

  if (!exePath || !fs.existsSync(exePath)) {
    return {
      ok: false,
      error: `Executable not found for target "${requested}". Use "Locate Game Folder" or "Browse .exe" in Settings.`,
    };
  }

  // CRITICAL: Launch via PowerShell Start-Process (ShellExecuteEx) so UAC requireAdministrator EXEs (e.g. XXMI Launcher.exe) work cleanly instead of failing with Win32 error 740
  const esc = (s: string) => s.replace(/'/g, "''");
  const workDir = path.dirname(exePath);
  const psCmd = args
    ? `Start-Process -FilePath '${esc(exePath)}' -WorkingDirectory '${esc(workDir)}' -ArgumentList '${esc(args)}'`
    : `Start-Process -FilePath '${esc(exePath)}' -WorkingDirectory '${esc(workDir)}'`;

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

