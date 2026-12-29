import type {
  DetectiveDailyState,
  DetectiveProfileConfig,
  UiCustomizationConfig,
  UiParticleStyle,
  UiSoundPackId,
  UiThemeId,
} from './types';

export interface UiThemePreset {
  id: UiThemeId;
  name: string;
  faction: string;
  description: string;
  unlockRank: number;
  accent: string;
  accentBright: string;
  accentRgb: string;
  canvas: string;
  rail: string;
  surface: string;
  elevated: string;
}

export interface SoundPackDef {
  id: UiSoundPackId;
  name: string;
  description: string;
  unlockRank: number;
}

export interface ParticleOptionDef {
  id: UiParticleStyle;
  name: string;
  description: string;
  unlockRank: number;
  swatchHex: string;
}

export interface DetectiveTitleDef {
  id: string;
  label: string;
  unlockRank: number;
  accentHex: string;
}

export interface MindscapeTier {
  id: string;
  code: 'M1' | 'M2' | 'M3' | 'M4' | 'M5' | 'M6' | 'M7' | 'M8' | 'M9' | 'M10';
  title: string;
  subtitle: string;
  badge: string;
  quote: string;
  artUrl: string;
  filterStyle: string;
  objectPosition?: string;
  unlockRank: number;
  accentHex: string;
  characterTag: string;
  artistName: string;
  artistHandle: string;
  sourcePlatform: 'Official' | 'X' | 'Pixiv' | 'Pinterest' | 'Community';
  sourceUrl: string;
}

export interface DetectiveRankDef {
  rank: number;
  minXp: number;
  title: string;
  rewardLabel: string;
}

export interface DetectiveCommissionDef {
  id: string;
  title: string;
  description: string;
  xpReward: number;
  target: number;
  metric: 'mods' | 'active' | 'presets' | 'stacked' | 'launches' | 'swaps' | 'streak';
}

export interface DailyQuestDef {
  id: string;
  title: string;
  description: string;
  xpReward: number;
  target: number;
  metric: 'checkin' | 'dailySwaps' | 'dailyLaunches' | 'dailyArchive';
}

export interface BackdropOption {
  id: string;
  label: string;
  imageUrl: string;
  unlockRank: number;
  artistName: string;
}

export const ARTIST_SUBMISSION_URL =
  'https://github.com/Three2001/Silverium---open-source/discussions';

const OFFICIAL_SPLASH_SOURCE = 'https://x.com/SilverPalace_EN';

export const DEFAULT_UI_CUSTOMIZATION: UiCustomizationConfig = {
  themeId: 'silvernia-noir',
  frameStyle: 'victorian',
  backdropId: 'sp-night-skyline',
  backdropOpacity: 0.3,
  backdropBlur: 12,
  kenBurnsEnabled: true,
  ambientMotesEnabled: true,
  particleStyle: 'motes',
  soundEnabled: true,
  soundPack: 'victorian-brass',
  soundVolume: 0.45,
  cardTiltEnabled: true,
  sandboxUnlockAll: false,
};

export const DEFAULT_DETECTIVE_PROFILE: DetectiveProfileConfig = {
  xp: 0,
  checkInStreak: 0,
  claimedCommissions: [],
  equippedTitleId: 'title-apprentice',
  stats: {
    launches: 0,
    installs: 0,
    liveSwaps: 0,
    modUpdates: 0,
  },
  customGalleryArt: {},
  customGalleryMeta: {},
};

