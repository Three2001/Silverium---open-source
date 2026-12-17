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

export const SILVERIUM_PATTERNS_FILENAME = 'SilveriumPatterns.json';
export const SILVERIUM_TELEMETRY_FILENAME = 'SilveriumRuntime.json';

export const DEFAULT_RUNTIME_PATTERNS: RuntimePatternConfig = {
  schemaVersion: 1,
  gameVersion: '1.0.1.11+',
  updatedAt: '2026-12-17T00:00:00Z',
  enableHeuristicFallback: true,
  pakMountOrderBase: 10500,
  targets: [
    {
      id: 'fpak_sig',
      description: 'UE5.4 FPak signature / signing check',
      action: 'patch',
      offset: 0,
      patchHex: 'B0 01 C3',
      patterns: [
        '48 89 5C 24 ? 48 89 6C 24 ? 48 89 74 24 ? 57 41 54 41 55 41 56 41 57 48 83 EC 20 48 8B F9 E8',
        '40 53 55 56 57 41 56 48 83 EC 40 48 8B F9 49 8B E8',
        '48 89 5C 24 ? 55 56 57 41 54 41 55 41 56 41 57 48 8D 6C 24 ? 48 81 EC ? ? ? ? 48 8B 05 ? ? ? ? 48 33 C4 48 89 45 ? 4C 8B FA 48 8B F1',
      ],
    },
    {
      id: 'iostore_sig',
      description: 'UE5.4 FIoStore .utoc TOC container signature check',
      action: 'patch',
      offset: 0,
      patchHex: 'B0 01 C3',
      patterns: [
        '48 89 5C 24 ? 48 89 74 24 ? 57 48 83 EC 30 48 8B F9 49 8B F0 48 8B DA E8 ? ? ? ? 84 C0',
        '40 55 53 56 57 41 54 41 56 41 57 48 8D 6C 24 ? 48 81 EC ? ? ? ? 4D 8B F1 49 8B F0 48 8B FA',
      ],
    },
    {
      id: 'fpak_mount',
      description: 'FPakPlatformFile::Mount',
      action: 'hook_mount',
      offset: 0,
      patterns: [
        '48 89 5C 24 ? 48 89 6C 24 ? 48 89 74 24 ? 57 41 54 41 55 41 56 41 57 48 81 EC ? ? ? ? 45 0F B6 F9 4D 8B E0 44 8B F2',
      ],
    },
    {
      id: 'fpak_unmount',
      description: 'FPakPlatformFile::Unmount',
      action: 'hook_unmount',
      offset: 0,
      patterns: [
        '48 89 5C 24 ? 48 89 74 24 ? 57 48 83 EC 40 48 8B F2 48 8B F9 48 8D 4C 24 ? E8',
      ],
    },
  ],
};

export function getEffectiveRuntimePatterns(cfg: SilveriumConfig): RuntimePatternConfig {
  if (
    cfg.runtimePatterns &&
    Array.isArray(cfg.runtimePatterns.targets) &&
    cfg.runtimePatterns.targets.length > 0
  ) {
    return cfg.runtimePatterns;
  }
  return DEFAULT_RUNTIME_PATTERNS;
}

export async function syncPatternsToDisk(cfg: SilveriumConfig): Promise<void> {
  const patterns = getEffectiveRuntimePatterns(cfg);
  const payload = {
    ...patterns,
    modStagingDir: cfg.ue5PakModsPath || '',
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