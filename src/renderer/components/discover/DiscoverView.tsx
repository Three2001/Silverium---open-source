import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Compass,
  ExternalLink,
  Layers,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import type { GbCategory, GbModSummary } from '../../../shared/types';
import { ATTRIBUTE_META } from '../../../shared/roster';
import { SILVERIUM_BRANDING } from '../../../shared/branding';
import type { TranslationKeys } from '../../../shared/i18n';
import { useApp } from '../../state/AppContext';
import { DiscoverCard } from './DiscoverCard';
import { ModDetailModal } from './ModDetailModal';

type FeedFilterPill = 'all' | 'top' | 'newest' | 'featured' | 'installed';

const SORT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'Generic_Default', label: 'Featured / Default' },
  { value: 'Generic_Newest', label: 'Newest First' },
  { value: 'Generic_MostLiked', label: 'Most Liked' },
  { value: 'Generic_MostDownloaded', label: 'Most Downloaded' },
  { value: 'Generic_MostViewed', label: 'Most Viewed' },
];

export function DiscoverView() {
  const { t, localizeChar, config, updateConfig, characters, mods, downloads, notify } = useApp();

  const [categories, setCategories] = useState<GbCategory[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | undefined>(undefined);
  const [activePill, setActivePill] = useState<FeedFilterPill>('all');
  const [sort, setSort] = useState<string>('Generic_Default');
  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [hideInstalled, setHideInstalled] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [failedAvatars, setFailedAvatars] = useState<Record<string, boolean>>({});
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<GbModSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [isComplete, setIsComplete] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedMod, setSelectedMod] = useState<GbModSummary | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const filterPopoverRef = useRef<HTMLDivElement>(null);

  const nsfwMode = config?.nsfwMode ?? 'blur';
  const installedGbIds = useMemo(
    () => new Set(mods.map((m) => m.gbModId).filter((id): id is number => typeof id === 'number')),
    [mods]
  );

  const playableCast = useMemo(
    () => characters.filter((c) => c.category === 'characters' && c.id !== 'unassigned'),
    [characters]
  );

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (filterPopoverRef.current && !filterPopoverRef.current.contains(e.target as Node)) {
        setFilterOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const trimmed = searchInput.trim();
      setActiveSearch((prev) => {
        if (prev !== trimmed) {
          setPage(1);
          return trimmed;
        }
        return prev;
      });
    }, 380);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;
    window.silverium
      ?.gbGetCategories()
      .then((cats) => {
        if (active && Array.isArray(cats)) {
          setCategories(cats);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const effectiveSort = useMemo(() => {
    if (activePill === 'top') return 'Generic_MostLiked';
    if (activePill === 'newest') return 'Generic_Newest';
    return sort;
  }, [activePill, sort]);

  const fetchFeed = useCallback(async () => {
    if (!window.silverium?.gbGetFeed) return;
    setLoading(true);
    setError(null);
    try {
      const res = await window.silverium.gbGetFeed({
        page,
        perPage: 18,
        sort: effectiveSort,
        categoryId: selectedCategoryId,
        search: activeSearch || undefined,
      });
      setItems(Array.isArray(res?.items) ? res.items : []);
      setTotal(res?.total ?? 0);
      setIsComplete(res?.isComplete ?? true);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Unable to reach the GameBanana Silver Palace feed.'
      );
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [page, effectiveSort, selectedCategoryId, activeSearch]);

  useEffect(() => {
    void fetchFeed();
  }, [fetchFeed]);

  const displayedItems = useMemo(() => {
    return items.filter((item) => {
      if (nsfwMode === 'hide' && item.isNsfw) return false;
      const isInst = installedGbIds.has(item.id);
      if (hideInstalled && isInst) return false;
      if (activePill === 'featured' && !item.wasFeatured) return false;
      if (activePill === 'installed' && !isInst) return false;
      return true;
    });
  }, [items, nsfwMode, hideInstalled, installedGbIds, activePill]);

  // Queries GameBanana with canonical English name so CN/JP/KR users still hit every submission
  const handleCharacterClick = (canonicalEnName: string) => {
    const clean = canonicalEnName.replace(/\s*\(.*?\)\s*/g, '').trim();
    const next = activeSearch.toLowerCase() === clean.toLowerCase() ? '' : clean;
    setSearchInput(next);
    setActiveSearch(next);
    setPage(1);
  };

  const handleNsfwChange = async (mode: 'blur' | 'hide' | 'show') => {
    await updateConfig({ nsfwMode: mode });
    notify(
      `${t('nsfwLabel')}: ${mode === 'show' ? t('show') : mode === 'blur' ? t('blur') : t('hide')}`,
      'info'
    );
  };

  const handleResetFilters = () => {
    setSelectedCategoryId(undefined);
    setActivePill('all');
    setSort('Generic_Default');
    setSearchInput('');
    setActiveSearch('');
    setHideInstalled(false);
    setPage(1);
  };

  const activeFilterBadges =
    (hideInstalled ? 1 : 0) + (sort !== 'Generic_Default' ? 1 : 0) + (nsfwMode === 'hide' ? 1 : 0);

  const feedPills: Array<{ id: FeedFilterPill; key: TranslationKeys }> = [
    { id: 'all', key: 'discAll' },
    { id: 'top', key: 'discPopular' },
    { id: 'newest', key: 'discNewest' },
    { id: 'featured', key: 'discFeatured' },
    { id: 'installed', key: 'discInstalled' },
  ];

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Bar 2: Single Unified Discover Header */}
      <div className="flex h-[48px] shrink-0 items-center justify-between gap-3 border-b border-[rgba(215,224,242,0.07)] bg-[#14161E]/90 px-4">
        <div className="flex items-center gap-1 overflow-x-auto">
          {feedPills.map((pill) => {
            const active = activePill === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => {
                  setActivePill(pill.id);
                  setPage(1);
                }}
                className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'border-[#D4AF6A]/45 bg-[#D4AF6A]/15 text-[#f3d999]'
                    : 'border-transparent text-[#9BA3B5] hover:bg-white/[0.03] hover:text-[#ECEFF6]'
                }`}
              >
                {t(pill.key)}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              setActiveSearch(searchInput.trim());
            }}
            className="relative w-44 lg:w-64"
          >
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#5E6576]" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={t('searchGbPlaceholder')}
              className="h-8 w-full rounded-lg border border-[rgba(215,224,242,0.09)] bg-[#0D0E12] pl-8 pr-7 text-xs text-[#ECEFF6] outline-none placeholder:text-[#5E6576] focus:border-[#D4AF6A]/55"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setActiveSearch('');
                  setPage(1);
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#5E6576] hover:text-[#ECEFF6]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </form>

          {/* Sort & Content Filter Popover */}
          <div className="relative" ref={filterPopoverRef}>
            <button
              type="button"
              onClick={() => setFilterOpen((v) => !v)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
                activeFilterBadges > 0
                  ? 'border-[#D4AF6A]/50 bg-[#D4AF6A]/15 text-[#f3d999]'
                  : 'border-[rgba(215,224,242,0.09)] bg-[#161820] text-[#9BA3B5] hover:border-[rgba(215,224,242,0.2)] hover:text-[#ECEFF6]'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#D4AF6A]" />
              <span>{t('options')}</span>
              {activeFilterBadges > 0 && (
                <span className="rounded-full bg-[#D4AF6A] px-1.5 font-mono text-[10px] font-bold text-[#0D0E12]">
                  {activeFilterBadges}
                </span>
              )}
            </button>

            {filterOpen && (
              <div className="absolute right-0 top-full z-40 mt-2 w-72 space-y-3.5 rounded-[12px] border border-[rgba(212,175,106,0.32)] bg-[#161820] p-4 shadow-2xl">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9BA3B5]">
                    {t('feedPrefs')}
                  </span>
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="text-[11px] text-[#D4AF6A] hover:underline"
                  >
                    {t('resetAll')}
                  </button>
                </div>

                <label className="block">
                  <span className="text-[10px] text-[#5E6576]">{t('sortOrder')}</span>
                  <select
                    value={sort}
                    onChange={(e) => {
                      setSort(e.target.value);
                      if (activePill === 'top' || activePill === 'newest') {
                        setActivePill('all');
                      }
                      setPage(1);
                    }}
                    className="mt-1 w-full rounded-lg border border-[rgba(215,224,242,0.1)] bg-[#0D0E12] px-2.5 py-1.5 text-xs text-[#ECEFF6] outline-none"
                  >
                    {SORT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <div>
                  <span className="text-[10px] text-[#5E6576]">{t('nsfwLabel')}</span>
                  <div className="mt-1 grid grid-cols-3 gap-1 rounded-lg border border-[rgba(215,224,242,0.08)] bg-[#0D0E12] p-0.5">
                    {(
                      [
                        { id: 'blur', label: t('blur') },
                        { id: 'hide', label: t('hide') },
                        { id: 'show', label: t('show') },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleNsfwChange(opt.id)}
                        className={`rounded-md py-1 text-[11px] font-medium transition ${
                          nsfwMode === opt.id
                            ? 'bg-[#D4AF6A]/20 text-[#f3d999]'
                            : 'text-[#9BA3B5] hover:text-[#ECEFF6]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex cursor-pointer items-center justify-between pt-2 border-t border-[rgba(215,224,242,0.07)] text-xs text-[#ECEFF6]">
                  <span>{t('hideInstalledLabel')}</span>
                  <input
                    type="checkbox"
                    checked={hideInstalled}
                    onChange={(e) => setHideInstalled(e.target.checked)}
                    className="accent-[#D4AF6A]"
                  />
                </label>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={fetchFeed}
            className="btn-obsidian flex h-8 w-8 items-center justify-center rounded-lg"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-[#D4AF6A]' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() =>
              window.silverium.openExternal(
                `https://gamebanana.com/games/${SILVERIUM_BRANDING.gameBananaGameId}`
              )
            }
            className="btn-obsidian hidden md:inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium"
          >
            <span>GameBanana</span>
            <ExternalLink className="h-3 w-3 text-[#D4AF6A]" />
          </button>
        </div>
      </div>

      {/* Main Split: Categories & Character Filter Rail + Mod Gallery */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside className="flex w-60 shrink-0 flex-col border-r border-[rgba(215,224,242,0.07)] bg-[#111318]">
          <div className="space-y-1 border-b border-[rgba(215,224,242,0.06)] p-2.5">
            <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#5E6576]">
              {t('categories')}
            </div>

            <button
              type="button"
              onClick={() => {
                setSelectedCategoryId(undefined);
                setPage(1);
              }}
              className={`flex w-full items-center justify-between rounded-[10px] border px-3 py-2 text-left text-xs font-medium transition ${
                selectedCategoryId === undefined
                  ? 'border-[rgba(212,175,106,0.42)] bg-[#161820] text-[#ECEFF6]'
                  : 'border-transparent text-[#9BA3B5] hover:bg-white/[0.03] hover:text-[#ECEFF6]'
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <Layers className="h-3.5 w-3.5 shrink-0 text-[#D4AF6A]" />
                <span className="truncate">{t('allSubmissions')}</span>
              </span>
              {total > 0 && selectedCategoryId === undefined && (
                <span className="font-mono text-[10px] text-[#D4AF6A]">{total}</span>
              )}
            </button>

            {categories.map((cat) => {
              const active = selectedCategoryId === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setSelectedCategoryId(cat.id);
                    setPage(1);
                  }}
                  className={`flex w-full items-center justify-between rounded-[10px] border px-3 py-1.5 text-left text-xs transition ${
                    active
                      ? 'border-[rgba(212,175,106,0.42)] bg-[#161820] font-medium text-[#ECEFF6]'
                      : 'border-transparent text-[#9BA3B5] hover:bg-white/[0.03] hover:text-[#ECEFF6]'
                  }`}
                >
                  <span className="truncate">{cat.name}</span>
                  <span className="ml-2 shrink-0 font-mono text-[10px] text-[#5E6576]">
                    {cat.itemCount}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between px-3.5 pt-2.5 pb-1">
            <span className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#5E6576]">
              {t('filterByChar')}
            </span>
            {activeSearch && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setActiveSearch('');
                  setPage(1);
                }}
                className="text-[10px] text-[#D4AF6A] hover:underline"
              >
                {t('clear')}
              </button>
            )}
          </div>

          <div className="flex-1 space-y-0.5 overflow-y-auto px-2.5 pb-3">
            {playableCast.map((char) => {
              const cleanEnName = char.name.replace(/\s*\(.*?\)\s*/g, '').trim();
              const loc = localizeChar(char);
              const selected = activeSearch.toLowerCase() === cleanEnName.toLowerCase();
              const meta = ATTRIBUTE_META[char.attribute] ?? ATTRIBUTE_META.Neutral;

              return (
                <button
                  key={char.id}
                  type="button"
                  onClick={() => handleCharacterClick(char.name)}
                  className={`flex w-full items-center gap-2.5 rounded-[10px] border px-2.5 py-1.5 text-left transition ${
                    selected
                      ? 'border-[rgba(212,175,106,0.42)] bg-[#161820] text-[#ECEFF6]'
                      : 'border-transparent text-[#9BA3B5] hover:bg-white/[0.03] hover:text-[#ECEFF6]'
                  }`}
                >
                  <div className="relative shrink-0">
                    <div
                      className="flex h-7 w-7 items-center justify-center overflow-hidden rounded-full border border-[rgba(215,224,242,0.12)] bg-[#161820] font-display text-[10px] font-semibold"
                      style={{ color: meta.color }}
                    >
                      {char.avatarUrl && !failedAvatars[char.id] ? (
                        <img
                          src={char.avatarUrl}
                          alt={loc.name}
                          loading="lazy"
                          onError={() =>
                            setFailedAvatars((prev) => ({ ...prev, [char.id]: true }))
                          }
                          className="h-full w-full object-cover object-top"
                        />
                      ) : (
                        loc.name.slice(0, 2).toUpperCase()
                      )}
                    </div>
                    <span
                      className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border border-[#111318]"
                      style={{ backgroundColor: meta.color }}
                    />
                  </div>
                  <span className="truncate text-xs font-medium">{loc.name}</span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Scrollable Discover Gallery */}
        <div className="flex-1 overflow-y-auto p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="font-display text-sm font-semibold tracking-wide text-[#ECEFF6]">
                {activeSearch
                  ? `"${activeSearch}"`
                  : selectedCategoryId !== undefined
                    ? categories.find((c) => c.id === selectedCategoryId)?.name || t('categories')
                    : t('communityReleases')}
              </h2>
              {activeSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setActiveSearch('');
                    setPage(1);
                  }}
                  className="rounded-md border border-[rgba(215,224,242,0.1)] bg-[#161820] px-2 py-0.5 text-[10px] text-[#9BA3B5] hover:text-[#ECEFF6]"
                >
                  {t('clear')} ×
                </button>
              )}
            </div>

            <span className="font-mono text-xs text-[#5E6576]">
              {loading
                ? '…'
                : `${displayedItems.length}${total > 0 ? ` / ${total.toLocaleString()}` : ''}`}
            </span>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="overflow-hidden rounded-[12px] border border-[rgba(215,224,242,0.07)] bg-[#161820] animate-pulse"
                >
                  <div className="aspect-[16/9] bg-[#1D202A]" />
                  <div className="space-y-2.5 p-3.5">
                    <div className="h-3.5 w-3/4 rounded bg-[#1D202A]" />
                    <div className="h-3 w-1/2 rounded bg-[#1D202A]" />
                    <div className="h-7 w-full rounded-lg bg-[#1D202A]" />
                  </div>
                </div>
              ))}
            </div>
          ) : error ? (
            <div className="mx-auto my-14 flex max-w-md flex-col items-center rounded-[14px] border border-[#E26D6D]/35 bg-[#161820] p-8 text-center">
              <Sparkles className="mb-3 h-7 w-7 text-[#E26D6D]" />
              <p className="text-xs text-[#9BA3B5]">{error}</p>
              <button
                type="button"
                onClick={fetchFeed}
                className="btn-gold mt-4 inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Retry</span>
              </button>
            </div>
          ) : displayedItems.length === 0 ? (
            <div className="mx-auto my-14 flex max-w-md flex-col items-center rounded-[14px] border border-dashed border-[rgba(215,224,242,0.12)] bg-[#161820]/60 p-8 text-center">
              <Compass className="mb-3 h-7 w-7 text-[#5E6576]" />
              <h3 className="font-display text-sm font-semibold text-[#ECEFF6]">
                {t('noSubmissions')}
              </h3>
              <button
                type="button"
                onClick={handleResetFilters}
                className="btn-obsidian mt-4 rounded-lg px-4 py-2 text-xs font-medium"
              >
                {t('resetFilters')}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {displayedItems.map((item) => (
                <DiscoverCard
                  key={item.id}
                  item={item}
                  nsfwMode={nsfwMode}
                  isInstalled={installedGbIds.has(item.id)}
                  download={downloads[item.id]}
                  onSelect={(mod) => setSelectedMod(mod)}
                />
              ))}
            </div>
          )}

          {!loading && !error && (items.length > 0 || page > 1) && (
            <div className="mt-7 flex items-center justify-between border-t border-[rgba(215,224,242,0.07)] pt-4">
              <span className="font-mono text-xs text-[#9BA3B5]">
                #{page}
                {total > 0 ? ` • ${total.toLocaleString()}` : ''}
              </span>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="btn-obsidian inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>{t('prevPage')}</span>
                </button>
                <span className="rounded-lg border border-[#D4AF6A]/35 bg-[#161820] px-3 py-1.5 font-mono text-xs font-semibold text-[#D4AF6A]">
                  {page}
                </span>
                <button
                  type="button"
                  disabled={isComplete || loading}
                  onClick={() => setPage((p) => p + 1)}
                  className="btn-obsidian inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium"
                >
                  <span>{t('nextPage')}</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {selectedMod && (
        <ModDetailModal
          modId={selectedMod.id}
          initialSummary={selectedMod}
          onClose={() => setSelectedMod(null)}
        />
      )}
    </div>
  );
}