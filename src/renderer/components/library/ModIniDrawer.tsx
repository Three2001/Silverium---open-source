import React, { useEffect, useState } from 'react';
import { Keyboard, Save, X, Zap } from 'lucide-react';
import type { ModItem } from '../../../shared/types';
import { useApp } from '../../state/AppContext';

interface ModIniDrawerProps {
  mod: ModItem | null;
  onClose: () => void;
}

export function ModIniDrawer({ mod, onClose }: ModIniDrawerProps) {
  const { refreshLibrary, handleTriggerReload, notify, t } = useApp();
  const [draftKeys, setDraftKeys] = useState<Record<string, { key: string; activeValue?: string }>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  useEffect(() => {
    if (!mod) return;
    const initial: Record<string, { key: string; activeValue?: string }> = {};
    for (const kb of mod.iniKeybinds) {
      initial[kb.id] = { key: kb.key, activeValue: kb.activeValue };
    }
    setDraftKeys(initial);
  }, [mod]);

  if (!mod) return null;

  const handleSave = async (kbId: string) => {
    const kb = mod.iniKeybinds.find((item) => item.id === kbId);
    const draft = draftKeys[kbId];
    if (!kb || !draft) return;

    setSavingId(kbId);
    try {
      await window.silverium.saveModIniBinding({
        modId: mod.id,
        fileRelPath: kb.fileRelPath,
        section: kb.section,
        key: draft.key.trim() || kb.key,
        activeValue: draft.activeValue,
      });
      await refreshLibrary();
      await handleTriggerReload();
      notify(
        t('modals.iniDrawer.toasts.updated', {
          section: kb.section,
          key: draft.key,
        }),
        'success'
      );
    } catch (err) {
      notify(
        t('modals.iniDrawer.toasts.saveFailed', {
          error: err instanceof Error ? err.message : String(err),
        }),
        'error'
      );
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-md flex-col border-l border-[#e5c17b]/25 bg-[#0f1324] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#dfe6f6]/10 bg-[#12172a]/90 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#e5c17b]/30 bg-[#e5c17b]/10 text-[#e5c17b]">
              <Keyboard className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate font-serif text-base font-semibold text-[#dfe6f6]">
                {mod.name}
              </h2>
              <p className="text-[11px] text-[#8f9bbd]">{t('modals.iniDrawer.subtitle')}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#8f9bbd] transition hover:bg-white/5 hover:text-[#dfe6f6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {mod.iniKeybinds.length === 0 ? (
            <div className="rounded-xl border border-[#dfe6f6]/10 bg-[#12172a]/60 p-6 text-center">
              <Keyboard className="mx-auto h-7 w-7 text-[#8f9bbd]/50" />
              <p className="mt-2.5 text-sm font-medium text-[#dfe6f6]">
                {t('modals.iniDrawer.emptyTitle')}
              </p>
              <p className="mt-1 text-xs text-[#8f9bbd]">{t('modals.iniDrawer.emptyDesc')}</p>
            </div>
          ) : (
            mod.iniKeybinds.map((kb) => {
              const draft = draftKeys[kb.id] ?? { key: kb.key, activeValue: kb.activeValue };
              const varEntries = Object.entries(kb.vars || {});
              return (
                <div
                  key={kb.id}
                  className="rounded-xl border border-[#dfe6f6]/10 bg-[#12172a]/80 p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-[#e5c17b]">
                      [{kb.section}]
                    </span>
                    <span className="truncate font-mono text-[10px] text-[#8f9bbd]">
                      {kb.fileRelPath}
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-1 gap-2.5">
                    <label className="block">
                      <span className="text-[11px] font-medium uppercase tracking-wider text-[#8f9bbd]">
                        {t('modals.iniDrawer.triggerKey')}
                      </span>
                      <input
                        type="text"
                        value={draft.key}
                        onChange={(e) =>
                          setDraftKeys((prev) => ({
                            ...prev,
                            [kb.id]: { ...draft, key: e.target.value },
                          }))
                        }
                        placeholder={t('modals.iniDrawer.keyPlaceholder')}
                        className="mt-1 w-full rounded-lg border border-[#dfe6f6]/15 bg-[#090b14] px-3 py-1.5 font-mono text-xs text-[#dfe6f6] outline-none transition focus:border-[#e5c17b]/60"
                      />
                    </label>

                    {varEntries.length > 0 && (
                      <div className="rounded-lg border border-[#dfe6f6]/10 bg-[#090b14]/70 p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-[#8f9bbd]">
                          {t('modals.iniDrawer.variablesHeading')}
                        </div>
                        <div className="mt-1 space-y-1">
                          {varEntries.map(([k, v]) => (
                            <div
                              key={k}
                              className="flex items-center justify-between font-mono text-[11px]"
                            >
                              <span className="text-[#8f9bbd]">{k}</span>
                              <span className="text-[#dfe6f6]">{v}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="mt-3 flex justify-end">
                    <button
                      onClick={() => handleSave(kb.id)}
                      disabled={savingId === kb.id}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-3 py-1.5 text-xs font-semibold text-[#090b14] transition hover:brightness-110 disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {savingId === kb.id
                        ? t('modals.iniDrawer.savingBtn')
                        : t('modals.iniDrawer.saveAndPulseBtn')}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[#dfe6f6]/10 bg-[#090b14]/80 px-5 py-3 text-xs text-[#8f9bbd]">
          <span className="inline-flex items-center gap-1.5">
            <Zap className="h-3.5 w-3.5 text-[#e5c17b]" />
            {t('modals.iniDrawer.footerHint')}
          </span>
          <button
            onClick={onClose}
            className="rounded-md px-2.5 py-1 text-[#dfe6f6] hover:bg-white/5"
          >
            {t('common.done')}
          </button>
        </div>
      </div>
    </div>
  );
}
