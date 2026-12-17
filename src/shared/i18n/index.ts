import enMessages from './locales/en.json';
import zhCnMessages from './locales/zh-CN.json';
import type { CharacterDef, ReactorAttribute } from '../types';
import type {
  ExternalLocalePack,
  LocaleMeta,
  NestedKeyOf,
  TranslationParams,
} from './types';

export type { ExternalLocalePack, LocaleMeta, TranslationParams } from './types';

export type TranslationKey = NestedKeyOf<typeof enMessages>;

interface BuiltinLocaleEntry {
  meta: LocaleMeta;
  messages: Record<string, unknown>;
}

// Register new built-in languages here alongside their JSON file under ./locales/
const BUILTIN_LOCALE_ENTRIES: BuiltinLocaleEntry[] = [
  {
    meta: {
      code: enMessages._meta.code,
      nativeName: enMessages._meta.nativeName,
      englishName: enMessages._meta.englishName,
      author: enMessages._meta.author,
      isExternal: false,
    },
    messages: enMessages as unknown as Record<string, unknown>,
  },
  {
    meta: {
      code: zhCnMessages._meta.code,
      nativeName: zhCnMessages._meta.nativeName,
      englishName: zhCnMessages._meta.englishName,
      author: zhCnMessages._meta.author,
      isExternal: false,
    },
    messages: zhCnMessages as unknown as Record<string, unknown>,
  },
];

export const BUILTIN_LOCALES: LocaleMeta[] = BUILTIN_LOCALE_ENTRIES.map((e) => e.meta);

export const DEFAULT_LOCALE_CODE = 'en';

const BUILTIN_CODE_SET = new Set(BUILTIN_LOCALE_ENTRIES.map((e) => e.meta.code.toLowerCase()));

export function normalizeExternalLocalePacks(
  externalPacks: ExternalLocalePack[] = []
): ExternalLocalePack[] {
  const normalized: ExternalLocalePack[] = [];
  const seen = new Set<string>();

  for (const pack of externalPacks) {
    const rawCode = pack?.meta?.code;
    if (typeof rawCode !== 'string') continue;
    const code = rawCode.trim();
    const lower = code.toLowerCase();
    if (!code || lower === 'auto') continue;
    if (BUILTIN_CODE_SET.has(lower)) continue;
    if (seen.has(lower)) continue;
    seen.add(lower);
    normalized.push({
      ...pack,
      meta: {
        ...pack.meta,
        code,
        isExternal: true,
      },
    });
  }

  return normalized;
}

export function buildAvailableLocales(externalPacks: ExternalLocalePack[] = []): LocaleMeta[] {
  return [
    ...BUILTIN_LOCALES,
    ...normalizeExternalLocalePacks(externalPacks).map((pack) => pack.meta),
  ];
}

export function resolveSystemLocale(
  rawLocale?: string,
  availableCodes: string[] = BUILTIN_LOCALES.map((l) => l.code)
): string {
  const fallbackRaw =
    rawLocale ??
    (typeof navigator !== 'undefined' && navigator.language ? navigator.language : DEFAULT_LOCALE_CODE);

  const normalized = fallbackRaw.trim().replace(/_/g, '-');
  if (!normalized) return DEFAULT_LOCALE_CODE;
  const lower = normalized.toLowerCase();

  // Map any Chinese variant (zh, zh-CN, zh-SG, zh-Hans, zh-TW, etc.) to zh-CN
  // unless a more specific pack (e.g. an external zh-TW pack) is explicitly installed.
  const exact = availableCodes.find((c) => c.toLowerCase() === lower);
  if (exact) return exact;

  if (lower.startsWith('zh')) {
    const zhCn = availableCodes.find((c) => c.toLowerCase() === 'zh-cn');
    if (zhCn) return zhCn;
  }

  const base = lower.split('-')[0];
  const baseMatch = availableCodes.find((c) => c.toLowerCase().split('-')[0] === base);
  if (baseMatch) return baseMatch;

  return availableCodes.includes(DEFAULT_LOCALE_CODE)
    ? DEFAULT_LOCALE_CODE
    : availableCodes[0] || DEFAULT_LOCALE_CODE;
}

