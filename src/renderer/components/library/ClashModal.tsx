import React from 'react';
import { AlertTriangle, Power, X } from 'lucide-react';
import type { ModClash, ModItem } from '../../../shared/types';
import { useApp } from '../../state/AppContext';

interface ClashModalProps {
  mod: ModItem | null;
  clashes: ModClash[];
  onClose: () => void;
}

const REASON_LABELS: Record<ModClash['reason'], string> = {
  'shader-hash': 'Shader Hash Collision',
  'same-character': 'Same Character Slot Conflict',
  'file-collision': 'Overlapping File Path',
};

export function ClashModal({ mod, clashes, onClose }: ClashModalProps) {
  const { t, mods, handleToggleMod, refreshLibrary, notify } = useApp();

  if (!mod) return null;

  const relevantClashes = clashes.filter((c) => c.modIds.includes(mod.id));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-[14px] border border-[#E26D6D]/40 bg-[#12141B] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[rgba(215,224,242,0.08)] bg-[var(--bg-surface)]/88 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E26D6D]/40 bg-[#E26D6D]/15 text-[#fda4af]">
              <AlertTriangle className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#ECEFF6]">
                Mod Clash Inspector
              </h2>
              <p className="text-xs text-[#9BA3B5]">
                Conflicts affecting <span className="text-[var(--brass-accent)]">{mod.name}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#9BA3B5] transition hover:bg-white/[0.06] hover:text-[#ECEFF6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[65vh] space-y-3 overflow-y-auto p-5">
          {relevantClashes.length === 0 ? (
            <div className="rounded-[10px] border border-[#5CC48A]/35 bg-[#5CC48A]/10 p-4 text-center text-xs text-[#86efac]">
              No active clashes remain for this mod.
            </div>
          ) : (
            relevantClashes.map((clash, idx) => {
              const peerIds = clash.modIds.filter((id) => id !== mod.id);
              const peers = peerIds
                .map((id) => mods.find((m) => m.id === id))
                .filter((m): m is ModItem => Boolean(m));

              return (
                <div
                  key={`${clash.reason}-${idx}`}
                  className="rounded-[12px] border border-[rgba(var(--accent-rgb),0.3)] bg-[var(--bg-surface)]/88 p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full border border-[rgba(var(--accent-rgb),0.35)] bg-[rgba(var(--accent-rgb),0.12)] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-bright)]">
                      {REASON_LABELS[clash.reason]}
                    </span>
                    {clash.reason === 'same-character' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await window.silverium.updateModMeta(mod.id, { allowStack: true });
                          await refreshLibrary();
                          notify(`${t('stackTogether')}: ${mod.name}`, 'success');
                          onClose();
                        }}
                        className="rounded-md border border-[#5CC48A]/45 bg-[#5CC48A]/14 px-2.5 py-1 text-[10px] font-semibold text-[#86efac] transition hover:bg-[#5CC48A]/25"
                      >
                        {t('stackTogether')}
                      </button>
                    )}
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[#9BA3B5]">{clash.detail}</p>

                  <div className="mt-3 space-y-2">
                    {peers.map((peer) => (
                      <div
                        key={peer.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[rgba(215,224,242,0.08)] bg-[var(--bg-rail)]/90 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium text-[#ECEFF6]">
                            {peer.name}
                          </div>
                          <div className="truncate font-mono text-[10px] text-[#9BA3B5]">
                            {peer.folderName}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleToggleMod(peer.id, !peer.enabled)}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                            peer.enabled
                              ? 'border border-[#E26D6D]/40 bg-[#E26D6D]/15 text-[#fda4af] hover:bg-[#E26D6D]/25'
                              : 'border border-[#5CC48A]/35 bg-[#5CC48A]/15 text-[#86efac]'
                          }`}
                        >
                          <Power className="h-3 w-3" />
                          <span>{peer.enabled ? 'Disable' : 'Disabled'}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[rgba(215,224,242,0.08)] bg-[var(--bg-rail)]/90 px-5 py-3">
          <button
            type="button"
            onClick={() => handleToggleMod(mod.id, false)}
            disabled={!mod.enabled}
            className="rounded-lg border border-[#E26D6D]/40 bg-[#E26D6D]/15 px-3 py-1.5 text-xs font-medium text-[#fda4af] transition hover:bg-[#E26D6D]/25 disabled:opacity-40"
          >
            Disable This Mod
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[rgba(215,224,242,0.12)] bg-[var(--bg-surface)]/88 px-4 py-1.5 text-xs font-medium text-[#ECEFF6] transition hover:bg-white/[0.06]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
