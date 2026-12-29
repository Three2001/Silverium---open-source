import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpCircle,
  CheckCircle2,
  CloudDownload,
  Code2,
  ExternalLink,
  GlobeLock,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { AppUpdateInfo, AppUpdateProgress } from '../../../shared/types';
import {
  CODE_TRANSPARENCY_SECTIONS,
  SILVERIUM_BRANDING,
  SILVERIUM_CHANGELOG,
} from '../../../shared/branding';
import { useApp } from '../../state/AppContext';

export function TransparencyModal() {
  const {
    t,
    transparencyOpen,
    setTransparencyOpen,
    transparencyTab,
    setTransparencyTab,
    handleSyncCloudDb,
    notify,
  } = useApp();

  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [syncingDb, setSyncingDb] = useState(false);
  const [progress, setProgress] = useState<AppUpdateProgress | null>(null);

  const checkUpdates = useCallback(async () => {
    if (!window.silverium?.checkAppUpdate) return;
    setChecking(true);
    try {
      const info = await window.silverium.checkAppUpdate();
      setUpdateInfo(info);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Update check failed.', 'error');
    } finally {
      setChecking(false);
    }
  }, [notify]);

  useEffect(() => {
    if (!transparencyOpen) return;
    if (transparencyTab === 'updates' && !updateInfo && !checking) {
      void checkUpdates();
    }
  }, [transparencyOpen, transparencyTab, updateInfo, checking, checkUpdates]);

  useEffect(() => {
    if (!window.silverium?.onAppUpdateProgress) return;
    return window.silverium.onAppUpdateProgress((evt) => {
      setProgress(evt);
      if (evt.stage === 'error') {
        setInstalling(false);
        notify(evt.message, 'error');
      } else if (evt.stage === 'done') {
        setInstalling(false);
      }
    });
  }, [notify]);

  if (!transparencyOpen) return null;

  const handleInstallUpdate = async () => {
    if (!window.silverium?.installAppUpdate) return;
    setInstalling(true);
    setProgress({ stage: 'checking', percent: 5, message: 'Preparing update...' });
    const res = await window.silverium.installAppUpdate();
    if (!res.ok) {
      setInstalling(false);
      if (res.error) notify(res.error, 'warning');
    }
  };

  const handleCloudSync = async () => {
    setSyncingDb(true);
    try {
      await handleSyncCloudDb();
    } finally {
      setSyncingDb(false);
    }
  };

  const modeLabel =
    updateInfo?.updateMode === 'hot-bundle'
      ? 'Fast Hot-Update Bundle'
      : updateInfo?.updateMode === 'portable'
        ? 'Portable In-Place Update'
        : updateInfo?.updateMode === 'silent-installer'
          ? 'Silent Installer Upgrade'
          : 'GitHub Release';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={() => setTransparencyOpen(false)}
    >
      <div
        className="flex max-h-[84vh] w-full max-w-3xl flex-col overflow-hidden rounded-[14px] border border-[rgba(var(--accent-rgb),0.32)] bg-[#12141B] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[rgba(215,224,242,0.08)] bg-[var(--bg-surface)]/88 px-6 py-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-[rgba(var(--accent-rgb),0.35)] bg-[rgba(var(--accent-rgb),0.12)] text-[var(--brass-accent)]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-display text-lg font-semibold tracking-wide text-[#ECEFF6]">
                  Silverium v{SILVERIUM_BRANDING.version}
                </h2>
                <span className="rounded border border-[rgba(var(--accent-rgb),0.35)] bg-[rgba(var(--accent-rgb),0.12)] px-2 py-0.5 text-[10px] font-semibold text-[var(--brass-accent)]">
                  by {SILVERIUM_BRANDING.creatorName}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-[#9BA3B5]">
                In-app updates, release notes, and verifiable client-side safety excerpts
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setTransparencyOpen(false)}
            className="rounded-lg p-1.5 text-[#9BA3B5] transition hover:bg-white/[0.06] hover:text-[#ECEFF6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center gap-1.5 border-b border-[rgba(215,224,242,0.07)] bg-[var(--bg-rail)]/90 px-6 py-2.5">
          <button
            type="button"
            onClick={() => setTransparencyTab('updates')}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition ${
              transparencyTab === 'updates'
                ? 'border-[rgba(var(--accent-rgb),0.45)] bg-[rgba(var(--accent-rgb),0.15)] text-[var(--accent-bright)]'
                : 'border-transparent text-[#9BA3B5] hover:bg-white/[0.04] hover:text-[#ECEFF6]'
            }`}
          >
            <CloudDownload className="h-3.5 w-3.5" />
            <span>{t('updates')}</span>
            {updateInfo?.hasUpdate && (
              <span className="ml-0.5 h-2 w-2 rounded-full bg-[var(--brass-accent)]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setTransparencyTab('changelog')}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition ${
              transparencyTab === 'changelog'
                ? 'border-[rgba(var(--accent-rgb),0.45)] bg-[rgba(var(--accent-rgb),0.15)] text-[var(--accent-bright)]'
                : 'border-transparent text-[#9BA3B5] hover:bg-white/[0.04] hover:text-[#ECEFF6]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>What&apos;s New</span>
          </button>

          <button
            type="button"
            onClick={() => setTransparencyTab('transparency')}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition ${
              transparencyTab === 'transparency'
                ? 'border-[rgba(var(--accent-rgb),0.45)] bg-[rgba(var(--accent-rgb),0.15)] text-[var(--accent-bright)]'
                : 'border-transparent text-[#9BA3B5] hover:bg-white/[0.04] hover:text-[#ECEFF6]'
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            <span>Code &amp; Safety</span>
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          {transparencyTab === 'updates' && (
            <>
              <div className="rounded-[12px] border border-[rgba(215,224,242,0.08)] bg-[var(--bg-surface)]/88 p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-[#ECEFF6]">
                        Silverium App Updates
                      </span>
                      <span className="rounded bg-[var(--bg-rail)]/90 px-2 py-0.5 font-mono text-[10px] text-[var(--brass-accent)]">
                        v{SILVERIUM_BRANDING.version}
                      </span>
                      {updateInfo?.ok && !updateInfo.hasUpdate && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#5CC48A]/35 bg-[#5CC48A]/12 px-2 py-0.5 text-[10px] font-semibold text-[#86efac]">
                          <CheckCircle2 className="h-3 w-3" />
                          <span>{t('upToDate')}</span>
                        </span>
                      )}
                      {updateInfo?.hasUpdate && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[rgba(var(--accent-rgb),0.45)] bg-[rgba(var(--accent-rgb),0.15)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-bright)]">
                          <ArrowUpCircle className="h-3 w-3" />
                          <span>v{updateInfo.latestVersion} available</span>
                        </span>
                      )}
                    </div>
                    <p className="text-xs leading-relaxed text-[#9BA3B5]">
                      Downloads compact hot-update bundles when Electron matches, or falls back
                      automatically to a silent Setup.exe upgrade.
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={checking || installing}
                    onClick={checkUpdates}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[rgba(215,224,242,0.12)] bg-[var(--bg-rail)]/90 px-3 py-1.5 text-xs font-medium text-[#ECEFF6] transition hover:border-[rgba(var(--accent-rgb),0.45)] disabled:opacity-50"
                  >
                    {checking ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--brass-accent)]" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5 text-[var(--brass-accent)]" />
                    )}
                    <span>{t('checkForUpdates')}</span>
                  </button>
                </div>

                {updateInfo && !updateInfo.ok && (
                  <div className="mt-4 rounded-lg border border-[#E26D6D]/35 bg-[#E26D6D]/10 px-3.5 py-2.5 text-xs text-[#fda4af]">
                    Could not check GitHub Releases: {updateInfo.error}
                  </div>
                )}

                {updateInfo?.hasUpdate && (
                  <div className="mt-4 space-y-3 rounded-[10px] border border-[rgba(var(--accent-rgb),0.3)] bg-[var(--bg-rail)]/90 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[var(--accent-bright)]">
                        Release v{updateInfo.latestVersion}
                      </span>
                      <span className="font-mono text-[10px] text-[#9BA3B5]">
                        {modeLabel}
                        {updateInfo.assetSize
                          ? ` • ${(updateInfo.assetSize / 1024 / 1024).toFixed(1)} MB`
                          : ''}
                      </span>
                    </div>

                    {updateInfo.releaseNotes && (
                      <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[rgba(215,224,242,0.06)] bg-[#12141B] p-3 font-sans text-[11px] leading-relaxed text-[#9BA3B5]">
                        {updateInfo.releaseNotes}
                      </pre>
                    )}

                    <div className="flex flex-wrap items-center gap-2.5">
                      {updateInfo.downloadUrl && updateInfo.isPackaged ? (
                        <button
                          type="button"
                          disabled={installing}
                          onClick={handleInstallUpdate}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#DEC082] to-[#C49B52] px-4 py-2 text-xs font-bold text-[#0D0E12] transition hover:brightness-105 disabled:opacity-50"
                        >
                          {installing ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <ArrowUpCircle className="h-3.5 w-3.5" />
                          )}
                          <span>{t('installAndRestart')}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            window.silverium?.openExternal?.(updateInfo.releaseUrl)
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#DEC082] to-[#C49B52] px-4 py-2 text-xs font-bold text-[#0D0E12] transition hover:brightness-105"
                        >
                          <span>Open GitHub Release</span>
                          <ExternalLink className="h-3.5 w-3.5" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => window.silverium?.openExternal?.(updateInfo.releaseUrl)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[rgba(215,224,242,0.1)] bg-[var(--bg-surface)]/88 px-3 py-2 text-xs font-medium text-[#9BA3B5] transition hover:text-[#ECEFF6]"
                      >
                        <span>GitHub Release</span>
                        <ExternalLink className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                )}

                {progress && (
                  <div className="mt-4 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#ECEFF6]">{progress.message}</span>
                      <span className="font-mono text-[var(--brass-accent)]">{progress.percent}%</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-rail)]/90">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#C49B52] to-[#f3d999] transition-all duration-200"
                        style={{ width: `${Math.min(100, Math.max(0, progress.percent))}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="rounded-[12px] border border-[rgba(215,224,242,0.08)] bg-[var(--bg-surface)]/88 p-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="text-sm font-semibold text-[#ECEFF6]">
                      Cloud Roster &amp; Runtime Signatures
                    </div>
                    <p className="text-xs leading-relaxed text-[#9BA3B5]">
                      Refreshes character aliases, supporter roll, and Silver Palace signature
                      patterns from cloud-db.json without replacing the executable.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={syncingDb}
                    onClick={handleCloudSync}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[rgba(var(--accent-rgb),0.35)] bg-[rgba(var(--accent-rgb),0.12)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-bright)] transition hover:bg-[rgba(var(--accent-rgb),0.2)] disabled:opacity-50"
                  >
                    {syncingDb ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CloudDownload className="h-3.5 w-3.5" />
                    )}
                    <span>Sync Cloud DB</span>
                  </button>
                </div>
              </div>
            </>
          )}

          {transparencyTab === 'changelog' &&
            SILVERIUM_CHANGELOG.map((rel) => (
              <div
                key={rel.version}
                className="rounded-[12px] border border-[rgba(215,224,242,0.08)] bg-[var(--bg-surface)]/88 p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="rounded border border-[rgba(var(--accent-rgb),0.35)] bg-[rgba(var(--accent-rgb),0.12)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--brass-accent)]">
                      v{rel.version}
                    </span>
                    <h3 className="text-sm font-semibold tracking-wide text-[#ECEFF6]">
                      {rel.title}
                    </h3>
                  </div>
                  <span className="font-mono text-[11px] text-[#9BA3B5]">{rel.date}</span>
                </div>

                <ul className="mt-3.5 space-y-2">
                  {rel.highlights.map((item, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2.5 text-xs leading-relaxed text-[#9BA3B5]"
                    >
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--brass-accent)]" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}

          {transparencyTab === 'transparency' && (
            <>
              <div className="rounded-[12px] border border-[#5CC48A]/30 bg-[#5CC48A]/8 p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#86efac]">
                  <GlobeLock className="h-4 w-4 shrink-0" />
                  <span>Strict 3-Domain Network Boundary • Zero Telemetry • 100% Client-Side</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#9BA3B5]">
                  Silverium only contacts{' '}
                  <span className="font-mono text-[#ECEFF6]">gamebanana.com</span> (Silver Palace
                  Game ID 24145 mods),{' '}
                  <span className="font-mono text-[#ECEFF6]">
                    github.com / raw.githubusercontent.com
                  </span>{' '}
                  (App updates, Cloud DB, OptiScaler &amp; ReShade shaders), and{' '}
                  <span className="font-mono text-[#ECEFF6]">reshade.me</span> (user-initiated
                  Official Signed Standard ReShade download).
                </p>
              </div>

              {CODE_TRANSPARENCY_SECTIONS.map((sec) => (
                <div
                  key={sec.id}
                  className="overflow-hidden rounded-[12px] border border-[rgba(215,224,242,0.08)] bg-[var(--bg-surface)]/88"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[rgba(215,224,242,0.07)] bg-[var(--bg-rail)]/90 px-4 py-3">
                    <h3 className="text-xs font-semibold tracking-wide text-[var(--brass-accent)]">
                      {sec.title}
                    </h3>
                    <span className="rounded border border-[rgba(215,224,242,0.1)] bg-[#12141B] px-2 py-0.5 font-mono text-[10px] text-[#9BA3B5]">
                      {sec.fileRef}
                    </span>
                  </div>
                  <div className="p-4">
                    <p className="text-xs leading-relaxed text-[#9BA3B5]">{sec.summary}</p>
                    <pre className="mt-3 overflow-x-auto rounded-lg border border-[rgba(215,224,242,0.08)] bg-[var(--bg-rail)]/90 p-3 font-mono text-[11px] leading-relaxed text-[#ECEFF6]">
                      <code>{sec.code}</code>
                    </pre>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[rgba(215,224,242,0.08)] bg-[var(--bg-rail)]/90 px-6 py-3">
          <button
            type="button"
            onClick={() => window.silverium?.openExternal?.(SILVERIUM_BRANDING.githubReleasesUrl)}
            className="inline-flex items-center gap-1.5 text-xs text-[var(--brass-accent)] hover:underline"
          >
            <span>Official Releases on GitHub</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setTransparencyOpen(false)}
            className="rounded-lg border border-[rgba(215,224,242,0.12)] bg-[var(--bg-surface)]/88 px-4 py-1.5 text-xs font-semibold text-[#ECEFF6] transition hover:border-[rgba(var(--accent-rgb),0.45)]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
