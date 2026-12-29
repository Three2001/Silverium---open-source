import React, { useState } from 'react';
import { Bookmark, Check, Layers, Plus, Trash2, X } from 'lucide-react';
import { useApp } from '../../state/AppContext';

interface PresetsModalProps {
  open: boolean;
  onClose: () => void;
}

export function PresetsModal({ open, onClose }: PresetsModalProps) {
  const { presets, mods, refreshLibrary, notify } = useApp();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  if (!open) return null;

  const activeCount = mods.filter((m) => m.enabled).length;

  const handleSavePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      notify('Enter a preset name first.', 'warning');
      return;
    }
    setBusyId('__create__');
    try {
      await window.silverium.savePreset(trimmed, description.trim() || undefined);
      await refreshLibrary();
      setName('');
      setDescription('');
      notify(`Saved loadout preset "${trimmed}" (${activeCount} active mods).`, 'success');
    } catch (err) {
      notify(
        `Failed to save preset: ${err instanceof Error ? err.message : String(err)}`,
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
      notify(`Applied preset "${presetName}".`, 'success');
      onClose();
    } catch (err) {
      notify(
        `Failed to apply preset: ${err instanceof Error ? err.message : String(err)}`,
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
      notify(`Deleted preset "${presetName}".`, 'info');
    } catch (err) {
      notify(
        `Failed to delete preset: ${err instanceof Error ? err.message : String(err)}`,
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
        className="w-full max-w-xl overflow-hidden rounded-[14px] border border-[rgba(var(--accent-rgb),0.3)] bg-[#12141B] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[rgba(215,224,242,0.08)] bg-[var(--bg-surface)]/88 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-[10px] border border-[rgba(var(--accent-rgb),0.35)] bg-[rgba(var(--accent-rgb),0.12)] text-[var(--brass-accent)]">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-[#ECEFF6]">
                Mod Loadout Presets
              </h2>
              <p className="text-xs text-[#9BA3B5]">
                Save and switch full Silver Palace mod profiles with one click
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

        <form onSubmit={handleSavePreset} className="border-b border-[rgba(215,224,242,0.08)] p-5">
          <div className="text-xs font-medium text-[#ECEFF6]">
            Snapshot Current Loadout ({activeCount} active mods)
          </div>
          <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Preset name (e.g. Nocturnal Gala)"
              className="rounded-lg border border-[rgba(215,224,242,0.12)] bg-[var(--bg-rail)]/90 px-3 py-2 text-xs text-[#ECEFF6] outline-none focus:border-[var(--brass-accent)]"
            />
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional note"
              className="rounded-lg border border-[rgba(215,224,242,0.12)] bg-[var(--bg-rail)]/90 px-3 py-2 text-xs text-[#ECEFF6] outline-none focus:border-[var(--brass-accent)]"
            />
          </div>
          <button
            type="submit"
            disabled={busyId === '__create__'}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#DEC082] to-[#C49B52] px-4 py-1.5 text-xs font-bold text-[#0D0E12] transition hover:brightness-105 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Save Current Loadout</span>
          </button>
        </form>

        <div className="max-h-72 space-y-2.5 overflow-y-auto p-5">
          {presets.length === 0 ? (
            <div className="rounded-[12px] border border-dashed border-[rgba(215,224,242,0.12)] py-8 text-center">
              <Bookmark className="mx-auto h-6 w-6 text-[#9BA3B5]/50" />
              <p className="mt-2 text-xs text-[#9BA3B5]">
                No saved presets yet. Save your active mods above to create one.
              </p>
            </div>
          ) : (
            presets.map((preset) => (
              <div
                key={preset.id}
                className="flex items-center justify-between gap-3 rounded-[12px] border border-[rgba(215,224,242,0.08)] bg-[var(--bg-surface)]/88 px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold text-[#ECEFF6]">
                      {preset.name}
                    </span>
                    <span className="rounded border border-[rgba(var(--accent-rgb),0.3)] bg-[rgba(var(--accent-rgb),0.12)] px-2 py-0.5 text-[10px] font-medium text-[var(--brass-accent)]">
                      {preset.enabledModIds.length} mods
                    </span>
                  </div>
                  {preset.description && (
                    <p className="mt-0.5 truncate text-xs text-[#9BA3B5]">{preset.description}</p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleApply(preset.id, preset.name)}
                    disabled={busyId === preset.id}
                    className="inline-flex items-center gap-1 rounded-lg border border-[rgba(var(--accent-rgb),0.35)] bg-[rgba(var(--accent-rgb),0.15)] px-3 py-1.5 text-xs font-medium text-[var(--accent-bright)] transition hover:bg-[rgba(var(--accent-rgb),0.25)] disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Apply</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(preset.id, preset.name)}
                    disabled={busyId === preset.id}
                    className="rounded-lg border border-[rgba(215,224,242,0.1)] p-1.5 text-[#9BA3B5] transition hover:border-[#E26D6D]/40 hover:bg-[#E26D6D]/15 hover:text-[#fda4af]"
                    title="Delete Preset"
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