export const UI_THEME_PRESETS: UiThemePreset[] = [
  {
    id: 'silvernia-noir',
    name: 'Silvernia Noir',
    faction: 'Detective Bureau',
    description: 'Obsidian slate brushed with burnished Victorian brass.',
    unlockRank: 1,
    accent: '#D4AF6A',
    accentBright: '#E8C887',
    accentRgb: '212, 175, 106',
    canvas: '#0D0E12',
    rail: '#101218',
    surface: '#161820',
    elevated: '#1D202A',
  },
  {
    id: 'house-flora',
    name: 'Crimson Flora',
    faction: 'House Flora',
    description: 'Deep burgundy shadows and gilded Ignis rose highlights.',
    unlockRank: 2,
    accent: '#E05263',
    accentBright: '#F27D8B',
    accentRgb: '224, 82, 99',
    canvas: '#0F0B0E',
    rail: '#140E13',
    surface: '#1C141A',
    elevated: '#251B22',
  },
  {
    id: 'house-luna',
    name: 'Luna Silver',
    faction: 'House Luna',
    description: 'Moonlit slate blue paired with crystalline Alba silver.',
    unlockRank: 3,
    accent: '#7EC8F7',
    accentBright: '#B0E0FC',
    accentRgb: '126, 200, 247',
    canvas: '#0B0E14',
    rail: '#0E121A',
    surface: '#141A24',
    elevated: '#1B2331',
  },
  {
    id: 'miss-emerald',
    name: 'Gaslamp Verdigris',
    faction: 'MISS Institute',
    description: 'Antique teal alchemy accents over deep midnight charcoal.',
    unlockRank: 4,
    accent: '#5CC4A8',
    accentBright: '#88DFC6',
    accentRgb: '92, 196, 168',
    canvas: '#0B1011',
    rail: '#0E1517',
    surface: '#141D20',
    elevated: '#1B262B',
  },
  {
    id: 'sovereign-amethyst',
    name: 'Sovereign Velvet',
    faction: 'Royalty & Aristocracy',
    description: 'Royal Gravitas violet fused with warm imperial gold edges.',
    unlockRank: 5,
    accent: '#B38CF5',
    accentBright: '#CFB3FA',
    accentRgb: '179, 140, 245',
    canvas: '#0D0B14',
    rail: '#110E1A',
    surface: '#181424',
    elevated: '#211C31',
  },
  {
    id: 'ashen-cinders',
    name: 'Ashen Cinders',
    faction: 'Burned to Cinders',
    description: 'Warm ember copper over smoked espresso velvet.',
    unlockRank: 6,
    accent: '#F28C52',
    accentBright: '#FFB380',
    accentRgb: '242, 140, 82',
    canvas: '#110C0B',
    rail: '#160F0E',
    surface: '#1D1513',
    elevated: '#271C19',
  },
];

export const SOUND_PACKS: SoundPackDef[] = [
  {
    id: 'victorian-brass',
    name: 'Victorian Brass',
    description: 'Warm clockwork ticks, brass chimes, and velvet snaps.',
    unlockRank: 1,
  },
  {
    id: 'crystal-chime',
    name: 'Crystal Chime',
    description: 'Bright Alba glass bells with delicate harmonic shimmer.',
    unlockRank: 2,
  },
  {
    id: 'soft-tactile',
    name: 'Soft Tactile',
    description: 'Muted mechanical keycaps for quiet late-night sessions.',
    unlockRank: 4,
  },
  {
    id: 'silent',
    name: 'Silent',
    description: 'Disables interface clicks and celebration chimes.',
    unlockRank: 1,
  },
];

export const PARTICLE_OPTIONS: ParticleOptionDef[] = [
  {
    id: 'motes',
    name: 'Gaslamp Motes',
    description: 'Warm rising sparks matched to your active theme accent.',
    unlockRank: 1,
    swatchHex: '#E8C887',
  },
  {
    id: 'petals',
    name: 'Rose Petals',
    description: 'Drifting crimson petals inspired by House Flora.',
    unlockRank: 3,
    swatchHex: '#E05263',
  },
  {
    id: 'snow',
    name: 'Alba Snow',
    description: 'Soft moonlit snowflakes across Silvernia rooftops.',
    unlockRank: 5,
    swatchHex: '#B0E0FC',
  },
  {
    id: 'none',
    name: 'None',
    description: 'Crisp still backdrop with zero floating particles.',
    unlockRank: 1,
    swatchHex: '#656E82',
  },
];

export const DETECTIVE_TITLES: DetectiveTitleDef[] = [
  { id: 'title-apprentice', label: 'Apprentice', unlockRank: 1, accentHex: '#9BA3B5' },
  { id: 'title-gaslamp', label: 'Gaslamp Scout', unlockRank: 2, accentHex: '#E05263' },
  { id: 'title-archivist', label: 'Clockwork Archivist', unlockRank: 3, accentHex: '#7EC8F7' },
  { id: 'title-curator', label: 'Wardrobe Curator', unlockRank: 4, accentHex: '#5CC4A8' },
  { id: 'title-flora', label: 'House Flora Envoy', unlockRank: 5, accentHex: '#B38CF5' },
  { id: 'title-cinder', label: 'Cinder Witness', unlockRank: 6, accentHex: '#F28C52' },
  { id: 'title-alba', label: 'Alba Luminary', unlockRank: 7, accentHex: '#B0E0FC' },
  { id: 'title-virtuoso', label: 'Silvernia Virtuoso', unlockRank: 8, accentHex: '#E8C887' },
  { id: 'title-masks', label: 'Master of Masks', unlockRank: 9, accentHex: '#CFB3FA' },
  { id: 'title-sovereign', label: 'Grand Sovereign', unlockRank: 10, accentHex: '#F2C15A' },
];

