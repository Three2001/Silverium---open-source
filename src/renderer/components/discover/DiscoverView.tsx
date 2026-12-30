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
import type { CharacterDef, GbCategory, GbModSummary } from '../../../shared/types';
import { ATTRIBUTE_META } from '../../../shared/roster';
import { SILVERIUM_BRANDING } from '../../../shared/branding';
import type { TranslationKeys } from '../../../shared/i18n';
import { useApp } from '../../state/AppContext';
import { DiscoverCard } from './DiscoverCard';

type FeedFilterPill = 'all' | 'top' | 'newest' | 'featured' | 'installed';

const SORT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'Generic_Default', label: 'Featured / Default' },
  { value: 'Generic_Newest', label: 'Newest First' },
  { value: 'Generic_MostLiked', label: 'Most Liked' },
  { value: 'Generic_MostDownloaded', label: 'Most Downloaded' },
  { value: 'Generic_MostViewed', label: 'Most Viewed' },
];

function normKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\s*\(.*?\)\s*/g, ' ')
    .replace(/[^a-z0-9]+/g, '');
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = i - 1;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = dp[j];
      dp[j] = Math.min(
        dp[j] + 1,
        dp[j - 1] + 1,
        prev + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
      prev = temp;
    }
  }
  return dp[b.length];
}

function matchCharacterToGbCategory(
  char: CharacterDef,
  subCats: GbCategory[]
): GbCategory | undefined {
  if (subCats.length === 0) return undefined;
  const terms = Array.from(
    new Set([
      normKey(char.name),
      normKey(char.id),
      ...char.aliases.map((a) => normKey(a)),
    ].filter((t) => t.length >= 2))
  );

  for (const term of terms) {
    const exact = subCats.find((sub) => normKey(sub.name) === term);
    if (exact) return exact;
  }
  for (const term of terms) {
    const partial = subCats.find((sub) => {
      const sn = normKey(sub.name);
      return sn.length >= 3 && (sn.includes(term) || term.includes(sn));
    });
    if (partial) return partial;
  }
  return undefined;
}

