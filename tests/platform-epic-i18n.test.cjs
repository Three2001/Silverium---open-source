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

const i18n = loadTsModule('src/shared/i18n.ts');
const roster = loadTsModule('src/shared/roster.ts');
const epic = loadTsModule('electron/services/epicSupport.ts');
const linux = loadTsModule('electron/services/linuxSupport.ts');
const storage = loadTsModule('electron/services/storage.ts');
const modManager = loadTsModule('electron/services/modManager.ts');

function withTmp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'silverium-test-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('All 5 languages (en, zh, ja, ko, ru) have 100% key parity and non-empty values', () => {
  const langs = ['en', 'zh', 'ja', 'ko', 'ru'];
  assert.deepEqual(
    i18n.LANGUAGE_OPTIONS.map((o) => o.id),
    langs
  );
  const enKeys = Object.keys(i18n.TRANSLATIONS.en).sort();
  assert.ok(enKeys.includes('epicLauncher'));
  assert.ok(enKeys.includes('epicLauncherDesc'));

  for (const lang of langs) {
    const dict = i18n.TRANSLATIONS[lang];
    assert.ok(dict, `Missing dict for ${lang}`);
    assert.deepEqual(Object.keys(dict).sort(), enKeys, `Key mismatch in ${lang}`);
    for (const key of enKeys) {
      assert.equal(typeof dict[key], 'string', `${lang}.${key} must be a string`);
      assert.ok(dict[key].trim().length > 0, `${lang}.${key} must not be empty`);
    }
  }
});

test('Every roster entry has a localized Russian name and title', () => {
  for (const ch of roster.SILVER_PALACE_ROSTER) {
    const localized = i18n.localizeCharacter(ch, 'ru');
    assert.ok(localized.name.trim().length > 0, `Missing ru name for ${ch.id}`);
    assert.notEqual(localized.name, ch.name, `Expected translated ru name for ${ch.id}`);
    assert.ok(localized.title.trim().length > 0, `Missing ru title for ${ch.id}`);
  }
});

