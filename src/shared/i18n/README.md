# Silverium Internationalization (i18n) & Community Translation Guide

Silverium uses a zero-dependency, JSON-based localization system designed so **anyone can add a new language without installing Node.js or recompiling the app**, while keeping strict TypeScript key checking for built-in languages.

---

## Option 1: Add a Custom Language Without Compiling (For Players)

1. Open **Settings → Interface Language** in Silverium and click **Open Locales Folder** (this opens `%APPDATA%\Silverium\locales`).
2. Copy [`locales/en.json`](./locales/en.json) and rename it to your language code, for example:
   - `ja.json` (Japanese)
   - `ko.json` (Korean)
   - `zh-TW.json` (Traditional Chinese)
   - `fr.json` (French)
3. Update the `_meta` header at the top of the JSON file:
   ```json
   {
     "_meta": {
       "code": "ja",
       "nativeName": "日本語",
       "englishName": "Japanese",
       "author": "YourName"
     },
     "common": { ... }
   }
   ```
4. Translate the string values in the file.
   - **Partial translations are safe**: any missing key automatically falls back to built-in English (`en.json`).
   - **Keep placeholders intact**: do not translate variable names inside `{{...}}` (e.g., `{{count}}`, `{{name}}`, `{{hotkey}}`).
5. Click **Rescan** in **Settings → Interface Language** and select your language from the dropdown.

---

## Option 2: Submit a Built-In Language PR (For Contributors)

1. Copy [`locales/en.json`](./locales/en.json) to `src/shared/i18n/locales/<code>.json`.
2. Update `_meta` (`code`, `nativeName`, `englishName`) and translate the entries.
3. Register the new locale in [`src/shared/i18n/index.ts`](./index.ts) inside `BUILTIN_LOCALE_ENTRIES`:
   ```ts
   import jaMessages from './locales/ja.json';
   ```
   and add it to `BUILTIN_LOCALE_ENTRIES`.
4. Run `npm run typecheck` and `npm run build` to verify everything compiles cleanly.

---

## Notes on Character Names & File Paths

- **Do NOT modify `src/shared/roster.ts` `id`, `name`, or `aliases`** — Silverium uses those exact English strings to create XXMI junction folders (`Playable Characters/<Character>`) and match mods on disk.
- All localized character names, titles, and attribute names live inside `roster.characters.<id>` and `roster.attributes.<attr>` in the locale JSON files.
