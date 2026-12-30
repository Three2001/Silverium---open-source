import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Crown,
  ExternalLink,
  Gift,
  Image as ImageIcon,
  Lock,
  Palette,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trophy,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { UiFrameStyle } from '../../../shared/types';
import {
  ARTIST_SUBMISSION_URL,
  BACKDROP_OPTIONS,
  DAILY_QUESTS,
  DETECTIVE_COMMISSIONS,
  DETECTIVE_RANKS,
  DETECTIVE_TITLES,
  isUnlockedForRank,
  MINDSCAPE_TIERS,
  PARTICLE_OPTIONS,
  SOUND_PACKS,
  UI_THEME_PRESETS,
  type MindscapeTier,
} from '../../../shared/progression';
import { playUiSound } from '../../lib/soundEngine';
import { useApp } from '../../state/AppContext';

type ArchiveSubTab = 'cinema' | 'atelier' | 'commissions';

const FRAME_STYLES: Array<{ id: UiFrameStyle; label: string; desc: string }> = [
  { id: 'victorian', label: 'Classic', desc: 'Corner accents and soft glass.' },
  { id: 'chamfered', label: 'Angled', desc: 'Sharp cut corners.' },
  { id: 'minimal', label: 'Clean', desc: 'Simple rounded cards.' },
];

