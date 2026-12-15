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

const LAUNCH_LABELS: Record<LaunchTarget, string> = {
  auto: 'Smart Launch (Auto)',
  launcher: 'Official Launcher',
  aurora: 'Aurora Pak Launcher',
  xxmi: 'XXMI / Mod Loader',
  client: 'Direct Client (Advanced)',
};

const MODE_OPTIONS: Array<{
  id: ModdingMode;
  label: string;
  tooltip: string;
  activeClass: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'safe',
    label: 'Safe',
    tooltip: 'Clean Vanilla • 0 Game Files on disk (loadout preserved)',
    activeClass:
      'border-[#4ade80]/50 bg-[#4ade80]/18 text-[#86efac] shadow-sm shadow-[#4ade80]/10',
    icon: Shield,
  },
  {
    id: 'hybrid',
    label: 'Hybrid',
    tooltip: 'PAK + ASI + XXMI • Default full modding mode',
    activeClass:
      'border-[#e5c17b]/55 bg-[#e5c17b]/20 text-[#e5c17b] shadow-sm shadow-[#e5c17b]/10',
    icon: Layers,
  },
  {
    id: 'xxmi-only',
    label: 'XXMI Only',
    tooltip: 'External GPU Only • Paks & Win64 plugins paused off disk',
    activeClass:
      'border-[#6ec8f5]/50 bg-[#6ec8f5]/18 text-[#7dd3fc] shadow-sm shadow-[#6ec8f5]/10',
    icon: Sparkles,
  },
];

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
  } = useApp();

  const [launchMenuOpen, setLaunchMenuOpen] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const preferredTarget: LaunchTarget = config?.preferredLaunchTarget || 'auto';
  const activeMode: ModdingMode = config?.moddingMode || gameStatus.moddingMode || 'hybrid';
  const spmiReady = Boolean(gameStatus.spmiReady);
  const auroraDetected = Boolean(gameStatus.pakLoader?.auroraDetected || config?.auroraExePath);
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
      notify('Disabled all unlocked mods.', 'info');
    } catch (err) {
      notify(
        `Disable All failed: ${err instanceof Error ? err.message : String(err)}`,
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
      notify('Randomized character mod loadout.', 'success');
    } catch (err) {
      notify(
        `Randomize failed: ${err instanceof Error ? err.message : String(err)}`,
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
          ? `Opened In-Game HUD Overlay (press [${overlayHotkey}] anytime to toggle).`
          : 'Closed In-Game HUD Overlay.',
        'info'
      );
    } catch (err) {
      notify(
        `Overlay toggle failed: ${err instanceof Error ? err.message : String(err)}`,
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
        notify(
          res.error || 'Could not launch Silver Palace. Check paths in Settings.',
          'warning'
        );
      } else {
        const label = LAUNCH_LABELS[res?.usedTarget || target] || 'Silver Palace';
        notify(
          res?.note || `Launching ${res?.launchedExe || label}...`,
          res?.note ? 'info' : 'success'
        );
      }
    } catch (err) {
      notify(
        `Launch failed: ${err instanceof Error ? err.message : String(err)}`,
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <header className="relative z-40 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[#dfe6f6]/10 bg-[#0f1324]/85 px-4 backdrop-blur-md">
      {/* Left utility buttons */}
      <div className="flex items-center gap-1.5">
        <button
          onClick={() => setGuidesOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe6f6]/10 bg-[#12172a]/80 px-2.5 py-1.5 text-xs font-medium text-[#dfe6f6] transition hover:border-[#e5c17b]/35 hover:text-[#e5c17b]"
        >
          <BookOpen className="h-3.5 w-3.5 text-[#e5c17b]" />
          Guides
        </button>

        <button
          onClick={() => setTransparencyOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#e5c17b]/25 bg-[#e5c17b]/10 px-2.5 py-1.5 text-xs font-medium text-[#e5c17b] transition hover:border-[#e5c17b]/50 hover:bg-[#e5c17b]/18"
          title="View v1.2.0 Changelog & Code Safety Transparency"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          v{SILVERIUM_BRANDING.version} &amp; Safety
        </button>

        <button
          onClick={handleToggleOverlay}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
            gameStatus.overlayOpen
              ? 'border-[#e5c17b]/55 bg-[#e5c17b]/20 text-[#e5c17b]'
              : 'border-[#dfe6f6]/10 bg-[#12172a]/80 text-[#b8c4e0] hover:border-[#e5c17b]/35 hover:text-[#dfe6f6]'
          }`}
          title={`Toggle floating In-Game HUD Overlay (${overlayHotkey})`}
        >
          <Layers className="h-3.5 w-3.5 text-[#e5c17b]" />
          HUD ({overlayHotkey})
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
          Issues
        </button>

        <button
          onClick={handleSyncCloudDb}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe6f6]/10 bg-[#12172a]/80 px-2.5 py-1.5 text-xs font-medium text-[#b8c4e0] transition hover:border-[#e5c17b]/35 hover:text-[#dfe6f6]"
          title="Sync Silver Palace Cloud DB & check for updates"
        >
          <CloudDownload className="h-3.5 w-3.5 text-[#8f9bbd]" />
          Sync DB
        </button>
      </div>

      {/* Center / Right: 3-Pill Modding Mode Switcher + Quick Actions + Launch Game */}
      <div className="flex items-center gap-2">
        {/* 3-Pill Dedicated Modding Mode Switcher */}
        <div
          className="flex items-center gap-0.5 rounded-xl border border-[#dfe6f6]/12 bg-[#090b14]/90 p-0.5"
          title="Dedicated Modding Mode (instant non-destructive disk sync)"
        >
          {MODE_OPTIONS.map((opt) => {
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
          title="Disable all unlocked mods"
        >
          <PowerOff className="h-3.5 w-3.5" />
          Disable All
        </button>

        <button
          onClick={handleRandomize}
          disabled={busyAction !== null}
          className="inline-flex items-center gap-1 rounded-lg border border-[#dfe6f6]/10 bg-[#12172a]/80 px-2.5 py-1.5 text-xs font-medium text-[#b8c4e0] transition hover:border-[#e5c17b]/40 hover:text-[#e5c17b] disabled:opacity-50"
          title="Randomize character mod loadout"
        >
          <Shuffle className="h-3.5 w-3.5" />
          Randomize
        </button>

        {/* Launch Game Split Dropdown */}
        <div className="relative flex items-center" ref={menuRef}>
          <button
            onClick={() => handleLaunch(preferredTarget)}
            disabled={busyAction !== null}
            title={`Active Launch Mode: ${LAUNCH_LABELS[preferredTarget]} (${activeMode.toUpperCase()} mode)`}
            className="inline-flex items-center gap-2 rounded-l-lg bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-3.5 py-1.5 text-xs font-semibold tracking-wide text-[#090b14] shadow-md shadow-[#c89b4b]/15 transition hover:brightness-110 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            Launch Game
          </button>
          <button
            onClick={() => setLaunchMenuOpen((o) => !o)}
            disabled={busyAction !== null}
            className="inline-flex items-center justify-center rounded-r-lg border-l border-[#090b14]/25 bg-[#e5c17b] px-2 py-1.5 text-[#090b14] transition hover:brightness-110 disabled:opacity-50"
            title="Choose Launch Mode"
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
                    <div className="font-semibold">Smart Launch (Auto)</div>
                    <div className="text-[10px] text-[#8f9bbd]">
                      Official Launcher / Aurora handshake (Mod-Ready)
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
                    <div className="font-semibold">Official Launcher</div>
                    <div className="text-[10px] text-[#8f9bbd]">
                      Launcher.exe • Authenticated game start
                    </div>
                  </div>
                </div>
                {preferredTarget === 'launcher' && (
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#e5c17b]" />
                )}
              </button>

              {/* Aurora Pak Launcher */}
              <button
                onClick={() => {
                  if (auroraDetected) void handleLaunch('aurora', true);
                }}
                disabled={!auroraDetected}
                className={`flex w-full items-start justify-between gap-2 px-3.5 py-2.5 text-left text-xs transition ${
                  auroraDetected
                    ? 'text-[#dfe6f6] hover:bg-[#e5c17b]/15'
                    : 'cursor-not-allowed text-[#8f9bbd] opacity-50'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <Layers className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#e5c17b]" />
                  <div>
                    <div className="flex items-center gap-1.5 font-semibold">
                      <span>Aurora Pak Launcher</span>
                      {!auroraDetected && (
                        <span className="rounded border border-amber-400/35 bg-amber-400/12 px-1.5 py-0.5 text-[9px] font-semibold text-amber-300">
                          Not Installed
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-[#8f9bbd]">
                      {auroraDetected
                        ? 'Aurora.exe • Mounts unsigned UE5 .pak / .utoc mods'
                        : 'Locate Aurora.exe in Settings for unsigned .pak bypass'}
                    </div>
                  </div>
                </div>
                {auroraDetected && preferredTarget === 'aurora' && (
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
                      <span>XXMI / Mod Loader</span>
                      {!spmiReady && (
                        <span className="rounded border border-amber-400/35 bg-amber-400/12 px-1.5 py-0.5 text-[9px] font-semibold text-amber-300">
                          Awaiting SPMI
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-[#8f9bbd]">
                      {spmiReady
                        ? 'XXMI Launcher.exe • Live F10 3DMigoto skins'
                        : 'Unlocks automatically when XXMI adds Silver Palace'}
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
                    <div className="font-medium">Direct Client (Advanced)</div>
                    <div className="text-[10px] text-[#8f9bbd]/80">
                      SilverPalaceClient.exe • Exits without launcher token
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
