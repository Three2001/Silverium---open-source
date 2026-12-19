import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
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
  const { t, characters, downloads, mods, refreshLibrary, notify } = useApp();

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
          setError(
            err instanceof Error ? err.message : 'Failed to load mod details from GameBanana.'
          );
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [modId]);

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
  const installedCopies = mods.filter((m) => m.gbModId === modId);
  const isInstalled = installedCopies.length > 0;
  const installedFileIds = new Set(
    installedCopies
      .map((mod) => mod.gbFileId)
      .filter((fileId): fileId is number => typeof fileId === 'number')
  );
  const hasOnlyLegacyInstall =
    installedCopies.length > 0 && installedFileIds.size === 0;

  const handleInstallFile = async (file: GbFileEntry) => {
    if (!activeData) return;
    setInstallingFileId(file.id);
    try {
      const installed = await window.silverium.gbDownloadAndInstall({
        modId: activeData.id,
        fileId: file.id,
        downloadUrl: file.downloadUrl,
        fileName: file.fileName,
        modName: activeData.name,
        authorName: activeData.authorName,
        thumbnailUrl: activeData.thumbnailUrl || images[0],
        characterId: selectedCharacterId || undefined,
        version: activeData.version,
        fileMd5: file.md5,
        fileDateAdded: file.dateAdded,
      });
      await refreshLibrary();
      if (installed?.tags?.includes('ReShade Preset')) {
        notify(`Imported & activated visual preset "${activeData.name}"!`, 'success');
      } else {
        notify(`Installed "${activeData.name}" into your Mod Vault.`, 'success');
      }
    } catch (err: unknown) {
      notify(
        err instanceof Error ? err.message : 'Failed to download and install archive.',
        'error'
      );
    } finally {
      setInstallingFileId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-5 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="victorian-frame relative flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-[14px] border border-[rgba(212,175,106,0.35)] bg-[#14161E] shadow-2xl"
      >
        {/* Top Modal Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[rgba(215,224,242,0.07)] bg-[#111318] px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-[#D4AF6A]">
              <span>{activeData?.categoryName || 'GameBanana Submission'}</span>
              {activeData?.version && (
                <span className="rounded bg-[#1D202A] px-1.5 py-0.5 font-mono text-[10px] text-[#ECEFF6]">
                  v{activeData.version.replace(/^v/i, '')}
                </span>
              )}
              {isInstalled && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#5CC48A]/40 bg-[#5CC48A]/14 px-2 py-0.5 text-[10px] font-semibold text-[#5CC48A]">
                  <CheckCircle2 className="h-3 w-3" />
                  Installed
                </span>
              )}
            </div>
            <h2 className="mt-1 truncate font-display text-lg font-semibold text-[#ECEFF6]">
              {activeData?.name || `Mod #${modId}`}
            </h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-4 text-xs text-[#9BA3B5]">
              <span className="inline-flex items-center gap-1.5">
                {activeData?.authorAvatar ? (
                  <img
                    src={activeData.authorAvatar}
                    alt={activeData.authorName}
                    className="h-4 w-4 rounded-full object-cover"
                  />
                ) : (
                  <User className="h-3.5 w-3.5 text-[#5E6576]" />
                )}
                {activeData?.authorName || 'Unknown Author'}
              </span>
              {activeData && (
                <>
                  <span className="inline-flex items-center gap-1">
                    <Heart className="h-3.5 w-3.5 text-[#D4AF6A]" />
                    {activeData.likeCount.toLocaleString()} likes
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Eye className="h-3.5 w-3.5" />
                    {activeData.viewCount.toLocaleString()} views
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <MessageSquare className="h-3.5 w-3.5" />
                    {activeData.postCount.toLocaleString()} comments
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {activeData?.profileUrl && (
              <button
                type="button"
                onClick={() => window.silverium.openExternal(activeData.profileUrl)}
                className="btn-obsidian inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
              >
                <span>Open Page</span>
                <ExternalLink className="h-3.5 w-3.5 text-[#D4AF6A]" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[rgba(215,224,242,0.08)] bg-[#161820] text-[#9BA3B5] hover:text-[#ECEFF6]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* Screenshot Carousel */}
          {images.length > 0 && (
            <div className="space-y-2.5">
              <div className="relative aspect-[16/9] w-full overflow-hidden rounded-[12px] border border-[rgba(215,224,242,0.08)] bg-[#0D0E12]">
                <img
                  src={images[Math.min(activeImageIdx, images.length - 1)]}
                  alt={activeData?.name || 'Mod preview'}
                  className="h-full w-full object-contain"
                />

                {images.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setActiveImageIdx((i) => (i - 1 + images.length) % images.length)
                      }
                      className="absolute left-3 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-[#0D0E12]/80 text-[#ECEFF6] backdrop-blur-md hover:border-[#D4AF6A]"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveImageIdx((i) => (i + 1) % images.length)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-[#0D0E12]/80 text-[#ECEFF6] backdrop-blur-md hover:border-[#D4AF6A]"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </>
                )}
              </div>

              {images.length > 1 && (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {images.map((src, idx) => (
                    <button
                      key={`${src}-${idx}`}
                      type="button"
                      onClick={() => setActiveImageIdx(idx)}
                      className={`relative h-14 w-24 shrink-0 overflow-hidden rounded-lg border transition ${
                        idx === activeImageIdx
                          ? 'border-[#D4AF6A] ring-1 ring-[#D4AF6A]/40'
                          : 'border-[rgba(215,224,242,0.08)] opacity-60 hover:opacity-100'
                      }`}
                    >
                      <img src={src} alt="" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Downloadable Files Section */}
          <section className="rounded-[12px] border border-[rgba(212,175,106,0.24)] bg-[#161820] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-[#ECEFF6]">
                  1-Click Download &amp; Auto-Install
                </h3>
                <p className="mt-0.5 text-xs text-[#9BA3B5]">
                  Automatically extracts UE5 <code className="text-[#D4AF6A]">.pak</code> outfits,
                  XXMI mods, and ReShade <code className="text-[#D4AF6A]">.ini</code> presets.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <label htmlFor="gb-target-char" className="whitespace-nowrap text-xs text-[#9BA3B5]">
                  Character:
                </label>
                <select
                  id="gb-target-char"
                  value={selectedCharacterId}
                  onChange={(e) => setSelectedCharacterId(e.target.value)}
                  className="rounded-lg border border-[rgba(215,224,242,0.12)] bg-[#0D0E12] px-3 py-1.5 text-xs text-[#ECEFF6] outline-none focus:border-[#D4AF6A]"
                >
                  <option value="">Auto-Detect</option>
                  {characters
                    .filter((ch) => ch.id !== 'unassigned')
                    .map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        {ch.name}
                      </option>
                    ))}
                </select>
              </div>
            </div>

            {loading ? (
              <div className="flex items-center justify-center gap-2.5 py-6 text-xs text-[#9BA3B5]">
                <Loader2 className="h-4 w-4 animate-spin text-[#D4AF6A]" />
                <span>Loading downloadable files…</span>
              </div>
            ) : error ? (
              <div className="flex items-center gap-2.5 rounded-lg border border-[#E26D6D]/35 bg-[#E26D6D]/10 px-4 py-3 text-xs text-[#fda4af]">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            ) : detail?.files && detail.files.length > 0 ? (
              <div className="space-y-2">
                {detail.files.map((file) => {
                  const isThisFileActive =
                    installingFileId === file.id ||
                    (activeDownload?.fileId === file.id &&
                      (activeDownload.status === 'downloading' ||
                        activeDownload.status === 'extracting'));
                  const matchingInstalledCopies = installedCopies.filter(
                    (mod) => mod.gbFileId === file.id
                  );
                  const hasCurrentTrackedInstall = matchingInstalledCopies.some((mod) => {
                    const storedMd5 = mod.gbFileMd5?.toLowerCase();
                    const remoteMd5 = file.md5?.toLowerCase();
                    if (storedMd5 && remoteMd5 && storedMd5 !== remoteMd5) return false;
                    if (
                      mod.gbFileDateAdded &&
                      file.dateAdded &&
                      file.dateAdded > mod.gbFileDateAdded
                    ) {
                      return false;
                    }
                    return true;
                  });
                  const isThisFileInstalled =
                    hasCurrentTrackedInstall ||
                    (hasOnlyLegacyInstall && (detail?.files?.length ?? 0) === 1);
                  const avClean = !file.avResult || /clean|ok|pass|safe/i.test(file.avResult);

                  return (
                    <div
                      key={file.id}
                      className="rounded-[10px] border border-[rgba(215,224,242,0.07)] bg-[#111318] p-3.5 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[rgba(215,224,242,0.08)] bg-[#161820] text-[#D4AF6A]">
                            <FileArchive className="h-4 w-4" />
                          </span>
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-[#ECEFF6]">
                              {file.fileName}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-3 text-[11px] text-[#9BA3B5]">
                              <span className="font-mono">{formatBytes(file.filesize)}</span>
                              <span>{file.downloadCount.toLocaleString()} downloads</span>
                              <span
                                className={`inline-flex items-center gap-1 ${
                                  avClean ? 'text-[#5CC48A]' : 'text-[#D4AF6A]'
                                }`}
                              >
                                <ShieldCheck className="h-3 w-3" />
                                {file.avResult || 'Scanned Clean'}
                              </span>
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={
                            isThisFileActive ||
                            isThisFileInstalled ||
                            installingFileId !== null
                          }
                          onClick={() => handleInstallFile(file)}
                          className="btn-chamfer-gold inline-flex items-center gap-2 px-4 py-2 text-xs disabled:opacity-50"
                        >
                          {isThisFileActive ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              <span>Installing…</span>
                            </>
                          ) : isThisFileInstalled ? (
                            <>
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>{t('discInstalled')}</span>
                            </>
                          ) : (
                            <>
                              <Download className="h-3.5 w-3.5" />
                              <span>Download &amp; Install</span>
                            </>
                          )}
                        </button>
                      </div>

                      {activeDownload && activeDownload.fileId === file.id && (
                        <div className="pt-1">
                          <div className="mb-1 flex items-center justify-between text-[11px]">
                            <span className="text-[#D4AF6A]">
                              {activeDownload.status === 'downloading' && 'Downloading archive…'}
                              {activeDownload.status === 'extracting' && 'Extracting & installing…'}
                              {activeDownload.status === 'installed' && 'Installed!'}
                              {activeDownload.status === 'error' &&
                                (activeDownload.error || 'Error during install')}
                            </span>
                            <span className="font-mono text-[#ECEFF6]">
                              {Math.round(activeDownload.percent || 0)}%
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0D0E12]">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-[#D4AF6A] to-[#f3d999] transition-all duration-300"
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
              <div className="py-4 text-center text-xs text-[#9BA3B5]">
                No downloadable archive files listed on this submission.
              </div>
            )}
          </section>

          {/* Author Notes */}
          <section className="space-y-2">
            <h3 className="flex items-center gap-2 font-display text-xs font-semibold uppercase tracking-wider text-[#9BA3B5]">
              <Sparkles className="h-3.5 w-3.5 text-[#D4AF6A]" />
              <span>Author Notes</span>
            </h3>
            <div className="rounded-[12px] border border-[rgba(215,224,242,0.07)] bg-[#161820] p-4 text-xs leading-relaxed text-[#ECEFF6]/85 space-y-2">
              {loading && !detail ? (
                <div className="h-14 animate-pulse rounded bg-[#1D202A]" />
              ) : descriptionLines.length > 0 ? (
                descriptionLines.map((line, i) => (
                  <p key={i} className="break-words">
                    {line}
                  </p>
                ))
              ) : (
                <p className="italic text-[#5E6576]">No description provided.</p>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
