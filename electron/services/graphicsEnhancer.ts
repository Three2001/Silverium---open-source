import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { path7za } from '7zip-bin';
import type {
  Dlss5PreSrPreset,
  Dlss5Style,
  GraphicsEnhancerConfig,
  GraphicsEnhancerStatus,
  GraphicsInstallProgress,
  GraphicsPresetItem,
  ModdingMode,
  OptiScalerVariant,
  ReshadeRepairReport,
  SilveriumConfig,
} from '../../src/shared/types';
import { SILVERIUM_BRANDING } from '../../src/shared/branding';
import {
  ensureDirSync,
  getBundled7zPath,
  getRuntimeVaultDir,
  getTempDir,
  isPermissionError,
  loadConfig,
  locateGameRoot,
  removePathWithElevation,
  runElevatedPowerShell,
  saveConfig,
  writeFileWithElevation,
} from './storage';
import {
  ensureUalLoaderDeployed,
  forceCloseLauncherAndGameProcesses,
  resolveBestActiveGameRootForRepair,
} from './liveReload';
import { ensureExecutableBit, extractArchiveLinux, IS_WINDOWS } from './linuxSupport';

const execFileAsync = promisify(execFile);

const OPTISCALER_NIGHTLY_REPO = 'optiscaler/OptiScaler-nightly';
const OPTISCALER_STABLE_REPO = 'optiscaler/OptiScaler';
const OPTISCALER_DLSS5_REPO = 'Skynizz/optiscaler-dlss5';
const OPTISCALER_NVFP4_REPO = 'wilsjo2/OptiScaler-DLSSNR-PreSR-Multipass';
const RHI_REPO = 'RankFTW/rhi-repo';
const DLSS5_MODEL_SIGNED_TAG = 'dlssnr-310.9.16-nvidia';
const DLSS5_MODEL_COMPAT_TAG = 'dlssnr-310.8.SF-v2';
const OPTISCALER_STABLE_FALLBACK = {
  url: 'https://github.com/optiscaler/OptiScaler/releases/download/v0.9.5/Optiscaler_0.9.5-final.20261116.7z',
  name: 'Optiscaler_0.9.5-final.20261116.7z',
  tag: 'v0.9.5',
};
const OPTISCALER_DLSS5_FALLBACK = {
  url: 'https://github.com/Skynizz/optiscaler-dlss5/releases/download/v1.3.0/OptiScaler-DLSS5-1.3.0-win-x64.zip',
  name: 'OptiScaler-DLSS5-1.3.0-win-x64.zip',
  tag: 'v1.3.0',
};
const RESHADE_HOMEPAGE_URL = 'https://reshade.me';
const RESHADE_FALLBACK_URL = 'https://reshade.me/downloads/ReShade_Setup_6.9.0.exe';
const RESHADE_ADDON_FALLBACK_URL = 'https://reshade.me/downloads/ReShade_Setup_6.9.1_Addon.exe';

const DLSS5_RTX50_SIGNED_SHA256_SET = new Set([
  'e16bcf15e16e13f527491cdf7845b2fe6521a738d8f7c9c721866a8496e1fc8e', // 310.8
  '2bc19bc09a7b89dd44f73e2ac0108fcc586e2154bdd0830f242f4f040e28789f', // 310.9.16
]);
const DLSS5_COMPAT_SHA256 =
  'e67dee209320cdafe0e93e45675d7aa34323a53acc57a72b2e40a181581c989a';

export const SHADER_PACK_SCHEMA = 3;

interface ShaderPackSource {
  id: string;
  label: string;
  url: string;
  subfolder?: string;
  excludeFiles?: string[];
}

// Merge order matters: core-slim MUST run last so official ReShade 6.x headers
// (ReShade.fxh, ReShadeUI.fxh, Macros.fxh, Blending.fxh) are never overwritten.
export const SHADER_PACK_SOURCES: ShaderPackSource[] = [
  {
    id: 'sweetfx',
    label: 'SweetFX Core Filters (CAS, SMAA, Curves, Vibrance)',
    url: 'https://github.com/CeeJayDK/SweetFX/archive/refs/heads/master.zip',
  },
  {
    id: 'quint-fx',
    label: 'qUINT Lightroom, Bloom & Sharpness',
    url: 'https://github.com/martymcmodding/qUINT/archive/refs/heads/master.zip',
  },
  {
    id: 'astray-fx',
    label: 'AstrayFX Clarity, Blooming HDR & Smart Sharp',
    url: 'https://github.com/BlueSkyDefender/AstrayFX/archive/refs/heads/master.zip',
    subfolder: 'AstrayFX',
    excludeFiles: ['RadiantGI.fx', 'Limbo_Mod.fx', 'SnowScape.fx'],
  },
  {
    id: 'otis-fx',
    label: 'OtisFX Cinematic DOF, Emphasize & MultiLUT',
    url: 'https://github.com/FransBouma/OtisFX/archive/refs/heads/master.zip',
    subfolder: 'OtisFX',
  },
  {
    id: 'immerse',
    label: 'iMMERSE (Immersive AO / MXAO, Solaris, Launchpad)',
    url: 'https://github.com/martymcmodding/iMMERSE/archive/refs/heads/main.zip',
    subfolder: 'iMMERSE',
  },
  {
    id: 'prod80',
    label: 'Prod80 Color Grading, Contrast & Bloom',
    url: 'https://github.com/prod80/prod80-ReShade-Repository/archive/refs/heads/master.zip',
    subfolder: 'Prod80',
  },
  {
    id: 'glamarye',
    label: 'Glamarye Fast AO, GI & Sharpening',
    url: 'https://github.com/rj200/Glamarye_Fast_Effects_for_ReShade/archive/refs/heads/main.zip',
    subfolder: 'Glamarye',
  },
  {
    id: 'fubax',
    label: 'Fubax Filmic Sharpening & Bloom',
    url: 'https://github.com/Fubaxiusz/fubax-shaders/archive/refs/heads/master.zip',
    subfolder: 'Fubax',
  },
  {
    id: 'standard-legacy',
    label: 'Standard ReShade Effects (FilmicPass, AmbientLight, MagicBloom)',
    url: 'https://github.com/crosire/reshade-shaders/archive/refs/heads/legacy.zip',
    subfolder: 'Legacy',
    excludeFiles: ['ReflectiveBumpMapping.fx', 'HQ4X.fx'],
  },
  {
    id: 'core-slim',
    label: 'ReShade Core Headers & LUTs',
    url: 'https://github.com/crosire/reshade-shaders/archive/refs/heads/slim.zip',
  },
];

export const DEFAULT_GRAPHICS_CONFIG: GraphicsEnhancerConfig = {
  optiscalerEnabled: false,
  optiscalerChannel: 'nightly',
  optiscalerVariant: 'standard',
  dlss5Preset: 'quality',
  dlss5Style: 'natural',
  dlss5Passes: 1,
  dlss5RegionMask: 0,
  dlss5WorkingScale: 1.0,
  dlss5Rtx40Mfg: false,
  upscalerBackend: 'auto',
  sharpnessOverride: true,
  sharpnessValue: 0.45,
  dxgiSpoofing: 'auto',
  fpsOverlayEnabled: false,
  reshadeEnabled: false,
  reshadeAddonBuild: false,
  reshadeDepthAntiFlicker: true,
  reshadePerformanceMode: true,
  activePresetFile: 'Rose.ini',
  effectToggleKey: 'F6',
};

export const LEGACY_PRESET_FILE_MAP: Record<string, string> = {
  'warm_rose_glow.ini': 'Rose.ini',
  'victorian_gold_clarity.ini': 'Gold.ini',
  'neural_sunset_relight.ini': 'Sunset.ini',
  'pure_native_sharpness.ini': 'Crisp.ini',
  'vibrant_anime_pop.ini': 'Vivid.ini',
  'silvernia_noir.ini': 'Noir.ini',
  'porcelain_portrait.ini': 'Soft.ini',
  'emerald_gaslight_cinema.ini': 'Cinema.ini',
};

export function migratePresetFileName(fileName: string): string {
  if (!fileName) return DEFAULT_GRAPHICS_CONFIG.activePresetFile;
  const mapped = LEGACY_PRESET_FILE_MAP[fileName.toLowerCase()];
  return mapped || fileName;
}

interface BuiltInPresetSpec {
  id: string;
  name: string;
  description: string;
  fileName: string;
  previewFilterCss: string;
  accentHex: string;
  tags: string[];
  effects: string[];
  perfCost: 1 | 2 | 3;
  bestFor: string;
  iniBody: string;
}

export const BUILTIN_RESHADE_PRESETS: BuiltInPresetSpec[] = [
  {
    id: 'rose',
    name: 'Rose',
    description:
      'Warm rose grading with soft bloom and gentle sharpening for natural skin tones and sunlit streets.',
    fileName: 'Rose.ini',
    previewFilterCss: 'contrast(1.10) saturate(1.22) sepia(0.14) hue-rotate(-6deg) brightness(1.04)',
    accentHex: '#f497a9',
    tags: ['Portrait', 'Scenery', 'Soft', 'Lighting'],
    effects: ['CAS Sharpen', 'Lightroom', 'Bloom', 'Curves'],
    perfCost: 2,
    bestFor: 'All-round',
    iniBody: [
      'Techniques=ContrastAdaptiveSharpen@CAS.fx,Lightroom@qUINT_lightroom.fx,Bloom@qUINT_bloom.fx,Curves@Curves.fx,Vibrance@Vibrance.fx',
      '',
      '[CAS.fx]',
      'Contrast=0.100000',
      'Sharpening=0.550000',
      '',
      '[qUINT_bloom.fx]',
      'BLOOM_INTENSITY=0.720000',
      'BLOOM_CURVE=1.650000',
      'BLOOM_SAT=1.150000',
      '',
      '[Curves.fx]',
      'Contrast=0.140000',
      'Formula=4',
      'Mode=0',
      '',
      '[Vibrance.fx]',
      'Vibrance=0.160000',
      'VibranceRGBBalance=1.140000,0.980000,0.960000',
    ].join('\r\n'),
  },
  {
    id: 'gold',
    name: 'Gold',
    description:
      'Warm brass highlights, deeper shadows, and crisp texture detail across cobblestone streets and outfits.',
    fileName: 'Gold.ini',
    previewFilterCss: 'contrast(1.16) saturate(1.16) sepia(0.16) brightness(1.03)',
    accentHex: '#D4AF6A',
    tags: ['Scenery', 'Realistic', 'Cinematic', 'Sharp'],
    effects: ['CAS Sharpen', 'Curves', 'LumaSharpen'],
    perfCost: 1,
    bestFor: 'City Exploration',
    iniBody: [
      'Techniques=ContrastAdaptiveSharpen@CAS.fx,Curves@Curves.fx,Vibrance@Vibrance.fx,LumaSharpen@LumaSharpen.fx',
      '',
      '[CAS.fx]',
      'Contrast=0.180000',
      'Sharpening=0.680000',
      '',
      '[Curves.fx]',
      'Contrast=0.200000',
      'Formula=4',
      'Mode=0',
      '',
      '[Vibrance.fx]',
      'Vibrance=0.140000',
      'VibranceRGBBalance=1.100000,1.030000,0.920000',
      '',
      '[LumaSharpen.fx]',
      'sharp_strength=0.550000',
    ].join('\r\n'),
  },
  {
    id: 'sunset',
    name: 'Sunset',
    description:
      'Golden-hour HDR relighting with atmospheric bloom and balanced contrast for scenic captures.',
    fileName: 'Sunset.ini',
    previewFilterCss: 'contrast(1.18) saturate(1.28) sepia(0.24) hue-rotate(-8deg) brightness(1.03)',
    accentHex: '#fb923c',
    tags: ['Lighting', 'Scenery', 'Cinematic'],
    effects: ['FakeHDR', 'Bloom', 'CAS Sharpen', 'Vibrance'],
    perfCost: 2,
    bestFor: 'Golden Hour',
    iniBody: [
      'Techniques=HDR@FakeHDR.fx,Bloom@qUINT_bloom.fx,ContrastAdaptiveSharpen@CAS.fx,Vibrance@Vibrance.fx',
      '',
      '[FakeHDR.fx]',
      'HDRPower=1.220000',
      'radius1=0.790000',
      'radius2=0.870000',
      '',
      '[qUINT_bloom.fx]',
      'BLOOM_INTENSITY=0.880000',
      'BLOOM_CURVE=1.500000',
      'BLOOM_SAT=1.250000',
      '',
      '[CAS.fx]',
      'Contrast=0.120000',
      'Sharpening=0.600000',
      '',
      '[Vibrance.fx]',
      'Vibrance=0.200000',
      'VibranceRGBBalance=1.150000,1.020000,0.880000',
    ].join('\r\n'),
  },
  {
    id: 'crisp',
    name: 'Crisp',
    description:
      'Clean anti-aliasing and adaptive sharpening that removes UE5 softness without altering original colors.',
    fileName: 'Crisp.ini',
    previewFilterCss: 'contrast(1.10) saturate(1.04) brightness(1.02)',
    accentHex: '#6ec8f5',
    tags: ['Sharp', 'Realistic'],
    effects: ['SMAA', 'CAS Sharpen', 'DELC Sharpen'],
    perfCost: 1,
    bestFor: 'High FPS',
    iniBody: [
      'Techniques=SMAA@SMAA.fx,ContrastAdaptiveSharpen@CAS.fx,DELC_Sharpen@qUINT_sharp.fx',
      '',
      '[CAS.fx]',
      'Contrast=0.120000',
      'Sharpening=0.820000',
      '',
      '[SMAA.fx]',
      'CornerRounding=25',
      'EdgeDetectionThreshold=0.080000',
      'MaxSearchSteps=32',
    ].join('\r\n'),
  },
  {
    id: 'vivid',
    name: 'Vivid',
    description:
      'Bright anime midtones and stronger outfit saturation that help character models stand out.',
    fileName: 'Vivid.ini',
    previewFilterCss: 'contrast(1.09) saturate(1.38) brightness(1.06)',
    accentHex: '#c084fc',
    tags: ['Anime', 'Portrait', 'Sharp'],
    effects: ['CAS Sharpen', 'Technicolor2', 'Vibrance'],
    perfCost: 1,
    bestFor: 'Character Skins',
    iniBody: [
      'Techniques=ContrastAdaptiveSharpen@CAS.fx,Technicolor2@Technicolor2.fx,Vibrance@Vibrance.fx',
      '',
      '[CAS.fx]',
      'Contrast=0.060000',
      'Sharpening=0.650000',
      '',
      '[Technicolor2.fx]',
      'Brightness=1.040000',
      'ColorStrength=0.150000,0.150000,0.150000',
      'Saturation=1.140000',
      'Strength=0.450000',
      '',
      '[Vibrance.fx]',
      'Vibrance=0.240000',
    ].join('\r\n'),
  },
  {
    id: 'noir',
    name: 'Noir',
    description:
      'Deep shadows, cool silver moonlight tones, and subtle vignette framing for night scenes.',
    fileName: 'Noir.ini',
    previewFilterCss: 'contrast(1.26) saturate(0.76) hue-rotate(-10deg) brightness(0.95)',
    accentHex: '#94a3b8',
    tags: ['Cinematic', 'Scenery', 'Lighting'],
    effects: ['Levels', 'Curves', 'Vignette', 'LumaSharpen'],
    perfCost: 1,
    bestFor: 'Night & Story',
    iniBody: [
      'Techniques=Levels@Levels.fx,Curves@Curves.fx,Vibrance@Vibrance.fx,Vignette@Vignette.fx,LumaSharpen@LumaSharpen.fx',
      '',
      '[Levels.fx]',
      'BlackPoint=8',
      'WhitePoint=248',
      '',
      '[Curves.fx]',
      'Contrast=0.260000',
      'Formula=2',
      'Mode=0',
      '',
      '[Vibrance.fx]',
      'Vibrance=-0.140000',
      'VibranceRGBBalance=0.940000,1.000000,1.120000',
      '',
      '[Vignette.fx]',
      'Amount=-0.320000',
      'Radius=2.150000',
      '',
      '[LumaSharpen.fx]',
      'sharp_strength=0.750000',
    ].join('\r\n'),
  },
  {
    id: 'soft',
    name: 'Soft',
    description:
      'Gentle highlight diffusion with fine hair and eye sharpening built for close-up portraits.',
    fileName: 'Soft.ini',
    previewFilterCss: 'contrast(1.06) saturate(1.12) brightness(1.07)',
    accentHex: '#fbcfe8',
    tags: ['Portrait', 'Soft', 'Anime'],
    effects: ['Bloom', 'Curves', 'CAS Sharpen', 'Vibrance'],
    perfCost: 2,
    bestFor: 'Portraits',
    iniBody: [
      'Techniques=Bloom@qUINT_bloom.fx,Curves@Curves.fx,ContrastAdaptiveSharpen@CAS.fx,Vibrance@Vibrance.fx',
      '',
      '[qUINT_bloom.fx]',
      'BLOOM_INTENSITY=0.620000',
      'BLOOM_CURVE=1.850000',
      '',
      '[Curves.fx]',
      'Contrast=0.080000',
      'Formula=4',
      'Mode=0',
      '',
      '[CAS.fx]',
      'Contrast=0.040000',
      'Sharpening=0.480000',
      '',
      '[Vibrance.fx]',
      'Vibrance=0.100000',
    ].join('\r\n'),
  },
  {
    id: 'cinema',
    name: 'Cinema',
    description:
      'Teal-emerald shadows paired with warm lamps and local clarity for dramatic cutscene tone.',
    fileName: 'Cinema.ini',
    previewFilterCss: 'contrast(1.19) saturate(1.14) sepia(0.10) hue-rotate(8deg) brightness(0.99)',
    accentHex: '#5CC48A',
    tags: ['Cinematic', 'Lighting', 'Realistic'],
    effects: ['Clarity', 'Curves', 'Vibrance', 'CAS Sharpen'],
    perfCost: 2,
    bestFor: 'Cutscenes',
    iniBody: [
      'Techniques=Clarity@Clarity.fx,Curves@Curves.fx,Vibrance@Vibrance.fx,ContrastAdaptiveSharpen@CAS.fx',
      '',
      '[Curves.fx]',
      'Contrast=0.220000',
      'Formula=4',
      'Mode=0',
      '',
      '[Vibrance.fx]',
      'Vibrance=0.120000',
      'VibranceRGBBalance=0.940000,1.080000,1.020000',
      '',
      '[CAS.fx]',
      'Contrast=0.120000',
      'Sharpening=0.580000',
    ].join('\r\n'),
  },
  {
    id: 'hdr',
    name: 'HDR',
    description:
      'Expanded AstrayFX Blooming HDR with Clarity and Deband for clean highlights and crisp midtones.',
    fileName: 'HDR.ini',
    previewFilterCss: 'contrast(1.17) saturate(1.20) brightness(1.04)',
    accentHex: '#38bdf8',
    tags: ['Lighting', 'Realistic', 'Sharp'],
    effects: ['Blooming HDR', 'Clarity', 'CAS Sharpen', 'Deband'],
    perfCost: 2,
    bestFor: 'Bright Exteriors',
    iniBody: [
      'Techniques=Blooming_HDR@BloomingHDR.fx,Clarity@Clarity.fx,ContrastAdaptiveSharpen@CAS.fx,Deband@Deband.fx',
      '',
      '[CAS.fx]',
      'Contrast=0.100000',
      'Sharpening=0.560000',
    ].join('\r\n'),
  },
  {
    id: 'dream',
    name: 'Dream',
    description:
      'Soft filmic contrast with airy bloom and subtle warmth for relaxed screenshots and town walks.',
    fileName: 'Dream.ini',
    previewFilterCss: 'contrast(1.07) saturate(1.18) sepia(0.10) brightness(1.06)',
    accentHex: '#a78bfa',
    tags: ['Soft', 'Anime', 'Scenery'],
    effects: ['Bloom', 'FilmicPass', 'CAS Sharpen', 'Vibrance'],
    perfCost: 2,
    bestFor: 'Screenshots',
    iniBody: [
      'Techniques=Bloom@qUINT_bloom.fx,FilmicPass@FilmicPass.fx,ContrastAdaptiveSharpen@CAS.fx,Vibrance@Vibrance.fx',
      '',
      '[qUINT_bloom.fx]',
      'BLOOM_INTENSITY=0.780000',
      'BLOOM_CURVE=1.700000',
      'BLOOM_SAT=1.180000',
      '',
      '[CAS.fx]',
      'Contrast=0.060000',
      'Sharpening=0.450000',
      '',
      '[Vibrance.fx]',
      'Vibrance=0.140000',
    ].join('\r\n'),
  },
  {
    id: 'immersive',
    name: 'Immersive',
    description:
      'Marty McFly iMMERSE AO (MXAO) and Solaris bloom paired with anti-flicker UE5 reversed-Z depth.',
    fileName: 'Immersive.ini',
    previewFilterCss: 'contrast(1.15) saturate(1.14) brightness(1.02)',
    accentHex: '#56d6c8',
    tags: ['Realistic', 'Lighting', 'Scenery', 'Cinematic'],
    effects: ['Launchpad', 'MXAO (Immersive AO)', 'Solaris Bloom', 'CAS Sharpen'],
    perfCost: 3,
    bestFor: 'Depth & Lighting',
    iniBody: [
      'PreprocessorDefinitions=RESHADE_DEPTH_INPUT_IS_UPSIDE_DOWN=0,RESHADE_DEPTH_INPUT_IS_REVERSED=1,RESHADE_DEPTH_INPUT_IS_LOGARITHMIC=0',
      'Techniques=MartysMods_Launchpad@MartysMods_LAUNCHPAD.fx,MartysMods_MXAO@MartysMods_MXAO.fx,MartysMods_SOLARIS@MartysMods_SOLARIS.fx,ContrastAdaptiveSharpen@CAS.fx',
      '',
      '[MartysMods_MXAO.fx]',
      'MXAO_SAMPLE_RADIUS=2.400000',
      'MXAO_GLOBAL_RENDER_SCALE=0.800000',
      'MXAO_SSAO_AMOUNT=1.150000',
      '',
      '[MartysMods_SOLARIS.fx]',
      'BLOOM_STRENGTH=0.220000',
      '',
      '[CAS.fx]',
      'Contrast=0.100000',
      'Sharpening=0.450000',
    ].join('\r\n'),
  },
];

