import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  LaunchTarget,
  LinuxDetectedRunner,
  LinuxRunnerConfig,
  SilveriumConfig,
} from '../../src/shared/types';
import { expandEpicCandidateGameRoots, SILVER_PALACE_EPIC_APP_ID } from './epicSupport';

export { SILVER_PALACE_EPIC_APP_ID };

const execFileAsync = promisify(execFile);

export const IS_LINUX = process.platform === 'linux';
export const IS_WINDOWS = process.platform === 'win32';

export function whichSync(command: string): string | null {
  if (!command) return null;
  if (command.includes('/') || command.includes('\\')) {
    try {
      fs.accessSync(command, fs.constants.X_OK);
      return command;
    } catch {
      return null;
    }
  }
  const pathEnv = process.env.PATH || '';
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, command);
    try {
      const stat = fs.statSync(candidate);
      if (stat.isFile()) {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      }
    } catch {
      // continue
    }
  }
  return null;
}

export function ensureExecutableBit(filePath: string): void {
  if (IS_WINDOWS || !filePath) return;
  try {
    if (!fs.existsSync(filePath)) return;
    const st = fs.statSync(filePath);
    if ((st.mode & 0o111) === 0) {
      fs.chmodSync(filePath, st.mode | 0o755);
    }
  } catch {
    // ignore read-only mounts
  }
}

export function splitCommandArgs(raw: string): string[] {
  const args: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escape = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (escape) {
      current += ch;
      escape = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escape = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        args.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) {
    args.push(current);
  }
  return args;
}

export function parseEnvPairs(raw?: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!raw || !raw.trim()) return result;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const tokens = trimmed.includes('=') && !trimmed.includes(' ')
      ? [trimmed]
      : splitCommandArgs(trimmed);
    for (const tok of tokens) {
      const eq = tok.indexOf('=');
      if (eq > 0) {
        const key = tok.slice(0, eq).trim();
        const val = tok.slice(eq + 1).trim();
        if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
          result[key] = val;
        }
      }
    }
  }
  return result;
}

export function mergeWineDllOverrides(
  existing: string | undefined,
  requiredOverrides: string[]
): string {
  const entries = new Map<string, string>();
  if (existing) {
    for (const part of existing.split(';')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const eq = trimmed.indexOf('=');
      if (eq > 0) {
        entries.set(trimmed.slice(0, eq).trim().toLowerCase(), trimmed.slice(eq + 1).trim());
      } else {
        entries.set(trimmed.toLowerCase(), 'n,b');
      }
    }
  }
  for (const req of requiredOverrides) {
    const eq = req.indexOf('=');
    if (eq > 0) {
      entries.set(req.slice(0, eq).trim().toLowerCase(), req.slice(eq + 1).trim());
    }
  }
  return Array.from(entries.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join(';');
}

export function resolveCaseInsensitivePath(baseDir: string, relativeSegments: string[]): string {
  let current = baseDir;
  for (const seg of relativeSegments) {
    if (!seg || seg === '.') continue;
    const direct = path.join(current, seg);
    if (fs.existsSync(direct)) {
      current = direct;
      continue;
    }
    try {
      const entries = fs.readdirSync(current);
      const match = entries.find((e) => e.toLowerCase() === seg.toLowerCase());
      current = match ? path.join(current, match) : direct;
    } catch {
      current = direct;
    }
  }
  return current;
}

export function inferWinePrefixFromPath(inputPath?: string): string | null {
  if (!inputPath) return null;
  let cursor = path.resolve(inputPath);
  for (let i = 0; i < 12; i++) {
    const base = path.basename(cursor).toLowerCase();
    if (base === 'drive_c') {
      return path.dirname(cursor);
    }
    if (fs.existsSync(path.join(cursor, 'drive_c'))) {
      return cursor;
    }
    if (fs.existsSync(path.join(cursor, 'pfx', 'drive_c'))) {
      return path.join(cursor, 'pfx');
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return null;
}

export function wineToLinuxPath(winPath: string, winePrefix?: string | null): string | null {
  if (!winPath) return null;
  const trimmed = winPath.trim().replace(/^["']|["']$/g, '');
  if (trimmed.startsWith('/')) {
    return path.normalize(trimmed);
  }
  const match = trimmed.match(/^([A-Za-z]):[\\/](.*)$/);
  if (!match) return null;

  const driveLetter = match[1].toLowerCase();
  const rest = match[2].replace(/\\/g, '/').split('/').filter(Boolean);

  if (driveLetter === 'z') {
    return resolveCaseInsensitivePath('/', rest);
  }

  if (winePrefix) {
    const dosDevice = path.join(winePrefix, 'dosdevices', `${driveLetter}:`);
    try {
      if (fs.existsSync(dosDevice)) {
        const realRoot = fs.realpathSync(dosDevice);
        return resolveCaseInsensitivePath(realRoot, rest);
      }
    } catch {
      // fallback below
    }
    if (driveLetter === 'c') {
      const driveC = path.join(winePrefix, 'drive_c');
      if (fs.existsSync(driveC)) {
        return resolveCaseInsensitivePath(driveC, rest);
      }
    }
  }
  return null;
}

export function linuxToWinePath(linuxPath: string, winePrefix?: string | null): string {
  if (!linuxPath) return '';
  if (/^[A-Za-z]:[\\/]/.test(linuxPath)) {
    return linuxPath.replace(/\//g, '\\');
  }
  const resolved =
    IS_WINDOWS && linuxPath.startsWith('/')
      ? path.posix.normalize(linuxPath)
      : path.resolve(linuxPath);
  if (winePrefix) {
    try {
      const driveC = fs.realpathSync(path.join(winePrefix, 'drive_c'));
      if (resolved === driveC || resolved.startsWith(driveC + path.sep)) {
        const rel = path.relative(driveC, resolved).replace(/\//g, '\\');
        return `C:\\${rel}`;
      }
    } catch {
      // check dosdevices fallback
    }
    try {
      const dosDir = path.join(winePrefix, 'dosdevices');
      if (fs.existsSync(dosDir)) {
        for (const entry of fs.readdirSync(dosDir)) {
          if (!/^[a-y]:$/i.test(entry)) continue;
          try {
            const target = fs.realpathSync(path.join(dosDir, entry));
            if (resolved === target || resolved.startsWith(target + path.sep)) {
              const rel = path.relative(target, resolved).replace(/\//g, '\\');
              return `${entry[0].toUpperCase()}:\\${rel}`;
            }
          } catch {
            // ignore broken dosdevice symlink
          }
        }
      }
    } catch {
      // ignore
    }
  }
  return `Z:${resolved.replace(/\//g, '\\')}`;
}

export function getSteamLibraryPaths(): string[] {
  const home = os.homedir();
  const roots = [
    path.join(home, '.steam', 'steam'),
    path.join(home, '.steam', 'root'),
    path.join(home, '.local', 'share', 'Steam'),
    path.join(home, '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam'),
  ];
  const seen = new Set<string>();
  const libraries: string[] = [];

  const addLib = (p: string) => {
    try {
      if (!fs.existsSync(p)) return;
      const real = fs.realpathSync(p);
      if (!seen.has(real)) {
        seen.add(real);
        libraries.push(real);
      }
    } catch {
      // ignore
    }
  };

  for (const root of roots) {
    addLib(root);
    const vdf = path.join(root, 'steamapps', 'libraryfolders.vdf');
    if (fs.existsSync(vdf)) {
      try {
        const raw = fs.readFileSync(vdf, 'utf-8');
        const regex = /"path"\s+"([^"]+)"/g;
        let m: RegExpExecArray | null;
        while ((m = regex.exec(raw)) !== null) {
          addLib(m[1].replace(/\\\\/g, '/'));
        }
      } catch {
        // ignore
      }
    }
  }
  return libraries;
}

interface LutrisGameMeta {
  slug: string;
  name: string;
  prefix?: string;
  exe?: string;
  wineVersion?: string;
}

function scanLutrisGames(): LutrisGameMeta[] {
  const home = os.homedir();
  const configDirs = [
    path.join(home, '.config', 'lutris', 'games'),
    path.join(home, '.var', 'app', 'net.lutris.Lutris', 'config', 'lutris', 'games'),
  ];
  const results: LutrisGameMeta[] = [];

  for (const dir of configDirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      for (const entry of fs.readdirSync(dir)) {
        if (!entry.endsWith('.yml') && !entry.endsWith('.yaml')) continue;
        const full = path.join(dir, entry);
        try {
          const raw = fs.readFileSync(full, 'utf-8');
          const prefixMatch = raw.match(/^\s*prefix:\s*['"]?([^'"\r\n]+)['"]?/m);
          const exeMatch = raw.match(/^\s*exe:\s*['"]?([^'"\r\n]+)['"]?/m);
          const versionMatch = raw.match(/^\s*version:\s*['"]?([^'"\r\n]+)['"]?/m);
          const slug = entry.replace(/-\d+\.ya?ml$/i, '').replace(/\.ya?ml$/i, '');
          const name = slug.replace(/[-_]+/g, ' ');
          results.push({
            slug,
            name,
            prefix: prefixMatch?.[1]?.trim(),
            exe: exeMatch?.[1]?.trim(),
            wineVersion: versionMatch?.[1]?.trim(),
          });
        } catch {
          // ignore unreadable yml
        }
      }
    } catch {
      // ignore
    }
  }
  return results;
}

interface HeroicGameMeta {
  title: string;
  appName?: string;
  installPath?: string;
  winePrefix?: string;
  wineBinary?: string;
}

function scanHeroicGames(): HeroicGameMeta[] {
  const home = os.homedir();
  const results: HeroicGameMeta[] = [];
  const configRoots = [
    path.join(home, '.config', 'heroic'),
    path.join(home, '.var', 'app', 'com.heroicgameslauncher.hgl', 'config', 'heroic'),
  ];

  for (const cfgRoot of configRoots) {
    if (!fs.existsSync(cfgRoot)) continue;

    // 1. Sideloaded apps (library.json)
    const sideloadFile = path.join(cfgRoot, 'sideload_apps', 'library.json');
    const appMetaById = new Map<string, { title: string; installPath?: string }>();
    if (fs.existsSync(sideloadFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(sideloadFile, 'utf-8')) as {
          games?: Array<{
            app_name?: string;
            title?: string;
            folder_name?: string;
            install?: { executable?: string };
          }>;
        };
        for (const g of parsed.games || []) {
          if (!g.app_name) continue;
          const exePath = g.install?.executable;
          const installPath = g.folder_name || (exePath ? path.dirname(exePath) : undefined);
          appMetaById.set(g.app_name, { title: g.title || g.app_name, installPath });
        }
      } catch {
        // ignore
      }
    }

    // 2. Legendary / Epic installed games
    const legendaryFile = path.join(cfgRoot, 'legendaryConfig', 'legendary', 'installed.json');
    if (fs.existsSync(legendaryFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(legendaryFile, 'utf-8')) as Record<
          string,
          { app_name?: string; title?: string; install_path?: string }
        >;
        for (const [id, g] of Object.entries(parsed)) {
          appMetaById.set(g.app_name || id, {
            title: g.title || id,
            installPath: g.install_path,
          });
        }
      } catch {
        // ignore
      }
    }

    // 3. GamesConfig/*.json (maps app_name -> winePrefix & wineVersion.bin)
    const gamesCfgDir = path.join(cfgRoot, 'GamesConfig');
    if (fs.existsSync(gamesCfgDir)) {
      try {
        for (const entry of fs.readdirSync(gamesCfgDir)) {
          if (!entry.endsWith('.json')) continue;
          const appId = entry.replace(/\.json$/i, '');
          try {
            const parsed = JSON.parse(
              fs.readFileSync(path.join(gamesCfgDir, entry), 'utf-8')
            ) as Record<string, unknown>;
            const block = (parsed[appId] || Object.values(parsed)[0]) as
              | {
                  winePrefix?: string;
                  wineVersion?: { bin?: string; name?: string };
                }
              | undefined;
            if (!block || typeof block !== 'object') continue;
            let pfx = typeof block.winePrefix === 'string' ? block.winePrefix.trim() : undefined;
            if (pfx && fs.existsSync(path.join(pfx, 'pfx', 'drive_c'))) {
              pfx = path.join(pfx, 'pfx');
            }
            const meta = appMetaById.get(appId);
            results.push({
              title: meta?.title || appId,
              appName: appId,
              installPath: meta?.installPath,
              winePrefix: pfx,
              wineBinary: block.wineVersion?.bin,
            });
          } catch {
            // ignore
          }
        }
      } catch {
        // ignore
      }
    }

    for (const [appId, meta] of appMetaById.entries()) {
      if (!results.some((r) => r.appName === appId)) {
        results.push({
          title: meta.title,
          appName: appId,
          installPath: meta.installPath,
        });
      }
    }
  }

  return results;
}

function scanHeroicPrefixes(): string[] {
  const home = os.homedir();
  const prefixes: string[] = [];

  for (const g of scanHeroicGames()) {
    if (g.winePrefix) prefixes.push(g.winePrefix);
  }

  const prefixRoots = [
    path.join(home, 'Games', 'Heroic', 'Prefixes'),
    path.join(home, 'Games', 'Heroic', 'Prefixes', 'default'),
  ];

  for (const root of prefixRoots) {
    if (!fs.existsSync(root)) continue;
    try {
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const full = path.join(root, entry.name);
        if (fs.existsSync(path.join(full, 'drive_c'))) prefixes.push(full);
        else if (fs.existsSync(path.join(full, 'pfx', 'drive_c'))) prefixes.push(path.join(full, 'pfx'));
      }
    } catch {
      // ignore
    }
  }
  return prefixes;
}

function scanBottlesPrefixes(): Array<{ name: string; prefix: string }> {
  const home = os.homedir();
  const roots = [
    path.join(home, '.local', 'share', 'bottles', 'bottles'),
    path.join(home, '.var', 'app', 'com.usebottles.bottles', 'data', 'bottles', 'bottles'),
  ];
  const results: Array<{ name: string; prefix: string }> = [];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    try {
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const full = path.join(root, entry.name);
        if (fs.existsSync(path.join(full, 'drive_c'))) {
          results.push({ name: entry.name, prefix: full });
        }
      }
    } catch {
      // ignore
    }
  }
  return results;
}

