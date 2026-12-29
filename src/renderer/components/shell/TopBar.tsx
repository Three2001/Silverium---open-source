import React, { useState } from 'react';
import {
  AlertTriangle,
  Loader2,
  PowerOff,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldCheck,
  Shuffle,
  Wrench,
  Zap,
} from 'lucide-react';
import { useApp } from '../../state/AppContext';

export function TopBar() {
  const {
    t,
    config,
    mods,
    clashes,
    gameStatus,
    setTroubleshooterOpen,
    handleToggleVanillaShield,
    handleFullRepair,
    handleSmartReload,
    refreshLibrary,
    notify,
  } = useApp();

  const [busy, setBusy] = useState<'disable' | 'random' | 'zombie' | 'sync' | 'shield' | 'repair' | null>(null);

  const activeCount = mods.filter((m) => m.enabled && !m.suspendedByMode).length;
  const pausedCount = mods.filter((m) => m.enabled && m.suspendedByMode).length;
  const hasActiveXxmi = mods.some((m) => m.enabled && !m.suspendedByMode && m.format === 'xxmi');
  const totalCount = mods.length;
  const activeMode = config?.moddingMode || gameStatus.moddingMode || 'hybrid';
  const pakReady = Boolean(gameStatus.pakLoader?.canLoadUnsignedPaks);
  const zombieCount = gameStatus.zombiePids?.length || 0;

  const onKillZombies = async () => {
    setBusy('zombie');
    try {
      const res = await window.silverium.killZombieProcesses();
      if (res.ok) {
        notify(`${t('closeStuckExe')}: ${res.killed}`, 'success');
      } else {
        notify(res.error || 'Could not close stuck process.', 'error');
      }
    } finally {
      setBusy(null);
    }
  };

  const onRandomize = async () => {
    setBusy('random');
    try {
      await window.silverium.randomizeMods();
      await refreshLibrary();
      notify(t('randomize'), 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Randomize failed.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const onDisableAll = async () => {
    setBusy('disable');
    try {
      await window.silverium.disableAllMods();
      await refreshLibrary();
      notify(t('disableAll'), 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Disable All failed.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const onToggleShield = async () => {
    setBusy('shield');
    try {
      await handleToggleVanillaShield();
    } finally {
      setBusy(null);
    }
  };

  const onSmartReload = async () => {
    setBusy('sync');
    try {
      await handleSmartReload();
    } finally {
      setBusy(null);
    }
  };

  return (
    <footer className="flex h-[26px] shrink-0 items-center justify-between border-t border-[rgba(215,224,242,0.07)] bg-[var(--bg-rail)]/90 px-3.5 text-[11px] text-[#9BA3B5] select-none">
      {/* Left Telemetry Strip */}
      <div className="flex items-center gap-3 min-w-0 overflow-hidden">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              gameStatus.running
                ? 'animate-pulse bg-[#5CC48A] shadow-[0_0_6px_#5CC48A]'
                : 'bg-[#5E6576]'
            }`}
          />
          <span className={gameStatus.running ? 'text-[#5CC48A]' : 'text-[#9BA3B5]'}>
            {gameStatus.running
              ? `${t('gameRunning')}${gameStatus.pid ? ` (${gameStatus.pid})` : ''}`
              : t('gameOffline')}
          </span>
        </span>

        <span className="text-[#5E6576]">•</span>

        <span className="font-mono text-[10px]">
          <strong className="text-[#ECEFF6]">{activeCount}</strong> / {totalCount} {t('activeWord')}
        </span>

        {clashes.length > 0 && (
          <button
            type="button"
            onClick={() => setTroubleshooterOpen(true)}
            className="inline-flex items-center gap-1 rounded bg-[#E26D6D]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#E26D6D] hover:bg-[#E26D6D]/25"
          >
            <AlertTriangle className="h-2.5 w-2.5" />
            <span>
              {clashes.length} {t('conflictWord')}
            </span>
          </button>
        )}

        <span className="hidden sm:inline text-[#5E6576]">•</span>

        <span className="hidden sm:inline-flex items-center gap-1.5 text-[10px]">
          <ShieldCheck
            className={`h-3 w-3 ${
              activeMode === 'safe'
                ? 'text-[#5CC48A]'
                : pakReady
                  ? 'text-[var(--brass-accent)]'
                  : 'text-[#5E6576]'
            }`}
          />
          <span>
            {activeMode === 'safe'
              ? t('vanillaSafeStatus')
              : pakReady
                ? t('pakReadyStatus')
                : t('pakStandbyStatus')}
          </span>
          {activeMode === 'hybrid' && !pakReady && (
            <button
              type="button"
              disabled={busy === 'repair'}
              onClick={async () => {
                setBusy('repair');
                try {
                  await handleFullRepair();
                } finally {
                  setBusy(null);
                }
              }}
              title={t('fullRepairDesc')}
              className="inline-flex items-center gap-1 rounded border border-[rgba(var(--accent-rgb),0.45)] bg-[rgba(var(--accent-rgb),0.15)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-bright)] hover:bg-[rgba(var(--accent-rgb),0.25)] disabled:opacity-50"
            >
              {busy === 'repair' ? (
                <Loader2 className="h-2.5 w-2.5 animate-spin" />
              ) : (
                <Wrench className="h-2.5 w-2.5" />
              )}
              <span>{t('fullRepairShort')}</span>
            </button>
          )}
        </span>

        {zombieCount > 0 && (
          <button
            type="button"
            disabled={busy === 'zombie'}
            onClick={onKillZombies}
            className="inline-flex items-center gap-1 rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/30"
          >
            {busy === 'zombie' ? (
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
            ) : (
              <AlertTriangle className="h-2.5 w-2.5 text-amber-300" />
            )}
            <span>
              {t('closeStuckExe')} ({zombieCount})
            </span>
          </button>
        )}
      </div>

      {/* Right Quick Micro-Controls */}
      <div className="flex items-center gap-2.5 shrink-0">
        <button
          type="button"
          disabled={busy !== null || totalCount === 0}
          onClick={onRandomize}
          title={t('randomize')}
          className="hidden md:inline-flex items-center gap-1 text-[10px] text-[#9BA3B5] transition hover:text-[var(--brass-accent)] disabled:opacity-40"
        >
          <Shuffle className="h-2.5 w-2.5" />
          <span>{t('randomize')}</span>
        </button>

        <button
          type="button"
          disabled={busy !== null || (activeMode !== 'safe' && activeCount === 0 && pausedCount === 0)}
          onClick={onToggleShield}
          title={t('vanillaShieldTip')}
          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium transition disabled:opacity-40 ${
            activeMode === 'safe'
              ? 'border border-[#5CC48A]/45 bg-[#5CC48A]/14 text-[#86efac] hover:bg-[#5CC48A]/22'
              : 'text-[#9BA3B5] hover:bg-white/[0.05] hover:text-[#86efac]'
          }`}
        >
          {busy === 'shield' ? (
            <Loader2 className="h-2.5 w-2.5 animate-spin" />
          ) : activeMode === 'safe' ? (
            <RotateCcw className="h-2.5 w-2.5" />
          ) : (
            <Shield className="h-2.5 w-2.5" />
          )}
          <span>
            {activeMode === 'safe'
              ? `${t('restoreMods')}${pausedCount > 0 ? ` (${pausedCount})` : ''}`
              : t('vanillaShield')}
          </span>
        </button>

        <button
          type="button"
          disabled={busy !== null || activeCount === 0}
          onClick={onDisableAll}
          title={t('disableAll')}
          className="hidden md:inline-flex items-center gap-1 text-[10px] text-[#9BA3B5] transition hover:text-[#E26D6D] disabled:opacity-40"
        >
          <PowerOff className="h-2.5 w-2.5" />
          <span>{t('disableAll')}</span>
        </button>

        {gameStatus.rpcConnected && (
          <>
            <span className="hidden md:inline text-[#5E6576]">•</span>
            <span
              title="Discord Rich Presence Active"
              className="inline-flex items-center gap-1 font-mono text-[10px] text-[#c4b5fd]"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[#a884f3]" />
              <span>Discord RPC</span>
            </span>
          </>
        )}

        <span className="text-[#5E6576]">•</span>

        <button
          type="button"
          disabled={busy === 'sync'}
          onClick={onSmartReload}
          title={hasActiveXxmi ? t('f10Reload') : t('liveSync')}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--brass-accent)] transition hover:bg-[rgba(var(--accent-rgb),0.15)] disabled:opacity-50"
        >
          {busy === 'sync' ? (
            <Loader2 className="h-2.5 w-2.5 animate-spin" />
          ) : hasActiveXxmi ? (
            <Zap className="h-2.5 w-2.5" />
          ) : (
            <RefreshCw className="h-2.5 w-2.5" />
          )}
          <span>{hasActiveXxmi ? t('f10Reload') : t('liveSync')}</span>
        </button>
      </div>
    </footer>
  );
}