import * as fs from 'node:fs';
import * as path from 'node:path';
import type { SilveriumConfig } from '../../src/shared/types';

export const SILVER_PALACE_EPIC_APP_ID = '2a4ea9858dfc4c838604d7539c0f468a';

export interface WindowsEpicDiscoveryResult {
  appName: string;
  installLocations: string[];
  epicLauncherInstalled: boolean;
}

export function expandEpicCandidateGameRoots(baseDir: string): string[] {
  if (!baseDir) return [];
  const norm = path.normalize(baseDir);
  return [
    norm,
    path.join(norm, 'Silver Palace'),
    path.join(norm, 'Game', 'Silver Palace Epic'),
    path.join(norm, 'epic', 'Game', 'Silver Palace Epic'),
    path.join(norm, 'SilverPalaceLauncherEpic', 'epic', 'Game', 'Silver Palace Epic'),
  ];
}

function isSilverPalaceEpicEntry(fields: {
  appName?: unknown;
  displayName?: unknown;
  installLocation?: unknown;
  launchExecutable?: unknown;
}): boolean {
  const appName = typeof fields.appName === 'string' ? fields.appName.trim() : '';
  if (appName && appName.toLowerCase() === SILVER_PALACE_EPIC_APP_ID.toLowerCase()) {
    return true;
  }
  const combined = [fields.displayName, fields.installLocation, fields.launchExecutable]
    .filter((v): v is string => typeof v === 'string')
    .join(' ');
  return /silver\s*palace/i.test(combined);
}

export function discoverWindowsEpicSilverPalace(options?: {
  programData?: string;
  programFilesX86?: string;
  programFiles?: string;
}): WindowsEpicDiscoveryResult | null {
  const programData =
    options?.programData ?? (process.env.PROGRAMDATA || 'C:\\ProgramData');
  const programFilesX86 =
    options?.programFilesX86 ??
    (process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)');
  const programFiles =
    options?.programFiles ?? (process.env.ProgramFiles || 'C:\\Program Files');

  const epicLauncherCandidates = [
    path.join(
      programFilesX86,
      'Epic Games',
      'Launcher',
      'Portal',
      'Binaries',
      'Win64',
      'EpicGamesLauncher.exe'
    ),
    path.join(
      programFilesX86,
      'Epic Games',
      'Launcher',
      'Portal',
      'Binaries',
      'Win32',
      'EpicGamesLauncher.exe'
    ),
    path.join(
      programFiles,
      'Epic Games',
      'Launcher',
      'Portal',
      'Binaries',
      'Win64',
      'EpicGamesLauncher.exe'
    ),
  ];
  const epicLauncherInstalled = epicLauncherCandidates.some((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  });

  const installLocations: string[] = [];
  const seen = new Set<string>();
  let detectedAppName = SILVER_PALACE_EPIC_APP_ID;
  let foundEntry = false;

  const pushLoc = (loc?: unknown) => {
    if (typeof loc !== 'string' || !loc.trim()) return;
    const normalized = path.normalize(loc.trim());
    const key = normalized.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      installLocations.push(normalized);
    }
  };

  // 1. Scan Epic Games Launcher Manifests/*.item
  const manifestsDir = path.join(
    programData,
    'Epic',
    'EpicGamesLauncher',
    'Data',
    'Manifests'
  );
  if (fs.existsSync(manifestsDir)) {
    try {
      for (const entry of fs.readdirSync(manifestsDir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.item')) continue;
        try {
          const raw = fs.readFileSync(path.join(manifestsDir, entry.name), 'utf-8');
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          if (
            isSilverPalaceEpicEntry({
              appName: parsed.AppName,
              displayName: parsed.DisplayName,
              installLocation: parsed.InstallLocation,
              launchExecutable: parsed.LaunchExecutable,
            })
          ) {
            foundEntry = true;
            if (typeof parsed.AppName === 'string' && parsed.AppName.trim()) {
              detectedAppName = parsed.AppName.trim();
            }
            pushLoc(parsed.InstallLocation);
          }
        } catch {
          // ignore malformed manifest
        }
      }
    } catch {
      // ignore unreadable manifests dir
    }
  }

  // 2. Scan LauncherInstalled.dat
  const installedDatPath = path.join(
    programData,
    'Epic',
    'UnrealEngineLauncher',
    'LauncherInstalled.dat'
  );
  if (fs.existsSync(installedDatPath)) {
    try {
      const raw = fs.readFileSync(installedDatPath, 'utf-8');
      const parsed = JSON.parse(raw) as {
        InstallationList?: Array<Record<string, unknown>>;
      };
      for (const item of parsed.InstallationList || []) {
        if (!item || typeof item !== 'object') continue;
        if (
          isSilverPalaceEpicEntry({
            appName: item.AppName,
            installLocation: item.InstallLocation,
          })
        ) {
          foundEntry = true;
          if (typeof item.AppName === 'string' && item.AppName.trim()) {
            detectedAppName = item.AppName.trim();
          }
          pushLoc(item.InstallLocation);
        }
      }
    } catch {
      // ignore unreadable dat file
    }
  }

  if (!foundEntry) return null;

  return {
    appName: detectedAppName,
    installLocations,
    epicLauncherInstalled,
  };
}

export function isEpicGameInstall(
  cfg: Pick<SilveriumConfig, 'win64PluginsPath' | 'shippingExePath' | 'launcherPath' | 'epicAppName'>
): boolean {
  if (cfg.epicAppName && cfg.epicAppName.trim().length > 0) {
    return true;
  }

  const win64 = cfg.win64PluginsPath || '';
  if (win64) {
    try {
      if (fs.existsSync(path.join(win64, 'EOSSDK-Win64-Shipping.dll'))) {
        return true;
      }
    } catch {
      // ignore
    }
  }

  const probes = [cfg.win64PluginsPath, cfg.shippingExePath, cfg.launcherPath].filter(
    (p): p is string => Boolean(p)
  );
  for (const p of probes) {
    if (/silver\s*palace\s*epic|silverpalacelauncherepic|epic\s*games/i.test(p)) {
      return true;
    }
    try {
      let cursor = path.resolve(p);
      for (let i = 0; i < 6; i++) {
        if (fs.existsSync(path.join(cursor, '.egstore'))) {
          return true;
        }
        const parent = path.dirname(cursor);
        if (parent === cursor) break;
        cursor = parent;
      }
    } catch {
      // ignore
    }
  }

  return false;
}

export function isWindowsEpicLauncherInstalled(): boolean {
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  return [
    path.join(
      programFilesX86,
      'Epic Games',
      'Launcher',
      'Portal',
      'Binaries',
      'Win64',
      'EpicGamesLauncher.exe'
    ),
    path.join(
      programFilesX86,
      'Epic Games',
      'Launcher',
      'Portal',
      'Binaries',
      'Win32',
      'EpicGamesLauncher.exe'
    ),
    path.join(
      programFiles,
      'Epic Games',
      'Launcher',
      'Portal',
      'Binaries',
      'Win64',
      'EpicGamesLauncher.exe'
    ),
  ].some((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  });
}

export function buildEpicLaunchUri(appName?: string): string {
  const id = (appName || SILVER_PALACE_EPIC_APP_ID).trim() || SILVER_PALACE_EPIC_APP_ID;
  return `com.epicgames.launcher://apps/${encodeURIComponent(id)}?action=launch&silent=true`;
}
