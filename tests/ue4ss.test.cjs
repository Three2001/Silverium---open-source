const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');

function loadTsModule(relPath) {
  const absPath = path.resolve(__dirname, '..', relPath);
  const built = esbuild.buildSync({
    entryPoints: [absPath],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['electron', '7zip-bin', 'node-unrar-js', 'chokidar'],
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', built.outputFiles[0].text);
  fn(require, mod, mod.exports, absPath, path.dirname(absPath));
  return mod.exports;
}

const ue4ss = loadTsModule('electron/services/ue4ss.ts');

async function withTmp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'silverium-ue4ss-'));
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function writeFile(target, content = '') {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, 'utf-8');
}

function walkFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}

test('UE4SS detects Scripts/main.lua and preserves folder hierarchy', () => {
  withTmp((tmp) => {
    const modRoot = path.join(tmp, 'CoolLuaMod');
    writeFile(path.join(modRoot, 'Scripts', 'main.lua'), 'print("hi")');
    assert.equal(ue4ss.hasLuaMod(walkFiles(tmp)), true);
    assert.equal(ue4ss.keepLuaFolder(modRoot), true);

    const other = path.join(tmp, 'RegularMod');
    writeFile(path.join(other, 'skin.pak'), 'pak');
    assert.equal(ue4ss.keepLuaFolder(other), false);
  });
});

test('UE4SS deploys mod, journals mods.txt, and restores original state on disable', async () => {
  await withTmp(async (tmp) => {
    const srcDir = path.join(tmp, 'src', 'MyMod');
    const win64 = path.join(tmp, 'game', 'Binaries', 'Win64');
    const backup = path.join(tmp, 'backup');
    const modsTxt = path.join(win64, 'ue4ss', 'Mods', 'mods.txt');

    writeFile(path.join(srcDir, 'Scripts', 'main.lua'), '-- lua');
    writeFile(path.join(srcDir, 'config.ini'), 'value=1');
    writeFile(path.join(win64, 'ue4ss', 'UE4SS.dll'), 'existing-ue4ss');
    writeFile(modsTxt, 'Keybinds : 1\nExistingMod : 0\n');

    const layout = ue4ss.luaLayout(walkFiles(srcDir));
    assert.ok(layout);
    assert.deepEqual(layout.names, ['MyMod']);

    const io = {
      win64,
      backup,
      previous: [],
      protectedFile: () => false,
      copy: async (from, to) => {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
        return { ok: true };
      },
      remove: async (target) => {
        fs.rmSync(target, { force: true });
        return { ok: true };
      },
    };

    const deployed = await ue4ss.deployLuaMod(layout, true, io);
    assert.equal(deployed.length, 2);
    assert.equal(fs.existsSync(path.join(win64, 'ue4ss', 'Mods', 'MyMod', 'Scripts', 'main.lua')), true);
    const enabledTxt = fs.readFileSync(modsTxt, 'utf-8');
    assert.match(enabledTxt, /MyMod : 1/);
    assert.match(enabledTxt, /ExistingMod : 0/);

    // Simulate user editing ini in-game before disabling
    fs.writeFileSync(path.join(win64, 'ue4ss', 'Mods', 'MyMod', 'config.ini'), 'value=42', 'utf-8');

    const afterDisable = await ue4ss.deployLuaMod(layout, false, { ...io, previous: deployed });
    assert.deepEqual(afterDisable, []);
    assert.equal(fs.existsSync(path.join(win64, 'ue4ss', 'Mods', 'MyMod', 'Scripts', 'main.lua')), false);
    assert.equal(fs.readFileSync(path.join(srcDir, 'config.ini'), 'utf-8'), 'value=42');

    const restoredTxt = fs.readFileSync(modsTxt, 'utf-8');
    assert.doesNotMatch(restoredTxt, /MyMod : 1/);
    assert.match(restoredTxt, /Keybinds : 1/);
    assert.match(restoredTxt, /ExistingMod : 0/);
  });
});

test('UE4SS skips overwriting an already installed UE4SS.dll runtime', async () => {
  await withTmp(async (tmp) => {
    const srcRoot = path.join(tmp, 'src');
    const win64 = path.join(tmp, 'game', 'Win64');
    const backup = path.join(tmp, 'backup');

    writeFile(path.join(srcRoot, 'dwmapi.dll'), 'bundled-proxy');
    writeFile(path.join(srcRoot, 'ue4ss', 'UE4SS.dll'), 'bundled-ue4ss');
    writeFile(path.join(srcRoot, 'ue4ss', 'Mods', 'Helper', 'Scripts', 'main.lua'), '-- helper');
    writeFile(path.join(win64, 'ue4ss', 'UE4SS.dll'), 'preinstalled-ue4ss');

    const layout = ue4ss.luaLayout(walkFiles(srcRoot));
    assert.ok(layout);
    await ue4ss.deployLuaMod(layout, true, {
      win64,
      backup,
      previous: [],
      protectedFile: () => false,
      copy: async (from, to) => {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
        return { ok: true };
      },
      remove: async (target) => {
        fs.rmSync(target, { force: true });
        return { ok: true };
      },
    });

    assert.equal(fs.readFileSync(path.join(win64, 'ue4ss', 'UE4SS.dll'), 'utf-8'), 'preinstalled-ue4ss');
    assert.equal(fs.existsSync(path.join(win64, 'dwmapi.dll')), false);
  });
});