function getGraphicsVaultRoot(): string {
  const dir = path.join(getRuntimeVaultDir(), 'Graphics');
  ensureDirSync(dir);
  return dir;
}

function getOptiVaultDir(): string {
  const dir = path.join(getGraphicsVaultRoot(), 'optiscaler');
  ensureDirSync(dir);
  return dir;
}

function getDlss5VaultDir(): string {
  const dir = path.join(getGraphicsVaultRoot(), 'optiscaler-dlss5');
  ensureDirSync(dir);
  return dir;
}

function getNvfp4VaultDir(): string {
  const dir = path.join(getGraphicsVaultRoot(), 'optiscaler-nvfp4');
  ensureDirSync(dir);
  return dir;
}

function getReshadeVaultDir(): string {
  const dir = path.join(getGraphicsVaultRoot(), 'reshade');
  ensureDirSync(dir);
  return dir;
}

function getPresetsVaultDir(): string {
  const dir = path.join(getGraphicsVaultRoot(), 'presets');
  ensureDirSync(dir);
  return dir;
}

function isPeBinarySync(filePath: string, minBytes = 1024): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < minBytes) return false;
    const fd = fs.openSync(filePath, 'r');
    const hdr = Buffer.alloc(2);
    fs.readSync(fd, hdr, 0, 2, 0);
    fs.closeSync(fd);
    return hdr[0] === 0x4d && hdr[1] === 0x5a;
  } catch {
    return false;
  }
}

function sha256FileLocalSync(filePath: string): string | null {
  try {
    const hash = crypto.createHash('sha256');
    const buf = fs.readFileSync(filePath);
    hash.update(buf);
    return hash.digest('hex').toLowerCase();
  } catch {
    return null;
  }
}

function classifyDlss5ModelVariant(
  filePath: string
): 'rtx50-signed' | 'rtx20-50-compat' | 'custom' {
  try {
    const stat = fs.statSync(filePath);
    if (stat.size > 50 * 1024 * 1024) {
      // Hash large model files via streaming read
      const hash = crypto.createHash('sha256');
      const fd = fs.openSync(filePath, 'r');
      const chunk = Buffer.alloc(4 * 1024 * 1024);
      try {
        let bytesRead = 0;
        while ((bytesRead = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) {
          hash.update(bytesRead === chunk.length ? chunk : chunk.subarray(0, bytesRead));
        }
      } finally {
        fs.closeSync(fd);
      }
      const digest = hash.digest('hex').toLowerCase();
      if (DLSS5_RTX50_SIGNED_SHA256_SET.has(digest)) return 'rtx50-signed';
      if (digest === DLSS5_COMPAT_SHA256) return 'rtx20-50-compat';
      return 'custom';
    }
    const digest = sha256FileLocalSync(filePath);
    if (digest && DLSS5_RTX50_SIGNED_SHA256_SET.has(digest)) return 'rtx50-signed';
    if (digest === DLSS5_COMPAT_SHA256) return 'rtx20-50-compat';
  } catch {
    // ignore hash errors
  }
  return 'custom';
}

const dlss5ModelCache = new Map<
  string,
  { size: number; mtimeMs: number; variant: 'rtx50-signed' | 'rtx20-50-compat' | 'custom' }
>();

function discoverOrVerifyDlss5Model(cfg?: SilveriumConfig): {
  ready: boolean;
  path?: string;
  variant: 'rtx50-signed' | 'rtx20-50-compat' | 'custom' | 'missing';
} {
  const vaultModel = path.join(getDlss5VaultDir(), 'nvngx_dlssnr.dll');
  const win64Model = cfg?.win64PluginsPath
    ? path.join(cfg.win64PluginsPath, 'nvngx_dlssnr.dll')
    : '';

  const candidates: string[] = [vaultModel];
  if (win64Model) candidates.push(win64Model);

  if (cfg?.win64PluginsPath) {
    const gameRoot = path.resolve(cfg.win64PluginsPath, '..', '..', '..');
    const pluginDirs = [
      path.join(gameRoot, 'SilverPalace', 'Plugins'),
      path.join(gameRoot, 'Engine', 'Plugins'),
    ];
    for (const dir of pluginDirs) {
      const found = findFileRecursive(dir, (n) => n.toLowerCase() === 'nvngx_dlssnr.dll');
      if (found) candidates.push(found);
    }
  }

  if (IS_WINDOWS) {
    const sysRoot = process.env.SystemRoot || 'C:\\Windows';
    const sys32Dir = path.join(sysRoot, 'System32');
    candidates.push(path.join(sys32Dir, 'nvngx_dlssnr.dll'));

    const driverStoreRepo = path.join(sys32Dir, 'DriverStore', 'FileRepository');
    try {
      if (fs.existsSync(driverStoreRepo)) {
        for (const entry of fs.readdirSync(driverStoreRepo, { withFileTypes: true })) {
          if (!entry.isDirectory() || !entry.name.toLowerCase().startsWith('nv_disp')) continue;
          const cand = path.join(driverStoreRepo, entry.name, 'nvngx_dlssnr.dll');
          if (fs.existsSync(cand)) candidates.push(cand);
        }
      }
    } catch {
      // ignore unreadable DriverStore entries
    }

    const ngxModelsDir = path.join(
      process.env.ProgramData || 'C:\\ProgramData',
      'NVIDIA',
      'NGX',
      'models'
    );
    const foundNgx = findFileRecursive(
      ngxModelsDir,
      (n) => n.toLowerCase() === 'nvngx_dlssnr.dll'
    );
    if (foundNgx) candidates.push(foundNgx);
  }

  for (const cand of candidates) {
    if (!cand || !isPeBinarySync(cand, 1024 * 1024)) continue;

    // Back up any valid model found in Win64 into the vault so Vanilla switches never delete it.
    let activePath = cand;
    if (
      win64Model &&
      path.resolve(cand).toLowerCase() === path.resolve(win64Model).toLowerCase() &&
      !fs.existsSync(vaultModel)
    ) {
      try {
        fs.copyFileSync(win64Model, vaultModel);
        activePath = vaultModel;
      } catch {
        // leave activePath pointing at win64Model
      }
    }

    const st = fs.statSync(activePath);
    const cached = dlss5ModelCache.get(activePath);
    let variant: 'rtx50-signed' | 'rtx20-50-compat' | 'custom';
    if (cached && cached.size === st.size && cached.mtimeMs === st.mtimeMs) {
      variant = cached.variant;
    } else {
      variant = classifyDlss5ModelVariant(activePath);
      dlss5ModelCache.set(activePath, { size: st.size, mtimeMs: st.mtimeMs, variant });
    }
    return { ready: true, path: activePath, variant };
  }

  return { ready: false, variant: 'missing' };
}

function hasRequiredCoreShaders(reshadeVaultDir: string): boolean {
  const shadersDir = path.join(reshadeVaultDir, 'reshade-shaders', 'Shaders');
  const hasCoreHeader = fs.existsSync(path.join(shadersDir, 'ReShade.fxh'));
  const hasSweetFxCas =
    fs.existsSync(path.join(shadersDir, 'SweetFX', 'CAS.fx')) ||
    fs.existsSync(path.join(shadersDir, 'CAS.fx'));
  if (!hasCoreHeader || !hasSweetFxCas) return false;
  try {
    const vPath = path.join(reshadeVaultDir, 'version.json');
    if (fs.existsSync(vPath)) {
      const meta = JSON.parse(fs.readFileSync(vPath, 'utf-8')) as {
        shaderPackSchema?: number;
      };
      if ((meta.shaderPackSchema || 0) < SHADER_PACK_SCHEMA) return false;
    }
  } catch {
    return false;
  }
  return countFxFilesRecursive(shadersDir) >= 35;
}

function countFxFilesRecursive(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let count = 0;
  try {
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        count += countFxFilesRecursive(full);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.fx')) {
        count += 1;
      }
    }
  } catch {
    // ignore
  }
  return count;
}

export function mergeExtractedShadersIntoVault(
  extractRoot: string,
  shadersDest: string,
  options?: { subfolder?: string; excludeFiles?: string[] }
): void {
  const destShadersRoot = path.join(shadersDest, 'Shaders');
  const targetShadersDir = options?.subfolder
    ? path.join(destShadersRoot, options.subfolder)
    : destShadersRoot;
  const destTextures = path.join(shadersDest, 'Textures');
  ensureDirSync(destShadersRoot);
  ensureDirSync(targetShadersDir);
  ensureDirSync(destTextures);

  const excludeSet = new Set((options?.excludeFiles || []).map((f) => f.toLowerCase()));

  const copyFilteredDir = (srcDir: string, dstDir: string) => {
    ensureDirSync(dstDir);
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      const src = path.join(srcDir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.toLowerCase() === 'oneshot') continue;
        copyFilteredDir(src, path.join(dstDir, entry.name));
      } else if (entry.isFile()) {
        if (excludeSet.has(entry.name.toLowerCase())) continue;
        fs.copyFileSync(src, path.join(dstDir, entry.name));
      }
    }
  };

  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const lower = entry.name.toLowerCase();
        if (lower === 'shaders') {
          copyFilteredDir(full, targetShadersDir);
          continue;
        }
        if (lower === 'textures') {
          copyFilteredDir(full, destTextures);
          continue;
        }
        walk(full);
      } else if (entry.isFile() && /\.(fx|fxh)$/i.test(entry.name)) {
        if (excludeSet.has(entry.name.toLowerCase())) continue;
        fs.copyFileSync(full, path.join(targetShadersDir, entry.name));
      }
    }
  };

  walk(extractRoot);
}

export function isLikelyReshadePresetIni(filePath: string): boolean {
  try {
    if (!filePath || !filePath.toLowerCase().endsWith('.ini') || !fs.existsSync(filePath)) {
      return false;
    }
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) return false;
    const raw = fs.readFileSync(filePath, 'utf-8');
    if (/\[(TextureOverride|ShaderOverride|Resource|CommandList|Key|Constants)/i.test(raw)) {
      return false;
    }
    return (
      /^\s*Techniques\s*=/im.test(raw) ||
      /^\s*PreprocessorDefinitions\s*=/im.test(raw) ||
      /^\s*TechniqueSorting\s*=/im.test(raw) ||
      /\[[A-Za-z0-9_.-]+\.fx\]/i.test(raw)
    );
  } catch {
    return false;
  }
}

