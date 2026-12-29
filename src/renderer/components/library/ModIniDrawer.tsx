import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpCircle,
  BookOpen,
  Box,
  ChevronDown,
  ChevronUp,
  FolderOpen,
  History,
  ImagePlus,
  Keyboard,
  Loader2,
  Lock,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Star,
  Trash2,
  Unlock,
  Wrench,
  X,
} from 'lucide-react';
import type {
  CharacterDef,
  InstalledModOverview,
  ModClash,
  ModItem,
  ModToggleAction,
} from '../../../shared/types';
import { useApp } from '../../state/AppContext';

interface ModIniDrawerProps {
  mod: ModItem | null;
  character?: CharacterDef;
  allCharacters?: CharacterDef[];
  modClashes?: ModClash[];
  onOpenViewer?: (mod: ModItem) => void;
  onOpenClash?: (mod: ModItem) => void;
  onAutoFix?: (mod: ModItem) => void;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function ModIniDrawer({
  mod,
  character,
  allCharacters = [],
  modClashes = [],
  onOpenViewer,
  onOpenClash,
  onAutoFix,
  onClose,
}: ModIniDrawerProps) {
  const {
    t,
    localizeChar,
    updatingModIds,
    openModDetailModal,
    handleUpdateInstalledMod,
    handleToggleMod,
    refreshLibrary,
    handleTriggerReload,
    notify,
  } = useApp();

  const [draftKeys, setDraftKeys] = useState<Record<string, { key: string; activeValue?: string }>>(
    {}
  );
  const [metaName, setMetaName] = useState('');
  const [metaVersion, setMetaVersion] = useState('');
  const [metaNotes, setMetaNotes] = useState('');
  const [savingMeta, setSavingMeta] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncingGb, setSyncingGb] = useState(false);
  const [overview, setOverview] = useState<InstalledModOverview | null>(null);
  const [descExpanded, setDescExpanded] = useState(false);
  const [newToggleLabel, setNewToggleLabel] = useState('');
  const [newToggleKey, setNewToggleKey] = useState('');
  const [capturingOverrideId, setCapturingOverrideId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!mod) {
      setOverview(null);
      return;
    }
    const initial: Record<string, { key: string; activeValue?: string }> = {};
    for (const kb of mod.iniKeybinds) {
      initial[kb.id] = { key: kb.key, activeValue: kb.activeValue };
    }
    setDraftKeys(initial);
    setMetaName(mod.name || '');
    setMetaVersion(mod.version || '');
    setMetaNotes(mod.notes || '');
    setDescExpanded(false);

