import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  AppLanguage,
  CharacterDef,
  DetectiveDailyState,
  DetectiveProfileConfig,
  DownloadProgressEvent,
  FullRepairReport,
  GameLiveStatus,
  GbModSummary,
  ModClash,
  ModdingMode,
  ModItem,
  ModPreset,
  NavTab,
  SilveriumConfig,
  UiCustomizationConfig,
} from '../../shared/types';
import { SILVERIUM_BRANDING } from '../../shared/branding';
import { SILVER_PALACE_ROSTER } from '../../shared/roster';
import {
  computeCountdown,
  computeDailyResetCountdown,
  getNextUpcomingMilestone,
  getPreviousSilverPalaceDayKey,
  getSilverPalaceDayKey,
  type CountdownParts,
} from '../../shared/gameEvents';
import {
  computeEffectiveXp,
  DAILY_QUESTS,
  DEFAULT_DETECTIVE_PROFILE,
  DEFAULT_UI_CUSTOMIZATION,
  DETECTIVE_COMMISSIONS,
  normalizeDailyState,
  resolveRankProgress,
  UI_THEME_PRESETS,
} from '../../shared/progression';
import {
  detectDefaultLanguage,
  isSupportedLanguage,
  localizeCharacter,
  TRANSLATIONS,
  type TranslationKeys,
} from '../../shared/i18n';
import { configureSoundEngine, playUiSound } from '../lib/soundEngine';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';
export type TransparencyTab = 'updates' | 'changelog' | 'transparency';

export interface ModDetailModalTarget {
  modId?: number;
  installedModId?: string;
  initialSummary?: GbModSummary;
}

export interface ToastMessage {
  id: string;
  message: string;
  tone: ToastTone;
}

export interface AppContextValue {
  lang: AppLanguage;
  setLang: (lang: AppLanguage) => Promise<void>;
  t: (key: TranslationKeys) => string;
  localizeChar: (char: CharacterDef | undefined) => { name: string; title: string };
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  selectedHeroId: string;
  setSelectedHeroId: (heroId: string) => void;
  wardrobeFilterCharId: string | null;
  setWardrobeFilterCharId: (charId: string | null) => void;
  openWardrobeForCharacter: (charId: string) => void;
  uiStyle: UiCustomizationConfig;
  updateUiStyle: (patch: Partial<UiCustomizationConfig>) => Promise<void>;
  detectiveProfile: DetectiveProfileConfig;
  dailyState: DetectiveDailyState;
  rankInfo: ReturnType<typeof resolveRankProgress>;
  claimableCommissionsCount: number;
  hasCheckedInToday: boolean;
  claimDailyCheckIn: () => Promise<void>;
  claimDailyQuest: (questId: string) => Promise<void>;
  claimCommission: (commissionId: string) => Promise<void>;
  awardDetectiveXp: (
    delta: number,
    statKey?: keyof DetectiveProfileConfig['stats']
  ) => Promise<void>;
  importCustomArtForSlot: (slotId: string) => Promise<string | null>;
  selectedMilestoneId: string;
  setSelectedMilestoneId: (id: string) => void;
  countdown: CountdownParts;
  dailyResetCountdown: CountdownParts;
  config: SilveriumConfig | null;
  updateConfig: (partial: Partial<SilveriumConfig>) => Promise<void>;
  characters: CharacterDef[];
  mods: ModItem[];
  presets: ModPreset[];
  clashes: ModClash[];
  gameStatus: GameLiveStatus;
  downloads: Record<number, DownloadProgressEvent>;
  refreshLibrary: () => Promise<void>;
  handleToggleMod: (modId: string, enabled?: boolean) => Promise<void>;
  handleSetModdingMode: (mode: ModdingMode) => Promise<void>;
  handleToggleVanillaShield: () => Promise<void>;
  handleDeployPakRuntime: () => Promise<void>;
  handleFullRepair: () => Promise<FullRepairReport | null>;
  handleTriggerReload: (mode?: 'postmessage' | 'sendinput') => Promise<void>;
  handleSmartReload: () => Promise<void>;
  handleSyncCloudDb: () => Promise<void>;
  openSupportModal: () => void;
  notify: (message: string, tone?: ToastTone) => void;
  // Shell modal & overlay state
  supportOpen: boolean;
  setSupportOpen: (open: boolean) => void;
  guidesOpen: boolean;
  setGuidesOpen: (open: boolean) => void;
  transparencyOpen: boolean;
  setTransparencyOpen: (open: boolean) => void;
  transparencyTab: TransparencyTab;
  setTransparencyTab: (tab: TransparencyTab) => void;
  openTransparencyModal: (tab?: TransparencyTab) => void;
  troubleshooterOpen: boolean;
  setTroubleshooterOpen: (open: boolean) => void;
  viewerMod: ModItem | null;
  setViewerMod: (mod: ModItem | null) => void;
  detailModalTarget: ModDetailModalTarget | null;
  openModDetailModal: (target: ModDetailModalTarget) => void;
  closeModDetailModal: () => void;
  checkingModUpdates: boolean;
  updatingModIds: Record<string, boolean>;
  updatingAllMods: boolean;
  handleCheckModUpdates: (force?: boolean) => Promise<void>;
  handleUpdateInstalledMod: (modId: string, fileId?: number) => Promise<void>;
  handleUpdateAllMods: () => Promise<void>;
  overlayPreviewOpen: boolean;
  setOverlayPreviewOpen: (open: boolean) => void;
  toasts: ToastMessage[];
  dismissToast: (id: string) => void;
  isLoading: boolean;
}

const DEFAULT_GAME_STATUS: GameLiveStatus = {
  running: false,
  processName: 'SilverPalaceClient-Win64-Shipping.exe',
  pathsDetected: {
    launcher: false,
    shippingExe: false,
    xxmiMods: false,
    ue5Paks: false,
    ue5Config: false,
  },
};

