import React from 'react';
import { AlertTriangle, Power, X } from 'lucide-react';
import type { ModClash, ModItem } from '../../../shared/types';
import { useApp } from '../../state/AppContext';

interface ClashModalProps {
  mod: ModItem | null;
  clashes: ModClash[];
  onClose: () => void;
}

export function ClashModal({ mod, clashes, onClose }: ClashModalProps) {
  const { mods, handleToggleMod, t } = useApp();

  if (!mod) return null;

  const reasonLabels: Record<ModClash['reason'], string> = {
    'shader-hash': t('modals.clash.reasons.shader-hash'),
    'same-character': t('modals.clash.reasons.same-character'),
    'file-collision': t('modals.clash.reasons.file-collision'),
  };

  const relevantClashes = clashes.filter((c) => c.modIds.includes(mod.id));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-[#e05263]/40 bg-[#0f1324] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#dfe6f6]/10 bg-[#12172a]/90 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#e05263]/40 bg-[#e05263]/15 text-[#ff9aa6]">
              <AlertTriangle className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-serif text-base font-semibold text-[#dfe6f6]">
                {t('modals.clash.title')}
              </h2>
              <p className="text-xs text-[#8f9bbd]">
                {t('modals.clash.subtitle')} <span className="text-[#e5c17b]">{mod.name}</span>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#8f9bbd] transition hover:bg-white/5 hover:text-[#dfe6f6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[65vh] space-y-3 overflow-y-auto p-5">
          {relevantClashes.length === 0 ? (
            <div className="rounded-xl border border-[#4ade80]/30 bg-[#4ade80]/10 p-4 text-center text-xs text-[#86efac]">
              {t('modals.clash.empty')}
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
                  className="rounded-xl border border-amber-400/30 bg-[#12172a]/80 p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full border border-amber-400/35 bg-amber-400/10 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                      {reasonLabels[clash.reason]}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[#b8c4e0]">{clash.detail}</p>

                  <div className="mt-3 space-y-2">
                    {peers.map((peer) => (
                      <div
                        key={peer.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[#dfe6f6]/10 bg-[#090b14]/80 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium text-[#dfe6f6]">
                            {peer.name}
                          </div>
                          <div className="truncate font-mono text-[10px] text-[#8f9bbd]">
                            {peer.folderName}
                          </div>
                        </div>
                        <button
                          onClick={() => handleToggleMod(peer.id, !peer.enabled)}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                            peer.enabled
                              ? 'border border-[#e05263]/40 bg-[#e05263]/15 text-[#ff9aa6] hover:bg-[#e05263]/25'
                              : 'border border-[#4ade80]/35 bg-[#4ade80]/15 text-[#86efac]'
                          }`}
                        >
                          <Power className="h-3 w-3" />
                          {peer.enabled
                            ? t('modals.clash.disablePeer')
                            : t('modals.clash.disabledPeer')}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[#dfe6f6]/10 bg-[#090b14]/70 px-5 py-3">
          <button
            onClick={() => handleToggleMod(mod.id, false)}
            disabled={!mod.enabled}
            className="rounded-lg border border-[#e05263]/40 bg-[#e05263]/15 px-3 py-1.5 text-xs font-medium text-[#ff9aa6] transition hover:bg-[#e05263]/25 disabled:opacity-40"
          >
            {t('modals.clash.disableThisMod')}
          </button>
          <button
            onClick={onClose}
            className="rounded-lg bg-white/10 px-4 py-1.5 text-xs font-medium text-[#dfe6f6] transition hover:bg-white/15"
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  );
}
