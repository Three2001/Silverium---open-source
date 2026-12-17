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
import { getLocalizedCharacterName } from '../../../shared/i18n';
import { useApp } from '../../state/AppContext';

interface KeybindRowDraft {
  key: string;
  activeValue: string;
}

function formatReloadTime(
  ts: number | undefined,
  t: ReturnType<typeof useApp>['t'],
  locale: string
): string {
  if (!ts) return t('live.bridgeSection.neverPulsed');
  return new Date(ts).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function LiveEngineView() {
  const {
    config,
    updateConfig,
    characters,
    mods,
    gameStatus,
    handleDeployPakRuntime,
    handleTriggerReload,
    handleSyncCloudDb,
    refreshLibrary,
    notify,
    t,
    tOptional,
    resolvedLocale,
  } = useApp();

  const characterMap = useMemo(() => {
    const map: Record<string, (typeof characters)[number]> = {};
    for (const c of characters) map[c.id] = c;
    return map;
  }, [characters]);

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
        notify(t('live.toasts.killedZombies', { count: res.killed }), 'success');
      } else {
        notify(res.error || t('live.toasts.killZombiesError'), 'error');
      }
    } catch (err: unknown) {
      notify(
        err instanceof Error ? err.message : t('live.toasts.killZombiesFailed'),
        'error'
      );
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
      notify(
        t('live.toasts.savedKeybind', { section: kb.section, modName: mod.name }),
        'success'
      );

      if (config?.autoReloadOnToggle && gameStatus.running) {
        await handleTriggerReload(config.reloadKeyMode);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : t('live.toasts.saveKeybindError');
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
        notify(t('live.toasts.appliedTweaks', { count: ids.length }), 'success');
      } else {
        notify(res.error || t('live.toasts.writeIniError'), 'error');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : t('live.toasts.tweaksFailed');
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
        notify(res.message || t('live.toasts.restoredBackup'), 'success');
      } else {
        notify(res.message || t('live.toasts.noBackupFound'), 'warning');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : t('live.toasts.restoreFailed');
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
            <span>{t('live.eyebrow')}</span>
          </div>
          <h1 className="font-display text-2xl font-bold text-[#f4f0ea] mt-1">
            {t('live.title')}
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
            <span>
              {gameStatus.overlayOpen ? t('live.hideHudBtn') : t('live.openHudBtn')}
            </span>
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
                ? gameStatus.pid
                  ? t('live.gameActivePid', {
                      process: gameStatus.processName,
                      pid: gameStatus.pid,
                    })
                  : t('live.gameActive', { process: gameStatus.processName })
                : t('live.gameOffline')}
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
              {t('live.zombieMsgBefore')}{' '}
              <code className="font-mono text-amber-100">
                SilverPalaceClient-Win64-Shipping.exe
              </code>{' '}
              {t('live.zombieMsgAfter', { pids: gameStatus.zombiePids.join(', ') })}
            </span>
          </div>
          <button
            type="button"
            disabled={killingZombies}
            onClick={onKillZombies}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400/20 border border-amber-300/40 px-3.5 py-1.5 font-semibold text-amber-100 hover:bg-amber-400/30 disabled:opacity-50"
          >
            {killingZombies ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>{killingZombies ? t('live.terminatingBtn') : t('live.killZombiesBtn')}</span>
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
                <h2 className="font-display text-lg font-semibold text-[#f4f0ea]">
                  {t('live.pakSection.title')}
                </h2>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider border ${
                    pakStatus?.canLoadUnsignedPaks
                      ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                      : 'bg-amber-500/15 border-amber-400/35 text-amber-300'
                  }`}
                >
                  {pakStatus?.canLoadUnsignedPaks
                    ? t('live.pakSection.activeBadge')
                    : t('live.pakSection.notDeployedBadge')}
                </span>
              </div>
              <p className="text-xs text-[#8f9bbd] mt-0.5">
                {pakStatus?.advice || t('live.pakSection.defaultAdvice')}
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
                <span>{t('live.pakSection.syncPatternsBtn')}</span>
              </button>
            )}

            <button
              type="button"
              disabled={deployingRuntime || activeMode !== 'hybrid'}
              onClick={onDeployRuntime}
              title={
                activeMode !== 'hybrid'
                  ? t('live.pakSection.switchHybridTooltip')
                  : t('live.pakSection.deployTooltip')
              }
              className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold uppercase tracking-wider bg-gradient-to-r from-[#d4af37] to-[#b5892e] text-[#090b14] shadow-lg shadow-[#d4af37]/20 hover:brightness-110 transition-all disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {deployingRuntime ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              <span>
                {pakStatus?.canLoadUnsignedPaks
                  ? t('live.pakSection.verifyRefreshBtn')
                  : t('live.pakSection.deployBtn')}
              </span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3.5">
            <div className="text-[11px] text-[#8f9bbd]">{t('live.pakSection.asiLoaderLabel')}</div>
            <div className="mt-1 font-mono font-semibold text-[#f4f0ea]">
              {pakStatus?.asiLoaderPresent
                ? pakStatus.asiLoaderFile || t('live.pakSection.activeDefault')
                : t('live.pakSection.notInstalled')}
            </div>
          </div>
          <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3.5">
            <div className="text-[11px] text-[#8f9bbd]">{t('live.pakSection.shieldLabel')}</div>
            <div className="mt-1 font-mono font-semibold text-[#f4f0ea]">
              {pakStatus?.sigBypassPluginPresent
                ? pakStatus.sigBypassPluginFile || 'SilveriumRuntime.asi'
                : t('live.pakSection.notInstalled')}
            </div>
          </div>
          <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-3.5">
            <div className="text-[11px] text-[#8f9bbd]">{t('live.pakSection.containersLabel')}</div>
            <div className="mt-1 font-mono font-semibold text-[#e5c17b]">
              {t('live.pakSection.stagedCount', { count: pakStatus?.pakModsEnabled ?? 0 })}
              {typeof pakStatus?.mountedPakCount === 'number'
                ? t('live.pakSection.mountedSuffix', { count: pakStatus.mountedPakCount })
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
              <h2 className="font-display text-lg font-semibold text-[#f4f0ea]">
                {t('live.bridgeSection.title')}
              </h2>
              <p className="text-xs text-[#8f9bbd]">
                {t('live.bridgeSection.descBefore')}{' '}
                <code className="text-[#e5c17b]">VK_F10</code>{' '}
                {t('live.bridgeSection.descMiddle')}{' '}
                <code className="text-[#dfe6f6]">SilverPalaceClient-Win64-Shipping.exe</code>{' '}
                {t('live.bridgeSection.descAfter')}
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
            <span>{t('live.bridgeSection.pulseBtn')}</span>
          </button>
        </div>

        {/* Status telemetry & Mode Switcher */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Process & Last Reload Card */}
          <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#8f9bbd] flex items-center gap-1.5">
                <Activity className="h-3.5 w-3.5 text-[#d4af37]" />
                {t('live.bridgeSection.targetBinary')}
              </span>
              <span
                className={`font-semibold ${
                  gameStatus.pathsDetected.shippingExe ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                {gameStatus.pathsDetected.shippingExe
                  ? t('common.verified')
                  : t('common.unverified')}
              </span>
            </div>
            <div className="font-mono text-xs text-[#dfe6f6] truncate">
              {gameStatus.processName}
            </div>
            <div className="pt-2 border-t border-[#dfe6f6]/8 flex items-center justify-between text-[11px]">
              <span className="text-[#8f9bbd]">{t('live.bridgeSection.lastPulse')}</span>
              <span className="font-mono text-[#e5c17b]">
                {formatReloadTime(gameStatus.lastReloadAt, t, resolvedLocale)}
              </span>
            </div>
          </div>

          {/* Dispatch Mode Selector */}
          <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-4 space-y-2.5">
            <div className="text-xs font-semibold text-[#dfe6f6] flex items-center gap-1.5">
              <Cpu className="h-3.5 w-3.5 text-[#d4af37]" />
              {t('live.bridgeSection.dispatchMethod')}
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
                <div className="text-xs font-semibold">
                  {t('live.bridgeSection.postMessageTitle')}
                </div>
                <div className="text-[10px] opacity-80 mt-0.5">
                  {t('live.bridgeSection.postMessageDesc')}
                </div>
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
                <div className="text-xs font-semibold">
                  {t('live.bridgeSection.sendInputTitle')}
                </div>
                <div className="text-[10px] opacity-80 mt-0.5">
                  {t('live.bridgeSection.sendInputDesc')}
                </div>
              </button>
            </div>
          </div>

          {/* Auto-Reload Toggle */}
          <div className="rounded-xl bg-[#090b14]/70 border border-[#dfe6f6]/10 p-4 flex flex-col justify-between">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-[#f4f0ea]">
                  {t('live.bridgeSection.autoReloadTitle')}
                </div>
                <p className="text-[11px] text-[#8f9bbd] mt-1 leading-relaxed">
                  {t('live.bridgeSection.autoReloadDescBefore')}{' '}
                  <code className="text-[#e5c17b]">F10</code>{' '}
                  {t('live.bridgeSection.autoReloadDescAfter')}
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
              <span>{t('live.bridgeSection.zeroHooks')}</span>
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
              <h2 className="font-display text-lg font-semibold text-[#f4f0ea]">
                {t('live.keybindsSection.title')}
              </h2>
              <p className="text-xs text-[#8f9bbd]">
                {t('live.keybindsSection.descBefore')}{' '}
                <code className="text-[#e5c17b]">[Key*]</code>{' '}
                {t('live.keybindsSection.descAfter')}
              </p>
            </div>
          </div>

          <span className="rounded-full bg-[#090b14] border border-[#dfe6f6]/12 px-3 py-1 text-xs text-[#c8d0e7]">
            {t('live.keybindsSection.activeCountBadge', {
              count: activeKeybindMods.reduce((acc, m) => acc + m.iniKeybinds.length, 0),
            })}
          </span>
        </div>

        {activeKeybindMods.length === 0 ? (
          <div className="rounded-xl bg-[#090b14]/60 border border-dashed border-[#dfe6f6]/15 p-8 text-center">
            <Sliders className="h-7 w-7 text-[#8f9bbd] mx-auto mb-2 opacity-70" />
            <p className="text-sm font-medium text-[#dfe6f6]">
              {t('live.keybindsSection.emptyTitleBefore')}{' '}
              <code className="text-[#e5c17b]">[Key*]</code>{' '}
              {t('live.keybindsSection.emptyTitleAfter')}
            </p>
            <p className="text-xs text-[#8f9bbd] mt-1">
              {disabledKeybindModCount > 0
                ? t('live.keybindsSection.emptyDisabledHint', { count: disabledKeybindModCount })
                : t('live.keybindsSection.emptyNoModsHint')}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[#dfe6f6]/10 bg-[#090b14]/60">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#dfe6f6]/10 bg-[#121728]/80 text-[11px] uppercase tracking-wider text-[#8f9bbd]">
                  <th className="py-3 px-4">{t('live.keybindsSection.colMod')}</th>
                  <th className="py-3 px-4">{t('live.keybindsSection.colSection')}</th>
                  <th className="py-3 px-4">{t('live.keybindsSection.colVars')}</th>
                  <th className="py-3 px-4 w-40">{t('live.keybindsSection.colKey')}</th>
                  <th className="py-3 px-4 w-28">{t('live.keybindsSection.colDefault')}</th>
                  <th className="py-3 px-4 w-28 text-right">
                    {t('live.keybindsSection.colAction')}
                  </th>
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
                    const charDef = characterMap[mod.characterId];
                    const charDisplay = charDef
                      ? getLocalizedCharacterName(charDef, tOptional).combined
                      : mod.characterId;

                    return (
                      <tr
                        key={rowId}
                        className="hover:bg-[#dfe6f6]/[0.03] transition-colors align-middle"
                      >
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#f4f0ea]">{mod.name}</div>
                          <div className="text-[11px] text-[#8f9bbd]">{charDisplay}</div>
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
                            placeholder={t('live.keybindsSection.keyPlaceholder')}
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
                            <span>{t('common.save')}</span>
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
              <h2 className="font-display text-lg font-semibold text-[#f4f0ea]">
                {t('live.ue5Section.titlePrefix')} (
                <code className="text-sm text-[#e5c17b]">Engine.ini</code>)
              </h2>
              <p className="text-xs text-[#8f9bbd]">
                {t('live.ue5Section.descBefore')}{' '}
                <code className="text-[#dfe6f6]">[SystemSettings]</code>{' '}
                {t('live.ue5Section.descMiddle')}{' '}
                <code className="text-[#e5c17b]">Engine.ini.silverium.bak</code>
                {t('live.ue5Section.descAfter')}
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
                <span>{t('live.ue5Section.openConfigBtn')}</span>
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
              <span>{t('live.ue5Section.restoreBtn')}</span>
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
              <span>{t('live.ue5Section.applyBtn', { count: selectedTweakIds.size })}</span>
            </button>
          </div>
        </div>

        {/* Target config path banner */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#090b14]/75 border border-[#dfe6f6]/10 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[#8f9bbd] shrink-0">{t('live.ue5Section.targetFile')}</span>
            <code className="font-mono text-[#dfe6f6] truncate">{engineIniPath}</code>
          </div>
          <span
            className={`inline-flex items-center gap-1 text-[11px] font-medium ${
              gameStatus.pathsDetected.ue5Config ? 'text-emerald-300' : 'text-amber-300'
            }`}
          >
            {gameStatus.pathsDetected.ue5Config ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" /> {t('live.ue5Section.dirFound')}
              </>
            ) : (
              <>
                <AlertTriangle className="h-3.5 w-3.5" /> {t('live.ue5Section.dirPending')}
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
              const presetTitle =
                tOptional(`live.ue5Presets.${preset.id}.title`) ?? preset.title;
              const presetSubtitle =
                tOptional(`live.ue5Presets.${preset.id}.subtitle`) ?? preset.subtitle;
              const catLabel =
                tOptional(`live.ue5Section.categories.${preset.category}`) ?? preset.category;
              const riskLabel =
                tOptional(`live.ue5Section.risks.${preset.risk}`) ?? preset.risk;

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
                          {catLabel}
                        </span>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                            preset.risk === 'safe'
                              ? 'bg-emerald-500/12 text-emerald-300 border border-emerald-400/25'
                              : 'bg-amber-500/12 text-amber-300 border border-amber-400/25'
                          }`}
                        >
                          {riskLabel}
                        </span>
                        {preset.applied && (
                          <span className="rounded-md bg-[#d4af37]/20 border border-[#d4af37]/40 px-2 py-0.5 text-[10px] font-semibold text-[#e5c17b]">
                            {t('live.ue5Section.activeInIni')}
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

                    <h3 className="mt-3 text-sm font-semibold text-[#f4f0ea]">{presetTitle}</h3>
                    <p className="mt-1 text-xs text-[#8f9bbd] leading-relaxed">
                      {presetSubtitle}
                    </p>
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