const CJK_FONT_FAMILIES: Record<AppLanguage, string> = {
  en: "'Inter', 'Plus Jakarta Sans', 'Segoe UI', system-ui, sans-serif",
  zh: "'Inter', 'PingFang SC', 'Microsoft YaHei UI', 'Noto Sans SC', system-ui, sans-serif",
  ja: "'Inter', 'Yu Gothic UI', 'Meiryo UI', 'Hiragino Sans', 'Noto Sans JP', sans-serif",
  ko: "'Inter', 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif",
  ru: "'Inter', 'Plus Jakarta Sans', 'Segoe UI', 'Noto Sans', system-ui, sans-serif",
};

const AppContext = createContext<AppContextValue | undefined>(undefined);

function hexToRgbTuple(hex: string): string | null {
  const m = hex.trim().match(/^#?([a-f0-9]{2})([a-f0-9]{2})([a-f0-9]{2})$/i);
  if (!m) return null;
  return `${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}`;
}

function getTodayUtcKey(nowMs = Date.now()): string {
  return getSilverPalaceDayKey(nowMs);
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [selectedHeroId, setSelectedHeroId] = useState<string>('cinderella');
  const [wardrobeFilterCharId, setWardrobeFilterCharId] = useState<string | null>(null);
  const [selectedMilestoneId, setSelectedMilestoneId] = useState<string>(
    () => getNextUpcomingMilestone().id
  );
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [config, setConfig] = useState<SilveriumConfig | null>(null);
  const [mods, setMods] = useState<ModItem[]>([]);
  const [presets, setPresets] = useState<ModPreset[]>([]);
  const [clashes, setClashes] = useState<ModClash[]>([]);
  const [gameStatus, setGameStatus] = useState<GameLiveStatus>(DEFAULT_GAME_STATUS);
  const [downloads, setDownloads] = useState<Record<number, DownloadProgressEvent>>({});
  const [supportOpen, setSupportOpen] = useState(false);
  const [guidesOpen, setGuidesOpen] = useState(false);
  const [transparencyOpen, setTransparencyOpen] = useState(false);
  const [transparencyTab, setTransparencyTab] = useState<TransparencyTab>('changelog');
  const [troubleshooterOpen, setTroubleshooterOpen] = useState(false);
  const [viewerMod, setViewerMod] = useState<ModItem | null>(null);
  const [detailModalTarget, setDetailModalTarget] = useState<ModDetailModalTarget | null>(null);
  const [checkingModUpdates, setCheckingModUpdates] = useState(false);
  const [updatingModIds, setUpdatingModIds] = useState<Record<string, boolean>>({});
  const [updatingAllMods, setUpdatingAllMods] = useState(false);
  const [overlayPreviewOpen, setOverlayPreviewOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const toastCounter = useRef(0);
  const modsRef = useRef<ModItem[]>([]);
  modsRef.current = mods;
  const configRef = useRef<SilveriumConfig | null>(null);
  configRef.current = config;

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const uiStyle: UiCustomizationConfig = useMemo(
    () => ({
      ...DEFAULT_UI_CUSTOMIZATION,
      ...(config?.uiStyle || {}),
    }),
    [config?.uiStyle]
  );

  const detectiveProfile: DetectiveProfileConfig = useMemo(
    () => ({
      ...DEFAULT_DETECTIVE_PROFILE,
      ...(config?.detectiveProfile || {}),
      stats: {
        ...DEFAULT_DETECTIVE_PROFILE.stats,
        ...(config?.detectiveProfile?.stats || {}),
      },
      customGalleryArt: {
        ...(config?.detectiveProfile?.customGalleryArt || {}),
      },
    }),
    [config?.detectiveProfile]
  );

  useEffect(() => {
    const root = document.documentElement;
    const preset =
      UI_THEME_PRESETS.find((p) => p.id === uiStyle.themeId) || UI_THEME_PRESETS[0];
    const accent = uiStyle.customAccentHex || preset.accent;
    const rgb = (uiStyle.customAccentHex ? hexToRgbTuple(accent) : null) || preset.accentRgb;
    root.style.setProperty('--brass-accent', accent);
    root.style.setProperty('--accent-bright', uiStyle.customAccentHex ? accent : preset.accentBright);
    root.style.setProperty('--accent-rgb', rgb);
    root.style.setProperty('--bg-canvas', preset.canvas);
    root.style.setProperty('--bg-rail', preset.rail);
    root.style.setProperty('--bg-surface', preset.surface);
    root.style.setProperty('--bg-elevated', preset.elevated);
    root.setAttribute('data-frame-style', uiStyle.frameStyle || 'victorian');
    root.setAttribute('data-card-tilt', uiStyle.cardTiltEnabled === false ? 'false' : 'true');
    configureSoundEngine({
      enabled: uiStyle.soundEnabled !== false,
      pack: uiStyle.soundPack || 'victorian-brass',
      volume: typeof uiStyle.soundVolume === 'number' ? uiStyle.soundVolume : 0.45,
    });
  }, [uiStyle]);

  const effectiveXp = useMemo(() => {
    const activeMods = mods.filter((m) => m.enabled && !m.suspendedByMode).length;
    const stackedCount = mods.filter((m) => Boolean(m.allowStack)).length;
    return computeEffectiveXp(detectiveProfile, {
      totalMods: mods.length,
      activeMods,
      presetsCount: presets.length,
      stackedCount,
    });
  }, [detectiveProfile, mods, presets.length]);

  const rankInfo = useMemo(() => resolveRankProgress(effectiveXp), [effectiveXp]);
  const prevRankRef = useRef<number | null>(null);

  const todayDayKey = getTodayUtcKey(nowMs);
  const dailyState = useMemo(
    () => normalizeDailyState(detectiveProfile.dailyState, todayDayKey),
    [detectiveProfile.dailyState, todayDayKey]
  );
  const hasCheckedInToday = detectiveProfile.lastCheckInDate === todayDayKey;

  const claimableCommissionsCount = useMemo(() => {
    const activeMods = mods.filter((m) => m.enabled && !m.suspendedByMode).length;
    const stackedCount = mods.filter((m) => Boolean(m.allowStack)).length;
    const claimed = new Set(detectiveProfile.claimedCommissions || []);
    const milestoneReady = DETECTIVE_COMMISSIONS.filter((c) => {
      if (claimed.has(c.id)) return false;
      const val =
        c.metric === 'mods'
          ? mods.length
          : c.metric === 'active'
            ? activeMods
            : c.metric === 'presets'
              ? presets.length
              : c.metric === 'stacked'
                ? stackedCount
                : c.metric === 'launches'
                  ? detectiveProfile.stats.launches
                  : c.metric === 'swaps'
                    ? detectiveProfile.stats.liveSwaps
                    : detectiveProfile.checkInStreak;
      return val >= c.target;
    }).length;

    const claimedDaily = new Set(dailyState.claimedQuestIds);
    const dailyReady = DAILY_QUESTS.filter((q) => {
      if (claimedDaily.has(q.id)) return false;
      const val =
        q.metric === 'checkin'
          ? hasCheckedInToday ? 1 : 0
          : q.metric === 'dailySwaps'
            ? dailyState.swaps
            : q.metric === 'dailyLaunches'
              ? dailyState.launches
              : dailyState.visitedArchive ? 1 : 0;
      return val >= q.target;
    }).length;

    return milestoneReady + dailyReady;
  }, [dailyState, detectiveProfile, hasCheckedInToday, mods, presets.length]);

  const countdown = useMemo(() => {
    const milestone = getNextUpcomingMilestone(nowMs);
    const chosenIso =
      selectedMilestoneId === 'ny-event-2026'
        ? '2026-12-31T08:00:00Z'
        : selectedMilestoneId === 'phase2-red-rose'
          ? '2027-01-04T08:00:00Z'
          : selectedMilestoneId === 'patch-1-1'
            ? '2027-01-25T08:00:00Z'
            : milestone.targetIso;
    return computeCountdown(chosenIso, nowMs);
  }, [nowMs, selectedMilestoneId]);

  const dailyResetCountdown = useMemo(() => computeDailyResetCountdown(nowMs), [nowMs]);

  const lang: AppLanguage = useMemo(() => {
    if (isSupportedLanguage(config?.language)) {
      return config.language;
    }
    try {
      const cached = localStorage.getItem('silverium.lang');
      if (isSupportedLanguage(cached)) return cached;
    } catch {
      // ignore
    }
    return detectDefaultLanguage();
  }, [config?.language]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.body.style.fontFamily = CJK_FONT_FAMILIES[lang];
    try {
      localStorage.setItem('silverium.lang', lang);
    } catch {
      // ignore
    }
  }, [lang]);

  const t = useCallback(
    (key: TranslationKeys): string => {
      return TRANSLATIONS[lang]?.[key] ?? TRANSLATIONS.en[key] ?? key;
    },
    [lang]
  );

  const localizeChar = useCallback(
    (char: CharacterDef | undefined) => localizeCharacter(char, lang),
    [lang]
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback((message: string, tone: ToastTone = 'info') => {
    const id = `toast-${Date.now()}-${++toastCounter.current}`;
    setToasts((prev) => [...prev.slice(-4), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4200);
  }, []);

  const applySnapshot = useCallback(
    (snap: { mods: ModItem[]; presets: ModPreset[]; clashes: ModClash[] } | null | undefined) => {
      if (!snap) return;
      setMods(Array.isArray(snap.mods) ? snap.mods : []);
      setPresets(Array.isArray(snap.presets) ? snap.presets : []);
      setClashes(Array.isArray(snap.clashes) ? snap.clashes : []);
    },
    []
  );

  const refreshLibrary = useCallback(async () => {
    try {
      if (!window.silverium?.getLibrary) return;
      const snap = await window.silverium.getLibrary();
      applySnapshot(snap);
    } catch (err) {
      notify(
        `Failed to load mod library: ${err instanceof Error ? err.message : String(err)}`,
        'error'
      );
    }
  }, [applySnapshot, notify]);

  const updateConfig = useCallback(
    async (partial: Partial<SilveriumConfig>) => {
      try {
        if (!window.silverium?.saveConfig) return;
        const updated = await window.silverium.saveConfig(partial);
        setConfig(updated);
      } catch (err) {
        notify(
          `Failed to save settings: ${err instanceof Error ? err.message : String(err)}`,
          'error'
        );
      }
    },
    [notify]
  );

  const setLang = useCallback(
    async (nextLang: AppLanguage) => {
      try {
        localStorage.setItem('silverium.lang', nextLang);
      } catch {
        // ignore
      }
      setConfig((prev) => (prev ? { ...prev, language: nextLang } : prev));
      await updateConfig({ language: nextLang });
    },
    [updateConfig]
  );

  const setActiveTabWithSound = useCallback((tab: NavTab) => {
    setActiveTab((prev) => {
      if (prev !== tab) playUiSound('tab');
      return tab;
    });
  }, []);

  const openWardrobeForCharacter = useCallback((charId: string) => {
    playUiSound('tab');
    setSelectedHeroId(charId);
    setWardrobeFilterCharId(charId);
    setActiveTab('library');
  }, []);

  const updateUiStyle = useCallback(
    async (patch: Partial<UiCustomizationConfig>) => {
      const nextStyle: UiCustomizationConfig = {
        ...DEFAULT_UI_CUSTOMIZATION,
        ...(configRef.current?.uiStyle || {}),
        ...patch,
      };
      setConfig((prev) => (prev ? { ...prev, uiStyle: nextStyle } : prev));
      await updateConfig({ uiStyle: nextStyle });
    },
    [updateConfig]
  );

  const awardDetectiveXp = useCallback(
    async (delta: number, statKey?: keyof DetectiveProfileConfig['stats']) => {
      const prevCfg = configRef.current;
      if (!prevCfg || !window.silverium?.saveConfig) return;
      const cur: DetectiveProfileConfig = {
        ...DEFAULT_DETECTIVE_PROFILE,
        ...(prevCfg.detectiveProfile || {}),
        stats: {
          ...DEFAULT_DETECTIVE_PROFILE.stats,
          ...(prevCfg.detectiveProfile?.stats || {}),
        },
        customGalleryArt: {
          ...(prevCfg.detectiveProfile?.customGalleryArt || {}),
        },
      };
      const nextStats = { ...cur.stats };
      if (statKey) nextStats[statKey] = (nextStats[statKey] || 0) + 1;
      const todayKey = getSilverPalaceDayKey(Date.now());
      const nextDaily = normalizeDailyState(cur.dailyState, todayKey);
      if (statKey === 'liveSwaps') nextDaily.swaps += 1;
      if (statKey === 'launches') nextDaily.launches += 1;
      const nextProfile: DetectiveProfileConfig = {
        ...cur,
        xp: cur.xp + delta,
        stats: nextStats,
        dailyState: nextDaily,
      };
      setConfig((p) => (p ? { ...p, detectiveProfile: nextProfile } : p));
      try {
        await window.silverium.saveConfig({ detectiveProfile: nextProfile });
      } catch {
        // non-fatal
      }
    },
    []
  );

  const claimDailyCheckIn = useCallback(async () => {
    const now = Date.now();
    const today = getSilverPalaceDayKey(now);
    const prevCfg = configRef.current;
    if (!prevCfg) return;
    const cur: DetectiveProfileConfig = {
      ...DEFAULT_DETECTIVE_PROFILE,
      ...(prevCfg.detectiveProfile || {}),
      stats: {
        ...DEFAULT_DETECTIVE_PROFILE.stats,
        ...(prevCfg.detectiveProfile?.stats || {}),
      },
      customGalleryArt: {
        ...(prevCfg.detectiveProfile?.customGalleryArt || {}),
      },
    };
    if (cur.lastCheckInDate === today) {
      notify(t('checkedInToday'), 'info');
      return;
    }
    const yesterday = getPreviousSilverPalaceDayKey(now);
    const nextStreak = cur.lastCheckInDate === yesterday ? cur.checkInStreak + 1 : 1;
    const rewardXp = 120 + Math.min(nextStreak - 1, 6) * 15;
    const nextProfile: DetectiveProfileConfig = {
      ...cur,
      xp: cur.xp + rewardXp,
      lastCheckInDate: today,
      checkInStreak: nextStreak,
      dailyState: normalizeDailyState(cur.dailyState, today),
    };
    setConfig((p) => (p ? { ...p, detectiveProfile: nextProfile } : p));
    await updateConfig({ detectiveProfile: nextProfile });
    playUiSound('claim');
    notify(`${t('dailyCheckIn')} +${rewardXp} XP (${nextStreak}d streak)`, 'success');
  }, [notify, t, updateConfig]);

  const claimDailyQuest = useCallback(
    async (questId: string) => {
      const quest = DAILY_QUESTS.find((q) => q.id === questId);
      const prevCfg = configRef.current;
      if (!quest || !prevCfg) return;
      const todayKey = getSilverPalaceDayKey(Date.now());
      const cur: DetectiveProfileConfig = {
        ...DEFAULT_DETECTIVE_PROFILE,
        ...(prevCfg.detectiveProfile || {}),
        stats: {
          ...DEFAULT_DETECTIVE_PROFILE.stats,
          ...(prevCfg.detectiveProfile?.stats || {}),
        },
        customGalleryArt: {
          ...(prevCfg.detectiveProfile?.customGalleryArt || {}),
        },
      };
      const nextDaily = normalizeDailyState(cur.dailyState, todayKey);
      if (nextDaily.claimedQuestIds.includes(questId)) return;
      nextDaily.claimedQuestIds = [...nextDaily.claimedQuestIds, questId];
      const nextProfile: DetectiveProfileConfig = {
        ...cur,
        xp: cur.xp + quest.xpReward,
        dailyState: nextDaily,
      };
      setConfig((p) => (p ? { ...p, detectiveProfile: nextProfile } : p));
      await updateConfig({ detectiveProfile: nextProfile });
      playUiSound('claim');
      notify(`${quest.title}: +${quest.xpReward} XP`, 'success');
    },
    [notify, updateConfig]
  );

  useEffect(() => {
    if (activeTab !== 'archive' || isLoading) return;
    const prevCfg = configRef.current;
    if (!prevCfg || !window.silverium?.saveConfig) return;
    const todayKey = getSilverPalaceDayKey(nowMs);
    const curDaily = normalizeDailyState(prevCfg.detectiveProfile?.dailyState, todayKey);
    if (curDaily.visitedArchive) return;
    const cur: DetectiveProfileConfig = {
      ...DEFAULT_DETECTIVE_PROFILE,
      ...(prevCfg.detectiveProfile || {}),
      stats: {
        ...DEFAULT_DETECTIVE_PROFILE.stats,
        ...(prevCfg.detectiveProfile?.stats || {}),
      },
      customGalleryArt: {
        ...(prevCfg.detectiveProfile?.customGalleryArt || {}),
      },
      dailyState: {
        ...curDaily,
        visitedArchive: true,
      },
    };
    setConfig((p) => (p ? { ...p, detectiveProfile: cur } : p));
    void window.silverium.saveConfig({ detectiveProfile: cur }).catch(() => undefined);
  }, [activeTab, isLoading, nowMs]);

  const claimCommission = useCallback(
    async (commissionId: string) => {
      const comm = DETECTIVE_COMMISSIONS.find((c) => c.id === commissionId);
      const prevCfg = configRef.current;
      if (!comm || !prevCfg) return;
      const cur: DetectiveProfileConfig = {
        ...DEFAULT_DETECTIVE_PROFILE,
        ...(prevCfg.detectiveProfile || {}),
        stats: {
          ...DEFAULT_DETECTIVE_PROFILE.stats,
          ...(prevCfg.detectiveProfile?.stats || {}),
        },
        customGalleryArt: {
          ...(prevCfg.detectiveProfile?.customGalleryArt || {}),
        },
      };
      if (cur.claimedCommissions.includes(commissionId)) return;
      const nextProfile: DetectiveProfileConfig = {
        ...cur,
        xp: cur.xp + comm.xpReward,
        claimedCommissions: [...cur.claimedCommissions, commissionId],
      };
      setConfig((p) => (p ? { ...p, detectiveProfile: nextProfile } : p));
      await updateConfig({ detectiveProfile: nextProfile });
      playUiSound('claim');
      notify(`${comm.title}: +${comm.xpReward} XP`, 'success');
    },
    [notify, updateConfig]
  );

  const importCustomArtForSlot = useCallback(
    async (slotId: string): Promise<string | null> => {
      if (!window.silverium?.importCustomArt) return null;
      const res = await window.silverium.importCustomArt(slotId);
      if (!res?.ok || !res.mediaUrl) {
        if (res?.error) notify(res.error, 'error');
        return null;
      }
      if (slotId === 'backdrop') {
        await updateUiStyle({ backdropId: 'custom', customBackdropUrl: res.mediaUrl });
        notify(t('setAsBackdrop'), 'success');
      } else {
        const prevCfg = configRef.current;
        const cur: DetectiveProfileConfig = {
          ...DEFAULT_DETECTIVE_PROFILE,
          ...(prevCfg?.detectiveProfile || {}),
          stats: {
            ...DEFAULT_DETECTIVE_PROFILE.stats,
            ...(prevCfg?.detectiveProfile?.stats || {}),
          },
          customGalleryArt: {
            ...(prevCfg?.detectiveProfile?.customGalleryArt || {}),
            [slotId]: res.mediaUrl,
          },
        };
        setConfig((p) => (p ? { ...p, detectiveProfile: cur } : p));
        await updateConfig({ detectiveProfile: cur });
        notify(t('uploadCustomArt'), 'success');
      }
      return res.mediaUrl;
    },
    [notify, t, updateConfig, updateUiStyle]
  );

  const handleToggleMod = useCallback(
    async (modId: string, enabled?: boolean) => {
      const target = mods.find((m) => m.id === modId);
      const nextState = typeof enabled === 'boolean' ? enabled : !(target?.enabled ?? false);
      try {
        if (!window.silverium?.toggleMod) return;
        const snap = await window.silverium.toggleMod(modId, nextState);
        applySnapshot(snap);
        playUiSound(nextState ? 'toggleOn' : 'toggleOff');
        void awardDetectiveXp(20, 'liveSwaps');
        if (target) {
          notify(
            `${nextState ? t('statusActive') : t('statusDisabled')}: ${target.name}`,
            nextState ? 'success' : 'info'
          );
        }
      } catch (err) {
        notify(
          `Toggle failed: ${err instanceof Error ? err.message : String(err)}`,
          'error'
        );
      }
    },
    [mods, applySnapshot, awardDetectiveXp, notify, t]
  );

  const handleSetModdingMode = useCallback(
    async (mode: ModdingMode) => {
      try {
        if (!window.silverium?.setModdingMode) return;
        const res = await window.silverium.setModdingMode(mode);
        if (res.config) setConfig(res.config);
        if (res.snapshot) applySnapshot(res.snapshot);

        const label =
          mode === 'safe'
            ? t('modeVanilla')
            : mode === 'xxmi-only'
              ? t('modeXxmi')
              : t('modeModded');
        if (res.warnings && res.warnings.length > 0) {
          notify(`${label} (${res.warnings[0]})`, 'warning');
        } else {
          notify(`${label} (${res.deployed})`, 'success');
        }
      } catch (err) {
        notify(
          `Mode switch failed: ${err instanceof Error ? err.message : String(err)}`,
          'error'
        );
      }
    },
    [applySnapshot, notify, t]
  );

  const handleToggleVanillaShield = useCallback(async () => {
    try {
      if (!window.silverium?.setModdingMode) return;
      const currentMode: ModdingMode = config?.moddingMode || gameStatus.moddingMode || 'hybrid';
      const activeNow = modsRef.current.filter((m) => m.enabled && !m.suspendedByMode).length;
      if (currentMode !== 'safe') {
        const res = await window.silverium.setModdingMode('safe');
        if (res.config) setConfig(res.config);
        if (res.snapshot) applySnapshot(res.snapshot);
        notify(`${t('modeVanilla')} (${activeNow} paused)`, 'info');
      } else {
        const restoreMode: ModdingMode = config?.lastModdedMode || 'hybrid';
        const res = await window.silverium.setModdingMode(restoreMode);
        if (res.config) setConfig(res.config);
        if (res.snapshot) applySnapshot(res.snapshot);
        notify(`${t('restoreMods')} (${res.deployed} active)`, 'success');
      }
    } catch (err) {
      notify(
        `Vanilla switch failed: ${err instanceof Error ? err.message : String(err)}`,
        'error'
      );
    }
  }, [applySnapshot, config?.lastModdedMode, config?.moddingMode, gameStatus.moddingMode, notify, t]);

  const handleDeployPakRuntime = useCallback(async () => {
    try {
      if (!window.silverium?.deployBundledPakRuntime) return;
      const res = await window.silverium.deployBundledPakRuntime();
      const freshStatus = await window.silverium.getGameStatus();
      if (freshStatus) setGameStatus(freshStatus);
      if (res.ok) {
        const parts: string[] = [];
        if (res.closedCount && res.closedCount > 0) {
          parts.push(`Closed Silver Palace (${res.closedCount})`);
        }
        if (res.switchedGamePath) {
          parts.push(`Updated game path to ${res.switchedGamePath}`);
        }
        parts.push(
          `Verified ${res.deployedFiles.length} runtime file${
            res.deployedFiles.length === 1 ? '' : 's'
          } in Binaries\\Win64`
        );
        if (res.defenderExcluded) {
          parts.push('added Windows Security exclusion');
        }
        if (res.smartAppControlBlocked) {
          parts.push(
            'WARNING: Windows Smart App Control is enforced and blocks unsigned .dll/.asi loaders'
          );
          notify(`${parts.join(' • ')}.`, 'warning');
        } else {
          notify(`${parts.join(' • ')}.`, 'success');
        }
      } else {
        notify(res.error || 'Could not deploy Pak Runtime.', 'warning');
      }
    } catch (err) {
      notify(
        `Runtime deploy failed: ${err instanceof Error ? err.message : String(err)}`,
        'error'
      );
    }
  }, [notify]);

  const handleFullRepair = useCallback(async (): Promise<FullRepairReport | null> => {
    try {
      if (!window.silverium?.fullRepairSilverium) return null;
      notify(t('fullRepairRunning'), 'info');
      const report = await window.silverium.fullRepairSilverium();
      const updatedCfg = await window.silverium.getConfig().catch(() => null);
      if (updatedCfg) setConfig(updatedCfg);
      await refreshLibrary();
      const freshStatus = await window.silverium.getGameStatus().catch(() => null);
      if (freshStatus) setGameStatus(freshStatus);
      if (report.ok) {
        if (report.warnings.length > 0) {
          notify(`${t('fullRepairSuccess')} (${report.warnings[0]})`, 'warning');
        } else {
          notify(t('fullRepairSuccess'), 'success');
        }
      } else {
        notify(report.error || 'Full repair failed.', 'error');
      }
      return report;
    } catch (err) {
      notify(
        `Full repair failed: ${err instanceof Error ? err.message : String(err)}`,
        'error'
      );
      return null;
    }
  }, [notify, refreshLibrary, t]);

  const handleTriggerReload = useCallback(
    async (mode?: 'postmessage' | 'sendinput') => {
      try {
        if (!window.silverium?.triggerF10Reload) return;
        const res = await window.silverium.triggerF10Reload(mode ?? config?.reloadKeyMode);
        if (res && !res.ok) {
          notify(res.error || 'Game process not active for F10 reload.', 'warning');
        } else {
          setGameStatus((prev) => ({ ...prev, lastReloadAt: Date.now() }));
          notify('Sent F10 live hot-reload pulse to Silver Palace.', 'success');
        }
      } catch (err) {
        notify(
          `F10 reload failed: ${err instanceof Error ? err.message : String(err)}`,
          'error'
        );
      }
    },
    [config?.reloadKeyMode, notify]
  );

  const handleSmartReload = useCallback(async () => {
    try {
      if (!window.silverium?.triggerLiveRefresh) {
        await handleTriggerReload();
        return;
      }
      const res = await window.silverium.triggerLiveRefresh();
      if (!res?.ok) {
        notify(res?.error || 'Game process not active for live sync.', 'warning');
      } else {
        setGameStatus((prev) => ({ ...prev, lastReloadAt: Date.now() }));
        if (res.method === 'pak+f10') {
          notify('Synced live packages and pulsed F10 reload.', 'success');
        } else if (res.method === 'studio-pipe') {
          notify('Live .PAK packages synced in Silver Palace.', 'success');
        } else {
          notify('Sent F10 live hot-reload pulse to Silver Palace.', 'success');
        }
      }
    } catch (err) {
      notify(
        `Live sync failed: ${err instanceof Error ? err.message : String(err)}`,
        'error'
      );
    }
  }, [handleTriggerReload, notify]);

  const handleSyncCloudDb = useCallback(async () => {
    try {
      if (!window.silverium?.syncCloudDb) return;
      notify('Syncing Silver Palace Cloud DB...', 'info');
      const res = await window.silverium.syncCloudDb();
      if (res.config) {
        setConfig(res.config);
      } else {
        const updatedCfg = await window.silverium.getConfig();
        setConfig(updatedCfg);
      }
      await refreshLibrary();
      notify(res.message || 'Cloud DB synchronized.', res.ok ? 'success' : 'warning');
    } catch (err) {
      notify(
        `Cloud DB sync failed: ${err instanceof Error ? err.message : String(err)}`,
        'error'
      );
    }
  }, [notify, refreshLibrary]);

  const openSupportModal = useCallback(() => {
    setSupportOpen(true);
  }, []);

  const openTransparencyModal = useCallback((tab: TransparencyTab = 'changelog') => {
    setTransparencyTab(tab);
    setTransparencyOpen(true);
  }, []);

  const openModDetailModal = useCallback((target: ModDetailModalTarget) => {
    setDetailModalTarget(target);
  }, []);

  const closeModDetailModal = useCallback(() => {
    setDetailModalTarget(null);
  }, []);

  const handleCheckModUpdates = useCallback(
    async (force = false) => {
      if (!window.silverium?.checkModUpdates) return;
      setCheckingModUpdates(true);
      try {
        const res = await window.silverium.checkModUpdates({ force });
        if (res?.snapshot) applySnapshot(res.snapshot);
        if (force) {
          if (res.updatesFound > 0) {
            notify(
              `${res.updatesFound} mod update${res.updatesFound === 1 ? '' : 's'} available.`,
              'info'
            );
          } else {
            notify(t('upToDate'), 'success');
          }
        } else if (res.updatesFound > 0) {
          notify(
            `${res.updatesFound} mod update${res.updatesFound === 1 ? '' : 's'} available.`,
            'info'
          );
        }
      } catch (err) {
        if (force) {
          notify(
            err instanceof Error ? err.message : 'Failed to check mod updates.',
            'warning'
          );
        }
      } finally {
        setCheckingModUpdates(false);
      }
    },
    [applySnapshot, notify, t]
  );

  const handleUpdateInstalledMod = useCallback(
    async (modId: string, fileId?: number) => {
      if (!window.silverium?.updateModFromGb) return;
      setUpdatingModIds((prev) => ({ ...prev, [modId]: true }));
      try {
        const snap = await window.silverium.updateModFromGb({ modId, fileId });
        applySnapshot(snap);
        const updatedMod = snap?.mods?.find((m) => m.id === modId);
        notify(`Updated "${updatedMod?.name || 'mod'}".`, 'success');
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Failed to update mod.',
          'error'
        );
      } finally {
        setUpdatingModIds((prev) => {
          const next = { ...prev };
          delete next[modId];
          return next;
        });
      }
    },
    [applySnapshot, notify]
  );

  const handleUpdateAllMods = useCallback(async () => {
    if (!window.silverium?.updateAllModsFromGb || updatingAllMods) return;
    const targets = modsRef.current.filter((m) => Boolean(m.updateAvailable && m.gbModId));
    if (targets.length === 0) return;

    setUpdatingAllMods(true);
    setUpdatingModIds((prev) => {
      const next = { ...prev };
      for (const m of targets) next[m.id] = true;
      return next;
    });

    try {
      const res = await window.silverium.updateAllModsFromGb();
      if (res?.snapshot) applySnapshot(res.snapshot);
      if (res.failed.length === 0) {
        notify(
          `Updated ${res.updated} mod${res.updated === 1 ? '' : 's'}.`,
          'success'
        );
      } else {
        notify(
          `Updated ${res.updated} mod${res.updated === 1 ? '' : 's'}, ${res.failed.length} failed (${res.failed[0].name}).`,
          'warning'
        );
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Failed to update mods.',
        'error'
      );
    } finally {
      setUpdatingAllMods(false);
      setUpdatingModIds((prev) => {
        const next = { ...prev };
        for (const m of targets) delete next[m.id];
        return next;
      });
    }
  }, [applySnapshot, notify, updatingAllMods]);

  // Register screenshot/automation view switcher
  useEffect(() => {
    const virtualShowcaseMod: ModItem = {
      id: '__silverium-showcase__',
      name: 'Cinderella (Ashley) — Silverium 3D Stage',
      folderName: 'Silverium_3D_Showcase',
      sourcePath: '',
      characterId: 'cinderella',
      category: 'characters',
      format: 'xxmi',
      enabled: true,
      favorite: true,
      locked: false,
      sizeBytes: 18_432_000,
      tags: ['showcase', '3d-stage', 'victorian'],
      author: '3',
      version: SILVERIUM_BRANDING.version,
      shaderHashes: ['a8f4c210', '9e3b7d42'],
      iniKeybinds: [],
      hasBackup: false,
      installedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    window.__silveriumSetView = (view: string) => {
      setGuidesOpen(false);
      setSupportOpen(false);
      setTransparencyOpen(false);
      setOverlayPreviewOpen(false);
      setViewerMod(null);

      if (view === 'support') {
        setActiveTab('library');
        setSupportOpen(true);
      } else if (view === 'transparency') {
        setActiveTab('library');
        setTransparencyTab('updates');
        setTransparencyOpen(true);
      } else if (view === 'overlay') {
        setActiveTab('library');
        setOverlayPreviewOpen(true);
      } else if (view === 'viewer') {
        setActiveTab('library');
        const firstMod = modsRef.current[0];
        setViewerMod(firstMod ?? virtualShowcaseMod);
      } else if (
        view === 'home' ||
        view === 'library' ||
        view === 'discover' ||
        view === 'live' ||
        view === 'archive' ||
        view === 'settings'
      ) {
        setActiveTab(view);
      }
    };
    return () => {
      delete window.__silveriumSetView;
    };
  }, []);

  // Initial bootstrap + IPC subscriptions
  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        if (!window.silverium) return;
        const [cfg, snap] = await Promise.all([
          window.silverium.getConfig(),
          window.silverium.getLibrary(),
        ]);
        if (!active) return;
        setConfig(cfg);
        applySnapshot(snap);
        setIsLoading(false);

        // Fetch game status asynchronously so PowerShell never blocks initial paint
        window.silverium
          .getGameStatus()
          .then((status) => {
            if (active && status) setGameStatus(status);
          })
          .catch(() => {});

        if (window.silverium.syncCloudDb) {
          window.silverium
            .syncCloudDb()
            .then((res) => {
              if (!active) return;
              if (res?.config) {
                setConfig(res.config);
              }
            })
            .catch(() => {});
        }

        if (window.silverium.checkModUpdates) {
          window.setTimeout(() => {
            if (!active) return;
            window.silverium
              .checkModUpdates({ force: false })
              .then((res) => {
                if (!active) return;
                if (res?.snapshot) applySnapshot(res.snapshot);
                if (res?.updatesFound > 0) {
                  notify(
                    `${res.updatesFound} mod update${res.updatesFound === 1 ? '' : 's'} available.`,
                    'info'
                  );
                }
              })
              .catch(() => {});
          }, 1500);
        }
      } catch (err) {
        if (active) {
          notify(
            `Initialization warning: ${err instanceof Error ? err.message : String(err)}`,
            'warning'
          );
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };
    init();

    const unsubMods = window.silverium?.onModsUpdated?.((snap) => {
      applySnapshot(snap);
    });
    const unsubStatus = window.silverium?.onGameStatus?.((status) => {
      if (status) setGameStatus(status);
    });
    const unsubDl = window.silverium?.onDownloadProgress?.((evt) => {
      setDownloads((prev) => ({ ...prev, [evt.modId]: evt }));
      if (evt.status === 'installed') {
        notify(`Installed "${evt.modName}" from GameBanana.`, 'success');
        window.setTimeout(() => {
          setDownloads((prev) => {
            const copy = { ...prev };
            delete copy[evt.modId];
            return copy;
          });
        }, 3500);
      } else if (evt.status === 'error') {
        notify(`Download error for ${evt.modName}: ${evt.error ?? 'Unknown error'}`, 'error');
      }
    });
    const unsubLiveSwap = window.silverium?.onLiveSwap?.((evt) => {
      if (evt.ok) {
        const stateText = evt.enabled ? 'mounted' : 'unmounted';
        if (evt.refreshedInPlace && (evt.reloadedPackages ?? 0) > 0) {
          const count = evt.swappedComponents ?? 0;
          if (count > 0) {
            notify(
              `${evt.modName} ${stateText}. Updated ${count} mesh component${count === 1 ? '' : 's'}.`,
              'success'
            );
          } else {
            notify(
              `${evt.modName} ${stateText}. Packages reloaded, but no character mesh changed.`,
              'warning'
            );
          }
        } else {
          notify(
            `${evt.modName} ${stateText}. No game packages reloaded. Restart the game if the change is not visible.`,
            'warning'
          );
        }
      } else {
        notify(evt.error || `Live swap failed for ${evt.modName}.`, 'warning');
      }
    });

    return () => {
      active = false;
      unsubMods?.();
      unsubStatus?.();
      unsubDl?.();
      unsubLiveSwap?.();
    };
  }, [applySnapshot, notify]);

  const characters = useMemo<CharacterDef[]>(() => {
    const custom = config?.customCharacters ?? [];
    const seen = new Set(SILVER_PALACE_ROSTER.map((c) => c.id));
    const merged = [...SILVER_PALACE_ROSTER];
    for (const c of custom) {
      if (!seen.has(c.id)) {
        merged.push(c);
        seen.add(c.id);
      }
    }
    return merged;
  }, [config?.customCharacters]);

  useEffect(() => {
    if (isLoading) return;
    if (prevRankRef.current === null) {
      prevRankRef.current = rankInfo.rank;
      return;
    }
    if (rankInfo.rank > prevRankRef.current) {
      playUiSound('levelUp');
      notify(`${t('rankUpPrefix')} LV.${rankInfo.rank} • ${rankInfo.title}`, 'success');
    }
    prevRankRef.current = rankInfo.rank;
  }, [isLoading, notify, rankInfo.rank, rankInfo.title, t]);

  const value = useMemo<AppContextValue>(
    () => ({
      lang,
      setLang,
      t,
      localizeChar,
      activeTab,
      setActiveTab: setActiveTabWithSound,
      setActiveTabWithSound,
      selectedHeroId,
      setSelectedHeroId,
      wardrobeFilterCharId,
      setWardrobeFilterCharId,
      openWardrobeForCharacter,
      uiStyle,
      updateUiStyle,
      detectiveProfile,
      dailyState,
      rankInfo,
      claimableCommissionsCount,
      hasCheckedInToday,
      claimDailyCheckIn,
      claimDailyQuest,
      claimCommission,
      awardDetectiveXp,
      importCustomArtForSlot,
      selectedMilestoneId,
      setSelectedMilestoneId,
      countdown,
      dailyResetCountdown,
      config,
      updateConfig,
      characters,
      mods,
      presets,
      clashes,
      gameStatus,
      downloads,
      refreshLibrary,
      handleToggleMod,
      handleSetModdingMode,
      handleToggleVanillaShield,
      handleDeployPakRuntime,
      handleFullRepair,
      handleTriggerReload,
      handleSmartReload,
      handleSyncCloudDb,
      openSupportModal,
      notify,
      supportOpen,
      setSupportOpen,
      guidesOpen,
      setGuidesOpen,
      transparencyOpen,
      setTransparencyOpen,
      transparencyTab,
      setTransparencyTab,
      openTransparencyModal,
      troubleshooterOpen,
      setTroubleshooterOpen,
      viewerMod,
      setViewerMod,
      detailModalTarget,
      openModDetailModal,
      closeModDetailModal,
      checkingModUpdates,
      updatingModIds,
      updatingAllMods,
      handleCheckModUpdates,
      handleUpdateInstalledMod,
      handleUpdateAllMods,
      overlayPreviewOpen,
      setOverlayPreviewOpen,
      toasts,
      dismissToast,
      isLoading,
    }),
    [
      lang,
      setLang,
      t,
      localizeChar,
      activeTab,
      setActiveTabWithSound,
      selectedHeroId,
      wardrobeFilterCharId,
      openWardrobeForCharacter,
      uiStyle,
      updateUiStyle,
      detectiveProfile,
      dailyState,
      rankInfo,
      claimableCommissionsCount,
      hasCheckedInToday,
      claimDailyCheckIn,
      claimDailyQuest,
      claimCommission,
      awardDetectiveXp,
      importCustomArtForSlot,
      selectedMilestoneId,
      countdown,
      dailyResetCountdown,
      config,
      updateConfig,
      characters,
      mods,
      presets,
      clashes,
      gameStatus,
      downloads,
      refreshLibrary,
      handleToggleMod,
      handleSetModdingMode,
      handleToggleVanillaShield,
      handleDeployPakRuntime,
      handleFullRepair,
      handleTriggerReload,
      handleSmartReload,
      handleSyncCloudDb,
      openSupportModal,
      notify,
      supportOpen,
      guidesOpen,
      transparencyOpen,
      transparencyTab,
      openTransparencyModal,
      troubleshooterOpen,
      viewerMod,
      setViewerMod,
      detailModalTarget,
      openModDetailModal,
      closeModDetailModal,
      checkingModUpdates,
      updatingModIds,
      updatingAllMods,
      handleCheckModUpdates,
      handleUpdateInstalledMod,
      handleUpdateAllMods,
      overlayPreviewOpen,
      toasts,
      dismissToast,
      isLoading,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used inside <AppProvider>');
  }
  return ctx;
}