export function ensureBuiltInPresets(presetsDirOverride?: string): GraphicsPresetItem[] {
  const presetsDir = presetsDirOverride || getPresetsVaultDir();
  ensureDirSync(presetsDir);

  // Remove obsolete legacy built-in preset .ini files so they do not appear as duplicate custom entries.
  for (const legacyName of Object.keys(LEGACY_PRESET_FILE_MAP)) {
    try {
      for (const entry of fs.readdirSync(presetsDir)) {
        if (entry.toLowerCase() === legacyName) {
          fs.unlinkSync(path.join(presetsDir, entry));
        }
      }
    } catch {
      // ignore
    }
  }

  for (const spec of BUILTIN_RESHADE_PRESETS) {
    const target = path.join(presetsDir, spec.fileName);
    let shouldWrite = !fs.existsSync(target);
    if (!shouldWrite) {
      try {
        const existing = fs.readFileSync(target, 'utf-8');
        if (
          !existing.trim() ||
          /(?:^|[,=])\s*(?:AMD_)?CAS@CAS\.fx/i.test(existing)
        ) {
          shouldWrite = true;
        }
      } catch {
        shouldWrite = true;
      }
    }
    if (shouldWrite) {
      fs.writeFileSync(target, spec.iniBody, 'utf-8');
    }
  }

  const builtInMap = new Map(BUILTIN_RESHADE_PRESETS.map((p) => [p.fileName.toLowerCase(), p]));
  const items: GraphicsPresetItem[] = BUILTIN_RESHADE_PRESETS.map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    fileName: p.fileName,
    builtIn: true,
    previewFilterCss: p.previewFilterCss,
    accentHex: p.accentHex,
    tags: p.tags,
    effects: p.effects,
    perfCost: p.perfCost,
    bestFor: p.bestFor,
  }));

  try {
    for (const entry of fs.readdirSync(presetsDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.ini')) continue;
      if (builtInMap.has(entry.name.toLowerCase())) continue;
      const cleanTitle = path.basename(entry.name, '.ini').replace(/[_-]+/g, ' ').trim();
      items.push({
        id: `custom-${entry.name}`,
        name: cleanTitle || entry.name,
        description: 'Custom community ReShade preset (.ini) — tweak live anytime with Home.',
        fileName: entry.name,
        builtIn: false,
        previewFilterCss: 'contrast(1.14) saturate(1.18) brightness(1.03)',
        accentHex: '#a884f3',
        tags: ['Custom'],
        effects: ['Custom .INI Stack'],
        perfCost: 2,
        bestFor: 'Custom Setup',
      });
    }
  } catch {
    // ignore read errors
  }

  return items;
}

function resolve7zBinaries(): string[] {
  const bundled = getBundled7zPath();
  const unpacked = path7za.replace('app.asar', 'app.asar.unpacked');
  return [unpacked, path7za, bundled].filter((p): p is string => Boolean(p && fs.existsSync(p)));
}

async function extractWith7z(archivePath: string, destDir: string): Promise<void> {
  ensureDirSync(destDir);
  const bins = resolve7zBinaries();
  if (!IS_WINDOWS) {
    await extractArchiveLinux(archivePath, destDir, bins);
    return;
  }
  let lastErr: unknown;

  for (const bin of bins) {
    ensureExecutableBit(bin);
    try {
      await execFileAsync(bin, ['x', archivePath, `-o${destDir}`, '-y'], {
        windowsHide: true,
        timeout: 120000,
      });
      return;
    } catch (err) {
      lastErr = err;
      try {
        if (fs.existsSync(destDir) && fs.readdirSync(destDir).length > 0) {
          return;
        }
      } catch {
        // continue fallback
      }
    }
  }

  if (archivePath.toLowerCase().endsWith('.zip')) {
    const srcEsc = archivePath.replace(/'/g, "''");
    const dstEsc = destDir.replace(/'/g, "''");
    await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `Expand-Archive -LiteralPath '${srcEsc}' -DestinationPath '${dstEsc}' -Force`,
      ],
      { windowsHide: true, timeout: 120000 }
    );
    return;
  }

  throw new Error(
    `Archive extraction failed: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`
  );
}

function findFileRecursive(dir: string, matchFn: (name: string) => boolean): string | null {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, matchFn);
      if (found) return found;
    } else if (entry.isFile() && matchFn(entry.name)) {
      return full;
    }
  }
  return null;
}

async function fetchBufferWithProgress(
  url: string,
  onProgress?: (pct: number) => void
): Promise<Buffer> {
  const res = await fetch(url, {
    headers: {
      'User-Agent': `Silverium/${SILVERIUM_BRANDING.version}`,
      'Accept-Encoding': 'identity',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(90000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  const total = Number(res.headers.get('content-length') || 0);
  if (!res.body || !total) {
    const buf = Buffer.from(await res.arrayBuffer());
    onProgress?.(100);
    return buf;
  }

  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
      received += value.byteLength;
      onProgress?.(Math.min(99, Math.round((received / total) * 100)));
    }
  }
  onProgress?.(100);
  return Buffer.concat(chunks, received);
}

function setIniKeyValues(
  rawIni: string,
  patches: Record<string, Record<string, string>>
): string {
  const lines = rawIni.split(/\r?\n/);
  const applied = new Set<string>();
  let currentSection = '';

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      if (currentSection && patches[currentSection]) {
        for (const [k, v] of Object.entries(patches[currentSection])) {
          const token = `${currentSection}:${k.toLowerCase()}`;
          if (!applied.has(token)) {
            lines.splice(i, 0, `${k}=${v}`);
            applied.add(token);
            i += 1;
          }
        }
      }
      currentSection = trimmed.slice(1, -1).trim();
      continue;
    }

    if (currentSection && patches[currentSection] && !trimmed.startsWith(';')) {
      const eq = trimmed.indexOf('=');
      if (eq !== -1) {
        const key = trimmed.slice(0, eq).trim();
        const matchKey = Object.keys(patches[currentSection]).find(
          (pk) => pk.toLowerCase() === key.toLowerCase()
        );
        if (matchKey) {
          lines[i] = `${matchKey}=${patches[currentSection][matchKey]}`;
          applied.add(`${currentSection}:${matchKey.toLowerCase()}`);
        }
      }
    }
  }

  for (const [sec, kv] of Object.entries(patches)) {
    const missing = Object.entries(kv).filter(
      ([k]) => !applied.has(`${sec}:${k.toLowerCase()}`)
    );
    if (missing.length === 0) continue;
    const secHeaderIdx = lines.findIndex(
      (l) => l.trim().toLowerCase() === `[${sec.toLowerCase()}]`
    );
    if (secHeaderIdx !== -1) {
      lines.splice(
        secHeaderIdx + 1,
        0,
        ...missing.map(([k, v]) => `${k}=${v}`)
      );
    } else {
      lines.push('', `[${sec}]`, ...missing.map(([k, v]) => `${k}=${v}`));
    }
  }

  return lines.join('\r\n');
}

export function stripObsoleteIniKeys(
  rawIni: string,
  keysBySection: Record<string, string[]>
): string {
  const lowered: Record<string, Set<string>> = {};
  for (const [sec, keys] of Object.entries(keysBySection)) {
    lowered[sec.toLowerCase()] = new Set(keys.map((k) => k.toLowerCase()));
  }
  const lines = rawIni.split(/\r?\n/);
  const out: string[] = [];
  let currentSec = '';
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      currentSec = trimmed.slice(1, -1).trim().toLowerCase();
      out.push(line);
      continue;
    }
    const dropSet = lowered[currentSec];
    if (dropSet && !trimmed.startsWith(';')) {
      const eq = trimmed.indexOf('=');
      if (eq !== -1) {
        const key = trimmed.slice(0, eq).trim().toLowerCase();
        if (dropSet.has(key)) continue;
      }
    }
    out.push(line);
  }
  return out.join('\r\n');
}

export function parseDlssNrFromIni(rawIni: string): Record<string, string> {
  const out: Record<string, string> = {};
  const lines = rawIni.split(/\r?\n/);
  let inSection = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      inSection = trimmed.slice(1, -1).trim().toLowerCase() === 'dlssnr';
      continue;
    }
    if (!inSection || !trimmed || trimmed.startsWith(';')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim().toLowerCase();
    const val = trimmed.slice(eq + 1).trim();
    out[key] = val;
  }
  return out;
}

export interface BuildOptiScalerIniOptions {
  writeDlss5Preset?: boolean;
  writeDlss5Style?: boolean;
  writeDlss5Region?: boolean;
  forceDlss5Init?: boolean;
}

export function detectOptiScalerIniDialect(rawIni: string): OptiScalerVariant | null {
  if (!rawIni || !rawIni.trim()) return null;
  if (/^\s*\[DlssNr\]\s*$/m.test(rawIni)) {
    if (/^\s*(RunBeforeSR|SkinProtection|FinishedPicture|Pass1Style)\s*=/m.test(rawIni)) {
      return 'dlss5-nvfp4';
    }
    return 'dlss5-presr';
  }
  return 'standard';
}

function isSkippedOptiPackageEntry(name: string, optiDllBase: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower === optiDllBase ||
    lower.endsWith('.bat') ||
    lower.endsWith('.cmd') ||
    lower.endsWith('.sh') ||
    lower.endsWith('.md') ||
    lower.startsWith('!!') ||
    lower === 'version.dll' ||
    lower === 'winmm.dll' ||
    lower === 'dxgi.dll' ||
    lower === 'install.py' ||
    lower === 'tools' ||
    lower === 'sha256sums.txt' ||
    lower === 'readme.txt' ||
    lower === 'licenses'
  );
}

export function buildOptiScalerIni(
  templateIni: string,
  settings: GraphicsEnhancerConfig,
  options?: BuildOptiScalerIniOptions
): string {
  const variant: OptiScalerVariant = settings.optiscalerVariant || 'standard';
  const isDlss5Presr = variant === 'dlss5-presr';
  const isDlss5Nvfp4 = variant === 'dlss5-nvfp4';
  const isDlss5 = isDlss5Presr || isDlss5Nvfp4;
  const effectiveBackend = isDlss5 ? 'dlss' : settings.upscalerBackend;
  // For 'dlss' (RTX Neural / DLSS Passthrough), disable dxgi spoofing so RTX hardware DLSS runs natively.
  const effectiveSpoof = effectiveBackend === 'dlss' ? 'false' : settings.dxgiSpoofing;

  const cleanedTemplate = isDlss5Presr
    ? stripObsoleteIniKeys(templateIni, {
        DlssNr: ['RunBeforeSR', 'SkinProtection', 'FinishedPicture', 'DeferredDLSS'],
      })
    : isDlss5Nvfp4
      ? stripObsoleteIniKeys(templateIni, {
          DlssNr: [
            'PreSr',
            'PreSrReduced',
            'CacheEnabled',
            'CacheInterval',
            'CacheAdaptive',
            'CacheFingerprint',
            'CacheSurfaceFill',
            'CacheAntiPop',
            'RegionMask',
            'AutoFollowsGameExposure',
            'ScanExposure',
          ],
        })
      : templateIni;

  const patches: Record<string, Record<string, string>> = {
    Upscalers: {
      Dx12Upscaler: effectiveBackend,
      Dx11Upscaler: effectiveBackend === 'dlss' ? 'auto' : effectiveBackend,
    },
    FrameGen: {
      Enabled: 'auto',
      FGInput: 'auto',
      FGOutput: 'auto',
      FGNvngxReplacement: 'auto',
    },
    DLSSG: {
      OverrideInterpolationCount: 'auto',
    },
    FSRFG: {
      AllowAsync: 'auto',
    },
    'V-Sync': {
      OverrideVsync: 'auto',
      ForceVsync: 'auto',
    },
    CAS: {
      ContrastEnabled: 'auto',
      Contrast: 'auto',
    },
    InitFlags: {
      AutoExposure: 'auto',
      DepthInverted: 'auto',
      JitterCancellation: 'auto',
      DisplayResolution: 'auto',
    },
    Mipmap: {
      MipmapBiasOverride: 'auto',
      MipmapBiasFixedOverride: 'auto',
      MipmapBiasScaleOverride: 'auto',
      MipmapBiasOverrideAll: 'auto',
    },
    fakenvapi: {
      ForceReflex: 'auto',
      LowLatencyInput: 'auto',
      LowLatencyOutput: 'auto',
    },
    Menu: {
      OverlayMenu: 'true',
      ShortcutKey: '0x2D', // Insert key
      ShowFps: settings.fpsOverlayEnabled ? 'true' : 'false',
    },
    Sharpness: {
      OverrideSharpness: settings.sharpnessOverride ? 'true' : 'false',
      Sharpness: settings.sharpnessValue.toFixed(2),
    },
    Spoofing: {
      Dxgi: effectiveSpoof,
    },
    Plugins: {
      LoadAsiPlugins: 'false',
      LoadReshade: settings.reshadeEnabled ? 'true' : 'false',
    },
  };

  if (isDlss5Nvfp4) {
    // wilsjo2/OptiScaler-DLSSNR-PreSR-Multipass NVFP4/INT8 keys.
    const existingDlssNr = parseDlssNrFromIni(cleanedTemplate);
    const alreadyInitialized = (existingDlssNr.enabled || '').toLowerCase() === 'true';
    const shouldWritePreset =
      !options || Boolean(options.forceDlss5Init) || !alreadyInitialized || Boolean(options.writeDlss5Preset);
    const shouldWriteStyle =
      !options || Boolean(options.forceDlss5Init) || !alreadyInitialized || Boolean(options.writeDlss5Style);

    patches.Hotfix = {
      CheckForUpdate: 'false',
      DisableOverlays: 'true',
    };
    patches.Log = {
      LogToFile: 'false',
      LogLevel: '0',
    };

    const dlssNrPatch: Record<string, string> = {
      Enabled: 'true',
    };
    if (shouldWritePreset) {
      const workingScale = Math.max(0.5, Math.min(1.0, settings.dlss5WorkingScale ?? 1.0));
      dlssNrPatch.RunBeforeSR = 'true';
      dlssNrPatch.WorkingScale = workingScale.toFixed(2);
      dlssNrPatch.Preset =
        settings.dlss5Nvfp4Preset && settings.dlss5Nvfp4Preset !== 'auto'
          ? settings.dlss5Nvfp4Preset
          : '0';
      dlssNrPatch.SkinProtection = 'auto';
      dlssNrPatch.ReversibleMode = 'auto';
    } else if (
      (!settings.dlss5Nvfp4Preset || settings.dlss5Nvfp4Preset === 'auto') &&
      (existingDlssNr.preset || '').trim() === '22'
    ) {
      dlssNrPatch.Preset = '0';
    }
    if (shouldWriteStyle) {
      const passes = Math.max(1, Math.min(3, Math.round(settings.dlss5Passes || 1)));
      const style: Dlss5Style = settings.dlss5Style || 'natural';
      const styleCode = style === 'default' ? '0' : style === 'cinematic' ? '2' : '1';
      dlssNrPatch.Passes = String(passes);
      dlssNrPatch.Style = styleCode;
    }
    patches.DlssNr = dlssNrPatch;
  } else if (isDlss5Presr) {
    patches.Log = {
      LogToFile: 'true',
      LogLevel: '2',
    };

    const existingDlssNr = parseDlssNrFromIni(cleanedTemplate);
    const alreadyInitialized = (existingDlssNr.enabled || '').toLowerCase() === 'true';
    const compareKey =
      settings.reshadeEnabled && (settings.effectToggleKey || 'F6') === 'F6' ? '119' : '117';

    const shouldWritePreset =
      !options || Boolean(options.forceDlss5Init) || !alreadyInitialized || Boolean(options.writeDlss5Preset);
    const shouldWriteStyle =
      !options || Boolean(options.forceDlss5Init) || !alreadyInitialized || Boolean(options.writeDlss5Style);
    const shouldWriteRegion =
      !options || Boolean(options.forceDlss5Init) || !alreadyInitialized || Boolean(options.writeDlss5Region);

    const preset: Dlss5PreSrPreset = settings.dlss5Preset || 'quality';
    const isX8 = preset === 'x8';
    const isPerf = preset === 'performance';
    const isBalanced = preset === 'balanced';

    const dlssNrPatch: Record<string, string> = {
      Enabled: 'true',
      CompareKey: compareKey,
      // Always enforce PreSrReduced so stale template flags cannot blur quality/performance/balanced.
      PreSrReduced: isX8 ? 'true' : 'false',
      // Workaround for Skynizz/optiscaler-dlss5 use-after-free in DlssNrEditCache_Dx12::_exposure:
      // AutoFollowsGameExposure defaults to true and caches Silver Palace's raw un-AddRef'd
      // ExposureTexture, crashing in ModelMotion -> Accumulate -> Pass -> MakeSrv during scene
      // teardown at ~80% loading. ScanExposure probes 64+ UAV candidates during transitions.
      AutoFollowsGameExposure: 'false',
      ScanExposure: 'false',
    };

    if (shouldWritePreset) {
      // Exact mapping aligned with Skynizz/optiscaler-dlss5 OptiScaler/dlssnr/DlssNr_Menu.cpp.
      // Use full render resolution (1.00) when PreSr=true & PreSrReduced=false for crispest output.
      Object.assign(dlssNrPatch, {
        PreSr: isBalanced ? 'false' : 'true',
        PreSrReduced: isX8 ? 'true' : 'false',
        CacheEnabled: 'true',
        CacheInterval: isX8 ? '8' : isPerf || isBalanced ? '2' : '1',
        CacheAdaptive: isX8 || isPerf || isBalanced ? 'true' : 'false',
        WorkingScale: isX8 ? '0.50' : isBalanced ? '0.67' : '1.00',
        JbuUpsample: 'true',
        CacheRefreshBlend: '1.0',
        CacheAsync: 'false',
        CacheFingerprint: isX8 ? 'false' : 'true',
        CacheSurfaceFill: isX8 ? 'false' : 'true',
        CacheAntiPop: isX8 ? 'false' : 'true',
        Transfer: '1',
        WhitePointSource: '3',
      });
    } else if ((existingDlssNr.whitepointsource || '').trim() === '1') {
      dlssNrPatch.WhitePointSource = '3';
    }

    if (shouldWriteStyle) {
      const style: Dlss5Style = settings.dlss5Style || 'natural';
      const passes = settings.dlss5Passes || 1;
      const styleCode = style === 'default' ? '0' : style === 'cinematic' ? '2' : '1';
      dlssNrPatch.Style = styleCode;
      dlssNrPatch.Passes = String(passes);
    }

    if (shouldWriteRegion) {
      const regionMask = settings.dlss5RegionMask ?? 0;
      dlssNrPatch.RegionMask = String(regionMask);
      if (regionMask !== 0) {
        dlssNrPatch.RegionMaskDistance = '40.0';
        dlssNrPatch.RegionMaskSoftness = '0.5';
        dlssNrPatch.RegionMaskStrength = '1.0';
        dlssNrPatch.RegionMaskIgnoreFloor = 'true';
      }
    }

    patches.DlssNr = dlssNrPatch;
  }

  return setIniKeyValues(cleanedTemplate, patches);
}

