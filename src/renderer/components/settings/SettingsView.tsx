import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Compass,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  FolderOpen,
  FolderSearch,
  Globe,
  HardDrive,
  Heart,
  Layers,
  Loader2,
  MessageSquare,
  RefreshCw,
  Rocket,
  Save,
  Settings2,
  Shield,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wand2,
} from 'lucide-react';
import type { LaunchTarget, ModdingMode, SilveriumConfig } from '../../../shared/types';
import { SILVERIUM_BRANDING } from '../../../shared/branding';
import { createTranslator, resolveEffectiveLocale } from '../../../shared/i18n';
import { useApp } from '../../state/AppContext';

type PathFieldKey =
  | 'launcherPath'
  | 'xxmiLauncherExePath'
  | 'gameClientExePath'
  | 'shippingExePath'
  | 'xxmiModsPath'
  | 'ue5PakModsPath'
  | 'win64PluginsPath'
  | 'ue5ConfigDir'
  | 'managedLibraryPath';

interface PathCardConfig {
  key: PathFieldKey;
  label: string;
  description: string;
  isFile?: boolean;
  detectKey?: keyof NonNullable<ReturnType<typeof useApp>['gameStatus']>['pathsDetected'];
}

export function SettingsView() {
  const {
    config,
    updateConfig,
    gameStatus,
    refreshLibrary,
    handleSetModdingMode,
    handleDeployPakRuntime,
    handleSyncCloudDb,
    openSupportModal,
    setTransparencyOpen,
    notify,
    language,
    systemLocale,
    availableLocales,
    externalLocales,
    localesDir,
    setLanguage,
    refreshLocales,
    t,
  } = useApp();

  const pathCards: PathCardConfig[] = [
    {
      key: 'launcherPath',
      label: t('settings.pathsSection.cards.launcherPath.label'),
      description: t('settings.pathsSection.cards.launcherPath.description'),
      isFile: true,
      detectKey: 'launcher',
    },
    {
      key: 'xxmiLauncherExePath',
      label: t('settings.pathsSection.cards.xxmiLauncherExePath.label'),
      description: t('settings.pathsSection.cards.xxmiLauncherExePath.description'),
      isFile: true,
    },
    {
      key: 'gameClientExePath',
      label: t('settings.pathsSection.cards.gameClientExePath.label'),
      description: t('settings.pathsSection.cards.gameClientExePath.description'),
      isFile: true,
    },
    {
      key: 'shippingExePath',
      label: t('settings.pathsSection.cards.shippingExePath.label'),
      description: t('settings.pathsSection.cards.shippingExePath.description'),
      isFile: true,
      detectKey: 'shippingExe',
    },
    {
      key: 'xxmiModsPath',
      label: t('settings.pathsSection.cards.xxmiModsPath.label'),
      description: t('settings.pathsSection.cards.xxmiModsPath.description'),
      detectKey: 'xxmiMods',
    },
    {
      key: 'ue5PakModsPath',
      label: t('settings.pathsSection.cards.ue5PakModsPath.label'),
      description: t('settings.pathsSection.cards.ue5PakModsPath.description'),
      detectKey: 'ue5Paks',
    },
    {
      key: 'win64PluginsPath',
      label: t('settings.pathsSection.cards.win64PluginsPath.label'),
      description: t('settings.pathsSection.cards.win64PluginsPath.description'),
    },
    {
      key: 'ue5ConfigDir',
      label: t('settings.pathsSection.cards.ue5ConfigDir.label'),
      description: t('settings.pathsSection.cards.ue5ConfigDir.description'),
      detectKey: 'ue5Config',
    },
    {
      key: 'managedLibraryPath',
      label: t('settings.pathsSection.cards.managedLibraryPath.label'),
      description: t('settings.pathsSection.cards.managedLibraryPath.description'),
    },
  ];

  const launchTargetOptions: Array<{
    id: LaunchTarget;
    title: string;
    subtitle: string;
    badge?: string;
  }> = [
    {
      id: 'auto',
      title: t('settings.modeSection.launchTargets.auto.title'),
      subtitle: t('settings.modeSection.launchTargets.auto.subtitle'),
      badge: t('settings.modeSection.launchTargets.auto.badge'),
    },
    {
      id: 'launcher',
      title: t('settings.modeSection.launchTargets.launcher.title'),
      subtitle: t('settings.modeSection.launchTargets.launcher.subtitle'),
    },
    {
      id: 'xxmi',
      title: t('settings.modeSection.launchTargets.xxmi.title'),
      subtitle: t('settings.modeSection.launchTargets.xxmi.subtitle'),
    },
    {
      id: 'client',
      title: t('settings.modeSection.launchTargets.client.title'),
      subtitle: t('settings.modeSection.launchTargets.client.subtitle'),
      badge: t('settings.modeSection.launchTargets.client.badge'),
    },
  ];

  const [pathDrafts, setPathDrafts] = useState<Record<PathFieldKey, string>>({
    launcherPath: '',
    xxmiLauncherExePath: '',
    gameClientExePath: '',
    shippingExePath: '',
    xxmiModsPath: '',
    ue5PakModsPath: '',
    win64PluginsPath: '',
    ue5ConfigDir: '',
    managedLibraryPath: '',
  });
  const [cloudUrlDraft, setCloudUrlDraft] = useState('');
  const [launchArgsDraft, setLaunchArgsDraft] = useState('');
  const [overlayHotkeyDraft, setOverlayHotkeyDraft] = useState('+');
  const [detecting, setDetecting] = useState(false);
  const [locatingRoot, setLocatingRoot] = useState(false);
  const [savingPaths, setSavingPaths] = useState(false);
  const [generatingFolders, setGeneratingFolders] = useState(false);
  const [switchingMode, setSwitchingMode] = useState(false);
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [rescanningLocales, setRescanningLocales] = useState(false);

  const applyConfigToDrafts = (cfg: SilveriumConfig) => {
    setPathDrafts({
      launcherPath: cfg.launcherPath || '',
      xxmiLauncherExePath: cfg.xxmiLauncherExePath || '',
      gameClientExePath: cfg.gameClientExePath || '',
      shippingExePath: cfg.shippingExePath || '',
      xxmiModsPath: cfg.xxmiModsPath || '',
      ue5PakModsPath: cfg.ue5PakModsPath || '',
      win64PluginsPath: cfg.win64PluginsPath || '',
      ue5ConfigDir: cfg.ue5ConfigDir || '',
      managedLibraryPath: cfg.managedLibraryPath || '',
    });
    setCloudUrlDraft(cfg.cloudDbUrl || SILVERIUM_BRANDING.defaultCloudDbUrl);
    setLaunchArgsDraft(cfg.customLaunchArgs || '');
    setOverlayHotkeyDraft(cfg.overlayHotkey || '+');
  };

  useEffect(() => {
    if (!config) return;
    applyConfigToDrafts(config);
  }, [config]);

  const handleBrowsePath = async (card: PathCardConfig) => {
    try {
      const dialogTitle = t('settings.toasts.selectTitlePrefix', { label: card.label });
      const selected = card.isFile
        ? await window.silverium.selectExecutable(dialogTitle, pathDrafts[card.key])
        : await window.silverium.selectFolder(dialogTitle);
      if (!selected) return;

      setPathDrafts((prev) => ({ ...prev, [card.key]: selected }));
      const saved = await window.silverium.saveConfig({ [card.key]: selected });
      if (saved) {
        await updateConfig(saved);
        applyConfigToDrafts(saved);
      }
      if (card.key === 'managedLibraryPath' || card.key === 'xxmiModsPath') {
        await window.silverium.scanDisk();
        await refreshLibrary();
      }
      notify(t('settings.toasts.updatedPath', { label: card.label }), 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : t('settings.toasts.browseError'), 'error');
    }
  };

  const handleLocateGameRoot = async () => {
    setLocatingRoot(true);
    try {
      const updated = await window.silverium.locateGameRoot();
      if (!updated) return;
      await updateConfig(updated);
      applyConfigToDrafts(updated);
      notify(t('settings.toasts.locatedRoot'), 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : t('settings.toasts.locateRootError'), 'error');
    } finally {
      setLocatingRoot(false);
    }
  };

  const handleSaveAllPaths = async () => {
    setSavingPaths(true);
    try {
      await updateConfig({ ...pathDrafts });
      notify(t('settings.toasts.savedPaths'), 'success');
    } finally {
      setSavingPaths(false);
    }
  };

  const handleDetectPaths = async () => {
    setDetecting(true);
    try {
      const detected = await window.silverium.detectPaths();
      if (detected) {
        await updateConfig(detected);
        applyConfigToDrafts(detected);
        notify(t('settings.toasts.detectedPaths'), 'success');
      }
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : t('settings.toasts.detectError'), 'error');
    } finally {
      setDetecting(false);
    }
  };

  const handleGenerateFolders = async () => {
    setGeneratingFolders(true);
    try {
      const res = await window.silverium.generateCharacterFolders();
      await window.silverium.scanDisk();
      await refreshLibrary();
      notify(
        res.created > 0
          ? t('settings.toasts.createdFolders', { count: res.created, basePath: res.basePath })
          : t('settings.toasts.foldersUpToDate', { basePath: res.basePath }),
        'success'
      );
    } catch (err: unknown) {
      notify(
        err instanceof Error ? err.message : t('settings.toasts.generateFoldersError'),
        'error'
      );
    } finally {
      setGeneratingFolders(false);
    }
  };

  const handleOpenFolder = async (targetPath: string) => {
    if (!targetPath.trim()) {
      notify(t('settings.toasts.emptyPath'), 'warning');
      return;
    }
    try {
      await window.silverium.openPath(targetPath);
    } catch {
      notify(t('settings.toasts.openExplorerError'), 'error');
    }
  };

  const onSyncCloudClick = async () => {
    setSyncingCloud(true);
    try {
      if (cloudUrlDraft.trim() && cloudUrlDraft.trim() !== config?.cloudDbUrl) {
        await updateConfig({ cloudDbUrl: cloudUrlDraft.trim() });
      }
      await handleSyncCloudDb();
    } finally {
      setSyncingCloud(false);
    }
  };

  const deployMethod = config?.deployMethod ?? 'junction';
  const nsfwMode = config?.nsfwMode ?? 'blur';
  const preferredLaunchTarget: LaunchTarget = config?.preferredLaunchTarget ?? 'auto';
  const moddingMode: ModdingMode = config?.moddingMode ?? 'hybrid';
  const discordRpcEnabled = config?.discordRpcEnabled ?? true;
  const overlayEnabled = config?.overlayEnabled ?? true;
  const overlayOpacity = config?.overlayOpacity ?? 0.9;
  const spmiReady = Boolean(gameStatus.spmiReady);

  const onSelectMode = async (mode: ModdingMode) => {
    if (mode === moddingMode || switchingMode) return;
    setSwitchingMode(true);
    try {
      await handleSetModdingMode(mode);
    } finally {
      setSwitchingMode(false);
    }
  };

  const builtInLocales = availableLocales.filter((l) => !l.isExternal);
  const externalLocalesList = availableLocales.filter((l) => l.isExternal);
  const detectedLocaleMeta = availableLocales.find(
    (l) => l.code.toLowerCase() === systemLocale.toLowerCase()
  );
  const detectedNativeName = detectedLocaleMeta?.nativeName || systemLocale;
  const matchedConfiguredLocale =
    language && language.toLowerCase() !== 'auto'
      ? availableLocales.find((l) => l.code.toLowerCase() === language.toLowerCase())
      : undefined;
  const selectLanguageValue = matchedConfiguredLocale ? matchedConfiguredLocale.code : 'auto';

  const handleLanguageChange = async (nextCode: string) => {
    const ok = await setLanguage(nextCode);
    if (!ok) return;

    const availableCodes = availableLocales.map((l) => l.code);
    const nextResolved = resolveEffectiveLocale(nextCode, availableCodes, systemLocale);
    const { t: nextT } = createTranslator(nextResolved, externalLocales);

    const chosenMeta = availableLocales.find(
      (l) => l.code.toLowerCase() === nextCode.toLowerCase()
    );
    const label =
      nextCode === 'auto'
        ? nextT('settings.languageSection.autoOption', { detected: detectedNativeName })
        : chosenMeta?.nativeName || nextCode;
    notify(nextT('settings.languageSection.changedToast', { label }), 'success');
  };

  const handleOpenLocalesDir = async () => {
    try {
      await window.silverium.openLocalesDir();
    } catch {
      notify(t('settings.languageSection.openDirError'), 'error');
    }
  };

  const handleRescanLocales = async () => {
    setRescanningLocales(true);
    try {
      const count = await refreshLocales();
      if (count === null) {
        notify(t('settings.languageSection.rescanError'), 'error');
      } else {
        notify(t('settings.languageSection.rescannedToast', { count }), 'success');
      }
    } finally {
      setRescanningLocales(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[#090b14] px-6 py-6">
      <div className="mx-auto max-w-5xl space-y-6 pb-8">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#dfe6f6]/10 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#e5c17b]/12 border border-[#e5c17b]/30 text-[#e5c17b]">
              <Settings2 className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-xl font-semibold tracking-wide text-[#dfe6f6]">
                {t('settings.title')}
              </h1>
              <p className="text-xs text-[#8f9bbd]">{t('settings.subtitle')}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={locatingRoot}
              onClick={handleLocateGameRoot}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-4 py-2 text-xs font-semibold text-[#090b14] shadow-[0_4px_14px_rgba(229,193,123,0.22)] hover:brightness-110 disabled:opacity-60 transition-all"
              title={t('settings.locateRootTooltip')}
            >
              {locatingRoot ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Compass className="h-3.5 w-3.5" />
              )}
              {t('settings.locateRootBtn')}
            </button>

            <button
              type="button"
              disabled={detecting}
              onClick={handleDetectPaths}
              className="inline-flex items-center gap-2 rounded-xl bg-[#e5c17b]/15 border border-[#e5c17b]/40 px-3.5 py-2 text-xs font-semibold text-[#e5c17b] hover:bg-[#e5c17b]/25 disabled:opacity-60 transition-colors"
            >
              {detecting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Wand2 className="h-3.5 w-3.5" />
              )}
              {t('settings.reDetectBtn')}
            </button>

            <button
              type="button"
              disabled={savingPaths}
              onClick={handleSaveAllPaths}
              className="inline-flex items-center gap-2 rounded-xl bg-[#12172a] border border-[#dfe6f6]/15 px-3.5 py-2 text-xs font-semibold text-[#dfe6f6] hover:border-[#e5c17b]/45 hover:text-[#e5c17b] disabled:opacity-60 transition-all"
            >
              {savingPaths ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {t('settings.savePathsBtn')}
            </button>
          </div>
        </div>

        {/* Section 0: Interface Language & Community Locale Packs */}
        <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#e5c17b]/20 p-6 shadow-[0_14px_40px_rgba(4,6,14,0.45)] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Globe className="h-4 w-4 text-[#e5c17b]" />
              <div>
                <h2 className="font-display text-base font-semibold text-[#dfe6f6]">
                  {t('settings.languageSection.title')}
                </h2>
                <p className="text-xs text-[#8f9bbd]">
                  {t('settings.languageSection.subtitle')}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleOpenLocalesDir}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#090b14]/80 border border-[#dfe6f6]/15 px-3 py-1.5 text-[11px] font-medium text-[#dfe6f6] hover:border-[#e5c17b]/45 hover:text-[#e5c17b] transition-colors"
              >
                <FolderOpen className="h-3.5 w-3.5 text-[#e5c17b]" />
                {t('settings.languageSection.openFolderBtn')}
              </button>

              <button
                type="button"
                disabled={rescanningLocales}
                onClick={handleRescanLocales}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#090b14]/80 border border-[#dfe6f6]/15 px-3 py-1.5 text-[11px] font-medium text-[#dfe6f6] hover:border-[#e5c17b]/45 hover:text-[#e5c17b] transition-colors disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 text-[#e5c17b] ${rescanningLocales ? 'animate-spin' : ''}`}
                />
                {t('settings.languageSection.rescanBtn')}
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-4">
            <label
              htmlFor="silverium-language-select"
              className="text-xs font-semibold text-[#dfe6f6]"
            >
              {t('settings.languageSection.selectLabel')}
            </label>

            <select
              id="silverium-language-select"
              value={selectLanguageValue}
              onChange={(e) => void handleLanguageChange(e.target.value)}
              className="w-full sm:w-80 rounded-lg bg-[#12172a] border border-[#e5c17b]/30 px-3 py-2 text-xs font-medium text-[#dfe6f6] focus:border-[#e5c17b]/65 focus:outline-none"
            >
              <option value="auto">
                {t('settings.languageSection.autoOption', { detected: detectedNativeName })}
              </option>
              <optgroup label={t('settings.languageSection.builtInGroup')}>
                {builtInLocales.map((loc) => (
                  <option key={loc.code} value={loc.code}>
                    {loc.nativeName}
                    {loc.englishName && loc.englishName !== loc.nativeName
                      ? ` (${loc.englishName})`
                      : ''}
                  </option>
                ))}
              </optgroup>
              {externalLocalesList.length > 0 && (
                <optgroup label={t('settings.languageSection.customGroup')}>
                  {externalLocalesList.map((loc) => (
                    <option key={loc.code} value={loc.code}>
                      {loc.nativeName} ({loc.code}) — {t('settings.languageSection.customBadge')}
                      {loc.author
                        ? ` · ${t('settings.languageSection.authorBy', { author: loc.author })}`
                        : ''}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>

          <p className="text-[11px] text-[#8f9bbd] leading-relaxed">
            {t('settings.languageSection.hint', {
              dir: localesDir || '%APPDATA%\\Silverium\\locales',
            })}
          </p>
        </section>

        {/* Section 1: Game & Mod Loader Paths */}
        <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-6 shadow-[0_14px_40px_rgba(4,6,14,0.45)] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <HardDrive className="h-4 w-4 text-[#e5c17b]" />
              <h2 className="font-display text-base font-semibold text-[#dfe6f6]">
                {t('settings.pathsSection.title')}
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[11px] text-[#8f9bbd]">
                {t('settings.pathsSection.tipPrefix')}{' '}
                <strong className="text-[#e5c17b]">
                  {t('settings.pathsSection.tipHighlight')}
                </strong>
                {t('settings.pathsSection.tipSuffix')}
              </span>
              <button
                type="button"
                disabled={generatingFolders}
                onClick={handleGenerateFolders}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#090b14]/80 border border-[#dfe6f6]/15 px-2.5 py-1 text-[11px] font-medium text-[#dfe6f6] hover:border-[#e5c17b]/45 hover:text-[#e5c17b] transition-colors disabled:opacity-50"
              >
                {generatingFolders ? (
                  <Loader2 className="h-3 w-3 animate-spin text-[#e5c17b]" />
                ) : (
                  <Sparkles className="h-3 w-3 text-[#e5c17b]" />
                )}
                {t('settings.pathsSection.generateFoldersBtn')}
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {pathCards.map((card) => {
              const value = pathDrafts[card.key] || '';
              const detected = card.detectKey
                ? gameStatus.pathsDetected?.[card.detectKey]
                : Boolean(value);

              return (
                <div
                  key={card.key}
                  className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3.5 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-[#dfe6f6]">{card.label}</span>
                        {detected && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 border border-emerald-400/25 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                            <CheckCircle2 className="h-2.5 w-2.5" />
                            {t('settings.pathsSection.verified')}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#8f9bbd]">{card.description}</p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleBrowsePath(card)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#12172a] border border-[#dfe6f6]/15 px-2.5 py-1.5 text-[11px] font-medium text-[#dfe6f6] hover:border-[#e5c17b]/45 hover:text-[#e5c17b] transition-colors"
                      >
                        {card.isFile ? (
                          <>
                            <FileCode2 className="h-3.5 w-3.5 text-[#e5c17b]" />
                            {t('settings.pathsSection.browseExe')}
                          </>
                        ) : (
                          <>
                            <FolderSearch className="h-3.5 w-3.5" />
                            {t('settings.pathsSection.browseFolder')}
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenFolder(value)}
                        title={t('settings.pathsSection.openTooltip')}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#12172a] border border-[#dfe6f6]/15 px-2.5 py-1.5 text-[11px] font-medium text-[#8f9bbd] hover:text-[#dfe6f6] transition-colors"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        {t('settings.pathsSection.openBtn')}
                      </button>
                    </div>
                  </div>

                  <input
                    type="text"
                    value={value}
                    onChange={(e) =>
                      setPathDrafts((prev) => ({ ...prev, [card.key]: e.target.value }))
                    }
                    placeholder={t('settings.pathsSection.pathPlaceholder')}
                    className="w-full rounded-lg bg-[#12172a]/90 border border-[#dfe6f6]/12 px-3 py-1.5 font-mono text-xs text-[#dfe6f6] placeholder:text-[#8f9bbd]/50 focus:border-[#e5c17b]/55 focus:outline-none"
                  />
                </div>
              );
            })}
          </div>
        </section>

        {/* Section 2: Modding Mode, Native Pak Runtime & Launch Behavior */}
        <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-6 shadow-[0_14px_40px_rgba(4,6,14,0.45)] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Rocket className="h-4 w-4 text-[#e5c17b]" />
              <h2 className="font-display text-base font-semibold text-[#dfe6f6]">
                {t('settings.modeSection.title')}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={moddingMode !== 'hybrid'}
                onClick={() => void handleDeployPakRuntime()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#090b14]/80 border border-[#e5c17b]/35 px-3 py-1 text-[11px] font-semibold text-[#e5c17b] hover:bg-[#e5c17b]/15 transition-colors disabled:opacity-40"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {t('settings.modeSection.deployRuntimeBtn')}
              </button>

              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold border ${
                  spmiReady
                    ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                    : 'bg-amber-500/15 border-amber-400/30 text-amber-200'
                }`}
              >
                {spmiReady
                  ? t('settings.modeSection.spmiInstalled')
                  : t('settings.modeSection.spmiPending')}
              </span>
            </div>
          </div>

          {/* Modding Mode Selector */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {(
              [
                {
                  id: 'safe',
                  title: t('settings.modeSection.modes.safe.title'),
                  badge: t('settings.modeSection.modes.safe.badge'),
                  desc: t('settings.modeSection.modes.safe.desc'),
                },
                {
                  id: 'hybrid',
                  title: t('settings.modeSection.modes.hybrid.title'),
                  badge: t('settings.modeSection.modes.hybrid.badge'),
                  desc: t('settings.modeSection.modes.hybrid.desc'),
                },
                {
                  id: 'xxmi-only',
                  title: t('settings.modeSection.modes.xxmiOnly.title'),
                  badge: t('settings.modeSection.modes.xxmiOnly.badge'),
                  desc: t('settings.modeSection.modes.xxmiOnly.desc'),
                },
              ] as const
            ).map((m) => {
              const active = moddingMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  disabled={switchingMode}
                  onClick={() => void onSelectMode(m.id)}
                  className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-all ${
                    active
                      ? 'bg-[#e5c17b]/12 border-[#e5c17b]/55'
                      : 'bg-[#090b14]/70 border-[#dfe6f6]/10 hover:border-[#dfe6f6]/25'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#dfe6f6]">{m.title}</span>
                    <span className="rounded-full bg-[#e5c17b]/15 border border-[#e5c17b]/30 px-2 py-0.5 text-[9px] font-mono text-[#e5c17b]">
                      {m.badge}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] text-[#8f9bbd] leading-relaxed">{m.desc}</p>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {launchTargetOptions.map((opt) => {
              const active = preferredLaunchTarget === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateConfig({ preferredLaunchTarget: opt.id })}
                  className={`flex flex-col items-start rounded-xl border p-4 text-left transition-all ${
                    active
                      ? 'bg-[#e5c17b]/12 border-[#e5c17b]/55'
                      : 'bg-[#090b14]/70 border-[#dfe6f6]/10 hover:border-[#dfe6f6]/25'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#dfe6f6]">{opt.title}</span>
                    {opt.badge && (
                      <span className="rounded-full bg-[#e5c17b]/18 border border-[#e5c17b]/35 px-2 py-0.5 text-[10px] font-medium text-[#e5c17b]">
                        {opt.badge}
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-xs text-[#8f9bbd] leading-relaxed">{opt.subtitle}</p>
                </button>
              );
            })}
          </div>

          <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#dfe6f6]">
                <Terminal className="h-3.5 w-3.5 text-[#e5c17b]" />
                {t('settings.modeSection.customArgsTitle')}
              </div>
              <button
                type="button"
                onClick={() => {
                  void updateConfig({ customLaunchArgs: launchArgsDraft.trim() });
                  notify(t('settings.toasts.savedLaunchArgs'), 'success');
                }}
                className="rounded-lg bg-[#12172a] border border-[#dfe6f6]/15 px-3 py-1 text-[11px] font-semibold text-[#e5c17b] hover:border-[#e5c17b]/45 transition-colors"
              >
                {t('settings.modeSection.saveArgsBtn')}
              </button>
            </div>
            <input
              type="text"
              value={launchArgsDraft}
              onChange={(e) => setLaunchArgsDraft(e.target.value)}
              placeholder={t('settings.modeSection.customArgsPlaceholder')}
              className="w-full rounded-lg bg-[#12172a]/90 border border-[#dfe6f6]/12 px-3 py-1.5 font-mono text-xs text-[#dfe6f6] placeholder:text-[#8f9bbd]/50 focus:border-[#e5c17b]/55 focus:outline-none"
            />
          </div>
        </section>

        {/* Section 3: In-Game Overlay HUD & Discord Rich Presence */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Overlay HUD Card */}
          <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-6 shadow-[0_14px_40px_rgba(4,6,14,0.45)] space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Layers className="h-4 w-4 text-[#e5c17b]" />
                <h2 className="font-display text-base font-semibold text-[#dfe6f6]">
                  {t('settings.overlaySection.title')}
                </h2>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={overlayEnabled}
                onClick={() => updateConfig({ overlayEnabled: !overlayEnabled })}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  overlayEnabled ? 'bg-[#e5c17b]' : 'bg-[#1f2947]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-[#090b14] transition-transform ${
                    overlayEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <p className="text-xs text-[#8f9bbd]">{t('settings.overlaySection.desc')}</p>

            <div className="space-y-3 rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#dfe6f6]">
                  {t('settings.overlaySection.globalHotkey')}
                </span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={overlayHotkeyDraft}
                    onChange={(e) => setOverlayHotkeyDraft(e.target.value)}
                    placeholder="+"
                    className="w-36 rounded-lg bg-[#12172a] border border-[#dfe6f6]/15 px-2.5 py-1 text-center font-mono text-xs font-semibold text-[#e5c17b] focus:border-[#e5c17b]/60 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean = overlayHotkeyDraft.trim() || '+';
                      setOverlayHotkeyDraft(clean);
                      void updateConfig({ overlayHotkey: clean });
                      notify(t('settings.toasts.overlayHotkeySet', { hotkey: clean }), 'success');
                    }}
                    className="rounded-lg bg-[#12172a] border border-[#dfe6f6]/15 px-2.5 py-1 text-[11px] font-semibold text-[#dfe6f6] hover:border-[#e5c17b]/45 hover:text-[#e5c17b]"
                  >
                    {t('settings.overlaySection.bindBtn')}
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#8f9bbd]">{t('settings.overlaySection.hudOpacity')}</span>
                  <span className="font-mono text-[#dfe6f6]">
                    {Math.round(overlayOpacity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={45}
                  max={100}
                  value={Math.round(overlayOpacity * 100)}
                  onChange={(e) =>
                    void updateConfig({ overlayOpacity: Number(e.target.value) / 100 })
                  }
                  className="w-full accent-[#e5c17b]"
                />
              </div>
            </div>
          </section>

          {/* Discord Rich Presence Card */}
          <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-6 shadow-[0_14px_40px_rgba(4,6,14,0.45)] space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <MessageSquare className="h-4 w-4 text-[#a884f3]" />
                <h2 className="font-display text-base font-semibold text-[#dfe6f6]">
                  {t('settings.discordSection.title')}
                </h2>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={discordRpcEnabled}
                onClick={() => updateConfig({ discordRpcEnabled: !discordRpcEnabled })}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  discordRpcEnabled ? 'bg-[#e5c17b]' : 'bg-[#1f2947]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-[#090b14] transition-transform ${
                    discordRpcEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <p className="text-xs text-[#8f9bbd]">{t('settings.discordSection.desc')}</p>

            <div className="flex items-center justify-between rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3.5 text-xs">
              <div>
                <div className="font-semibold text-[#dfe6f6]">
                  {t('settings.discordSection.ipcStatusLabel')}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#8f9bbd]">
                  {t('settings.discordSection.appIdLabel', {
                    id: SILVERIUM_BRANDING.discordClientId,
                  })}
                </div>
              </div>
              <span
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold border ${
                  gameStatus.rpcConnected
                    ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                    : discordRpcEnabled
                      ? 'bg-[#12172a] border-[#dfe6f6]/15 text-[#8f9bbd]'
                      : 'bg-rose-500/10 border-rose-400/25 text-rose-300'
                }`}
              >
                {gameStatus.rpcConnected
                  ? t('settings.discordSection.connected')
                  : discordRpcEnabled
                    ? t('settings.discordSection.standby')
                    : t('settings.discordSection.disabled')}
              </span>
            </div>
          </section>
        </div>

        {/* Section 4: Deployment Method & NSFW Controls */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Deployment Method */}
          <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-6 shadow-[0_14px_40px_rgba(4,6,14,0.45)] space-y-4">
            <div className="flex items-center gap-2.5">
              <Shield className="h-4 w-4 text-[#e5c17b]" />
              <h2 className="font-display text-base font-semibold text-[#dfe6f6]">
                {t('settings.deploySection.title')}
              </h2>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => updateConfig({ deployMethod: 'junction' })}
                className={`w-full rounded-xl border p-4 text-left transition-all ${
                  deployMethod === 'junction'
                    ? 'bg-[#e5c17b]/12 border-[#e5c17b]/50'
                    : 'bg-[#090b14]/70 border-[#dfe6f6]/10 hover:border-[#dfe6f6]/25'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[#dfe6f6]">
                    {t('settings.deploySection.junction.title')}
                  </span>
                  <span className="rounded-full bg-emerald-500/15 border border-emerald-400/30 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                    {t('settings.deploySection.junction.badge')}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#8f9bbd]">
                  {t('settings.deploySection.junction.desc')}
                </p>
              </button>

              <button
                type="button"
                onClick={() => updateConfig({ deployMethod: 'disabled-prefix' })}
                className={`w-full rounded-xl border p-4 text-left transition-all ${
                  deployMethod === 'disabled-prefix'
                    ? 'bg-[#e5c17b]/12 border-[#e5c17b]/50'
                    : 'bg-[#090b14]/70 border-[#dfe6f6]/10 hover:border-[#dfe6f6]/25'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[#dfe6f6]">
                    {t('settings.deploySection.disabledPrefix.title')}
                  </span>
                  <span className="rounded-full bg-[#12172a] border border-[#dfe6f6]/15 px-2 py-0.5 text-[10px] text-[#8f9bbd]">
                    {t('settings.deploySection.disabledPrefix.badge')}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#8f9bbd]">
                  {t('settings.deploySection.disabledPrefix.descBeforeCode')}{' '}
                  <code className="font-mono text-[#dfe6f6]/80">DISABLED </code>{' '}
                  {t('settings.deploySection.disabledPrefix.descAfterCode')}
                </p>
              </button>
            </div>
          </section>

          {/* NSFW Content Filter */}
          <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-6 shadow-[0_14px_40px_rgba(4,6,14,0.45)] space-y-4">
            <div className="flex items-center gap-2.5">
              <EyeOff className="h-4 w-4 text-[#e5c17b]" />
              <h2 className="font-display text-base font-semibold text-[#dfe6f6]">
                {t('settings.nsfwSection.title')}
              </h2>
            </div>

            <div className="space-y-2.5">
              {(
                [
                  {
                    id: 'blur',
                    title: t('settings.nsfwSection.blur.title'),
                    desc: t('settings.nsfwSection.blur.desc'),
                    icon: EyeOff,
                  },
                  {
                    id: 'hide',
                    title: t('settings.nsfwSection.hide.title'),
                    desc: t('settings.nsfwSection.hide.desc'),
                    icon: Shield,
                  },
                  {
                    id: 'show',
                    title: t('settings.nsfwSection.show.title'),
                    desc: t('settings.nsfwSection.show.desc'),
                    icon: Eye,
                  },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = nsfwMode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => updateConfig({ nsfwMode: item.id })}
                    className={`flex w-full items-start gap-3 rounded-xl border p-3.5 text-left transition-all ${
                      active
                        ? 'bg-[#e5c17b]/12 border-[#e5c17b]/50'
                        : 'bg-[#090b14]/70 border-[#dfe6f6]/10 hover:border-[#dfe6f6]/25'
                    }`}
                  >
                    <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[#e5c17b]" />
                    <div>
                      <div className="text-xs font-semibold text-[#dfe6f6]">{item.title}</div>
                      <p className="mt-0.5 text-[11px] text-[#8f9bbd]">{item.desc}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        {/* Section 5: Cloud Roster & Runtime Pattern Sync */}
        <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-6 shadow-[0_14px_40px_rgba(4,6,14,0.45)] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Cloud className="h-4 w-4 text-[#e5c17b]" />
              <div>
                <h2 className="font-display text-base font-semibold text-[#dfe6f6]">
                  {t('settings.cloudSection.title')}
                </h2>
                <p className="text-xs text-[#8f9bbd]">
                  {t('settings.cloudSection.descPrefix')}{' '}
                  <code className="font-mono text-[#e5c17b]">SilveriumPatterns.json</code>{' '}
                  {t('settings.cloudSection.descSuffix')}
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={syncingCloud}
              onClick={onSyncCloudClick}
              className="inline-flex items-center gap-2 rounded-xl bg-[#e5c17b]/18 border border-[#e5c17b]/40 px-4 py-2 text-xs font-semibold text-[#e5c17b] hover:bg-[#e5c17b]/28 disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingCloud ? 'animate-spin' : ''}`} />
              {t('settings.cloudSection.syncNowBtn')}
            </button>
          </div>

          <input
            type="url"
            value={cloudUrlDraft}
            onChange={(e) => setCloudUrlDraft(e.target.value)}
            placeholder={SILVERIUM_BRANDING.defaultCloudDbUrl}
            className="w-full rounded-xl bg-[#090b14] border border-[#dfe6f6]/12 px-3.5 py-2 font-mono text-xs text-[#dfe6f6] focus:border-[#e5c17b]/55 focus:outline-none"
          />
        </section>

        {/* Section 6: About, Transparency & Creator Attribution */}
        <section className="rounded-2xl bg-gradient-to-br from-[#12172a]/90 via-[#0f1324]/95 to-[#171326]/90 border border-[#e5c17b]/25 p-6 shadow-[0_14px_40px_rgba(4,6,14,0.5)]">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <img
                src={SILVERIUM_BRANDING.appIconUrl}
                alt="Silverium"
                className="h-12 w-12 rounded-2xl border border-[#e5c17b]/45 object-cover shadow-[0_0_20px_rgba(229,193,123,0.2)]"
              />
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-lg font-bold text-[#dfe6f6]">
                    {SILVERIUM_BRANDING.appName}
                  </h2>
                  <span className="rounded-full bg-[#e5c17b]/18 border border-[#e5c17b]/35 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#e5c17b]">
                    v{SILVERIUM_BRANDING.version}
                  </span>
                </div>
                <p className="text-xs text-[#8f9bbd]">
                  {t('settings.aboutSection.craftedLabel', {
                    creator: SILVERIUM_BRANDING.creatorLabel,
                    game: SILVERIUM_BRANDING.gameTitle,
                  })}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setTransparencyOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#12172a] border border-[#e5c17b]/35 px-4 py-2 text-xs font-semibold text-[#e5c17b] hover:bg-[#e5c17b]/15 transition-colors"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {t('settings.aboutSection.changelogBtn', {
                  version: SILVERIUM_BRANDING.version,
                })}
              </button>

              <button
                type="button"
                onClick={openSupportModal}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-4 py-2 text-xs font-semibold text-[#090b14] shadow-[0_4px_16px_rgba(229,193,123,0.25)] hover:brightness-110 transition-all"
              >
                <Heart className="h-3.5 w-3.5 fill-current" />
                {t('settings.aboutSection.supportBtn', {
                  creator: SILVERIUM_BRANDING.creatorName,
                })}
              </button>

              <button
                type="button"
                onClick={() => window.silverium.openExternal(SILVERIUM_BRANDING.githubRepoUrl)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#090b14]/80 border border-[#dfe6f6]/15 px-3.5 py-2 text-xs font-medium text-[#dfe6f6] hover:border-[#e5c17b]/40 hover:text-[#e5c17b] transition-colors"
              >
                {t('settings.aboutSection.githubBtn')}
                <ExternalLink className="h-3 w-3" />
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}