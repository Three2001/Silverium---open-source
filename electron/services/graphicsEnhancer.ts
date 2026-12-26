import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { path7za } from '7zip-bin';
import type {
  GraphicsEnhancerConfig,
  GraphicsEnhancerStatus,
  GraphicsInstallProgress,
  GraphicsPresetItem,
  ModdingMode,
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
  runElevatedPowerShell,
  saveConfig,
} from './storage';
import { ensureUalLoaderDeployed } from './liveReload';
import { ensureExecutableBit, extractArchiveLinux, IS_WINDOWS } from './linuxSupport';

const execFileAsync = promisify(execFile);

const OPTISCALER_NIGHTLY_API =
  'https://api.github.com/repos/optiscaler/OptiScaler-nightly/releases/latest';
const OPTISCALER_STABLE_API =
  'https://api.github.com/repos/optiscaler/OptiScaler/releases/latest';
const RESHADE_HOMEPAGE_URL = 'https://reshade.me';
const RESHADE_FALLBACK_URL = 'https://reshade.me/downloads/ReShade_Setup_6.9.0.exe';

// Core headers + Standard/SweetFX effects + Marty McFly qUINT suite (80+ .fx filters)
const SHADER_PACK_SOURCES: Array<{ id: string; label: string; url: string }> = [
  {
    id: 'core-slim',
    label: 'ReShade Core Headers & LUTs',
    url: 'https://github.com/crosire/reshade-shaders/archive/refs/heads/slim.zip',
  },
  {
    id: 'standard-fx',
    label: 'SweetFX & Standard Visual Filters (.fx)',
    url: 'https://github.com/crosire/reshade-shaders/archive/refs/heads/legacy.zip',
  },
  {
    id: 'quint-fx',
    label: 'qUINT Lightroom, Bloom & Sharpness (.fx)',
    url: 'https://github.com/martymcmodding/qUINT/archive/refs/heads/master.zip',
  },
];

export const DEFAULT_GRAPHICS_CONFIG: GraphicsEnhancerConfig = {
  optiscalerEnabled: false,
  optiscalerChannel: 'nightly',
  upscalerBackend: 'auto',
  sharpnessOverride: true,
  sharpnessValue: 0.45,
  dxgiSpoofing: 'auto',
  fpsOverlayEnabled: false,
  reshadeEnabled: false,
  activePresetFile: 'Warm_Rose_Glow.ini',
  effectToggleKey: 'F6',
};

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

