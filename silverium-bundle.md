
## FILE: \electron/services/modManager.ts
``ts
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { path7za } from '7zip-bin';
import chokidar, { type FSWatcher } from 'chokidar';
import type {
  CharacterDef,
  LibrarySnapshot,
  ModCategoryTab,
  ModClash,
  ModFormat,
  ModIniKeybind,
  ModItem,
  ModPreset,
  SilveriumConfig,
} from '../../src/shared/types';
import { getFullRoster } from '../../src/shared/roster';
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
import { triggerF10Reload } from './liveReload';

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
]);

const CATEGORY_FOLDER_NAMES = new Set([
  'Playable Characters',
  'NPCs',
  'Weapons & Relics',
  'UI & System',
  'Unassigned',
]);

let libraryWatcher: FSWatcher | null = null;
let onLibraryChangedCallback: ((snapshot: LibrarySnapshot) => void) | null = null;
let didInitialEmptyScan = false;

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
  return getAllFilesRecursive(dirPath, 4)
    .filter((f) => /\.(pak|utoc|ucas|ini|asi)$/i.test(f))
    .map((f) => path.basename(f, path.extname(f)))
    .join(' ');
}

function detectModFormat(dirPath: string): ModFormat {
  const files = getAllFilesRecursive(dirPath);
  const exts = new Set(files.map((f) => path.extname(f).toLowerCase()));
  if (exts.has('.pak') || exts.has('.utoc') || exts.has('.ucas')) {
    return 'ue5-pak';
  }
  if (exts.has('.asi') || exts.has('.dll')) {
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

    // First pass: collect [Constants] defaults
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

    // Second pass: collect sections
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

  // Build candidate alias list sorted by length descending so specific names match first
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

export function computeClashes(mods: ModItem[]): ModClash[] {
  const enabledMods = mods.filter((m) => m.enabled);
  const clashes: ModClash[] = [];

  // 1. Shader hash collisions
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

  // 2. Same playable character collisions (only if not already captured by identical modIds hash clash)
  const charMap = new Map<string, ModItem[]>();
  for (const mod of enabledMods) {
    if (mod.category === 'characters' && mod.characterId && mod.characterId !== 'unassigned') {
      const list = charMap.get(mod.characterId) || [];
      list.push(mod);
      charMap.set(mod.characterId, list);
    }
  }
  for (const [charId, list] of charMap.entries()) {
    if (list.length > 1) {
      const idsKey = list
        .map((m) => m.id)
        .sort()
        .join(',');
      const alreadyHashClash = clashes.some(
        (c) => c.reason === 'shader-hash' && [...c.modIds].sort().join(',') === idsKey
      );
      if (!alreadyHashClash) {
        clashes.push({
          modIds: list.map((m) => m.id),
          reason: 'same-character',
          detail: `Multiple active mods assigned to "${charId}" (${list.map((m) => m.name).join(' & ')})`,
        });
      }
    }
  }

  // 3. File collisions for UE5 PAK / Win64 ASI
  const fileMap = new Map<string, ModItem[]>();
  for (const mod of enabledMods) {
    if (mod.format === 'ue5-pak' || mod.format === 'win64-asi') {
      const files = getAllFilesRecursive(mod.sourcePath, 3).filter((f) =>
        /\.(pak|utoc|ucas|asi|dll)$/i.test(f)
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

function notifyLibraryUpdated(snapshot: LibrarySnapshot): void {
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

    if (existing) {
      nextMods.push({
        ...existing,
        sourcePath,
        format: format !== 'unknown' ? format : existing.format,
        sizeBytes,
        shaderHashes,
        iniKeybinds,
        hasBackup,
        thumbnailUrl: existing.thumbnailUrl || findLocalPreviewImage(sourcePath),
        updatedAt: new Date().toISOString(),
      });
    } else {
      const internalAssets = getInternalAssetBasenames(sourcePath);
      const guess = detectCharacterForText(`${folderName} ${internalAssets}`, roster);
      const now = new Date().toISOString();
      nextMods.push({
        id: modId,
        name: folderName.replace(/[_-]+/g, ' ').trim(),
        folderName,
        sourcePath,
        characterId: guess.characterId,
        category: guess.category,
        format,
        enabled: false,
        favorite: false,
        locked: false,
        sizeBytes,
        tags: format === 'xxmi' ? ['XXMI'] : format === 'ue5-pak' ? ['UE5 PAK'] : [],
        thumbnailUrl: findLocalPreviewImage(sourcePath),
        shaderHashes,
        iniKeybinds,
        hasBackup,
        installedAt: now,
        updatedAt: now,
      });
    }
  }

  // Also discover user-placed mods directly inside xxmiModsPath (including ZZZ Mod Hub category/character subfolders)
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

        // Skip junctions/symlinks that point into managedLibraryPath (already tracked above)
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

        // Category container folders -> recurse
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

        // Character folder with category.json -> recurse using its character_id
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
            // ignore malformed category.json
          }
          walkXxmi(fullPath, depth + 1, nextMeta);
          continue;
        }

        // Otherwise treat as a user-placed mod folder if it contains mod assets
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

  // Keep any mods whose folder still exists outside managedLibraryPath & xxmiModsPath
  for (const mod of db.mods) {
    const resolved = path.resolve(mod.sourcePath).toLowerCase();
    if (!seenSources.has(resolved) && !seenFolders.has(mod.folderName.toLowerCase()) && fs.existsSync(mod.sourcePath)) {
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

  // Ensure clean ZZZ Mod Hub top-level category directories
  for (const catDir of CATEGORY_FOLDER_NAMES) {
    const p = path.join(basePath, catDir);
    if (!fs.existsSync(p)) {
      try {
        fs.mkdirSync(p, { recursive: true });
        created += 1;
      } catch {
        // ignore if unwritable
      }
    }
  }

  // Helper: check if a character folder has no user mod files/folders (only optional category.json)
  const isEmptyCategoryFolder = (dirPath: string): boolean => {
    try {
      const entries = fs.readdirSync(dirPath);
      return entries.every((name) => name.toLowerCase() === 'category.json');
    } catch {
      return false;
    }
  };

  // Index existing subfolders with category.json under each category dir for clean rename/migration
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
            // Clean up empty folder for retired legacy ID (e.g. npcs-citizens -> npcs-royalty)
            fs.rmSync(subFull, { recursive: true, force: true });
          } else {
            const list = legacyByCharId.get(parsed.character_id) || [];
            list.push(subFull);
            legacyByCharId.set(parsed.character_id, list);
          }
        }
      } catch {
        // ignore malformed category.json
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
      // Migrate or clean up empty legacy folders for this character ID (e.g. Cinderella -> Cinderella (Ashley))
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
      // ignore if unwritable
    }
  }
  return { created, basePath };
}

async function extractArchive(archivePath: string, destDir: string): Promise<void> {
  ensureDirSync(destDir);
  const ext = path.extname(archivePath).toLowerCase();
  const bundled7z = getBundled7zPath();
  // Ensure 7za.exe resolves cleanly from app.asar.unpacked when packaged via electron-builder
  const resolvedPath7za = path7za.replace('app.asar', 'app.asar.unpacked');

  // Prefer bundled full 7z.exe for .rar (path7za does not include unrar codec), otherwise path7za first
  const candidates =
    ext === '.rar'
      ? [bundled7z, resolvedPath7za, path7za].filter((p): p is string => Boolean(p && fs.existsSync(p)))
      : [resolvedPath7za, path7za, bundled7z].filter((p): p is string => Boolean(p && fs.existsSync(p)));

  let lastError: unknown;
  for (const bin of candidates) {
    try {
      await execFileAsync(bin, ['x', archivePath, `-o${destDir}`, '-y'], {
        windowsHide: true,
        timeout: 120000,
      });
      return;
    } catch (err) {
      lastError = err;
    }
  }

  // Fallback to PowerShell Expand-Archive for .zip
  if (ext === '.zip') {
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
    `Failed to extract archive "${path.basename(archivePath)}": ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`
  );
}

function unwrapSingleNestedFolder(dirPath: string): string {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  if (entries.length === 1 && entries[0].isDirectory()) {
    return path.join(dirPath, entries[0].name);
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

async function deployModFiles(
  mod: ModItem,
  enabled: boolean,
  cfg: SilveriumConfig
): Promise<string | undefined> {
  const roster = getFullRoster(cfg.customCharacters);

  if (mod.format === 'xxmi' || mod.format === 'unknown') {
    const targetParent = getTargetXxmiParentDir(mod, cfg, roster);
    ensureDirSync(targetParent);

    const activeDest = path.join(targetParent, mod.folderName);
    const disabledDest = path.join(targetParent, `DISABLED ${mod.folderName}`);
    const legacyDisabledDest = path.join(targetParent, `DISABLED_${mod.folderName}`);

    // If this mod lives directly inside xxmiModsPath (user-placed), rename in place
    if (isPathInsideDir(mod.sourcePath, cfg.xxmiModsPath)) {
      const targetPath = enabled ? activeDest : disabledDest;
      if (path.resolve(mod.sourcePath).toLowerCase() !== path.resolve(targetPath).toLowerCase()) {
        try {
          if (fs.existsSync(mod.sourcePath) && !fs.existsSync(targetPath)) {
            fs.renameSync(mod.sourcePath, targetPath);
            mod.sourcePath = targetPath;
          }
        } catch {
          // ignore if locked by game
        }
      }
      return mod.sourcePath;
    }

    const safeRemoveLinkOrDir = (target: string | undefined) => {
      if (!target || !fs.existsSync(target)) return;
      if (path.resolve(target).toLowerCase() === path.resolve(mod.sourcePath).toLowerCase()) {
        return;
      }
      try {
        const stat = fs.lstatSync(target);
        if (stat.isSymbolicLink()) {
          fs.unlinkSync(target);
        } else {
          fs.rmSync(target, { recursive: true, force: true });
        }
      } catch {
        // ignore
      }
    };

    // Clean up any previous deployedPath (e.g. if character changed or old flat layout)
    if (
      mod.deployedPath &&
      path.resolve(mod.deployedPath).toLowerCase() !== path.resolve(activeDest).toLowerCase() &&
      path.resolve(mod.deployedPath).toLowerCase() !== path.resolve(disabledDest).toLowerCase()
    ) {
      safeRemoveLinkOrDir(mod.deployedPath);
    }

    if (enabled) {
      safeRemoveLinkOrDir(disabledDest);
      safeRemoveLinkOrDir(legacyDisabledDest);
      safeRemoveLinkOrDir(activeDest);
      try {
        // Windows directory junction: zero admin rights required, zero duplicate disk space
        fs.symlinkSync(mod.sourcePath, activeDest, 'junction');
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
          fs.symlinkSync(mod.sourcePath, disabledDest, 'junction');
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
    const modPakDir = path.join(cfg.ue5PakModsPath, mod.folderName);
    if (enabled) {
      const pakFiles = getAllFilesRecursive(mod.sourcePath, 3).filter((f) =>
        /\.(pak|utoc|ucas)$/i.test(f)
      );
      const deployed: string[] = [];
      for (const file of pakFiles) {
        const dest = path.join(modPakDir, path.basename(file));
        const res = await copyFileWithElevation(file, dest);
        if (res.ok) deployed.push(dest);
      }
      mod.deployedFiles = deployed;
      return modPakDir;
    } else {
      const filesToRemove =
        mod.deployedFiles && mod.deployedFiles.length > 0
          ? mod.deployedFiles
          : getAllFilesRecursive(mod.sourcePath, 3)
              .filter((f) => /\.(pak|utoc|ucas)$/i.test(f))
              .map((f) => path.join(modPakDir, path.basename(f)));
      for (const dest of filesToRemove) {
        await removePathWithElevation(dest);
      }
      // Remove per-mod subfolder under ~mods cleanly
      await removePathWithElevation(modPakDir);
      mod.deployedFiles = [];
      return undefined;
    }
  }

  if (mod.format === 'win64-asi') {
    const win64OrigBackupRoot = path.join(getBackupsDir(), 'win64-orig', mod.id);
    const nestedWin64 = path.join(mod.sourcePath, 'Binaries', 'Win64');
    const deployRoot = fs.existsSync(nestedWin64) ? nestedWin64 : mod.sourcePath;

    const isDocFile = (name: string) =>
      /^(readme|license|changelog|credits)/i.test(name) || /\.(md|txt|pdf|url|html)$/i.test(name);

    const isDeployableWin64File = (relPath: string): boolean => {
      const base = path.basename(relPath);
      if (isDocFile(base)) return false;
      if (isProtectedWin64File(base)) return false;
      if (/\.(asi|dll|ini|json|toml|cfg|yaml|yml)$/i.test(base)) return true;
      if (/^plugins[\\/]/i.test(relPath)) return true;
      return false;
    };

    if (enabled) {
      const candidates = getAllFilesRecursive(deployRoot, 4);
      const deployed: string[] = [];
      for (const file of candidates) {
        const rel = path.relative(deployRoot, file);
        if (!isDeployableWin64File(rel)) continue;
        const dest = path.join(cfg.win64PluginsPath, rel);
        // Back up any existing non-protected file before overwriting
        if (fs.existsSync(dest)) {
          const origBackup = path.join(win64OrigBackupRoot, rel);
          if (!fs.existsSync(origBackup)) {
            try {
              ensureDirSync(path.dirname(origBackup));
              fs.copyFileSync(dest, origBackup);
            } catch {
              // ignore backup copy errors
            }
          }
        }
        const res = await copyFileWithElevation(file, dest);
        if (res.ok) deployed.push(dest);
      }
      mod.deployedFiles = deployed;
      return cfg.win64PluginsPath;
    } else {
      const filesToRemove =
        mod.deployedFiles && mod.deployedFiles.length > 0
          ? mod.deployedFiles
          : getAllFilesRecursive(deployRoot, 4)
              .filter((f) => isDeployableWin64File(path.relative(deployRoot, f)))
              .map((f) => path.join(cfg.win64PluginsPath, path.relative(deployRoot, f)));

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
    thumbnailUrl?: string;
  }
): Promise<ModItem> {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const roster = getFullRoster(cfg.customCharacters);

  ensureDirSync(cfg.managedLibraryPath);
  const tempRoot = path.join(getTempDir(), `extract-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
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

    let folderName = sanitizeFolderName(baseDisplayName);
    let destDir = path.join(cfg.managedLibraryPath, folderName);
    if (fs.existsSync(destDir)) {
      folderName = `${folderName}_${Date.now().toString(36)}`;
      destDir = path.join(cfg.managedLibraryPath, folderName);
    }

    copyDirectorySync(contentRoot, destDir);

    const modId = `mod-${crypto.randomBytes(6).toString('hex')}`;
    const format = detectModFormat(destDir);
    const { shaderHashes, iniKeybinds } = parseModIniFiles(modId, destDir);
    const sizeBytes = calculateDirSize(destDir);

    let resolvedCharId = characterId;
    let resolvedCategory: ModCategoryTab = 'system';
    if (resolvedCharId) {
      const found = roster.find((c) => c.id === resolvedCharId);
      resolvedCategory = found?.category || 'characters';
    } else {
      const internalAssets = getInternalAssetBasenames(destDir);
      const guess = detectCharacterForText(
        `${baseDisplayName} ${folderName} ${internalAssets}`,
        roster
      );
      resolvedCharId = guess.characterId;
      resolvedCategory = guess.category;
    }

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
      favorite: false,
      locked: false,
      sizeBytes,
      tags: [
        format === 'xxmi' ? 'XXMI' : format === 'ue5-pak' ? 'UE5 PAK' : format === 'win64-asi' ? 'Win64 ASI' : 'Mod',
        ...(meta?.gbModId ? ['GameBanana'] : []),
      ],
      author: meta?.authorName,
      gbModId: meta?.gbModId,
      thumbnailUrl: meta?.thumbnailUrl || findLocalPreviewImage(destDir),
      shaderHashes,
      iniKeybinds,
      hasBackup: false,
      installedAt: now,
      updatedAt: now,
    };

    newMod.deployedPath = await deployModFiles(newMod, true, cfg);
    db.mods.unshift(newMod);
    saveLibraryDb(db);

    const snapshot: LibrarySnapshot = {
      mods: db.mods,
      presets: db.presets,
      clashes: computeClashes(db.mods),
    };
    notifyLibraryUpdated(snapshot);

    if (cfg.autoReloadOnToggle && format === 'xxmi') {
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
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const mod = db.mods.find((m) => m.id === modId);
  if (!mod) return buildSnapshot(cfg);

  mod.enabled = enabled;
  mod.deployedPath = await deployModFiles(mod, enabled, cfg);
  mod.updatedAt = new Date().toISOString();
  saveLibraryDb(db);

  const snapshot: LibrarySnapshot = {
    mods: db.mods,
    presets: db.presets,
    clashes: computeClashes(db.mods),
  };
  notifyLibraryUpdated(snapshot);

  if (cfg.autoReloadOnToggle && mod.format === 'xxmi') {
    void triggerF10Reload(cfg.reloadKeyMode);
  }
  return snapshot;
}

export async function disableAllMods(): Promise<LibrarySnapshot> {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  for (const mod of db.mods) {
    if (mod.enabled && !mod.locked) {
      mod.enabled = false;
      mod.deployedPath = await deployModFiles(mod, false, cfg);
      mod.updatedAt = new Date().toISOString();
    }
  }
  saveLibraryDb(db);
  const snapshot: LibrarySnapshot = {
    mods: db.mods,
    presets: db.presets,
    clashes: computeClashes(db.mods),
  };
  notifyLibraryUpdated(snapshot);
  if (cfg.autoReloadOnToggle) {
    void triggerF10Reload(cfg.reloadKeyMode);
  }
  return snapshot;
}

export async function randomizeMods(): Promise<LibrarySnapshot> {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);

  // Group unlocked character mods by characterId and pick 1 random mod per character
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
      const shouldEnable = i === winnerIdx;
      if (list[i].enabled !== shouldEnable) {
        list[i].enabled = shouldEnable;
        list[i].deployedPath = await deployModFiles(list[i], shouldEnable, cfg);
        list[i].updatedAt = new Date().toISOString();
      }
    }
  }

  saveLibraryDb(db);
  const snapshot: LibrarySnapshot = {
    mods: db.mods,
    presets: db.presets,
    clashes: computeClashes(db.mods),
  };
  notifyLibraryUpdated(snapshot);
  if (cfg.autoReloadOnToggle) {
    void triggerF10Reload(cfg.reloadKeyMode);
  }
  return snapshot;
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
    // Move deployed junction/folder to the new character folder if XXMI
    if (mod.format === 'xxmi' || mod.format === 'unknown') {
      if (mod.enabled || mod.deployedPath) {
        mod.deployedPath = await deployModFiles(mod, mod.enabled, cfg);
      }
    }
    mod.updatedAt = new Date().toISOString();
    saveLibraryDb(db);
  }
  const snapshot = buildSnapshot(cfg);
  notifyLibraryUpdated(snapshot);
  return snapshot;
}

export function updateModMeta(
  modId: string,
  patch: Partial<
    Pick<
      ModItem,
      | 'name'
      | 'favorite'
      | 'locked'
      | 'tags'
      | 'author'
      | 'version'
      | 'notes'
      | 'characterId'
      | 'category'
    >
  >
): LibrarySnapshot {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const mod = db.mods.find((m) => m.id === modId);
  if (mod) {
    Object.assign(mod, patch, { updatedAt: new Date().toISOString() });
    saveLibraryDb(db);
  }
  const snapshot = buildSnapshot(cfg);
  notifyLibraryUpdated(snapshot);
  return snapshot;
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
    if (mod.enabled) {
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

export function autoSortUnassigned(): { moved: number; snapshot: LibrarySnapshot } {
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

  if (cfg.autoReloadOnToggle && mod.enabled) {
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

  if (cfg.autoReloadOnToggle && mod.enabled) {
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
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const preset = db.presets.find((p) => p.id === presetId);
  if (!preset) return buildSnapshot(cfg);

  const targetSet = new Set(preset.enabledModIds);
  for (const mod of db.mods) {
    if (mod.locked) continue;
    const shouldEnable = targetSet.has(mod.id);
    if (mod.enabled !== shouldEnable) {
      mod.enabled = shouldEnable;
      mod.deployedPath = await deployModFiles(mod, shouldEnable, cfg);
      mod.updatedAt = new Date().toISOString();
    }
  }
  saveLibraryDb(db);
  const snapshot = buildSnapshot(cfg);
  notifyLibraryUpdated(snapshot);
  if (cfg.autoReloadOnToggle) {
    void triggerF10Reload(cfg.reloadKeyMode);
  }
  return snapshot;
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
      headers: { 'User-Agent': 'Silverium/1.0.0' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      if (res.status === 404) {
        return {
          ok: true,
          added: 0,
          updated: 0,
          message: 'Silverium roster & definitions are up to date (v1.0.0).',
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

    // Optional fallback check to GitHub Releases API if latestVersion wasn't in cloud-db.json
    if (!latestRemoteVersion) {
      try {
        const relRes = await fetch(
          'https://api.github.com/repos/Three2001/Silverium/releases/latest',
          {
            headers: {
              Accept: 'application/vnd.github+json',
              'User-Agent': 'Silverium/1.0.0',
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
        // ignore optional GitHub release check errors
      }
    }

    const patch: Partial<SilveriumConfig> = {
      customCharacters: Array.from(byId.values()),
    };
    if (cloudSupporters) patch.cloudSupporters = cloudSupporters;
    if (latestRemoteVersion) patch.latestRemoteVersion = latestRemoteVersion;
    if (latestReleaseUrl) patch.latestReleaseUrl = latestReleaseUrl;

    const nextConfig = saveConfig(patch);
    return {
      ok: true,
      added,
      updated,
      message: `Synced Cloud DB: ${added} added, ${updated} updated${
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

``

## FILE: \electron/services/storage.ts
``ts
import { app } from 'electron';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ModItem, ModPreset, SilveriumConfig } from '../../src/shared/types';
import { SILVERIUM_BRANDING } from '../../src/shared/branding';

const execFileAsync = promisify(execFile);

export interface LibraryDbSchema {
  mods: ModItem[];
  presets: ModPreset[];
  seeded?: boolean;
}

const DEFAULT_LAUNCHER_ROOT = 'C:\\Program Files\\SilverPalaceLauncherGlobal';

const LEGACY_SEED_MOD_IDS = new Set([
  'seed-cinderella-ballgown',
  'seed-cinderella-corset',
  'seed-detective-trenchcoat',
  'seed-nocturnal-ui-pak',
]);

const LEGACY_SEED_PRESET_IDS = new Set(['preset-victorian-gala']);

const LEGACY_SEED_FOLDERS = [
  'Cinderella_Midnight_Ballgown_XXMI',
  'Cinderella_Ashen_Corset_XXMI',
  'Detective_Gothic_Trenchcoat_XXMI',
  'Nocturnal_UI_Clarity_UE5_PAK',
];

export function getSilveriumRoot(): string {
  try {
    return path.join(app.getPath('appData'), 'Silverium');
  } catch {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'Silverium');
  }
}

export function getConfigPath(): string {
  return path.join(getSilveriumRoot(), 'config.json');
}

export function getLibraryDbPath(): string {
  return path.join(getSilveriumRoot(), 'library-db.json');
}

export function getBackupsDir(): string {
  return path.join(getSilveriumRoot(), 'Backups');
}

export function getThumbnailsDir(): string {
  return path.join(getSilveriumRoot(), 'Thumbnails');
}

export function getTempDir(): string {
  return path.join(getSilveriumRoot(), 'Temp');
}

export function ensureDirSync(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

export function atomicWriteJsonSync(filePath: string, data: unknown): void {
  ensureDirSync(path.dirname(filePath));
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

export function toMediaUrl(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  return `silverium-media://local/${encodeURI(normalized)}`;
}

export function fromMediaUrl(mediaUrl: string): string | null {
  try {
    if (!mediaUrl.startsWith('silverium-media://')) return null;
    const parsed = new URL(mediaUrl);
    let raw = decodeURIComponent(parsed.pathname);
    // Strip leading slash before Windows drive letter e.g. /C:/Users/...
    if (/^\/[A-Za-z]:\//.test(raw)) {
      raw = raw.slice(1);
    }
    return path.normalize(raw);
  } catch {
    return null;
  }
}

export function getBundled7zPath(): string | null {
  const direct = path.join(DEFAULT_LAUNCHER_ROOT, '1.2.8.2345', '7z.exe');
  if (fs.existsSync(direct)) return direct;

  if (fs.existsSync(DEFAULT_LAUNCHER_ROOT)) {
    try {
      const entries = fs.readdirSync(DEFAULT_LAUNCHER_ROOT, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          const candidate = path.join(DEFAULT_LAUNCHER_ROOT, entry.name, '7z.exe');
          if (fs.existsSync(candidate)) return candidate;
        }
      }
    } catch {
      // ignore permission errors
    }
  }
  return null;
}

function findFirstExisting(candidates: string[], fallback: string): string {
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // ignore
    }
  }
  return fallback;
}

function getExistingWindowsDrives(): string[] {
  const letters: string[] = [];
  for (let code = 67; code <= 90; code++) {
    const drive = `${String.fromCharCode(code)}:`;
    try {
      if (fs.existsSync(`${drive}\\`)) {
        letters.push(drive);
      }
    } catch {
      // ignore inaccessible drives
    }
  }
  return letters.length > 0 ? letters : ['C:', 'D:', 'E:', 'F:'];
}

function deriveSiblingGamePaths(
  inputPath: string
): Partial<
  Pick<
    SilveriumConfig,
    | 'launcherPath'
    | 'gameClientExePath'
    | 'shippingExePath'
    | 'ue5PakModsPath'
    | 'win64PluginsPath'
    | 'ue5ConfigDir'
  >
> {
  if (!inputPath) return {};
  const cleaned = path.resolve(inputPath);
  const startDir = fs.existsSync(cleaned) && fs.statSync(cleaned).isFile()
    ? path.dirname(cleaned)
    : cleaned;

  // Walk up to 5 parent levels to locate either SilverPalaceLauncherGlobal or Silver Palace root
  const rootsToProbe = new Set<string>();
  let cursor = startDir;
  for (let i = 0; i < 6; i++) {
    rootsToProbe.add(cursor);
    rootsToProbe.add(path.join(cursor, 'Silver Palace'));
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }

  let gameRoot: string | null = null;
  let launcherExe: string | undefined;

  for (const dir of rootsToProbe) {
    if (!launcherExe && fs.existsSync(path.join(dir, 'Launcher.exe'))) {
      launcherExe = path.join(dir, 'Launcher.exe');
    }
    if (
      !gameRoot &&
      (fs.existsSync(path.join(dir, 'SilverPalaceClient.exe')) ||
        fs.existsSync(
          path.join(dir, 'SilverPalace', 'Binaries', 'Win64', 'SilverPalaceClient-Win64-Shipping.exe')
        ) ||
        fs.existsSync(path.join(dir, 'SilverPalace', 'Content', 'Paks')))
    ) {
      gameRoot = dir;
    }
  }

  if (!gameRoot && !launcherExe) return {};

  const result: Partial<
    Pick<
      SilveriumConfig,
      | 'launcherPath'
      | 'gameClientExePath'
      | 'shippingExePath'
      | 'ue5PakModsPath'
      | 'win64PluginsPath'
      | 'ue5ConfigDir'
    >
  > = {};

  if (launcherExe) result.launcherPath = launcherExe;
  if (gameRoot) {
    const clientExe = path.join(gameRoot, 'SilverPalaceClient.exe');
    const shippingExe = path.join(
      gameRoot,
      'SilverPalace',
      'Binaries',
      'Win64',
      'SilverPalaceClient-Win64-Shipping.exe'
    );
    const paksMods = path.join(gameRoot, 'SilverPalace', 'Content', 'Paks', '~mods');
    const win64Dir = path.join(gameRoot, 'SilverPalace', 'Binaries', 'Win64');
    const ue5Cfg = path.join(gameRoot, 'SilverPalace', 'Saved', 'Config', 'WindowsClient');

    result.gameClientExePath = clientExe;
    result.shippingExePath = shippingExe;
    result.ue5PakModsPath = paksMods;
    result.win64PluginsPath = win64Dir;
    if (fs.existsSync(ue5Cfg)) {
      result.ue5ConfigDir = ue5Cfg;
    }
  }
  return result;
}

export function locateGameRoot(folderOrExePath: string): SilveriumConfig {
  const current = loadConfig();
  const derived = deriveSiblingGamePaths(folderOrExePath);
  return saveConfig(derived);
}

export function detectSilverPalacePaths(
  existing?: Partial<SilveriumConfig>
): SilveriumConfig {
  const root = getSilveriumRoot();
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const localAppData =
    process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');

  const drives = getExistingWindowsDrives();
  const gameBases: string[] = [];
  const launcherBases: string[] = [];
  for (const d of drives) {
    launcherBases.push(
      path.join(d, 'Program Files', 'SilverPalaceLauncherGlobal'),
      path.join(d, 'SilverPalaceLauncherGlobal'),
      path.join(d, 'Games', 'SilverPalaceLauncherGlobal')
    );
    gameBases.push(
      path.join(d, 'Program Files', 'SilverPalaceLauncherGlobal', 'Silver Palace'),
      path.join(d, 'SilverPalaceLauncherGlobal', 'Silver Palace'),
      path.join(d, 'Silver Palace'),
      path.join(d, 'Games', 'Silver Palace'),
      path.join(d, 'Games', 'SilverPalaceLauncherGlobal', 'Silver Palace')
    );
  }

  const launcherCandidates = launcherBases.map((b) => path.join(b, 'Launcher.exe'));
  const clientCandidates = gameBases.map((b) => path.join(b, 'SilverPalaceClient.exe'));
  const shippingCandidates = gameBases.map((b) =>
    path.join(b, 'SilverPalace', 'Binaries', 'Win64', 'SilverPalaceClient-Win64-Shipping.exe')
  );
  const paksCandidates = gameBases.map((b) =>
    path.join(b, 'SilverPalace', 'Content', 'Paks', '~mods')
  );
  const win64PluginsCandidates = gameBases.map((b) =>
    path.join(b, 'SilverPalace', 'Binaries', 'Win64')
  );
  const ue5ConfigCandidates = [
    ...gameBases.map((b) =>
      path.join(b, 'SilverPalace', 'Saved', 'Config', 'WindowsClient')
    ),
    path.join(localAppData, 'SilverPalace', 'Saved', 'Config', 'WindowsClient'),
  ];
  const xxmiLauncherCandidates = [
    path.join(appData, 'XXMI Launcher', 'Resources', 'Bin', 'XXMI Launcher.exe'),
    path.join(localAppData, 'XXMI Launcher', 'Resources', 'Bin', 'XXMI Launcher.exe'),
    path.join(appData, 'XXMI Launcher', 'XXMI Launcher.exe'),
    path.join(os.homedir(), 'XXMI Launcher', 'Resources', 'Bin', 'XXMI Launcher.exe'),
  ];
  const xxmiRootExists = fs.existsSync(path.join(appData, 'XXMI Launcher'));
  const preferredXxmiMods = path.join(appData, 'XXMI Launcher', 'SPMI', 'Mods');
  const xxmiCandidates = [
    preferredXxmiMods,
    path.join(localAppData, 'XXMI Launcher', 'SPMI', 'Mods'),
    path.join(os.homedir(), 'XXMI Launcher', 'SPMI', 'Mods'),
    path.join(root, 'XXMI-Mods'),
  ];

  const defaultManagedLibrary = path.join(root, 'Library');
  const defaultXxmiMods = xxmiRootExists ? preferredXxmiMods : path.join(root, 'XXMI-Mods');
  ensureDirSync(defaultManagedLibrary);
  ensureDirSync(defaultXxmiMods);
  ensureDirSync(getBackupsDir());
  ensureDirSync(getThumbnailsDir());
  ensureDirSync(getTempDir());

  // Pre-create clean ZZZ Mod Hub style category folders inside XXMI Mods dir
  for (const catDir of [
    'Playable Characters',
    'NPCs',
    'Weapons & Relics',
    'UI & System',
    'Unassigned',
  ]) {
    try {
      ensureDirSync(path.join(defaultXxmiMods, catDir));
    } catch {
      // ignore if unwritable
    }
  }

  const detectedXxmiLauncherExe = findFirstExisting(
    existing?.xxmiLauncherExePath
      ? [existing.xxmiLauncherExePath, ...xxmiLauncherCandidates]
      : xxmiLauncherCandidates,
    xxmiLauncherCandidates[0]
  );

  // Normalize legacy win64PluginsPath ending with \Plugins
  let normalizedExistingWin64 = existing?.win64PluginsPath;
  if (normalizedExistingWin64 && /[\\/]plugins$/i.test(normalizedExistingWin64)) {
    normalizedExistingWin64 = path.dirname(normalizedExistingWin64);
  }

  // Migrate legacy %APPDATA%\Silverium\XXMI-Mods if real XXMI Launcher is installed
  let normalizedExistingXxmiMods = existing?.xxmiModsPath;
  if (
    xxmiRootExists &&
    normalizedExistingXxmiMods &&
    path.resolve(normalizedExistingXxmiMods).toLowerCase() ===
      path.resolve(path.join(root, 'XXMI-Mods')).toLowerCase()
  ) {
    normalizedExistingXxmiMods = preferredXxmiMods;
  }

  // Migrate legacy cloudDbUrl from placeholder silverium-hub/silverium-roster to official Three2001/Silverium repo
  let normalizedCloudDbUrl = existing?.cloudDbUrl || SILVERIUM_BRANDING.defaultCloudDbUrl;
  if (normalizedCloudDbUrl.includes('silverium-hub/silverium-roster')) {
    normalizedCloudDbUrl = SILVERIUM_BRANDING.defaultCloudDbUrl;
  }

  const detected: SilveriumConfig = {
    launcherPath: findFirstExisting(
      existing?.launcherPath ? [existing.launcherPath, ...launcherCandidates] : launcherCandidates,
      launcherCandidates[0]
    ),
    gameClientExePath: findFirstExisting(
      existing?.gameClientExePath
        ? [existing.gameClientExePath, ...clientCandidates]
        : clientCandidates,
      clientCandidates[0]
    ),
    shippingExePath: findFirstExisting(
      existing?.shippingExePath
        ? [existing.shippingExePath, ...shippingCandidates]
        : shippingCandidates,
      shippingCandidates[0]
    ),
    xxmiLauncherExePath: detectedXxmiLauncherExe,
    xxmiModsPath: findFirstExisting(
      normalizedExistingXxmiMods
        ? [normalizedExistingXxmiMods, ...xxmiCandidates]
        : xxmiCandidates,
      defaultXxmiMods
    ),
    ue5PakModsPath: findFirstExisting(
      existing?.ue5PakModsPath ? [existing.ue5PakModsPath, ...paksCandidates] : paksCandidates,
      paksCandidates[0]
    ),
    win64PluginsPath: findFirstExisting(
      normalizedExistingWin64
        ? [normalizedExistingWin64, ...win64PluginsCandidates]
        : win64PluginsCandidates,
      win64PluginsCandidates[0]
    ),
    ue5ConfigDir: findFirstExisting(
      existing?.ue5ConfigDir
        ? [existing.ue5ConfigDir, ...ue5ConfigCandidates]
        : ue5ConfigCandidates,
      ue5ConfigCandidates[0]
    ),
    managedLibraryPath: existing?.managedLibraryPath || defaultManagedLibrary,
    deployMethod: existing?.deployMethod || 'junction',
    autoReloadOnToggle: existing?.autoReloadOnToggle ?? true,
    reloadKeyMode: existing?.reloadKeyMode || 'postmessage',
    nsfwMode: existing?.nsfwMode || 'blur',
    cloudDbUrl: normalizedCloudDbUrl,
    customCharacters: Array.isArray(existing?.customCharacters)
      ? existing.customCharacters
      : [],
    appliedUe5Tweaks: Array.isArray(existing?.appliedUe5Tweaks)
      ? existing.appliedUe5Tweaks
      : [],
    ...(existing?.cloudSupporters ? { cloudSupporters: existing.cloudSupporters } : {}),
    ...(existing?.latestRemoteVersion ? { latestRemoteVersion: existing.latestRemoteVersion } : {}),
    ...(existing?.latestReleaseUrl ? { latestReleaseUrl: existing.latestReleaseUrl } : {}),
    preferredLaunchTarget: existing?.preferredLaunchTarget || 'auto',
    customLaunchArgs: existing?.customLaunchArgs ?? '',
    discordRpcEnabled: existing?.discordRpcEnabled ?? true,
    overlayEnabled: existing?.overlayEnabled ?? true,
    overlayHotkey: existing?.overlayHotkey || '+',
    overlayOpacity: typeof existing?.overlayOpacity === 'number' ? existing.overlayOpacity : 0.9,
    ...(existing?.overlayBounds ? { overlayBounds: existing.overlayBounds } : {}),
  };

  return detected;
}

export function loadConfig(): SilveriumConfig {
  const cfgPath = getConfigPath();
  if (fs.existsSync(cfgPath)) {
    try {
      const raw = fs.readFileSync(cfgPath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<SilveriumConfig>;
      const merged = detectSilverPalacePaths(parsed);
      // Persist automatic migrations (e.g. Win64 path, XXMI Launcher path, SPMI\Mods, cloudDbUrl)
      if (
        parsed.win64PluginsPath !== merged.win64PluginsPath ||
        parsed.xxmiModsPath !== merged.xxmiModsPath ||
        parsed.xxmiLauncherExePath !== merged.xxmiLauncherExePath ||
        parsed.cloudDbUrl !== merged.cloudDbUrl
      ) {
        atomicWriteJsonSync(cfgPath, merged);
      }
      return merged;
    } catch {
      // fall through to fresh detection
    }
  }
  const fresh = detectSilverPalacePaths();
  atomicWriteJsonSync(cfgPath, fresh);
  return fresh;
}

export function saveConfig(partial: Partial<SilveriumConfig>): SilveriumConfig {
  const current = loadConfig();
  const next: SilveriumConfig = {
    ...current,
    ...partial,
  };

  // Automatic sibling path cascading when user picks a custom game drive/exe
  const triggerPath =
    partial.shippingExePath || partial.gameClientExePath || partial.launcherPath;
  if (triggerPath && fs.existsSync(triggerPath)) {
    const derived = deriveSiblingGamePaths(triggerPath);
    const shouldCascade = (currentVal: string | undefined, incomingVal: string | undefined) =>
      Boolean(incomingVal) && (!currentVal || !fs.existsSync(currentVal));

    if (!partial.gameClientExePath && shouldCascade(next.gameClientExePath, derived.gameClientExePath)) {
      next.gameClientExePath = derived.gameClientExePath!;
    }
    if (!partial.shippingExePath && shouldCascade(next.shippingExePath, derived.shippingExePath)) {
      next.shippingExePath = derived.shippingExePath!;
    }
    if (!partial.ue5PakModsPath && derived.ue5PakModsPath && (!next.ue5PakModsPath || !fs.existsSync(path.dirname(next.ue5PakModsPath)))) {
      next.ue5PakModsPath = derived.ue5PakModsPath;
    }
    if (!partial.win64PluginsPath && shouldCascade(next.win64PluginsPath, derived.win64PluginsPath)) {
      next.win64PluginsPath = derived.win64PluginsPath!;
    }
    if (!partial.ue5ConfigDir && shouldCascade(next.ue5ConfigDir, derived.ue5ConfigDir)) {
      next.ue5ConfigDir = derived.ue5ConfigDir!;
    }
    if (!partial.launcherPath && shouldCascade(next.launcherPath, derived.launcherPath)) {
      next.launcherPath = derived.launcherPath!;
    }
  }

  atomicWriteJsonSync(getConfigPath(), next);
  return next;
}

function safeRemovePath(targetPath: string): void {
  try {
    if (!fs.existsSync(targetPath)) return;
    const stat = fs.lstatSync(targetPath);
    if (stat.isSymbolicLink()) {
      fs.unlinkSync(targetPath);
    } else {
      fs.rmSync(targetPath, { recursive: true, force: true });
    }
  } catch {
    // ignore cleanup errors
  }
}

function cleanupLegacyDemoSeedFiles(config: SilveriumConfig): void {
  const dirsToCheck = [
    config.managedLibraryPath,
    config.xxmiModsPath,
    path.join(config.xxmiModsPath, 'Playable Characters', 'Cinderella'),
    path.join(config.xxmiModsPath, 'Playable Characters', 'The Detective (Female)'),
    path.join(config.xxmiModsPath, 'UI & System'),
    path.join(config.xxmiModsPath, 'Unassigned'),
  ].filter(Boolean);

  for (const dir of dirsToCheck) {
    for (const folder of LEGACY_SEED_FOLDERS) {
      safeRemovePath(path.join(dir, folder));
      safeRemovePath(path.join(dir, `DISABLED ${folder}`));
      safeRemovePath(path.join(dir, `DISABLED_${folder}`));
    }
  }

  safeRemovePath(path.join(getBackupsDir(), 'seed-cinderella-ballgown'));
}

export function loadLibraryDb(config: SilveriumConfig): LibraryDbSchema {
  const dbPath = getLibraryDbPath();
  ensureDirSync(config.managedLibraryPath);
  ensureDirSync(getBackupsDir());

  if (fs.existsSync(dbPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(dbPath, 'utf-8')) as LibraryDbSchema;
      const rawMods = Array.isArray(parsed.mods) ? parsed.mods : [];
      const rawPresets = Array.isArray(parsed.presets) ? parsed.presets : [];

      const hasLegacySeed =
        rawMods.some(
          (m) => LEGACY_SEED_MOD_IDS.has(m.id) || LEGACY_SEED_FOLDERS.includes(m.folderName)
        ) || rawPresets.some((p) => LEGACY_SEED_PRESET_IDS.has(p.id));

      if (hasLegacySeed) {
        const cleanedMods = rawMods.filter(
          (m) => !LEGACY_SEED_MOD_IDS.has(m.id) && !LEGACY_SEED_FOLDERS.includes(m.folderName)
        );
        const cleanedPresets = rawPresets.filter((p) => !LEGACY_SEED_PRESET_IDS.has(p.id));
        cleanupLegacyDemoSeedFiles(config);
        const cleanedDb: LibraryDbSchema = {
          mods: cleanedMods,
          presets: cleanedPresets,
          seeded: false,
        };
        atomicWriteJsonSync(dbPath, cleanedDb);
        return cleanedDb;
      }

      return {
        mods: rawMods,
        presets: rawPresets,
        seeded: false,
      };
    } catch {
      // fall through to clean empty library
    }
  }

  // Fresh public install: 0 fake mods, 0 fake presets
  cleanupLegacyDemoSeedFiles(config);
  const emptyDb: LibraryDbSchema = { mods: [], presets: [], seeded: false };
  atomicWriteJsonSync(dbPath, emptyDb);
  return emptyDb;
}

export function saveLibraryDb(db: LibraryDbSchema): void {
  atomicWriteJsonSync(getLibraryDbPath(), { ...db, seeded: false });
}

export function isPermissionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as NodeJS.ErrnoException).code;
  return code === 'EPERM' || code === 'EACCES';
}

export async function runElevatedPowerShell(
  psScriptBody: string
): Promise<{ ok: boolean; error?: string }> {
  const tempDir = getTempDir();
  ensureDirSync(tempDir);
  const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const scriptPath = path.join(tempDir, `uac-${stamp}.ps1`);
  const statusPath = path.join(tempDir, `uac-${stamp}.status`);

  const wrapped = `
$ErrorActionPreference = 'Stop'
try {
${psScriptBody}
  Set-Content -Path '${statusPath.replace(/'/g, "''")}' -Value 'OK' -Encoding UTF8
} catch {
  Set-Content -Path '${statusPath.replace(/'/g, "''")}' -Value ("ERR:" + $_.Exception.Message) -Encoding UTF8
  exit 1
}
`;

  fs.writeFileSync(scriptPath, wrapped, 'utf-8');
  try {
    const escapedScript = scriptPath.replace(/'/g, "''");
    const cmd = `Start-Process powershell -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','${escapedScript}' -Verb RunAs -Wait`;
    await execFileAsync('powershell.exe', ['-NoProfile', '-Command', cmd], {
      windowsHide: true,
    });

    if (fs.existsSync(statusPath)) {
      const status = fs.readFileSync(statusPath, 'utf-8').trim();
      if (status === 'OK') return { ok: true };
      return { ok: false, error: status.replace(/^ERR:/, '') || 'Elevated helper failed' };
    }
    return { ok: false, error: 'UAC elevation was cancelled or did not complete.' };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    try {
      if (fs.existsSync(scriptPath)) fs.unlinkSync(scriptPath);
      if (fs.existsSync(statusPath)) fs.unlinkSync(statusPath);
    } catch {
      // ignore cleanup errors
    }
  }
}

export async function writeFileWithElevation(
  targetPath: string,
  content: string
): Promise<{ ok: boolean; elevated: boolean; error?: string }> {
  try {
    ensureDirSync(path.dirname(targetPath));
    fs.writeFileSync(targetPath, content, 'utf-8');
    return { ok: true, elevated: false };
  } catch (err) {
    if (!isPermissionError(err)) {
      return {
        ok: false,
        elevated: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
    const tempDir = getTempDir();
    ensureDirSync(tempDir);
    const stagingPath = path.join(tempDir, `stage-${Date.now()}.tmp`);
    fs.writeFileSync(stagingPath, content, 'utf-8');
    const dirEsc = path.dirname(targetPath).replace(/'/g, "''");
    const srcEsc = stagingPath.replace(/'/g, "''");
    const dstEsc = targetPath.replace(/'/g, "''");
    const res = await runElevatedPowerShell(`
      New-Item -ItemType Directory -Path '${dirEsc}' -Force | Out-Null
      Copy-Item -Path '${srcEsc}' -Destination '${dstEsc}' -Force
    `);
    try {
      fs.unlinkSync(stagingPath);
    } catch {
      // ignore
    }
    return { ok: res.ok, elevated: true, error: res.error };
  }
}

export async function copyFileWithElevation(
  srcPath: string,
  destPath: string
): Promise<{ ok: boolean; elevated: boolean; error?: string }> {
  try {
    ensureDirSync(path.dirname(destPath));
    fs.copyFileSync(srcPath, destPath);
    return { ok: true, elevated: false };
  } catch (err) {
    if (!isPermissionError(err)) {
      return {
        ok: false,
        elevated: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
    const dirEsc = path.dirname(destPath).replace(/'/g, "''");
    const srcEsc = srcPath.replace(/'/g, "''");
    const dstEsc = destPath.replace(/'/g, "''");
    const res = await runElevatedPowerShell(`
      New-Item -ItemType Directory -Path '${dirEsc}' -Force | Out-Null
      Copy-Item -Path '${srcEsc}' -Destination '${dstEsc}' -Force
    `);
    return { ok: res.ok, elevated: true, error: res.error };
  }
}

export async function removePathWithElevation(
  targetPath: string
): Promise<{ ok: boolean; elevated: boolean; error?: string }> {
  if (!fs.existsSync(targetPath)) return { ok: true, elevated: false };
  try {
    fs.rmSync(targetPath, { recursive: true, force: true });
    return { ok: true, elevated: false };
  } catch (err) {
    if (!isPermissionError(err)) {
      return {
        ok: false,
        elevated: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
    const dstEsc = targetPath.replace(/'/g, "''");
    const res = await runElevatedPowerShell(`
      if (Test-Path -LiteralPath '${dstEsc}') {
        Remove-Item -LiteralPath '${dstEsc}' -Recurse -Force
      }
    `);
    return { ok: res.ok, elevated: true, error: res.error };
  }
}

``

## FILE: \electron/services/liveReload.ts
``ts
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


``

## FILE: \src/shared/types.ts
``ts
export type NavTab = 'library' | 'discover' | 'live' | 'settings';

export type ModdingMode = 'safe' | 'hybrid' | 'xxmi-only';

export type LaunchTarget = 'auto' | 'launcher' | 'aurora' | 'xxmi' | 'client';

export type ModFormat = 'xxmi' | 'ue5-pak' | 'win64-asi' | 'unknown';

export type ModCategoryTab = 'characters' | 'npcs' | 'weapons' | 'system';

export type ReactorAttribute =
  | 'Ignis'
  | 'Glacies'
  | 'Radiatio'
  | 'Alba'
  | 'Gravitas'
  | 'Fulmen'
  | 'Ferrugo'
  | 'Neutral';

export interface CharacterDef {
  id: string;
  name: string;
  title: string;
  attribute: ReactorAttribute;
  rarity: 5 | 4;
  role: string;
  faction: string;
  aliases: string[];
  category: ModCategoryTab;
  accentColor: string;
  avatarUrl?: string;
  isCustom?: boolean;
}

export interface ModIniKeybind {
  id: string;
  fileRelPath: string;
  section: string;
  key: string;
  back?: string;
  vars: Record<string, string>;
  activeValue?: string;
}

export interface ModItem {
  id: string;
  name: string;
  folderName: string;
  sourcePath: string;
  deployedPath?: string;
  deployedFiles?: string[];
  characterId: string;
  category: ModCategoryTab;
  format: ModFormat;
  enabled: boolean;
  suspendedByMode?: boolean;
  favorite: boolean;
  locked: boolean;
  sizeBytes: number;
  tags: string[];
  author?: string;
  version?: string;
  gbModId?: number;
  thumbnailUrl?: string;
  shaderHashes: string[];
  iniKeybinds: ModIniKeybind[];
  hasBackup: boolean;
  backupDate?: string;
  installedAt: string;
  updatedAt: string;
  notes?: string;
}

export interface ModClash {
  modIds: string[];
  reason: 'shader-hash' | 'same-character' | 'file-collision';
  detail: string;
}

export interface ModPreset {
  id: string;
  name: string;
  description?: string;
  enabledModIds: string[];
  createdAt: string;
}

export interface SilveriumConfig {
  launcherPath: string;
  xxmiLauncherExePath?: string;
  gameClientExePath: string;
  shippingExePath: string;
  xxmiModsPath: string;
  ue5PakModsPath: string;
  win64PluginsPath: string;
  ue5ConfigDir: string;
  managedLibraryPath: string;
  deployMethod: 'junction' | 'disabled-prefix';
  autoReloadOnToggle: boolean;
  reloadKeyMode: 'postmessage' | 'sendinput';
  nsfwMode: 'blur' | 'hide' | 'show';
  cloudDbUrl: string;
  customCharacters: CharacterDef[];
  appliedUe5Tweaks: string[];
  cloudSupporters?: Array<{ name: string; tier: string; since?: string }>;
  latestRemoteVersion?: string;
  latestReleaseUrl?: string;
  preferredLaunchTarget?: LaunchTarget;
  customLaunchArgs?: string;
  discordRpcEnabled?: boolean;
  overlayEnabled?: boolean;
  overlayHotkey?: string;
  overlayOpacity?: number;
  overlayBounds?: { x: number; y: number };
  moddingMode?: ModdingMode;
  pakDeployFolder?: '~mods' | 'AuroraMods' | 'both';
  auroraExePath?: string;
}

export interface PakLoaderStatus {
  auroraDetected: boolean;
  auroraExePath?: string;
  everlightActive: boolean;
  asiLoaderPresent: boolean;
  asiLoaderFile?: string;
  sigBypassPluginPresent: boolean;
  sigBypassPluginFile?: string;
  pakModsEnabled: number;
  canLoadUnsignedPaks: boolean;
  advice: string;
}

export interface GameLiveStatus {
  running: boolean;
  pid?: number;
  processName: string;
  pathsDetected: {
    launcher: boolean;
    shippingExe: boolean;
    xxmiMods: boolean;
    ue5Paks: boolean;
    ue5Config: boolean;
  };
  lastReloadAt?: number;
  spmiReady?: boolean;
  overlayOpen?: boolean;
  rpcConnected?: boolean;
  moddingMode?: ModdingMode;
  pakLoader?: PakLoaderStatus;
}

export interface GbCategory {
  id: number;
  name: string;
  itemCount: number;
  url?: string;
}

export interface GbModSummary {
  id: number;
  name: string;
  profileUrl: string;
  thumbnailUrl?: string;
  images: string[];
  authorName: string;
  authorAvatar?: string;
  categoryName: string;
  likeCount: number;
  viewCount: number;
  postCount: number;
  dateAdded: number;
  dateModified: number;
  isNsfw: boolean;
  wasFeatured: boolean;
  hasFiles: boolean;
  version?: string;
}

export interface GbFileEntry {
  id: number;
  fileName: string;
  filesize: number;
  downloadUrl: string;
  downloadCount: number;
  md5?: string;
  avResult?: string;
  dateAdded: number;
}

export interface GbModDetail extends GbModSummary {
  descriptionHtml: string;
  files: GbFileEntry[];
}

export interface DownloadProgressEvent {
  modId: number;
  fileId: number;
  modName: string;
  percent: number;
  status: 'downloading' | 'extracting' | 'installed' | 'error';
  error?: string;
}

export interface Ue5TweakPreset {
  id: string;
  title: string;
  subtitle: string;
  category: 'clarity' | 'performance' | 'framerate';
  risk: 'safe' | 'moderate';
  applied: boolean;
  cvars: Record<string, string>;
}

export interface LibrarySnapshot {
  mods: ModItem[];
  presets: ModPreset[];
  clashes: ModClash[];
}

export interface ModFixItemResult {
  modId: string;
  modName: string;
  fixed: boolean;
  actions: string[];
}

export interface ModFixReport {
  ok: boolean;
  checkedCount: number;
  fixedCount: number;
  results: ModFixItemResult[];
  summary: string;
}

export interface ModSubmeshPreview {
  name: string;
  vertexCount: number;
  triangleCount: number;
  positions: number[];
  normals: number[];
  indices: number[];
}

export interface ModTextureEntry {
  name: string;
  relPath: string;
  ext: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  format?: string;
  previewDataUrl?: string;
}

export interface IoStoreAssetEntry {
  path: string;
  sizeBytes: number;
  kind: 'texture' | 'mesh' | 'material' | 'animation' | 'other';
  overridesVanilla?: boolean;
  pixelFormat?: string;
  width?: number;
  height?: number;
}

export interface IoStoreSummary {
  containerFile: string;
  tocVersion: number;
  compression: string[];
  encrypted: boolean;
  signed: boolean;
  indexed: boolean;
  mountPoint: string;
  chunkCount: number;
  assets: IoStoreAssetEntry[];
  parseError?: string;
}

export interface ModInspectionData {
  modId: string;
  modName: string;
  format: ModFormat;
  totalFiles: number;
  totalSizeBytes: number;
  files: Array<{ relPath: string; sizeBytes: number; ext: string }>;
  meshes: ModSubmeshPreview[];
  textures: ModTextureEntry[];
  pakMountPoint?: string;
  pakAssetPaths: string[];
  shaderHashes: string[];
  iniConstants: Array<{
    fileRelPath: string;
    name: string;
    currentValue: string;
    options: string[];
    sectionHint?: string;
  }>;
  ioStore?: IoStoreSummary[];
  galleryImages?: string[];
  previewSource?: 'xxmi-buffers' | 'ue5-skeletal-mesh' | 'procedural';
}

export interface SilveriumAPI {
  // Window chrome controls
  minimizeWindow(): Promise<void>;
  maximizeWindow(): Promise<void>;
  closeWindow(): Promise<void>;

  // Config & path management
  getConfig(): Promise<SilveriumConfig>;
  saveConfig(partial: Partial<SilveriumConfig>): Promise<SilveriumConfig>;
  detectPaths(): Promise<SilveriumConfig>;
  selectFolder(title?: string): Promise<string | null>;
  selectExecutable(title?: string, defaultPath?: string): Promise<string | null>;
  locateGameRoot(folderPath?: string): Promise<SilveriumConfig | null>;
  selectArchive(): Promise<string[]>;
  openPath(targetPath: string): Promise<void>;
  openExternal(url: string): Promise<void>;

  // Mod library management
  getLibrary(): Promise<LibrarySnapshot>;
  scanDisk(): Promise<LibrarySnapshot>;
  generateCharacterFolders(): Promise<{ created: number; basePath: string }>;
  installModArchive(filePath: string, characterId?: string): Promise<ModItem>;
  toggleMod(modId: string, enabled: boolean): Promise<LibrarySnapshot>;
  disableAllMods(): Promise<LibrarySnapshot>;
  randomizeMods(): Promise<LibrarySnapshot>;
  assignModCharacter(modId: string, characterId: string): Promise<LibrarySnapshot>;
  updateModMeta(
    modId: string,
    patch: Partial<
      Pick<
        ModItem,
        | 'name'
        | 'favorite'
        | 'locked'
        | 'tags'
        | 'author'
        | 'version'
        | 'notes'
        | 'characterId'
        | 'category'
      >
    >
  ): Promise<LibrarySnapshot>;
  setModThumbnail(modId: string, imageDataUrlOrPath: string): Promise<LibrarySnapshot>;
  deleteMod(modId: string): Promise<LibrarySnapshot>;
  createRollbackBackup(modId: string): Promise<LibrarySnapshot>;
  restoreRollbackBackup(modId: string): Promise<LibrarySnapshot>;
  autoSortUnassigned(): Promise<{ moved: number; snapshot: LibrarySnapshot }>;

  // INI keybind editor & Mod Inspector / Auto-Fix / Overlay
  saveModIniBinding(params: {
    modId: string;
    fileRelPath: string;
    section: string;
    key: string;
    activeValue?: string;
  }): Promise<LibrarySnapshot>;
  setModConstantValue(params: {
    modId: string;
    fileRelPath: string;
    varName: string;
    value: string;
  }): Promise<LibrarySnapshot>;
  autoFixMod(modId?: string): Promise<ModFixReport>;
  inspectModAssets(modId: string): Promise<ModInspectionData>;
  toggleOverlayWindow(forceOpen?: boolean): Promise<{ open: boolean }>;

  // Loadout presets
  savePreset(name: string, description?: string): Promise<LibrarySnapshot>;
  applyPreset(presetId: string): Promise<LibrarySnapshot>;
  deletePreset(presetId: string): Promise<LibrarySnapshot>;

  // Modding modes & Pak loader diagnostics
  setModdingMode(mode: ModdingMode): Promise<{
    ok: boolean;
    mode: ModdingMode;
    deployed: number;
    withheld: number;
    warnings: string[];
    snapshot: LibrarySnapshot;
    config: SilveriumConfig;
  }>;
  getPakLoaderStatus(): Promise<PakLoaderStatus>;

  // Live game bridge
  getGameStatus(): Promise<GameLiveStatus>;
  triggerF10Reload(
    mode?: 'postmessage' | 'sendinput'
  ): Promise<{ ok: boolean; method: string; error?: string }>;
  launchGame(target?: LaunchTarget): Promise<{
    ok: boolean;
    launchedExe?: string;
    usedTarget?: LaunchTarget;
    note?: string;
    error?: string;
  }>;

  // GameBanana integration
  gbGetCategories(): Promise<GbCategory[]>;
  gbGetFeed(params: {
    page?: number;
    perPage?: number;
    sort?: string;
    categoryId?: number;
    search?: string;
  }): Promise<{
    items: GbModSummary[];
    total: number;
    page: number;
    isComplete: boolean;
  }>;
  gbGetModDetail(modId: number): Promise<GbModDetail>;
  gbDownloadAndInstall(params: {
    modId: number;
    fileId: number;
    downloadUrl: string;
    fileName: string;
    modName: string;
    authorName?: string;
    thumbnailUrl?: string;
    characterId?: string;
  }): Promise<ModItem>;

  // Cloud DB & UE5 Engine tweaks
  syncCloudDb(): Promise<{
    ok: boolean;
    added: number;
    updated: number;
    message: string;
    config?: SilveriumConfig;
  }>;
  getUe5Tweaks(): Promise<Ue5TweakPreset[]>;
  applyUe5Tweaks(tweakIds: string[]): Promise<{
    ok: boolean;
    configPath: string;
    tweaks: Ue5TweakPreset[];
    error?: string;
  }>;
  restoreUe5ConfigBackup(): Promise<{ ok: boolean; message: string }>;

  // Main -> Renderer push events
  onModsUpdated(cb: (snapshot: LibrarySnapshot) => void): () => void;
  onGameStatus(cb: (status: GameLiveStatus) => void): () => void;
  onDownloadProgress(cb: (event: DownloadProgressEvent) => void): () => void;
}

declare global {
  interface Window {
    silverium: SilveriumAPI;
    __silveriumSetView?: (
      view: NavTab | 'support' | 'viewer' | 'transparency' | 'overlay'
    ) => void;
  }
}

``
