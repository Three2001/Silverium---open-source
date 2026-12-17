import React from 'react';
import { BookOpen, Box, FolderGit2, ShieldCheck, Sparkles, X, Zap } from 'lucide-react';
import { useApp } from '../../state/AppContext';

export function GuidesModal() {
  const { guidesOpen, setGuidesOpen } = useApp();

  if (!guidesOpen) return null;

  const sections = [
    {
      icon: FolderGit2,
      title: '1. Installing Skins (.PAK / IoStore / XXMI)',
      body: 'Drag and drop any .zip, .7z, .rar, or .pak onto Mod Vault, or download straight from GameBanana in Discover. Silverium stages UE5 .pak/.utoc/.ucas skins into Binaries\\Win64\\SilveriumMods (preserving cooked IoStore container names) and links XXMI mods via zero-copy NTFS junctions.',
    },
    {
      icon: ShieldCheck,
      title: '2. Silver Palace 1.0.1.11+ Pak Loader & Modes',
      body: 'In Hybrid Mode, Silverium deploys winmm.dll + SilveriumRuntime.asi to mount skins from SilveriumMods outside Content\\Paks so 1.0.1.11 sweeps never unmount your outfits. Switch to Safe Mode anytime in the top bar to remove all mod files from the game folder in 1 click.',
    },
    {
      icon: Box,
      title: '3. 3D Outfit Viewer (.GLB / .OBJ & Piece Toggles)',
      body: 'Click "Preview" on any mod card to inspect screenshots, .dds textures, and overridden UE5 asset paths. For XXMI buffers or Blender .glb / .obj files (click "Load .GLB / .OBJ" or drag onto the viewer), you can orbit in 3D and hide/show individual outfit pieces.',
    },
    {
      icon: Zap,
      title: '4. Reloading Skins In-Game',
      body: 'UE5 .pak and .utoc/.ucas mods mount when Silver Palace boots—restart the game after toggling a .pak skin. XXMI shader mods can hot-reload live while playing using Reload (F10) or the floating [+] In-Game HUD.',
    },
    {
      icon: Sparkles,
      title: '5. Conflict Detector & Stuck Process Cleaner',
      body: 'If two enabled skins modify the same character or file, click "Fix Conflict" on the card to pick a winner. If Silver Palace leaves a stuck background process after closing, a 1-click cleanup banner appears automatically in Pak & Graphics.',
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
                Silverium Quick Guide
              </h2>
              <p className="text-xs text-[#8f9bbd]">
                Silver Palace 1.0.1.11+ Pak Loader, 3D Outfit Viewer &amp; Safe Mode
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
            Got It
          </button>
        </div>
      </div>
    </div>
  );
}