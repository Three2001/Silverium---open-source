import { app } from 'electron';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  ExternalLocalePack,
  LaunchTarget,
  ModItem,
  ModPreset,
  SilveriumConfig,
} from '../../src/shared/types';
import { SILVERIUM_BRANDING } from '../../src/shared/branding';
import { tm } from './i18n';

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

export function getRuntimeVaultDir(): string {
  return path.join(getSilveriumRoot(), 'Runtime');
}

export function getLocalesDir(): string {
  return path.join(getSilveriumRoot(), 'locales');
}

const MAX_EXTERNAL_LOCALE_BYTES = 2 * 1024 * 1024;
const RESERVED_LOCALE_CODES = new Set(['auto', 'en', 'zh-cn']);

export function loadExternalLocales(): { localesDir: string; packs: ExternalLocalePack[] } {
  const localesDir = getLocalesDir();
  ensureDirSync(localesDir);

  const packs: ExternalLocalePack[] = [];
  const seenCodes = new Set<string>();
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(localesDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  } catch {
    return { localesDir, packs };
  }

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.json')) continue;
    const filePath = path.join(localesDir, entry.name);
    try {
      const stat = fs.statSync(filePath);
      if (stat.size <= 0 || stat.size > MAX_EXTERNAL_LOCALE_BYTES) continue;
      const raw = fs.readFileSync(filePath, 'utf-8');
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;

      const obj = parsed as Record<string, unknown>;
      const rawMeta =
        obj._meta && typeof obj._meta === 'object' && !Array.isArray(obj._meta)
          ? (obj._meta as Record<string, unknown>)
          : {};

      const stem = entry.name.replace(/\.json$/i, '').trim();
      const code =
        typeof rawMeta.code === 'string' && rawMeta.code.trim() ? rawMeta.code.trim() : stem;
      const lowerCode = code.toLowerCase();
      if (!code || RESERVED_LOCALE_CODES.has(lowerCode) || seenCodes.has(lowerCode)) continue;

      seenCodes.add(lowerCode);
      const nativeName =
        typeof rawMeta.nativeName === 'string' && rawMeta.nativeName.trim()
          ? rawMeta.nativeName.trim()
          : code;
      const englishName =
        typeof rawMeta.englishName === 'string' && rawMeta.englishName.trim()
          ? rawMeta.englishName.trim()
          : nativeName;
      const author =
        typeof rawMeta.author === 'string' && rawMeta.author.trim()
          ? rawMeta.author.trim()
          : undefined;

      packs.push({
        meta: {
          code,
          nativeName,
          englishName,
          ...(author ? { author } : {}),
          isExternal: true,
          filePath,
        },
        messages: obj,
      });
    } catch {
      // Ignore malformed external locale JSON files
    }
  }

  packs.sort((a, b) => a.meta.code.localeCompare(b.meta.code));
  return { localesDir, packs };
}

export function getBundledRuntimeDir(): string | null {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'runtime') : '',
    path.resolve(process.cwd(), 'resources', 'runtime'),
    getRuntimeVaultDir(),
  ].filter(Boolean);

  for (const dir of candidates) {
    try {
      if (fs.existsSync(dir) && fs.readdirSync(dir).some((f) => /\.(dll|asi)$/i.test(f))) {
        return dir;
      }
    } catch {
      // ignore
    }
  }
  return null;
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

