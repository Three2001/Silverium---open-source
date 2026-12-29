import React from 'react';
import {
  Coffee,
  Crown,
  ExternalLink,
  Github,
  Heart,
  MessageCircle,
  Sparkles,
  X,
} from 'lucide-react';
import { SILVERIUM_BRANDING, type SupportLink } from '../../../shared/branding';
import { useApp } from '../../state/AppContext';

function getLinkIcon(id: SupportLink['id']) {
  switch (id) {
    case 'patreon':
      return Crown;
    case 'kofi':
      return Heart;
    case 'buymeacoffee':
      return Coffee;
    case 'discord':
      return MessageCircle;
    case 'github':
      return Github;
    default:
      return Sparkles;
  }
}

export function SupportModal() {
  const { supportOpen, setSupportOpen, config, notify } = useApp();

  if (!supportOpen) return null;

  const mergedSupporters = (() => {
    const seen = new Set<string>();
    const list: Array<{ name: string; tier: string; since?: string }> = [];
    for (const s of [...SILVERIUM_BRANDING.supporters, ...(config?.cloudSupporters ?? [])]) {
      const key = s.name.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      list.push(s);
    }
    return list;
  })();

  const openUrl = async (url: string, label: string) => {
    try {
      await window.silverium.openExternal(url);
    } catch {
      notify(`Could not open ${label}.`, 'error');
    }
  };

  const openLink = async (link: SupportLink) => {
    await openUrl(link.url, link.label);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={() => setSupportOpen(false)}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-[14px] border border-[rgba(var(--accent-rgb),0.32)] bg-[#12141B] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative border-b border-[rgba(215,224,242,0.08)] bg-[var(--bg-surface)]/88 px-6 py-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <img
                src="./icon.png"
                alt="Silverium"
                className="h-12 w-12 shrink-0 rounded-xl border border-[rgba(var(--accent-rgb),0.4)] object-cover shadow-lg"
              />
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="font-display text-xl font-semibold tracking-wide text-[#ECEFF6]">
                    Support {SILVERIUM_BRANDING.appName}
                  </h2>
                  <span className="rounded border border-[rgba(var(--accent-rgb),0.35)] bg-[rgba(var(--accent-rgb),0.12)] px-2 py-0.5 text-[10px] font-semibold tracking-wide text-[var(--brass-accent)]">
                    by 3
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-[#9BA3B5]">
                  Help 3 keep Silverium free, ad-free, and ready for every {SILVERIUM_BRANDING.gameTitle} update.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSupportOpen(false)}
              className="rounded-lg p-1.5 text-[#9BA3B5] transition hover:bg-white/[0.06] hover:text-[#ECEFF6]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 p-6 sm:grid-cols-2">
          {SILVERIUM_BRANDING.supportLinks.map((link) => {
            const Icon = getLinkIcon(link.id);
            return (
              <button
                key={link.id}
                type="button"
                onClick={() => openLink(link)}
                className="group flex items-start justify-between gap-3 rounded-[12px] border border-[rgba(215,224,242,0.08)] bg-[var(--bg-surface)]/88 p-4 text-left transition hover:border-[rgba(var(--accent-rgb),0.45)] hover:bg-[var(--bg-surface)]/88"
              >
                <div className="flex items-start gap-3">
                  <div
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border"
                    style={{
                      color: link.accent,
                      borderColor: `${link.accent}55`,
                      backgroundColor: `${link.accent}1a`,
                    }}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-[#ECEFF6] group-hover:text-[var(--brass-accent)]">
                        {link.label}
                      </span>
                      {link.badge && (
                        <span className="rounded border border-[rgba(var(--accent-rgb),0.35)] bg-[rgba(var(--accent-rgb),0.12)] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[var(--brass-accent)]">
                          {link.badge}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-[#9BA3B5]">
                      {link.subtitle}
                    </p>
                  </div>
                </div>
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#9BA3B5] transition group-hover:text-[var(--brass-accent)]" />
              </button>
            );
          })}
        </div>

        <div className="border-t border-[rgba(215,224,242,0.08)] bg-[var(--bg-rail)]/90 px-6 py-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--brass-accent)]">
              Supporter Honor Roll
            </span>
            <span className="text-[11px] text-[#9BA3B5]">
              {mergedSupporters.length > 0
                ? 'Thank you to our Silvernia Patrons'
                : 'Founding Patron Registry'}
            </span>
          </div>

          {mergedSupporters.length === 0 ? (
            <div className="mt-3 flex flex-col items-center justify-between gap-3 rounded-[10px] border border-dashed border-[rgba(var(--accent-rgb),0.28)] bg-[var(--bg-surface)]/88 px-4 py-4 text-center sm:flex-row sm:text-left">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[rgba(var(--accent-rgb),0.35)] bg-[rgba(var(--accent-rgb),0.12)] text-[var(--brass-accent)]">
                  <Crown className="h-4 w-4" />
                </div>
                <p className="text-xs leading-relaxed text-[#9BA3B5]">
                  No patrons inscribed yet. Support 3 on Patreon to become a founding member of the
                  Silverium Honor Roll.
                </p>
              </div>
              <button
                type="button"
                onClick={() => openUrl(SILVERIUM_BRANDING.patreonPostUrl, 'Patreon')}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#DEC082] to-[#C49B52] px-3.5 py-1.5 text-xs font-bold text-[#0D0E12] transition hover:brightness-105"
              >
                <Crown className="h-3.5 w-3.5" />
                <span>Become a Founding Patron</span>
                <ExternalLink className="h-3 w-3" />
              </button>
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              {mergedSupporters.map((supporter) => (
                <div
                  key={supporter.name}
                  className="flex items-center gap-2 rounded-lg border border-[rgba(var(--accent-rgb),0.24)] bg-[var(--bg-surface)]/88 px-3 py-1.5 text-xs"
                >
                  <Crown className="h-3 w-3 text-[var(--brass-accent)]" />
                  <span className="font-medium text-[#ECEFF6]">{supporter.name}</span>
                  <span className="text-[10px] text-[#9BA3B5]">• {supporter.tier}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