export function ArchiveView() {
  const {
    t,
    config,
    mods,
    presets,
    uiStyle,
    updateUiStyle,
    detectiveProfile,
    dailyState,
    dailyResetCountdown,
    rankInfo,
    claimableCommissionsCount,
    hasCheckedInToday,
    claimDailyCheckIn,
    claimDailyQuest,
    claimCommission,
    importCustomArtForSlot,
    handleSyncCloudDb,
    updateConfig,
    notify,
  } = useApp();

  const [tab, setTab] = useState<ArchiveSubTab>('cinema');
  const [lightboxTier, setLightboxTier] = useState<MindscapeTier | null>(null);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });
  const [creditDraft, setCreditDraft] = useState({ artistName: '', artistUrl: '' });
  const [syncingCommunityArt, setSyncingCommunityArt] = useState(false);

  const communityArt = config?.communityArt || [];

  const handleRefreshCommunityArt = async () => {
    setSyncingCommunityArt(true);
    try {
      await handleSyncCloudDb();
      playUiSound('toggleOn');
    } finally {
      setSyncingCommunityArt(false);
    }
  };

  const activeMods = useMemo(
    () => mods.filter((m) => m.enabled && !m.suspendedByMode).length,
    [mods]
  );
  const stackedCount = useMemo(
    () => mods.filter((m) => Boolean(m.allowStack)).length,
    [mods]
  );

  const equippedTitle =
    DETECTIVE_TITLES.find((item) => item.id === detectiveProfile.equippedTitleId)?.label ||
    rankInfo.title;

  const getTierArt = (tier: MindscapeTier) =>
    detectiveProfile.customGalleryArt[tier.id] || tier.artUrl;

  const getTierArtist = (tier: MindscapeTier) => {
    const customMeta = detectiveProfile.customGalleryMeta?.[tier.id];
    const hasCustomArt = Boolean(detectiveProfile.customGalleryArt[tier.id]);
    if (customMeta?.artistName) {
      return {
        name: customMeta.artistName,
        platform: 'Custom',
        url: customMeta.artistUrl || '',
      };
    }
    if (hasCustomArt) {
      return {
        name: 'Custom Upload',
        platform: 'Local',
        url: '',
      };
    }
    return {
      name: tier.artistName,
      platform: tier.sourcePlatform,
      url: tier.sourceUrl,
    };
  };

  const openLightbox = (tier: MindscapeTier) => {
    playUiSound('lightbox');
    const existing = detectiveProfile.customGalleryMeta?.[tier.id];
    setCreditDraft({
      artistName: existing?.artistName || '',
      artistUrl: existing?.artistUrl || '',
    });
    setLightboxTier(tier);
  };

  const handleSaveCustomCredit = async (tierId: string) => {
    const nextMeta = {
      ...(detectiveProfile.customGalleryMeta || {}),
      [tierId]: {
        artistName: creditDraft.artistName.trim() || undefined,
        artistUrl: creditDraft.artistUrl.trim() || undefined,
      },
    };
    await updateConfig({
      detectiveProfile: {
        ...detectiveProfile,
        customGalleryMeta: nextMeta,
      },
    });
    playUiSound('claim');
    notify(t('saveCreditBtn'), 'success');
  };

  const handleResetTierArt = async (tierId: string) => {
    const nextMap = { ...detectiveProfile.customGalleryArt };
    delete nextMap[tierId];
    const nextMeta = { ...(detectiveProfile.customGalleryMeta || {}) };
    delete nextMeta[tierId];
    await updateConfig({
      detectiveProfile: {
        ...detectiveProfile,
        customGalleryArt: nextMap,
        customGalleryMeta: nextMeta,
      },
    });
    playUiSound('click');
    notify(t('resetArt'), 'info');
  };

  const handleSetTierBackdrop = async (tier: MindscapeTier) => {
    const customUrl = detectiveProfile.customGalleryArt[tier.id];
    if (customUrl) {
      await updateUiStyle({ backdropId: 'custom', customBackdropUrl: customUrl });
    } else {
      const match = BACKDROP_OPTIONS.find((b) => b.imageUrl === tier.artUrl);
      await updateUiStyle({
        backdropId: match ? match.id : 'custom',
        ...(match ? {} : { customBackdropUrl: tier.artUrl }),
      });
    }
    playUiSound('toggleOn');
    notify(`${t('setAsBackdrop')}: ${tier.title}`, 'success');
  };

  const handleEquipTitle = async (titleId: string) => {
    playUiSound('click');
    await updateConfig({
      detectiveProfile: {
        ...detectiveProfile,
        equippedTitleId: titleId,
      },
    });
  };

  const getCommissionMetric = (metric: (typeof DETECTIVE_COMMISSIONS)[number]['metric']) => {
    switch (metric) {
      case 'mods':
        return mods.length;
      case 'active':
        return activeMods;
      case 'presets':
        return presets.length;
      case 'stacked':
        return stackedCount;
      case 'launches':
        return detectiveProfile.stats.launches;
      case 'swaps':
        return detectiveProfile.stats.liveSwaps;
      case 'streak':
        return detectiveProfile.checkInStreak;
    }
  };

  const activeParticleStyle = uiStyle.particleStyle || (uiStyle.ambientMotesEnabled ? 'motes' : 'none');

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Top Detective Rank Banner */}
      <div className="shrink-0 border-b border-[rgba(215,224,242,0.08)] bg-[var(--bg-surface)]/80 px-6 py-4 backdrop-blur-md">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div
              className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl border"
              style={{
                borderColor: 'rgba(var(--accent-rgb), 0.55)',
                background:
                  'linear-gradient(145deg, rgba(var(--accent-rgb), 0.22), rgba(16,18,26,0.9))',
                boxShadow: '0 0 28px -10px rgba(var(--accent-rgb), 0.8)',
              }}
            >
              <Crown className="h-4 w-4 text-[var(--accent-bright)]" />
              <span className="font-display text-lg font-bold leading-none text-[#ECEFF6]">
                {rankInfo.rank}
              </span>
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-xl font-bold text-[#ECEFF6]">
                  {rankInfo.title}
                </h1>
                <span className="rounded-full border border-[rgba(var(--accent-rgb),0.4)] bg-[rgba(var(--accent-rgb),0.14)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--accent-bright)]">
                  {rankInfo.currentXp} XP
                  {rankInfo.nextRankXp ? ` / ${rankInfo.nextRankXp} XP` : ' MAX'}
                </span>
                <span className="rounded-full border border-white/10 bg-black/30 px-2 py-0.5 text-[10px] font-semibold text-[#DCE3F2]">
                  {equippedTitle}
                </span>
              </div>
              <div className="mt-2 h-2 w-64 max-w-[60vw] overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{
                    width: `${rankInfo.progressPct}%`,
                    background: 'linear-gradient(90deg, var(--brass-accent), var(--accent-bright))',
                    boxShadow: '0 0 12px rgba(var(--accent-rgb), 0.8)',
                  }}
                />
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-3 font-mono text-[10px] text-[#9BA3B5]">
                <span>{mods.length} mods</span>
                <span>•</span>
                <span>{activeMods} active</span>
                <span>•</span>
                <span>{detectiveProfile.stats.liveSwaps} swaps</span>
                <span>•</span>
                <span>{detectiveProfile.stats.launches} launches</span>
                <span>•</span>
                <span>{detectiveProfile.checkInStreak}d streak</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void claimDailyCheckIn()}
            className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition ${
              hasCheckedInToday
                ? 'border-[#5CC48A]/40 bg-[#5CC48A]/14 text-[#86efac]'
                : 'btn-gold border-transparent'
            }`}
          >
            {hasCheckedInToday ? <Check className="h-4 w-4" /> : <Gift className="h-4 w-4" />}
            <span>
              {hasCheckedInToday ? t('checkedInToday') : `${t('dailyCheckIn')} +120 XP`}
            </span>
          </button>
        </div>

        {/* Sub-Tabs */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'cinema', label: `${t('mindscapeGallery')} (10)`, icon: Sparkles },
                { id: 'atelier', label: t('styleAtelier'), icon: Palette },
                { id: 'commissions', label: `${t('commissionsTab')} (10)`, icon: Trophy },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    playUiSound('click');
                    setTab(item.id);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'border-[rgba(var(--accent-rgb),0.5)] bg-[rgba(var(--accent-rgb),0.16)] text-[var(--accent-bright)]'
                      : 'border-transparent bg-white/[0.03] text-[#9BA3B5] hover:text-[#ECEFF6]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                  {item.id === 'commissions' && claimableCommissionsCount > 0 && (
                    <span className="rounded-full bg-[#5CC48A] px-1.5 font-mono text-[9px] font-bold text-[#0D0E12]">
                      {claimableCommissionsCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Scrollable Stage */}
      <div className="flex-1 overflow-y-auto p-6">
        {tab === 'cinema' && (
          <div className="space-y-5 animate-enter">
            {/* Artist Spotlight & Submission Banner */}
            <div className="silvernia-glass-soft silvernia-cut flex flex-wrap items-center justify-between gap-4 border-[rgba(var(--accent-rgb),0.3)] p-4">
              <div className="max-w-2xl space-y-1">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-[var(--brass-accent)]" />
                  <h2 className="font-display text-sm font-bold text-[#ECEFF6]">
                    {t('artistSpotlightTitle')}
                  </h2>
                </div>
                <p className="text-[11px] leading-relaxed text-[#9BA3B5]">
                  {t('artistSpotlightDesc')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={syncingCommunityArt}
                  onClick={() => void handleRefreshCommunityArt()}
                  className="btn-obsidian inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 text-[var(--brass-accent)] ${syncingCommunityArt ? 'animate-spin' : ''}`} />
                  <span>Refresh Community Art</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playUiSound('click');
                    void window.silverium?.openExternal?.(ARTIST_SUBMISSION_URL);
                  }}
                  className="btn-gold inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>{t('submitArtBtn')}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {MINDSCAPE_TIERS.map((tier) => {
                const unlocked = isUnlockedForRank(
                  tier.unlockRank,
                  rankInfo.rank,
                  uiStyle.sandboxUnlockAll
                );
                const artSrc = getTierArt(tier);
                const hasCustom = Boolean(detectiveProfile.customGalleryArt[tier.id]);
                const rankReq = DETECTIVE_RANKS.find((r) => r.rank === tier.unlockRank);
                const artist = getTierArtist(tier);

                return (
                  <article
                    key={tier.id}
                    className={`silvernia-cut victorian-frame silvernia-tilt group relative overflow-hidden border transition-all duration-200 ${
                      unlocked
                        ? 'cursor-pointer border-[rgba(215,224,242,0.14)] bg-[var(--bg-surface)]/88 hover:border-[rgba(var(--accent-rgb),0.6)]'
                        : 'border-white/[0.06] bg-[var(--bg-rail)]/90 opacity-85'
                    }`}
                    onClick={() => unlocked && openLightbox(tier)}
                  >
                    <div className="relative aspect-[16/9] overflow-hidden">
                      <img
                        src={artSrc}
                        alt={tier.title}
                        loading="lazy"
                        decoding="async"
                        className={`h-full w-full object-cover transition duration-500 ${
                          unlocked
                            ? 'group-hover:scale-105'
                            : 'scale-105 blur-lg brightness-40 saturate-50'
                        }`}
                        style={{
                          objectPosition: hasCustom ? 'center center' : tier.objectPosition || 'center center',
                          filter: unlocked ? (hasCustom ? undefined : tier.filterStyle) : undefined,
                        }}
                      />
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0D0E12] via-[#0D0E12]/25 to-transparent" />

                      <div className="absolute left-3 right-3 top-3 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="rounded px-2 py-0.5 font-mono text-[10px] font-bold text-[#0D0E12]"
                            style={{ backgroundColor: unlocked ? tier.accentHex : '#5E6576' }}
                          >
                            {tier.code}
                          </span>
                          <span className="rounded bg-black/65 px-1.5 py-0.5 font-mono text-[9px] text-[#DCE3F2]">
                            {tier.characterTag}
                          </span>
                          {hasCustom && (
                            <span className="rounded bg-black/70 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[#86efac]">
                              CUSTOM
                            </span>
                          )}
                        </div>
                      </div>

                      {!unlocked && (
                        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/45 p-4 text-center backdrop-blur-xs">
                          <div className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/60 text-[#9BA3B5]">
                            <Lock className="h-4 w-4" />
                          </div>
                          <div className="font-display text-sm font-bold text-[#ECEFF6]">
                            Rank {tier.unlockRank} Required
                          </div>
                          <div className="font-mono text-[10px] text-[#9BA3B5]">
                            {rankReq?.minXp ?? 0} XP total
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono text-[9px] uppercase tracking-[0.18em] text-[#9BA3B5]">
                            {tier.badge}
                          </div>
                          <h3 className="truncate font-display text-base font-bold text-[#ECEFF6]">
                            {tier.title}
                          </h3>
                        </div>
                        {artist.url ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              playUiSound('click');
                              void window.silverium?.openExternal?.(artist.url);
                            }}
                            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-black/35 px-2 py-0.5 font-mono text-[9px] text-[#DCE3F2] transition hover:border-[rgba(var(--accent-rgb),0.55)] hover:text-[var(--accent-bright)]"
                            title={artist.name}
                          >
                            <span>{artist.platform}</span>
                            <ExternalLink className="h-2.5 w-2.5" />
                          </button>
                        ) : (
                          <span className="shrink-0 rounded-full border border-white/10 bg-black/25 px-2 py-0.5 font-mono text-[9px] text-[#9BA3B5]">
                            {artist.name}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 line-clamp-1 text-[11px] text-[#9BA3B5]">
                        {unlocked
                          ? `${tier.subtitle} • ${artist.name}`
                          : 'Continue leveling up to reveal this print.'}
                      </p>

                      {unlocked && (
                        <div
                          className="mt-3 flex items-center gap-2 border-t border-white/[0.06] pt-2.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => void handleSetTierBackdrop(tier)}
                            className="btn-obsidian inline-flex flex-1 items-center justify-center gap-1 rounded-md py-1 text-[10px] font-semibold"
                          >
                            <ImageIcon className="h-3 w-3 text-[var(--brass-accent)]" />
                            <span>{t('setAsBackdrop')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void importCustomArtForSlot(tier.id)}
                            className="btn-obsidian inline-flex items-center justify-center gap-1 rounded-md px-2 py-1 text-[10px]"
                            title={t('uploadCustomArt')}
                          >
                            <Upload className="h-3 w-3" />
                          </button>
                          {hasCustom && (
                            <button
                              type="button"
                              onClick={() => void handleResetTierArt(tier.id)}
                              className="btn-obsidian inline-flex items-center justify-center rounded-md px-2 py-1 text-[10px] hover:!text-[#E26D6D]"
                              title={t('resetArt')}
                            >
                              <RotateCcw className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>

            {communityArt.length > 0 && (
              <section className="space-y-3 pt-4 border-t border-[rgba(215,224,242,0.08)]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-[var(--brass-accent)]" />
                    <h2 className="font-display text-base font-bold text-[#ECEFF6]">
                      Community Art Gallery ({communityArt.length})
                    </h2>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {communityArt.map((entry) => (
                    <article
                      key={entry.id}
                      className="silvernia-cut victorian-frame group overflow-hidden border border-[rgba(215,224,242,0.14)] bg-[var(--bg-surface)]/88 transition hover:border-[rgba(var(--accent-rgb),0.55)]"
                    >
                      <div className="relative aspect-[16/9] overflow-hidden">
                        <img
                          src={entry.imageUrl}
                          alt={entry.title}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                        />
                        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0D0E12] via-[#0D0E12]/20 to-transparent" />
                        {entry.characterTag && (
                          <span className="absolute left-3 top-3 rounded bg-black/70 px-2 py-0.5 font-mono text-[9px] text-[#DCE3F2]">
                            {entry.characterTag}
                          </span>
                        )}
                      </div>
                      <div className="p-3.5 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="truncate font-display text-sm font-bold text-[#ECEFF6]">
                              {entry.title}
                            </h3>
                            <p className="truncate text-[11px] text-[#9BA3B5]">
                              {entry.artistName}
                            </p>
                          </div>
                          {entry.sourceUrl ? (
                            <button
                              type="button"
                              onClick={() => {
                                playUiSound('click');
                                void window.silverium?.openExternal?.(entry.sourceUrl);
                              }}
                              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-black/35 px-2 py-0.5 font-mono text-[9px] text-[#DCE3F2] transition hover:border-[rgba(var(--accent-rgb),0.55)] hover:text-[var(--accent-bright)]"
                            >
                              <span>{entry.sourcePlatform || 'Artist'}</span>
                              <ExternalLink className="h-2.5 w-2.5" />
                            </button>
                          ) : (
                            <span className="shrink-0 rounded-full border border-white/10 bg-black/25 px-2 py-0.5 font-mono text-[9px] text-[#9BA3B5]">
                              {entry.sourcePlatform || 'Community'}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            void updateUiStyle({
                              backdropId: 'custom',
                              customBackdropUrl: entry.imageUrl,
                            });
                            playUiSound('toggleOn');
                            notify(`${t('setAsBackdrop')}: ${entry.title}`, 'success');
                          }}
                          className="btn-obsidian inline-flex w-full items-center justify-center gap-1.5 rounded-md py-1.5 text-[10px] font-semibold"
                        >
                          <ImageIcon className="h-3 w-3 text-[var(--brass-accent)]" />
                          <span>Use as Background</span>
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {tab === 'atelier' && (
          <div className="space-y-6 animate-enter">
            {/* Themes (6) */}
            <section className="space-y-3">
              <h2 className="font-display text-base font-bold text-[#ECEFF6]">
                Silvernia Themes
              </h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
                {UI_THEME_PRESETS.map((theme) => {
                  const unlocked = isUnlockedForRank(
                    theme.unlockRank,
                    rankInfo.rank,
                    uiStyle.sandboxUnlockAll
                  );
                  const active = uiStyle.themeId === theme.id;
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      disabled={!unlocked}
                      onClick={() => {
                        playUiSound('click');
                        void updateUiStyle({ themeId: theme.id, customAccentHex: undefined });
                      }}
                      className={`silvernia-cut-sm silvernia-tilt relative flex flex-col gap-2.5 border p-3.5 text-left transition ${
                        active
                          ? 'border-[var(--brass-accent)] bg-white/[0.06] shadow-[0_0_24px_-12px_rgba(var(--accent-rgb),0.9)]'
                          : unlocked
                            ? 'border-white/10 bg-[var(--bg-surface)]/80 hover:border-white/25'
                            : 'cursor-not-allowed border-white/[0.05] bg-[var(--bg-rail)]/80 opacity-60'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="h-4 w-4 rounded-full border border-white/20"
                            style={{ backgroundColor: theme.accent }}
                          />
                          <span
                            className="h-4 w-4 rounded-full border border-white/15"
                            style={{ backgroundColor: theme.canvas }}
                          />
                          <span
                            className="h-4 w-4 rounded-full border border-white/15"
                            style={{ backgroundColor: theme.surface }}
                          />
                        </div>
                        {active ? (
                          <CheckCircle2 className="h-4 w-4 text-[var(--brass-accent)]" />
                        ) : !unlocked ? (
                          <span className="inline-flex items-center gap-1 font-mono text-[9px] text-[#9BA3B5]">
                            <Lock className="h-2.5 w-2.5" />
                            LV.{theme.unlockRank}
                          </span>
                        ) : null}
                      </div>
                      <div>
                        <div className="font-display text-sm font-bold text-[#ECEFF6]">
                          {theme.name}
                        </div>
                        <div className="font-mono text-[9px] uppercase tracking-wider text-[#9BA3B5]">
                          {theme.faction}
                        </div>
                        <p className="mt-1 text-[10px] leading-snug text-[#9BA3B5]">
                          {theme.description}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Sound Effects & Audio Pack Panel */}
            <section className="silvernia-glass-soft silvernia-cut p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  {uiStyle.soundEnabled !== false ? (
                    <Volume2 className="h-4 w-4 text-[var(--brass-accent)]" />
                  ) : (
                    <VolumeX className="h-4 w-4 text-[#656E82]" />
                  )}
                  <h3 className="font-display text-sm font-bold text-[#ECEFF6]">
                    {t('soundSettingsLabel')}
                  </h3>
                </div>
                <div className="flex items-center gap-3">
                  <label className="inline-flex items-center gap-2 text-xs text-[#9BA3B5]">
                    <span>{t('soundVolumeLabel')}</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={uiStyle.soundVolume ?? 0.45}
                      onChange={(e) =>
                        void updateUiStyle({ soundVolume: Number(e.target.value) })
                      }
                      className="w-28 accent-[var(--brass-accent)]"
                    />
                    <span className="w-8 font-mono text-[10px] text-[var(--accent-bright)]">
                      {Math.round((uiStyle.soundVolume ?? 0.45) * 100)}%
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => playUiSound('claim')}
                    className="btn-obsidian inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold"
                  >
                    <Volume2 className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
                    <span>{t('soundPreviewBtn')}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                {SOUND_PACKS.map((pack) => {
                  const unlocked = isUnlockedForRank(
                    pack.unlockRank,
                    rankInfo.rank,
                    uiStyle.sandboxUnlockAll
                  );
                  const active = (uiStyle.soundPack || 'victorian-brass') === pack.id;
                  return (
                    <button
                      key={pack.id}
                      type="button"
                      disabled={!unlocked}
                      onClick={() => {
                        void updateUiStyle({
                          soundPack: pack.id,
                          soundEnabled: pack.id !== 'silent',
                        });
                        if (pack.id !== 'silent') playUiSound('toggleOn', pack.id);
                      }}
                      className={`rounded-lg border p-3 text-left transition ${
                        active
                          ? 'border-[var(--brass-accent)] bg-[rgba(var(--accent-rgb),0.15)]'
                          : unlocked
                            ? 'border-white/10 bg-black/25 hover:border-white/25'
                            : 'cursor-not-allowed border-white/[0.05] bg-black/20 opacity-55'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#ECEFF6]">{pack.name}</span>
                        {!unlocked ? (
                          <span className="inline-flex items-center gap-0.5 font-mono text-[9px] text-[#9BA3B5]">
                            <Lock className="h-2.5 w-2.5" />
                            LV.{pack.unlockRank}
                          </span>
                        ) : active ? (
                          <Check className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
                        ) : null}
                      </div>
                      <p className="mt-1 text-[10px] leading-snug text-[#9BA3B5]">
                        {pack.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Frame Style, Particles & Sliders */}
            <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="silvernia-glass-soft silvernia-cut p-4 space-y-4">
                <div>
                  <h3 className="mb-2 font-display text-sm font-bold text-[#ECEFF6]">
                    {t('frameStyleLabel')}
                  </h3>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {FRAME_STYLES.map((fsItem) => {
                      const active = uiStyle.frameStyle === fsItem.id;
                      return (
                        <button
                          key={fsItem.id}
                          type="button"
                          onClick={() => {
                            playUiSound('click');
                            void updateUiStyle({ frameStyle: fsItem.id });
                          }}
                          className={`rounded-lg border p-3 text-left transition ${
                            active
                              ? 'border-[var(--brass-accent)] bg-[rgba(var(--accent-rgb),0.15)]'
                              : 'border-white/10 bg-black/25 hover:border-white/25'
                          }`}
                        >
                          <div className="text-xs font-semibold text-[#ECEFF6]">{fsItem.label}</div>
                          <div className="mt-1 text-[10px] text-[#9BA3B5]">{fsItem.desc}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <h3 className="mb-2 font-display text-sm font-bold text-[#ECEFF6]">
                    {t('particleEffectsLabel')}
                  </h3>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {PARTICLE_OPTIONS.map((opt) => {
                      const unlocked = isUnlockedForRank(
                        opt.unlockRank,
                        rankInfo.rank,
                        uiStyle.sandboxUnlockAll
                      );
                      const active = activeParticleStyle === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={!unlocked}
                          onClick={() => {
                            playUiSound('click');
                            void updateUiStyle({
                              particleStyle: opt.id,
                              ambientMotesEnabled: opt.id !== 'none',
                            });
                          }}
                          className={`rounded-lg border p-2.5 text-left transition ${
                            active
                              ? 'border-[var(--brass-accent)] bg-[rgba(var(--accent-rgb),0.15)]'
                              : unlocked
                                ? 'border-white/10 bg-black/25 hover:border-white/25'
                                : 'cursor-not-allowed border-white/[0.05] opacity-55'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span
                              className="h-2.5 w-2.5 rounded-full"
                              style={{ backgroundColor: opt.swatchHex }}
                            />
                            {!unlocked && (
                              <span className="font-mono text-[9px] text-[#9BA3B5]">
                                LV.{opt.unlockRank}
                              </span>
                            )}
                          </div>
                          <div className="mt-1.5 text-[11px] font-semibold text-[#ECEFF6]">
                            {opt.name}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 border-t border-white/[0.06] pt-3">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#ECEFF6]">
                    <input
                      type="checkbox"
                      checked={uiStyle.kenBurnsEnabled}
                      onChange={(e) => {
                        playUiSound('click');
                        void updateUiStyle({ kenBurnsEnabled: e.target.checked });
                      }}
                      className="accent-[var(--brass-accent)]"
                    />
                    <span>{t('kenBurnsLabel')}</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#ECEFF6]">
                    <input
                      type="checkbox"
                      checked={uiStyle.cardTiltEnabled !== false}
                      onChange={(e) => {
                        playUiSound('click');
                        void updateUiStyle({ cardTiltEnabled: e.target.checked });
                      }}
                      className="accent-[var(--brass-accent)]"
                    />
                    <span>{t('cardTiltLabel')}</span>
                  </label>
                </div>
              </div>

              <div className="silvernia-glass-soft silvernia-cut p-4 space-y-4">
                <div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#ECEFF6]">
                      {t('backdropOpacityLabel')}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--accent-bright)]">
                      {Math.round(uiStyle.backdropOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.65}
                    step={0.01}
                    value={uiStyle.backdropOpacity}
                    onChange={(e) =>
                      void updateUiStyle({ backdropOpacity: Number(e.target.value) })
                    }
                    className="mt-2 w-full accent-[var(--brass-accent)]"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#ECEFF6]">{t('backdropBlurLabel')}</span>
                    <span className="font-mono text-[11px] text-[var(--accent-bright)]">
                      {uiStyle.backdropBlur}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={24}
                    step={1}
                    value={uiStyle.backdropBlur}
                    onChange={(e) => void updateUiStyle({ backdropBlur: Number(e.target.value) })}
                    className="mt-2 w-full accent-[var(--brass-accent)]"
                  />
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {[
                      { label: 'Full Clear (0px)', value: 0 },
                      { label: 'Half Blur (12px)', value: 12 },
                      { label: 'Frosted (22px)', value: 22 },
                    ].map((preset) => {
                      const active = Math.abs((uiStyle.backdropBlur ?? 12) - preset.value) <= 1;
                      return (
                        <button
                          key={preset.value}
                          type="button"
                          onClick={() => {
                            playUiSound('click');
                            void updateUiStyle({ backdropBlur: preset.value });
                          }}
                          className={`rounded-md border px-2 py-1 text-[10px] font-semibold transition ${
                            active
                              ? 'border-[var(--brass-accent)] bg-[rgba(var(--accent-rgb),0.18)] text-[var(--accent-bright)]'
                              : 'border-white/10 bg-black/25 text-[#9BA3B5] hover:border-white/25 hover:text-[#ECEFF6]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-white/[0.06] pt-3">
                  <div>
                    <div className="text-xs font-semibold text-[#ECEFF6]">
                      {t('customAccentLabel')}
                    </div>
                    <div className="text-[10px] text-[#9BA3B5]">
                      {isUnlockedForRank(5, rankInfo.rank, uiStyle.sandboxUnlockAll)
                        ? 'Override theme brass with any hex color.'
                        : 'Unlock at Detective Rank 5.'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      disabled={!isUnlockedForRank(5, rankInfo.rank, uiStyle.sandboxUnlockAll)}
                      value={uiStyle.customAccentHex || '#D4AF6A'}
                      onChange={(e) => void updateUiStyle({ customAccentHex: e.target.value })}
                      className="h-8 w-10 cursor-pointer rounded border border-white/15 bg-transparent disabled:opacity-40"
                    />
                    {uiStyle.customAccentHex && (
                      <button
                        type="button"
                        onClick={() => void updateUiStyle({ customAccentHex: undefined })}
                        className="btn-obsidian rounded px-2 py-1 text-[10px]"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </section>

            {/* Equipped Detective Titles */}
            <section className="space-y-3">
              <h2 className="font-display text-base font-bold text-[#ECEFF6]">
                {t('detectiveTitleLabel')}
              </h2>
              <div className="flex flex-wrap gap-2">
                {DETECTIVE_TITLES.map((title) => {
                  const unlocked = isUnlockedForRank(
                    title.unlockRank,
                    rankInfo.rank,
                    uiStyle.sandboxUnlockAll
                  );
                  const active = (detectiveProfile.equippedTitleId || 'title-apprentice') === title.id;
                  return (
                    <button
                      key={title.id}
                      type="button"
                      disabled={!unlocked}
                      onClick={() => void handleEquipTitle(title.id)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                        active
                          ? 'border-[var(--brass-accent)] bg-[rgba(var(--accent-rgb),0.18)] text-[var(--accent-bright)]'
                          : unlocked
                            ? 'border-white/12 bg-[var(--bg-surface)]/80 text-[#DCE3F2] hover:border-white/30'
                            : 'cursor-not-allowed border-white/[0.06] bg-black/25 text-[#656E82] opacity-60'
                      }`}
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: unlocked ? title.accentHex : '#5E6576' }}
                      />
                      <span>{title.label}</span>
                      {!unlocked && (
                        <span className="font-mono text-[9px]">LV.{title.unlockRank}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Backdrop Picker */}
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-[#ECEFF6]">
                  {t('backdropLabel')}
                </h2>
                <button
                  type="button"
                  onClick={() => void importCustomArtForSlot('backdrop')}
                  className="btn-gold inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{t('uploadCustomArt')}</span>
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                {BACKDROP_OPTIONS.map((opt) => {
                  const unlocked = isUnlockedForRank(
                    opt.unlockRank,
                    rankInfo.rank,
                    uiStyle.sandboxUnlockAll
                  );
                  const active = uiStyle.backdropId === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={!unlocked}
                      onClick={() => {
                        playUiSound('click');
                        void updateUiStyle({ backdropId: opt.id });
                      }}
                      className={`group relative overflow-hidden rounded-xl border transition ${
                        active
                          ? 'border-[var(--brass-accent)] ring-1 ring-[var(--brass-accent)]'
                          : unlocked
                            ? 'border-white/10 hover:border-white/30'
                            : 'cursor-not-allowed border-white/[0.05] opacity-55'
                      }`}
                    >
                      <div className="aspect-[16/9] overflow-hidden">
                        <img
                          src={opt.imageUrl}
                          alt={opt.label}
                          loading="lazy"
                          decoding="async"
                          className={`h-full w-full object-cover ${
                            unlocked ? 'group-hover:scale-105 transition' : 'blur-sm grayscale'
                          }`}
                        />
                      </div>
                      <div className="flex items-center justify-between bg-[#0D0E12]/90 px-2 py-1.5 text-[10px]">
                        <span className="truncate font-semibold text-[#ECEFF6]">{opt.label}</span>
                        {!unlocked ? (
                          <Lock className="h-3 w-3 shrink-0 text-[#9BA3B5]" />
                        ) : active ? (
                          <Check className="h-3 w-3 shrink-0 text-[var(--brass-accent)]" />
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {tab === 'commissions' && (
          <div className="space-y-6 animate-enter">
            {/* Daily Quests (reset daily at 04:00 UTC) */}
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-[#ECEFF6]">
                  {t('dailyQuestsHeader')}
                </h2>
                <span className="rounded-full border border-[rgba(var(--accent-rgb),0.35)] bg-[rgba(var(--accent-rgb),0.12)] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--accent-bright)]">
                  {t('resetsInLabel')} {String(dailyResetCountdown.hours).padStart(2, '0')}:
                  {String(dailyResetCountdown.minutes).padStart(2, '0')}:
                  {String(dailyResetCountdown.seconds).padStart(2, '0')}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {DAILY_QUESTS.map((quest) => {
                  const progress =
                    quest.metric === 'checkin'
                      ? hasCheckedInToday
                        ? 1
                        : 0
                      : quest.metric === 'dailySwaps'
                        ? dailyState.swaps
                        : quest.metric === 'dailyLaunches'
                          ? dailyState.launches
                          : dailyState.visitedArchive
                            ? 1
                            : 0;
                  const done = progress >= quest.target;
                  const claimed = dailyState.claimedQuestIds.includes(quest.id);
                  const pct = Math.min(100, Math.round((progress / quest.target) * 100));

                  return (
                    <div
                      key={quest.id}
                      className="silvernia-glass-soft silvernia-cut silvernia-tilt flex items-center justify-between gap-4 border-[rgba(var(--accent-rgb),0.24)] p-4"
                    >
                      <div className="min-w-0 flex-1 space-y-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="font-display text-sm font-bold text-[#ECEFF6]">
                              {quest.title}
                            </h3>
                            <span className="rounded bg-[#5CC48A]/18 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#86efac]">
                              +{quest.xpReward} XP
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-[#9BA3B5]">{quest.description}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.08]">
                            <div
                              className="h-full rounded-full transition-all"
                              style={{
                                width: `${pct}%`,
                                backgroundColor: claimed || done ? '#5CC48A' : 'var(--brass-accent)',
                              }}
                            />
                          </div>
                          <span className="font-mono text-[10px] text-[#9BA3B5]">
                            {Math.min(progress, quest.target)}/{quest.target}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={!done || claimed}
                        onClick={() => void claimDailyQuest(quest.id)}
                        className={`shrink-0 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                          claimed
                            ? 'border border-[#5CC48A]/35 bg-[#5CC48A]/12 text-[#86efac]'
                            : done
                              ? 'btn-gold'
                              : 'border border-white/10 bg-white/[0.03] text-[#6E778B] cursor-not-allowed'
                        }`}
                      >
                        {claimed ? t('claimedLabel') : t('claimXp')}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Milestone Commissions */}
            <section className="space-y-3">
              <h2 className="font-display text-base font-bold text-[#ECEFF6]">
                {t('milestoneCommissionsHeader')}
              </h2>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {DETECTIVE_COMMISSIONS.map((comm) => {
                  const progress = getCommissionMetric(comm.metric);
                  const done = progress >= comm.target;
                  const claimed = detectiveProfile.claimedCommissions.includes(comm.id);
                  const pct = Math.min(100, Math.round((progress / comm.target) * 100));

                  return (
                    <div
                      key={comm.id}
                      className="silvernia-glass-soft silvernia-cut silvernia-tilt flex items-center justify-between gap-4 p-4"
                    >
                      <div className="min-w-0 flex-1 space-y-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="font-display text-sm font-bold text-[#ECEFF6]">
                              {comm.title}
                            </h3>
                            <span className="rounded bg-[rgba(var(--accent-rgb),0.15)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--accent-bright)]">
                              +{comm.xpReward} XP
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-[#9BA3B5]">{comm.description}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.08]">
                            <div
                              className="h-full rounded-full transition-all"
                              style={{
                                width: `${pct}%`,
                                backgroundColor: claimed || done ? '#5CC48A' : 'var(--brass-accent)',
                              }}
                            />
                          </div>
                          <span className="font-mono text-[10px] text-[#9BA3B5]">
                            {Math.min(progress, comm.target)}/{comm.target}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={!done || claimed}
                        onClick={() => void claimCommission(comm.id)}
                        className={`shrink-0 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                          claimed
                            ? 'border border-[#5CC48A]/35 bg-[#5CC48A]/12 text-[#86efac]'
                            : done
                              ? 'btn-gold'
                              : 'border border-white/10 bg-white/[0.03] text-[#6E778B] cursor-not-allowed'
                        }`}
                      >
                        {claimed ? t('claimedLabel') : t('claimXp')}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}
      </div>

      {/* Fullscreen Mindscape Lightbox with Parallax Tilt & Artist Credit Editor */}
      {lightboxTier && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/88 p-6 backdrop-blur-xl"
          onClick={() => setLightboxTier(null)}
          onMouseMove={(e) => {
            if (uiStyle.cardTiltEnabled === false) return;
            const nx = (e.clientX / window.innerWidth - 0.5) * 6;
            const ny = (e.clientY / window.innerHeight - 0.5) * -6;
            setTilt({ rx: ny, ry: nx });
          }}
        >
          <button
            type="button"
            onClick={() => setLightboxTier(null)}
            className="absolute right-6 top-6 rounded-full border border-white/15 bg-black/60 p-2 text-[#ECEFF6] hover:border-[var(--brass-accent)]"
          >
            <X className="h-5 w-5" />
          </button>

          <div
            className="silvernia-cut victorian-frame relative w-full max-w-5xl overflow-hidden border border-[rgba(var(--accent-rgb),0.5)] shadow-[0_32px_90px_rgba(0,0,0,0.9)] transition-transform duration-150"
            style={{
              transform:
                uiStyle.cardTiltEnabled === false
                  ? undefined
                  : `perspective(1200px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={getTierArt(lightboxTier)}
              alt={lightboxTier.title}
              className="max-h-[62vh] w-full object-cover"
              style={{
                objectPosition: detectiveProfile.customGalleryArt[lightboxTier.id]
                  ? 'center center'
                  : lightboxTier.objectPosition || 'center center',
                filter: detectiveProfile.customGalleryArt[lightboxTier.id]
                  ? undefined
                  : lightboxTier.filterStyle,
              }}
            />
            <div className="bg-gradient-to-t from-[#090b10] via-[#090b10]/94 to-[#090b10]/50 px-6 py-4 space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--accent-bright)]">
                    {lightboxTier.code} • {lightboxTier.badge} • {lightboxTier.characterTag}
                  </div>
                  <h2 className="font-display text-2xl font-bold text-[#ECEFF6]">
                    {lightboxTier.title}
                  </h2>
                  <p className="mt-1 text-xs italic text-[#9BA3B5]">"{lightboxTier.quote}"</p>
                  {(() => {
                    const artist = getTierArtist(lightboxTier);
                    return (
                      <div className="mt-1.5 flex items-center gap-2 text-[11px] text-[#DCE3F2]">
                        <span>Art: {artist.name}</span>
                        {artist.url && (
                          <button
                            type="button"
                            onClick={() => void window.silverium?.openExternal?.(artist.url)}
                            className="inline-flex items-center gap-1 text-[var(--accent-bright)] hover:underline"
                          >
                            <span>{artist.platform}</span>
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    );
                  })()}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSetTierBackdrop(lightboxTier)}
                    className="btn-gold inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    <span>{t('setAsBackdrop')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void importCustomArtForSlot(lightboxTier.id)}
                    className="btn-obsidian inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>{t('uploadCustomArt')}</span>
                  </button>
                </div>
              </div>

              {Boolean(detectiveProfile.customGalleryArt[lightboxTier.id]) && (
                <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-2.5">
                  <input
                    type="text"
                    placeholder={t('customArtistNameLabel')}
                    value={creditDraft.artistName}
                    onChange={(e) =>
                      setCreditDraft((prev) => ({ ...prev, artistName: e.target.value }))
                    }
                    className="rounded-md border border-white/12 bg-black/45 px-2.5 py-1 text-xs text-[#ECEFF6] placeholder:text-[#656E82] focus:border-[var(--brass-accent)] focus:outline-none"
                  />
                  <input
                    type="url"
                    placeholder={t('customArtistUrlLabel')}
                    value={creditDraft.artistUrl}
                    onChange={(e) =>
                      setCreditDraft((prev) => ({ ...prev, artistUrl: e.target.value }))
                    }
                    className="flex-1 min-w-[200px] rounded-md border border-white/12 bg-black/45 px-2.5 py-1 text-xs text-[#ECEFF6] placeholder:text-[#656E82] focus:border-[var(--brass-accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveCustomCredit(lightboxTier.id)}
                    className="btn-obsidian rounded-md px-3 py-1 text-xs font-semibold"
                  >
                    {t('saveCreditBtn')}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Filmstrip M1-M10 */}
          <div
            className="mt-4 flex flex-wrap items-center justify-center gap-1.5"
            onClick={(e) => e.stopPropagation()}
          >
            {MINDSCAPE_TIERS.map((tier) => {
              const unlocked = isUnlockedForRank(
                tier.unlockRank,
                rankInfo.rank,
                uiStyle.sandboxUnlockAll
              );
              const active = tier.id === lightboxTier.id;
              return (
                <button
                  key={tier.id}
                  type="button"
                  disabled={!unlocked}
                  onClick={() => openLightbox(tier)}
                  className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] font-bold transition ${
                    active
                      ? 'border-[var(--brass-accent)] bg-[rgba(var(--accent-rgb),0.2)] text-[var(--accent-bright)]'
                      : unlocked
                        ? 'border-white/15 bg-black/50 text-[#ECEFF6] hover:border-white/40'
                        : 'cursor-not-allowed border-white/[0.06] bg-black/30 text-[#5E6576]'
                  }`}
                >
                  {tier.code}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
