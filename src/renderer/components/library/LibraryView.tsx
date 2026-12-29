import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowUpCircle,
  CheckCircle2,
  ChevronDown,
  Compass,
  FolderOpen,
  FolderPlus,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Upload,
  Wand2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import type { ModCategoryTab, ModFixReport, ModItem, ReactorAttribute } from '../../../shared/types';
import { ATTRIBUTE_META } from '../../../shared/roster';
import type { TranslationKeys } from '../../../shared/i18n';
import { useApp } from '../../state/AppContext';
import { CharacterSidebar } from './CharacterSidebar';
import { ModCard } from './ModCard';
import { ModIniDrawer } from './ModIniDrawer';
import { PresetsModal } from './PresetsModal';
import { ClashModal } from './ClashModal';
const ModViewerModal = React.lazy(() =>
  import('../viewer/ModViewerModal').then((m) => ({ default: m.ModViewerModal }))
);

const SUB_TABS: Array<{ id: ModCategoryTab; labelKey: TranslationKeys }> = [
  { id: 'characters', labelKey: 'catCharacters' },
  { id: 'npcs', labelKey: 'catNpcs' },
  { id: 'weapons', labelKey: 'catWeapons' },
  { id: 'system', labelKey: 'catSystem' },
];

export function LibraryView() {
  const {
    t,
    localizeChar,
    characters,
    mods,
    clashes,
    config,
    gameStatus,
    setActiveTab,
    wardrobeFilterCharId,
    setWardrobeFilterCharId,
    viewerMod,
    setViewerMod,
    checkingModUpdates,
    updatingAllMods,
    handleCheckModUpdates,
    handleUpdateAllMods,
    handleSetModdingMode,
    handleDeployPakRuntime,
    refreshLibrary,
    notify,
  } = useApp();

  const [category, setCategory] = useState<ModCategoryTab>('characters');
  const [selectedCharacterId, setSelectedCharacterId] = useState<string>('all');

  useEffect(() => {
    if (wardrobeFilterCharId) {
      setCategory('characters');
      setSelectedCharacterId(wardrobeFilterCharId);
      setUpdatesOnly(false);
      setWardrobeFilterCharId(null);
    }
  }, [wardrobeFilterCharId, setWardrobeFilterCharId]);
  const [searchQuery, setSearchQuery] = useState('');
  const [attributeFilter, setAttributeFilter] = useState<ReactorAttribute | 'All'>('All');
  const [factionFilter, setFactionFilter] = useState<string>('All');
  const [rarityFilter, setRarityFilter] = useState<'All' | 5 | 4>('All');
  const [activeOnly, setActiveOnly] = useState(false);
  const [clashesOnly, setClashesOnly] = useState(false);
  const [updatesOnly, setUpdatesOnly] = useState(false);
  const [pakCalloutDismissed, setPakCalloutDismissed] = useState(false);

  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [inspectedModId, setInspectedModId] = useState<string | null>(null);
  const [clashMod, setClashMod] = useState<ModItem | null>(null);
  const [fixReport, setFixReport] = useState<ModFixReport | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState<Record<string, boolean>>({});
  const [dragActive, setDragActive] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const filterPopoverRef = useRef<HTMLDivElement>(null);
  const toolsPopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (filterPopoverRef.current && !filterPopoverRef.current.contains(e.target as Node)) {
        setFilterMenuOpen(false);
      }
      if (toolsPopoverRef.current && !toolsPopoverRef.current.contains(e.target as Node)) {
        setToolsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const characterMap = useMemo(() => {
    const map: Record<string, (typeof characters)[number]> = {};
    for (const c of characters) map[c.id] = c;
    return map;
  }, [characters]);

  const factionOptions = useMemo(() => {
    const set = new Set<string>();
    for (const c of characters) {
      if (c.category === 'characters' && c.faction) {
        set.add(c.faction);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [characters]);

  const clashesByModId = useMemo(() => {
    const map: Record<string, typeof clashes> = {};
    for (const clash of clashes) {
      for (const id of clash.modIds) {
        if (!map[id]) map[id] = [];
        map[id].push(clash);
      }
    }
    return map;
  }, [clashes]);

  const inspectedMod = useMemo(
    () => (inspectedModId ? mods.find((m) => m.id === inspectedModId) ?? null : null),
    [mods, inspectedModId]
  );

  const updatesAvailableCount = useMemo(
    () => mods.filter((m) => Boolean(m.updateAvailable)).length,
    [mods]
  );

  const activeFilterCount =
    (attributeFilter !== 'All' ? 1 : 0) +
    (factionFilter !== 'All' ? 1 : 0) +
    (rarityFilter !== 'All' ? 1 : 0) +
    (activeOnly ? 1 : 0) +
    (clashesOnly ? 1 : 0) +
    (updatesOnly ? 1 : 0);

  const filteredMods = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mods
      .filter((m) => {
        if (updatesOnly) {
          return Boolean(m.updateAvailable);
        }
        if (selectedCharacterId === 'unassigned') {
          return m.characterId === 'unassigned' || !m.characterId;
        }
        if (selectedCharacterId !== 'all') {
          return m.characterId === selectedCharacterId;
        }
        return m.category === category;
      })
      .filter((m) => {
        if (activeOnly && !m.enabled) return false;
        if (clashesOnly && !(clashesByModId[m.id]?.length > 0)) return false;
        if (updatesOnly && !m.updateAvailable) return false;
        const char = characterMap[m.characterId];
        if (attributeFilter !== 'All' && (!char || char.attribute !== attributeFilter)) return false;
        if (factionFilter !== 'All' && (!char || char.faction !== factionFilter)) return false;
        if (rarityFilter !== 'All' && (!char || char.rarity !== rarityFilter)) return false;
        if (!q) return true;
        const locChar = localizeChar(char);
        return (
          m.name.toLowerCase().includes(q) ||
          m.folderName.toLowerCase().includes(q) ||
          (m.author ?? '').toLowerCase().includes(q) ||
          (char?.name ?? '').toLowerCase().includes(q) ||
          locChar.name.toLowerCase().includes(q) ||
          m.tags.some((tag) => tag.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
        if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [
    mods,
    category,
    selectedCharacterId,
    activeOnly,
    clashesOnly,
    updatesOnly,
    clashesByModId,
    characterMap,
    attributeFilter,
    factionFilter,
    rarityFilter,
    searchQuery,
    localizeChar,
  ]);

  const handleCategoryChange = (next: ModCategoryTab) => {
    setCategory(next);
    setSelectedCharacterId('all');
    setUpdatesOnly(false);
  };

  const handleScanDisk = useCallback(async () => {
    setToolsMenuOpen(false);
    setBusyAction('scan');
    try {
      await window.silverium.scanDisk();
      await refreshLibrary();
      notify(t('scanFolders'), 'success');
    } catch (err) {
      notify(`Scan failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setBusyAction(null);
    }
  }, [notify, refreshLibrary, t]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === 'F5') {
        e.preventDefault();
        void handleScanDisk();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleScanDisk]);

  const handleGenerateFolders = async () => {
    setToolsMenuOpen(false);
    setBusyAction('folders');
    try {
      const res = await window.silverium.generateCharacterFolders();
      notify(`${t('createCharFolders')} (${res.created})`, 'success');
    } catch (err) {
      notify(`Folder creation failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAutoSort = async () => {
    setToolsMenuOpen(false);
    setBusyAction('autosort');
    try {
      const res = await window.silverium.autoSortUnassigned();
      await refreshLibrary();
      notify(`${t('autoSort')} (${res.moved})`, res.moved > 0 ? 'success' : 'info');
    } catch (err) {
      notify(`Auto-sort failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAutoFix = async (modId?: string) => {
    setToolsMenuOpen(false);
    setBusyAction('autofix');
    try {
      const report = await window.silverium.autoFixMod(modId);
      await refreshLibrary();
      setFixReport(report);
      notify(
        report.summary || `${report.checkedCount} / ${report.fixedCount}`,
        report.ok ? 'success' : 'warning'
      );
    } catch (err) {
      notify(`Repair failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const installPaths = async (paths: string[]) => {
    if (paths.length === 0) return;
    setBusyAction('install');
    const targetChar =
      selectedCharacterId !== 'all' && selectedCharacterId !== 'unassigned'
        ? selectedCharacterId
        : undefined;
    let count = 0;
    let importedPresetName: string | null = null;
    try {
      for (const filePath of paths) {
        const installed = await window.silverium.installModArchive(filePath, targetChar);
        if (installed?.tags?.includes('ReShade Preset')) {
          importedPresetName = installed.name;
        }
        count += 1;
      }
      await refreshLibrary();
      if (importedPresetName) {
        notify(`${importedPresetName}`, 'success');
      } else {
        notify(`+${count}`, 'success');
      }
    } catch (err) {
      notify(`Install failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleInstallPicker = async () => {
    try {
      const paths = await window.silverium.selectArchive();
      if (paths && paths.length > 0) {
        await installPaths(paths);
      }
    } catch (err) {
      notify(
        `Could not open file picker: ${err instanceof Error ? err.message : String(err)}`,
        'error'
      );
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const files = Array.from(e.dataTransfer.files || []);
    const paths = files
      .map((f) => (f as File & { path?: string }).path)
      .filter((p): p is string => Boolean(p));
    if (paths.length > 0) {
      await installPaths(paths);
    }
  };

  const clearFilters = () => {
    setAttributeFilter('All');
    setFactionFilter('All');
    setRarityFilter('All');
    setActiveOnly(false);
    setClashesOnly(false);
    setUpdatesOnly(false);
  };

  const activeChar =
    selectedCharacterId !== 'all' && selectedCharacterId !== 'unassigned'
      ? characterMap[selectedCharacterId]
      : undefined;

  return (
    <div
      className="relative flex h-full flex-col overflow-hidden"
      onDragEnter={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragActive) setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragActive(false);
      }}
      onDrop={handleDrop}
    >
      {/* Bar 2: Single Unified Category + Search + Filter + Tools Header */}
      <div className="relative z-30 flex h-[48px] shrink-0 items-center justify-between gap-3 border-b border-[rgba(215,224,242,0.08)] bg-[var(--bg-surface)]/88 px-4 backdrop-blur-md">
        {/* Category Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto">
          {SUB_TABS.map((tab) => {
            const isAct = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleCategoryChange(tab.id)}
                className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  isAct
                    ? 'border-[rgba(var(--accent-rgb),0.45)] bg-[rgba(var(--accent-rgb),0.15)] text-[var(--accent-bright)]'
                    : 'border-transparent text-[#9BA3B5] hover:bg-white/[0.03] hover:text-[#ECEFF6]'
                }`}
              >
                {t(tab.labelKey)}
              </button>
            );
          })}
        </div>

        {/* Right Controls: Search + Filter Popover + Updates + Tools Menu + Add Mod */}
        <div className="flex items-center gap-2 shrink-0">
          {updatesAvailableCount > 0 && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setUpdatesOnly((v) => !v)}
                className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition ${
                  updatesOnly
                    ? 'border-[var(--brass-accent)] bg-[rgba(var(--accent-rgb),0.22)] text-[var(--accent-bright)]'
                    : 'border-[rgba(var(--accent-rgb),0.45)] bg-[rgba(var(--accent-rgb),0.12)] text-[var(--accent-bright)] hover:bg-[rgba(var(--accent-rgb),0.2)]'
                }`}
              >
                <ArrowUpCircle className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
                <span className="hidden lg:inline">{t('updateAvailable')}</span>
                <span className="font-mono text-[10px]">({updatesAvailableCount})</span>
              </button>
              <button
                type="button"
                disabled={updatingAllMods}
                onClick={() => void handleUpdateAllMods()}
                className="btn-gold inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold disabled:opacity-60"
              >
                {updatingAllMods ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ArrowUpCircle className="h-3.5 w-3.5" />
                )}
                <span>{updatingAllMods ? t('updatingAllMods') : t('updateAllMods')}</span>
              </button>
            </div>
          )}
          <div className="relative w-44 lg:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#5E6576]" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('searchModsPlaceholder')}
              className="h-8 w-full rounded-lg border border-[rgba(215,224,242,0.09)] bg-[var(--bg-rail)]/90 pl-8 pr-7 text-xs text-[#ECEFF6] outline-none placeholder:text-[#5E6576] focus:border-[rgba(var(--accent-rgb),0.55)]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#5E6576] hover:text-[#ECEFF6]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Filter Popover */}
          <div className="relative" ref={filterPopoverRef}>
            <button
              type="button"
              onClick={() => setFilterMenuOpen((v) => !v)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
                activeFilterCount > 0
                  ? 'border-[rgba(var(--accent-rgb),0.5)] bg-[rgba(var(--accent-rgb),0.15)] text-[var(--accent-bright)]'
                  : 'border-[rgba(215,224,242,0.09)] bg-[var(--bg-surface)]/88 text-[#9BA3B5] hover:border-[rgba(215,224,242,0.2)] hover:text-[#ECEFF6]'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
              <span>{t('filter')}</span>
              {activeFilterCount > 0 && (
                <span className="rounded-full bg-[var(--brass-accent)] px-1.5 font-mono text-[10px] font-bold text-[#0D0E12]">
                  {activeFilterCount}
                </span>
              )}
            </button>

            {filterMenuOpen && (
              <div className="absolute right-0 top-full z-50 mt-2 w-72 space-y-3 rounded-[12px] border border-[rgba(var(--accent-rgb),0.32)] bg-[var(--bg-surface)]/98 p-3.5 shadow-2xl backdrop-blur-xl">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9BA3B5]">
                    {t('vaultFilters')}
                  </span>
                  {activeFilterCount > 0 && (
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="text-[11px] text-[var(--brass-accent)] hover:underline"
                    >
                      {t('resetAll')}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveOnly((v) => !v)}
                    className={`flex items-center justify-center gap-1.5 rounded-lg border py-1.5 text-xs font-medium transition ${
                      activeOnly
                        ? 'border-[#5CC48A]/45 bg-[#5CC48A]/15 text-[#5CC48A]'
                        : 'border-[rgba(215,224,242,0.09)] bg-[#111318] text-[#9BA3B5]'
                    }`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>{t('enabledOnly')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setClashesOnly((v) => !v)}
                    className={`flex items-center justify-center gap-1.5 rounded-lg border py-1.5 text-xs font-medium transition ${
                      clashesOnly
                        ? 'border-[#E26D6D]/50 bg-[#E26D6D]/15 text-[#E26D6D]'
                        : 'border-[rgba(215,224,242,0.09)] bg-[#111318] text-[#9BA3B5]'
                    }`}
                  >
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span>{t('conflictsOnly')}</span>
                  </button>
                </div>

                <div className="space-y-2 pt-1 border-t border-[rgba(215,224,242,0.07)]">
                  <label className="block">
                    <span className="text-[10px] text-[#5E6576]">{t('attribute')}</span>
                    <select
                      value={attributeFilter}
                      onChange={(e) => setAttributeFilter(e.target.value as ReactorAttribute | 'All')}
                      className="mt-1 w-full rounded-lg border border-[rgba(215,224,242,0.1)] bg-[var(--bg-rail)]/90 px-2.5 py-1.5 text-xs text-[#ECEFF6] outline-none"
                    >
                      <option value="All">{t('allAttributes')}</option>
                      {(Object.keys(ATTRIBUTE_META) as ReactorAttribute[]).map((attr) => (
                        <option key={attr} value={attr}>
                          {attr}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block">
                    <span className="text-[10px] text-[#5E6576]">{t('faction')}</span>
                    <select
                      value={factionFilter}
                      onChange={(e) => setFactionFilter(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[rgba(215,224,242,0.1)] bg-[var(--bg-rail)]/90 px-2.5 py-1.5 text-xs text-[#ECEFF6] outline-none"
                    >
                      <option value="All">{t('allFactions')}</option>
                      {factionOptions.map((faction) => (
                        <option key={faction} value={faction}>
                          {faction}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block">
                    <span className="text-[10px] text-[#5E6576]">{t('rarity')}</span>
                    <select
                      value={rarityFilter}
                      onChange={(e) =>
                        setRarityFilter(
                          e.target.value === 'All' ? 'All' : (Number(e.target.value) as 5 | 4)
                        )
                      }
                      className="mt-1 w-full rounded-lg border border-[rgba(215,224,242,0.1)] bg-[var(--bg-rail)]/90 px-2.5 py-1.5 text-xs text-[#ECEFF6] outline-none"
                    >
                      <option value="All">{t('allRarities')}</option>
                      <option value={5}>5★ Sovereign</option>
                      <option value={4}>4★ Specialist</option>
                    </select>
                  </label>
                </div>
              </div>
            )}
          </div>

          {/* Loadout Presets Quick Trigger */}
          <button
            type="button"
            onClick={() => setPresetsOpen(true)}
            className="btn-obsidian hidden sm:inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium"
          >
            <Layers className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
            <span>{t('loadouts')}</span>
          </button>

          {/* Maintenance Tools Dropdown */}
          <div className="relative" ref={toolsPopoverRef}>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => setToolsMenuOpen((v) => !v)}
              className="btn-obsidian inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium"
            >
              <Wrench className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
              <span>{t('tools')}</span>
              <ChevronDown className="h-3 w-3 text-[#5E6576]" />
            </button>

            {toolsMenuOpen && (
              <div className="absolute right-0 top-full z-50 mt-2 w-60 overflow-hidden rounded-[12px] border border-[rgba(var(--accent-rgb),0.32)] bg-[var(--bg-surface)]/98 py-1.5 shadow-2xl backdrop-blur-xl">
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    setPresetsOpen(true);
                  }}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-[#ECEFF6] hover:bg-white/[0.04]"
                >
                  <Layers className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
                  <span>{t('savedLoadouts')}</span>
                </button>

                <button
                  type="button"
                  onClick={handleScanDisk}
                  className="flex w-full items-center justify-between px-3.5 py-2 text-left text-xs text-[#ECEFF6] hover:bg-white/[0.04]"
                >
                  <span className="flex items-center gap-2.5">
                    <RefreshCw
                      className={`h-3.5 w-3.5 text-[#9BA3B5] ${
                        busyAction === 'scan' ? 'animate-spin' : ''
                      }`}
                    />
                    <span>{t('scanFolders')}</span>
                  </span>
                  <kbd className="font-mono text-[10px] text-[#5E6576]">F5</kbd>
                </button>

                <button
                  type="button"
                  disabled={checkingModUpdates}
                  onClick={() => {
                    setToolsMenuOpen(false);
                    void handleCheckModUpdates(true);
                  }}
                  className="flex w-full items-center justify-between px-3.5 py-2 text-left text-xs text-[#ECEFF6] hover:bg-white/[0.04] disabled:opacity-50"
                >
                  <span className="flex items-center gap-2.5">
                    <ArrowUpCircle
                      className={`h-3.5 w-3.5 text-[var(--brass-accent)] ${
                        checkingModUpdates ? 'animate-spin' : ''
                      }`}
                    />
                    <span>{t('checkModUpdates')}</span>
                  </span>
                  {updatesAvailableCount > 0 && (
                    <span className="rounded-full bg-[var(--brass-accent)] px-1.5 font-mono text-[10px] font-bold text-[#0D0E12]">
                      {updatesAvailableCount}
                    </span>
                  )}
                </button>

                {updatesAvailableCount > 0 && (
                  <button
                    type="button"
                    disabled={updatingAllMods}
                    onClick={() => {
                      setToolsMenuOpen(false);
                      void handleUpdateAllMods();
                    }}
                    className="flex w-full items-center justify-between px-3.5 py-2 text-left text-xs font-medium text-[var(--accent-bright)] hover:bg-[rgba(var(--accent-rgb),0.12)] disabled:opacity-50"
                  >
                    <span className="flex items-center gap-2.5">
                      {updatingAllMods ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--brass-accent)]" />
                      ) : (
                        <ArrowUpCircle className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
                      )}
                      <span>{updatingAllMods ? t('updatingAllMods') : t('updateAllMods')}</span>
                    </span>
                    <span className="rounded-full bg-[rgba(var(--accent-rgb),0.2)] px-1.5 font-mono text-[10px] font-semibold text-[var(--accent-bright)]">
                      {updatesAvailableCount}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleAutoSort}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-[#ECEFF6] hover:bg-white/[0.04]"
                >
                  <Wand2 className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
                  <span>{t('autoSort')}</span>
                </button>

                <button
                  type="button"
                  disabled={mods.length === 0}
                  onClick={() => handleAutoFix()}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-[#ECEFF6] hover:bg-white/[0.04] disabled:opacity-40"
                >
                  <Wrench className="h-3.5 w-3.5 text-[#5CC48A]" />
                  <span>{t('repairAllMods')}</span>
                </button>

                <div className="my-1 border-t border-[rgba(215,224,242,0.07)]" />

                <button
                  type="button"
                  onClick={handleGenerateFolders}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-[#9BA3B5] hover:bg-white/[0.04] hover:text-[#ECEFF6]"
                >
                  <FolderPlus className="h-3.5 w-3.5 text-[#9BA3B5]" />
                  <span>{t('createCharFolders')}</span>
                </button>
              </div>
            )}
          </div>

          {/* Primary Add Mod CTA */}
          <button
            type="button"
            onClick={handleInstallPicker}
            disabled={busyAction !== null}
            className="btn-gold inline-flex h-8 items-center gap-1.5 rounded-lg px-3.5 text-xs"
          >
            <Plus className="h-3.5 w-3.5 stroke-[2.5]" />
            <span>{t('addMod')}</span>
          </button>
        </div>
      </div>

      {/* Main Split Pane: Character Roster + Gallery Grid */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <CharacterSidebar
          category={category}
          characters={characters}
          mods={mods}
          selectedCharacterId={selectedCharacterId}
          onSelectCharacter={(id) => {
            setSelectedCharacterId(id);
            setUpdatesOnly(false);
          }}
          attributeFilter={attributeFilter}
          factionFilter={factionFilter}
          rarityFilter={rarityFilter}
        />

        {/* Mod Gallery Stage */}
        <div className="flex-1 overflow-y-auto p-5">
          {/* Vanilla / XXMI Paused Banner */}
          {(() => {
            const activeMode = config?.moddingMode || gameStatus.moddingMode || 'hybrid';
            const suspendedCount = mods.filter((m) => m.enabled && m.suspendedByMode).length;
            if (activeMode === 'hybrid' || suspendedCount === 0) return null;
            return (
              <div
                className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border px-4 py-2.5 text-xs ${
                  activeMode === 'safe'
                    ? 'border-[#5CC48A]/35 bg-[#5CC48A]/10 text-[#d1fae5]'
                    : 'border-[#6ec8f5]/35 bg-[#6ec8f5]/10 text-[#e0f2fe]'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <Shield className="h-4 w-4 shrink-0 text-[#5CC48A]" />
                  <span>
                    <strong>
                      {activeMode === 'safe' ? t('modeVanilla') : t('modeXxmi')}:
                    </strong>{' '}
                    {suspendedCount} ({t('statusPaused')})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleSetModdingMode('hybrid')}
                  className="btn-gold rounded-md px-3 py-1 text-[11px]"
                >
                  {t('switchToModded')}
                </button>
              </div>
            );
          })()}

          {/* Pak Loader Quick Prompt */}
          {!pakCalloutDismissed &&
            (config?.moddingMode || gameStatus.moddingMode || 'hybrid') === 'hybrid' &&
            gameStatus.pakLoader &&
            gameStatus.pakLoader.pakModsEnabled > 0 &&
            !gameStatus.pakLoader.canLoadUnsignedPaks && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[rgba(var(--accent-rgb),0.4)] bg-[var(--bg-surface)]/88 px-4 py-3 text-xs">
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brass-accent)]" />
                  <div className="min-w-0">
                    <div className="text-[#ECEFF6]">
                      <strong>{t('pakLoaderTitle')}:</strong> {gameStatus.pakLoader.pakModsEnabled}{' '}
                      <code className="text-[var(--brass-accent)]">.pak</code>
                    </div>
                    {gameStatus.pakLoader.advice && (
                      <p className="mt-0.5 text-[11px] leading-snug text-[#9BA3B5]">
                        {gameStatus.pakLoader.advice}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDeployPakRuntime}
                    className="btn-gold inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px]"
                  >
                    <Zap className="h-3 w-3" />
                    <span>
                      {gameStatus.running || gameStatus.pakLoader.gameRunningUnattached
                        ? t('forceRepairPakLoader')
                        : t('installPakLoader')}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPakCalloutDismissed(true)}
                    className="rounded p-1 text-[#5E6576] hover:text-[#ECEFF6]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

          {/* Selected Character Header */}
          {activeChar ? (
            (() => {
              const meta = ATTRIBUTE_META[activeChar.attribute] ?? ATTRIBUTE_META.Neutral;
              const loc = localizeChar(activeChar);
              return (
                <div className="mb-4 flex flex-wrap items-center justify-between gap-4 rounded-[12px] border border-[rgba(215,224,242,0.07)] bg-[var(--bg-surface)]/88 px-4 py-3">
                  <div className="flex items-center gap-3.5">
                    <div
                      className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full border font-display text-sm font-bold"
                      style={{
                        color: meta.color,
                        backgroundColor: meta.bgTint,
                        borderColor: meta.borderTint,
                      }}
                    >
                      {activeChar.avatarUrl && !heroImgFailed[activeChar.id] ? (
                        <img
                          src={activeChar.avatarUrl}
                          alt={loc.name}
                          className="h-full w-full object-cover object-top"
                          onError={() =>
                            setHeroImgFailed((prev) => ({ ...prev, [activeChar.id]: true }))
                          }
                        />
                      ) : (
                        loc.name.slice(0, 2).toUpperCase()
                      )}
                    </div>

                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="font-display text-base font-semibold text-[#ECEFF6]">
                          {loc.name}
                        </h2>
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: meta.color }}
                        />
                        <span className="text-[11px] text-[#9BA3B5]">{activeChar.attribute}</span>
                      </div>
                      <div className="mt-0.5 text-xs text-[#9BA3B5]">
                        {loc.title} • {activeChar.faction}
                      </div>
                    </div>
                  </div>

                  <span className="font-mono text-xs text-[#9BA3B5]">{filteredMods.length}</span>
                </div>
              );
            })()
          ) : (
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold tracking-wide text-[#ECEFF6]">
                {selectedCharacterId === 'all'
                  ? t(SUB_TABS.find((tab) => tab.id === category)?.labelKey || 'catCharacters')
                  : t('unsorted')}
              </h2>
              <span className="font-mono text-xs text-[#5E6576]">{filteredMods.length}</span>
            </div>
          )}

          {/* Mod Cards Gallery */}
          {mods.length === 0 ? (
            <div className="mx-auto mt-8 flex max-w-xl flex-col items-center rounded-[14px] border border-[rgba(215,224,242,0.08)] bg-[var(--bg-surface)]/88 px-8 py-12 text-center">
              <img
                src="./icon.png"
                alt="Silverium"
                className="h-12 w-12 rounded-full border border-[rgba(var(--accent-rgb),0.45)] object-cover"
              />
              <h3 className="mt-4 font-display text-base font-semibold text-[#ECEFF6]">
                {t('vaultEmptyTitle')}
              </h3>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[#9BA3B5]">
                {t('vaultEmptyDesc')}
              </p>

              <div className="mt-6 grid w-full grid-cols-1 gap-2.5 sm:grid-cols-3">
                <button
                  type="button"
                  onClick={() => setActiveTab('discover')}
                  className="btn-gold flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs"
                >
                  <Compass className="h-4 w-4" />
                  <span>{t('browseMods')}</span>
                </button>

                <button
                  type="button"
                  onClick={handleInstallPicker}
                  disabled={busyAction !== null}
                  className="btn-obsidian flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-medium"
                >
                  <Archive className="h-4 w-4 text-[var(--brass-accent)]" />
                  <span>{t('addArchive')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (config?.xxmiModsPath) {
                      void window.silverium.openPath(config.xxmiModsPath);
                    } else {
                      setActiveTab('settings');
                    }
                  }}
                  className="btn-obsidian flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-medium"
                >
                  <FolderOpen className="h-4 w-4 text-[#9BA3B5]" />
                  <span>{t('modsFolder')}</span>
                </button>
              </div>
            </div>
          ) : filteredMods.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-[14px] border border-dashed border-[rgba(215,224,242,0.1)] bg-[#161820]/50 px-6 py-16 text-center">
              <Sparkles className="h-7 w-7 text-[#5E6576]" />
              <h3 className="mt-3 text-sm font-semibold text-[#ECEFF6]">{t('noMatchingMods')}</h3>
              <p className="mt-1 max-w-sm text-xs text-[#9BA3B5]">{t('noMatchingModsDesc')}</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {filteredMods.map((mod) => (
                <ModCard
                  key={mod.id}
                  mod={mod}
                  character={characterMap[mod.characterId]}
                  allCharacters={characters}
                  modClashes={clashesByModId[mod.id] ?? []}
                  onOpenIni={(m) => setInspectedModId(m.id)}
                  onOpenClash={setClashMod}
                  onOpenViewer={setViewerMod}
                  onAutoFix={(m) => handleAutoFix(m.id)}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Drag & Drop Archive Overlay */}
      {dragActive && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0D0E12]/85 backdrop-blur-md"
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
        >
          <div className="flex flex-col items-center rounded-[14px] border-2 border-dashed border-[rgba(var(--accent-rgb),0.65)] bg-[var(--bg-surface)]/88 px-12 py-10 text-center shadow-2xl">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[rgba(var(--accent-rgb),0.4)] bg-[rgba(var(--accent-rgb),0.15)] text-[var(--brass-accent)]">
              <Upload className="h-6 w-6" />
            </div>
            <h3 className="mt-4 font-display text-base font-semibold text-[#ECEFF6]">
              {t('dropToInstall')}
            </h3>
            <p className="mt-1 text-xs text-[#9BA3B5]">{t('dropFormats')}</p>
          </div>
        </div>
      )}

      {/* Modals & Right-Hand Mod Inspector Drawer */}
      <PresetsModal open={presetsOpen} onClose={() => setPresetsOpen(false)} />
      <ModIniDrawer
        mod={inspectedMod}
        character={inspectedMod ? characterMap[inspectedMod.characterId] : undefined}
        allCharacters={characters}
        modClashes={inspectedMod ? clashesByModId[inspectedMod.id] ?? [] : []}
        onOpenViewer={setViewerMod}
        onOpenClash={setClashMod}
        onAutoFix={(m) => handleAutoFix(m.id)}
        onClose={() => setInspectedModId(null)}
      />
      <ClashModal mod={clashMod} clashes={clashes} onClose={() => setClashMod(null)} />
      {viewerMod && (
        <React.Suspense fallback={null}>
          <ModViewerModal mod={viewerMod} onClose={() => setViewerMod(null)} />
        </React.Suspense>
      )}

      {/* Repair Report Modal */}
      {fixReport && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setFixReport(null)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-[14px] border border-[rgba(var(--accent-rgb),0.35)] bg-[var(--bg-surface)]/88 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[rgba(215,224,242,0.07)] bg-[#111318] px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <Wrench className="h-4 w-4 text-[var(--brass-accent)]" />
                <div>
                  <h3 className="font-display text-sm font-semibold text-[#ECEFF6]">
                    {t('repairAllMods')}
                  </h3>
                  <p className="text-[11px] text-[#9BA3B5]">{fixReport.summary}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFixReport(null)}
                className="rounded-lg p-1 text-[#9BA3B5] hover:text-[#ECEFF6]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-80 space-y-2 overflow-y-auto p-5">
              {fixReport.results.map((item) => (
                <div
                  key={item.modId}
                  className="rounded-[10px] border border-[rgba(215,224,242,0.07)] bg-[#111318] p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-[#ECEFF6]">
                      {item.modName}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        item.fixed
                          ? 'bg-[#5CC48A]/15 text-[#5CC48A]'
                          : 'bg-white/[0.05] text-[#9BA3B5]'
                      }`}
                    >
                      {item.fixed ? 'OK' : '✓'}
                    </span>
                  </div>
                  {item.actions.length > 0 && (
                    <ul className="mt-1.5 space-y-1 text-[11px] text-[#9BA3B5]">
                      {item.actions.map((act, idx) => (
                        <li key={idx}>• {act}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>

            <div className="flex justify-end border-t border-[rgba(215,224,242,0.07)] bg-[#111318] px-5 py-3">
              <button
                type="button"
                onClick={() => setFixReport(null)}
                className="btn-gold rounded-lg px-4 py-1.5 text-xs"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}