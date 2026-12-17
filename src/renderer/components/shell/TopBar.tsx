import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  CloudDownload,
  Cpu,
  FlaskConical,
  Layers,
  Play,
  PowerOff,
  Rocket,
  Shield,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Wand2,
} from 'lucide-react';
import type { LaunchTarget, ModdingMode } from '../../../shared/types';
import { SILVERIUM_BRANDING } from '../../../shared/branding';
import { useApp } from '../../state/AppContext';

export function TopBar() {
  const {
    config,
    updateConfig,
    gameStatus,
    setGuidesOpen,
    setTransparencyOpen,
    troubleshooterOpen,
    setTroubleshooterOpen,
    handleSetModdingMode,
    handleSyncCloudDb,
    refreshLibrary,
    notify,
    t,
  } = useApp();

  const launchLabels: Record<LaunchTarget, string> = {
    auto: t('topbar.launchTargets.auto.title'),
    launcher: t('topbar.launchTargets.launcher.title'),
    xxmi: t('topbar.launchTargets.xxmi.title'),
    client: t('topbar.launchTargets.client.title'),
  };

  const modeOptions: Array<{
    id: ModdingMode;
    label: string;
    tooltip: string;
    activeClass: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: 'safe',
      label: t('topbar.modes.safe.label'),
      tooltip: t('topbar.modes.safe.tooltip'),
      activeClass:
        'border-[#4ade80]/50 bg-[#4ade80]/18 text-[#86efac] shadow-sm shadow-[#4ade80]/10',
      icon: Shield,
    },
    {
      id: 'hybrid',
      label: t('topbar.modes.hybrid.label'),
      tooltip: t('topbar.modes.hybrid.tooltip'),
      activeClass:
        'border-[#e5c17b]/55 bg-[#e5c17b]/20 text-[#e5c17b] shadow-sm shadow-[#e5c17b]/10',
      icon: Layers,
    },
    {
      id: 'xxmi-only',
      label: t('topbar.modes.xxmiOnly.label'),
      tooltip: t('topbar.modes.xxmiOnly.tooltip'),
      activeClass:
        'border-[#6ec8f5]/50 bg-[#6ec8f5]/18 text-[#7dd3fc] shadow-sm shadow-[#6ec8f5]/10',
      icon: Sparkles,
    },
  ];

  const [launchMenuOpen, setLaunchMenuOpen] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const preferredTarget: LaunchTarget = config?.preferredLaunchTarget || 'auto';
  const activeMode: ModdingMode = config?.moddingMode || gameStatus.moddingMode || 'hybrid';
  const spmiReady = Boolean(gameStatus.spmiReady);
  const pakRuntimeActive = Boolean(gameStatus.pakLoader?.canLoadUnsignedPaks);
  const overlayHotkey = config?.overlayHotkey || '+';

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setLaunchMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const onModeClick = async (mode: ModdingMode) => {
    if (mode === activeMode || busyAction !== null) return;
    setBusyAction('mode');
    try {
      await handleSetModdingMode(mode);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisableAll = async () => {
    setBusyAction('disableAll');
    try {
      await window.silverium.disableAllMods();
      await refreshLibrary();
      notify(t('topbar.toasts.disabledAll'), 'info');
    } catch (err) {
      notify(
        t('topbar.toasts.disableAllFailed', {
          error: err instanceof Error ? err.message : String(err),
        }),
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleRandomize = async () => {
    setBusyAction('randomize');
    try {
      await window.silverium.randomizeMods();
      await refreshLibrary();
      notify(t('topbar.toasts.randomized'), 'success');
    } catch (err) {
      notify(
        t('topbar.toasts.randomizeFailed', {
          error: err instanceof Error ? err.message : String(err),
        }),
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleOverlay = async () => {
    try {
      const res = await window.silverium.toggleOverlayWindow();
      notify(
        res.open
          ? t('topbar.toasts.overlayOpened', { hotkey: overlayHotkey })
          : t('topbar.toasts.overlayClosed'),
        'info'
      );
    } catch (err) {
      notify(
        t('topbar.toasts.overlayFailed', {
          error: err instanceof Error ? err.message : String(err),
        }),
        'error'
      );
    }
  };

  const handleLaunch = async (target: LaunchTarget, persistChoice = false) => {
    setLaunchMenuOpen(false);
    setBusyAction('launch');
    try {
      if (persistChoice && target !== preferredTarget) {
        await updateConfig({ preferredLaunchTarget: target });
      }
      const res = await window.silverium.launchGame(target);
      if (res && !res.ok) {
        notify(res.error || t('topbar.toasts.launchError'), 'warning');
      } else {
        const label = launchLabels[res?.usedTarget || target] || SILVERIUM_BRANDING.gameTitle;
        notify(
          res?.note || t('topbar.toasts.launchingTarget', { target: res?.launchedExe || label }),
          res?.note ? 'info' : 'success'
        );
      }
    } catch (err) {
      notify(
        t('topbar.toasts.launchFailed', {
          error: err instanceof Error ? err.message : String(err),
        }),
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const activeModeLabel =
    modeOptions.find((o) => o.id === activeMode)?.label || activeMode.toUpperCase();

  return (
    <header className="relative z-40 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[#dfe6f6]/10 bg-[#0f1324]/85 px-4 backdrop-blur-md">
      {/* Left utility buttons */}
      <div className="flex items-center gap-1.5">
        <button
          onClick={() => setGuidesOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe6f6]/10 bg-[#12172a]/80 px-2.5 py-1.5 text-xs font-medium text-[#dfe6f6] transition hover:border-[#e5c17b]/35 hover:text-[#e5c17b]"
        >
          <BookOpen className="h-3.5 w-3.5 text-[#e5c17b]" />
          {t('topbar.guides')}
        </button>

        <button
          onClick={() => setTransparencyOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#e5c17b]/25 bg-[#e5c17b]/10 px-2.5 py-1.5 text-xs font-medium text-[#e5c17b] transition hover:border-[#e5c17b]/50 hover:bg-[#e5c17b]/18"
          title={t('topbar.safetyTooltip', { version: SILVERIUM_BRANDING.version })}
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          {t('topbar.safetyBadge', { version: SILVERIUM_BRANDING.version })}
        </button>

        <button
          onClick={handleToggleOverlay}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
            gameStatus.overlayOpen
              ? 'border-[#e5c17b]/55 bg-[#e5c17b]/20 text-[#e5c17b]'
              : 'border-[#dfe6f6]/10 bg-[#12172a]/80 text-[#b8c4e0] hover:border-[#e5c17b]/35 hover:text-[#dfe6f6]'
          }`}
          title={t('topbar.hudTooltip', { hotkey: overlayHotkey })}
        >
          <Layers className="h-3.5 w-3.5 text-[#e5c17b]" />
          {t('topbar.hudButton', { hotkey: overlayHotkey })}
        </button>

        <button
          onClick={() => setTroubleshooterOpen(!troubleshooterOpen)}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
            troubleshooterOpen
              ? 'border-[#e5c17b]/50 bg-[#e5c17b]/15 text-[#e5c17b]'
              : 'border-[#dfe6f6]/10 bg-[#12172a]/80 text-[#b8c4e0] hover:border-[#e5c17b]/35 hover:text-[#dfe6f6]'
          }`}
        >
          <FlaskConical className="h-3.5 w-3.5 text-[#e5c17b]" />
          {t('topbar.issues')}
        </button>

        <button
          onClick={handleSyncCloudDb}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe6f6]/10 bg-[#12172a]/80 px-2.5 py-1.5 text-xs font-medium text-[#b8c4e0] transition hover:border-[#e5c17b]/35 hover:text-[#dfe6f6]"
          title={t('topbar.syncDbTooltip')}
        >
          <CloudDownload className="h-3.5 w-3.5 text-[#8f9bbd]" />
          {t('topbar.syncDb')}
        </button>
      </div>

      {/* Center / Right: 3-Pill Modding Mode Switcher + Quick Actions + Launch Game */}
      <div className="flex items-center gap-2">
        {/* 3-Pill Dedicated Modding Mode Switcher */}
        <div
          className="flex items-center gap-0.5 rounded-xl border border-[#dfe6f6]/12 bg-[#090b14]/90 p-0.5"
          title={t('topbar.modeSwitcherTooltip')}
        >
          {modeOptions.map((opt) => {
            const Icon = opt.icon;
            const isCurrent = activeMode === opt.id;
            return (
              <button
                key={opt.id}
                onClick={() => onModeClick(opt.id)}
                disabled={busyAction === 'mode'}
                title={opt.tooltip}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-60 ${
                  isCurrent
                    ? opt.activeClass
                    : 'border-transparent text-[#8f9bbd] hover:bg-white/5 hover:text-[#dfe6f6]'
                }`}
              >
                <Icon className="h-3 w-3" />
                {opt.label}
              </button>
            );
          })}
        </div>

        <button
          onClick={handleDisableAll}
          disabled={busyAction !== null}
          className="inline-flex items-center gap-1 rounded-lg border border-[#dfe6f6]/10 bg-[#12172a]/80 px-2.5 py-1.5 text-xs font-medium text-[#b8c4e0] transition hover:border-[#e05263]/40 hover:bg-[#e05263]/10 hover:text-[#ff9aa6] disabled:opacity-50"
          title={t('topbar.disableAllTooltip')}
        >
          <PowerOff className="h-3.5 w-3.5" />
          {t('topbar.disableAll')}
        </button>

        <button
          onClick={handleRandomize}
          disabled={busyAction !== null}
          className="inline-flex items-center gap-1 rounded-lg border border-[#dfe6f6]/10 bg-[#12172a]/80 px-2.5 py-1.5 text-xs font-medium text-[#b8c4e0] transition hover:border-[#e5c17b]/40 hover:text-[#e5c17b] disabled:opacity-50"
          title={t('topbar.randomizeTooltip')}
        >
          <Shuffle className="h-3.5 w-3.5" />
          {t('topbar.randomize')}
        </button>

        {/* Launch Game Split Dropdown */}
        <div className="relative flex items-center" ref={menuRef}>
          <button
            onClick={() => handleLaunch(preferredTarget)}
            disabled={busyAction !== null}
            title={t('topbar.launchTooltip', {
              target: launchLabels[preferredTarget],
              mode: activeModeLabel,
            })}
            className="inline-flex items-center gap-2 rounded-l-lg bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-3.5 py-1.5 text-xs font-semibold tracking-wide text-[#090b14] shadow-md shadow-[#c89b4b]/15 transition hover:brightness-110 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            {t('topbar.launchGame')}
          </button>
          <button
            onClick={() => setLaunchMenuOpen((o) => !o)}
            disabled={busyAction !== null}
            className="inline-flex items-center justify-center rounded-r-lg border-l border-[#090b14]/25 bg-[#e5c17b] px-2 py-1.5 text-[#090b14] transition hover:brightness-110 disabled:opacity-50"
            title={t('topbar.chooseLaunchMode')}
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>

          {launchMenuOpen && (
            <div className="absolute right-0 top-full z-50 mt-2 w-80 overflow-hidden rounded-xl border border-[#e5c17b]/35 bg-[#0d1122] py-1.5 shadow-2xl">
              {/* Smart Launch (Auto) */}
              <button
                onClick={() => handleLaunch('auto', true)}
                className="flex w-full items-start justify-between gap-2 px-3.5 py-2.5 text-left text-xs text-[#dfe6f6] transition hover:bg-[#e5c17b]/15"
              >
                <div className="flex items-start gap-2.5">
                  <Wand2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#e5c17b]" />
                  <div>
                    <div className="flex items-center gap-1.5 font-semibold">
                      <span>{t('topbar.launchTargets.auto.title')}</span>
                      {pakRuntimeActive && (
                        <span className="rounded border border-[#4ade80]/35 bg-[#4ade80]/15 px-1.5 py-0.5 text-[9px] font-semibold text-[#86efac]">
                          {t('topbar.launchTargets.auto.badge')}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-[#8f9bbd]">
                      {t('topbar.launchTargets.auto.shortDesc')}
                    </div>
                  </div>
                </div>
                {preferredTarget === 'auto' && (
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#e5c17b]" />
                )}
              </button>

              {/* Official Launcher */}
              <button
                onClick={() => handleLaunch('launcher', true)}
                className="flex w-full items-start justify-between gap-2 px-3.5 py-2.5 text-left text-xs text-[#dfe6f6] transition hover:bg-white/5"
              >
                <div className="flex items-start gap-2.5">
                  <Rocket className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4ade80]" />
                  <div>
                    <div className="font-semibold">
                      {t('topbar.launchTargets.launcher.title')}
                    </div>
                    <div className="text-[10px] text-[#8f9bbd]">
                      {t('topbar.launchTargets.launcher.shortDesc')}
                    </div>
                  </div>
                </div>
                {preferredTarget === 'launcher' && (
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#e5c17b]" />
                )}
              </button>

              {/* XXMI / Mod Loader */}
              <button
                onClick={() => {
                  if (spmiReady) void handleLaunch('xxmi', true);
                }}
                disabled={!spmiReady}
                className={`flex w-full items-start justify-between gap-2 px-3.5 py-2.5 text-left text-xs transition ${
                  spmiReady
                    ? 'text-[#dfe6f6] hover:bg-[#e5c17b]/15'
                    : 'cursor-not-allowed text-[#8f9bbd] opacity-50'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#6ec8f5]" />
                  <div>
                    <div className="flex items-center gap-1.5 font-semibold">
                      <span>{t('topbar.launchTargets.xxmi.title')}</span>
                      {!spmiReady && (
                        <span className="rounded border border-amber-400/35 bg-amber-400/12 px-1.5 py-0.5 text-[9px] font-semibold text-amber-300">
                          {t('topbar.launchTargets.xxmi.awaitingBadge')}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-[#8f9bbd]">
                      {spmiReady
                        ? t('topbar.launchTargets.xxmi.readyDesc')
                        : t('topbar.launchTargets.xxmi.pendingDesc')}
                    </div>
                  </div>
                </div>
                {spmiReady && preferredTarget === 'xxmi' && (
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#e5c17b]" />
                )}
              </button>

              <div className="my-1 border-t border-[#dfe6f6]/10" />

              {/* Direct Client (Advanced) */}
              <button
                onClick={() => handleLaunch('client', true)}
                className="flex w-full items-start justify-between gap-2 px-3.5 py-2 text-left text-xs text-[#8f9bbd] transition hover:bg-white/5 hover:text-[#dfe6f6]"
              >
                <div className="flex items-start gap-2.5">
                  <Cpu className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8f9bbd]" />
                  <div>
                    <div className="font-medium">{t('topbar.launchTargets.client.title')}</div>
                    <div className="text-[10px] text-[#8f9bbd]/80">
                      {t('topbar.launchTargets.client.shortDesc')}
                    </div>
                  </div>
                </div>
                {preferredTarget === 'client' && (
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#e5c17b]" />
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}