test('Epic Games manifest, LauncherInstalled.dat, and EOSSDK detection work cleanly', () => {
  withTmp((tmp) => {
    const manifestsDir = path.join(tmp, 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
    const datPath = path.join(tmp, 'Epic', 'UnrealEngineLauncher', 'LauncherInstalled.dat');
    const gameDir = path.join(tmp, 'EpicLibrary', 'SilverPalaceEpic');
    const win64Dir = path.join(gameDir, 'SilverPalace', 'Binaries', 'Win64');

    fs.mkdirSync(manifestsDir, { recursive: true });
    fs.mkdirSync(path.dirname(datPath), { recursive: true });
    fs.mkdirSync(win64Dir, { recursive: true });
    fs.writeFileSync(path.join(win64Dir, 'EOSSDK-Win64-Shipping.dll'), 'eos');

    fs.writeFileSync(
      path.join(manifestsDir, 'abc.item'),
      JSON.stringify({
        AppName: epic.SILVER_PALACE_EPIC_APP_ID,
        DisplayName: 'Silver Palace',
        InstallLocation: gameDir,
      }),
      'utf-8'
    );
    fs.writeFileSync(
      datPath,
      JSON.stringify({
        InstallationList: [
          {
            AppName: 'OtherGame',
            InstallLocation: path.join(tmp, 'Other'),
          },
          {
            AppName: epic.SILVER_PALACE_EPIC_APP_ID,
            InstallLocation: gameDir,
          },
        ],
      }),
      'utf-8'
    );

    const discovered = epic.discoverWindowsEpicSilverPalace({
      programData: tmp,
      programFilesX86: path.join(tmp, 'no-pf86'),
      programFiles: path.join(tmp, 'no-pf'),
    });
    assert.ok(discovered);
    assert.equal(discovered.appName, epic.SILVER_PALACE_EPIC_APP_ID);
    assert.deepEqual(discovered.installLocations, [path.normalize(gameDir)]);
    assert.equal(discovered.epicLauncherInstalled, false);

    assert.equal(
      epic.isEpicGameInstall({
        win64PluginsPath: win64Dir,
        shippingExePath: path.join(win64Dir, 'SilverPalaceClient-Win64-Shipping.exe'),
        launcherPath: '',
      }),
      true
    );

    const uri = epic.buildEpicLaunchUri();
    assert.equal(
      uri,
      `com.epicgames.launcher://apps/${epic.SILVER_PALACE_EPIC_APP_ID}?action=launch&silent=true`
    );

    const expanded = epic.expandEpicCandidateGameRoots(gameDir);
    assert.ok(expanded.some((p) => p.endsWith(path.join('epic', 'Game', 'Silver Palace Epic'))));
  });
});

test('Linux helpers handle DLL overrides, args, env pairs, and prefix path conversion', () => {
  assert.equal(
    linux.mergeWineDllOverrides('dinput8=n,b', ['winmm=n,b', 'dwmapi=n,b']),
    'dinput8=n,b;winmm=n,b;dwmapi=n,b'
  );
  assert.deepEqual(linux.splitCommandArgs('gamemoderun "my game.exe" --flag'), [
    'gamemoderun',
    'my game.exe',
    '--flag',
  ]);
  assert.deepEqual(linux.parseEnvPairs('MANGOHUD=1 PROTON_ENABLE_WAYLAND=1\n# comment\n'), {
    MANGOHUD: '1',
    PROTON_ENABLE_WAYLAND: '1',
  });

  withTmp((tmp) => {
    const pfx = path.join(tmp, 'pfx');
    const win64 = path.join(pfx, 'drive_c', 'Games', 'Silver Palace', 'Binaries', 'Win64');
    fs.mkdirSync(win64, { recursive: true });
    assert.equal(linux.inferWinePrefixFromPath(win64), pfx);
    if (process.platform === 'linux') {
      assert.equal(
        linux.linuxToWinePath(win64, pfx),
        'C:\\Games\\Silver Palace\\Binaries\\Win64'
      );
    } else {
      assert.equal(
        linux.linuxToWinePath(win64, pfx),
        win64.replace(/\//g, '\\')
      );
      assert.equal(
        linux.linuxToWinePath('/home/wolf/Games/Silver Palace/Binaries/Win64', pfx),
        'Z:\\home\\wolf\\Games\\Silver Palace\\Binaries\\Win64'
      );
    }
    assert.equal(
      linux.wineToLinuxPath('C:\\Games\\Silver Palace\\Binaries\\Win64', pfx),
      path.join(pfx, 'drive_c', 'Games', 'Silver Palace', 'Binaries', 'Win64')
    );
  });
});

test('toMediaUrl and fromMediaUrl round-trip Windows and Linux paths cleanly', () => {
  const winPath = 'C:\\Games\\Silver Palace\\#1 mod\\cover image.png';
  const winUrl = storage.toMediaUrl(winPath);
  assert.equal(winUrl, 'silverium-media://local/C:/Games/Silver%20Palace/%231%20mod/cover%20image.png');
  assert.equal(storage.fromMediaUrl(winUrl), path.normalize('C:/Games/Silver Palace/#1 mod/cover image.png'));

  const linuxPath = '/home/wolf/Games/Heroic/Prefixes/default/Silver Palace/pfx/#1/cover.png';
  const linuxUrl = storage.toMediaUrl(linuxPath);
  assert.equal(
    linuxUrl,
    'silverium-media://local/home/wolf/Games/Heroic/Prefixes/default/Silver%20Palace/pfx/%231/cover.png'
  );
  assert.equal(
    storage.fromMediaUrl(linuxUrl),
    path.normalize('/home/wolf/Games/Heroic/Prefixes/default/Silver Palace/pfx/#1/cover.png')
  );
});

test('inspectWin64AsiLayout detects multi-variant ASI folders cleanly', () => {
  withTmp((tmp) => {
    const modDir = path.join(tmp, 'PluginPack');
    fs.mkdirSync(path.join(modDir, 'Default'), { recursive: true });
    fs.mkdirSync(path.join(modDir, 'Alternative'), { recursive: true });
    fs.writeFileSync(path.join(modDir, 'Default', 'CoolMod.asi'), 'asi');
    fs.writeFileSync(path.join(modDir, 'Default', 'winmm.dll'), 'proxy');
    fs.writeFileSync(path.join(modDir, 'Alternative', 'CoolMod.asi'), 'asi-alt');

    const defaultLayout = modManager.inspectWin64AsiLayout(modDir);
    assert.deepEqual(defaultLayout.variants, ['Default', 'Alternative']);
    assert.equal(defaultLayout.selectedVariant, 'Default');
    assert.equal(defaultLayout.hasAsi, true);
    assert.equal(defaultLayout.hasDll, true);

    const altLayout = modManager.inspectWin64AsiLayout(modDir, 'Alternative');
    assert.equal(altLayout.selectedVariant, 'Alternative');
    assert.equal(altLayout.deployRoot, path.join(modDir, 'Alternative'));
  });
});

test('Security invariants: upstream releases URL and authenticated loopback TCP bridge', () => {
  const updaterSrc = fs.readFileSync(
    path.resolve(__dirname, '../electron/services/appUpdater.ts'),
    'utf-8'
  );
  assert.match(
    updaterSrc,
    /https:\/\/api\.github\.com\/repos\/Three2001\/Silverium---open-source\/releases\/latest/
  );
  assert.doesNotMatch(updaterSrc, /Wolfkid200444/i);

  const cppSrc = fs.readFileSync(
    path.resolve(__dirname, '../native/SilveriumRuntime/SilveriumRuntime.cpp'),
    'utf-8'
  );
  assert.match(cppSrc, /INADDR_LOOPBACK/);
  assert.doesNotMatch(cppSrc, /INADDR_ANY/);
  assert.match(cppSrc, /HandleStudioCommandJson\(reqBuf,\s*true\)/);
  assert.match(cppSrc, /BCryptGenRandom/);
});
