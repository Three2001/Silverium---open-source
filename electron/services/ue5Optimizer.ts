import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Ue5TweakPreset } from '../../src/shared/types';
import {
  copyFileWithElevation,
  loadConfig,
  saveConfig,
  writeFileWithElevation,
} from './storage';

const SILVERIUM_BLOCK_START = '; === SILVERIUM UE5 OPTIMIZER BEGIN ===';
const SILVERIUM_BLOCK_END = '; === SILVERIUM UE5 OPTIMIZER END ===';

const BASE_UE5_PRESETS: Omit<Ue5TweakPreset, 'applied'>[] = [
  {
    id: 'crisp-victorian-clarity',
    title: 'Crisp Victorian Clarity',
    subtitle:
      'Reduces heavy chromatic aberration, film grain, and lens flare haze so Silvernia architecture stays razor-sharp.',
    category: 'clarity',
    risk: 'safe',
    cvars: {
      'r.SceneColorFringeQuality': '0',
      'r.Tonemapper.GrainQuantization': '0',
      'r.Tonemapper.Quality': '1',
      'r.LensFlareQuality': '0',
      'r.MotionBlurQuality': '0',
    },
  },
  {
    id: 'shadow-fog-stabilizer',
    title: 'Shadow & Volumetric Fog Stabilizer',
    subtitle:
      'Stabilizes cascading shadow transitions and nocturnal volumetric fog dithering across gas-lit streets.',
    category: 'clarity',
    risk: 'safe',
    cvars: {
      'r.VolumetricFog.GridPixelSize': '8',
      'r.VolumetricFog.TemporalReprojection': '1',
      'r.Shadow.CSM.TransitionScale': '1.0',
      'r.Shadow.FilterMethod': '1',
    },
  },
  {
    id: 'shader-stutter-mitigation',
    title: 'Shader Stutter Mitigation',
    subtitle:
      'Enables asynchronous PSO precaching and pipeline cache warming to cut traversal micro-stutters on DX12.',
    category: 'performance',
    risk: 'safe',
    cvars: {
      'r.ShaderPipelineCache.Enabled': '1',
      'r.ShaderPipelineCache.BatchSize': '50',
      'r.ShaderPipelineCache.BackgroundBatchSize': '16',
      's.AsyncLoadingThreadEnabled': '1',
      'r.CreateShadersOnLoad': '1',
    },
  },
  {
    id: 'taa-tsr-sharpening',
    title: 'TAA / TSR Fine Sharpening',
    subtitle:
      'Tightens temporal super-resolution feedback and applies subtle post-AA sharpening for character textures & mods.',
    category: 'clarity',
    risk: 'safe',
    cvars: {
      'r.Tonemapper.Sharpen': '0.65',
      'r.TemporalAA.HistoryScreenPercentage': '100',
      'r.TSR.ShadingRejection.Flickering': '1',
      'r.MaxAnisotropy': '16',
    },
  },
  {
    id: 'frame-pacing-lock',
    title: 'Frame Pacing & Input Latency Trim',
    subtitle:
      'Reduces render queue lag and stabilizes frame-time variance during fast combat swaps.',
    category: 'framerate',
    risk: 'moderate',
    cvars: {
      'r.OneFrameThreadLag': '0',
      'r.GTSyncType': '1',
      'r.FinishCurrentFrame': '0',
      't.MaxFPS': '120',
    },
  },
  {
    id: 'vram-texture-streaming',
    title: '8 GB VRAM & Crisp Textures',
    subtitle:
      'Caps the UE5 texture pool to fit 8 GB GPUs alongside OptiScaler/DLSS 5 and disables async Nanite compute to stop smooth low-LOD textures and paging stutters.',
    category: 'performance',
    risk: 'safe',
    cvars: {
      'r.Streaming.LimitPoolSizeToVRAM': '1',
      'r.Streaming.PoolSize': '3584',
      'r.Streaming.MaxTempMemoryAllowed': '128',
      'r.MaxAnisotropy': '16',
      'r.Nanite.Streaming.AsyncCompute': '0',
    },
  },
];

export function getUe5Tweaks(): Ue5TweakPreset[] {
  const config = loadConfig();
  const appliedSet = new Set(config.appliedUe5Tweaks || []);
  return BASE_UE5_PRESETS.map((preset) => ({
    ...preset,
    applied: appliedSet.has(preset.id),
  }));
}

