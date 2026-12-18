import React, { useState } from 'react';
import {
  CheckCircle2,
  Code2,
  ExternalLink,
  GlobeLock,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  CODE_TRANSPARENCY_SECTIONS,
  SILVERIUM_BRANDING,
  SILVERIUM_CHANGELOG,
} from '../../../shared/branding';
import { useApp } from '../../state/AppContext';

type ModalTab = 'changelog' | 'transparency';

export function TransparencyModal() {
  const { transparencyOpen, setTransparencyOpen } = useApp();
  const [tab, setTab] = useState<ModalTab>('changelog');

  if (!transparencyOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={() => setTransparencyOpen(false)}
    >
      <div
        className="victorian-frame flex max-h-[84vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#e5c17b]/35 bg-[#0f1324] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#e5c17b]/20 bg-gradient-to-r from-[#171d36] via-[#12172a] to-[#0f1324] px-6 py-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#e5c17b]/40 bg-[#e5c17b]/15 text-[#e5c17b]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-display text-lg font-semibold tracking-wider text-[#e5c17b]">
                  Silverium v{SILVERIUM_BRANDING.version} &amp; Code Transparency
                </h2>
                <span className="rounded-full border border-[#e5c17b]/35 bg-[#e5c17b]/12 px-2 py-0.5 text-[10px] font-semibold text-[#e5c17b]">
                  by {SILVERIUM_BRANDING.creatorName}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-[#8f9bbd]">
                Release notes, client-side architecture, and verifiable safety excerpts
              </p>
            </div>
          </div>

          <button
            onClick={() => setTransparencyOpen(false)}
            className="rounded-lg p-1.5 text-[#8f9bbd] transition hover:bg-white/5 hover:text-[#dfe6f6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-2 border-b border-[#dfe6f6]/10 bg-[#0b0e1a]/80 px-6 py-2.5">
          <button
            onClick={() => setTab('changelog')}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition ${
              tab === 'changelog'
                ? 'border-[#e5c17b]/45 bg-[#e5c17b]/18 text-[#e5c17b]'
                : 'border-transparent text-[#8f9bbd] hover:bg-white/5 hover:text-[#dfe6f6]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            What&apos;s New in v{SILVERIUM_BRANDING.version}
          </button>

          <button
            onClick={() => setTab('transparency')}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition ${
              tab === 'transparency'
                ? 'border-[#e5c17b]/45 bg-[#e5c17b]/18 text-[#e5c17b]'
                : 'border-transparent text-[#8f9bbd] hover:bg-white/5 hover:text-[#dfe6f6]'
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            Code &amp; Safety Transparency
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          {tab === 'changelog' ? (
            SILVERIUM_CHANGELOG.map((rel) => (
              <div
                key={rel.version}
                className="rounded-xl border border-[#dfe6f6]/10 bg-[#12172a]/75 p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="rounded-md border border-[#e5c17b]/40 bg-[#e5c17b]/15 px-2 py-0.5 font-mono text-xs font-semibold text-[#e5c17b]">
                      v{rel.version}
                    </span>
                    <h3 className="font-display text-sm font-semibold tracking-wide text-[#dfe6f6]">
                      {rel.title}
                    </h3>
                  </div>
                  <span className="font-mono text-[11px] text-[#8f9bbd]">{rel.date}</span>
                </div>

                <ul className="mt-3.5 space-y-2">
                  {rel.highlights.map((item, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2.5 text-xs leading-relaxed text-[#b8c4e0]"
                    >
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#e5c17b]" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          ) : (
            <>
              {/* Strict 3-Domain Network Boundary Summary */}
              <div className="rounded-xl border border-[#4ade80]/30 bg-[#4ade80]/8 p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#86efac]">
                  <GlobeLock className="h-4 w-4 shrink-0" />
                  Strict 3-Domain Network Boundary • Zero Telemetry • 100% Client-Side
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#b8c4e0]">
                  Silverium only contacts{' '}
                  <span className="font-mono text-[#dfe6f6]">gamebanana.com</span> (Silver Palace
                  Game ID 24145 mods),{' '}
                  <span className="font-mono text-[#dfe6f6]">
                    github.com / raw.githubusercontent.com
                  </span>{' '}
                  (Cloud DB, OptiScaler releases &amp; official ReShade shaders), and{' '}
                  <span className="font-mono text-[#dfe6f6]">reshade.me</span> (user-initiated
                  Official Signed Standard ReShade download). Discord Rich Presence uses only the
                  local Windows named pipe with zero outbound telemetry.
                </p>
              </div>

              {/* Verifiable Code Excerpts */}
              {CODE_TRANSPARENCY_SECTIONS.map((sec) => (
                <div
                  key={sec.id}
                  className="overflow-hidden rounded-xl border border-[#dfe6f6]/10 bg-[#12172a]/80"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#dfe6f6]/10 bg-[#0b0e1a]/70 px-4 py-3">
                    <h3 className="font-display text-xs font-semibold tracking-wide text-[#e5c17b]">
                      {sec.title}
                    </h3>
                    <span className="rounded border border-[#dfe6f6]/12 bg-[#090b14] px-2 py-0.5 font-mono text-[10px] text-[#8f9bbd]">
                      {sec.fileRef}
                    </span>
                  </div>
                  <div className="p-4">
                    <p className="text-xs leading-relaxed text-[#b8c4e0]">{sec.summary}</p>
                    <pre className="mt-3 overflow-x-auto rounded-lg border border-[#dfe6f6]/10 bg-[#090b14] p-3 font-mono text-[11px] leading-relaxed text-[#dfe6f6]">
                      <code>{sec.code}</code>
                    </pre>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[#dfe6f6]/10 bg-[#090b14]/80 px-6 py-3">
          <button
            onClick={() => window.silverium?.openExternal?.(SILVERIUM_BRANDING.githubReleasesUrl)}
            className="inline-flex items-center gap-1.5 text-xs text-[#e5c17b] hover:underline"
          >
            Official Releases on GitHub
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setTransparencyOpen(false)}
            className="btn-gold rounded-lg px-4 py-1.5 text-xs"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}