// Run from the repository root: node --test tests/ue4ss.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join, dirname } = require('node:path');
const { tmpdir } = require('node:os');
const { execFileSync } = require('node:child_process');
const { path7za } = require('7zip-bin');
const { buildSync } = require('esbuild');

const root = fs.mkdtempSync(join(tmpdir(), 'silverium-ue4ss-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
process.env.APPDATA = process.env.LOCALAPPDATA = process.env.ELECTRON_OVERRIDE_DIST_PATH = root;
const win64 = join(root, 'SilverPalace/Binaries/Win64');
const mods = join(win64, 'ue4ss/Mods');
const list = join(mods, 'mods.txt');
function put(file, data) {
  fs.mkdirSync(dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
}
function archive(name, entries) {
  const cwd = join(root, name);
  for (const [file, data] of Object.entries(entries)) put(join(cwd, file), data);
  const zip = `${cwd}.zip`;
  execFileSync(path7za, ['a', '-tzip', zip, '.'], { cwd, windowsHide: true });
  return zip;
}

// Use the real storage fallback and archive importer, without starting Electron.
put(join(win64, 'SilverPalaceClient-Win64-Shipping.exe'), '');
const xxmiModsPath = join(root, 'XXMI');
fs.mkdirSync(xxmiModsPath);
put(join(root, 'Silverium/config.json'), JSON.stringify({
  win64PluginsPath: win64, xxmiModsPath, moddingMode: 'hybrid', autoReloadOnToggle: false,
}));
const bundle = join(root, 'services.cjs');
buildSync({
  stdin: {
    contents: `export * from './electron/services/modManager'; export { loadConfig } from './electron/services/storage';`,
    resolveDir: process.cwd(),
  },
  banner: { js: `require = require('node:module').createRequire(${JSON.stringify(__filename)});` },
  bundle: true, platform: 'node', packages: 'external', outfile: bundle,
});
const { loadConfig, installModArchive, toggleMod, deleteMod, scanDisk } = require(bundle);
const cfg = loadConfig();
assert.equal(cfg.win64PluginsPath, win64);
assert.equal(cfg.managedLibraryPath, join(root, 'Silverium/Library'));
assert.ok(cfg.xxmiModsPath.startsWith(root));

const chest = archive('Different display name', {
  'Locator/Scripts/main.lua': '-- locator', 'Locator/enabled.txt': '',
});
const camera = archive('Camera bundle', {
  'Binaries/Win64/dwmapi.dll': 'proxy',
  'Binaries/Win64/ue4ss/UE4SS.dll': 'loader',
  'Binaries/Win64/ue4ss/Mods/mods.txt': 'Camera : 1\nUnrelated : 1\n',
  'Binaries/Win64/ue4ss/Mods/Camera/Scripts/main.lua': '-- camera',
  'Binaries/Win64/ue4ss/Mods/Camera/camera.ini': 'default',
});

test('standalone script survives disabling its loader bundle and can be reinstalled', async () => {
  put(list, '; comments\r\nOther : 1\r\n');
  const a = await installModArchive(camera);
  const b = await installModArchive(chest);
  assert.equal(b.format, 'win64-asi');
  assert.equal(scanDisk().mods.find(m => m.id === b.id).format, 'win64-asi');
  assert.equal(fs.readFileSync(list, 'utf8'), '; comments\r\nOther : 1\r\nCamera : 1\r\n');
  fs.appendFileSync(list, 'Later : 1\r\n');
  await toggleMod(a.id, false);
  assert.equal(fs.readFileSync(list, 'utf8'), '; comments\r\nOther : 1\r\nLater : 1\r\n');
  assert.equal(fs.existsSync(join(mods, 'Camera/Scripts/main.lua')), false);
  assert.equal(fs.readFileSync(join(win64, 'ue4ss/UE4SS.dll'), 'utf8'), 'loader');
  const marker = join(mods, 'Locator/enabled.txt');
  const script = join(mods, 'Locator/Scripts/main.lua');
  assert.equal(fs.readFileSync(script, 'utf8'), '-- locator');
  assert.ok(fs.existsSync(marker));
  await toggleMod(b.id, false);
  assert.ok(!fs.existsSync(marker) && !fs.existsSync(script));
  await toggleMod(b.id, true);
  assert.ok(fs.existsSync(marker) && fs.existsSync(script));
  await deleteMod(b.id);
  assert.ok(!fs.existsSync(marker) && !fs.existsSync(script));
  const fresh = await installModArchive(chest);
  assert.equal(fs.readFileSync(script, 'utf8'), '-- locator');
  await deleteMod(fresh.id);
  await deleteMod(a.id);
});

test('preserve existing loader, script, settings and disabled row across repeated enables', async () => {
  const dll = join(win64, 'ue4ss/UE4SS.dll');
  const ini = join(mods, 'Camera/camera.ini');
  const script = join(mods, 'Camera/Scripts/main.lua');
  put(dll, 'existing');
  put(ini, 'custom');
  put(script, '-- prior');
  put(list, 'Other : 1\ncamera : 0 ; prior');
  const a = await installModArchive(camera);
  await toggleMod(a.id, true);
  assert.equal(fs.readFileSync(list, 'utf8'), 'Other : 1\nCamera : 1');
  assert.equal(fs.readFileSync(script, 'utf8'), '-- camera');
  await deleteMod(a.id);
  assert.equal(fs.readFileSync(list, 'utf8'), 'Other : 1\ncamera : 0 ; prior');
  assert.equal(fs.readFileSync(dll, 'utf8'), 'existing');
  assert.equal(fs.readFileSync(ini, 'utf8'), 'custom');
  assert.equal(fs.readFileSync(script, 'utf8'), '-- prior');
});
