import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUpCircle,
  Bell,
  Check,
  ChevronDown,
  Cpu,
  Crown,
  Globe,
  Layers,
  Minus,
  Play,
  Rocket,
  Shield,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import type { AppLanguage, LaunchTarget, ModdingMode } from '../../../shared/types';
import { SILVERIUM_BRANDING } from '../../../shared/branding';
import { LANGUAGE_OPTIONS } from '../../../shared/i18n';
import { DETECTIVE_TITLES } from '../../../shared/progression';
import { playUiSound } from '../../lib/soundEngine';
import { useApp } from '../../state/AppContext';

function isNewerVersion(remote: string | undefined, current: string): boolean {
  if (!remote) return false;
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const r = parse(remote);
  const c = parse(current);
  const len = Math.max(r.length, c.length);
  for (let i = 0; i < len; i++) {
    const rv = r[i] ?? 0;
    const cv = c[i] ?? 0;
    if (rv > cv) return true;
    if (rv < cv) return false;
  }
  return false;
}

export function TitleBar() {
  const {
    lang,
    setLang,
    t,
    config,
    updateConfig,
    mods,
    gameStatus,
    rankInfo,
    uiStyle,
    updateUiStyle,
    detectiveProfile,
    awardDetectiveXp,
    setActiveTab,
    handleSetModdingMode,
    openTransparencyModal,
    notify,
  } = useApp();

  const soundEnabled = uiStyle.soundEnabled !== false;
  const equippedTitle =
    DETECTIVE_TITLES.find((item) => item.id === detectiveProfile.equippedTitleId)?.label ||
    rankInfo.title;

  const [launchMenuOpen, setLaunchMenuOpen] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [busyMode, setBusyMode] = useState(false);
  const [launching, setLaunching] = useState(false);

  const menuRef = useRef<HTMLDivElement>(null);
  const langRef = useRef<HTMLDivElement>(null);

  const hasUpdate = isNewerVersion(config?.latestRemoteVersion, SILVERIUM_BRANDING.version);
  const remoteCleanVersion = config?.latestRemoteVersion?.replace(/^v/i, '');
  const preferredTarget: LaunchTarget = config?.preferredLaunchTarget || 'auto';
  const activeMode: ModdingMode = config?.moddingMode || gameStatus.moddingMode || 'hybrid';
  const pausedCount = mods.filter((m) => m.enabled && m.suspendedByMode).length;
  const restoreTargetMode: ModdingMode = config?.lastModdedMode || 'hybrid';
  const spmiReady = Boolean(gameStatus.spmiReady);
  const pakRuntimeActive = Boolean(gameStatus.pakLoader?.canLoadUnsignedPaks);
  const overlayHotkey = config?.overlayHotkey || '+';

  const currentLangOption =
    LANGUAGE_OPTIONS.find((opt) => opt.id === lang) || LANGUAGE_OPTIONS[0];

  const modeOptions: Array<{
    id: ModdingMode;
    label: string;
    tooltip: string;
    dotColor: string;
    activeClass: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: 'safe',
      label: t('modeVanilla'),
      tooltip: t('modeVanillaTip'),
      dotColor: '#5CC48A',
      activeClass: 'border-[#5CC48A]/45 bg-[#5CC48A]/14 text-[#9ef0c0]',
      icon: Shield,
    },
    {
      id: 'hybrid',
      label: t('modeModded'),
      tooltip: t('modeModdedTip'),
      dotColor: '#D4AF6A',
      activeClass: 'border-[rgba(var(--accent-rgb),0.5)] bg-[rgba(var(--accent-rgb),0.18)] text-[var(--accent-bright)]',
      icon: Layers,
    },
    {
      id: 'xxmi-only',
      label: t('modeXxmi'),
      tooltip: t('modeXxmiTip'),
      dotColor: '#6ec8f5',
      activeClass: 'border-[#6ec8f5]/45 bg-[#6ec8f5]/15 text-[#93ddfd]',
      icon: Sparkles,
    },
  ];

  const launchLabels: Record<LaunchTarget, string> = {
    auto: t('smartPlay'),
    launcher: t('officialLauncher'),
    epic: t('epicLauncher'),
    xxmi: t('xxmiLoader'),
    client: t('directClient'),
  };

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setLaunchMenuOpen(false);
      }
      if (langRef.current && !langRef.current.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const onSelectMode = async (mode: ModdingMode) => {
    if (mode === activeMode || busyMode) return;
    setBusyMode(true);
    try {
      await handleSetModdingMode(mode);
    } finally {
      setBusyMode(false);
    }
  };

  const handleSelectLanguage = async (nextLang: AppLanguage) => {
    setLangMenuOpen(false);
    if (nextLang === lang) return;
    await setLang(nextLang);
    const chosen = LANGUAGE_OPTIONS.find((o) => o.id === nextLang);
    if (chosen) {
      notify(`${chosen.label} (${chosen.gameTitle})`, 'info');
    }
  };

  const handleToggleOverlay = async () => {
    try {
      const res = await window.silverium.toggleOverlayWindow();
      notify(
        res.open
          ? `${t('hud')} [${overlayHotkey}]`
          : `${t('hud')} OFF`,
        'info'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not toggle HUD.', 'error');
    }
  };

  const handleLaunch = async (target: LaunchTarget, persistChoice = false) => {
    setLaunchMenuOpen(false);
    setLaunching(true);
    playUiSound('launch');
    try {
      if (persistChoice && target !== preferredTarget) {
        await updateConfig({ preferredLaunchTarget: target });
      }
      const res = await window.silverium.launchGame(target);
      if (res && !res.ok) {
        notify(
          res.error || 'Could not start Silver Palace. Check game paths in Settings.',
          'warning'
        );
      } else {
        const label = launchLabels[res?.usedTarget || target] || 'Silver Palace';
        void awardDetectiveXp(80, 'launches');
        notify(
          res?.note || `${res?.launchedExe || label}...`,
          res?.note ? 'info' : 'success'
        );
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Launch failed.', 'error');
    } finally {
      setLaunching(false);
    }
  };

  return (
    <header className="drag-region relative z-40 flex h-[42px] shrink-0 items-center justify-between border-b border-[rgba(215,224,242,0.08)] bg-[var(--bg-rail)]/90 px-3.5 backdrop-blur-xl select-none">
      {/* Left: Companion Launcher Crest & Title */}
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[rgba(var(--accent-rgb),0.45)] bg-[var(--bg-surface)]/88 shadow-sm">
          <img
            src="./icon.png"
            alt="Silverium"
            className="h-5 w-5 rounded-full object-cover"
          />
        </div>
        <div className="flex flex-col leading-none">
          <div className="flex items-center gap-2">
            <span className="font-display text-[13px] font-semibold tracking-[0.06em] text-[#ECEFF6]">
              {t('appHeaderTitle')}
            </span>
            <span className="rounded border border-[rgba(var(--accent-rgb),0.35)] bg-[rgba(var(--accent-rgb),0.1)] px-1.5 py-0.5 text-[9px] font-semibold tracking-wider text-[var(--brass-accent)]">
              SILVERIUM
            </span>
          </div>
          <span className="mt-0.5 text-[9px] font-medium uppercase tracking-[0.18em] text-[#5E6576]">
            {currentLangOption.gameTitle} • BY {SILVERIUM_BRANDING.creatorName} • V
            {SILVERIUM_BRANDING.version}
          </span>
        </div>
      </div>

      {/* Center: Sleek 3-Mode Pill Switcher */}
      <div className="no-drag hidden md:flex items-center gap-0.5 rounded-full border border-[rgba(215,224,242,0.09)] bg-[var(--bg-surface)]/80 p-0.5">
        {modeOptions.map((opt) => {
          const isCurrent = activeMode === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              disabled={busyMode}
              onClick={() => onSelectMode(opt.id)}
              title={opt.tooltip}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                isCurrent
                  ? opt.activeClass
                  : 'border-transparent text-[#9BA3B5] hover:text-[#ECEFF6]'
              }`}
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{
                  backgroundColor: isCurrent ? opt.dotColor : 'rgba(155,163,181,0.35)',
                }}
              />
              <span>
                {opt.label}
                {activeMode === 'safe' && opt.id === restoreTargetMode && pausedCount > 0
                  ? ` (${pausedCount})`
                  : ''}
              </span>
            </button>
          );
        })}
      </div>

      {/* Right: Rank Pill, Notices, Language Pill, HUD, Primary Play Button & Window Controls */}
      <div className="no-drag flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            const next = !soundEnabled;
            void updateUiStyle({ soundEnabled: next });
            if (next) playUiSound('click', uiStyle.soundPack === 'silent' ? 'victorian-brass' : uiStyle.soundPack);
          }}
          title={soundEnabled ? t('soundOnTip') : t('soundOffTip')}
          className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition ${
            soundEnabled
              ? 'border-[rgba(var(--accent-rgb),0.28)] bg-[var(--bg-surface)]/80 text-[var(--brass-accent)] hover:border-[rgba(var(--accent-rgb),0.55)]'
              : 'border-[rgba(215,224,242,0.1)] bg-[var(--bg-surface)]/70 text-[#656E82] hover:text-[#ECEFF6]'
          }`}
        >
          {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('archive')}
          title={`${t('detectiveRank')} ${rankInfo.rank}: ${equippedTitle}`}
          className="hidden lg:inline-flex items-center gap-1.5 rounded-full border border-[rgba(var(--accent-rgb),0.32)] bg-[var(--bg-surface)]/85 px-2.5 py-1 text-[10px] font-semibold text-[#ECEFF6] transition hover:border-[rgba(var(--accent-rgb),0.65)]"
        >
          <Crown className="h-3 w-3 text-[var(--brass-accent)]" />
          <span className="font-mono text-[var(--accent-bright)]">LV.{rankInfo.rank}</span>
          <span className="hidden xl:inline max-w-[92px] truncate text-[#9BA3B5]">
            {equippedTitle}
          </span>
          <span className="h-1.5 w-8 overflow-hidden rounded-full bg-white/[0.08]">
            <span
              className="block h-full rounded-full transition-all duration-300"
              style={{
                width: `${rankInfo.progressPct}%`,
                backgroundColor: 'var(--brass-accent)',
              }}
            />
          </span>
        </button>

        {hasUpdate && remoteCleanVersion && (
          <button
            type="button"
            onClick={() => openTransparencyModal('updates')}
            title={`Update Silverium to v${remoteCleanVersion} in-app`}
            className="inline-flex items-center gap-1 rounded-md border border-[rgba(var(--accent-rgb),0.5)] bg-[rgba(var(--accent-rgb),0.15)] px-2 py-1 text-[11px] font-semibold text-[var(--accent-bright)] transition hover:bg-[rgba(var(--accent-rgb),0.25)]"
          >
            <ArrowUpCircle className="h-3 w-3" />
            <span>v{remoteCleanVersion}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => openTransparencyModal('changelog')}
          title="Release Notes & Safety Info"
          className="inline-flex items-center gap-1.5 rounded-md border border-[rgba(215,224,242,0.1)] bg-[var(--bg-surface)]/88 px-2.5 py-1 text-[11px] font-medium text-[#9BA3B5] transition hover:border-[rgba(var(--accent-rgb),0.4)] hover:text-[#ECEFF6]"
        >
          <Bell className="h-3 w-3 text-[var(--brass-accent)]" />
          <span className="hidden sm:inline">{t('notices')}</span>
        </button>

        {/* Language Switcher Pill ([ EN / 中 / 日 / 한 / RU ]) */}
        <div className="relative" ref={langRef}>
          <button
            type="button"
            onClick={() => setLangMenuOpen((v) => !v)}
            title="Switch Language (English / 简体中文 / 日本語 / 한국어 / Русский)"
            className="inline-flex items-center gap-1 rounded-md border border-[rgba(215,224,242,0.1)] bg-[var(--bg-surface)]/88 px-2 py-1 text-[11px] font-semibold text-[#ECEFF6] transition hover:border-[rgba(var(--accent-rgb),0.45)] hover:text-[var(--accent-bright)]"
          >
            <Globe className="h-3 w-3 text-[var(--brass-accent)]" />
            <span>{currentLangOption.badge}</span>
          </button>

          {langMenuOpen && (
            <div className="absolute right-0 top-full z-50 mt-2 w-44 overflow-hidden rounded-[10px] border border-[rgba(var(--accent-rgb),0.35)] bg-[var(--bg-surface)]/98 py-1 shadow-2xl backdrop-blur-xl">
              {LANGUAGE_OPTIONS.map((opt) => {
                const selected = opt.id === lang;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectLanguage(opt.id)}
                    className={`flex w-full items-center justify-between px-3 py-2 text-left text-xs transition ${
                      selected
                        ? 'bg-[rgba(var(--accent-rgb),0.15)] text-[var(--accent-bright)]'
                        : 'text-[#ECEFF6] hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded border border-[rgba(215,224,242,0.12)] bg-[#111318] font-mono text-[10px] font-bold text-[var(--brass-accent)]">
                        {opt.badge}
                      </span>
                      <div>
                        <div className="font-medium leading-tight">{opt.label}</div>
                        <div className="text-[10px] text-[#9BA3B5]">{opt.gameTitle}</div>
                      </div>
                    </div>
                    {selected && <Check className="h-3.5 w-3.5 text-[var(--brass-accent)]" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={handleToggleOverlay}
          title={`${t('hud')} (${overlayHotkey})`}
          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
            gameStatus.overlayOpen
              ? 'border-[rgba(var(--accent-rgb),0.5)] bg-[rgba(var(--accent-rgb),0.18)] text-[var(--accent-bright)]'
              : 'border-[rgba(215,224,242,0.1)] bg-[var(--bg-surface)]/88 text-[#9BA3B5] hover:border-[rgba(var(--accent-rgb),0.4)] hover:text-[#ECEFF6]'
          }`}
        >
          <Layers className="h-3 w-3 text-[var(--brass-accent)]" />
          <span className="hidden lg:inline">{t('hud')}</span>
          <kbd className="font-mono text-[10px] text-[var(--brass-accent)]">{overlayHotkey}</kbd>
        </button>

        {/* Primary Chamfered Play Split Button */}
        <div className="relative flex items-center" ref={menuRef}>
          <button
            type="button"
            disabled={launching}
            onClick={() => handleLaunch(preferredTarget)}
            title={`${launchLabels[preferredTarget]} (${activeMode.toUpperCase()})`}
            className="btn-chamfer-play inline-flex h-[28px] items-center gap-1.5 pl-4 pr-4 font-display text-[11px] tracking-wider disabled:opacity-50"
          >
            <Play className="h-3 w-3 fill-current" />
            <span>{gameStatus.running ? t('running') : t('play')}</span>
          </button>
          <button
            type="button"
            disabled={launching}
            onClick={() => setLaunchMenuOpen((o) => !o)}
            title={t('play')}
            className="ml-0.5 inline-flex h-[28px] w-6 items-center justify-center rounded-sm border border-[rgba(var(--accent-rgb),0.35)] bg-[var(--bg-surface)]/88 text-[var(--brass-accent)] transition hover:bg-[var(--bg-elevated)]/90 disabled:opacity-50"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>

          {launchMenuOpen && (
            <div className="absolute right-0 top-full z-50 mt-2 w-72 overflow-hidden rounded-[10px] border border-[rgba(var(--accent-rgb),0.35)] bg-[var(--bg-surface)]/98 py-1.5 shadow-2xl backdrop-blur-xl">
              <button
                type="button"
                onClick={() => handleLaunch('auto', true)}
                className="flex w-full items-start justify-between gap-2 px-3.5 py-2.5 text-left text-xs text-[#ECEFF6] transition hover:bg-[rgba(var(--accent-rgb),0.12)]"
              >
                <div className="flex items-start gap-2.5">
                  <Wand2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--brass-accent)]" />
                  <div>
                    <div className="flex items-center gap-1.5 font-semibold">
                      <span>{t('smartPlay')}</span>
                      {pakRuntimeActive && (
                        <span className="rounded bg-[#5CC48A]/15 px-1.5 py-0.5 text-[9px] font-semibold text-[#5CC48A]">
                          {t('ready')}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-[#9BA3B5]">{t('smartPlayDesc')}</div>
                  </div>
                </div>
                {preferredTarget === 'auto' && (
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--brass-accent)]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => handleLaunch('launcher', true)}
                className="flex w-full items-start justify-between gap-2 px-3.5 py-2.5 text-left text-xs text-[#ECEFF6] transition hover:bg-white/[0.04]"
              >
                <div className="flex items-start gap-2.5">
                  <Rocket className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5CC48A]" />
                  <div>
                    <div className="font-semibold">{t('officialLauncher')}</div>
                    <div className="text-[10px] text-[#9BA3B5]">{t('officialLauncherDesc')}</div>
                  </div>
                </div>
                {preferredTarget === 'launcher' && (
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--brass-accent)]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => handleLaunch('epic', true)}
                className="flex w-full items-start justify-between gap-2 px-3.5 py-2.5 text-left text-xs text-[#ECEFF6] transition hover:bg-white/[0.04]"
              >
                <div className="flex items-start gap-2.5">
                  <Shield className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--brass-accent)]" />
                  <div>
                    <div className="flex items-center gap-1.5 font-semibold">
                      <span>{t('epicLauncher')}</span>
                      {gameStatus.epicDetected && (
                        <span className="rounded bg-[rgba(var(--accent-rgb),0.18)] px-1.5 py-0.5 text-[9px] font-semibold text-[var(--accent-bright)]">
                          {t('ready')}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-[#9BA3B5]">{t('epicLauncherDesc')}</div>
                  </div>
                </div>
                {preferredTarget === 'epic' && (
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--brass-accent)]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  if (spmiReady) void handleLaunch('xxmi', true);
                }}
                disabled={!spmiReady}
                className={`flex w-full items-start justify-between gap-2 px-3.5 py-2.5 text-left text-xs transition ${
                  spmiReady
                    ? 'text-[#ECEFF6] hover:bg-white/[0.04]'
                    : 'cursor-not-allowed text-[#5E6576] opacity-60'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#6ec8f5]" />
                  <div>
                    <div className="font-semibold">{t('xxmiLoader')}</div>
                    <div className="text-[10px] text-[#9BA3B5]">
                      {spmiReady ? t('xxmiReadyDesc') : t('xxmiWaitDesc')}
                    </div>
                  </div>
                </div>
                {spmiReady && preferredTarget === 'xxmi' && (
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--brass-accent)]" />
                )}
              </button>

              <div className="my-1 border-t border-[rgba(215,224,242,0.07)]" />

              <button
                type="button"
                onClick={() => handleLaunch('client', true)}
                className="flex w-full items-start justify-between gap-2 px-3.5 py-2 text-left text-xs text-[#9BA3B5] transition hover:bg-white/[0.04] hover:text-[#ECEFF6]"
              >
                <div className="flex items-start gap-2.5">
                  <Cpu className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5E6576]" />
                  <div>
                    <div className="font-medium">{t('directClient')}</div>
                    <div className="text-[10px] text-[#5E6576]">SilverPalaceClient.exe</div>
                  </div>
                </div>
                {preferredTarget === 'client' && (
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--brass-accent)]" />
                )}
              </button>
            </div>
          )}
        </div>

        <div className="mx-0.5 h-4 w-px bg-[rgba(215,224,242,0.08)]" />

        {/* Electron Window Controls */}
        <div className="flex items-center">
          <button
            type="button"
            onClick={() => window.silverium?.minimizeWindow?.()}
            className="flex h-7 w-7 items-center justify-center rounded text-[#9BA3B5] transition hover:bg-white/[0.08] hover:text-[#ECEFF6]"
            title="Minimize"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => window.silverium?.maximizeWindow?.()}
            className="flex h-7 w-7 items-center justify-center rounded text-[#9BA3B5] transition hover:bg-white/[0.08] hover:text-[#ECEFF6]"
            title="Maximize"
          >
            <Square className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => window.silverium?.closeWindow?.()}
            className="flex h-7 w-7 items-center justify-center rounded text-[#9BA3B5] transition hover:bg-[#E26D6D] hover:text-white"
            title="Close"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
}