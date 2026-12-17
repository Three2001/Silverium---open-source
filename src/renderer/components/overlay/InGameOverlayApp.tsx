import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Power,
  Sliders,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import type { ModdingMode, ModInspectionData, ModItem } from '../../../shared/types';
import { getLocalizedCharacterName } from '../../../shared/i18n';
import { useApp } from '../../state/AppContext';

interface InGameOverlayAppProps {
  previewMode?: boolean;
  onClosePreview?: () => void;
}

export function InGameOverlayApp({
  previewMode = false,
  onClosePreview,
}: InGameOverlayAppProps) {
  const {
    config,
    updateConfig,
    characters,
    mods,
    gameStatus,
    handleToggleMod,
    handleSetModdingMode,
    handleTriggerReload,
    refreshLibrary,
    notify,
    t,
    tOptional,
  } = useApp();

  const [selectedCharId, setSelectedCharId] = useState<string>('all');
  const [opacity, setOpacity] = useState<number>(() => config?.overlayOpacity ?? 0.9);
  const [expandedModId, setExpandedModId] = useState<string | null>(null);
  const [inspectedByModId, setInspectedByModId] = useState<Record<string, ModInspectionData>>({});
  const [busyVar, setBusyVar] = useState<string | null>(null);

  useEffect(() => {
    if (typeof config?.overlayOpacity === 'number') {
      setOpacity(config.overlayOpacity);
    }
  }, [config?.overlayOpacity]);

  // Ensure transparent window background when running as standalone #overlay BrowserWindow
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
        // Ignore inspection failure inside overlay
      }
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
        t('overlay.variantFailed', {
          error: err instanceof Error ? err.message : String(err),
        }),
        'error'
      );
    } finally {
      setBusyVar(null);
    }
  };

  const handleOpacityChange = (next: number) => {
    setOpacity(next);
  };

  const handleOpacityCommit = () => {
    void updateConfig({ overlayOpacity: opacity });
  };

  const handleClose = () => {
    if (previewMode && onClosePreview) {
      onClosePreview();
    } else {
      void window.silverium?.toggleOverlayWindow?.(false);
    }
  };

  const hotkeyLabel = config?.overlayHotkey || '+';
  const activeCount = mods.filter((m) => m.enabled).length;
  const activeMode: ModdingMode = config?.moddingMode || gameStatus.moddingMode || 'hybrid';

  const cycleMode = () => {
    const order: ModdingMode[] = ['hybrid', 'safe', 'xxmi-only'];
    const next = order[(order.indexOf(activeMode) + 1) % order.length];
    void handleSetModdingMode(next);
  };

  const modeBadge =
    activeMode === 'safe'
      ? {
          label: t('overlay.modeSafe'),
          cls: 'border-[#4ade80]/50 bg-[#4ade80]/18 text-[#86efac]',
        }
      : activeMode === 'xxmi-only'
        ? {
            label: t('overlay.modeXxmi'),
            cls: 'border-[#6ec8f5]/50 bg-[#6ec8f5]/18 text-[#7dd3fc]',
          }
        : {
            label: t('overlay.modeHybrid'),
            cls: 'border-[#e5c17b]/50 bg-[#e5c17b]/18 text-[#e5c17b]',
          };

  const hudCard = (
    <div
      className="victorian-frame flex h-full w-full flex-col overflow-hidden rounded-2xl border border-[#e5c17b]/45 text-[#dfe6f6] shadow-2xl backdrop-blur-xl"
      style={{
        backgroundColor: `rgba(11, 14, 26, ${opacity.toFixed(2)})`,
      }}
    >
      {/* Draggable Header */}
      <div className="drag-region flex items-center justify-between gap-2 border-b border-[#e5c17b]/20 bg-[#090b14]/70 px-3.5 py-2.5 select-none">
        <div className="flex items-center gap-2">
          <img
            src="./icon.png"
            alt="Silverium"
            className="h-6 w-6 rounded-md border border-[#e5c17b]/45 object-cover"
          />
          <div>
            <div className="flex items-center gap-1.5">
              <span className="font-display text-[11px] font-semibold tracking-[0.14em] text-[#e5c17b]">
                {t('overlay.title')}
              </span>
              <span className="rounded border border-[#e5c17b]/35 bg-[#e5c17b]/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[#e5c17b]">
                [{hotkeyLabel}]
              </span>
            </div>
            <div className="text-[10px] text-[#8f9bbd]">
              {t('overlay.statusSummary', {
                count: activeCount,
                status: gameStatus.running ? t('overlay.gameLive') : t('overlay.staged'),
              })}
            </div>
          </div>
        </div>

          <div className="no-drag flex items-center gap-1.5">
            <button
              onClick={cycleMode}
              title={t('overlay.modeTooltip', { mode: modeBadge.label })}
              className={`rounded-md border px-2 py-0.5 font-mono text-[9px] font-bold tracking-wider transition hover:brightness-110 ${modeBadge.cls}`}
            >
              {modeBadge.label}
            </button>
            <button
              onClick={handleClose}
              className="rounded-lg p-1 text-[#8f9bbd] transition hover:bg-white/10 hover:text-[#dfe6f6]"
              title={t('overlay.hideTooltip')}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
      </div>

      {/* Opacity & Character Filter + Pulse F10 */}
      <div className="space-y-2 border-b border-[#dfe6f6]/10 bg-[#0f1324]/60 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Sliders className="h-3.5 w-3.5 shrink-0 text-[#e5c17b]" />
          <span className="text-[10px] text-[#8f9bbd]">{t('overlay.opacity')}</span>
          <input
            type="range"
            min={0.45}
            max={0.98}
            step={0.01}
            value={opacity}
            onChange={(e) => handleOpacityChange(parseFloat(e.target.value))}
            onMouseUp={handleOpacityCommit}
            onTouchEnd={handleOpacityCommit}
            className="h-1 flex-1 cursor-pointer accent-[#e5c17b]"
          />
          <span className="w-8 text-right font-mono text-[10px] text-[#e5c17b]">
            {Math.round(opacity * 100)}%
          </span>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={selectedCharId}
            onChange={(e) => setSelectedCharId(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-[#dfe6f6]/15 bg-[#090b14]/90 px-2.5 py-1.5 text-xs text-[#dfe6f6] outline-none focus:border-[#e5c17b]/50"
          >
            <option value="all">{t('overlay.allMods', { count: mods.length })}</option>
            {charsWithMods.map((c) => (
              <option key={c.id} value={c.id}>
                {getLocalizedCharacterName(c, tOptional).combined}
              </option>
            ))}
          </select>

          <button
            onClick={() => handleTriggerReload()}
            className="btn-gold inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px]"
            title={t('overlay.pulseF10Tooltip')}
          >
            <Zap className="h-3 w-3" />
            {t('overlay.pulseF10')}
          </button>
        </div>
      </div>

      {/* Mod List with Visual Part / Variant Toggles */}
      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {filteredMods.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#e5c17b]/25 bg-[#12172a]/50 px-4 py-10 text-center">
            <Sparkles className="h-6 w-6 text-[#e5c17b]/70" />
            <div className="mt-2 font-display text-xs font-semibold text-[#dfe6f6]">
              {t('overlay.emptyTitle')}
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-[#8f9bbd]">
              {t('overlay.emptyDesc', { hotkey: hotkeyLabel })}
            </p>
          </div>
        ) : (
          filteredMods.map((mod) => {
            const char = characterMap[mod.characterId];
            const isExpanded = expandedModId === mod.id;
            const inspected = inspectedByModId[mod.id];
            const constants = inspected?.iniConstants ?? [];
            const charLabel = char
              ? getLocalizedCharacterName(char, tOptional).combined
              : t('common.unassigned');

            return (
              <div
                key={mod.id}
                className={`rounded-xl border p-2.5 transition ${
                  mod.enabled
                    ? 'border-[#e5c17b]/35 bg-[#141a30]/85'
                    : 'border-[#dfe6f6]/10 bg-[#0f1324]/65'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    onClick={() => handleExpandMod(mod)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    title={t('overlay.expandTooltip')}
                  >
                    {isExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#e5c17b]" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#8f9bbd]" />
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[#dfe6f6]">
                        {mod.name}
                      </div>
                      <div className="truncate text-[10px] text-[#8f9bbd]">
                        {charLabel} • {mod.format.toUpperCase()}
                        {mod.enabled && mod.suspendedByMode
                          ? ` • ${t('overlay.heldByMode')}`
                          : ''}
                      </div>
                    </div>
                  </button>

                  <button
                    onClick={() => handleToggleMod(mod.id, !mod.enabled)}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[10px] font-semibold transition ${
                      mod.enabled
                        ? 'border border-[#4ade80]/40 bg-[#4ade80]/15 text-[#86efac] hover:bg-[#e05263]/20 hover:border-[#e05263]/40 hover:text-[#ff9aa6]'
                        : 'border border-[#dfe6f6]/15 bg-[#090b14]/80 text-[#8f9bbd] hover:border-[#e5c17b]/40 hover:text-[#e5c17b]'
                    }`}
                  >
                    <Power className="h-3 w-3" />
                    {mod.enabled ? t('common.on') : t('common.off')}
                  </button>
                </div>

                {/* Expanded Visual Part / Variant Toggles */}
                {isExpanded && (
                  <div className="mt-2.5 space-y-2 border-t border-[#dfe6f6]/10 pt-2">
                    {constants.length > 0 ? (
                      constants.map((c) => {
                        const opts = c.options.length > 0 ? c.options : ['0', '1'];
                        const key = `${mod.id}:${c.name}`;
                        return (
                          <div key={`${c.fileRelPath}:${c.name}`} className="space-y-1">
                            <div className="flex items-center justify-between text-[10px]">
                              <span className="font-mono text-[#e5c17b]">
                                {c.name.replace(/^\$/, '')}
                              </span>
                              <span className="text-[#8f9bbd]">
                                {c.sectionHint || t('overlay.defaultVariant')}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {opts.map((opt) => {
                                const active = c.currentValue === opt;
                                return (
                                  <button
                                    key={opt}
                                    disabled={busyVar === key}
                                    onClick={() =>
                                      handleSetConstant(mod.id, c.fileRelPath, c.name, opt)
                                    }
                                    className={`rounded-md border px-2 py-0.5 font-mono text-[10px] transition ${
                                      active
                                        ? 'border-[#e5c17b]/60 bg-[#e5c17b]/25 font-semibold text-[#e5c17b]'
                                        : 'border-[#dfe6f6]/12 bg-[#090b14]/80 text-[#8f9bbd] hover:border-[#e5c17b]/35 hover:text-[#dfe6f6]'
                                    }`}
                                  >
                                    {opt}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })
                    ) : mod.iniKeybinds.length > 0 ? (
                      <div className="space-y-1">
                        {mod.iniKeybinds.map((kb) => (
                          <div
                            key={kb.id}
                            className="flex items-center justify-between rounded-md border border-[#dfe6f6]/10 bg-[#090b14]/70 px-2 py-1 text-[10px]"
                          >
                            <span className="truncate font-mono text-[#b8c4e0]">
                              [{kb.section}]
                            </span>
                            <span className="rounded bg-[#e5c17b]/15 px-1.5 py-0.5 font-mono text-[#e5c17b]">
                              {kb.key}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-[10px] text-[#8f9bbd]">
                        {t('overlay.noVariants')}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Footer Hint */}
      <div className="flex items-center justify-between border-t border-[#dfe6f6]/10 bg-[#090b14]/75 px-3.5 py-2 text-[10px] text-[#8f9bbd]">
        <span>{t('overlay.dragHint')}</span>
        <span className="font-mono text-[#e5c17b]">
          {t('overlay.hideHint', { hotkey: hotkeyLabel })}
        </span>
      </div>
    </div>
  );

  if (previewMode) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#06080f]/80 p-8 backdrop-blur-sm">
        <div className="h-[540px] w-[390px]">{hudCard}</div>
      </div>
    );
  }

  return <div className="h-screen w-screen bg-transparent p-1.5">{hudCard}</div>;
}