export interface BuildReshadeIniOptions {
  writePresetPath?: boolean;
  writeToggleKey?: boolean;
  presetRequiresDepth?: boolean;
}

const DEPTH_TECHNIQUE_REGEX =
  /(MXAO|SOLARIS|LAUNCHPAD|CinematicDOF|Depth|RTGI|Glamarye|DisplayDepth|SSR|Fog)/i;

export function presetUsesDepthShaders(presetFileName: string, presetsDir?: string): boolean {
  if (!presetFileName) return false;
  const builtIn = BUILTIN_RESHADE_PRESETS.find(
    (p) => p.fileName.toLowerCase() === presetFileName.toLowerCase()
  );
  if (builtIn) {
    const techLine = builtIn.iniBody
      .split(/\r?\n/)
      .find((l) => /^\s*Techniques\s*=/i.test(l));
    return Boolean(techLine && DEPTH_TECHNIQUE_REGEX.test(techLine));
  }
  try {
    const dir = presetsDir || getPresetsVaultDir();
    const p = path.join(dir, presetFileName);
    if (!fs.existsSync(p)) return false;
    const body = fs.readFileSync(p, 'utf-8');
    const techLine = body.split(/\r?\n/).find((l) => /^\s*Techniques\s*=/i.test(l));
    return Boolean(techLine && DEPTH_TECHNIQUE_REGEX.test(techLine));
  } catch {
    return false;
  }
}

function readIniKeyValue(rawIni: string, sectionName: string, keyName: string): string | undefined {
  const targetSec = sectionName.toLowerCase();
  const targetKey = keyName.toLowerCase();
  let currentSec = '';
  for (const line of rawIni.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(';')) continue;
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      currentSec = trimmed.slice(1, -1).trim().toLowerCase();
      continue;
    }
    if (currentSec !== targetSec) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    if (trimmed.slice(0, eq).trim().toLowerCase() === targetKey) {
      return trimmed.slice(eq + 1).trim();
    }
  }
  return undefined;
}

export function buildReshadeIni(
  settings: GraphicsEnhancerConfig,
  existingIni?: string,
  options?: BuildReshadeIniOptions
): string {
  const toggleVk =
    settings.effectToggleKey === 'ScrollLock'
      ? '145'
      : settings.effectToggleKey === 'End'
        ? '35'
        : '117';
  const antiFlicker = settings.reshadeDepthAntiFlicker !== false;
  const perfMode = settings.reshadePerformanceMode !== false;
  const requiresDepth =
    options?.presetRequiresDepth !== undefined
      ? options.presetRequiresDepth
      : presetUsesDepthShaders(settings.activePresetFile);
  const disabledAddons = antiFlicker && !requiresDepth ? 'Generic Depth' : '';
  const ue5DepthDefs =
    'RESHADE_DEPTH_INPUT_IS_UPSIDE_DOWN=0,RESHADE_DEPTH_INPUT_IS_REVERSED=1,RESHADE_DEPTH_INPUT_IS_LOGARITHMIC=0';

  if (!existingIni || !existingIni.trim()) {
    return [
      '[ADDON]',
      'AddonPath=.\\reshade-shaders\\Addons',
      `DisabledAddons=${disabledAddons}`,
      '',
      '[GENERAL]',
      'EffectSearchPaths=.\\reshade-shaders\\Shaders\\**',
      'TextureSearchPaths=.\\reshade-shaders\\Textures\\**',
      `PresetPath=.\\SilveriumPresets\\${settings.activePresetFile}`,
      ...(antiFlicker ? [`PreprocessorDefinitions=${ue5DepthDefs}`] : []),
      `PerformanceMode=${perfMode ? '1' : '0'}`,
      'NoReloadOnInit=1',
      `SkipLoadingDisabledEffects=${perfMode ? '1' : '0'}`,
      'ShowClock=0',
      'ShowFPS=0',
      'TutorialProgress=4',
      '',
      ...(antiFlicker
        ? [
            '[DEPTH]',
            'DepthCopyBeforeClears=0',
            'DepthCopyAtClearIndex=0',
            'UseAspectRatioHeuristics=1',
            'DisableINTZ=0',
            '',
          ]
        : []),
      '[INPUT]',
      'ForceShortcutModifiers=1',
      'KeyOverlay=36,0,0,0',
      `KeyEffects=${toggleVk},0,0,0`,
      'InputProcessing=2',
      '',
      '[OVERLAY]',
      'AutoSavePreset=1',
      '',
    ].join('\r\n');
  }

  const existingPresetPath = readIniKeyValue(existingIni, 'GENERAL', 'PresetPath');
  const existingKeyEffects = readIniKeyValue(existingIni, 'INPUT', 'KeyEffects');

  const generalPatch: Record<string, string> = {
    EffectSearchPaths: '.\\reshade-shaders\\Shaders\\**',
    TextureSearchPaths: '.\\reshade-shaders\\Textures\\**',
  };
  if (antiFlicker) {
    generalPatch.PreprocessorDefinitions = ue5DepthDefs;
  }
  if (settings.reshadePerformanceMode !== undefined) {
    generalPatch.PerformanceMode = perfMode ? '1' : '0';
    generalPatch.NoReloadOnInit = '1';
    generalPatch.SkipLoadingDisabledEffects = perfMode ? '1' : '0';
  }
  const shouldWritePresetPath =
    options?.writePresetPath === true || !existingPresetPath;
  if (shouldWritePresetPath) {
    generalPatch.PresetPath = `.\\SilveriumPresets\\${settings.activePresetFile}`;
  }

  const patches: Record<string, Record<string, string>> = {
    ADDON: {
      AddonPath: '.\\reshade-shaders\\Addons',
      ...(antiFlicker ? { DisabledAddons: disabledAddons } : {}),
    },
    GENERAL: generalPatch,
    OVERLAY: {
      AutoSavePreset: '1',
    },
  };

  if (antiFlicker) {
    patches.DEPTH = {
      DepthCopyBeforeClears: '0',
      DepthCopyAtClearIndex: '0',
      UseAspectRatioHeuristics: '1',
      DisableINTZ: '0',
    };
  }

  const shouldWriteToggleKey =
    options?.writeToggleKey === true || !existingKeyEffects;
  if (shouldWriteToggleKey) {
    patches.INPUT = {
      KeyEffects: `${toggleVk},0,0,0`,
    };
  }

  return setIniKeyValues(existingIni, patches);
}

