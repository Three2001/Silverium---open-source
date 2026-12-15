import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Cpu,
  FolderOpen,
  Gauge,
  Keyboard,
  Layers,
  Loader2,
  Radio,
  RotateCcw,
  Save,
  ShieldCheck,
  Sliders,
  Sparkles,
  Zap,
} from 'lucide-react';
import type { ModIniKeybind, ModItem, Ue5TweakPreset } from '../../../shared/types';
import { useApp } from '../../state/AppContext';

interface KeybindRowDraft {
  key: string;
  activeValue: string;
}

function formatReloadTime(ts?: number): string {
  if (!ts) return 'Never pulsed this session';
  return new Date(ts).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function LiveEngineView() {
  const {
    config,
    updateConfig,
    mods,
    gameStatus,
    handleDeployPakRuntime,
    handleTriggerReload,
    refreshLibrary,
    notify,
  } = useApp();

  const [pulsing, setPulsing] = useState(false);
  const [deployingRuntime, setDeployingRuntime] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, KeybindRowDraft>>({});
  const [savingBindingId, setSavingBindingId] = useState<string | null>(null);

  const [tweaks, setTweaks] = useState<Ue5TweakPreset[]>([]);
  const [selectedTweakIds, setSelectedTweakIds] = useState<Set<string>>(new Set());
  const [loadingTweaks, setLoadingTweaks] = useState(true);
  const [applyingTweaks, setApplyingTweaks] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState(false);

  // Enabled mods that expose .ini keybinds
  const activeKeybindMods = useMemo(
    () =>
      mods.filter(
        (m) => m.enabled && !m.suspendedByMode && m.iniKeybinds && m.iniKeybinds.length > 0
      ),
    [mods]
  );

  const disabledKeybindModCount = useMemo(
    () => mods.filter((m) => !m.enabled && m.iniKeybinds && m.iniKeybinds.length > 0).length,
    [mods]
  );

  // Sync keybind drafts when mods update
  useEffect(() => {
    setDrafts((prev) => {
      const next = { ...prev };
      for (const mod of activeKeybindMods) {
        for (const kb of mod.iniKeybinds) {
          const rowId = `${mod.id}:${kb.id}`;
          if (!next[rowId]) {
            next[rowId] = {
              key: kb.key || '',
              activeValue: kb.activeValue ?? '',
            };
          }
        }
      }
      return next;
    });
  }, [activeKeybindMods]);

  // Load UE5 Engine.ini optimization presets
  useEffect(() => {
    let active = true;
    setLoadingTweaks(true);
    window.silverium
      ?.getUe5Tweaks()
      .then((list) => {
        if (!active) return;
        const safeList = Array.isArray(list) ? list : [];
        setTweaks(safeList);
        const appliedIds = new Set(safeList.filter((t) => t.applied).map((t) => t.id));
        if (appliedIds.size === 0 && config?.appliedUe5Tweaks?.length) {
          config.appliedUe5Tweaks.forEach((id) => appliedIds.add(id));
        }
        setSelectedTweakIds(appliedIds);
      })
      .catch(() => {
        if (active) setTweaks([]);
      })
      .finally(() => {
        if (active) setLoadingTweaks(false);
      });
    return () => {
      active = false;
    };
  }, [config?.appliedUe5Tweaks]);

  const onPulseNow = async () => {
    setPulsing(true);
    try {
      await handleTriggerReload(config?.reloadKeyMode ?? 'postmessage');
    } finally {
      setPulsing(false);
    }
  };

  const onDeployRuntime = async () => {
    setDeployingRuntime(true);
    try {
      await handleDeployPakRuntime();
    } finally {
      setDeployingRuntime(false);
    }
  };

  const handleSaveKeybind = async (mod: ModItem, kb: ModIniKeybind) => {
    const rowId = `${mod.id}:${kb.id}`;
    const draft = drafts[rowId] ?? { key: kb.key, activeValue: kb.activeValue ?? '' };
    const cleanKey = draft.key.trim();
    if (!cleanKey) {
      notify('Please enter a valid hotkey before saving.', 'warning');
      return;
    }

    setSavingBindingId(rowId);
    try {
      await window.silverium.saveModIniBinding({
        modId: mod.id,
        fileRelPath: kb.fileRelPath,
        section: kb.section,
        key: cleanKey,
        activeValue: draft.activeValue.trim() || undefined,
      });
      await refreshLibrary();
      if (gameStatus.running) {
        await handleTriggerReload(config?.reloadKeyMode ?? 'postmessage');
        notify(`Saved [${kb.section}] -> ${cleanKey} and pushed F10 hot-reload.`, 'success');
      } else {
        notify(`Saved [${kb.section}] -> ${cleanKey} to ${kb.fileRelPath}.`, 'success');
      }
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to update .ini binding.', 'error');
    } finally {
      setSavingBindingId(null);
    }
  };

  const toggleTweakSelection = (id: string) => {
    setSelectedTweakIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleApplyUe5Tweaks = async () => {
    setApplyingTweaks(true);
    try {
      const ids = Array.from(selectedTweakIds);
      const res = await window.silverium.applyUe5Tweaks(ids);
      if (res.ok) {
        if (Array.isArray(res.tweaks)) setTweaks(res.tweaks);
        await updateConfig({ appliedUe5Tweaks: ids });
        notify(
          `Applied ${ids.length} UE5 Engine.ini optimization${ids.length === 1 ? '' : 's'}.`,
          'success'
        );
      } else {
        notify(res.error || 'Could not write Engine.ini tweaks.', 'error');
      }
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to apply UE5 tweaks.', 'error');
    } finally {
      setApplyingTweaks(false);
    }
  };

  const handleRestoreUe5Backup = async () => {
    setRestoringBackup(true);
    try {
      const res = await window.silverium.restoreUe5ConfigBackup();
      if (res.ok) {
        const refreshed = await window.silverium.getUe5Tweaks();
        setTweaks(Array.isArray(refreshed) ? refreshed : []);
        setSelectedTweakIds(new Set());
        await updateConfig({ appliedUe5Tweaks: [] });
        notify(res.message || 'Restored original Engine.ini backup.', 'success');
      } else {
        notify(res.message || 'No Engine.ini backup found to restore.', 'warning');
      }
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to restore Engine.ini backup.', 'error');
    } finally {
      setRestoringBackup(false);
    }
  };

  const autoReload = config?.autoReloadOnToggle ?? true;
  const reloadMode = config?.reloadKeyMode ?? 'postmessage';
  const overlayEnabled = config?.overlayEnabled ?? true;
  const overlayHotkey = config?.overlayHotkey || '+';
  const overlayOpacityPct = Math.round((config?.overlayOpacity ?? 0.9) * 100);
  const pakStatus = gameStatus.pakLoader;

  const handleToggleOverlayHud = async () => {
    try {
      const res = await window.silverium.toggleOverlayWindow();
      notify(res.open ? 'Opened In-Game Overlay HUD.' : 'Hidden In-Game Overlay HUD.', 'info');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Could not toggle overlay HUD.', 'error');
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[#090b14] px-6 py-6">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Page Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#dfe6f6]/10 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#e5c17b]/12 border border-[#e5c17b]/30 text-[#e5c17b]">
              <Zap className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-serif text-xl font-semibold tracking-wide text-[#dfe6f6]">
                Live In-Game Bridge &amp; Native UE5 Engine Suite
              </h1>
              <p className="text-xs text-[#8f9bbd]">
                Standalone UE5 Pak Runtime diagnostics, zero Alt-Tab F10 shader reload, live .ini
                rebinding, and Engine.ini optimizations.
              </p>
            </div>
          </div>

          <div
            className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium border ${
              gameStatus.running
                ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                : 'bg-[#12172a]/80 border-[#dfe6f6]/12 text-[#8f9bbd]'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                gameStatus.running ? 'bg-emerald-400 animate-pulse' : 'bg-[#8f9bbd]/50'
              }`}
            />
            {gameStatus.running
              ? `Connected • PID ${gameStatus.pid ?? 'Live'}`
              : 'Staged Offline'}
          </div>
        </div>

        {/* Section 0: Silverium Native UE5 Pak Runtime Diagnostics */}
        <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-6 shadow-[0_14px_40px_rgba(4,6,14,0.45)] space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div
                className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                  pakStatus?.canLoadUnsignedPaks
                    ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                    : 'bg-[#e5c17b]/12 border-[#e5c17b]/30 text-[#e5c17b]'
                }`}
              >
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-serif text-base font-semibold text-[#dfe6f6]">
                    Silverium Native UE5 Pak Runtime
                  </h2>
                  {pakStatus?.canLoadUnsignedPaks ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-400/35 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" />
                      Runtime Active
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-400/35 px-2.5 py-0.5 text-[10px] font-semibold text-amber-300">
                      <AlertTriangle className="h-3 w-3" />
                      Awaiting Win64 Runtime
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-[#8f9bbd]">
                  {pakStatus?.advice ||
                    'Manages client-side Win64 ASI loader + UE5 IoStore Pak signature runtime automatically in Hybrid mode.'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {pakStatus?.bundledRuntimeAvailable && !pakStatus?.canLoadUnsignedPaks && (
                <button
                  type="button"
                  disabled={deployingRuntime}
                  onClick={onDeployRuntime}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-4 py-2 text-xs font-semibold text-[#090b14] shadow-md hover:brightness-110 disabled:opacity-55 transition-all"
                >
                  {deployingRuntime ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Zap className="h-3.5 w-3.5" />
                  )}
                  Deploy Pak Runtime
                </button>
              )}
              {config?.win64PluginsPath && (
                <button
                  type="button"
                  onClick={() => window.silverium.openPath(config.win64PluginsPath)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#090b14]/80 border border-[#dfe6f6]/15 px-3.5 py-2 text-xs font-medium text-[#dfe6f6] hover:border-[#e5c17b]/40 hover:text-[#e5c17b] transition-colors"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Open Binaries\Win64
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 pt-2 border-t border-[#dfe6f6]/10 text-xs">
            <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3.5">
              <div className="text-[11px] text-[#8f9bbd]">Win64 ASI Proxy DLL</div>
              <div className="mt-1 font-mono font-semibold text-[#dfe6f6]">
                {pakStatus?.asiLoaderPresent
                  ? pakStatus.asiLoaderFile
                  : 'Not Installed (version.dll / winmm.dll)'}
              </div>
            </div>

            <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3.5">
              <div className="text-[11px] text-[#8f9bbd]">Pak Signature Plugin (.ASI)</div>
              <div className="mt-1 font-mono font-semibold text-[#dfe6f6]">
                {pakStatus?.sigBypassPluginPresent
                  ? pakStatus.sigBypassPluginFile
                  : 'Not Detected in Win64 / Plugins'}
              </div>
            </div>

            <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3.5">
              <div className="text-[11px] text-[#8f9bbd]">Active UE5 .PAK Containers</div>
              <div className="mt-1 font-mono font-semibold text-[#e5c17b]">
                {pakStatus?.pakModsEnabled ?? 0} Mounted in Content\Paks\~mods
              </div>
            </div>
          </div>
        </section>

        {/* Section 1: Live In-Game Hot-Reload Controller */}
        <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-6 shadow-[0_14px_40px_rgba(4,6,14,0.45)] space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div
                className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                  gameStatus.running
                    ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                    : 'bg-[#090b14]/80 border-[#dfe6f6]/12 text-[#8f9bbd]'
                }`}
              >
                <Radio className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-serif text-base font-semibold text-[#dfe6f6]">
                  Live In-Game Hot-Reload Controller
                </h2>
                <p className="mt-0.5 font-mono text-xs text-[#8f9bbd]">
                  Target Process: {gameStatus.processName || 'SilverPalaceClient-Win64-Shipping.exe'}
                  {gameStatus.running && gameStatus.pid ? ` (PID ${gameStatus.pid})` : ''}
                </p>
              </div>
            </div>

            {/* Big Gold Pulse F10 Button */}
            <div className="flex flex-col items-end gap-1.5">
              <button
                type="button"
                disabled={pulsing}
                onClick={onPulseNow}
                className="inline-flex items-center gap-2.5 rounded-xl bg-gradient-to-r from-[#c89b4b] via-[#e5c17b] to-[#d9ad5b] px-5 py-2.5 text-xs font-bold uppercase tracking-wider text-[#090b14] shadow-[0_6px_24px_rgba(229,193,123,0.28)] hover:brightness-110 disabled:opacity-60 transition-all"
              >
                {pulsing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Activity className="h-4 w-4" />
                )}
                Pulse F10 Hot-Reload Now
              </button>
              <span className="text-[11px] text-[#8f9bbd]">
                Last reload:{' '}
                <span className="text-[#dfe6f6]">{formatReloadTime(gameStatus.lastReloadAt)}</span>
              </span>
            </div>
          </div>

          {/* Controls Row: Auto-Reload Switch + Injection Mode */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 pt-2 border-t border-[#dfe6f6]/10">
            {/* Auto-Reload Switch */}
            <div className="flex items-center justify-between gap-4 rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-4">
              <div>
                <div className="text-sm font-medium text-[#dfe6f6]">
                  Auto-Reload on Mod Toggle (F10)
                </div>
                <p className="mt-0.5 text-xs text-[#8f9bbd]">
                  Automatically sends F10 whenever you enable or disable a mod while playing.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoReload}
                onClick={() => updateConfig({ autoReloadOnToggle: !autoReload })}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  autoReload ? 'bg-[#e5c17b]' : 'bg-[#1f2947]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-[#090b14] transition-transform ${
                    autoReload ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {/* Mode Selector: Background PostMessage */}
            <button
              type="button"
              onClick={() => updateConfig({ reloadKeyMode: 'postmessage' })}
              className={`flex flex-col items-start rounded-xl border p-4 text-left transition-all ${
                reloadMode === 'postmessage'
                  ? 'bg-[#e5c17b]/12 border-[#e5c17b]/50'
                  : 'bg-[#090b14]/70 border-[#dfe6f6]/10 hover:border-[#dfe6f6]/25'
              }`}
            >
              <div className="flex w-full items-center justify-between">
                <span className="text-sm font-semibold text-[#dfe6f6]">
                  Background PostMessage
                </span>
                <span className="rounded-full bg-emerald-500/15 border border-emerald-400/30 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                  No Alt-Tab
                </span>
              </div>
              <p className="mt-1 text-xs text-[#8f9bbd]">
                Dispatches Win32 WM_KEYDOWN F10 directly to the game HWND without stealing focus.
              </p>
            </button>

            {/* Mode Selector: DX12 Foreground Pulse */}
            <button
              type="button"
              onClick={() => updateConfig({ reloadKeyMode: 'sendinput' })}
              className={`flex flex-col items-start rounded-xl border p-4 text-left transition-all ${
                reloadMode === 'sendinput'
                  ? 'bg-[#e5c17b]/12 border-[#e5c17b]/50'
                  : 'bg-[#090b14]/70 border-[#dfe6f6]/10 hover:border-[#dfe6f6]/25'
              }`}
            >
              <div className="flex w-full items-center justify-between">
                <span className="text-sm font-semibold text-[#dfe6f6]">
                  DX12 Foreground Pulse
                </span>
                <span className="rounded-full bg-[#e5c17b]/15 border border-[#e5c17b]/30 px-2 py-0.5 text-[10px] font-medium text-[#e5c17b]">
                  Fallback
                </span>
              </div>
              <p className="mt-1 text-xs text-[#8f9bbd]">
                Briefly focuses Silver Palace and injects hardware-level F10 for strict DX12 hooks.
              </p>
            </button>
          </div>
        </section>

        {/* Section 1B: In-Game Overlay HUD (+) Quick-Launch Card */}
        <section className="rounded-2xl bg-gradient-to-r from-[#12172a]/90 via-[#11162b]/90 to-[#18162a]/85 backdrop-blur-md border border-[#e5c17b]/25 p-5 shadow-[0_12px_34px_rgba(4,6,14,0.4)]">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#e5c17b]/15 border border-[#e5c17b]/35 text-[#e5c17b]">
                <Layers className="h-5 w-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-serif text-base font-semibold text-[#dfe6f6]">
                    In-Game Overlay HUD ({overlayHotkey})
                  </h2>
                  <span className="rounded-md bg-[#090b14]/85 border border-[#e5c17b]/35 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#e5c17b]">
                    Hotkey: {overlayHotkey}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold border ${
                      gameStatus.overlayOpen
                        ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                        : 'bg-[#090b14]/70 border-[#dfe6f6]/12 text-[#8f9bbd]'
                    }`}
                  >
                    {gameStatus.overlayOpen ? 'HUD Open' : overlayEnabled ? 'Ready' : 'Disabled'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#8f9bbd]">
                  Transparent draggable overlay ({overlayOpacityPct}% opacity) for toggling mods,
                  pulsing F10, and switching visual variants mid-game without Alt-Tab.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleToggleOverlayHud}
              className="inline-flex items-center gap-2 rounded-xl bg-[#e5c17b]/18 border border-[#e5c17b]/45 px-4 py-2 text-xs font-semibold text-[#e5c17b] hover:bg-[#e5c17b]/28 transition-colors"
            >
              <Layers className="h-3.5 w-3.5" />
              {gameStatus.overlayOpen ? 'Hide Overlay HUD' : 'Launch Overlay HUD'}
            </button>
          </div>
        </section>

        {/* Section 2: Active Mod Hotkeys & Live .ini Switcher */}
        <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-6 shadow-[0_14px_40px_rgba(4,6,14,0.45)] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#e5c17b]/12 border border-[#e5c17b]/30 text-[#e5c17b]">
                <Keyboard className="h-4 w-4" />
              </div>
              <div>
                <h2 className="font-serif text-base font-semibold text-[#dfe6f6]">
                  Active Mod Hotkeys &amp; Live .ini Switcher
                </h2>
                <p className="text-xs text-[#8f9bbd]">
                  Rebind XXMI toggle keys inline and push changes live with instant F10 reload.
                </p>
              </div>
            </div>
            <span className="rounded-full bg-[#090b14]/80 border border-[#dfe6f6]/12 px-3 py-1 text-xs text-[#8f9bbd]">
              {activeKeybindMods.length} active {activeKeybindMods.length === 1 ? 'mod' : 'mods'}{' '}
              with keybinds
            </span>
          </div>

          {activeKeybindMods.length === 0 ? (
            <div className="rounded-xl bg-[#090b14]/65 border border-[#dfe6f6]/10 p-6 text-center">
              <p className="text-sm text-[#dfe6f6]">
                No enabled mods currently have configurable{' '}
                <code className="font-mono text-[#e5c17b]">[Key...]</code> .ini sections.
              </p>
              {disabledKeybindModCount > 0 && (
                <p className="mt-1 text-xs text-[#8f9bbd]">
                  You have {disabledKeybindModCount} disabled{' '}
                  {disabledKeybindModCount === 1 ? 'mod' : 'mods'} with .ini hotkeys in your
                  Library. Enable them to manage their live keybinds here.
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {activeKeybindMods.map((mod) => (
                <div
                  key={mod.id}
                  className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#dfe6f6]/8 pb-2.5">
                    <div className="flex items-center gap-2.5">
                      <span className="h-2 w-2 rounded-full bg-emerald-400" />
                      <span className="text-sm font-semibold text-[#dfe6f6]">{mod.name}</span>
                      <span className="rounded bg-[#12172a] border border-[#dfe6f6]/10 px-2 py-0.5 font-mono text-[10px] uppercase text-[#e5c17b]">
                        {mod.format}
                      </span>
                    </div>
                    <span className="text-[11px] text-[#8f9bbd]">
                      {mod.iniKeybinds.length} {mod.iniKeybinds.length === 1 ? 'binding' : 'bindings'}
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {mod.iniKeybinds.map((kb) => {
                      const rowId = `${mod.id}:${kb.id}`;
                      const draft = drafts[rowId] ?? {
                        key: kb.key,
                        activeValue: kb.activeValue ?? '',
                      };
                      const isSaving = savingBindingId === rowId;
                      const varEntries = Object.entries(kb.vars || {});

                      return (
                        <div
                          key={rowId}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#12172a]/70 border border-[#dfe6f6]/8 px-3.5 py-2.5"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-semibold text-[#e5c17b]">
                                [{kb.section}]
                              </span>
                              <span className="truncate font-mono text-[11px] text-[#8f9bbd]">
                                {kb.fileRelPath}
                              </span>
                            </div>
                            {varEntries.length > 0 && (
                              <div className="mt-1 flex flex-wrap gap-1.5">
                                {varEntries.map(([k, v]) => (
                                  <span
                                    key={k}
                                    className="rounded bg-[#090b14]/80 px-1.5 py-0.5 font-mono text-[10px] text-[#8f9bbd]"
                                  >
                                    {k} = {v}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <label className="text-[11px] text-[#8f9bbd]" htmlFor={`kb-${rowId}`}>
                              Key:
                            </label>
                            <input
                              id={`kb-${rowId}`}
                              type="text"
                              value={draft.key}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [rowId]: { ...draft, key: e.target.value },
                                }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleSaveKeybind(mod, kb);
                                }
                              }}
                              placeholder="e.g. K, VK_F8"
                              className="w-28 rounded-lg bg-[#090b14] border border-[#dfe6f6]/15 px-2.5 py-1 text-center font-mono text-xs font-semibold text-[#dfe6f6] focus:border-[#e5c17b]/60 focus:outline-none"
                            />
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => handleSaveKeybind(mod, kb)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#e5c17b]/18 border border-[#e5c17b]/40 px-3 py-1.5 text-xs font-semibold text-[#e5c17b] hover:bg-[#e5c17b]/28 disabled:opacity-50 transition-colors"
                            >
                              {isSaving ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Save className="h-3.5 w-3.5" />
                              )}
                              Save &amp; F10
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Section 3: Day-1 UE5 Engine.ini Optimizer */}
        <section className="rounded-2xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 p-6 shadow-[0_14px_40px_rgba(4,6,14,0.45)] space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#e5c17b]/12 border border-[#e5c17b]/30 text-[#e5c17b]">
                <Sliders className="h-4 w-4" />
              </div>
              <div>
                <h2 className="font-serif text-base font-semibold text-[#dfe6f6]">
                  Day-1 UE5 Engine.ini Optimizer
                </h2>
                <p className="text-xs text-[#8f9bbd] mt-0.5">
                  Curated Unreal Engine 5 console variables for Silver Palace. Automatically creates{' '}
                  <code className="font-mono text-[#dfe6f6]/80">Engine.ini.silverium.bak</code>{' '}
                  before writing.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={restoringBackup || applyingTweaks}
                onClick={handleRestoreUe5Backup}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#090b14]/80 border border-[#dfe6f6]/15 px-3.5 py-2 text-xs font-medium text-[#dfe6f6] hover:border-[#e5c17b]/40 hover:text-[#e5c17b] disabled:opacity-50 transition-colors"
              >
                {restoringBackup ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5" />
                )}
                Restore Original Backup
              </button>
              <button
                type="button"
                disabled={applyingTweaks || loadingTweaks}
                onClick={handleApplyUe5Tweaks}
                className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-4 py-2 text-xs font-semibold text-[#090b14] shadow-[0_4px_16px_rgba(229,193,123,0.22)] hover:brightness-110 disabled:opacity-50 transition-all"
              >
                {applyingTweaks ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                Apply Selected Tweaks ({selectedTweakIds.size})
              </button>
            </div>
          </div>

          {loadingTweaks ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#8f9bbd]">
              <Loader2 className="h-4 w-4 animate-spin text-[#e5c17b]" />
              Loading UE5 Engine.ini optimization profiles…
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
              {tweaks.map((tweak) => {
                const checked = selectedTweakIds.has(tweak.id);
                const cvarEntries = Object.entries(tweak.cvars || {});

                return (
                  <div
                    key={tweak.id}
                    onClick={() => toggleTweakSelection(tweak.id)}
                    className={`cursor-pointer rounded-xl border p-4 transition-all ${
                      checked
                        ? 'bg-[#e5c17b]/10 border-[#e5c17b]/45 shadow-[0_6px_24px_rgba(200,155,75,0.1)]'
                        : 'bg-[#090b14]/65 border-[#dfe6f6]/10 hover:border-[#dfe6f6]/25'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <span
                          className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                            checked
                              ? 'bg-[#e5c17b] border-[#e5c17b] text-[#090b14]'
                              : 'bg-[#12172a] border-[#dfe6f6]/20 text-transparent'
                          }`}
                        >
                          <Check className="h-3.5 w-3.5 stroke-[3]" />
                        </span>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-semibold text-[#dfe6f6]">{tweak.title}</h3>
                            {tweak.applied && (
                              <span className="rounded-full bg-emerald-500/15 border border-emerald-400/30 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                                Active in Engine.ini
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-xs text-[#8f9bbd] leading-relaxed">
                            {tweak.subtitle}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span className="inline-flex items-center gap-1 rounded bg-[#12172a] border border-[#dfe6f6]/10 px-2 py-0.5 text-[10px] uppercase tracking-wider text-[#8f9bbd]">
                          {tweak.category === 'clarity' && (
                            <Sparkles className="h-2.5 w-2.5 text-[#e5c17b]" />
                          )}
                          {tweak.category === 'performance' && (
                            <Cpu className="h-2.5 w-2.5 text-[#6ec8f5]" />
                          )}
                          {tweak.category === 'framerate' && (
                            <Gauge className="h-2.5 w-2.5 text-emerald-400" />
                          )}
                          {tweak.category}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            tweak.risk === 'safe'
                              ? 'text-emerald-300 bg-emerald-500/10'
                              : 'text-amber-300 bg-amber-500/10'
                          }`}
                        >
                          {tweak.risk === 'safe' ? 'Safe' : 'Moderate'}
                        </span>
                      </div>
                    </div>

                    {cvarEntries.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5 border-t border-[#dfe6f6]/8 pt-2.5">
                        {cvarEntries.slice(0, 4).map(([k, v]) => (
                          <code
                            key={k}
                            className="rounded bg-[#090b14] border border-[#dfe6f6]/8 px-1.5 py-0.5 font-mono text-[10px] text-[#dfe6f6]/75"
                          >
                            {k}={v}
                          </code>
                        ))}
                        {cvarEntries.length > 4 && (
                          <span className="px-1.5 py-0.5 font-mono text-[10px] text-[#8f9bbd]">
                            +{cvarEntries.length - 4} more
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}