export const BACKDROP_OPTIONS: BackdropOption[] = [
  { id: 'sp-night-skyline', label: 'Night Skyline', imageUrl: './art/sp-night-skyline.jpg', unlockRank: 1, artistName: 'Elementa / Silver Studio' },
  { id: 'sp-burned-cinders', label: 'Burned Cinders', imageUrl: './art/sp-burned-cinders.jpg', unlockRank: 1, artistName: 'Elementa / Silver Studio' },
  { id: 'sp-palace-staircase', label: 'Grand Staircase', imageUrl: './art/sp-palace-staircase.jpg', unlockRank: 1, artistName: 'Elementa / Silver Studio' },
  { id: 'sp-alf-tinsley', label: 'Meadow Duo', imageUrl: './art/sp-alf-tinsley.jpg', unlockRank: 2, artistName: 'Elementa / Silver Studio' },
  { id: 'sp-alf-cats', label: 'Ribbon Parlor', imageUrl: './art/sp-alf-cats.jpg', unlockRank: 3, artistName: 'Elementa / Silver Studio' },
  { id: 'sp-scholar-study', label: 'Astrolabe Study', imageUrl: './art/sp-scholar-study.jpg', unlockRank: 4, artistName: 'Elementa / Silver Studio' },
  { id: 'sp-mirror-salon', label: 'Mirror Salon', imageUrl: './art/sp-mirror-salon.jpg', unlockRank: 5, artistName: 'Elementa / Silver Studio' },
  { id: 'clocktower', label: 'Clocktower', imageUrl: './art/hero-clocktower.jpg', unlockRank: 1, artistName: 'Silverium Atelier' },
  { id: 'atelier', label: 'Detective Study', imageUrl: './art/hero-atelier.jpg', unlockRank: 2, artistName: 'Silverium Atelier' },
  { id: 'm-masquerade', label: 'Masquerade', imageUrl: './art/mindscape-masquerade.jpg', unlockRank: 6, artistName: 'Silverium Atelier' },
  { id: 'm-sovereign', label: 'Sovereign Salon', imageUrl: './art/mindscape-sovereign.jpg', unlockRank: 8, artistName: 'Silverium Atelier' },
];

