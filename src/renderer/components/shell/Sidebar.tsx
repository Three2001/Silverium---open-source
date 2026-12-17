import React from 'react';
import {
  Compass,
  Heart,
  Library,
  Settings,
  Zap,
} from 'lucide-react';
import type { NavTab } from '../../../shared/types';
import { useApp } from '../../state/AppContext';

export function Sidebar() {
  const { activeTab, setActiveTab, mods, clashes, openSupportModal, t } = useApp();

  const navItems: {
    id: NavTab;
    label: string;
    subtitle: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    {
      id: 'library',
      label: t('nav.libraryLabel'),
      subtitle: t('nav.librarySubtitle'),
      icon: Library,
    },
    {
      id: 'discover',
      label: t('nav.discoverLabel'),
      subtitle: t('nav.discoverSubtitle'),
      icon: Compass,
    },
    {
      id: 'live',
      label: t('nav.liveLabel'),
      subtitle: t('nav.liveSubtitle'),
      icon: Zap,
    },
    {
      id: 'settings',
      label: t('nav.settingsLabel'),
      subtitle: t('nav.settingsSubtitle'),
      icon: Settings,
    },
  ];

  const activeCount = mods.filter((m) => m.enabled).length;
  const totalCount = mods.length;

  return (
    <aside className="flex w-56 shrink-0 flex-col justify-between border-r border-[#e5c17b]/15 bg-[#0b0e1a]/95 p-3.5">
      <div>
        {/* Detective Archive Emblem */}
        <div className="victorian-frame rounded-xl border border-[#e5c17b]/20 bg-[#12172a]/75 p-3.5">
          <div className="flex items-center gap-2.5">
            <img
              src="./icon.png"
              alt="Silverium"
              className="h-10 w-10 shrink-0 rounded-lg border border-[#e5c17b]/45 object-cover shadow-md"
            />
            <div className="min-w-0">
              <div className="font-display text-xs font-semibold tracking-[0.14em] text-[#dfe6f6]">
                SILVERIUM
              </div>
              <div className="text-[10px] text-[#e5c17b]/90">
                {t('nav.brandSubtitle')}
              </div>
            </div>
          </div>

          <div className="gold-divider my-2.5" />

          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#8f9bbd]">{t('nav.activeMods')}</span>
            <span className="font-mono font-semibold text-[#e5c17b]">
              {activeCount} <span className="text-[#8f9bbd]/70">/ {totalCount}</span>
            </span>
          </div>
          {clashes.length > 0 && (
            <div className="mt-1 flex items-center justify-between text-[11px]">
              <span className="text-amber-300/90">{t('nav.clashes')}</span>
              <span className="rounded bg-amber-400/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
                {clashes.length}
              </span>
            </div>
          )}
        </div>

        {/* Navigation Links */}
        <nav className="mt-4 space-y-1.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`group relative flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                  isActive
                    ? 'border border-[#e5c17b]/30 bg-gradient-to-r from-[#e5c17b]/15 via-[#171e36]/80 to-transparent text-[#dfe6f6]'
                    : 'border border-transparent text-[#8f9bbd] hover:bg-white/[0.04] hover:text-[#dfe6f6]'
                }`}
              >
                {isActive && (
                  <span className="absolute left-0 top-2 bottom-2 w-0.5 rounded-r-full bg-[#e5c17b] shadow-[0_0_8px_#e5c17b]" />
                )}
                <Icon
                  className={`h-4 w-4 shrink-0 transition ${
                    isActive ? 'text-[#e5c17b]' : 'text-[#8f9bbd] group-hover:text-[#dfe6f6]'
                  }`}
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold tracking-[0.06em]">{item.label}</div>
                  <div className="truncate text-[10px] text-[#8f9bbd]">{item.subtitle}</div>
                </div>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom-left pinned Support Silverium Card */}
      <div className="pt-3">
        <button
          onClick={openSupportModal}
          className="victorian-frame group w-full rounded-xl border border-[#e5c17b]/35 bg-gradient-to-br from-[#e5c17b]/15 via-[#161c33]/90 to-[#0d1122]/95 p-3.5 text-left shadow-lg backdrop-blur-md transition hover:border-[#e5c17b]/65 hover:shadow-[#e5c17b]/10"
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#e5c17b]">
              <Heart className="h-3.5 w-3.5 fill-[#e5c17b]/30 text-[#e5c17b] transition group-hover:scale-110" />
              {t('nav.supportTitle')}
            </span>
            <span className="rounded-full border border-[#e5c17b]/30 bg-[#e5c17b]/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#e5c17b]">
              {t('nav.supportBadge')}
            </span>
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-[#b8c4e0]">
            {t('nav.supportDesc')}
          </p>
          <div className="mt-2.5 flex items-center justify-between border-t border-[#e5c17b]/15 pt-2 text-[10px] font-medium text-[#e5c17b]">
            <span>{t('nav.supportFooter')}</span>
            <span className="transition group-hover:translate-x-0.5">→</span>
          </div>
        </button>
      </div>
    </aside>
  );
}
