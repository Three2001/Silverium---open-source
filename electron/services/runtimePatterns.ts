import * as fs from 'node:fs';
import * as path from 'node:path';
import type {
  RuntimePatternConfig,
  RuntimeTelemetryReport,
  SilveriumConfig,
} from '../../src/shared/types';
import {
  atomicWriteJsonSync,
  ensureDirSync,
  getRuntimeVaultDir,
  writeFileWithElevation,
} from './storage';
import { inferWinePrefixFromPath, IS_LINUX, linuxToWinePath } from './linuxSupport';

export const SILVERIUM_PATTERNS_FILENAME = 'SilveriumPatterns.json';
export const SILVERIUM_TELEMETRY_FILENAME = 'SilveriumRuntime.json';

export const DEFAULT_RUNTIME_PATTERNS: RuntimePatternConfig = {
  schemaVersion: 3,
  gameVersion: '1.0.1.11+',
  updatedAt: '2026-12-17T07:25:00Z',
  enableHeuristicFallback: true,
  pakMountOrderBase: 10500,
  targets: [
    {
      id: 'fpak_sig',
      description: 'Silver Palace 1.0.1.11+ FPak chunk signature check (+0x235F680)',
      action: 'patch',
      offset: 0,
      patchHex: 'B0 01 C3',
      patterns: [
        '40 55 53 56 57 41 56 41 57 48 8D 6C 24 D1 48 81 EC 88 00 00 00 48 8B 05 ? ? ? ? 48 33 C4 48 89 45 17 83 39 00 49 8B F8 4C 8B F1 75 ?',
      ],
    },
    {
      id: 'iostore_sig',
      description: 'Silver Palace 1.0.1.11+ FIoStore .utoc SHA1 block signature check (+0x237486C)',
      action: 'patch',
      offset: 10,
      patchHex:
        '90 90 90 90 90 90 90 90 90 90 90 90 90 90 90 90 90 90 90 90 90 90 90 90 90 90 90',
      patterns: [
        '49 8B 07 48 3B 85 ? ? ? ? 75 ? 49 8B 47 08 48 3B 85 ? ? ? ? 75 ? 41 8B 47 10 3B 85 ? ? ? ? 75 ?',
      ],
    },
  ],
};

export function getEffectiveRuntimePatterns(cfg: SilveriumConfig): RuntimePatternConfig {
  if (
    cfg.runtimePatterns &&
    typeof cfg.runtimePatterns.schemaVersion === 'number' &&
    cfg.runtimePatterns.schemaVersion >= DEFAULT_RUNTIME_PATTERNS.schemaVersion &&
    Array.isArray(cfg.runtimePatterns.targets)
  ) {
    return cfg.runtimePatterns;
  }
  return DEFAULT_RUNTIME_PATTERNS;
}

export async function syncPatternsToDisk(cfg: SilveriumConfig): Promise<void> {
  const patterns = getEffectiveRuntimePatterns(cfg);
  let modStagingDir = cfg.ue5PakModsPath || '';
  if (IS_LINUX && modStagingDir) {
    const defaultInWin64 = cfg.win64PluginsPath
      ? path.resolve(path.join(cfg.win64PluginsPath, 'SilveriumMods'))
      : '';
    if (defaultInWin64 && path.resolve(modStagingDir) === defaultInWin64) {
      // Let SilveriumRuntime.asi resolve g_win64Dir / L"SilveriumMods" natively inside Wine
      modStagingDir = '';
    } else {
      const prefix =
        cfg.linuxRunner?.winePrefix ||
        inferWinePrefixFromPath(cfg.win64PluginsPath) ||
        inferWinePrefixFromPath(modStagingDir);
      modStagingDir = linuxToWinePath(modStagingDir, prefix);
    }
  }
  const payload = {
    ...patterns,
    modStagingDir,
  };

  const vaultDir = getRuntimeVaultDir();
  ensureDirSync(vaultDir);
  atomicWriteJsonSync(path.join(vaultDir, SILVERIUM_PATTERNS_FILENAME), payload);

  if (cfg.win64PluginsPath && fs.existsSync(cfg.win64PluginsPath)) {
    const targetPath = path.join(cfg.win64PluginsPath, SILVERIUM_PATTERNS_FILENAME);
    await writeFileWithElevation(targetPath, JSON.stringify(payload, null, 2));
  }
}

export function readRuntimeTelemetry(win64Dir?: string): RuntimeTelemetryReport | null {
  if (!win64Dir) return null;
  const telemetryPath = path.join(win64Dir, SILVERIUM_TELEMETRY_FILENAME);
  if (!fs.existsSync(telemetryPath)) return null;
  try {
    const raw = fs.readFileSync(telemetryPath, 'utf-8');
    const parsed = JSON.parse(raw) as RuntimeTelemetryReport;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}