async function resolveGitHubReleaseAsset(
  ownerRepo: string,
  assetRegex: RegExp,
  fallback?: { url: string; name: string; tag: string }
): Promise<{ url: string; name: string; tag: string } | null> {
  // 1) Try GitHub REST API first.
  try {
    const res = await fetch(`https://api.github.com/repos/${ownerRepo}/releases/latest`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `Silverium/${SILVERIUM_BRANDING.version}`,
      },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const rel = (await res.json()) as {
        tag_name?: string;
        assets?: Array<{ name: string; browser_download_url: string }>;
      };
      const match = (rel.assets || []).find((a) => assetRegex.test(a.name));
      if (match) {
        return {
          url: match.browser_download_url,
          name: match.name,
          tag: rel.tag_name || 'latest',
        };
      }
    }
  } catch {
    // fall through to HTML release resolver
  }

  // 2) Rate-limit-free web redirect + expanded_assets HTML fallback.
  try {
    const latestRes = await fetch(`https://github.com/${ownerRepo}/releases/latest`, {
      headers: { 'User-Agent': `Silverium/${SILVERIUM_BRANDING.version}` },
      redirect: 'follow',
      signal: AbortSignal.timeout(12000),
    });
    const tagPart = latestRes.url.split('/tag/')[1]?.split(/[?#]/)[0];
    if (tagPart) {
      const expRes = await fetch(
        `https://github.com/${ownerRepo}/releases/expanded_assets/${tagPart}`,
        {
          headers: { 'User-Agent': `Silverium/${SILVERIUM_BRANDING.version}` },
          signal: AbortSignal.timeout(12000),
        }
      );
      if (expRes.ok) {
        const html = await expRes.text();
        const linkRegex = /href="(\/[^"]+\/releases\/download\/[^"]+)"/gi;
        let m: RegExpExecArray | null;
        while ((m = linkRegex.exec(html)) !== null) {
          const href = m[1];
          const fileName = path.posix.basename(href);
          if (assetRegex.test(fileName)) {
            return {
              url: `https://github.com${href}`,
              name: fileName,
              tag: tagPart,
            };
          }
        }
      }
    }
  } catch {
    // fall through to pinned fallback
  }

  return fallback || null;
}

async function downloadOptiScalerToVault(
  channel: 'nightly' | 'stable',
  onProgress?: (event: GraphicsInstallProgress) => void
): Promise<string> {
  onProgress?.({
    component: 'optiscaler',
    stage: `Checking latest OptiScaler (${channel})...`,
    percent: 5,
  });

  const repos =
    channel === 'nightly'
      ? [OPTISCALER_NIGHTLY_REPO, OPTISCALER_STABLE_REPO]
      : [OPTISCALER_STABLE_REPO, OPTISCALER_NIGHTLY_REPO];

  let resolved: { url: string; name: string; tag: string } | null = null;
  for (const repo of repos) {
    resolved = await resolveGitHubReleaseAsset(
      repo,
      /\.(7z|zip)$/i,
      repo === OPTISCALER_STABLE_REPO ? OPTISCALER_STABLE_FALLBACK : undefined
    );
    if (resolved) break;
  }

  if (!resolved) {
    throw new Error('Could not resolve an OptiScaler release archive from GitHub.');
  }

  const { url: assetUrl, name: assetName, tag: tagVersion } = resolved;

  const tmpDir = path.join(getTempDir(), `opti-dl-${Date.now()}`);
  ensureDirSync(tmpDir);

  try {
    const archivePath = path.join(tmpDir, assetName);
    const buf = await fetchBufferWithProgress(assetUrl, (pct) => {
      onProgress?.({
        component: 'optiscaler',
        stage: `Downloading Upscaler (${assetName})...`,
        percent: 10 + Math.round(pct * 0.7),
      });
    });
    fs.writeFileSync(archivePath, buf);

    onProgress?.({
      component: 'optiscaler',
      stage: 'Extracting Upscaler files...',
      percent: 85,
    });
    const unpackDir = path.join(tmpDir, 'unpacked');
    await extractWith7z(archivePath, unpackDir);

    const optiDll = findFileRecursive(
      unpackDir,
      (n) => /^(optiscaler|dxgi)\.(dll|asi)$/i.test(n)
    );
    if (!optiDll) {
      throw new Error('OptiScaler binary not found inside downloaded archive.');
    }

    const packageRoot = path.dirname(optiDll);
    const vaultDir = getOptiVaultDir();
    const filesDir = path.join(vaultDir, 'files');
    if (fs.existsSync(filesDir)) {
      fs.rmSync(filesDir, { recursive: true, force: true });
    }
    ensureDirSync(filesDir);

    fs.copyFileSync(optiDll, path.join(filesDir, 'OptiScaler.asi'));

    const optiDllBase = path.basename(optiDll).toLowerCase();
    for (const entry of fs.readdirSync(packageRoot, { withFileTypes: true })) {
      if (isSkippedOptiPackageEntry(entry.name, optiDllBase)) {
        continue;
      }
      const src = path.join(packageRoot, entry.name);
      const dst = path.join(filesDir, entry.name);
      fs.cpSync(src, dst, { recursive: true, force: true });
    }

    fs.writeFileSync(
      path.join(vaultDir, 'version.json'),
      JSON.stringify(
        { version: tagVersion, channel, updatedAt: new Date().toISOString() },
        null,
        2
      ),
      'utf-8'
    );

    onProgress?.({
      component: 'optiscaler',
      stage: `Upscaler ${tagVersion} ready`,
      percent: 100,
    });
    return tagVersion;
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
}

async function downloadDlss5OptiScalerToVault(
  onProgress?: (event: GraphicsInstallProgress) => void
): Promise<string> {
  onProgress?.({
    component: 'optiscaler',
    stage: 'Checking latest DLSS 5 Pre-SR OptiScaler...',
    percent: 5,
  });

  const resolved = await resolveGitHubReleaseAsset(
    OPTISCALER_DLSS5_REPO,
    /win-x64\.zip$/i,
    OPTISCALER_DLSS5_FALLBACK
  );
  if (!resolved) {
    throw new Error('Could not resolve a DLSS 5 Pre-SR OptiScaler release archive.');
  }

  const tmpDir = path.join(getTempDir(), `dlss5-dl-${Date.now()}`);
  ensureDirSync(tmpDir);
  try {
    const archivePath = path.join(tmpDir, resolved.name);
    const buf = await fetchBufferWithProgress(resolved.url, (pct) => {
      onProgress?.({
        component: 'optiscaler',
        stage: `Downloading DLSS 5 Pre-SR (${resolved.name})...`,
        percent: 10 + Math.round(pct * 0.7),
      });
    });
    fs.writeFileSync(archivePath, buf);

    onProgress?.({
      component: 'optiscaler',
      stage: 'Extracting DLSS 5 Pre-SR files...',
      percent: 85,
    });
    const unpackDir = path.join(tmpDir, 'unpacked');
    await extractWith7z(archivePath, unpackDir);

    const optiDll = findFileRecursive(unpackDir, (n) => /^optiscaler\.(dll|asi)$/i.test(n));
    if (!optiDll) {
      throw new Error('OptiScaler.dll not found inside DLSS 5 Pre-SR archive.');
    }

    const packageRoot = path.dirname(optiDll);
    const vaultDir = getDlss5VaultDir();
    const filesDir = path.join(vaultDir, 'files');

    // Preserve user-edited OptiScaler.ini across DLSS 5 updates (matches upstream README behavior).
    const existingIniPath = path.join(filesDir, 'OptiScaler.ini');
    let preservedIni: string | null = null;
    if (fs.existsSync(existingIniPath)) {
      try {
        const txt = fs.readFileSync(existingIniPath, 'utf-8');
        if (/^\s*\[DlssNr\]\s*$/m.test(txt)) preservedIni = txt;
      } catch {
        preservedIni = null;
      }
    }

    if (fs.existsSync(filesDir)) {
      fs.rmSync(filesDir, { recursive: true, force: true });
    }
    ensureDirSync(filesDir);

    fs.copyFileSync(optiDll, path.join(filesDir, 'OptiScaler.asi'));

    const optiDllBase = path.basename(optiDll).toLowerCase();
    for (const entry of fs.readdirSync(packageRoot, { withFileTypes: true })) {
      if (isSkippedOptiPackageEntry(entry.name, optiDllBase)) {
        continue;
      }
      fs.cpSync(path.join(packageRoot, entry.name), path.join(filesDir, entry.name), {
        recursive: true,
        force: true,
      });
    }

    if (preservedIni !== null) {
      fs.writeFileSync(existingIniPath, preservedIni, 'utf-8');
    }

    fs.writeFileSync(
      path.join(vaultDir, 'version.json'),
      JSON.stringify(
        {
          version: resolved.tag,
          variant: 'dlss5-presr',
          updatedAt: new Date().toISOString(),
        },
        null,
        2
      ),
      'utf-8'
    );

    onProgress?.({
      component: 'optiscaler',
      stage: `DLSS 5 Pre-SR ${resolved.tag} ready`,
      percent: 100,
    });
    return resolved.tag;
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

async function downloadNvfp4OptiScalerToVault(
  rtx40Mfg = false,
  onProgress?: (event: GraphicsInstallProgress) => void
): Promise<string> {
  onProgress?.({
    component: 'optiscaler',
    stage: 'Checking latest DLSS 5 NVFP4 Multipass build...',
    percent: 5,
  });

  const assetRegex = rtx40Mfg
    ? /^OptiScaler-NR-v.*-rtx40-mfg\.zip$/i
    : /^OptiScaler-NR-v[\d.]+\.zip$/i;
  const resolved = await resolveGitHubReleaseAsset(OPTISCALER_NVFP4_REPO, assetRegex);
  if (!resolved) {
    throw new Error('Could not resolve an OptiScaler NR NVFP4 release archive.');
  }

  const tmpDir = path.join(getTempDir(), `nvfp4-dl-${Date.now()}`);
  ensureDirSync(tmpDir);
  try {
    const archivePath = path.join(tmpDir, resolved.name);
    const buf = await fetchBufferWithProgress(resolved.url, (pct) => {
      onProgress?.({
        component: 'optiscaler',
        stage: `Downloading NVFP4 Multipass (${resolved.name})...`,
        percent: 10 + Math.round(pct * 0.7),
      });
    });
    fs.writeFileSync(archivePath, buf);

    onProgress?.({
      component: 'optiscaler',
      stage: 'Verifying SHA-256 checksum...',
      percent: 82,
    });
    const sumsAsset = await resolveGitHubReleaseAsset(OPTISCALER_NVFP4_REPO, /SHA256SUMS\.txt$/i);
    if (sumsAsset) {
      try {
        const sumsBuf = await fetchBufferWithProgress(sumsAsset.url);
        const line = sumsBuf
          .toString('utf-8')
          .split(/\r?\n/)
          .find((l) => l.includes(resolved.name));
        if (line) {
          const expected = line.trim().split(/\s+/)[0].toLowerCase();
          const actual = sha256FileLocalSync(archivePath);
          if (expected && actual && actual !== expected) {
            throw new Error(`SHA-256 mismatch for ${resolved.name}`);
          }
        }
      } catch (err) {
        if (err instanceof Error && err.message.includes('SHA-256 mismatch')) throw err;
      }
    }

    onProgress?.({
      component: 'optiscaler',
      stage: 'Extracting NVFP4 model kernels & OptiScaler...',
      percent: 88,
    });
    const unpackDir = path.join(tmpDir, 'unpacked');
    await extractWith7z(archivePath, unpackDir);

    const optiDll = findFileRecursive(unpackDir, (n) => /^optiscaler\.(dll|asi)$/i.test(n));
    if (!optiDll) {
      throw new Error('OptiScaler.dll not found inside NVFP4 Multipass archive.');
    }

    const packageRoot = path.dirname(optiDll);
    const vaultDir = getNvfp4VaultDir();
    const filesDir = path.join(vaultDir, 'files');

    if (fs.existsSync(filesDir)) {
      fs.rmSync(filesDir, { recursive: true, force: true });
    }
    ensureDirSync(filesDir);
    fs.copyFileSync(optiDll, path.join(filesDir, 'OptiScaler.asi'));

    const optiDllBase = path.basename(optiDll).toLowerCase();
    for (const entry of fs.readdirSync(packageRoot, { withFileTypes: true })) {
      if (isSkippedOptiPackageEntry(entry.name, optiDllBase)) {
        continue;
      }
      fs.cpSync(path.join(packageRoot, entry.name), path.join(filesDir, entry.name), {
        recursive: true,
        force: true,
      });
    }

    fs.writeFileSync(
      path.join(vaultDir, 'version.json'),
      JSON.stringify(
        {
          version: resolved.tag,
          variant: 'dlss5-nvfp4',
          rtx40Mfg,
          updatedAt: new Date().toISOString(),
        },
        null,
        2
      ),
      'utf-8'
    );

    onProgress?.({
      component: 'optiscaler',
      stage: `DLSS 5 NVFP4 ${resolved.tag} ready`,
      percent: 100,
    });
    return resolved.tag;
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

export async function downloadDlss5ModelToVault(
  variant: 'rtx50-signed' | 'rtx20-50-compat',
  onProgress?: (event: GraphicsInstallProgress) => void
): Promise<{
  ok: boolean;
  status: GraphicsEnhancerStatus;
  modelVariant?: string;
  error?: string;
}> {
  const cfg = loadConfig();
  const tag = variant === 'rtx50-signed' ? DLSS5_MODEL_SIGNED_TAG : DLSS5_MODEL_COMPAT_TAG;
  const tmpDir = path.join(getTempDir(), `dlssnr-dl-${Date.now()}`);
  ensureDirSync(tmpDir);
  try {
    onProgress?.({
      component: 'optiscaler',
      stage: `Checking nvngx_dlssnr.dll (${variant})...`,
      percent: 5,
    });
    const relRes = await fetch(`https://api.github.com/repos/${RHI_REPO}/releases/tags/${tag}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `Silverium/${SILVERIUM_BRANDING.version}`,
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!relRes.ok) {
      throw new Error(`Could not fetch DLSS-NR release metadata (HTTP ${relRes.status}).`);
    }
    const rel = (await relRes.json()) as {
      assets?: Array<{ name: string; browser_download_url: string }>;
    };
    const asset = (rel.assets || []).find((a) => a.name.toLowerCase().endsWith('.zip'));
    if (!asset) {
      throw new Error(`No nvngx_dlssnr archive found in tag ${tag}.`);
    }

    const zipPath = path.join(tmpDir, asset.name);
    const buf = await fetchBufferWithProgress(asset.browser_download_url, (pct) => {
      onProgress?.({
        component: 'optiscaler',
        stage: `Downloading ${asset.name}...`,
        percent: 10 + Math.round(pct * 0.7),
      });
    });
    fs.writeFileSync(zipPath, buf);

    onProgress?.({
      component: 'optiscaler',
      stage: 'Extracting & verifying nvngx_dlssnr.dll...',
      percent: 85,
    });
    const unpackDir = path.join(tmpDir, 'unpacked');
    await extractWith7z(zipPath, unpackDir);
    const dll = findFileRecursive(unpackDir, (n) => n.toLowerCase() === 'nvngx_dlssnr.dll');
    if (!dll || !isPeBinarySync(dll, 1024 * 1024)) {
      throw new Error('Valid nvngx_dlssnr.dll not found inside archive.');
    }

    const modelVariant = classifyDlss5ModelVariant(dll);
    if (variant === 'rtx50-signed' && modelVariant !== 'rtx50-signed') {
      throw new Error('Downloaded RTX 50 signed nvngx_dlssnr.dll failed SHA-256 verification.');
    }

    const dest = path.join(getDlss5VaultDir(), 'nvngx_dlssnr.dll');
    fs.copyFileSync(dll, dest);
    dlss5ModelCache.clear();

    const activeMode = cfg.moddingMode || 'hybrid';
    if (
      activeMode !== 'safe' &&
      cfg.graphics?.optiscalerEnabled &&
      (cfg.graphics?.optiscalerVariant === 'dlss5-presr' ||
        cfg.graphics?.optiscalerVariant === 'dlss5-nvfp4')
    ) {
      await syncGraphicsStackForMode(activeMode, cfg, onProgress);
    }

    onProgress?.({
      component: 'optiscaler',
      stage: `nvngx_dlssnr.dll (${variant}) ready`,
      percent: 100,
    });
    return { ok: true, status: getGraphicsStatus(cfg), modelVariant };
  } catch (err) {
    return {
      ok: false,
      status: getGraphicsStatus(cfg),
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

async function resolveOfficialReshadeUrl(
  useAddon: boolean
): Promise<{ url: string; version: string; buildType: 'addon' | 'standard' }> {
  try {
    const res = await fetch(RESHADE_HOMEPAGE_URL, {
      headers: { 'User-Agent': `Silverium/${SILVERIUM_BRANDING.version}` },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const html = await res.text();
      const pattern = useAddon
        ? /\/downloads\/ReShade_Setup_(\d+\.\d+\.\d+)_Addon\.exe/i
        : /\/downloads\/ReShade_Setup_(\d+\.\d+\.\d+)\.exe/i;
      const match = html.match(pattern);
      if (match) {
        return {
          url: `https://reshade.me${match[0]}`,
          version: match[1],
          buildType: useAddon ? 'addon' : 'standard',
        };
      }
    }
  } catch {
    // fallback below
  }
  return useAddon
    ? { url: RESHADE_ADDON_FALLBACK_URL, version: '6.9.1', buildType: 'addon' }
    : { url: RESHADE_FALLBACK_URL, version: '6.9.0', buildType: 'standard' };
}

async function downloadShaderPacksIntoVault(
  shadersDest: string,
  tmpRoot: string,
  onProgress?: (event: GraphicsInstallProgress) => void
): Promise<number> {
  ensureDirSync(path.join(shadersDest, 'Shaders'));
  ensureDirSync(path.join(shadersDest, 'Textures'));

  onProgress?.({
    component: 'reshade',
    stage: `Downloading ${SHADER_PACK_SOURCES.length} shader packs...`,
    percent: 45,
  });

  // Download all shader packs in parallel for speed.
  let finishedDownloads = 0;
  const downloaded = await Promise.all(
    SHADER_PACK_SOURCES.map(async (pack) => {
      try {
        const zipPath = path.join(tmpRoot, `${pack.id}.zip`);
        const buf = await fetchBufferWithProgress(pack.url);
        fs.writeFileSync(zipPath, buf);
        finishedDownloads += 1;
        onProgress?.({
          component: 'reshade',
          stage: `Downloaded ${pack.label} (${finishedDownloads}/${SHADER_PACK_SOURCES.length})...`,
          percent: Math.min(
            82,
            45 + Math.round((finishedDownloads / SHADER_PACK_SOURCES.length) * 35)
          ),
        });
        return { pack, zipPath };
      } catch {
        finishedDownloads += 1;
        return null;
      }
    })
  );

  // Extract and merge strictly in SHADER_PACK_SOURCES order so core-slim lands last.
  for (let i = 0; i < downloaded.length; i++) {
    const entry = downloaded[i];
    if (!entry) continue;
    try {
      const unpackDir = path.join(tmpRoot, `unpack-${entry.pack.id}`);
      await extractWith7z(entry.zipPath, unpackDir);
      mergeExtractedShadersIntoVault(unpackDir, shadersDest, {
        subfolder: entry.pack.subfolder,
        excludeFiles: entry.pack.excludeFiles,
      });
      onProgress?.({
        component: 'reshade',
        stage: `Installing ${entry.pack.label}...`,
        percent: Math.min(98, 82 + Math.round(((i + 1) / downloaded.length) * 16)),
      });
    } catch {
      // Continue installing remaining packs even if one archive fails
    }
  }

  return countFxFilesRecursive(path.join(shadersDest, 'Shaders'));
}

async function downloadReshadeToVault(
  onProgress?: (event: GraphicsInstallProgress) => void,
  useAddonOverride?: boolean
): Promise<string> {
  const cfg = loadConfig();
  const useAddon = useAddonOverride ?? cfg.graphics?.reshadeAddonBuild === true;
  onProgress?.({
    component: 'reshade',
    stage: useAddon
      ? 'Checking Depth-Safe ReShade Add-on release...'
      : 'Checking official ReShade release...',
    percent: 5,
  });

  const { url: setupUrl, version, buildType } = await resolveOfficialReshadeUrl(useAddon);
  const tmpDir = path.join(getTempDir(), `reshade-dl-${Date.now()}`);
  ensureDirSync(tmpDir);

  try {
    const setupExe = path.join(tmpDir, `ReShade_Setup_${version}.exe`);
    const exeBuf = await fetchBufferWithProgress(setupUrl, (pct) => {
      onProgress?.({
        component: 'reshade',
        stage: `Downloading ReShade ${version}...`,
        percent: 5 + Math.round(pct * 0.34),
      });
    });
    fs.writeFileSync(setupExe, exeBuf);

    const exeExtractDir = path.join(tmpDir, 'exe-unpacked');
    await extractWith7z(setupExe, exeExtractDir);
    const reshade64 = findFileRecursive(
      exeExtractDir,
      (n) => n.toLowerCase() === 'reshade64.dll'
    );
    if (!reshade64) {
      throw new Error('Could not extract ReShade64.dll from official ReShade archive.');
    }

    const vaultDir = getReshadeVaultDir();
    ensureDirSync(vaultDir);
    fs.copyFileSync(reshade64, path.join(vaultDir, 'ReShade64.dll'));

    const shadersDest = path.join(vaultDir, 'reshade-shaders');
    if (fs.existsSync(shadersDest)) {
      fs.rmSync(shadersDest, { recursive: true, force: true });
    }
    ensureDirSync(shadersDest);
    ensureDirSync(path.join(shadersDest, 'Addons'));

    const fxCount = await downloadShaderPacksIntoVault(shadersDest, tmpDir, onProgress);

    ensureBuiltInPresets();
    fs.writeFileSync(
      path.join(vaultDir, 'version.json'),
      JSON.stringify(
        {
          version,
          edition: buildType === 'addon' ? 'addon-depth-safe' : 'standard-signed',
          buildType,
          shaderCount: fxCount,
          shaderPackSchema: SHADER_PACK_SCHEMA,
          updatedAt: new Date().toISOString(),
        },
        null,
        2
      ),
      'utf-8'
    );

    onProgress?.({
      component: 'reshade',
      stage: `ReShade ${version} + ${fxCount} .FX filters ready`,
      percent: 100,
    });
    return version;
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

async function syncDirectoryBatchToWin64(
  stagingDir: string,
  win64Dir: string,
  removePaths: string[]
): Promise<{ ok: boolean; error?: string }> {
  try {
    ensureDirSync(win64Dir);
    for (const rel of removePaths) {
      const p = path.join(win64Dir, rel);
      if (fs.existsSync(p)) {
        fs.rmSync(p, { recursive: true, force: true });
      }
    }
    if (fs.existsSync(stagingDir)) {
      for (const entry of fs.readdirSync(stagingDir)) {
        fs.cpSync(path.join(stagingDir, entry), path.join(win64Dir, entry), {
          recursive: true,
          force: true,
        });
      }
    }
    return { ok: true };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code || '';
    if (!IS_WINDOWS || !isPermissionError(err)) {
      if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
        return {
          ok: false,
          error:
            'A graphics file is locked by Silver Palace. Close the game or click Fix ReShade to clean and re-apply safely.',
        };
      }
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }

    const esc = (s: string) => s.replace(/'/g, "''");
    const rmLines = removePaths
      .map((rel) => {
        const target = esc(path.join(win64Dir, rel));
        return `if (Test-Path -LiteralPath '${target}') { Remove-Item -LiteralPath '${target}' -Recurse -Force -ErrorAction Stop }`;
      })
      .join('\n');

    const copyLine =
      fs.existsSync(stagingDir) && fs.readdirSync(stagingDir).length > 0
        ? `Copy-Item -Path '${esc(stagingDir)}\\*' -Destination '${esc(win64Dir)}' -Recurse -Force -ErrorAction Stop`
        : '';

    const psRes = await runElevatedPowerShell(`
      $ErrorActionPreference = 'Stop'
      New-Item -ItemType Directory -Path '${esc(win64Dir)}' -Force -ErrorAction Stop | Out-Null
      ${rmLines}
      ${copyLine}
    `);
    if (
      !psRes.ok &&
      /being used by another process|access.*denied|EBUSY|EPERM/i.test(psRes.error || '')
    ) {
      return {
        ok: false,
        error:
          'A graphics file is locked by Silver Palace. Close the game or click Fix ReShade to clean and re-apply safely.',
      };
    }
    return psRes;
  }
}

export function isReshadeBinarySync(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 32 * 1024 || stat.size > 45 * 1024 * 1024) {
      return false;
    }
    const buf = fs.readFileSync(filePath);
    return (
      buf.includes(Buffer.from('reshade.me')) ||
      (buf.includes(Buffer.from('ReShadeRegisterAddon')) && buf.includes(Buffer.from('crosire')))
    );
  } catch {
    return false;
  }
}

export function isExternalReshadeAddonAsiSync(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 4 * 1024 || stat.size > 45 * 1024 * 1024) {
      return false;
    }
    if (isReshadeBinarySync(filePath)) return false;
    const buf = fs.readFileSync(filePath);
    return buf.includes(Buffer.from('ReShadeRegisterAddon'));
  } catch {
    return false;
  }
}

export async function cleanAndQuarantineReshadeArtifacts(win64Dir: string): Promise<{
  quarantinedAddons: string[];
  removedDuplicates: string[];
  detectedLogErrors: string[];
  steps: string[];
  warnings: string[];
}> {
  const quarantinedAddons: string[] = [];
  const removedDuplicates: string[] = [];
  const detectedLogErrors: string[] = [];
  const steps: string[] = [];
  const warnings: string[] = [];

  if (!win64Dir || !fs.existsSync(win64Dir)) {
    return { quarantinedAddons, removedDuplicates, detectedLogErrors, steps, warnings };
  }

  // 1) Parse ReShade.log before clearing it so users see the exact trigger.
  const logPath = path.join(win64Dir, 'ReShade.log');
  if (fs.existsSync(logPath)) {
    try {
      const fd = fs.openSync(logPath, 'r');
      const maxRead = 256 * 1024;
      const stat = fs.fstatSync(fd);
      const readLen = Math.min(stat.size, maxRead);
      const buf = Buffer.alloc(readLen);
      fs.readSync(fd, buf, 0, readLen, 0);
      fs.closeSync(fd);
      const lines = buf.toString('utf-8').split(/\r?\n/);
      const seen = new Set<string>();
      for (const line of lines) {
        if (
          /Skipped loading add-on|Failed to load add-on|Failed to register add-on|Failed to compile/i.test(
            line
          )
        ) {
          const trimmed = line.trim().slice(0, 240);
          if (trimmed && !seen.has(trimmed)) {
            seen.add(trimmed);
            detectedLogErrors.push(trimmed);
            if (detectedLogErrors.length >= 5) break;
          }
        }
      }
    } catch {
      // non-fatal log read failure
    }
  }

  const disabledAddonsDir = path.join(win64Dir, 'DisabledAddons');
  const quarantineFile = async (srcPath: string, label: string): Promise<boolean> => {
    const fileName = path.basename(srcPath);
    const dstPath = path.join(disabledAddonsDir, fileName);
    try {
      ensureDirSync(disabledAddonsDir);
      if (fs.existsSync(dstPath)) {
        fs.unlinkSync(dstPath);
      }
      fs.renameSync(srcPath, dstPath);
      quarantinedAddons.push(label);
      return true;
    } catch {
      try {
        ensureDirSync(disabledAddonsDir);
        fs.copyFileSync(srcPath, dstPath);
        await removePathWithElevation(srcPath);
        quarantinedAddons.push(label);
        return true;
      } catch {
        warnings.push(`Could not move incompatible add-on "${label}" to DisabledAddons.`);
        return false;
      }
    }
  };

  // Deduplicate scanned directories case-insensitively on Windows.
  const scanDirs: Array<{ dir: string; prefix: string; scanAddonsOnly?: boolean }> = [];
  const seenDirs = new Set<string>();
  const addScanDir = (rel: string, prefix: string, scanAddonsOnly = false) => {
    const full = rel ? path.join(win64Dir, rel) : win64Dir;
    if (!fs.existsSync(full)) return;
    const key = path.resolve(full).toLowerCase();
    if (seenDirs.has(key)) return;
    seenDirs.add(key);
    scanDirs.push({ dir: full, prefix, scanAddonsOnly });
  };

  addScanDir('', '');
  addScanDir('plugins', 'plugins/');
  addScanDir('Plugins', 'Plugins/');
  addScanDir('scripts', 'scripts/');
  addScanDir(path.join('reshade-shaders', 'Addons'), 'reshade-shaders/Addons/', true);

  // 2) Quarantine stray *.addon, *.addon64, *.addon32 files.
  for (const { dir, prefix } of scanDirs) {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!/\.(addon|addon64|addon32)$/i.test(entry.name)) continue;
      await quarantineFile(path.join(dir, entry.name), `${prefix}${entry.name}`);
    }
  }

  // 3) Remove stray/manual/duplicate ReShade binaries in Binaries\Win64 root.
  const rootCandidateNames = [
    'dxgi.dll',
    'd3d9.dll',
    'd3d10.dll',
    'd3d11.dll',
    'd3d12.dll',
    'd3d12-ReShade64.dll',
    'opengl32.dll',
    'dinput8.dll',
    'ReShade.dll',
    'ReShade.asi',
    'ReShade32.dll',
    'ReShade32.asi',
  ];
  for (const candidate of rootCandidateNames) {
    const fullPath = path.join(win64Dir, candidate);
    if (!fs.existsSync(fullPath)) continue;
    const lower = candidate.toLowerCase();
    const shouldRemove =
      lower === 'dxgi.dll' ||
      lower === 'd3d12-reshade64.dll' ||
      lower.startsWith('reshade') ||
      isReshadeBinarySync(fullPath);
    if (!shouldRemove) continue;
    try {
      await removePathWithElevation(fullPath);
      removedDuplicates.push(candidate);
    } catch {
      warnings.push(`Could not remove conflicting ReShade proxy "${candidate}".`);
    }
  }

  // 4) Scan other root *.asi files (skipping managed SilveriumRuntime, OptiScaler, ReShade64).
  const skipRootAsi = new Set(['silveriumruntime.asi', 'optiscaler.asi', 'reshade64.asi']);
  try {
    for (const entry of fs.readdirSync(win64Dir, { withFileTypes: true })) {
      if (!entry.isFile() || !/\.asi$/i.test(entry.name)) continue;
      const lower = entry.name.toLowerCase();
      if (skipRootAsi.has(lower)) continue;
      const fullPath = path.join(win64Dir, entry.name);
      if (isReshadeBinarySync(fullPath)) {
        try {
          await removePathWithElevation(fullPath);
          removedDuplicates.push(entry.name);
        } catch {
          warnings.push(`Could not remove duplicate ReShade plugin "${entry.name}".`);
        }
      } else if (isExternalReshadeAddonAsiSync(fullPath)) {
        await quarantineFile(fullPath, entry.name);
      }
    }
  } catch {
    // ignore
  }

  // 5) Scan plugins / Plugins / scripts subdirectories for duplicate ReShade or addon ASIs/DLLs.
  for (const { dir, prefix, scanAddonsOnly } of scanDirs) {
    if (!prefix || scanAddonsOnly) continue;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !/\.(asi|dll)$/i.test(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      const label = `${prefix}${entry.name}`;
      if (isReshadeBinarySync(fullPath)) {
        try {
          await removePathWithElevation(fullPath);
          removedDuplicates.push(label);
        } catch {
          warnings.push(`Could not remove duplicate ReShade binary "${label}".`);
        }
      } else if (isExternalReshadeAddonAsiSync(fullPath)) {
        await quarantineFile(fullPath, label);
      }
    }
  }

  if (quarantinedAddons.length > 0) {
    steps.push(
      `Moved ${quarantinedAddons.length} incompatible ReShade add-on(s) to Binaries\\Win64\\DisabledAddons.`
    );
  }
  if (removedDuplicates.length > 0) {
    steps.push(
      `Removed ${removedDuplicates.length} duplicate or leftover ReShade file(s): ${removedDuplicates.join(', ')}.`
    );
  }
  if (detectedLogErrors.length > 0) {
    steps.push(`Captured ${detectedLogErrors.length} diagnostic line(s) from ReShade.log.`);
  }

  return { quarantinedAddons, removedDuplicates, detectedLogErrors, steps, warnings };
}

