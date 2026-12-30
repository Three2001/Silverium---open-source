import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  Compass,
  Crown,
  ExternalLink,
  Gift,
  Layers,
  Palette,
  Pause,
  Play,
  ShieldCheck,
  Shuffle,
  Sparkles,
} from 'lucide-react';
import { HERO_SLIDES, SILVER_PALACE_MILESTONES } from '../../../shared/gameEvents';
import { ATTRIBUTE_META, SILVER_PALACE_ROSTER } from '../../../shared/roster';
import { DETECTIVE_TITLES } from '../../../shared/progression';
import { playUiSound } from '../../lib/soundEngine';
import { useApp } from '../../state/AppContext';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function SanctumView() {
  const {
    t,
    localizeChar,
    selectedHeroId,
    setSelectedHeroId,
    openWardrobeForCharacter,
    setActiveTab,
    uiStyle,
    mods,
    presets,
    config,
    gameStatus,
    rankInfo,
    detectiveProfile,
    hasCheckedInToday,
    claimDailyCheckIn,
    selectedMilestoneId,
    setSelectedMilestoneId,
    countdown,
    dailyResetCountdown,
    refreshLibrary,
    notify,
  } = useApp();

  const playable = useMemo(
    () => SILVER_PALACE_ROSTER.filter((c) => c.category === 'characters'),
    []
  );

  const [slideIdx, setSlideIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const [applyingPresetId, setApplyingPresetId] = useState<string | null>(null);

  const slides = useMemo(() => {
    if (uiStyle.backdropId === 'custom' && uiStyle.customBackdropUrl) {
      return [
        {
          id: 'custom',
          imageUrl: uiStyle.customBackdropUrl,
          fallbackUrl: HERO_SLIDES[0].imageUrl,
          district: 'CUSTOM ARCHIVE // PERSONAL BACKDROP',
          caption: 'Custom uploaded Silvernia wallpaper',
          artistName: 'Custom Upload',
          artistHandle: 'Local File',
          sourcePlatform: 'Community' as const,
          sourceUrl: '',
        },
        ...HERO_SLIDES,
      ];
    }
    return HERO_SLIDES;
  }, [uiStyle.backdropId, uiStyle.customBackdropUrl]);

  useEffect(() => {
    if (paused) return;
    const id = window.setInterval(() => {
      setSlideIdx((prev) => (prev + 1) % slides.length);
    }, 9000);
    return () => window.clearInterval(id);
  }, [paused, slides.length]);

  const currentSlide = slides[slideIdx % slides.length] || HERO_SLIDES[0];
  const hero = playable.find((c) => c.id === selectedHeroId) || playable[0];
  const heroAttr = ATTRIBUTE_META[hero.attribute] || ATTRIBUTE_META.Neutral;
  const locHero = localizeChar(hero);
  const heroModsCount = mods.filter((m) => m.characterId === hero.id).length;
  const activeModsCount = mods.filter((m) => m.enabled && !m.suspendedByMode).length;
  const activeMode = config?.moddingMode || 'hybrid';
  const pakReady = Boolean(gameStatus.pakLoader?.canLoadUnsignedPaks);
  const equippedTitle =
    DETECTIVE_TITLES.find((item) => item.id === detectiveProfile.equippedTitleId)?.label ||
    rankInfo.title;

  const milestones = config?.cloudMilestones?.length
    ? config.cloudMilestones
    : SILVER_PALACE_MILESTONES;

  const activeMilestone =
    milestones.find((m) => m.id === selectedMilestoneId) ||
    milestones[0];

  const streakDots = Math.min(7, Math.max(0, detectiveProfile.checkInStreak || 0));

  const handleStepSlide = (delta: number) => {
    playUiSound('click');
    setSlideIdx((prev) => (prev + delta + slides.length) % slides.length);
  };

  const handleSurpriseOperative = () => {
    if (playable.length <= 1) return;
    const pool = playable.filter((c) => c.id !== hero.id);
    const next = pool[Math.floor(Math.random() * pool.length)];
    playUiSound('click');
    setSelectedHeroId(next.id);
  };

  const handleQuickPreset = async (presetId: string, presetName: string) => {
    if (!window.silverium?.applyPreset || applyingPresetId) return;
    setApplyingPresetId(presetId);
    try {
      await window.silverium.applyPreset(presetId);
      await refreshLibrary();
      playUiSound('toggleOn');
      notify(`${t('loadouts')}: ${presetName}`, 'success');
    } catch (err) {
      playUiSound('error');
      notify(err instanceof Error ? err.message : 'Failed to apply preset.', 'error');
    } finally {
      setApplyingPresetId(null);
    }
  };

  const quickTiles = [
    {
      label: t('navVaultShort'),
      sub: `${activeModsCount}/${mods.length} active`,
      icon: Layers,
      accent: 'var(--brass-accent)',
      onClick: () => setActiveTab('library'),
    },
    {
      label: t('navDiscoverShort'),
      sub: 'GameBanana Hub',
      icon: Compass,
      accent: '#7EC8F7',
      onClick: () => setActiveTab('discover'),
    },
    {
      label: t('navFiltersShort'),
      sub: 'DLSS 5 & ReShade',
      icon: Palette,
      accent: '#E05263',
      onClick: () => setActiveTab('live'),
    },
    {
      label: t('navArchiveShort'),
      sub: `LV.${rankInfo.rank} • ${equippedTitle}`,
      icon: Crown,
      accent: '#B38CF5',
      onClick: () => setActiveTab('archive'),
    },
  ];

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Full-Bleed Crossfading Official Key Art */}
      {slides.map((slide, idx) => {
        const isCurrent = idx === slideIdx % slides.length;
        return (
          <div
            key={slide.id}
            className={`pointer-events-none absolute inset-0 transition-opacity duration-1000 ${
              isCurrent ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <img
              src={slide.imageUrl}
              alt={slide.caption}
              loading={idx === 0 || isCurrent ? 'eager' : 'lazy'}
              decoding="async"
              fetchPriority={idx === 0 ? 'high' : 'auto'}
              onError={(e) => {
                const img = e.currentTarget;
                if (img.src !== slide.fallbackUrl) img.src = slide.fallbackUrl;
              }}
              className={`h-full w-full object-cover object-center ${
                uiStyle.kenBurnsEnabled && !paused ? 'animate-kenburns' : ''
              }`}
            />
          </div>
        );
      })}

      {/* Atmospheric Scrim & Dynamic Operative Aura */}
      <div
        className="pointer-events-none absolute inset-0 transition-all duration-700"
        style={{
          background: `
            radial-gradient(ellipse 56% 58% at 78% 44%, ${hero.accentColor}30 0%, transparent 66%),
            linear-gradient(96deg, rgba(8,9,14,0.9) 0%, rgba(11,12,18,0.48) 50%, rgba(8,9,14,0.82) 100%),
            linear-gradient(180deg, rgba(8,9,14,0.52) 0%, rgba(10,12,18,0.12) 44%, rgba(8,9,14,0.94) 100%)
          `,
        }}
      />
      <div className="pointer-events-none absolute inset-0 silvernia-grid opacity-30" />
      <div className="pointer-events-none absolute inset-0 silvernia-vignette" />

      {/* Top Signal Ticker + Check-In Streak + Artist Credit & Slideshow Controls */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 px-7 pt-5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-2 rounded-full border border-[rgba(215,224,242,0.14)] bg-[#0b0c12]/65 px-3 py-1 backdrop-blur-md">
            <span
              className="h-2 w-2 rounded-full animate-signal"
              style={{ backgroundColor: 'var(--brass-accent)' }}
            />
            <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[#ECEFF6]/90">
              {currentSlide.district}
            </span>
          </div>

          <button
            type="button"
            onClick={() => void claimDailyCheckIn()}
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-semibold backdrop-blur-md transition ${
              hasCheckedInToday
                ? 'border-[#5CC48A]/40 bg-[#5CC48A]/14 text-[#86efac]'
                : 'border-[rgba(var(--accent-rgb),0.55)] bg-[rgba(var(--accent-rgb),0.18)] text-[var(--accent-bright)] hover:bg-[rgba(var(--accent-rgb),0.3)]'
            }`}
          >
            {hasCheckedInToday ? <Check className="h-3 w-3" /> : <Gift className="h-3 w-3" />}
            <span>
              {hasCheckedInToday
                ? `${t('checkedInToday')} • ${pad(dailyResetCountdown.hours)}:${pad(dailyResetCountdown.minutes)}`
                : `${t('dailyCheckIn')} +120 XP`}
            </span>
            <span className="hidden sm:inline-flex items-center gap-0.5 pl-0.5" title={`${detectiveProfile.checkInStreak}d streak`}>
              {Array.from({ length: 7 }, (_, i) => (
                <span
                  key={i}
                  className="h-1.5 w-1.5 rounded-full"
                  style={{
                    backgroundColor:
                      i < streakDots ? '#5CC48A' : 'rgba(255,255,255,0.2)',
                  }}
                />
              ))}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {/* Artist Credit Pill */}
          {currentSlide.sourceUrl ? (
            <button
              type="button"
              onClick={() => {
                playUiSound('click');
                void window.silverium?.openExternal?.(currentSlide.sourceUrl);
              }}
              title={`${currentSlide.artistName} (${currentSlide.artistHandle})`}
              className="hidden md:inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-black/50 px-2.5 py-1 text-[10px] text-[#DCE3F2] backdrop-blur-md transition hover:border-[rgba(var(--accent-rgb),0.55)] hover:text-[var(--accent-bright)]"
            >
              <span className="font-mono uppercase tracking-wider text-[var(--accent-bright)]">
                {currentSlide.sourcePlatform}
              </span>
              <span className="text-white/25">•</span>
              <span className="max-w-[140px] truncate">{currentSlide.artistName}</span>
              <ExternalLink className="h-2.5 w-2.5 opacity-70" />
            </button>
          ) : null}

          {/* Slideshow Controls */}
          <div className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-black/45 px-1.5 py-1 backdrop-blur-md">
            <button
              type="button"
              onClick={() => handleStepSlide(-1)}
              className="rounded-full p-0.5 text-[#9BA3B5] transition hover:bg-white/10 hover:text-[#ECEFF6]"
              title="Previous art"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                playUiSound('click');
                setPaused((v) => !v);
              }}
              className="rounded-full p-0.5 text-[#9BA3B5] transition hover:bg-white/10 hover:text-[var(--accent-bright)]"
              title={paused ? 'Resume slideshow' : 'Pause slideshow'}
            >
              {paused ? <Play className="h-3 w-3 fill-current" /> : <Pause className="h-3 w-3" />}
            </button>
            <button
              type="button"
              onClick={() => handleStepSlide(1)}
              className="rounded-full p-0.5 text-[#9BA3B5] transition hover:bg-white/10 hover:text-[#ECEFF6]"
              title="Next art"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {slides.map((s, i) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  playUiSound('click');
                  setSlideIdx(i);
                }}
                title={s.caption}
                className={`h-1.5 rounded-full transition-all ${
                  i === slideIdx % slides.length
                    ? 'w-6 bg-[var(--brass-accent)] shadow-[0_0_10px_rgba(var(--accent-rgb),0.8)]'
                    : 'w-1.5 bg-white/25 hover:bg-white/55'
                }`}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Main Stage */}
      <div className="relative z-10 grid min-h-0 flex-1 grid-cols-1 items-center gap-6 px-7 py-4 lg:grid-cols-12">
        {/* Left: Brand Title, Live Patch/Banner Countdown, 4 Quick Tiles, Quick Loadouts */}
        <div className="animate-enter flex flex-col gap-4 lg:col-span-7">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 font-mono text-[10px] font-semibold uppercase tracking-[0.28em] text-[var(--accent-bright)]/90">
              <span>{t('sanctumDispatch')}</span>
              <span className="h-px w-8 bg-[var(--brass-accent)]/50" />
              <span>SILVER PALACE V1.0</span>
            </div>
            <h1 className="font-display text-4xl font-bold leading-none tracking-[0.06em] text-[#F5F7FC] drop-shadow-[0_4px_24px_rgba(0,0,0,0.85)] sm:text-5xl">
              SILVER PALACE
            </h1>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="inline-flex items-center gap-1.5 rounded-sm border border-[rgba(var(--accent-rgb),0.45)] bg-[rgba(var(--accent-rgb),0.14)] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--accent-bright)]">
                <Sparkles className="h-3 w-3" />
                {activeMode === 'safe'
                  ? 'Vanilla'
                  : activeMode === 'xxmi-only'
                    ? 'XXMI Only'
                    : 'Modded'}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-sm border border-white/12 bg-black/40 px-2.5 py-0.5 font-mono text-[10px] text-[#DCE3F2] backdrop-blur-sm">
                <ShieldCheck className="h-3 w-3 text-[#5CC48A]" />
                {pakReady ? 'Mod Loader Ready' : 'Mod Loader Standby'}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-sm border border-white/10 bg-black/35 px-2.5 py-0.5 font-mono text-[10px] text-[#9BA3B5]">
                <CalendarClock className="h-3 w-3 text-[var(--brass-accent)]" />
                <span>
                  {t('dailyReset')} {pad(dailyResetCountdown.hours)}:{pad(dailyResetCountdown.minutes)}:
                  {pad(dailyResetCountdown.seconds)}
                </span>
              </span>
            </div>
          </div>

          {/* Interactive Live Countdown HUD */}
          <div className="silvernia-glass silvernia-cut victorian-frame flex w-fit max-w-full flex-col gap-3 px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {milestones.map((m) => {
                const selected = m.id === activeMilestone.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      playUiSound('click');
                      setSelectedMilestoneId(m.id);
                    }}
                    className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider transition ${
                      selected
                        ? 'text-[#0D0E12]'
                        : 'border-white/10 bg-white/[0.04] text-[#9BA3B5] hover:border-white/25 hover:text-[#ECEFF6]'
                    }`}
                    style={
                      selected
                        ? {
                            backgroundColor: m.accentHex,
                            borderColor: m.accentHex,
                          }
                        : undefined
                    }
                  >
                    {m.shortLabel}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-5">
              {countdown.reached ? (
                <div
                  className="font-display text-2xl font-bold"
                  style={{ color: activeMilestone.accentHex }}
                >
                  {activeMilestone.title} • LIVE
                </div>
              ) : (
                <div className="flex items-center gap-3.5">
                  {[
                    { label: 'DAYS', val: pad(countdown.days) },
                    { label: 'HRS', val: pad(countdown.hours) },
                    { label: 'MIN', val: pad(countdown.minutes) },
                    { label: 'SEC', val: pad(countdown.seconds) },
                  ].map((cell, idx) => (
                    <React.Fragment key={cell.label}>
                      {idx > 0 && (
                        <span className="font-mono text-xl text-[#5E6576]">:</span>
                      )}
                      <div className="flex min-w-[44px] flex-col items-center">
                        <span
                          className="font-display text-3xl font-bold leading-none tabular-nums"
                          style={{ color: idx === 0 ? activeMilestone.accentHex : '#ECEFF6' }}
                        >
                          {cell.val}
                        </span>
                        <span className="mt-1 font-mono text-[9px] tracking-[0.2em] text-[#9BA3B5]">
                          {cell.label}
                        </span>
                      </div>
                    </React.Fragment>
                  ))}
                </div>
              )}

              <div className="hidden border-l border-white/10 pl-4 sm:block">
                <div className="text-xs font-semibold text-[#ECEFF6]">
                  {activeMilestone.title}
                </div>
                <div className="text-[10px] text-[#9BA3B5]">{activeMilestone.subtitle}</div>
              </div>
            </div>
          </div>

          {/* 4-Tile Quick Launch Grid */}
          <div className="grid max-w-[580px] grid-cols-2 gap-2.5 sm:grid-cols-4">
            {quickTiles.map((tile) => {
              const Icon = tile.icon;
              return (
                <button
                  key={tile.label}
                  type="button"
                  onClick={tile.onClick}
                  className="silvernia-glass-soft silvernia-cut-sm silvernia-tilt group flex flex-col items-start gap-2.5 p-3.5 text-left transition duration-150 hover:border-[rgba(var(--accent-rgb),0.5)] hover:bg-[var(--bg-elevated)]/85"
                >
                  <div
                    className="flex h-8 w-8 items-center justify-center rounded-lg border"
                    style={{
                      color: tile.accent,
                      borderColor: 'rgba(215,224,242,0.14)',
                      backgroundColor: 'rgba(255,255,255,0.04)',
                    }}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 w-full">
                    <div className="font-display text-[13px] font-bold text-[#ECEFF6]">
                      {tile.label}
                    </div>
                    <div className="truncate text-[10px] text-[#9BA3B5]">{tile.sub}</div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* 1-Click Quick Loadout Strip */}
          {presets.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <span className="inline-flex items-center gap-1 font-mono text-[9px] font-semibold uppercase tracking-[0.2em] text-[#9BA3B5]">
                <Bookmark className="h-3 w-3 text-[var(--brass-accent)]" />
                {t('quickLoadoutsLabel')}
              </span>
              {presets.slice(0, 5).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  disabled={applyingPresetId === preset.id}
                  onClick={() => void handleQuickPreset(preset.id, preset.name)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[rgba(215,224,242,0.12)] bg-black/45 px-3 py-1 text-[10px] font-semibold text-[#ECEFF6] backdrop-blur-md transition hover:border-[rgba(var(--accent-rgb),0.55)] hover:text-[var(--accent-bright)] disabled:opacity-50"
                >
                  <span>{preset.name}</span>
                  <span className="font-mono text-[9px] text-[#9BA3B5]">
                    {preset.enabledModIds.length}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right: Featured Operative Dossier Card */}
        <div className="flex justify-end lg:col-span-5">
          <div
            key={hero.id}
            className="silvernia-glass silvernia-cut victorian-frame silvernia-tilt animate-enter relative w-full max-w-[368px] overflow-hidden"
            style={{
              borderColor: `${hero.accentColor}58`,
              boxShadow: `0 24px 64px -22px rgba(0,0,0,0.92), 0 0 42px -18px ${hero.accentColor}90`,
            }}
          >
            {/* Atmospheric header glow + crisp circular 160x160 portrait medallion */}
            <div
              className="relative flex flex-col items-center px-6 pb-5 pt-6 text-center"
              style={{
                background: `radial-gradient(ellipse 90% 65% at 50% 0%, ${hero.accentColor}38 0%, rgba(12,14,20,0.45) 68%, rgba(10,12,18,0.92) 100%)`,
              }}
            >
              <div className="mb-4 flex w-full items-center justify-between">
                <span
                  className="rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-widest text-[#0D0E12]"
                  style={{ backgroundColor: heroAttr.color }}
                >
                  {heroAttr.label}
                </span>
                <span className="rounded-full border border-white/12 bg-[#0D0E12]/72 px-2.5 py-0.5 font-mono text-[10px] text-[#ECEFF6] backdrop-blur-md">
                  {hero.rarity}★ • {heroModsCount} mod{heroModsCount === 1 ? '' : 's'}
                </span>
              </div>

              <div
                className="relative h-32 w-32 shrink-0 rounded-full p-1"
                style={{
                  background: `linear-gradient(135deg, ${hero.accentColor}, rgba(255,255,255,0.22))`,
                  boxShadow: `0 0 36px -8px ${hero.accentColor}bb`,
                }}
              >
                <img
                  src={hero.avatarUrl}
                  alt={locHero.name}
                  decoding="async"
                  className="h-full w-full rounded-full bg-[#0b0e17] object-cover object-center"
                />
              </div>

              <div className="mt-4 w-full">
                <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#9BA3B5]">
                  {hero.faction}
                </div>
                <h2 className="mt-0.5 font-display text-2xl font-bold leading-tight text-[#ECEFF6]">
                  {locHero.name}
                </h2>
                <div className="mt-0.5 text-xs italic text-[var(--accent-bright)]/90">
                  {locHero.title}
                </div>
                <p className="mt-1 text-[11px] text-[#9BA3B5]">{hero.role}</p>

                <div className="mt-4 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openWardrobeForCharacter(hero.id)}
                    className="btn-gold inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs"
                  >
                    <span>
                      {t('openWardrobe')} ({heroModsCount})
                    </span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('archive')}
                    className="btn-obsidian inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold"
                  >
                    <Crown className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
                    <span>LV.{rankInfo.rank}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Interactive Character Portrait Dock */}
      <div className="relative z-10 border-t border-[rgba(215,224,242,0.08)] bg-[var(--bg-rail)]/80 px-7 py-3 backdrop-blur-xl">
        <div className="flex items-center gap-2.5 overflow-x-auto pb-0.5">
          <span className="shrink-0 font-mono text-[9px] font-semibold uppercase tracking-[0.22em] text-[#6E778B]">
            {t('roster')}
          </span>
          <button
            type="button"
            onClick={handleSurpriseOperative}
            title={t('surpriseOperative')}
            className="flex h-[50px] w-[50px] shrink-0 items-center justify-center rounded-full border border-[rgba(var(--accent-rgb),0.4)] bg-[rgba(var(--accent-rgb),0.12)] text-[var(--brass-accent)] transition hover:scale-105 hover:bg-[rgba(var(--accent-rgb),0.22)]"
          >
            <Shuffle className="h-4 w-4" />
          </button>
          {playable.map((ch) => {
            const active = ch.id === hero.id;
            const cName = localizeChar(ch).name;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => {
                  playUiSound('click');
                  setSelectedHeroId(ch.id);
                }}
                title={`${cName} (${ch.attribute})`}
                className={`group relative h-[50px] w-[50px] shrink-0 overflow-hidden rounded-full border-2 bg-[#0b0e17] transition-all duration-150 ${
                  active
                    ? 'scale-105 shadow-lg'
                    : 'border-white/12 opacity-80 hover:scale-[1.04] hover:opacity-100'
                }`}
                style={{
                  borderColor: active ? ch.accentColor : undefined,
                  boxShadow: active ? `0 0 18px -4px ${ch.accentColor}` : undefined,
                }}
              >
                <img
                  src={ch.avatarUrl}
                  alt={cName}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full scale-[1.08] object-cover object-center"
                />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
