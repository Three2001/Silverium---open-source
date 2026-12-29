import React from 'react';
import {
  BookOpen,
  CloudDownload,
  Compass,
  Crown,
  FlaskConical,
  Heart,
  Home,
  Layers,
  Palette,
  Settings,
} from 'lucide-react';
import type { NavTab } from '../../../shared/types';
import { SILVERIUM_BRANDING } from '../../../shared/branding';
import type { TranslationKeys } from '../../../shared/i18n';
import { useApp } from '../../state/AppContext';

function isNewerVersion(remote: string | undefined, current: string): boolean {
  if (!remote) return false;
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const r = parse(remote);
  const c = parse(current);
  const len = Math.max(r.length, c.length);
  for (let i = 0; i < len; i++) {
    const rv = r[i] ?? 0;
    const cv = c[i] ?? 0;
    if (rv > cv) return true;
    if (rv < cv) return false;
  }
  return false;
}

const MENU_ITEMS: Array<{
  id: NavTab;
  labelKey: TranslationKeys;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'home', labelKey: 'navSanctumShort', icon: Home },
  { id: 'library', labelKey: 'navVaultShort', icon: Layers },
  { id: 'discover', labelKey: 'navDiscoverShort', icon: Compass },
  { id: 'live', labelKey: 'navFiltersShort', icon: Palette },
  { id: 'archive', labelKey: 'navArchiveShort', icon: Crown },
  { id: 'settings', labelKey: 'navSettingsShort', icon: Settings },
];

export function Sidebar() {
  const {
    t,
    activeTab,
    setActiveTab,
    config,
    mods,
    clashes,
    countdown,
    claimableCommissionsCount,
    troubleshooterOpen,
    setTroubleshooterOpen,
    setGuidesOpen,
    openTransparencyModal,
    openSupportModal,
  } = useApp();

  const hasUpdate = isNewerVersion(config?.latestRemoteVersion, SILVERIUM_BRANDING.version);
  const activeModsCount = mods.filter((m) => m.enabled && !m.suspendedByMode).length;

  return (
    <aside className="relative z-20 flex w-[78px] shrink-0 flex-col items-center justify-between border-r border-[rgba(215,224,242,0.08)] bg-[var(--bg-rail)]/88 py-3.5 backdrop-blur-xl">
      <nav className="flex w-full flex-col items-center gap-1.5 px-2">
        {MENU_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              title={t(item.labelKey)}
              className={`group relative flex w-full flex-col items-center gap-1 rounded-xl border py-2.5 transition-all duration-150 ${
                isActive
                  ? 'border-[rgba(var(--accent-rgb),0.48)] bg-[rgba(var(--accent-rgb),0.14)] text-[#ECEFF6] shadow-[0_0_24px_-10px_rgba(var(--accent-rgb),0.75)]'
                  : 'border-transparent text-[#9BA3B5] hover:bg-white/[0.04] hover:text-[#ECEFF6]'
              }`}
            >
              {isActive && (
                <span
                  className="absolute -left-2 top-1/2 h-6 w-1 -translate-y-1/2 rounded-r-full"
                  style={{
                    backgroundColor: 'var(--brass-accent)',
                    boxShadow: '0 0 12px rgba(var(--accent-rgb), 0.9)',
                  }}
                />
              )}

              <Icon
                className={`h-[18px] w-[18px] transition-transform duration-150 group-hover:scale-105 ${
                  isActive ? 'text-[var(--brass-accent)]' : 'group-hover:text-[var(--accent-bright)]'
                }`}
              />
              <span className="max-w-full truncate px-0.5 text-[10px] font-semibold tracking-wide">
                {t(item.labelKey)}
              </span>

              {item.id === 'library' && activeModsCount > 0 && (
                <span
                  className="absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-mono text-[9px] font-bold text-[#0D0E12]"
                  style={{ backgroundColor: 'var(--brass-accent)' }}
                >
                  {activeModsCount}
                </span>
              )}

              {item.id === 'archive' && claimableCommissionsCount > 0 && (
                <span className="absolute right-2 top-1.5 h-2 w-2 rounded-full bg-[#5CC48A] shadow-[0_0_8px_#5CC48A] animate-signal" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom Utility Dock & Live Patch Countdown Pill */}
      <div className="flex flex-col items-center gap-2">
        <div className="flex flex-col items-center gap-1">
          <button
            type="button"
            onClick={() => setTroubleshooterOpen(!troubleshooterOpen)}
            title={t('diagnostics')}
            className={`relative flex h-8 w-8 items-center justify-center rounded-lg border transition ${
              troubleshooterOpen
                ? 'border-[rgba(var(--accent-rgb),0.5)] bg-[rgba(var(--accent-rgb),0.16)] text-[var(--accent-bright)]'
                : 'border-transparent text-[#9BA3B5] hover:bg-white/[0.05] hover:text-[#ECEFF6]'
            }`}
          >
            <FlaskConical className="h-3.5 w-3.5" />
            {clashes.length > 0 && (
              <span className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-[#E26D6D]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => openTransparencyModal('updates')}
            title={t('updates')}
            className="relative flex h-8 w-8 items-center justify-center rounded-lg text-[#9BA3B5] transition hover:bg-white/[0.05] hover:text-[var(--accent-bright)]"
          >
            <CloudDownload
              className={`h-3.5 w-3.5 ${hasUpdate ? 'text-[var(--brass-accent)]' : ''}`}
            />
            {hasUpdate && (
              <span
                className="absolute right-1 top-1 h-2 w-2 rounded-full"
                style={{ backgroundColor: 'var(--brass-accent)' }}
              />
            )}
          </button>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setGuidesOpen(true)}
              title={t('guides')}
              className="flex h-7 w-7 items-center justify-center rounded-md text-[#9BA3B5] transition hover:bg-white/[0.05] hover:text-[#ECEFF6]"
            >
              <BookOpen className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={openSupportModal}
              title={t('supportCreator')}
              className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--brass-accent)] transition hover:bg-[rgba(var(--accent-rgb),0.15)]"
            >
              <Heart className="h-3.5 w-3.5 fill-[rgba(var(--accent-rgb),0.22)]" />
            </button>
          </div>
        </div>

        {/* Live Countdown Pill */}
        <button
          type="button"
          onClick={() => setActiveTab('home')}
          title="View live Silver Palace countdowns"
          className="flex w-[60px] flex-col items-center gap-0.5 rounded-xl border border-[rgba(215,224,242,0.1)] bg-[#141722]/90 px-1.5 py-2 text-center transition hover:border-[rgba(var(--accent-rgb),0.55)]"
        >
          <span
            className="h-1.5 w-1.5 rounded-full animate-signal"
            style={{ backgroundColor: 'var(--brass-accent)' }}
          />
          <span className="font-mono text-[11px] font-bold leading-none text-[#ECEFF6]">
            {countdown.reached ? 'LIVE' : `D-${countdown.days}`}
          </span>
          <span className="font-mono text-[8px] uppercase tracking-[0.16em] text-[#6E778B]">
            {countdown.reached ? 'NOW' : 'NEXT'}
          </span>
        </button>
      </div>
    </aside>
  );
}