export async function repairReshadeInstallation(options?: {
  cfg?: SilveriumConfig;
  skipProcessClose?: boolean;
  onProgress?: (event: GraphicsInstallProgress) => void;
}): Promise<ReshadeRepairReport> {
  const steps: string[] = [];
  const warnings: string[] = [];
  let cfg = options?.cfg || loadConfig();
  let closedProcesses = 0;
  let switchedGamePath: string | undefined;

  if (!options?.skipProcessClose) {
    closedProcesses = await forceCloseLauncherAndGameProcesses();
    if (closedProcesses > 0) {
      steps.push(`Closed ${closedProcesses} running game/launcher process(es).`);
    }
    const best = resolveBestActiveGameRootForRepair(cfg);
    if (best.win64Path && best.switchedFrom !== undefined) {
      cfg = locateGameRoot(best.win64Path);
      switchedGamePath = cfg.win64PluginsPath;
      steps.push(`Switched active game folder to "${cfg.win64PluginsPath}".`);
    }
  }

  const mode = cfg.moddingMode || 'hybrid';
  const reshadeWanted = mode !== 'safe' && Boolean(cfg.graphics?.reshadeEnabled);

  if (!cfg.win64PluginsPath || !fs.existsSync(cfg.win64PluginsPath)) {
    return {
      ok: false,
      reshadeEnabled: reshadeWanted,
      closedProcesses,
      switchedGamePath,
      quarantinedAddons: [],
      removedDuplicates: [],
      detectedLogErrors: [],
      steps,
      warnings,
      status: getGraphicsStatus(cfg),
      error: 'Game Binaries\\Win64 folder is not configured.',
    };
  }

  options?.onProgress?.({
    component: 'reshade',
    stage: 'Scanning for duplicate ReShade hooks and stray add-ons...',
    percent: 20,
  });

  const cleanRes = await cleanAndQuarantineReshadeArtifacts(cfg.win64PluginsPath);
  steps.push(...cleanRes.steps);
  warnings.push(...cleanRes.warnings);

  // Always clear both ReShade hook filenames and log so dual-loading is impossible.
  for (const name of ['ReShade64.asi', 'ReShade64.dll', 'ReShade.log']) {
    const target = path.join(cfg.win64PluginsPath, name);
    if (!fs.existsSync(target)) continue;
    try {
      await removePathWithElevation(target);
    } catch {
      warnings.push(`Could not remove "${name}" from Binaries\\Win64.`);
    }
  }

  if (!reshadeWanted) {
    for (const leftover of ['ReShade.ini', 'reshade-shaders', 'SilveriumPresets']) {
      const target = path.join(cfg.win64PluginsPath, leftover);
      if (!fs.existsSync(target)) continue;
      try {
        await removePathWithElevation(target);
      } catch {
        warnings.push(`Could not remove leftover "${leftover}" from Binaries\\Win64.`);
      }
    }

    const syncRes = await syncGraphicsStackForMode(mode, cfg, options?.onProgress);
    if (!syncRes.ok) {
      return {
        ok: false,
        reshadeEnabled: false,
        closedProcesses,
        switchedGamePath,
        quarantinedAddons: cleanRes.quarantinedAddons,
        removedDuplicates: cleanRes.removedDuplicates,
        detectedLogErrors: cleanRes.detectedLogErrors,
        steps,
        warnings,
        status: getGraphicsStatus(cfg),
        error: syncRes.error,
      };
    }

    steps.push('Cleared all leftover ReShade hooks and configs from Binaries\\Win64 (ReShade is off).');
    return {
      ok: true,
      reshadeEnabled: false,
      closedProcesses,
      switchedGamePath,
      quarantinedAddons: cleanRes.quarantinedAddons,
      removedDuplicates: cleanRes.removedDuplicates,
      detectedLogErrors: cleanRes.detectedLogErrors,
      steps,
      warnings,
      status: getGraphicsStatus(cfg),
    };
  }

  const reshadeVault = getReshadeVaultDir();
  const vaultDll = path.join(reshadeVault, 'ReShade64.dll');
  const useAddon = cfg.graphics?.reshadeAddonBuild === true;
  if (!isReshadeBinarySync(vaultDll) || !hasRequiredCoreShaders(reshadeVault)) {
    await downloadReshadeToVault(options?.onProgress, useAddon);
  }

  const syncRes = await syncGraphicsStackForMode(mode, cfg, options?.onProgress);
  if (!syncRes.ok) {
    return {
      ok: false,
      reshadeEnabled: true,
      closedProcesses,
      switchedGamePath,
      quarantinedAddons: cleanRes.quarantinedAddons,
      removedDuplicates: cleanRes.removedDuplicates,
      detectedLogErrors: cleanRes.detectedLogErrors,
      steps,
      warnings,
      status: getGraphicsStatus(cfg),
      error: syncRes.error,
    };
  }

  const wantDll = Boolean(cfg.graphics?.optiscalerEnabled);
  const expectName = wantDll ? 'ReShade64.dll' : 'ReShade64.asi';
  const forbidName = wantDll ? 'ReShade64.asi' : 'ReShade64.dll';
  const expectExists = fs.existsSync(path.join(cfg.win64PluginsPath, expectName));
  const forbidExists = fs.existsSync(path.join(cfg.win64PluginsPath, forbidName));
  if (!expectExists || forbidExists) {
    return {
      ok: false,
      reshadeEnabled: true,
      closedProcesses,
      switchedGamePath,
      quarantinedAddons: cleanRes.quarantinedAddons,
      removedDuplicates: cleanRes.removedDuplicates,
      detectedLogErrors: cleanRes.detectedLogErrors,
      steps,
      warnings,
      status: getGraphicsStatus(cfg),
      error: `Expected only ${expectName} in Binaries\\Win64 after repair, but state was unexpected (${expectName}=${expectExists}, ${forbidName}=${forbidExists}).`,
    };
  }

  steps.push('Staged clean single ReShade hook and isolated AddonPath to reshade-shaders\\Addons.');
  return {
    ok: true,
    reshadeEnabled: true,
    closedProcesses,
    switchedGamePath,
    quarantinedAddons: cleanRes.quarantinedAddons,
    removedDuplicates: cleanRes.removedDuplicates,
    detectedLogErrors: cleanRes.detectedLogErrors,
    steps,
    warnings,
    status: getGraphicsStatus(cfg),
  };
}

const MANAGED_WIN64_GRAPHICS_PATHS = [
  'OptiScaler.asi',
  'OptiScaler.ini',
  'OptiScaler.log',
  'OptiScaler',
  'D3D12_Optiscaler',
  'D3D12_OptiScaler',
  'nvngx.dll_dlssnr.dll',
  'nvngx_dlssnr.dll',
  'dlssnr-set.txt',
  'dlssnr-benchmark.html',
  'optiscaler-nr-cache.installed.json',
  'amd_fidelityfx_dx12.dll',
  'amd_fidelityfx_vk.dll',
  'amd_fidelityfx_upscaler_dx12.dll',
  'amd_fidelityfx_upscaler_vk.dll',
  'amd_fidelityfx_framegeneration_dx12.dll',
  'amd_fidelityfx_framegeneration_vk.dll',
  'amd_fidelityfx_loader_dx12.dll',
  'libxess.dll',
  'libxess_dx11.dll',
  'libxess_fg.dll',
  'libxell.dll',
  'dlssg_to_fsr3_amd_is_better.dll',
  'dlssg_to_fsr3.log',
  'fakenvapi.dll',
  'fakenvapi.ini',
  'fakenvapi.log',
  'tools',
  'install.py',
  'SHA256SUMS.txt',
  'Licenses',
  'README.txt',
  '!! EXTRACT ALL FILES TO GAME FOLDER !!',
  '!! README_EXTRACT ALL FILES TO GAME FOLDER !!.txt',
  'ReShade64.asi',
  'ReShade64.dll',
  'ReShade.ini',
  'ReShade.log',
  'reshade-shaders',
  'SilveriumPresets',
];