export const MINDSCAPE_TIERS: MindscapeTier[] = [
  {
    id: 'm1',
    code: 'M1',
    title: 'Silvernia Night Skyline',
    subtitle: 'Case File I • Floating Spire Overlook',
    badge: 'Cinema I',
    quote: 'Above the mist of Silvernia, every lit spire hides an unanswered letter.',
    artUrl: './art/sp-night-skyline.jpg',
    filterStyle: 'contrast(1.04) saturate(1.06)',
    unlockRank: 1,
    accentHex: '#7EC8F7',
    characterTag: 'Detectives',
    artistName: 'Elementa / Silver Studio',
    artistHandle: '@SilverPalace_EN',
    sourcePlatform: 'Official',
    sourceUrl: OFFICIAL_SPLASH_SOURCE,
  },
  {
    id: 'm2',
    code: 'M2',
    title: 'Grand Palace Staircase',
    subtitle: 'Case File II • Royal Arrival',
    badge: 'Cinema II',
    quote: 'Step into the grand hall as factions watch every move from the balcony.',
    artUrl: './art/sp-palace-staircase.jpg',
    filterStyle: 'contrast(1.05) saturate(1.08)',
    unlockRank: 2,
    accentHex: '#D4AF6A',
    characterTag: 'Ensemble',
    artistName: 'Elementa / Silver Studio',
    artistHandle: '@SilverPalace_EN',
    sourcePlatform: 'Official',
    sourceUrl: OFFICIAL_SPLASH_SOURCE,
  },
  {
    id: 'm3',
    code: 'M3',
    title: 'Sunlit Flower Field',
    subtitle: 'Case File III • Alf & Tinsley',
    badge: 'Cinema III',
    quote: 'Even in a city of steel and secrets, a warm afternoon lingers.',
    artUrl: './art/sp-alf-tinsley.jpg',
    filterStyle: 'contrast(1.04) saturate(1.1)',
    unlockRank: 3,
    accentHex: '#F2C15A',
    characterTag: 'Alf & Tinsley',
    artistName: 'Elementa / Silver Studio',
    artistHandle: '@SilverPalace_EN',
    sourcePlatform: 'Official',
    sourceUrl: OFFICIAL_SPLASH_SOURCE,
  },
  {
    id: 'm4',
    code: 'M4',
    title: 'Burned to Cinders',
    subtitle: 'Case File IV • Version 1.0 Ensemble',
    badge: 'Cinema IV',
    quote: 'When the curtain rises on Silvernia, every faction plays its hand.',
    artUrl: './art/sp-burned-cinders.jpg',
    filterStyle: 'contrast(1.06) saturate(1.12)',
    unlockRank: 4,
    accentHex: '#F28C52',
    characterTag: 'Cinderella',
    artistName: 'Elementa / Silver Studio',
    artistHandle: '@SilverPalace_EN',
    sourcePlatform: 'Official',
    sourceUrl: OFFICIAL_SPLASH_SOURCE,
  },
  {
    id: 'm5',
    code: 'M5',
    title: 'Ribbon Parlor Cats',
    subtitle: 'Case File V • Alf Off-Duty',
    badge: 'Cinema V',
    quote: 'Quiet ribbons, sleepy cats, and a brief pause between investigations.',
    artUrl: './art/sp-alf-cats.jpg',
    filterStyle: 'contrast(1.04) saturate(1.08)',
    unlockRank: 5,
    accentHex: '#F27D8B',
    characterTag: 'Alf',
    artistName: 'Elementa / Silver Studio',
    artistHandle: '@SilverPalace_EN',
    sourcePlatform: 'Official',
    sourceUrl: OFFICIAL_SPLASH_SOURCE,
  },
  {
    id: 'm6',
    code: 'M6',
    title: 'Astrolabe Study',
    subtitle: 'Case File VI • Golden Archive',
    badge: 'Cinema VI',
    quote: 'Evidence rests beneath brass gears until the right mind turns the dial.',
    artUrl: './art/sp-scholar-study.jpg',
    filterStyle: 'contrast(1.06) saturate(1.1)',
    unlockRank: 6,
    accentHex: '#E8C887',
    characterTag: 'Detective',
    artistName: 'Elementa / Silver Studio',
    artistHandle: '@SilverPalace_EN',
    sourcePlatform: 'Official',
    sourceUrl: OFFICIAL_SPLASH_SOURCE,
  },
  {
    id: 'm7',
    code: 'M7',
    title: 'Gilded Mirror Salon',
    subtitle: 'Case File VII • House Luna Reflection',
    badge: 'Cinema VII',
    quote: 'Every mirror keeps a second version of the aristocrat standing before it.',
    artUrl: './art/sp-mirror-salon.jpg',
    filterStyle: 'contrast(1.06) saturate(1.1)',
    unlockRank: 7,
    accentHex: '#7EC8F7',
    characterTag: 'House Luna',
    artistName: 'Elementa / Silver Studio',
    artistHandle: '@SilverPalace_EN',
    sourcePlatform: 'Official',
    sourceUrl: OFFICIAL_SPLASH_SOURCE,
  },
  {
    id: 'm8',
    code: 'M8',
    title: 'Alf Official Dossier',
    subtitle: 'Case File VIII • Portrait Print',
    badge: 'Cinema VIII',
    quote: 'Briefcase packed, ribbons tied, ready for the next dispatch.',
    artUrl: './art/sp-alf-portrait.jpg',
    filterStyle: 'contrast(1.04) saturate(1.08)',
    objectPosition: 'center top',
    unlockRank: 8,
    accentHex: '#F27D8B',
    characterTag: 'Alf',
    artistName: 'Elementa / Silver Studio',
    artistHandle: '@SilverPalace_EN',
    sourcePlatform: 'Official',
    sourceUrl: OFFICIAL_SPLASH_SOURCE,
  },
  {
    id: 'm9',
    code: 'M9',
    title: 'Moonlit Masquerade',
    subtitle: 'Case File IX • Alba Silk Edition',
    badge: 'Cinema IX',
    quote: 'Behind silver filigree, every gaze carries a second motive.',
    artUrl: './art/mindscape-masquerade.jpg',
    filterStyle: 'contrast(1.06) saturate(1.12)',
    unlockRank: 9,
    accentHex: '#B38CF5',
    characterTag: 'Masquerade',
    artistName: 'Silverium Atelier',
    artistHandle: '@Silverium',
    sourcePlatform: 'Community',
    sourceUrl: ARTIST_SUBMISSION_URL,
  },
  {
    id: 'm10',
    code: 'M10',
    title: 'Sovereign Velvet Salon',
    subtitle: 'Case File X • Private Collector Print',
    badge: 'Cinema X',
    quote: 'Silverium glows brightest for those who master the entire board.',
    artUrl: './art/mindscape-sovereign.jpg',
    filterStyle: 'contrast(1.08) saturate(1.18)',
    unlockRank: 10,
    accentHex: '#F2C15A',
    characterTag: 'Sovereign',
    artistName: 'Silverium Atelier',
    artistHandle: '@Silverium',
    sourcePlatform: 'Community',
    sourceUrl: ARTIST_SUBMISSION_URL,
  },
];