export function resolveEffectiveLocale(
  configuredLanguage: string | undefined,
  availableCodes: string[],
  systemLocale?: string
): string {
  const clean = (configuredLanguage || 'auto').trim();
  if (!clean || clean.toLowerCase() === 'auto') {
    return resolveSystemLocale(systemLocale, availableCodes);
  }
  const cleanNorm = clean.replace(/_/g, '-').toLowerCase();
  const exact = availableCodes.find((c) => c.toLowerCase() === cleanNorm || c.toLowerCase() === clean.toLowerCase());
  if (exact) return exact;

  // Fallback within same language family (e.g., deleted external zh-TW pack falls back to zh-CN)
  if (cleanNorm.startsWith('zh')) {
    const zhCn = availableCodes.find((c) => c.toLowerCase() === 'zh-cn');
    if (zhCn) return zhCn;
  }
  const base = cleanNorm.split('-')[0];
  const baseMatch = availableCodes.find((c) => c.toLowerCase().split('-')[0] === base);
  if (baseMatch) return baseMatch;

  return resolveSystemLocale(systemLocale, availableCodes);
}

export function lookupMessage(dict: Record<string, unknown>, key: string): string | undefined {
  if (!key || key === '_meta' || key.startsWith('_meta.')) return undefined;
  const parts = key.split('.');
  let current: unknown = dict;
  for (const part of parts) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return typeof current === 'string' ? current : undefined;
}

export function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => {
    const val = params[key];
    return val === undefined || val === null ? '' : String(val);
  });
}

export type TranslateFn = (key: TranslationKey, params?: TranslationParams) => string;
export type TranslateOptionalFn = (key: string, params?: TranslationParams) => string | undefined;

export interface Translator {
  locale: string;
  t: TranslateFn;
  tOptional: TranslateOptionalFn;
}

export function createTranslator(
  localeCode: string,
  externalPacks: ExternalLocalePack[] = []
): Translator {
  const fallbackDict = BUILTIN_LOCALE_ENTRIES[0].messages;
  const normalizedExternal = normalizeExternalLocalePacks(externalPacks);
  const lower = localeCode.toLowerCase();

  const builtinMatch = BUILTIN_LOCALE_ENTRIES.find(
    (e) => e.meta.code.toLowerCase() === lower
  );
  const externalMatch = builtinMatch
    ? undefined
    : normalizedExternal.find((p) => p.meta.code.toLowerCase() === lower);

  const activeDict = builtinMatch?.messages ?? externalMatch?.messages ?? fallbackDict;

  const tOptional: TranslateOptionalFn = (key, params) => {
    const raw = lookupMessage(activeDict, key) ?? lookupMessage(fallbackDict, key);
    if (raw === undefined) return undefined;
    return interpolate(raw, params);
  };

  const t: TranslateFn = (key, params) => {
    return tOptional(key, params) ?? key;
  };

  return {
    locale: localeCode,
    t,
    tOptional,
  };
}

export function getLocalizedCharacterName(
  char: CharacterDef,
  tOptional: TranslateOptionalFn
): { primary: string; secondary?: string; combined: string } {
  const localized = tOptional(`roster.characters.${char.id}.name`);
  if (!localized || localized === char.name) {
    return { primary: char.name, combined: char.name };
  }
  return {
    primary: localized,
    secondary: char.name,
    combined: `${localized} · ${char.name}`,
  };
}

export function getLocalizedCharacterTitle(
  char: CharacterDef,
  tOptional: TranslateOptionalFn
): string {
  const charTitle = tOptional(`roster.characters.${char.id}.title`);
  if (charTitle) return charTitle;
  if (char.title === 'Custom Roster Entry') {
    return tOptional('roster.customEntryTitle') || char.title;
  }
  return char.title;
}

export function getLocalizedAttributeLabel(
  attr: ReactorAttribute,
  tOptional: TranslateOptionalFn
): string {
  return tOptional(`roster.attributes.${attr}.label`) || attr;
}

function toLookupSlug(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function getLocalizedFaction(
  faction: string,
  tOptional: TranslateOptionalFn
): string {
  const slug = toLookupSlug(faction);
  if (!slug) return faction;
  return tOptional(`roster.factions.${slug}`) || faction;
}

export function getLocalizedRole(
  role: string,
  tOptional: TranslateOptionalFn
): string {
  if (!role) return role;
  const parts = role.split('•').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return role;
  return parts
    .map((part) => {
      const slug = toLookupSlug(part);
      return (slug && tOptional(`roster.roleParts.${slug}`)) || part;
    })
    .join(' • ');
}
