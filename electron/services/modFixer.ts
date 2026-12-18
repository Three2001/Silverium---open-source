import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ModFixItemResult, ModFixReport } from '../../src/shared/types';
import { SILVERIUM_BRANDING } from '../../src/shared/branding';
import { loadConfig, loadLibraryDb, saveLibraryDb } from './storage';
import { createRollbackBackup, parseModIniFiles, toggleMod } from './modManager';
import { tm } from './i18n';

function getAllFiles(dirPath: string, maxDepth = 4, depth = 0): string[] {
  if (!fs.existsSync(dirPath) || depth > maxDepth) return [];
  const out: string[] = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const e of entries) {
    const full = path.join(dirPath, e.name);
    if (e.isDirectory()) {
      out.push(...getAllFiles(full, maxDepth, depth + 1));
    } else if (e.isFile()) {
      out.push(full);
    }
  }
  return out;
}

async function fetchHashMigrations(cloudDbUrl: string): Promise<Record<string, string>> {
  if (!cloudDbUrl) return {};
  try {
    const res = await fetch(cloudDbUrl, {
      headers: { 'User-Agent': `Silverium/${SILVERIUM_BRANDING.version}` },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return {};
    const payload = (await res.json()) as { hashMigrations?: Record<string, string> };
    if (payload && payload.hashMigrations && typeof payload.hashMigrations === 'object') {
      const normalized: Record<string, string> = {};
      for (const [oldH, newH] of Object.entries(payload.hashMigrations)) {
        if (typeof oldH === 'string' && typeof newH === 'string' && oldH && newH) {
          normalized[oldH.toLowerCase()] = newH.toLowerCase();
        }
      }
      return normalized;
    }
  } catch {
    // offline or unreachable — proceed with structural/path/suffix fixes
  }
  return {};
}

function unwrapSingleNestedDirectory(dirPath: string): boolean {
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    if (entries.length !== 1 || !entries[0].isDirectory()) return false;
    const nestedDir = path.join(dirPath, entries[0].name);
    const innerEntries = fs.readdirSync(nestedDir, { withFileTypes: true });
    for (const inner of innerEntries) {
      const src = path.join(nestedDir, inner.name);
      const dst = path.join(dirPath, inner.name);
      if (!fs.existsSync(dst)) {
        fs.renameSync(src, dst);
      }
    }
    const remaining = fs.readdirSync(nestedDir);
    if (remaining.length === 0) {
      fs.rmdirSync(nestedDir);
      return true;
    }
  } catch {
    // ignore unwrap errors
  }
  return false;
}

export async function autoFixMod(modId?: string): Promise<ModFixReport> {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const targets = modId ? db.mods.filter((m) => m.id === modId) : db.mods;

  if (targets.length === 0) {
    return {
      ok: true,
      checkedCount: 0,
      fixedCount: 0,
      results: [],
      summary: modId ? tm('backend.modFixer.targetNotFound') : tm('backend.modFixer.noModsToInspect'),
    };
  }

  const hashMigrations = await fetchHashMigrations(cfg.cloudDbUrl);
  const results: ModFixItemResult[] = [];
  let fixedCount = 0;

  for (const mod of targets) {
    const actions: string[] = [];
    let didModify = false;
    if (!fs.existsSync(mod.sourcePath)) {
      results.push({
        modId: mod.id,
        modName: mod.name,
        fixed: false,
        actions: [tm('backend.modFixer.sourceMissing')],
      });
      continue;
    }

    if (!mod.hasBackup) {
      createRollbackBackup(mod.id);
      actions.push(tm('backend.modFixer.createdBackup'));
    }

    if (mod.format === 'ue5-pak') {
      if (unwrapSingleNestedDirectory(mod.sourcePath)) {
        actions.push(tm('backend.modFixer.unwrappedNestedDir'));
        didModify = true;
      }

      const pakFiles = getAllFiles(mod.sourcePath, 3).filter(
        (f) => path.extname(f).toLowerCase() === '.pak'
      );
      for (const pakPath of pakFiles) {
        const dir = path.dirname(pakPath);
        const stem = path.basename(pakPath, path.extname(pakPath));
        const hasIoStoreCompanion =
          fs.existsSync(path.join(dir, `${stem}.utoc`)) ||
          fs.existsSync(path.join(dir, `${stem}.ucas`));

        // Never rename UE5.4 IoStore (.utoc/.ucas) containers or pakchunk* stems —
        // renaming cooked IoStore containers breaks internal container header resolution.
        if (!hasIoStoreCompanion && !/_p$/i.test(stem) && !/^pakchunk\d+/i.test(stem)) {
          const newStem = `${stem}_99_P`;
          fs.renameSync(pakPath, path.join(dir, `${newStem}.pak`));
          const sigOld = path.join(dir, `${stem}.sig`);
          if (fs.existsSync(sigOld)) {
            fs.renameSync(sigOld, path.join(dir, `${newStem}.sig`));
          }
          actions.push(
            tm('backend.modFixer.addedPakPatchSuffix', { oldStem: stem, newStem })
          );
          didModify = true;
        }
      }

      if (mod.enabled && didModify) {
        await toggleMod(mod.id, true);
        actions.push(tm('backend.modFixer.refreshedSilveriumMods'));
      }
    } else if (mod.format === 'win64-asi') {
      const companions = getAllFiles(mod.sourcePath, 3).filter((f) =>
        /\.(ini|json|toml|cfg|yaml|yml|lua)$/i.test(f)
      );
      if (mod.enabled) {
        await toggleMod(mod.id, true);
        if (companions.length > 0) {
          actions.push(
            tm('backend.modFixer.syncedWin64Companions', { count: companions.length })
          );
          didModify = true;
        }
      }
    } else if (mod.format === 'xxmi') {
      const iniFiles = getAllFiles(mod.sourcePath, 4).filter(
        (f) => path.extname(f).toLowerCase() === '.ini'
      );
      let iniModified = false;

      for (const iniPath of iniFiles) {
        let raw: string;
        try {
          raw = fs.readFileSync(iniPath, 'utf-8');
        } catch {
          continue;
        }

        const rel = path.relative(mod.sourcePath, iniPath).replace(/\\/g, '/');
        const original = raw;
        const lines = raw.split(/\r?\n/);
        let migratedCount = 0;
        let normalizedPaths = 0;

        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith(';')) continue;

          const hashMatch = line.match(/^(\s*hash\s*=\s*)([0-9a-fA-F]{6,16})(.*)$/i);
          if (hashMatch) {
            const oldHash = hashMatch[2].toLowerCase();
            const newHash = hashMigrations[oldHash];
            if (newHash && newHash !== oldHash) {
              lines[i] = `${hashMatch[1]}${newHash}${hashMatch[3]}`;
              migratedCount += 1;
            }
          }

          const fileMatch = line.match(/^(\s*filename\s*=\s*)(.+)$/i);
          if (fileMatch) {
            const cleanVal = fileMatch[2]
              .trim()
              .replace(/^\.[\\/]+/, '')
              .replace(/\//g, '\\');
            const nextLine = `${fileMatch[1]}${cleanVal}`;
            if (nextLine !== line) {
              lines[i] = nextLine;
              normalizedPaths += 1;
            }
          }
        }

        const rebuilt = lines.join('\r\n');
        if (rebuilt !== original) {
          fs.writeFileSync(iniPath, rebuilt, 'utf-8');
          iniModified = true;
          didModify = true;
          if (migratedCount > 0) {
            actions.push(
              tm('backend.modFixer.migratedShaderHashes', { count: migratedCount, rel })
            );
          }
          if (normalizedPaths > 0) {
            actions.push(
              tm('backend.modFixer.normalizedBufferPaths', { count: normalizedPaths, rel })
            );
          }
          if (migratedCount === 0 && normalizedPaths === 0) {
            actions.push(tm('backend.modFixer.normalizedCrlf', { rel }));
          }
        }
      }

      if (iniModified) {
        const refreshed = parseModIniFiles(mod.id, mod.sourcePath);
        mod.shaderHashes = refreshed.shaderHashes;
        mod.iniKeybinds = refreshed.iniKeybinds;
        mod.updatedAt = new Date().toISOString();
      }
    }

    const didFix = didModify;
    if (didFix) fixedCount += 1;
    results.push({
      modId: mod.id,
      modName: mod.name,
      fixed: didFix,
      actions: actions.length > 0 ? actions : [tm('backend.modFixer.noIssuesDetected')],
    });
  }

  saveLibraryDb(db);

  const summary =
    fixedCount > 0
      ? tm('backend.modFixer.summaryFixed', { checked: targets.length, fixed: fixedCount })
      : tm('backend.modFixer.summaryHealthy', { checked: targets.length });

  return {
    ok: true,
    checkedCount: targets.length,
    fixedCount,
    results,
    summary,
  };
}