function stripSilveriumBlock(raw: string): string {
  const startIdx = raw.indexOf(SILVERIUM_BLOCK_START);
  const endIdx = raw.indexOf(SILVERIUM_BLOCK_END);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = raw.slice(0, startIdx).trimEnd();
    const after = raw.slice(endIdx + SILVERIUM_BLOCK_END.length).trimStart();
    return [before, after].filter(Boolean).join('\n\n');
  }
  return raw.trimEnd();
}

export async function applyUe5Tweaks(tweakIds: string[]): Promise<{
  ok: boolean;
  configPath: string;
  tweaks: Ue5TweakPreset[];
  error?: string;
}> {
  const config = loadConfig();
  const engineIniPath = path.join(config.ue5ConfigDir, 'Engine.ini');
  const backupPath = path.join(config.ue5ConfigDir, 'Engine.ini.silverium.bak');

  const selectedSet = new Set(tweakIds);
  const selectedPresets = BASE_UE5_PRESETS.filter((p) => selectedSet.has(p.id));

  let existingContent = '';
  if (fs.existsSync(engineIniPath)) {
    try {
      existingContent = fs.readFileSync(engineIniPath, 'utf-8');
    } catch (err) {
      return {
        ok: false,
        configPath: engineIniPath,
        tweaks: getUe5Tweaks(),
        error: `Failed to read Engine.ini: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    // Create one-time original backup before first modification
    if (!fs.existsSync(backupPath)) {
      const backupRes = await copyFileWithElevation(engineIniPath, backupPath);
      if (!backupRes.ok) {
        return {
          ok: false,
          configPath: engineIniPath,
          tweaks: getUe5Tweaks(),
          error: `Could not create Engine.ini.silverium.bak: ${backupRes.error}`,
        };
      }
    }
  }

  const cleaned = stripSilveriumBlock(existingContent);

  let nextContent = cleaned;
  if (selectedPresets.length > 0) {
    const mergedCvars: Record<string, string> = {};
    for (const preset of selectedPresets) {
      for (const [k, v] of Object.entries(preset.cvars)) {
        mergedCvars[k] = v;
      }
    }

    const lines: string[] = [
      SILVERIUM_BLOCK_START,
      `[SystemSettings]`,
      ...Object.entries(mergedCvars).map(([k, v]) => `${k}=${v}`),
      SILVERIUM_BLOCK_END,
    ];
    nextContent = [cleaned, lines.join('\r\n')].filter(Boolean).join('\r\n\r\n') + '\r\n';
  } else if (nextContent.length > 0) {
    nextContent = nextContent + '\r\n';
  }

  const writeRes = await writeFileWithElevation(engineIniPath, nextContent);
  if (!writeRes.ok) {
    return {
      ok: false,
      configPath: engineIniPath,
      tweaks: getUe5Tweaks(),
      error: writeRes.error || 'Failed to write Engine.ini',
    };
  }

  saveConfig({ appliedUe5Tweaks: selectedPresets.map((p) => p.id) });
  return {
    ok: true,
    configPath: engineIniPath,
    tweaks: getUe5Tweaks(),
  };
}

export async function restoreUe5ConfigBackup(): Promise<{ ok: boolean; message: string }> {
  const config = loadConfig();
  const engineIniPath = path.join(config.ue5ConfigDir, 'Engine.ini');
  const backupPath = path.join(config.ue5ConfigDir, 'Engine.ini.silverium.bak');

  if (!fs.existsSync(backupPath)) {
    // If no backup exists, strip any Silverium block from Engine.ini if present
    if (fs.existsSync(engineIniPath)) {
      const raw = fs.readFileSync(engineIniPath, 'utf-8');
      const cleaned = stripSilveriumBlock(raw);
      const res = await writeFileWithElevation(engineIniPath, cleaned ? `${cleaned}\r\n` : '');
      if (!res.ok) {
        return { ok: false, message: res.error || 'Failed to clean Engine.ini' };
      }
      saveConfig({ appliedUe5Tweaks: [] });
      return {
        ok: true,
        message: 'Removed Silverium tweak block from Engine.ini (no prior .bak file existed).',
      };
    }
    saveConfig({ appliedUe5Tweaks: [] });
    return { ok: false, message: 'No Engine.ini.silverium.bak backup found.' };
  }

  const copyRes = await copyFileWithElevation(backupPath, engineIniPath);
  if (!copyRes.ok) {
    return {
      ok: false,
      message: copyRes.error || 'Failed to restore Engine.ini from backup.',
    };
  }

  saveConfig({ appliedUe5Tweaks: [] });
  return {
    ok: true,
    message: `Restored original Engine.ini from ${backupPath}.`,
  };
}
