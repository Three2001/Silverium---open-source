import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { path7za } from '7zip-bin';
import { createExtractorFromData } from 'node-unrar-js';
import chokidar, { type FSWatcher } from 'chokidar';
import type {
  CharacterDef,
  DownloadProgressEvent,
  GbFileEntry,
  GbModDetail,
  InstalledModOverview,
  LibrarySnapshot,
  LiveRefreshTriggerResult,
  LiveSwapEvent,
  ModCategoryTab,
  ModClash,
  ModdingMode,
  ModFormat,
  ModIniKeybind,
  ModItem,
  ModPreset,
  ModUpdateInfo,
  RuntimePatternConfig,
  SilveriumConfig,
} from '../../src/shared/types';
import { SILVERIUM_BRANDING } from '../../src/shared/branding';
import { getFullRoster } from '../../src/shared/roster';
import { deployLuaMod, hasLuaMod, keepLuaFolder, luaLayout } from './ue4ss';
import {
  copyFileWithElevation,
  ensureDirSync,
  getBackupsDir,
  getBundled7zPath,
  getTempDir,
  getThumbnailsDir,
  loadConfig,
  loadLibraryDb,
  removePathWithElevation,
  saveConfig,
  saveLibraryDb,
  toMediaUrl,
} from './storage';
import {
  deployBundledPakRuntime,
  ensureUalLoaderDeployed,
  getCachedGameStatus,
  pulseGameKey,
  triggerF10Reload,
  withdrawBundledPakRuntime,
} from './liveReload';
import { syncCustomModToggleShortcuts } from './overlayWindow';
import {
  inferModVersionFromDir,
  scanModPakToggles,
  stripHtmlToText,
} from './pakToggleScanner';
import { syncPatternsToDisk } from './runtimePatterns';
import {
  importReshadePresetFile,
  isLikelyReshadePresetIni,
  syncGraphicsStackForMode,
} from './graphicsEnhancer';
import {
  getStudioPipeStatus,
  hotMountPakFiles,
  listMountedPaks,
  refreshLivePackages,
  unmountPakFiles,
} from './studioPipe';
import {
  applyWinePrefixDllOverrides,
  ensureExecutableBit,
  extractArchiveLinux,
  inferWinePrefixFromPath,
  IS_LINUX,
  IS_WINDOWS,
  WINE_OVERRIDABLE_PROXY_DLLS,
} from './linuxSupport';

let modOpQueue: Promise<unknown> = Promise.resolve();
function enqueueModOp<T>(fn: () => Promise<T>): Promise<T> {
  const next = modOpQueue.then(fn, fn);
  modOpQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

const execFileAsync = promisify(execFile);

const PROTECTED_WIN64_FILES = new Set([
  'silverpalaceclient-win64-shipping.exe',
  'silverpalaceclient-win64-shippingbase.dll',
  'opencolorio_2_3.dll',
  'openimagedenoise.dll',
  'perfsight.dll',
  'play_pc_sdk.dll',
  'tbb.dll',
  'tbb12.dll',
  'tbbmalloc.dll',
  'winmm.dll',
  '.silverium-runtime',
  'silveriumruntime.asi',
  'silveriumpatterns.json',
  'silveriumruntime.json',
  'silveriumruntime.log',
  'optiscaler.asi',
  'optiscaler.ini',
  'optiscaler.log',
  'reshade64.asi',
  'reshade64.dll',
  'reshade.ini',
  'reshade.log',
  'universalsigbypasser.asi',
  'version.dll',
  'dxgi.dll',
]);

// Proxy loader DLLs commonly bundled inside .asi archives (skipped when the mod ships .asi plugins
// because Silverium's verified ThirteenAG winmm.dll loads all .asi plugins cleanly without conflicts).
const BUNDLED_PROXY_LOADER_DLLS = new Set([
  'winmm.dll',
  'dinput8.dll',
  'version.dll',
  'dxgi.dll',
  'dsound.dll',
  'dbghelp.dll',
  'dwmapi.dll',
  'winhttp.dll',
  'xinput1_3.dll',
  'xinput1_4.dll',
  'bink2w64.dll',
]);

interface Win64AsiLayout {
  deployRoot: string;
  variants: string[];
  selectedVariant?: string;
  hasAsi: boolean;
  hasDll: boolean;
}

export function inspectWin64AsiLayout(
  sourcePath: string,
  preferredVariant?: string
): Win64AsiLayout {
  const nestedWin64 = path.join(sourcePath, 'Binaries', 'Win64');
  const baseRoot = fs.existsSync(nestedWin64) ? nestedWin64 : sourcePath;

  const hasBinaryInList = (files: string[]) =>
    files.some((f) => /\.(asi|dll)$/i.test(path.basename(f)));

  let rootHasDirectBinary = false;
  let rootHasStandardSubdir = false;
  const variantDirs: string[] = [];

  try {
    const entries = fs.readdirSync(baseRoot, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(baseRoot, entry.name);
      if (entry.isFile() && /\.(asi|dll)$/i.test(entry.name)) {
        rootHasDirectBinary = true;
      } else if (entry.isDirectory()) {
        const low = entry.name.toLowerCase();
        if (['plugins', 'scripts', 'ue4ss', 'mods'].includes(low)) {
          if (hasBinaryInList(getAllFilesRecursive(full, 4))) {
            rootHasStandardSubdir = true;
          }
        } else if (hasBinaryInList(getAllFilesRecursive(full, 4))) {
          variantDirs.push(entry.name);
        }
      }
    }
  } catch {
    // ignore unreadable dir
  }

  let deployRoot = baseRoot;
  let variants: string[] = [];
  let selectedVariant: string | undefined;

  if (!rootHasDirectBinary && !rootHasStandardSubdir && variantDirs.length > 0) {
    if (variantDirs.length === 1) {
      deployRoot = path.join(baseRoot, variantDirs[0]);
    } else {
      variants = [...variantDirs].sort((a, b) => {
        const rank = (name: string) => {
          const l = name.toLowerCase();
          if (l === 'default' || l === 'standard' || l === 'main' || l === 'base') return 0;
          return 1;
        };
        const r = rank(a) - rank(b);
        return r !== 0 ? r : a.localeCompare(b, undefined, { numeric: true });
      });
      selectedVariant =
        preferredVariant && variants.some((v) => v.toLowerCase() === preferredVariant.toLowerCase())
          ? variants.find((v) => v.toLowerCase() === preferredVariant.toLowerCase())
          : variants[0];
      deployRoot = path.join(baseRoot, selectedVariant!);
    }
  }

  const deployFiles = getAllFilesRecursive(deployRoot, 6);
  const hasAsi = deployFiles.some((f) => path.extname(f).toLowerCase() === '.asi');
  const hasDll = deployFiles.some((f) => path.extname(f).toLowerCase() === '.dll');

  return {
    deployRoot,
    variants,
    selectedVariant,
    hasAsi,
    hasDll,
  };
}

const CATEGORY_FOLDER_NAMES = new Set([
  'Playable Characters',
  'NPCs',
  'Weapons & Relics',
  'UI & System',
  'Unassigned',
]);

let libraryWatcher: FSWatcher | null = null;
let onLibraryChangedCallback: ((snapshot: LibrarySnapshot) => void) | null = null;
let onLiveSwapCallback: ((evt: LiveSwapEvent) => void) | null = null;
let didInitialEmptyScan = false;

export function setLiveSwapListener(cb: (evt: LiveSwapEvent) => void): void {
  onLiveSwapCallback = cb;
}

function isModAllowedInMode(format: ModFormat, mode: ModdingMode): boolean {
  if (mode === 'safe') return false;
  if (mode === 'hybrid') return true;
  return format === 'xxmi' || format === 'unknown';
}

function sanitizeFolderName(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return cleaned || `Mod_${Date.now()}`;
}

function sanitizeDisplayFolderName(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return cleaned || 'General';
}

function getCategoryFolderName(category: ModCategoryTab, characterId: string): string {
  if (characterId === 'unassigned') return 'Unassigned';
  switch (category) {
    case 'characters':
      return 'Playable Characters';
    case 'npcs':
      return 'NPCs';
    case 'weapons':
      return 'Weapons & Relics';
    case 'system':
    default:
      return 'UI & System';
  }
}

function getTargetXxmiParentDir(
  mod: Pick<ModItem, 'characterId' | 'category'>,
  cfg: SilveriumConfig,
  roster: CharacterDef[]
): string {
  if (!mod.characterId || mod.characterId === 'unassigned') {
    return path.join(cfg.xxmiModsPath, 'Unassigned');
  }
  const char = roster.find((c) => c.id === mod.characterId);
  const category = char?.category || mod.category || 'system';
  if (category === 'system') {
    if (char) {
      return path.join(cfg.xxmiModsPath, 'UI & System', sanitizeDisplayFolderName(char.name));
    }
    return path.join(cfg.xxmiModsPath, 'UI & System');
  }
  const catDir = getCategoryFolderName(category, mod.characterId);
  const subName = sanitizeDisplayFolderName(char?.name || mod.characterId);
  return path.join(cfg.xxmiModsPath, catDir, subName);
}

function isProtectedWin64File(fileName: string): boolean {
  return PROTECTED_WIN64_FILES.has(path.basename(fileName).toLowerCase());
}

function isPathInsideDir(targetPath: string, parentDir: string): boolean {
  const rel = path.relative(path.resolve(parentDir), path.resolve(targetPath));
  return Boolean(rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}

function stripDisabledPrefix(folderName: string): { cleanName: string; isDisabled: boolean } {
  if (/^DISABLED[\s_]+/i.test(folderName)) {
    return {
      cleanName: folderName.replace(/^DISABLED[\s_]+/i, '').trim() || folderName,
      isDisabled: true,
    };
  }
  return { cleanName: folderName, isDisabled: false };
}

function getAllFilesRecursive(dirPath: string, maxDepth = 5, currentDepth = 0): string[] {
  if (!fs.existsSync(dirPath) || currentDepth > maxDepth) return [];
  const results: string[] = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...getAllFilesRecursive(full, maxDepth, currentDepth + 1));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function calculateDirSize(dirPath: string): number {
  let total = 0;
  for (const file of getAllFilesRecursive(dirPath)) {
    try {
      total += fs.statSync(file).size;
    } catch {
      // ignore
    }
  }
  return total;
}

function getInternalAssetBasenames(dirPath: string): string {
  return getAllFilesRecursive(dirPath, 6)
    .filter((f) => /\.(pak|utoc|ucas|sig|ini|asi)$/i.test(f))
    .map((f) => path.basename(f, path.extname(f)))
    .join(' ');
}

function detectModFormat(dirPath: string): ModFormat {
  const files = getAllFilesRecursive(dirPath, 6);
  const exts = new Set(files.map((f) => path.extname(f).toLowerCase()));
  if (exts.has('.pak') || exts.has('.utoc') || exts.has('.ucas')) {
    return 'ue5-pak';
  }
  if (exts.has('.asi') || exts.has('.dll') || hasLuaMod(files)) {
    return 'win64-asi';
  }
  if (
    exts.has('.ini') ||
    exts.has('.ib') ||
    exts.has('.vb') ||
    exts.has('.buf') ||
    exts.has('.dds')
  ) {
    return 'xxmi';
  }
  return 'unknown';
}

const GB_SIDECAR_FILENAME = '.silverium-gb.json';

interface ModGbSidecar extends Partial<GbModDetail> {
  gbModId: number;
  gbFileId?: number;
  gbFileName?: string;
  gbFileDateAdded?: number;
  gbVersion?: string;
  savedAt: string;
}

function readModGbSidecar(modDir: string): ModGbSidecar | null {
  if (!modDir || !fs.existsSync(modDir)) return null;
  const sidecarPath = path.join(modDir, GB_SIDECAR_FILENAME);
  if (!fs.existsSync(sidecarPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(sidecarPath, 'utf-8')) as ModGbSidecar;
    if (parsed && typeof parsed.gbModId === 'number' && parsed.gbModId > 0) {
      return parsed;
    }
  } catch {
    // ignore malformed sidecar
  }
  return null;
}

function writeModGbSidecar(modDir: string, data: Omit<ModGbSidecar, 'savedAt'>): void {
  if (!modDir || !fs.existsSync(modDir) || !data.gbModId) return;
  try {
    const sidecarPath = path.join(modDir, GB_SIDECAR_FILENAME);
    const prev = readModGbSidecar(modDir);
    const merged: ModGbSidecar = {
      ...(prev || {}),
      ...data,
      gbModId: data.gbModId,
      savedAt: new Date().toISOString(),
    };
    fs.writeFileSync(sidecarPath, JSON.stringify(merged, null, 2), 'utf-8');
  } catch {
    // non-fatal
  }
}

function readLocalModReadme(dirPath: string): string | undefined {
  if (!dirPath || !fs.existsSync(dirPath)) return undefined;
  const exactCandidates = ['README.silverium.txt', 'README.md', 'README.txt'];
  for (const name of exactCandidates) {
    const p = path.join(dirPath, name);
    if (fs.existsSync(p)) {
      try {
        const stat = fs.statSync(p);
        if (stat.isFile() && stat.size > 0 && stat.size <= 256 * 1024) {
          const text = fs.readFileSync(p, 'utf-8').trim();
          if (text) return text;
        }
      } catch {
        // ignore
      }
    }
  }
  const files = getAllFilesRecursive(dirPath, 2).filter(
    (f) =>
      /(?:readme|changelog|instructions|controls)/i.test(path.basename(f)) &&
      /\.(txt|md)$/i.test(f)
  );
  for (const f of files) {
    try {
      const stat = fs.statSync(f);
      if (stat.size > 0 && stat.size <= 256 * 1024) {
        const text = fs.readFileSync(f, 'utf-8').trim();
        if (text) return text;
      }
    } catch {
      // ignore
    }
  }
  return undefined;
}

function findLocalModImages(dirPath: string, primaryThumb?: string): string[] {
  const urls: string[] = [];
  if (primaryThumb) urls.push(primaryThumb);
  const files = getAllFilesRecursive(dirPath, 2);
  const imageExts = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
  const images = files.filter((f) => imageExts.has(path.extname(f).toLowerCase()));
  for (const img of images) {
    const u = toMediaUrl(img);
    if (!urls.includes(u)) urls.push(u);
    if (urls.length >= 12) break;
  }
  return urls;
}

export function normalizeLooseVersion(raw?: string): string {
  if (!raw) return '';
  return raw
    .trim()
    .toLowerCase()
    .replace(/^(?:ver\.?|version|v)\s*/i, '')
    .replace(/\s+/g, ' ');
}

function parseVersionParts(raw?: string): { nums: number[]; rc?: number } | null {
  const norm = normalizeLooseVersion(raw);
  if (!norm) return null;
  // Ignore range strings like "2.8 - 3.8" when parsing numeric precedence
  if (/\d\s*[-–]\s*\d/.test(norm) && !/\d-rc\d+/i.test(norm)) {
    return null;
  }
  const m = norm.match(/(\d+(?:\.\d+)*)(?:[-_\s]*(?:rc|beta|alpha)\s*(\d+))?/i);
  if (!m) return null;
  const nums = m[1].split('.').map((n) => parseInt(n, 10));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  const rc = m[2] !== undefined ? parseInt(m[2], 10) : undefined;
  return { nums, rc };
}

export function compareLooseVersion(remoteRaw?: string, localRaw?: string): number | null {
  const normRemote = normalizeLooseVersion(remoteRaw);
  const normLocal = normalizeLooseVersion(localRaw);
  if (!normRemote || !normLocal) return null;
  if (normRemote === normLocal) return 0;

  const r = parseVersionParts(remoteRaw);
  const l = parseVersionParts(localRaw);
  if (!r || !l) return null;

  const len = Math.max(r.nums.length, l.nums.length);
  for (let i = 0; i < len; i++) {
    const rv = r.nums[i] ?? 0;
    const lv = l.nums[i] ?? 0;
    if (rv > lv) return 1;
    if (rv < lv) return -1;
  }

  if (r.rc !== undefined && l.rc !== undefined) {
    if (r.rc > l.rc) return 1;
    if (r.rc < l.rc) return -1;
    return 0;
  }
  if (r.rc === undefined && l.rc !== undefined) return 1;
  if (r.rc !== undefined && l.rc === undefined) return -1;
  return 0;
}

function extractVariantTokens(text: string): string[] {
  const cleaned = text
    .toLowerCase()
    .replace(/\.(zip|rar|7z|pak|utoc|ucas|ini)$/i, '')
    .replace(/_[0-9a-f]{5}$/i, '')
    .replace(/\bv?\d+(?:[._-]\d+)+(?:[-_]?rc\d+)?\b/gi, ' ')
    .replace(/\b(?:ver|version|v)\s*\d+\b/gi, ' ')
    .replace(/\b[a-z]\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ');
  return Array.from(new Set(cleaned.split(/\s+/).filter((t) => t.length >= 2)));
}

function getPreferredVariantHint(
  mod: Pick<ModItem, 'gbFileId' | 'gbFileName' | 'name' | 'folderName'>
): string {
  if (mod.gbFileName) return mod.gbFileName;
  const trailingParens = mod.name.match(/\(([^()]{4,})\)\s*$/);
  if (trailingParens) {
    const inner = trailingParens[1].trim();
    if (!/^(?:og|aio|aurora|v\d[\d.]*)$/i.test(inner)) {
      return inner;
    }
  }
  return `${mod.name} ${mod.folderName}`;
}

export function pickMatchingGbFile(
  mod: Pick<ModItem, 'gbFileId' | 'gbFileName' | 'name' | 'folderName'>,
  files: GbFileEntry[]
): GbFileEntry | undefined {
  if (!files || files.length === 0) return undefined;
  if (files.length === 1) return files[0];

  const sourceHint = getPreferredVariantHint(mod);
  const modTokens = new Set(extractVariantTokens(sourceHint));

  let best = files[0];
  let bestScore = -1;
  for (const f of files) {
    const nameTokens = new Set(extractVariantTokens(f.fileName));
    const descTokens = new Set(extractVariantTokens(f.description || ''));
    const allTokens = new Set([...nameTokens, ...descTokens]);

    let nameHits = 0;
    let descHits = 0;
    for (const tok of modTokens) {
      if (nameTokens.has(tok)) nameHits += 1;
      else if (descTokens.has(tok)) descHits += 1;
    }
    const nameUnion = new Set([...modTokens, ...nameTokens]).size || 1;
    const allUnion = new Set([...modTokens, ...allTokens]).size || 1;
    const score = (nameHits / nameUnion) * 2 + (nameHits + descHits) / allUnion;

    if (
      score > bestScore + 1e-9 ||
      (Math.abs(score - bestScore) <= 1e-9 && f.dateAdded > best.dateAdded) ||
      (Math.abs(score - bestScore) <= 1e-9 && f.dateAdded === best.dateAdded && f.id > best.id)
    ) {
      bestScore = score;
      best = f;
    }
  }
  return best;
}

export function computeModUpdateInfo(
  mod: Pick<
    ModItem,
    | 'gbFileId'
    | 'gbFileName'
    | 'gbFileDateAdded'
    | 'gbVersion'
    | 'gbInstalledAt'
    | 'installedAt'
    | 'version'
    | 'name'
    | 'folderName'
  >,
  detail: GbModDetail
): ModUpdateInfo | undefined {
  const targetFile = pickMatchingGbFile(mod, detail.files);
  if (!targetFile) return undefined;

  const baselineSec =
    mod.gbFileDateAdded ||
    Math.floor(new Date(mod.gbInstalledAt || mod.installedAt).getTime() / 1000) ||
    0;

  const formattedLatestVer = detail.version
    ? /^v/i.test(detail.version)
      ? detail.version
      : `v${detail.version}`
    : undefined;

  if (mod.gbFileId) {
    if (targetFile.id === mod.gbFileId) return undefined;
    if (targetFile.dateAdded > baselineSec) {
      return {
        latestVersion: formattedLatestVer,
        fileId: targetFile.id,
        fileName: targetFile.fileName,
        filesize: targetFile.filesize,
        downloadUrl: targetFile.downloadUrl,
        description: targetFile.description,
        dateAdded: targetFile.dateAdded,
        checkedAt: new Date().toISOString(),
      };
    }
    return undefined;
  }

  // Legacy mod installed without gbFileId tracking
  const newerByTimestamp = baselineSec > 0 && targetFile.dateAdded > baselineSec + 60;
  const verCmp =
    detail.version && (mod.gbVersion || mod.version)
      ? compareLooseVersion(detail.version, mod.gbVersion || mod.version)
      : null;
  const newerByGbVersion = verCmp !== null && verCmp > 0;

  if (!newerByTimestamp && !newerByGbVersion) {
    return undefined;
  }

  return {
    latestVersion: formattedLatestVer,
    fileId: targetFile.id,
    fileName: targetFile.fileName,
    filesize: targetFile.filesize,
    downloadUrl: targetFile.downloadUrl,
    description: targetFile.description,
    dateAdded: targetFile.dateAdded,
    checkedAt: new Date().toISOString(),
  };
}

function findLocalPreviewImage(dirPath: string): string | undefined {
  const files = getAllFilesRecursive(dirPath, 2);
  const imageExts = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif']);
  const images = files.filter((f) => imageExts.has(path.extname(f).toLowerCase()));
  if (images.length === 0) return undefined;
  const preferred = images.find((f) =>
    /preview|thumb|cover|icon|banner/i.test(path.basename(f))
  );
  return toMediaUrl(preferred || images[0]);
}

export function parseModIniFiles(
  modId: string,
  dirPath: string
): { shaderHashes: string[]; iniKeybinds: ModIniKeybind[] } {
  const files = getAllFilesRecursive(dirPath, 4).filter(
    (f) => path.extname(f).toLowerCase() === '.ini'
  );
  const hashes = new Set<string>();
  const keybinds: ModIniKeybind[] = [];

  for (const file of files) {
    let raw = '';
    try {
      raw = fs.readFileSync(file, 'utf-8');
    } catch {
      continue;
    }

    const relPath = path.relative(dirPath, file).replace(/\\/g, '/');
    const lines = raw.split(/\r?\n/);
    const constantsMap: Record<string, string> = {};

    let inConstants = false;
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith(';')) continue;
      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        inConstants = trimmed.slice(1, -1).trim().toLowerCase() === 'constants';
        continue;
      }
      if (inConstants) {
        const match = trimmed.match(/(\$[A-Za-z0-9_]+)\s*=\s*(.+)$/);
        if (match) {
          constantsMap[match[1]] = match[2].trim();
        }
      }
    }

    let currentSection = '';
    let keyEntry: {
      section: string;
      key: string;
      back?: string;
      vars: Record<string, string>;
    } | null = null;

    const flushKeyEntry = () => {
      if (keyEntry && keyEntry.key) {
        const firstVarName = Object.keys(keyEntry.vars)[0];
        keybinds.push({
          id: `${modId}:${relPath}:${keyEntry.section}`,
          fileRelPath: relPath,
          section: keyEntry.section,
          key: keyEntry.key,
          back: keyEntry.back,
          vars: keyEntry.vars,
          activeValue: firstVarName ? constantsMap[firstVarName] : undefined,
        });
      }
      keyEntry = null;
    };

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith(';')) continue;

      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        flushKeyEntry();
        currentSection = trimmed.slice(1, -1).trim();
        if (/^key/i.test(currentSection)) {
          keyEntry = { section: currentSection, key: '', vars: {} };
        }
        continue;
      }

      if (/^(textureoverride|shaderoverride)/i.test(currentSection)) {
        const hashMatch = trimmed.match(/^hash\s*=\s*([0-9a-fA-F]{6,16})/i);
        if (hashMatch) {
          hashes.add(hashMatch[1].toLowerCase());
        }
      }

      if (keyEntry) {
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx !== -1) {
          const k = trimmed.slice(0, eqIdx).trim();
          const v = trimmed.slice(eqIdx + 1).trim();
          const lowerK = k.toLowerCase();
          if (lowerK === 'key') {
            keyEntry.key = v;
          } else if (lowerK === 'back') {
            keyEntry.back = v;
          } else if (k.startsWith('$')) {
            keyEntry.vars[k] = v;
          }
        }
      }
    }
    flushKeyEntry();
  }

  return {
    shaderHashes: Array.from(hashes),
    iniKeybinds: keybinds,
  };
}

