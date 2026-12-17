import React, { useState } from 'react';
import { Bookmark, Check, Layers, Plus, Trash2, X } from 'lucide-react';
import { useApp } from '../../state/AppContext';

interface PresetsModalProps {
  open: boolean;
  onClose: () => void;
}

export function PresetsModal({ open, onClose }: PresetsModalProps) {
  const { presets, mods, refreshLibrary, notify, t } = useApp();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  if (!open) return null;

  const activeCount = mods.filter((m) => m.enabled).length;

  const handleSavePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      notify(t('modals.presets.toasts.enterName'), 'warning');
      return;
    }
    setBusyId('__create__');
    try {
      await window.silverium.savePreset(trimmed, description.trim() || undefined);
      await refreshLibrary();
      setName('');
      setDescription('');
      notify(
        t('modals.presets.toasts.saved', { name: trimmed, count: activeCount }),
        'success'
      );
    } catch (err) {
      notify(
        t('modals.presets.toasts.saveFailed', {
          error: err instanceof Error ? err.message : String(err),
        }),
        'error'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleApply = async (presetId: string, presetName: string) => {
    setBusyId(presetId);
    try {
      await window.silverium.applyPreset(presetId);
      await refreshLibrary();
      notify(t('modals.presets.toasts.applied', { name: presetName }), 'success');
      onClose();
    } catch (err) {
      notify(
        t('modals.presets.toasts.applyFailed', {
          error: err instanceof Error ? err.message : String(err),
        }),
        'error'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (presetId: string, presetName: string) => {
    setBusyId(presetId);
    try {
      await window.silverium.deletePreset(presetId);
      await refreshLibrary();
      notify(t('modals.presets.toasts.deleted', { name: presetName }), 'info');
    } catch (err) {
      notify(
        t('modals.presets.toasts.deleteFailed', {
          error: err instanceof Error ? err.message : String(err),
        }),
        'error'
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-[#e5c17b]/25 bg-[#0f1324] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#dfe6f6]/10 bg-[#12172a]/90 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#e5c17b]/30 bg-[#e5c17b]/10 text-[#e5c17b]">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-serif text-lg font-semibold text-[#dfe6f6]">
                {t('modals.presets.title')}
              </h2>
              <p className="text-xs text-[#8f9bbd]">{t('modals.presets.subtitle')}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#8f9bbd] transition hover:bg-white/5 hover:text-[#dfe6f6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSavePreset} className="border-b border-[#dfe6f6]/10 p-5">
          <div className="text-xs font-medium text-[#dfe6f6]">
            {t('modals.presets.snapshotHeading', { count: activeCount })}
          </div>
          <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('modals.presets.namePlaceholder')}
              className="rounded-lg border border-[#dfe6f6]/15 bg-[#090b14] px-3 py-2 text-xs text-[#dfe6f6] outline-none focus:border-[#e5c17b]/60"
            />
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('modals.presets.notePlaceholder')}
              className="rounded-lg border border-[#dfe6f6]/15 bg-[#090b14] px-3 py-2 text-xs text-[#dfe6f6] outline-none focus:border-[#e5c17b]/60"
            />
          </div>
          <button
            type="submit"
            disabled={busyId === '__create__'}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-4 py-1.5 text-xs font-semibold text-[#090b14] transition hover:brightness-110 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            {t('modals.presets.saveBtn')}
          </button>
        </form>

        <div className="max-h-72 space-y-2.5 overflow-y-auto p-5">
          {presets.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#dfe6f6]/15 py-8 text-center">
              <Bookmark className="mx-auto h-6 w-6 text-[#8f9bbd]/50" />
              <p className="mt-2 text-xs text-[#8f9bbd]">{t('modals.presets.empty')}</p>
            </div>
          ) : (
            presets.map((preset) => (
              <div
                key={preset.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-[#dfe6f6]/10 bg-[#12172a]/80 px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-serif text-sm font-semibold text-[#dfe6f6]">
                      {preset.name}
                    </span>
                    <span className="rounded-full border border-[#e5c17b]/25 bg-[#e5c17b]/10 px-2 py-0.5 text-[10px] font-medium text-[#e5c17b]">
                      {t('modals.presets.modsCount', { count: preset.enabledModIds.length })}
                    </span>
                  </div>
                  {preset.description && (
                    <p className="mt-0.5 truncate text-xs text-[#8f9bbd]">{preset.description}</p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    onClick={() => handleApply(preset.id, preset.name)}
                    disabled={busyId === preset.id}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#e5c17b]/35 bg-[#e5c17b]/15 px-3 py-1.5 text-xs font-medium text-[#e5c17b] transition hover:bg-[#e5c17b]/25 disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" />
                    {t('modals.presets.applyBtn')}
                  </button>
                  <button
                    onClick={() => handleDelete(preset.id, preset.name)}
                    disabled={busyId === preset.id}
                    className="rounded-lg border border-[#dfe6f6]/10 p-1.5 text-[#8f9bbd] transition hover:border-[#e05263]/40 hover:bg-[#e05263]/15 hover:text-[#ff9aa6]"
                    title={t('modals.presets.deleteTooltip')}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
