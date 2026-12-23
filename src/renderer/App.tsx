import React from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useApp } from './state/AppContext';
import { TitleBar } from './components/shell/TitleBar';
import { Sidebar } from './components/shell/Sidebar';
import { TopBar } from './components/shell/TopBar';
import { SupportModal } from './components/shell/SupportModal';
import { GuidesModal } from './components/shell/GuidesModal';
import { TransparencyModal } from './components/shell/TransparencyModal';
import { TroubleshooterBar } from './components/shell/TroubleshooterBar';
import { InGameOverlayApp } from './components/overlay/InGameOverlayApp';
import { LibraryView } from './components/library/LibraryView';
import { DiscoverView } from './components/discover/DiscoverView';
import { LiveEngineView } from './components/live/LiveEngineView';
import { SettingsView } from './components/settings/SettingsView';
import { ModDetailModal } from './components/discover/ModDetailModal';

export function App() {
  const {
    activeTab,
    mods,
    detailModalTarget,
    closeModDetailModal,
    toasts,
    dismissToast,
    overlayPreviewOpen,
    setOverlayPreviewOpen,
  } = useApp();

  const isStandaloneOverlay =
    typeof window !== 'undefined' && window.location.hash.startsWith('#overlay');

  if (isStandaloneOverlay) {
    return <InGameOverlayApp />;
  }

  return (
    <div className="silverium-backdrop flex h-screen w-screen flex-col overflow-hidden text-[#ECEFF6]">
      {/* Bar 1: Unified 42px Electron Title, Mode Switcher & Play Bar */}
      <TitleBar />

      {/* Main Workspace: Collapsible Left Rail + Framed Content Stage */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar />

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#0D0E12] p-2 pt-1.5">
          <main className="relative min-h-0 flex-1 overflow-hidden rounded-[14px] border border-[rgba(215,224,242,0.07)] bg-[#12141B]/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]">
            {activeTab === 'library' && <LibraryView />}
            {activeTab === 'discover' && <DiscoverView />}
            {activeTab === 'live' && <LiveEngineView />}
            {activeTab === 'settings' && <SettingsView />}
          </main>
        </div>
      </div>

      {/* Crisp 26px Bottom Status Bar (Active Count, RPC, Zombie Cleaner, F10) */}
      <TopBar />

      {/* Global Shell Modals & Floating Helpers */}
      <SupportModal />
      <GuidesModal />
      <TransparencyModal />
      <TroubleshooterBar />
      {detailModalTarget && (
        <ModDetailModal
          modId={detailModalTarget.modId}
          installedMod={
            detailModalTarget.installedModId
              ? mods.find((m) => m.id === detailModalTarget.installedModId)
              : undefined
          }
          initialSummary={detailModalTarget.initialSummary}
          onClose={closeModDetailModal}
        />
      )}
      {overlayPreviewOpen && (
        <InGameOverlayApp
          previewMode
          onClosePreview={() => setOverlayPreviewOpen(false)}
        />
      )}

      {/* Toast Notification Stack */}
      {toasts.length > 0 && (
        <div className="pointer-events-none fixed bottom-9 right-5 z-50 flex flex-col gap-2">
          {toasts.map((toast) => {
            const toneStyles =
              toast.tone === 'success'
                ? 'border-[#5CC48A]/40 bg-[#161820]/95 text-[#86efac]'
                : toast.tone === 'error'
                  ? 'border-[#E26D6D]/45 bg-[#161820]/95 text-[#fda4af]'
                  : toast.tone === 'warning'
                    ? 'border-[#D4AF6A]/50 bg-[#161820]/95 text-[#f3d999]'
                    : 'border-[rgba(215,224,242,0.14)] bg-[#161820]/95 text-[#ECEFF6]';

            const Icon =
              toast.tone === 'success'
                ? CheckCircle2
                : toast.tone === 'error' || toast.tone === 'warning'
                  ? AlertCircle
                  : Info;

            return (
              <div
                key={toast.id}
                className={`pointer-events-auto flex max-w-sm items-center gap-2.5 rounded-[10px] border px-3.5 py-2.5 text-xs shadow-2xl backdrop-blur-xl ${toneStyles}`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="flex-1 leading-snug">{toast.message}</span>
                <button
                  onClick={() => dismissToast(toast.id)}
                  className="rounded p-0.5 opacity-60 transition hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default App;