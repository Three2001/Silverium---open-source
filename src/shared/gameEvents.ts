export interface SilverPalaceHeroSlide {
  id: string;
  imageUrl: string;
  fallbackUrl: string;
  district: string;
  caption: string;
  artistName: string;
  artistHandle: string;
  sourcePlatform: 'Official' | 'X' | 'Pixiv' | 'Pinterest' | 'Community';
  sourceUrl: string;
}

export interface SilverPalaceMilestone {
  id: string;
  label: string;
  shortLabel: string;
  title: string;
  subtitle: string;
  targetIso: string;
  accentHex: string;
}

export interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  totalMs: number;
  reached: boolean;
}

const OFFICIAL_SPLASH_SOURCE = 'https://x.com/SilverPalace_EN';

export const HERO_SLIDES: SilverPalaceHeroSlide[] = [
  {
    id: 'sp-burned-cinders',
    imageUrl: './art/sp-burned-cinders.jpg',
    fallbackUrl: './art/official-keyart.jpg',
    district: 'VERSION 1.0 // BURNED TO CINDERS',
    caption: 'Burned to Cinders official ensemble key art',
    artistName: 'Elementa / Silver Studio',
    artistHandle: '@SilverPalace_EN',
    sourcePlatform: 'Official',
    sourceUrl: OFFICIAL_SPLASH_SOURCE,
  },
  {
    id: 'sp-night-skyline',
    imageUrl: './art/sp-night-skyline.jpg',
    fallbackUrl: './art/hero-clocktower.jpg',
    district: 'SILVERNIA // FLOATING SPIRE OVERLOOK',
    caption: 'Moonlit skyline above Silvernia rooftops',
    artistName: 'Elementa / Silver Studio',
    artistHandle: '@SilverPalace_EN',
    sourcePlatform: 'Official',
    sourceUrl: OFFICIAL_SPLASH_SOURCE,
  },
  {
    id: 'sp-palace-staircase',
    imageUrl: './art/sp-palace-staircase.jpg',
    fallbackUrl: './art/hero-clocktower.jpg',
    district: 'SILVER PALACE // GRAND STAIRCASE',
    caption: 'Male and Female Detectives inside the grand hall',
    artistName: 'Elementa / Silver Studio',
    artistHandle: '@SilverPalace_EN',
    sourcePlatform: 'Official',
    sourceUrl: OFFICIAL_SPLASH_SOURCE,
  },
  {
    id: 'sp-alf-tinsley',
    imageUrl: './art/sp-alf-tinsley.jpg',
    fallbackUrl: './art/hero-atelier.jpg',
    district: 'OUTSKIRTS // SUNLIT MEADOW',
    caption: 'Alf and Tinsley among golden flowers',
    artistName: 'Elementa / Silver Studio',
    artistHandle: '@SilverPalace_EN',
    sourcePlatform: 'Official',
    sourceUrl: OFFICIAL_SPLASH_SOURCE,
  },
  {
    id: 'sp-alf-cats',
    imageUrl: './art/sp-alf-cats.jpg',
    fallbackUrl: './art/hero-atelier.jpg',
    district: 'DETECTIVE BUREAU // RIBBON PARLOR',
    caption: 'Alf resting with the black cats of the parlor',
    artistName: 'Elementa / Silver Studio',
    artistHandle: '@SilverPalace_EN',
    sourcePlatform: 'Official',
    sourceUrl: OFFICIAL_SPLASH_SOURCE,
  },
  {
    id: 'sp-scholar-study',
    imageUrl: './art/sp-scholar-study.jpg',
    fallbackUrl: './art/hero-atelier.jpg',
    district: 'ROYAL ARCHIVE // ASTROLABE STUDY',
    caption: 'Golden study illuminated by brass astrolabes',
    artistName: 'Elementa / Silver Studio',
    artistHandle: '@SilverPalace_EN',
    sourcePlatform: 'Official',
    sourceUrl: OFFICIAL_SPLASH_SOURCE,
  },
  {
    id: 'sp-mirror-salon',
    imageUrl: './art/sp-mirror-salon.jpg',
    fallbackUrl: './art/mindscape-masquerade.jpg',
    district: 'HOUSE LUNA // GILDED MIRROR SALON',
    caption: 'Silver-blue aristocrat and mirror reflection',
    artistName: 'Elementa / Silver Studio',
    artistHandle: '@SilverPalace_EN',
    sourcePlatform: 'Official',
    sourceUrl: OFFICIAL_SPLASH_SOURCE,
  },
];

export const SILVER_PALACE_MILESTONES: SilverPalaceMilestone[] = [
  {
    id: 'ny-event-2026',
    label: 'New Year',
    shortLabel: 'NY EVENT',
    title: 'Silvernia New Year Event',
    subtitle: 'Version 1.0 seasonal event content & rewards',
    targetIso: '2026-12-31T08:00:00Z',
    accentHex: '#f2c15a',
  },
  {
    id: 'phase2-red-rose',
    label: 'Red Rose',
    shortLabel: 'PHASE 2',
    title: 'Phase 2 Banner: Red Rose',
    subtitle: 'The Bloodbath Mystery • 4★ Cordelia, Lorin, Gucia',
    targetIso: '2027-01-04T08:00:00Z',
    accentHex: '#e05263',
  },
  {
    id: 'patch-1-1',
    label: 'Patch 1.1',
    shortLabel: 'PATCH 1.1',
    title: 'Version 1.1 Major Update',
    subtitle: 'Next scheduled Silver Palace patch & content drop',
    targetIso: '2027-01-25T08:00:00Z',
    accentHex: '#6ec8f5',
  },
];

export function computeCountdown(targetIso: string, nowMs = Date.now()): CountdownParts {
  const targetMs = Date.parse(targetIso);
  if (!Number.isFinite(targetMs)) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, totalMs: 0, reached: true };
  }
  const diff = Math.max(0, targetMs - nowMs);
  if (diff === 0) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, totalMs: 0, reached: true };
  }
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return { days, hours, minutes, seconds, totalMs: diff, reached: false };
}

export function getNextUpcomingMilestone(nowMs = Date.now()): SilverPalaceMilestone {
  const upcoming = SILVER_PALACE_MILESTONES.find((m) => Date.parse(m.targetIso) > nowMs);
  return upcoming || SILVER_PALACE_MILESTONES[SILVER_PALACE_MILESTONES.length - 1];
}

export const DAILY_RESET_HOUR_UTC = 4;

export function getSilverPalaceDayKey(nowMs = Date.now()): string {
  const shiftedMs = nowMs - DAILY_RESET_HOUR_UTC * 3600_000;
  return new Date(shiftedMs).toISOString().slice(0, 10);
}

export function getPreviousSilverPalaceDayKey(nowMs = Date.now()): string {
  return getSilverPalaceDayKey(nowMs - 86_400_000);
}

export function computeDailyResetCountdown(nowMs = Date.now()): CountdownParts {
  const now = new Date(nowMs);
  const nextReset = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), DAILY_RESET_HOUR_UTC, 0, 0, 0)
  );
  if (nextReset.getTime() <= nowMs) {
    nextReset.setUTCDate(nextReset.getUTCDate() + 1);
  }
  return computeCountdown(nextReset.toISOString(), nowMs);
}
