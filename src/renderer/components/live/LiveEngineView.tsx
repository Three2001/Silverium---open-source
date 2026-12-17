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
  RefreshCw,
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
    handleSyncCloudDb,
    refreshLibrary,
    notify,
  } = useApp();

  const [pulsing, setPulsing] = useState(false);
  const [deployingRuntime, setDeployingRuntime] = useState(false);
  const [syncingPatterns, setSyncingPatterns] = useState(false);
  const [killingZombies, setKillingZombies] = useState(false);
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

  const onSyncPatterns = async () => {
    setSyncingPatterns(true);
    try {
      await handleSyncCloudDb();
    } finally {
      setSyncingPatterns(false);
    }
  };

  const onKillZombies = async () => {
    setKillingZombies(true);
    try {
      const res = await window.silverium.killZombieProcesses();
      if (res.ok) {
        notify(`Terminated ${res.killed} stuck background Silver Palace process(es).`, 'success');
      } else {
        notify(res.error || 'Could not terminate background process.', 'error');
      }
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to terminate stuck process.', 'error');
    } finally {
      setKillingZombies(false);
    }
  };

  const handleSaveKeybind = async (mod: ModItem, kb: ModIniKeybind) => {
    const rowId = `${mod.id}:${kb.id}`;
    const draft = drafts[rowId];
    if (!draft) return;

    setSavingBindingId(rowId);
    try {
      await window.silverium.saveModIniBinding({
        modId: mod.id,
        fileRelPath: kb.fileRelPath,
        section: kb.section,
        key: draft.key.trim(),
        activeValue: draft.activeValue.trim() !== '' ? draft.activeValue.trim() : undefined,
      });
      await refreshLibrary();
      notify(`Saved keybind [${kb.section}] for ${mod.name}`, 'success');

      if (config?.autoReloadOnToggle && gameStatus.running) {
        await handleTriggerReload(config.reloadKeyMode);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save .ini keybind';
      notify(msg, 'error');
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

  const handleApplyTweaks = async () => {
    setApplyingTweaks(true);
    try {
      const ids = Array.from(selectedTweakIds);
      const res = await window.silverium.applyUe5Tweaks(ids);
      if (res.ok) {
        setTweaks(res.tweaks);
        await updateConfig({ appliedUe5Tweaks: ids });
        notify(`Applied ${ids.length} UE5 Engine.ini preset(s).`, 'success');
      } else {
        notify(res.error || 'Could not write Engine.ini.', 'error');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Engine.ini update failed';
      notify(msg, 'error');
    } finally {
      setApplyingTweaks(false);
    }
  };

  const handleRestoreBackup = async () => {
    setRestoringBackup(true);
    try {
      const res = await window.silverium.restoreUe5ConfigBackup();
      if (res.ok) {
        await updateConfig({ appliedUe5Tweaks: [] });
        const refreshed = await window.silverium.getUe5Tweaks();
        setTweaks(Array.isArray(refreshed) ? refreshed : []);
        setSelectedTweakIds(new Set());
        notify(res.message || 'Restored original Engine.ini backup.', 'success');
      } else {
        notify(res.message || 'No Engine.ini backup found.', 'warning');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Restore backup failed';
      notify(msg, 'error');
    } finally {
      setRestoringBackup(false);
    }
  };

  const engineIniPath = config?.ue5ConfigDir
    ? `${config.ue5ConfigDir.replace(/[\\/]+$/, '')}\\Engine.ini`
    : 'SilverPalace\\Saved\\Config\\WindowsClient\\Engine.ini';

  const reloadMode = config?.reloadKeyMode ?? 'postmessage';
  const autoReload = config?.autoReloadOnToggle ?? true;
  const pakStatus = gameStatus.pakLoader;
  const activeMode = gameStatus.moddingMode || config?.moddingMode || 'hybrid';

  return (
    <div className="h-full overflow-y-auto px-6 py-6 space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-[#d4af37]">
            <Radio className="h-3.5 w-3.5" />
            <span>Real-Time Runtime & Engine Control</span>
          </div>
          <h1 className="font-cinzel text-2xl font-bold text-[#f4f0ea] mt-1">
            Live Engine &amp; UE5 Optimizer
          </h1>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => window.silverium?.toggleOverlayWindow()}
            className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold border transition-all ${
              gameStatus.overlayOpen
                ? 'bg-[#d4af37]/20 border-[#d4af37]/50 text-[#f3d999]'
                : 'bg-[#121624] border-[#dfe6f6]/15 text-[#c8d0e7] hover:border-[#d4af37]/40 hover:text-[#f4f0ea]'
            }`}
          >
            <Layers className="h-3.5 w-3.5 text-[#d4af37]" />
            <span>{gameStatus.overlayOpen ? 'Hide In-Game HUD' : 'Open In-Game HUD'}</span>
            <kbd className="rounded bg-[#090b14] px-1.5 py-0.5 font-mono text-[10px] text-[#d4af37]">
              {config?.overlayHotkey || '+'}
            </kbd>
          </button>

          <div
            className={`inline-flex items-center gap-2.5 rounded-full px-4 py-2 text-xs font-semibold border ${
              gameStatus.running
                ? 'bg-emerald-500/10 border-emerald-400/35 text-emerald-300'
                : 'bg-[#121624] border-[#dfe6f6]/12 text-[#8f9bbd]'
            }`}
          >
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                gameStatus.running ? 'bg-emerald-400 animate-pulse' : 'bg-[#6b7694]'
              }`}
            />
            <span>
              {gameStatus.running
                ? `${gameStatus.processName} Active${gameStatus.pid ? ` (PID ${gameStatus.pid})` : ''}`
                : 'Game Process Offline'}
            </span>
          </div>
        </div>
      </div>

      {/* Stuck Headless Zombie Process Warning */}
      {gameStatus.zombiePids && gameStatus.zombiePids.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-amber-500/12 border border-amber-400/35 px-5 py-3.5 text-xs text-amber-200">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
            <span>
              Stuck headless{' '}
              <code className="font-mono text-amber-100">
                SilverPalaceClient-Win64-Shipping.exe
              </code>{' '}
              background process detected (PID {gameStatus.zombiePids.join(', ')}). Clear it before
              redeploying runtime files or relaunching.
            </span>
          </div>
          <button
            type="button"
            disabled={killingZombies}
            onClick={onKillZombies}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400/20 border border-amber-300/40 px-3.5 py-1.5 font-semibold text-amber-100 hover:bg-amber-400/30 disabled:opacity-50"
          >
            {killingZombies ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>{killingZombies ? 'Terminating…' : 'Kill Stuck Background Process'}</span>
          </button>
        </div>
      )}

      {/* SECTION 0: Silverium Native UE5 Pak Runtime (1.0.1.11+ Ready) */}
      <section className="rounded-2xl bg-[#111522]/90 border border-[#d4af37]/25 p-5 shadow-xl space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#d4af37]/15 border border-[#d4af37]/40 text-[#d4af37]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-cinzel text-lg font-semibold text-[#f4f0ea]">
                  Silverium Native UE5 Pak Runtime
                </h2>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider border ${
                    pakStatus?.canLoadUnsignedPaks
                      ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                      : 'bg-amber-500/15 border-amber-400/35 text-amber-300'
                  }`}
                >
                  {pakStatus?.canLoadUnsignedPaks ? 'Runtime Active' : 'Not Deployed'}
                </span>
              </div>
              <p className="text-xs text-[#8f9bbd] mt-0.5">
                {pakStatus?.advice ||
                  'Deploys winmm.dll + SilveriumRuntime.asi into Binaries\\Win64 so UE5 .pak & IoStore (.utoc/.ucas) skins mount from SilveriumMods safe from 1.0.1.11+ sweeps.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {pakStatus?.patternMismatch && (
              <button
                type="button"
                disabled={syncingPatterns}
                onClick={onSyncPatterns}
                className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-semibold border border-amber-400/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 transition-all disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingPatterns ? 'animate-spin' : ''}`} />
                <span>Sync Cloud Patterns</span>
              </button>
            )}

            <button
              type="button"
              disabled={deployingRuntime || activeMode !== 'hybrid'}
              onClick={onDeployRuntime}
              title={
                activeMode !== 'hybrid'
                  ? 'Switch to Hybrid Mode in the top bar to deploy the Win64 Pak Runtime'
                  : 'Install winmm.dll + SilveriumRuntime.asi into Binaries\\Win64'
              }
              className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold uppercase tracking-wider bg-gradient-to-r from-[#d4af37] to-[#b5892e] text-[#090b14] shadow-lg shadow-[#d4af37]/20 hover:brightness-110 transition-all disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {deployingRuntime ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              <span>
                {pakStatus?.canLoadUnsignedPaks ? 'Verify / Refresh Runtime' : 'Deploy Pak Runtime'}
              </span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3.5">
            <div className="text-[11px] text-[#8f9bbd]">Win64 ASI Proxy Loader</div>
            <div className="mt-1 font-mono font-semibold text-[#f4f0ea]">
              {pakStatus?.asiLoaderPresent
                ? pakStatus.asiLoaderFile || 'winmm.dll (Active)'
                : 'Not Installed'}
            </div>
          </div>
          <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3.5">
            <div className="text-[11px] text-[#8f9bbd]">
              FPak + IoStore + Unmount Shield
            </div>
            <div className="mt-1 font-mono font-semibold text-[#f4f0ea]">
              {pakStatus?.sigBypassPluginPresent
                ? pakStatus.sigBypassPluginFile || 'SilveriumRuntime.asi'
                : 'Not Installed'}
            </div>
          </div>
          <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3.5">
            <div className="text-[11px] text-[#8f9bbd]">Active UE5 .PAK / IoStore Containers</div>
            <div className="mt-1 font-mono font-semibold text-[#e5c17b]">
              {pakStatus?.pakModsEnabled ?? 0} Staged in Binaries\Win64\SilveriumMods
              {typeof pakStatus?.mountedPakCount === 'number'
                ? ` (${pakStatus.mountedPakCount} Mounted)`
                : ''}
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 1: Live Game Bridge & Hot-Reload */}
      <section className="rounded-2xl bg-[#111522]/90 border border-[#dfe6f6]/10 p-5 shadow-xl space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#d4af37]/12 border border-[#d4af37]/30 text-[#d4af37]">
              <Zap className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-cinzel text-lg font-semibold text-[#f4f0ea]">
                Live Game Bridge &amp; F10 Hot-Reload
              </h2>
              <p className="text-xs text-[#8f9bbd]">
                Zero-hook Win32 <code className="text-[#e5c17b]">VK_F10</code> dispatch into{' '}
                <code className="text-[#dfe6f6]">SilverPalaceClient-Win64-Shipping.exe</code> for
                instant XXMI shader refreshes.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={pulsing}
            onClick={onPulseNow}
            className="inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-bold uppercase tracking-wider bg-gradient-to-r from-[#d4af37] to-[#b5892e] text-[#090b14] shadow-lg shadow-[#d4af37]/20 hover:brightness-110 transition-all disabled:opacity-50"
          >
            {pulsing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            <span>Pulse F10 Reload Now</span>
          </button>
        </div>

        {/* Status telemetry & Mode Switcher */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Process & Last Reload Card */}
          <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#8f9bbd] flex items-center gap-1.5">
                <Activity className="h-3.5 w-3.5 text-[#d4af37]" />
                Target Shipping Binary
              </span>
              <span
                className={`font-semibold ${
                  gameStatus.pathsDetected.shippingExe ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                {gameStatus.pathsDetected.shippingExe ? 'Verified' : 'Unverified'}
              </span>
            </div>
            <div className="font-mono text-xs text-[#dfe6f6] truncate">
              {gameStatus.processName}
            </div>
            <div className="pt-2 border-t border-[#dfe6f6]/8 flex items-center justify-between text-[11px]">
              <span className="text-[#8f9bbd]">Last F10 Pulse</span>
              <span className="font-mono text-[#e5c17b]">
                {formatReloadTime(gameStatus.lastReloadAt)}
              </span>
            </div>
          </div>

          {/* Dispatch Mode Selector */}
          <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-4 space-y-2.5">
            <div className="text-xs font-semibold text-[#dfe6f6] flex items-center gap-1.5">
              <Cpu className="h-3.5 w-3.5 text-[#d4af37]" />
              Win32 Key Dispatch Method
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => updateConfig({ reloadKeyMode: 'postmessage' })}
                className={`rounded-lg p-2.5 text-left border transition-all ${
                  reloadMode === 'postmessage'
                    ? 'bg-[#d4af37]/15 border-[#d4af37]/50 text-[#f4f0ea]'
                    : 'bg-[#121624]/70 border-[#dfe6f6]/10 text-[#8f9bbd] hover:text-[#dfe6f6]'
                }`}
              >
                <div className="text-xs font-semibold">PostMessage</div>
                <div className="text-[10px] opacity-80 mt-0.5">Background window (no alt-tab)</div>
              </button>
              <button
                type="button"
                onClick={() => updateConfig({ reloadKeyMode: 'sendinput' })}
                className={`rounded-lg p-2.5 text-left border transition-all ${
                  reloadMode === 'sendinput'
                    ? 'bg-[#d4af37]/15 border-[#d4af37]/50 text-[#f4f0ea]'
                    : 'bg-[#121624]/70 border-[#dfe6f6]/10 text-[#8f9bbd] hover:text-[#dfe6f6]'
                }`}
              >
                <div className="text-xs font-semibold">SendInput</div>
                <div className="text-[10px] opacity-80 mt-0.5">Foreground focus + keybd_event</div>
              </button>
            </div>
          </div>

          {/* Auto-Reload Toggle */}
          <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-4 flex flex-col justify-between">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-[#f4f0ea]">
                  Auto-Reload on Mod Toggle
                </div>
                <p className="text-[11px] text-[#8f9bbd] mt-1 leading-relaxed">
                  Automatically send <code className="text-[#e5c17b]">F10</code> whenever you
                  enable, disable, or edit a mod keybind while Silver Palace is running.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoReload}
                onClick={() => updateConfig({ autoReloadOnToggle: !autoReload })}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  autoReload ? 'bg-[#d4af37]' : 'bg-[#252c42]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-[#090b14] transition-transform ${
                    autoReload ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
            <div className="mt-3 text-[11px] text-[#8f9bbd] flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              <span>Zero game memory hooks for F10 keybind dispatch</span>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 2: Active Mod Keybinds Matrix */}
      <section className="rounded-2xl bg-[#111522]/90 border border-[#dfe6f6]/10 p-5 shadow-xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#d4af37]/12 border border-[#d4af37]/30 text-[#d4af37]">
              <Keyboard className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-cinzel text-lg font-semibold text-[#f4f0ea]">
                Active Mod Keybinds Matrix
              </h2>
              <p className="text-xs text-[#8f9bbd]">
                Inspect and rebind <code className="text-[#e5c17b]">[Key*]</code> toggles across all
                currently enabled XXMI mods in one unified table.
              </p>
            </div>
          </div>

          <span className="rounded-full bg-[#090b14] border border-[#dfe6f6]/12 px-3 py-1 text-xs text-[#c8d0e7]">
            {activeKeybindMods.reduce((acc, m) => acc + m.iniKeybinds.length, 0)} Active Binding(s)
          </span>
        </div>

        {activeKeybindMods.length === 0 ? (
          <div className="rounded-xl bg-[#090b14]/60 border border-dashed border-[#dfe6f6]/15 p-8 text-center">
            <Sliders className="h-7 w-7 text-[#8f9bbd] mx-auto mb-2 opacity-70" />
            <p className="text-sm font-medium text-[#dfe6f6]">
              No enabled mods currently expose <code className="text-[#e5c17b]">[Key*]</code>{' '}
              sections.
            </p>
            <p className="text-xs text-[#8f9bbd] mt-1">
              {disabledKeybindModCount > 0
                ? `${disabledKeybindModCount} disabled mod(s) in your Vault have configurable .ini keybinds — enable them in Mod Vault to edit live.`
                : 'Install an XXMI character mod with toggleable outfit parts (corset, cape, hair, weapons) to edit keys here.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[#dfe6f6]/10 bg-[#090b14]/60">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#dfe6f6]/10 bg-[#121728]/80 text-[11px] uppercase tracking-wider text-[#8f9bbd]">
                  <th className="py-3 px-4">Mod</th>
                  <th className="py-3 px-4">INI Section &amp; File</th>
                  <th className="py-3 px-4">Cycle Variables</th>
                  <th className="py-3 px-4 w-40">Key Trigger</th>
                  <th className="py-3 px-4 w-28">Default Val</th>
                  <th className="py-3 px-4 w-28 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#dfe6f6]/8">
                {activeKeybindMods.flatMap((mod) =>
                  mod.iniKeybinds.map((kb) => {
                    const rowId = `${mod.id}:${kb.id}`;
                    const draft = drafts[rowId] ?? {
                      key: kb.key || '',
                      activeValue: kb.activeValue ?? '',
                    };
                    const isDirty =
                      draft.key !== (kb.key || '') ||
                      draft.activeValue !== (kb.activeValue ?? '');
                    const isSaving = savingBindingId === rowId;
                    const varEntries = Object.entries(kb.vars || {});

                    return (
                      <tr
                        key={rowId}
                        className="hover:bg-[#dfe6f6]/[0.03] transition-colors align-middle"
                      >
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#f4f0ea]">{mod.name}</div>
                          <div className="text-[11px] text-[#8f9bbd]">{mod.characterId}</div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-mono text-[#e5c17b]">[{kb.section}]</div>
                          <div className="font-mono text-[10px] text-[#8f9bbd] truncate max-w-[200px]">
                            {kb.fileRelPath}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          {varEntries.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {varEntries.map(([vName, vCycle]) => (
                                <span
                                  key={vName}
                                  className="inline-flex items-center rounded bg-[#151a2c] border border-[#dfe6f6]/10 px-2 py-0.5 font-mono text-[10px] text-[#c8d0e7]"
                                >
                                  {vName} = {vCycle}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-[#6b7694]">—</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <input
                            type="text"
                            value={draft.key}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [rowId]: { ...draft, key: e.target.value },
                              }))
                            }
                            placeholder="e.g. VK_UP or 8"
                            className="w-full rounded-lg bg-[#111522] border border-[#dfe6f6]/15 px-2.5 py-1.5 font-mono text-xs text-[#f4f0ea] focus:border-[#d4af37] focus:outline-none"
                          />
                        </td>
                        <td className="py-3 px-4">
                          <input
                            type="text"
                            value={draft.activeValue}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [rowId]: { ...draft, activeValue: e.target.value },
                              }))
                            }
                            placeholder="0"
                            disabled={varEntries.length === 0}
                            className="w-full rounded-lg bg-[#111522] border border-[#dfe6f6]/15 px-2.5 py-1.5 font-mono text-xs text-[#f4f0ea] focus:border-[#d4af37] focus:outline-none disabled:opacity-40"
                          />
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            disabled={!isDirty || isSaving}
                            onClick={() => handleSaveKeybind(mod, kb)}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                              isDirty
                                ? 'bg-[#d4af37] text-[#090b14] hover:brightness-110'
                                : 'bg-[#171c2e] text-[#6b7694] cursor-not-allowed'
                            }`}
                          >
                            {isSaving ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Save className="h-3.5 w-3.5" />
                            )}
                            <span>Save</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* SECTION 3: Unreal Engine 5 Optimizer (Engine.ini) */}
      <section className="rounded-2xl bg-[#111522]/90 border border-[#dfe6f6]/10 p-5 shadow-xl space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#d4af37]/12 border border-[#d4af37]/30 text-[#d4af37]">
              <Gauge className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-cinzel text-lg font-semibold text-[#f4f0ea]">
                Unreal Engine 5 Optimizer (<code className="text-sm text-[#e5c17b]">Engine.ini</code>)
              </h2>
              <p className="text-xs text-[#8f9bbd]">
                Curated UE5 <code className="text-[#dfe6f6]">[SystemSettings]</code> CVars for
                Silver Palace clarity, stutter reduction, and frame pacing. Automatic{' '}
                <code className="text-[#e5c17b]">Engine.ini.silverium.bak</code> backup before first
                write.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {config?.ue5ConfigDir && (
              <button
                type="button"
                onClick={() => window.silverium.openPath(config.ue5ConfigDir)}
                className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium bg-[#161b2c] border border-[#dfe6f6]/12 text-[#c8d0e7] hover:text-[#f4f0ea] hover:border-[#dfe6f6]/25 transition-colors"
              >
                <FolderOpen className="h-3.5 w-3.5 text-[#d4af37]" />
                <span>Open Config Folder</span>
              </button>
            )}
            <button
              type="button"
              disabled={restoringBackup}
              onClick={handleRestoreBackup}
              className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium bg-[#161b2c] border border-[#dfe6f6]/12 text-[#c8d0e7] hover:text-amber-200 hover:border-amber-400/35 transition-colors disabled:opacity-50"
            >
              {restoringBackup ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" />
              )}
              <span>Restore Original Backup</span>
            </button>
            <button
              type="button"
              disabled={applyingTweaks || loadingTweaks}
              onClick={handleApplyTweaks}
              className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold uppercase tracking-wider bg-gradient-to-r from-[#d4af37] to-[#b5892e] text-[#090b14] shadow-lg shadow-[#d4af37]/20 hover:brightness-110 transition-all disabled:opacity-50"
            >
              {applyingTweaks ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>Apply Selected Tweaks ({selectedTweakIds.size})</span>
            </button>
          </div>
        </div>

        {/* Target config path banner */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#090b14]/75 border border-[#dfe6f6]/10 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[#8f9bbd] shrink-0">Target File:</span>
            <code className="font-mono text-[#dfe6f6] truncate">{engineIniPath}</code>
          </div>
          <span
            className={`inline-flex items-center gap-1 text-[11px] font-medium ${
              gameStatus.pathsDetected.ue5Config ? 'text-emerald-300' : 'text-amber-300'
            }`}
          >
            {gameStatus.pathsDetected.ue5Config ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" /> Directory Found
              </>
            ) : (
              <>
                <AlertTriangle className="h-3.5 w-3.5" /> Created on Apply / Check Settings
              </>
            )}
          </span>
        </div>

        {/* Presets Grid */}
        {loadingTweaks ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {Array.from({ length: 5 }).map((_, idx) => (
              <div
                key={idx}
                className="h-44 rounded-xl bg-[#090b14]/60 border border-[#dfe6f6]/8 animate-pulse"
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {tweaks.map((preset) => {
              const selected = selectedTweakIds.has(preset.id);
              const cvarEntries = Object.entries(preset.cvars || {});

              return (
                <div
                  key={preset.id}
                  onClick={() => toggleTweakSelection(preset.id)}
                  className={`cursor-pointer rounded-xl p-4 border transition-all flex flex-col justify-between ${
                    selected
                      ? 'bg-[#d4af37]/[0.09] border-[#d4af37]/55 shadow-md shadow-[#d4af37]/10'
                      : 'bg-[#090b14]/70 border-[#dfe6f6]/10 hover:border-[#dfe6f6]/25'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="rounded-md bg-[#161b2d] border border-[#dfe6f6]/12 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#c8d0e7]">
                          {preset.category}
                        </span>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                            preset.risk === 'safe'
                              ? 'bg-emerald-500/12 text-emerald-300 border border-emerald-400/25'
                              : 'bg-amber-500/12 text-amber-300 border border-amber-400/25'
                          }`}
                        >
                          {preset.risk}
                        </span>
                        {preset.applied && (
                          <span className="rounded-md bg-[#d4af37]/20 border border-[#d4af37]/40 px-2 py-0.5 text-[10px] font-semibold text-[#e5c17b]">
                            Active in INI
                          </span>
                        )}
                      </div>

                      <div
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                          selected
                            ? 'bg-[#d4af37] border-[#d4af37] text-[#090b14]'
                            : 'border-[#dfe6f6]/25 bg-[#111522]'
                        }`}
                      >
                        {selected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                      </div>
                    </div>

                    <h3 className="mt-3 text-sm font-semibold text-[#f4f0ea]">{preset.title}</h3>
                    <p className="mt-1 text-xs text-[#8f9bbd] leading-relaxed">{preset.subtitle}</p>
                  </div>

                  <div className="mt-4 rounded-lg bg-[#070910] border border-[#dfe6f6]/8 p-2.5 space-y-1">
                    {cvarEntries.map(([k, v]) => (
                      <div
                        key={k}
                        className="flex items-center justify-between font-mono text-[10px]"
                      >
                        <span className="text-[#9aa6c7] truncate pr-2">{k}</span>
                        <span className="text-[#e5c17b] shrink-0">= {v}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}