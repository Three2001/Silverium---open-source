import React from 'react';
import { ArrowUpCircle, Minus, Square, X, Zap } from 'lucide-react';
import { SILVERIUM_BRANDING } from '../../../shared/branding';
import { useApp } from '../../state/AppContext';

function isNewerVersion(remote: string | undefined, current: string): boolean {
  if (!remote) return false;
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const r = parse(remote);
  const c = parse(current);
  const len = Math.max(r.length, c.length);
  for (let i = 0; i < len; i++) {
    const rv = r[i] ?? 0;
    const cv = c[i] ?? 0;
    if (rv > cv) return true;
    if (rv < cv) return false;
  }
  return false;
}

export function TitleBar() {
  const { config, gameStatus, handleTriggerReload, setTransparencyOpen, t } = useApp();
  const hasUpdate = isNewerVersion(config?.latestRemoteVersion, SILVERIUM_BRANDING.version);
  const remoteCleanVersion = config?.latestRemoteVersion?.replace(/^v/i, '');

  return (
    <div className="drag-region flex h-10 shrink-0 items-center justify-between border-b border-[#e5c17b]/15 bg-[#090b14]/95 px-3.5 select-none">
      {/* Left Crest & Wordmark */}
      <div className="flex items-center gap-2.5">
        <img
          src="./icon.png"
          alt="Silverium"
          className="h-6 w-6 shrink-0 rounded-md border border-[#e5c17b]/50 object-cover shadow-sm"
        />
        <div className="flex items-center gap-2">
          <span className="font-display text-xs font-semibold tracking-[0.18em] text-[#e5c17b] uppercase">
            {SILVERIUM_BRANDING.appName}
          </span>
          <span className="rounded-full border border-[#e5c17b]/40 bg-[#e5c17b]/15 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-[#e5c17b]">
            by 3
          </span>
          <span className="text-[10px] tracking-wider text-[#8f9bbd]">
            {t('titlebar.modHubSubtitle')}
          </span>
          <button
            onClick={() => setTransparencyOpen(true)}
            title={t('titlebar.changelogTooltip', { version: SILVERIUM_BRANDING.version })}
            className="no-drag rounded border border-[#e5c17b]/25 bg-[#e5c17b]/10 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[#e5c17b] transition hover:border-[#e5c17b]/55 hover:bg-[#e5c17b]/20"
          >
            v{SILVERIUM_BRANDING.version}
          </button>
        </div>
      </div>

      {/* Center / Right Live Game Status + Window Controls */}
      <div className="no-drag flex items-center gap-2">
        {hasUpdate && remoteCleanVersion && (
          <button
            onClick={() =>
              window.silverium?.openExternal?.(
                config?.latestReleaseUrl || SILVERIUM_BRANDING.githubReleasesUrl
              )
            }
            title={t('titlebar.updateTooltip', { version: remoteCleanVersion })}
            className="inline-flex items-center gap-1 rounded-full border border-[#e5c17b]/55 bg-[#e5c17b]/18 px-2.5 py-0.5 text-[10px] font-semibold text-[#e5c17b] shadow-sm transition hover:bg-[#e5c17b]/28"
          >
            <ArrowUpCircle className="h-3 w-3" />
            {t('titlebar.updateBadge', { version: remoteCleanVersion })}
          </button>
        )}

        {gameStatus.rpcConnected && (
          <div
            title={t('titlebar.rpcConnectedTooltip')}
            className="flex items-center gap-1 rounded-full border border-[#a884f3]/35 bg-[#a884f3]/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#c4b5fd]"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-[#a884f3]" />
            RPC
          </div>
        )}

        <div
          className={`flex items-center gap-2 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
            gameStatus.running
              ? 'border-[#4ade80]/35 bg-[#4ade80]/10 text-[#86efac]'
              : 'border-[#dfe6f6]/10 bg-[#12172a]/80 text-[#8f9bbd]'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              gameStatus.running
                ? 'animate-pulse bg-[#4ade80] shadow-[0_0_8px_#4ade80]'
                : 'bg-[#8f9bbd]/60'
            }`}
          />
          <span>{gameStatus.running ? t('titlebar.gameRunning') : t('titlebar.stagedOffline')}</span>
        </div>

        <button
          onClick={() => handleTriggerReload()}
          title={t('titlebar.f10Tooltip')}
          className="inline-flex items-center gap-1 rounded-md border border-[#e5c17b]/25 bg-[#e5c17b]/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#e5c17b] transition hover:border-[#e5c17b]/50 hover:bg-[#e5c17b]/20"
        >
          <Zap className="h-3 w-3" />
          F10
        </button>

        <div className="mx-1 h-4 w-px bg-[#dfe6f6]/10" />

        <div className="flex items-center gap-0.5">
          <button
            onClick={() => window.silverium?.minimizeWindow?.()}
            className="flex h-7 w-8 items-center justify-center rounded text-[#8f9bbd] transition hover:bg-white/10 hover:text-[#dfe6f6]"
            title={t('titlebar.minimize')}
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => window.silverium?.maximizeWindow?.()}
            className="flex h-7 w-8 items-center justify-center rounded text-[#8f9bbd] transition hover:bg-white/10 hover:text-[#dfe6f6]"
            title={t('titlebar.maximize')}
          >
            <Square className="h-3 w-3" />
          </button>
          <button
            onClick={() => window.silverium?.closeWindow?.()}
            className="flex h-7 w-8 items-center justify-center rounded text-[#8f9bbd] transition hover:bg-[#e05263]/80 hover:text-white"
            title={t('titlebar.close')}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