function backupWin64Dlss5ModelToVaultSync(win64Dir?: string): void {
  if (!win64Dir) return;
  const win64Model = path.join(win64Dir, 'nvngx_dlssnr.dll');
  const vaultModel = path.join(getDlss5VaultDir(), 'nvngx_dlssnr.dll');
  try {
    if (isPeBinarySync(win64Model, 1024 * 1024) && !fs.existsSync(vaultModel)) {
      fs.copyFileSync(win64Model, vaultModel);
    }
  } catch {
    // non-fatal best-effort backup
  }
}

export function getGraphicsStatus(cfgInput?: SilveriumConfig): GraphicsEnhancerStatus {
  const cfg = cfgInput || loadConfig();
  const rawSettings: GraphicsEnhancerConfig = {
    ...DEFAULT_GRAPHICS_CONFIG,
    ...(cfg.graphics || {}),
  };
  const migratedPreset = migratePresetFileName(rawSettings.activePresetFile);
  let settings: GraphicsEnhancerConfig = {
    ...rawSettings,
    activePresetFile: migratedPreset,
  };

  if (settings.optiscalerVariant === 'dlss5-presr' && cfg.win64PluginsPath) {
    const liveIniPath = path.join(cfg.win64PluginsPath, 'OptiScaler.ini');
    if (fs.existsSync(liveIniPath)) {
      try {
        const liveNr = parseDlssNrFromIni(fs.readFileSync(liveIniPath, 'utf-8'));
        const next: GraphicsEnhancerConfig = { ...settings };
        if (liveNr.cacheinterval === '8' || liveNr.presrreduced?.toLowerCase() === 'true') {
          next.dlss5Preset = 'x8';
        } else if (liveNr.cacheinterval === '2') {
          next.dlss5Preset = 'performance';
        } else if (liveNr.cacheinterval === '1') {
          next.dlss5Preset = 'quality';
        }
        if (liveNr.style === '0') next.dlss5Style = 'default';
        else if (liveNr.style === '1') next.dlss5Style = 'natural';
        else if (liveNr.style === '2') next.dlss5Style = 'cinematic';
        const parsedPasses = Number.parseInt(liveNr.passes || '', 10);
        if (parsedPasses === 1 || parsedPasses === 2 || parsedPasses === 3) {
          next.dlss5Passes = parsedPasses;
        }
        settings = next;
      } catch {
        // ignore unreadable live ini
      }
    }
  }

  if (settings.reshadeEnabled && cfg.win64PluginsPath) {
    const liveReshadeIniPath = path.join(cfg.win64PluginsPath, 'ReShade.ini');
    if (fs.existsSync(liveReshadeIniPath)) {
      try {
        const liveIni = fs.readFileSync(liveReshadeIniPath, 'utf-8');
        const presetPathVal = readIniKeyValue(liveIni, 'GENERAL', 'PresetPath');
        if (presetPathVal && /silveriumpresets[\\/]/i.test(presetPathVal)) {
          const baseName = path.basename(presetPathVal.replace(/\\/g, '/'));
          if (baseName.toLowerCase().endsWith('.ini')) {
            const win64PresetPath = path.join(cfg.win64PluginsPath, 'SilveriumPresets', baseName);
            const vaultPresetPath = path.join(getPresetsVaultDir(), baseName);
            if (fs.existsSync(win64PresetPath) || fs.existsSync(vaultPresetPath)) {
              settings = { ...settings, activePresetFile: baseName };
            }
          }
        }
      } catch {
        // ignore unreadable live ReShade.ini
      }
    }
  }

  const optiVault = getOptiVaultDir();
  const optiFilesDir = path.join(optiVault, 'files');
  const optiscalerDownloaded = fs.existsSync(path.join(optiFilesDir, 'OptiScaler.asi'));
  let optiscalerVersion: string | undefined;
  try {
    const vPath = path.join(optiVault, 'version.json');
    if (fs.existsSync(vPath)) {
      optiscalerVersion = (JSON.parse(fs.readFileSync(vPath, 'utf-8')) as { version?: string })
        .version;
    }
  } catch {
    // ignore
  }

  const dlss5Vault = getDlss5VaultDir();
  const dlss5Downloaded = fs.existsSync(path.join(dlss5Vault, 'files', 'OptiScaler.asi'));
  let dlss5Version: string | undefined;
  try {
    const vPath = path.join(dlss5Vault, 'version.json');
    if (fs.existsSync(vPath)) {
      dlss5Version = (JSON.parse(fs.readFileSync(vPath, 'utf-8')) as { version?: string })
        .version;
    }
  } catch {
    // ignore
  }
  const nvfp4Vault = getNvfp4VaultDir();
  const nvfp4Downloaded = fs.existsSync(path.join(nvfp4Vault, 'files', 'OptiScaler.asi'));
  const nvfp4FolderReady = fs.existsSync(path.join(nvfp4Vault, 'files', 'OptiScaler', 'nvfp4'));
  let nvfp4Version: string | undefined;
  try {
    const vPath = path.join(nvfp4Vault, 'version.json');
    if (fs.existsSync(vPath)) {
      nvfp4Version = (JSON.parse(fs.readFileSync(vPath, 'utf-8')) as { version?: string })
        .version;
    }
  } catch {
    // ignore
  }
  const modelInfo = discoverOrVerifyDlss5Model(cfg);

  const reshadeVault = getReshadeVaultDir();
  const reshadeShadersDir = path.join(reshadeVault, 'reshade-shaders', 'Shaders');
  const shaderCount = countFxFilesRecursive(reshadeShadersDir);
  const reshadeDownloaded =
    fs.existsSync(path.join(reshadeVault, 'ReShade64.dll')) &&
    hasRequiredCoreShaders(reshadeVault);
  let reshadeVersion: string | undefined;
  let reshadeBuildType: 'addon' | 'standard' | undefined;
  try {
    const vPath = path.join(reshadeVault, 'version.json');
    if (fs.existsSync(vPath)) {
      const parsed = JSON.parse(fs.readFileSync(vPath, 'utf-8')) as {
        version?: string;
        buildType?: 'addon' | 'standard';
      };
      reshadeVersion = parsed.version;
      reshadeBuildType = parsed.buildType || 'standard';
    }
  } catch {
    // ignore
  }

  const win64 = cfg.win64PluginsPath || '';
  const optiscalerDeployed = Boolean(
    win64 && fs.existsSync(path.join(win64, 'OptiScaler.asi'))
  );
  const reshadeDeployed = Boolean(
    win64 &&
      (fs.existsSync(path.join(win64, 'ReShade64.asi')) ||
        fs.existsSync(path.join(win64, 'ReShade64.dll')))
  );

  const chainingMode =
    settings.optiscalerEnabled && settings.reshadeEnabled
      ? 'optiscaler-chain'
      : settings.optiscalerEnabled || settings.reshadeEnabled
        ? 'asi-direct'
        : 'none';

  return {
    optiscalerDownloaded,
    optiscalerVersion,
    optiscalerDeployed,
    dlss5Downloaded,
    dlss5Version,
    nvfp4Downloaded,
    nvfp4Version,
    nvfp4FolderReady,
    dlss5ModelReady: modelInfo.ready,
    dlss5ModelVariant: modelInfo.variant,
    dlss5ModelPath: modelInfo.path,
    reshadeDownloaded,
    reshadeVersion,
    reshadeBuildType,
    reshadeDeployed,
    shaderCount,
    chainingMode,
    presets: ensureBuiltInPresets(),
    settings,
  };
}

