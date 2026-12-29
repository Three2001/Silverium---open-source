import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Compass,
  Copy,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  FolderOpen,
  FolderSearch,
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
  Wrench,
} from 'lucide-react';
import type {
  LaunchTarget,
  LinuxDetectedRunner,
  LinuxRunnerConfig,
  LinuxRunnerType,
  ModdingMode,
  SilveriumConfig,
} from '../../../shared/types';
import { SILVERIUM_BRANDING } from '../../../shared/branding';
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

const PATH_CARDS: PathCardConfig[] = [
  {
    key: 'launcherPath',
    label: 'Silver Palace Official Launcher',
    description:
      'Launcher.exe inside SilverPalaceLauncherGlobal\\<version>\\ — authenticates your login session.',
    isFile: true,
    detectKey: 'launcher',
  },
  {
    key: 'xxmiLauncherExePath',
    label: 'XXMI Launcher Executable',
    description: 'XXMI Launcher.exe for 3DMigoto skin injection once SPMI releases.',
    isFile: true,
    detectKey: 'xxmiLauncherExe',
  },
  {
    key: 'gameClientExePath',
    label: 'Silver Palace Game Client Bootstrapper',
    description: 'SilverPalaceClient.exe (root bootstrapper — requires Official Launcher token).',
    isFile: true,
    detectKey: 'gameClientExe',
  },
  {
    key: 'shippingExePath',
    label: 'Silver Palace Shipping Executable (DX12)',
    description:
      'SilverPalaceClient-Win64-Shipping.exe target monitored for live status & F10 reload.',
    isFile: true,
    detectKey: 'shippingExe',
  },
  {
    key: 'xxmiModsPath',
    label: 'XXMI / SPMI Mods Directory',
    description: 'Active 3DMigoto / XXMI Mods directory where character junctions are deployed.',
    detectKey: 'xxmiMods',
  },
  {
    key: 'ue5PakModsPath',
    label: 'UE5 SilveriumMods (.pak / .utoc / .ucas)',
    description: 'SilverPalace/Binaries/Win64/SilveriumMods folder where active .pak mods are staged.',
    detectKey: 'ue5Paks',
  },
  {
    key: 'win64PluginsPath',
    label: 'Win64 Binaries & Pak Loader Directory',
    description:
      'SilverPalace/Binaries/Win64 directory for winmm.dll, SilveriumRuntime.asi & Win64 plugins.',
    detectKey: 'win64Plugins',
  },
  {
    key: 'ue5ConfigDir',
    label: 'UE5 WindowsClient Config Directory',
    description: 'Saved/Config/WindowsClient folder containing Engine.ini & GameUserSettings.ini.',
    detectKey: 'ue5Config',
  },
  {
    key: 'managedLibraryPath',
    label: 'Installed Mods Storage',
    description: 'Safe folder in AppData where your installed mods and backups are kept.',
    detectKey: 'managedLibrary',
  },
];

const LAUNCH_TARGET_OPTIONS: Array<{
  id: LaunchTarget;
  title: string;
  subtitle: string;
  badge?: string;
}> = [
  {
    id: 'auto',
    title: 'Smart Launch (Auto)',
    subtitle:
      'Wakes Official Launcher (deploying SilveriumRuntime.asi in Hybrid mode) and switches to XXMI once SPMI is installed.',
    badge: 'Recommended',
  },
  {
    id: 'launcher',
    title: 'Official Launcher',
    subtitle: 'Opens or restores SilverPalaceLauncherGlobal\\Launcher.exe for authenticated login.',
  },
  {
    id: 'epic',
    title: 'Epic Games Store',
    subtitle:
      'Launches Silver Palace through Epic Games Launcher (Windows) or Heroic Games Launcher (Linux) with Pak Loader armed.',
  },
  {
    id: 'xxmi',
    title: 'XXMI Launcher',
    subtitle: 'Launches XXMI Launcher.exe (--nogui --xxmi SPMI) for 3DMigoto shader & model mods.',
  },
  {
    id: 'client',
    title: 'Direct Client (Advanced)',
    subtitle:
      'Runs SilverPalaceClient.exe directly — closes immediately unless passed a live session token.',
    badge: 'Token Required',
  },
];

const LINUX_RUNNER_OPTIONS: Array<{
  id: LinuxRunnerType;
  label: string;
  hint: string;
}> = [
  { id: 'auto', label: 'Auto (Recommended)', hint: 'Picks Proton / UMU / Bottles / Lutris / Wine automatically' },
  { id: 'steam', label: 'Steam / Proton', hint: 'Runs via Proton binary or Steam AppID' },
  { id: 'umu', label: 'UMU Launcher', hint: 'Runs via umu-run with Proton' },
  { id: 'lutris', label: 'Lutris', hint: 'Runs via Lutris slug or Lutris Wine prefix' },
  { id: 'heroic', label: 'Heroic', hint: 'Runs inside Heroic prefix with Proton / Wine' },
  { id: 'bottles', label: 'Bottles', hint: 'Runs via bottles-cli (native or Flatpak)' },
  { id: 'wine', label: 'System Wine', hint: 'Runs directly via wine / wine64' },
  { id: 'custom', label: 'Custom Command', hint: 'Use a custom shell command with {exe} {args}' },
];

