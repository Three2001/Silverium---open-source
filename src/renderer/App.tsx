import React, { Suspense, useMemo } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { BACKDROP_OPTIONS } from '../shared/progression';
import { useApp } from './state/AppContext';
import { TitleBar } from './components/shell/TitleBar';
import { Sidebar } from './components/shell/Sidebar';
import { TopBar } from './components/shell/TopBar';
import { SanctumView } from './components/home/SanctumView';

const LibraryView = React.lazy(() =>
  import('./components/library/LibraryView').then((m) => ({ default: m.LibraryView }))
);
const DiscoverView = React.lazy(() =>
  import('./components/discover/DiscoverView').then((m) => ({ default: m.DiscoverView }))
);
const LiveEngineView = React.lazy(() =>
  import('./components/live/LiveEngineView').then((m) => ({ default: m.LiveEngineView }))
);
const ArchiveView = React.lazy(() =>
  import('./components/archive/ArchiveView').then((m) => ({ default: m.ArchiveView }))
);
const SettingsView = React.lazy(() =>
  import('./components/settings/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const SupportModal = React.lazy(() =>
  import('./components/shell/SupportModal').then((m) => ({ default: m.SupportModal }))
);
const GuidesModal = React.lazy(() =>
  import('./components/shell/GuidesModal').then((m) => ({ default: m.GuidesModal }))
);
const TransparencyModal = React.lazy(() =>
  import('./components/shell/TransparencyModal').then((m) => ({ default: m.TransparencyModal }))
);
const TroubleshooterBar = React.lazy(() =>
  import('./components/shell/TroubleshooterBar').then((m) => ({ default: m.TroubleshooterBar }))
);
const ModDetailModal = React.lazy(() =>
  import('./components/discover/ModDetailModal').then((m) => ({ default: m.ModDetailModal }))
);
const InGameOverlayApp = React.lazy(() =>
  import('./components/overlay/InGameOverlayApp').then((m) => ({ default: m.InGameOverlayApp }))
);

const PARTICLES = Array.from({ length: 16 }, (_, i) => ({
  id: i,
  left: `${(i * 6.4 + 3) % 95}%`,
  top: `${36 + ((i * 19) % 58)}%`,
  fallTop: `${-8 - ((i * 7) % 18)}%`,
  size: i % 3 === 0 ? 4 : i % 2 === 0 ? 3 : 2,
  petalW: i % 2 === 0 ? 7 : 5,
  petalH: i % 2 === 0 ? 11 : 8,
  dur: `${10 + (i % 6) * 2.2}s`,
  delay: `${(i * 0.85) % 8}s`,
}));

function ViewFallback() {
  return (
    <div className="flex h-full w-full items-center justify-center bg-[var(--bg-canvas)]/35">
      <div className="flex items-center gap-2.5 rounded-full border border-[rgba(var(--accent-rgb),0.28)] bg-[var(--bg-surface)]/80 px-4 py-2 text-xs font-mono text-[var(--accent-bright)] backdrop-blur-md">
        <span className="h-2 w-2 rounded-full bg-[var(--brass-accent)] animate-signal" />
        <span>Loading...</span>
      </div>
    </div>
  );
}

export function App() {
  const {
    activeTab,
    mods,
    uiStyle,
    detailModalTarget,
    closeModDetailModal,
    supportOpen,
    guidesOpen,
    transparencyOpen,
    troubleshooterOpen,
    toasts,
    dismissToast,
    overlayPreviewOpen,
    setOverlayPreviewOpen,
  } = useApp();

  const isStandaloneOverlay =
    typeof window !== 'undefined' && window.location.hash.startsWith('#overlay');

  const ambientBackdropUrl = useMemo(() => {
    if (uiStyle.backdropId === 'custom' && uiStyle.customBackdropUrl) {
      return uiStyle.customBackdropUrl;
    }
    const found = BACKDROP_OPTIONS.find((b) => b.id === uiStyle.backdropId);
    return found?.imageUrl || BACKDROP_OPTIONS[0].imageUrl;
  }, [uiStyle.backdropId, uiStyle.customBackdropUrl]);

  if (isStandaloneOverlay) {
    return (
      <Suspense fallback={null}>
        <InGameOverlayApp />
      </Suspense>
    );
  }

  const isSanctum = activeTab === 'home';
  const particleStyle =
    uiStyle.particleStyle || (uiStyle.ambientMotesEnabled ? 'motes' : 'none');

  return (
    <div className="silverium-backdrop relative flex h-screen w-screen flex-col overflow-hidden text-[#ECEFF6]">
      {/* Persistent Ambient Key Art Backdrop behind workspace views */}
      {!isSanctum && uiStyle.backdropOpacity > 0 && (
        <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
          <img
            src={ambientBackdropUrl}
            alt=""
            decoding="async"
            className={`h-full w-full object-cover ${uiStyle.kenBurnsEnabled ? 'animate-kenburns' : ''}`}
            style={{
              opacity: Math.max(0, Math.min(0.75, uiStyle.backdropOpacity)),
              filter: `blur(${Math.max(0, uiStyle.backdropBlur)}px) saturate(1.12)`,
              transform: 'scale(1.08)',
            }}
          />
          <div
            className={`absolute inset-0 transition-colors duration-200 ${
              uiStyle.backdropBlur <= 2
                ? 'bg-[var(--bg-canvas)]/55'
                : 'bg-[var(--bg-canvas)]/68'
            }`}
          />
          <div className="absolute inset-0 silvernia-grid opacity-30" />
        </div>
      )}

      {/* Ambient Particles: Gaslamp Motes / House Flora Petals / Alba Snow */}
      {particleStyle !== 'none' && (
        <div className="pointer-events-none fixed inset-0 z-[1] overflow-hidden">
          {PARTICLES.map((p) => {
            if (particleStyle === 'petals') {
              return (
                <span
                  key={p.id}
                  className="animate-petal absolute"
                  style={
                    {
                      left: p.left,
                      top: p.fallTop,
                      width: p.petalW,
                      height: p.petalH,
                      background:
                        'linear-gradient(135deg, rgba(242,125,139,0.85), rgba(200,52,72,0.55))',
                      boxShadow: '0 0 8px rgba(224,82,99,0.45)',
                      '--mote-dur': p.dur,
                      '--mote-delay': p.delay,
                    } as React.CSSProperties
                  }
                />
              );
            }
            if (particleStyle === 'snow') {
              return (
                <span
                  key={p.id}
                  className="animate-snow absolute rounded-full"
                  style={
                    {
                      left: p.left,
                      top: p.fallTop,
                      width: p.size + 1,
                      height: p.size + 1,
                      backgroundColor: '#E2F2FF',
                      boxShadow: '0 0 9px rgba(176,224,252,0.85)',
                      '--mote-dur': p.dur,
                      '--mote-delay': p.delay,
                    } as React.CSSProperties
                  }
                />
              );
            }
            return (
              <span
                key={p.id}
                className="animate-mote absolute rounded-full"
                style={
                  {
                    left: p.left,
                    top: p.top,
                    width: p.size,
                    height: p.size,
                    backgroundColor: 'var(--accent-bright)',
                    boxShadow: '0 0 10px rgba(var(--accent-rgb), 0.85)',
                    '--mote-dur': p.dur,
                    '--mote-delay': p.delay,
                  } as React.CSSProperties
                }
              />
            );
          })}
        </div>
      )}

      {/* Bar 1: Unified 42px Electron Title, Mode Switcher & Play Bar */}
      <TitleBar />

      {/* Main Workspace: Sleek 78px Navigation Rail + Framed Stage */}
      <div className="relative z-10 flex min-h-0 flex-1 overflow-hidden">
        <Sidebar />

        <div
          className={`flex min-w-0 flex-1 flex-col overflow-hidden ${
            isSanctum ? '' : 'p-2 pt-1.5'
          }`}
        >
          <main
            className={
              isSanctum
                ? 'relative min-h-0 flex-1 overflow-hidden'
                : 'silvernia-cut relative min-h-0 flex-1 overflow-hidden border border-[rgba(215,224,242,0.09)] bg-[var(--bg-rail)]/72 backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]'
            }
          >
            {activeTab === 'home' && <SanctumView />}
            {activeTab !== 'home' && (
              <Suspense fallback={<ViewFallback />}>
                {activeTab === 'library' && <LibraryView />}
                {activeTab === 'discover' && <DiscoverView />}
                {activeTab === 'live' && <LiveEngineView />}
                {activeTab === 'archive' && <ArchiveView />}
                {activeTab === 'settings' && <SettingsView />}
              </Suspense>
            )}
          </main>
        </div>
      </div>

      {/* Crisp 26px Bottom Status Bar */}
      <div className="relative z-20">
        <TopBar />
      </div>

      {/* Lazy-Mounted Shell Modals & Floating Helpers */}
      {supportOpen && (
        <Suspense fallback={null}>
          <SupportModal />
        </Suspense>
      )}
      {guidesOpen && (
        <Suspense fallback={null}>
          <GuidesModal />
        </Suspense>
      )}
      {transparencyOpen && (
        <Suspense fallback={null}>
          <TransparencyModal />
        </Suspense>
      )}
      {troubleshooterOpen && (
        <Suspense fallback={null}>
          <TroubleshooterBar />
        </Suspense>
      )}
      {detailModalTarget && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}
      {overlayPreviewOpen && (
        <Suspense fallback={null}>
          <InGameOverlayApp
            previewMode
            onClosePreview={() => setOverlayPreviewOpen(false)}
          />
        </Suspense>
      )}

      {/* Toast Notification Stack */}
      {toasts.length > 0 && (
        <div className="pointer-events-none fixed bottom-9 right-5 z-50 flex flex-col gap-2">
          {toasts.map((toast) => {
            const toneStyles =
              toast.tone === 'success'
                ? 'border-[#5CC48A]/45 bg-[#141722]/95 text-[#86efac]'
                : toast.tone === 'error'
                  ? 'border-[#E26D6D]/50 bg-[#141722]/95 text-[#fda4af]'
                  : toast.tone === 'warning'
                    ? 'border-[rgba(var(--accent-rgb),0.55)] bg-[#141722]/95 text-[var(--accent-bright)]'
                    : 'border-[rgba(215,224,242,0.16)] bg-[#141722]/95 text-[#ECEFF6]';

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