export function discoverLinuxWinePrefixes(hintPrefix?: string): string[] {
  const home = os.homedir();
  const seen = new Set<string>();
  const prefixes: string[] = [];

  const pushPrefix = (candidate?: string | null) => {
    if (!candidate) return;
    try {
      let resolved = path.resolve(candidate);
      if (fs.existsSync(path.join(resolved, 'pfx', 'drive_c'))) {
        resolved = path.join(resolved, 'pfx');
      }
      if (!fs.existsSync(path.join(resolved, 'drive_c'))) return;
      const real = fs.realpathSync(resolved);
      if (!seen.has(real)) {
        seen.add(real);
        prefixes.push(real);
      }
    } catch {
      // ignore
    }
  };

  pushPrefix(hintPrefix);
  pushPrefix(process.env.WINEPREFIX);

  // Lutris games
  for (const game of scanLutrisGames()) {
    pushPrefix(game.prefix);
  }

  // Heroic prefixes
  for (const hp of scanHeroicPrefixes()) {
    pushPrefix(hp);
  }

  // Bottles
  for (const bottle of scanBottlesPrefixes()) {
    pushPrefix(bottle.prefix);
  }

  // Steam compatdata prefixes
  for (const lib of getSteamLibraryPaths()) {
    const compatDir = path.join(lib, 'steamapps', 'compatdata');
    if (!fs.existsSync(compatDir)) continue;
    try {
      for (const entry of fs.readdirSync(compatDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        pushPrefix(path.join(compatDir, entry.name, 'pfx'));
      }
    } catch {
      // ignore
    }
  }

  // Common user directories
  const directCommon = [
    path.join(home, '.wine'),
    path.join(home, 'Games', 'silver-palace'),
    path.join(home, 'Games', 'SilverPalace'),
    path.join(home, 'Games', 'Silver Palace'),
  ];
  for (const d of directCommon) pushPrefix(d);

  const gamesDir = path.join(home, 'Games');
  if (fs.existsSync(gamesDir)) {
    try {
      for (const entry of fs.readdirSync(gamesDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        pushPrefix(path.join(gamesDir, entry.name));
      }
    } catch {
      // ignore
    }
  }

  return prefixes;
}

export interface LinuxDiscoveryResult {
  launcherRoots: string[];
  gameBases: string[];
  xxmiLauncherCandidates: string[];
  xxmiModsCandidates: string[];
  ue5ConfigCandidates: string[];
  prefixes: string[];
  detectedPrefix?: string;
}

function readBindingPathsFromPrefix(prefix: string): string[] {
  const results: string[] = [];
  const usersDir = path.join(prefix, 'drive_c', 'users');
  if (!fs.existsSync(usersDir)) return results;

  try {
    for (const userEntry of fs.readdirSync(usersDir, { withFileTypes: true })) {
      if (!userEntry.isDirectory()) continue;
      for (const appSub of ['Roaming', 'Local']) {
        for (const launcherDirName of ['SilverPalaceLauncherGlobal', 'SilverPalaceLauncherEpic']) {
          const confPath = path.join(
            usersDir,
            userEntry.name,
            'AppData',
            appSub,
            launcherDirName,
            'game_install_binding.conf.dat'
          );
          if (!fs.existsSync(confPath)) continue;
          try {
            const raw = fs.readFileSync(confPath, 'utf-8').replace(/^\uFEFF/, '');
            const firstLine = raw.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim();
            if (!firstLine) continue;
            const m = firstLine.match(
              /"(?:SilverPalacerPath|SilverPalacePath|installPath|gamePath)"\s*:\s*"([^"]+)"/i
            );
            if (m && m[1]) {
              const winPath = m[1].replace(/\\\\/g, '\\');
              const linuxPath = wineToLinuxPath(winPath, prefix);
              if (linuxPath) results.push(linuxPath);
            }
          } catch {
            // ignore
          }
        }
      }
    }
  } catch {
    // ignore
  }
  return results;
}

