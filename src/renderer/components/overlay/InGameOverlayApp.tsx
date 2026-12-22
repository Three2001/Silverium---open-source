import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  Keyboard,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Sliders,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ModdingMode,
  ModInspectionData,
  ModItem,
  ModToggleAction,
} from '../../../shared/types';
import { ATTRIBUTE_META } from '../../../shared/roster';
import { useApp } from '../../state/AppContext';

interface InGameOverlayAppProps {
  previewMode?: boolean;
  onClosePreview?: () => void;
}

type OverlayTab = 'mods' | 'toggles';

function formatCapturedKey(e: React.KeyboardEvent<HTMLInputElement>): string | null {
  const k = e.key;
  if (k === 'Control' || k === 'Shift' || k === 'Alt' || k === 'Meta') return null;
  if (k === 'Backspace' || k === 'Delete') return '';
  const mods: string[] = [];
  if (e.ctrlKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey && !(k.length === 1 && /^[!@#$%^&*()_+{}|:"<>?~]$/.test(k))) {
    mods.push('Shift');
  }
  let base = k;
  if (k === 'ArrowUp') base = 'Up';
  else if (k === 'ArrowDown') base = 'Down';
  else if (k === 'ArrowLeft') base = 'Left';
  else if (k === 'ArrowRight') base = 'Right';
  else if (k === ' ') base = 'Space';
  else if (k.length === 1) base = k.toUpperCase();
  return [...mods, base].join('+');
}

function getFormatLabel(format: ModItem['format']): { label: string; cls: string } {
  switch (format) {
    case 'ue5-pak':
      return { label: 'PAK', cls: 'border-[#6ec8f5]/35 bg-[#6ec8f5]/10 text-[#93ddfd]' };
    case 'xxmi':
      return { label: 'XXMI', cls: 'border-[#D4AF6A]/35 bg-[#D4AF6A]/10 text-[#f3d999]' };
    case 'win64-asi':
      return { label: 'ASI', cls: 'border-[#E26D6D]/35 bg-[#E26D6D]/10 text-[#fda4af]' };
    default:
      return {
        label: 'MOD',
        cls: 'border-[rgba(215,224,242,0.14)] bg-white/[0.04] text-[#9BA3B5]',
      };
  }
}

export function InGameOverlayApp({
  previewMode = false,
  onClosePreview,
}: InGameOverlayAppProps) {
  const {
    t,
    localizeChar,
    config,
    updateConfig,
    characters,
    mods,
    gameStatus,
    handleToggleMod,
    handleToggleVanillaShield,
    handleSmartReload,
    refreshLibrary,
    notify,
  } = useApp();

  const [tab, setTab] = useState<OverlayTab>('mods');
  const [selectedCharId, setSelectedCharId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [charMenuOpen, setCharMenuOpen] = useState(false);
  const [opacityOpen, setOpacityOpen] = useState(false);
  const [opacity, setOpacity] = useState<number>(() => config?.overlayOpacity ?? 0.94);
  const [expandedModId, setExpandedModId] = useState<string | null>(null);
  const [inspectedByModId, setInspectedByModId] = useState<Record<string, ModInspectionData>>({});
  const [failedAvatars, setFailedAvatars] = useState<Record<string, boolean>>({});
  const [revealedNsfw, setRevealedNsfw] = useState<Record<string, boolean>>({});
  const [busyVar, setBusyVar] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [swappingModId, setSwappingModId] = useState<string | null>(null);
  const [busyShield, setBusyShield] = useState(false);
  const [busySync, setBusySync] = useState(false);
  const [addingForModId, setAddingForModId] = useState<string | null>(null);
  const [draftLabel, setDraftLabel] = useState('');
  const [draftKey, setDraftKey] = useState('');
  const [editingOverride, setEditingOverride] = useState<string | null>(null);

  const charDropdownRef = useRef<HTMLDivElement>(null);
  const opacityPopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof config?.overlayOpacity === 'number') {
      setOpacity(config.overlayOpacity);
    }
  }, [config?.overlayOpacity]);

  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (charDropdownRef.current && !charDropdownRef.current.contains(target)) {
        setCharMenuOpen(false);
      }
      if (opacityPopoverRef.current && !opacityPopoverRef.current.contains(target)) {
        setOpacityOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCharMenuOpen(false);
        setOpacityOpen(false);
        setEditingOverride(null);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  useEffect(() => {
    if (previewMode) return;
    const prevHtmlBg = document.documentElement.style.background;
    const prevBodyBg = document.body.style.background;
    const rootEl = document.getElementById('root');
    const prevRootBg = rootEl?.style.background ?? '';

    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    if (rootEl) rootEl.style.background = 'transparent';

    return () => {
      document.documentElement.style.background = prevHtmlBg;
      document.body.style.background = prevBodyBg;
      if (rootEl) rootEl.style.background = prevRootBg;
    };
  }, [previewMode]);

  const characterMap = useMemo(() => {
    const map: Record<string, (typeof characters)[number]> = {};
    for (const c of characters) map[c.id] = c;
    return map;
  }, [characters]);

  const charStats = useMemo(() => {
    const map: Record<string, { total: number; active: number }> = {};
    for (const m of mods) {
      const id = m.characterId || 'unassigned';
      if (!map[id]) map[id] = { total: 0, active: 0 };
      map[id].total += 1;
      if (m.enabled && !m.suspendedByMode) map[id].active += 1;
    }
    return map;
  }, [mods]);

  const charsWithMods = useMemo(() => {
    return characters
      .filter((c) => (charStats[c.id]?.total ?? 0) > 0)
      .sort((a, b) => {
        const aAct = charStats[a.id]?.active ?? 0;
        const bAct = charStats[b.id]?.active ?? 0;
        if ((aAct > 0) !== (bAct > 0)) return aAct > 0 ? -1 : 1;
        return localizeChar(a).name.localeCompare(localizeChar(b).name);
      });
  }, [characters, charStats, localizeChar]);

  const selectedChar =
    selectedCharId !== 'all' && selectedCharId !== 'unassigned'
      ? characterMap[selectedCharId]
      : undefined;

  const activeMods = useMemo(() => mods.filter((m) => m.enabled && !m.suspendedByMode), [mods]);
  const pausedMods = useMemo(() => mods.filter((m) => m.enabled && m.suspendedByMode), [mods]);
  const activeCount = activeMods.length;
  const pausedCount = pausedMods.length;
  const hasActiveXxmi = activeMods.some((m) => m.format === 'xxmi');
  const activeMode: ModdingMode = config?.moddingMode || gameStatus.moddingMode || 'hybrid';

  const activeCharSkinByCharId = useMemo(() => {
    const map: Record<string, ModItem> = {};
    for (const m of activeMods) {
      if (
        m.category === 'characters' &&
        m.characterId &&
        m.characterId !== 'unassigned' &&
        !m.locked
      ) {
        map[m.characterId] = m;
      }
    }
    return map;
  }, [activeMods]);

  const matchesFilters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (m: ModItem) => {
      if (selectedCharId === 'unassigned') {
        if (m.characterId && m.characterId !== 'unassigned') return false;
      } else if (selectedCharId !== 'all' && m.characterId !== selectedCharId) {
        return false;
      }
      if (!q) return true;
      const char = characterMap[m.characterId];
      const locChar = localizeChar(char);
      return (
        m.name.toLowerCase().includes(q) ||
        m.folderName.toLowerCase().includes(q) ||
        (m.author ?? '').toLowerCase().includes(q) ||
        (char?.name ?? '').toLowerCase().includes(q) ||
        locChar.name.toLowerCase().includes(q) ||
        m.tags.some((tag) => tag.toLowerCase().includes(q))
      );
    };
  }, [selectedCharId, searchQuery, characterMap, localizeChar]);

  const activeToggleMods = useMemo(() => {
    return activeMods.filter(matchesFilters).sort((a, b) => {
      const ac = (a.pakToggles?.length ?? 0) + (a.iniKeybinds?.length ?? 0);
      const bc = (b.pakToggles?.length ?? 0) + (b.iniKeybinds?.length ?? 0);
      if ((ac > 0) !== (bc > 0)) return ac > 0 ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [activeMods, matchesFilters]);

  const filteredMods = useMemo(() => {
    return mods.filter(matchesFilters).sort((a, b) => {
      const aActive = a.enabled && !a.suspendedByMode;
      const bActive = b.enabled && !b.suspendedByMode;
      if (aActive !== bActive) return aActive ? -1 : 1;
      if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [mods, matchesFilters]);

  const handleExpandMod = async (mod: ModItem) => {
    if (expandedModId === mod.id) {
      setExpandedModId(null);
      return;
    }
    setExpandedModId(mod.id);
    if (!inspectedByModId[mod.id] && window.silverium?.inspectModAssets) {
      try {
        const data = await window.silverium.inspectModAssets(mod.id);
        setInspectedByModId((prev) => ({ ...prev, [mod.id]: data }));
      } catch {
        // ignore inspection failure
      }
    }
  };

  const handleTriggerKey = async (mod: ModItem, action: ModToggleAction) => {
    const idKey = `${mod.id}:${action.id}`;
    setBusyKey(idKey);
    try {
      const res = await window.silverium.triggerModToggleKey({
        modId: mod.id,
        key: action.originalKey,
      });
      if (!res?.ok) {
        notify(res?.error || `Could not send ${action.originalKey}`, 'warning');
      } else {
        notify(`${action.label} (${action.originalKey})`, 'success');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveOverride = async (mod: ModItem, actionId: string, customKey: string) => {
    const next = (mod.pakToggles || []).map((a) =>
      a.id === actionId ? { ...a, customKey: customKey || undefined } : a
    );
    await window.silverium.updateModMeta(mod.id, { pakToggles: next });
    await refreshLibrary();
    setEditingOverride(null);
    notify(customKey ? `Override bound: ${customKey}` : 'Override cleared', 'info');
  };

  const handleAddCustomToggle = async (mod: ModItem) => {
    const key = draftKey.trim();
    const label = draftLabel.trim() || `Toggle (${key})`;
    if (!key) return;
    const entry: ModToggleAction = {
      id: `custom-${Date.now().toString(36)}`,
      label,
      originalKey: key,
      kind: /menu|wardrobe|hud|ui/i.test(label) ? 'menu' : 'part',
      source: 'custom',
    };
    const next = [...(mod.pakToggles || []), entry];
    await window.silverium.updateModMeta(mod.id, { pakToggles: next });
    await refreshLibrary();
    setDraftLabel('');
    setDraftKey('');
    setAddingForModId(null);
    notify(`Added "${label}" (${key})`, 'success');
  };

  const handleRemoveToggle = async (mod: ModItem, actionId: string) => {
    const next = (mod.pakToggles || []).filter((a) => a.id !== actionId);
    await window.silverium.updateModMeta(mod.id, { pakToggles: next });
    await refreshLibrary();
  };

  const handleSyncFromGb = async (mod: ModItem) => {
    try {
      await window.silverium.syncModGbControls(mod.id);
      await refreshLibrary();
      notify(`Synced controls for ${mod.name}`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Sync failed', 'error');
    }
  };

  const handleSetConstant = async (
    modId: string,
    fileRelPath: string,
    varName: string,
    value: string
  ) => {
    const key = `${modId}:${varName}`;
    setBusyVar(key);
    try {
      await window.silverium.setModConstantValue({
        modId,
        fileRelPath,
        varName,
        value,
      });
      setInspectedByModId((prev) => {
        const existing = prev[modId];
        if (!existing) return prev;
        return {
          ...prev,
          [modId]: {
            ...existing,
            iniConstants: existing.iniConstants.map((c) =>
              c.fileRelPath === fileRelPath && c.name === varName
                ? { ...c, currentValue: value }
                : c
            ),
          },
        };
      });
      await refreshLibrary();
    } catch (err) {
      notify(
        `Variant toggle failed: ${err instanceof Error ? err.message : String(err)}`,
        'error'
      );
    } finally {
      setBusyVar(null);
    }
  };

  const onSwapMod = async (mod: ModItem, nextEnabled: boolean) => {
    if (swappingModId || busyShield) return;
    setSwappingModId(mod.id);
    try {
      await handleToggleMod(mod.id, nextEnabled);
    } finally {
      setSwappingModId(null);
    }
  };

  const onToggleVanilla = async () => {
    if (busyShield || swappingModId) return;
    setBusyShield(true);
    try {
      await handleToggleVanillaShield();
    } finally {
      setBusyShield(false);
    }
  };

  const onSmartSync = async () => {
    if (busySync || busyShield || swappingModId) return;
    setBusySync(true);
    try {
      await handleSmartReload();
    } finally {
      setBusySync(false);
    }
  };

  const handleClose = () => {
    setCharMenuOpen(false);
    setOpacityOpen(false);
    if (previewMode && onClosePreview) {
      onClosePreview();
    } else {
      void window.silverium?.toggleOverlayWindow?.(false);
    }
  };

  const renderCharAvatar = (char: (typeof characters)[number] | undefined, size = 'h-5 w-5') => {
    if (!char) {
      return (
        <span
          className={`flex ${size} shrink-0 items-center justify-center rounded-full border border-[rgba(212,175,106,0.35)] bg-[#D4AF6A]/12 text-[#D4AF6A]`}
        >
          <Layers className="h-3 w-3" />
        </span>
      );
    }
    const meta = ATTRIBUTE_META[char.attribute] ?? ATTRIBUTE_META.Neutral;
    const loc = localizeChar(char);
    if (char.avatarUrl && !failedAvatars[char.id]) {
      return (
        <img
          src={char.avatarUrl}
          alt={loc.name}
          onError={() => setFailedAvatars((prev) => ({ ...prev, [char.id]: true }))}
          className={`${size} shrink-0 rounded-full border border-[rgba(215,224,242,0.16)] object-cover object-top`}
        />
      );
    }
    return (
      <span
        className={`flex ${size} shrink-0 items-center justify-center rounded-full border font-display text-[9px] font-bold`}
        style={{
          color: meta.color,
          borderColor: meta.borderTint,
          backgroundColor: meta.bgTint,
        }}
      >
        {loc.name.slice(0, 2).toUpperCase()}
      </span>
    );
  };

  const hotkeyLabel = config?.overlayHotkey || '+';
  const unassignedStats = charStats['unassigned'];

  const hudCard = (
    <div
      className="victorian-frame flex h-full w-full flex-col overflow-hidden rounded-[14px] border border-[rgba(212,175,106,0.34)] text-[#ECEFF6] shadow-[0_24px_56px_-14px_rgba(0,0,0,0.92)] backdrop-blur-xl"
      style={{
        backgroundColor: `rgba(13, 14, 18, ${opacity.toFixed(2)})`,
      }}
    >
      {/* Header matching TitleBar.tsx */}
      <div className="drag-region flex items-center justify-between gap-2 border-b border-[rgba(215,224,242,0.08)] bg-[#111318]/92 px-3.5 py-2.5 select-none">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#D4AF6A]/45 bg-[#161820]">
            <img
              src="./icon.png"
              alt="Silverium"
              className="h-6 w-6 rounded-full object-cover"
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate font-display text-[12px] font-semibold tracking-[0.12em] text-[#ECEFF6]">
                SILVERIUM
              </span>
              <span className="rounded border border-[rgba(212,175,106,0.35)] bg-[#D4AF6A]/12 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[#D4AF6A]">
                {hotkeyLabel}
              </span>
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[#9BA3B5]">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  gameStatus.running
                    ? 'animate-pulse bg-[#5CC48A] shadow-[0_0_6px_#5CC48A]'
                    : 'bg-[#5E6576]'
                }`}
              />
              <span className="truncate">
                {gameStatus.running ? 'Game Live' : 'Offline'} •{' '}
                {activeMode === 'safe'
                  ? `${t('modeVanilla')} (${pausedCount} paused)`
                  : `${activeCount} active`}
              </span>
            </div>
          </div>
        </div>

        <div className="no-drag flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={busyShield || swappingModId !== null || (activeMode !== 'safe' && activeCount === 0 && pausedCount === 0)}
            onClick={() => void onToggleVanilla()}
            title={t('vanillaShieldTip')}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-semibold transition disabled:opacity-45 ${
              activeMode === 'safe'
                ? 'border-[#5CC48A]/55 bg-[#5CC48A]/18 text-[#9ef0c0] hover:bg-[#5CC48A]/26'
                : 'border-[rgba(215,224,242,0.12)] bg-[#161820] text-[#9BA3B5] hover:border-[#5CC48A]/45 hover:text-[#9ef0c0]'
            }`}
          >
            {busyShield ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : activeMode === 'safe' ? (
              <RotateCcw className="h-3 w-3" />
            ) : (
              <Shield className="h-3 w-3" />
            )}
            <span>
              {activeMode === 'safe'
                ? `${t('restoreMods')}${pausedCount > 0 ? ` (${pausedCount})` : ''}`
                : t('modeVanilla')}
            </span>
          </button>

          <div className="relative" ref={opacityPopoverRef}>
            <button
              type="button"
              onClick={() => setOpacityOpen((v) => !v)}
              title="Overlay Opacity"
              className={`rounded-lg border p-1.5 transition ${
                opacityOpen
                  ? 'border-[#D4AF6A]/45 bg-[#D4AF6A]/15 text-[#f3d999]'
                  : 'border-transparent text-[#9BA3B5] hover:bg-white/[0.06] hover:text-[#ECEFF6]'
              }`}
            >
              <Sliders className="h-3.5 w-3.5" />
            </button>
            {opacityOpen && (
              <div className="absolute right-0 top-full z-40 mt-2 w-44 rounded-[10px] border border-[rgba(212,175,106,0.34)] bg-[#161820] p-3 shadow-2xl">
                <div className="mb-1.5 flex items-center justify-between text-[10px]">
                  <span className="font-semibold text-[#9BA3B5]">Opacity</span>
                  <span className="font-mono text-[#D4AF6A]">{Math.round(opacity * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.45}
                  max={0.98}
                  step={0.01}
                  value={opacity}
                  onChange={(e) => setOpacity(parseFloat(e.target.value))}
                  onMouseUp={() => void updateConfig({ overlayOpacity: opacity })}
                  onTouchEnd={() => void updateConfig({ overlayOpacity: opacity })}
                  className="h-1 w-full cursor-pointer accent-[#D4AF6A]"
                />
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg p-1.5 text-[#9BA3B5] transition hover:bg-white/[0.06] hover:text-[#ECEFF6]"
            title="Hide Overlay"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="space-y-2 border-b border-[rgba(215,224,242,0.07)] bg-[#14161E]/85 px-3.5 py-2.5">
        {activeMode === 'safe' && (
          <div className="flex items-center justify-between gap-2 rounded-[10px] border border-[#5CC48A]/35 bg-[#5CC48A]/10 px-2.5 py-1.5 text-[11px]">
            <span className="truncate font-medium text-[#9ef0c0]">
              {t('modeVanilla')} active • {pausedCount} paused
            </span>
            <button
              type="button"
              disabled={busyShield || swappingModId !== null}
              onClick={() => void onToggleVanilla()}
              className="shrink-0 rounded-md border border-[#5CC48A]/50 bg-[#5CC48A]/20 px-2 py-0.5 text-[10px] font-semibold text-[#c5fad9] transition hover:bg-[#5CC48A]/30 disabled:opacity-50"
            >
              {t('restoreMods')}
            </button>
          </div>
        )}

        {/* Segmented Tabs matching LibraryView / TitleBar */}
        <div className="grid grid-cols-2 gap-1 rounded-[10px] border border-[rgba(215,224,242,0.08)] bg-[#0D0E12] p-0.5">
          <button
            type="button"
            onClick={() => setTab('mods')}
            className={`rounded-[8px] border py-1.5 text-[11px] font-semibold transition ${
              tab === 'mods'
                ? 'border-[#D4AF6A]/40 bg-[#D4AF6A]/15 text-[#f3d999]'
                : 'border-transparent text-[#9BA3B5] hover:text-[#ECEFF6]'
            }`}
          >
            {t('outfitsTab')} ({filteredMods.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('toggles')}
            className={`rounded-[8px] border py-1.5 text-[11px] font-semibold transition ${
              tab === 'toggles'
                ? 'border-[#D4AF6A]/40 bg-[#D4AF6A]/15 text-[#f3d999]'
                : 'border-transparent text-[#9BA3B5] hover:text-[#ECEFF6]'
            }`}
          >
            {t('keyTogglesTab')} ({activeToggleMods.length})
          </button>
        </div>

        {/* Custom In-DOM Character Dropdown + Search */}
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1" ref={charDropdownRef}>
            <button
              type="button"
              onClick={() => setCharMenuOpen((v) => !v)}
              className={`flex h-8 w-full items-center justify-between gap-2 rounded-lg border bg-[#0D0E12] px-2.5 text-xs transition ${
                charMenuOpen
                  ? 'border-[#D4AF6A]/55 text-[#ECEFF6]'
                  : 'border-[rgba(215,224,242,0.1)] text-[#ECEFF6] hover:border-[rgba(215,224,242,0.2)]'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2">
                {renderCharAvatar(selectedChar)}
                <span className="truncate font-medium">
                  {selectedCharId === 'all'
                    ? 'All Characters'
                    : selectedCharId === 'unassigned'
                      ? t('unsorted')
                      : localizeChar(selectedChar).name}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1">
                <span className="font-mono text-[10px] text-[#9BA3B5]">
                  {selectedCharId === 'all'
                    ? mods.length
                    : charStats[selectedCharId]?.total ?? 0}
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-[#9BA3B5] transition-transform ${
                    charMenuOpen ? 'rotate-180 text-[#D4AF6A]' : ''
                  }`}
                />
              </span>
            </button>

            {charMenuOpen && (
              <div className="absolute left-0 right-0 top-full z-30 mt-1.5 max-h-64 overflow-y-auto rounded-[12px] border border-[rgba(212,175,106,0.34)] bg-[#161820] p-1.5 shadow-[0_18px_40px_rgba(0,0,0,0.88)]">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCharId('all');
                    setCharMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition ${
                    selectedCharId === 'all'
                      ? 'bg-[#D4AF6A]/15 text-[#f3d999]'
                      : 'text-[#ECEFF6] hover:bg-white/[0.05]'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {renderCharAvatar(undefined)}
                    <span className="truncate font-medium">All Characters</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className="font-mono text-[10px] text-[#9BA3B5]">
                      {activeCount}/{mods.length}
                    </span>
                    {selectedCharId === 'all' && <Check className="h-3.5 w-3.5 text-[#D4AF6A]" />}
                  </span>
                </button>

                {unassignedStats && unassignedStats.total > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCharId('unassigned');
                      setCharMenuOpen(false);
                    }}
                    className={`mt-0.5 flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition ${
                      selectedCharId === 'unassigned'
                        ? 'bg-[#D4AF6A]/15 text-[#f3d999]'
                        : 'text-[#ECEFF6] hover:bg-white/[0.05]'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[rgba(215,224,242,0.14)] bg-[#0D0E12] text-[9px] text-[#9BA3B5]">
                        ?
                      </span>
                      <span className="truncate font-medium">{t('unsorted')}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      <span className="font-mono text-[10px] text-[#9BA3B5]">
                        {unassignedStats.active}/{unassignedStats.total}
                      </span>
                      {selectedCharId === 'unassigned' && (
                        <Check className="h-3.5 w-3.5 text-[#D4AF6A]" />
                      )}
                    </span>
                  </button>
                )}

                {charsWithMods.length > 0 && (
                  <div className="my-1 border-t border-[rgba(215,224,242,0.07)]" />
                )}

                {charsWithMods.map((c) => {
                  const st = charStats[c.id] ?? { total: 0, active: 0 };
                  const isSel = selectedCharId === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setSelectedCharId(c.id);
                        setCharMenuOpen(false);
                      }}
                      className={`mt-0.5 flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition ${
                        isSel
                          ? 'bg-[#D4AF6A]/15 text-[#f3d999]'
                          : 'text-[#ECEFF6] hover:bg-white/[0.05]'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {renderCharAvatar(c)}
                        <span className="truncate font-medium">{localizeChar(c).name}</span>
                        {st.active > 0 && (
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#5CC48A]" />
                        )}
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        <span className="font-mono text-[10px] text-[#9BA3B5]">
                          {st.active}/{st.total}
                        </span>
                        {isSel && <Check className="h-3.5 w-3.5 text-[#D4AF6A]" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="relative w-[136px] shrink-0">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[#5E6576]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search..."
              className="h-8 w-full rounded-lg border border-[rgba(215,224,242,0.1)] bg-[#0D0E12] pl-6 pr-6 text-[11px] text-[#ECEFF6] outline-none placeholder:text-[#5E6576] focus:border-[#D4AF6A]/55"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#5E6576] hover:text-[#ECEFF6]"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 space-y-2 overflow-y-auto bg-[#0D0E12]/35 p-3">
        {tab === 'mods' ? (
          filteredMods.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-[12px] border border-dashed border-[rgba(212,175,106,0.28)] bg-[#14161E]/70 px-4 py-12 text-center">
              <Sparkles className="h-6 w-6 text-[#D4AF6A]/70" />
              <div className="mt-2 text-xs font-semibold text-[#ECEFF6]">No Matching Mods</div>
              <p className="mt-1 text-[11px] text-[#9BA3B5]">
                Clear your search or choose another character above.
              </p>
            </div>
          ) : (
            filteredMods.map((mod) => {
              const char = characterMap[mod.characterId];
              const locChar = localizeChar(char);
              const attrMeta = char ? ATTRIBUTE_META[char.attribute] : ATTRIBUTE_META.Neutral;
              const fmt = getFormatLabel(mod.format);
              const isExpanded = expandedModId === mod.id;
              const inspected = inspectedByModId[mod.id];
              const constants = inspected?.iniConstants ?? [];
              const toggles = mod.pakToggles || [];
              const iniKbs = mod.iniKeybinds || [];
              const isSwapping = swappingModId === mod.id;
              const isPaused = mod.enabled && Boolean(mod.suspendedByMode);
              const isActive = mod.enabled && !isPaused;
              const activeSibling =
                !mod.enabled &&
                !mod.locked &&
                mod.category === 'characters' &&
                mod.characterId &&
                mod.characterId !== 'unassigned'
                  ? activeCharSkinByCharId[mod.characterId]
                  : undefined;

              const isNsfw =
                /\b(nude|nsfw|18\+|topless|uncensored)\b/i.test(mod.name) ||
                mod.tags.some((tag) => /\b(nude|nsfw|18\+|adult)\b/i.test(tag));
              const shouldBlur = Boolean(
                mod.thumbnailUrl && isNsfw && config?.nsfwMode === 'blur' && !revealedNsfw[mod.id]
              );

              return (
                <div
                  key={mod.id}
                  className={`overflow-hidden rounded-[12px] border transition ${
                    isActive
                      ? 'border-[rgba(212,175,106,0.38)] bg-[#161820]/96 shadow-[0_8px_22px_-12px_rgba(0,0,0,0.85)]'
                      : isPaused
                        ? 'border-[#5CC48A]/28 bg-[#161820]/85'
                        : 'border-[rgba(215,224,242,0.07)] bg-[#12141B]/90 hover:border-[rgba(215,224,242,0.16)]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 p-2">
                    {/* 16:9 mini artwork thumbnail matching ModCard */}
                    <button
                      type="button"
                      onClick={() => {
                        if (shouldBlur) {
                          setRevealedNsfw((prev) => ({ ...prev, [mod.id]: true }));
                        } else {
                          void handleExpandMod(mod);
                        }
                      }}
                      className="relative h-11 w-[72px] shrink-0 overflow-hidden rounded-lg border border-[rgba(215,224,242,0.08)] bg-[#0D0E12]"
                    >
                      {mod.thumbnailUrl ? (
                        <>
                          <img
                            src={mod.thumbnailUrl}
                            alt={mod.name}
                            loading="lazy"
                            className={`h-full w-full object-cover ${
                              !isActive ? 'opacity-65 saturate-75' : ''
                            } ${shouldBlur ? 'nsfw-blur scale-110' : ''}`}
                          />
                          {shouldBlur && (
                            <span className="absolute inset-0 flex items-center justify-center bg-[#0D0E12]/50 text-[#f3d999]">
                              <Eye className="h-3.5 w-3.5" />
                            </span>
                          )}
                        </>
                      ) : (
                        <span
                          className="flex h-full w-full items-center justify-center font-display text-[11px] font-bold"
                          style={{
                            color: attrMeta.color,
                            backgroundImage: `radial-gradient(circle at 50% 35%, ${attrMeta.bgTint}, #0D0E12 80%)`,
                          }}
                        >
                          {char ? locChar.name.slice(0, 2).toUpperCase() : 'SP'}
                        </span>
                      )}
                    </button>

                    {/* Title + Metadata */}
                    <button
                      type="button"
                      onClick={() => void handleExpandMod(mod)}
                      className="flex min-w-0 flex-1 items-center gap-1 text-left"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[12px] font-semibold text-[#ECEFF6]">
                            {mod.name}
                          </span>
                          {mod.version && (
                            <span className="shrink-0 rounded border border-[rgba(215,224,242,0.1)] bg-[#0D0E12] px-1 font-mono text-[9px] text-[#9BA3B5]">
                              {mod.version}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-[#9BA3B5]">
                          <span className={`rounded border px-1 font-mono text-[8.5px] font-semibold ${fmt.cls}`}>
                            {fmt.label}
                          </span>
                          <span className="truncate">{char ? locChar.name : t('unsorted')}</span>
                          {activeSibling && (
                            <span className="text-[#D4AF6A]">• Swaps active</span>
                          )}
                          {isPaused && (
                            <span className="text-[#86efac]">• Paused</span>
                          )}
                        </div>
                      </div>
                      {isExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#D4AF6A]" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#5E6576]" />
                      )}
                    </button>

                    {/* Burnished-Gold Pill Toggle Switch matching ModCard */}
                    <div className="flex shrink-0 items-center pl-1">
                      {isSwapping ? (
                        <span className="flex h-5 w-9 items-center justify-center rounded-full border border-[#D4AF6A]/45 bg-[#D4AF6A]/18 text-[#D4AF6A]">
                          <Loader2 className="h-3 w-3 animate-spin" />
                        </span>
                      ) : (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isActive}
                          disabled={swappingModId !== null || busyShield}
                          onClick={() => void onSwapMod(mod, !mod.enabled)}
                          title={isPaused ? 'Paused in Vanilla' : isActive ? t('turnOff') : t('turnOn')}
                          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                            isActive
                              ? 'bg-[#D4AF6A]'
                              : isPaused
                                ? 'bg-[#5E6576]'
                                : 'bg-[#252834] hover:bg-[#2F3444]'
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[#0D0E12] transition-transform ${
                              mod.enabled ? 'translate-x-[18px]' : 'translate-x-[3px]'
                            }`}
                          />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Expanded Inline Controls */}
                  {isExpanded && (
                    <div className="space-y-2 border-t border-[rgba(215,224,242,0.07)] bg-[#0D0E12]/55 px-3 py-2.5">
                      {toggles.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {toggles.map((action) => {
                            const rowId = `${mod.id}:${action.id}`;
                            return (
                              <button
                                key={action.id}
                                type="button"
                                disabled={busyKey === rowId}
                                onClick={() => void handleTriggerKey(mod, action)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-[rgba(212,175,106,0.3)] bg-[#161820] px-2 py-1 text-[10px] font-medium text-[#ECEFF6] transition hover:border-[#D4AF6A]/60 hover:text-[#f3d999]"
                              >
                                <span className="max-w-[140px] truncate">{action.label}</span>
                                <span className="rounded bg-[#0D0E12] px-1 py-0.5 font-mono text-[9px] font-bold text-[#D4AF6A]">
                                  {action.originalKey}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {iniKbs.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {iniKbs.map((kb) => (
                            <button
                              key={kb.id}
                              type="button"
                              onClick={() =>
                                void window.silverium.triggerModToggleKey({
                                  modId: mod.id,
                                  key: kb.key,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-[rgba(215,224,242,0.1)] bg-[#111318] px-2 py-0.5 text-[10px] text-[#9BA3B5] hover:border-[#D4AF6A]/45 hover:text-[#ECEFF6]"
                            >
                              <Keyboard className="h-2.5 w-2.5 text-[#D4AF6A]" />
                              <span>{kb.section.replace(/^Key_?/i, '') || kb.section}</span>
                              <span className="font-mono text-[#D4AF6A]">{kb.key}</span>
                            </button>
                          ))}
                        </div>
                      )}

                      {constants.length > 0 && (
                        <div className="space-y-1.5">
                          {constants.map((c) => {
                            const opts = c.options.length > 0 ? c.options : ['0', '1'];
                            const key = `${mod.id}:${c.name}`;
                            return (
                              <div key={c.name} className="flex items-center justify-between gap-2">
                                <span className="truncate text-[10px] font-medium text-[#9BA3B5]">
                                  {c.name.replace(/^\$/, '')}
                                </span>
                                <div className="flex flex-wrap gap-1">
                                  {opts.slice(0, 6).map((opt) => (
                                    <button
                                      key={opt}
                                      type="button"
                                      disabled={busyVar === key}
                                      onClick={() =>
                                        void handleSetConstant(mod.id, c.fileRelPath, c.name, opt)
                                      }
                                      className={`rounded border px-1.5 py-0.5 font-mono text-[9px] transition ${
                                        c.currentValue === opt
                                          ? 'border-[#D4AF6A] bg-[#D4AF6A]/20 text-[#f3d999]'
                                          : 'border-[rgba(215,224,242,0.12)] bg-[#111318] text-[#9BA3B5]'
                                      }`}
                                    >
                                      {opt}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {toggles.length === 0 && iniKbs.length === 0 && constants.length === 0 && (
                        <div className="text-[10px] text-[#5E6576]">
                          No outfit hotkeys detected for this mod. Add custom keys in the{' '}
                          <button
                            type="button"
                            onClick={() => setTab('toggles')}
                            className="text-[#D4AF6A] hover:underline"
                          >
                            {t('keyTogglesTab')}
                          </button>{' '}
                          tab.
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )
        ) : activeToggleMods.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-[12px] border border-dashed border-[rgba(212,175,106,0.28)] bg-[#14161E]/70 px-4 py-12 text-center">
            <Keyboard className="h-6 w-6 text-[#D4AF6A]/70" />
            <div className="mt-2 text-xs font-semibold text-[#ECEFF6]">No Active Mods</div>
            <p className="mt-1 text-[11px] leading-relaxed text-[#9BA3B5]">
              Switch to {t('outfitsTab')} to turn on an outfit, then trigger or bind its hotkeys here.
            </p>
          </div>
        ) : (
          activeToggleMods.map((mod) => {
            const char = characterMap[mod.characterId];
            const locChar = localizeChar(char);
            const toggles = mod.pakToggles || [];
            const iniKbs = mod.iniKeybinds || [];
            const isAdding = addingForModId === mod.id;
            const isSwapping = swappingModId === mod.id;

            return (
              <div
                key={mod.id}
                className="space-y-2.5 rounded-[12px] border border-[rgba(212,175,106,0.3)] bg-[#161820]/96 p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[12px] font-semibold text-[#ECEFF6]">
                        {mod.name}
                      </span>
                      {mod.version && (
                        <span className="shrink-0 rounded border border-[rgba(215,224,242,0.1)] bg-[#0D0E12] px-1 font-mono text-[9px] text-[#9BA3B5]">
                          {mod.version}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[10px] text-[#9BA3B5]">
                      {char ? locChar.name : t('unsorted')} • {getFormatLabel(mod.format).label}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {mod.gbModId && (
                      <button
                        type="button"
                        onClick={() => void handleSyncFromGb(mod)}
                        title={t('syncGbControls')}
                        className="rounded-md border border-[rgba(215,224,242,0.1)] bg-[#0D0E12] p-1 text-[#9BA3B5] hover:border-[#D4AF6A]/45 hover:text-[#D4AF6A]"
                      >
                        <RefreshCw className="h-3 w-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setAddingForModId(isAdding ? null : mod.id);
                        setDraftLabel('');
                        setDraftKey('');
                      }}
                      title={t('addToggleKey')}
                      className="rounded-md border border-[rgba(215,224,242,0.1)] bg-[#0D0E12] p-1 text-[#9BA3B5] hover:border-[#D4AF6A]/45 hover:text-[#D4AF6A]"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                    {isSwapping ? (
                      <span className="flex h-5 w-9 items-center justify-center rounded-full border border-[#D4AF6A]/45 bg-[#D4AF6A]/18 text-[#D4AF6A]">
                        <Loader2 className="h-3 w-3 animate-spin" />
                      </span>
                    ) : (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={true}
                        disabled={swappingModId !== null || busyShield}
                        onClick={() => void onSwapMod(mod, false)}
                        title={t('turnOff')}
                        className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full bg-[#D4AF6A] transition-colors hover:brightness-105 disabled:opacity-50"
                      >
                        <span className="inline-block h-3.5 w-3.5 translate-x-[18px] transform rounded-full bg-[#0D0E12]" />
                      </button>
                    )}
                  </div>
                </div>

                {toggles.length > 0 && (
                  <div className="space-y-1.5">
                    {toggles.map((action) => {
                      const rowId = `${mod.id}:${action.id}`;
                      const isEditing = editingOverride === rowId;
                      const isBusy = busyKey === rowId;
                      const isMenu = action.kind === 'menu';
                      return (
                        <div key={action.id} className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleTriggerKey(mod, action)}
                            className={`flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-medium transition ${
                              isMenu
                                ? 'border-[#D4AF6A]/45 bg-[#D4AF6A]/14 text-[#f3d999] hover:bg-[#D4AF6A]/22'
                                : 'border-[rgba(215,224,242,0.1)] bg-[#111318] text-[#ECEFF6] hover:border-[#D4AF6A]/40'
                            }`}
                          >
                            <span className="truncate">{action.label}</span>
                            <span className="shrink-0 rounded bg-[#0D0E12]/85 px-1.5 py-0.5 font-mono text-[9px] font-bold text-[#D4AF6A]">
                              {action.originalKey}
                            </span>
                          </button>

                          {isEditing ? (
                            <input
                              autoFocus
                              type="text"
                              readOnly
                              value={action.customKey || ''}
                              placeholder="Press key"
                              onBlur={() => setEditingOverride(null)}
                              onKeyDown={(e) => {
                                e.preventDefault();
                                const captured = formatCapturedKey(e);
                                if (captured === null) return;
                                void handleSaveOverride(mod, action.id, captured);
                              }}
                              className="w-20 rounded-md border border-[#D4AF6A] bg-[#0D0E12] px-1.5 py-1 text-center font-mono text-[10px] text-[#f3d999] outline-none"
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() => setEditingOverride(rowId)}
                              title={t('overrideKey')}
                              className={`shrink-0 rounded-md border px-1.5 py-1 font-mono text-[9px] transition ${
                                action.customKey
                                  ? 'border-[#5CC48A]/45 bg-[#5CC48A]/14 text-[#86efac]'
                                  : 'border-[rgba(215,224,242,0.09)] bg-[#0D0E12] text-[#5E6576] hover:text-[#D4AF6A]'
                              }`}
                            >
                              {action.customKey || 'Bind'}
                            </button>
                          )}

                          {action.source === 'custom' && (
                            <button
                              type="button"
                              onClick={() => void handleRemoveToggle(mod, action.id)}
                              className="rounded p-1 text-[#5E6576] hover:text-[#E26D6D]"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {iniKbs.length > 0 && (
                  <div className="flex flex-wrap gap-1 border-t border-[rgba(215,224,242,0.06)] pt-1.5">
                    {iniKbs.map((kb) => (
                      <button
                        key={kb.id}
                        type="button"
                        onClick={() =>
                          void window.silverium.triggerModToggleKey({
                            modId: mod.id,
                            key: kb.key,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-[rgba(215,224,242,0.1)] bg-[#111318] px-2 py-0.5 text-[10px] text-[#9BA3B5] hover:border-[#D4AF6A]/45 hover:text-[#ECEFF6]"
                      >
                        <Keyboard className="h-2.5 w-2.5 text-[#D4AF6A]" />
                        <span>{kb.section.replace(/^Key_?/i, '') || kb.section}</span>
                        <span className="font-mono text-[#D4AF6A]">{kb.key}</span>
                      </button>
                    ))}
                  </div>
                )}

                {toggles.length === 0 && iniKbs.length === 0 && !isAdding && (
                  <div className="rounded-lg border border-[rgba(215,224,242,0.06)] bg-[#111318] px-2.5 py-2 text-[10px] text-[#9BA3B5]">
                    No hotkeys detected yet. Click <span className="text-[#D4AF6A]">+</span> to add
                    one{mod.gbModId ? ' or sync from GameBanana.' : '.'}
                  </div>
                )}

                {isAdding && (
                  <div className="flex items-center gap-1.5 border-t border-[rgba(215,224,242,0.06)] pt-2">
                    <input
                      type="text"
                      value={draftLabel}
                      onChange={(e) => setDraftLabel(e.target.value)}
                      placeholder="Label (e.g. Menu)"
                      className="min-w-0 flex-1 rounded-md border border-[rgba(215,224,242,0.12)] bg-[#0D0E12] px-2 py-1 text-[10px] text-[#ECEFF6] outline-none focus:border-[#D4AF6A]"
                    />
                    <input
                      type="text"
                      value={draftKey}
                      onChange={(e) => setDraftKey(e.target.value)}
                      placeholder="F7"
                      className="w-14 rounded-md border border-[rgba(215,224,242,0.12)] bg-[#0D0E12] px-2 py-1 text-center font-mono text-[10px] text-[#f3d999] outline-none focus:border-[#D4AF6A]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleAddCustomToggle(mod)}
                      className="btn-gold rounded-md px-2.5 py-1 text-[10px] font-semibold"
                    >
                      Add
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Footer matching TopBar.tsx */}
      <div className="flex items-center justify-between border-t border-[rgba(215,224,242,0.07)] bg-[#111318]/92 px-3.5 py-2 text-[10px] text-[#5E6576]">
        <span>[{hotkeyLabel}] Toggle Overlay</span>
        <button
          type="button"
          disabled={busySync || busyShield || swappingModId !== null}
          onClick={() => void onSmartSync()}
          title={hasActiveXxmi ? 'Sync active .pak mods and pulse F10' : 'Sync active .pak mods'}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#D4AF6A] transition hover:bg-[#D4AF6A]/15 disabled:opacity-45"
        >
          <RefreshCw className={`h-2.5 w-2.5 ${busySync ? 'animate-spin' : ''}`} />
          <span>{hasActiveXxmi ? t('f10Reload') : t('liveSync')}</span>
        </button>
      </div>
    </div>
  );

  if (previewMode) {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-end bg-black/60 p-6 backdrop-blur-sm"
        onClick={handleClose}
      >
        <div
          className="h-[600px] w-[420px] max-w-full"
          onClick={(e) => e.stopPropagation()}
        >
          {hudCard}
        </div>
      </div>
    );
  }

  return <div className="h-screen w-screen overflow-hidden p-1.5">{hudCard}</div>;
}
