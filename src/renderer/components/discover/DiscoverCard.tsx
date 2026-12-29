import React, { useState } from 'react';
import {
  ArrowUpCircle,
  Check,
  Download,
  Eye,
  EyeOff,
  Heart,
  Sparkles,
  User,
} from 'lucide-react';
import type { DownloadProgressEvent, GbModSummary } from '../../../shared/types';
import { useApp } from '../../state/AppContext';

interface DiscoverCardProps {
  item: GbModSummary;
  nsfwMode: 'blur' | 'hide' | 'show';
  isInstalled: boolean;
  hasUpdate?: boolean;
  download?: DownloadProgressEvent;
  onSelect: (item: GbModSummary) => void;
}

function formatCompactNumber(num: number): string {
  if (!Number.isFinite(num)) return '0';
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return String(num);
}

function formatRelativeDate(timestampSec: number): string {
  if (!timestampSec) return '';
  const ms = timestampSec > 1e12 ? timestampSec : timestampSec * 1000;
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 3600) return `${Math.max(1, Math.floor(diffSec / 60))}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  if (diffSec < 2_592_000) return `${Math.floor(diffSec / 86400)}d`;
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function DiscoverCard({
  item,
  nsfwMode,
  isInstalled,
  hasUpdate = false,
  download,
  onSelect,
}: DiscoverCardProps) {
  const { t } = useApp();
  const [unblurred, setUnblurred] = useState(false);
  const [imgError, setImgError] = useState(false);

  const isBlurred = item.isNsfw && nsfwMode === 'blur' && !unblurred;
  const previewSrc = item.thumbnailUrl || item.images?.[0];
  const isDownloading =
    download && (download.status === 'downloading' || download.status === 'extracting');

  return (
    <article
      onClick={() => onSelect(item)}
      className="silvernia-tilt group relative flex cursor-pointer flex-col overflow-hidden rounded-[12px] border border-[rgba(215,224,242,0.07)] bg-[var(--bg-surface)]/88 transition-all hover:border-[rgba(var(--accent-rgb),0.42)] hover:shadow-[0_14px_32px_-12px_rgba(0,0,0,0.85)]"
    >
      <div className="relative aspect-[16/9] w-full overflow-hidden bg-[var(--bg-rail)]/90">
        {previewSrc && !imgError ? (
          <img
            src={previewSrc}
            alt={item.name}
            loading="lazy"
            decoding="async"
            onError={() => setImgError(true)}
            className={`h-full w-full object-cover transition duration-300 ${
              isBlurred ? 'scale-110 blur-xl brightness-50' : 'group-hover:scale-[1.03]'
            }`}
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center bg-[#111318] text-[#5E6576]">
            <Sparkles className="mb-1.5 h-6 w-6 text-[var(--brass-accent)]/35" />
            <span className="font-display text-[10px] uppercase tracking-[0.2em]">
              Silver Palace
            </span>
          </div>
        )}

        <div className="pointer-events-none absolute left-2.5 top-2.5 z-10 flex items-center gap-1.5">
          <span className="rounded-md border border-[rgba(215,224,242,0.14)] bg-[#0D0E12]/80 px-2 py-0.5 text-[10px] font-semibold text-[#ECEFF6] backdrop-blur-md">
            {item.subCategoryName
              ? `${item.categoryName || 'Mods'} • ${item.subCategoryName}`
              : item.categoryName || 'Mod'}
          </span>

          {hasUpdate ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-[rgba(var(--accent-rgb),0.65)] bg-[rgba(var(--accent-rgb),0.22)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-bright)] backdrop-blur-md">
              <ArrowUpCircle className="h-3 w-3" />
              {t('updateAvailable')}
            </span>
          ) : isInstalled ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-[#5CC48A]/45 bg-[#0D0E12]/85 px-2 py-0.5 text-[10px] font-semibold text-[#5CC48A] backdrop-blur-md">
              <Check className="h-3 w-3" />
              {t('installedBadge')}
            </span>
          ) : item.wasFeatured ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-[rgba(var(--accent-rgb),0.45)] bg-[#0D0E12]/85 px-2 py-0.5 text-[10px] font-semibold text-[var(--brass-accent)] backdrop-blur-md">
              <Sparkles className="h-2.5 w-2.5" />
              {t('featuredBadge')}
            </span>
          ) : null}
        </div>

        <div className="pointer-events-none absolute right-2.5 top-2.5 z-10 flex items-center gap-2 rounded-md border border-[rgba(215,224,242,0.1)] bg-[#0D0E12]/80 px-2 py-0.5 text-[10px] text-[#ECEFF6] backdrop-blur-md">
          <span className="inline-flex items-center gap-1">
            <Heart className="h-2.5 w-2.5 text-[var(--brass-accent)]" />
            {formatCompactNumber(item.likeCount)}
          </span>
          <span className="text-[#5E6576]">•</span>
          <span className="inline-flex items-center gap-1 text-[#9BA3B5]">
            <Eye className="h-2.5 w-2.5" />
            {formatCompactNumber(item.viewCount)}
          </span>
        </div>

        {isBlurred && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setUnblurred(true);
            }}
            className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-1.5 bg-[#0D0E12]/65 backdrop-blur-md transition hover:bg-[#0D0E12]/55"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[rgba(var(--accent-rgb),0.4)] bg-[var(--bg-surface)]/88 text-[var(--brass-accent)]">
              <EyeOff className="h-3.5 w-3.5" />
            </span>
            <span className="text-[11px] font-medium text-[#ECEFF6]">{t('clickToView')}</span>
          </button>
        )}
      </div>

      <div className="flex flex-1 flex-col justify-between p-3.5">
        <div>
          <h3 className="truncate text-[13px] font-semibold text-[#ECEFF6] group-hover:text-[var(--accent-bright)] transition-colors">
            {item.name}
          </h3>
          <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[#9BA3B5]">
            <div className="flex min-w-0 items-center gap-1.5">
              {item.authorAvatar ? (
                <img
                  src={item.authorAvatar}
                  alt={item.authorName}
                  loading="lazy"
                  decoding="async"
                  className="h-4 w-4 shrink-0 rounded-full object-cover"
                />
              ) : (
                <User className="h-3 w-3 shrink-0 text-[#5E6576]" />
              )}
              <span className="truncate">{item.authorName || 'Unknown'}</span>
            </div>
            <span className="shrink-0 text-[10px] text-[#5E6576]">
              {formatRelativeDate(item.dateModified || item.dateAdded)}
            </span>
          </div>
        </div>

        {download && (
          <div className="mt-2.5 space-y-1">
            <div className="flex items-center justify-between text-[10px]">
              <span className="text-[var(--brass-accent)]">
                {download.status === 'installed' ? t('installedBadge') : '…'}
              </span>
              {isDownloading && (
                <span className="font-mono text-[#ECEFF6]">{Math.round(download.percent)}%</span>
              )}
            </div>
            <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--bg-rail)]/90">
              <div
                className="h-full bg-[var(--brass-accent)] transition-all duration-200"
                style={{
                  width: `${
                    download.status === 'installed'
                      ? 100
                      : Math.max(6, Math.min(100, download.percent || 0))
                  }%`,
                }}
              />
            </div>
          </div>
        )}

        <div className="mt-3 flex items-center justify-between border-t border-[rgba(215,224,242,0.06)] pt-2.5">
          <span className="font-mono text-[10px] text-[#5E6576]">
            {item.version ? `v${item.version.replace(/^v/i, '')}` : `#${item.id}`}
          </span>

          <span
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
              hasUpdate
                ? 'border border-[rgba(var(--accent-rgb),0.55)] bg-[rgba(var(--accent-rgb),0.18)] text-[var(--accent-bright)] group-hover:bg-[var(--brass-accent)] group-hover:text-[#0D0E12]'
                : isInstalled
                  ? 'border border-[#5CC48A]/35 bg-[#5CC48A]/12 text-[#5CC48A]'
                  : 'border border-[rgba(var(--accent-rgb),0.35)] bg-[rgba(var(--accent-rgb),0.14)] text-[var(--accent-bright)] group-hover:bg-[var(--brass-accent)] group-hover:text-[#0D0E12]'
            }`}
          >
            {hasUpdate ? (
              <>
                <ArrowUpCircle className="h-3 w-3" />
                <span>{t('updateModNow')}</span>
              </>
            ) : isInstalled ? (
              <>
                <Check className="h-3 w-3" />
                <span>{t('viewFiles')}</span>
              </>
            ) : (
              <>
                <Download className="h-3 w-3" />
                <span>{t('getMod')}</span>
              </>
            )}
          </span>
        </div>
      </div>
    </article>
  );
}