export function SettingsView() {
  const {
    t,
    config,
    updateConfig,
    gameStatus,
    refreshLibrary,
    handleSetModdingMode,
    handleDeployPakRuntime,
    handleFullRepair,
    handleSyncCloudDb,
    openSupportModal,
    setTransparencyOpen,
    notify,
  } = useApp();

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
  const [discordIdDraft, setDiscordIdDraft] = useState('');
  const [linuxRunnerDraft, setLinuxRunnerDraft] = useState<LinuxRunnerConfig>({
    runnerType: 'auto',
  });
  const [detecting, setDetecting] = useState(false);
  const [locatingRoot, setLocatingRoot] = useState(false);
  const [savingPaths, setSavingPaths] = useState(false);
  const [generatingFolders, setGeneratingFolders] = useState(false);
  const [switchingMode, setSwitchingMode] = useState(false);
  const [runningRepair, setRunningRepair] = useState(false);
  const [syncingCloud, setSyncingCloud] = useState(false);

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
    setDiscordIdDraft(cfg.discordClientId || '');
    setLinuxRunnerDraft({
      runnerType: cfg.linuxRunner?.runnerType || 'auto',
      winePrefix: cfg.linuxRunner?.winePrefix || '',
      protonOrWineBinary: cfg.linuxRunner?.protonOrWineBinary || '',
      steamAppId: cfg.linuxRunner?.steamAppId || '',
      lutrisSlug: cfg.linuxRunner?.lutrisSlug || '',
      bottlesName: cfg.linuxRunner?.bottlesName || '',
      customLaunchCommand: cfg.linuxRunner?.customLaunchCommand || '',
      extraEnv: cfg.linuxRunner?.extraEnv || '',
    });
  };

  useEffect(() => {
    if (!config) return;
    applyConfigToDrafts(config);
  }, [config]);

  const handleBrowsePath = async (card: PathCardConfig) => {
    try {
      const selected = card.isFile
        ? await window.silverium.selectExecutable(`Select ${card.label}`, pathDrafts[card.key])
        : await window.silverium.selectFolder(`Select ${card.label}`);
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
      notify(`Updated ${card.label}.`, 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Could not open file browser.', 'error');
    }
  };

  const handleLocateGameRoot = async () => {
    setLocatingRoot(true);
    try {
      const updated = await window.silverium.locateGameRoot();
      if (!updated) return;
      await updateConfig(updated);
      applyConfigToDrafts(updated);
      const freshStatus = await window.silverium.getGameStatus();
      if (freshStatus?.pathsDetected?.shippingExe) {
        notify(
          'Located Silver Palace installation and populated Client, Shipping, SilveriumMods, Win64 & Config paths!',
          'success'
        );
      } else {
        notify(
          'SilverPalaceClient-Win64-Shipping.exe was not found in that folder. Select the folder containing SilverPalaceClient.exe or SilverPalace\\Binaries\\Win64.',
          'warning'
        );
      }
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Could not locate game folder.', 'error');
    } finally {
      setLocatingRoot(false);
    }
  };

  const handleSaveAllPaths = async () => {
    setSavingPaths(true);
    try {
      await updateConfig({ ...pathDrafts });
      notify('Saved Silver Palace path configuration.', 'success');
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
        notify('Auto-detected Silver Palace installation & mod directories.', 'success');
      }
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Path auto-detection failed.', 'error');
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
          ? `Created ${res.created} categorized Silver Palace folders in ${res.basePath}`
          : `All categorized character folders are up to date in ${res.basePath}`,
        'success'
      );
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to generate folders.', 'error');
    } finally {
      setGeneratingFolders(false);
    }
  };

  const handleOpenFolder = async (targetPath: string) => {
    if (!targetPath.trim()) {
      notify('Path is empty.', 'warning');
      return;
    }
    try {
      await window.silverium.openPath(targetPath);
    } catch {
      notify(
        isLinux ? 'Could not open path in file manager.' : 'Could not open path in Windows Explorer.',
        'error'
      );
    }
  };

  const handleSaveLinuxRunner = async (override?: LinuxRunnerConfig) => {
    const next = override || linuxRunnerDraft;
    setLinuxRunnerDraft(next);
    await updateConfig({ linuxRunner: next });
    notify('Saved Linux Wine/Proton runner configuration.', 'success');
  };

  const handleApplyDetectedRunner = async (runner: LinuxDetectedRunner) => {
    const next: LinuxRunnerConfig = {
      ...linuxRunnerDraft,
      runnerType: runner.type,
      ...(runner.binaryPath && runner.binaryPath !== 'flatpak'
        ? { protonOrWineBinary: runner.binaryPath }
        : {}),
      ...(runner.prefixPath ? { winePrefix: runner.prefixPath } : {}),
      ...(runner.lutrisSlug ? { lutrisSlug: runner.lutrisSlug } : {}),
      ...(runner.bottlesName ? { bottlesName: runner.bottlesName } : {}),
      ...(runner.steamAppId ? { steamAppId: runner.steamAppId } : {}),
    };
    await handleSaveLinuxRunner(next);
  };

  const handleBrowseLinuxPrefix = async () => {
    const selected = await window.silverium.selectFolder('Select Wine / Proton Prefix (contains drive_c)');
    if (!selected) return;
    const next = { ...linuxRunnerDraft, winePrefix: selected };
    await handleSaveLinuxRunner(next);
  };

  const handleBrowseLinuxBinary = async () => {
    const selected = await window.silverium.selectExecutable(
      'Select Proton, Wine, or umu-run Binary',
      linuxRunnerDraft.protonOrWineBinary
    );
    if (!selected) return;
    const next = { ...linuxRunnerDraft, protonOrWineBinary: selected };
    await handleSaveLinuxRunner(next);
  };

  const isLinux = gameStatus.platform === 'linux';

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

  return (
    <div className="h-full overflow-y-auto bg-[#090b14] px-6 py-6">
      <div className="mx-auto max-w-5xl space-y-6 pb-8">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#dfe6f6]/10 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[rgba(var(--accent-rgb),0.12)] border border-[rgba(var(--accent-rgb),0.3)] text-[var(--brass-accent)]">
              <Settings2 className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-serif text-xl font-semibold tracking-wide text-[#dfe6f6]">
                Settings &amp; Silver Palace Architecture
              </h1>
              <p className="text-xs text-[#8f9bbd]">
                Configure Silver Palace 1.0.1.11+ paths, Modding Modes, Smart Launch, In-Game
                Overlay, Discord RPC, and Cloud DB.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={locatingRoot}
              onClick={handleLocateGameRoot}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-4 py-2 text-xs font-semibold text-[#090b14] shadow-[0_4px_14px_rgba(229,193,123,0.22)] hover:brightness-110 disabled:opacity-60 transition-all"
              title="Pick your Silver Palace install folder (e.g. D:\Silver Palace) to populate all game paths in 1 click"
            >
              {locatingRoot ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Compass className="h-3.5 w-3.5" />
              )}
              Locate Game Folder (1-Click)
            </button>

            <button
              type="button"
              disabled={runningRepair}
              onClick={async () => {
                setRunningRepair(true);
                try {
                  await handleFullRepair();
                } finally {
                  setRunningRepair(false);
                }
              }}
              title={t('fullRepairDesc')}
              className="inline-flex items-center gap-2 rounded-xl bg-[var(--bg-surface)]/88 border border-[rgba(var(--accent-rgb),0.45)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-bright)] hover:bg-[rgba(var(--accent-rgb),0.18)] disabled:opacity-60 transition-colors"
            >
              {runningRepair ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Wrench className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
              )}
              {runningRepair ? t('fullRepairRunning') : t('fullRepairBtn')}
            </button>

            <button
              type="button"
              disabled={detecting}
              onClick={handleDetectPaths}
              className="inline-flex items-center gap-2 rounded-xl bg-[rgba(var(--accent-rgb),0.15)] border border-[rgba(var(--accent-rgb),0.4)] px-3.5 py-2 text-xs font-semibold text-[var(--brass-accent)] hover:bg-[rgba(var(--accent-rgb),0.25)] disabled:opacity-60 transition-colors"
            >
              {detecting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Wand2 className="h-3.5 w-3.5" />
              )}
              Re-Detect All Paths
            </button>

            <button
              type="button"
              disabled={savingPaths}
              onClick={handleSaveAllPaths}
              className="inline-flex items-center gap-2 rounded-xl bg-[#12172a] border border-[#dfe6f6]/15 px-3.5 py-2 text-xs font-semibold text-[#dfe6f6] hover:border-[rgba(var(--accent-rgb),0.45)] hover:text-[var(--brass-accent)] disabled:opacity-60 transition-all"
            >
              {savingPaths ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Save Paths
            </button>
          </div>
        </div>

        {/* Section 1: Game & Mod Loader Paths */}
        <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-6 shadow-[0_14px_40px_rgba(4,6,14,0.45)] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <HardDrive className="h-4 w-4 text-[var(--brass-accent)]" />
              <h2 className="font-serif text-base font-semibold text-[#dfe6f6]">
                Game &amp; Mod Loader Paths
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[11px] text-[#8f9bbd]">
                {isLinux
                  ? 'Tip: Game inside a Wine/Proton prefix or ~/Games? Click '
                  : 'Tip: Installed on D:\\ or E:\\? Click '}
                <strong className="text-[var(--brass-accent)]">Locate Game Folder (1-Click)</strong> above.
              </span>
              <button
                type="button"
                disabled={generatingFolders}
                onClick={handleGenerateFolders}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#090b14]/80 border border-[#dfe6f6]/15 px-2.5 py-1 text-[11px] font-medium text-[#dfe6f6] hover:border-[rgba(var(--accent-rgb),0.45)] hover:text-[var(--brass-accent)] transition-colors disabled:opacity-50"
              >
                {generatingFolders ? (
                  <Loader2 className="h-3 w-3 animate-spin text-[var(--brass-accent)]" />
                ) : (
                  <Sparkles className="h-3 w-3 text-[var(--brass-accent)]" />
                )}
                Generate Character Folders
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {PATH_CARDS.map((card) => {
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
                        {detected ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 border border-emerald-400/25 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                            <CheckCircle2 className="h-2.5 w-2.5" />
                            Verified
                          </span>
                        ) : value ? (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium border ${
                              card.key === 'xxmiLauncherExePath'
                                ? 'bg-slate-500/12 border-slate-400/25 text-slate-300'
                                : 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                            }`}
                          >
                            {card.key === 'xxmiLauncherExePath' ? 'Optional' : 'Not Found'}
                          </span>
                        ) : null}
                      </div>
                      <p className="text-[11px] text-[#8f9bbd]">{card.description}</p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleBrowsePath(card)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#12172a] border border-[#dfe6f6]/15 px-2.5 py-1.5 text-[11px] font-medium text-[#dfe6f6] hover:border-[rgba(var(--accent-rgb),0.45)] hover:text-[var(--brass-accent)] transition-colors"
                      >
                        {card.isFile ? (
                          <>
                            <FileCode2 className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
                            Browse .exe
                          </>
                        ) : (
                          <>
                            <FolderSearch className="h-3.5 w-3.5" />
                            Browse Folder
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenFolder(value)}
                        title={isLinux ? 'Open in File Manager' : 'Open in Windows Explorer'}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#12172a] border border-[#dfe6f6]/15 px-2.5 py-1.5 text-[11px] font-medium text-[#8f9bbd] hover:text-[#dfe6f6] transition-colors"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        Open
                      </button>
                    </div>
                  </div>

                  <input
                    type="text"
                    value={value}
                    onChange={(e) =>
                      setPathDrafts((prev) => ({ ...prev, [card.key]: e.target.value }))
                    }
                    placeholder="Path not set..."
                    className="w-full rounded-lg bg-[#12172a]/90 border border-[#dfe6f6]/12 px-3 py-1.5 font-mono text-xs text-[#dfe6f6] placeholder:text-[#8f9bbd]/50 focus:border-[rgba(var(--accent-rgb),0.55)] focus:outline-none"
                  />
                </div>
              );
            })}
          </div>
        </section>

        {/* Section 2: Modding Mode, Native Pak Loader & Launch Behavior */}
        <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-6 shadow-[0_14px_40px_rgba(4,6,14,0.45)] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Rocket className="h-4 w-4 text-[var(--brass-accent)]" />
              <h2 className="font-serif text-base font-semibold text-[#dfe6f6]">
                Modding Mode &amp; Game Launch Behavior
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={moddingMode !== 'hybrid'}
                onClick={() => void handleDeployPakRuntime()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#090b14]/80 border border-[rgba(var(--accent-rgb),0.35)] px-3 py-1 text-[11px] font-semibold text-[var(--brass-accent)] hover:bg-[rgba(var(--accent-rgb),0.15)] transition-colors disabled:opacity-40"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Refresh Pak Loader
              </button>

              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold border ${
                  spmiReady
                    ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                    : 'bg-amber-500/15 border-amber-400/30 text-amber-200'
                }`}
              >
                {spmiReady
                  ? 'XXMI SPMI Installed'
                  : 'SPMI Pending — Smart Launch wakes Official Launcher'}
              </span>
            </div>
          </div>

          {/* Modding Mode Selector */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {(
              [
                {
                  id: 'safe',
                  title: 'Safe / Vanilla Mode',
                  badge: '0 Files on Disk',
                  desc: 'Withdraws all .pak, .asi, and XXMI files from disk while remembering your enabled loadout.',
                },
                {
                  id: 'hybrid',
                  title: 'Hybrid Mode (Default)',
                  badge: 'Pak + IoStore + XXMI',
                  desc: 'Stages .pak/.utoc/.ucas into SilveriumMods with winmm.dll + SilveriumRuntime.asi alongside XXMI.',
                },
                {
                  id: 'xxmi-only',
                  title: 'XXMI-Only Mode',
                  badge: '3DMigoto Only',
                  desc: 'Deploys only XXMI shader/model junctions and withdraws UE5 .pak and Win64 .asi files.',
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
                      ? 'bg-[rgba(var(--accent-rgb),0.12)] border-[rgba(var(--accent-rgb),0.55)]'
                      : 'bg-[#090b14]/70 border-[#dfe6f6]/10 hover:border-[#dfe6f6]/25'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#dfe6f6]">{m.title}</span>
                    <span className="rounded-full bg-[rgba(var(--accent-rgb),0.15)] border border-[rgba(var(--accent-rgb),0.3)] px-2 py-0.5 text-[9px] font-mono text-[var(--brass-accent)]">
                      {m.badge}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] text-[#8f9bbd] leading-relaxed">{m.desc}</p>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {LAUNCH_TARGET_OPTIONS.map((opt) => {
              const active = preferredLaunchTarget === opt.id;
              const badge =
                opt.id === 'epic' && gameStatus.epicDetected ? 'Epic Detected' : opt.badge;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateConfig({ preferredLaunchTarget: opt.id })}
                  className={`flex flex-col items-start rounded-xl border p-4 text-left transition-all ${
                    active
                      ? 'bg-[rgba(var(--accent-rgb),0.12)] border-[rgba(var(--accent-rgb),0.55)]'
                      : 'bg-[#090b14]/70 border-[#dfe6f6]/10 hover:border-[#dfe6f6]/25'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#dfe6f6]">{opt.title}</span>
                    {badge && (
                      <span className="rounded-full bg-[rgba(var(--accent-rgb),0.18)] border border-[rgba(var(--accent-rgb),0.35)] px-2 py-0.5 text-[10px] font-medium text-[var(--brass-accent)]">
                        {badge}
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
                <Terminal className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
                Custom UE5 Launch Arguments (Optional)
              </div>
              <button
                type="button"
                onClick={() => {
                  void updateConfig({ customLaunchArgs: launchArgsDraft.trim() });
                  notify('Saved custom launch arguments.', 'success');
                }}
                className="rounded-lg bg-[#12172a] border border-[#dfe6f6]/15 px-3 py-1 text-[11px] font-semibold text-[var(--brass-accent)] hover:border-[rgba(var(--accent-rgb),0.45)] transition-colors"
              >
                Save Args
              </button>
            </div>
            <input
              type="text"
              value={launchArgsDraft}
              onChange={(e) => setLaunchArgsDraft(e.target.value)}
              placeholder="e.g. -fileopenlog -dx12"
              className="w-full rounded-lg bg-[#12172a]/90 border border-[#dfe6f6]/12 px-3 py-1.5 font-mono text-xs text-[#dfe6f6] placeholder:text-[#8f9bbd]/50 focus:border-[rgba(var(--accent-rgb),0.55)] focus:outline-none"
            />
          </div>
        </section>

        {/* Section 2B (Linux): Wine / Proton Runner Integration */}
        {isLinux && (
          <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[rgba(var(--accent-rgb),0.25)] p-6 shadow-[0_14px_40px_rgba(4,6,14,0.45)] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Cpu className="h-4 w-4 text-[var(--brass-accent)]" />
                <div>
                  <h2 className="font-serif text-base font-semibold text-[#dfe6f6]">
                    Linux Wine &amp; Proton Runner
                  </h2>
                  <p className="text-[11px] text-[#8f9bbd]">
                    Silverium automatically injects{' '}
                    <code className="font-mono text-[var(--brass-accent)]">WINEDLLOVERRIDES=&quot;winmm=n,b&quot;</code>{' '}
                    when launching via Proton, Wine, UMU, or Custom runners in Modded mode.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleSaveLinuxRunner()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[rgba(var(--accent-rgb),0.18)] border border-[rgba(var(--accent-rgb),0.4)] px-3.5 py-1.5 text-xs font-semibold text-[var(--brass-accent)] hover:bg-[rgba(var(--accent-rgb),0.28)] transition-colors"
              >
                <Save className="h-3.5 w-3.5" />
                Save Runner
              </button>
            </div>

            {gameStatus.detectedRunners && gameStatus.detectedRunners.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-[#8f9bbd]">
                  Detected on this machine (click to apply):
                </div>
                <div className="flex flex-wrap gap-2">
                  {gameStatus.detectedRunners.map((runner) => (
                    <button
                      key={runner.id}
                      type="button"
                      onClick={() => void handleApplyDetectedRunner(runner)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe6f6]/15 bg-[#090b14]/80 px-2.5 py-1 text-[11px] font-medium text-[#dfe6f6] hover:border-[rgba(var(--accent-rgb),0.55)] hover:text-[var(--brass-accent)] transition-colors"
                    >
                      <Sparkles className="h-3 w-3 text-[var(--brass-accent)]" />
                      <span>{runner.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {LINUX_RUNNER_OPTIONS.map((opt) => {
                const active = (linuxRunnerDraft.runnerType || 'auto') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    title={opt.hint}
                    onClick={() =>
                      setLinuxRunnerDraft((prev) => ({ ...prev, runnerType: opt.id }))
                    }
                    className={`rounded-xl border px-3 py-2 text-left transition-all ${
                      active
                        ? 'bg-[rgba(var(--accent-rgb),0.14)] border-[rgba(var(--accent-rgb),0.55)] text-[var(--accent-bright)]'
                        : 'bg-[#090b14]/70 border-[#dfe6f6]/10 text-[#9BA3B5] hover:border-[#dfe6f6]/25 hover:text-[#dfe6f6]'
                    }`}
                  >
                    <div className="text-xs font-semibold">{opt.label}</div>
                    <div className="mt-0.5 line-clamp-1 text-[10px] opacity-75">{opt.hint}</div>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#dfe6f6]">WINEPREFIX</span>
                  <button
                    type="button"
                    onClick={() => void handleBrowseLinuxPrefix()}
                    className="inline-flex items-center gap-1 rounded-md bg-[#12172a] border border-[#dfe6f6]/15 px-2 py-1 text-[10px] text-[#dfe6f6] hover:border-[rgba(var(--accent-rgb),0.45)]"
                  >
                    <FolderSearch className="h-3 w-3" />
                    Browse
                  </button>
                </div>
                <input
                  type="text"
                  value={linuxRunnerDraft.winePrefix || ''}
                  onChange={(e) =>
                    setLinuxRunnerDraft((prev) => ({ ...prev, winePrefix: e.target.value }))
                  }
                  placeholder="Auto-inferred from game folder (e.g. ~/.local/share/Steam/.../pfx)"
                  className="w-full rounded-lg bg-[#12172a]/90 border border-[#dfe6f6]/12 px-2.5 py-1.5 font-mono text-xs text-[#dfe6f6] placeholder:text-[#8f9bbd]/50 focus:border-[rgba(var(--accent-rgb),0.55)] focus:outline-none"
                />
              </div>

              <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#dfe6f6]">
                    Proton / Wine / umu-run Binary
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleBrowseLinuxBinary()}
                    className="inline-flex items-center gap-1 rounded-md bg-[#12172a] border border-[#dfe6f6]/15 px-2 py-1 text-[10px] text-[#dfe6f6] hover:border-[rgba(var(--accent-rgb),0.45)]"
                  >
                    <FileCode2 className="h-3 w-3 text-[var(--brass-accent)]" />
                    Browse
                  </button>
                </div>
                <input
                  type="text"
                  value={linuxRunnerDraft.protonOrWineBinary || ''}
                  onChange={(e) =>
                    setLinuxRunnerDraft((prev) => ({ ...prev, protonOrWineBinary: e.target.value }))
                  }
                  placeholder="Optional override (auto-detects GE-Proton / Proton / wine)"
                  className="w-full rounded-lg bg-[#12172a]/90 border border-[#dfe6f6]/12 px-2.5 py-1.5 font-mono text-xs text-[#dfe6f6] placeholder:text-[#8f9bbd]/50 focus:border-[rgba(var(--accent-rgb),0.55)] focus:outline-none"
                />
              </div>

              {linuxRunnerDraft.runnerType === 'steam' && (
                <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3 space-y-1.5">
                  <span className="text-xs font-semibold text-[#dfe6f6]">
                    Steam AppID (Optional, leave blank to launch Proton directly)
                  </span>
                  <input
                    type="text"
                    value={linuxRunnerDraft.steamAppId || ''}
                    onChange={(e) =>
                      setLinuxRunnerDraft((prev) => ({ ...prev, steamAppId: e.target.value }))
                    }
                    placeholder="e.g. non-Steam shortcut AppID"
                    className="w-full rounded-lg bg-[#12172a]/90 border border-[#dfe6f6]/12 px-2.5 py-1.5 font-mono text-xs text-[#dfe6f6] placeholder:text-[#8f9bbd]/50 focus:border-[rgba(var(--accent-rgb),0.55)] focus:outline-none"
                  />
                </div>
              )}

              {linuxRunnerDraft.runnerType === 'lutris' && (
                <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3 space-y-1.5">
                  <span className="text-xs font-semibold text-[#dfe6f6]">Lutris Game Slug</span>
                  <input
                    type="text"
                    value={linuxRunnerDraft.lutrisSlug || ''}
                    onChange={(e) =>
                      setLinuxRunnerDraft((prev) => ({ ...prev, lutrisSlug: e.target.value }))
                    }
                    placeholder="e.g. silver-palace"
                    className="w-full rounded-lg bg-[#12172a]/90 border border-[#dfe6f6]/12 px-2.5 py-1.5 font-mono text-xs text-[#dfe6f6] placeholder:text-[#8f9bbd]/50 focus:border-[rgba(var(--accent-rgb),0.55)] focus:outline-none"
                  />
                </div>
              )}

              {linuxRunnerDraft.runnerType === 'bottles' && (
                <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3 space-y-1.5">
                  <span className="text-xs font-semibold text-[#dfe6f6]">Bottle Name</span>
                  <input
                    type="text"
                    value={linuxRunnerDraft.bottlesName || ''}
                    onChange={(e) =>
                      setLinuxRunnerDraft((prev) => ({ ...prev, bottlesName: e.target.value }))
                    }
                    placeholder="e.g. SilverPalace"
                    className="w-full rounded-lg bg-[#12172a]/90 border border-[#dfe6f6]/12 px-2.5 py-1.5 font-mono text-xs text-[#dfe6f6] placeholder:text-[#8f9bbd]/50 focus:border-[rgba(var(--accent-rgb),0.55)] focus:outline-none"
                  />
                </div>
              )}

              {linuxRunnerDraft.runnerType === 'custom' && (
                <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3 space-y-1.5 md:col-span-2">
                  <span className="text-xs font-semibold text-[#dfe6f6]">
                    Custom Launch Command (supports {'{exe}'} and {'{args}'})
                  </span>
                  <input
                    type="text"
                    value={linuxRunnerDraft.customLaunchCommand || ''}
                    onChange={(e) =>
                      setLinuxRunnerDraft((prev) => ({
                        ...prev,
                        customLaunchCommand: e.target.value,
                      }))
                    }
                    placeholder="e.g. gamemoderun umu-run {exe} {args}"
                    className="w-full rounded-lg bg-[#12172a]/90 border border-[#dfe6f6]/12 px-2.5 py-1.5 font-mono text-xs text-[#dfe6f6] placeholder:text-[#8f9bbd]/50 focus:border-[rgba(var(--accent-rgb),0.55)] focus:outline-none"
                  />
                </div>
              )}

              <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3 space-y-1.5 md:col-span-2">
                <span className="text-xs font-semibold text-[#dfe6f6]">
                  Extra Environment Variables (Optional, KEY=VALUE)
                </span>
                <input
                  type="text"
                  value={linuxRunnerDraft.extraEnv || ''}
                  onChange={(e) =>
                    setLinuxRunnerDraft((prev) => ({ ...prev, extraEnv: e.target.value }))
                  }
                  placeholder="e.g. PROTON_ENABLE_WAYLAND=1 MANGOHUD=1"
                  className="w-full rounded-lg bg-[#12172a]/90 border border-[#dfe6f6]/12 px-2.5 py-1.5 font-mono text-xs text-[#dfe6f6] placeholder:text-[#8f9bbd]/50 focus:border-[rgba(var(--accent-rgb),0.55)] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[rgba(var(--accent-rgb),0.25)] bg-[#e5c17b]/[0.07] px-3.5 py-2.5 text-xs">
              <div className="text-[#dfe6f6]">
                <span className="font-semibold text-[var(--brass-accent)]">Launching directly from Steam UI?</span>{' '}
                Paste into Steam Launch Options:{' '}
                <code className="rounded bg-[#090b14] px-1.5 py-0.5 font-mono text-[11px] text-[var(--accent-bright)]">
                  WINEDLLOVERRIDES=&quot;winmm=n,b&quot; %command%
                </code>
              </div>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText('WINEDLLOVERRIDES="winmm=n,b" %command%');
                  notify('Copied Steam Launch Options to clipboard.', 'success');
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-[#12172a] border border-[rgba(var(--accent-rgb),0.35)] px-2.5 py-1 text-[11px] font-semibold text-[var(--brass-accent)] hover:bg-[rgba(var(--accent-rgb),0.15)]"
              >
                <Copy className="h-3 w-3" />
                Copy
              </button>
            </div>
          </section>
        )}

        {/* Section 3: In-Game Overlay HUD & Discord Rich Presence */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Overlay HUD Card */}
          <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-6 shadow-[0_14px_40px_rgba(4,6,14,0.45)] space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Layers className="h-4 w-4 text-[var(--brass-accent)]" />
                <h2 className="font-serif text-base font-semibold text-[#dfe6f6]">
                  In-Game Overlay HUD
                </h2>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={overlayEnabled}
                onClick={() => updateConfig({ overlayEnabled: !overlayEnabled })}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  overlayEnabled ? 'bg-[var(--brass-accent)]' : 'bg-[#1f2947]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-[#090b14] transition-transform ${
                    overlayEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <p className="text-xs text-[#8f9bbd]">
              Toggle mods, switch `.ini` variants, and reload skins directly over Silver Palace
              (Borderless Windowed) without Alt-Tabbing.
            </p>

            <div className="space-y-3 rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#dfe6f6]">Global Hotkey</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={overlayHotkeyDraft}
                    onChange={(e) => setOverlayHotkeyDraft(e.target.value)}
                    placeholder="+"
                    className="w-36 rounded-lg bg-[#12172a] border border-[#dfe6f6]/15 px-2.5 py-1 text-center font-mono text-xs font-semibold text-[var(--brass-accent)] focus:border-[rgba(var(--accent-rgb),0.6)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean = overlayHotkeyDraft.trim() || '+';
                      setOverlayHotkeyDraft(clean);
                      void updateConfig({ overlayHotkey: clean });
                      notify(`Overlay hotkey set to ${clean}.`, 'success');
                    }}
                    className="rounded-lg bg-[#12172a] border border-[#dfe6f6]/15 px-2.5 py-1 text-[11px] font-semibold text-[#dfe6f6] hover:border-[rgba(var(--accent-rgb),0.45)] hover:text-[var(--brass-accent)]"
                  >
                    Bind
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#8f9bbd]">HUD Opacity</span>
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
                <h2 className="font-serif text-base font-semibold text-[#dfe6f6]">
                  Discord Rich Presence
                </h2>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={discordRpcEnabled}
                onClick={() => updateConfig({ discordRpcEnabled: !discordRpcEnabled })}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  discordRpcEnabled ? 'bg-[var(--brass-accent)]' : 'bg-[#1f2947]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-[#090b14] transition-transform ${
                    discordRpcEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <p className="text-xs text-[#8f9bbd]">
              Displays your active Silver Palace session and enabled mod count on Discord via local
              IPC pipe (zero external telemetry).
            </p>

            <div className="space-y-2.5 rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#dfe6f6]">Local Discord IPC Status</span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold border ${
                    gameStatus.rpcConnected
                      ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                      : discordRpcEnabled
                        ? 'bg-amber-500/12 border-amber-400/30 text-amber-200'
                        : 'bg-rose-500/10 border-rose-400/25 text-rose-300'
                  }`}
                >
                  {gameStatus.rpcConnected
                    ? 'Connected to Discord'
                    : discordRpcEnabled
                      ? 'Waiting / Check App ID'
                      : 'Disabled'}
                </span>
              </div>

              {discordRpcEnabled && !gameStatus.rpcConnected && gameStatus.rpcError && (
                <p className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-2.5 py-1.5 text-[11px] leading-relaxed text-amber-200">
                  {gameStatus.rpcError}
                </p>
              )}

              <div className="space-y-1 pt-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#8f9bbd]">Discord Application ID</span>
                  <button
                    type="button"
                    onClick={() =>
                      window.silverium.openExternal('https://discord.com/developers/applications')
                    }
                    className="inline-flex items-center gap-1 text-[#a884f3] hover:underline"
                  >
                    Developer Portal
                    <ExternalLink className="h-2.5 w-2.5" />
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={discordIdDraft}
                    onChange={(e) => setDiscordIdDraft(e.target.value)}
                    placeholder={SILVERIUM_BRANDING.discordClientId}
                    className="flex-1 rounded-lg bg-[#12172a] border border-[#dfe6f6]/15 px-2.5 py-1 font-mono text-xs text-[#dfe6f6] placeholder:text-[#8f9bbd]/50 focus:border-[rgba(var(--accent-rgb),0.6)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const clean = discordIdDraft.trim();
                      await updateConfig({ discordClientId: clean });
                      notify(
                        clean
                          ? `Saved Discord Application ID (${clean}) — reconnecting RPC.`
                          : 'Reset to default Discord Application ID.',
                        'success'
                      );
                    }}
                    className="rounded-lg bg-[#12172a] border border-[#dfe6f6]/15 px-2.5 py-1 text-[11px] font-semibold text-[var(--brass-accent)] hover:border-[rgba(var(--accent-rgb),0.45)]"
                  >
                    Save ID
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* Section 4: Deployment Method & NSFW Controls */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-6 shadow-[0_14px_40px_rgba(4,6,14,0.45)] space-y-4">
            <div className="flex items-center gap-2.5">
              <Shield className="h-4 w-4 text-[var(--brass-accent)]" />
              <h2 className="font-serif text-base font-semibold text-[#dfe6f6]">
                Mod Deployment Method
              </h2>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => updateConfig({ deployMethod: 'junction' })}
                className={`w-full rounded-xl border p-4 text-left transition-all ${
                  deployMethod === 'junction'
                    ? 'bg-[rgba(var(--accent-rgb),0.12)] border-[rgba(var(--accent-rgb),0.5)]'
                    : 'bg-[#090b14]/70 border-[#dfe6f6]/10 hover:border-[#dfe6f6]/25'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[#dfe6f6]">
                    {isLinux ? 'Directory Symlinks (Zero-Copy)' : 'Windows Directory Junctions'}
                  </span>
                  <span className="rounded-full bg-emerald-500/15 border border-emerald-400/30 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                    Recommended • 0 Disk Duplication
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#8f9bbd]">
                  {isLinux
                    ? 'Instant, non-destructive directory symlinks followed seamlessly by Wine/Proton. Keeps your game folder spotless.'
                    : 'Instant, non-destructive NTFS directory junctions without requiring Administrator elevation. Keeps your game folder spotless.'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => updateConfig({ deployMethod: 'disabled-prefix' })}
                className={`w-full rounded-xl border p-4 text-left transition-all ${
                  deployMethod === 'disabled-prefix'
                    ? 'bg-[rgba(var(--accent-rgb),0.12)] border-[rgba(var(--accent-rgb),0.5)]'
                    : 'bg-[#090b14]/70 border-[#dfe6f6]/10 hover:border-[#dfe6f6]/25'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[#dfe6f6]">
                    Classic DISABLED Folder Prefix
                  </span>
                  <span className="rounded-full bg-[#12172a] border border-[#dfe6f6]/15 px-2 py-0.5 text-[10px] text-[#8f9bbd]">
                    3DMigoto Standard
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#8f9bbd]">
                  Toggles mods in-place by renaming folders with the{' '}
                  <code className="font-mono text-[#dfe6f6]/80">DISABLED </code> prefix understood
                  by XXMI.
                </p>
              </button>
            </div>
          </section>

          {/* NSFW Content Filter */}
          <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-6 shadow-[0_14px_40px_rgba(4,6,14,0.45)] space-y-4">
            <div className="flex items-center gap-2.5">
              <EyeOff className="h-4 w-4 text-[var(--brass-accent)]" />
              <h2 className="font-serif text-base font-semibold text-[#dfe6f6]">
                NSFW &amp; Mature Preview Filter
              </h2>
            </div>

            <div className="space-y-2.5">
              {(
                [
                  {
                    id: 'blur',
                    title: 'Blur NSFW Thumbnails (Click to Reveal)',
                    desc: 'Applies frosted-glass blur on mature GameBanana & Library cards until clicked.',
                    icon: EyeOff,
                  },
                  {
                    id: 'hide',
                    title: 'Hide NSFW Mods Completely',
                    desc: 'Filters mature-flagged submissions out of the Discover feed.',
                    icon: Shield,
                  },
                  {
                    id: 'show',
                    title: 'Show All Previews Unfiltered',
                    desc: 'Displays all mod thumbnails without blurring.',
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
                        ? 'bg-[rgba(var(--accent-rgb),0.12)] border-[rgba(var(--accent-rgb),0.5)]'
                        : 'bg-[#090b14]/70 border-[#dfe6f6]/10 hover:border-[#dfe6f6]/25'
                    }`}
                  >
                    <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brass-accent)]" />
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
              <Cloud className="h-4 w-4 text-[var(--brass-accent)]" />
              <div>
                <h2 className="font-serif text-base font-semibold text-[#dfe6f6]">
                  Cloud Roster, Hash Migrations &amp; 1.0.1.11+ Runtime Patterns
                </h2>
                <p className="text-xs text-[#8f9bbd]">
                  Pull new Silver Palace characters, shader hash migrations, and{' '}
                  <code className="font-mono text-[var(--brass-accent)]">SilveriumPatterns.json</code> hook
                  signatures without reinstalling Silverium.
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={syncingCloud}
              onClick={onSyncCloudClick}
              className="inline-flex items-center gap-2 rounded-xl bg-[rgba(var(--accent-rgb),0.18)] border border-[rgba(var(--accent-rgb),0.4)] px-4 py-2 text-xs font-semibold text-[var(--brass-accent)] hover:bg-[rgba(var(--accent-rgb),0.28)] disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingCloud ? 'animate-spin' : ''}`} />
              Sync Cloud DB Now
            </button>
          </div>

          <input
            type="url"
            value={cloudUrlDraft}
            onChange={(e) => setCloudUrlDraft(e.target.value)}
            placeholder={SILVERIUM_BRANDING.defaultCloudDbUrl}
            className="w-full rounded-xl bg-[#090b14] border border-[#dfe6f6]/12 px-3.5 py-2 font-mono text-xs text-[#dfe6f6] focus:border-[rgba(var(--accent-rgb),0.55)] focus:outline-none"
          />
        </section>

        {/* Section 6: About, Transparency & Creator Attribution */}
        <section className="rounded-2xl bg-gradient-to-br from-[#12172a]/90 via-[#0f1324]/95 to-[#171326]/90 border border-[rgba(var(--accent-rgb),0.25)] p-6 shadow-[0_14px_40px_rgba(4,6,14,0.5)]">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <img
                src={SILVERIUM_BRANDING.appIconUrl}
                alt="Silverium"
                className="h-12 w-12 rounded-2xl border border-[rgba(var(--accent-rgb),0.45)] object-cover shadow-[0_0_20px_rgba(229,193,123,0.2)]"
              />
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-serif text-lg font-bold text-[#dfe6f6]">
                    {SILVERIUM_BRANDING.appName}
                  </h2>
                  <span className="rounded-full bg-[rgba(var(--accent-rgb),0.18)] border border-[rgba(var(--accent-rgb),0.35)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--brass-accent)]">
                    v{SILVERIUM_BRANDING.version}
                  </span>
                </div>
                <p className="text-xs text-[#8f9bbd]">
                  Crafted {SILVERIUM_BRANDING.creatorLabel} • Dedicated Mod Manager for{' '}
                  {SILVERIUM_BRANDING.gameTitle}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setTransparencyOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#12172a] border border-[rgba(var(--accent-rgb),0.35)] px-4 py-2 text-xs font-semibold text-[var(--brass-accent)] hover:bg-[rgba(var(--accent-rgb),0.15)] transition-colors"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                View v{SILVERIUM_BRANDING.version} Changelog &amp; Code Transparency
              </button>

              <button
                type="button"
                onClick={openSupportModal}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-4 py-2 text-xs font-semibold text-[#090b14] shadow-[0_4px_16px_rgba(229,193,123,0.25)] hover:brightness-110 transition-all"
              >
                <Heart className="h-3.5 w-3.5 fill-current" />
                Support {SILVERIUM_BRANDING.creatorName} &amp; Community Links
              </button>

              <button
                type="button"
                onClick={() => window.silverium.openExternal(SILVERIUM_BRANDING.githubRepoUrl)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#090b14]/80 border border-[#dfe6f6]/15 px-3.5 py-2 text-xs font-medium text-[#dfe6f6] hover:border-[rgba(var(--accent-rgb),0.4)] hover:text-[var(--brass-accent)] transition-colors"
              >
                GitHub
                <ExternalLink className="h-3 w-3" />
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}