export const DETECTIVE_RANKS: DetectiveRankDef[] = [
  { rank: 1, minXp: 0, title: 'Apprentice Investigator', rewardLabel: 'Silvernia Noir + Brass Audio + M1' },
  { rank: 2, minXp: 180, title: 'Gaslamp Scout', rewardLabel: 'Crimson Flora + Crystal Chime + M2' },
  { rank: 3, minXp: 420, title: 'Clockwork Archivist', rewardLabel: 'Luna Silver + Rose Petals + M3' },
  { rank: 4, minXp: 720, title: 'Wardrobe Curator', rewardLabel: 'Gaslamp Verdigris + Soft Tactile + M4' },
  { rank: 5, minXp: 1100, title: 'House Flora Envoy', rewardLabel: 'Sovereign Velvet + Alba Snow + Custom Color + M5' },
  { rank: 6, minXp: 1550, title: 'Cinder Witness', rewardLabel: 'Ashen Cinders Theme + M6' },
  { rank: 7, minXp: 2050, title: 'Alba Luminary', rewardLabel: 'Alba Luminary Title + M7' },
  { rank: 8, minXp: 2650, title: 'Silvernia Virtuoso', rewardLabel: 'Sovereign Backdrop + M8' },
  { rank: 9, minXp: 3350, title: 'Master of Masks', rewardLabel: 'Master of Masks Title + M9' },
  { rank: 10, minXp: 4200, title: 'Grand Sovereign', rewardLabel: 'Grand Sovereign Crown + M10 Masterpiece' },
];

export const DAILY_QUESTS: DailyQuestDef[] = [
  {
    id: 'daily-checkin',
    title: 'Bureau Sign-In',
    description: 'Claim your daily Silvernia check-in bonus.',
    xpReward: 80,
    target: 1,
    metric: 'checkin',
  },
  {
    id: 'daily-swap',
    title: 'Fresh Wardrobe',
    description: 'Toggle or swap 2 mods today.',
    xpReward: 90,
    target: 2,
    metric: 'dailySwaps',
  },
  {
    id: 'daily-launch',
    title: 'Enter Silvernia',
    description: 'Launch Silver Palace from Silverium today.',
    xpReward: 100,
    target: 1,
    metric: 'dailyLaunches',
  },
  {
    id: 'daily-archive',
    title: 'Archive Inspection',
    description: 'Open the Archive to review your collection today.',
    xpReward: 60,
    target: 1,
    metric: 'dailyArchive',
  },
];

export function normalizeDailyState(
  state: DetectiveDailyState | undefined,
  todayKey: string
): DetectiveDailyState {
  if (state && state.dateKey === todayKey) {
    return {
      dateKey: todayKey,
      swaps: Math.max(0, state.swaps || 0),
      launches: Math.max(0, state.launches || 0),
      visitedArchive: Boolean(state.visitedArchive),
      claimedQuestIds: Array.isArray(state.claimedQuestIds) ? state.claimedQuestIds : [],
    };
  }
  return {
    dateKey: todayKey,
    swaps: 0,
    launches: 0,
    visitedArchive: false,
    claimedQuestIds: [],
  };
}

