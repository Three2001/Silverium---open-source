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
  CharacterDef,
  DownloadProgressEvent,
  ExternalLocalePack,
  GameLiveStatus,
  LocaleMeta,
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
  buildAvailableLocales,
  createTranslator,
  normalizeExternalLocalePacks,
  resolveEffectiveLocale,
  resolveSystemLocale,
  type TranslateFn,
  type TranslateOptionalFn,
} from '../../shared/i18n';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastMessage {
  id: string;
  message: string;
  tone: ToastTone;
}

export interface AppContextValue {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  config: SilveriumConfig | null;
  updateConfig: (partial: Partial<SilveriumConfig>) => Promise<boolean>;
  characters: CharacterDef[];
  mods: ModItem[];
  presets: ModPreset[];
  clashes: ModClash[];
  gameStatus: GameLiveStatus;
  downloads: Record<number, DownloadProgressEvent>;
  refreshLibrary: () => Promise<void>;
  handleToggleMod: (modId: string, enabled?: boolean) => Promise<void>;
  handleSetModdingMode: (mode: ModdingMode) => Promise<void>;
  handleDeployPakRuntime: () => Promise<void>;
  handleTriggerReload: (mode?: 'postmessage' | 'sendinput') => Promise<void>;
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
  troubleshooterOpen: boolean;
  setTroubleshooterOpen: (open: boolean) => void;
  viewerMod: ModItem | null;
  setViewerMod: (mod: ModItem | null) => void;
  overlayPreviewOpen: boolean;
  setOverlayPreviewOpen: (open: boolean) => void;
  toasts: ToastMessage[];
  dismissToast: (id: string) => void;
  isLoading: boolean;
  // i18n state & helpers
  language: string;
  resolvedLocale: string;
  systemLocale: string;
  availableLocales: LocaleMeta[];
  externalLocales: ExternalLocalePack[];
  localesDir: string;
  setLanguage: (code: string) => Promise<boolean>;
  refreshLocales: () => Promise<number | null>;
  t: TranslateFn;
  tOptional: TranslateOptionalFn;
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
  const [troubleshooterOpen, setTroubleshooterOpen] = useState(false);
  const [viewerMod, setViewerMod] = useState<ModItem | null>(null);
  const [overlayPreviewOpen, setOverlayPreviewOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [externalLocales, setExternalLocales] = useState<ExternalLocalePack[]>([]);
  const [localesDir, setLocalesDir] = useState<string>('');

  const toastCounter = useRef(0);
  const modsRef = useRef<ModItem[]>([]);
  modsRef.current = mods;

  const normalizedExternalLocales = useMemo(
    () => normalizeExternalLocalePacks(externalLocales),
    [externalLocales]
  );
  const availableLocales = useMemo(
    () => buildAvailableLocales(normalizedExternalLocales),
    [normalizedExternalLocales]
  );
  const availableCodes = useMemo(
    () => availableLocales.map((l) => l.code),
    [availableLocales]
  );
  const systemLocale = useMemo(
    () => resolveSystemLocale(undefined, availableCodes),
    [availableCodes]
  );
  const language = config?.language || 'auto';
  const resolvedLocale = useMemo(
    () => resolveEffectiveLocale(language, availableCodes, systemLocale),
    [language, availableCodes, systemLocale]
  );
  const translator = useMemo(
    () => createTranslator(resolvedLocale, normalizedExternalLocales),
    [resolvedLocale, normalizedExternalLocales]
  );
  const tRef = useRef<TranslateFn>(translator.t);
  tRef.current = translator.t;

  useEffect(() => {
    document.documentElement.lang = resolvedLocale;
  }, [resolvedLocale]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback((message: string, tone: ToastTone = 'info') => {
    const id = `toast-${Date.now()}-${++toastCounter.current}`;
    setToasts((prev) => [...prev.slice(-4), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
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

  const refreshLocales = useCallback(async (): Promise<number | null> => {
    try {
      if (!window.silverium?.getExternalLocales) return null;
      const res = await window.silverium.getExternalLocales();
      if (!res) return null;
      setLocalesDir(res.localesDir || '');
      const rawPacks = Array.isArray(res.packs) ? res.packs : [];
      const validPacks = normalizeExternalLocalePacks(rawPacks);
      setExternalLocales(validPacks);
      return validPacks.length;
    } catch {
      return null;
    }
  }, []);

  const refreshLibrary = useCallback(async () => {
    try {
      if (!window.silverium?.getLibrary) return;
      const snap = await window.silverium.getLibrary();
      applySnapshot(snap);
    } catch (err) {
      notify(
        tRef.current('toast.loadLibraryFailed', {
          error: err instanceof Error ? err.message : String(err),
        }),
        'error'
      );
    }
  }, [applySnapshot, notify]);

  const updateConfig = useCallback(
    async (partial: Partial<SilveriumConfig>): Promise<boolean> => {
      try {
        if (!window.silverium?.saveConfig) return false;
        const updated = await window.silverium.saveConfig(partial);
        setConfig(updated);
        return true;
      } catch (err) {
        notify(
          tRef.current('toast.saveSettingsFailed', {
            error: err instanceof Error ? err.message : String(err),
          }),
          'error'
        );
        return false;
      }
    },
    [notify]
  );

  const setLanguage = useCallback(
    async (code: string): Promise<boolean> => {
      return updateConfig({ language: code || 'auto' });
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
            tRef.current(nextState ? 'toast.modEnabled' : 'toast.modDisabled', {
              name: target.name,
            }),
            nextState ? 'success' : 'info'
          );
        }
      } catch (err) {
        notify(
          tRef.current('toast.toggleFailed', {
            error: err instanceof Error ? err.message : String(err),
          }),
          'error'
        );
      }
    },
    [mods, applySnapshot, notify]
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
            ? tRef.current('toast.modeSafe')
            : mode === 'xxmi-only'
              ? tRef.current('toast.modeXxmiOnly')
              : tRef.current('toast.modeHybrid');
        if (res.warnings && res.warnings.length > 0) {
          notify(
            tRef.current('toast.modeActiveWarning', {
              label,
              warning: res.warnings[0],
            }),
            'warning'
          );
        } else if (mode === 'safe') {
          notify(
            tRef.current('toast.modeSafeSwitched', { withheld: res.withheld }),
            'success'
          );
        } else if (res.withheld > 0) {
          notify(
            tRef.current('toast.modeSwitchedWithPaused', {
              label,
              deployed: res.deployed,
              withheld: res.withheld,
            }),
            'success'
          );
        } else {
          notify(
            tRef.current('toast.modeSwitched', {
              label,
              deployed: res.deployed,
            }),
            'success'
          );
        }
      } catch (err) {
        notify(
          tRef.current('toast.modeSwitchFailed', {
            error: err instanceof Error ? err.message : String(err),
          }),
          'error'
        );
      }
    },
    [applySnapshot, notify]
  );

  const handleDeployPakRuntime = useCallback(async () => {
    try {
      if (!window.silverium?.deployBundledPakRuntime) return;
      const res = await window.silverium.deployBundledPakRuntime();
      const freshStatus = await window.silverium.getGameStatus();
      if (freshStatus) setGameStatus(freshStatus);
      if (res.ok) {
        notify(
          tRef.current('toast.deployedRuntime', { count: res.deployedFiles.length }),
          'success'
        );
      } else {
        notify(res.error || tRef.current('toast.deployRuntimeError'), 'warning');
      }
    } catch (err) {
      notify(
        tRef.current('toast.deployRuntimeFailed', {
          error: err instanceof Error ? err.message : String(err),
        }),
        'error'
      );
    }
  }, [notify]);

  const handleTriggerReload = useCallback(
    async (mode?: 'postmessage' | 'sendinput') => {
      try {
        if (!window.silverium?.triggerF10Reload) return;
        const res = await window.silverium.triggerF10Reload(mode ?? config?.reloadKeyMode);
        if (res && !res.ok) {
          notify(res.error || tRef.current('toast.f10NotActive'), 'warning');
        } else {
          setGameStatus((prev) => ({ ...prev, lastReloadAt: Date.now() }));
          notify(tRef.current('toast.f10Sent'), 'success');
        }
      } catch (err) {
        notify(
          tRef.current('toast.f10Failed', {
            error: err instanceof Error ? err.message : String(err),
          }),
          'error'
        );
      }
    },
    [config?.reloadKeyMode, notify]
  );

  const handleSyncCloudDb = useCallback(async () => {
    try {
      if (!window.silverium?.syncCloudDb) return;
      notify(tRef.current('toast.syncingCloudDb'), 'info');
      const res = await window.silverium.syncCloudDb();
      if (res.config) {
        setConfig(res.config);
      } else {
        const updatedCfg = await window.silverium.getConfig();
        setConfig(updatedCfg);
      }
      await refreshLibrary();
      notify(res.message || tRef.current('toast.cloudSynced'), res.ok ? 'success' : 'warning');
    } catch (err) {
      notify(
        tRef.current('toast.cloudSyncFailed', {
          error: err instanceof Error ? err.message : String(err),
        }),
        'error'
      );
    }
  }, [notify, refreshLibrary]);

  const openSupportModal = useCallback(() => {
    setSupportOpen(true);
  }, []);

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
        const [cfg, snap, status, extRes] = await Promise.all([
          window.silverium.getConfig(),
          window.silverium.getLibrary(),
          window.silverium.getGameStatus(),
          window.silverium.getExternalLocales?.().catch(() => null),
        ]);
        if (!active) return;
        setConfig(cfg);
        applySnapshot(snap);
        if (status) setGameStatus(status);
        if (extRes) {
          setLocalesDir(extRes.localesDir || '');
          setExternalLocales(Array.isArray(extRes.packs) ? extRes.packs : []);
        }

        // Silent background Cloud DB & update check (no toast spam)
        if (window.silverium.syncCloudDb) {
          window.silverium
            .syncCloudDb()
            .then((res) => {
              if (!active) return;
              if (res?.config) {
                setConfig(res.config);
              }
            })
            .catch(() => {
              // Swallow background sync errors silently
            });
        }
      } catch (err) {
        if (active) {
          notify(
            tRef.current('toast.initWarning', {
              error: err instanceof Error ? err.message : String(err),
            }),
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
    const unsubConfig = window.silverium?.onConfigUpdated?.((nextCfg) => {
      if (nextCfg) setConfig(nextCfg);
    });
    const unsubDl = window.silverium?.onDownloadProgress?.((evt) => {
      setDownloads((prev) => {
        const next = { ...prev, [evt.modId]: evt };
        return next;
      });
      if (evt.status === 'installed') {
        notify(tRef.current('toast.gbInstalled', { modName: evt.modName }), 'success');
        window.setTimeout(() => {
          setDownloads((prev) => {
            const copy = { ...prev };
            delete copy[evt.modId];
            return copy;
          });
        }, 3500);
      } else if (evt.status === 'error') {
        notify(
          tRef.current('toast.gbDownloadError', {
            modName: evt.modName,
            error: evt.error ?? tRef.current('common.unknownError'),
          }),
          'error'
        );
      }
    });

    return () => {
      active = false;
      unsubMods?.();
      unsubStatus?.();
      unsubConfig?.();
      unsubDl?.();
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
      handleDeployPakRuntime,
      handleTriggerReload,
      handleSyncCloudDb,
      openSupportModal,
      notify,
      supportOpen,
      setSupportOpen,
      guidesOpen,
      setGuidesOpen,
      transparencyOpen,
      setTransparencyOpen,
      troubleshooterOpen,
      setTroubleshooterOpen,
      viewerMod,
      setViewerMod,
      overlayPreviewOpen,
      setOverlayPreviewOpen,
      toasts,
      dismissToast,
      isLoading,
      language,
      resolvedLocale,
      systemLocale,
      availableLocales,
      externalLocales: normalizedExternalLocales,
      localesDir,
      setLanguage,
      refreshLocales,
      t: translator.t,
      tOptional: translator.tOptional,
    }),
    [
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
      handleDeployPakRuntime,
      handleTriggerReload,
      handleSyncCloudDb,
      openSupportModal,
      notify,
      supportOpen,
      guidesOpen,
      transparencyOpen,
      troubleshooterOpen,
      viewerMod,
      overlayPreviewOpen,
      toasts,
      dismissToast,
      isLoading,
      language,
      resolvedLocale,
      systemLocale,
      availableLocales,
      normalizedExternalLocales,
      localesDir,
      setLanguage,
      refreshLocales,
      translator,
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