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
  const electronStub = {
    app: {
      isPackaged: false,
      getPath: () => os.tmpdir(),
      getAppPath: () => path.resolve(__dirname, '..'),
    },
    shell: {
      openExternal: async () => {},
      openPath: async () => '',
    },
  };
  const customRequire = (id) => {
    if (id === 'electron') return electronStub;
    return require(id);
  };
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', built.outputFiles[0].text);
  fn(customRequire, mod, mod.exports, absPath, path.dirname(absPath));
  return mod.exports;
}

const i18n = loadTsModule('src/shared/i18n.ts');
const gfx = loadTsModule('electron/services/graphicsEnhancer.ts');
const linux = loadTsModule('electron/services/linuxSupport.ts');

function withTmp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'silverium-qol-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('isSupportedLanguage accepts all LANGUAGE_OPTIONS including ru and rejects invalid values', () => {
  for (const opt of i18n.LANGUAGE_OPTIONS) {
    assert.equal(i18n.isSupportedLanguage(opt.id), true, `Expected ${opt.id} to be supported`);
  }
  assert.equal(i18n.isSupportedLanguage('ru'), true);
  assert.equal(i18n.isSupportedLanguage('fr'), false);
  assert.equal(i18n.isSupportedLanguage(''), false);
  assert.equal(i18n.isSupportedLanguage(null), false);
  assert.equal(i18n.isSupportedLanguage(undefined), false);
});

test('Legacy ReShade preset filenames migrate cleanly to simple names', () => {
  assert.equal(gfx.migratePresetFileName('Warm_Rose_Glow.ini'), 'Rose.ini');
  assert.equal(gfx.migratePresetFileName('warm_rose_glow.ini'), 'Rose.ini');
  assert.equal(gfx.migratePresetFileName('Victorian_Gold_Clarity.ini'), 'Gold.ini');
  assert.equal(gfx.migratePresetFileName('Neural_Sunset_Relight.ini'), 'Sunset.ini');
  assert.equal(gfx.migratePresetFileName('Pure_Native_Sharpness.ini'), 'Crisp.ini');
  assert.equal(gfx.migratePresetFileName('Vibrant_Anime_Pop.ini'), 'Vivid.ini');
  assert.equal(gfx.migratePresetFileName('Silvernia_Noir.ini'), 'Noir.ini');
  assert.equal(gfx.migratePresetFileName('Porcelain_Portrait.ini'), 'Soft.ini');
  assert.equal(gfx.migratePresetFileName('Emerald_Gaslight_Cinema.ini'), 'Cinema.ini');
  assert.equal(gfx.migratePresetFileName('MyCustomPreset.ini'), 'MyCustomPreset.ini');
});

test('Built-in ReShade presets use clean single-word names and verified technique names', () => {
  assert.ok(gfx.BUILTIN_RESHADE_PRESETS.length >= 10);
  for (const preset of gfx.BUILTIN_RESHADE_PRESETS) {
    assert.ok(!preset.name.includes(' '), `Expected simple single-word name, got "${preset.name}"`);
    assert.ok(!preset.iniBody.includes('AMD_CAS@CAS.fx'), `${preset.id} still uses AMD_CAS@CAS.fx`);
    assert.ok(!preset.iniBody.includes(',CAS@CAS.fx'), `${preset.id} still uses CAS@CAS.fx`);
    if (preset.iniBody.includes('CAS.fx')) {
      assert.ok(
        preset.iniBody.includes('ContrastAdaptiveSharpen@CAS.fx'),
        `${preset.id} must reference ContrastAdaptiveSharpen@CAS.fx`
      );
    }
  }
});

test('SHADER_PACK_SOURCES includes SweetFX and applies core-slim last to protect headers', () => {
  const ids = gfx.SHADER_PACK_SOURCES.map((s) => s.id);
  assert.ok(ids.includes('sweetfx'));
  assert.ok(ids.includes('quint-fx'));
  assert.ok(ids.includes('astray-fx'));
  assert.ok(ids.includes('otis-fx'));
  assert.equal(ids[ids.length - 1], 'core-slim');
});

