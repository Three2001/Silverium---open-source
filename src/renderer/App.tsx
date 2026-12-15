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

export function App() {
  const {
    activeTab,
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
    <div className="silverium-backdrop flex h-screen w-screen flex-col overflow-hidden text-[#dfe6f6]">
      {/* Custom Frameless Victorian TitleBar */}
      <TitleBar />

      {/* Main Body: Left Sidebar + Right Content Column */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar />

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <TopBar />

          <main className="relative min-h-0 flex-1 overflow-hidden">
            {activeTab === 'library' && <LibraryView />}
            {activeTab === 'discover' && <DiscoverView />}
            {activeTab === 'live' && <LiveEngineView />}
            {activeTab === 'settings' && <SettingsView />}
          </main>
        </div>
      </div>

      {/* Global Shell Overlays */}
      <SupportModal />
      <GuidesModal />
      <TransparencyModal />
      <TroubleshooterBar />
      {overlayPreviewOpen && (
        <InGameOverlayApp
          previewMode
          onClosePreview={() => setOverlayPreviewOpen(false)}
        />
      )}

      {/* Toast Notification Stack */}
      {toasts.length > 0 && (
        <div className="pointer-events-none fixed bottom-5 left-60 z-50 flex flex-col gap-2">
          {toasts.map((toast) => {
            const toneStyles =
              toast.tone === 'success'
                ? 'border-[#4ade80]/40 bg-[#0f1324]/95 text-[#86efac]'
                : toast.tone === 'error'
                  ? 'border-[#e05263]/45 bg-[#0f1324]/95 text-[#ff9aa6]'
                  : toast.tone === 'warning'
                    ? 'border-amber-400/45 bg-[#0f1324]/95 text-amber-200'
                    : 'border-[#e5c17b]/35 bg-[#0f1324]/95 text-[#dfe6f6]';

            const Icon =
              toast.tone === 'success'
                ? CheckCircle2
                : toast.tone === 'error' || toast.tone === 'warning'
                  ? AlertCircle
                  : Info;

            return (
              <div
                key={toast.id}
                className={`pointer-events-auto flex max-w-sm items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs shadow-2xl backdrop-blur-xl ${toneStyles}`}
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
