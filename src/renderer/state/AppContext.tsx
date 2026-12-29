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
} from '../../shared/types';
import { SILVERIUM_BRANDING } from '../../shared/branding';
import { SILVER_PALACE_ROSTER } from '../../shared/roster';
import {
  detectDefaultLanguage,
  isSupportedLanguage,
  localizeCharacter,
  TRANSLATIONS,
  type TranslationKeys,
} from '../../shared/i18n';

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

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [activeTab, setActiveTab] = useState<NavTab>('library');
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

  const handleToggleMod = useCallback(
    async (modId: string, enabled?: boolean) => {
      const target = mods.find((m) => m.id === modId);
      const nextState = typeof enabled === 'boolean' ? enabled : !(target?.enabled ?? false);
      try {
        if (!window.silverium?.toggleMod) return;
        const snap = await window.silverium.toggleMod(modId, nextState);
        applySnapshot(snap);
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
    [mods, applySnapshot, notify, t]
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
        view === 'library' ||
        view === 'discover' ||
        view === 'live' ||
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

  const value = useMemo<AppContextValue>(
    () => ({
      lang,
      setLang,
      t,
      localizeChar,
      activeTab,
      setActiveTab,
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