export function persistLiveReshadeFilesSync(
  win64Dir: string,
  presetsVaultDir: string,
  reshadeVaultDir: string
): void {
  const livePresetsDir = path.join(win64Dir, 'SilveriumPresets');
  if (fs.existsSync(livePresetsDir)) {
    ensureDirSync(presetsVaultDir);
    for (const entry of fs.readdirSync(livePresetsDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.ini')) continue;
      const src = path.join(livePresetsDir, entry.name);
      try {
        const stat = fs.statSync(src);
        if (stat.size <= 0) continue;
        fs.copyFileSync(src, path.join(presetsVaultDir, entry.name));
      } catch {
        // skip locked or unreadable preset
      }
    }
  }

  const liveReshadeIni = path.join(win64Dir, 'ReShade.ini');
  if (fs.existsSync(liveReshadeIni)) {
    try {
      const txt = fs.readFileSync(liveReshadeIni, 'utf-8');
      if (/^\s*\[GENERAL\]\s*$/im.test(txt)) {
        ensureDirSync(reshadeVaultDir);
        fs.writeFileSync(path.join(reshadeVaultDir, 'ReShade.ini'), txt, 'utf-8');
      }
    } catch {
      // skip unreadable ReShade.ini
    }
  }
}

function persistLiveGraphicsInisToVaultSync(
  win64Dir: string,
  _settings: GraphicsEnhancerConfig
): void {
  try {
    const liveOptiIni = path.join(win64Dir, 'OptiScaler.ini');
    let liveDialect: OptiScalerVariant | null = null;
    if (fs.existsSync(liveOptiIni)) {
      const txt = fs.readFileSync(liveOptiIni, 'utf-8');
      liveDialect = detectOptiScalerIniDialect(txt);
      if (liveDialect) {
        const targetVaultDir =
          liveDialect === 'dlss5-nvfp4'
            ? getNvfp4VaultDir()
            : liveDialect === 'dlss5-presr'
              ? getDlss5VaultDir()
              : getOptiVaultDir();
        const targetVaultFiles = path.join(targetVaultDir, 'files');
        if (fs.existsSync(targetVaultFiles)) {
          fs.writeFileSync(path.join(targetVaultFiles, 'OptiScaler.ini'), txt, 'utf-8');
        }
      }
    }

    if (liveDialect) {
      const activeOptiVaultDir =
        liveDialect === 'dlss5-nvfp4'
          ? getNvfp4VaultDir()
          : liveDialect === 'dlss5-presr'
            ? getDlss5VaultDir()
            : getOptiVaultDir();
      const activeOptiFiles = path.join(activeOptiVaultDir, 'files');
      const liveFakeNv = path.join(win64Dir, 'fakenvapi.ini');
      if (fs.existsSync(liveFakeNv) && fs.existsSync(activeOptiFiles)) {
        fs.copyFileSync(liveFakeNv, path.join(activeOptiFiles, 'fakenvapi.ini'));
      }
    }

    persistLiveReshadeFilesSync(win64Dir, getPresetsVaultDir(), getReshadeVaultDir());
  } catch {
    // non-fatal best-effort settings persist-back
  }
}

function optiScalerIniNeedsHeal(
  raw: string,
  variant: OptiScalerVariant,
  settings: GraphicsEnhancerConfig
): boolean {
  const lowerVal = (sec: string, key: string): string =>
    (readIniKeyValue(raw, sec, key) ?? '').trim().toLowerCase();

  const fgEnabled = lowerVal('FrameGen', 'Enabled');
  const fgInput = lowerVal('FrameGen', 'FGInput');
  const fgReplacement = lowerVal('FrameGen', 'FGNvngxReplacement');
  if (
    fgEnabled === 'true' ||
    (fgInput && fgInput !== 'auto' && fgInput !== 'nofg') ||
    (fgReplacement && fgReplacement !== 'auto' && fgReplacement !== 'none')
  ) {
    return true;
  }

  if (
    lowerVal('InitFlags', 'DisplayResolution') === 'true' ||
    lowerVal('InitFlags', 'JitterCancellation') === 'false' ||
    lowerVal('InitFlags', 'AutoExposure') === 'true'
  ) {
    return true;
  }

  const mipOverride = lowerVal('Mipmap', 'MipmapBiasOverride');
  if (
    (mipOverride && mipOverride !== 'auto') ||
    lowerVal('Mipmap', 'MipmapBiasOverrideAll') === 'true' ||
    lowerVal('Mipmap', 'MipmapBiasFixedOverride') === 'true'
  ) {
    return true;
  }

  for (const k of ['ForceReflex', 'LowLatencyInput', 'LowLatencyOutput']) {
    const v = lowerVal('fakenvapi', k);
    if (v && v !== 'auto') return true;
  }

  const dlssgOverride = lowerVal('DLSSG', 'OverrideInterpolationCount');
  if (dlssgOverride && dlssgOverride !== 'auto') {
    return true;
  }
  if (lowerVal('FSRFG', 'AllowAsync') === 'true') {
    return true;
  }
  const forceVsync = lowerVal('V-Sync', 'ForceVsync');
  if (lowerVal('V-Sync', 'OverrideVsync') === 'true' || (forceVsync && forceVsync !== 'auto')) {
    return true;
  }
  if (lowerVal('CAS', 'ContrastEnabled') === 'true') {
    return true;
  }

  if (variant === 'dlss5-presr') {
    if ((settings.dlss5Preset || 'quality') !== 'x8' && lowerVal('DlssNr', 'PreSrReduced') === 'true') {
      return true;
    }
  } else if (variant === 'dlss5-nvfp4') {
    if (
      (!settings.dlss5Nvfp4Preset || settings.dlss5Nvfp4Preset === 'auto') &&
      lowerVal('DlssNr', 'Preset') === '22'
    ) {
      return true;
    }
    if (lowerVal('DlssNr', 'SkinProtection') === 'true') {
      return true;
    }
  }

  return false;
}

export async function ensureLiveGraphicsInisSafe(
  cfgInput?: SilveriumConfig
): Promise<void> {
  const cfg = cfgInput || loadConfig();
  if ((cfg.moddingMode || 'hybrid') === 'safe') {
    return;
  }
  const settings: GraphicsEnhancerConfig = {
    ...DEFAULT_GRAPHICS_CONFIG,
    ...(cfg.graphics || {}),
  };

  if (settings.reshadeEnabled) {
    const wantsDisabled =
      settings.reshadeDepthAntiFlicker !== false &&
      !presetUsesDepthShaders(settings.activePresetFile)
        ? 'Generic Depth'
        : '';

    const needsReshadeHeal = (raw: string): boolean => {
      const dcbc = readIniKeyValue(raw, 'DEPTH', 'DepthCopyBeforeClears');
      const disabled = readIniKeyValue(raw, 'ADDON', 'DisabledAddons') ?? '';
      return dcbc === '1' || disabled.trim().toLowerCase() !== wantsDisabled.toLowerCase();
    };

    try {
      const vaultIni = path.join(getReshadeVaultDir(), 'ReShade.ini');
      if (fs.existsSync(vaultIni)) {
        const raw = fs.readFileSync(vaultIni, 'utf-8');
        if (needsReshadeHeal(raw)) {
          fs.writeFileSync(vaultIni, buildReshadeIni(settings, raw), 'utf-8');
        }
      }
    } catch {
      // non-fatal
    }

    try {
      if (cfg.win64PluginsPath) {
        const liveIni = path.join(cfg.win64PluginsPath, 'ReShade.ini');
        if (fs.existsSync(liveIni)) {
          const raw = fs.readFileSync(liveIni, 'utf-8');
          if (needsReshadeHeal(raw)) {
            await writeFileWithElevation(liveIni, buildReshadeIni(settings, raw));
          }
        }
      }
    } catch {
      // non-fatal
    }
  }

  // Heal all three vault OptiScaler.ini files so stale poisoned keys never survive variant switches.
  const vaultTargets: Array<{ variant: OptiScalerVariant; iniPath: string }> = [
    { variant: 'standard', iniPath: path.join(getOptiVaultDir(), 'files', 'OptiScaler.ini') },
    { variant: 'dlss5-presr', iniPath: path.join(getDlss5VaultDir(), 'files', 'OptiScaler.ini') },
    { variant: 'dlss5-nvfp4', iniPath: path.join(getNvfp4VaultDir(), 'files', 'OptiScaler.ini') },
  ];
  for (const target of vaultTargets) {
    try {
      if (!fs.existsSync(target.iniPath)) continue;
      const raw = fs.readFileSync(target.iniPath, 'utf-8');
      if (optiScalerIniNeedsHeal(raw, target.variant, settings)) {
        const healed = buildOptiScalerIni(
          raw,
          { ...settings, optiscalerVariant: target.variant },
          { forceDlss5Init: true }
        );
        fs.writeFileSync(target.iniPath, healed, 'utf-8');
      }
    } catch {
      // non-fatal
    }
  }

  // Heal live Win64\OptiScaler.ini matching its actual INI dialect.
  try {
    if (settings.optiscalerEnabled && cfg.win64PluginsPath) {
      const liveOptiIni = path.join(cfg.win64PluginsPath, 'OptiScaler.ini');
      if (fs.existsSync(liveOptiIni)) {
        const raw = fs.readFileSync(liveOptiIni, 'utf-8');
        const dialect = detectOptiScalerIniDialect(raw) || settings.optiscalerVariant || 'standard';
        if (optiScalerIniNeedsHeal(raw, dialect, settings)) {
          const healed = buildOptiScalerIni(
            raw,
            { ...settings, optiscalerVariant: dialect },
            { forceDlss5Init: true }
          );
          await writeFileWithElevation(liveOptiIni, healed);
        }
      }
    }
  } catch {
    // non-fatal
  }
}

export async function ensureLiveReshadeIniSafe(
  cfgInput?: SilveriumConfig
): Promise<void> {
  return ensureLiveGraphicsInisSafe(cfgInput);
}

export async function syncGraphicsStackForMode(
  mode: ModdingMode,
  cfgInput?: SilveriumConfig,
  onProgress?: (event: GraphicsInstallProgress) => void,
  syncOptions?: BuildOptiScalerIniOptions & BuildReshadeIniOptions
): Promise<{ ok: boolean; error?: string }> {
  const cfg = cfgInput || loadConfig();
  if (!cfg.win64PluginsPath) {
    return { ok: false, error: 'Win64 path not configured.' };
  }

  const rawSettings: GraphicsEnhancerConfig = {
    ...DEFAULT_GRAPHICS_CONFIG,
    ...(cfg.graphics || {}),
  };
  const settings: GraphicsEnhancerConfig = {
    ...rawSettings,
    activePresetFile: migratePresetFileName(rawSettings.activePresetFile),
  };

  // Always preserve user-supplied nvngx_dlssnr.dll and in-game INI tweaks BEFORE cleaning or re-staging Win64.
  backupWin64Dlss5ModelToVaultSync(cfg.win64PluginsPath);
  persistLiveGraphicsInisToVaultSync(cfg.win64PluginsPath, settings);

  if (mode === 'safe' || (!settings.optiscalerEnabled && !settings.reshadeEnabled)) {
    const hasAnyOnDisk = MANAGED_WIN64_GRAPHICS_PATHS.some((rel) =>
      fs.existsSync(path.join(cfg.win64PluginsPath, rel))
    );
    if (!hasAnyOnDisk) {
      return { ok: true };
    }
    const emptyStage = path.join(getTempDir(), `gfx-empty-${Date.now()}`);
    ensureDirSync(emptyStage);
    try {
      return await syncDirectoryBatchToWin64(
        emptyStage,
        cfg.win64PluginsPath,
        MANAGED_WIN64_GRAPHICS_PATHS
      );
    } finally {
      try {
        fs.rmSync(emptyStage, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }

  const ualRes = await ensureUalLoaderDeployed(cfg);
  if (!ualRes.ok) {
    return {
      ok: false,
      error: ualRes.error || 'Failed to deploy Ultimate ASI Loader (winmm.dll).',
    };
  }

  const stageDir = path.join(getTempDir(), `gfx-stage-${Date.now()}`);
  ensureDirSync(stageDir);

  try {
    if (settings.optiscalerEnabled) {
      const variant = settings.optiscalerVariant || 'standard';
      if (variant === 'dlss5-nvfp4') {
        const nvfp4Files = path.join(getNvfp4VaultDir(), 'files');
        if (!fs.existsSync(path.join(nvfp4Files, 'OptiScaler.asi'))) {
          await downloadNvfp4OptiScalerToVault(Boolean(settings.dlss5Rtx40Mfg), onProgress);
        }
        fs.cpSync(nvfp4Files, stageDir, { recursive: true, force: true });

        const modelInfo = discoverOrVerifyDlss5Model(cfg);
        if (modelInfo.ready && modelInfo.path && fs.existsSync(modelInfo.path)) {
          fs.copyFileSync(modelInfo.path, path.join(stageDir, 'nvngx_dlssnr.dll'));
        }
      } else if (variant === 'dlss5-presr') {
        const dlss5Files = path.join(getDlss5VaultDir(), 'files');
        if (!fs.existsSync(path.join(dlss5Files, 'OptiScaler.asi'))) {
          await downloadDlss5OptiScalerToVault(onProgress);
        }
        fs.cpSync(dlss5Files, stageDir, { recursive: true, force: true });

        const modelInfo = discoverOrVerifyDlss5Model(cfg);
        if (modelInfo.ready && modelInfo.path && fs.existsSync(modelInfo.path)) {
          fs.copyFileSync(modelInfo.path, path.join(stageDir, 'nvngx_dlssnr.dll'));
        }
      } else {
        const optiFiles = path.join(getOptiVaultDir(), 'files');
        if (!fs.existsSync(path.join(optiFiles, 'OptiScaler.asi'))) {
          await downloadOptiScalerToVault(settings.optiscalerChannel, onProgress);
        }
        fs.cpSync(optiFiles, stageDir, { recursive: true, force: true });
      }

      const templatePath = path.join(stageDir, 'OptiScaler.ini');
      const rawTemplate = fs.existsSync(templatePath)
        ? fs.readFileSync(templatePath, 'utf-8')
        : '';
      fs.writeFileSync(
        templatePath,
        buildOptiScalerIni(rawTemplate, settings, syncOptions),
        'utf-8'
      );
    }

    if (settings.reshadeEnabled) {
      const reshadeVault = getReshadeVaultDir();
      const desiredBuild: 'addon' | 'standard' =
        settings.reshadeAddonBuild === true ? 'addon' : 'standard';
      let vaultBuildType: 'addon' | 'standard' | undefined;
      try {
        const vPath = path.join(reshadeVault, 'version.json');
        if (fs.existsSync(vPath)) {
          const parsed = JSON.parse(fs.readFileSync(vPath, 'utf-8')) as {
            buildType?: 'addon' | 'standard';
          };
          vaultBuildType = parsed.buildType || 'standard';
        }
      } catch {
        // ignore unreadable metadata
      }

      // Self-heal automatically if ReShade64.dll, core headers, SweetFX packs, or buildType mismatch.
      if (
        !fs.existsSync(path.join(reshadeVault, 'ReShade64.dll')) ||
        !hasRequiredCoreShaders(reshadeVault) ||
        (vaultBuildType && vaultBuildType !== desiredBuild)
      ) {
        await downloadReshadeToVault(onProgress, desiredBuild === 'addon');
      }

      const targetDllName = settings.optiscalerEnabled ? 'ReShade64.dll' : 'ReShade64.asi';
      fs.copyFileSync(
        path.join(reshadeVault, 'ReShade64.dll'),
        path.join(stageDir, targetDllName)
      );
      const shadersSrc = path.join(reshadeVault, 'reshade-shaders');
      if (fs.existsSync(shadersSrc)) {
        fs.cpSync(shadersSrc, path.join(stageDir, 'reshade-shaders'), {
          recursive: true,
          force: true,
        });
      }
      ensureDirSync(path.join(stageDir, 'reshade-shaders', 'Addons'));
      ensureBuiltInPresets();
      fs.cpSync(getPresetsVaultDir(), path.join(stageDir, 'SilveriumPresets'), {
        recursive: true,
        force: true,
      });
      const vaultReshadeIniPath = path.join(reshadeVault, 'ReShade.ini');
      const existingReshadeIni = fs.existsSync(vaultReshadeIniPath)
        ? fs.readFileSync(vaultReshadeIniPath, 'utf-8')
        : undefined;
      fs.writeFileSync(
        path.join(stageDir, 'ReShade.ini'),
        buildReshadeIni(settings, existingReshadeIni, syncOptions),
        'utf-8'
      );
    }

    onProgress?.({
      component: 'deploy',
      stage: 'Applying filters & upscaler to Silver Palace...',
      percent: 96,
    });

    return await syncDirectoryBatchToWin64(
      stageDir,
      cfg.win64PluginsPath,
      MANAGED_WIN64_GRAPHICS_PATHS
    );
  } finally {
    try {
      fs.rmSync(stageDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

export async function installOrUpdateGraphics(
  target: 'optiscaler' | 'dlss5' | 'dlss5-nvfp4' | 'reshade' | 'both',
  onProgress?: (event: GraphicsInstallProgress) => void
): Promise<{ ok: boolean; status: GraphicsEnhancerStatus; error?: string }> {
  const cfg = loadConfig();
  const settings: GraphicsEnhancerConfig = {
    ...DEFAULT_GRAPHICS_CONFIG,
    ...(cfg.graphics || {}),
  };

  try {
    if (target === 'dlss5-nvfp4') {
      await downloadNvfp4OptiScalerToVault(Boolean(settings.dlss5Rtx40Mfg), onProgress);
    } else if (target === 'dlss5') {
      await downloadDlss5OptiScalerToVault(onProgress);
    } else if (target === 'optiscaler' || target === 'both') {
      if (settings.optiscalerVariant === 'dlss5-nvfp4' && target === 'optiscaler') {
        await downloadNvfp4OptiScalerToVault(Boolean(settings.dlss5Rtx40Mfg), onProgress);
      } else if (settings.optiscalerVariant === 'dlss5-presr' && target === 'optiscaler') {
        await downloadDlss5OptiScalerToVault(onProgress);
      } else {
        await downloadOptiScalerToVault(settings.optiscalerChannel, onProgress);
      }
    }
    if (target === 'reshade' || target === 'both') {
      await downloadReshadeToVault(onProgress, settings.reshadeAddonBuild === true);
    }

    const activeMode = cfg.moddingMode || 'hybrid';
    if (activeMode !== 'safe' && (settings.optiscalerEnabled || settings.reshadeEnabled)) {
      const syncRes = await syncGraphicsStackForMode(activeMode, cfg, onProgress);
      if (!syncRes.ok) {
        return { ok: false, status: getGraphicsStatus(cfg), error: syncRes.error };
      }
    }

    return { ok: true, status: getGraphicsStatus(cfg) };
  } catch (err) {
    return {
      ok: false,
      status: getGraphicsStatus(cfg),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function importDlss5ModelFile(
  sourceDllPath: string
): Promise<{
  ok: boolean;
  status: GraphicsEnhancerStatus;
  modelVariant?: string;
  error?: string;
}> {
  const cfg = loadConfig();
  if (!sourceDllPath || !fs.existsSync(sourceDllPath)) {
    return { ok: false, status: getGraphicsStatus(cfg), error: 'Selected DLL file was not found.' };
  }
  if (!isPeBinarySync(sourceDllPath, 1024 * 1024)) {
    return {
      ok: false,
      status: getGraphicsStatus(cfg),
      error: 'Selected file is not a valid nvngx_dlssnr.dll binary.',
    };
  }

  try {
    const dest = path.join(getDlss5VaultDir(), 'nvngx_dlssnr.dll');
    fs.copyFileSync(sourceDllPath, dest);
    dlss5ModelCache.clear();
    const variant = classifyDlss5ModelVariant(dest);

    const activeMode = cfg.moddingMode || 'hybrid';
    if (
      activeMode !== 'safe' &&
      cfg.graphics?.optiscalerEnabled &&
      cfg.graphics?.optiscalerVariant === 'dlss5-presr'
    ) {
      await syncGraphicsStackForMode(activeMode, cfg);
    }

    return { ok: true, status: getGraphicsStatus(cfg), modelVariant: variant };
  } catch (err) {
    return {
      ok: false,
      status: getGraphicsStatus(cfg),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function applyGraphicsSettings(
  patch: Partial<GraphicsEnhancerConfig>,
  onProgress?: (event: GraphicsInstallProgress) => void
): Promise<{ ok: boolean; status: GraphicsEnhancerStatus; error?: string }> {
  const current = loadConfig();
  const prevChannel =
    current.graphics?.optiscalerChannel || DEFAULT_GRAPHICS_CONFIG.optiscalerChannel;
  const prevRtx40Mfg = Boolean(current.graphics?.dlss5Rtx40Mfg);
  const currentReshadeBuildType = getGraphicsStatus(current).reshadeBuildType;
  const rawMerged: GraphicsEnhancerConfig = {
    ...DEFAULT_GRAPHICS_CONFIG,
    ...(current.graphics || {}),
    ...patch,
  };
  const mergedGraphics: GraphicsEnhancerConfig = {
    ...rawMerged,
    activePresetFile: migratePresetFileName(rawMerged.activePresetFile),
  };
  const updatedCfg = saveConfig({ graphics: mergedGraphics });

  try {
    if (
      mergedGraphics.optiscalerEnabled &&
      (mergedGraphics.optiscalerVariant || 'standard') === 'standard' &&
      patch.optiscalerChannel &&
      patch.optiscalerChannel !== prevChannel
    ) {
      await downloadOptiScalerToVault(mergedGraphics.optiscalerChannel, onProgress);
    }

    if (
      patch.dlss5Rtx40Mfg !== undefined &&
      patch.dlss5Rtx40Mfg !== prevRtx40Mfg &&
      mergedGraphics.optiscalerEnabled &&
      mergedGraphics.optiscalerVariant === 'dlss5-nvfp4'
    ) {
      await downloadNvfp4OptiScalerToVault(Boolean(mergedGraphics.dlss5Rtx40Mfg), onProgress);
    }

    if (patch.reshadeAddonBuild !== undefined && mergedGraphics.reshadeEnabled) {
      const desiredBuild = mergedGraphics.reshadeAddonBuild === true ? 'addon' : 'standard';
      if (currentReshadeBuildType !== desiredBuild) {
        await downloadReshadeToVault(onProgress, mergedGraphics.reshadeAddonBuild === true);
      }
    }

    const mode = updatedCfg.moddingMode || 'hybrid';
    const syncOptions: BuildOptiScalerIniOptions & BuildReshadeIniOptions = {
      writeDlss5Preset:
        patch.dlss5Preset !== undefined ||
        patch.dlss5Nvfp4Preset !== undefined ||
        patch.dlss5WorkingScale !== undefined ||
        patch.optiscalerVariant === 'dlss5-presr' ||
        patch.optiscalerVariant === 'dlss5-nvfp4',
      writeDlss5Style:
        patch.dlss5Style !== undefined ||
        patch.dlss5Passes !== undefined ||
        patch.dlss5WorkingScale !== undefined ||
        patch.optiscalerVariant === 'dlss5-presr' ||
        patch.optiscalerVariant === 'dlss5-nvfp4',
      writeDlss5Region: patch.dlss5RegionMask !== undefined,
      writePresetPath: patch.activePresetFile !== undefined,
      writeToggleKey: patch.effectToggleKey !== undefined,
    };
    const res = await syncGraphicsStackForMode(mode, updatedCfg, onProgress, syncOptions);
    return {
      ok: res.ok,
      status: getGraphicsStatus(updatedCfg),
      error: res.error,
    };
  } catch (err) {
    return {
      ok: false,
      status: getGraphicsStatus(updatedCfg),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function importReshadePresetFile(
  sourceIniPath: string,
  autoEnableReshade = false
): Promise<{
  ok: boolean;
  importedFile?: string;
  status: GraphicsEnhancerStatus;
  error?: string;
}> {
  const cfg = loadConfig();
  if (!sourceIniPath || !fs.existsSync(sourceIniPath)) {
    return { ok: false, status: getGraphicsStatus(cfg), error: 'Preset file not found.' };
  }

  const safeName =
    path
      .basename(sourceIniPath, path.extname(sourceIniPath))
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .slice(0, 64) + '.ini';

  const dest = path.join(getPresetsVaultDir(), safeName);
  fs.copyFileSync(sourceIniPath, dest);

  const patch: Partial<GraphicsEnhancerConfig> = {
    activePresetFile: safeName,
    ...(autoEnableReshade ? { reshadeEnabled: true } : {}),
  };

  const res = await applyGraphicsSettings(patch);
  return {
    ok: res.ok,
    importedFile: safeName,
    status: res.status,
    error: res.error,
  };
}