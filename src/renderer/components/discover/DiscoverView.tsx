import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Compass,
  EyeOff,
  Filter,
  FolderOpen,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { GbCategory, GbModSummary } from '../../../shared/types';
import { ATTRIBUTE_META, SILVER_PALACE_ROSTER } from '../../../shared/roster';
import { SILVERIUM_BRANDING } from '../../../shared/branding';
import { getLocalizedCharacterName } from '../../../shared/i18n';
import { useApp } from '../../state/AppContext';
import { DiscoverCard } from './DiscoverCard';
import { ModDetailModal } from './ModDetailModal';

type FeedFilterPill = 'all' | 'top' | 'featured' | 'newest' | 'installed';

const QUICK_CHARACTER_CHIPS = SILVER_PALACE_ROSTER.filter(
  (c) => c.category === 'characters'
).slice(0, 12);

export function DiscoverView() {
  const { config, updateConfig, mods, downloads, notify, t, tOptional } = useApp();

  const sortOptions: Array<{ value: string; label: string }> = [
    { value: 'Generic_Default', label: t('discover.sort.default') },
    { value: 'Generic_Newest', label: t('discover.sort.newest') },
    { value: 'Generic_MostLiked', label: t('discover.sort.mostLiked') },
    { value: 'Generic_MostViewed', label: t('discover.sort.mostViewed') },
    { value: 'Generic_MostDownloaded', label: t('discover.sort.mostDownloaded') },
  ];

  const [categories, setCategories] = useState<GbCategory[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | undefined>(undefined);
  const [activePill, setActivePill] = useState<FeedFilterPill>('all');
  const [sort, setSort] = useState<string>('Generic_Default');
  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [hideInstalled, setHideInstalled] = useState(false);
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<GbModSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [isComplete, setIsComplete] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedMod, setSelectedMod] = useState<GbModSummary | null>(null);

  const nsfwMode = config?.nsfwMode ?? 'blur';
  const installedGbIds = useMemo(
    () => new Set(mods.map((m) => m.gbModId).filter((id): id is number => typeof id === 'number')),
    [mods]
  );

  // Load GameBanana categories
  useEffect(() => {
    let active = true;
    window.silverium
      ?.gbGetCategories()
      .then((cats) => {
        if (active && Array.isArray(cats)) {
          setCategories(cats);
        }
      })
      .catch(() => {
        // Non-fatal: sidebar still displays All Mods & character chips
      });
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
        search: activeSearch.trim() || undefined,
      });
      setItems(Array.isArray(res?.items) ? res.items : []);
      setTotal(res?.total ?? 0);
      setIsComplete(res?.isComplete ?? true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : t('discover.errorFallback');
      setError(msg);
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [page, effectiveSort, selectedCategoryId, activeSearch, t]);

  useEffect(() => {
    fetchFeed();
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

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setActiveSearch(searchInput.trim());
  };

  const handleCharacterChipClick = (name: string) => {
    const clean = name.replace(/\s*\(.*?\)\s*/g, '').trim();
    const next = activeSearch.toLowerCase() === clean.toLowerCase() ? '' : clean;
    setSearchInput(next);
    setActiveSearch(next);
    setPage(1);
  };

  const handleNsfwChange = async (mode: 'blur' | 'hide' | 'show') => {
    await updateConfig({ nsfwMode: mode });
    const modeLabel =
      mode === 'show'
        ? t('discover.nsfwModeNames.show')
        : mode === 'blur'
          ? t('discover.nsfwModeNames.blur')
          : t('discover.nsfwModeNames.hide');
    notify(t('discover.nsfwToast', { mode: modeLabel }), 'info');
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

  return (
    <div className="flex h-full min-h-0 overflow-hidden bg-[#090b14]">
      {/* Left CATEGORIES Sidebar */}
      <aside className="flex w-60 shrink-0 flex-col border-r border-[#dfe6f6]/10 bg-[#0d1120]/85 backdrop-blur-md">
        <div className="border-b border-[#dfe6f6]/10 px-4 py-3.5">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-[#e5c17b]">
            <FolderOpen className="h-3.5 w-3.5" />
            {t('discover.categories')}
          </div>
          <p className="mt-0.5 text-[11px] text-[#8f9bbd]">
            {t('discover.gbIdLine', { id: SILVERIUM_BRANDING.gameBananaGameId })}
          </p>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-3 space-y-5">
          {/* Live GameBanana Categories */}
          <nav className="space-y-1">
            <button
              type="button"
              onClick={() => {
                setSelectedCategoryId(undefined);
                setPage(1);
              }}
              className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-medium transition-all ${
                selectedCategoryId === undefined
                  ? 'bg-[#e5c17b]/15 text-[#e5c17b] border border-[#e5c17b]/35'
                  : 'text-[#dfe6f6]/80 hover:bg-[#12172a] hover:text-[#dfe6f6] border border-transparent'
              }`}
            >
              <span>{t('discover.allMods')}</span>
              {total > 0 && selectedCategoryId === undefined && (
                <span className="rounded bg-[#090b14]/60 px-1.5 py-0.5 font-mono text-[10px] text-[#e5c17b]">
                  {total}
                </span>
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
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-medium transition-all ${
                    active
                      ? 'bg-[#e5c17b]/15 text-[#e5c17b] border border-[#e5c17b]/35'
                      : 'text-[#8f9bbd] hover:bg-[#12172a] hover:text-[#dfe6f6] border border-transparent'
                  }`}
                >
                  <span className="truncate">{cat.name}</span>
                  <span className="ml-2 shrink-0 rounded bg-[#090b14]/60 px-1.5 py-0.5 font-mono text-[10px] text-[#8f9bbd]">
                    {cat.itemCount}
                  </span>
                </button>
              );
            })}
          </nav>

          {/* Quick Silver Palace Character Search Chips */}
          <div className="border-t border-[#dfe6f6]/10 pt-4">
            <div className="mb-2.5 flex items-center justify-between px-1">
              <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#8f9bbd]">
                {t('discover.quickCharSearch')}
              </span>
              {activeSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setActiveSearch('');
                    setPage(1);
                  }}
                  className="text-[10px] text-[#e5c17b] hover:underline"
                >
                  {t('common.clear')}
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_CHARACTER_CHIPS.map((char) => {
                const cleanName = char.name.replace(/\s*\(.*?\)\s*/g, '').trim();
                const displayName = getLocalizedCharacterName(char, tOptional)
                  .primary.replace(/\s*\(.*?\)\s*/g, '')
                  .trim();
                const isSelected = activeSearch.toLowerCase() === cleanName.toLowerCase();
                const attrMeta = ATTRIBUTE_META[char.attribute];
                return (
                  <button
                    key={char.id}
                    type="button"
                    onClick={() => handleCharacterChipClick(char.name)}
                    title={cleanName}
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium border transition-all ${
                      isSelected
                        ? 'bg-[#e5c17b]/20 border-[#e5c17b]/55 text-[#e5c17b]'
                        : 'bg-[#12172a]/70 border-[#dfe6f6]/10 text-[#dfe6f6]/80 hover:border-[#e5c17b]/35 hover:text-[#dfe6f6]'
                    }`}
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: attrMeta?.color ?? char.accentColor }}
                    />
                    <span className="truncate max-w-[115px]">{displayName}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </aside>

      {/* Main Discover Content */}
      <div className="flex flex-1 min-w-0 flex-col overflow-hidden">
        {/* Header & Filter Bar */}
        <header className="shrink-0 border-b border-[#dfe6f6]/10 bg-[#0f1324]/85 backdrop-blur-md px-6 py-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#e5c17b]/12 border border-[#e5c17b]/30 text-[#e5c17b]">
                <Compass className="h-4 w-4" />
              </div>
              <div>
                <h1 className="font-display text-lg font-semibold tracking-wide text-[#dfe6f6]">
                  {t('discover.title')}
                </h1>
                <p className="text-xs text-[#8f9bbd]">{t('discover.subtitle')}</p>
              </div>
            </div>

            {/* Search Input + Gold Search Button */}
            <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8f9bbd]" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder={t('discover.searchPlaceholder')}
                  className="w-64 rounded-lg bg-[#090b14] border border-[#dfe6f6]/15 pl-8 pr-7 py-1.5 text-xs text-[#dfe6f6] placeholder:text-[#8f9bbd]/60 focus:border-[#e5c17b]/60 focus:outline-none"
                />
                {searchInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput('');
                      setActiveSearch('');
                      setPage(1);
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8f9bbd] hover:text-[#dfe6f6]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                className="rounded-lg bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-4 py-1.5 text-xs font-semibold text-[#090b14] shadow-[0_2px_12px_rgba(229,193,123,0.25)] hover:brightness-110 transition-all"
              >
                {t('discover.searchBtn')}
              </button>
              <button
                type="button"
                onClick={fetchFeed}
                title={t('discover.refreshTooltip')}
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#12172a] border border-[#dfe6f6]/12 text-[#8f9bbd] hover:text-[#e5c17b] hover:border-[#e5c17b]/35 transition-colors"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-[#e5c17b]' : ''}`} />
              </button>
            </form>
          </div>

          {/* Filter Pills, NSFW Segmented Control, Hide Installed, Sort */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Filter Pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: t('discover.pills.all') },
                  { id: 'top', label: t('discover.pills.top') },
                  { id: 'featured', label: t('discover.pills.featured') },
                  { id: 'newest', label: t('discover.pills.newest') },
                  { id: 'installed', label: t('discover.pills.installed') },
                ] as const
              ).map((pill) => {
                const active = activePill === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => {
                      setActivePill(pill.id);
                      setPage(1);
                    }}
                    className={`rounded-full px-3 py-1 text-[11px] font-semibold tracking-wider transition-all border ${
                      active
                        ? 'bg-[#e5c17b]/20 border-[#e5c17b]/55 text-[#e5c17b]'
                        : 'bg-[#12172a]/70 border-[#dfe6f6]/10 text-[#8f9bbd] hover:text-[#dfe6f6] hover:border-[#dfe6f6]/25'
                    }`}
                  >
                    {pill.label}
                  </button>
                );
              })}
            </div>

            {/* Right Controls */}
            <div className="flex flex-wrap items-center gap-3">
              {/* NSFW Filter Segmented Control */}
              <div className="flex items-center gap-1.5">
                <span className="inline-flex items-center gap-1 text-[11px] text-[#8f9bbd]">
                  <EyeOff className="h-3 w-3" />
                  {t('discover.nsfwLabel')}
                </span>
                <div className="inline-flex rounded-lg bg-[#090b14] border border-[#dfe6f6]/12 p-0.5">
                  {(
                    [
                      { id: 'blur', label: t('discover.nsfwBlur') },
                      { id: 'hide', label: t('discover.nsfwHide') },
                      { id: 'show', label: t('discover.nsfwOff') },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleNsfwChange(opt.id)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-all ${
                        nsfwMode === opt.id
                          ? 'bg-[#e5c17b]/20 text-[#e5c17b]'
                          : 'text-[#8f9bbd] hover:text-[#dfe6f6]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Hide Installed Toggle */}
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#8f9bbd] hover:text-[#dfe6f6]">
                <input
                  type="checkbox"
                  checked={hideInstalled}
                  onChange={(e) => setHideInstalled(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-[#dfe6f6]/25 bg-[#090b14] accent-[#e5c17b]"
                />
                <span>{t('discover.hideInstalled')}</span>
              </label>

              {/* Sort Dropdown */}
              <div className="flex items-center gap-1.5">
                <Filter className="h-3.5 w-3.5 text-[#8f9bbd]" />
                <select
                  value={sort}
                  onChange={(e) => {
                    setSort(e.target.value);
                    if (activePill === 'top' || activePill === 'newest') {
                      setActivePill('all');
                    }
                    setPage(1);
                  }}
                  className="rounded-lg bg-[#090b14] border border-[#dfe6f6]/15 px-2.5 py-1 text-xs text-[#dfe6f6] focus:border-[#e5c17b]/60 focus:outline-none"
                >
                  {sortOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </header>

        {/* Scrollable Grid */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {loading ? (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="overflow-hidden rounded-xl bg-[#12172a]/60 border border-[#dfe6f6]/10 animate-pulse"
                >
                  <div className="aspect-[16/10] bg-[#182038]" />
                  <div className="p-4 space-y-3">
                    <div className="h-3 w-24 rounded bg-[#1f2947]" />
                    <div className="h-4 w-3/4 rounded bg-[#1f2947]" />
                    <div className="h-8 w-full rounded-lg bg-[#1f2947]" />
                  </div>
                </div>
              ))}
            </div>
          ) : error ? (
            <div className="mx-auto my-16 flex max-w-md flex-col items-center rounded-2xl bg-[#12172a]/80 border border-[#e05263]/30 p-8 text-center">
              <Sparkles className="h-8 w-8 text-[#e05263] mb-3" />
              <h3 className="font-serif text-base font-semibold text-[#dfe6f6]">
                {t('discover.errorTitle')}
              </h3>
              <p className="mt-1.5 text-xs text-[#8f9bbd]">{error}</p>
              <button
                type="button"
                onClick={fetchFeed}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#e5c17b]/20 border border-[#e5c17b]/40 px-4 py-2 text-xs font-semibold text-[#e5c17b] hover:bg-[#e5c17b]/30 transition-colors"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {t('discover.retryBtn')}
              </button>
            </div>
          ) : displayedItems.length === 0 ? (
            <div className="mx-auto my-16 flex max-w-md flex-col items-center rounded-2xl bg-[#12172a]/70 border border-[#dfe6f6]/10 p-8 text-center">
              <Compass className="h-8 w-8 text-[#e5c17b]/60 mb-3" />
              <h3 className="font-serif text-base font-semibold text-[#dfe6f6]">
                {t('discover.emptyTitle')}
              </h3>
              <p className="mt-1.5 text-xs text-[#8f9bbd]">
                {activeSearch
                  ? t('discover.emptySearchDesc', { query: activeSearch })
                  : t('discover.emptyFilterDesc')}
              </p>
              <button
                type="button"
                onClick={handleResetFilters}
                className="mt-4 rounded-lg bg-[#1a223d] border border-[#dfe6f6]/15 px-4 py-2 text-xs font-medium text-[#dfe6f6] hover:border-[#e5c17b]/45 hover:text-[#e5c17b] transition-colors"
              >
                {t('discover.resetFiltersBtn')}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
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

          {/* Pagination Footer */}
          {!loading && !error && (items.length > 0 || page > 1) && (
            <div className="mt-8 flex items-center justify-between border-t border-[#dfe6f6]/10 pt-4">
              <span className="text-xs text-[#8f9bbd]">
                {t('discover.pagination.summary', { shown: displayedItems.length, page })}
                {total > 0
                  ? t('discover.pagination.totalSuffix', { total: total.toLocaleString() })
                  : ''}
              </span>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#12172a] border border-[#dfe6f6]/12 px-3 py-1.5 text-xs font-medium text-[#dfe6f6] hover:border-[#e5c17b]/40 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  {t('discover.pagination.prev')}
                </button>
                <span className="rounded-lg bg-[#0f1324] border border-[#e5c17b]/25 px-3 py-1.5 font-mono text-xs text-[#e5c17b]">
                  {page}
                </span>
                <button
                  type="button"
                  disabled={isComplete || loading}
                  onClick={() => setPage((p) => p + 1)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#12172a] border border-[#dfe6f6]/12 px-3 py-1.5 text-xs font-medium text-[#dfe6f6] hover:border-[#e5c17b]/40 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  {t('discover.pagination.next')}
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Mod Detail Modal */}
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