export function detectCharacterForText(
  text: string,
  roster: CharacterDef[]
): { characterId: string; category: ModCategoryTab } {
  const haystack = text.toLowerCase().replace(/[_-]+/g, ' ');

  const candidates: Array<{ alias: string; char: CharacterDef }> = [];
  for (const char of roster) {
    if (char.id === 'unassigned') continue;
    const allTerms = new Set([char.name.toLowerCase(), ...char.aliases.map((a) => a.toLowerCase())]);
    for (const term of allTerms) {
      if (term.length >= 3) {
        candidates.push({ alias: term, char });
      }
    }
  }
  candidates.sort((a, b) => b.alias.length - a.alias.length);

  for (const { alias, char } of candidates) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
    if (regex.test(haystack)) {
      return { characterId: char.id, category: char.category };
    }
  }

  return { characterId: 'unassigned', category: 'system' };
}

const UTOC_TOC_MAGIC = Buffer.from('-==--==--==--==-', 'ascii');
const utocChunkCache = new Map<string, { mtimeMs: number; size: number; ids: Set<string> }>();

export function readModPakChunkIdsSync(sourcePath: string): Set<string> {
  const merged = new Set<string>();
  if (!sourcePath || !fs.existsSync(sourcePath)) return merged;

  const utocFiles = getAllFilesRecursive(sourcePath, 6).filter(
    (f) => path.extname(f).toLowerCase() === '.utoc'
  );

  for (const file of utocFiles) {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(file);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size < 144 || stat.size > 64 * 1024 * 1024) continue;

    const cached = utocChunkCache.get(file);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      for (const id of cached.ids) merged.add(id);
      continue;
    }

    const ids = new Set<string>();
    try {
      const buf = fs.readFileSync(file);
      if (buf.subarray(0, 16).equals(UTOC_TOC_MAGIC)) {
        const hdrSize = buf.readUInt32LE(0x14);
        const entryCount = buf.readUInt32LE(0x18);
        if (hdrSize >= 144 && hdrSize + entryCount * 12 <= buf.length) {
          for (let i = 0; i < entryCount; i++) {
            const off = hdrSize + i * 12;
            const chunkType = buf[off + 11];
            if (chunkType === 6) continue; // skip DirectoryIndex chunk
            const id = buf.readBigUInt64LE(off);
            if (id !== 0n) {
              ids.add(id.toString(16));
            }
          }
        }
      }
      utocChunkCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, ids });
      for (const id of ids) merged.add(id);
    } catch {
      // ignore unreadable .utoc
    }
  }

  return merged;
}

export function doModsOverlapOnCharacter(a: ModItem, b: ModItem): boolean {
  if (a.allowStack || b.allowStack) return false;
  if (a.format === 'ue5-pak' && b.format === 'ue5-pak') {
    const idsA = readModPakChunkIdsSync(a.sourcePath);
    const idsB = readModPakChunkIdsSync(b.sourcePath);
    if (idsA.size > 0 && idsB.size > 0) {
      for (const id of idsA) {
        if (idsB.has(id)) return true;
      }
      return false;
    }
  }
  return true;
}

export function computeClashes(mods: ModItem[]): ModClash[] {
  const enabledMods = mods.filter((m) => m.enabled && !m.suspendedByMode);
  const clashes: ModClash[] = [];

  const hashMap = new Map<string, ModItem[]>();
  for (const mod of enabledMods) {
    for (const hash of mod.shaderHashes || []) {
      const normalized = hash.toLowerCase();
      const list = hashMap.get(normalized) || [];
      list.push(mod);
      hashMap.set(normalized, list);
    }
  }
  for (const [hash, list] of hashMap.entries()) {
    if (list.length > 1) {
      clashes.push({
        modIds: list.map((m) => m.id),
        reason: 'shader-hash',
        detail: `Shared XXMI shader hash ${hash} across ${list.map((m) => m.name).join(' & ')}`,
      });
    }
  }

  const charMap = new Map<string, ModItem[]>();
  for (const mod of enabledMods) {
    if (mod.category === 'characters' && mod.characterId && mod.characterId !== 'unassigned') {
      const list = charMap.get(mod.characterId) || [];
      list.push(mod);
      charMap.set(mod.characterId, list);
    }
  }
  for (const [charId, list] of charMap.entries()) {
    if (list.length <= 1) continue;
    const conflictingSet = new Set<ModItem>();
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (doModsOverlapOnCharacter(list[i], list[j])) {
          conflictingSet.add(list[i]);
          conflictingSet.add(list[j]);
        }
      }
    }
    const conflicting = Array.from(conflictingSet);
    if (conflicting.length > 1) {
      const idsKey = conflicting
        .map((m) => m.id)
        .sort()
        .join(',');
      const alreadyHashClash = clashes.some(
        (c) => c.reason === 'shader-hash' && [...c.modIds].sort().join(',') === idsKey
      );
      if (!alreadyHashClash) {
        clashes.push({
          modIds: conflicting.map((m) => m.id),
          reason: 'same-character',
          detail: `Multiple overlapping mods assigned to "${charId}" (${conflicting.map((m) => m.name).join(' & ')})`,
        });
      }
    }
  }

  const fileMap = new Map<string, ModItem[]>();
  for (const mod of enabledMods) {
    if (mod.format === 'ue5-pak' || mod.format === 'win64-asi') {
      const files = getAllFilesRecursive(mod.sourcePath, 6).filter((f) =>
        /\.(pak|utoc|ucas|sig|asi|dll)$/i.test(f)
      );
      for (const file of files) {
        const base = path.basename(file).toLowerCase();
        const list = fileMap.get(base) || [];
        if (!list.some((m) => m.id === mod.id)) {
          list.push(mod);
          fileMap.set(base, list);
        }
      }
    }
  }
  for (const [fileName, list] of fileMap.entries()) {
    if (list.length > 1) {
      clashes.push({
        modIds: list.map((m) => m.id),
        reason: 'file-collision',
        detail: `Duplicate deployed file "${fileName}" across ${list.map((m) => m.name).join(' & ')}`,
      });
    }
  }

  return clashes;
}

function buildSnapshot(config?: SilveriumConfig): LibrarySnapshot {
  const cfg = config || loadConfig();
  const db = loadLibraryDb(cfg);
  return {
    mods: db.mods,
    presets: db.presets,
    clashes: computeClashes(db.mods),
  };
}

function syncToggleShortcutsSafe(mods: ModItem[]): void {
  syncCustomModToggleShortcuts(mods, (originalKey) => {
    void pulseGameKey(originalKey);
  });
}

function notifyLibraryUpdated(snapshot: LibrarySnapshot): void {
  syncToggleShortcutsSafe(snapshot.mods);
  if (onLibraryChangedCallback) {
    onLibraryChangedCallback(snapshot);
  }
}

export function setLibraryChangeListener(cb: (snapshot: LibrarySnapshot) => void): void {
  onLibraryChangedCallback = cb;
}

export function startLibraryWatcher(): void {
  stopLibraryWatcher();
  const cfg = loadConfig();
  ensureDirSync(cfg.managedLibraryPath);

  let debounceTimer: NodeJS.Timeout | null = null;
  libraryWatcher = chokidar.watch(cfg.managedLibraryPath, {
    depth: 1,
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 400, pollInterval: 100 },
  });

  const triggerScan = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      const snap = scanDisk();
      notifyLibraryUpdated(snap);
    }, 500);
  };

  libraryWatcher.on('addDir', triggerScan);
  libraryWatcher.on('unlinkDir', triggerScan);
}

export function stopLibraryWatcher(): void {
  if (libraryWatcher) {
    void libraryWatcher.close();
    libraryWatcher = null;
  }
}

export function getLibrary(): LibrarySnapshot {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  if (db.mods.length === 0 && !didInitialEmptyScan) {
    didInitialEmptyScan = true;
    return scanDisk();
  }
  let migrated = false;
  for (const mod of db.mods) {
    if (mod.pakToggles === undefined) {
      mod.pakToggles = scanModPakToggles(mod.sourcePath);
      if (!mod.version) {
        const v = inferModVersionFromDir(mod.sourcePath, mod.folderName);
        if (v) mod.version = v;
      }
      migrated = true;
    }
  }
  if (migrated) {
    saveLibraryDb(db);
  }
  return buildSnapshot(cfg);
}