export const DETECTIVE_COMMISSIONS: DetectiveCommissionDef[] = [
  {
    id: 'comm-first-mod',
    title: 'Stock the Wardrobe',
    description: 'Have at least 3 mods installed in your Silverium library.',
    xpReward: 150,
    target: 3,
    metric: 'mods',
  },
  {
    id: 'comm-curator',
    title: 'Grand Curator',
    description: 'Build a collection of 10 or more Silver Palace mods.',
    xpReward: 250,
    target: 10,
    metric: 'mods',
  },
  {
    id: 'comm-grand-wardrobe',
    title: 'Archive of Twenty',
    description: 'Collect 20 or more mods across your Silver Palace roster.',
    xpReward: 350,
    target: 20,
    metric: 'mods',
  },
  {
    id: 'comm-active-loadout',
    title: 'Dressed for Silvernia',
    description: 'Run 4 or more active mods simultaneously.',
    xpReward: 180,
    target: 4,
    metric: 'active',
  },
  {
    id: 'comm-preset',
    title: 'Tailored Loadout',
    description: 'Save at least 1 custom loadout preset.',
    xpReward: 160,
    target: 1,
    metric: 'presets',
  },
  {
    id: 'comm-stack',
    title: 'Layered Alchemy',
    description: 'Enable stacking on a mod or run stacked same-character mods.',
    xpReward: 180,
    target: 1,
    metric: 'stacked',
  },
  {
    id: 'comm-live-swaps',
    title: 'Quick-Change Artist',
    description: 'Complete 5 mod toggles or live outfit swaps.',
    xpReward: 220,
    target: 5,
    metric: 'swaps',
  },
  {
    id: 'comm-swaps-15',
    title: 'Stage Director',
    description: 'Complete 15 mod toggles or live outfit swaps.',
    xpReward: 280,
    target: 15,
    metric: 'swaps',
  },
  {
    id: 'comm-launches-3',
    title: 'Into Silvernia',
    description: 'Launch Silver Palace through Silverium 3 times.',
    xpReward: 180,
    target: 3,
    metric: 'launches',
  },
  {
    id: 'comm-streak-3',
    title: 'Dedicated Sleuth',
    description: 'Reach a 3-day daily check-in streak.',
    xpReward: 200,
    target: 3,
    metric: 'streak',
  },
];

export function computeEffectiveXp(
  profile: DetectiveProfileConfig,
  context: {
    totalMods: number;
    activeMods: number;
    presetsCount: number;
    stackedCount: number;
  }
): number {
  const baseXp = Math.max(0, profile.xp || 0);
  const libraryXp =
    Math.min(context.totalMods, 25) * 35 +
    Math.min(context.activeMods, 15) * 20 +
    Math.min(context.presetsCount, 10) * 60 +
    Math.min(context.stackedCount, 5) * 40;
  return baseXp + libraryXp;
}

export function resolveRankProgress(totalXp: number): {
  rank: number;
  title: string;
  currentXp: number;
  currentMinXp: number;
  nextRankXp: number | null;
  progressPct: number;
  isMax: boolean;
} {
  const xp = Math.max(0, Math.floor(totalXp));
  let current = DETECTIVE_RANKS[0];
  for (const r of DETECTIVE_RANKS) {
    if (xp >= r.minXp) {
      current = r;
    } else {
      break;
    }
  }
  const next = DETECTIVE_RANKS.find((r) => r.rank === current.rank + 1) || null;
  if (!next) {
    return {
      rank: current.rank,
      title: current.title,
      currentXp: xp,
      currentMinXp: current.minXp,
      nextRankXp: null,
      progressPct: 100,
      isMax: true,
    };
  }
  const span = Math.max(1, next.minXp - current.minXp);
  const progressPct = Math.max(0, Math.min(100, Math.round(((xp - current.minXp) / span) * 100)));
  return {
    rank: current.rank,
    title: current.title,
    currentXp: xp,
    currentMinXp: current.minXp,
    nextRankXp: next.minXp,
    progressPct,
    isMax: false,
  };
}

export function isUnlockedForRank(
  requiredRank: number,
  currentRank: number,
  sandboxUnlockAll?: boolean
): boolean {
  return Boolean(sandboxUnlockAll) || currentRank >= requiredRank;
}
