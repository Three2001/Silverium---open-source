import { app } from 'electron';
import {
  buildAvailableLocales,
  createTranslator,
  resolveEffectiveLocale,
  type ExternalLocalePack,
  type TranslationKey,
  type TranslationParams,
  type Translator,
} from '../../src/shared/i18n';
import { loadConfig, loadExternalLocales } from './storage';

let cachedExternalLocales: ExternalLocalePack[] | null = null;
let cachedLocale: string | null = null;
let cachedTranslator: Translator | null = null;

export function invalidateMainI18nCache(): void {
  cachedExternalLocales = null;
  cachedLocale = null;
  cachedTranslator = null;
}

export function getMainTranslator(): Translator {
  const cfg = loadConfig();
  if (cachedExternalLocales === null) {
    cachedExternalLocales = loadExternalLocales().packs;
  }

  let systemLocale = 'en';
  try {
    systemLocale = app?.getLocale?.() || Intl.DateTimeFormat().resolvedOptions().locale || 'en';
  } catch {
    systemLocale = 'en';
  }

  const availableCodes = buildAvailableLocales(cachedExternalLocales).map((l) => l.code);
  const effectiveLocale = resolveEffectiveLocale(cfg.language, availableCodes, systemLocale);
  if (cachedTranslator && cachedLocale === effectiveLocale) {
    return cachedTranslator;
  }

  cachedLocale = effectiveLocale;
  cachedTranslator = createTranslator(effectiveLocale, cachedExternalLocales);
  return cachedTranslator;
}

export function tm(key: TranslationKey, params?: TranslationParams): string {
  return getMainTranslator().t(key, params);
}