export function scanDisk(): LibrarySnapshot {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const roster = getFullRoster(cfg.customCharacters);
  ensureDirSync(cfg.managedLibraryPath);

  const existingBySource = new Map<string, ModItem>();
  const existingByFolder = new Map<string, ModItem>();
  for (const mod of db.mods) {
    existingBySource.set(path.resolve(mod.sourcePath).toLowerCase(), mod);
    existingByFolder.set(mod.folderName.toLowerCase(), mod);
  }

  const diskDirs = fs
    .readdirSync(cfg.managedLibraryPath, { withFileTypes: true })
    .filter((d) => d.isDirectory());

  const nextMods: ModItem[] = [];
  const seenSources = new Set<string>();
  const seenFolders = new Set<string>();

  for (const dir of diskDirs) {
    const folderName = dir.name;
    const key = folderName.toLowerCase();
    const sourcePath = path.join(cfg.managedLibraryPath, folderName);
    const resolvedSource = path.resolve(sourcePath).toLowerCase();
    seenFolders.add(key);
    seenSources.add(resolvedSource);

    const existing = existingBySource.get(resolvedSource) || existingByFolder.get(key);
    const modId = existing?.id || `mod-${crypto.randomBytes(6).toString('hex')}`;
    const format = detectModFormat(sourcePath);
    const { shaderHashes, iniKeybinds } = parseModIniFiles(modId, sourcePath);
    const sizeBytes = calculateDirSize(sourcePath);
    const backupDir = path.join(getBackupsDir(), modId);
    const hasBackup = fs.existsSync(backupDir);

    const pakToggles = scanModPakToggles(sourcePath, existing?.pakToggles);
    const inferredVersion = existing?.version || inferModVersionFromDir(sourcePath, folderName);
    const asiLayout =
      format === 'win64-asi'
        ? inspectWin64AsiLayout(sourcePath, existing?.selectedAsiVariant)
        : null;
    const sidecar = readModGbSidecar(sourcePath);

    if (existing) {
      nextMods.push({
        ...existing,
        sourcePath,
        format: format !== 'unknown' ? format : existing.format,
        sizeBytes,
        shaderHashes,
        iniKeybinds,
        pakToggles,
        ...(asiLayout && asiLayout.variants.length > 1
          ? {
              asiVariants: asiLayout.variants,
              selectedAsiVariant: asiLayout.selectedVariant,
            }
          : {}),
        ...(inferredVersion ? { version: inferredVersion } : {}),
        ...(sidecar && !existing.gbModId
          ? {
              gbModId: sidecar.gbModId,
              gbFileId: sidecar.gbFileId,
              gbFileName: sidecar.gbFileName,
              gbFileDateAdded: sidecar.gbFileDateAdded,
              gbVersion: sidecar.gbVersion || sidecar.version,
              gbProfileUrl: sidecar.profileUrl,
              author: existing.author || sidecar.authorName,
            }
          : {}),
        hasBackup,
        thumbnailUrl: existing.thumbnailUrl || findLocalPreviewImage(sourcePath),
        updatedAt: new Date().toISOString(),
      });
    } else {
      const internalAssets = getInternalAssetBasenames(sourcePath);
      const guess = sidecar?.subCategoryName
        ? detectCharacterForText(sidecar.subCategoryName, roster)
        : detectCharacterForText(`${folderName} ${internalAssets}`, roster);
      const fallbackGuess =
        guess.characterId !== 'unassigned'
          ? guess
          : detectCharacterForText(`${folderName} ${internalAssets}`, roster);
      const now = new Date().toISOString();
      nextMods.push({
        id: modId,
        name: folderName.replace(/[_-]+/g, ' ').trim(),
        folderName,
        sourcePath,
        characterId: fallbackGuess.characterId,
        category: fallbackGuess.category,
        format,
        enabled: false,
        suspendedByMode: false,
        favorite: false,
        locked: false,
        sizeBytes,
        tags: [
          format === 'xxmi'
            ? 'XXMI'
            : format === 'ue5-pak'
              ? 'UE5 PAK'
              : format === 'win64-asi'
                ? 'Win64 ASI/DLL'
                : 'Mod',
          ...(sidecar?.gbModId ? ['GameBanana'] : []),
        ],
        ...(asiLayout && asiLayout.variants.length > 1
          ? {
              asiVariants: asiLayout.variants,
              selectedAsiVariant: asiLayout.selectedVariant,
            }
          : {}),
        ...(sidecar?.authorName ? { author: sidecar.authorName } : {}),
        ...(sidecar?.gbModId
          ? {
              gbModId: sidecar.gbModId,
              gbFileId: sidecar.gbFileId,
              gbFileName: sidecar.gbFileName,
              gbFileDateAdded: sidecar.gbFileDateAdded,
              gbVersion: sidecar.gbVersion || sidecar.version,
              gbProfileUrl: sidecar.profileUrl,
            }
          : {}),
        ...(inferredVersion ? { version: inferredVersion } : {}),
        thumbnailUrl: findLocalPreviewImage(sourcePath) || sidecar?.thumbnailUrl,
        shaderHashes,
        iniKeybinds,
        pakToggles,
        hasBackup,
        installedAt: now,
        updatedAt: now,
      });
    }
  }

  if (cfg.xxmiModsPath && fs.existsSync(cfg.xxmiModsPath)) {
    const walkXxmi = (
      currentDir: string,
      depth: number,
      inheritedMeta?: { characterId?: string; category?: ModCategoryTab }
    ) => {
      if (depth > 3) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(currentDir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const entry of entries) {
        const fullPath = path.join(currentDir, entry.name);
        let stat: fs.Stats;
        try {
          stat = fs.lstatSync(fullPath);
        } catch {
          continue;
        }
        if (!stat.isDirectory() && !stat.isSymbolicLink()) continue;

        if (stat.isSymbolicLink()) {
          try {
            const realTarget = fs.realpathSync(fullPath);
            if (seenSources.has(path.resolve(realTarget).toLowerCase())) {
              continue;
            }
          } catch {
            continue;
          }
        }

        if (depth === 0 && CATEGORY_FOLDER_NAMES.has(entry.name)) {
          const catMeta: { characterId?: string; category?: ModCategoryTab } =
            entry.name === 'Playable Characters'
              ? { category: 'characters' }
              : entry.name === 'NPCs'
                ? { category: 'npcs' }
                : entry.name === 'Weapons & Relics'
                  ? { category: 'weapons' }
                  : entry.name === 'UI & System'
                    ? { category: 'system' }
                    : { characterId: 'unassigned', category: 'system' };
          walkXxmi(fullPath, depth + 1, catMeta);
          continue;
        }

        const catJsonPath = path.join(fullPath, 'category.json');
        if (fs.existsSync(catJsonPath)) {
          let nextMeta = inheritedMeta;
          try {
            const parsed = JSON.parse(fs.readFileSync(catJsonPath, 'utf-8')) as {
              character_id?: string;
              category?: ModCategoryTab;
            };
            nextMeta = {
              characterId: parsed.character_id || inheritedMeta?.characterId,
              category: parsed.category || inheritedMeta?.category,
            };
          } catch {
            // ignore
          }
          walkXxmi(fullPath, depth + 1, nextMeta);
          continue;
        }

        const format = detectModFormat(fullPath);
        if (format === 'unknown') continue;

        const resolvedFull = path.resolve(fullPath).toLowerCase();
        if (seenSources.has(resolvedFull)) continue;
        seenSources.add(resolvedFull);

        const { cleanName, isDisabled } = stripDisabledPrefix(entry.name);
        const existing = existingBySource.get(resolvedFull);
        const modId = existing?.id || `mod-${crypto.randomBytes(6).toString('hex')}`;
        const { shaderHashes, iniKeybinds } = parseModIniFiles(modId, fullPath);
        const sizeBytes = calculateDirSize(fullPath);
        const backupDir = path.join(getBackupsDir(), modId);
        const hasBackup = fs.existsSync(backupDir);

        if (existing) {
          nextMods.push({
            ...existing,
            folderName: cleanName,
            sourcePath: fullPath,
            deployedPath: fullPath,
            enabled: !isDisabled,
            format,
            sizeBytes,
            shaderHashes,
            iniKeybinds,
            hasBackup,
            thumbnailUrl: existing.thumbnailUrl || findLocalPreviewImage(fullPath),
            updatedAt: new Date().toISOString(),
          });
        } else {
          const internalAssets = getInternalAssetBasenames(fullPath);
          const guess = inheritedMeta?.characterId
            ? {
                characterId: inheritedMeta.characterId,
                category: inheritedMeta.category || ('characters' as ModCategoryTab),
              }
            : detectCharacterForText(
                `${cleanName} ${path.basename(currentDir)} ${internalAssets}`,
                roster
              );
          const now = new Date().toISOString();
          nextMods.push({
            id: modId,
            name: cleanName.replace(/[_-]+/g, ' ').trim(),
            folderName: cleanName,
            sourcePath: fullPath,
            deployedPath: fullPath,
            characterId: guess.characterId,
            category: guess.category,
            format,
            enabled: !isDisabled,
            suspendedByMode: false,
            favorite: false,
            locked: false,
            sizeBytes,
            tags: ['XXMI', 'Direct'],
            thumbnailUrl: findLocalPreviewImage(fullPath),
            shaderHashes,
            iniKeybinds,
            hasBackup,
            installedAt: now,
            updatedAt: now,
          });
        }
      }
    };

    walkXxmi(cfg.xxmiModsPath, 0);
  }

  for (const mod of db.mods) {
    const resolved = path.resolve(mod.sourcePath).toLowerCase();
    if (
      !seenSources.has(resolved) &&
      !seenFolders.has(mod.folderName.toLowerCase()) &&
      fs.existsSync(mod.sourcePath)
    ) {
      nextMods.push(mod);
    }
  }

  db.mods = nextMods;
  saveLibraryDb(db);
  return {
    mods: db.mods,
    presets: db.presets,
    clashes: computeClashes(db.mods),
  };
}

export function generateCharacterFolders(): { created: number; basePath: string } {
  const cfg = loadConfig();
  const basePath = cfg.xxmiModsPath || cfg.managedLibraryPath;
  ensureDirSync(basePath);
  const roster = getFullRoster(cfg.customCharacters);
  let created = 0;

  for (const catDir of CATEGORY_FOLDER_NAMES) {
    const p = path.join(basePath, catDir);
    if (!fs.existsSync(p)) {
      try {
        fs.mkdirSync(p, { recursive: true });
        created += 1;
      } catch {
        // ignore
      }
    }
  }

  const isEmptyCategoryFolder = (dirPath: string): boolean => {
    try {
      const entries = fs.readdirSync(dirPath);
      return entries.every((name) => name.toLowerCase() === 'category.json');
    } catch {
      return false;
    }
  };

  const rosterIds = new Set(roster.map((c) => c.id));
  const legacyByCharId = new Map<string, string[]>();
  for (const catDir of CATEGORY_FOLDER_NAMES) {
    if (catDir === 'Unassigned') continue;
    const catPath = path.join(basePath, catDir);
    if (!fs.existsSync(catPath)) continue;
    let subEntries: fs.Dirent[];
    try {
      subEntries = fs.readdirSync(catPath, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const sub of subEntries) {
      if (!sub.isDirectory()) continue;
      const subFull = path.join(catPath, sub.name);
      const catJsonPath = path.join(subFull, 'category.json');
      if (!fs.existsSync(catJsonPath)) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(catJsonPath, 'utf-8')) as {
          character_id?: string;
        };
        if (parsed.character_id) {
          if (!rosterIds.has(parsed.character_id) && isEmptyCategoryFolder(subFull)) {
            fs.rmSync(subFull, { recursive: true, force: true });
          } else {
            const list = legacyByCharId.get(parsed.character_id) || [];
            list.push(subFull);
            legacyByCharId.set(parsed.character_id, list);
          }
        }
      } catch {
        // ignore
      }
    }
  }

  for (const char of roster) {
    let targetDir: string;
    if (char.id === 'unassigned') {
      targetDir = path.join(basePath, 'Unassigned');
    } else if (char.category === 'system') {
      targetDir = path.join(basePath, 'UI & System', sanitizeDisplayFolderName(char.name));
    } else {
      const catDir = getCategoryFolderName(char.category, char.id);
      targetDir = path.join(basePath, catDir, sanitizeDisplayFolderName(char.name));
    }

    try {
      const existingForChar = legacyByCharId.get(char.id) || [];
      for (const legacyDir of existingForChar) {
        if (path.resolve(legacyDir).toLowerCase() === path.resolve(targetDir).toLowerCase()) {
          continue;
        }
        if (isEmptyCategoryFolder(legacyDir)) {
          if (!fs.existsSync(targetDir)) {
            ensureDirSync(path.dirname(targetDir));
            fs.renameSync(legacyDir, targetDir);
          } else {
            fs.rmSync(legacyDir, { recursive: true, force: true });
          }
        }
      }

      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
        created += 1;
      }
      const catJsonPath = path.join(targetDir, 'category.json');
      if (!fs.existsSync(catJsonPath)) {
        fs.writeFileSync(
          catJsonPath,
          JSON.stringify({ character_id: char.id, category: char.category }, null, 2),
          'utf-8'
        );
      }
    } catch {
      // ignore
    }
  }
  return { created, basePath };
}

function detectArchiveKind(archivePath: string): 'rar' | 'zip' | '7z' | 'other' {
  try {
    const fd = fs.openSync(archivePath, 'r');
    const head = Buffer.alloc(8);
    const bytesRead = fs.readSync(fd, head, 0, 8, 0);
    fs.closeSync(fd);
    if (bytesRead >= 6) {
      // RAR4 / RAR5 signature: "Rar!\x1a\x07"
      if (
        head[0] === 0x52 &&
        head[1] === 0x61 &&
        head[2] === 0x72 &&
        head[3] === 0x21 &&
        head[4] === 0x1a &&
        head[5] === 0x07
      ) {
        return 'rar';
      }
      // 7z signature: "7z\xbc\xaf\x27\x1c"
      if (
        head[0] === 0x37 &&
        head[1] === 0x7a &&
        head[2] === 0xbc &&
        head[3] === 0xaf &&
        head[4] === 0x27 &&
        head[5] === 0x1c
      ) {
        return '7z';
      }
    }
    if (bytesRead >= 4) {
      // ZIP local header (PK\x03\x04) or empty archive (PK\x05\x06)
      if (
        head[0] === 0x50 &&
        head[1] === 0x4b &&
        ((head[2] === 0x03 && head[3] === 0x04) || (head[2] === 0x05 && head[3] === 0x06))
      ) {
        return 'zip';
      }
    }
  } catch {
    // fall back to extension
  }
  const ext = path.extname(archivePath).toLowerCase();
  if (ext === '.rar') return 'rar';
  if (ext === '.zip') return 'zip';
  if (ext === '.7z') return '7z';
  return 'other';
}

let cachedUnrarWasm: ArrayBuffer | null | undefined;
function loadUnrarWasmBinary(): ArrayBuffer | undefined {
  if (cachedUnrarWasm !== undefined) {
    return cachedUnrarWasm ?? undefined;
  }
  try {
    const pkgEntry = require.resolve('node-unrar-js');
    const candidates = [
      path.join(path.dirname(pkgEntry), 'js', 'unrar.wasm').replace('app.asar', 'app.asar.unpacked'),
      path.join(path.dirname(pkgEntry), 'js', 'unrar.wasm'),
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) {
        const b = fs.readFileSync(p);
        cachedUnrarWasm = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
        return cachedUnrarWasm;
      }
    }
  } catch {
    // let node-unrar-js resolve default wasm path
  }
  cachedUnrarWasm = null;
  return undefined;
}

async function extractRarInProcess(archivePath: string, destDir: string): Promise<void> {
  const raw = await fs.promises.readFile(archivePath);
  const data = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  const wasmBinary = loadUnrarWasmBinary();
  const extractor = await createExtractorFromData({
    data,
    ...(wasmBinary ? { wasmBinary } : {}),
  });
  const extracted = extractor.extract();
  const resolvedRoot = path.resolve(destDir);
  let count = 0;

  for (const file of extracted.files) {
    const rel = String(file.fileHeader.name || '').replace(/^[\\/]+/, '');
    if (!rel) continue;
    const targetPath = path.resolve(resolvedRoot, rel);
    if (
      targetPath !== resolvedRoot &&
      !targetPath.startsWith(resolvedRoot + path.sep)
    ) {
      continue;
    }
    if (file.fileHeader.flags.directory) {
      await fs.promises.mkdir(targetPath, { recursive: true });
      count += 1;
    } else if (file.extraction) {
      await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
      await fs.promises.writeFile(targetPath, file.extraction);
      count += 1;
    }
  }

  if (count === 0) {
    throw new Error('RAR archive contained no extractable files.');
  }
}

