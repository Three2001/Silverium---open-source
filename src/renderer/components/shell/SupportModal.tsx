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
  const { supportOpen, setSupportOpen, config, notify, t, tOptional } = useApp();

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
      notify(t('modals.support.openError', { label }), 'error');
    }
  };

  const openLink = async (link: SupportLink) => {
    const localizedLabel = tOptional(`modals.support.links.${link.id}.label`) || link.label;
    await openUrl(link.url, localizedLabel);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={() => setSupportOpen(false)}
    >
      <div
        className="victorian-frame w-full max-w-2xl overflow-hidden rounded-2xl border border-[#e5c17b]/35 bg-[#0f1324] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="relative border-b border-[#e5c17b]/20 bg-gradient-to-r from-[#171d36] via-[#12172a] to-[#0f1324] px-6 py-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <img
                src="./icon.png"
                alt="Silverium"
                className="h-12 w-12 shrink-0 rounded-xl border border-[#e5c17b]/45 object-cover shadow-lg shadow-[#e5c17b]/15"
              />
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="font-display text-xl font-semibold tracking-wider text-[#e5c17b]">
                    {t('modals.support.title', { appName: SILVERIUM_BRANDING.appName })}
                  </h2>
                  <span className="rounded-full border border-[#e5c17b]/40 bg-[#e5c17b]/15 px-2.5 py-0.5 text-[10px] font-semibold tracking-wide text-[#e5c17b]">
                    {t('modals.support.creatorBadge', {
                      creator: SILVERIUM_BRANDING.creatorName,
                    })}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-[#b8c4e0]">
                  {t('modals.support.subtitle', {
                    creator: SILVERIUM_BRANDING.creatorName,
                    game: SILVERIUM_BRANDING.gameTitle,
                  })}
                </p>
              </div>
            </div>
            <button
              onClick={() => setSupportOpen(false)}
              className="rounded-lg p-1.5 text-[#8f9bbd] transition hover:bg-white/5 hover:text-[#dfe6f6]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Support Links Grid */}
        <div className="grid grid-cols-1 gap-3 p-6 sm:grid-cols-2">
          {SILVERIUM_BRANDING.supportLinks.map((link) => {
            const Icon = getLinkIcon(link.id);
            const localizedLabel = tOptional(`modals.support.links.${link.id}.label`) || link.label;
            const localizedSubtitle =
              tOptional(`modals.support.links.${link.id}.subtitle`) || link.subtitle;
            const localizedBadge = link.badge
              ? tOptional(`modals.support.links.${link.id}.badge`) || link.badge
              : undefined;
            return (
              <button
                key={link.id}
                onClick={() => openLink(link)}
                className="group flex items-start justify-between gap-3 rounded-xl border border-[#dfe6f6]/10 bg-[#12172a]/85 p-4 text-left transition hover:border-[#e5c17b]/45 hover:bg-[#171f38]"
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
                      <span className="text-sm font-semibold text-[#dfe6f6] group-hover:text-[#e5c17b]">
                        {localizedLabel}
                      </span>
                      {localizedBadge && (
                        <span className="rounded-full border border-[#e5c17b]/35 bg-[#e5c17b]/15 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#e5c17b]">
                          {localizedBadge}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-[#8f9bbd]">
                      {localizedSubtitle}
                    </p>
                  </div>
                </div>
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#8f9bbd] transition group-hover:text-[#e5c17b]" />
              </button>
            );
          })}
        </div>

        {/* Supporter Honor Roll */}
        <div className="border-t border-[#dfe6f6]/10 bg-[#0b0e1a]/80 px-6 py-4">
          <div className="flex items-center justify-between">
            <span className="font-display text-xs font-semibold uppercase tracking-[0.14em] text-[#e5c17b]">
              {t('modals.support.honorRollTitle')}
            </span>
            <span className="text-[11px] text-[#8f9bbd]">
              {mergedSupporters.length > 0
                ? t('modals.support.honorRollWithPatrons')
                : t('modals.support.honorRollEmptyBadge')}
            </span>
          </div>

          {mergedSupporters.length === 0 ? (
            <div className="mt-3 flex flex-col items-center justify-between gap-3 rounded-xl border border-dashed border-[#e5c17b]/25 bg-[#12172a]/55 px-4 py-4 text-center sm:flex-row sm:text-left">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#e5c17b]/30 bg-[#e5c17b]/10 text-[#e5c17b]">
                  <Crown className="h-4 w-4" />
                </div>
                <p className="text-xs italic leading-relaxed text-[#b8c4e0]">
                  {t('modals.support.noPatronsText', {
                    creator: SILVERIUM_BRANDING.creatorName,
                  })}
                </p>
              </div>
              <button
                onClick={() =>
                  openUrl(
                    SILVERIUM_BRANDING.patreonPostUrl,
                    tOptional('modals.support.links.patreon.label') || 'Patreon'
                  )
                }
                className="btn-gold inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs"
              >
                <Crown className="h-3.5 w-3.5" />
                {t('modals.support.becomePatronBtn')}
                <ExternalLink className="h-3 w-3" />
              </button>
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              {mergedSupporters.map((supporter) => (
                <div
                  key={supporter.name}
                  className="flex items-center gap-2 rounded-lg border border-[#e5c17b]/20 bg-[#12172a]/80 px-3 py-1.5 text-xs"
                >
                  <Crown className="h-3 w-3 text-[#e5c17b]" />
                  <span className="font-medium text-[#dfe6f6]">{supporter.name}</span>
                  <span className="text-[10px] text-[#8f9bbd]">• {supporter.tier}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