    let cancelled = false;
    window.silverium
      ?.getInstalledModOverview?.(mod.id)
      .then((res) => {
        if (!cancelled) setOverview(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [mod]);

  if (!mod) return null;

  const locChar = localizeChar(character);
  const metaDirty =
    metaName.trim() !== (mod.name || '') ||
    metaVersion.trim() !== (mod.version || '') ||
    metaNotes.trim() !== (mod.notes || '');

  const handleSaveMeta = async () => {
    const cleanName = metaName.trim() || mod.name;
    setSavingMeta(true);
    try {
      await window.silverium.updateModMeta(mod.id, {
        name: cleanName,
        version: metaVersion.trim() || undefined,
        notes: metaNotes.trim() || undefined,
      });
      await refreshLibrary();
      notify(`${t('save')}: ${cleanName}`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save mod metadata', 'error');
    } finally {
      setSavingMeta(false);
    }
  };

  const handleSyncGbControls = async () => {
    if (!mod.gbModId) return;
    setSyncingGb(true);
    try {
      await window.silverium.syncModGbControls(mod.id);
      await refreshLibrary();
      notify(`Synced controls for ${mod.name}`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to sync from GameBanana', 'error');
    } finally {
      setSyncingGb(false);
    }
  };

  const handleTriggerPakKey = async (action: ModToggleAction) => {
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
      notify(err instanceof Error ? err.message : 'Failed to trigger toggle key', 'error');
    }
  };

  const handleSavePakOverride = async (actionId: string, customKey: string) => {
    const next = (mod.pakToggles || []).map((a) =>
      a.id === actionId ? { ...a, customKey: customKey || undefined } : a
    );
    await window.silverium.updateModMeta(mod.id, { pakToggles: next });
    await refreshLibrary();
    setCapturingOverrideId(null);
    notify(customKey ? `Override key set: ${customKey}` : 'Override cleared', 'info');
  };

  const handleAddPakToggle = async () => {
    const key = newToggleKey.trim();
    if (!key) return;
    const label = newToggleLabel.trim() || `Toggle (${key})`;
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
    setNewToggleLabel('');
    setNewToggleKey('');
    notify(`Added "${label}" (${key})`, 'success');
  };

  const handleRemovePakToggle = async (actionId: string) => {
    const next = (mod.pakToggles || []).filter((a) => a.id !== actionId);
    await window.silverium.updateModMeta(mod.id, { pakToggles: next });
    await refreshLibrary();
  };

  const handleSaveKeybind = async (kbId: string) => {
    const kb = mod.iniKeybinds.find((item) => item.id === kbId);
    const draft = draftKeys[kbId];
    if (!kb || !draft) return;

    setSavingId(kbId);
    try {
      await window.silverium.saveModIniBinding({
        modId: mod.id,
        fileRelPath: kb.fileRelPath,
        section: kb.section,
        key: draft.key.trim() || kb.key,
        activeValue: draft.activeValue,
      });
      await refreshLibrary();
      await handleTriggerReload();
      notify(`${t('save')}: [${kb.section}]`, 'success');
    } catch (err) {
      notify(
        `Failed to save hotkey: ${err instanceof Error ? err.message : String(err)}`,
        'error'
      );
    } finally {
      setSavingId(null);
    }
  };

  const handleThumbnailFile = (file: File) => {
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        await window.silverium.setModThumbnail(mod.id, reader.result);
        await refreshLibrary();
        notify(`${t('setCover')}: ${mod.name}`, 'success');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleReassign = async (charId: string) => {
    try {
      await window.silverium.assignModCharacter(mod.id, charId);
      await refreshLibrary();
      notify(`${mod.name}`, 'success');
    } catch (err) {
      notify(`Move failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const handleSelectAsiVariant = async (variant: string) => {
    if (variant === mod.selectedAsiVariant) return;
    setBusy(true);
    try {
      await window.silverium.updateModMeta(mod.id, { selectedAsiVariant: variant });
      await refreshLibrary();
      notify(`Switched ${mod.name} variant to "${variant}".`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to switch plugin variant', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleLock = async () => {
    await window.silverium.updateModMeta(mod.id, { locked: !mod.locked });
    await refreshLibrary();
  };

  const handleToggleFavorite = async () => {
    await window.silverium.updateModMeta(mod.id, { favorite: !mod.favorite });
    await refreshLibrary();
  };

  const handleBackupSnapshot = async () => {
    setBusy(true);
    try {
      if (mod.hasBackup) {
        await window.silverium.restoreRollbackBackup(mod.id);
        notify(`${t('restoreBackup')}: ${mod.name}`, 'success');
      } else {
        await window.silverium.createRollbackBackup(mod.id);
        notify(`${t('saveBackup')}: ${mod.name}`, 'success');
      }
      await refreshLibrary();
    } catch (err) {
      notify(`Backup failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (mod.locked) {
      notify('Locked', 'warning');
      return;
    }
    setBusy(true);
    try {
      await window.silverium.deleteMod(mod.id);
      await refreshLibrary();
      notify(`${t('deleteMod')}: ${mod.name}`, 'info');
      onClose();
    } catch (err) {
      notify(`Delete failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
      onClick={onClose}
    >
      <aside
        className="flex h-full w-full max-w-[400px] flex-col border-l border-[rgba(var(--accent-rgb),0.28)] bg-[var(--bg-surface)]/80 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleThumbnailFile(f);
            e.target.value = '';
          }}
        />

        {/* Top Drawer Bar */}
        <div className="flex items-center justify-between border-b border-[rgba(215,224,242,0.07)] bg-[#111318] px-4 py-3">
          <div className="min-w-0">
            <span className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[var(--brass-accent)]">
              {t('modInspector')}
            </span>
            <h2 className="truncate text-sm font-semibold text-[#ECEFF6]">{mod.name}</h2>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleToggleFavorite}
              className="rounded-lg p-1.5 text-[#9BA3B5] hover:bg-white/[0.05] hover:text-[var(--brass-accent)]"
            >
              <Star
                className={`h-4 w-4 ${mod.favorite ? 'fill-[#D4AF6A] text-[var(--brass-accent)]' : ''}`}
              />
            </button>
            <button
              type="button"
              onClick={handleToggleLock}
              className="rounded-lg p-1.5 text-[#9BA3B5] hover:bg-white/[0.05] hover:text-[var(--brass-accent)]"
            >
              {mod.locked ? (
                <Lock className="h-4 w-4 text-[var(--brass-accent)]" />
              ) : (
                <Unlock className="h-4 w-4" />
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-[#9BA3B5] hover:bg-white/[0.05] hover:text-[#ECEFF6]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Inspector Content */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          <div className="relative aspect-[16/9] w-full overflow-hidden rounded-[12px] border border-[rgba(215,224,242,0.09)] bg-[var(--bg-rail)]/90">
            {mod.thumbnailUrl ? (
              <img src={mod.thumbnailUrl} alt={mod.name} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-xs text-[#5E6576]">
                {locChar.name}
              </div>
            )}

            <div className="absolute inset-x-2.5 bottom-2.5 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#0D0E12]/85 px-2.5 py-1.5 text-[11px] font-medium text-[#ECEFF6] backdrop-blur-md hover:border-[rgba(var(--accent-rgb),0.5)]"
              >
                <ImagePlus className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
                <span>{t('setCover')}</span>
              </button>

              {onOpenViewer && (
                <button
                  type="button"
                  onClick={() => onOpenViewer(mod)}
                  className="btn-gold inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px]"
                >
                  <Box className="h-3.5 w-3.5" />
                  <span>{t('open3dViewer')}</span>
                </button>
              )}
            </div>
          </div>

          {/* Update Available Callout */}
          {mod.updateAvailable && (
            <div className="rounded-[10px] border border-[rgba(var(--accent-rgb),0.55)] bg-[rgba(var(--accent-rgb),0.14)] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent-bright)]">
                  <ArrowUpCircle className="h-4 w-4 text-[var(--brass-accent)]" />
                  <span>{t('updateAvailable')}</span>
                </span>
                {mod.updateAvailable.latestVersion && (
                  <span className="rounded bg-[#0D0E12]/70 px-1.5 py-0.5 font-mono text-[10px] text-[var(--accent-bright)]">
                    {mod.updateAvailable.latestVersion}
                  </span>
                )}
              </div>
              <div className="truncate text-[11px] text-[#ECEFF6]/80">
                {mod.updateAvailable.fileName}
              </div>
              <button
                type="button"
                disabled={Boolean(updatingModIds[mod.id])}
                onClick={() =>
                  void handleUpdateInstalledMod(mod.id, mod.updateAvailable?.fileId)
                }
                className="btn-gold inline-flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs disabled:opacity-60"
              >
                {updatingModIds[mod.id] ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>{t('updatingMod')}</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>{t('updateModNow')}</span>
                  </>
                )}
              </button>
            </div>
          )}

          {/* Full Discovery-Style Mod Page Trigger */}
          <button
            type="button"
            onClick={() => openModDetailModal({ installedModId: mod.id, modId: mod.gbModId })}
            className="btn-obsidian flex w-full items-center justify-center gap-2 rounded-lg py-2 text-xs font-medium hover:!border-[rgba(var(--accent-rgb),0.45)]"
          >
            <BookOpen className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
            <span>{t('viewModPage')}</span>
          </button>

          {/* Inline Description & README Preview */}
          {(overview?.descriptionHtml || overview?.readmeText) && (
            <div className="rounded-[12px] border border-[rgba(215,224,242,0.07)] bg-[var(--bg-surface)]/88 overflow-hidden">
              <button
                type="button"
                onClick={() => setDescExpanded((v) => !v)}
                className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-semibold text-[#ECEFF6] hover:bg-white/[0.02]"
              >
                <span className="flex items-center gap-2">
                  <BookOpen className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
                  <span>{t('modDescription')}</span>
                </span>
                {descExpanded ? (
                  <ChevronUp className="h-3.5 w-3.5 text-[#9BA3B5]" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-[#9BA3B5]" />
                )}
              </button>
              {descExpanded && (
                <div className="max-h-48 overflow-y-auto border-t border-[rgba(215,224,242,0.06)] px-3.5 py-2.5 text-[11px] leading-relaxed text-[#ECEFF6]/80 whitespace-pre-wrap break-words">
                  {(overview.readmeText ||
                    (overview.descriptionHtml || '')
                      .replace(/<br\s*\/?>/gi, '\n')
                      .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
                      .replace(/<[^>]+>/g, '')
                      .replace(/&nbsp;/gi, ' ')
                      .replace(/&amp;/gi, '&')
                      .trim()
                  ).slice(0, 2400)}
                </div>
              )}
            </div>
          )}

          {/* Conflict Alert */}
          {modClashes.length > 0 && onOpenClash && (
            <button
              type="button"
              onClick={() => onOpenClash(mod)}
              className="flex w-full items-center justify-between rounded-[10px] border border-[#E26D6D]/45 bg-[#E26D6D]/12 px-3.5 py-2.5 text-xs font-medium text-[#fda4af] hover:bg-[#E26D6D]/20"
            >
              <span className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-[#E26D6D]" />
                <span>
                  {t('conflictWord')} ({modClashes.length})
                </span>
              </span>
              <span className="underline">{t('inspect')}</span>
            </button>
          )}

          {/* Enable Toggle + Character Assignment */}
          <div className="rounded-[12px] border border-[rgba(215,224,242,0.07)] bg-[var(--bg-surface)]/88 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs font-semibold text-[#ECEFF6]">{t('modStatus')}</div>
                <div className="text-[11px] text-[#9BA3B5]">
                  {mod.format.toUpperCase()} • {formatBytes(mod.sizeBytes)}
                  {mod.author ? ` • ${mod.author}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleToggleMod(mod.id, !mod.enabled)}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                  mod.enabled
                    ? 'border border-[rgba(215,224,242,0.14)] bg-[var(--bg-elevated)]/90 text-[#ECEFF6] hover:border-[#E26D6D]/50 hover:text-[#fda4af]'
                    : 'btn-gold'
                }`}
              >
                {mod.enabled ? t('turnOff') : t('turnOn')}
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 pt-2 border-t border-[rgba(215,224,242,0.06)]">
              <div className="min-w-0">
                <div className="text-xs font-medium text-[#ECEFF6]">{t('stackWithOthers')}</div>
                <div className="text-[10px] text-[#9BA3B5]">{t('stackWithOthersHint')}</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(mod.allowStack)}
                onClick={async () => {
                  await window.silverium.updateModMeta(mod.id, { allowStack: !mod.allowStack });
                  await refreshLibrary();
                }}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                  mod.allowStack ? 'bg-[#5CC48A]' : 'bg-[#252834]'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[var(--bg-rail)]/90 transition-transform ${
                    mod.allowStack ? 'translate-x-[18px]' : 'translate-x-[3px]'
                  }`}
                />
              </button>
            </div>

            {allCharacters.length > 0 && (
              <label className="block pt-2 border-t border-[rgba(215,224,242,0.06)]">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[#5E6576]">
                  {t('assignedChar')}
                </span>
                <select
                  value={mod.characterId || 'unassigned'}
                  onChange={(e) => handleReassign(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[rgba(215,224,242,0.1)] bg-[var(--bg-rail)]/90 px-2.5 py-1.5 text-xs text-[#ECEFF6] outline-none focus:border-[var(--brass-accent)]"
                >
                  <option value="unassigned">{t('unsorted')}</option>
                  {allCharacters
                    .filter((c) => c.id !== 'unassigned')
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {localizeChar(c).name}
                      </option>
                    ))}
                </select>
              </label>
            )}

            {mod.format === 'win64-asi' && (
              <div className="pt-2 border-t border-[rgba(215,224,242,0.06)] space-y-2">
                {mod.asiVariants && mod.asiVariants.length > 1 && (
                  <div className="space-y-1.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--brass-accent)]">
                      ASI / DLL Variant
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {mod.asiVariants.map((variant) => {
                        const active =
                          (mod.selectedAsiVariant || mod.asiVariants![0]) === variant;
                        return (
                          <button
                            key={variant}
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSelectAsiVariant(variant)}
                            className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                              active
                                ? 'border-[rgba(var(--accent-rgb),0.6)] bg-[rgba(var(--accent-rgb),0.18)] text-[var(--accent-bright)]'
                                : 'border-[rgba(215,224,242,0.1)] bg-[var(--bg-rail)]/90 text-[#9BA3B5] hover:border-[rgba(var(--accent-rgb),0.35)] hover:text-[#ECEFF6]'
                            }`}
                          >
                            {variant}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {mod.deployedFiles && mod.deployedFiles.length > 0 && (
                  <div className="space-y-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[#5E6576]">
                      Staged Plugin Files ({mod.deployedFiles.length})
                    </span>
                    <div className="rounded-lg border border-[rgba(215,224,242,0.06)] bg-[var(--bg-rail)]/90 px-2.5 py-1.5 space-y-0.5">
                      {mod.deployedFiles.map((filePath) => {
                        const parts = filePath.split(/[\\/]/);
                        const shortPath = parts.slice(-2).join('/');
                        return (
                          <div
                            key={filePath}
                            title={filePath}
                            className="truncate font-mono text-[10px] text-[#9BA3B5]"
                          >
                            {shortPath}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Quick File & Safety Actions */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => window.silverium.openPath(mod.sourcePath)}
              className="btn-obsidian inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium"
            >
              <FolderOpen className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
              <span>{t('openFolder')}</span>
            </button>

            {onAutoFix && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onAutoFix(mod)}
                className="btn-obsidian inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium"
              >
                <Wrench className="h-3.5 w-3.5 text-[#5CC48A]" />
                <span>{t('repairMod')}</span>
              </button>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={handleBackupSnapshot}
              className="btn-obsidian inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium"
            >
              {mod.hasBackup ? (
                <RotateCcw className="h-3.5 w-3.5 text-[#5CC48A]" />
              ) : (
                <History className="h-3.5 w-3.5 text-[#9BA3B5]" />
              )}
              <span>{mod.hasBackup ? t('restoreBackup') : t('saveBackup')}</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={handleDelete}
              className="btn-obsidian inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium hover:!border-[#E26D6D]/50 hover:!text-[#fda4af]"
            >
              <Trash2 className="h-3.5 w-3.5 text-[#E26D6D]" />
              <span>{t('deleteMod')}</span>
            </button>
          </div>

          {/* Identity, Rename & Multi-Version Editor */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSaveMeta();
            }}
            className="rounded-[12px] border border-[rgba(215,224,242,0.07)] bg-[var(--bg-surface)]/88 p-3.5 space-y-2.5"
          >
            <div className="grid grid-cols-[1fr_92px] gap-2">
              <label className="block">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[#5E6576]">
                  {t('modDisplayName')}
                </span>
                <input
                  type="text"
                  value={metaName}
                  onChange={(e) => setMetaName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[rgba(215,224,242,0.1)] bg-[var(--bg-rail)]/90 px-2.5 py-1.5 text-xs text-[#ECEFF6] outline-none focus:border-[var(--brass-accent)]"
                />
              </label>
              <label className="block">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[#5E6576]">
                  {t('modVersionTag')}
                </span>
                <input
                  type="text"
                  value={metaVersion}
                  onChange={(e) => setMetaVersion(e.target.value)}
                  placeholder="v1.0"
                  className="mt-1 w-full rounded-lg border border-[rgba(215,224,242,0.1)] bg-[var(--bg-rail)]/90 px-2 py-1.5 font-mono text-xs text-[var(--accent-bright)] outline-none placeholder:text-[#5E6576] focus:border-[var(--brass-accent)]"
                />
              </label>
            </div>
            <div className="flex items-end gap-2">
              <label className="block flex-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[#5E6576]">
                  {t('modNotes')}
                </span>
                <input
                  type="text"
                  value={metaNotes}
                  onChange={(e) => setMetaNotes(e.target.value)}
                  placeholder="Variant note, changelog, or reminder..."
                  className="mt-1 w-full rounded-lg border border-[rgba(215,224,242,0.1)] bg-[var(--bg-rail)]/90 px-2.5 py-1.5 text-xs text-[#ECEFF6] outline-none placeholder:text-[#5E6576] focus:border-[var(--brass-accent)]"
                />
              </label>
              <button
                type="submit"
                disabled={!metaDirty || savingMeta}
                className={`inline-flex h-[32px] shrink-0 items-center gap-1 rounded-lg px-3 text-xs font-semibold transition ${
                  metaDirty
                    ? 'btn-gold'
                    : 'border border-[rgba(215,224,242,0.08)] bg-[#111318] text-[#5E6576] cursor-not-allowed'
                }`}
              >
                <Save className="h-3 w-3" />
                <span>{savingMeta ? '...' : t('save')}</span>
              </button>
            </div>
          </form>

          {/* Universal In-Game Toggles (.PAK & Creator Menus) */}
          <div className="space-y-2.5 pt-2 border-t border-[rgba(215,224,242,0.07)]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Keyboard className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
                <span className="text-xs font-semibold text-[#ECEFF6]">
                  Universal Toggles ({mod.pakToggles?.length ?? 0})
                </span>
              </div>
              {mod.gbModId && (
                <button
                  type="button"
                  disabled={syncingGb}
                  onClick={() => void handleSyncGbControls()}
                  className="btn-obsidian inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-medium"
                >
                  <RefreshCw className={`h-3 w-3 text-[var(--brass-accent)] ${syncingGb ? 'animate-spin' : ''}`} />
                  <span>Sync GB</span>
                </button>
              )}
            </div>

            {(mod.pakToggles?.length ?? 0) > 0 && (
              <div className="space-y-1.5">
                {(mod.pakToggles || []).map((action) => {
                  const capturing = capturingOverrideId === action.id;
                  return (
                    <div
                      key={action.id}
                      className="flex items-center gap-1.5 rounded-[10px] border border-[rgba(215,224,242,0.07)] bg-[var(--bg-surface)]/88 p-2"
                    >
                      <button
                        type="button"
                        onClick={() => void handleTriggerPakKey(action)}
                        title="Send toggle key to Silver Palace"
                        className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-md border border-[rgba(var(--accent-rgb),0.3)] bg-[#111318] px-2.5 py-1 text-left text-[11px] text-[#ECEFF6] hover:border-[var(--brass-accent)]"
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <Play className="h-2.5 w-2.5 shrink-0 text-[var(--brass-accent)]" />
                          <span className="truncate">{action.label}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[10px] font-bold text-[var(--brass-accent)]">
                          {action.originalKey}
                        </span>
                      </button>

                      {capturing ? (
                        <input
                          autoFocus
                          readOnly
                          type="text"
                          placeholder="Press key"
                          onBlur={() => setCapturingOverrideId(null)}
                          onKeyDown={(e) => {
                            e.preventDefault();
                            const k = e.key;
                            if (k === 'Control' || k === 'Shift' || k === 'Alt' || k === 'Meta') return;
                            if (k === 'Backspace' || k === 'Delete') {
                              void handleSavePakOverride(action.id, '');
                              return;
                            }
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
                            void handleSavePakOverride(action.id, [...mods, base].join('+'));
                          }}
                          className="w-20 rounded-md border border-[var(--brass-accent)] bg-[var(--bg-rail)]/90 px-1.5 py-1 text-center font-mono text-[10px] text-[var(--accent-bright)] outline-none"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => setCapturingOverrideId(action.id)}
                          title={t('overrideKey')}
                          className={`shrink-0 rounded-md border px-2 py-1 font-mono text-[10px] transition ${
                            action.customKey
                              ? 'border-[#5CC48A]/45 bg-[#5CC48A]/14 text-[#86efac]'
                              : 'border-[rgba(215,224,242,0.09)] bg-[var(--bg-rail)]/90 text-[#9BA3B5] hover:border-[rgba(var(--accent-rgb),0.45)] hover:text-[var(--brass-accent)]'
                          }`}
                        >
                          {action.customKey || 'Rebind'}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleRemovePakToggle(action.id)}
                        className="rounded p-1 text-[#5E6576] hover:text-[#E26D6D]"
                        title="Remove toggle"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newToggleLabel}
                onChange={(e) => setNewToggleLabel(e.target.value)}
                placeholder="Label (e.g. Royal Menu)"
                className="min-w-0 flex-1 rounded-lg border border-[rgba(215,224,242,0.1)] bg-[var(--bg-rail)]/90 px-2.5 py-1.5 text-[11px] text-[#ECEFF6] outline-none focus:border-[var(--brass-accent)]"
              />
              <input
                type="text"
                value={newToggleKey}
                onChange={(e) => setNewToggleKey(e.target.value)}
                placeholder="F7"
                className="w-16 rounded-lg border border-[rgba(215,224,242,0.1)] bg-[var(--bg-rail)]/90 px-2 py-1.5 text-center font-mono text-[11px] text-[var(--accent-bright)] outline-none focus:border-[var(--brass-accent)]"
              />
              <button
                type="button"
                onClick={() => void handleAddPakToggle()}
                className="btn-obsidian inline-flex h-[30px] shrink-0 items-center gap-1 rounded-lg px-2.5 text-[11px] font-medium"
              >
                <Plus className="h-3 w-3 text-[var(--brass-accent)]" />
                <span>Add</span>
              </button>
            </div>
          </div>

          {/* Inline .INI Keybinds Section */}
          <div className="space-y-2.5 pt-2 border-t border-[rgba(215,224,242,0.07)]">
            <div className="flex items-center gap-2">
              <Keyboard className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
              <span className="text-xs font-semibold text-[#ECEFF6]">
                {t('outfitHotkeys')} ({mod.iniKeybinds.length})
              </span>
            </div>

            {mod.iniKeybinds.length === 0 ? (
              <div className="rounded-[10px] border border-[rgba(215,224,242,0.06)] bg-[#111318] p-4 text-center text-xs text-[#5E6576]">
                {t('noHotkeys')}
              </div>
            ) : (
              mod.iniKeybinds.map((kb) => {
                const draft = draftKeys[kb.id] ?? { key: kb.key, activeValue: kb.activeValue };
                const varEntries = Object.entries(kb.vars || {});
                return (
                  <div
                    key={kb.id}
                    className="rounded-[10px] border border-[rgba(215,224,242,0.07)] bg-[var(--bg-surface)]/88 p-3 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-[var(--brass-accent)]">
                        {kb.section.replace(/^Key_?/i, '') || kb.section}
                      </span>
                      <span className="truncate font-mono text-[10px] text-[#5E6576]">
                        {kb.fileRelPath}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={draft.key}
                        onChange={(e) =>
                          setDraftKeys((prev) => ({
                            ...prev,
                            [kb.id]: { ...draft, key: e.target.value },
                          }))
                        }
                        placeholder="e.g. VK_UP, F2, 8"
                        className="flex-1 rounded-lg border border-[rgba(215,224,242,0.12)] bg-[var(--bg-rail)]/90 px-2.5 py-1.5 font-mono text-xs text-[#ECEFF6] outline-none focus:border-[var(--brass-accent)]"
                      />
                      <button
                        type="button"
                        disabled={savingId === kb.id}
                        onClick={() => handleSaveKeybind(kb.id)}
                        className="btn-gold inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs"
                      >
                        <Save className="h-3 w-3" />
                        <span>{savingId === kb.id ? '...' : t('save')}</span>
                      </button>
                    </div>

                    {varEntries.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {varEntries.map(([k, v]) => (
                          <span
                            key={k}
                            className="rounded bg-[#111318] px-2 py-0.5 font-mono text-[10px] text-[#9BA3B5]"
                          >
                            {k}: {v}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}