const BUILTIN_RESHADE_PRESETS: BuiltInPresetSpec[] = [
  {
    id: 'warm-rose',
    name: 'Warm Rose',
    description:
      'Warm rose Lightroom grading with soft bloom and gentle sharpening gives skin a rosy glow and bathes sunlit streets in pastel warmth.',
    fileName: 'Warm_Rose_Glow.ini',
    previewFilterCss: 'contrast(1.10) saturate(1.22) sepia(0.14) hue-rotate(-6deg) brightness(1.04)',
    accentHex: '#f497a9',
    tags: ['Portrait', 'Scenery', 'Soft', 'Lighting'],
    effects: ['Sharpening', 'Color grading', 'Bloom', 'Soft contrast'],
    perfCost: 2,
    bestFor: 'All-round',
    iniBody: [
      'Techniques=AMD_CAS@CAS.fx,CAS@CAS.fx,Lightroom@qUINT_lightroom.fx,Bloom@qUINT_bloom.fx,Curves@Curves.fx,Vibrance@Vibrance.fx',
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
    id: 'victorian-gold',
    name: 'Victorian Gold',
    description:
      'Signature Silver Palace brass highlights, deeper architectural shadows, and crisp texture detail across cobblestone streets.',
    fileName: 'Victorian_Gold_Clarity.ini',
    previewFilterCss: 'contrast(1.16) saturate(1.16) sepia(0.16) brightness(1.03)',
    accentHex: '#D4AF6A',
    tags: ['Scenery', 'Realistic', 'Cinematic', 'Sharp'],
    effects: ['CAS Sharpening', 'Curves', 'Warm Brass Tone'],
    perfCost: 1,
    bestFor: 'City Exploration',
    iniBody: [
      'Techniques=AMD_CAS@CAS.fx,CAS@CAS.fx,Curves@Curves.fx,Vibrance@Vibrance.fx,LumaSharpen@LumaSharpen.fx',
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
    id: 'neural-sunset',
    name: 'Neural Sunset Relight',
    description:
      'Rich golden-hour HDR relighting, atmospheric bloom, and micro-contrast inspired by next-gen neural lighting showcases.',
    fileName: 'Neural_Sunset_Relight.ini',
    previewFilterCss: 'contrast(1.18) saturate(1.28) sepia(0.24) hue-rotate(-8deg) brightness(1.03)',
    accentHex: '#fb923c',
    tags: ['Lighting', 'Scenery', 'Cinematic'],
    effects: ['HDR Relight', 'Bloom', 'Lightroom', 'Sharpening'],
    perfCost: 2,
    bestFor: 'Golden Hour & Screenshots',
    iniBody: [
      'Techniques=HDR@FakeHDR.fx,FakeHDR@FakeHDR.fx,Bloom@qUINT_bloom.fx,AMD_CAS@CAS.fx,CAS@CAS.fx,Vibrance@Vibrance.fx',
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
    id: 'crisp-sharpen',
    name: 'Crystal Native Clarity',
    description:
      'Zero-bloat anti-aliasing and adaptive sharpening that removes UE5 upscaler softness without changing the game’s original colors.',
    fileName: 'Pure_Native_Sharpness.ini',
    previewFilterCss: 'contrast(1.10) saturate(1.04) brightness(1.02)',
    accentHex: '#6ec8f5',
    tags: ['Sharp', 'Realistic'],
    effects: ['SMAA Edge Clean', 'AMD CAS', 'Deluma'],
    perfCost: 1,
    bestFor: 'Competitive & High FPS',
    iniBody: [
      'Techniques=SMAA@SMAA.fx,AMD_CAS@CAS.fx,CAS@CAS.fx,DELC_Sharpen@qUINT_sharp.fx',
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
    id: 'bright-anime',
    name: 'Cel-Shade Pop',
    description:
      'Lifted anime midtones, vivid outfit colors, and clean ink outlines that make character skins pop in combat and cutscenes.',
    fileName: 'Vibrant_Anime_Pop.ini',
    previewFilterCss: 'contrast(1.09) saturate(1.38) brightness(1.06)',
    accentHex: '#c084fc',
    tags: ['Anime', 'Portrait', 'Sharp'],
    effects: ['Technicolor', 'Vibrance', 'Edge Crispness'],
    perfCost: 1,
    bestFor: 'Character Showcases',
    iniBody: [
      'Techniques=AMD_CAS@CAS.fx,CAS@CAS.fx,Technicolor2@Technicolor2.fx,Vibrance@Vibrance.fx',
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
    id: 'silvernia-noir',
    name: 'Detective Noir',
    description:
      'Moody gothic shadows, cool moonlight silver tones, and subtle framing built for night missions in Silvernia.',
    fileName: 'Silvernia_Noir.ini',
    previewFilterCss: 'contrast(1.26) saturate(0.76) hue-rotate(-10deg) brightness(0.95)',
    accentHex: '#94a3b8',
    tags: ['Cinematic', 'Scenery', 'Lighting'],
    effects: ['Black Levels', 'S-Curve', 'Subtle Vignette', 'LumaSharpen'],
    perfCost: 1,
    bestFor: 'Night & Story Mode',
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
    id: 'porcelain-portrait',
    name: 'Porcelain Studio',
    description:
      'Soft highlight diffusion with delicate eye/hair sharpening designed for close-up character photography.',
    fileName: 'Porcelain_Portrait.ini',
    previewFilterCss: 'contrast(1.06) saturate(1.12) brightness(1.07)',
    accentHex: '#fbcfe8',
    tags: ['Portrait', 'Soft', 'Anime'],
    effects: ['Soft Bloom', 'Skin Highlight Roll-off', 'Fine Sharpen'],
    perfCost: 2,
    bestFor: 'Close-Up Portraits',
    iniBody: [
      'Techniques=Bloom@qUINT_bloom.fx,Curves@Curves.fx,AMD_CAS@CAS.fx,CAS@CAS.fx,Vibrance@Vibrance.fx',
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
    id: 'emerald-gaslight',
    name: 'Alchemical Gaslight',
    description:
      'Rich emerald-teal shadows paired with warm tungsten streetlamps for a dramatic Victorian steampunk film grade.',
    fileName: 'Emerald_Gaslight_Cinema.ini',
    previewFilterCss: 'contrast(1.19) saturate(1.14) sepia(0.10) hue-rotate(8deg) brightness(0.99)',
    accentHex: '#5CC48A',
    tags: ['Cinematic', 'Lighting', 'Realistic'],
    effects: ['Split Toning', 'HDR Contrast', 'CAS Sharpening'],
    perfCost: 2,
    bestFor: 'Atmospheric Cutscenes',
    iniBody: [
      'Techniques=HDR@FakeHDR.fx,FakeHDR@FakeHDR.fx,Curves@Curves.fx,Vibrance@Vibrance.fx,AMD_CAS@CAS.fx,CAS@CAS.fx',
      '',
      '[FakeHDR.fx]',
      'HDRPower=1.160000',
      'radius1=0.800000',
      'radius2=0.860000',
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

function mergeExtractedShadersIntoVault(extractRoot: string, shadersDest: string): void {
  const destShaders = path.join(shadersDest, 'Shaders');
  const destTextures = path.join(shadersDest, 'Textures');
  ensureDirSync(destShaders);
  ensureDirSync(destTextures);

  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const lower = entry.name.toLowerCase();
        if (lower === 'shaders') {
          fs.cpSync(full, destShaders, { recursive: true, force: true });
          continue;
        }
        if (lower === 'textures') {
          fs.cpSync(full, destTextures, { recursive: true, force: true });
          continue;
        }
        walk(full);
      } else if (entry.isFile() && /\.(fx|fxh)$/i.test(entry.name)) {
        fs.copyFileSync(full, path.join(destShaders, entry.name));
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

function ensureBuiltInPresets(): GraphicsPresetItem[] {
  const presetsDir = getPresetsVaultDir();
  for (const spec of BUILTIN_RESHADE_PRESETS) {
    const target = path.join(presetsDir, spec.fileName);
    // Keep built-in preset .ini definitions synced to the latest shader techniques
    fs.writeFileSync(target, spec.iniBody, 'utf-8');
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
    headers: { 'User-Agent': `Silverium/${SILVERIUM_BRANDING.version}` },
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
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      onProgress?.(Math.min(99, Math.round((received / total) * 100)));
    }
  }
  onProgress?.(100);
  return Buffer.concat(chunks);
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

function buildOptiScalerIni(
  templateIni: string,
  settings: GraphicsEnhancerConfig
): string {
  // For 'dlss' (RTX Neural / DLSS Passthrough), disable dxgi spoofing so RTX hardware DLSS 4.5/5 runs natively
  const effectiveSpoof = settings.upscalerBackend === 'dlss' ? 'false' : settings.dxgiSpoofing;

  return setIniKeyValues(templateIni, {
    Upscalers: {
      Dx12Upscaler: settings.upscalerBackend,
      Dx11Upscaler: settings.upscalerBackend === 'dlss' ? 'auto' : settings.upscalerBackend,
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
  });
}

function buildReshadeIni(settings: GraphicsEnhancerConfig): string {
  const toggleVk =
    settings.effectToggleKey === 'ScrollLock'
      ? '145'
      : settings.effectToggleKey === 'End'
        ? '35'
        : '117';

  return [
    '[GENERAL]',
    'EffectSearchPaths=.\\reshade-shaders\\Shaders\\**',
    'TextureSearchPaths=.\\reshade-shaders\\Textures\\**',
    `PresetPath=.\\SilveriumPresets\\${settings.activePresetFile}`,
    'PerformanceMode=0',
    'SkipLoadingDisabledEffects=0',
    'ShowClock=0',
    'ShowFPS=0',
    'TutorialProgress=4',
    '',
    '[INPUT]',
    'ForceShortcutModifiers=1',
    'KeyOverlay=36,0,0,0',
    `KeyEffects=${toggleVk},0,0,0`,
    'InputProcessing=2',
    '',
  ].join('\r\n');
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

  const endpoints =
    channel === 'nightly'
      ? [OPTISCALER_NIGHTLY_API, OPTISCALER_STABLE_API]
      : [OPTISCALER_STABLE_API, OPTISCALER_NIGHTLY_API];

  let assetUrl = '';
  let assetName = '';
  let tagVersion = '';

  for (const apiUrl of endpoints) {
    try {
      const res = await fetch(apiUrl, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `Silverium/${SILVERIUM_BRANDING.version}`,
        },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) continue;
      const rel = (await res.json()) as {
        tag_name?: string;
        assets?: Array<{ name: string; browser_download_url: string }>;
      };
      const archiveAsset = (rel.assets || []).find((a) => /\.(7z|zip)$/i.test(a.name));
      if (archiveAsset) {
        assetUrl = archiveAsset.browser_download_url;
        assetName = archiveAsset.name;
        tagVersion = rel.tag_name || channel;
        break;
      }
    } catch {
      // try fallback endpoint
    }
  }

  if (!assetUrl) {
    throw new Error('Could not resolve an OptiScaler release archive from GitHub.');
  }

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

    for (const entry of fs.readdirSync(packageRoot, { withFileTypes: true })) {
      const lower = entry.name.toLowerCase();
      if (
        lower === path.basename(optiDll).toLowerCase() ||
        lower.endsWith('.bat') ||
        lower.endsWith('.cmd') ||
        lower.endsWith('.sh') ||
        lower === 'version.dll' ||
        lower === 'winmm.dll' ||
        lower === 'dxgi.dll'
      ) {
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

async function resolveOfficialStandardReshadeUrl(): Promise<{ url: string; version: string }> {
  try {
    const res = await fetch(RESHADE_HOMEPAGE_URL, {
      headers: { 'User-Agent': `Silverium/${SILVERIUM_BRANDING.version}` },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const html = await res.text();
      const match = html.match(/\/downloads\/ReShade_Setup_(\d+\.\d+\.\d+)\.exe/i);
      if (match) {
        return {
          url: `https://reshade.me${match[0]}`,
          version: match[1],
        };
      }
    }
  } catch {
    // fallback below
  }
  return { url: RESHADE_FALLBACK_URL, version: '6.9.0' };
}

async function downloadShaderPacksIntoVault(
  shadersDest: string,
  tmpRoot: string,
  onProgress?: (event: GraphicsInstallProgress) => void
): Promise<number> {
  ensureDirSync(path.join(shadersDest, 'Shaders'));
  ensureDirSync(path.join(shadersDest, 'Textures'));

  for (let i = 0; i < SHADER_PACK_SOURCES.length; i++) {
    const pack = SHADER_PACK_SOURCES[i];
    const basePct = 42 + i * 18;
    try {
      const zipPath = path.join(tmpRoot, `${pack.id}.zip`);
      const buf = await fetchBufferWithProgress(pack.url, (pct) => {
        onProgress?.({
          component: 'reshade',
          stage: `Downloading ${pack.label}...`,
          percent: basePct + Math.round(pct * 0.14),
        });
      });
      fs.writeFileSync(zipPath, buf);

      const unpackDir = path.join(tmpRoot, `unpack-${pack.id}`);
      await extractWith7z(zipPath, unpackDir);
      mergeExtractedShadersIntoVault(unpackDir, shadersDest);
    } catch {
      // Continue installing remaining packs even if one GitHub mirror blips
    }
  }

  return countFxFilesRecursive(path.join(shadersDest, 'Shaders'));
}

async function downloadReshadeToVault(
  onProgress?: (event: GraphicsInstallProgress) => void
): Promise<string> {
  onProgress?.({
    component: 'reshade',
    stage: 'Checking official ReShade release...',
    percent: 5,
  });

  const { url: setupUrl, version } = await resolveOfficialStandardReshadeUrl();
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

    const fxCount = await downloadShaderPacksIntoVault(shadersDest, tmpDir, onProgress);

    ensureBuiltInPresets();
    fs.writeFileSync(
      path.join(vaultDir, 'version.json'),
      JSON.stringify(
        {
          version,
          edition: 'standard-signed',
          shaderCount: fxCount,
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
    if (!IS_WINDOWS || !isPermissionError(err)) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }

    const esc = (s: string) => s.replace(/'/g, "''");
    const rmLines = removePaths
      .map((rel) => {
        const target = esc(path.join(win64Dir, rel));
        return `if (Test-Path -LiteralPath '${target}') { Remove-Item -LiteralPath '${target}' -Recurse -Force }`;
      })
      .join('\n');

    const copyLine =
      fs.existsSync(stagingDir) && fs.readdirSync(stagingDir).length > 0
        ? `Copy-Item -Path '${esc(stagingDir)}\\*' -Destination '${esc(win64Dir)}' -Recurse -Force`
        : '';

    return runElevatedPowerShell(`
      New-Item -ItemType Directory -Path '${esc(win64Dir)}' -Force | Out-Null
      ${rmLines}
      ${copyLine}
    `);
  }
}

const MANAGED_WIN64_GRAPHICS_PATHS = [
  'OptiScaler.asi',
  'OptiScaler.ini',
  'OptiScaler.log',
  'OptiScaler',
  'amd_fidelityfx_dx12.dll',
  'amd_fidelityfx_vk.dll',
  'amd_fidelityfx_upscaler_dx12.dll',
  'amd_fidelityfx_framegeneration_dx12.dll',
  'libxess.dll',
  'libxess_dx11.dll',
  'libxess_fg.dll',
  'libxell.dll',
  'dlssg_to_fsr3_amd_is_better.dll',
  'fakenvapi.dll',
  'fakenvapi.ini',
  'ReShade64.asi',
  'ReShade64.dll',
  'ReShade.ini',
  'ReShade.log',
  'reshade-shaders',
  'SilveriumPresets',
];

export function getGraphicsStatus(cfgInput?: SilveriumConfig): GraphicsEnhancerStatus {
  const cfg = cfgInput || loadConfig();
  const settings: GraphicsEnhancerConfig = {
    ...DEFAULT_GRAPHICS_CONFIG,
    ...(cfg.graphics || {}),
  };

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

  const reshadeVault = getReshadeVaultDir();
  const reshadeShadersDir = path.join(reshadeVault, 'reshade-shaders', 'Shaders');
  const shaderCount = countFxFilesRecursive(reshadeShadersDir);
  const reshadeDownloaded =
    fs.existsSync(path.join(reshadeVault, 'ReShade64.dll')) && shaderCount >= 5;
  let reshadeVersion: string | undefined;
  try {
    const vPath = path.join(reshadeVault, 'version.json');
    if (fs.existsSync(vPath)) {
      reshadeVersion = (JSON.parse(fs.readFileSync(vPath, 'utf-8')) as { version?: string })
        .version;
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
    reshadeDownloaded,
    reshadeVersion,
    reshadeDeployed,
    shaderCount,
    chainingMode,
    presets: ensureBuiltInPresets(),
    settings,
  };
}

export async function syncGraphicsStackForMode(
  mode: ModdingMode,
  cfgInput?: SilveriumConfig,
  onProgress?: (event: GraphicsInstallProgress) => void
): Promise<{ ok: boolean; error?: string }> {
  const cfg = cfgInput || loadConfig();
  if (!cfg.win64PluginsPath) {
    return { ok: false, error: 'Win64 path not configured.' };
  }

  const settings: GraphicsEnhancerConfig = {
    ...DEFAULT_GRAPHICS_CONFIG,
    ...(cfg.graphics || {}),
  };

  if (mode === 'safe' || (!settings.optiscalerEnabled && !settings.reshadeEnabled)) {
    // Persist user in-game tweaks from OptiScaler.ini / fakenvapi.ini / active preset back to vault before cleanup
    try {
      const optiFiles = path.join(getOptiVaultDir(), 'files');
      for (const iniName of ['OptiScaler.ini', 'fakenvapi.ini']) {
        const liveIni = path.join(cfg.win64PluginsPath, iniName);
        if (fs.existsSync(liveIni) && fs.existsSync(optiFiles)) {
          fs.copyFileSync(liveIni, path.join(optiFiles, iniName));
        }
      }
      if (settings.activePresetFile) {
        const livePreset = path.join(
          cfg.win64PluginsPath,
          'SilveriumPresets',
          settings.activePresetFile
        );
        if (fs.existsSync(livePreset)) {
          fs.copyFileSync(livePreset, path.join(getPresetsVaultDir(), settings.activePresetFile));
        }
      }
    } catch {
      // non-fatal best-effort settings persist-back
    }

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
      const optiFiles = path.join(getOptiVaultDir(), 'files');
      if (!fs.existsSync(path.join(optiFiles, 'OptiScaler.asi'))) {
        await downloadOptiScalerToVault(settings.optiscalerChannel, onProgress);
      }
      fs.cpSync(optiFiles, stageDir, { recursive: true, force: true });

      const templatePath = path.join(stageDir, 'OptiScaler.ini');
      const rawTemplate = fs.existsSync(templatePath)
        ? fs.readFileSync(templatePath, 'utf-8')
        : '';
      fs.writeFileSync(templatePath, buildOptiScalerIni(rawTemplate, settings), 'utf-8');
    }

    if (settings.reshadeEnabled) {
      const reshadeVault = getReshadeVaultDir();
      const existingFxCount = countFxFilesRecursive(
        path.join(reshadeVault, 'reshade-shaders', 'Shaders')
      );

      // Self-heal automatically if ReShade64.dll or .fx shaders are missing
      if (!fs.existsSync(path.join(reshadeVault, 'ReShade64.dll')) || existingFxCount < 10) {
        await downloadReshadeToVault(onProgress);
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
      ensureBuiltInPresets();
      fs.cpSync(getPresetsVaultDir(), path.join(stageDir, 'SilveriumPresets'), {
        recursive: true,
        force: true,
      });
      fs.writeFileSync(path.join(stageDir, 'ReShade.ini'), buildReshadeIni(settings), 'utf-8');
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
  target: 'optiscaler' | 'reshade' | 'both',
  onProgress?: (event: GraphicsInstallProgress) => void
): Promise<{ ok: boolean; status: GraphicsEnhancerStatus; error?: string }> {
  const cfg = loadConfig();
  const settings: GraphicsEnhancerConfig = {
    ...DEFAULT_GRAPHICS_CONFIG,
    ...(cfg.graphics || {}),
  };

  try {
    if (target === 'optiscaler' || target === 'both') {
      await downloadOptiScalerToVault(settings.optiscalerChannel, onProgress);
    }
    if (target === 'reshade' || target === 'both') {
      await downloadReshadeToVault(onProgress);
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

export async function applyGraphicsSettings(
  patch: Partial<GraphicsEnhancerConfig>,
  onProgress?: (event: GraphicsInstallProgress) => void
): Promise<{ ok: boolean; status: GraphicsEnhancerStatus; error?: string }> {
  const current = loadConfig();
  const prevChannel =
    current.graphics?.optiscalerChannel || DEFAULT_GRAPHICS_CONFIG.optiscalerChannel;
  const mergedGraphics: GraphicsEnhancerConfig = {
    ...DEFAULT_GRAPHICS_CONFIG,
    ...(current.graphics || {}),
    ...patch,
  };
  const updatedCfg = saveConfig({ graphics: mergedGraphics });

  try {
    if (
      mergedGraphics.optiscalerEnabled &&
      patch.optiscalerChannel &&
      patch.optiscalerChannel !== prevChannel
    ) {
      await downloadOptiScalerToVault(mergedGraphics.optiscalerChannel, onProgress);
    }

    const mode = updatedCfg.moddingMode || 'hybrid';
    const res = await syncGraphicsStackForMode(mode, updatedCfg, onProgress);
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