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

test('buildOptiScalerIni writes exact Skynizz/optiscaler-dlss5 keys and strips obsolete RunBeforeSR', () => {
  const baseTemplate =
    '[Upscalers]\r\nDx12Upscaler=auto\r\n[Spoofing]\r\nDxgi=auto\r\n[DlssNr]\r\nRunBeforeSR=true\r\n';
  for (const [preset, expected] of [
    [
      'quality',
      {
        PreSr: 'true',
        PreSrReduced: 'false',
        CacheInterval: '1',
        CacheAdaptive: 'false',
        WorkingScale: '1.00',
        CacheFingerprint: 'true',
        CacheSurfaceFill: 'true',
        CacheAntiPop: 'true',
      },
    ],
    [
      'performance',
      {
        PreSr: 'true',
        PreSrReduced: 'false',
        CacheInterval: '2',
        CacheAdaptive: 'true',
        WorkingScale: '1.00',
        CacheFingerprint: 'true',
        CacheSurfaceFill: 'true',
        CacheAntiPop: 'true',
      },
    ],
    [
      'x8',
      {
        PreSr: 'true',
        PreSrReduced: 'true',
        CacheInterval: '8',
        CacheAdaptive: 'true',
        WorkingScale: '0.50',
        CacheFingerprint: 'false',
        CacheSurfaceFill: 'false',
        CacheAntiPop: 'false',
      },
    ],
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
    assert.equal(/RunBeforeSR/i.test(ini), false, `${preset} must not include RunBeforeSR`);
    for (const [k, v] of Object.entries(expected)) {
      assert.match(ini, new RegExp(`^${k}=${v.replace('.', '\\.')}$`, 'm'), `${preset}: ${k}=${v}`);
    }
    assert.match(ini, /^Style=1$/m);
    assert.match(ini, /^LogToFile=true$/m);
    assert.match(ini, /^LogLevel=2$/m);
  }
});

test('buildOptiScalerIni avoids F6 clash with ReShade and preserves in-game Save INI edits', () => {
  const base = '[Upscalers]\r\nDx12Upscaler=auto\r\n';
  const withReshadeF6 = gfx.buildOptiScalerIni(base, {
    ...gfx.DEFAULT_GRAPHICS_CONFIG,
    optiscalerEnabled: true,
    optiscalerVariant: 'dlss5-presr',
    reshadeEnabled: true,
    effectToggleKey: 'F6',
  });
  assert.match(withReshadeF6, /^CompareKey=119$/m);

  const withoutClash = gfx.buildOptiScalerIni(base, {
    ...gfx.DEFAULT_GRAPHICS_CONFIG,
    optiscalerEnabled: true,
    optiscalerVariant: 'dlss5-presr',
    reshadeEnabled: true,
    effectToggleKey: 'ScrollLock',
  });
  assert.match(withoutClash, /^CompareKey=117$/m);

  const userSavedIni = [
    '[Upscalers]',
    'Dx12Upscaler=dlss',
    '[DlssNr]',
    'Enabled=true',
    'RunBeforeSR=true',
    'Style=2',
    'Passes=2',
    'WorkingScale=0.80',
    'CacheInterval=4',
    'Intensity=0.75',
    'RegionMask=1',
  ].join('\r\n');

  const preserved = gfx.buildOptiScalerIni(
    userSavedIni,
    {
      ...gfx.DEFAULT_GRAPHICS_CONFIG,
      optiscalerEnabled: true,
      optiscalerVariant: 'dlss5-presr',
      dlss5Preset: 'quality',
      dlss5Style: 'natural',
      dlss5Passes: 1,
      reshadeEnabled: true,
      effectToggleKey: 'F6',
    },
    { writeDlss5Preset: false, writeDlss5Style: false }
  );
  assert.equal(/RunBeforeSR/i.test(preserved), false);
  assert.match(preserved, /^Style=2$/m);
  assert.match(preserved, /^Passes=2$/m);
  assert.match(preserved, /^WorkingScale=0\.80$/m);
  assert.match(preserved, /^CacheInterval=4$/m);
  assert.match(preserved, /^Intensity=0\.75$/m);
  assert.match(preserved, /^RegionMask=1$/m);
  assert.match(preserved, /^CompareKey=119$/m);
  assert.match(preserved, /^AutoFollowsGameExposure=false$/m);
  assert.match(preserved, /^ScanExposure=false$/m);

  // Legacy WhitePointSource=1 is automatically upgraded to 3 to avoid the 80% loading crash.
  const legacyWp1 = gfx.buildOptiScalerIni(
    userSavedIni + '\r\nWhitePointSource=1\r\nAutoFollowsGameExposure=true\r\n',
    {
      ...gfx.DEFAULT_GRAPHICS_CONFIG,
      optiscalerEnabled: true,
      optiscalerVariant: 'dlss5-presr',
    },
    { writeDlss5Preset: false, writeDlss5Style: false }
  );
  assert.match(legacyWp1, /^AutoFollowsGameExposure=false$/m);
  assert.match(legacyWp1, /^ScanExposure=false$/m);
  assert.match(legacyWp1, /^WhitePointSource=3$/m);

  // Explicit manual WhitePointSource=0 is preserved when writeDlss5Preset is false.
  const manualWp0 = gfx.buildOptiScalerIni(
    userSavedIni + '\r\nWhitePointSource=0\r\n',
    {
      ...gfx.DEFAULT_GRAPHICS_CONFIG,
      optiscalerEnabled: true,
      optiscalerVariant: 'dlss5-presr',
    },
    { writeDlss5Preset: false, writeDlss5Style: false }
  );
  assert.match(manualWp0, /^AutoFollowsGameExposure=false$/m);
  assert.match(manualWp0, /^ScanExposure=false$/m);
  assert.match(manualWp0, /^WhitePointSource=0$/m);
});

test('buildReshadeIni isolates ADDON AddonPath to reshade-shaders\\Addons and preserves live edits', () => {
  const fresh = gfx.buildReshadeIni(gfx.DEFAULT_GRAPHICS_CONFIG);
  assert.ok(fresh.includes('[ADDON]'));
  assert.ok(fresh.includes('AddonPath=.\\reshade-shaders\\Addons'));
  assert.ok(fresh.includes('AutoSavePreset=1'));

  const existing = [
    '[ADDON]',
    'AddonPath=C:\\BadAddons',
    '',
    '[GENERAL]',
    'EffectSearchPaths=C:\\OldShaders',
    'TextureSearchPaths=C:\\OldTextures',
    'PresetPath=.\\SilveriumPresets\\Noir.ini',
    'PerformanceMode=1',
    '',
    '[INPUT]',
    'KeyOverlay=36,0,0,0',
    'KeyEffects=145,0,0,0',
    'KeyScreenshot=44,0,0,0',
    '',
    '[OVERLAY]',
    'AutoSavePreset=0',
    'Docking=CustomDock',
    'ShowFPS=2',
    'VariableListHeight=512',
    '',
  ].join('\r\n');

  const mergedKeep = gfx.buildReshadeIni(
    {
      ...gfx.DEFAULT_GRAPHICS_CONFIG,
      activePresetFile: 'Rose.ini',
      effectToggleKey: 'F6',
    },
    existing,
    { writePresetPath: false, writeToggleKey: false }
  );
  assert.match(mergedKeep, /^AddonPath=\.\\reshade-shaders\\Addons$/m);
  assert.match(mergedKeep, /^EffectSearchPaths=\.\\reshade-shaders\\Shaders\\\*\*$/m);
  assert.match(mergedKeep, /^TextureSearchPaths=\.\\reshade-shaders\\Textures\\\*\*$/m);
  assert.match(mergedKeep, /^AutoSavePreset=1$/m);
  assert.match(mergedKeep, /^PresetPath=\.\\SilveriumPresets\\Noir\.ini$/m);
  assert.match(mergedKeep, /^KeyEffects=145,0,0,0$/m);
  assert.match(mergedKeep, /^KeyScreenshot=44,0,0,0$/m);
  assert.match(mergedKeep, /^PerformanceMode=1$/m);
  assert.match(mergedKeep, /^Docking=CustomDock$/m);
  assert.match(mergedKeep, /^ShowFPS=2$/m);
  assert.match(mergedKeep, /^VariableListHeight=512$/m);

  const mergedWrite = gfx.buildReshadeIni(
    {
      ...gfx.DEFAULT_GRAPHICS_CONFIG,
      activePresetFile: 'Rose.ini',
      effectToggleKey: 'F6',
    },
    existing,
    { writePresetPath: true, writeToggleKey: true }
  );
  assert.match(mergedWrite, /^PresetPath=\.\\SilveriumPresets\\Rose\.ini$/m);
  assert.match(mergedWrite, /^KeyEffects=117,0,0,0$/m);
  assert.match(mergedWrite, /^PerformanceMode=1$/m);
  assert.match(mergedWrite, /^Docking=CustomDock$/m);
  assert.match(mergedWrite, /^ShowFPS=2$/m);
});

test('persistLiveReshadeFilesSync saves all presets and ReShade.ini, and ensureBuiltInPresets preserves edited built-ins', () => {
  withTmp((tmp) => {
    const win64 = path.join(tmp, 'win64');
    const livePresets = path.join(win64, 'SilveriumPresets');
    const presetsVault = path.join(tmp, 'vault-presets');
    const reshadeVault = path.join(tmp, 'vault-reshade');

    fs.mkdirSync(livePresets, { recursive: true });
    fs.writeFileSync(path.join(livePresets, 'Rose.ini'), 'Techniques=CustomRose@Custom.fx\n');
    fs.writeFileSync(path.join(livePresets, 'Noir.ini'), 'Techniques=CustomNoir@Custom.fx\n');
    fs.writeFileSync(path.join(livePresets, 'MyInGame.ini'), 'Techniques=MyFx@My.fx\n');
    fs.writeFileSync(path.join(livePresets, 'Empty.ini'), '');
    fs.writeFileSync(
      path.join(win64, 'ReShade.ini'),
      '[GENERAL]\r\nPresetPath=.\\SilveriumPresets\\MyInGame.ini\r\n[OVERLAY]\r\nShowFPS=2\r\n'
    );

    gfx.persistLiveReshadeFilesSync(win64, presetsVault, reshadeVault);

    assert.equal(
      fs.readFileSync(path.join(presetsVault, 'Rose.ini'), 'utf-8'),
      'Techniques=CustomRose@Custom.fx\n'
    );
    assert.equal(
      fs.readFileSync(path.join(presetsVault, 'Noir.ini'), 'utf-8'),
      'Techniques=CustomNoir@Custom.fx\n'
    );
    assert.equal(
      fs.readFileSync(path.join(presetsVault, 'MyInGame.ini'), 'utf-8'),
      'Techniques=MyFx@My.fx\n'
    );
    assert.equal(fs.existsSync(path.join(presetsVault, 'Empty.ini')), false);
    assert.match(
      fs.readFileSync(path.join(reshadeVault, 'ReShade.ini'), 'utf-8'),
      /^ShowFPS=2$/m
    );

    // Put a legacy broken CAS preset in Gold.ini to confirm migration still repairs broken built-ins.
    fs.writeFileSync(path.join(presetsVault, 'Gold.ini'), 'Techniques=AMD_CAS@CAS.fx\n');
    gfx.ensureBuiltInPresets(presetsVault);

    // Edited Rose.ini must remain intact.
    assert.equal(
      fs.readFileSync(path.join(presetsVault, 'Rose.ini'), 'utf-8'),
      'Techniques=CustomRose@Custom.fx\n'
    );
    // Legacy broken Gold.ini must be overwritten with fixed ContrastAdaptiveSharpen@CAS.fx.
    const fixedGold = fs.readFileSync(path.join(presetsVault, 'Gold.ini'), 'utf-8');
    assert.equal(fixedGold.includes('AMD_CAS@CAS.fx'), false);
    assert.ok(fixedGold.includes('ContrastAdaptiveSharpen@CAS.fx'));
  });
});

test('isReshadeBinarySync and isExternalReshadeAddonAsiSync distinguish ReShade, external add-ons, and normal DLLs', () => {
  withTmp((tmp) => {
    const pad = (text, bytes) => {
      const b = Buffer.alloc(bytes, 0x20);
      b.write(text, 0, 'utf8');
      return b;
    };

    const reshadeDll = path.join(tmp, 'ReShade64.dll');
    const addonAsi = path.join(tmp, 'ExternalAddon.asi');
    const optiAsi = path.join(tmp, 'OptiScaler.asi');

    fs.writeFileSync(reshadeDll, pad('https://reshade.me ReShadeRegisterAddon crosire', 64 * 1024));
    fs.writeFileSync(addonAsi, pad('ReShadeRegisterAddon custom_plugin', 16 * 1024));
    fs.writeFileSync(optiAsi, pad('LoadReShade OptiScaler DX12', 64 * 1024));

    assert.equal(gfx.isReshadeBinarySync(reshadeDll), true);
    assert.equal(gfx.isExternalReshadeAddonAsiSync(reshadeDll), false);

    assert.equal(gfx.isReshadeBinarySync(addonAsi), false);
    assert.equal(gfx.isExternalReshadeAddonAsiSync(addonAsi), true);

    assert.equal(gfx.isReshadeBinarySync(optiAsi), false);
    assert.equal(gfx.isExternalReshadeAddonAsiSync(optiAsi), false);
  });
});

test('cleanAndQuarantineReshadeArtifacts quarantines add-ons, removes duplicate ReShade hooks, keeps non-ReShade DLLs, and parses ReShade.log', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'silverium-rs-clean-'));
  try {
    const pluginsDir = path.join(tmp, 'plugins');
    fs.mkdirSync(pluginsDir, { recursive: true });
    const pad = (text, bytes) => {
      const b = Buffer.alloc(bytes, 0x20);
      b.write(text, 0, 'utf8');
      return b;
    };

    fs.writeFileSync(
      path.join(tmp, 'ReShade.log'),
      [
        '12:00:00:000 [0001] | INFO  | Initializing ReShade 6.9.1',
        "12:00:00:100 [0001] | WARN  | Skipped loading add-on from 'ShaderToggler.addon64' because this build of ReShade has only limited add-on functionality.",
        '12:00:00:200 [0001] | ERROR | Failed to compile MyBroken.fx',
      ].join('\n')
    );
    fs.writeFileSync(path.join(tmp, 'ShaderToggler.addon64'), 'stub');
    fs.writeFileSync(path.join(pluginsDir, 'AutoHDR.addon64'), 'stub');
    fs.writeFileSync(path.join(tmp, 'dxgi.dll'), pad('https://reshade.me', 64 * 1024));
    fs.writeFileSync(path.join(pluginsDir, 'ReShade64.asi'), pad('https://reshade.me', 64 * 1024));
    fs.writeFileSync(path.join(tmp, 'd3d11.dll'), pad('dxvk normal wrapper', 64 * 1024));
    fs.writeFileSync(path.join(tmp, 'SilveriumRuntime.asi'), pad('silverium runtime', 64 * 1024));

    const res = await gfx.cleanAndQuarantineReshadeArtifacts(tmp);

    assert.equal(fs.existsSync(path.join(tmp, 'ShaderToggler.addon64')), false);
    assert.equal(fs.existsSync(path.join(pluginsDir, 'AutoHDR.addon64')), false);
    assert.equal(fs.existsSync(path.join(tmp, 'DisabledAddons', 'ShaderToggler.addon64')), true);
    assert.equal(fs.existsSync(path.join(tmp, 'DisabledAddons', 'AutoHDR.addon64')), true);

    assert.equal(fs.existsSync(path.join(tmp, 'dxgi.dll')), false);
    assert.equal(fs.existsSync(path.join(pluginsDir, 'ReShade64.asi')), false);

    assert.equal(fs.existsSync(path.join(tmp, 'd3d11.dll')), true);
    assert.equal(fs.existsSync(path.join(tmp, 'SilveriumRuntime.asi')), true);

    assert.ok(res.quarantinedAddons.includes('ShaderToggler.addon64'));
    assert.ok(res.quarantinedAddons.includes('plugins/AutoHDR.addon64'));
    assert.ok(res.removedDuplicates.includes('dxgi.dll'));
    assert.ok(res.removedDuplicates.includes('plugins/ReShade64.asi'));
    assert.equal(res.detectedLogErrors.length, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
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

test('SHADER_PACK_SOURCES includes iMMERSE, Prod80, Glamarye, Fubax and keeps core-slim last', () => {
  const ids = gfx.SHADER_PACK_SOURCES.map((s) => s.id);
  for (const required of ['immerse', 'prod80', 'glamarye', 'fubax', 'sweetfx']) {
    assert.ok(ids.includes(required), `Expected shader pack "${required}" in SHADER_PACK_SOURCES`);
  }
  assert.equal(ids[ids.length - 1], 'core-slim');
  assert.ok(
    gfx.BUILTIN_RESHADE_PRESETS.some((p) => p.fileName === 'Immersive.ini'),
    'Expected built-in Immersive.ini preset'
  );
});

test('buildReshadeIni emits UE5 DX12 depth anti-flicker keys when enabled', () => {
  const noirIni = gfx.buildReshadeIni(
    {
      ...gfx.DEFAULT_GRAPHICS_CONFIG,
      reshadeEnabled: true,
      activePresetFile: 'Noir.ini',
      reshadeDepthAntiFlicker: true,
      reshadePerformanceMode: true,
    },
    ''
  );
  assert.match(noirIni, /RESHADE_DEPTH_INPUT_IS_REVERSED=1/);
  assert.match(noirIni, /^\[DEPTH\]$/m);
  assert.match(noirIni, /^DepthCopyBeforeClears=0$/m);
  assert.match(noirIni, /^PerformanceMode=1$/m);
  assert.match(noirIni, /^DisabledAddons=Generic Depth$/m);

  const immersiveIni = gfx.buildReshadeIni(
    {
      ...gfx.DEFAULT_GRAPHICS_CONFIG,
      reshadeEnabled: true,
      activePresetFile: 'Immersive.ini',
      reshadeDepthAntiFlicker: true,
      reshadePerformanceMode: true,
    },
    noirIni
  );
  assert.match(immersiveIni, /^DepthCopyBeforeClears=0$/m);
  assert.match(immersiveIni, /^DisabledAddons=$/m);
});

test('buildOptiScalerIni writes RegionMask and dlss5-nvfp4 multipass keys', () => {
  const regionIni = gfx.buildOptiScalerIni(
    '[Upscalers]\r\nDx12Upscaler=auto\r\n',
    {
      ...gfx.DEFAULT_GRAPHICS_CONFIG,
      optiscalerEnabled: true,
      optiscalerVariant: 'dlss5-presr',
      dlss5RegionMask: 1,
    },
    { writeDlss5Region: true }
  );
  assert.match(regionIni, /^RegionMask=1$/m);

  const nvfp4Ini = gfx.buildOptiScalerIni(
    '[Upscalers]\r\nDx12Upscaler=auto\r\n',
    {
      ...gfx.DEFAULT_GRAPHICS_CONFIG,
      optiscalerEnabled: true,
      optiscalerVariant: 'dlss5-nvfp4',
      dlss5Passes: 2,
      dlss5WorkingScale: 0.75,
    },
    { writeDlss5Preset: true, writeDlss5Style: true }
  );
  assert.match(nvfp4Ini, /^RunBeforeSR=true$/m);
  assert.match(nvfp4Ini, /^Passes=2$/m);
  assert.match(nvfp4Ini, /^WorkingScale=0\.75$/m);
});

test('detectOptiScalerIniDialect distinguishes standard, dlss5-presr, and dlss5-nvfp4 accurately', () => {
  assert.equal(gfx.detectOptiScalerIniDialect(''), null);
  assert.equal(
    gfx.detectOptiScalerIniDialect('[Upscalers]\r\nDx12Upscaler=dlss\r\n'),
    'standard'
  );
  assert.equal(
    gfx.detectOptiScalerIniDialect('[DlssNr]\r\nEnabled=true\r\nPreSr=true\r\nCacheInterval=1\r\n'),
    'dlss5-presr'
  );
  assert.equal(
    gfx.detectOptiScalerIniDialect('[DlssNr]\r\nEnabled=true\r\nRunBeforeSR=true\r\nSkinProtection=false\r\n'),
    'dlss5-nvfp4'
  );
});

test('buildOptiScalerIni supports balanced Post-SR and strips cross-dialect keys safely', () => {
  const mixed = [
    '[Upscalers]',
    'Dx12Upscaler=auto',
    '[DlssNr]',
    'Enabled=true',
    'RunBeforeSR=true',
    'SkinProtection=true',
    'PreSr=true',
    'RegionMask=1',
    'CacheInterval=2',
    'Passes=2',
    'WorkingScale=0.80',
  ].join('\r\n');

  const skynizzBalanced = gfx.buildOptiScalerIni(
    mixed,
    {
      ...gfx.DEFAULT_GRAPHICS_CONFIG,
      optiscalerEnabled: true,
      optiscalerVariant: 'dlss5-presr',
      dlss5Preset: 'balanced',
    },
    { writeDlss5Preset: true }
  );
  assert.match(skynizzBalanced, /^PreSr=false$/m);
  assert.equal(/^(RunBeforeSR|SkinProtection|FinishedPicture|DeferredDLSS)=/im.test(skynizzBalanced), false);

  const nvfp4Preset = gfx.buildOptiScalerIni(
    mixed,
    {
      ...gfx.DEFAULT_GRAPHICS_CONFIG,
      optiscalerEnabled: true,
      optiscalerVariant: 'dlss5-nvfp4',
      dlss5Nvfp4Preset: '25',
      dlss5WorkingScale: 0.75,
      dlss5Passes: 2,
    },
    { writeDlss5Preset: true, writeDlss5Style: true }
  );
  assert.match(nvfp4Preset, /^Preset=25$/m);
  assert.match(nvfp4Preset, /^RunBeforeSR=true$/m);
  assert.match(nvfp4Preset, /^WorkingScale=0\.75$/m);
  assert.match(nvfp4Preset, /^Passes=2$/m);
  assert.equal(/^(PreSr|PreSrReduced|RegionMask|CacheInterval)=/im.test(nvfp4Preset), false);

  const nvfp4Preserved = gfx.buildOptiScalerIni(
    mixed,
    {
      ...gfx.DEFAULT_GRAPHICS_CONFIG,
      optiscalerEnabled: true,
      optiscalerVariant: 'dlss5-nvfp4',
      dlss5Nvfp4Preset: '4',
      dlss5WorkingScale: 0.5,
      dlss5Passes: 3,
    },
    { writeDlss5Preset: false, writeDlss5Style: false }
  );
  assert.match(nvfp4Preserved, /^Passes=2$/m);
  assert.match(nvfp4Preserved, /^WorkingScale=0\.80$/m);
  assert.match(nvfp4Preserved, /^SkinProtection=true$/m);
});

test('DEFAULT_GRAPHICS_CONFIG defaults reshadeAddonBuild to false (standard signed build)', () => {
  assert.equal(gfx.DEFAULT_GRAPHICS_CONFIG.reshadeAddonBuild, false);
});

test('buildOptiScalerIni sanitizes poisoned FrameGen, InitFlags, Mipmap, and fakenvapi across all variants', () => {
  const poisoned = [
    '[Upscalers]',
    'Dx12Upscaler=dlss',
    '[FrameGen]',
    'Enabled=true',
    'FGInput=NvngxFG',
    'FGOutput=fsrfg',
    'FGNvngxReplacement=FFX',
    '[InitFlags]',
    'AutoExposure=true',
    'DepthInverted=true',
    'JitterCancellation=false',
    'DisplayResolution=true',
    '[Mipmap]',
    'MipmapBiasOverride=-0.766061',
    'MipmapBiasFixedOverride=true',
    'MipmapBiasScaleOverride=true',
    'MipmapBiasOverrideAll=true',
    '[fakenvapi]',
    'ForceReflex=2',
    'LowLatencyInput=3',
    'LowLatencyOutput=6',
  ].join('\r\n');

  for (const variant of ['standard', 'dlss5-presr', 'dlss5-nvfp4']) {
    const out = gfx.buildOptiScalerIni(poisoned, {
      ...gfx.DEFAULT_GRAPHICS_CONFIG,
      optiscalerEnabled: true,
      optiscalerVariant: variant,
    });
    assert.match(out, /^Enabled=auto$/m, `${variant}: FrameGen.Enabled`);
    assert.match(out, /^FGInput=auto$/m, `${variant}: FrameGen.FGInput`);
    assert.match(out, /^FGOutput=auto$/m, `${variant}: FrameGen.FGOutput`);
    assert.match(out, /^FGNvngxReplacement=auto$/m, `${variant}: FrameGen.FGNvngxReplacement`);
    assert.match(out, /^AutoExposure=auto$/m, `${variant}: InitFlags.AutoExposure`);
    assert.match(out, /^DepthInverted=auto$/m, `${variant}: InitFlags.DepthInverted`);
    assert.match(out, /^JitterCancellation=auto$/m, `${variant}: InitFlags.JitterCancellation`);
    assert.match(out, /^DisplayResolution=auto$/m, `${variant}: InitFlags.DisplayResolution`);
    assert.match(out, /^MipmapBiasOverride=auto$/m, `${variant}: Mipmap.MipmapBiasOverride`);
    assert.match(out, /^MipmapBiasFixedOverride=auto$/m, `${variant}: Mipmap.MipmapBiasFixedOverride`);
    assert.match(out, /^MipmapBiasScaleOverride=auto$/m, `${variant}: Mipmap.MipmapBiasScaleOverride`);
    assert.match(out, /^MipmapBiasOverrideAll=auto$/m, `${variant}: Mipmap.MipmapBiasOverrideAll`);
    assert.match(out, /^ForceReflex=auto$/m, `${variant}: fakenvapi.ForceReflex`);
    assert.match(out, /^LowLatencyInput=auto$/m, `${variant}: fakenvapi.LowLatencyInput`);
    assert.match(out, /^LowLatencyOutput=auto$/m, `${variant}: fakenvapi.LowLatencyOutput`);
  }
});

test('buildOptiScalerIni clears stale PreSrReduced=true on dlss5-presr even when Enabled=true', () => {
  const stalePresr = [
    '[Upscalers]',
    'Dx12Upscaler=dlss',
    '[DlssNr]',
    'Enabled=true',
    'PreSr=true',
    'PreSrReduced=true',
    'WorkingScale=0.670000',
  ].join('\r\n');

  for (const preset of ['performance', 'quality']) {
    const out = gfx.buildOptiScalerIni(
      stalePresr,
      {
        ...gfx.DEFAULT_GRAPHICS_CONFIG,
        optiscalerEnabled: true,
        optiscalerVariant: 'dlss5-presr',
        dlss5Preset: preset,
      },
      { writeDlss5Preset: false, writeDlss5Style: false }
    );
    assert.match(out, /^PreSrReduced=false$/m, `${preset} must clear stale PreSrReduced=true`);
  }

  const x8Out = gfx.buildOptiScalerIni(
    stalePresr,
    {
      ...gfx.DEFAULT_GRAPHICS_CONFIG,
      optiscalerEnabled: true,
      optiscalerVariant: 'dlss5-presr',
      dlss5Preset: 'x8',
    },
    { writeDlss5Preset: false, writeDlss5Style: false }
  );
  assert.match(x8Out, /^PreSrReduced=true$/m, 'x8 keeps PreSrReduced=true');
});

test('buildOptiScalerIni clears stale Preset=22 and SkinProtection=true on dlss5-nvfp4', () => {
  const staleNvfp4 = [
    '[Upscalers]',
    'Dx12Upscaler=dlss',
    '[DlssNr]',
    'Enabled=true',
    'RunBeforeSR=true',
    'Preset=22',
    'SkinProtection=true',
    'ReversibleMode=1',
  ].join('\r\n');

  const autoInit = gfx.buildOptiScalerIni(
    staleNvfp4,
    {
      ...gfx.DEFAULT_GRAPHICS_CONFIG,
      optiscalerEnabled: true,
      optiscalerVariant: 'dlss5-nvfp4',
      dlss5Nvfp4Preset: 'auto',
    },
    { forceDlss5Init: true }
  );
  assert.match(autoInit, /^Preset=0$/m);
  assert.match(autoInit, /^SkinProtection=auto$/m);
  assert.match(autoInit, /^ReversibleMode=auto$/m);

  const unsetHeal = gfx.buildOptiScalerIni(
    staleNvfp4,
    {
      ...gfx.DEFAULT_GRAPHICS_CONFIG,
      optiscalerEnabled: true,
      optiscalerVariant: 'dlss5-nvfp4',
      dlss5Nvfp4Preset: undefined,
    },
    { writeDlss5Preset: false, writeDlss5Style: false }
  );
  assert.match(unsetHeal, /^Preset=0$/m);
});

test('buildOptiScalerIni sanitizes DLSSG, FSRFG, V-Sync, and CAS overrides across all variants', () => {
  const poisoned = [
    '[Upscalers]',
    'Dx12Upscaler=dlss',
    '[DLSSG]',
    'OverrideInterpolationCount=1',
    '[FSRFG]',
    'AllowAsync=true',
    '[V-Sync]',
    'OverrideVsync=true',
    'ForceVsync=false',
    '[CAS]',
    'ContrastEnabled=true',
    'Contrast=0.170000',
  ].join('\r\n');

  for (const variant of ['standard', 'dlss5-presr', 'dlss5-nvfp4']) {
    const out = gfx.buildOptiScalerIni(poisoned, {
      ...gfx.DEFAULT_GRAPHICS_CONFIG,
      optiscalerEnabled: true,
      optiscalerVariant: variant,
    });
    assert.match(out, /^OverrideInterpolationCount=auto$/m, `${variant}: DLSSG.OverrideInterpolationCount`);
    assert.match(out, /^AllowAsync=auto$/m, `${variant}: FSRFG.AllowAsync`);
    assert.match(out, /^OverrideVsync=auto$/m, `${variant}: V-Sync.OverrideVsync`);
    assert.match(out, /^ForceVsync=auto$/m, `${variant}: V-Sync.ForceVsync`);
    assert.match(out, /^ContrastEnabled=auto$/m, `${variant}: CAS.ContrastEnabled`);
    assert.match(out, /^Contrast=auto$/m, `${variant}: CAS.Contrast`);
  }
});
