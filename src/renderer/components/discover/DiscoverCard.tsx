import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Heart,
  Sparkles,
  User,
  ExternalLink,
} from 'lucide-react';
import type { DownloadProgressEvent, GbModSummary } from '../../../shared/types';
import { useApp } from '../../state/AppContext';

interface DiscoverCardProps {
  item: GbModSummary;
  nsfwMode: 'blur' | 'hide' | 'show';
  isInstalled: boolean;
  download?: DownloadProgressEvent;
  onSelect: (item: GbModSummary) => void;
}

function formatCompactNumber(num: number): string {
  if (!Number.isFinite(num)) return '0';
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return String(num);
}

function formatRelativeDate(
  timestampSec: number,
  t: ReturnType<typeof useApp>['t'],
  locale: string
): string {
  if (!timestampSec) return '';
  const ms = timestampSec > 1e12 ? timestampSec : timestampSec * 1000;
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 3600) {
    return t('discover.card.agoMinutes', { count: Math.max(1, Math.floor(diffSec / 60)) });
  }
  if (diffSec < 86400) {
    return t('discover.card.agoHours', { count: Math.floor(diffSec / 3600) });
  }
  if (diffSec < 2_592_000) {
    return t('discover.card.agoDays', { count: Math.floor(diffSec / 86400) });
  }
  return new Date(ms).toLocaleDateString(locale, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function DiscoverCard({
  item,
  nsfwMode,
  isInstalled,
  download,
  onSelect,
}: DiscoverCardProps) {
  const { t, resolvedLocale } = useApp();
  const [unblurred, setUnblurred] = useState(false);
  const [imgError, setImgError] = useState(false);

  const isBlurred = item.isNsfw && nsfwMode === 'blur' && !unblurred;
  const previewSrc = item.thumbnailUrl || item.images?.[0];
  const isDownloading =
    download && (download.status === 'downloading' || download.status === 'extracting');

  return (
    <article
      onClick={() => onSelect(item)}
      className="group relative flex flex-col overflow-hidden rounded-xl bg-[#12172a]/80 backdrop-blur-md border border-[#dfe6f6]/10 hover:border-[#e5c17b]/45 transition-all duration-300 cursor-pointer shadow-[0_12px_32px_rgba(4,6,14,0.45)] hover:shadow-[0_16px_40px_rgba(200,155,75,0.12)]"
    >
      {/* 16:10 Thumbnail */}
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#090b14]">
        {previewSrc && !imgError ? (
          <img
            src={previewSrc}
            alt={item.name}
            loading="lazy"
            onError={() => setImgError(true)}
            className={`h-full w-full object-cover transition-all duration-500 ${
              isBlurred
                ? 'blur-xl scale-110 brightness-50'
                : 'group-hover:scale-[1.04]'
            }`}
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#131930] via-[#0d1120] to-[#090b14] text-[#8f9bbd]/50">
            <Sparkles className="h-7 w-7 text-[#e5c17b]/35 mb-2" />
            <span className="text-[11px] tracking-[0.2em] uppercase font-serif">
              {t('discover.card.archiveLabel')}
            </span>
          </div>
        )}

        {/* Subtle bottom vignette */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#0d1120]/90 via-[#0d1120]/30 to-transparent" />

        {/* Top-left badges */}
        <div className="absolute top-2.5 left-2.5 flex flex-wrap items-center gap-1.5 z-10">
          {isInstalled && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 backdrop-blur-md border border-emerald-400/35 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
              <CheckCircle2 className="h-3 w-3" />
              {t('discover.card.installed')}
            </span>
          )}
          {item.wasFeatured && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#e5c17b]/20 backdrop-blur-md border border-[#e5c17b]/40 px-2.5 py-0.5 text-[11px] font-medium text-[#e5c17b]">
              <Sparkles className="h-3 w-3" />
              {t('discover.card.featured')}
            </span>
          )}
          {item.isNsfw && !isBlurred && (
            <span className="inline-flex items-center rounded-full bg-[#e05263]/20 backdrop-blur-md border border-[#e05263]/40 px-2 py-0.5 text-[10px] font-semibold tracking-wider uppercase text-[#f48b97]">
              {t('discover.card.nsfw')}
            </span>
          )}
        </div>

        {/* Top-right views & likes pill */}
        <div className="absolute top-2.5 right-2.5 z-10 flex items-center gap-2.5 rounded-full bg-[#090b14]/75 backdrop-blur-md border border-[#dfe6f6]/12 px-2.5 py-1 text-[11px] text-[#dfe6f6]/90">
          <span
            className="inline-flex items-center gap-1"
            title={t('discover.card.viewsTooltip', { count: item.viewCount })}
          >
            <Eye className="h-3 w-3 text-[#8f9bbd]" />
            {formatCompactNumber(item.viewCount)}
          </span>
          <span className="h-2.5 w-px bg-[#dfe6f6]/15" />
          <span
            className="inline-flex items-center gap-1"
            title={t('discover.card.likesTooltip', { count: item.likeCount })}
          >
            <Heart className="h-3 w-3 text-[#e5c17b]" />
            {formatCompactNumber(item.likeCount)}
          </span>
        </div>

        {/* NSFW frosted overlay */}
        {isBlurred && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setUnblurred(true);
            }}
            className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-[#090b14]/65 backdrop-blur-md text-[#dfe6f6] hover:bg-[#090b14]/55 transition-colors"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#12172a]/90 border border-[#e5c17b]/35 text-[#e5c17b]">
              <EyeOff className="h-4 w-4" />
            </span>
            <span className="text-xs font-medium tracking-wide text-[#dfe6f6]">
              {t('discover.card.nsfwUnblur')}
            </span>
          </button>
        )}
      </div>

      {/* Card Content */}
      <div className="flex flex-1 flex-col p-4 gap-3">
        <div className="flex items-center justify-between gap-2 text-[10px] uppercase tracking-[0.15em]">
          <span className="truncate text-[#e5c17b]/90 font-medium">
            {item.categoryName || t('discover.card.defaultCategory')}
          </span>
          {item.version && (
            <span className="shrink-0 rounded bg-[#dfe6f6]/8 px-1.5 py-0.5 font-mono text-[10px] text-[#8f9bbd]">
              v{item.version.replace(/^v/i, '')}
            </span>
          )}
        </div>

        <h3 className="line-clamp-2 text-[15px] font-semibold leading-snug text-[#dfe6f6] group-hover:text-[#e5c17b] transition-colors">
          {item.name}
        </h3>

        {/* Author & Date */}
        <div className="mt-auto flex items-center justify-between gap-2 pt-1 text-xs text-[#8f9bbd]">
          <div className="flex min-w-0 items-center gap-2">
            {item.authorAvatar ? (
              <img
                src={item.authorAvatar}
                alt={item.authorName}
                className="h-5 w-5 shrink-0 rounded-full object-cover border border-[#dfe6f6]/15"
              />
            ) : (
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#1a223d] border border-[#dfe6f6]/10 text-[#8f9bbd]">
                <User className="h-3 w-3" />
              </span>
            )}
            <span className="truncate">
              {item.authorName || t('discover.card.unknownAuthor')}
            </span>
          </div>
          <span className="shrink-0 text-[11px] text-[#8f9bbd]/75">
            {formatRelativeDate(item.dateModified || item.dateAdded, t, resolvedLocale)}
          </span>
        </div>

        {/* Active Download Progress Bar */}
        {download && (
          <div className="rounded-lg bg-[#090b14]/70 border border-[#dfe6f6]/10 p-2.5">
            <div className="flex items-center justify-between text-[11px] mb-1.5">
              <span
                className={
                  download.status === 'error'
                    ? 'text-[#e05263] font-medium'
                    : download.status === 'installed'
                    ? 'text-emerald-400 font-medium'
                    : 'text-[#e5c17b] font-medium'
                }
              >
                {download.status === 'downloading' && t('discover.card.downloading')}
                {download.status === 'extracting' && t('discover.card.extracting')}
                {download.status === 'installed' && t('discover.card.installedToast')}
                {download.status === 'error' &&
                  (download.error || t('discover.card.downloadFailed'))}
              </span>
              {isDownloading && (
                <span className="font-mono text-[#dfe6f6]">{Math.round(download.percent)}%</span>
              )}
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1b223c]">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  download.status === 'error'
                    ? 'bg-[#e05263]'
                    : download.status === 'installed'
                    ? 'bg-emerald-400'
                    : 'bg-gradient-to-r from-[#c89b4b] to-[#e5c17b]'
                }`}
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

        {/* CTA Button */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelect(item);
          }}
          className={`flex w-full items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold tracking-wide transition-all ${
            isInstalled
              ? 'bg-[#1a223d]/80 border border-emerald-400/25 text-emerald-300 hover:bg-emerald-500/15'
              : 'bg-gradient-to-r from-[#c89b4b]/20 to-[#e5c17b]/15 border border-[#e5c17b]/35 text-[#e5c17b] hover:from-[#c89b4b]/35 hover:to-[#e5c17b]/25 hover:border-[#e5c17b]/60'
          }`}
        >
          {isInstalled ? (
            <>
              <ExternalLink className="h-3.5 w-3.5" />
              {t('discover.card.viewDetails')}
            </>
          ) : (
            <>
              <Download className="h-3.5 w-3.5" />
              {t('discover.card.viewInstall')}
            </>
          )}
        </button>
      </div>
    </article>
  );
}