test('mergeExtractedShadersIntoVault preserves subfolders, filters excludes, and keeps latest core header', () => {
  withTmp((tmp) => {
    const dest = path.join(tmp, 'reshade-shaders');
    const packA = path.join(tmp, 'pack-a');
    const packSlim = path.join(tmp, 'pack-slim');

    fs.mkdirSync(path.join(packA, 'Shaders', 'OneShot'), { recursive: true });
    fs.writeFileSync(path.join(packA, 'Shaders', 'Clarity.fx'), 'clarity');
    fs.writeFileSync(path.join(packA, 'Shaders', 'RadiantGI.fx'), 'excluded');
    fs.writeFileSync(path.join(packA, 'Shaders', 'OneShot', 'SnowScape.fx'), 'oneshot');
    fs.writeFileSync(path.join(packA, 'Shaders', 'ReShade.fxh'), 'stale-header');

    fs.mkdirSync(path.join(packSlim, 'Shaders'), { recursive: true });
    fs.writeFileSync(path.join(packSlim, 'Shaders', 'ReShade.fxh'), 'official-6x-header');

    gfx.mergeExtractedShadersIntoVault(packA, dest, {
      subfolder: 'AstrayFX',
      excludeFiles: ['RadiantGI.fx'],
    });
    gfx.mergeExtractedShadersIntoVault(packSlim, dest);

    assert.equal(
      fs.readFileSync(path.join(dest, 'Shaders', 'AstrayFX', 'Clarity.fx'), 'utf-8'),
      'clarity'
    );
    assert.equal(fs.existsSync(path.join(dest, 'Shaders', 'AstrayFX', 'RadiantGI.fx')), false);
    assert.equal(
      fs.existsSync(path.join(dest, 'Shaders', 'AstrayFX', 'OneShot', 'SnowScape.fx')),
      false
    );
    assert.equal(
      fs.readFileSync(path.join(dest, 'Shaders', 'ReShade.fxh'), 'utf-8'),
      'official-6x-header'
    );
  });
});

test('buildOptiScalerIni writes DlssNr Pre-SR keys for quality, performance, and x8 presets', () => {
  const baseTemplate = '[Upscalers]\r\nDx12Upscaler=auto\r\n[Spoofing]\r\nDxgi=auto\r\n';
  for (const [preset, expectedInterval, expectedScale] of [
    ['quality', '1', '0.67'],
    ['performance', '2', '0.67'],
    ['x8', '8', '0.50'],
  ]) {
    const ini = gfx.buildOptiScalerIni(baseTemplate, {
      ...gfx.DEFAULT_GRAPHICS_CONFIG,
      optiscalerEnabled: true,
      optiscalerVariant: 'dlss5-presr',
      dlss5Preset: preset,
      dlss5Style: 'natural',
      dlss5Passes: 1,
    });
    assert.match(ini, /^Dx12Upscaler=dlss$/m);
    assert.match(ini, /^Dxgi=false$/m);
    assert.match(ini, /^\[DlssNr\]$/m);
    assert.match(ini, /^Enabled=true$/m);
    assert.match(ini, /^PreSr=true$/m);
    assert.match(ini, /^RunBeforeSR=true$/m);
    assert.match(ini, new RegExp(`^CacheInterval=${expectedInterval}$`, 'm'));
    assert.match(ini, new RegExp(`^WorkingScale=${expectedScale.replace('.', '\\.')}$`, 'm'));
    assert.match(ini, /^Style=1$/m);
  }
});

test('buildReshadeIni isolates ADDON AddonPath to reshade-shaders\\Addons', () => {
  const ini = gfx.buildReshadeIni(gfx.DEFAULT_GRAPHICS_CONFIG);
  assert.ok(ini.includes('[ADDON]'));
  assert.ok(ini.includes('AddonPath=.\\reshade-shaders\\Addons'));
});

test('patchWineUserRegFileSync writes winmm=native,builtin idempotently', () => {
  withTmp((tmp) => {
    assert.equal(linux.patchWineUserRegFileSync(tmp, ['winmm']), true);
    const regPath = path.join(tmp, 'user.reg');
    const first = fs.readFileSync(regPath, 'utf-8');
    assert.ok(first.includes('[Software\\\\Wine\\\\DllOverrides]'));
    assert.ok(first.includes('"winmm"="native,builtin"'));

    // Run twice to prove idempotency.
    assert.equal(linux.patchWineUserRegFileSync(tmp, ['winmm', 'dxgi.dll']), true);
    const second = fs.readFileSync(regPath, 'utf-8');
    const winmmMatches = second.match(/"winmm"="native,builtin"/g) || [];
    assert.equal(winmmMatches.length, 1);
    assert.ok(second.includes('"dxgi"="native,builtin"'));
  });
});
