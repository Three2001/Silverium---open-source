import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Cpu,
  FolderOpen,
  Gauge,
  Keyboard,
  Loader2,
  Palette,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sliders,
  Sparkles,
  Wrench,
  Zap,
} from 'lucide-react';
import type { FullRepairReport, ModIniKeybind, ModItem, Ue5TweakPreset } from '../../../shared/types';
import { useApp } from '../../state/AppContext';
import { GraphicsEnhancerSection } from './GraphicsEnhancerSection';

type StudioSubTab = 'filters' | 'upscaler' | 'runtime';

interface KeybindRowDraft {
  key: string;
  activeValue: string;
}

function formatReloadTime(ts?: number): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function LiveEngineView() {
  const {
    t,
    config,
    updateConfig,
    mods,
    gameStatus,
    handleDeployPakRuntime,
    handleFullRepair,
    handleTriggerReload,
    handleSyncCloudDb,
    refreshLibrary,
    notify,
  } = useApp();

  const [subTab, setSubTab] = useState<StudioSubTab>('filters');
  const [pulsing, setPulsing] = useState(false);
  const [deployingRuntime, setDeployingRuntime] = useState(false);
  const [runningFullRepair, setRunningFullRepair] = useState(false);
  const [repairReport, setRepairReport] = useState<FullRepairReport | null>(null);
  const [syncingPatterns, setSyncingPatterns] = useState(false);
  const [killingZombies, setKillingZombies] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, KeybindRowDraft>>({});
  const [savingBindingId, setSavingBindingId] = useState<string | null>(null);

  const [tweaks, setTweaks] = useState<Ue5TweakPreset[]>([]);
  const [selectedTweakIds, setSelectedTweakIds] = useState<Set<string>>(new Set());
  const [loadingTweaks, setLoadingTweaks] = useState(true);
  const [applyingTweaks, setApplyingTweaks] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState(false);

  const activePakToggleMods = useMemo(
    () =>
      mods.filter(
        (m) => m.enabled && !m.suspendedByMode && m.pakToggles && m.pakToggles.length > 0
      ),
    [mods]
  );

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

  useEffect(() => {
    let active = true;
    setLoadingTweaks(true);
    window.silverium
      ?.getUe5Tweaks()
      .then((list) => {
        if (!active) return;
        const safeList = Array.isArray(list) ? list : [];
        setTweaks(safeList);
        const appliedIds = new Set(safeList.filter((tw) => tw.applied).map((tw) => tw.id));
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

  const onRunFullRepair = async () => {
    setRunningFullRepair(true);
    try {
      const report = await handleFullRepair();
      if (report) setRepairReport(report);
    } finally {
      setRunningFullRepair(false);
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
        notify(`${t('closeStuckExe')}: ${res.killed}`, 'success');
      } else {
        notify(res.error || 'Error', 'error');
      }
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Error', 'error');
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
      notify(`${t('save')}: [${kb.section}]`, 'success');

      if (config?.autoReloadOnToggle && gameStatus.running) {
        await handleTriggerReload(config.reloadKeyMode);
      }
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to save hotkey', 'error');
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
        notify(`${t('applyBoosts')} (${ids.length})`, 'success');
      } else {
        notify(res.error || 'Could not write Engine.ini.', 'error');
      }
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Engine.ini update failed', 'error');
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
        notify(res.message || t('restoreDefault'), 'success');
      } else {
        notify(res.message || 'No Engine.ini backup found.', 'warning');
      }
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Restore failed', 'error');
    } finally {
      setRestoringBackup(false);
    }
  };

  const pathSep = gameStatus.platform === 'linux' ? '/' : '\\';
  const engineIniPath = config?.ue5ConfigDir
    ? `${config.ue5ConfigDir.replace(/[\\/]+$/, '')}${pathSep}Engine.ini`
    : `SilverPalace${pathSep}Saved${pathSep}Config${pathSep}WindowsClient${pathSep}Engine.ini`;

  const reloadMode = config?.reloadKeyMode ?? 'postmessage';
  const autoReload = config?.autoReloadOnToggle ?? true;
  const pakStatus = gameStatus.pakLoader;
  const activeMode = gameStatus.moddingMode || config?.moddingMode || 'hybrid';
  const activeKeybindCount = activeKeybindMods.reduce((acc, m) => acc + m.iniKeybinds.length, 0);

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Bar 2: Unified Studio Sub-Navigation Header */}
      <div className="flex h-[48px] shrink-0 items-center justify-between border-b border-[rgba(215,224,242,0.07)] bg-[#14161E]/90 px-5">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          <button
            type="button"
            onClick={() => setSubTab('filters')}
            className={`shrink-0 inline-flex items-center gap-2 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition ${
              subTab === 'filters'
                ? 'border-[rgba(var(--accent-rgb),0.45)] bg-[rgba(var(--accent-rgb),0.15)] text-[var(--accent-bright)]'
                : 'border-transparent text-[#9BA3B5] hover:bg-white/[0.03] hover:text-[#ECEFF6]'
            }`}
          >
            <Palette className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
            <span>{t('tabVisualFilters')}</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('upscaler')}
            className={`shrink-0 inline-flex items-center gap-2 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition ${
              subTab === 'upscaler'
                ? 'border-[rgba(var(--accent-rgb),0.45)] bg-[rgba(var(--accent-rgb),0.15)] text-[var(--accent-bright)]'
                : 'border-transparent text-[#9BA3B5] hover:bg-white/[0.03] hover:text-[#ECEFF6]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
            <span>{t('tabUpscalerFps')}</span>
            {selectedTweakIds.size > 0 && (
              <span className="rounded-full bg-[rgba(var(--accent-rgb),0.2)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--brass-accent)]">
                {selectedTweakIds.size}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSubTab('runtime')}
            className={`shrink-0 inline-flex items-center gap-2 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition ${
              subTab === 'runtime'
                ? 'border-[rgba(var(--accent-rgb),0.45)] bg-[rgba(var(--accent-rgb),0.15)] text-[var(--accent-bright)]'
                : 'border-transparent text-[#9BA3B5] hover:bg-white/[0.03] hover:text-[#ECEFF6]'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
            <span>{t('tabPakHotkeys')}</span>
            {activeKeybindCount > 0 && (
              <span className="rounded-full bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-[#ECEFF6]">
                {activeKeybindCount}
              </span>
            )}
          </button>
        </div>

        <div className="hidden md:flex items-center gap-2 text-[11px] text-[#9BA3B5] shrink-0">
          <span>{t('inGameMenus')}</span>
          <kbd className="rounded bg-[var(--bg-rail)]/90 px-1.5 py-0.5 font-mono text-[10px] text-[var(--brass-accent)]">
            Home
          </kbd>
          <span>{t('filterLayer')}</span>
          <span className="text-[#5E6576]">•</span>
          <kbd className="rounded bg-[var(--bg-rail)]/90 px-1.5 py-0.5 font-mono text-[10px] text-[var(--brass-accent)]">
            Insert
          </kbd>
          <span>DLSS / FSR</span>
        </div>
      </div>

      {/* Scrollable Studio Stage */}
      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
        {gameStatus.zombiePids && gameStatus.zombiePids.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-amber-400/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
              <span>PID {gameStatus.zombiePids.join(', ')}</span>
            </div>
            <button
              type="button"
              disabled={killingZombies}
              onClick={onKillZombies}
              className="rounded-lg border border-amber-300/40 bg-amber-400/20 px-3 py-1.5 font-semibold text-amber-100 hover:bg-amber-400/30 disabled:opacity-50"
            >
              {t('closeStuckExe')}
            </button>
          </div>
        )}

        {/* TAB 1: VISUAL FILTERS */}
        {subTab === 'filters' && <GraphicsEnhancerSection mode="filters" />}

        {/* TAB 2: UPSCALER & ENGINE.INI FPS TWEAKS */}
        {subTab === 'upscaler' && (
          <div className="space-y-6">
            <GraphicsEnhancerSection mode="upscaler" />

            <section className="rounded-[14px] border border-[rgba(215,224,242,0.07)] bg-[var(--bg-surface)]/88 p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[rgba(var(--accent-rgb),0.4)] bg-[rgba(var(--accent-rgb),0.12)] text-[var(--brass-accent)]">
                    <Gauge className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#ECEFF6]">
                      {t('ue5Title')}
                    </h2>
                    <p className="mt-0.5 text-xs text-[#9BA3B5]">{t('ue5Desc')}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {config?.ue5ConfigDir && (
                    <button
                      type="button"
                      onClick={() => window.silverium.openPath(config.ue5ConfigDir)}
                      className="btn-obsidian inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium"
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
                      <span>{t('configFolder')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={restoringBackup}
                    onClick={handleRestoreBackup}
                    className="btn-obsidian inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium"
                  >
                    {restoringBackup ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RotateCcw className="h-3.5 w-3.5" />
                    )}
                    <span>{t('restoreDefault')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={applyingTweaks || loadingTweaks}
                    onClick={handleApplyTweaks}
                    className="btn-gold inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs"
                  >
                    {applyingTweaks ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {t('applyBoosts')} ({selectedTweakIds.size})
                    </span>
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[rgba(215,224,242,0.06)] bg-[#111318] px-3.5 py-2 text-xs">
                <code className="font-mono text-[11px] text-[#9BA3B5] truncate">
                  {engineIniPath}
                </code>
                <span
                  className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                    gameStatus.pathsDetected.ue5Config ? 'text-[#5CC48A]' : 'text-[var(--brass-accent)]'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{t('ready')}</span>
                </span>
              </div>

              {loadingTweaks ? (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
                  {Array.from({ length: 3 }).map((_, idx) => (
                    <div key={idx} className="h-36 rounded-[12px] bg-[#111318] animate-pulse" />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
                  {tweaks.map((preset) => {
                    const selected = selectedTweakIds.has(preset.id);
                    const cvarEntries = Object.entries(preset.cvars || {});

                    return (
                      <div
                        key={preset.id}
                        onClick={() => toggleTweakSelection(preset.id)}
                        className={`cursor-pointer rounded-[12px] border p-4 transition flex flex-col justify-between ${
                          selected
                            ? 'border-[rgba(var(--accent-rgb),0.55)] bg-[#D4AF6A]/[0.08]'
                            : 'border-[rgba(215,224,242,0.07)] bg-[#111318] hover:border-[rgba(215,224,242,0.18)]'
                        }`}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="rounded bg-[var(--bg-elevated)]/90 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#9BA3B5]">
                                {preset.category}
                              </span>
                              {preset.applied && (
                                <span className="rounded bg-[#5CC48A]/15 px-2 py-0.5 text-[10px] font-semibold text-[#5CC48A]">
                                  {t('statusActive')}
                                </span>
                              )}
                            </div>

                            <div
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                                selected
                                  ? 'border-[var(--brass-accent)] bg-[var(--brass-accent)] text-[#0D0E12]'
                                  : 'border-[rgba(215,224,242,0.2)] bg-[var(--bg-surface)]/88'
                              }`}
                            >
                              {selected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                            </div>
                          </div>

                          <h3 className="mt-2.5 text-sm font-semibold text-[#ECEFF6]">
                            {preset.title}
                          </h3>
                          <p className="mt-1 text-xs leading-relaxed text-[#9BA3B5]">
                            {preset.subtitle}
                          </p>
                        </div>

                        <div className="mt-3.5 rounded-lg border border-[rgba(215,224,242,0.06)] bg-[var(--bg-rail)]/90 p-2 space-y-0.5">
                          {cvarEntries.slice(0, 3).map(([k, v]) => (
                            <div
                              key={k}
                              className="flex items-center justify-between font-mono text-[10px]"
                            >
                              <span className="truncate pr-2 text-[#9BA3B5]">{k}</span>
                              <span className="shrink-0 text-[var(--brass-accent)]">= {v}</span>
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
        )}

        {/* TAB 3: PAK RUNTIME, F10 RELOAD & MOD HOTKEYS */}
        {subTab === 'runtime' && (
          <div className="space-y-5">
            <section className="rounded-[14px] border border-[rgba(215,224,242,0.07)] bg-[var(--bg-surface)]/88 p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[rgba(var(--accent-rgb),0.4)] bg-[rgba(var(--accent-rgb),0.12)] text-[var(--brass-accent)]">
                    <ShieldCheck className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="font-display text-base font-semibold text-[#ECEFF6]">
                        {t('pakLoaderTitle')}
                      </h2>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold border ${
                          pakStatus?.canLoadUnsignedPaks
                            ? 'border-[#5CC48A]/40 bg-[#5CC48A]/12 text-[#5CC48A]'
                            : 'border-[rgba(var(--accent-rgb),0.4)] bg-[rgba(var(--accent-rgb),0.12)] text-[var(--accent-bright)]'
                        }`}
                      >
                        {pakStatus?.canLoadUnsignedPaks ? t('ready') : 'Standby'}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#9BA3B5]">{pakStatus?.advice}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {pakStatus?.patternMismatch && (
                    <button
                      type="button"
                      disabled={syncingPatterns}
                      onClick={onSyncPatterns}
                      className="btn-obsidian inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold text-[var(--accent-bright)]"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${syncingPatterns ? 'animate-spin' : ''}`} />
                      <span>{t('updates')}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={deployingRuntime || runningFullRepair || activeMode !== 'hybrid'}
                    onClick={onDeployRuntime}
                    className="btn-gold inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs"
                  >
                    {deployingRuntime ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {(gameStatus.running && !pakStatus?.canLoadUnsignedPaks) ||
                      pakStatus?.gameRunningUnattached
                        ? t('forceRepairPakLoader')
                        : pakStatus?.canLoadUnsignedPaks
                          ? t('verifyPakLoader')
                          : t('installPakLoader')}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={runningFullRepair || deployingRuntime}
                    onClick={onRunFullRepair}
                    title={t('fullRepairDesc')}
                    className="btn-obsidian inline-flex items-center gap-1.5 rounded-lg border border-[rgba(var(--accent-rgb),0.45)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-bright)] hover:border-[var(--brass-accent)] disabled:opacity-50"
                  >
                    {runningFullRepair ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--brass-accent)]" />
                    ) : (
                      <Wrench className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
                    )}
                    <span>
                      {runningFullRepair ? t('fullRepairRunning') : t('fullRepairBtn')}
                    </span>
                  </button>
                </div>
              </div>

              {repairReport && (
                <div
                  className={`rounded-[10px] border p-3.5 text-xs space-y-2 ${
                    repairReport.ok && repairReport.warnings.length === 0
                      ? 'border-[#5CC48A]/40 bg-[#5CC48A]/8'
                      : 'border-[rgba(var(--accent-rgb),0.4)] bg-[rgba(var(--accent-rgb),0.08)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#ECEFF6] flex items-center gap-1.5">
                      {repairReport.ok && repairReport.warnings.length === 0 ? (
                        <CheckCircle2 className="h-4 w-4 text-[#5CC48A]" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-[var(--accent-bright)]" />
                      )}
                      {t('fullRepairBtn')}
                    </span>
                    <button
                      type="button"
                      onClick={() => setRepairReport(null)}
                      className="text-[11px] text-[#9BA3B5] hover:text-[#ECEFF6]"
                    >
                      Dismiss
                    </button>
                  </div>
                  <ul className="space-y-1 text-[11px] text-[#cbd5e1]">
                    {repairReport.steps.map((s, idx) => (
                      <li key={idx} className="flex items-start gap-1.5">
                        <Check className="h-3 w-3 mt-0.5 shrink-0 text-[#5CC48A]" />
                        <span>{s}</span>
                      </li>
                    ))}
                    {repairReport.warnings.map((w, idx) => (
                      <li key={`w-${idx}`} className="flex items-start gap-1.5 text-[var(--accent-bright)]">
                        <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />
                        <span>{w}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div className="rounded-[10px] border border-[rgba(215,224,242,0.06)] bg-[#111318] p-3">
                  <div className="text-[11px] text-[#5E6576]">Win64 ASI Loader</div>
                  <div className="mt-1 font-mono font-semibold text-[#ECEFF6]">
                    {pakStatus?.asiLoaderPresent
                      ? pakStatus.asiLoaderFile || 'winmm.dll'
                      : t('statusDisabled')}
                  </div>
                </div>
                <div className="rounded-[10px] border border-[rgba(215,224,242,0.06)] bg-[#111318] p-3">
                  <div className="text-[11px] text-[#5E6576]">SilveriumRuntime</div>
                  <div className="mt-1 font-mono font-semibold text-[#ECEFF6]">
                    {pakStatus?.sigBypassPluginPresent
                      ? pakStatus.sigBypassPluginFile || 'SilveriumRuntime.asi'
                      : t('statusDisabled')}
                  </div>
                </div>
                <div className="rounded-[10px] border border-[rgba(215,224,242,0.06)] bg-[#111318] p-3">
                  <div className="text-[11px] text-[#5E6576]">UE5 .PAK / IoStore</div>
                  <div className="mt-1 font-mono font-semibold text-[var(--brass-accent)]">
                    {pakStatus?.pakModsEnabled ?? 0} {t('activeWord')}
                    {typeof pakStatus?.mountedPakCount === 'number'
                      ? ` (${pakStatus.mountedPakCount})`
                      : ''}
                  </div>
                </div>
              </div>
            </section>

            {/* Live F10 Hot-Reload Card */}
            <section className="rounded-[14px] border border-[rgba(215,224,242,0.07)] bg-[var(--bg-surface)]/88 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-start gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[rgba(var(--accent-rgb),0.4)] bg-[rgba(var(--accent-rgb),0.12)] text-[var(--brass-accent)]">
                    <Zap className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#ECEFF6]">
                      {t('instantReloadTitle')}
                    </h2>
                    <p className="mt-0.5 font-mono text-xs text-[var(--brass-accent)]">
                      {formatReloadTime(gameStatus.lastReloadAt)}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={pulsing}
                  onClick={onPulseNow}
                  className="btn-gold inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs"
                >
                  {pulsing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>{t('sendF10')}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div className="rounded-[10px] border border-[rgba(215,224,242,0.06)] bg-[#111318] p-3.5 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[#ECEFF6]">
                    <Cpu className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
                    <span>{gameStatus.platform === 'linux' ? 'Wine IPC / Key Mode' : 'Win32 Mode'}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => updateConfig({ reloadKeyMode: 'postmessage' })}
                      className={`rounded-lg border p-2 text-left text-xs transition ${
                        reloadMode === 'postmessage'
                          ? 'border-[rgba(var(--accent-rgb),0.5)] bg-[rgba(var(--accent-rgb),0.14)] text-[#ECEFF6]'
                          : 'border-[rgba(215,224,242,0.07)] bg-[var(--bg-surface)]/88 text-[#9BA3B5]'
                      }`}
                    >
                      <div className="font-semibold">PostMessage</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => updateConfig({ reloadKeyMode: 'sendinput' })}
                      className={`rounded-lg border p-2 text-left text-xs transition ${
                        reloadMode === 'sendinput'
                          ? 'border-[rgba(var(--accent-rgb),0.5)] bg-[rgba(var(--accent-rgb),0.14)] text-[#ECEFF6]'
                          : 'border-[rgba(215,224,242,0.07)] bg-[var(--bg-surface)]/88 text-[#9BA3B5]'
                      }`}
                    >
                      <div className="font-semibold">SendInput</div>
                    </button>
                  </div>
                </div>

                <div className="rounded-[10px] border border-[rgba(215,224,242,0.06)] bg-[#111318] p-3.5 flex items-center justify-between gap-4">
                  <div className="text-xs font-semibold text-[#ECEFF6]">
                    {t('autoReloadToggle')}
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoReload}
                    onClick={() => updateConfig({ autoReloadOnToggle: !autoReload })}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                      autoReload ? 'bg-[var(--brass-accent)]' : 'bg-[#262A36]'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-[var(--bg-rail)]/90 transition-transform ${
                        autoReload ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              </div>
            </section>

            {/* Active Mod Hotkeys Matrix */}
            <section className="rounded-[14px] border border-[rgba(215,224,242,0.07)] bg-[var(--bg-surface)]/88 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-[rgba(var(--accent-rgb),0.4)] bg-[rgba(var(--accent-rgb),0.12)] text-[var(--brass-accent)]">
                    <Keyboard className="h-5 w-5" />
                  </div>
                  <h2 className="font-display text-base font-semibold text-[#ECEFF6]">
                    {t('hotkeysTableTitle')}
                  </h2>
                </div>
                <span className="rounded-full border border-[rgba(215,224,242,0.1)] bg-[#111318] px-3 py-1 font-mono text-xs text-[#9BA3B5]">
                  {activeKeybindCount}
                </span>
              </div>

              {activePakToggleMods.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--brass-accent)]">
                    Active .PAK Menu &amp; Part Toggles
                  </div>
                  <div className="grid gap-2 md:grid-cols-2">
                    {activePakToggleMods.map((mod) => (
                      <div
                        key={mod.id}
                        className="rounded-[10px] border border-[rgba(var(--accent-rgb),0.22)] bg-[#111318] p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-[#ECEFF6]">
                            {mod.name}
                          </span>
                          {mod.version && (
                            <span className="font-mono text-[10px] text-[#9BA3B5]">
                              {mod.version}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {(mod.pakToggles || []).map((action) => (
                            <button
                              key={action.id}
                              type="button"
                              onClick={() =>
                                void window.silverium.triggerModToggleKey({
                                  modId: mod.id,
                                  key: action.originalKey,
                                })
                              }
                              className="inline-flex items-center gap-1.5 rounded-md border border-[rgba(215,224,242,0.12)] bg-[var(--bg-surface)]/88 px-2 py-1 text-[10px] text-[#ECEFF6] hover:border-[rgba(var(--accent-rgb),0.55)]"
                            >
                              <span>{action.label}</span>
                              <span className="font-mono font-bold text-[var(--brass-accent)]">
                                {action.customKey || action.originalKey}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeKeybindMods.length === 0 && activePakToggleMods.length === 0 ? (
                <div className="rounded-[12px] border border-dashed border-[rgba(215,224,242,0.12)] bg-[#111318] p-7 text-center">
                  <Sliders className="mx-auto mb-2 h-6 w-6 text-[#5E6576]" />
                  <p className="text-xs font-medium text-[#ECEFF6]">{t('noHotkeys')}</p>
                  {disabledKeybindModCount > 0 && (
                    <p className="mt-1 font-mono text-[11px] text-[#9BA3B5]">
                      ({disabledKeybindModCount})
                    </p>
                  )}
                </div>
              ) : activeKeybindMods.length > 0 ? (
                <div className="overflow-x-auto rounded-[10px] border border-[rgba(215,224,242,0.07)] bg-[#111318]">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[rgba(215,224,242,0.07)] bg-[var(--bg-surface)]/80 text-[10px] uppercase tracking-wider text-[#5E6576]">
                        <th className="py-2.5 px-4">Mod</th>
                        <th className="py-2.5 px-4">Section</th>
                        <th className="py-2.5 px-4">Vars</th>
                        <th className="py-2.5 px-4 w-36">Key</th>
                        <th className="py-2.5 px-4 w-24">Val</th>
                        <th className="py-2.5 px-4 w-24 text-right">{t('save')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[rgba(215,224,242,0.06)]">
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
                            <tr key={rowId} className="hover:bg-white/[0.02]">
                              <td className="py-2.5 px-4 font-semibold text-[#ECEFF6]">
                                {mod.name}
                              </td>
                              <td className="py-2.5 px-4 font-mono text-[var(--brass-accent)]">
                                {kb.section.replace(/^Key_?/i, '') || kb.section}
                              </td>
                              <td className="py-2.5 px-4">
                                {varEntries.length > 0 ? (
                                  <div className="flex flex-wrap gap-1">
                                    {varEntries.map(([vName, vCycle]) => (
                                      <span
                                        key={vName}
                                        className="rounded bg-[var(--bg-elevated)]/90 px-2 py-0.5 font-mono text-[10px] text-[#9BA3B5]"
                                      >
                                        {vName}: {vCycle}
                                      </span>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="text-[#5E6576]">—</span>
                                )}
                              </td>
                              <td className="py-2.5 px-4">
                                <input
                                  type="text"
                                  value={draft.key}
                                  onChange={(e) =>
                                    setDrafts((prev) => ({
                                      ...prev,
                                      [rowId]: { ...draft, key: e.target.value },
                                    }))
                                  }
                                  className="w-full rounded-md border border-[rgba(215,224,242,0.12)] bg-[var(--bg-rail)]/90 px-2.5 py-1 font-mono text-xs text-[#ECEFF6] focus:border-[var(--brass-accent)] focus:outline-none"
                                />
                              </td>
                              <td className="py-2.5 px-4">
                                <input
                                  type="text"
                                  value={draft.activeValue}
                                  disabled={varEntries.length === 0}
                                  onChange={(e) =>
                                    setDrafts((prev) => ({
                                      ...prev,
                                      [rowId]: { ...draft, activeValue: e.target.value },
                                    }))
                                  }
                                  className="w-full rounded-md border border-[rgba(215,224,242,0.12)] bg-[var(--bg-rail)]/90 px-2 py-1 font-mono text-xs text-[#ECEFF6] focus:border-[var(--brass-accent)] focus:outline-none disabled:opacity-40"
                                />
                              </td>
                              <td className="py-2.5 px-4 text-right">
                                <button
                                  type="button"
                                  disabled={!isDirty || isSaving}
                                  onClick={() => handleSaveKeybind(mod, kb)}
                                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                                    isDirty
                                      ? 'bg-[var(--brass-accent)] text-[#0D0E12]'
                                      : 'bg-[var(--bg-elevated)]/90 text-[#5E6576] cursor-not-allowed'
                                  }`}
                                >
                                  {isSaving ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Save className="h-3 w-3" />
                                  )}
                                  <span>{t('save')}</span>
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}