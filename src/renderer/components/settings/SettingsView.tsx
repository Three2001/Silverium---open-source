import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  ExternalLink,
  FolderOpen,
  FolderSearch,
  Globe,
  HardDrive,
  Heart,
  Keyboard,
  Layers,
  Link2,
  Loader2,
  MessageSquare,
  Play,
  RefreshCw,
  Rocket,
  Settings,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import type { LaunchTarget, SilveriumConfig } from '../../../shared/types';
import { SILVERIUM_BRANDING } from '../../../shared/branding';
import { useApp } from '../../state/AppContext';

type PathConfigKey =
  | 'launcherPath'
  | 'gameClientExePath'
  | 'shippingExePath'
  | 'xxmiLauncherExePath'
  | 'xxmiModsPath'
  | 'ue5PakModsPath'
  | 'win64PluginsPath'
  | 'ue5ConfigDir'
  | 'managedLibraryPath';

interface PathCardMeta {
  key: PathConfigKey;
  kind: 'exe' | 'folder';
  label: string;
  description: string;
  structureHint?: string;
  detectedFlag?: 'launcher' | 'shippingExe' | 'xxmiMods' | 'ue5Paks' | 'ue5Config';
}

const PATH_CARDS: PathCardMeta[] = [
  {
    key: 'launcherPath',
    kind: 'exe',
    label: 'Official Silver Palace Launcher',
    description: 'Official Launcher.exe used for game updates, file verification, and repair.',
    detectedFlag: 'launcher',
  },
  {
    key: 'gameClientExePath',
    kind: 'exe',
    label: 'Direct Game Client — SilverPalaceClient.exe',
    description: 'Mod-safe UE5 bootstrapper that launches Silver Palace directly without launcher file checks.',
  },
  {
    key: 'shippingExePath',
    kind: 'exe',
    label: 'UE5 Shipping Binary',
    description: 'SilverPalaceClient-Win64-Shipping.exe used for direct launch fallback & live F10 targeting.',
    detectedFlag: 'shippingExe',
  },
  {
    key: 'xxmiLauncherExePath',
    kind: 'exe',
    label: 'XXMI Launcher.exe',
    description: 'Auto-detected XXMI Launcher executable for 3DMigoto skin mods & direct launch.',
  },
  {
    key: 'xxmiModsPath',
    kind: 'folder',
    label: 'XXMI Mods Directory',
    description: 'Target SPMI Mods folder organized cleanly into character & category subfolders.',
    structureHint: 'XXMI Launcher\\SPMI\\Mods\\Playable Characters\\<Character>',
    detectedFlag: 'xxmiMods',
  },
  {
    key: 'ue5PakModsPath',
    kind: 'folder',
    label: 'UE5 Content\\Paks\\~mods',
    description: 'Unreal Engine 5 pak mod directory (UAC-elevated automatically when required).',
    detectedFlag: 'ue5Paks',
  },
  {
    key: 'win64PluginsPath',
    kind: 'folder',
    label: 'Win64 Plugins (ASI / DLL)',
    description: 'Binaries\\Win64 folder for advanced ASI/DLL engine plugins (official game binaries protected).',
  },
  {
    key: 'ue5ConfigDir',
    kind: 'folder',
    label: 'UE5 Saved Config Directory',
    description: 'Contains Engine.ini for Day-1 Silverium clarity & stutter optimizations.',
    detectedFlag: 'ue5Config',
  },
  {
    key: 'managedLibraryPath',
    kind: 'folder',
    label: 'Silverium Managed Library',
    description: 'Always-writable local vault storing extracted mods, thumbnails, and rollback backups.',
  },
];

const LAUNCH_TARGET_OPTIONS: Array<{
  id: LaunchTarget;
  title: string;
  badge: string;
  description: string;
}> = [
  {
    id: 'auto',
    title: 'Smart Launch (Auto)',
    badge: 'Recommended',
    description: 'Uses Direct Client today and switches to XXMI automatically once SPMI is installed.',
  },
  {
    id: 'client',
    title: 'Direct Client (Mod-Safe)',
    badge: 'Day-1 .pak/.asi',
    description: 'Launches SilverPalaceClient.exe directly, bypassing launcher integrity overwrites.',
  },
  {
    id: 'launcher',
    title: 'Official Launcher',
    badge: 'Updates',
    description: 'Opens Official Launcher.exe with --from-shortcut for patches and game repairs.',
  },
  {
    id: 'xxmi',
    title: 'XXMI / Mod Loader',
    badge: '3DMigoto',
    description: 'Launches XXMI Launcher.exe for 3DMigoto character skins and F10 hot-reload.',
  },
];

