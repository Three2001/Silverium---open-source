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
  schemaVersion: 2,
  gameVersion: '1.0.1.11+',
  updatedAt: '2026-12-17T06:30:00Z',
  enableHeuristicFallback: true,
  pakMountOrderBase: 10500,
  targets: [],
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