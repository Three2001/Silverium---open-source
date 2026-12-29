import React from 'react';
import { BookOpen, CloudDownload, FolderGit2, ShieldCheck, Sparkles, X, Zap } from 'lucide-react';
import { useApp } from '../../state/AppContext';

export function GuidesModal() {
  const { guidesOpen, setGuidesOpen } = useApp();

  if (!guidesOpen) return null;

  const sections = [
    {
      icon: FolderGit2,
      title: '1. Add your mods (.zip, .rar, .7z, or .pak)',
      body: 'Click Add Mod or drag any mod archive onto Mods, or click Install on any mod inside Discover. Silverium extracts .zip, .rar, and .7z files automatically without WinRAR or 7-Zip.',
    },
    {
      icon: ShieldCheck,
      title: '2. Turn mods on and launch the game',
      body: 'Make sure the top bar is set to Modded, flip the switch on the mods you want, and click Play. Click Vanilla anytime to pause all active mods, then click Restore Mods to turn them back on.',
    },
    {
      icon: Zap,
      title: '3. Swap outfits live without restarting',
      body: 'Toggle any .pak skin on or off in Mods or the + in-game overlay to swap outfits live in under a second with no restart or Unstuck needed. Enabling a second skin for the same character automatically swaps out the previous one.',
    },
    {
      icon: BookOpen,
      title: '4. Use the in-game overlay (+ key)',
      body: 'Press + while playing to open the Silverium overlay. Switch outfits under Mods, or open Hotkeys to trigger detected part toggles and bind custom keys. Creator menus on F7 still work normally.',
    },
    {
      icon: CloudDownload,
      title: '5. Update Silverium in one click',
      body: 'Click Updates in the left sidebar or the gold version badge at the top. Click Update & Restart Now to install new updates inside the app without downloading a new installer each time.',
    },
    {
      icon: Sparkles,
      title: '6. Fix conflicts or a stuck game process',
      body: 'If two active skins edit the same character, click Fix Conflict on the card and choose which one to keep on. Open Diagnostics if a mod causes issues, or click Close Stuck Exe if the game stays running in the background after exit.',
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={() => setGuidesOpen(false)}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-[14px] border border-[rgba(var(--accent-rgb),0.3)] bg-[#12141B] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[rgba(215,224,242,0.08)] bg-[var(--bg-surface)]/88 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-[10px] border border-[rgba(var(--accent-rgb),0.35)] bg-[rgba(var(--accent-rgb),0.12)] text-[var(--brass-accent)]">
              <BookOpen className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display text-lg font-semibold tracking-wide text-[#ECEFF6]">
                Silverium quick guide
              </h2>
              <p className="text-xs text-[#9BA3B5]">
                Simple steps for installing mods, toggles, and updates
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setGuidesOpen(false)}
            className="rounded-lg p-1.5 text-[#9BA3B5] transition hover:bg-white/[0.06] hover:text-[#ECEFF6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[70vh] space-y-3 overflow-y-auto p-6">
          {sections.map((sec) => {
            const Icon = sec.icon;
            return (
              <div
                key={sec.title}
                className="rounded-[12px] border border-[rgba(215,224,242,0.08)] bg-[var(--bg-surface)]/88 p-4"
              >
                <div className="flex items-center gap-2.5 text-sm font-semibold text-[var(--brass-accent)]">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{sec.title}</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#9BA3B5]">{sec.body}</p>
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-end border-t border-[rgba(215,224,242,0.08)] bg-[var(--bg-rail)]/90 px-6 py-3">
          <button
            type="button"
            onClick={() => setGuidesOpen(false)}
            className="rounded-lg bg-gradient-to-r from-[#DEC082] to-[#C49B52] px-4 py-1.5 text-xs font-bold text-[#0D0E12] transition hover:brightness-105"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
