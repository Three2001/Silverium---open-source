import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpCircle,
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
  RefreshCw,
  ShieldCheck,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import type {
  GbFileEntry,
  GbModDetail,
  GbModSummary,
  InstalledModOverview,
  ModItem,
} from '../../../shared/types';
import { useApp } from '../../state/AppContext';

interface ModDetailModalProps {
  modId?: number;
  installedMod?: ModItem;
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

function sanitizeDescriptionToLines(raw?: string): string[] {
  if (!raw) return [];
  const normalized = raw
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

export function ModDetailModal({
  modId,
  installedMod,
  initialSummary,
  onClose,
}: ModDetailModalProps) {
  const {
    t,
    characters,
    downloads,
    mods,
    updatingModIds,
    handleUpdateInstalledMod,
    refreshLibrary,
    notify,
  } = useApp();

  const [detail, setDetail] = useState<GbModDetail | null>(null);
  const [overview, setOverview] = useState<InstalledModOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [selectedCharacterId, setSelectedCharacterId] = useState<string>('');
  const [installingFileId, setInstallingFileId] = useState<number | null>(null);

  const effectiveGbModId = modId ?? installedMod?.gbModId ?? initialSummary?.id;
  const matchedInstalledMod = useMemo(
    () =>
      installedMod ??
      (effectiveGbModId ? mods.find((m) => m.gbModId === effectiveGbModId) : undefined),
    [installedMod, effectiveGbModId, mods]
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setActiveImageIdx(0);
    setDetail(null);
    setOverview(null);

    if (matchedInstalledMod && window.silverium?.getInstalledModOverview) {
      window.silverium
        .getInstalledModOverview(matchedInstalledMod.id)
        .then((res) => {
          if (!cancelled) {
            setOverview(res);
            setLoading(false);
          }
        })
        .catch((err: unknown) => {
          if (!cancelled) {
            setError(
              err instanceof Error ? err.message : 'Failed to load installed mod details.'
            );
            setLoading(false);
          }
        });
    } else if (effectiveGbModId) {
      window.silverium
        .gbGetModDetail(effectiveGbModId)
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
    } else {
      setLoading(false);
    }

    return () => {
      cancelled = true;
    };
  }, [matchedInstalledMod?.id, effectiveGbModId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const title =
    overview?.name ||
    detail?.name ||
    matchedInstalledMod?.name ||
    initialSummary?.name ||
    (effectiveGbModId ? `Mod #${effectiveGbModId}` : 'Mod Details');
  const categoryName =
    overview?.categoryName || detail?.categoryName || initialSummary?.categoryName;
  const subCategoryName =
    overview?.subCategoryName || detail?.subCategoryName || initialSummary?.subCategoryName;
  const version =
    overview?.version ||
    detail?.version ||
    matchedInstalledMod?.version ||
    initialSummary?.version;
  const authorName =
    overview?.authorName ||
    detail?.authorName ||
    matchedInstalledMod?.author ||
    initialSummary?.authorName;
  const authorAvatar =
    overview?.authorAvatar || detail?.authorAvatar || initialSummary?.authorAvatar;
  const profileUrl =
    overview?.profileUrl ||
    detail?.profileUrl ||
    matchedInstalledMod?.gbProfileUrl ||
    initialSummary?.profileUrl;
  const likeCount = overview?.likeCount ?? detail?.likeCount ?? initialSummary?.likeCount;
  const viewCount = overview?.viewCount ?? detail?.viewCount ?? initialSummary?.viewCount;
  const postCount = overview?.postCount ?? detail?.postCount ?? initialSummary?.postCount;
  const files = overview?.files ?? detail?.files ?? [];
  const updateInfo = matchedInstalledMod?.updateAvailable || overview?.updateAvailable;

  const images = useMemo(() => {
    const list: string[] = [];
    if (overview?.images?.length) list.push(...overview.images);
    else if (detail?.images?.length) list.push(...detail.images);
    else if (initialSummary?.images?.length) list.push(...initialSummary.images);
    if (list.length === 0 && matchedInstalledMod?.thumbnailUrl) {
      list.push(matchedInstalledMod.thumbnailUrl);
    } else if (list.length === 0 && initialSummary?.thumbnailUrl) {
      list.push(initialSummary.thumbnailUrl);
    }
    return Array.from(new Set(list));
  }, [overview, detail, initialSummary, matchedInstalledMod?.thumbnailUrl]);

  const descriptionLines = useMemo(() => {
    const html = overview?.descriptionHtml || detail?.descriptionHtml;
    if (html) {
      const parsed = sanitizeDescriptionToLines(html);
      if (parsed.length > 0) return parsed;
    }
    if (overview?.readmeText) {
      return sanitizeDescriptionToLines(overview.readmeText);
    }
    return [];
  }, [overview?.descriptionHtml, overview?.readmeText, detail?.descriptionHtml]);

  const activeDownload = effectiveGbModId ? downloads[effectiveGbModId] : undefined;
  const isInstalled = Boolean(matchedInstalledMod);
  const isUpdatingThisMod = Boolean(
    matchedInstalledMod && updatingModIds[matchedInstalledMod.id]
  );

  const handleInstallFile = async (file: GbFileEntry) => {
    if (!effectiveGbModId) return;
    setInstallingFileId(file.id);
    try {
      const installed = await window.silverium.gbDownloadAndInstall({
        modId: effectiveGbModId,
        fileId: file.id,
        downloadUrl: file.downloadUrl,
        fileName: file.fileName,
        modName: detail?.name || overview?.name || initialSummary?.name || title,
        authorName,
        thumbnailUrl: images[0],
        characterId: selectedCharacterId || undefined,
        descriptionHtml: overview?.descriptionHtml || detail?.descriptionHtml,
        version: detail?.version || overview?.version || initialSummary?.version,
        isMultiFileVariant: files.length > 1,
        categoryName,
        subCategoryName,
        fileDateAdded: file.dateAdded,
        profileUrl,
        images,
      });
      await refreshLibrary();
      if (installed?.tags?.includes('ReShade Preset')) {
        notify(`Imported & activated visual preset "${title}"!`, 'success');
      } else {
        notify(`Installed "${title}".`, 'success');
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

  const handleReplaceWithFile = async (fileId: number) => {
    if (!matchedInstalledMod) return;
    setInstallingFileId(fileId);
    try {
      await handleUpdateInstalledMod(matchedInstalledMod.id, fileId);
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
        className="victorian-frame relative flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-[14px] border border-[rgba(var(--accent-rgb),0.35)] bg-[var(--bg-surface)]/80 shadow-2xl"
      >
        {/* Top Modal Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[rgba(215,224,242,0.07)] bg-[#111318] px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--brass-accent)]">
              <span>
                {subCategoryName
                  ? `${categoryName || 'Mods'} / ${subCategoryName}`
                  : categoryName || (matchedInstalledMod ? 'Installed Mod' : 'GameBanana Submission')}
              </span>
              {version && (
                <span className="rounded bg-[var(--bg-elevated)]/90 px-1.5 py-0.5 font-mono text-[10px] text-[#ECEFF6]">
                  v{version.replace(/^v/i, '')}
                </span>
              )}
              {updateInfo && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[rgba(var(--accent-rgb),0.6)] bg-[rgba(var(--accent-rgb),0.18)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-bright)]">
                  <ArrowUpCircle className="h-3 w-3" />
                  {t('updateAvailable')}
                </span>
              )}
              {isInstalled && !updateInfo && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#5CC48A]/40 bg-[#5CC48A]/14 px-2 py-0.5 text-[10px] font-semibold text-[#5CC48A]">
                  <CheckCircle2 className="h-3 w-3" />
                  {t('installedBadge')}
                </span>
              )}
            </div>
            <h2 className="mt-1 truncate font-display text-lg font-semibold text-[#ECEFF6]">
              {title}
            </h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-4 text-xs text-[#9BA3B5]">
              <span className="inline-flex items-center gap-1.5">
                {authorAvatar ? (
                  <img
                    src={authorAvatar}
                    alt={authorName || 'Author'}
                    className="h-4 w-4 rounded-full object-cover"
                  />
                ) : (
                  <User className="h-3.5 w-3.5 text-[#5E6576]" />
                )}
                {authorName || 'Unknown Author'}
              </span>
              {likeCount !== undefined && (
                <span className="inline-flex items-center gap-1">
                  <Heart className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
                  {likeCount.toLocaleString()} likes
                </span>
              )}
              {viewCount !== undefined && (
                <span className="inline-flex items-center gap-1">
                  <Eye className="h-3.5 w-3.5" />
                  {viewCount.toLocaleString()} views
                </span>
              )}
              {postCount !== undefined && (
                <span className="inline-flex items-center gap-1">
                  <MessageSquare className="h-3.5 w-3.5" />
                  {postCount.toLocaleString()} comments
                </span>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {profileUrl && (
              <button
                type="button"
                onClick={() => window.silverium.openExternal(profileUrl)}
                className="btn-obsidian inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
              >
                <span>Open Page</span>
                <ExternalLink className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[rgba(215,224,242,0.08)] bg-[var(--bg-surface)]/88 text-[#9BA3B5] hover:text-[#ECEFF6]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* 1-Click Update Banner when an update is available */}
          {matchedInstalledMod && updateInfo && (
            <section className="flex flex-wrap items-center justify-between gap-4 rounded-[12px] border border-[rgba(var(--accent-rgb),0.55)] bg-[rgba(var(--accent-rgb),0.12)] px-4 py-3.5">
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[var(--accent-bright)]">
                  <ArrowUpCircle className="h-4 w-4 shrink-0 text-[var(--brass-accent)]" />
                  <span>
                    {t('updateAvailable')}
                    {updateInfo.latestVersion ? ` (${matchedInstalledMod.version || 'old'} -> ${updateInfo.latestVersion})` : ''}
                  </span>
                </div>
                <div className="truncate text-[11px] text-[#ECEFF6]/80">
                  {updateInfo.fileName} • {formatBytes(updateInfo.filesize)}
                  {updateInfo.description ? ` • ${updateInfo.description}` : ''}
                </div>
              </div>

              <button
                type="button"
                disabled={isUpdatingThisMod || installingFileId !== null}
                onClick={() => void handleReplaceWithFile(updateInfo.fileId)}
                className="btn-chamfer-gold inline-flex shrink-0 items-center gap-2 px-4 py-2 text-xs disabled:opacity-50"
              >
                {isUpdatingThisMod ? (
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
            </section>
          )}

          {/* Screenshot Carousel */}
          {images.length > 0 && (
            <div className="space-y-2.5">
              <div className="relative aspect-[16/9] w-full overflow-hidden rounded-[12px] border border-[rgba(215,224,242,0.08)] bg-[var(--bg-rail)]/90">
                <img
                  src={images[Math.min(activeImageIdx, images.length - 1)]}
                  alt={title}
                  className="h-full w-full object-contain"
                />

                {images.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setActiveImageIdx((i) => (i - 1 + images.length) % images.length)
                      }
                      className="absolute left-3 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-[#0D0E12]/80 text-[#ECEFF6] backdrop-blur-md hover:border-[var(--brass-accent)]"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveImageIdx((i) => (i + 1) % images.length)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-[#0D0E12]/80 text-[#ECEFF6] backdrop-blur-md hover:border-[var(--brass-accent)]"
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
                          ? 'border-[var(--brass-accent)] ring-1 ring-[var(--brass-accent)]/40'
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

          {/* Description & Notes */}
          <section className="space-y-2">
            <h3 className="flex items-center gap-2 font-display text-xs font-semibold uppercase tracking-wider text-[#9BA3B5]">
              <Sparkles className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
              <span>{t('modDescription')}</span>
            </h3>
            <div className="rounded-[12px] border border-[rgba(215,224,242,0.07)] bg-[var(--bg-surface)]/88 p-4 text-xs leading-relaxed text-[#ECEFF6]/85 space-y-2">
              {matchedInstalledMod?.notes && (
                <div className="rounded-lg border border-[rgba(var(--accent-rgb),0.25)] bg-[#111318] px-3 py-2 text-[11px] text-[var(--accent-bright)]">
                  <strong>{t('modNotes')}:</strong> {matchedInstalledMod.notes}
                </div>
              )}
              {loading && descriptionLines.length === 0 ? (
                <div className="h-14 animate-pulse rounded bg-[var(--bg-elevated)]/90" />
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

          {/* Downloadable Files Section (shown when linked to GameBanana) */}
          {effectiveGbModId && (
            <section className="rounded-[12px] border border-[rgba(var(--accent-rgb),0.24)] bg-[var(--bg-surface)]/88 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-sm font-semibold text-[#ECEFF6]">
                    {matchedInstalledMod
                      ? 'Files & In-Place Update'
                      : '1-Click Download & Auto-Install'}
                  </h3>
                  <p className="mt-0.5 text-xs text-[#9BA3B5]">
                    {matchedInstalledMod
                      ? 'Updates replace the installed mod in-place while keeping your settings and hotkeys.'
                      : 'Automatically extracts UE5 .pak outfits, XXMI mods, and ReShade .ini presets.'}
                  </p>
                </div>

                {!matchedInstalledMod && (
                  <div className="flex items-center gap-2">
                    <label htmlFor="gb-target-char" className="whitespace-nowrap text-xs text-[#9BA3B5]">
                      Character:
                    </label>
                    <select
                      id="gb-target-char"
                      value={selectedCharacterId}
                      onChange={(e) => setSelectedCharacterId(e.target.value)}
                      className="rounded-lg border border-[rgba(215,224,242,0.12)] bg-[var(--bg-rail)]/90 px-3 py-1.5 text-xs text-[#ECEFF6] outline-none focus:border-[var(--brass-accent)]"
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
                )}
              </div>

              {loading ? (
                <div className="flex items-center justify-center gap-2.5 py-6 text-xs text-[#9BA3B5]">
                  <Loader2 className="h-4 w-4 animate-spin text-[var(--brass-accent)]" />
                  <span>Loading downloadable files…</span>
                </div>
              ) : error ? (
                <div className="flex items-center gap-2.5 rounded-lg border border-[#E26D6D]/35 bg-[#E26D6D]/10 px-4 py-3 text-xs text-[#fda4af]">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              ) : files.length > 0 ? (
                <div className="space-y-2">
                  {files.map((file) => {
                    const isThisFileActive =
                      installingFileId === file.id ||
                      (activeDownload?.fileId === file.id &&
                        (activeDownload.status === 'downloading' ||
                          activeDownload.status === 'extracting'));
                    const avClean = !file.avResult || /clean|ok|pass|safe/i.test(file.avResult);
                    const isUpdateTarget = updateInfo?.fileId === file.id;

                    return (
                      <div
                        key={file.id}
                        className={`rounded-[10px] border bg-[#111318] p-3.5 space-y-2.5 ${
                          isUpdateTarget
                            ? 'border-[rgba(var(--accent-rgb),0.45)]'
                            : 'border-[rgba(215,224,242,0.07)]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[rgba(215,224,242,0.08)] bg-[var(--bg-surface)]/88 text-[var(--brass-accent)]">
                              <FileArchive className="h-4 w-4" />
                            </span>
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-[#ECEFF6]">
                                {file.fileName}
                              </div>
                              {file.description && (
                                <div className="mt-0.5 text-[11px] text-[var(--accent-bright)]/85">
                                  {file.description}
                                </div>
                              )}
                              <div className="mt-0.5 flex flex-wrap items-center gap-3 text-[11px] text-[#9BA3B5]">
                                <span className="font-mono">{formatBytes(file.filesize)}</span>
                                <span>{file.downloadCount.toLocaleString()} downloads</span>
                                <span
                                  className={`inline-flex items-center gap-1 ${
                                    avClean ? 'text-[#5CC48A]' : 'text-[var(--brass-accent)]'
                                  }`}
                                >
                                  <ShieldCheck className="h-3 w-3" />
                                  {file.avResult || 'Scanned Clean'}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            {matchedInstalledMod ? (
                              <>
                                <button
                                  type="button"
                                  disabled={
                                    isThisFileActive || installingFileId !== null || isUpdatingThisMod
                                  }
                                  onClick={() => void handleReplaceWithFile(file.id)}
                                  className="btn-chamfer-gold inline-flex items-center gap-2 px-3.5 py-2 text-xs disabled:opacity-50"
                                >
                                  {isThisFileActive ? (
                                    <>
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      <span>{t('updatingMod')}</span>
                                    </>
                                  ) : (
                                    <>
                                      <RefreshCw className="h-3.5 w-3.5" />
                                      <span>
                                        {isUpdateTarget
                                          ? t('updateModNow')
                                          : t('replaceInstalledMod')}
                                      </span>
                                    </>
                                  )}
                                </button>
                                {files.length > 1 && (
                                  <button
                                    type="button"
                                    disabled={
                                      isThisFileActive ||
                                      installingFileId !== null ||
                                      isUpdatingThisMod
                                    }
                                    onClick={() => void handleInstallFile(file)}
                                    className="btn-obsidian inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[11px] font-medium disabled:opacity-50"
                                  >
                                    <Download className="h-3 w-3 text-[var(--brass-accent)]" />
                                    <span>{t('installAsSeparate')}</span>
                                  </button>
                                )}
                              </>
                            ) : (
                              <button
                                type="button"
                                disabled={isThisFileActive || installingFileId !== null}
                                onClick={() => void handleInstallFile(file)}
                                className="btn-chamfer-gold inline-flex items-center gap-2 px-4 py-2 text-xs disabled:opacity-50"
                              >
                                {isThisFileActive ? (
                                  <>
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    <span>Installing…</span>
                                  </>
                                ) : (
                                  <>
                                    <Download className="h-3.5 w-3.5" />
                                    <span>Download &amp; Install</span>
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        </div>

                        {activeDownload && activeDownload.fileId === file.id && (
                          <div className="pt-1">
                            <div className="mb-1 flex items-center justify-between text-[11px]">
                              <span className="text-[var(--brass-accent)]">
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
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-rail)]/90">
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
          )}
        </div>
      </div>
    </div>
  );
}
