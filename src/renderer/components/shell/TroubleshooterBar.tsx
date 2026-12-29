import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useApp } from '../../state/AppContext';

type BisectPhase = 'idle' | 'testing' | 'found';

export function TroubleshooterBar() {
  const {
    troubleshooterOpen,
    setTroubleshooterOpen,
    mods,
    refreshLibrary,
    handleTriggerReload,
    notify,
  } = useApp();

  const [phase, setPhase] = useState<BisectPhase>('idle');
  const [originalEnabledIds, setOriginalEnabledIds] = useState<string[]>([]);
  const [suspectIds, setSuspectIds] = useState<string[]>([]);
  const [activeHalfIds, setActiveHalfIds] = useState<string[]>([]);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);

  const enabledMods = useMemo(() => mods.filter((m) => m.enabled), [mods]);
  const culpritMod = useMemo(
    () => (phase === 'found' && suspectIds.length === 1 ? mods.find((m) => m.id === suspectIds[0]) : null),
    [phase, suspectIds, mods]
  );

  if (!troubleshooterOpen) return null;

  const applyExactSet = async (targetEnabled: Set<string>, scopeIds: string[]) => {
    setBusy(true);
    try {
      for (const id of scopeIds) {
        const current = mods.find((m) => m.id === id);
        const shouldBeOn = targetEnabled.has(id);
        if (current && current.enabled !== shouldBeOn) {
          await window.silverium.toggleMod(id, shouldBeOn);
        }
      }
      await refreshLibrary();
      await handleTriggerReload();
    } catch (err) {
      notify(
        `Bisect step error: ${err instanceof Error ? err.message : String(err)}`,
        'error'
      );
    } finally {
      setBusy(false);
    }
  };

  const startBisect = async () => {
    const ids = enabledMods.map((m) => m.id);
    if (ids.length < 2) {
      notify('Enable at least 2 mods to run binary-search troubleshooting.', 'warning');
      return;
    }
    const mid = Math.ceil(ids.length / 2);
    const firstHalf = ids.slice(0, mid);
    setOriginalEnabledIds(ids);
    setSuspectIds(ids);
    setActiveHalfIds(firstHalf);
    setStep(1);
    setPhase('testing');
    await applyExactSet(new Set(firstHalf), ids);
    notify(`Bisect Step 1: Enabled ${firstHalf.length} of ${ids.length} mods. Test in-game now.`, 'info');
  };

  const reportOutcome = async (issuePersists: boolean) => {
    const firstHalf = activeHalfIds;
    const secondHalf = suspectIds.filter((id) => !firstHalf.includes(id));
    const nextSuspects = issuePersists ? firstHalf : secondHalf;

    if (nextSuspects.length <= 1) {
      setSuspectIds(nextSuspects);
      setPhase('found');
      if (nextSuspects.length === 1) {
        await applyExactSet(new Set(nextSuspects), originalEnabledIds);
      }
      return;
    }

    const mid = Math.ceil(nextSuspects.length / 2);
    const nextHalf = nextSuspects.slice(0, mid);
    setSuspectIds(nextSuspects);
    setActiveHalfIds(nextHalf);
    setStep((s) => s + 1);
    await applyExactSet(new Set(nextHalf), originalEnabledIds);
  };

  const restoreOriginal = async (disableCulprit = false) => {
    const restoreSet = new Set(originalEnabledIds);
    if (disableCulprit && suspectIds[0]) {
      restoreSet.delete(suspectIds[0]);
    }
    await applyExactSet(restoreSet, originalEnabledIds);
    setPhase('idle');
    setStep(0);
    setSuspectIds([]);
    setActiveHalfIds([]);
    notify(
      disableCulprit
        ? 'Culprit mod disabled and all other mods restored.'
        : 'Restored original mod state.',
      'success'
    );
  };

  const handleClose = async () => {
    if (phase !== 'idle' && originalEnabledIds.length > 0) {
      await restoreOriginal(false);
    }
    setTroubleshooterOpen(false);
  };

  return (
    <div className="fixed bottom-9 right-5 z-40 w-[400px] rounded-[12px] border border-[rgba(var(--accent-rgb),0.32)] bg-[#12141B]/96 p-4 shadow-2xl backdrop-blur-xl">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[rgba(var(--accent-rgb),0.35)] bg-[rgba(var(--accent-rgb),0.12)] text-[var(--brass-accent)]">
            <FlaskConical className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold tracking-wide text-[#ECEFF6]">
              Broken Mod Bisect Finder
            </h3>
            <p className="text-[11px] text-[#9BA3B5]">
              Binary-search isolation for crashes, shader glitches, or missing textures
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleClose}
          className="rounded-md p-1 text-[#9BA3B5] transition hover:bg-white/[0.06] hover:text-[#ECEFF6]"
          title="Close Troubleshooter"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-3.5 border-t border-[rgba(215,224,242,0.08)] pt-3.5">
        {phase === 'idle' && (
          <div className="space-y-3">
            <p className="text-xs leading-relaxed text-[#9BA3B5]">
              Silverium will halve your{' '}
              <span className="font-semibold text-[var(--brass-accent)]">{enabledMods.length} active mods</span>{' '}
              each step and pulse <span className="font-mono text-[#ECEFF6]">F10</span> so you can
              pinpoint the exact broken mod in O(log n) steps.
            </p>
            <button
              type="button"
              onClick={startBisect}
              disabled={busy || enabledMods.length < 2}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-[#DEC082] to-[#C49B52] px-4 py-2 text-xs font-bold text-[#0D0E12] transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ShieldAlert className="h-4 w-4" />
              <span>Start Binary-Search Isolation ({enabledMods.length} active)</span>
            </button>
          </div>
        )}

        {phase === 'testing' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-lg border border-[rgba(215,224,242,0.08)] bg-[var(--bg-rail)]/90 px-3 py-2 text-xs">
              <span className="text-[#9BA3B5]">Step {step}</span>
              <span className="font-mono text-[var(--brass-accent)]">
                Testing {activeHalfIds.length} / {suspectIds.length} suspects
              </span>
            </div>
            <p className="text-xs text-[#9BA3B5]">
              Check Silver Palace now (press <span className="font-mono text-[#ECEFF6]">F10</span>{' '}
              if needed). Is the graphical glitch or issue still happening?
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => reportOutcome(true)}
                disabled={busy}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-[#E26D6D]/40 bg-[#E26D6D]/15 px-3 py-2 text-xs font-medium text-[#fda4af] transition hover:bg-[#E26D6D]/25 disabled:opacity-50"
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>Yes, Still Broken</span>
              </button>
              <button
                type="button"
                onClick={() => reportOutcome(false)}
                disabled={busy}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-[#5CC48A]/40 bg-[#5CC48A]/15 px-3 py-2 text-xs font-medium text-[#86efac] transition hover:bg-[#5CC48A]/25 disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>No, Looks Clean</span>
              </button>
            </div>
            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => handleTriggerReload()}
                disabled={busy}
                className="inline-flex items-center gap-1.5 text-[11px] text-[var(--brass-accent)] hover:underline"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Re-send F10 Pulse</span>
              </button>
              <button
                type="button"
                onClick={() => restoreOriginal(false)}
                disabled={busy}
                className="inline-flex items-center gap-1.5 text-[11px] text-[#9BA3B5] hover:text-[#ECEFF6]"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Abort &amp; Restore</span>
              </button>
            </div>
          </div>
        )}

        {phase === 'found' && (
          <div className="space-y-3">
            <div className="rounded-lg border border-[#E26D6D]/40 bg-[#E26D6D]/10 p-3">
              <div className="text-[11px] uppercase tracking-wider text-[#fda4af]">
                Culprit Isolated
              </div>
              <div className="mt-1 text-sm font-semibold text-[#ECEFF6]">
                {culpritMod ? culpritMod.name : 'No single culprit identified'}
              </div>
              {culpritMod && (
                <div className="mt-0.5 text-[11px] text-[#9BA3B5]">
                  Folder: <span className="font-mono">{culpritMod.folderName}</span>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => restoreOriginal(true)}
                disabled={busy || !culpritMod}
                className="rounded-lg bg-gradient-to-r from-[#DEC082] to-[#C49B52] px-3 py-2 text-xs font-bold text-[#0D0E12] transition hover:brightness-105 disabled:opacity-40"
              >
                Disable Culprit &amp; Restore Rest
              </button>
              <button
                type="button"
                onClick={() => restoreOriginal(false)}
                disabled={busy}
                className="rounded-lg border border-[rgba(215,224,242,0.12)] bg-[var(--bg-surface)]/88 px-3 py-2 text-xs font-medium text-[#ECEFF6] transition hover:bg-white/[0.06]"
              >
                Restore All
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
