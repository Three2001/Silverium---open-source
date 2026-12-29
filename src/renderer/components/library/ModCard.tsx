import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpCircle,
  BookOpen,
  Box,
  Eye,
  Loader2,
  Lock,
  SlidersHorizontal,
  Star,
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

function getFormatPill(format: ModItem['format'], selectedVariant?: string) {
  switch (format) {
    case 'ue5-pak':
      return { label: 'UE5 PAK', tone: 'text-[#93ddfd] border-[#6ec8f5]/30' };
    case 'xxmi':
      return { label: 'XXMI', tone: 'text-[var(--accent-bright)] border-[rgba(var(--accent-rgb),0.35)]' };
    case 'win64-asi':
      return {
        label: selectedVariant ? `ASI • ${selectedVariant.toUpperCase()}` : 'ASI / DLL',
        tone: 'text-[#fda4af] border-[#E26D6D]/35',
      };
    default:
      return { label: 'MOD', tone: 'text-[#ECEFF6] border-[rgba(215,224,242,0.18)]' };
  }
}

export function ModCard({
  mod,
  character,
  modClashes,
  onOpenIni,
  onOpenClash,
  onOpenViewer,
}: ModCardProps) {
  const {
    t,
    localizeChar,
    config,
    downloads,
    updatingModIds,
    openModDetailModal,
    handleUpdateInstalledMod,
    handleToggleMod,
    refreshLibrary,
    notify,
  } = useApp();
  const [nsfwRevealed, setNsfwRevealed] = useState(false);

  const fmt = getFormatPill(mod.format, mod.selectedAsiVariant);
  const attrMeta = character ? ATTRIBUTE_META[character.attribute] : ATTRIBUTE_META.Neutral;
  const locChar = localizeChar(character);
  const isSuspended = Boolean(mod.enabled && mod.suspendedByMode);
  const hasConflict = modClashes.length > 0;
  const hasUpdate = Boolean(mod.updateAvailable);
  const isUpdating = Boolean(updatingModIds[mod.id]);
  const activeDownload = mod.gbModId ? downloads[mod.gbModId] : undefined;
  const isDownloadingUpdate =
    isUpdating ||
    Boolean(
      activeDownload &&
        (activeDownload.status === 'downloading' || activeDownload.status === 'extracting')
    );

  const isNsfwCard =
    /\b(nude|nsfw|18\+|topless|uncensored)\b/i.test(mod.name) ||
    mod.tags.some((tag) => /\b(nude|nsfw|18\+|adult)\b/i.test(tag));
  const shouldBlurThumb = Boolean(
    mod.thumbnailUrl && isNsfwCard && config?.nsfwMode === 'blur' && !nsfwRevealed
  );

  const handleToggleFavorite = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await window.silverium.updateModMeta(mod.id, { favorite: !mod.favorite });
      await refreshLibrary();
    } catch (err) {
      notify(`Update failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const handlePasteThumbnail = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          const reader = new FileReader();
          reader.onload = async () => {
            if (typeof reader.result === 'string') {
              await window.silverium.setModThumbnail(mod.id, reader.result);
              await refreshLibrary();
              notify(`${t('setCover')}: ${mod.name}`, 'success');
            }
          };
          reader.readAsDataURL(file);
          return;
        }
      }
    }
  };

  return (
    <article
      tabIndex={0}
      onPaste={handlePasteThumbnail}
      onClick={() => onOpenIni(mod)}
      className={`silvernia-tilt group relative flex cursor-pointer flex-col overflow-hidden rounded-[12px] border bg-[var(--bg-surface)]/88 transition-all focus:outline-none ${
        mod.enabled && !isSuspended
          ? 'border-[rgba(var(--accent-rgb),0.34)] shadow-[0_10px_28px_-12px_rgba(0,0,0,0.8)] hover:border-[rgba(var(--accent-rgb),0.58)]'
          : 'border-[rgba(215,224,242,0.07)] hover:border-[rgba(215,224,242,0.18)]'
      }`}
    >
      {/* Edge-to-Edge 16:9 Artwork */}
      <div className="relative aspect-[16/9] w-full overflow-hidden bg-[var(--bg-rail)]/90">
        {mod.thumbnailUrl ? (
          <>
            <img
              src={mod.thumbnailUrl}
              alt={mod.name}
              loading="lazy"
              decoding="async"
              className={`h-full w-full object-cover transition duration-300 group-hover:scale-[1.03] ${
                !mod.enabled || isSuspended ? 'opacity-50 saturate-75' : ''
              } ${shouldBlurThumb ? 'nsfw-blur scale-110' : ''}`}
            />
            {shouldBlurThumb && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setNsfwRevealed(true);
                }}
                className="absolute inset-0 flex items-center justify-center bg-[#0D0E12]/55"
              >
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[rgba(var(--accent-rgb),0.4)] bg-[#161820]/90 px-3 py-1 text-[10px] font-semibold text-[var(--accent-bright)]">
                  <Eye className="h-3 w-3" />
                  {t('clickToView')}
                </span>
              </button>
            )}
          </>
        ) : (
          <div
            className={`flex h-full w-full flex-col items-center justify-center gap-1.5 px-4 text-center transition ${
              !mod.enabled || isSuspended ? 'opacity-50' : ''
            }`}
            style={{
              backgroundImage: `radial-gradient(circle at 50% 30%, ${attrMeta.bgTint}, #0D0E12 76%)`,
            }}
          >
            <div
              className="flex h-10 w-10 items-center justify-center rounded-full border font-display text-xs font-bold"
              style={{
                color: attrMeta.color,
                borderColor: attrMeta.borderTint,
                backgroundColor: attrMeta.bgTint,
              }}
            >
              {character ? locChar.name.slice(0, 2).toUpperCase() : 'SP'}
            </div>
            <span className="text-[10px] text-[#5E6576]">Ctrl+V • {t('setCover')}</span>
          </div>
        )}

        {/* Subtle Translucent Pills */}
        <div className="pointer-events-none absolute left-2.5 top-2.5 flex flex-wrap items-center gap-1.5">
          <span
            className={`rounded-md border bg-[#0D0E12]/80 px-2 py-0.5 font-mono text-[10px] font-semibold backdrop-blur-md ${fmt.tone}`}
          >
            {fmt.label}
          </span>

          {mod.allowStack && mod.enabled && (
            <span className="rounded-md border border-[#5CC48A]/45 bg-[#0D0E12]/80 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#86efac] backdrop-blur-md">
              {t('stackBadge')}
            </span>
          )}

          {hasUpdate && (
            <button
              type="button"
              disabled={isDownloadingUpdate}
              onClick={(e) => {
                e.stopPropagation();
                void handleUpdateInstalledMod(mod.id, mod.updateAvailable?.fileId);
              }}
              title={
                mod.updateAvailable?.latestVersion
                  ? `${t('updateModNow')} (${mod.updateAvailable.latestVersion})`
                  : t('updateModNow')
              }
              className="pointer-events-auto inline-flex items-center gap-1 rounded-md border border-[rgba(var(--accent-rgb),0.65)] bg-[rgba(var(--accent-rgb),0.22)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-bright)] backdrop-blur-md transition hover:bg-[var(--brass-accent)] hover:text-[#0D0E12] disabled:opacity-70"
            >
              {isDownloadingUpdate ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <ArrowUpCircle className="h-3 w-3" />
              )}
              <span>
                {isDownloadingUpdate ? t('updatingMod') : t('updateAvailable')}
              </span>
            </button>
          )}

          {hasConflict && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenClash(mod);
              }}
              className="pointer-events-auto inline-flex items-center gap-1 rounded-md border border-[#E26D6D]/50 bg-[#0D0E12]/85 px-2 py-0.5 text-[10px] font-semibold text-[#E26D6D] backdrop-blur-md hover:bg-[#E26D6D]/20"
            >
              <AlertTriangle className="h-3 w-3" />
              <span>{t('conflictBadge')}</span>
            </button>
          )}
        </div>

        {/* Inline Progress Bar while updating */}
        {isDownloadingUpdate && (
          <div className="absolute inset-x-0 bottom-0 h-1 bg-[#0D0E12]/80">
            <div
              className="h-full bg-[var(--brass-accent)] transition-all duration-200"
              style={{
                width: `${Math.max(8, Math.min(100, activeDownload?.percent || 20))}%`,
              }}
            />
          </div>
        )}

        {/* Hover Quick-Actions */}
        <div
          className="absolute right-2.5 top-2.5 flex items-center gap-1"
          onClick={(e) => e.stopPropagation()}
        >
          {mod.locked && (
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#0D0E12]/80 text-[var(--brass-accent)] backdrop-blur-md">
              <Lock className="h-3 w-3" />
            </span>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openModDetailModal({ installedModId: mod.id, modId: mod.gbModId });
            }}
            title={t('viewModPage')}
            className="flex h-6 w-6 items-center justify-center rounded-md border border-[rgba(215,224,242,0.14)] bg-[#0D0E12]/80 text-[#ECEFF6] opacity-0 backdrop-blur-md transition group-hover:opacity-100 hover:border-[rgba(var(--accent-rgb),0.55)] hover:text-[var(--brass-accent)]"
          >
            <BookOpen className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenViewer(mod);
            }}
            title={t('open3dViewer')}
            className="flex h-6 w-6 items-center justify-center rounded-md border border-[rgba(215,224,242,0.14)] bg-[#0D0E12]/80 text-[#ECEFF6] opacity-0 backdrop-blur-md transition group-hover:opacity-100 hover:border-[rgba(var(--accent-rgb),0.55)] hover:text-[var(--brass-accent)]"
          >
            <Box className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={handleToggleFavorite}
            className={`flex h-6 w-6 items-center justify-center rounded-md border backdrop-blur-md transition ${
              mod.favorite
                ? 'border-[rgba(var(--accent-rgb),0.5)] bg-[#0D0E12]/85 text-[var(--brass-accent)]'
                : 'border-[rgba(215,224,242,0.14)] bg-[#0D0E12]/80 text-[#9BA3B5] opacity-0 group-hover:opacity-100 hover:text-[var(--brass-accent)]'
            }`}
          >
            <Star className={`h-3.5 w-3.5 ${mod.favorite ? 'fill-[#D4AF6A]' : ''}`} />
          </button>
        </div>
      </div>

      {/* Clean Card Body */}
      <div className="flex flex-1 flex-col justify-between p-3.5">
        <div>
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-[13px] font-semibold text-[#ECEFF6]" title={mod.name}>
              {mod.name}
            </h3>
            {mod.version && (
              <span className="shrink-0 rounded border border-[rgba(215,224,242,0.12)] bg-[#111318] px-1.5 py-0.5 font-mono text-[9px] font-medium text-[#9BA3B5]">
                {mod.version}
              </span>
            )}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#9BA3B5]">
            <span className="truncate">{locChar.name}</span>
            {mod.author && (
              <>
                <span className="text-[#5E6576]">•</span>
                <span className="truncate">{mod.author}</span>
              </>
            )}
          </div>
        </div>

        <div
          className="mt-3 flex items-center justify-between gap-2 border-t border-[rgba(215,224,242,0.06)] pt-2.5"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => onOpenIni(mod)}
              className="inline-flex items-center gap-1.5 rounded-md border border-[rgba(215,224,242,0.09)] bg-[#111318] px-2.5 py-1 text-[11px] font-medium text-[#9BA3B5] transition hover:border-[rgba(var(--accent-rgb),0.4)] hover:text-[#ECEFF6]"
            >
              <SlidersHorizontal className="h-3 w-3 text-[var(--brass-accent)]" />
              <span>{t('inspect')}</span>
              {mod.pakToggles && mod.pakToggles.length > 0 ? (
                <span className="font-mono text-[10px] text-[var(--brass-accent)]">
                  [{mod.pakToggles[0].customKey || mod.pakToggles[0].originalKey}
                  {mod.pakToggles.length > 1 ? ` +${mod.pakToggles.length - 1}` : ''}]
                </span>
              ) : mod.iniKeybinds.length > 0 ? (
                <span className="font-mono text-[10px] text-[var(--brass-accent)]">
                  ({mod.iniKeybinds.length})
                </span>
              ) : null}
            </button>

            <button
              type="button"
              onClick={() => openModDetailModal({ installedModId: mod.id, modId: mod.gbModId })}
              title={t('viewModPage')}
              className="inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md border border-[rgba(215,224,242,0.09)] bg-[#111318] text-[#9BA3B5] transition hover:border-[rgba(var(--accent-rgb),0.4)] hover:text-[var(--accent-bright)]"
            >
              <BookOpen className="h-3 w-3" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[10px] font-medium text-[#5E6576]">
              {isSuspended
                ? t('statusPaused')
                : mod.enabled
                  ? t('statusActive')
                  : t('statusDisabled')}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={mod.enabled}
              onClick={() => handleToggleMod(mod.id, !mod.enabled)}
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                mod.enabled && !isSuspended
                  ? 'bg-[var(--brass-accent)]'
                  : isSuspended
                    ? 'bg-[#5E6576]'
                    : 'bg-[#252834]'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[var(--bg-rail)]/90 transition-transform ${
                  mod.enabled ? 'translate-x-[18px]' : 'translate-x-[3px]'
                }`}
              />
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}