export function discoverLinuxSilverPalacePaths(hintPrefix?: string): LinuxDiscoveryResult {
  const home = os.homedir();
  const prefixes = discoverLinuxWinePrefixes(hintPrefix);
  const launcherRoots: string[] = [];
  const gameBases: string[] = [];
  const xxmiLauncherCandidates: string[] = [];
  const xxmiModsCandidates: string[] = [];
  const ue5ConfigCandidates: string[] = [];
  let detectedPrefix: string | undefined;

  const pushUnique = (arr: string[], val?: string | null) => {
    if (!val) return;
    const norm = path.normalize(val);
    if (!arr.includes(norm)) arr.push(norm);
  };

  // Check Lutris game configs explicitly mentioning Silver Palace
  for (const game of scanLutrisGames()) {
    const looksLikeSp = /silver.?palace/i.test(`${game.slug} ${game.name} ${game.exe || ''}`);
    if (looksLikeSp) {
      if (game.prefix && !detectedPrefix) detectedPrefix = game.prefix;
      if (game.exe) {
        const resolvedExe = game.exe.startsWith('/')
          ? game.exe
          : wineToLinuxPath(game.exe, game.prefix);
        if (resolvedExe) {
          const dir = path.dirname(resolvedExe);
          pushUnique(launcherRoots, dir);
          pushUnique(launcherRoots, path.dirname(dir));
          pushUnique(gameBases, dir);
          pushUnique(gameBases, path.join(dir, 'Silver Palace'));
        }
      }
    }
  }

  // Check Heroic game configs explicitly mentioning Silver Palace
  for (const game of scanHeroicGames()) {
    const looksLikeSp = /silver.?palace/i.test(
      `${game.title} ${game.installPath || ''} ${game.winePrefix || ''}`
    );
    if (looksLikeSp) {
      if (game.winePrefix && !detectedPrefix) detectedPrefix = game.winePrefix;
      if (game.installPath && fs.existsSync(game.installPath)) {
        pushUnique(launcherRoots, game.installPath);
        pushUnique(launcherRoots, path.join(game.installPath, 'epic'));
        pushUnique(launcherRoots, path.join(game.installPath, 'SilverPalaceLauncherEpic'));
        pushUnique(launcherRoots, path.join(game.installPath, 'SilverPalaceLauncherEpic', 'epic'));
        pushUnique(launcherRoots, path.join(game.installPath, 'SilverPalaceLauncherGlobal'));
        for (const candidate of expandEpicCandidateGameRoots(game.installPath)) {
          pushUnique(gameBases, candidate);
        }
      }
    }
  }

  for (const prefix of prefixes) {
    const driveC = path.join(prefix, 'drive_c');

    // Check game_install_binding.conf.dat inside this Wine prefix
    for (const boundRoot of readBindingPathsFromPrefix(prefix)) {
      pushUnique(gameBases, boundRoot);
      if (!detectedPrefix) detectedPrefix = prefix;
    }

    const prefixLauncherRoots = [
      path.join(driveC, 'Program Files', 'SilverPalaceLauncherGlobal'),
      path.join(driveC, 'Program Files (x86)', 'SilverPalaceLauncherGlobal'),
      path.join(driveC, 'SilverPalaceLauncherGlobal'),
      path.join(driveC, 'Games', 'SilverPalaceLauncherGlobal'),
    ];
    for (const lr of prefixLauncherRoots) {
      if (fs.existsSync(lr)) {
        pushUnique(launcherRoots, lr);
        if (!detectedPrefix) detectedPrefix = prefix;
      }
    }

    const prefixGameBases = [
      path.join(driveC, 'Program Files', 'SilverPalaceLauncherGlobal', 'Silver Palace'),
      path.join(driveC, 'Program Files (x86)', 'SilverPalaceLauncherGlobal', 'Silver Palace'),
      path.join(driveC, 'Program Files', 'Epic Games', 'SilverPalace'),
      path.join(driveC, 'Program Files', 'Epic Games', 'Silver Palace'),
      path.join(driveC, 'SilverPalaceLauncherGlobal', 'Silver Palace'),
      path.join(driveC, 'Silver Palace'),
      path.join(driveC, 'SilverPalace'),
      path.join(driveC, 'Games', 'Silver Palace'),
      path.join(driveC, 'Games', 'SilverPalace'),
    ];
    for (const gb of prefixGameBases) {
      if (fs.existsSync(gb)) {
        pushUnique(gameBases, gb);
        if (!detectedPrefix) detectedPrefix = prefix;
      }
    }

    // Check Wine users AppData for XXMI Launcher and UE5 WindowsClient configs
    const usersDir = path.join(prefix, 'drive_c', 'users');
    if (fs.existsSync(usersDir)) {
      try {
        for (const u of fs.readdirSync(usersDir, { withFileTypes: true })) {
          if (!u.isDirectory()) continue;
          const roaming = path.join(usersDir, u.name, 'AppData', 'Roaming');
          const local = path.join(usersDir, u.name, 'AppData', 'Local');
          for (const base of [roaming, local]) {
            const xxmiExe = path.join(base, 'XXMI Launcher', 'Resources', 'Bin', 'XXMI Launcher.exe');
            const xxmiMods = path.join(base, 'XXMI Launcher', 'SPMI', 'Mods');
            if (fs.existsSync(xxmiExe)) pushUnique(xxmiLauncherCandidates, xxmiExe);
            if (fs.existsSync(xxmiMods)) pushUnique(xxmiModsCandidates, xxmiMods);
          }
          const localCfg = path.join(local, 'SilverPalace', 'Saved', 'Config', 'WindowsClient');
          if (fs.existsSync(localCfg)) pushUnique(ue5ConfigCandidates, localCfg);
        }
      } catch {
        // ignore
      }
    }
  }

  // Also check native Linux paths outside prefixes (users often install game data in ~/Games/Silver Palace)
  const standaloneRoots = [
    path.join(home, 'Games', 'Silver Palace'),
    path.join(home, 'Games', 'SilverPalace'),
    path.join(home, 'Games', 'SilverPalaceLauncherGlobal'),
    path.join(home, 'Games', 'SilverPalaceLauncherGlobal', 'Silver Palace'),
    path.join(home, 'Silver Palace'),
    path.join(home, 'SilverPalace'),
  ];
  for (const s of standaloneRoots) {
    if (fs.existsSync(s)) {
      pushUnique(gameBases, s);
      pushUnique(launcherRoots, s);
    }
  }

  return {
    launcherRoots,
    gameBases,
    xxmiLauncherCandidates,
    xxmiModsCandidates,
    ue5ConfigCandidates,
    prefixes,
    detectedPrefix,
  };
}

