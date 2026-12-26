import * as fs from 'node:fs';
import * as path from 'node:path';

const entry = /(?:^|[\\/])Scripts[\\/]main\.lua$/i;

export function hasLuaMod(files: string[]): boolean {
  return files.some((file) => entry.test(file));
}

// Don't strip the mod name or a deployment prefix from a single-folder archive.
export function keepLuaFolder(folder: string): boolean {
  return (
    fs.existsSync(path.join(folder, 'Scripts', 'main.lua')) ||
    fs.existsSync(path.join(folder, 'Win64', 'ue4ss')) ||
    fs.existsSync(path.join(folder, 'Mods'))
  );
}

interface LuaLayout {
  names: string[];
  targets: Map<string, string>;
  runtime: Map<string, string>;
  markers: Set<string>;
  defaults: string;
}

export function luaLayout(files: string[]): LuaLayout | undefined {
  const scripts = files.filter((file) => entry.test(file));
  if (!scripts.length) return;
  const folders = scripts.map((file) => path.dirname(path.dirname(file)));
  const names = folders.map((folder) => path.basename(folder));
  if (
    names.some((name) => /[:;#\r\n]/.test(name)) ||
    new Set(names.map((n) => n.toLowerCase())).size !== names.length
  ) {
    throw new Error('Invalid or duplicate UE4SS mod folder name');
  }
  const targets = new Map<string, string>();
  const markers = new Set<string>();
  const bundled = path.dirname(folders[0]);
  const modsDir = path.basename(bundled).toLowerCase() === 'mods' ? bundled : undefined;
  const loader = modsDir && path.dirname(modsDir);
  const includesRuntime =
    loader &&
    path.basename(loader).toLowerCase() === 'ue4ss' &&
    fs.existsSync(path.join(loader, 'UE4SS.dll'));
  const runtime = new Map<string, string>();
  for (const file of files) {
    const i = folders.findIndex((folder) => file.startsWith(folder + path.sep));
    if (i !== -1) {
      const rel = path.relative(folders[i], file);
      if (/^enabled\.txt$/i.test(rel)) markers.add(names[i]);
      targets.set(file, path.join('ue4ss', 'Mods', names[i], rel));
    } else if (includesRuntime && loader && modsDir) {
      if (file.startsWith(loader + path.sep) && !file.startsWith(modsDir + path.sep)) {
        runtime.set(file, path.join('ue4ss', path.relative(loader, file)));
      } else if (
        path.dirname(file) === path.dirname(loader) &&
        /^dwmapi\.dll$/i.test(path.basename(file))
      ) {
        runtime.set(file, 'dwmapi.dll');
      }
    }
  }
  // A bare Scripts/main.lua uses the managed folder's name. Never use a name
  // supplied by mods.txt as a path, or import entries for unrelated mods.
  const list = modsDir && path.join(modsDir, 'mods.txt');
  const defaults = list && fs.existsSync(list) ? fs.readFileSync(list, 'utf8') : '';
  return { names, targets, runtime, markers, defaults };
}

function setting(line: string) {
  return /^\s*([^;:#\r\n]+?)\s*:\s*([01])\s*(?:;.*)?$/.exec(line);
}

// Save only the rows we change, never a snapshot of the shared mods.txt.
function updateLuaSettings(
  win64: string,
  backup: string,
  layout: LuaLayout,
  enabled: boolean
): void {
  const mods = path.join(win64, 'ue4ss', 'Mods');
  const list = path.join(mods, 'mods.txt');
  const journal = path.join(backup, 'ue4ss-rows.json');
  const saved: [string, string | null][] = fs.existsSync(journal)
    ? JSON.parse(fs.readFileSync(journal, 'utf8'))
    : [];
  if (!enabled && !saved.length) return;
  const before = fs.existsSync(list) ? fs.readFileSync(list, 'utf8') : '';
  const newline = before.includes('\r\n') ? '\r\n' : '\n';
  const rows = before.split(/\r?\n/);
  const defaults = layout.defaults.split(/\r?\n/);
  for (const name of layout.names) {
    const matches = (line: string) => setting(line)?.[1].toLowerCase() === name.toLowerCase();
    const index = rows.findIndex(matches);
    const prior = saved.find(([key]) => key === name);
    const active = `${name} : 1`;
    if (!enabled) {
      if (!prior || rows[index] !== active) continue;
      if (prior[1] === null) rows.splice(index, 1);
      else rows[index] = prior[1];
    } else {
      const declared = defaults.find(matches);
      if (declared && setting(declared)?.[2] === '0' && !layout.markers.has(name)) continue;
      if (index < 0 && !declared && layout.markers.has(name)) continue;
      if (index >= 0 && setting(rows[index])?.[2] === '1') continue;
      if (!prior) saved.push([name, rows[index] ?? null]);
      if (index >= 0) rows[index] = active;
      else rows.splice(rows.length - (rows.at(-1) === '' ? 1 : 0), 0, active);
    }
  }
  if (enabled && saved.length) {
    fs.mkdirSync(backup, { recursive: true });
    fs.writeFileSync(journal, JSON.stringify(saved));
  }
  const after = rows.join(newline);
  if (after !== before) {
    if (after) {
      fs.mkdirSync(mods, { recursive: true });
      fs.writeFileSync(list, after);
    } else if (fs.existsSync(list)) {
      fs.unlinkSync(list);
    }
  }
  if (!enabled) fs.rmSync(journal, { force: true });
}

interface Deployment {
  win64: string;
  backup: string;
  previous: string[];
  protectedFile: (file: string) => boolean;
  copy: (from: string, to: string) => Promise<{ ok: boolean; error?: string }>;
  remove: (file: string) => Promise<{ ok: boolean; error?: string }>;
}

export async function deployLuaMod(layout: LuaLayout, enabled: boolean, io: Deployment) {
  const { win64, backup, previous } = io;
  const deployed: string[] = [];
  const restore = async (files: string[]) => {
    for (const dest of files) {
      const rel = path.relative(win64, dest);
      // Older Win64 deployments also recorded the shared proxy and UE4SS.dll.
      if (!/^ue4ss[\\/]Mods[\\/]/i.test(rel) || io.protectedFile(dest)) continue;
      const original = path.join(backup, rel);
      // Persist settings edited in-game before withdrawing the managed copy.
      if (/\.ini$/i.test(rel) && fs.existsSync(dest)) {
        const source = [...layout.targets].find(([, target]) => target === rel)?.[0];
        if (source) fs.copyFileSync(dest, source);
      }
      const result = fs.existsSync(original)
        ? await io.copy(original, dest)
        : await io.remove(dest);
      if (!result.ok) throw new Error(result.error || `Cannot restore ${rel}`);
      fs.rmSync(original, { force: true });
    }
  };
  if (!enabled) {
    updateLuaSettings(win64, backup, layout, false);
    await restore(previous);
    return deployed;
  }

  // A pre-installed loader may have different settings, backends or proxy DLLs.
  // Treat it as a prerequisite, not a file owned by the first Lua mod imported.
  const installRuntime = !fs.existsSync(path.join(win64, 'ue4ss', 'UE4SS.dll'));
  const added: string[] = [];
  try {
    for (const group of [layout.runtime, layout.targets]) {
      const shared = group === layout.runtime;
      if (shared && !installRuntime) continue;
      for (const [file, rel] of group) {
        if (io.protectedFile(file) || /\.(md|html|pdf|url|exe)$/i.test(file)) continue;
        if (/^(readme|license|changelog|credits)/i.test(path.basename(file))) continue;
        if (/\.txt$/i.test(file) && !/^enabled\.txt$/i.test(path.basename(file))) continue;
        const dest = path.join(win64, rel);
        const owned = previous.includes(dest);
        if (fs.existsSync(dest)) {
          if (shared) continue;
          if (owned) {
            deployed.push(dest);
            continue;
          }
          if (/\.ini$/i.test(file)) continue;
          const original = path.join(backup, rel);
          fs.mkdirSync(path.dirname(original), { recursive: true });
          fs.copyFileSync(dest, original);
        }
        const result = await io.copy(file, dest);
        if (!result.ok) throw new Error(result.error || `Cannot deploy ${rel}`);
        if (!shared) deployed.push(dest);
        if (!owned) added.push(dest);
      }
    }
    updateLuaSettings(win64, backup, layout, true);
    return deployed;
  } catch (error) {
    await restore(added);
    for (const dest of added) {
      if (!/^ue4ss[\\/]Mods[\\/]/i.test(path.relative(win64, dest))) await io.remove(dest);
    }
    throw error;
  }
}
