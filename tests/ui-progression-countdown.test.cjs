const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');

function loadTsModule(relPath, extraPlugins = []) {
  const absPath = path.resolve(__dirname, '..', relPath);
  const built = esbuild.buildSync({
    entryPoints: [absPath],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    plugins: extraPlugins,
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', built.outputFiles[0].text);
  fn(require, mod, mod.exports, absPath, path.dirname(absPath));
  return mod.exports;
}

const events = loadTsModule('src/shared/gameEvents.ts');
const prog = loadTsModule('src/shared/progression.ts');
const roster = loadTsModule('src/shared/roster.ts');

test('computeCountdown and computeDailyResetCountdown calculate exact parts and reached state', () => {
  const now = Date.parse('2026-12-29T00:00:00Z');
  const future = '2026-12-31T03:04:05Z';
  const res = events.computeCountdown(future, now);
  assert.equal(res.reached, false);
  assert.equal(res.days, 2);
  assert.equal(res.hours, 3);
  assert.equal(res.minutes, 4);
  assert.equal(res.seconds, 5);

  const past = events.computeCountdown('2026-12-01T00:00:00Z', now);
  assert.equal(past.reached, true);
  assert.equal(past.totalMs, 0);

  const reset = events.computeDailyResetCountdown(now);
  assert.equal(reset.reached, false);
  assert.equal(reset.hours, 4);
  assert.equal(reset.minutes, 0);

  const next = events.getNextUpcomingMilestone(now);
  assert.equal(next.id, 'ny-event-2026');

  // Verify daily reset boundary at 04:00 UTC flips day key and resets daily quest progress
  const beforeReset = Date.parse('2026-12-29T03:59:59Z');
  const atReset = Date.parse('2026-12-29T04:00:00Z');
  assert.equal(events.getSilverPalaceDayKey(beforeReset), '2026-12-28');
  assert.equal(events.getSilverPalaceDayKey(atReset), '2026-12-29');
  assert.equal(events.getPreviousSilverPalaceDayKey(atReset), '2026-12-28');

  const staleDaily = {
    dateKey: '2026-12-28',
    swaps: 5,
    launches: 2,
    visitedArchive: true,
    claimedQuestIds: ['daily-checkin'],
  };
  const rolled = prog.normalizeDailyState(staleDaily, events.getSilverPalaceDayKey(atReset));
  assert.deepEqual(rolled, {
    dateKey: '2026-12-29',
    swaps: 0,
    launches: 0,
    visitedArchive: false,
    claimedQuestIds: [],
  });
  assert.equal(prog.normalizeDailyState(staleDaily, '2026-12-28').swaps, 5);
});

test('Detective Rank progression computes retroactive XP across 10 ranks and locked defaults', () => {
  assert.equal(prog.DEFAULT_UI_CUSTOMIZATION.backdropBlur, 12);
  assert.equal(prog.DEFAULT_UI_CUSTOMIZATION.sandboxUnlockAll, false);

  const emptyProfile = {
    xp: 0,
    checkInStreak: 0,
    claimedCommissions: [],
    stats: { launches: 0, installs: 0, liveSwaps: 0, modUpdates: 0 },
    customGalleryArt: {},
  };

  assert.equal(
    prog.computeEffectiveXp(emptyProfile, { totalMods: 0, activeMods: 0, presetsCount: 0, stackedCount: 0 }),
    0
  );
  const r1 = prog.resolveRankProgress(0);
  assert.equal(r1.rank, 1);
  assert.equal(r1.isMax, false);
  assert.equal(r1.nextRankXp, 180);

  const retroXp = prog.computeEffectiveXp(emptyProfile, {
    totalMods: 10,
    activeMods: 6,
    presetsCount: 2,
    stackedCount: 1,
  });
  assert.equal(retroXp, 10 * 35 + 6 * 20 + 2 * 60 + 40);
  const rMid = prog.resolveRankProgress(retroXp);
  assert.equal(rMid.rank, 3);

  const rMax = prog.resolveRankProgress(5000);
  assert.equal(rMax.rank, 10);
  assert.equal(rMax.isMax, true);
  assert.equal(rMax.progressPct, 100);

  assert.equal(prog.isUnlockedForRank(5, 2, false), false);
  assert.equal(prog.isUnlockedForRank(5, 2, true), true);
  assert.equal(prog.isUnlockedForRank(5, 5, false), true);
});

test('All official sp-*.jpg art, links (@SilverPalace_EN), hero slides, backdrops, Mindscape tiers, themes, sound packs, particles, and commissions validate cleanly', () => {
  const publicDir = path.resolve(__dirname, '..', 'public');

  const requiredOfficialArt = [
    'sp-burned-cinders.jpg',
    'sp-night-skyline.jpg',
    'sp-palace-staircase.jpg',
    'sp-alf-tinsley.jpg',
    'sp-alf-cats.jpg',
    'sp-scholar-study.jpg',
    'sp-mirror-salon.jpg',
    'sp-alf-portrait.jpg',
  ];
  for (const name of requiredOfficialArt) {
    const abs = path.join(publicDir, 'art', name);
    assert.equal(fs.existsSync(abs), true, `Missing official art: ${abs}`);
    assert.ok(fs.statSync(abs).size > 50_000, `Official art appears empty/truncated: ${abs}`);
  }

  assert.equal(new Set(prog.UI_THEME_PRESETS.map((t) => t.id)).size, 6);
  assert.equal(new Set(prog.MINDSCAPE_TIERS.map((t) => t.id)).size, 10);
  assert.equal(new Set(prog.DETECTIVE_RANKS.map((r) => r.rank)).size, 10);
  assert.equal(new Set(prog.SOUND_PACKS.map((s) => s.id)).size, 4);
  assert.equal(new Set(prog.PARTICLE_OPTIONS.map((p) => p.id)).size, 4);
  assert.equal(new Set(prog.DETECTIVE_TITLES.map((t) => t.id)).size, 10);
  assert.equal(new Set(prog.DETECTIVE_COMMISSIONS.map((c) => c.id)).size, 10);
  assert.equal(new Set(prog.DAILY_QUESTS.map((q) => q.id)).size, 4);

  const charDir = path.join(publicDir, 'characters');
  const charPngs = fs.readdirSync(charDir).filter((f) => f.endsWith('.png'));
  assert.equal(charPngs.length, 22, 'Expected 22 character icon PNGs');
  for (const png of charPngs) {
    assert.ok(fs.statSync(path.join(charDir, png)).size > 5_000, `Character icon too small: ${png}`);
  }

  for (const ch of roster.SILVER_PALACE_ROSTER.filter((c) => c.category === 'characters')) {
    assert.ok(ch.avatarUrl, `Missing avatarUrl for ${ch.id}`);
    const rel = ch.avatarUrl.replace(/^\.\//, '').replace(/\?.*$/, '');
    assert.equal(fs.existsSync(path.join(publicDir, rel)), true, `Missing roster icon: ${rel}`);
  }

  // Verify corrected splash art labels (Alf & Cynthia II, Tinsley's Study)
  for (const slide of events.HERO_SLIDES) {
    assert.equal(/alf\s*(&|and)\s*tinsley/i.test(slide.caption), false, `Incorrect caption on ${slide.id}`);
  }
  assert.equal(events.HERO_SLIDES.find((s) => s.id === 'sp-alf-tinsley').caption, 'Alf and Cynthia II in the flower field');
  assert.equal(events.HERO_SLIDES.find((s) => s.id === 'sp-scholar-study').caption, 'Tinsley reading beneath the astrolabe');
  assert.equal(prog.MINDSCAPE_TIERS.find((t) => t.id === 'm3').title, 'Alf & Cynthia II');
  assert.equal(prog.MINDSCAPE_TIERS.find((t) => t.id === 'm6').title, "Tinsley's Study");

  for (const slide of events.HERO_SLIDES) {
    const abs = path.join(publicDir, slide.imageUrl.replace(/^\.\//, ''));
    assert.equal(fs.existsSync(abs), true, `Missing hero slide art: ${abs}`);
    assert.ok(slide.artistName && slide.sourcePlatform && slide.sourceUrl, `Slide missing artist credit: ${slide.id}`);
    assert.equal(slide.sourceUrl.includes('doctorherssen'), false, `Old link found on slide ${slide.id}`);
    if (slide.sourcePlatform === 'Official') {
      assert.equal(slide.sourceUrl, 'https://x.com/SilverPalace_EN');
    }
  }
  for (const bg of prog.BACKDROP_OPTIONS) {
    const abs = path.join(publicDir, bg.imageUrl.replace(/^\.\//, ''));
    assert.equal(fs.existsSync(abs), true, `Missing backdrop art: ${abs}`);
    assert.ok(bg.artistName, `Backdrop missing artist name: ${bg.id}`);
  }
  for (const tier of prog.MINDSCAPE_TIERS) {
    const abs = path.join(publicDir, tier.artUrl.replace(/^\.\//, ''));
    assert.equal(fs.existsSync(abs), true, `Missing Mindscape art: ${abs}`);
    assert.ok(tier.artistName && tier.sourcePlatform && tier.sourceUrl, `Tier missing artist credit: ${tier.id}`);
    assert.equal(tier.sourceUrl.includes('doctorherssen'), false, `Old link found on tier ${tier.id}`);
    if (tier.sourcePlatform === 'Official') {
      assert.equal(tier.sourceUrl, 'https://x.com/SilverPalace_EN');
    }
  }
});

async function loadTsModuleWithPlugins(relPath, extraPlugins = []) {
  const absPath = path.resolve(__dirname, '..', relPath);
  const built = await esbuild.build({
    entryPoints: [absPath],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    plugins: extraPlugins,
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', built.outputFiles[0].text);
  fn(require, mod, mod.exports, absPath, path.dirname(absPath));
  return mod.exports;
}

test('storage saveConfig and fresh loadConfig preserve uiStyle, detectiveProfile, and lastModdedMode', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'silverium-cfg-test-'));
  const electronMockPlugin = {
    name: 'mock-electron',
    setup(build) {
      build.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'mock-electron' }));
      build.onLoad({ filter: /.*/, namespace: 'mock-electron' }, () => ({
        contents: `module.exports = { app: { getPath: () => ${JSON.stringify(tmpRoot)} } };`,
        loader: 'js',
      }));
    },
  };

  try {
    const storage1 = await loadTsModuleWithPlugins('electron/services/storage.ts', [electronMockPlugin]);
    const sampleUi = {
      themeId: 'house-luna',
      frameStyle: 'chamfered',
      backdropId: 'sp-alf-cats',
      backdropOpacity: 0.42,
      backdropBlur: 0,
      kenBurnsEnabled: false,
      ambientMotesEnabled: true,
      particleStyle: 'snow',
      soundEnabled: true,
      soundPack: 'crystal-chime',
      soundVolume: 0.65,
      cardTiltEnabled: true,
      sandboxUnlockAll: false,
    };
    const sampleProfile = {
      xp: 640,
      lastCheckInDate: '2026-12-29',
      checkInStreak: 4,
      claimedCommissions: ['comm-first-mod'],
      equippedTitleId: 'title-archivist',
      stats: { launches: 3, installs: 5, liveSwaps: 12, modUpdates: 1 },
      dailyState: {
        dateKey: '2026-12-29',
        swaps: 2,
        launches: 1,
        visitedArchive: true,
        claimedQuestIds: ['daily-checkin'],
      },
      customGalleryArt: { m1: 'silverium-media://local/C:/custom/m1.png' },
      customGalleryMeta: { m1: { artistName: 'Test Artist', artistUrl: 'https://x.com/SilverPalace_EN' } },
    };

    storage1.saveConfig({
      lastModdedMode: 'xxmi-only',
      uiStyle: sampleUi,
      detectiveProfile: sampleProfile,
    });

    // Load a brand-new module instance to bypass in-memory configCache
    const storage2 = await loadTsModuleWithPlugins('electron/services/storage.ts', [electronMockPlugin]);
    const reloaded = storage2.loadConfig();

    assert.equal(reloaded.lastModdedMode, 'xxmi-only');
    assert.deepEqual(reloaded.uiStyle, sampleUi);
    assert.deepEqual(reloaded.detectiveProfile, sampleProfile);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('GitHub art submission template exists and ARTIST_SUBMISSION_URL links to it', () => {
  assert.ok(
    prog.ARTIST_SUBMISSION_URL.includes('template=submit-art.yml'),
    `Expected template=submit-art.yml in ${prog.ARTIST_SUBMISSION_URL}`
  );
  const templatePath = path.resolve(__dirname, '..', '.github', 'ISSUE_TEMPLATE', 'submit-art.yml');
  assert.equal(fs.existsSync(templatePath), true, `Missing issue template: ${templatePath}`);
  const yaml = fs.readFileSync(templatePath, 'utf-8');
  assert.ok(yaml.includes('art-submission'));
});

test('matchCharacterFromLivePieces resolves on-screen Alf and Feys meshes cleanly', () => {
  const alfWithMuninModMats = roster.matchCharacterFromLivePieces(
    'BP_PlayerChar_C_0',
    ['SK_AlfDefault_C_Body01'],
    ['MI_Munin_alf_cloth', 'MI_Munin_alf_cloth2', 'MI_Munin_alf_stocking']
  );
  assert.equal(alfWithMuninModMats?.id, 'alf');

  const feysInternal = roster.matchCharacterFromLivePieces(
    'BP_Char_C_1',
    ['SK_FaessyDefault_C_Body01', 'SK_FaessyDefault_C_Face01'],
    ['MI_FaessyDefault_C_Body01_A_2147364820']
  );
  assert.equal(feysInternal?.id, 'feys');

  const rosy = roster.matchCharacterFromLivePieces('BP_Char_C_2', ['SK_RosyDefault_C_Body01'], []);
  assert.equal(rosy?.id, 'red-rose');

  const guna = roster.matchCharacterFromLivePieces('BP_Char_C_3', ['SK_GunaDefault_C_Body01'], []);
  assert.equal(guna?.id, 'gucia');

  const unknown = roster.matchCharacterFromLivePieces('BP_Npc_Shopkeeper_C_0', ['SK_Barrel_01'], ['MI_Wood']);
  assert.equal(unknown, undefined);
});
