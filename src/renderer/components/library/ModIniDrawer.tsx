import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  Download,
  FolderOpen,
  History,
  ImagePlus,
  Keyboard,
  Lock,
  RotateCcw,
  Save,
  Star,
  Trash2,
  Unlock,
  Wrench,
  X,
} from 'lucide-react';
import type { CharacterDef, ModClash, ModItem } from '../../../shared/types';
import { useApp } from '../../state/AppContext';

interface ModIniDrawerProps {
  mod: ModItem | null;
  character?: CharacterDef;
  allCharacters?: CharacterDef[];
  modClashes?: ModClash[];
  onOpenViewer?: (mod: ModItem) => void;
  onOpenDownload?: (mod: ModItem) => void;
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
  onOpenDownload,
  onOpenClash,
  onAutoFix,
  onClose,
}: ModIniDrawerProps) {
  const {
    t,
    localizeChar,
    handleToggleMod,
    refreshLibrary,
    handleTriggerReload,
    notify,
  } = useApp();

  const [draftKeys, setDraftKeys] = useState<Record<string, { key: string; activeValue?: string }>>(
    {}
  );
  const [savingId, setSavingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!mod) return;
    const initial: Record<string, { key: string; activeValue?: string }> = {};
    for (const kb of mod.iniKeybinds) {
      initial[kb.id] = { key: kb.key, activeValue: kb.activeValue };
    }
    setDraftKeys(initial);
  }, [mod]);

  if (!mod) return null;

  const locChar = localizeChar(character);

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
        className="flex h-full w-full max-w-[400px] flex-col border-l border-[rgba(212,175,106,0.28)] bg-[#14161E] shadow-2xl"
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
            <span className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#D4AF6A]">
              {t('modInspector')}
            </span>
            <h2 className="truncate text-sm font-semibold text-[#ECEFF6]">{mod.name}</h2>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleToggleFavorite}
              className="rounded-lg p-1.5 text-[#9BA3B5] hover:bg-white/[0.05] hover:text-[#D4AF6A]"
            >
              <Star
                className={`h-4 w-4 ${mod.favorite ? 'fill-[#D4AF6A] text-[#D4AF6A]' : ''}`}
              />
            </button>
            <button
              type="button"
              onClick={handleToggleLock}
              className="rounded-lg p-1.5 text-[#9BA3B5] hover:bg-white/[0.05] hover:text-[#D4AF6A]"
            >
              {mod.locked ? (
                <Lock className="h-4 w-4 text-[#D4AF6A]" />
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
          <div className="relative aspect-[16/9] w-full overflow-hidden rounded-[12px] border border-[rgba(215,224,242,0.09)] bg-[#0D0E12]">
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
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#0D0E12]/85 px-2.5 py-1.5 text-[11px] font-medium text-[#ECEFF6] backdrop-blur-md hover:border-[#D4AF6A]/50"
              >
                <ImagePlus className="h-3.5 w-3.5 text-[#D4AF6A]" />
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
          <div className="rounded-[12px] border border-[rgba(215,224,242,0.07)] bg-[#161820] p-3.5 space-y-3">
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
                    ? 'border border-[rgba(215,224,242,0.14)] bg-[#1D202A] text-[#ECEFF6] hover:border-[#E26D6D]/50 hover:text-[#fda4af]'
                    : 'btn-gold'
                }`}
              >
                {mod.enabled ? t('turnOff') : t('turnOn')}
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
                  className="mt-1 w-full rounded-lg border border-[rgba(215,224,242,0.1)] bg-[#0D0E12] px-2.5 py-1.5 text-xs text-[#ECEFF6] outline-none focus:border-[#D4AF6A]"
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
          </div>

          {/* Quick File & Safety Actions */}
          <div className="grid grid-cols-2 gap-2">
            {mod.gbModId && onOpenDownload && (
              <button
                type="button"
                onClick={() => onOpenDownload(mod)}
                className="btn-gold col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{t('openDownloadPopup')}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => window.silverium.openPath(mod.sourcePath)}
              className="btn-obsidian inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium"
            >
              <FolderOpen className="h-3.5 w-3.5 text-[#D4AF6A]" />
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

          {/* Inline .INI Keybinds Section */}
          <div className="space-y-2.5 pt-2 border-t border-[rgba(215,224,242,0.07)]">
            <div className="flex items-center gap-2">
              <Keyboard className="h-3.5 w-3.5 text-[#D4AF6A]" />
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
                    className="rounded-[10px] border border-[rgba(215,224,242,0.07)] bg-[#161820] p-3 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-[#D4AF6A]">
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
                        className="flex-1 rounded-lg border border-[rgba(215,224,242,0.12)] bg-[#0D0E12] px-2.5 py-1.5 font-mono text-xs text-[#ECEFF6] outline-none focus:border-[#D4AF6A]"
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
