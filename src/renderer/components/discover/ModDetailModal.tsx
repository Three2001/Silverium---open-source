import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileArchive,
  Heart,
  Loader2,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import type { GbFileEntry, GbModDetail, GbModSummary } from '../../../shared/types';
import { getLocalizedAttributeLabel, getLocalizedCharacterName } from '../../../shared/i18n';
import { useApp } from '../../state/AppContext';

interface ModDetailModalProps {
  modId: number;
  initialSummary?: GbModSummary;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function sanitizeDescriptionToLines(html?: string): string[] {
  if (!html) return [];
  const normalized = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");

  return normalized
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function ModDetailModal({ modId, initialSummary, onClose }: ModDetailModalProps) {
  const { characters, downloads, mods, refreshLibrary, notify, t, tOptional } = useApp();

  const [detail, setDetail] = useState<GbModDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [selectedCharacterId, setSelectedCharacterId] = useState<string>('');
  const [installingFileId, setInstallingFileId] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setActiveImageIdx(0);

    window.silverium
      .gbGetModDetail(modId)
      .then((res) => {
        if (!cancelled) {
          setDetail(res);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : t('modals.detail.fetchError'));
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [modId, t]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const activeData = detail ?? initialSummary;
  const images = useMemo(() => {
    const list: string[] = [];
    if (detail?.images?.length) list.push(...detail.images);
    else if (initialSummary?.images?.length) list.push(...initialSummary.images);
    if (list.length === 0 && activeData?.thumbnailUrl) {
      list.push(activeData.thumbnailUrl);
    }
    return Array.from(new Set(list));
  }, [detail, initialSummary, activeData]);

  const descriptionLines = useMemo(
    () => sanitizeDescriptionToLines(detail?.descriptionHtml),
    [detail?.descriptionHtml]
  );

  const activeDownload = downloads[modId];
  const isInstalled = mods.some((m) => m.gbModId === modId);

  const handleInstallFile = async (file: GbFileEntry) => {
    if (!activeData) return;
    setInstallingFileId(file.id);
    try {
      await window.silverium.gbDownloadAndInstall({
        modId: activeData.id,
        fileId: file.id,
        downloadUrl: file.downloadUrl,
        fileName: file.fileName,
        modName: activeData.name,
        authorName: activeData.authorName,
        thumbnailUrl: activeData.thumbnailUrl || images[0],
        characterId: selectedCharacterId || undefined,
      });
      await refreshLibrary();
      notify(t('modals.detail.toasts.installed', { name: activeData.name }), 'success');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : t('modals.detail.toasts.installFailed');
      notify(msg, 'error');
    } finally {
      setInstallingFileId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#05070e]/80 backdrop-blur-md p-6"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-[#0f1324] border border-[#e5c17b]/25 shadow-[0_24px_80px_rgba(0,0,0,0.75)]"
      >
        {/* Top Modal Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#dfe6f6]/10 bg-[#12172a]/90 px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[11px] uppercase tracking-[0.16em] text-[#e5c17b]">
              <span>{activeData?.categoryName || t('modals.detail.defaultCategory')}</span>
              {activeData?.version && (
                <span className="rounded bg-[#dfe6f6]/10 px-1.5 py-0.5 font-mono text-[10px] text-[#dfe6f6]">
                  v{activeData.version.replace(/^v/i, '')}
                </span>
              )}
              {isInstalled && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 border border-emerald-400/35 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" />
                  {t('modals.detail.installedBadge')}
                </span>
              )}
            </div>
            <h2 className="mt-1 truncate font-serif text-xl font-semibold text-[#dfe6f6]">
              {activeData?.name || t('modals.detail.modFallbackTitle', { id: modId })}
            </h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-4 text-xs text-[#8f9bbd]">
              <span className="inline-flex items-center gap-1.5">
                {activeData?.authorAvatar ? (
                  <img
                    src={activeData.authorAvatar}
                    alt={activeData.authorName}
                    className="h-4 w-4 rounded-full object-cover"
                  />
                ) : (
                  <User className="h-3.5 w-3.5" />
                )}
                {activeData?.authorName || t('modals.detail.unknownSubmitter')}
              </span>
              {activeData && (
                <>
                  <span className="inline-flex items-center gap-1">
                    <Eye className="h-3.5 w-3.5" />
                    {t('modals.detail.viewsCount', {
                      count: activeData.viewCount.toLocaleString(),
                    })}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Heart className="h-3.5 w-3.5 text-[#e5c17b]" />
                    {t('modals.detail.likesCount', {
                      count: activeData.likeCount.toLocaleString(),
                    })}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <MessageSquare className="h-3.5 w-3.5" />
                    {t('modals.detail.postsCount', {
                      count: activeData.postCount.toLocaleString(),
                    })}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeData?.profileUrl && (
              <button
                type="button"
                onClick={() => window.silverium.openExternal(activeData.profileUrl)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1a223d] border border-[#dfe6f6]/12 px-3 py-1.5 text-xs font-medium text-[#dfe6f6] hover:border-[#e5c17b]/40 hover:text-[#e5c17b] transition-colors"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                {t('modals.detail.gbButton')}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={t('modals.detail.closeAria')}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1a223d]/80 border border-[#dfe6f6]/10 text-[#8f9bbd] hover:text-[#dfe6f6] hover:border-[#dfe6f6]/25 transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Gallery */}
          {images.length > 0 && (
            <div className="space-y-3">
              <div className="relative aspect-[16/9] w-full overflow-hidden rounded-xl bg-[#090b14] border border-[#dfe6f6]/10">
                <img
                  src={images[Math.min(activeImageIdx, images.length - 1)]}
                  alt={activeData?.name || t('modals.detail.modPreviewAlt')}
                  className="h-full w-full object-contain bg-[#090b14]"
                />
              </div>
              {images.length > 1 && (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {images.map((src, idx) => (
                    <button
                      key={`${src}-${idx}`}
                      type="button"
                      onClick={() => setActiveImageIdx(idx)}
                      className={`relative h-14 w-24 shrink-0 overflow-hidden rounded-lg border transition-all ${
                        idx === activeImageIdx
                          ? 'border-[#e5c17b] ring-1 ring-[#e5c17b]/40'
                          : 'border-[#dfe6f6]/10 opacity-65 hover:opacity-100'
                      }`}
                    >
                      <img src={src} alt="" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Downloadable Files + Character Assignment */}
          <section className="rounded-xl bg-[#12172a]/80 border border-[#e5c17b]/20 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-serif text-sm font-semibold tracking-wide text-[#e5c17b] uppercase">
                  {t('modals.detail.downloadTitle')}
                </h3>
                <p className="text-xs text-[#8f9bbd] mt-0.5">{t('modals.detail.downloadDesc')}</p>
              </div>

              <div className="flex items-center gap-2">
                <label
                  htmlFor="gb-target-char"
                  className="text-xs text-[#8f9bbd] whitespace-nowrap"
                >
                  {t('modals.detail.assignTo')}
                </label>
                <select
                  id="gb-target-char"
                  value={selectedCharacterId}
                  onChange={(e) => setSelectedCharacterId(e.target.value)}
                  className="rounded-lg bg-[#090b14] border border-[#dfe6f6]/15 px-3 py-1.5 text-xs text-[#dfe6f6] focus:border-[#e5c17b]/60 focus:outline-none"
                >
                  <option value="">{t('modals.detail.autoDetectChar')}</option>
                  {characters.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {getLocalizedCharacterName(ch, tOptional).combined} (
                      {getLocalizedAttributeLabel(ch.attribute, tOptional)})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {loading ? (
              <div className="flex items-center gap-2.5 py-6 justify-center text-xs text-[#8f9bbd]">
                <Loader2 className="h-4 w-4 animate-spin text-[#e5c17b]" />
                {t('modals.detail.fetchingManifest')}
              </div>
            ) : error ? (
              <div className="flex items-center gap-2.5 rounded-lg bg-[#e05263]/10 border border-[#e05263]/30 px-4 py-3 text-xs text-[#f48b97]">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            ) : detail?.files && detail.files.length > 0 ? (
              <div className="space-y-2.5">
                {detail.files.map((file) => {
                  const isThisFileActive =
                    installingFileId === file.id ||
                    (activeDownload?.fileId === file.id &&
                      (activeDownload.status === 'downloading' ||
                        activeDownload.status === 'extracting'));
                  const avClean =
                    !file.avResult ||
                    /clean|ok|pass|safe/i.test(file.avResult);

                  return (
                    <div
                      key={file.id}
                      className="rounded-lg bg-[#090b14]/75 border border-[#dfe6f6]/10 p-3.5 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#12172a] border border-[#dfe6f6]/10 text-[#e5c17b]">
                            <FileArchive className="h-4 w-4" />
                          </span>
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium text-[#dfe6f6]">
                              {file.fileName}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-3 text-[11px] text-[#8f9bbd]">
                              <span className="font-mono">{formatBytes(file.filesize)}</span>
                              <span>
                                {t('modals.detail.downloadsCount', {
                                  count: file.downloadCount.toLocaleString(),
                                })}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 ${
                                  avClean ? 'text-emerald-400' : 'text-amber-300'
                                }`}
                              >
                                <ShieldCheck className="h-3 w-3" />
                                {file.avResult || t('modals.detail.avClean')}
                              </span>
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={isThisFileActive || installingFileId !== null}
                          onClick={() => handleInstallFile(file)}
                          className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-4 py-2 text-xs font-semibold text-[#090b14] shadow-[0_4px_16px_rgba(229,193,123,0.25)] hover:brightness-110 disabled:opacity-55 disabled:cursor-not-allowed transition-all"
                        >
                          {isThisFileActive ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              {t('modals.detail.installingBtn')}
                            </>
                          ) : (
                            <>
                              <Download className="h-3.5 w-3.5" />
                              {t('modals.detail.downloadInstallBtn')}
                            </>
                          )}
                        </button>
                      </div>

                      {activeDownload && activeDownload.fileId === file.id && (
                        <div className="pt-1">
                          <div className="flex items-center justify-between text-[11px] mb-1">
                            <span className="text-[#e5c17b]">
                              {activeDownload.status === 'downloading' &&
                                t('modals.detail.statusDownloading')}
                              {activeDownload.status === 'extracting' &&
                                t('modals.detail.statusExtracting')}
                              {activeDownload.status === 'installed' &&
                                t('modals.detail.statusInstalled')}
                              {activeDownload.status === 'error' &&
                                (activeDownload.error || t('modals.detail.statusError'))}
                            </span>
                            <span className="font-mono text-[#dfe6f6]">
                              {Math.round(activeDownload.percent || 0)}%
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1b223c]">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] transition-all duration-300"
                              style={{
                                width: `${
                                  activeDownload.status === 'installed'
                                    ? 100
                                    : Math.max(5, Math.min(100, activeDownload.percent || 0))
                                }%`,
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="py-4 text-center text-xs text-[#8f9bbd]">
                {t('modals.detail.noFiles')}
              </div>
            )}
          </section>

          {/* Description */}
          <section className="space-y-2.5">
            <h3 className="flex items-center gap-2 font-serif text-sm font-semibold uppercase tracking-wide text-[#dfe6f6]">
              <Sparkles className="h-3.5 w-3.5 text-[#e5c17b]" />
              {t('modals.detail.descriptionTitle')}
            </h3>
            <div className="rounded-xl bg-[#12172a]/55 border border-[#dfe6f6]/10 p-4 text-sm leading-relaxed text-[#dfe6f6]/85 space-y-2.5">
              {loading && !detail ? (
                <div className="h-16 animate-pulse rounded bg-[#dfe6f6]/5" />
              ) : descriptionLines.length > 0 ? (
                descriptionLines.map((line, i) => (
                  <p key={i} className="break-words">
                    {line}
                  </p>
                ))
              ) : (
                <p className="text-[#8f9bbd] italic">{t('modals.detail.noDescription')}</p>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
