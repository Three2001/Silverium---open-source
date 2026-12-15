import React from 'react';
import { BookOpen, FolderGit2, Keyboard, ShieldAlert, Sparkles, X, Zap } from 'lucide-react';
import { useApp } from '../../state/AppContext';

export function GuidesModal() {
  const { guidesOpen, setGuidesOpen } = useApp();

  if (!guidesOpen) return null;

  const sections = [
    {
      icon: FolderGit2,
      title: '1. Installing & Deploying Mods (Zero Disk Overhead)',
      body: 'Drag and drop any .zip, .7z, or .rar archive anywhere onto the Library window, or install directly from GameBanana in the Discover tab. Silverium detects XXMI (3DMigoto .ini), UE5 .pak/.ucas/.utoc, and Win64 .asi mods automatically and deploys them via instant Windows Directory Junctions.',
    },
    {
      icon: Zap,
      title: '2. Live F10 Hot-Reload While Playing',
      body: 'Keep Silver Palace running and toggle XXMI skin mods in Silverium. With Auto-Reload enabled, Silverium sends a background F10 pulse directly to SilverPalaceClient-Win64-Shipping.exe without forcing Alt-Tab. UE5 .pak mods require a game restart.',
    },
    {
      icon: Keyboard,
      title: '3. Editing Mod Hotkeys & Variants (.ini Drawer)',
      body: 'Click the Keybinds icon on any XXMI mod card to inspect and rebind [Key*] toggles (such as clothing variants or accessories). Saving updates the mod .ini file cleanly and triggers an immediate F10 reload.',
    },
    {
      icon: ShieldAlert,
      title: '4. Anti-Cheat & Clash Safety',
      body: 'XXMI shader overrides and cosmetic UE5 .pak mods run cleanly in their respective folders. Win64 .asi / .dll plugins carry an ACE anti-cheat caution badge. If two enabled mods target the same character or shader hash, click "See what it clashes with" to resolve conflicts.',
    },
    {
      icon: Sparkles,
      title: '5. Broken Mod Bisect Troubleshooter',
      body: 'If a game patch breaks a skin or causes invisible textures, click "I\'m having issues" in the top bar. Silverium performs an automated binary search across your enabled mods to isolate the culprit in seconds.',
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={() => setGuidesOpen(false)}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-2xl border border-[#e5c17b]/25 bg-[#0f1324] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#dfe6f6]/10 bg-[#12172a]/90 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#e5c17b]/30 bg-[#e5c17b]/10 text-[#e5c17b]">
              <BookOpen className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-serif text-lg font-semibold tracking-wide text-[#dfe6f6]">
                Silverium Field Manual
              </h2>
              <p className="text-xs text-[#8f9bbd]">
                Quick reference for Silver Palace modding, F10 hot-reload, and conflict safety
              </p>
            </div>
          </div>
          <button
            onClick={() => setGuidesOpen(false)}
            className="rounded-lg p-1.5 text-[#8f9bbd] transition hover:bg-white/5 hover:text-[#dfe6f6]"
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
                className="rounded-xl border border-[#dfe6f6]/10 bg-[#12172a]/70 p-4"
              >
                <div className="flex items-center gap-2.5 text-sm font-semibold text-[#e5c17b]">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="font-serif tracking-wide">{sec.title}</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#b8c4e0]">{sec.body}</p>
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-end border-t border-[#dfe6f6]/10 bg-[#090b14]/60 px-6 py-3">
          <button
            onClick={() => setGuidesOpen(false)}
            className="rounded-lg bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-4 py-1.5 text-xs font-semibold text-[#090b14] transition hover:brightness-110"
          >
            Close Manual
          </button>
        </div>
      </div>
    </div>
  );
}