function findProtonInstallations(): Array<{ label: string; binaryPath: string }> {
  const home = os.homedir();
  const protonDirs: string[] = [
    path.join(home, '.steam', 'root', 'compatibilitytools.d'),
    path.join(home, '.steam', 'steam', 'compatibilitytools.d'),
    path.join(home, '.local', 'share', 'Steam', 'compatibilitytools.d'),
    '/usr/share/steam/compatibilitytools.d',
  ];
  for (const lib of getSteamLibraryPaths()) {
    protonDirs.push(path.join(lib, 'steamapps', 'common'));
  }

  const seen = new Set<string>();
  const results: Array<{ label: string; binaryPath: string }> = [];

  for (const dir of protonDirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const full = path.join(dir, entry.name);
        const protonBin = path.join(full, 'proton');
        if (!fs.existsSync(protonBin)) continue;
        try {
          const real = fs.realpathSync(protonBin);
          if (seen.has(real)) continue;
          seen.add(real);
          results.push({ label: entry.name, binaryPath: real });
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }

  // Prefer GE-Proton / Proton-CachyOS / Proton Experimental / newest numbered Proton
  results.sort((a, b) => {
    const score = (name: string) => {
      const l = name.toLowerCase();
      if (l.includes('ge-proton')) return 400;
      if (l.includes('cachyos')) return 350;
      if (l.includes('experimental')) return 300;
      if (l.includes('proton')) return 200;
      return 100;
    };
    const diff = score(b.label) - score(a.label);
    if (diff !== 0) return diff;
    return b.label.localeCompare(a.label, undefined, { numeric: true });
  });

  return results;
}

export function detectLinuxRunners(winePrefixHint?: string): LinuxDetectedRunner[] {
  if (!IS_LINUX) return [];
  const runners: LinuxDetectedRunner[] = [];

  // 1. UMU Launcher
  const umuBin = whichSync('umu-run');
  if (umuBin) {
    runners.push({
      id: 'umu-run',
      type: 'umu',
      label: 'UMU Launcher (umu-run)',
      binaryPath: umuBin,
      prefixPath: winePrefixHint,
    });
  }

  // 2. Proton installations (Steam / GE-Proton / Proton-CachyOS)
  const protons = findProtonInstallations();
  for (const p of protons.slice(0, 6)) {
    runners.push({
      id: `proton-${p.label}`,
      type: 'steam',
      label: `Proton (${p.label})`,
      binaryPath: p.binaryPath,
      prefixPath: winePrefixHint,
    });
  }

  // 3. Lutris (and any Silver Palace entries)
  const lutrisBin = whichSync('lutris');
  const lutrisGames = scanLutrisGames().filter((g) =>
    /silver.?palace/i.test(`${g.slug} ${g.name} ${g.exe || ''}`)
  );
  for (const g of lutrisGames) {
    runners.push({
      id: `lutris-game-${g.slug}`,
      type: 'lutris',
      label: `Lutris: ${g.name}`,
      binaryPath: lutrisBin || undefined,
      prefixPath: g.prefix,
      lutrisSlug: g.slug,
    });
  }
  if (lutrisBin && lutrisGames.length === 0) {
    runners.push({
      id: 'lutris',
      type: 'lutris',
      label: 'Lutris',
      binaryPath: lutrisBin,
    });
  }

  // 4. Heroic Games Launcher (including any Silver Palace entry)
  const heroicBin = whichSync('heroic');
  const heroicFlatpak = fs.existsSync('/var/lib/flatpak/exports/bin/com.heroicgameslauncher.hgl') ||
    fs.existsSync(path.join(os.homedir(), '.local', 'share', 'flatpak', 'exports', 'bin', 'com.heroicgameslauncher.hgl'));
  const heroicSpGames = scanHeroicGames().filter((g) =>
    /silver.?palace/i.test(`${g.title} ${g.installPath || ''} ${g.winePrefix || ''}`)
  );
  for (const hg of heroicSpGames) {
    runners.push({
      id: `heroic-game-${hg.appName || hg.title}`,
      type: 'heroic',
      label: `Heroic: ${hg.title}`,
      binaryPath: hg.wineBinary || heroicBin || undefined,
      prefixPath: hg.winePrefix,
    });
  }
  if ((heroicBin || heroicFlatpak) && heroicSpGames.length === 0) {
    runners.push({
      id: 'heroic',
      type: 'heroic',
      label: heroicBin ? 'Heroic Games Launcher' : 'Heroic (Flatpak)',
      binaryPath: heroicBin || 'flatpak',
    });
  }

  // 5. Bottles
  const bottlesBin = whichSync('bottles-cli');
  const bottlesList = scanBottlesPrefixes();
  for (const b of bottlesList.slice(0, 5)) {
    runners.push({
      id: `bottles-${b.name}`,
      type: 'bottles',
      label: `Bottles: ${b.name}`,
      binaryPath: bottlesBin || 'flatpak',
      prefixPath: b.prefix,
      bottlesName: b.name,
    });
  }

  // 6. System Wine / Wine64
  const wineBin = whichSync('wine64') || whichSync('wine');
  if (wineBin) {
    runners.push({
      id: 'wine',
      type: 'wine',
      label: `System Wine (${path.basename(wineBin)})`,
      binaryPath: wineBin,
      prefixPath: winePrefixHint,
    });
  }

  // 7. Steam CLI
  const steamBin = whichSync('steam');
  if (steamBin && protons.length === 0) {
    runners.push({
      id: 'steam',
      type: 'steam',
      label: 'Steam',
      binaryPath: steamBin,
    });
  }

  return runners;
}

export interface LinuxWineProcessInfo {
  running: boolean;
  pid?: number;
  zombiePids: number[];
  asiLoadedInProcess: boolean;
  loadedWinmmSource: 'win64' | 'system32' | 'none' | 'unknown';
  launcherActive: boolean;
  detectedExePath: string;
  processHasWindow: boolean;
  ageMs: number;
  detectedWinePrefix?: string;
}

function getSystemUptimeSec(): number {
  try {
    const raw = fs.readFileSync('/proc/uptime', 'utf-8').trim();
    return Number.parseFloat(raw.split(/\s+/)[0]) || 0;
  } catch {
    return 0;
  }
}

function readProcessStartAgeMs(pid: number, uptimeSec: number): { ageMs: number; isDefunct: boolean } {
  try {
    const statRaw = fs.readFileSync(`/proc/${pid}/stat`, 'utf-8');
    const closeParen = statRaw.lastIndexOf(')');
    if (closeParen === -1) return { ageMs: 0, isDefunct: false };
    const fields = statRaw.slice(closeParen + 2).trim().split(/\s+/);
    const state = fields[0] || '';
    // field index 19 (0-based after state) is starttime in clock ticks (100 Hz on x86_64 Linux)
    const startTicks = Number.parseInt(fields[19] || '0', 10);
    const startSec = startTicks / 100;
    const ageMs = uptimeSec > 0 && startSec > 0 ? Math.max(0, Math.round((uptimeSec - startSec) * 1000)) : 0;
    return { ageMs, isDefunct: state === 'Z' };
  } catch {
    return { ageMs: 0, isDefunct: false };
  }
}

function readProcessWinePrefix(pid: number): string | undefined {
  try {
    const envRaw = fs.readFileSync(`/proc/${pid}/environ`, 'utf-8');
    for (const entry of envRaw.split('\0')) {
      if (entry.startsWith('WINEPREFIX=')) {
        return entry.slice('WINEPREFIX='.length).trim();
      }
      if (entry.startsWith('STEAM_COMPAT_DATA_PATH=')) {
        const compat = entry.slice('STEAM_COMPAT_DATA_PATH='.length).trim();
        if (compat) {
          const pfx = path.join(compat, 'pfx');
          return fs.existsSync(pfx) ? pfx : compat;
        }
      }
    }
  } catch {
    // ignore permission errors on other users' processes
  }
  return undefined;
}

function inspectProcessMaps(
  pid: number,
  shippingExeLower: string
): { hasAsi: boolean; exePath: string; winmmSource: 'win64' | 'system32' | 'none' | 'unknown' } {
  let hasAsi = false;
  let exePath = '';
  let winmmSource: 'win64' | 'system32' | 'none' | 'unknown' = 'none';
  try {
    const maps = fs.readFileSync(`/proc/${pid}/maps`, 'utf-8');
    for (const line of maps.split('\n')) {
      const lower = line.toLowerCase();
      if (!hasAsi && lower.includes('silveriumruntime.asi')) {
        hasAsi = true;
      }
      if (lower.includes('winmm.dll')) {
        if (lower.includes('/binaries/win64/winmm.dll')) {
          winmmSource = 'win64';
        } else if (winmmSource !== 'win64') {
          winmmSource = 'system32';
        }
      }
      if (!exePath && lower.includes(shippingExeLower)) {
        const pathIdx = line.indexOf('/');
        if (pathIdx !== -1) {
          const mapped = line.slice(pathIdx).replace(/\s+\(deleted\)$/, '').trim();
          if (mapped && fs.existsSync(mapped)) {
            exePath = mapped;
          }
        }
      }
    }
  } catch {
    winmmSource = 'unknown';
  }
  return { hasAsi, exePath, winmmSource };
}

export function queryLinuxWineGameProcess(shippingProcessStem: string): LinuxWineProcessInfo {
  const empty: LinuxWineProcessInfo = {
    running: false,
    zombiePids: [],
    asiLoadedInProcess: false,
    loadedWinmmSource: 'unknown',
    launcherActive: false,
    detectedExePath: '',
    processHasWindow: false,
    ageMs: 0,
  };
  if (!IS_LINUX) return empty;

  const targetExeLower = `${shippingProcessStem.toLowerCase()}.exe`;
  const uptimeSec = getSystemUptimeSec();
  let launcherActive = false;

  interface MatchProc {
    pid: number;
    ageMs: number;
    isDefunct: boolean;
    hasAsi: boolean;
    winmmSource: 'win64' | 'system32' | 'none' | 'unknown';
    exePath: string;
    winePrefix?: string;
    isDirectWineExe: boolean;
  }

  const matches: MatchProc[] = [];

  let procEntries: string[];
  try {
    procEntries = fs.readdirSync('/proc');
  } catch {
    return empty;
  }

  for (const name of procEntries) {
    if (!/^\d+$/.test(name)) continue;
    const pid = Number.parseInt(name, 10);
    if (pid === process.pid) continue;

    let cmdlineRaw = '';
    try {
      cmdlineRaw = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf-8');
    } catch {
      continue;
    }
    if (!cmdlineRaw) continue;

    const argv = cmdlineRaw.split('\0').filter(Boolean);
    if (argv.length === 0) continue;

    const arg0Lower = argv[0].toLowerCase();
    // Skip wrapper shells / steam / python proton scripts / wineserver
    if (
      arg0Lower.includes('python') ||
      arg0Lower.endsWith('/sh') ||
      arg0Lower.endsWith('/bash') ||
      arg0Lower.includes('pressure-vessel') ||
      arg0Lower.includes('reaper') ||
      arg0Lower.includes('bwrap')
    ) {
      continue;
    }

    const joinedLower = argv.join(' ').toLowerCase();
    if (
      !launcherActive &&
      (joinedLower.includes('silverpalaceclient.exe') ||
        (joinedLower.includes('launcher.exe') && joinedLower.includes('silverpalace')))
    ) {
      launcherActive = true;
    }
    if (!joinedLower.includes(targetExeLower)) continue;

    const { ageMs, isDefunct } = readProcessStartAgeMs(pid, uptimeSec);
    if (isDefunct) continue;

    const winePrefix = readProcessWinePrefix(pid);
    const { hasAsi, exePath: mappedExePath, winmmSource } = inspectProcessMaps(pid, targetExeLower);
    let exePath = mappedExePath;
    if (!exePath) {
      const exeArg = argv.find((a) => a.toLowerCase().includes(targetExeLower));
      if (exeArg) {
        const translated = wineToLinuxPath(exeArg, winePrefix);
        if (translated && fs.existsSync(translated)) {
          exePath = translated;
        }
      }
    }

    const isDirectWineExe = arg0Lower.endsWith(targetExeLower) || arg0Lower.includes(targetExeLower);
    matches.push({
      pid,
      ageMs,
      isDefunct,
      hasAsi,
      winmmSource,
      exePath,
      winePrefix,
      isDirectWineExe,
    });
  }

  if (matches.length === 0) return { ...empty, launcherActive };

  // Prefer the direct Wine exe process with SilveriumRuntime loaded or newest active process
  matches.sort((a, b) => {
    if (a.hasAsi !== b.hasAsi) return a.hasAsi ? -1 : 1;
    if (a.isDirectWineExe !== b.isDirectWineExe) return a.isDirectWineExe ? -1 : 1;
    return a.ageMs - b.ageMs;
  });

  const active = matches[0];
  const zombiePids = matches.slice(1).map((m) => m.pid);

  return {
    running: true,
    pid: active.pid,
    zombiePids,
    asiLoadedInProcess: active.hasAsi,
    loadedWinmmSource: active.winmmSource,
    launcherActive,
    detectedExePath: active.exePath,
    processHasWindow: active.ageMs > 5000,
    ageMs: active.ageMs,
    detectedWinePrefix: active.winePrefix,
  };
}

export async function forceCloseLinuxSilverPalaceProcesses(
  shippingProcessStem: string
): Promise<{ closedCount: number; ok: boolean; error?: string }> {
  if (!IS_LINUX) return { closedCount: 0, ok: true };
  const targets = [`${shippingProcessStem.toLowerCase()}.exe`, 'silverpalaceclient.exe'];

  const findMatchingPids = (): number[] => {
    const pids: number[] = [];
    let procEntries: string[] = [];
    try {
      procEntries = fs.readdirSync('/proc');
    } catch {
      return pids;
    }
    for (const name of procEntries) {
      if (!/^\d+$/.test(name)) continue;
      const pid = Number.parseInt(name, 10);
      if (pid === process.pid) continue;
      try {
        const raw = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf-8');
        if (!raw) continue;
        const lower = raw.replace(/\0/g, ' ').toLowerCase();
        if (targets.some((t) => lower.includes(t))) {
          pids.push(pid);
        }
      } catch {
        // ignore
      }
    }
    return pids;
  };

  const initial = findMatchingPids();
  let closedCount = 0;
  for (const pid of initial) {
    try {
      process.kill(pid, 'SIGTERM');
      closedCount += 1;
    } catch {
      // already gone
    }
  }

  const deadline = Date.now() + 4500;
  while (Date.now() < deadline) {
    const remaining = findMatchingPids();
    if (remaining.length === 0) {
      return { closedCount, ok: true };
    }
    if (deadline - Date.now() < 1500) {
      for (const pid of remaining) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // ignore
        }
      }
    }
    await new Promise((r) => setTimeout(r, 150));
  }

  return {
    closedCount,
    ok: findMatchingPids().length === 0,
    error: 'Silver Palace process is still exiting. Wait a moment and try again.',
  };
}

