import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  Eye,
  FolderOpen,
  History,
  ImagePlus,
  Keyboard,
  Lock,
  PauseCircle,
  Power,
  RotateCcw,
  Shield,
  ShieldAlert,
  Star,
  Trash2,
  Unlock,
  UserCheck,
  Wrench,
} from 'lucide-react';
import type { CharacterDef, ModClash, ModItem } from '../../../shared/types';
import { ATTRIBUTE_META } from '../../../shared/roster';
import { useApp } from '../../state/AppContext';

interface ModCardProps {
  mod: ModItem;
  character?: CharacterDef;
  allCharacters: CharacterDef[];
  modClashes: ModClash[];
  onOpenIni: (mod: ModItem) => void;
  onOpenClash: (mod: ModItem) => void;
  onOpenViewer: (mod: ModItem) => void;
  onAutoFix: (mod: ModItem) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function getFormatBadge(format: ModItem['format']) {
  switch (format) {
    case 'xxmi':
      return {
        label: 'XXMI',
        className: 'border-[#e5c17b]/40 bg-[#e5c17b]/15 text-[#e5c17b]',
        aceWarning: false,
      };
    case 'ue5-pak':
      return {
        label: 'UE5 PAK',
        className: 'border-[#6ec8f5]/40 bg-[#6ec8f5]/15 text-[#6ec8f5]',
        aceWarning: false,
      };
    case 'win64-asi':
      return {
        label: 'WIN64 ASI',
        className: 'border-[#e05263]/50 bg-[#e05263]/20 text-[#ff9aa6]',
        aceWarning: true,
      };
    default:
      return {
        label: 'ARCHIVE',
        className: 'border-[#8f9bbd]/35 bg-[#8f9bbd]/15 text-[#b8c4e0]',
        aceWarning: false,
      };
  }
}

export function ModCard({
  mod,
  character,
  allCharacters,
  modClashes,
  onOpenIni,
  onOpenClash,
  onOpenViewer,
  onAutoFix,
}: ModCardProps) {
  const { config, gameStatus, handleToggleMod, refreshLibrary, notify } = useApp();
  const [reassignOpen, setReassignOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [nsfwRevealed, setNsfwRevealed] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const fmt = getFormatBadge(mod.format);
  const attrMeta = character ? ATTRIBUTE_META[character.attribute] : ATTRIBUTE_META.Neutral;
  const activeMode = config?.moddingMode || gameStatus.moddingMode || 'hybrid';
  const isSuspended = Boolean(mod.enabled && mod.suspendedByMode);
  const isMountedPak = Boolean(mod.enabled && !mod.suspendedByMode && mod.format === 'ue5-pak');
  const pakFolderLabel =
    config?.pakDeployFolder === 'AuroraMods'
      ? 'AuroraMods'
      : config?.pakDeployFolder === 'both'
        ? '~mods + Aurora'
        : '~mods';
  const isNsfwCard =
    /\b(nude|nsfw|18\+|topless|uncensored)\b/i.test(mod.name) ||
    mod.tags.some((t) => /\b(nude|nsfw|18\+|adult)\b/i.test(t));
  const shouldBlurThumb = Boolean(
    mod.thumbnailUrl && isNsfwCard && config?.nsfwMode === 'blur' && !nsfwRevealed
  );

  const handleToggleFavorite = async () => {
    try {
      await window.silverium.updateModMeta(mod.id, { favorite: !mod.favorite });
      await refreshLibrary();
    } catch (err) {
      notify(`Update failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const handleToggleLock = async () => {
    try {
      await window.silverium.updateModMeta(mod.id, { locked: !mod.locked });
      await refreshLibrary();
      notify(mod.locked ? `Unlocked ${mod.name}.` : `Locked ${mod.name} (protected from Disable All / Randomize).`, 'info');
    } catch (err) {
      notify(`Update failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const handleThumbnailFile = (file: File) => {
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        try {
          await window.silverium.setModThumbnail(mod.id, reader.result);
          await refreshLibrary();
          notify(`Updated preview thumbnail for ${mod.name}.`, 'success');
        } catch (err) {
          notify(`Thumbnail update failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
        }
      }
    };
    reader.readAsDataURL(file);
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          handleThumbnailFile(file);
          return;
        }
      }
    }
  };

  const handleRollback = async () => {
    setBusy(true);
    try {
      if (mod.hasBackup) {
        await window.silverium.restoreRollbackBackup(mod.id);
        notify(`Restored rollback snapshot for ${mod.name}.`, 'success');
      } else {
        await window.silverium.createRollbackBackup(mod.id);
        notify(`Created rollback snapshot for ${mod.name}.`, 'success');
      }
      await refreshLibrary();
    } catch (err) {
      notify(`Rollback error: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReassign = async (targetCharId: string) => {
    setReassignOpen(false);
    try {
      await window.silverium.assignModCharacter(mod.id, targetCharId);
      await refreshLibrary();
      notify(`Reassigned ${mod.name}.`, 'success');
    } catch (err) {
      notify(`Reassign failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const handleDelete = async () => {
    if (mod.locked) {
      notify('Unlock this mod before deleting it.', 'warning');
      return;
    }
    setBusy(true);
    try {
      await window.silverium.deleteMod(mod.id);
      await refreshLibrary();
      notify(`Removed ${mod.name} from library.`, 'info');
    } catch (err) {
      notify(`Delete failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      onPaste={handlePaste}
      tabIndex={0}
      className={`group relative flex flex-col overflow-hidden rounded-xl border bg-[#12172a]/80 backdrop-blur-md transition focus:outline-none focus:ring-1 focus:ring-[#e5c17b]/40 ${
        mod.enabled
          ? 'border-[#e5c17b]/35 shadow-lg shadow-black/40'
          : 'border-[#dfe6f6]/10 opacity-95 hover:border-[#dfe6f6]/20'
      }`}
    >
      {/* Preview Image / Thumbnail Drop Area */}
      <div
        onClick={() => fileInputRef.current?.click()}
        className="relative h-36 w-full cursor-pointer overflow-hidden border-b border-[#dfe6f6]/10 bg-[#090b14]"
        title="Click to set thumbnail or focus card & press Ctrl+V to paste image"
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleThumbnailFile(file);
            e.target.value = '';
          }}
        />

        {mod.thumbnailUrl ? (
          <>
            <img
              src={mod.thumbnailUrl}
              alt={mod.name}
              className={`h-full w-full object-cover transition duration-300 group-hover:scale-[1.03] ${
                !mod.enabled || isSuspended ? 'grayscale-[40%] brightness-75' : ''
              } ${shouldBlurThumb ? 'nsfw-blur scale-110' : ''}`}
            />
            {shouldBlurThumb && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setNsfwRevealed(true);
                }}
                className="absolute inset-0 flex items-center justify-center bg-[#090b14]/45"
              >
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#e5c17b]/40 bg-[#0f1324]/90 px-3 py-1 text-[10px] font-semibold text-[#e5c17b] shadow-lg">
                  <Eye className="h-3 w-3" />
                  NSFW — Click to unblur
                </span>
              </button>
            )}
          </>
        ) : (
          <div
            className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-4 text-center"
            style={{
              backgroundImage: `radial-gradient(circle at 50% 25%, ${attrMeta.bgTint}, rgba(9,11,20,0.96) 72%)`,
            }}
          >
            <div
              className="flex h-11 w-11 items-center justify-center rounded-full border font-display text-sm font-bold"
              style={{
                color: attrMeta.color,
                borderColor: attrMeta.borderTint,
                backgroundColor: attrMeta.bgTint,
              }}
            >
              {character ? character.name.slice(0, 2).toUpperCase() : 'SP'}
            </div>
            <span className="inline-flex items-center gap-1 text-[10px] text-[#8f9bbd] opacity-75 group-hover:opacity-100">
              <ImagePlus className="h-3 w-3" />
              Click or Paste Thumbnail
            </span>
          </div>
        )}

        {/* Top-left Format & Size Badges */}
        <div className="absolute left-2.5 top-2.5 flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold backdrop-blur-md ${fmt.className}`}
          >
            {fmt.aceWarning && <ShieldAlert className="h-3 w-3" />}
            {fmt.label}
          </span>
          <span className="rounded-md border border-[#dfe6f6]/15 bg-[#090b14]/80 px-1.5 py-0.5 font-mono text-[10px] text-[#b8c4e0] backdrop-blur-md">
            {formatBytes(mod.sizeBytes)}
          </span>
          {mod.hasBackup && (
            <span className="rounded-md border border-[#4ade80]/35 bg-[#4ade80]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#86efac] backdrop-blur-md">
              Rollback
            </span>
          )}
          {isSuspended && (
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold backdrop-blur-md ${
                activeMode === 'safe'
                  ? 'border-[#4ade80]/45 bg-[#090b14]/85 text-[#86efac]'
                  : 'border-amber-400/45 bg-[#090b14]/85 text-amber-200'
              }`}
              title="Enabled in your loadout, but currently withheld from game folders by the active Modding Mode"
            >
              {activeMode === 'safe' ? (
                <>
                  <Shield className="h-3 w-3" />
                  Held (Safe Mode)
                </>
              ) : (
                <>
                  <PauseCircle className="h-3 w-3" />
                  Paused (XXMI-Only)
                </>
              )}
            </span>
          )}
          {isMountedPak && (
            <span
              className="inline-flex items-center gap-1 rounded-md border border-[#4ade80]/40 bg-[#090b14]/85 px-1.5 py-0.5 text-[10px] font-semibold text-[#86efac] backdrop-blur-md"
              title={`Deployed into Silver Palace Content\\Paks\\${pakFolderLabel}`}
            >
              <CheckCircle2 className="h-3 w-3" />
              Mounted ({pakFolderLabel})
            </span>
          )}
        </div>

        {/* Top-right Favorite & Lock Toggles */}
        <div
          className="absolute right-2.5 top-2.5 flex items-center gap-1"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={handleToggleFavorite}
            className={`rounded-md border p-1 backdrop-blur-md transition ${
              mod.favorite
                ? 'border-[#e5c17b]/50 bg-[#e5c17b]/20 text-[#e5c17b]'
                : 'border-[#dfe6f6]/15 bg-[#090b14]/75 text-[#8f9bbd] hover:text-[#e5c17b]'
            }`}
            title={mod.favorite ? 'Remove Favorite' : 'Mark Favorite'}
          >
            <Star className={`h-3.5 w-3.5 ${mod.favorite ? 'fill-[#e5c17b]' : ''}`} />
          </button>
          <button
            onClick={handleToggleLock}
            className={`rounded-md border p-1 backdrop-blur-md transition ${
              mod.locked
                ? 'border-[#e5c17b]/50 bg-[#e5c17b]/20 text-[#e5c17b]'
                : 'border-[#dfe6f6]/15 bg-[#090b14]/75 text-[#8f9bbd] hover:text-[#dfe6f6]'
            }`}
            title={mod.locked ? 'Unlock Mod' : 'Lock Mod'}
          >
            {mod.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          </button>
        </div>

        {/* ACE Caution Ribbon for WIN64 ASI */}
        {fmt.aceWarning && (
          <div className="absolute bottom-2 left-2.5 rounded border border-[#e05263]/50 bg-[#090b14]/90 px-2 py-0.5 text-[10px] font-medium text-[#ff9aa6]">
            ACE Anti-Cheat Caution
          </div>
        )}

        {/* Angled Crimson DISABLED Stamp Overlay */}
        {!mod.enabled && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#090b14]/35">
            <div className="-rotate-12 rounded-md border-2 border-[#e05263] bg-[#090b14]/85 px-4 py-1 font-display text-sm font-bold tracking-[0.26em] text-[#e05263] shadow-lg shadow-black/70">
              DISABLED
            </div>
          </div>
        )}
      </div>

      {/* Card Body */}
      <div className="flex flex-1 flex-col p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="truncate font-serif text-sm font-semibold text-[#dfe6f6]" title={mod.name}>
              {mod.name}
            </h3>
            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#8f9bbd]">
              <span className="truncate">{character?.name ?? 'Unassigned'}</span>
              {mod.author && (
                <>
                  <span>•</span>
                  <span className="truncate">by {mod.author}</span>
                </>
              )}
              {mod.version && (
                <span className="font-mono text-[10px] text-[#8f9bbd]/80">v{mod.version}</span>
              )}
            </div>
          </div>
        </div>

        {/* Tags */}
        {mod.tags.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1">
            {mod.tags.slice(0, 4).map((tag) => (
              <span
                key={tag}
                className="rounded border border-[#dfe6f6]/10 bg-[#090b14]/70 px-1.5 py-0.5 text-[10px] text-[#8f9bbd]"
              >
                #{tag}
              </span>
            ))}
          </div>
        )}

        {/* Quick Actions Toolbar */}
        <div className="mt-3 flex items-center justify-between gap-1 border-t border-[#dfe6f6]/10 pt-2.5">
          <div className="flex items-center gap-1">
            <button
              onClick={() => window.silverium.openPath(mod.sourcePath)}
              className="rounded-md border border-[#dfe6f6]/10 bg-[#090b14]/60 p-1.5 text-[#8f9bbd] transition hover:border-[#e5c17b]/35 hover:text-[#dfe6f6]"
              title="Open Mod Folder"
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>

            <button
              onClick={() => onOpenViewer(mod)}
              className="inline-flex items-center gap-1 rounded-md border border-[#e5c17b]/30 bg-[#e5c17b]/10 px-2 py-1.5 text-[10px] font-semibold text-[#e5c17b] transition hover:border-[#e5c17b]/55 hover:bg-[#e5c17b]/20"
              title={
                mod.format === 'ue5-pak'
                  ? '3D Skeletal Mesh, Textures & UE5 Pak Diff'
                  : '3D Turntable & Asset Inspector'
              }
            >
              <Box className="h-3.5 w-3.5" />
              {mod.format === 'ue5-pak' && <span>3D &amp; Pak Diff</span>}
            </button>

            <button
              onClick={() => onAutoFix(mod)}
              disabled={busy}
              className="rounded-md border border-[#dfe6f6]/10 bg-[#090b14]/60 p-1.5 text-[#8f9bbd] transition hover:border-[#e5c17b]/40 hover:text-[#e5c17b] disabled:opacity-40"
              title="1-Click Auto-Fix Mod & Hashes"
            >
              <Wrench className="h-3.5 w-3.5" />
            </button>

            <button
              onClick={() => onOpenIni(mod)}
              className={`relative rounded-md border p-1.5 transition ${
                mod.iniKeybinds.length > 0
                  ? 'border-[#e5c17b]/30 bg-[#e5c17b]/10 text-[#e5c17b] hover:bg-[#e5c17b]/20'
                  : 'border-[#dfe6f6]/10 bg-[#090b14]/60 text-[#8f9bbd] hover:text-[#dfe6f6]'
              }`}
              title={`Edit .ini Keybinds (${mod.iniKeybinds.length})`}
            >
              <Keyboard className="h-3.5 w-3.5" />
            </button>

            <button
              onClick={handleRollback}
              disabled={busy}
              className="rounded-md border border-[#dfe6f6]/10 bg-[#090b14]/60 p-1.5 text-[#8f9bbd] transition hover:border-[#4ade80]/40 hover:text-[#86efac] disabled:opacity-40"
              title={mod.hasBackup ? 'Restore Rollback Snapshot' : 'Create Rollback Snapshot'}
            >
              {mod.hasBackup ? (
                <RotateCcw className="h-3.5 w-3.5" />
              ) : (
                <History className="h-3.5 w-3.5" />
              )}
            </button>

            <div className="relative">
              <button
                onClick={() => setReassignOpen((o) => !o)}
                className="rounded-md border border-[#dfe6f6]/10 bg-[#090b14]/60 p-1.5 text-[#8f9bbd] transition hover:border-[#e5c17b]/35 hover:text-[#dfe6f6]"
                title="Reassign Character"
              >
                <UserCheck className="h-3.5 w-3.5" />
              </button>
              {reassignOpen && (
                <div className="absolute bottom-full left-0 z-30 mb-1.5 max-h-48 w-48 overflow-y-auto rounded-xl border border-[#e5c17b]/30 bg-[#0f1324] py-1 shadow-2xl">
                  <button
                    onClick={() => handleReassign('unassigned')}
                    className="block w-full px-3 py-1.5 text-left text-xs text-[#8f9bbd] hover:bg-white/5 hover:text-[#dfe6f6]"
                  >
                    Unassigned
                  </button>
                  {allCharacters
                    .filter((c) => c.id !== 'unassigned')
                    .map((c) => (
                      <button
                        key={c.id}
                        onClick={() => handleReassign(c.id)}
                        className={`block w-full truncate px-3 py-1.5 text-left text-xs hover:bg-[#e5c17b]/15 ${
                          c.id === mod.characterId
                            ? 'font-semibold text-[#e5c17b]'
                            : 'text-[#dfe6f6]'
                        }`}
                      >
                        {c.name}
                      </button>
                    ))}
                </div>
              )}
            </div>
          </div>

          <button
            onClick={handleDelete}
            disabled={busy}
            className="rounded-md border border-[#dfe6f6]/10 bg-[#090b14]/60 p-1.5 text-[#8f9bbd] transition hover:border-[#e05263]/40 hover:bg-[#e05263]/15 hover:text-[#ff9aa6] disabled:opacity-40"
            title="Delete Mod"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Clash Warning Button */}
        {modClashes.length > 0 && (
          <button
            onClick={() => onOpenClash(mod)}
            className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/25"
          >
            <AlertTriangle className="h-3.5 w-3.5 text-amber-300" />
            See what it clashes with ({modClashes.length})
          </button>
        )}

        {/* Primary Full-Width Enable / Disable CTA */}
        <button
          onClick={() => handleToggleMod(mod.id, !mod.enabled)}
          className={`mt-2.5 flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition ${
            mod.enabled
              ? 'border border-[#e05263]/40 bg-[#e05263]/15 text-[#ff9aa6] hover:bg-[#e05263]/25'
              : 'bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] text-[#090b14] shadow-md shadow-[#c89b4b]/15 hover:brightness-110'
          }`}
        >
          <Power className="h-3.5 w-3.5" />
          {mod.enabled ? 'Disable Mod' : 'Enable Mod'}
        </button>
      </div>
    </div>
  );
}
