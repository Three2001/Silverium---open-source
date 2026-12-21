import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ModToggleAction } from '../../src/shared/types';

function slugId(prefix: string, raw: string): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return `${prefix}-${clean || 'key'}`;
}

export function normalizeToggleKey(raw: string): string {
  let k = raw.trim();
  if (!k) return '';
  if (k.length >= 3) {
    k = k.replace(/^(\*\*|[`'"\[])(.+)(\*\*|[`'"\]])$/, '$2').trim();
    if (!k) return '';
  }
  const lower = k.toLowerCase();
  if (k === '↑' || lower === 'up' || lower === 'arrowup' || lower === 'vk_up') return 'Up';
  if (k === '↓' || lower === 'down' || lower === 'arrowdown' || lower === 'vk_down') return 'Down';
  if (k === '←' || lower === 'left' || lower === 'arrowleft' || lower === 'vk_left') return 'Left';
  if (k === '→' || lower === 'right' || lower === 'arrowright' || lower === 'vk_right') return 'Right';
  if (lower === 'apostrophe' || lower === 'quote' || lower === 'singlequote') return "'";
  if (lower === 'slash' || lower === 'forwardslash') return '/';
  if (lower === 'backslash') return '\\';
  if (lower === 'backtick' || lower === 'tilde' || lower === 'grave') return '`';
  if (lower === 'semicolon') return ';';
  if (lower === 'lbracket' || lower === 'leftbracket') return '[';
  if (lower === 'rbracket' || lower === 'rightbracket') return ']';
  if (lower === 'enter' || lower === 'return') return 'Enter';
  if (lower === 'space' || lower === 'spacebar') return 'Space';
  if (lower === 'insert' || lower === 'ins') return 'Insert';
  if (lower === 'delete' || lower === 'del') return 'Delete';
  if (lower === 'home') return 'Home';
  if (lower === 'end') return 'End';
  if (lower === 'tab') return 'Tab';
  if (lower === 'escape' || lower === 'esc') return 'Esc';
  if (/^f([1-9]|1[0-2])$/i.test(k)) return k.toUpperCase();
  if (/^[a-z]$/i.test(k)) return k.toUpperCase();
  return k;
}

function isValidKeyToken(token: string): boolean {
  if (!token) return false;
  if (/^F([1-9]|1[0-2])$/i.test(token)) return true;
  if (/^[0-9A-Z]$/i.test(token)) return true;
  if (/^[/\\\[\];'`\-=,.\^]$/.test(token)) return true;
  if (/^(Up|Down|Left|Right|Home|End|Insert|Delete|Tab|Space|Enter|Esc|PageUp|PageDown)$/i.test(token)) {
    return true;
  }
  if (/^(Ctrl|Alt|Shift)\+[\w/\\\[\];'`\-=.,]+$/i.test(token)) return true;
  return false;
}

function cleanLabel(raw: string): string {
  return raw
    .replace(/[`*_#]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[:\-–—•.\s]+|[:\-–—•.\s]+$/g, '')
    .trim()
    .slice(0, 40);
}

export function stripHtmlToText(html: string): string {
  if (!html) return '';
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function extractTogglesFromText(rawText: string): ModToggleAction[] {
  if (!rawText) return [];
  const text = stripHtmlToText(rawText);
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  const results: ModToggleAction[] = [];
  const seenKeyLabel = new Set<string>();

  const push = (labelRaw: string, keyRaw: string, kind: ModToggleAction['kind']) => {
    const key = normalizeToggleKey(keyRaw);
    if (!isValidKeyToken(key)) return;
    const label = cleanLabel(labelRaw) || (kind === 'menu' ? 'Toggle Menu' : `Toggle (${key})`);
    const sig = `${key.toLowerCase()}::${label.toLowerCase()}`;
    if (seenKeyLabel.has(sig)) return;
    if (results.some((r) => r.originalKey.toLowerCase() === key.toLowerCase() && r.kind === kind)) {
      return;
    }
    seenKeyLabel.add(sig);
    results.push({
      id: slugId(kind === 'menu' ? 'menu' : 'tog', `${key}-${label}`),
      label,
      originalKey: key,
      kind,
      source: 'auto',
    });
  };

  for (const line of lines) {
    // 1. "Toggle menu key: 0 or ↑" / "Open the Menu: F8" / "Key: F7"
    const mMenuColon = line.match(
      /(?:toggle\s*menu\s*key|menu\s*key|open\s*(?:the\s*)?(?:menu|wardrobe|ui)|hotkey|toggle\s*key)\s*[:=]\s*([^\s,;|)]+(?:\s+or\s+[^\s,;|)]+)?)/i
    );
    if (mMenuColon) {
      const candidates = mMenuColon[1].split(/\s+or\s+/i);
      for (const c of candidates) {
        push('Toggle Menu', c, 'menu');
      }
      continue;
    }

    // 2. "Press / to open the wardrobe" / "Press F7 (or `) to open ..."
    const mPressOpen = line.match(
      /\bpress\s+(?:the\s+)?`?([a-z0-9/\\\[\];'`\-=]+|f\d{1,2})`?\s*(?:\(\s*or\s+`?([a-z0-9/\\\[\];'`\-=]+|f\d{1,2})`?\s*\))?\s+to\s+(open|toggle|show|hide|change|switch)\s+([^.,;!\n]{2,36})/i
    );
    if (mPressOpen) {
      const verb = mPressOpen[3].toLowerCase();
      const target = cleanLabel(mPressOpen[4]);
      const isMenu = /menu|wardrobe|panel|ui|hud/i.test(target) || verb === 'open';
      const label = isMenu ? `Open ${target}` : target;
      push(label, mPressOpen[1], isMenu ? 'menu' : 'part');
      if (mPressOpen[2]) {
        push(label, mPressOpen[2], isMenu ? 'menu' : 'part');
      }
      continue;
    }

    // 3. "F7 toggle" / "built-in draggable F7 Royal Menu"
    const mFnMenu = line.match(/\b(F(?:[1-9]|1[0-2]))\s+(?:toggle|royal\s+menu|menu|wardrobe|panel)\b/i);
    if (mFnMenu) {
      push('Toggle Menu', mFnMenu[1], 'menu');
      continue;
    }

    // 4. "pressing the apostrophe (') key"
    const mByPressing = line.match(
      /(change|toggle|switch)\s+([^.,;!\n]{2,28}?)\s+by\s+pressing\s+(?:the\s+)?(?:[a-z]+\s*\(\s*(['"`/\\\[\];\-=a-z0-9]+)\s*\)|([a-z0-9/\\\[\];'`\-=]+))/i
    );
    if (mByPressing) {
      push(mByPressing[2], mByPressing[3] || mByPressing[4], 'part');
      continue;
    }

    // 5. Inline multi-pair lines: "] : curl [ : LS Reactor ' : hair / : hat ; : epaulet \ : cape"
    const pairRegex = /([\]\[/\\;'\-=`]|\bF(?:[1-9]|1[0-2])\b)\s*:\s*([A-Za-z][A-Za-z0-9 _\-]{1,22}?)(?=\s+[\]\[/\\;'\-=`]\s*:|\s+F\d{1,2}\s*:|$)/g;
    let pm: RegExpExecArray | null;
    let matchedPair = false;
    while ((pm = pairRegex.exec(line)) !== null) {
      const k = pm[1].trim();
      const lbl = pm[2].trim();
      if (!/^(http|https|note|tip|credit|author|version|file)$/i.test(lbl)) {
        push(lbl, k, 'part');
        matchedPair = true;
      }
    }
    if (matchedPair) continue;

    // 6. Tabular multi-column number/key pairs like "1   Hat                5   Watch"
    const colRegex = /(?:^|\s{2,})([1-9])\s{2,}([A-Za-z][A-Za-z0-9 '\-]{1,20}?)(?=\s{2,}|$)/g;
    let cm: RegExpExecArray | null;
    while ((cm = colRegex.exec(line)) !== null) {
      push(cm[2], cm[1], 'part');
    }
  }

  // Ensure menu toggles appear first
  results.sort((a, b) => {
    if (a.kind === 'menu' && b.kind !== 'menu') return -1;
    if (b.kind === 'menu' && a.kind !== 'menu') return 1;
    return 0;
  });

  return results;
}

export function extractVersionFromText(text: string): string | undefined {
  if (!text) return undefined;
  const m = text.match(/(?:^|[\s_\-(])v?(\d+\.\d+(?:\.\d+)?(?:-[a-z0-9]+)?)/i);
  return m ? `v${m[1]}` : undefined;
}

export function inferModVersionFromDir(sourcePath: string, fallbackName = ''): string | undefined {
  for (const name of ['mod.json', 'silverium.mod.json']) {
    const p = path.join(sourcePath, name);
    if (!fs.existsSync(p)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf-8')) as {
        Version?: string;
        version?: string;
      };
      const v = (parsed.Version || parsed.version || '').trim();
      if (v) return /^v/i.test(v) ? v : `v${v}`;
    } catch {
      // ignore malformed JSON
    }
  }
  return extractVersionFromText(fallbackName || path.basename(sourcePath));
}

export function mergePakToggles(
  autoFound: ModToggleAction[],
  existing?: ModToggleAction[]
): ModToggleAction[] {
  const merged: ModToggleAction[] = [];
  const existingById = new Map<string, ModToggleAction>();
  const existingByKey = new Map<string, ModToggleAction>();

  for (const ex of existing || []) {
    existingById.set(ex.id, ex);
    existingByKey.set(ex.originalKey.toLowerCase(), ex);
  }

  const usedExistingIds = new Set<string>();
  for (const auto of autoFound) {
    const prev = existingById.get(auto.id) || existingByKey.get(auto.originalKey.toLowerCase());
    if (prev) {
      usedExistingIds.add(prev.id);
      merged.push({
        ...auto,
        label: prev.source === 'custom' ? prev.label : prev.label || auto.label,
        customKey: prev.customKey,
        source: prev.source === 'custom' ? 'custom' : 'auto',
      });
    } else {
      merged.push(auto);
    }
  }

  // Always preserve user-created custom toggles
  for (const ex of existing || []) {
    if (!usedExistingIds.has(ex.id) && ex.source === 'custom') {
      merged.push(ex);
    }
  }

  merged.sort((a, b) => {
    if (a.kind === 'menu' && b.kind !== 'menu') return -1;
    if (b.kind === 'menu' && a.kind !== 'menu') return 1;
    return 0;
  });

  return merged;
}

export function scanModPakToggles(
  sourcePath: string,
  existing?: ModToggleAction[]
): ModToggleAction[] {
  if (!sourcePath || !fs.existsSync(sourcePath)) {
    return existing || [];
  }

  const autoFound: ModToggleAction[] = [];

  // 1. Native silverium.mod.json liveToggle metadata
  const sfJson = path.join(sourcePath, 'silverium.mod.json');
  if (fs.existsSync(sfJson)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(sfJson, 'utf-8')) as {
        materials?: Array<{
          materialName?: string;
          toggleLabel?: string;
          liveToggle?: boolean;
          hotkey?: string;
        }>;
      };
      for (const m of parsed.materials || []) {
        if (m.liveToggle && m.hotkey) {
          const key = normalizeToggleKey(m.hotkey);
          if (key) {
            autoFound.push({
              id: slugId('modjson', `${key}-${m.toggleLabel || m.materialName || 'part'}`),
              label: cleanLabel(m.toggleLabel || m.materialName || 'Part Toggle'),
              originalKey: key,
              kind: 'part',
              source: 'auto',
            });
          }
        }
      }
    } catch {
      // ignore
    }
  }

  // 2. Scan README*.md / README*.txt / README.silverium.txt up to 2 levels deep
  const readTexts: string[] = [];
  const collect = (dir: string, depth: number) => {
    if (depth > 2) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        collect(full, depth + 1);
      } else if (
        entry.isFile() &&
        /(?:^|[\s_\-])(?:readme|controls|hotkeys)|silverium\.txt$/i.test(entry.name) &&
        /\.(md|txt)$/i.test(entry.name)
      ) {
        try {
          const stat = fs.statSync(full);
          if (stat.size <= 256 * 1024) {
            readTexts.push(fs.readFileSync(full, 'utf-8'));
          }
        } catch {
          // ignore
        }
      }
    }
  };
  collect(sourcePath, 0);

  for (const txt of readTexts) {
    for (const item of extractTogglesFromText(txt)) {
      const dup = autoFound.some(
        (a) =>
          a.originalKey.toLowerCase() === item.originalKey.toLowerCase() &&
          a.kind === item.kind
      );
      if (!dup) autoFound.push(item);
    }
  }

  return mergePakToggles(autoFound, existing);
}