export async function killLinuxZombieProcesses(
  shippingProcessStem: string
): Promise<{ ok: boolean; killed: number; error?: string }> {
  try {
    const info = queryLinuxWineGameProcess(shippingProcessStem);
    const targets = info.zombiePids.length > 0 ? info.zombiePids : info.pid ? [info.pid] : [];
    let killed = 0;
    for (const pid of targets) {
      try {
        process.kill(pid, 'SIGTERM');
        killed += 1;
      } catch {
        // already exited
      }
    }
    return { ok: true, killed };
  } catch (err) {
    return {
      ok: false,
      killed: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function extractArchiveLinux(
  archivePath: string,
  destDir: string,
  preferred7zaBins: string[]
): Promise<void> {
  const errors: string[] = [];
  const candidates = [
    ...preferred7zaBins,
    whichSync('7z'),
    whichSync('7za'),
  ].filter((p): p is string => Boolean(p && fs.existsSync(p)));

  for (const bin of candidates) {
    ensureExecutableBit(bin);
    try {
      await execFileAsync(bin, ['x', archivePath, `-o${destDir}`, '-y'], {
        timeout: 120000,
      });
      return;
    } catch (err) {
      errors.push(`${path.basename(bin)}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const lower = archivePath.toLowerCase();
  if (lower.endsWith('.rar')) {
    const unrarBin = whichSync('unrar');
    if (unrarBin) {
      try {
        await execFileAsync(unrarBin, ['x', '-o+', '-y', archivePath, `${destDir}${path.sep}`], {
          timeout: 120000,
        });
        return;
      } catch (err) {
        errors.push(`unrar: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    const unarBin = whichSync('unar');
    if (unarBin) {
      try {
        await execFileAsync(unarBin, ['-f', '-o', destDir, archivePath], {
          timeout: 120000,
        });
        return;
      } catch (err) {
        errors.push(`unar: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  if (lower.endsWith('.zip')) {
    const unzipBin = whichSync('unzip');
    if (unzipBin) {
      try {
        await execFileAsync(unzipBin, ['-o', '-q', archivePath, '-d', destDir], {
          timeout: 120000,
        });
        return;
      } catch (err) {
        errors.push(`unzip: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  const tarBin = whichSync('bsdtar') || whichSync('tar');
  if (tarBin) {
    try {
      await execFileAsync(tarBin, ['-xf', archivePath, '-C', destDir], {
        timeout: 120000,
      });
      return;
    } catch (err) {
      errors.push(`tar: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  throw new Error(
    `Failed to extract "${path.basename(archivePath)}" on Linux: ${errors.join(' | ') || 'No archive tool (7z/unzip/tar) found'}`
  );
}

export const WINE_OVERRIDABLE_PROXY_DLLS = new Set([
  'winmm',
  'dinput8',
  'version',
  'dxgi',
  'dsound',
  'dbghelp',
  'dwmapi',
  'winhttp',
  'xinput1_3',
  'xinput1_4',
  'bink2w64',
]);

const appliedRegistryOverrides = new Set<string>();

function resolveWineBinaryForPrefix(
  winePrefix?: string | null,
  preferredBinary?: string | null
): string | null {
  const candidates: string[] = [];

  const pushFromProtonOrWine = (binPath?: string | null) => {
    if (!binPath) return;
    if (binPath.endsWith('/proton')) {
      const dir = path.dirname(binPath);
      candidates.push(
        path.join(dir, 'files', 'bin', 'wine'),
        path.join(dir, 'dist', 'bin', 'wine')
      );
    } else if (fs.existsSync(binPath)) {
      candidates.push(binPath);
    }
  };

  pushFromProtonOrWine(preferredBinary);

  // Check Heroic GamesConfig for this prefix
  if (winePrefix) {
    const normPfx = path.resolve(winePrefix);
    for (const hg of scanHeroicGames()) {
      if (hg.winePrefix && path.resolve(hg.winePrefix) === normPfx && hg.wineBinary) {
        pushFromProtonOrWine(hg.wineBinary);
      }
    }
  }

  for (const p of findProtonInstallations()) {
    pushFromProtonOrWine(p.binaryPath);
  }

  const sysWine = whichSync('wine64') || whichSync('wine');
  if (sysWine) candidates.push(sysWine);

  for (const c of candidates) {
    try {
      if (c && fs.existsSync(c)) return c;
    } catch {
      // ignore
    }
  }
  return null;
}

export function patchWineUserRegFileSync(winePrefix: string, dllNames: string[]): boolean {
  if (!winePrefix || dllNames.length === 0) return false;
  try {
    let resolvedPrefix = path.resolve(winePrefix);
    if (fs.existsSync(path.join(resolvedPrefix, 'pfx', 'user.reg'))) {
      resolvedPrefix = path.join(resolvedPrefix, 'pfx');
    }
    const userRegPath = path.join(resolvedPrefix, 'user.reg');
    const normalized = Array.from(
      new Set(
        dllNames
          .map((d) => d.trim().toLowerCase().replace(/\.dll$/i, ''))
          .filter((d) => Boolean(d) && /^[a-z0-9_.-]+$/.test(d))
      )
    );
    if (normalized.length === 0) return false;

    const sectionHeader = '[Software\\\\Wine\\\\DllOverrides]';
    let content = fs.existsSync(userRegPath)
      ? fs.readFileSync(userRegPath, 'utf-8')
      : 'WINE REGISTRY Version 2\n;; All keys relative to \\\\User\\\\S-1-5-21\n\n';

    const lines = content.split(/\r?\n/);
    const secIdx = lines.findIndex(
      (line) => line.trim().toLowerCase() === sectionHeader.toLowerCase()
    );

    if (secIdx === -1) {
      while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
      lines.push('', sectionHeader);
      for (const dll of normalized) {
        lines.push(`"${dll}"="native,builtin"`);
      }
      lines.push('');
    } else {
      let endIdx = lines.length;
      for (let i = secIdx + 1; i < lines.length; i++) {
        if (lines[i].trim().startsWith('[')) {
          endIdx = i;
          break;
        }
      }
      for (const dll of normalized) {
        const keyLower = `"${dll}"=`;
        const existingIdx = lines
          .slice(secIdx + 1, endIdx)
          .findIndex((line) => line.trim().toLowerCase().startsWith(keyLower));
        if (existingIdx !== -1) {
          lines[secIdx + 1 + existingIdx] = `"${dll}"="native,builtin"`;
        } else {
          lines.splice(endIdx, 0, `"${dll}"="native,builtin"`);
          endIdx += 1;
        }
      }
    }

    fs.mkdirSync(resolvedPrefix, { recursive: true });
    fs.writeFileSync(userRegPath, lines.join('\n'), 'utf-8');
    return true;
  } catch {
    return false;
  }
}

export async function applyWinePrefixDllOverrides(
  winePrefix: string | null | undefined,
  dllNames: string[],
  preferredBinary?: string | null
): Promise<{ ok: boolean; applied: string[]; error?: string }> {
  if (!IS_LINUX || !winePrefix || dllNames.length === 0) {
    return { ok: true, applied: [] };
  }

  let resolvedPrefix = path.resolve(winePrefix);
  if (fs.existsSync(path.join(resolvedPrefix, 'pfx', 'system.reg'))) {
    resolvedPrefix = path.join(resolvedPrefix, 'pfx');
  }
  if (!fs.existsSync(path.join(resolvedPrefix, 'system.reg'))) {
    return {
      ok: false,
      applied: [],
      error: `Wine prefix not initialized yet at ${resolvedPrefix}`,
    };
  }

  const normalizedDlls = Array.from(
    new Set(
      dllNames
        .map((d) => d.trim().toLowerCase().replace(/\.dll$/i, ''))
        .filter((d) => Boolean(d) && /^[a-z0-9_.-]+$/.test(d))
    )
  );
  if (normalizedDlls.length === 0) return { ok: true, applied: [] };

  const pending = normalizedDlls.filter(
    (dll) => !appliedRegistryOverrides.has(`${resolvedPrefix}::${dll}`)
  );
  if (pending.length === 0) {
    return { ok: true, applied: [] };
  }

  // Always patch user.reg directly first so Proton/GE-Proton prefixes work even if system wine mismatches.
  const patchedFile = patchWineUserRegFileSync(resolvedPrefix, pending);

  const wineBin = resolveWineBinaryForPrefix(resolvedPrefix, preferredBinary);
  if (!wineBin) {
    if (patchedFile) {
      pending.forEach((dll) => appliedRegistryOverrides.add(`${resolvedPrefix}::${dll}`));
      return { ok: true, applied: pending };
    }
    return {
      ok: false,
      applied: [],
      error: 'No wine binary found to update prefix DllOverrides registry.',
    };
  }

  const applied: string[] = [];
  for (const dll of pending) {
    try {
      await execFileAsync(
        wineBin,
        [
          'reg',
          'add',
          'HKEY_CURRENT_USER\\Software\\Wine\\DllOverrides',
          '/v',
          dll,
          '/d',
          'native,builtin',
          '/f',
        ],
        {
          env: {
            ...process.env,
            WINEPREFIX: resolvedPrefix,
            WINEDEBUG: '-all',
          },
          timeout: 15000,
        }
      );
      appliedRegistryOverrides.add(`${resolvedPrefix}::${dll}`);
      applied.push(dll);
    } catch (err) {
      if (patchedFile) {
        appliedRegistryOverrides.add(`${resolvedPrefix}::${dll}`);
        applied.push(dll);
        continue;
      }
      return {
        ok: false,
        applied,
        error: `wine reg add failed for ${dll}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  return { ok: true, applied };
}

export async function launchGameOnLinux(params: {
  exePath: string;
  args: string;
  usedTarget: LaunchTarget;
  cfg: SilveriumConfig;
  needWinmmOverride: boolean;
  extraDllOverrides?: string[];
  baseNote?: string;
}): Promise<{
  ok: boolean;
  launchedExe?: string;
  usedTarget?: LaunchTarget;
  note?: string;
  error?: string;
}> {
  const { exePath, args, usedTarget, cfg, needWinmmOverride, extraDllOverrides, baseNote } = params;
  const runnerCfg: LinuxRunnerConfig = cfg.linuxRunner || { runnerType: 'auto' };
  const exeBase = path.basename(exePath);
  const workDir = path.dirname(exePath);

  // Infer Wine prefix if user didn't explicitly configure one
  const winePrefix =
    runnerCfg.winePrefix?.trim() ||
    inferWinePrefixFromPath(exePath) ||
    inferWinePrefixFromPath(cfg.win64PluginsPath) ||
    inferWinePrefixFromPath(cfg.launcherPath) ||
    process.env.WINEPREFIX ||
    path.join(os.homedir(), '.wine');

  const requiredDllStems = Array.from(
    new Set([
      ...(needWinmmOverride ? ['winmm'] : []),
      ...(extraDllOverrides || []).map((d) => d.trim().toLowerCase().replace(/\.dll$/i, '')),
    ])
  ).filter(Boolean);

  const userExtraEnv = parseEnvPairs(runnerCfg.extraEnv);
  const launchEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ...userExtraEnv,
    WINEPREFIX: winePrefix,
  };

  if (requiredDllStems.length > 0) {
    launchEnv.WINEDLLOVERRIDES = mergeWineDllOverrides(
      userExtraEnv.WINEDLLOVERRIDES || process.env.WINEDLLOVERRIDES,
      requiredDllStems.map((d) => `${d}=n,b`)
    );
    // Also persist DllOverrides into the Wine prefix registry (like Aurora) so Heroic/Steam/Epic URI launches load proxy DLLs too
    await applyWinePrefixDllOverrides(
      winePrefix,
      requiredDllStems,
      runnerCfg.protonOrWineBinary
    );
  }

  const parsedArgs = args ? splitCommandArgs(args) : [];

  const spawnDetached = (cmd: string, cmdArgs: string[], env: NodeJS.ProcessEnv, cwd = workDir) => {
    const child = spawn(cmd, cmdArgs, {
      cwd: fs.existsSync(cwd) ? cwd : os.homedir(),
      env,
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
  };

  // Native Linux script/binary selected directly (not a .exe)
  if (!/\.exe$/i.test(exePath)) {
    ensureExecutableBit(exePath);
    spawnDetached(exePath, parsedArgs, launchEnv);
    return {
      ok: true,
      launchedExe: exeBase,
      usedTarget,
      note: baseNote || `Launched ${exeBase} directly on Linux.`,
    };
  }

  const detectedRunners = detectLinuxRunners(winePrefix);
  let chosenType = runnerCfg.runnerType || 'auto';

  if (chosenType === 'auto') {
    // Check if prefix belongs to Steam compatdata
    const isSteamPrefix = /[/\\]steamapps[/\\]compatdata[/\\]/i.test(winePrefix);
    const hasProton = detectedRunners.find((r) => r.type === 'steam' && r.binaryPath?.endsWith('/proton'));
    const hasUmu = detectedRunners.find((r) => r.type === 'umu');
    const hasMatchingLutris = detectedRunners.find((r) => r.type === 'lutris' && r.lutrisSlug);
    const hasBottle = detectedRunners.find(
      (r) => r.type === 'bottles' && r.prefixPath && path.resolve(r.prefixPath) === path.resolve(winePrefix)
    );
    const hasWine = detectedRunners.find((r) => r.type === 'wine');

    if (runnerCfg.customLaunchCommand?.trim()) {
      chosenType = 'custom';
    } else if (isSteamPrefix && hasProton) {
      chosenType = 'steam';
    } else if (hasUmu) {
      chosenType = 'umu';
    } else if (hasBottle) {
      chosenType = 'bottles';
    } else if (hasMatchingLutris && !hasProton) {
      chosenType = 'lutris';
    } else if (hasProton) {
      chosenType = 'steam';
    } else if (hasWine) {
      chosenType = 'wine';
    } else {
      return {
        ok: false,
        error:
          'No Linux Wine/Proton runner found. Install Proton (via Steam), Wine, umu-run, Lutris, or configure a custom launch command in Settings -> Linux Runner.',
      };
    }
  }

  try {
    if (chosenType === 'custom') {
      const template = runnerCfg.customLaunchCommand?.trim();
      if (!template) {
        return {
          ok: false,
          error: 'Custom launch command is empty. Set it in Settings -> Linux Runner.',
        };
      }
      const tokens = splitCommandArgs(template).flatMap((tok) => {
        if (tok === '{exe}') return [exePath];
        if (tok === '{args}') return parsedArgs;
        return [tok.replace(/\{exe\}/g, exePath).replace(/\{args\}/g, args)];
      });
      if (!template.includes('{exe}')) {
        tokens.push(exePath, ...parsedArgs);
      }
      const [cmd, ...cmdArgs] = tokens;
      spawnDetached(cmd, cmdArgs, launchEnv);
      return {
        ok: true,
        launchedExe: exeBase,
        usedTarget,
        note:
          baseNote ||
          `Launched ${exeBase} via custom runner${needWinmmOverride ? ' (WINEDLLOVERRIDES=winmm=n,b)' : ''}.`,
      };
    }

    if (chosenType === 'steam') {
      const protonBin =
        runnerCfg.protonOrWineBinary?.trim() ||
        detectedRunners.find((r) => r.type === 'steam' && r.binaryPath?.endsWith('/proton'))?.binaryPath;

      // Prefer launching directly through Proton if binary exists (so WINEDLLOVERRIDES is guaranteed!)
      if (protonBin && fs.existsSync(protonBin) && !runnerCfg.steamAppId?.trim()) {
        const compatDataPath = path.basename(winePrefix) === 'pfx'
          ? path.dirname(winePrefix)
          : winePrefix;
        const steamClientInstall =
          getSteamLibraryPaths()[0] || path.join(os.homedir(), '.local', 'share', 'Steam');
        const protonEnv: NodeJS.ProcessEnv = {
          ...launchEnv,
          STEAM_COMPAT_DATA_PATH: compatDataPath,
          STEAM_COMPAT_CLIENT_INSTALL_PATH: steamClientInstall,
        };
        spawnDetached(protonBin, ['run', exePath, ...parsedArgs], protonEnv);
        return {
          ok: true,
          launchedExe: exeBase,
          usedTarget,
          note:
            baseNote ||
            `Launched ${exeBase} via ${path.basename(path.dirname(protonBin))}${needWinmmOverride ? ' with WINEDLLOVERRIDES=winmm=n,b' : ''}.`,
        };
      }

      if (runnerCfg.steamAppId?.trim()) {
        const steamBin = whichSync('steam');
        if (!steamBin) {
          return { ok: false, error: 'Steam binary not found in PATH.' };
        }
        spawnDetached(steamBin, ['-applaunch', runnerCfg.steamAppId.trim()], launchEnv);
        return {
          ok: true,
          launchedExe: exeBase,
          usedTarget,
          note: needWinmmOverride
            ? `Triggered Steam App ${runnerCfg.steamAppId.trim()}. Ensure Steam Launch Options include: WINEDLLOVERRIDES="winmm=n,b" %command%`
            : `Triggered Steam App ${runnerCfg.steamAppId.trim()}.`,
        };
      }

      return {
        ok: false,
        error:
          'No Proton binary or Steam AppID configured. Set a Proton binary or Steam AppID in Settings -> Linux Runner.',
      };
    }

    if (chosenType === 'umu') {
      const umuBin = runnerCfg.protonOrWineBinary?.trim() || whichSync('umu-run');
      if (!umuBin) {
        return { ok: false, error: 'umu-run not found in PATH.' };
      }
      const umuEnv: NodeJS.ProcessEnv = {
        ...launchEnv,
        GAMEID: launchEnv.GAMEID || 'umu-silverpalace',
      };
      const proton = findProtonInstallations()[0];
      if (!umuEnv.PROTONPATH && proton) {
        umuEnv.PROTONPATH = path.dirname(proton.binaryPath);
      }
      spawnDetached(umuBin, [exePath, ...parsedArgs], umuEnv);
      return {
        ok: true,
        launchedExe: exeBase,
        usedTarget,
        note:
          baseNote ||
          `Launched ${exeBase} via umu-run${needWinmmOverride ? ' (WINEDLLOVERRIDES=winmm=n,b)' : ''}.`,
      };
    }

    if (chosenType === 'lutris') {
      const lutrisBin = whichSync('lutris');
      const slug =
        runnerCfg.lutrisSlug?.trim() ||
        detectedRunners.find((r) => r.type === 'lutris' && r.lutrisSlug)?.lutrisSlug;
      if (lutrisBin && slug) {
        spawnDetached(lutrisBin, [`lutris:rungame/${slug}`], launchEnv);
        return {
          ok: true,
          launchedExe: exeBase,
          usedTarget,
          note: needWinmmOverride
            ? `Launched Lutris game "${slug}". Ensure DLL override winmm=n,b is set in Lutris if launching via Lutris UI.`
            : `Launched Lutris game "${slug}".`,
        };
      }
      // Fallback: run exe directly with configured/detected wine binary inside prefix
      const wineBin = runnerCfg.protonOrWineBinary?.trim() || whichSync('wine64') || whichSync('wine');
      if (wineBin) {
        spawnDetached(wineBin, [exePath, ...parsedArgs], launchEnv);
        return {
          ok: true,
          launchedExe: exeBase,
          usedTarget,
          note:
            baseNote ||
            `Launched ${exeBase} via Wine in Lutris prefix${needWinmmOverride ? ' (WINEDLLOVERRIDES=winmm=n,b)' : ''}.`,
        };
      }
      return {
        ok: false,
        error: 'Configure your Lutris game slug or Wine binary in Settings -> Linux Runner.',
      };
    }

    if (chosenType === 'bottles') {
      const bottleName =
        runnerCfg.bottlesName?.trim() ||
        detectedRunners.find((r) => r.type === 'bottles' && r.bottlesName)?.bottlesName;
      const bottlesCli = whichSync('bottles-cli');
      if (bottleName && bottlesCli) {
        spawnDetached(
          bottlesCli,
          ['run', '-b', bottleName, '-e', exePath, ...(args ? ['--args', args] : [])],
          launchEnv
        );
        return {
          ok: true,
          launchedExe: exeBase,
          usedTarget,
          note: `Launched ${exeBase} in Bottle "${bottleName}".`,
        };
      }
      if (bottleName && whichSync('flatpak')) {
        spawnDetached(
          'flatpak',
          [
            'run',
            '--command=bottles-cli',
            'com.usebottles.bottles',
            'run',
            '-b',
            bottleName,
            '-e',
            exePath,
          ],
          launchEnv
        );
        return {
          ok: true,
          launchedExe: exeBase,
          usedTarget,
          note: `Launched ${exeBase} in Flatpak Bottle "${bottleName}".`,
        };
      }
      return {
        ok: false,
        error: 'Bottle name or bottles-cli not found. Set your Bottle name in Settings -> Linux Runner.',
      };
    }

    if (chosenType === 'heroic') {
      // If Silver Palace Epic edition is installed and registered in Heroic, prefer launching via heroic:// URI
      // (DLL overrides were already written into the Heroic prefix registry above!)
      const isEpicInstall = Boolean(
        cfg.win64PluginsPath &&
          fs.existsSync(path.join(cfg.win64PluginsPath, 'EOSSDK-Win64-Shipping.dll'))
      );
      const heroicGame = scanHeroicGames().find((g) =>
        /silver.?palace/i.test(`${g.title} ${g.installPath || ''} ${g.winePrefix || ''}`)
      );
      const xdgOpen = whichSync('xdg-open');
      if (isEpicInstall && xdgOpen && (heroicGame?.appName || whichSync('heroic'))) {
        const appName = heroicGame?.appName || SILVER_PALACE_EPIC_APP_ID;
        const uri = `heroic://launch?appName=${appName}&runner=legendary`;
        spawnDetached(xdgOpen, [uri], launchEnv);
        return {
          ok: true,
          launchedExe: exeBase,
          usedTarget,
          note: `Launched Silver Palace via Heroic (${appName}) with prefix Wine DLL overrides (${requiredDllStems.join(', ') || 'vanilla'}).`,
        };
      }

      const runnerBin =
        runnerCfg.protonOrWineBinary?.trim() ||
        heroicGame?.wineBinary ||
        findProtonInstallations()[0]?.binaryPath ||
        whichSync('wine64') ||
        whichSync('wine');
      if (runnerBin && runnerBin.endsWith('/proton')) {
        const compatDataPath = path.basename(winePrefix) === 'pfx'
          ? path.dirname(winePrefix)
          : winePrefix;
        spawnDetached(runnerBin, ['run', exePath, ...parsedArgs], {
          ...launchEnv,
          STEAM_COMPAT_DATA_PATH: compatDataPath,
          STEAM_COMPAT_CLIENT_INSTALL_PATH:
            getSteamLibraryPaths()[0] || path.join(os.homedir(), '.local', 'share', 'Steam'),
        });
        return {
          ok: true,
          launchedExe: exeBase,
          usedTarget,
          note: `Launched ${exeBase} in Heroic prefix with Proton${requiredDllStems.length ? ` (WINEDLLOVERRIDES=${requiredDllStems.join(',')}=n,b)` : ''}.`,
        };
      }
      if (runnerBin) {
        spawnDetached(runnerBin, [exePath, ...parsedArgs], launchEnv);
        return {
          ok: true,
          launchedExe: exeBase,
          usedTarget,
          note: `Launched ${exeBase} in Heroic prefix with Wine${requiredDllStems.length ? ` (WINEDLLOVERRIDES=${requiredDllStems.join(',')}=n,b)` : ''}.`,
        };
      }
      return {
        ok: false,
        error: 'Configure your Heroic Proton/Wine binary in Settings -> Linux Runner.',
      };
    }

    // Default: wine
    const wineBin =
      runnerCfg.protonOrWineBinary?.trim() || whichSync('wine64') || whichSync('wine');
    if (!wineBin) {
      return {
        ok: false,
        error: 'Wine binary not found. Install wine or select Proton/Lutris in Settings -> Linux Runner.',
      };
    }
    spawnDetached(wineBin, [exePath, ...parsedArgs], launchEnv);
    return {
      ok: true,
      launchedExe: exeBase,
      usedTarget,
      note:
        baseNote ||
        `Launched ${exeBase} via Wine${needWinmmOverride ? ' (WINEDLLOVERRIDES=winmm=n,b)' : ''}.`,
    };
  } catch (err) {
    return {
      ok: false,
      error: `Failed to launch ${exeBase} on Linux: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function mapKeyToXdotool(rawKey: string): string {
  const parts = rawKey
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  const mapped = parts.map((p) => {
    const low = p.toLowerCase();
    if (low === 'ctrl' || low === 'control' || low === 'commandorcontrol') return 'ctrl';
    if (low === 'alt') return 'alt';
    if (low === 'shift') return 'shift';
    if (/^f\d{1,2}$/.test(low)) return low.toUpperCase();
    if (low === 'esc') return 'Escape';
    if (low === 'enter') return 'Return';
    if (low === 'space') return 'space';
    if (low === 'tab') return 'Tab';
    if (low === 'up') return 'Up';
    if (low === 'down') return 'Down';
    if (low === 'left') return 'Left';
    if (low === 'right') return 'Right';
    if (low === 'home') return 'Home';
    if (low === 'end') return 'End';
    if (low === 'insert') return 'Insert';
    if (low === 'delete') return 'Delete';
    if (low === 'pageup') return 'Page_Up';
    if (low === 'pagedown') return 'Page_Down';
    return p;
  });
  return mapped.join('+');
}

export async function pulseLinuxKeyFallback(
  rawKey: string
): Promise<{ ok: boolean; error?: string }> {
  const xdotool = whichSync('xdotool');
  if (!xdotool) {
    return {
      ok: false,
      error:
        'Could not deliver key via SilveriumRuntime IPC (is Silver Palace running with SilveriumRuntime.asi?) and xdotool is not installed.',
    };
  }

  try {
    const { stdout } = await execFileAsync(
      xdotool,
      ['search', '--onlyvisible', '--name', 'Silver Palace'],
      { timeout: 2500 }
    );
    const winId = stdout.trim().split(/\s+/).find(Boolean);
    if (!winId) {
      return {
        ok: false,
        error: 'Silver Palace window not found via X11/XWayland. Use SilveriumRuntime.asi for native Wayland key delivery.',
      };
    }
    const xdoKey = mapKeyToXdotool(rawKey);
    await execFileAsync(xdotool, ['key', '--window', winId, xdoKey], { timeout: 2500 });
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: `Could not send "${rawKey}" to Silver Palace on Linux (Wayland restricts synthetic X11 input unless SilveriumRuntime.asi is active).`,
    };
  }
}