function findLauncherExeInRoot(launcherRoot: string): string | null {
  if (!launcherRoot || !fs.existsSync(launcherRoot)) return null;
  const directExeNames = ['Launcher.exe', 'SilverPalaceLauncher.exe', 'SilverPalaceLauncherGlobal.exe'];
  for (const name of directExeNames) {
    const p = path.join(launcherRoot, name);
    if (fs.existsSync(p)) return p;
  }
  // Scan versioned subfolders (e.g. C:\Program Files\SilverPalaceLauncherGlobal\1.2.8.2345\Launcher.exe)
  try {
    const subdirs = fs
      .readdirSync(launcherRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));

    for (const sub of subdirs) {
      for (const name of directExeNames) {
        const candidate = path.join(launcherRoot, sub, name);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  } catch {
    // ignore read errors
  }
  return null;
}

function findFirstExisting(candidates: string[], fallback: string): string {
  for (const candidate of candidates) {
    if (!candidate) continue;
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
  const startDir =
    fs.existsSync(cleaned) && fs.statSync(cleaned).isFile() ? path.dirname(cleaned) : cleaned;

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
    if (!launcherExe) {
      const foundLauncher = findLauncherExeInRoot(dir);
      if (foundLauncher) launcherExe = foundLauncher;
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
    const win64Dir = path.join(gameRoot, 'SilverPalace', 'Binaries', 'Win64');
    const paksMods = path.join(win64Dir, 'SilveriumMods');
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
  loadConfig();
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
  const launcherRoots: string[] = [];

  for (const d of drives) {
    launcherRoots.push(
      path.join(d, 'Program Files', 'SilverPalaceLauncherGlobal'),
      path.join(d, 'Program Files (x86)', 'SilverPalaceLauncherGlobal'),
      path.join(d, 'SilverPalaceLauncherGlobal'),
      path.join(d, 'Games', 'SilverPalaceLauncherGlobal')
    );
    gameBases.push(
      path.join(d, 'Program Files', 'SilverPalaceLauncherGlobal', 'Silver Palace'),
      path.join(d, 'Program Files', 'Epic Games', 'SilverPalace'),
      path.join(d, 'Program Files', 'Epic Games', 'Silver Palace'),
      path.join(d, 'SilverPalaceLauncherGlobal', 'Silver Palace'),
      path.join(d, 'Silver Palace'),
      path.join(d, 'SilverPalace'),
      path.join(d, 'Games', 'Silver Palace'),
      path.join(d, 'Games', 'SilverPalace'),
      path.join(d, 'Games', 'SilverPalaceLauncherGlobal', 'Silver Palace')
    );
  }

  const launcherCandidates: string[] = [];
  for (const lRoot of launcherRoots) {
    const discovered = findLauncherExeInRoot(lRoot);
    if (discovered) launcherCandidates.push(discovered);
    launcherCandidates.push(path.join(lRoot, 'Launcher.exe'));
  }

  const clientCandidates = gameBases.map((b) => path.join(b, 'SilverPalaceClient.exe'));
  const shippingCandidates = gameBases.map((b) =>
    path.join(b, 'SilverPalace', 'Binaries', 'Win64', 'SilverPalaceClient-Win64-Shipping.exe')
  );
  const win64PluginsCandidates = gameBases.map((b) =>
    path.join(b, 'SilverPalace', 'Binaries', 'Win64')
  );
  const paksCandidates = win64PluginsCandidates.map((w) => path.join(w, 'SilveriumMods'));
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
  ensureDirSync(getRuntimeVaultDir());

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

  let normalizedExistingWin64 = existing?.win64PluginsPath;
  if (normalizedExistingWin64 && /[\\/]plugins$/i.test(normalizedExistingWin64)) {
    normalizedExistingWin64 = path.dirname(normalizedExistingWin64);
  }

  const resolvedWin64 = findFirstExisting(
    normalizedExistingWin64
      ? [normalizedExistingWin64, ...win64PluginsCandidates]
      : win64PluginsCandidates,
    win64PluginsCandidates[0]
  );

  // Auto-migrate legacy 1.0.1.8 Content\Paks\~mods path to 1.0.1.11+ Binaries\Win64\SilveriumMods
  let normalizedExistingPakMods = existing?.ue5PakModsPath;
  if (
    normalizedExistingPakMods &&
    /[\\/]content[\\/]paks[\\/]~?mods$/i.test(normalizedExistingPakMods)
  ) {
    normalizedExistingPakMods = path.join(resolvedWin64, 'SilveriumMods');
  }

  let normalizedExistingXxmiMods = existing?.xxmiModsPath;
  if (
    xxmiRootExists &&
    normalizedExistingXxmiMods &&
    path.resolve(normalizedExistingXxmiMods).toLowerCase() ===
      path.resolve(path.join(root, 'XXMI-Mods')).toLowerCase()
  ) {
    normalizedExistingXxmiMods = preferredXxmiMods;
  }

  let normalizedCloudDbUrl = existing?.cloudDbUrl || SILVERIUM_BRANDING.defaultCloudDbUrl;
  if (
    normalizedCloudDbUrl.includes('silverium-hub/silverium-roster') ||
    normalizedCloudDbUrl.includes('Three2001/Silverium/main')
  ) {
    normalizedCloudDbUrl = SILVERIUM_BRANDING.defaultCloudDbUrl;
  }

  // Sanitize legacy 'aurora' target if present in older config.json
  const rawTarget = existing?.preferredLaunchTarget as string | undefined;
  const normalizedTarget: LaunchTarget =
    rawTarget === 'launcher' || rawTarget === 'xxmi' || rawTarget === 'client'
      ? rawTarget
      : 'auto';

  const resolvedPakMods = findFirstExisting(
    normalizedExistingPakMods
      ? [normalizedExistingPakMods, path.join(resolvedWin64, 'SilveriumMods'), ...paksCandidates]
      : [path.join(resolvedWin64, 'SilveriumMods'), ...paksCandidates],
    path.join(resolvedWin64, 'SilveriumMods')
  );

  const detected: SilveriumConfig = {
    launcherPath: findFirstExisting(
      existing?.launcherPath ? [existing.launcherPath, ...launcherCandidates] : launcherCandidates,
      launcherCandidates[0] || path.join(DEFAULT_LAUNCHER_ROOT, 'Launcher.exe')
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
    ue5PakModsPath: resolvedPakMods,
    win64PluginsPath: resolvedWin64,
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
    ...(existing?.runtimePatterns ? { runtimePatterns: existing.runtimePatterns } : {}),
    preferredLaunchTarget: normalizedTarget,
    customLaunchArgs: existing?.customLaunchArgs ?? '',
    discordRpcEnabled: existing?.discordRpcEnabled ?? true,
    overlayEnabled: existing?.overlayEnabled ?? true,
    overlayHotkey: existing?.overlayHotkey || '+',
    overlayOpacity: typeof existing?.overlayOpacity === 'number' ? existing.overlayOpacity : 0.9,
    ...(existing?.overlayBounds ? { overlayBounds: existing.overlayBounds } : {}),
    moddingMode: existing?.moddingMode || 'hybrid',
    pakDeployFolder: 'SilveriumMods',
    language:
      typeof existing?.language === 'string' && existing.language.trim()
        ? existing.language.trim()
        : 'auto',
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
      if (
        parsed.launcherPath !== merged.launcherPath ||
        parsed.win64PluginsPath !== merged.win64PluginsPath ||
        parsed.ue5PakModsPath !== merged.ue5PakModsPath ||
        parsed.pakDeployFolder !== merged.pakDeployFolder ||
        parsed.xxmiModsPath !== merged.xxmiModsPath ||
        parsed.xxmiLauncherExePath !== merged.xxmiLauncherExePath ||
        parsed.cloudDbUrl !== merged.cloudDbUrl ||
        parsed.moddingMode !== merged.moddingMode ||
        parsed.language !== merged.language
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
    if (
      !partial.ue5PakModsPath &&
      derived.ue5PakModsPath &&
      (!next.ue5PakModsPath || !fs.existsSync(path.dirname(next.ue5PakModsPath)))
    ) {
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
    const stat = fs.lstatSync(targetPath, { throwIfNoEntry: false });
    if (!stat) return;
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
      return { ok: false, error: status.replace(/^ERR:/, '') || tm('backend.storage.elevatedHelperFailed') };
    }
    return { ok: false, error: tm('backend.storage.uacCancelled') };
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