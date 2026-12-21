import React, { useState } from 'react';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  CloudDownload,
  Compass,
  FlaskConical,
  Heart,
  Library,
  Palette,
  Settings,
  ShieldCheck,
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
  shortKey: TranslationKeys;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'library', labelKey: 'navVault', shortKey: 'navVaultShort', icon: Library },
  { id: 'discover', labelKey: 'navDiscover', shortKey: 'navDiscoverShort', icon: Compass },
  { id: 'live', labelKey: 'navFilters', shortKey: 'navFiltersShort', icon: Palette },
  { id: 'settings', labelKey: 'navSettings', shortKey: 'navSettingsShort', icon: Settings },
];

export function Sidebar() {
  const {
    t,
    activeTab,
    setActiveTab,
    config,
    mods,
    clashes,
    troubleshooterOpen,
    setTroubleshooterOpen,
    setGuidesOpen,
    openTransparencyModal,
    openSupportModal,
  } = useApp();

  const hasUpdate = isNewerVersion(config?.latestRemoteVersion, SILVERIUM_BRANDING.version);

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('silverium.railCollapsed') === '1';
    } catch {
      return false;
    }
  });

  const toggleCollapse = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('silverium.railCollapsed', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const activeModsCount = mods.filter((m) => m.enabled && !m.suspendedByMode).length;

  return (
    <aside
      className={`flex shrink-0 flex-col justify-between border-r border-[rgba(215,224,242,0.06)] bg-[#111318] py-3 transition-all duration-200 ${
        collapsed ? 'w-[68px] px-2' : 'w-[196px] px-3'
      }`}
    >
      <div className="space-y-5">
        {/* MENU Header + Collapse Circle */}
        <div>
          <div
            className={`mb-2 flex items-center ${
              collapsed ? 'justify-center' : 'justify-between px-2'
            }`}
          >
            {!collapsed && (
              <span className="text-[10px] font-semibold uppercase tracking-[0.22em] text-[#5E6576]">
                {t('menu')}
              </span>
            )}
            <button
              type="button"
              onClick={toggleCollapse}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="flex h-6 w-6 items-center justify-center rounded-full border border-[rgba(215,224,242,0.1)] bg-[#161820] text-[#9BA3B5] transition hover:border-[#D4AF6A]/45 hover:text-[#ECEFF6]"
            >
              {collapsed ? (
                <ChevronRight className="h-3.5 w-3.5" />
              ) : (
                <ChevronLeft className="h-3.5 w-3.5" />
              )}
            </button>
          </div>

          <nav className="space-y-1">
            {MENU_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  title={collapsed ? t(item.labelKey) : undefined}
                  className={`group relative flex w-full items-center rounded-[10px] transition-all ${
                    collapsed
                      ? 'flex-col justify-center gap-1 py-2.5 px-1'
                      : 'justify-between px-3 py-2.5 text-left'
                  } ${
                    isActive
                      ? 'border border-[rgba(212,175,106,0.42)] bg-gradient-to-r from-[rgba(212,175,106,0.14)] via-[#1A1D26] to-[#14161E] text-[#ECEFF6] shadow-sm'
                      : 'border border-transparent text-[#9BA3B5] hover:bg-white/[0.03] hover:text-[#ECEFF6]'
                  }`}
                >
                  {isActive && !collapsed && (
                    <span className="absolute -left-[5px] top-1/2 -translate-y-1/2 h-2 w-2 rotate-45 border border-[#D4AF6A] bg-[#D4AF6A] shadow-[0_0_8px_rgba(212,175,106,0.75)]" />
                  )}

                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`h-4 w-4 shrink-0 transition ${
                        isActive ? 'text-[#D4AF6A]' : 'text-[#9BA3B5] group-hover:text-[#ECEFF6]'
                      }`}
                    />
                    {collapsed ? (
                      <span className="text-[9px] font-medium tracking-wide">
                        {t(item.shortKey)}
                      </span>
                    ) : (
                      <span className="truncate text-[13px] font-medium">{t(item.labelKey)}</span>
                    )}
                  </div>

                  {!collapsed && item.id === 'library' && mods.length > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                        activeModsCount > 0
                          ? 'bg-[#D4AF6A]/15 text-[#D4AF6A]'
                          : 'bg-white/[0.04] text-[#5E6576]'
                      }`}
                    >
                      {activeModsCount}/{mods.length}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* SYSTEM Secondary Utilities */}
        <div>
          {!collapsed ? (
            <div className="mb-2 flex items-center gap-2 px-2">
              <span className="text-[10px] font-semibold uppercase tracking-[0.22em] text-[#5E6576]">
                {t('system')}
              </span>
              <span className="h-px flex-1 bg-[rgba(215,224,242,0.06)]" />
            </div>
          ) : (
            <div className="mx-auto my-2 h-px w-8 bg-[rgba(215,224,242,0.08)]" />
          )}

          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => setTroubleshooterOpen(!troubleshooterOpen)}
              title={t('diagnostics')}
              className={`flex w-full items-center rounded-lg transition ${
                collapsed ? 'justify-center py-2' : 'justify-between px-3 py-2 text-xs'
              } ${
                troubleshooterOpen
                  ? 'bg-[#D4AF6A]/14 text-[#f3d999]'
                  : 'text-[#9BA3B5] hover:bg-white/[0.03] hover:text-[#ECEFF6]'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <FlaskConical className="h-3.5 w-3.5 text-[#9BA3B5]" />
                {!collapsed && <span>{t('diagnostics')}</span>}
              </span>
              {!collapsed && clashes.length > 0 && (
                <span className="rounded-full bg-[#E26D6D]/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#E26D6D]">
                  {clashes.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => openTransparencyModal('updates')}
              title={t('updates')}
              className={`relative flex w-full items-center rounded-lg text-xs text-[#9BA3B5] transition hover:bg-white/[0.03] hover:text-[#ECEFF6] ${
                collapsed ? 'justify-center py-2' : 'justify-between px-3 py-2'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <CloudDownload className={`h-3.5 w-3.5 ${hasUpdate ? 'text-[#D4AF6A]' : 'text-[#9BA3B5]'}`} />
                {!collapsed && <span>{t('updates')}</span>}
              </span>
              {hasUpdate && (
                <span
                  className={
                    collapsed
                      ? 'absolute right-2 top-1.5 h-2 w-2 rounded-full bg-[#D4AF6A]'
                      : 'h-2 w-2 rounded-full bg-[#D4AF6A] shadow-[0_0_6px_rgba(212,175,106,0.75)]'
                  }
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => setGuidesOpen(true)}
              title={t('guides')}
              className={`flex w-full items-center gap-2.5 rounded-lg text-xs text-[#9BA3B5] transition hover:bg-white/[0.03] hover:text-[#ECEFF6] ${
                collapsed ? 'justify-center py-2' : 'px-3 py-2'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5 text-[#9BA3B5]" />
              {!collapsed && <span>{t('guides')}</span>}
            </button>

            <button
              type="button"
              onClick={() => openTransparencyModal('changelog')}
              title={t('about')}
              className={`flex w-full items-center gap-2.5 rounded-lg text-xs text-[#9BA3B5] transition hover:bg-white/[0.03] hover:text-[#ECEFF6] ${
                collapsed ? 'justify-center py-2' : 'px-3 py-2'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5 text-[#9BA3B5]" />
              {!collapsed && <span>{t('about')}</span>}
            </button>
          </div>
        </div>
      </div>

      {/* Bottom Support Footer */}
      <div className="pt-2 border-t border-[rgba(215,224,242,0.06)]">
        <button
          type="button"
          onClick={openSupportModal}
          title={t('supportCreator')}
          className={`group flex w-full items-center rounded-[10px] border border-[rgba(212,175,106,0.24)] bg-[#161820] transition hover:border-[#D4AF6A]/55 hover:bg-[#1D202A] ${
            collapsed ? 'justify-center p-2.5' : 'justify-between px-3 py-2.5'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Heart className="h-3.5 w-3.5 shrink-0 fill-[#D4AF6A]/25 text-[#D4AF6A] transition group-hover:scale-110" />
            {!collapsed && (
              <div className="min-w-0 text-left">
                <div className="text-xs font-semibold text-[#ECEFF6]">{t('supportCreator')}</div>
                <div className="truncate text-[10px] text-[#9BA3B5]">Patreon • Ko-fi • Discord</div>
              </div>
            )}
          </div>
          {!collapsed && (
            <span className="font-mono text-[10px] text-[#D4AF6A]">
              v{SILVERIUM_BRANDING.version}
            </span>
          )}
        </button>
      </div>
    </aside>
  );
}