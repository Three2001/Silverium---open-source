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
    t,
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
        t('modals.troubleshooter.toasts.stepError', {
          error: err instanceof Error ? err.message : String(err),
        }),
        'error'
      );
    } finally {
      setBusy(false);
    }
  };

  const startBisect = async () => {
    const ids = enabledMods.map((m) => m.id);
    if (ids.length < 2) {
      notify(t('modals.troubleshooter.toasts.needTwoMods'), 'warning');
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
    notify(
      t('modals.troubleshooter.toasts.step1Started', {
        active: firstHalf.length,
        total: ids.length,
      }),
      'info'
    );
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
        ? t('modals.troubleshooter.toasts.culpritDisabled')
        : t('modals.troubleshooter.toasts.restoredOriginal'),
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
    <div className="fixed bottom-5 right-5 z-40 w-[400px] rounded-xl border border-[#e5c17b]/30 bg-[#0f1324]/95 p-4 shadow-2xl backdrop-blur-xl">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#e5c17b]/30 bg-[#e5c17b]/10 text-[#e5c17b]">
            <FlaskConical className="h-4 w-4" />
          </div>
          <div>
            <h3 className="font-serif text-sm font-semibold tracking-wide text-[#dfe6f6]">
              {t('modals.troubleshooter.title')}
            </h3>
            <p className="text-[11px] text-[#8f9bbd]">{t('modals.troubleshooter.subtitle')}</p>
          </div>
        </div>
        <button
          onClick={handleClose}
          className="rounded-md p-1 text-[#8f9bbd] transition hover:bg-white/5 hover:text-[#dfe6f6]"
          title={t('modals.troubleshooter.closeTooltip')}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-3.5 border-t border-[#dfe6f6]/10 pt-3.5">
        {phase === 'idle' && (
          <div className="space-y-3">
            <p className="text-xs leading-relaxed text-[#b8c4e0]">
              {t('modals.troubleshooter.idleDescBefore')}{' '}
              <span className="font-semibold text-[#e5c17b]">
                {t('modals.troubleshooter.idleActiveCount', { count: enabledMods.length })}
              </span>{' '}
              {t('modals.troubleshooter.idleDescMiddle')}{' '}
              <span className="font-mono text-[#dfe6f6]">F10</span>{' '}
              {t('modals.troubleshooter.idleDescAfter')}
            </p>
            <button
              onClick={startBisect}
              disabled={busy || enabledMods.length < 2}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-4 py-2 text-xs font-semibold text-[#090b14] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ShieldAlert className="h-4 w-4" />
              {t('modals.troubleshooter.startBtn', { count: enabledMods.length })}
            </button>
          </div>
        )}

        {phase === 'testing' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-lg border border-[#dfe6f6]/10 bg-[#090b14]/70 px-3 py-2 text-xs">
              <span className="text-[#8f9bbd]">
                {t('modals.troubleshooter.stepLabel', { step })}
              </span>
              <span className="font-mono text-[#e5c17b]">
                {t('modals.troubleshooter.testingCount', {
                  active: activeHalfIds.length,
                  total: suspectIds.length,
                })}
              </span>
            </div>
            <p className="text-xs text-[#b8c4e0]">
              {t('modals.troubleshooter.testingPromptBefore')}{' '}
              <span className="font-mono text-[#dfe6f6]">F10</span>{' '}
              {t('modals.troubleshooter.testingPromptAfter')}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => reportOutcome(true)}
                disabled={busy}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-[#e05263]/40 bg-[#e05263]/15 px-3 py-2 text-xs font-medium text-[#ff9aa6] transition hover:bg-[#e05263]/25 disabled:opacity-50"
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                {t('modals.troubleshooter.yesBrokenBtn')}
              </button>
              <button
                onClick={() => reportOutcome(false)}
                disabled={busy}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-[#4ade80]/40 bg-[#4ade80]/15 px-3 py-2 text-xs font-medium text-[#86efac] transition hover:bg-[#4ade80]/25 disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {t('modals.troubleshooter.noCleanBtn')}
              </button>
            </div>
            <div className="flex items-center justify-between pt-1">
              <button
                onClick={() => handleTriggerReload()}
                disabled={busy}
                className="inline-flex items-center gap-1.5 text-[11px] text-[#e5c17b] hover:underline"
              >
                <RefreshCw className="h-3 w-3" />
                {t('modals.troubleshooter.resendF10Btn')}
              </button>
              <button
                onClick={() => restoreOriginal(false)}
                disabled={busy}
                className="inline-flex items-center gap-1.5 text-[11px] text-[#8f9bbd] hover:text-[#dfe6f6]"
              >
                <RotateCcw className="h-3 w-3" />
                {t('modals.troubleshooter.abortBtn')}
              </button>
            </div>
          </div>
        )}

        {phase === 'found' && (
          <div className="space-y-3">
            <div className="rounded-lg border border-[#e05263]/40 bg-[#e05263]/10 p-3">
              <div className="text-[11px] uppercase tracking-wider text-[#ff9aa6]">
                {t('modals.troubleshooter.culpritLabel')}
              </div>
              <div className="mt-1 font-serif text-sm font-semibold text-[#dfe6f6]">
                {culpritMod ? culpritMod.name : t('modals.troubleshooter.noCulprit')}
              </div>
              {culpritMod && (
                <div className="mt-0.5 text-[11px] text-[#8f9bbd]">
                  {t('modals.troubleshooter.folderLabel')}{' '}
                  <span className="font-mono">{culpritMod.folderName}</span>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => restoreOriginal(true)}
                disabled={busy || !culpritMod}
                className="rounded-lg bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-3 py-2 text-xs font-semibold text-[#090b14] transition hover:brightness-110 disabled:opacity-40"
              >
                {t('modals.troubleshooter.disableCulpritBtn')}
              </button>
              <button
                onClick={() => restoreOriginal(false)}
                disabled={busy}
                className="rounded-lg border border-[#dfe6f6]/15 bg-white/5 px-3 py-2 text-xs font-medium text-[#dfe6f6] transition hover:bg-white/10"
              >
                {t('modals.troubleshooter.restoreAllBtn')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
