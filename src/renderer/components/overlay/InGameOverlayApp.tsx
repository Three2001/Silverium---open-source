import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Keyboard,
  Loader2,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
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

export function InGameOverlayApp({
  previewMode = false,
  onClosePreview,
}: InGameOverlayAppProps) {
  const {
    t,
    config,
    updateConfig,
    characters,
    mods,
    gameStatus,
    handleToggleMod,
    handleSetModdingMode,
    handleToggleVanillaShield,
    handleSmartReload,
    refreshLibrary,
    notify,
  } = useApp();

  const [tab, setTab] = useState<OverlayTab>('mods');
  const [selectedCharId, setSelectedCharId] = useState<string>('all');
  const [opacity, setOpacity] = useState<number>(() => config?.overlayOpacity ?? 0.92);
  const [expandedModId, setExpandedModId] = useState<string | null>(null);
  const [inspectedByModId, setInspectedByModId] = useState<Record<string, ModInspectionData>>({});
  const [busyVar, setBusyVar] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [swappingModId, setSwappingModId] = useState<string | null>(null);
  const [busyShield, setBusyShield] = useState(false);
  const [busySync, setBusySync] = useState(false);
  const [addingForModId, setAddingForModId] = useState<string | null>(null);
  const [draftLabel, setDraftLabel] = useState('');
  const [draftKey, setDraftKey] = useState('');
  const [editingOverride, setEditingOverride] = useState<string | null>(null);

  useEffect(() => {
    if (typeof config?.overlayOpacity === 'number') {
      setOpacity(config.overlayOpacity);
    }
  }, [config?.overlayOpacity]);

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

  const charsWithMods = useMemo(() => {
    const ids = new Set(mods.map((m) => m.characterId).filter(Boolean));
    return characters.filter((c) => ids.has(c.id));
  }, [characters, mods]);

  const activeToggleMods = useMemo(() => {
    return mods
      .filter((m) => m.enabled && !m.suspendedByMode)
      .filter((m) => (selectedCharId === 'all' ? true : m.characterId === selectedCharId))
      .sort((a, b) => {
        const ac = (a.pakToggles?.length ?? 0) + (a.iniKeybinds?.length ?? 0);
        const bc = (b.pakToggles?.length ?? 0) + (b.iniKeybinds?.length ?? 0);
        if ((ac > 0) !== (bc > 0)) return ac > 0 ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [mods, selectedCharId]);

  const filteredMods = useMemo(() => {
    return mods
      .filter((m) => (selectedCharId === 'all' ? true : m.characterId === selectedCharId))
      .sort((a, b) => {
        if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [mods, selectedCharId]);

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

  const handleClose = () => {
    if (previewMode && onClosePreview) {
      onClosePreview();
    } else {
      void window.silverium?.toggleOverlayWindow?.(false);
    }
  };

  const hotkeyLabel = config?.overlayHotkey || '+';
  const activeMods = useMemo(() => mods.filter((m) => m.enabled && !m.suspendedByMode), [mods]);
  const pausedMods = useMemo(() => mods.filter((m) => m.enabled && m.suspendedByMode), [mods]);
  const activeCount = activeMods.length;
  const pausedCount = pausedMods.length;
  const hasActiveXxmi = activeMods.some((m) => m.format === 'xxmi');
  const activeMode: ModdingMode = config?.moddingMode || gameStatus.moddingMode || 'hybrid';

  const activeCharSkinByCharId = useMemo(() => {
    const map: Record<string, ModItem> = {};
    for (const m of activeMods) {
      if (m.category === 'characters' && m.characterId && m.characterId !== 'unassigned' && !m.locked) {
        map[m.characterId] = m;
      }
    }
    return map;
  }, [activeMods]);

  const onSwapMod = async (mod: ModItem, nextEnabled: boolean) => {
    if (swappingModId || busyShield) return;
    setSwappingModId(mod.id);
    try {
      await handleToggleMod(mod.id, nextEnabled);
    } finally {
      setSwappingModId(null);
    }
  };

  const onToggleShield = async () => {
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

  const cycleMode = () => {
    const order: ModdingMode[] = ['hybrid', 'safe', 'xxmi-only'];
    const next = order[(order.indexOf(activeMode) + 1) % order.length];
    void handleSetModdingMode(next);
  };

  const modeBadge =
    activeMode === 'safe'
      ? { label: 'VANILLA', cls: 'border-[#5CC48A]/45 bg-[#5CC48A]/14 text-[#86efac]' }
      : activeMode === 'xxmi-only'
        ? { label: 'XXMI', cls: 'border-[#6ec8f5]/45 bg-[#6ec8f5]/14 text-[#93ddfd]' }
        : { label: 'MODDED', cls: 'border-[#D4AF6A]/45 bg-[#D4AF6A]/15 text-[#f3d999]' };

  const hudCard = (
    <div
      className="flex h-full w-full flex-col overflow-hidden rounded-[14px] border border-[rgba(212,175,106,0.34)] text-[#ECEFF6] shadow-[0_20px_50px_-14px_rgba(0,0,0,0.92)] backdrop-blur-xl"
      style={{
        backgroundColor: `rgba(13, 14, 18, ${opacity.toFixed(2)})`,
      }}
    >
      {/* Header matching main launcher */}
      <div className="drag-region flex items-center justify-between gap-2 border-b border-[rgba(215,224,242,0.08)] bg-[#111318]/90 px-3.5 py-2.5 select-none">
        <div className="flex items-center gap-2 min-w-0">
          <img
            src="./icon.png"
            alt="Silverium"
            className="h-6 w-6 rounded-md border border-[rgba(212,175,106,0.4)] object-cover"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate font-display text-[11px] font-semibold tracking-[0.16em] text-[#D4AF6A]">
                SILVERIUM HUD
              </span>
              <span className="rounded border border-[rgba(212,175,106,0.35)] bg-[#D4AF6A]/12 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[#f3d999]">
                {hotkeyLabel}
              </span>
            </div>
            <div className="text-[10px] text-[#9BA3B5]">
              {activeMode === 'safe'
                ? `${pausedCount} paused`
                : `${activeCount} active`}{' '}
              • {gameStatus.running ? 'Game Live' : 'Offline'}
            </div>
          </div>
        </div>

        <div className="no-drag flex items-center gap-1.5">
          <button
            type="button"
            onClick={cycleMode}
            className={`rounded-md border px-2 py-0.5 font-mono text-[9px] font-bold tracking-wider transition hover:brightness-110 ${modeBadge.cls}`}
          >
            {modeBadge.label}
          </button>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg p-1 text-[#9BA3B5] transition hover:bg-white/[0.06] hover:text-[#ECEFF6]"
            title="Hide In-Game HUD"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Vanilla Shield Banner & Controls */}
      <div className="space-y-2 border-b border-[rgba(215,224,242,0.07)] bg-[#14161E]/80 px-3.5 py-2.5">
        {activeMode === 'safe' ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-[#5CC48A]/40 bg-[#5CC48A]/12 px-2.5 py-1.5">
            <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-[#9ef0c0]">
              <Shield className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                Vanilla Shield ON ({pausedCount} paused)
              </span>
            </div>
            <button
              type="button"
              disabled={busyShield || swappingModId !== null}
              onClick={() => void onToggleShield()}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#5CC48A]/55 bg-[#5CC48A]/20 px-2.5 py-1 text-[10px] font-semibold text-[#c5fad9] transition hover:bg-[#5CC48A]/30 disabled:opacity-50"
            >
              {busyShield ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <RotateCcw className="h-3 w-3" />
              )}
              {t('restoreMods')} ({pausedCount})
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={busyShield || swappingModId !== null || activeCount === 0}
            onClick={() => void onToggleShield()}
            title={t('vanillaShieldTip')}
            className="flex w-full items-center justify-between rounded-lg border border-[rgba(92,196,138,0.28)] bg-[#5CC48A]/8 px-2.5 py-1.5 text-[11px] font-semibold text-[#9ef0c0] transition hover:border-[#5CC48A]/50 hover:bg-[#5CC48A]/15 disabled:opacity-45"
          >
            <span className="inline-flex items-center gap-1.5">
              {busyShield ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Shield className="h-3.5 w-3.5" />
              )}
              {t('vanillaShield')}
            </span>
            <span className="rounded bg-[#0D0E12]/70 px-1.5 py-0.5 font-mono text-[9px] text-[#86efac]">
              {activeCount} → 0
            </span>
          </button>
        )}

        <div className="grid grid-cols-2 gap-1 rounded-lg border border-[rgba(215,224,242,0.08)] bg-[#0D0E12] p-0.5">
          <button
            type="button"
            onClick={() => setTab('mods')}
            className={`rounded-md py-1.5 text-[11px] font-semibold transition ${
              tab === 'mods'
                ? 'bg-[#D4AF6A]/20 text-[#f3d999] shadow-sm'
                : 'text-[#9BA3B5] hover:text-[#ECEFF6]'
            }`}
          >
            {t('outfitsTab')} ({mods.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('toggles')}
            className={`rounded-md py-1.5 text-[11px] font-semibold transition ${
              tab === 'toggles'
                ? 'bg-[#D4AF6A]/20 text-[#f3d999] shadow-sm'
                : 'text-[#9BA3B5] hover:text-[#ECEFF6]'
            }`}
          >
            {t('keyTogglesTab')} ({activeToggleMods.length})
          </button>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={selectedCharId}
            onChange={(e) => setSelectedCharId(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-[rgba(215,224,242,0.1)] bg-[#0D0E12] px-2.5 py-1.5 text-xs text-[#ECEFF6] outline-none focus:border-[#D4AF6A]/55"
          >
            <option value="all">All Characters ({mods.length})</option>
            {charsWithMods.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={busySync || busyShield || swappingModId !== null}
            onClick={() => void onSmartSync()}
            title={hasActiveXxmi ? 'Sync live .PAK packages and pulse F10' : 'Sync live .PAK packages'}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#D4AF6A]/40 bg-[#D4AF6A]/14 px-2.5 py-1.5 text-[11px] font-semibold text-[#f3d999] transition hover:bg-[#D4AF6A]/24 disabled:opacity-45"
          >
            <RefreshCw className={`h-3 w-3 ${busySync ? 'animate-spin' : ''}`} />
            {hasActiveXxmi ? 'F10' : 'Sync'}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <Sliders className="h-3 w-3 shrink-0 text-[#D4AF6A]" />
          <input
            type="range"
            min={0.45}
            max={0.98}
            step={0.01}
            value={opacity}
            onChange={(e) => setOpacity(parseFloat(e.target.value))}
            onMouseUp={() => void updateConfig({ overlayOpacity: opacity })}
            onTouchEnd={() => void updateConfig({ overlayOpacity: opacity })}
            className="h-1 flex-1 cursor-pointer accent-[#D4AF6A]"
          />
          <span className="w-8 text-right font-mono text-[10px] text-[#9BA3B5]">
            {Math.round(opacity * 100)}%
          </span>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
        {tab === 'toggles' ? (
          activeToggleMods.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[rgba(212,175,106,0.28)] bg-[#14161E]/60 px-4 py-10 text-center">
              <Sparkles className="h-6 w-6 text-[#D4AF6A]/70" />
              <div className="mt-2 text-xs font-semibold text-[#ECEFF6]">No Active Mods</div>
              <p className="mt-1 text-[11px] leading-relaxed text-[#9BA3B5]">
                Switch to {t('allModsTab')} to enable an outfit, then trigger or rebind its toggle keys here.
              </p>
            </div>
          ) : (
            activeToggleMods.map((mod) => {
              const char = characterMap[mod.characterId];
              const toggles = mod.pakToggles || [];
              const iniKbs = mod.iniKeybinds || [];
              const isAdding = addingForModId === mod.id;

              return (
                <div
                  key={mod.id}
                  className="rounded-[12px] border border-[rgba(212,175,106,0.26)] bg-[#161820]/95 p-3 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-[#ECEFF6]">
                          {mod.name}
                        </span>
                        {mod.version && (
                          <span className="shrink-0 rounded border border-[rgba(215,224,242,0.12)] bg-[#0D0E12] px-1 py-0.2 font-mono text-[9px] text-[#9BA3B5]">
                            {mod.version}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-[#9BA3B5]">
                        {char?.name ?? 'Unassigned'} • {mod.format.toUpperCase()}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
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
                      <button
                        type="button"
                        disabled={swappingModId !== null || busyShield}
                        onClick={() => void onSwapMod(mod, false)}
                        title={t('turnOff')}
                        className="inline-flex items-center gap-1 rounded-md border border-[#5CC48A]/45 bg-[#5CC48A]/14 px-2 py-0.5 text-[9px] font-semibold text-[#86efac] transition hover:border-[#E26D6D]/50 hover:bg-[#E26D6D]/15 hover:text-[#fca5a5] disabled:opacity-45"
                      >
                        {swappingModId === mod.id ? (
                          <Loader2 className="h-2.5 w-2.5 animate-spin" />
                        ) : (
                          <Power className="h-2.5 w-2.5" />
                        )}
                        {swappingModId === mod.id ? t('swapping') : 'ON'}
                      </button>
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
                              <span className="shrink-0 rounded bg-[#0D0E12]/80 px-1.5 py-0.5 font-mono text-[9px] font-bold text-[#D4AF6A]">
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
                    <div className="flex flex-wrap gap-1 pt-1 border-t border-[rgba(215,224,242,0.06)]">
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
                      No toggle keys detected yet. Click <span className="text-[#D4AF6A]">+</span> to add one
                      {mod.gbModId ? ' or sync from GameBanana.' : '.'}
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
                        className="btn-gold rounded-md px-2 py-1 text-[10px] font-semibold"
                      >
                        Add
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )
        ) : filteredMods.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[rgba(212,175,106,0.28)] bg-[#14161E]/60 px-4 py-10 text-center">
            <Sparkles className="h-6 w-6 text-[#D4AF6A]/70" />
            <div className="mt-2 text-xs font-semibold text-[#ECEFF6]">No Mods Installed</div>
          </div>
        ) : (
          filteredMods.map((mod) => {
            const char = characterMap[mod.characterId];
            const isExpanded = expandedModId === mod.id;
            const inspected = inspectedByModId[mod.id];
            const constants = inspected?.iniConstants ?? [];
            const isSwapping = swappingModId === mod.id;
            const isPaused = mod.enabled && Boolean(mod.suspendedByMode);
            const activeSibling =
              !mod.enabled &&
              !mod.locked &&
              mod.category === 'characters' &&
              mod.characterId &&
              mod.characterId !== 'unassigned'
                ? activeCharSkinByCharId[mod.characterId]
                : undefined;

            return (
              <div
                key={mod.id}
                className={`rounded-xl border p-2.5 transition ${
                  isPaused
                    ? 'border-amber-400/30 bg-[#161820]/85'
                    : mod.enabled
                      ? 'border-[rgba(212,175,106,0.34)] bg-[#161820]/95'
                      : 'border-[rgba(215,224,242,0.08)] bg-[#111318]/85'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void handleExpandMod(mod)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                  >
                    {isExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#D4AF6A]" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#9BA3B5]" />
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[#ECEFF6]">
                        {mod.name}
                        {mod.version ? ` ${mod.version}` : ''}
                      </div>
                      <div className="truncate text-[10px] text-[#9BA3B5]">
                        {char?.name ?? 'Unassigned'} • {mod.format.toUpperCase()}
                        {activeSibling ? ` • Swaps active` : ''}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={swappingModId !== null || busyShield}
                    onClick={() => void onSwapMod(mod, !mod.enabled)}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[10px] font-semibold transition disabled:opacity-50 ${
                      isSwapping
                        ? 'border border-[#D4AF6A]/45 bg-[#D4AF6A]/18 text-[#f3d999]'
                        : isPaused
                          ? 'border border-amber-400/40 bg-amber-400/12 text-amber-200'
                          : mod.enabled
                            ? 'border border-[#5CC48A]/45 bg-[#5CC48A]/15 text-[#86efac]'
                            : 'border border-[rgba(215,224,242,0.12)] bg-[#0D0E12] text-[#9BA3B5] hover:border-[#D4AF6A]/45 hover:text-[#D4AF6A]'
                    }`}
                  >
                    {isSwapping ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Power className="h-3 w-3" />
                    )}
                    {isSwapping
                      ? t('swapping')
                      : isPaused
                        ? 'PAUSED'
                        : mod.enabled
                          ? 'ON'
                          : 'OFF'}
                  </button>
                </div>

                {isExpanded && constants.length > 0 && (
                  <div className="mt-2.5 space-y-2 border-t border-[rgba(215,224,242,0.08)] pt-2">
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
                                    : 'border-[rgba(215,224,242,0.12)] bg-[#0D0E12] text-[#9BA3B5]'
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
              </div>
            );
          })
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between border-t border-[rgba(215,224,242,0.07)] bg-[#111318]/90 px-3.5 py-2 text-[10px] text-[#5E6576]">
        <span>[{hotkeyLabel}] HUD • Live .PAK Swap & Vanilla Shield</span>
        <span>Silverium</span>
      </div>
    </div>
  );

  if (previewMode) {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-end bg-black/55 p-6 backdrop-blur-sm"
        onClick={handleClose}
      >
        <div
          className="h-[560px] w-[400px] max-w-full"
          onClick={(e) => e.stopPropagation()}
        >
          {hudCard}
        </div>
      </div>
    );
  }

  return <div className="h-screen w-screen overflow-hidden p-1.5">{hudCard}</div>;
}