async function extractArchive(archivePath: string, destDir: string): Promise<void> {
  ensureDirSync(destDir);
  const kind = detectArchiveKind(archivePath);
  const cfg = loadConfig();
  const bundled7z = getBundled7zPath(cfg.launcherPath);
  const resolvedPath7za = path7za.replace('app.asar', 'app.asar.unpacked');
  const systemTar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');

  const errors: string[] = [];

  if (kind === 'rar') {
    // 1. In-process UnRAR WASM (supports RAR4 & RAR5, no external tools or CJK path issues)
    try {
      await extractRarInProcess(archivePath, destDir);
      return;
    } catch (err) {
      errors.push(`UnRAR: ${err instanceof Error ? err.message : String(err)}`);
    }

    // 2. Full 7z binary (with RAR codec; never use 7za which lacks RAR support)
    if (bundled7z && fs.existsSync(bundled7z)) {
      ensureExecutableBit(bundled7z);
      try {
        await execFileAsync(bundled7z, ['x', archivePath, `-o${destDir}`, '-y'], {
          windowsHide: true,
          timeout: 120000,
        });
        return;
      } catch (err) {
        errors.push(`7z: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // 3. System bsdtar fallback
    if (IS_WINDOWS && fs.existsSync(systemTar)) {
      try {
        await execFileAsync(systemTar, ['-xf', archivePath, '-C', destDir], {
          windowsHide: true,
          timeout: 120000,
        });
        return;
      } catch (err) {
        errors.push(`tar: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (!IS_WINDOWS) {
      await extractArchiveLinux(
        archivePath,
        destDir,
        [resolvedPath7za, path7za, bundled7z].filter((p): p is string => Boolean(p))
      );
      return;
    }

    throw new Error(
      `Failed to extract RAR archive "${path.basename(archivePath)}": ${errors.join(' | ')}`
    );
  }

  if (!IS_WINDOWS) {
    await extractArchiveLinux(
      archivePath,
      destDir,
      [resolvedPath7za, path7za, bundled7z].filter((p): p is string => Boolean(p))
    );
    return;
  }

  const candidates = [resolvedPath7za, path7za, bundled7z].filter((p): p is string =>
    Boolean(p && fs.existsSync(p))
  );

  for (const bin of candidates) {
    try {
      await execFileAsync(bin, ['x', archivePath, `-o${destDir}`, '-y'], {
        windowsHide: true,
        timeout: 120000,
      });
      return;
    } catch (err) {
      errors.push(`${path.basename(bin)}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (kind === 'zip') {
    try {
      const srcEsc = archivePath.replace(/'/g, "''");
      const dstEsc = destDir.replace(/'/g, "''");
      const encoded = Buffer.from(
        `Expand-Archive -LiteralPath '${srcEsc}' -DestinationPath '${dstEsc}' -Force`,
        'utf16le'
      ).toString('base64');
      await execFileAsync('powershell.exe', ['-NoProfile', '-EncodedCommand', encoded], {
        windowsHide: true,
        timeout: 120000,
      });
      return;
    } catch (err) {
      errors.push(`Expand-Archive: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (fs.existsSync(systemTar)) {
    try {
      await execFileAsync(systemTar, ['-xf', archivePath, '-C', destDir], {
        windowsHide: true,
        timeout: 120000,
      });
      return;
    } catch (err) {
      errors.push(`tar: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  throw new Error(
    `Failed to extract archive "${path.basename(archivePath)}": ${errors.join(' | ')}`
  );
}

function unwrapSingleNestedFolder(dirPath: string): string {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  if (entries.length === 1 && entries[0].isDirectory()) {
    const folder = path.join(dirPath, entries[0].name);
    return keepLuaFolder(folder) ? dirPath : folder;
  }
  return dirPath;
}

function copyDirectorySync(src: string, dest: string): void {
  ensureDirSync(dest);
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirectorySync(s, d);
    } else if (entry.isFile()) {
      fs.copyFileSync(s, d);
    }
  }
}

function moveOrCopyDirectorySync(src: string, dest: string): void {
  ensureDirSync(path.dirname(dest));
  if (!fs.existsSync(dest)) {
    try {
      fs.renameSync(src, dest);
      return;
    } catch {
      // Cross-device (EXDEV) or locked handle fallback below
    }
  }
  ensureDirSync(dest);
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    try {
      if (!fs.existsSync(d)) {
        fs.renameSync(s, d);
        continue;
      }
    } catch {
      // fallback to copy
    }
    if (entry.isDirectory()) {
      copyDirectorySync(s, d);
    } else if (entry.isFile()) {
      fs.copyFileSync(s, d);
    }
  }
}

export async function sweepOrphanedPakFolders(cfgInput?: SilveriumConfig): Promise<void> {
  const cfg = cfgInput || loadConfig();
  if (!cfg.ue5PakModsPath || !fs.existsSync(cfg.ue5PakModsPath)) return;
  if (getCachedGameStatus().running) return;

  const db = loadLibraryDb(cfg);
  const activeMode = cfg.moddingMode || 'hybrid';
  const expectedActiveFolders = new Set(
    db.mods
      .filter(
        (m) => m.format === 'ue5-pak' && m.enabled && isModAllowedInMode(m.format, activeMode)
      )
      .map((m) => m.folderName.toLowerCase())
  );

  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(cfg.ue5PakModsPath, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!expectedActiveFolders.has(entry.name.toLowerCase())) {
      await removePathWithElevation(path.join(cfg.ue5PakModsPath, entry.name));
    }
  }
}

async function deployModFiles(
  mod: ModItem,
  enabled: boolean,
  cfg: SilveriumConfig,
  options?: { silentLiveToast?: boolean; skipLiveRefresh?: boolean }
): Promise<string | undefined> {
  const roster = getFullRoster(cfg.customCharacters);

  if (mod.format === 'xxmi' || mod.format === 'unknown') {
    const targetParent = getTargetXxmiParentDir(mod, cfg, roster);
    ensureDirSync(targetParent);

    const activeDest = path.join(targetParent, mod.folderName);
    const disabledDest = path.join(targetParent, `DISABLED ${mod.folderName}`);
    const legacyDisabledDest = path.join(targetParent, `DISABLED_${mod.folderName}`);

    if (isPathInsideDir(mod.sourcePath, cfg.xxmiModsPath)) {
      const targetPath = enabled ? activeDest : disabledDest;
      if (path.resolve(mod.sourcePath).toLowerCase() !== path.resolve(targetPath).toLowerCase()) {
        try {
          if (fs.existsSync(mod.sourcePath) && !fs.existsSync(targetPath)) {
            fs.renameSync(mod.sourcePath, targetPath);
            mod.sourcePath = targetPath;
          }
        } catch {
          // ignore if locked
        }
      }
      return mod.sourcePath;
    }

    const safeRemoveLinkOrDir = (target: string | undefined) => {
      if (!target) return;
      const stat = fs.lstatSync(target, { throwIfNoEntry: false });
      if (!stat) return;
      if (path.resolve(target).toLowerCase() === path.resolve(mod.sourcePath).toLowerCase()) {
        return;
      }
      try {
        if (stat.isSymbolicLink()) {
          fs.unlinkSync(target);
        } else {
          fs.rmSync(target, { recursive: true, force: true });
        }
      } catch {
        // ignore
      }
    };

    if (
      mod.deployedPath &&
      path.resolve(mod.deployedPath).toLowerCase() !== path.resolve(activeDest).toLowerCase() &&
      path.resolve(mod.deployedPath).toLowerCase() !== path.resolve(disabledDest).toLowerCase()
    ) {
      safeRemoveLinkOrDir(mod.deployedPath);
    }

    const symlinkType = IS_WINDOWS ? 'junction' : 'dir';
    if (enabled) {
      safeRemoveLinkOrDir(disabledDest);
      safeRemoveLinkOrDir(legacyDisabledDest);
      safeRemoveLinkOrDir(activeDest);
      try {
        fs.symlinkSync(mod.sourcePath, activeDest, symlinkType);
        return activeDest;
      } catch {
        copyDirectorySync(mod.sourcePath, activeDest);
        return activeDest;
      }
    } else {
      safeRemoveLinkOrDir(activeDest);
      safeRemoveLinkOrDir(legacyDisabledDest);
      if (cfg.deployMethod === 'disabled-prefix') {
        safeRemoveLinkOrDir(disabledDest);
        try {
          fs.symlinkSync(mod.sourcePath, disabledDest, symlinkType);
          return disabledDest;
        } catch {
          return undefined;
        }
      }
      safeRemoveLinkOrDir(disabledDest);
      return undefined;
    }
  }

  if (mod.format === 'ue5-pak') {
    const shippingExe = cfg.win64PluginsPath
      ? path.join(cfg.win64PluginsPath, 'SilverPalaceClient-Win64-Shipping.exe')
      : '';
    if (!shippingExe || !fs.existsSync(shippingExe)) {
      return undefined;
    }

    const modPakDir = path.join(cfg.ue5PakModsPath, mod.folderName);
    const gameRunning = getCachedGameStatus().running || Boolean((await getStudioPipeStatus())?.ok);

    if (enabled) {
      if (!gameRunning && fs.existsSync(modPakDir)) {
        await removePathWithElevation(modPakDir);
      }

      const pakFiles = getAllFilesRecursive(mod.sourcePath, 6).filter((f) =>
        /\.(pak|utoc|ucas|sig)$/i.test(f)
      );
      const byStem = new Map<string, string[]>();
      for (const file of pakFiles) {
        const ext = path.extname(file);
        // Archives extracted on Linux can contain literal Windows separators.
        // Wine treats them as directories, so flatten both styles of path.
        const stem = path.win32.basename(file, ext);
        const list = byStem.get(stem) || [];
        list.push(file);
        byStem.set(stem, list);
      }

      const deployed: string[] = [];
      for (const [stem, groupFiles] of byStem.entries()) {
        const hasIoStoreCompanion = groupFiles.some((f) => /\.(utoc|ucas)$/i.test(f));
        const keepOriginal =
          hasIoStoreCompanion || /_p$/i.test(stem) || /^pakchunk\d+/i.test(stem);
        const targetStem = keepOriginal ? stem : `${stem}_P`;
        for (const file of groupFiles) {
          const ext = path.extname(file).toLowerCase();
          const dest = path.join(modPakDir, `${targetStem}${ext}`);
          if (gameRunning && fs.existsSync(dest)) {
            let sameSize = false;
            try {
              sameSize = fs.statSync(dest).size === fs.statSync(file).size;
            } catch {
              sameSize = false;
            }
            if (sameSize) {
              deployed.push(dest);
              continue;
            }
          }
          const res = await copyFileWithElevation(file, dest);
          if (res.ok) deployed.push(dest);
        }
      }
      mod.deployedFiles = deployed;

      if (gameRunning && deployed.length > 0) {
        const mountRes = await hotMountPakFiles(deployed, {
          refresh: !options?.skipLiveRefresh,
          win64Dir: cfg.win64PluginsPath,
        });
        const pakOnly = deployed.filter((f) => path.extname(f).toLowerCase() === '.pak');
        if (pakOnly.length > 0 && !options?.silentLiveToast) {
          onLiveSwapCallback?.({
            modName: mod.name,
            enabled: true,
            paks: pakOnly,
            ok: mountRes.mounted === pakOnly.length && !mountRes.error,
            refreshedInPlace: mountRes.refreshedInPlace,
            reloadedPackages: mountRes.reloadedPackages,
            swappedComponents: mountRes.swappedComponents,
            error: mountRes.error,
          });
        }
      }

      return modPakDir;
    } else {
      if (gameRunning) {
        const pakSet = new Map<string, string>();
        for (const f of mod.deployedFiles ?? []) {
          if (path.extname(f).toLowerCase() === '.pak') {
            pakSet.set(f.toLowerCase(), f);
          }
        }
        if (fs.existsSync(modPakDir)) {
          for (const f of getAllFilesRecursive(modPakDir, 6)) {
            if (path.extname(f).toLowerCase() === '.pak') {
              pakSet.set(f.toLowerCase(), f);
            }
          }
        }
        const pakPaths = Array.from(pakSet.values());
        if (pakPaths.length > 0) {
          const unmountRes = await unmountPakFiles(pakPaths, {
            refresh: !options?.skipLiveRefresh,
            win64Dir: cfg.win64PluginsPath,
          });
          if (!options?.silentLiveToast) {
            onLiveSwapCallback?.({
              modName: mod.name,
              enabled: false,
              paks: pakPaths,
              ok: unmountRes.unmounted > 0 && !unmountRes.error,
              refreshedInPlace: unmountRes.refreshedInPlace,
              reloadedPackages: unmountRes.reloadedPackages,
              swappedComponents: unmountRes.swappedComponents,
              error: unmountRes.error,
            });
          }
        }

        // Keep staged files intact while the game runs for instant re-enable and zero partial-delete races.
        // sweepOrphanedPakFolders() removes disabled mod folders cleanly after game exit.
        mod.deployedFiles = [];
        return undefined;
      }

      if (mod.deployedFiles && mod.deployedFiles.length > 0) {
        for (const dest of mod.deployedFiles) {
          await removePathWithElevation(dest);
        }
      }
      await removePathWithElevation(modPakDir);
      mod.deployedFiles = [];
      return undefined;
    }
  }

  if (mod.format === 'win64-asi') {
    const win64OrigBackupRoot = path.join(getBackupsDir(), 'win64-orig', mod.id);
    const nestedWin64 = path.join(mod.sourcePath, 'Binaries', 'Win64');
    const luaBaseRoot = fs.existsSync(nestedWin64) ? nestedWin64 : mod.sourcePath;
    const luaCandidates = getAllFilesRecursive(luaBaseRoot, 6);
    const lua = luaLayout(luaCandidates);
    if (lua) {
      mod.deployedFiles = await deployLuaMod(lua, enabled, {
        win64: cfg.win64PluginsPath,
        backup: win64OrigBackupRoot,
        previous: mod.deployedFiles ?? [],
        protectedFile: isProtectedWin64File,
        copy: copyFileWithElevation,
        remove: removePathWithElevation,
      });
      if (enabled && IS_LINUX && fs.existsSync(path.join(cfg.win64PluginsPath, 'dwmapi.dll'))) {
        const prefix =
          cfg.linuxRunner?.winePrefix ||
          inferWinePrefixFromPath(cfg.win64PluginsPath) ||
          inferWinePrefixFromPath(cfg.launcherPath);
        await applyWinePrefixDllOverrides(prefix, ['dwmapi'], cfg.linuxRunner?.protonOrWineBinary);
      }
      // Remove only a legacy XXMI junction that still points at this exact mod.
      const old = mod.deployedPath;
      if (
        old &&
        isPathInsideDir(old, cfg.xxmiModsPath) &&
        fs.lstatSync(old, { throwIfNoEntry: false })?.isSymbolicLink() &&
        fs.realpathSync(old) === fs.realpathSync(mod.sourcePath)
      ) {
        fs.unlinkSync(old);
      }
      return enabled ? cfg.win64PluginsPath : undefined;
    }

    const layout = inspectWin64AsiLayout(mod.sourcePath, mod.selectedAsiVariant);
    if (layout.variants.length > 1) {
      mod.asiVariants = layout.variants;
      mod.selectedAsiVariant = layout.selectedVariant;
    }
    const deployRoot = layout.deployRoot;
    const pluginsDir = path.join(cfg.win64PluginsPath, 'plugins');

    const isDocFile = (name: string) =>
      /^(readme|license|changelog|credits)/i.test(name) || /\.(md|txt|pdf|url|html)$/i.test(name);

    const isDeployableWin64File = (relPath: string): boolean => {
      const base = path.basename(relPath);
      const lowBase = base.toLowerCase();
      if (isDocFile(base)) return false;
      if (isProtectedWin64File(base)) return false;
      if (/^\.silverium/i.test(base)) return false;
      if (/^\.(ds_store|gitkeep)$/i.test(base)) return false;
      // When a mod ships .asi plugin(s), skip any bundled proxy loader DLL (e.g. winmm.dll)
      // because Silverium's verified Ultimate ASI Loader (winmm.dll) loads all .asi plugins cleanly.
      if (layout.hasAsi && BUNDLED_PROXY_LOADER_DLLS.has(lowBase)) return false;
      if (/\.(asi|dll|ini|json|toml|cfg|yaml|yml|lua)$/i.test(base)) return true;
      if (/^(plugins|scripts|mods|ue4ss|sideload)[\\/]/i.test(relPath)) return true;
      return false;
    };

    const resolveTargetPath = (relPath: string): string => {
      const normalizedRel = relPath.replace(/\\/g, '/');
      const base = path.basename(normalizedRel);
      const ext = path.extname(base).toLowerCase();

      if (/^(plugins|scripts|mods|ue4ss)\//i.test(normalizedRel)) {
        return path.join(cfg.win64PluginsPath, relPath);
      }
      if (layout.hasAsi && ext !== '.dll') {
        return path.join(pluginsDir, relPath);
      }
      return path.join(cfg.win64PluginsPath, relPath);
    };

    const withdrawExistingFiles = async () => {
      const filesToRemove =
        mod.deployedFiles && mod.deployedFiles.length > 0
          ? mod.deployedFiles
          : getAllFilesRecursive(deployRoot, 6)
              .filter((f) => isDeployableWin64File(path.relative(deployRoot, f)))
              .map((f) => resolveTargetPath(path.relative(deployRoot, f)));

      for (const dest of filesToRemove) {
        if (isProtectedWin64File(dest)) continue;
        const rel = path.relative(cfg.win64PluginsPath, dest);
        const origBackup = path.join(win64OrigBackupRoot, rel);
        if (rel && !rel.startsWith('..') && fs.existsSync(origBackup)) {
          await copyFileWithElevation(origBackup, dest);
        } else {
          await removePathWithElevation(dest);
        }
      }
      mod.deployedFiles = [];
    };

    if (enabled) {
      if (!cfg.win64PluginsPath || !fs.existsSync(cfg.win64PluginsPath)) {
        return undefined;
      }

      if (mod.deployedFiles && mod.deployedFiles.length > 0) {
        await withdrawExistingFiles();
      }

      if (layout.hasAsi) {
        await ensureUalLoaderDeployed(cfg);
      }

      const candidates = getAllFilesRecursive(deployRoot, 6);
      const deployed: string[] = [];
      const linuxProxyOverrides: string[] = [];

      for (const file of candidates) {
        const rel = path.relative(deployRoot, file);
        if (!isDeployableWin64File(rel)) continue;
        const dest = resolveTargetPath(rel);
        const relFromWin64 = path.relative(cfg.win64PluginsPath, dest);
        if (fs.existsSync(dest) && relFromWin64 && !relFromWin64.startsWith('..')) {
          const origBackup = path.join(win64OrigBackupRoot, relFromWin64);
          if (!fs.existsSync(origBackup)) {
            try {
              ensureDirSync(path.dirname(origBackup));
              fs.copyFileSync(dest, origBackup);
            } catch {
              // ignore
            }
          }
        }
        const res = await copyFileWithElevation(file, dest);
        if (res.ok) {
          deployed.push(dest);
          const base = path.basename(dest).toLowerCase();
          if (base.endsWith('.dll')) {
            const stem = base.slice(0, -4);
            if (WINE_OVERRIDABLE_PROXY_DLLS.has(stem)) {
              linuxProxyOverrides.push(stem);
            }
          }
        }
      }

      if (layout.hasAsi && fs.existsSync(path.join(deployRoot, 'sideload'))) {
        try {
          ensureDirSync(path.join(pluginsDir, 'sideload'));
        } catch {
          // ignore
        }
      }

      if (IS_LINUX && (layout.hasAsi || linuxProxyOverrides.length > 0)) {
        const prefix =
          cfg.linuxRunner?.winePrefix ||
          inferWinePrefixFromPath(cfg.win64PluginsPath) ||
          inferWinePrefixFromPath(cfg.launcherPath);
        const overrideStems = [
          ...(layout.hasAsi ? ['winmm'] : []),
          ...linuxProxyOverrides,
        ];
        await applyWinePrefixDllOverrides(prefix, overrideStems, cfg.linuxRunner?.protonOrWineBinary);
      }

      mod.deployedFiles = deployed;
      return layout.hasAsi ? pluginsDir : cfg.win64PluginsPath;
    } else {
      await withdrawExistingFiles();
      return undefined;
    }
  }

  return undefined;
}

export async function installModArchive(
  filePath: string,
  characterId?: string,
  meta?: {
    modName?: string;
    authorName?: string;
    gbModId?: number;
    gbFileId?: number;
    gbFileName?: string;
    gbFileDateAdded?: number;
    gbVersion?: string;
    gbProfileUrl?: string;
    categoryHint?: string;
    gbDetailSnapshot?: GbModDetail;
    thumbnailUrl?: string;
    version?: string;
    descriptionHtml?: string;
  }
): Promise<ModItem> {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const roster = getFullRoster(cfg.customCharacters);

  ensureDirSync(cfg.managedLibraryPath);
  const tempRoot = path.join(
    getTempDir(),
    `extract-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  );
  ensureDirSync(tempRoot);

  try {
    const ext = path.extname(filePath).toLowerCase();
    const baseDisplayName = meta?.modName || path.basename(filePath, ext);
    let contentRoot = tempRoot;

    if (ext === '.pak' || ext === '.asi' || ext === '.dll' || ext === '.ini') {
      fs.copyFileSync(filePath, path.join(tempRoot, path.basename(filePath)));
    } else {
      await extractArchive(filePath, tempRoot);
      contentRoot = unwrapSingleNestedFolder(tempRoot);
    }

    const extractedFiles = getAllFilesRecursive(contentRoot, 3);
    const hasModBinariesOrBuffers = extractedFiles.some((f) =>
      /\.(pak|utoc|ucas|asi|dll|ib|vb|buf|dds)$/i.test(f)
    );
    if (!hasModBinariesOrBuffers) {
      const reshadePresetIni = extractedFiles.find((f) => isLikelyReshadePresetIni(f));
      if (reshadePresetIni) {
        const imported = await importReshadePresetFile(reshadePresetIni, true);
        const now = new Date().toISOString();
        return {
          id: `reshade-preset-${Date.now().toString(36)}`,
          name: `${baseDisplayName} (ReShade Preset)`,
          folderName: imported.importedFile || path.basename(reshadePresetIni),
          sourcePath: reshadePresetIni,
          characterId: 'unassigned',
          category: 'system',
          format: 'unknown',
          enabled: true,
          favorite: false,
          locked: false,
          sizeBytes: fs.statSync(reshadePresetIni).size,
          tags: ['ReShade Preset'],
          author: meta?.authorName,
          gbModId: meta?.gbModId,
          shaderHashes: [],
          iniKeybinds: [],
          hasBackup: false,
          installedAt: now,
          updatedAt: now,
        };
      }
    }

    let folderName = sanitizeFolderName(baseDisplayName);
    let destDir = path.join(cfg.managedLibraryPath, folderName);
    if (fs.existsSync(destDir)) {
      folderName = `${folderName}_${Date.now().toString(36)}`;
      destDir = path.join(cfg.managedLibraryPath, folderName);
    }

    moveOrCopyDirectorySync(contentRoot, destDir);

    if (meta?.descriptionHtml) {
      try {
        const plainDesc = stripHtmlToText(meta.descriptionHtml);
        if (plainDesc) {
          fs.writeFileSync(path.join(destDir, 'README.silverium.txt'), plainDesc, 'utf-8');
        }
      } catch {
        // non-fatal
      }
    }

    if (meta?.gbModId) {
      writeModGbSidecar(destDir, {
        ...(meta.gbDetailSnapshot || {}),
        gbModId: meta.gbModId,
        gbFileId: meta.gbFileId,
        gbFileName: meta.gbFileName,
        gbFileDateAdded: meta.gbFileDateAdded,
        gbVersion: meta.gbVersion || meta.gbDetailSnapshot?.version,
        profileUrl: meta.gbProfileUrl || meta.gbDetailSnapshot?.profileUrl,
        name: meta.gbDetailSnapshot?.name || baseDisplayName,
        authorName: meta.authorName || meta.gbDetailSnapshot?.authorName,
        descriptionHtml: meta.descriptionHtml || meta.gbDetailSnapshot?.descriptionHtml,
        thumbnailUrl: meta.thumbnailUrl || meta.gbDetailSnapshot?.thumbnailUrl,
      });
    }

    const modId = `mod-${crypto.randomBytes(6).toString('hex')}`;
    const format = detectModFormat(destDir);
    const { shaderHashes, iniKeybinds } = parseModIniFiles(modId, destDir);
    const pakToggles = scanModPakToggles(destDir);
    const asiLayout = format === 'win64-asi' ? inspectWin64AsiLayout(destDir) : null;
    const inferredVersion = meta?.version || inferModVersionFromDir(destDir, baseDisplayName);
    const sizeBytes = calculateDirSize(destDir);

    let resolvedCharId = characterId;
    let resolvedCategory: ModCategoryTab = 'system';
    if (resolvedCharId) {
      const found = roster.find((c) => c.id === resolvedCharId);
      resolvedCategory = found?.category || 'characters';
    } else {
      const hintGuess = meta?.categoryHint
        ? detectCharacterForText(meta.categoryHint, roster)
        : { characterId: 'unassigned', category: 'system' as ModCategoryTab };
      if (hintGuess.characterId !== 'unassigned') {
        resolvedCharId = hintGuess.characterId;
        resolvedCategory = hintGuess.category;
      } else {
        const internalAssets = getInternalAssetBasenames(destDir);
        const guess = detectCharacterForText(
          `${baseDisplayName} ${folderName} ${internalAssets}`,
          roster
        );
        resolvedCharId = guess.characterId;
        resolvedCategory = guess.category;
      }
    }

    const activeMode: ModdingMode = cfg.moddingMode || 'hybrid';
    const allowedNow = isModAllowedInMode(format, activeMode);

    const now = new Date().toISOString();
    const newMod: ModItem = {
      id: modId,
      name: baseDisplayName,
      folderName,
      sourcePath: destDir,
      characterId: resolvedCharId,
      category: resolvedCategory,
      format,
      enabled: true,
      suspendedByMode: !allowedNow,
      favorite: false,
      locked: false,
      sizeBytes,
      tags: [
        format === 'xxmi'
          ? 'XXMI'
          : format === 'ue5-pak'
            ? 'UE5 PAK'
            : format === 'win64-asi'
              ? 'Win64 ASI/DLL'
              : 'Mod',
        ...(meta?.gbModId ? ['GameBanana'] : []),
      ],
      author: meta?.authorName,
      ...(inferredVersion ? { version: inferredVersion } : {}),
      gbModId: meta?.gbModId,
      ...(meta?.gbFileId ? { gbFileId: meta.gbFileId } : {}),
      ...(meta?.gbFileName ? { gbFileName: meta.gbFileName } : {}),
      ...(meta?.gbFileDateAdded ? { gbFileDateAdded: meta.gbFileDateAdded } : {}),
      ...(meta?.gbVersion ? { gbVersion: meta.gbVersion } : {}),
      ...(meta?.gbProfileUrl ? { gbProfileUrl: meta.gbProfileUrl } : {}),
      ...(meta?.gbModId ? { gbInstalledAt: now } : {}),
      thumbnailUrl: meta?.thumbnailUrl || findLocalPreviewImage(destDir),
      shaderHashes,
      iniKeybinds,
      pakToggles,
      ...(asiLayout && asiLayout.variants.length > 1
        ? {
            asiVariants: asiLayout.variants,
            selectedAsiVariant: asiLayout.selectedVariant,
          }
        : {}),
      hasBackup: false,
      installedAt: now,
      updatedAt: now,
    };

    if (allowedNow) {
      newMod.deployedPath = await deployModFiles(newMod, true, cfg);
      if (format === 'ue5-pak' && activeMode === 'hybrid' && !getCachedGameStatus().running) {
        await deployBundledPakRuntime(cfg);
      }
    }

    db.mods.unshift(newMod);
    saveLibraryDb(db);

    const snapshot: LibrarySnapshot = {
      mods: db.mods,
      presets: db.presets,
      clashes: computeClashes(db.mods),
    };
    notifyLibraryUpdated(snapshot);

    if (cfg.autoReloadOnToggle && format === 'xxmi' && allowedNow) {
      void triggerF10Reload(cfg.reloadKeyMode);
    }

    return newMod;
  } finally {
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

export async function toggleMod(modId: string, enabled: boolean): Promise<LibrarySnapshot> {
  return enqueueModOp(async () => {
    const cfg = loadConfig();
    const db = loadLibraryDb(cfg);
    const mod = db.mods.find((m) => m.id === modId);
    if (!mod) return buildSnapshot(cfg);

    const activeMode: ModdingMode = cfg.moddingMode || 'hybrid';
    let unmountedSiblingPak = false;
    let disabledSiblingXxmi = false;

    if (
      enabled &&
      mod.category === 'characters' &&
      mod.characterId &&
      mod.characterId !== 'unassigned' &&
      !mod.locked
    ) {
      const siblings = db.mods.filter(
        (m) =>
          m.id !== mod.id &&
          m.enabled &&
          !m.locked &&
          m.category === 'characters' &&
          m.characterId === mod.characterId &&
          doModsOverlapOnCharacter(mod, m)
      );
      for (const sib of siblings) {
        if (sib.format === 'ue5-pak' && !sib.suspendedByMode) {
          unmountedSiblingPak = true;
        }
        if (sib.format === 'xxmi' && !sib.suspendedByMode) {
          disabledSiblingXxmi = true;
        }
        sib.enabled = false;
        sib.suspendedByMode = false;
        sib.deployedPath = await deployModFiles(sib, false, cfg, {
          silentLiveToast: true,
          skipLiveRefresh: true,
        });
        sib.updatedAt = new Date().toISOString();
      }
    }

    mod.enabled = enabled;
    const allowedInMode = isModAllowedInMode(mod.format, activeMode);

    if (!enabled) {
      mod.suspendedByMode = false;
      mod.deployedPath = await deployModFiles(mod, false, cfg);
    } else if (allowedInMode) {
      mod.suspendedByMode = false;
      mod.deployedPath = await deployModFiles(mod, true, cfg);
      if (mod.format === 'ue5-pak' && activeMode === 'hybrid' && !getCachedGameStatus().running) {
        await deployBundledPakRuntime(cfg);
      }
    } else {
      mod.suspendedByMode = true;
      await deployModFiles(mod, false, cfg);
      mod.deployedPath = undefined;
    }

    if (
      unmountedSiblingPak &&
      (mod.format !== 'ue5-pak' || !allowedInMode) &&
      (getCachedGameStatus().running || Boolean((await getStudioPipeStatus())?.ok))
    ) {
      await refreshLivePackages();
    }

    mod.updatedAt = new Date().toISOString();
    saveLibraryDb(db);

    const snapshot: LibrarySnapshot = {
      mods: db.mods,
      presets: db.presets,
      clashes: computeClashes(db.mods),
    };
    notifyLibraryUpdated(snapshot);

    if (
      cfg.autoReloadOnToggle &&
      ((mod.format === 'xxmi' && !mod.suspendedByMode) || disabledSiblingXxmi)
    ) {
      void triggerF10Reload(cfg.reloadKeyMode);
    }
    return snapshot;
  });
}

export async function disableAllMods(): Promise<LibrarySnapshot> {
  return enqueueModOp(async () => {
    const cfg = loadConfig();
    const db = loadLibraryDb(cfg);
    let touchedPak = false;
    let touchedXxmi = false;
    for (const mod of db.mods) {
      if (mod.enabled && !mod.locked) {
        const wasDeployed = !mod.suspendedByMode;
        if (wasDeployed && mod.format === 'ue5-pak') touchedPak = true;
        if (wasDeployed && mod.format === 'xxmi') touchedXxmi = true;
        mod.enabled = false;
        mod.suspendedByMode = false;
        mod.deployedPath = await deployModFiles(mod, false, cfg, {
          silentLiveToast: true,
          skipLiveRefresh: true,
        });
        mod.updatedAt = new Date().toISOString();
      }
    }
    if (
      touchedPak &&
      (getCachedGameStatus().running || Boolean((await getStudioPipeStatus())?.ok))
    ) {
      await refreshLivePackages();
    }
    saveLibraryDb(db);
    const snapshot: LibrarySnapshot = {
      mods: db.mods,
      presets: db.presets,
      clashes: computeClashes(db.mods),
    };
    notifyLibraryUpdated(snapshot);
    if (cfg.autoReloadOnToggle && touchedXxmi) {
      void triggerF10Reload(cfg.reloadKeyMode);
    }
    return snapshot;
  });
}

export async function randomizeMods(): Promise<LibrarySnapshot> {
  return enqueueModOp(async () => {
    const cfg = loadConfig();
    const db = loadLibraryDb(cfg);
    const activeMode: ModdingMode = cfg.moddingMode || 'hybrid';
    let touchedPak = false;
    let touchedXxmi = false;

    const byChar = new Map<string, ModItem[]>();
    for (const mod of db.mods) {
      if (mod.locked) continue;
      if (mod.category === 'characters' && mod.characterId !== 'unassigned') {
        const list = byChar.get(mod.characterId) || [];
        list.push(mod);
        byChar.set(mod.characterId, list);
      }
    }

    for (const list of byChar.values()) {
      const winnerIdx = Math.floor(Math.random() * list.length);
      for (let i = 0; i < list.length; i++) {
        const targetMod = list[i];
        const shouldEnable = i === winnerIdx;
        if (targetMod.enabled !== shouldEnable) {
          targetMod.enabled = shouldEnable;
          if (!shouldEnable) {
            if (!targetMod.suspendedByMode && targetMod.format === 'ue5-pak') touchedPak = true;
            if (!targetMod.suspendedByMode && targetMod.format === 'xxmi') touchedXxmi = true;
            targetMod.suspendedByMode = false;
            targetMod.deployedPath = await deployModFiles(targetMod, false, cfg, {
              silentLiveToast: true,
              skipLiveRefresh: true,
            });
          } else if (isModAllowedInMode(targetMod.format, activeMode)) {
            if (targetMod.format === 'ue5-pak') touchedPak = true;
            if (targetMod.format === 'xxmi') touchedXxmi = true;
            targetMod.suspendedByMode = false;
            targetMod.deployedPath = await deployModFiles(targetMod, true, cfg, {
              silentLiveToast: true,
              skipLiveRefresh: true,
            });
          } else {
            targetMod.suspendedByMode = true;
            await deployModFiles(targetMod, false, cfg, {
              silentLiveToast: true,
              skipLiveRefresh: true,
            });
            targetMod.deployedPath = undefined;
          }
          targetMod.updatedAt = new Date().toISOString();
        }
      }
    }

    if (
      touchedPak &&
      (getCachedGameStatus().running || Boolean((await getStudioPipeStatus())?.ok))
    ) {
      await refreshLivePackages();
    }

    saveLibraryDb(db);
    const snapshot: LibrarySnapshot = {
      mods: db.mods,
      presets: db.presets,
      clashes: computeClashes(db.mods),
    };
    notifyLibraryUpdated(snapshot);
    if (cfg.autoReloadOnToggle && touchedXxmi) {
      void triggerF10Reload(cfg.reloadKeyMode);
    }
    return snapshot;
  });
}

export async function assignModCharacter(
  modId: string,
  characterId: string
): Promise<LibrarySnapshot> {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const roster = getFullRoster(cfg.customCharacters);
  const mod = db.mods.find((m) => m.id === modId);
  if (mod) {
    const char = roster.find((c) => c.id === characterId);
    mod.characterId = characterId;
    if (char) {
      mod.category = char.category;
    }
    if (mod.format === 'xxmi' || mod.format === 'unknown') {
      if (mod.enabled || mod.deployedPath) {
        mod.deployedPath = await deployModFiles(
          mod,
          Boolean(mod.enabled && !mod.suspendedByMode),
          cfg
        );
      }
    }
    mod.updatedAt = new Date().toISOString();
    saveLibraryDb(db);
  }
  const snapshot = buildSnapshot(cfg);
  notifyLibraryUpdated(snapshot);
  return snapshot;
}

export async function updateModMeta(
  modId: string,
  patch: Partial<
    Pick<
      ModItem,
      | 'name'
      | 'favorite'
      | 'locked'
      | 'allowStack'
      | 'tags'
      | 'author'
      | 'version'
      | 'notes'
      | 'characterId'
      | 'category'
      | 'pakToggles'
      | 'selectedAsiVariant'
    >
  >
): Promise<LibrarySnapshot> {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const mod = db.mods.find((m) => m.id === modId);
  if (mod) {
    const locationChanged =
      (patch.characterId !== undefined && patch.characterId !== mod.characterId) ||
      (patch.category !== undefined && patch.category !== mod.category);
    const variantChanged =
      patch.selectedAsiVariant !== undefined &&
      patch.selectedAsiVariant !== mod.selectedAsiVariant;
    Object.assign(mod, patch, { updatedAt: new Date().toISOString() });
    if (
      locationChanged &&
      (mod.format === 'xxmi' || mod.format === 'unknown') &&
      (mod.enabled || mod.deployedPath)
    ) {
      mod.deployedPath = await deployModFiles(
        mod,
        Boolean(mod.enabled && !mod.suspendedByMode),
        cfg
      );
    }
    if (
      variantChanged &&
      mod.format === 'win64-asi' &&
      mod.enabled &&
      !mod.suspendedByMode
    ) {
      mod.deployedPath = await deployModFiles(mod, true, cfg);
    }
    saveLibraryDb(db);
  }
  const snapshot = buildSnapshot(cfg);
  notifyLibraryUpdated(snapshot);
  return snapshot;
}

export async function syncModGbControls(modId: string): Promise<LibrarySnapshot> {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const mod = db.mods.find((m) => m.id === modId);
  if (!mod || !mod.gbModId) {
    return buildSnapshot(cfg);
  }
  const { gbGetModDetail } = await import('./gamebanana');
  const detail = await gbGetModDetail(mod.gbModId, true);
  if (detail.descriptionHtml && fs.existsSync(mod.sourcePath)) {
    const plain = stripHtmlToText(detail.descriptionHtml);
    if (plain) {
      fs.writeFileSync(path.join(mod.sourcePath, 'README.silverium.txt'), plain, 'utf-8');
    }
  }
  if (fs.existsSync(mod.sourcePath)) {
    writeModGbSidecar(mod.sourcePath, {
      ...detail,
      gbModId: mod.gbModId,
      gbFileId: mod.gbFileId,
      gbFileName: mod.gbFileName,
      gbFileDateAdded: mod.gbFileDateAdded,
      gbVersion: mod.gbVersion || detail.version,
    });
  }
  if (!mod.version && detail.version) {
    mod.version = /^v/i.test(detail.version) ? detail.version : `v${detail.version}`;
  }
  if (!mod.gbProfileUrl && detail.profileUrl) {
    mod.gbProfileUrl = detail.profileUrl;
  }
  mod.updateAvailable = computeModUpdateInfo(mod, detail);
  mod.pakToggles = scanModPakToggles(mod.sourcePath, mod.pakToggles);
  mod.updatedAt = new Date().toISOString();
  saveLibraryDb(db);
  const snapshot = buildSnapshot(cfg);
  notifyLibraryUpdated(snapshot);
  return snapshot;
}

export async function getInstalledModOverview(modId: string): Promise<InstalledModOverview> {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const mod = db.mods.find((m) => m.id === modId);
  if (!mod) {
    throw new Error(`Installed mod "${modId}" not found.`);
  }

  const sidecar = readModGbSidecar(mod.sourcePath);
  const readmeText = readLocalModReadme(mod.sourcePath);
  const localImages = findLocalModImages(mod.sourcePath, mod.thumbnailUrl);

  const gbModId = mod.gbModId || sidecar?.gbModId;
  if (gbModId) {
    try {
      const { gbGetModDetail } = await import('./gamebanana');
      const detail = await gbGetModDetail(gbModId);

      if (fs.existsSync(mod.sourcePath)) {
        writeModGbSidecar(mod.sourcePath, {
          ...detail,
          gbModId,
          gbFileId: mod.gbFileId,
          gbFileName: mod.gbFileName,
          gbFileDateAdded: mod.gbFileDateAdded,
          gbVersion: mod.gbVersion,
        });
        if (detail.descriptionHtml) {
          const plain = stripHtmlToText(detail.descriptionHtml);
          if (plain) {
            fs.writeFileSync(path.join(mod.sourcePath, 'README.silverium.txt'), plain, 'utf-8');
          }
        }
      }

      const updateInfo = computeModUpdateInfo(mod, detail);
      let dbDirty = false;
      if (!mod.gbModId) {
        mod.gbModId = gbModId;
        dbDirty = true;
      }
      if (!mod.gbProfileUrl && detail.profileUrl) {
        mod.gbProfileUrl = detail.profileUrl;
        dbDirty = true;
      }
      if (JSON.stringify(mod.updateAvailable || null) !== JSON.stringify(updateInfo || null)) {
        mod.updateAvailable = updateInfo;
        dbDirty = true;
      }
      if (dbDirty) {
        saveLibraryDb(db);
        notifyLibraryUpdated(buildSnapshot(cfg));
      }

      const mergedImages = Array.from(
        new Set([
          ...(detail.images && detail.images.length > 0 ? detail.images : []),
          ...localImages,
        ])
      );

      return {
        modId: mod.id,
        gbModId,
        name: mod.name || detail.name,
        authorName: detail.authorName || mod.author,
        authorAvatar: detail.authorAvatar,
        profileUrl: detail.profileUrl || mod.gbProfileUrl,
        categoryName: detail.categoryName,
        subCategoryName: detail.subCategoryName,
        version: mod.version || detail.version,
        likeCount: detail.likeCount,
        viewCount: detail.viewCount,
        postCount: detail.postCount,
        dateAdded: detail.dateAdded,
        dateModified: detail.dateModified,
        images: mergedImages,
        descriptionHtml: detail.descriptionHtml,
        readmeText,
        files: detail.files,
        updateAvailable: updateInfo,
      };
    } catch {
      // fall through to offline sidecar/local view
    }
  }

  return {
    modId: mod.id,
    gbModId,
    name: mod.name,
    authorName: mod.author || sidecar?.authorName,
    authorAvatar: sidecar?.authorAvatar,
    profileUrl: mod.gbProfileUrl || sidecar?.profileUrl,
    categoryName: sidecar?.categoryName,
    subCategoryName: sidecar?.subCategoryName,
    version: mod.version || sidecar?.version,
    likeCount: sidecar?.likeCount,
    viewCount: sidecar?.viewCount,
    postCount: sidecar?.postCount,
    dateAdded: sidecar?.dateAdded,
    dateModified: sidecar?.dateModified,
    images:
      sidecar?.images && sidecar.images.length > 0
        ? Array.from(new Set([...sidecar.images, ...localImages]))
        : localImages,
    descriptionHtml: sidecar?.descriptionHtml,
    readmeText,
    files: sidecar?.files,
    updateAvailable: mod.updateAvailable,
  };
}

export async function checkModUpdates(options?: {
  force?: boolean;
}): Promise<{ checked: number; updatesFound: number; snapshot: LibrarySnapshot }> {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const { gbGetGameModIndexSnapshot, gbGetModDetail } = await import('./gamebanana');

  let changed = false;
  for (const mod of db.mods) {
    if (!mod.gbModId) {
      const sidecar = readModGbSidecar(mod.sourcePath);
      if (sidecar?.gbModId) {
        mod.gbModId = sidecar.gbModId;
        mod.gbFileId = mod.gbFileId || sidecar.gbFileId;
        mod.gbFileName = mod.gbFileName || sidecar.gbFileName;
        mod.gbFileDateAdded = mod.gbFileDateAdded || sidecar.gbFileDateAdded;
        mod.gbVersion = mod.gbVersion || sidecar.gbVersion;
        mod.gbProfileUrl = mod.gbProfileUrl || sidecar.profileUrl;
        changed = true;
      }
    }
  }

  const gbMods = db.mods.filter((m) => typeof m.gbModId === 'number' && m.gbModId > 0);
  if (gbMods.length === 0) {
    if (changed) saveLibraryDb(db);
    return { checked: 0, updatesFound: 0, snapshot: buildSnapshot(cfg) };
  }

  // Fast pre-index pass so automatic startup checks avoid hammering /ProfilePage for unchanged mods
  const indexMap = !options?.force ? await gbGetGameModIndexSnapshot(3) : new Map();

  const needsDetailCheck = gbMods.filter((mod) => {
    if (options?.force || indexMap.size === 0) return true;
    const entry = indexMap.get(mod.gbModId!);
    if (!entry) return false;
    const baselineSec =
      mod.gbFileDateAdded ||
      Math.floor(new Date(mod.gbInstalledAt || mod.installedAt).getTime() / 1000) ||
      0;
    if (entry.dateModified > baselineSec + 60) return true;
    if (entry.version && (mod.gbVersion || mod.version)) {
      const cmp = compareLooseVersion(entry.version, mod.gbVersion || mod.version);
      if (cmp !== null && cmp > 0) return true;
    }
    return Boolean(mod.updateAvailable);
  });

  const concurrency = 4;
  let cursor = 0;
  const runWorker = async () => {
    while (cursor < needsDetailCheck.length) {
      const idx = cursor++;
      const mod = needsDetailCheck[idx];
      try {
        const detail = await gbGetModDetail(mod.gbModId!, Boolean(options?.force));
        const nextUpdate = computeModUpdateInfo(mod, detail);
        if (JSON.stringify(mod.updateAvailable || null) !== JSON.stringify(nextUpdate || null)) {
          mod.updateAvailable = nextUpdate;
          changed = true;
        }
        if (!mod.gbProfileUrl && detail.profileUrl) {
          mod.gbProfileUrl = detail.profileUrl;
          changed = true;
        }
        if (fs.existsSync(mod.sourcePath) && !fs.existsSync(path.join(mod.sourcePath, GB_SIDECAR_FILENAME))) {
          writeModGbSidecar(mod.sourcePath, {
            ...detail,
            gbModId: mod.gbModId!,
            gbFileId: mod.gbFileId,
            gbFileName: mod.gbFileName,
            gbFileDateAdded: mod.gbFileDateAdded,
            gbVersion: mod.gbVersion,
          });
        }
      } catch {
        // leave previous state intact on transient network failure
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, needsDetailCheck.length) }, () => runWorker()));

  if (changed) {
    saveLibraryDb(db);
  }
  const snapshot = buildSnapshot(cfg);
  if (changed) {
    notifyLibraryUpdated(snapshot);
  }
  const updatesFound = db.mods.filter((m) => Boolean(m.updateAvailable)).length;
  return { checked: gbMods.length, updatesFound, snapshot };
}

export async function updateModFromGb(
  params: { modId: string; fileId?: number },
  onProgress: (event: DownloadProgressEvent) => void
): Promise<LibrarySnapshot> {
  const initialCfg = loadConfig();
  const initialDb = loadLibraryDb(initialCfg);
  const initialMod = initialDb.mods.find((m) => m.id === params.modId);
  if (!initialMod || !initialMod.gbModId) {
    throw new Error('This mod is not linked to a GameBanana submission.');
  }

  const { gbDownloadArchiveToTemp, gbGetModDetail } = await import('./gamebanana');
  const detail = await gbGetModDetail(initialMod.gbModId, true);
  const targetFile =
    (params.fileId ? detail.files.find((f) => f.id === params.fileId) : undefined) ||
    (initialMod.updateAvailable?.fileId
      ? detail.files.find((f) => f.id === initialMod.updateAvailable!.fileId)
      : undefined) ||
    pickMatchingGbFile(initialMod, detail.files);

  if (!targetFile) {
    throw new Error(`No downloadable files found for "${initialMod.name}".`);
  }

  const emit = (
    percent: number,
    status: DownloadProgressEvent['status'],
    error?: string
  ) => {
    onProgress({
      modId: initialMod.gbModId!,
      fileId: targetFile.id,
      modName: initialMod.name,
      percent,
      status,
      error,
    });
  };

  let tempFilePath = '';
  const tempRoot = path.join(
    getTempDir(),
    `update-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  );

  try {
    // Download & extract cleanly BEFORE touching the installed mod folder
    tempFilePath = await gbDownloadArchiveToTemp(
      {
        modId: initialMod.gbModId,
        fileId: targetFile.id,
        downloadUrl: targetFile.downloadUrl,
        fileName: targetFile.fileName,
        modName: initialMod.name,
      },
      onProgress
    );

    emit(88, 'extracting');
    ensureDirSync(tempRoot);
    const ext = path.extname(tempFilePath).toLowerCase();
    let contentRoot = tempRoot;
    if (ext === '.pak' || ext === '.asi' || ext === '.dll' || ext === '.ini') {
      fs.copyFileSync(tempFilePath, path.join(tempRoot, path.basename(tempFilePath)));
    } else {
      await extractArchive(tempFilePath, tempRoot);
      contentRoot = unwrapSingleNestedFolder(tempRoot);
    }

    const snapshot = await enqueueModOp(async () => {
      const cfg = loadConfig();
      const db = loadLibraryDb(cfg);
      const mod = db.mods.find((m) => m.id === params.modId);
      if (!mod) {
        return buildSnapshot(cfg);
      }

      const now = new Date().toISOString();
      const backupDir = path.join(getBackupsDir(), mod.id);
      if (fs.existsSync(mod.sourcePath)) {
        try {
          if (fs.existsSync(backupDir)) {
            fs.rmSync(backupDir, { recursive: true, force: true });
          }
          copyDirectorySync(mod.sourcePath, backupDir);
          mod.hasBackup = true;
          mod.backupDate = now;
        } catch {
          // non-fatal backup warning
        }
      }

      const wasEnabled = mod.enabled;
      const wasDeployed = Boolean(mod.enabled && !mod.suspendedByMode);
      const prevFormat = mod.format;

      if (wasDeployed) {
        await deployModFiles(mod, false, cfg, {
          silentLiveToast: true,
          skipLiveRefresh: true,
        });
        if (prevFormat === 'ue5-pak' && cfg.ue5PakModsPath) {
          const stagedDir = path.join(cfg.ue5PakModsPath, mod.folderName);
          if (fs.existsSync(stagedDir)) {
            await removePathWithElevation(stagedDir);
          }
        }
      }

      // Preserve user custom thumbnail if stored inside Silverium Thumbnails dir
      const thumbsDirResolved = path.resolve(getThumbnailsDir()).toLowerCase();
      const hasCustomThumb = Boolean(
        mod.thumbnailUrl &&
          mod.thumbnailUrl.toLowerCase().includes(encodeURIComponent(path.basename(thumbsDirResolved)).toLowerCase()) ||
          (mod.thumbnailUrl && decodeURIComponent(mod.thumbnailUrl).toLowerCase().includes(thumbsDirResolved))
      );

      if (fs.existsSync(mod.sourcePath)) {
        for (const entry of fs.readdirSync(mod.sourcePath)) {
          fs.rmSync(path.join(mod.sourcePath, entry), { recursive: true, force: true });
        }
      } else {
        ensureDirSync(mod.sourcePath);
      }
      moveOrCopyDirectorySync(contentRoot, mod.sourcePath);

      if (detail.descriptionHtml) {
        try {
          const plain = stripHtmlToText(detail.descriptionHtml);
          if (plain) {
            fs.writeFileSync(path.join(mod.sourcePath, 'README.silverium.txt'), plain, 'utf-8');
          }
        } catch {
          // non-fatal
        }
      }

      writeModGbSidecar(mod.sourcePath, {
        ...detail,
        gbModId: mod.gbModId!,
        gbFileId: targetFile.id,
        gbFileName: targetFile.fileName,
        gbFileDateAdded: targetFile.dateAdded,
        gbVersion: detail.version || undefined,
      });

      const nextFormat = detectModFormat(mod.sourcePath);
      const { shaderHashes, iniKeybinds } = parseModIniFiles(mod.id, mod.sourcePath);
      const pakToggles = scanModPakToggles(mod.sourcePath, mod.pakToggles);
      const sizeBytes = calculateDirSize(mod.sourcePath);

      let nextVersion = detail.version
        ? /^v/i.test(detail.version)
          ? detail.version
          : `v${detail.version}`
        : undefined;
      if (!nextVersion) {
        const vm = targetFile.fileName.match(/v?(\d+\.\d+(?:\.\d+)?)/i);
        if (vm) nextVersion = `v${vm[1]}`;
      }
      if (!nextVersion) {
        nextVersion = inferModVersionFromDir(mod.sourcePath, mod.name);
      }

      // If previous display name had an auto-appended multi-file variant suffix, update it cleanly
      if (detail.files.length > 1 && mod.gbFileName) {
        const oldStem = path
          .basename(mod.gbFileName, path.extname(mod.gbFileName))
          .replace(/[_-]+/g, ' ')
          .trim()
          .slice(0, 32);
        const newStem = path
          .basename(targetFile.fileName, path.extname(targetFile.fileName))
          .replace(/[_-]+/g, ' ')
          .trim()
          .slice(0, 32);
        if (oldStem && newStem && mod.name.endsWith(`(${oldStem})`)) {
          mod.name = `${mod.name.slice(0, mod.name.length - `(${oldStem})`.length)}(${newStem})`;
        }
      }

      mod.format = nextFormat !== 'unknown' ? nextFormat : mod.format;
      mod.shaderHashes = shaderHashes;
      mod.iniKeybinds = iniKeybinds;
      mod.pakToggles = pakToggles;
      mod.sizeBytes = sizeBytes;
      if (nextVersion) mod.version = nextVersion;
      if (!hasCustomThumb) {
        mod.thumbnailUrl = detail.thumbnailUrl || findLocalPreviewImage(mod.sourcePath) || mod.thumbnailUrl;
      }
      mod.gbFileId = targetFile.id;
      mod.gbFileName = targetFile.fileName;
      mod.gbFileDateAdded = targetFile.dateAdded;
      mod.gbVersion = detail.version || '';
      mod.gbProfileUrl = detail.profileUrl;
      mod.gbInstalledAt = now;
      mod.updateAvailable = undefined;
      mod.updatedAt = now;

      if (wasEnabled) {
        const activeMode: ModdingMode = cfg.moddingMode || 'hybrid';
        const allowedNow = isModAllowedInMode(mod.format, activeMode);
        mod.suspendedByMode = !allowedNow;
        if (allowedNow) {
          mod.deployedPath = await deployModFiles(mod, true, cfg);
        }
      }

      saveLibraryDb(db);
      const nextSnap = buildSnapshot(cfg);
      notifyLibraryUpdated(nextSnap);
      return nextSnap;
    });

    emit(100, 'installed');
    return snapshot;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    emit(0, 'error', message);
    throw err;
  } finally {
    try {
      if (tempFilePath && fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
    } catch {
      // ignore
    }
    try {
      if (fs.existsSync(tempRoot)) fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

export async function updateAllModsFromGb(
  onProgress: (event: DownloadProgressEvent) => void
): Promise<{
  updated: number;
  failed: Array<{ modId: string; name: string; error: string }>;
  snapshot: LibrarySnapshot;
}> {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const targets = db.mods
    .filter((m) => Boolean(m.updateAvailable && m.gbModId))
    .map((m) => ({
      modId: m.id,
      name: m.name,
      fileId: m.updateAvailable!.fileId,
    }));

  if (targets.length === 0) {
    return { updated: 0, failed: [], snapshot: buildSnapshot(cfg) };
  }

  let updated = 0;
  const failed: Array<{ modId: string; name: string; error: string }> = [];
  const concurrency = Math.min(3, targets.length);
  let cursor = 0;

  const runWorker = async () => {
    while (cursor < targets.length) {
      const idx = cursor++;
      const target = targets[idx];
      try {
        await updateModFromGb(
          { modId: target.modId, fileId: target.fileId },
          onProgress
        );
        updated += 1;
      } catch (err) {
        failed.push({
          modId: target.modId,
          name: target.name,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => runWorker()));
  return { updated, failed, snapshot: buildSnapshot(loadConfig()) };
}

export function setModThumbnail(modId: string, imageDataUrlOrPath: string): LibrarySnapshot {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const mod = db.mods.find((m) => m.id === modId);
  if (!mod) return buildSnapshot(cfg);

  ensureDirSync(getThumbnailsDir());

  if (imageDataUrlOrPath.startsWith('data:image/')) {
    const match = imageDataUrlOrPath.match(/^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/);
    if (match) {
      const ext = match[1] === 'jpeg' ? 'jpg' : match[1].replace('+xml', '');
      const outPath = path.join(getThumbnailsDir(), `${modId}-${Date.now()}.${ext}`);
      fs.writeFileSync(outPath, Buffer.from(match[2], 'base64'));
      mod.thumbnailUrl = toMediaUrl(outPath);
    }
  } else if (/^https?:\/\//i.test(imageDataUrlOrPath)) {
    mod.thumbnailUrl = imageDataUrlOrPath;
  } else if (fs.existsSync(imageDataUrlOrPath)) {
    const ext = path.extname(imageDataUrlOrPath) || '.png';
    const outPath = path.join(getThumbnailsDir(), `${modId}-${Date.now()}${ext}`);
    fs.copyFileSync(imageDataUrlOrPath, outPath);
    mod.thumbnailUrl = toMediaUrl(outPath);
  }

  mod.updatedAt = new Date().toISOString();
  saveLibraryDb(db);
  const snapshot = buildSnapshot(cfg);
  notifyLibraryUpdated(snapshot);
  return snapshot;
}

export async function deleteMod(modId: string): Promise<LibrarySnapshot> {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const idx = db.mods.findIndex((m) => m.id === modId);
  if (idx !== -1) {
    const mod = db.mods[idx];
    if (mod.enabled || mod.deployedPath) {
      await deployModFiles(mod, false, cfg);
    }
    try {
      if (fs.existsSync(mod.sourcePath)) {
        fs.rmSync(mod.sourcePath, { recursive: true, force: true });
      }
    } catch {
      // ignore
    }
    const backupDir = path.join(getBackupsDir(), mod.id);
    try {
      if (fs.existsSync(backupDir)) {
        fs.rmSync(backupDir, { recursive: true, force: true });
      }
    } catch {
      // ignore
    }
    db.mods.splice(idx, 1);
    saveLibraryDb(db);
  }
  const snapshot = buildSnapshot(cfg);
  notifyLibraryUpdated(snapshot);
  return snapshot;
}

export function createRollbackBackup(modId: string): LibrarySnapshot {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const mod = db.mods.find((m) => m.id === modId);
  if (mod && fs.existsSync(mod.sourcePath)) {
    const backupDir = path.join(getBackupsDir(), mod.id);
    if (fs.existsSync(backupDir)) {
      fs.rmSync(backupDir, { recursive: true, force: true });
    }
    copyDirectorySync(mod.sourcePath, backupDir);
    mod.hasBackup = true;
    mod.backupDate = new Date().toISOString();
    mod.updatedAt = mod.backupDate;
    saveLibraryDb(db);
  }
  const snapshot = buildSnapshot(cfg);
  notifyLibraryUpdated(snapshot);
  return snapshot;
}

export function restoreRollbackBackup(modId: string): LibrarySnapshot {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const mod = db.mods.find((m) => m.id === modId);
  const backupDir = path.join(getBackupsDir(), modId);
  if (mod && fs.existsSync(backupDir)) {
    if (fs.existsSync(mod.sourcePath)) {
      fs.rmSync(mod.sourcePath, { recursive: true, force: true });
    }
    copyDirectorySync(backupDir, mod.sourcePath);
    const { shaderHashes, iniKeybinds } = parseModIniFiles(mod.id, mod.sourcePath);
    mod.shaderHashes = shaderHashes;
    mod.iniKeybinds = iniKeybinds;
    mod.updatedAt = new Date().toISOString();
    saveLibraryDb(db);
  }
  const snapshot = buildSnapshot(cfg);
  notifyLibraryUpdated(snapshot);
  return snapshot;
}

export async function autoSortUnassigned(): Promise<{ moved: number; snapshot: LibrarySnapshot }> {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const roster = getFullRoster(cfg.customCharacters);
  let moved = 0;

  for (const mod of db.mods) {
    if (mod.characterId === 'unassigned') {
      const internalAssets = getInternalAssetBasenames(mod.sourcePath);
      const guess = detectCharacterForText(
        `${mod.name} ${mod.folderName} ${mod.tags.join(' ')} ${internalAssets}`,
        roster
      );
      if (guess.characterId !== 'unassigned') {
        mod.characterId = guess.characterId;
        mod.category = guess.category;
        if (
          (mod.format === 'xxmi' || mod.format === 'unknown') &&
          (mod.enabled || mod.deployedPath)
        ) {
          mod.deployedPath = await deployModFiles(
            mod,
            Boolean(mod.enabled && !mod.suspendedByMode),
            cfg
          );
        }
        mod.updatedAt = new Date().toISOString();
        moved += 1;
      }
    }
  }

  if (moved > 0) {
    saveLibraryDb(db);
  }
  const snapshot = buildSnapshot(cfg);
  notifyLibraryUpdated(snapshot);
  return { moved, snapshot };
}

export async function saveModIniBinding(params: {
  modId: string;
  fileRelPath: string;
  section: string;
  key: string;
  activeValue?: string;
}): Promise<LibrarySnapshot> {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const mod = db.mods.find((m) => m.id === params.modId);
  if (!mod) return buildSnapshot(cfg);

  const iniPath = path.join(mod.sourcePath, params.fileRelPath);
  if (!fs.existsSync(iniPath)) return buildSnapshot(cfg);

  const raw = fs.readFileSync(iniPath, 'utf-8');
  const lines = raw.split(/\r?\n/);

  let inTargetSection = false;
  let updatedKey = false;
  let firstVarName: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      if (inTargetSection && !updatedKey) {
        lines.splice(i, 0, `key = ${params.key}`);
        updatedKey = true;
        i += 1;
      }
      const secName = trimmed.slice(1, -1).trim();
      inTargetSection = secName.toLowerCase() === params.section.toLowerCase();
      continue;
    }
    if (inTargetSection && !trimmed.startsWith(';')) {
      if (/^key\s*=/i.test(trimmed)) {
        lines[i] = `key = ${params.key}`;
        updatedKey = true;
      } else if (!firstVarName && trimmed.startsWith('$') && trimmed.includes('=')) {
        firstVarName = trimmed.split('=')[0].trim();
      }
    }
  }
  if (inTargetSection && !updatedKey) {
    lines.push(`key = ${params.key}`);
  }

  if (params.activeValue !== undefined && firstVarName) {
    let inConstants = false;
    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        inConstants = trimmed.slice(1, -1).trim().toLowerCase() === 'constants';
        continue;
      }
      if (inConstants && trimmed.includes(firstVarName)) {
        lines[i] = lines[i].replace(
          new RegExp(`(${firstVarName.replace('$', '\\$')}\\s*=\\s*).*$`),
          `$1${params.activeValue}`
        );
      }
    }
  }

  fs.writeFileSync(iniPath, lines.join('\r\n'), 'utf-8');

  const { shaderHashes, iniKeybinds } = parseModIniFiles(mod.id, mod.sourcePath);
  mod.shaderHashes = shaderHashes;
  mod.iniKeybinds = iniKeybinds;
  mod.updatedAt = new Date().toISOString();
  saveLibraryDb(db);

  const snapshot = buildSnapshot(cfg);
  notifyLibraryUpdated(snapshot);

  if (cfg.autoReloadOnToggle && mod.enabled && !mod.suspendedByMode) {
    void triggerF10Reload(cfg.reloadKeyMode);
  }
  return snapshot;
}

export async function setModConstantValue(params: {
  modId: string;
  fileRelPath: string;
  varName: string;
  value: string;
}): Promise<LibrarySnapshot> {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const mod = db.mods.find((m) => m.id === params.modId);
  if (!mod) return buildSnapshot(cfg);

  const iniPath = path.join(mod.sourcePath, params.fileRelPath);
  if (!fs.existsSync(iniPath)) return buildSnapshot(cfg);

  const varToken = params.varName.startsWith('$') ? params.varName : `$${params.varName}`;
  const escapedVar = varToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const raw = fs.readFileSync(iniPath, 'utf-8');
  const lines = raw.split(/\r?\n/);

  let inConstants = false;
  let updated = false;
  let constantsEndIdx = -1;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      if (inConstants && constantsEndIdx === -1) {
        constantsEndIdx = i;
      }
      inConstants = trimmed.slice(1, -1).trim().toLowerCase() === 'constants';
      continue;
    }
    if (inConstants && !trimmed.startsWith(';')) {
      const re = new RegExp(`(${escapedVar}\\s*=\\s*).*$`, 'i');
      if (re.test(lines[i])) {
        lines[i] = lines[i].replace(re, `$1${params.value}`);
        updated = true;
      }
    }
  }

  if (!updated) {
    if (constantsEndIdx !== -1) {
      lines.splice(constantsEndIdx, 0, `global persist ${varToken} = ${params.value}`);
    } else if (inConstants) {
      lines.push(`global persist ${varToken} = ${params.value}`);
    } else {
      lines.unshift('[Constants]', `global persist ${varToken} = ${params.value}`, '');
    }
  }

  fs.writeFileSync(iniPath, lines.join('\r\n'), 'utf-8');

  const { shaderHashes, iniKeybinds } = parseModIniFiles(mod.id, mod.sourcePath);
  mod.shaderHashes = shaderHashes;
  mod.iniKeybinds = iniKeybinds;
  mod.updatedAt = new Date().toISOString();
  saveLibraryDb(db);

  const snapshot = buildSnapshot(cfg);
  notifyLibraryUpdated(snapshot);

  if (cfg.autoReloadOnToggle && mod.enabled && !mod.suspendedByMode) {
    void triggerF10Reload(cfg.reloadKeyMode);
  }
  return snapshot;
}

export function savePreset(name: string, description?: string): LibrarySnapshot {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const preset: ModPreset = {
    id: `preset-${crypto.randomBytes(5).toString('hex')}`,
    name: name.trim() || 'Untitled Loadout',
    description,
    enabledModIds: db.mods.filter((m) => m.enabled).map((m) => m.id),
    createdAt: new Date().toISOString(),
  };
  db.presets.unshift(preset);
  saveLibraryDb(db);
  const snapshot = buildSnapshot(cfg);
  notifyLibraryUpdated(snapshot);
  return snapshot;
}

export async function applyPreset(presetId: string): Promise<LibrarySnapshot> {
  return enqueueModOp(async () => {
    const cfg = loadConfig();
    const db = loadLibraryDb(cfg);
    const preset = db.presets.find((p) => p.id === presetId);
    if (!preset) return buildSnapshot(cfg);

    const activeMode: ModdingMode = cfg.moddingMode || 'hybrid';
    const targetSet = new Set(preset.enabledModIds);
    let touchedPak = false;
    let touchedXxmi = false;
    for (const mod of db.mods) {
      if (mod.locked) continue;
      const shouldEnable = targetSet.has(mod.id);
      if (mod.enabled !== shouldEnable) {
        const wasDeployed = !mod.suspendedByMode;
        mod.enabled = shouldEnable;
        if (!shouldEnable) {
          if (wasDeployed && mod.format === 'ue5-pak') touchedPak = true;
          if (wasDeployed && mod.format === 'xxmi') touchedXxmi = true;
          mod.suspendedByMode = false;
          mod.deployedPath = await deployModFiles(mod, false, cfg, {
            silentLiveToast: true,
            skipLiveRefresh: true,
          });
        } else if (isModAllowedInMode(mod.format, activeMode)) {
          if (mod.format === 'ue5-pak') touchedPak = true;
          if (mod.format === 'xxmi') touchedXxmi = true;
          mod.suspendedByMode = false;
          mod.deployedPath = await deployModFiles(mod, true, cfg, {
            silentLiveToast: true,
            skipLiveRefresh: true,
          });
        } else {
          mod.suspendedByMode = true;
          await deployModFiles(mod, false, cfg, {
            silentLiveToast: true,
            skipLiveRefresh: true,
          });
          mod.deployedPath = undefined;
        }
        mod.updatedAt = new Date().toISOString();
      }
    }
    if (
      touchedPak &&
      (getCachedGameStatus().running || Boolean((await getStudioPipeStatus())?.ok))
    ) {
      await refreshLivePackages();
    }
    saveLibraryDb(db);
    const snapshot = buildSnapshot(cfg);
    notifyLibraryUpdated(snapshot);
    if (cfg.autoReloadOnToggle && touchedXxmi) {
      void triggerF10Reload(cfg.reloadKeyMode);
    }
    return snapshot;
  });
}

export function deletePreset(presetId: string): LibrarySnapshot {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  db.presets = db.presets.filter((p) => p.id !== presetId);
  saveLibraryDb(db);
  const snapshot = buildSnapshot(cfg);
  notifyLibraryUpdated(snapshot);
  return snapshot;
}

export async function setModdingMode(mode: ModdingMode): Promise<{
  ok: boolean;
  mode: ModdingMode;
  deployed: number;
  withheld: number;
  warnings: string[];
  snapshot: LibrarySnapshot;
  config: SilveriumConfig;
}> {
  return enqueueModOp(async () => {
    const prevCfg = loadConfig();
    const prevMode: ModdingMode = prevCfg.moddingMode || 'hybrid';
    const patch: Partial<SilveriumConfig> = {
      moddingMode: mode,
      ...(mode !== 'safe'
        ? { lastModdedMode: mode }
        : prevMode !== 'safe'
          ? { lastModdedMode: prevMode }
          : {}),
    };
    const cfg = saveConfig(patch);
    const db = loadLibraryDb(cfg);
    let deployed = 0;
    let withheld = 0;
    let touchedPak = false;
    let touchedXxmi = false;
    const warnings: string[] = [];

    const pipeStatus = await getStudioPipeStatus();
    const isGameLive = getCachedGameStatus().running || Boolean(pipeStatus?.ok);

    for (const mod of db.mods) {
      if (!mod.enabled) {
        mod.suspendedByMode = false;
        continue;
      }
      const allowed = isModAllowedInMode(mod.format, mode);
      const wasDeployed = Boolean(
        !mod.suspendedByMode &&
          (mod.deployedPath || (mod.deployedFiles && mod.deployedFiles.length > 0))
      );
      try {
        if (allowed) {
          mod.suspendedByMode = false;
          mod.deployedPath = await deployModFiles(mod, true, cfg, {
            silentLiveToast: true,
            skipLiveRefresh: true,
          });
          deployed += 1;
        } else {
          await deployModFiles(mod, false, cfg, {
            silentLiveToast: true,
            skipLiveRefresh: true,
          });
          mod.deployedPath = undefined;
          mod.suspendedByMode = true;
          withheld += 1;
        }
        if (mod.format === 'ue5-pak' && (allowed || wasDeployed)) {
          touchedPak = true;
        }
        if (mod.format === 'xxmi' && allowed !== wasDeployed) {
          touchedXxmi = true;
        }
        mod.updatedAt = new Date().toISOString();
      } catch (err) {
        warnings.push(`${mod.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (mode === 'safe' || mode === 'xxmi-only') {
      if (isGameLive && pipeStatus?.ok) {
        const mounted = await listMountedPaks();
        const silveriumPaks = (mounted ?? [])
          .map((p) => p.path)
          .filter((p) => p.toLowerCase().includes('silveriummods'));
        if (silveriumPaks.length > 0) {
          await unmountPakFiles(silveriumPaks, { refresh: false });
          touchedPak = true;
        }
      } else if (!isGameLive) {
        await withdrawBundledPakRuntime(cfg);
      }
    } else if (mode === 'hybrid' && !isGameLive) {
      const hasActivePak = db.mods.some(
        (m) => m.enabled && !m.suspendedByMode && m.format === 'ue5-pak'
      );
      if (hasActivePak) {
        await deployBundledPakRuntime(cfg);
      }
    }

    if (isGameLive && pipeStatus?.ok && touchedPak) {
      await refreshLivePackages();
    }

    const gfxRes = await syncGraphicsStackForMode(mode, cfg);
    if (!gfxRes.ok && gfxRes.error) {
      warnings.push(gfxRes.error);
    }

    saveLibraryDb(db);
    const snapshot = buildSnapshot(cfg);
    notifyLibraryUpdated(snapshot);

    if (cfg.autoReloadOnToggle && isGameLive && touchedXxmi) {
      void triggerF10Reload(cfg.reloadKeyMode);
    }

    return {
      ok: true,
      mode,
      deployed,
      withheld,
      warnings,
      snapshot,
      config: cfg,
    };
  });
}

export async function triggerLiveRefresh(options?: {
  forceF10?: boolean;
}): Promise<LiveRefreshTriggerResult> {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const hasActiveXxmi = db.mods.some(
    (m) => m.enabled && !m.suspendedByMode && m.format === 'xxmi'
  );
  const pipeStatus = await getStudioPipeStatus();

  let pakRefreshed = false;
  let f10Sent = false;
  let reloadedPackages = 0;
  let swappedComponents = 0;
  let lastError: string | undefined;

  if (pipeStatus?.ok) {
    const res = await refreshLivePackages();
    if (res?.ok) {
      pakRefreshed = res.refreshedInPlace !== false;
      reloadedPackages = res.reloadedPackages ?? 0;
      swappedComponents = res.swappedComponents ?? 0;
    } else if (res?.error) {
      lastError = res.error;
    }
  }

  if (options?.forceF10 || hasActiveXxmi || !pipeStatus?.ok) {
    const f10Res = await triggerF10Reload(cfg.reloadKeyMode);
    if (f10Res?.ok) {
      f10Sent = true;
    } else if (!pakRefreshed && f10Res?.error) {
      lastError = f10Res.error;
    }
  }

  const ok = pakRefreshed || f10Sent;
  const method =
    pakRefreshed && f10Sent
      ? 'pak+f10'
      : pakRefreshed
        ? 'studio-pipe'
        : f10Sent
          ? 'f10'
          : 'none';

  return {
    ok,
    method,
    pakRefreshed,
    f10Sent,
    reloadedPackages,
    swappedComponents,
    error: ok ? undefined : lastError || 'Game is not running for live sync.',
  };
}

export async function syncCloudDb(): Promise<{
  ok: boolean;
  added: number;
  updated: number;
  message: string;
  config?: SilveriumConfig;
}> {
  const cfg = loadConfig();
  if (!cfg.cloudDbUrl) {
    return { ok: false, added: 0, updated: 0, message: 'No Cloud DB URL configured.' };
  }
  try {
    const res = await fetch(cfg.cloudDbUrl, {
      headers: { 'User-Agent': `Silverium/${SILVERIUM_BRANDING.version}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      if (res.status === 404) {
        return {
          ok: true,
          added: 0,
          updated: 0,
          message: `Silverium roster & definitions are up to date (v${SILVERIUM_BRANDING.version}).`,
          config: cfg,
        };
      }
      return {
        ok: true,
        added: 0,
        updated: 0,
        message: `Local roster is up to date (remote returned HTTP ${res.status}).`,
        config: cfg,
      };
    }

    const payload = (await res.json()) as
      | {
          latestVersion?: string;
          releaseUrl?: string;
          characters?: CharacterDef[];
          supporters?: Array<{ name: string; tier: string; since?: string }>;
          communityArt?: SilveriumConfig['communityArt'];
          milestones?: SilveriumConfig['cloudMilestones'];
          runtimePatterns?: RuntimePatternConfig;
        }
      | CharacterDef[];

    const incoming = Array.isArray(payload)
      ? payload
      : Array.isArray(payload.characters)
        ? payload.characters
        : [];

    const existingCustom = [...(cfg.customCharacters || [])];
    const byId = new Map(existingCustom.map((c) => [c.id, c]));
    let added = 0;
    let updated = 0;

    for (const item of incoming) {
      if (!item || !item.id || !item.name) continue;
      if (byId.has(item.id)) {
        byId.set(item.id, { ...item, isCustom: true });
        updated += 1;
      } else {
        byId.set(item.id, { ...item, isCustom: true });
        added += 1;
      }
    }

    let latestRemoteVersion = !Array.isArray(payload) ? payload.latestVersion : undefined;
    let latestReleaseUrl = !Array.isArray(payload) ? payload.releaseUrl : undefined;
    const cloudSupporters =
      !Array.isArray(payload) && Array.isArray(payload.supporters)
        ? payload.supporters
        : undefined;
    const communityArt =
      !Array.isArray(payload) && Array.isArray(payload.communityArt)
        ? payload.communityArt.filter(
            (item) =>
              item &&
              typeof item.id === 'string' &&
              typeof item.imageUrl === 'string' &&
              /^https?:\/\//i.test(item.imageUrl) &&
              typeof item.artistName === 'string'
          )
        : undefined;

    if (!latestRemoteVersion) {
      try {
        const relRes = await fetch(
          'https://api.github.com/repos/Three2001/Silverium---open-source/releases/latest',
          {
            headers: {
              Accept: 'application/vnd.github+json',
              'User-Agent': `Silverium/${SILVERIUM_BRANDING.version}`,
            },
            signal: AbortSignal.timeout(5000),
          }
        );
        if (relRes.ok) {
          const rel = (await relRes.json()) as { tag_name?: string; html_url?: string };
          if (rel.tag_name) latestRemoteVersion = rel.tag_name.replace(/^v/i, '');
          if (rel.html_url) latestReleaseUrl = rel.html_url;
        }
      } catch {
        // ignore
      }
    }

    const patch: Partial<SilveriumConfig> = {
      customCharacters: Array.from(byId.values()),
    };
    const cloudMilestones =
      !Array.isArray(payload) && Array.isArray(payload.milestones)
        ? payload.milestones.filter(
            (m) =>
              m &&
              typeof m.id === 'string' &&
              typeof m.label === 'string' &&
              typeof m.shortLabel === 'string' &&
              typeof m.title === 'string' &&
              typeof m.targetIso === 'string' &&
              Number.isFinite(Date.parse(m.targetIso))
          )
        : undefined;
    if (cloudSupporters) patch.cloudSupporters = cloudSupporters;
    if (communityArt) patch.communityArt = communityArt;
    if (cloudMilestones && cloudMilestones.length > 0) patch.cloudMilestones = cloudMilestones;
    if (latestRemoteVersion) patch.latestRemoteVersion = latestRemoteVersion;
    if (latestReleaseUrl) patch.latestReleaseUrl = latestReleaseUrl;
    if (!Array.isArray(payload) && payload.runtimePatterns?.targets?.length) {
      patch.runtimePatterns = payload.runtimePatterns;
    }

    const nextConfig = saveConfig(patch);
    await syncPatternsToDisk(nextConfig);

    return {
      ok: true,
      added,
      updated,
      message: `Synced Cloud DB & Runtime Patterns: ${added} added, ${updated} updated${
        latestRemoteVersion ? ` (latest v${latestRemoteVersion})` : ''
      }.`,
      config: nextConfig,
    };
  } catch (err) {
    return {
      ok: false,
      added: 0,
      updated: 0,
      message: `Cloud DB sync unreachable (${err instanceof Error ? err.message : String(err)}). Using built-in Silver Palace roster.`,
      config: cfg,
    };
  }
}

export async function ensureActiveModsStaged(cfgInput?: SilveriumConfig): Promise<void> {
  const cfg = cfgInput || loadConfig();
  const db = loadLibraryDb(cfg);
  const activeMode = cfg.moddingMode || 'hybrid';
  if (activeMode === 'safe') return;

  const shippingExe = cfg.win64PluginsPath
    ? path.join(cfg.win64PluginsPath, 'SilverPalaceClient-Win64-Shipping.exe')
    : '';
  const validWin64 = Boolean(shippingExe && fs.existsSync(shippingExe));

  let changed = false;
  for (const mod of db.mods) {
    if (
      !mod.enabled ||
      !isModAllowedInMode(mod.format, activeMode) ||
      !fs.existsSync(mod.sourcePath)
    ) {
      continue;
    }

    if (mod.format === 'ue5-pak') {
      if (!validWin64) continue;
      const expectedDir = path.join(cfg.ue5PakModsPath, mod.folderName);
      const hasPakOnDisk =
        fs.existsSync(expectedDir) &&
        getAllFilesRecursive(expectedDir, 2).some(
          (f) => f.toLowerCase().endsWith('.pak') && !path.basename(f).includes('\\')
        );

      if (!hasPakOnDisk) {
        mod.deployedPath = await deployModFiles(mod, true, cfg);
        mod.suspendedByMode = false;
        changed = true;
      }
    } else if (mod.format === 'xxmi') {
      if (!mod.deployedPath || !fs.existsSync(mod.deployedPath)) {
        mod.deployedPath = await deployModFiles(mod, true, cfg);
        mod.suspendedByMode = false;
        changed = true;
      }
    } else if (mod.format === 'win64-asi') {
      if (!validWin64) continue;
      const missingDeployed =
        !mod.deployedFiles ||
        mod.deployedFiles.length === 0 ||
        mod.deployedFiles.some((f) => !fs.existsSync(f));
      if (missingDeployed) {
        mod.deployedPath = await deployModFiles(mod, true, cfg);
        mod.suspendedByMode = false;
        changed = true;
      }
    }
  }

  if (changed) {
    saveLibraryDb(db);
    notifyLibraryUpdated(buildSnapshot(cfg));
  }
}

export async function migrateLegacyPakDeployments(): Promise<void> {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  if (!cfg.win64PluginsPath) return;

  const silverPalaceDir = path.resolve(cfg.win64PluginsPath, '..', '..');
  const legacyTildeMods = path.join(silverPalaceDir, 'Content', 'Paks', '~mods');

  let changed = false;
  for (const mod of db.mods) {
    if (mod.format !== 'ue5-pak') continue;
    const legacyModDir = path.join(legacyTildeMods, mod.folderName);
    const hasStaleLegacyDir = fs.existsSync(legacyModDir);
    const pointsToLegacy = Boolean(
      mod.deployedPath && /[\\/]content[\\/]paks[\\/]~?mods/i.test(mod.deployedPath)
    );

    if (hasStaleLegacyDir) {
      await removePathWithElevation(legacyModDir);
    }
    if (pointsToLegacy || hasStaleLegacyDir) {
      const activeMode = cfg.moddingMode || 'hybrid';
      if (mod.enabled && isModAllowedInMode(mod.format, activeMode)) {
        mod.deployedPath = await deployModFiles(mod, true, cfg);
      } else {
        mod.deployedPath = undefined;
        mod.deployedFiles = [];
      }
      changed = true;
    }
  }

  if (fs.existsSync(legacyTildeMods)) {
    try {
      if (fs.readdirSync(legacyTildeMods).length === 0) {
        await removePathWithElevation(legacyTildeMods);
      }
    } catch {
      // ignore
    }
  }

    await sweepOrphanedPakFolders(cfg);
  await ensureActiveModsStaged(cfg);

  if ((cfg.moddingMode || 'hybrid') === 'hybrid') {
    await syncPatternsToDisk(cfg);
    if (!getCachedGameStatus().running) {
      await deployBundledPakRuntime(cfg);
    }
  }

  if (changed) {
    saveLibraryDb(db);
    notifyLibraryUpdated(buildSnapshot(cfg));
  }
}