export function DiscoverView() {
  const {
    t,
    localizeChar,
    config,
    updateConfig,
    characters,
    mods,
    downloads,
    openModDetailModal,
    notify,
  } = useApp();

  const [categories, setCategories] = useState<GbCategory[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | undefined>(undefined);
  const [selectedCharacterId, setSelectedCharacterId] = useState<string | undefined>(undefined);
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

  const searchInputRef = useRef<HTMLInputElement>(null);
  const filterPopoverRef = useRef<HTMLDivElement>(null);

  const nsfwMode = config?.nsfwMode ?? 'blur';
  const installedByGbId = useMemo(() => {
    const map = new Map<number, (typeof mods)[number]>();
    for (const m of mods) {
      if (typeof m.gbModId === 'number' && m.gbModId > 0) {
        map.set(m.gbModId, m);
      }
    }
    return map;
  }, [mods]);

  const playableCast = useMemo(
    () => characters.filter((c) => c.category === 'characters' && c.id !== 'unassigned'),
    [characters]
  );

  const skinsRootCategory = useMemo(
    () =>
      categories.find((c) => /^skins$/i.test(c.name) || (c.children?.length ?? 0) > 0),
    [categories]
  );

  const skinsSubCategories = useMemo(
    () => skinsRootCategory?.children || [],
    [skinsRootCategory]
  );

  const charToGbCategory = useMemo(() => {
    const map: Record<string, GbCategory> = {};
    for (const char of playableCast) {
      const match = matchCharacterToGbCategory(char, skinsSubCategories);
      if (match) map[char.id] = match;
    }
    return map;
  }, [playableCast, skinsSubCategories]);

  const selectedCharacter = useMemo(
    () => (selectedCharacterId ? playableCast.find((c) => c.id === selectedCharacterId) : undefined),
    [selectedCharacterId, playableCast]
  );

  const selectedCharGbCat = selectedCharacterId ? charToGbCategory[selectedCharacterId] : undefined;

  // Use the real GameBanana Mods -> Skins -> <Character> subcategory ID when linked
  const effectiveCategoryId = selectedCharGbCat?.id ?? selectedCategoryId;

  // Only fall back to text search for a character if GameBanana has no subcategory for it
  const effectiveSearch = useMemo(() => {
    if (activeSearch) return activeSearch;
    if (selectedCharacter && !selectedCharGbCat) {
      return selectedCharacter.name.replace(/\s*\(.*?\)\s*/g, '').trim();
    }
    return '';
  }, [activeSearch, selectedCharacter, selectedCharGbCat]);

  // Suggest a linked GameBanana character category when user types an alias, localized name, or typo
  const suggestedCharacterMatch = useMemo(() => {
    const raw = activeSearch.trim();
    if (!raw || raw.length < 2) return null;
    const normQ = normKey(raw);
    const lowerQ = raw.toLowerCase();

    let best: { char: CharacterDef; gbCat: GbCategory; score: number } | null = null;
    for (const char of playableCast) {
      const gbCat = charToGbCategory[char.id];
      if (!gbCat) continue;
      if (char.id === selectedCharacterId) continue;

      const loc = localizeChar(char);
      const exactLocalized = loc.name.toLowerCase().includes(lowerQ);
      const candidates = [
        normKey(char.name),
        normKey(gbCat.name),
        ...char.aliases.map((a) => normKey(a)),
      ].filter((t) => t.length >= 2);

      let score = Infinity;
      if (exactLocalized) {
        score = 0;
      } else {
        for (const c of candidates) {
          if (c === normQ) {
            score = 0;
            break;
          }
          if (normQ.length >= 3 && (c.includes(normQ) || normQ.includes(c))) {
            score = Math.min(score, 1);
            continue;
          }
          if (normQ.length >= 4 && Math.abs(c.length - normQ.length) <= 2) {
            const dist = levenshtein(normQ, c);
            if (dist <= 2) {
              score = Math.min(score, dist + 0.5);
            }
          }
        }
      }

      if (score < 3 && (!best || score < best.score)) {
        best = { char, gbCat, score };
      }
    }
    return best;
  }, [activeSearch, playableCast, charToGbCategory, selectedCharacterId, localizeChar]);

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
    if (activePill === 'installed') {
      setLoading(false);
      setError(null);
      return;
    }
    if (!window.silverium?.gbGetFeed) return;
    setLoading(true);
    setError(null);
    try {
      const res = await window.silverium.gbGetFeed({
        page,
        perPage: 18,
        sort: effectiveSort,
        categoryId: effectiveCategoryId,
        search: effectiveSearch || undefined,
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
  }, [activePill, page, effectiveSort, effectiveCategoryId, effectiveSearch]);

  useEffect(() => {
    void fetchFeed();
  }, [fetchFeed]);

  // Synthesize Installed view directly from ALL local installed mods (no pagination misses)
  const installedSummaries = useMemo<Array<{ summary: GbModSummary; localId: string; hasUpdate: boolean }>>(() => {
    if (activePill !== 'installed') return [];
    const needle = activeSearch.trim().toLowerCase();
    return mods
      .filter((m) => {
        if (selectedCharacterId && m.characterId !== selectedCharacterId) return false;
        if (!selectedCharacterId && selectedCategoryId !== undefined) {
          const catName = categories.find((c) => c.id === selectedCategoryId)?.name || '';
          if (/skins/i.test(catName) && m.category !== 'characters') return false;
          if (/gameplay|other|misc/i.test(catName) && m.category === 'characters') return false;
        }
        if (needle) {
          const char = characters.find((c) => c.id === m.characterId);
          const hay = `${m.name} ${m.author || ''} ${m.folderName} ${char?.name || ''}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      })
      .map((m) => {
        const char = characters.find((c) => c.id === m.characterId);
        const dateSec = Math.floor(new Date(m.installedAt).getTime() / 1000) || 0;
        const summary: GbModSummary = {
          id: m.gbModId || 0,
          name: m.name,
          profileUrl:
            m.gbProfileUrl ||
            (m.gbModId ? `https://gamebanana.com/mods/${m.gbModId}` : ''),
          thumbnailUrl: m.thumbnailUrl,
          images: m.thumbnailUrl ? [m.thumbnailUrl] : [],
          authorName: m.author || 'Local Mod',
          categoryName: m.format.toUpperCase(),
          subCategoryName: char ? localizeChar(char).name : undefined,
          likeCount: 0,
          viewCount: 0,
          postCount: 0,
          dateAdded: dateSec,
          dateModified: dateSec,
          isNsfw: false,
          wasFeatured: false,
          hasFiles: true,
          version: m.version,
        };
        return { summary, localId: m.id, hasUpdate: Boolean(m.updateAvailable) };
      });
  }, [
    activePill,
    mods,
    selectedCharacterId,
    selectedCategoryId,
    categories,
    activeSearch,
    characters,
    localizeChar,
  ]);

  const displayedItems = useMemo(() => {
    return items.filter((item) => {
      if (nsfwMode === 'hide' && item.isNsfw) return false;
      const isInst = installedByGbId.has(item.id);
      if (hideInstalled && isInst) return false;
      if (activePill === 'featured' && !item.wasFeatured) return false;
      return true;
    });
  }, [items, nsfwMode, hideInstalled, installedByGbId, activePill]);

  const handleCharacterClick = (char: CharacterDef) => {
    if (selectedCharacterId === char.id) {
      setSelectedCharacterId(undefined);
    } else {
      setSelectedCharacterId(char.id);
      setSelectedCategoryId(skinsRootCategory?.id);
      setSearchInput('');
      setActiveSearch('');
    }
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
    setSelectedCharacterId(undefined);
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

  const headerTitle = useMemo(() => {
    if (activePill === 'installed') {
      return selectedCharacter
        ? `${t('discInstalled')} / ${localizeChar(selectedCharacter).name}`
        : t('discInstalled');
    }
    if (selectedCharacter) {
      const loc = localizeChar(selectedCharacter);
      const base = skinsRootCategory?.name || 'Skins';
      return activeSearch ? `${base} / ${loc.name} • "${activeSearch}"` : `${base} / ${loc.name}`;
    }
    if (activeSearch) {
      const catName =
        selectedCategoryId !== undefined
          ? categories.find((c) => c.id === selectedCategoryId)?.name
          : undefined;
      return catName ? `${catName} • "${activeSearch}"` : `"${activeSearch}"`;
    }
    if (selectedCategoryId !== undefined) {
      return categories.find((c) => c.id === selectedCategoryId)?.name || t('categories');
    }
    return t('communityReleases');
  }, [
    activePill,
    selectedCharacter,
    localizeChar,
    skinsRootCategory,
    activeSearch,
    selectedCategoryId,
    categories,
    t,
  ]);

  const resultCountLabel =
    activePill === 'installed'
      ? `${installedSummaries.length}`
      : loading
        ? '…'
        : `${displayedItems.length}${total > 0 ? ` / ${total.toLocaleString()}` : ''}`;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Bar 2: Single Unified Discover Header */}
      <div className="relative z-30 flex h-[48px] shrink-0 items-center justify-between gap-3 border-b border-[rgba(215,224,242,0.08)] bg-[var(--bg-surface)]/88 px-4 backdrop-blur-md">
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
                    ? 'border-[rgba(var(--accent-rgb),0.45)] bg-[rgba(var(--accent-rgb),0.15)] text-[var(--accent-bright)]'
                    : 'border-transparent text-[#9BA3B5] hover:bg-white/[0.03] hover:text-[#ECEFF6]'
                }`}
              >
                {t(pill.key)}
                {pill.id === 'installed' && mods.length > 0 && (
                  <span className="ml-1.5 font-mono text-[10px] opacity-75">{mods.length}</span>
                )}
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
              className="h-8 w-full rounded-lg border border-[rgba(215,224,242,0.09)] bg-[var(--bg-rail)]/90 pl-8 pr-7 text-xs text-[#ECEFF6] outline-none placeholder:text-[#5E6576] focus:border-[rgba(var(--accent-rgb),0.55)]"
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
                  ? 'border-[rgba(var(--accent-rgb),0.65)] bg-[rgba(var(--accent-rgb),0.2)] text-[var(--accent-bright)]'
                  : 'border-[rgba(215,224,242,0.28)] bg-[#191D29] text-[#ECEFF6] hover:border-[rgba(var(--accent-rgb),0.6)] hover:bg-[#222738]'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
              <span>{t('options')}</span>
              {activeFilterBadges > 0 && (
                <span className="rounded-full bg-[var(--brass-accent)] px-1.5 font-mono text-[10px] font-bold text-[#0D0E12]">
                  {activeFilterBadges}
                </span>
              )}
            </button>

            {filterOpen && (
              <div className="absolute right-0 top-full z-50 mt-2 w-72 space-y-3.5 rounded-[12px] border border-[rgba(var(--accent-rgb),0.48)] bg-[#131620] p-4 shadow-[0_24px_60px_rgba(0,0,0,0.95)]">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#DCE3F2]">
                    {t('feedPrefs')}
                  </span>
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="text-[11px] font-medium text-[var(--brass-accent)] hover:underline"
                  >
                    {t('resetAll')}
                  </button>
                </div>

                <label className="block">
                  <span className="text-[11px] font-medium text-[#DCE3F2]">{t('sortOrder')}</span>
                  <select
                    value={sort}
                    onChange={(e) => {
                      setSort(e.target.value);
                      if (activePill === 'top' || activePill === 'newest') {
                        setActivePill('all');
                      }
                      setPage(1);
                    }}
                    className="mt-1.5 w-full rounded-lg border border-[rgba(215,224,242,0.22)] bg-[#1B2030] px-2.5 py-1.5 text-xs text-[#ECEFF6] outline-none focus:border-[rgba(var(--accent-rgb),0.6)]"
                  >
                    {SORT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value} className="bg-[#131620] text-[#ECEFF6]">
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <div>
                  <span className="text-[11px] font-medium text-[#DCE3F2]">{t('nsfwLabel')}</span>
                  <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-lg border border-[rgba(215,224,242,0.18)] bg-[#1B2030] p-1">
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
                        className={`rounded-md border py-1 text-[11px] font-medium transition ${
                          nsfwMode === opt.id
                            ? 'border-[rgba(var(--accent-rgb),0.6)] bg-[rgba(var(--accent-rgb),0.22)] text-[var(--accent-bright)]'
                            : 'border-transparent text-[#C7D0E2] hover:border-white/15 hover:bg-white/[0.06] hover:text-[#ECEFF6]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex cursor-pointer items-center justify-between pt-2.5 border-t border-[rgba(215,224,242,0.12)] text-xs text-[#ECEFF6]">
                  <span>{t('hideInstalledLabel')}</span>
                  <input
                    type="checkbox"
                    checked={hideInstalled}
                    onChange={(e) => setHideInstalled(e.target.checked)}
                    className="accent-[var(--brass-accent)]"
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
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-[var(--brass-accent)]' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() =>
              window.silverium.openExternal(
                selectedCharGbCat?.url ||
                  `https://gamebanana.com/games/${SILVERIUM_BRANDING.gameBananaGameId}`
              )
            }
            className="btn-obsidian hidden md:inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium"
          >
            <span>GameBanana</span>
            <ExternalLink className="h-3 w-3 text-[var(--brass-accent)]" />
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
                setSelectedCharacterId(undefined);
                setPage(1);
              }}
              className={`flex w-full items-center justify-between rounded-[10px] border px-3 py-2 text-left text-xs font-medium transition ${
                selectedCategoryId === undefined && !selectedCharacterId
                  ? 'border-[rgba(var(--accent-rgb),0.42)] bg-[var(--bg-surface)]/88 text-[#ECEFF6]'
                  : 'border-transparent text-[#9BA3B5] hover:bg-white/[0.03] hover:text-[#ECEFF6]'
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <Layers className="h-3.5 w-3.5 shrink-0 text-[var(--brass-accent)]" />
                <span className="truncate">{t('allSubmissions')}</span>
              </span>
              {total > 0 && selectedCategoryId === undefined && !selectedCharacterId && (
                <span className="font-mono text-[10px] text-[var(--brass-accent)]">{total}</span>
              )}
            </button>

            {categories.map((cat) => {
              const active = selectedCategoryId === cat.id && !selectedCharacterId;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setSelectedCategoryId(cat.id);
                    setSelectedCharacterId(undefined);
                    setPage(1);
                  }}
                  className={`flex w-full items-center justify-between rounded-[10px] border px-3 py-1.5 text-left text-xs transition ${
                    active
                      ? 'border-[rgba(var(--accent-rgb),0.42)] bg-[var(--bg-surface)]/88 font-medium text-[#ECEFF6]'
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
            {(selectedCharacterId || activeSearch) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedCharacterId(undefined);
                  setSearchInput('');
                  setActiveSearch('');
                  setPage(1);
                }}
                className="text-[10px] text-[var(--brass-accent)] hover:underline"
              >
                {t('clear')}
              </button>
            )}
          </div>

          <div className="flex-1 space-y-0.5 overflow-y-auto px-2.5 pb-3">
            {playableCast.map((char) => {
              const loc = localizeChar(char);
              const selected = selectedCharacterId === char.id;
              const meta = ATTRIBUTE_META[char.attribute] ?? ATTRIBUTE_META.Neutral;
              const gbCat = charToGbCategory[char.id];

              return (
                <button
                  key={char.id}
                  type="button"
                  onClick={() => handleCharacterClick(char)}
                  className={`flex w-full items-center justify-between gap-2 rounded-[10px] border px-2.5 py-1.5 text-left transition ${
                    selected
                      ? 'border-[rgba(var(--accent-rgb),0.42)] bg-[var(--bg-surface)]/88 text-[#ECEFF6]'
                      : 'border-transparent text-[#9BA3B5] hover:bg-white/[0.03] hover:text-[#ECEFF6]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="relative shrink-0">
                      <div
                        className="flex h-7 w-7 items-center justify-center overflow-hidden rounded-full border border-[rgba(215,224,242,0.12)] bg-[var(--bg-surface)]/88 font-display text-[10px] font-semibold"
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
                  </div>
                  {gbCat !== undefined && (
                    <span
                      className={`shrink-0 font-mono text-[10px] ${
                        gbCat.itemCount > 0 ? 'text-[var(--brass-accent)]/85' : 'text-[#5E6576]/60'
                      }`}
                    >
                      {gbCat.itemCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </aside>

        {/* Scrollable Discover Gallery */}
        <div className="flex-1 overflow-y-auto p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-sm font-semibold tracking-wide text-[#ECEFF6]">
                {headerTitle}
              </h2>
              {(selectedCharacterId || activeSearch) && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCharacterId(undefined);
                    setSearchInput('');
                    setActiveSearch('');
                    setPage(1);
                  }}
                  className="rounded-md border border-[rgba(215,224,242,0.1)] bg-[var(--bg-surface)]/88 px-2 py-0.5 text-[10px] text-[#9BA3B5] hover:text-[#ECEFF6]"
                >
                  {t('clear')} ×
                </button>
              )}
              {suggestedCharacterMatch && activePill !== 'installed' && (
                <button
                  type="button"
                  onClick={() => handleCharacterClick(suggestedCharacterMatch.char)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[rgba(var(--accent-rgb),0.45)] bg-[rgba(var(--accent-rgb),0.14)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent-bright)] hover:bg-[rgba(var(--accent-rgb),0.24)]"
                >
                  <Sparkles className="h-3 w-3 text-[var(--brass-accent)]" />
                  <span>
                    Browse {skinsRootCategory?.name || 'Skins'} /{' '}
                    {localizeChar(suggestedCharacterMatch.char).name} (
                    {suggestedCharacterMatch.gbCat.itemCount})
                  </span>
                </button>
              )}
            </div>

            <span className="font-mono text-xs text-[#5E6576]">{resultCountLabel}</span>
          </div>

          {activePill === 'installed' ? (
            installedSummaries.length === 0 ? (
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
                {installedSummaries.map(({ summary, localId, hasUpdate }) => (
                  <DiscoverCard
                    key={localId}
                    item={summary}
                    nsfwMode={nsfwMode}
                    isInstalled
                    hasUpdate={hasUpdate}
                    download={summary.id > 0 ? downloads[summary.id] : undefined}
                    onSelect={() =>
                      openModDetailModal({
                        installedModId: localId,
                        modId: summary.id > 0 ? summary.id : undefined,
                        initialSummary: summary.id > 0 ? summary : undefined,
                      })
                    }
                  />
                ))}
              </div>
            )
          ) : loading ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="overflow-hidden rounded-[12px] border border-[rgba(215,224,242,0.07)] bg-[var(--bg-surface)]/88 animate-pulse"
                >
                  <div className="aspect-[16/9] bg-[var(--bg-elevated)]/90" />
                  <div className="space-y-2.5 p-3.5">
                    <div className="h-3.5 w-3/4 rounded bg-[var(--bg-elevated)]/90" />
                    <div className="h-3 w-1/2 rounded bg-[var(--bg-elevated)]/90" />
                    <div className="h-7 w-full rounded-lg bg-[var(--bg-elevated)]/90" />
                  </div>
                </div>
              ))}
            </div>
          ) : error ? (
            <div className="mx-auto my-14 flex max-w-md flex-col items-center rounded-[14px] border border-[#E26D6D]/35 bg-[var(--bg-surface)]/88 p-8 text-center">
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
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {suggestedCharacterMatch && (
                  <button
                    type="button"
                    onClick={() => handleCharacterClick(suggestedCharacterMatch.char)}
                    className="btn-gold rounded-lg px-4 py-2 text-xs font-medium"
                  >
                    Browse {localizeChar(suggestedCharacterMatch.char).name} (
                    {suggestedCharacterMatch.gbCat.itemCount})
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="btn-obsidian rounded-lg px-4 py-2 text-xs font-medium"
                >
                  {t('resetFilters')}
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {displayedItems.map((item) => {
                const inst = installedByGbId.get(item.id);
                return (
                  <DiscoverCard
                    key={item.id}
                    item={item}
                    nsfwMode={nsfwMode}
                    isInstalled={Boolean(inst)}
                    hasUpdate={Boolean(inst?.updateAvailable)}
                    download={downloads[item.id]}
                    onSelect={(mod) =>
                      openModDetailModal({
                        modId: mod.id,
                        installedModId: inst?.id,
                        initialSummary: mod,
                      })
                    }
                  />
                );
              })}
            </div>
          )}

          {activePill !== 'installed' && !loading && !error && (items.length > 0 || page > 1) && (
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
                <span className="rounded-lg border border-[rgba(var(--accent-rgb),0.35)] bg-[var(--bg-surface)]/88 px-3 py-1.5 font-mono text-xs font-semibold text-[var(--brass-accent)]">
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
    </div>
  );
}