function formatRecordedKey(e: React.KeyboardEvent): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null;
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey && e.key !== '+') parts.push('Shift');

  let keyName = e.key;
  if (keyName === ' ') keyName = 'Space';
  else if (keyName === 'Add') keyName = '+';
  else if (keyName.length === 1) keyName = keyName === '+' ? '+' : keyName.toUpperCase();

  parts.push(keyName);
  return parts.join('+');
}

export function SettingsView() {
  const {
    config,
    updateConfig,
    gameStatus,
    handleSyncCloudDb,
    openSupportModal,
    notify,
  } = useApp();

  const [detecting, setDetecting] = useState(false);
  const [locatingRoot, setLocatingRoot] = useState(false);
  const [openingXxmi, setOpeningXxmi] = useState(false);
  const [openingOverlay, setOpeningOverlay] = useState(false);
  const [recordingHotkey, setRecordingHotkey] = useState(false);

  const [launchArgsInput, setLaunchArgsInput] = useState(config?.customLaunchArgs ?? '');
  const [cloudUrlInput, setCloudUrlInput] = useState(
    config?.cloudDbUrl || SILVERIUM_BRANDING.defaultCloudDbUrl
  );
  const [syncingCloud, setSyncingCloud] = useState(false);

  useEffect(() => {
    if (config?.cloudDbUrl !== undefined) {
      setCloudUrlInput(config.cloudDbUrl);
    }
  }, [config?.cloudDbUrl]);

  useEffect(() => {
    if (config?.customLaunchArgs !== undefined) {
      setLaunchArgsInput(config.customLaunchArgs);
    }
  }, [config?.customLaunchArgs]);

  const handleDetectAll = async () => {
    setDetecting(true);
    try {
      const detected = await window.silverium.detectPaths();
      await updateConfig(detected);
      notify('Completed multi-drive Silver Palace path auto-detection.', 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Path detection failed.', 'error');
    } finally {
      setDetecting(false);
    }
  };

  const handleLocateGameRoot = async () => {
    setLocatingRoot(true);
    try {
      const updated = await window.silverium.locateGameRoot();
      if (updated) {
        await updateConfig(updated);
        notify('Located Silver Palace installation and cascaded all game paths.', 'success');
      }
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Could not locate custom game folder.', 'error');
    } finally {
      setLocatingRoot(false);
    }
  };

  const handleBrowsePath = async (meta: PathCardMeta) => {
    try {
      const currentVal = config?.[meta.key] || undefined;
      const chosen =
        meta.kind === 'exe'
          ? await window.silverium.selectExecutable(`Select ${meta.label}`, currentVal)
          : await window.silverium.selectFolder(`Select ${meta.label}`);

      if (chosen) {
        await updateConfig({ [meta.key]: chosen } as Partial<SilveriumConfig>);
        notify(`Updated ${meta.label}.`, 'success');
      }
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Could not open file picker.', 'error');
    }
  };

  const handleOpenPath = async (targetPath: string) => {
    if (!targetPath) {
      notify('No path configured yet.', 'warning');
      return;
    }
    try {
      await window.silverium.openPath(targetPath);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Could not open path in Explorer.', 'error');
    }
  };

  const handleSaveLaunchArgs = async () => {
    await updateConfig({ customLaunchArgs: launchArgsInput.trim() });
    notify('Saved custom launch arguments.', 'success');
  };

  const handleOpenXxmiDirectly = async () => {
    setOpeningXxmi(true);
    try {
      const res = await window.silverium.launchGame('xxmi');
      if (res.ok) {
        notify(res.note || `Opened ${res.launchedExe || 'XXMI Launcher.exe'}.`, 'success');
      } else {
        notify(res.error || 'Could not launch XXMI Launcher.exe.', 'warning');
      }
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to open XXMI Launcher.', 'error');
    } finally {
      setOpeningXxmi(false);
    }
  };

  const handleTestOverlay = async () => {
    setOpeningOverlay(true);
    try {
      await window.silverium.toggleOverlayWindow(true);
      notify('Opened In-Game Transparent Overlay HUD.', 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Could not open overlay HUD.', 'error');
    } finally {
      setOpeningOverlay(false);
    }
  };

  const handleSaveCloudUrl = async () => {
    await updateConfig({ cloudDbUrl: cloudUrlInput.trim() });
    notify('Saved Cloud DB Sync URL.', 'success');
  };

  const handleSyncNow = async () => {
    setSyncingCloud(true);
    try {
      if (cloudUrlInput.trim() !== (config?.cloudDbUrl ?? '')) {
        await updateConfig({ cloudDbUrl: cloudUrlInput.trim() });
      }
      await handleSyncCloudDb();
    } finally {
      setSyncingCloud(false);
    }
  };

  const deployMethod = config?.deployMethod ?? 'junction';
  const preferredLaunchTarget = config?.preferredLaunchTarget ?? 'auto';
  const overlayEnabled = config?.overlayEnabled ?? true;
  const overlayHotkey = config?.overlayHotkey || '+';
  const overlayOpacityPct = Math.round((config?.overlayOpacity ?? 0.9) * 100);
  const discordRpcEnabled = config?.discordRpcEnabled ?? true;

  return (
    <div className="h-full overflow-y-auto bg-[#090b14] px-6 py-6">
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#dfe6f6]/10 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#e5c17b]/12 border border-[#e5c17b]/30 text-[#e5c17b]">
              <Settings className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-serif text-xl font-semibold tracking-wide text-[#dfe6f6]">
                Silverium Configuration & Paths
              </h1>
              <p className="text-xs text-[#8f9bbd]">
                Manage Silver Palace executables, custom drive paths, launch mode, In-Game HUD, and Discord RPC.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={locatingRoot}
              onClick={handleLocateGameRoot}
              className="inline-flex items-center gap-2 rounded-xl bg-[#12172a] border border-[#e5c17b]/35 px-3.5 py-2 text-xs font-semibold text-[#e5c17b] hover:bg-[#e5c17b]/15 disabled:opacity-55 transition-all"
            >
              {locatingRoot ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <HardDrive className="h-3.5 w-3.5" />
              )}
              Locate Game Folder (D:\ / Custom Drive)
            </button>

            <button
              type="button"
              disabled={detecting}
              onClick={handleDetectAll}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-4 py-2 text-xs font-semibold text-[#090b14] shadow-[0_4px_18px_rgba(229,193,123,0.24)] hover:brightness-110 disabled:opacity-55 transition-all"
            >
              {detecting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FolderSearch className="h-3.5 w-3.5" />
              )}
              Re-Detect All Paths
            </button>
          </div>
        </div>

        {/* Section 1: Game & Mod Loader Paths */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-serif text-sm font-semibold uppercase tracking-[0.16em] text-[#e5c17b]">
              Game Executables & Mod Directories
            </h2>
            <span className="text-[11px] text-[#8f9bbd]">
              Supports C:–Z: custom drives • UAC triggers only for protected Program Files
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3">
            {PATH_CARDS.map((card) => {
              const value = config?.[card.key] ?? '';
              const isDetected = card.detectedFlag
                ? Boolean(gameStatus.pathsDetected?.[card.detectedFlag]) || Boolean(value)
                : Boolean(value);

              return (
                <div
                  key={card.key}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 px-4 py-3.5 hover:border-[#dfe6f6]/20 transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="text-sm font-semibold text-[#dfe6f6]">{card.label}</span>
                      <span className="rounded bg-[#090b14]/80 border border-[#dfe6f6]/10 px-1.5 py-0.5 font-mono text-[9px] uppercase text-[#8f9bbd]">
                        {card.kind === 'exe' ? '.exe' : 'folder'}
                      </span>
                      {isDetected ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-400/35 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" />
                          Auto-Detected
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-400/35 px-2.5 py-0.5 text-[10px] font-semibold text-amber-300">
                          <AlertTriangle className="h-3 w-3" />
                          Not Found
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#8f9bbd]">{card.description}</p>
                    {card.structureHint && (
                      <div className="flex items-center gap-1.5 text-[11px] text-[#e5c17b]/90">
                        <span className="text-[#8f9bbd]">Clean layout:</span>
                        <code className="rounded bg-[#e5c17b]/10 border border-[#e5c17b]/25 px-1.5 py-0.5 font-mono text-[10px] text-[#e5c17b]">
                          {card.structureHint}
                        </code>
                      </div>
                    )}
                    <div className="truncate rounded-md bg-[#090b14]/80 border border-[#dfe6f6]/8 px-2.5 py-1 font-mono text-[11px] text-[#dfe6f6]/85">
                      {value || 'Not configured — click Browse or Locate Game Folder'}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleBrowsePath(card)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1a223d] border border-[#dfe6f6]/15 px-3 py-1.5 text-xs font-medium text-[#dfe6f6] hover:border-[#e5c17b]/45 hover:text-[#e5c17b] transition-colors"
                    >
                      <FolderSearch className="h-3.5 w-3.5" />
                      {card.kind === 'exe' ? 'Browse .exe' : 'Browse'}
                    </button>
                    <button
                      type="button"
                      disabled={!value}
                      onClick={() => handleOpenPath(value)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#090b14]/80 border border-[#dfe6f6]/12 px-3 py-1.5 text-xs font-medium text-[#8f9bbd] hover:border-[#dfe6f6]/25 hover:text-[#dfe6f6] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      Open
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Section 2: Game Launch Mode & Arguments */}
        <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Rocket className="h-4 w-4 text-[#e5c17b]" />
              <div>
                <h2 className="font-serif text-base font-semibold text-[#dfe6f6]">
                  Game Launch Mode & Arguments
                </h2>
                <p className="text-xs text-[#8f9bbd]">
                  Choose how the top-bar Launch Game button starts Silver Palace.
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={openingXxmi}
              onClick={handleOpenXxmiDirectly}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1a223d] border border-[#e5c17b]/35 px-3.5 py-1.5 text-xs font-semibold text-[#e5c17b] hover:bg-[#e5c17b]/15 disabled:opacity-50 transition-colors"
            >
              {openingXxmi ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              Open XXMI Launcher Directly
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {LAUNCH_TARGET_OPTIONS.map((opt) => {
              const selected = preferredLaunchTarget === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateConfig({ preferredLaunchTarget: opt.id })}
                  className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-all ${
                    selected
                      ? 'bg-[#e5c17b]/12 border-[#e5c17b]/55'
                      : 'bg-[#090b14]/70 border-[#dfe6f6]/10 hover:border-[#dfe6f6]/25'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#dfe6f6]">{opt.title}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        selected
                          ? 'bg-[#e5c17b]/20 text-[#e5c17b]'
                          : 'bg-[#dfe6f6]/10 text-[#8f9bbd]'
                      }`}
                    >
                      {opt.badge}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[#8f9bbd] leading-relaxed">{opt.description}</p>
                </button>
              );
            })}
          </div>

          {/* Custom Launch Arguments */}
          <div className="flex flex-wrap items-center gap-2.5 border-t border-[#dfe6f6]/10 pt-3.5">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#8f9bbd]">
              <Terminal className="h-3.5 w-3.5 text-[#e5c17b]" />
              Custom Launch Arguments:
            </div>
            <input
              type="text"
              value={launchArgsInput}
              onChange={(e) => setLaunchArgsInput(e.target.value)}
              placeholder="e.g. -dx11 -windowed --nogui"
              className="flex-1 min-w-[220px] rounded-lg bg-[#090b14] border border-[#dfe6f6]/15 px-3 py-1.5 font-mono text-xs text-[#dfe6f6] placeholder:text-[#8f9bbd]/50 focus:border-[#e5c17b]/60 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleSaveLaunchArgs}
              className="rounded-lg bg-[#1a223d] border border-[#dfe6f6]/15 px-3.5 py-1.5 text-xs font-medium text-[#dfe6f6] hover:border-[#e5c17b]/45 hover:text-[#e5c17b] transition-colors"
            >
              Save
            </button>
          </div>
        </section>

        {/* Section 3: In-Game Transparent Overlay (+ HUD) & Discord RPC */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* In-Game Transparent Overlay Card */}
          <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Layers className="mt-0.5 h-4 w-4 text-[#e5c17b]" />
                <div>
                  <h2 className="font-serif text-base font-semibold text-[#dfe6f6]">
                    In-Game Transparent Overlay ({overlayHotkey} HUD)
                  </h2>
                  <p className="text-xs text-[#8f9bbd]">
                    Toggle mods and visual variants directly over Silver Palace without Alt-Tab.
                  </p>
                </div>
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

            {/* Interactive Keybind Recorder */}
            <div className="flex items-center justify-between gap-3 rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 px-3.5 py-2.5">
              <div className="flex items-center gap-2 text-xs text-[#8f9bbd]">
                <Keyboard className="h-3.5 w-3.5 text-[#e5c17b]" />
                <span>Overlay Toggle Hotkey</span>
              </div>
              <button
                type="button"
                onClick={() => setRecordingHotkey((v) => !v)}
                onBlur={() => setRecordingHotkey(false)}
                onKeyDown={(e) => {
                  if (!recordingHotkey) return;
                  e.preventDefault();
                  e.stopPropagation();
                  if (e.key === 'Escape') {
                    setRecordingHotkey(false);
                    return;
                  }
                  const combo = formatRecordedKey(e);
                  if (combo) {
                    updateConfig({ overlayHotkey: combo });
                    setRecordingHotkey(false);
                    notify(`Overlay hotkey updated to [${combo}].`, 'success');
                  }
                }}
                className={`min-w-[112px] rounded-lg border px-3 py-1 font-mono text-xs font-semibold transition-all ${
                  recordingHotkey
                    ? 'bg-[#e5c17b]/25 border-[#e5c17b] text-[#e5c17b] animate-pulse'
                    : 'bg-[#12172a] border-[#dfe6f6]/15 text-[#dfe6f6] hover:border-[#e5c17b]/45'
                }`}
              >
                {recordingHotkey ? 'Press any key…' : `[ ${overlayHotkey} ]`}
              </button>
            </div>

            {/* Opacity Slider */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#8f9bbd]">HUD Glass Opacity</span>
                <span className="font-mono text-[#e5c17b]">{overlayOpacityPct}%</span>
              </div>
              <input
                type="range"
                min={45}
                max={98}
                step={1}
                value={overlayOpacityPct}
                onChange={(e) =>
                  updateConfig({ overlayOpacity: Number(e.target.value) / 100 })
                }
                className="w-full accent-[#e5c17b]"
              />
            </div>

            <button
              type="button"
              disabled={openingOverlay}
              onClick={handleTestOverlay}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#e5c17b]/18 border border-[#e5c17b]/40 px-4 py-2 text-xs font-semibold text-[#e5c17b] hover:bg-[#e5c17b]/28 disabled:opacity-50 transition-colors"
            >
              {openingOverlay ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Layers className="h-3.5 w-3.5" />
              )}
              Open / Test In-Game Overlay
            </button>
          </section>

          {/* Discord Rich Presence (RPC) Card */}
          <section className="flex flex-col justify-between rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-5 space-y-4">
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <MessageSquare className="mt-0.5 h-4 w-4 text-[#a884f3]" />
                  <div>
                    <h2 className="font-serif text-base font-semibold text-[#dfe6f6]">
                      Discord Rich Presence (RPC)
                    </h2>
                    <p className="text-xs text-[#8f9bbd]">
                      Displays Silverium v{SILVERIUM_BRANDING.version} • by 3, active mod count, and Silver Palace session status on your Discord profile.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={discordRpcEnabled}
                  onClick={() => updateConfig({ discordRpcEnabled: !discordRpcEnabled })}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                    discordRpcEnabled ? 'bg-[#a884f3]' : 'bg-[#1f2947]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-[#090b14] transition-transform ${
                      discordRpcEnabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 px-3.5 py-2.5 text-xs">
                <span className="text-[#8f9bbd]">Local Discord IPC Pipe</span>
                {gameStatus.rpcConnected ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    Connected
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#12172a] border border-[#dfe6f6]/12 px-2.5 py-0.5 text-[11px] text-[#8f9bbd]">
                    {discordRpcEnabled ? 'Waiting for Discord Desktop' : 'Disabled'}
                  </span>
                )}
              </div>
            </div>

            <div className="rounded-xl bg-[#090b14]/60 border border-[#dfe6f6]/8 p-3 text-[11px] text-[#8f9bbd] leading-relaxed">
              Communicates strictly over local Windows named pipes (<code className="font-mono text-[#dfe6f6]/80">\\?\pipe\discord-ipc-*</code>). Zero Discord tokens or account credentials are ever read.
            </div>
          </section>
        </div>

        {/* Section 4: Deployment Method */}
        <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <HardDrive className="h-4 w-4 text-[#e5c17b]" />
            <h2 className="font-serif text-base font-semibold text-[#dfe6f6]">
              Mod Deployment Method
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            <button
              type="button"
              onClick={() => updateConfig({ deployMethod: 'junction' })}
              className={`flex flex-col items-start rounded-xl border p-4 text-left transition-all ${
                deployMethod === 'junction'
                  ? 'bg-[#e5c17b]/12 border-[#e5c17b]/55'
                  : 'bg-[#090b14]/70 border-[#dfe6f6]/10 hover:border-[#dfe6f6]/25'
              }`}
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-sm font-semibold text-[#dfe6f6]">
                  <Link2 className="h-4 w-4 text-[#e5c17b]" />
                  Windows Directory Junctions
                </span>
                <span className="rounded-full bg-emerald-500/15 border border-emerald-400/35 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                  Zero Disk Space
                </span>
              </div>
              <p className="mt-1.5 text-xs text-[#8f9bbd] leading-relaxed">
                Links mods from your Managed Library into XXMI Mods/ instantly with zero file duplication and no Admin prompt needed.
              </p>
            </button>

            <button
              type="button"
              onClick={() => updateConfig({ deployMethod: 'disabled-prefix' })}
              className={`flex flex-col items-start rounded-xl border p-4 text-left transition-all ${
                deployMethod === 'disabled-prefix'
                  ? 'bg-[#e5c17b]/12 border-[#e5c17b]/55'
                  : 'bg-[#090b14]/70 border-[#dfe6f6]/10 hover:border-[#dfe6f6]/25'
              }`}
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="text-sm font-semibold text-[#dfe6f6]">
                  DISABLED_ Folder Renaming
                </span>
                <span className="rounded-full bg-[#dfe6f6]/10 px-2 py-0.5 text-[10px] font-medium text-[#8f9bbd]">
                  Classic XXMI
                </span>
              </div>
              <p className="mt-1.5 text-xs text-[#8f9bbd] leading-relaxed">
                Toggles mods in-place by prefixing inactive mod folders with{' '}
                <code className="font-mono text-[#dfe6f6]/80">DISABLED_</code> for legacy loader compatibility.
              </p>
            </button>
          </div>
        </section>

        {/* Section 5: Cloud DB Sync URL */}
        <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-5 space-y-3.5">
          <div className="flex items-center gap-2.5">
            <Cloud className="h-4 w-4 text-[#e5c17b]" />
            <div>
              <h2 className="font-serif text-base font-semibold text-[#dfe6f6]">
                Cloud Roster & Hash Database Sync
              </h2>
              <p className="text-xs text-[#8f9bbd]">
                Pulls new Silver Palace characters, hash migrations, and Honor Roll updates without reinstalling Silverium.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="url"
              value={cloudUrlInput}
              onChange={(e) => setCloudUrlInput(e.target.value)}
              placeholder={SILVERIUM_BRANDING.defaultCloudDbUrl}
              className="flex-1 min-w-[260px] rounded-lg bg-[#090b14] border border-[#dfe6f6]/15 px-3 py-2 font-mono text-xs text-[#dfe6f6] placeholder:text-[#8f9bbd]/50 focus:border-[#e5c17b]/60 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleSaveCloudUrl}
              className="rounded-lg bg-[#1a223d] border border-[#dfe6f6]/15 px-3.5 py-2 text-xs font-medium text-[#dfe6f6] hover:border-[#e5c17b]/45 hover:text-[#e5c17b] transition-colors"
            >
              Save URL
            </button>
            <button
              type="button"
              disabled={syncingCloud}
              onClick={handleSyncNow}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#e5c17b]/18 border border-[#e5c17b]/40 px-4 py-2 text-xs font-semibold text-[#e5c17b] hover:bg-[#e5c17b]/28 disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingCloud ? 'animate-spin' : ''}`} />
              Sync Now
            </button>
          </div>
        </section>

        {/* Section 6: About Silverium — Created by 3 Signature Card */}
        <section className="rounded-2xl bg-gradient-to-br from-[#151a30]/95 via-[#11162a]/95 to-[#1b1728]/90 border border-[#e5c17b]/35 p-5 shadow-[0_14px_40px_rgba(4,6,14,0.45)]">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-2xl border border-[#e5c17b]/45 bg-[#090b14] shadow-[0_6px_22px_rgba(229,193,123,0.18)]">
                <img
                  src="./icon.png"
                  alt="Silverium Icon"
                  className="h-full w-full object-cover"
                />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-serif text-lg font-semibold tracking-wide text-[#dfe6f6]">
                    About {SILVERIUM_BRANDING.appName} — Created by 3
                  </h2>
                  <span className="rounded-full bg-[#e5c17b]/18 border border-[#e5c17b]/40 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#e5c17b]">
                    v{SILVERIUM_BRANDING.version}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#8f9bbd] max-w-xl leading-relaxed">
                  Handcrafted by <span className="font-semibold text-[#e5c17b]">3</span> for the Silver Palace modding community — featuring 3D mesh & .DDS inspection, clean{' '}
                  <code className="font-mono text-[#dfe6f6]/85">XXMI Launcher\SPMI\Mods\Playable Characters\&lt;Character&gt;</code>{' '}
                  organization, transparent in-game HUD, and live F10 hot-reload.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={openSupportModal}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-4 py-2 text-xs font-semibold text-[#090b14] shadow-[0_4px_18px_rgba(229,193,123,0.24)] hover:brightness-110 transition-all"
            >
              <Heart className="h-3.5 w-3.5" />
              Support 3
            </button>
          </div>
        </section>

        {/* Section 7: Updates, Vault & Official Community */}
        <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#e5c17b]/12 border border-[#e5c17b]/30 text-[#e5c17b]">
                <Globe className="h-4 w-4" />
              </div>
              <div>
                <h2 className="font-serif text-base font-semibold text-[#dfe6f6]">
                  Updates, Vault & Official Community
                </h2>
                <p className="mt-0.5 text-xs text-[#8f9bbd]">
                  {SILVERIUM_BRANDING.appName} v{SILVERIUM_BRANDING.version} • Public Release
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => window.__silveriumSetView?.('transparency')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1a223d] border border-[#e5c17b]/35 px-3.5 py-2 text-xs font-semibold text-[#e5c17b] hover:bg-[#e5c17b]/15 transition-colors"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                View v1.1.0 Changelog & Code Transparency
              </button>
              <button
                type="button"
                disabled={syncingCloud}
                onClick={handleSyncNow}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#e5c17b]/18 border border-[#e5c17b]/40 px-3.5 py-2 text-xs font-semibold text-[#e5c17b] hover:bg-[#e5c17b]/28 disabled:opacity-50 transition-colors"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingCloud ? 'animate-spin' : ''}`} />
                Check for Updates & Sync Cloud
              </button>
              <button
                type="button"
                disabled={!config?.managedLibraryPath}
                onClick={() => handleOpenPath(config?.managedLibraryPath ?? '')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1a223d] border border-[#dfe6f6]/15 px-3.5 py-2 text-xs font-medium text-[#dfe6f6] hover:border-[#e5c17b]/45 hover:text-[#e5c17b] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Open Silverium AppData Vault
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 text-xs">
            {SILVERIUM_BRANDING.supportLinks.map((link) => (
              <button
                key={link.id}
                type="button"
                onClick={() => window.silverium.openExternal(link.url)}
                className="group flex items-center justify-between gap-2 rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 px-3.5 py-3 text-left hover:border-[#e5c17b]/40 hover:bg-[#0f1324] transition-all"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: link.accent }}
                    />
                    <span className="truncate font-semibold text-[#dfe6f6] group-hover:text-[#e5c17b] transition-colors">
                      {link.label}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-[#8f9bbd]">
                    {link.url.replace(/^https?:\/\/(www\.)?/, '')}
                  </p>
                </div>
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#8f9bbd] group-hover:text-[#e5c17b] transition-colors" />
              </button>
            ))}

            <button
              type="button"
              onClick={() =>
                window.silverium.openExternal(
                  `https://gamebanana.com/games/${SILVERIUM_BRANDING.gameBananaGameId}`
                )
              }
              className="group flex items-center justify-between gap-2 rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 px-3.5 py-3 text-left hover:border-[#e5c17b]/40 hover:bg-[#0f1324] transition-all"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[#e5c17b]" />
                  <span className="truncate font-semibold text-[#dfe6f6] group-hover:text-[#e5c17b] transition-colors">
                    GameBanana Hub
                  </span>
                </div>
                <p className="mt-0.5 truncate text-[11px] text-[#8f9bbd]">
                  gamebanana.com/games/{SILVERIUM_BRANDING.gameBananaGameId}
                </p>
              </div>
              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#8f9bbd] group-hover:text-[#e5c17b] transition-colors" />
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
