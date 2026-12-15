import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Compass,
  FolderOpen,
  FolderPlus,
  Layers,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
  Upload,
  Wand2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import type { ModCategoryTab, ModFixReport, ModItem, ReactorAttribute } from '../../../shared/types';
import { ATTRIBUTE_META } from '../../../shared/roster';
import { useApp } from '../../state/AppContext';
import { CharacterSidebar } from './CharacterSidebar';
import { ModCard } from './ModCard';
import { ModIniDrawer } from './ModIniDrawer';
import { PresetsModal } from './PresetsModal';
import { ClashModal } from './ClashModal';
import { ModViewerModal } from '../viewer/ModViewerModal';

const SUB_TABS: { id: ModCategoryTab; label: string }[] = [
  { id: 'characters', label: 'Playable Characters' },
  { id: 'npcs', label: 'NPCs' },
  { id: 'weapons', label: 'Weapons & Relics' },
  { id: 'system', label: 'Engine & Plugins' },
];

export function LibraryView() {
  const {
    characters,
    mods,
    clashes,
    config,
    gameStatus,
    setActiveTab,
    viewerMod,
    setViewerMod,
    handleSetModdingMode,
    handleDeployPakRuntime,
    refreshLibrary,
    notify,
  } = useApp();

  const [category, setCategory] = useState<ModCategoryTab>('characters');
  const [selectedCharacterId, setSelectedCharacterId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [attributeFilter, setAttributeFilter] = useState<ReactorAttribute | 'All'>('All');
  const [factionFilter, setFactionFilter] = useState<string>('All');
  const [rarityFilter, setRarityFilter] = useState<'All' | 5 | 4>('All');
  const [activeOnly, setActiveOnly] = useState(false);
  const [clashesOnly, setClashesOnly] = useState(false);
  const [pakCalloutDismissed, setPakCalloutDismissed] = useState(false);

  const [presetsOpen, setPresetsOpen] = useState(false);
  const [iniMod, setIniMod] = useState<ModItem | null>(null);
  const [clashMod, setClashMod] = useState<ModItem | null>(null);
  const [fixReport, setFixReport] = useState<ModFixReport | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState<Record<string, boolean>>({});
  const [dragActive, setDragActive] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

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

  const filteredMods = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mods
      .filter((m) => {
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
        const char = characterMap[m.characterId];
        if (attributeFilter !== 'All' && (!char || char.attribute !== attributeFilter)) return false;
        if (factionFilter !== 'All' && (!char || char.faction !== factionFilter)) return false;
        if (rarityFilter !== 'All' && (!char || char.rarity !== rarityFilter)) return false;
        if (!q) return true;
        return (
          m.name.toLowerCase().includes(q) ||
          m.folderName.toLowerCase().includes(q) ||
          (m.author ?? '').toLowerCase().includes(q) ||
          (char?.name ?? '').toLowerCase().includes(q) ||
          m.tags.some((t) => t.toLowerCase().includes(q))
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
    clashesByModId,
    characterMap,
    attributeFilter,
    factionFilter,
    rarityFilter,
    searchQuery,
  ]);

  const handleCategoryChange = (next: ModCategoryTab) => {
    setCategory(next);
    setSelectedCharacterId('all');
  };

  const handleScanDisk = useCallback(async () => {
    setBusyAction('scan');
    try {
      await window.silverium.scanDisk();
      await refreshLibrary();
      notify('Scanned XXMI, UE5 ~mods, and managed library folders.', 'success');
    } catch (err) {
      notify(`Scan failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setBusyAction(null);
    }
  }, [notify, refreshLibrary]);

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
    setBusyAction('folders');
    try {
      const res = await window.silverium.generateCharacterFolders();
      notify(`Generated ${res.created} Silver Palace character folders.`, 'success');
    } catch (err) {
      notify(`Folder generation failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAutoSort = async () => {
    setBusyAction('autosort');
    try {
      const res = await window.silverium.autoSortUnassigned();
      await refreshLibrary();
      notify(
        res.moved > 0
          ? `Auto-sorted ${res.moved} unassigned mod(s) to matching Silver Palace characters.`
          : 'No unassigned mods matched roster aliases.',
        res.moved > 0 ? 'success' : 'info'
      );
    } catch (err) {
      notify(`Auto-sort failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAutoFix = async (modId?: string) => {
    setBusyAction('autofix');
    try {
      const report = await window.silverium.autoFixMod(modId);
      await refreshLibrary();
      setFixReport(report);
      notify(
        report.summary ||
          `Checked ${report.checkedCount} mod(s), fixed ${report.fixedCount}.`,
        report.ok ? 'success' : 'warning'
      );
    } catch (err) {
      notify(`Auto-Fix failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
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
    try {
      for (const filePath of paths) {
        await window.silverium.installModArchive(filePath, targetChar);
        count += 1;
      }
      await refreshLibrary();
      notify(`Installed ${count} mod archive${count > 1 ? 's' : ''}.`, 'success');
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
        `Could not open archive picker: ${err instanceof Error ? err.message : String(err)}`,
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
      {/* Sub-tabs & Primary Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#dfe6f6]/10 bg-[#0f1324]/65 px-5 py-3">
        <div className="flex items-center gap-1 rounded-xl border border-[#dfe6f6]/10 bg-[#090b14]/80 p-1">
          {SUB_TABS.map((tab) => (
            <button
              key={tab.id}
              onClick={() => handleCategoryChange(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                category === tab.id
                  ? 'bg-[#e5c17b]/20 text-[#e5c17b] shadow-inner'
                  : 'text-[#8f9bbd] hover:text-[#dfe6f6]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setPresetsOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe6f6]/10 bg-[#12172a]/80 px-3 py-1.5 text-xs font-medium text-[#dfe6f6] transition hover:border-[#e5c17b]/35 hover:text-[#e5c17b]"
          >
            <Layers className="h-3.5 w-3.5 text-[#e5c17b]" />
            Presets
          </button>

          <button
            onClick={handleScanDisk}
            disabled={busyAction !== null}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe6f6]/10 bg-[#12172a]/80 px-3 py-1.5 text-xs font-medium text-[#b8c4e0] transition hover:border-[#e5c17b]/35 hover:text-[#dfe6f6] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busyAction === 'scan' ? 'animate-spin' : ''}`} />
            Scan Disk
          </button>

          <button
            onClick={handleGenerateFolders}
            disabled={busyAction !== null}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe6f6]/10 bg-[#12172a]/80 px-3 py-1.5 text-xs font-medium text-[#b8c4e0] transition hover:border-[#e5c17b]/35 hover:text-[#dfe6f6] disabled:opacity-50"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            Generate Folders
          </button>

          <button
            onClick={handleAutoSort}
            disabled={busyAction !== null}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe6f6]/10 bg-[#12172a]/80 px-3 py-1.5 text-xs font-medium text-[#b8c4e0] transition hover:border-[#e5c17b]/35 hover:text-[#dfe6f6] disabled:opacity-50"
          >
            <Wand2 className="h-3.5 w-3.5 text-[#e5c17b]" />
            Auto-Sort
          </button>

          <button
            onClick={() => handleAutoFix()}
            disabled={busyAction !== null || mods.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe6f6]/10 bg-[#12172a]/80 px-3 py-1.5 text-xs font-medium text-[#b8c4e0] transition hover:border-[#e5c17b]/35 hover:text-[#e5c17b] disabled:opacity-45"
            title="Run 1-Click Auto-Fixer on all installed mods (with automatic rollback backups)"
          >
            <Wrench className="h-3.5 w-3.5 text-[#e5c17b]" />
            Fix All Mods
          </button>

          <button
            onClick={handleInstallPicker}
            disabled={busyAction !== null}
            className="btn-gold inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs"
          >
            <Archive className="h-3.5 w-3.5" />
            Install Mod (Archive)
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5 border-b border-[#dfe6f6]/10 bg-[#0b0e1a]/75 px-5 py-2.5">
        <div className="relative min-w-[220px] flex-1 max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8f9bbd]" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search mods, characters, tags, authors... (Ctrl+F)"
            className="w-full rounded-lg border border-[#dfe6f6]/12 bg-[#090b14]/90 py-1.5 pl-8 pr-3 text-xs text-[#dfe6f6] outline-none placeholder:text-[#8f9bbd]/60 focus:border-[#e5c17b]/50"
          />
        </div>

        <select
          value={attributeFilter}
          onChange={(e) => setAttributeFilter(e.target.value as ReactorAttribute | 'All')}
          className="rounded-lg border border-[#dfe6f6]/12 bg-[#090b14]/90 px-2.5 py-1.5 text-xs text-[#dfe6f6] outline-none focus:border-[#e5c17b]/50"
          title="Filter by Reactor Attribute"
        >
          <option value="All">All Attributes</option>
          {(Object.keys(ATTRIBUTE_META) as ReactorAttribute[]).map((attr) => (
            <option key={attr} value={attr}>
              {attr}
            </option>
          ))}
        </select>

        <select
          value={factionFilter}
          onChange={(e) => setFactionFilter(e.target.value)}
          className="max-w-[190px] truncate rounded-lg border border-[#dfe6f6]/12 bg-[#090b14]/90 px-2.5 py-1.5 text-xs text-[#dfe6f6] outline-none focus:border-[#e5c17b]/50"
          title="Filter by Silver Palace Faction"
        >
          <option value="All">All Factions</option>
          {factionOptions.map((faction) => (
            <option key={faction} value={faction}>
              {faction}
            </option>
          ))}
        </select>

        <select
          value={rarityFilter}
          onChange={(e) =>
            setRarityFilter(e.target.value === 'All' ? 'All' : (Number(e.target.value) as 5 | 4))
          }
          className="rounded-lg border border-[#dfe6f6]/12 bg-[#090b14]/90 px-2.5 py-1.5 text-xs text-[#dfe6f6] outline-none focus:border-[#e5c17b]/50"
          title="Filter by Rarity"
        >
          <option value="All">All Rarity</option>
          <option value={5}>5★ Sovereign</option>
          <option value={4}>4★ Specialist</option>
        </select>

        <button
          onClick={() => setActiveOnly((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
            activeOnly
              ? 'border-[#4ade80]/45 bg-[#4ade80]/15 text-[#86efac]'
              : 'border-[#dfe6f6]/12 bg-[#090b14]/80 text-[#8f9bbd] hover:text-[#dfe6f6]'
          }`}
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          Active Only
        </button>

        <button
          onClick={() => setClashesOnly((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
            clashesOnly
              ? 'border-amber-400/50 bg-amber-400/15 text-amber-200'
              : 'border-[#dfe6f6]/12 bg-[#090b14]/80 text-[#8f9bbd] hover:text-[#dfe6f6]'
          }`}
        >
          <AlertTriangle className="h-3.5 w-3.5" />
          Clashes Only {clashes.length > 0 ? `(${clashes.length})` : ''}
        </button>
      </div>

      {/* Main Split Pane */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <CharacterSidebar
          category={category}
          characters={characters}
          mods={mods}
          selectedCharacterId={selectedCharacterId}
          onSelectCharacter={setSelectedCharacterId}
          attributeFilter={attributeFilter}
          factionFilter={factionFilter}
          rarityFilter={rarityFilter}
        />

        {/* Right Mod Cards Grid */}
        <div className="flex-1 overflow-y-auto p-5">
          {/* Active Modding Mode Withheld Notice (Safe / XXMI-Only) */}
          {(() => {
            const activeMode = config?.moddingMode || gameStatus.moddingMode || 'hybrid';
            const suspendedCount = mods.filter((m) => m.enabled && m.suspendedByMode).length;
            if (activeMode === 'hybrid' || suspendedCount === 0) return null;
            return (
              <div
                className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
                  activeMode === 'safe'
                    ? 'border-[#4ade80]/35 bg-[#4ade80]/10 text-[#d1fae5]'
                    : 'border-[#6ec8f5]/35 bg-[#6ec8f5]/10 text-[#e0f2fe]'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <Shield className="h-4 w-4 shrink-0 text-[#4ade80]" />
                  <span>
                    <strong>
                      {activeMode === 'safe' ? 'Safe Mode Active:' : 'XXMI-Only Mode Active:'}
                    </strong>{' '}
                    {suspendedCount} enabled mod{suspendedCount === 1 ? '' : 's'}{' '}
                    {activeMode === 'safe'
                      ? 'held cleanly off disk (0 files in game directories).'
                      : 'paused off disk while XXMI GPU skins remain active.'}
                  </span>
                </div>
                <button
                  onClick={() => handleSetModdingMode('hybrid')}
                  className="btn-gold rounded-lg px-3 py-1 text-[11px]"
                >
                  Switch to Hybrid Mode
                </button>
              </div>
            );
          })()}

          {/* Standalone Silverium UE5 .Pak Runtime Diagnostic Callout */}
          {!pakCalloutDismissed &&
            (config?.moddingMode || gameStatus.moddingMode || 'hybrid') === 'hybrid' &&
            gameStatus.pakLoader &&
            gameStatus.pakLoader.pakModsEnabled > 0 &&
            !gameStatus.pakLoader.canLoadUnsignedPaks && (
              <div className="victorian-frame mb-4 rounded-xl border border-amber-400/35 bg-gradient-to-r from-amber-500/12 via-[#141a30]/95 to-[#0f1324]/95 p-4 shadow-lg">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-400/40 bg-amber-400/15 text-amber-300">
                      <AlertTriangle className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display text-xs font-semibold tracking-wider text-amber-200">
                          UE5 .PAK Mod Deployed — Silverium Pak Runtime Required In-Game
                        </h3>
                        <span className="rounded border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                          {gameStatus.pakLoader.pakModsEnabled} .PAK Active in Content\Paks\~mods
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[#b8c4e0]">
                        Your UE5 <span className="font-mono text-[#dfe6f6]">.pak / .utoc / .ucas</span>{' '}
                        containers are deployed on disk, and Silver Palace&apos;s UE5 IoStore requires a
                        Win64 ASI proxy (e.g.{' '}
                        <span className="font-mono text-[#dfe6f6]">
                          {gameStatus.pakLoader.asiLoaderFile || 'version.dll / winmm.dll'}
                        </span>
                        ) + client-side Pak Signature{' '}
                        <span className="font-mono text-[#dfe6f6]">.asi</span> plugin in{' '}
                        <span className="font-mono text-[#dfe6f6]">Binaries\Win64</span> to mount
                        unsigned containers.
                      </p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        {gameStatus.pakLoader.bundledRuntimeAvailable && (
                          <button
                            onClick={handleDeployPakRuntime}
                            className="btn-gold inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px]"
                          >
                            <Zap className="h-3.5 w-3.5" />
                            Deploy Silverium Pak Runtime
                          </button>
                        )}
                        <button
                          onClick={() => setActiveTab('live')}
                          className={`${
                            gameStatus.pakLoader.bundledRuntimeAvailable
                              ? 'btn-obsidian font-medium'
                              : 'btn-gold'
                          } inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px]`}
                        >
                          <Zap className="h-3.5 w-3.5" />
                          Open Live &amp; Pak Diagnostics
                        </button>
                        <button
                          onClick={handleInstallPicker}
                          className="btn-obsidian inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-medium"
                        >
                          <Archive className="h-3.5 w-3.5 text-[#e5c17b]" />
                          Install Runtime Archive / .ASI
                        </button>
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={() => setPakCalloutDismissed(true)}
                    className="rounded-lg p-1 text-[#8f9bbd] transition hover:bg-white/5 hover:text-[#dfe6f6]"
                    title="Dismiss notice"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

          {/* Context Header / Character Hero Portrait Banner */}
          {activeChar ? (
            (() => {
              const meta = ATTRIBUTE_META[activeChar.attribute] ?? ATTRIBUTE_META.Neutral;
              return (
                <div className="victorian-frame mb-4 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#e5c17b]/25 bg-gradient-to-r from-[#151c33]/90 via-[#12172a]/85 to-[#0b0e1a]/90 p-4 shadow-lg">
                  <div className="flex items-center gap-4">
                    <div
                      className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border-2 font-display text-lg font-bold shadow-lg"
                      style={{
                        color: meta.color,
                        backgroundColor: meta.bgTint,
                        borderColor: meta.borderTint,
                      }}
                    >
                      {activeChar.avatarUrl && !heroImgFailed[activeChar.id] ? (
                        <img
                          src={activeChar.avatarUrl}
                          alt={activeChar.name}
                          className="h-full w-full object-cover object-top"
                          onError={() =>
                            setHeroImgFailed((prev) => ({ ...prev, [activeChar.id]: true }))
                          }
                        />
                      ) : (
                        activeChar.name.slice(0, 2).toUpperCase()
                      )}
                    </div>

                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-display text-lg font-semibold tracking-wider text-[#dfe6f6]">
                          {activeChar.name}
                        </h2>
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                            activeChar.rarity === 5
                              ? 'border border-[#e5c17b]/45 bg-[#e5c17b]/18 text-[#e5c17b]'
                              : 'border border-[#a884f3]/40 bg-[#a884f3]/15 text-[#c4b5fd]'
                          }`}
                        >
                          {activeChar.rarity}★
                        </span>
                        <span
                          className="rounded-full border px-2 py-0.5 text-[10px] font-semibold"
                          style={{
                            color: meta.color,
                            borderColor: meta.borderTint,
                            backgroundColor: meta.bgTint,
                          }}
                        >
                          {activeChar.attribute}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs italic text-[#e5c17b]/90">
                        {activeChar.title}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#8f9bbd]">
                        <span>{activeChar.faction}</span>
                        <span>•</span>
                        <span>{activeChar.role}</span>
                      </div>
                    </div>
                  </div>

                  <span className="rounded-full border border-[#dfe6f6]/12 bg-[#090b14]/80 px-3 py-1 font-mono text-[11px] text-[#8f9bbd]">
                    {filteredMods.length} mod{filteredMods.length === 1 ? '' : 's'} shown
                  </span>
                </div>
              );
            })()
          ) : (
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-semibold tracking-wider text-[#dfe6f6]">
                  {selectedCharacterId === 'all'
                    ? SUB_TABS.find((t) => t.id === category)?.label
                    : 'Unassigned Mods'}
                </h2>
                <p className="text-xs text-[#8f9bbd]">
                  Showing {filteredMods.length} installed mod{filteredMods.length === 1 ? '' : 's'}
                </p>
              </div>
              <span className="rounded-full border border-[#dfe6f6]/10 bg-[#12172a]/80 px-3 py-1 font-mono text-[11px] text-[#8f9bbd]">
                {filteredMods.length} shown
              </span>
            </div>
          )}

          {mods.length === 0 ? (
            <div className="victorian-frame mx-auto mt-6 flex max-w-2xl flex-col items-center rounded-2xl border border-[#e5c17b]/25 bg-[#12172a]/70 px-8 py-12 text-center shadow-2xl backdrop-blur-md">
              <img
                src="./icon.png"
                alt="Silverium"
                className="h-14 w-14 rounded-xl border border-[#e5c17b]/45 object-cover shadow-lg shadow-[#e5c17b]/15"
              />
              <h3 className="mt-4 font-display text-lg font-semibold tracking-wider text-[#e5c17b]">
                Your Silverium Archive is Ready
              </h3>
              <p className="mt-2 max-w-md text-xs leading-relaxed text-[#b8c4e0]">
                Install mods directly from GameBanana, drag &amp; drop any{' '}
                <span className="font-mono text-[#dfe6f6]">.zip / .7z / .rar</span> archive onto
                this window, or drop existing mods into your XXMI folder and press{' '}
                <span className="font-mono text-[#e5c17b]">F5</span> to scan.
              </p>

              <div className="gold-divider my-6 w-full max-w-md" />

              <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-3">
                <button
                  onClick={() => setActiveTab('discover')}
                  className="btn-gold flex flex-col items-center justify-center gap-2 rounded-xl px-4 py-3.5 text-xs"
                >
                  <Compass className="h-4 w-4" />
                  <span>Browse GameBanana Mods</span>
                </button>

                <button
                  onClick={handleInstallPicker}
                  disabled={busyAction !== null}
                  className="btn-obsidian flex flex-col items-center justify-center gap-2 rounded-xl px-4 py-3.5 text-xs font-medium"
                >
                  <Archive className="h-4 w-4 text-[#e5c17b]" />
                  <span>Install Mod Archive</span>
                </button>

                <button
                  onClick={() => {
                    if (config?.xxmiModsPath) {
                      void window.silverium.openPath(config.xxmiModsPath);
                    } else {
                      setActiveTab('settings');
                    }
                  }}
                  className="btn-obsidian flex flex-col items-center justify-center gap-2 rounded-xl px-4 py-3.5 text-xs font-medium"
                >
                  <FolderOpen className="h-4 w-4 text-[#e5c17b]" />
                  <span>Open XXMI Mods Folder</span>
                </button>
              </div>
            </div>
          ) : filteredMods.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#e5c17b]/25 bg-[#12172a]/40 px-6 py-16 text-center">
              <Sparkles className="h-8 w-8 text-[#e5c17b]/60" />
              <h3 className="mt-3 font-display text-sm font-semibold text-[#dfe6f6]">
                No Mods Found Here
              </h3>
              <p className="mt-1 max-w-sm text-xs text-[#8f9bbd]">
                Drag and drop a `.zip`, `.7z`, or `.rar` mod archive anywhere onto this window, or
                click &ldquo;Install Mod (Archive)&rdquo; above.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {filteredMods.map((mod) => (
                <ModCard
                  key={mod.id}
                  mod={mod}
                  character={characterMap[mod.characterId]}
                  allCharacters={characters}
                  modClashes={clashesByModId[mod.id] ?? []}
                  onOpenIni={setIniMod}
                  onOpenClash={setClashMod}
                  onOpenViewer={setViewerMod}
                  onAutoFix={(m) => handleAutoFix(m.id)}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Full-Window Drag & Drop Archive Overlay */}
      {dragActive && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#090b14]/85 backdrop-blur-md"
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
        >
          <div className="victorian-frame flex flex-col items-center rounded-2xl border-2 border-dashed border-[#e5c17b]/70 bg-[#12172a]/90 px-12 py-10 text-center shadow-2xl">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#e5c17b]/40 bg-[#e5c17b]/15 text-[#e5c17b]">
              <Upload className="h-7 w-7" />
            </div>
            <h3 className="mt-4 font-display text-lg font-semibold tracking-wider text-[#e5c17b]">
              Drop Archive to Install into Silverium
            </h3>
            <p className="mt-1 text-xs text-[#b8c4e0]">
              Supports `.zip`, `.7z`, and `.rar` for XXMI, UE5 `.pak`, and Win64 `.asi` mods
            </p>
          </div>
        </div>
      )}

      {/* Modals & Drawers */}
      <PresetsModal open={presetsOpen} onClose={() => setPresetsOpen(false)} />
      <ModIniDrawer mod={iniMod} onClose={() => setIniMod(null)} />
      <ClashModal mod={clashMod} clashes={clashes} onClose={() => setClashMod(null)} />
      <ModViewerModal mod={viewerMod} onClose={() => setViewerMod(null)} />

      {/* Auto-Fix Report Modal */}
      {fixReport && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setFixReport(null)}
        >
          <div
            className="victorian-frame w-full max-w-lg overflow-hidden rounded-2xl border border-[#e5c17b]/35 bg-[#0f1324] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#dfe6f6]/10 bg-[#12172a]/90 px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#e5c17b]/35 bg-[#e5c17b]/15 text-[#e5c17b]">
                  <Wrench className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="font-display text-sm font-semibold text-[#dfe6f6]">
                    Mod Auto-Fixer Report
                  </h3>
                  <p className="text-[11px] text-[#8f9bbd]">{fixReport.summary}</p>
                </div>
              </div>
              <button
                onClick={() => setFixReport(null)}
                className="rounded-lg p-1 text-[#8f9bbd] hover:bg-white/5 hover:text-[#dfe6f6]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-80 space-y-2 overflow-y-auto p-5">
              {fixReport.results.length === 0 ? (
                <p className="text-center text-xs text-[#8f9bbd]">
                  No mods required repairs.
                </p>
              ) : (
                fixReport.results.map((item) => (
                  <div
                    key={item.modId}
                    className="rounded-xl border border-[#dfe6f6]/10 bg-[#12172a]/75 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-[#dfe6f6]">
                        {item.modName}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          item.fixed
                            ? 'border border-[#4ade80]/35 bg-[#4ade80]/15 text-[#86efac]'
                            : 'border border-[#dfe6f6]/15 bg-white/5 text-[#8f9bbd]'
                        }`}
                      >
                        {item.fixed ? 'Repaired' : 'Healthy'}
                      </span>
                    </div>
                    {item.actions.length > 0 && (
                      <ul className="mt-1.5 space-y-1 text-[11px] text-[#b8c4e0]">
                        {item.actions.map((act, idx) => (
                          <li key={idx}>• {act}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="flex justify-end border-t border-[#dfe6f6]/10 bg-[#090b14]/80 px-5 py-3">
              <button
                onClick={() => setFixReport(null)}
                className="btn-gold rounded-lg px-4 py-1.5 text-xs"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}