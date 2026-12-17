import React, { useMemo, useState } from 'react';
import { Inbox, Layers, Plus, Sparkles, Star, X } from 'lucide-react';
import type {
  CharacterDef,
  ModCategoryTab,
  ModItem,
  ReactorAttribute,
} from '../../../shared/types';
import { ATTRIBUTE_META } from '../../../shared/roster';
import {
  getLocalizedAttributeLabel,
  getLocalizedCharacterName,
  getLocalizedCharacterTitle,
  getLocalizedFaction,
} from '../../../shared/i18n';
import { useApp } from '../../state/AppContext';

interface CharacterSidebarProps {
  category: ModCategoryTab;
  characters: CharacterDef[];
  mods: ModItem[];
  selectedCharacterId: string;
  onSelectCharacter: (id: string) => void;
  attributeFilter: ReactorAttribute | 'All';
  factionFilter: string;
  rarityFilter: 'All' | 5 | 4;
}

const FAVORITE_CHARS_KEY = 'silverium.favoriteCharacters';

function getMonogram(name: string): string {
  const cleaned = name.replace(/^The\s+/i, '').trim();
  const parts = cleaned.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export function CharacterSidebar({
  category,
  characters,
  mods,
  selectedCharacterId,
  onSelectCharacter,
  attributeFilter,
  factionFilter,
  rarityFilter,
}: CharacterSidebarProps) {
  const { config, updateConfig, notify, t, tOptional } = useApp();
  const [favIds, setFavIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(FAVORITE_CHARS_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [failedAvatars, setFailedAvatars] = useState<Record<string, boolean>>({});
  const [newName, setNewName] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newAttribute, setNewAttribute] = useState<ReactorAttribute>('Alba');
  const [newRarity, setNewRarity] = useState<5 | 4>(5);
  const [newRole, setNewRole] = useState('Vanguard');

  const toggleFav = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setFavIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try {
        localStorage.setItem(FAVORITE_CHARS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const modStatsByChar = useMemo(() => {
    const map: Record<string, { total: number; active: number }> = {};
    for (const m of mods) {
      const key = m.characterId || 'unassigned';
      if (!map[key]) map[key] = { total: 0, active: 0 };
      map[key].total += 1;
      if (m.enabled) map[key].active += 1;
    }
    return map;
  }, [mods]);

  const unassignedStats = modStatsByChar['unassigned'] ?? { total: 0, active: 0 };

  const categoryModsCount = useMemo(() => {
    const inCat = mods.filter((m) => m.category === category);
    return {
      total: inCat.length,
      active: inCat.filter((m) => m.enabled).length,
    };
  }, [mods, category]);

  const visibleCharacters = useMemo(() => {
    return characters
      .filter((c) => c.category === category && c.id !== 'unassigned')
      .filter((c) => (attributeFilter === 'All' ? true : c.attribute === attributeFilter))
      .filter((c) => (factionFilter === 'All' ? true : c.faction === factionFilter))
      .filter((c) => (rarityFilter === 'All' ? true : c.rarity === rarityFilter))
      .sort((a, b) => {
        const aFav = favIds.includes(a.id) ? 1 : 0;
        const bFav = favIds.includes(b.id) ? 1 : 0;
        if (aFav !== bFav) return bFav - aFav;
        const aCount = modStatsByChar[a.id]?.total ?? 0;
        const bCount = modStatsByChar[b.id]?.total ?? 0;
        if (aCount !== bCount) return bCount - aCount;
        return a.name.localeCompare(b.name);
      });
  }, [characters, category, attributeFilter, factionFilter, rarityFilter, favIds, modStatsByChar]);

  const handleAddCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      notify(t('library.toasts.enterCharName'), 'warning');
      return;
    }
    const id = `custom-${trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    const meta = ATTRIBUTE_META[newAttribute];
    const customChar: CharacterDef = {
      id,
      name: trimmed,
      title: newTitle.trim() || 'Custom Roster Entry',
      attribute: newAttribute,
      rarity: newRarity,
      role: newRole.trim() || 'Custom',
      faction: 'Custom Archive',
      aliases: [trimmed.toLowerCase()],
      category,
      accentColor: meta.color,
      isCustom: true,
    };
    const existing = config?.customCharacters ?? [];
    await updateConfig({ customCharacters: [...existing, customChar] });
    notify(t('library.toasts.addedCustomChar', { name: trimmed }), 'success');
    setNewName('');
    setNewTitle('');
    setAddModalOpen(false);
    onSelectCharacter(id);
  };

  return (
    <div className="flex w-72 shrink-0 flex-col border-r border-[#dfe6f6]/10 bg-[#0b0e1a]/75">
      {/* Sticky Top: All + Unassigned */}
      <div className="space-y-1.5 border-b border-[#dfe6f6]/10 p-3">
        <button
          onClick={() => onSelectCharacter('all')}
          className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition ${
            selectedCharacterId === 'all'
              ? 'border-[#e5c17b]/45 bg-[#e5c17b]/12 text-[#dfe6f6]'
              : 'border-[#dfe6f6]/10 bg-[#12172a]/70 text-[#b8c4e0] hover:border-[#e5c17b]/25'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#e5c17b]/30 bg-[#e5c17b]/10 text-[#e5c17b]">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <div className="text-xs font-semibold">{t('library.sidebar.allInTab')}</div>
              <div className="text-[10px] text-[#8f9bbd]">
                {t('library.sidebar.statsLine', {
                  total: categoryModsCount.total,
                  active: categoryModsCount.active,
                })}
              </div>
            </div>
          </div>
        </button>

        <button
          onClick={() => onSelectCharacter('unassigned')}
          className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition ${
            selectedCharacterId === 'unassigned'
              ? 'border-[#e5c17b]/45 bg-[#e5c17b]/12 text-[#dfe6f6]'
              : 'border-[#dfe6f6]/10 bg-[#12172a]/70 text-[#b8c4e0] hover:border-[#e5c17b]/25'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#8f9bbd]/30 bg-[#8f9bbd]/10 text-[#8f9bbd]">
              <Inbox className="h-4 w-4" />
            </div>
            <div>
              <div className="text-xs font-semibold">{t('library.sidebar.unassigned')}</div>
              <div className="text-[10px] text-[#8f9bbd]">
                {t('library.sidebar.statsLine', {
                  total: unassignedStats.total,
                  active: unassignedStats.active,
                })}
              </div>
            </div>
          </div>
          {unassignedStats.total > 0 && (
            <span className="rounded-full border border-amber-400/35 bg-amber-400/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
              {unassignedStats.total}
            </span>
          )}
        </button>
      </div>

      {/* Scrollable Character Roster */}
      <div className="flex-1 space-y-1.5 overflow-y-auto p-3">
        {visibleCharacters.map((char) => {
          const stats = modStatsByChar[char.id] ?? { total: 0, active: 0 };
          const meta = ATTRIBUTE_META[char.attribute] ?? ATTRIBUTE_META.Neutral;
          const isSelected = selectedCharacterId === char.id;
          const isFav = favIds.includes(char.id);
          const locName = getLocalizedCharacterName(char, tOptional);
          const locTitle = getLocalizedCharacterTitle(char, tOptional);
          const attrLabel = getLocalizedAttributeLabel(char.attribute, tOptional);

          return (
            <button
              key={char.id}
              onClick={() => onSelectCharacter(char.id)}
              className={`group flex w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition ${
                isSelected
                  ? 'border-[#e5c17b]/50 bg-gradient-to-r from-[#e5c17b]/15 via-[#151c34] to-[#12172a]/80 shadow-md'
                  : 'border-[#dfe6f6]/8 bg-[#12172a]/55 hover:border-[#e5c17b]/25 hover:bg-[#151c34]/80'
              }`}
            >
              {/* Official Portrait with Attribute-Accented Frame & Monogram Fallback */}
              <div
                className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border font-display text-xs font-bold shadow-inner"
                style={{
                  color: meta.color,
                  backgroundColor: meta.bgTint,
                  borderColor: meta.borderTint,
                }}
                title={t('library.sidebar.reactorTitle', { attr: attrLabel })}
              >
                {char.avatarUrl && !failedAvatars[char.id] ? (
                  <img
                    src={char.avatarUrl}
                    alt={locName.combined}
                    className="h-full w-full object-cover object-top"
                    loading="lazy"
                    onError={() =>
                      setFailedAvatars((prev) => ({ ...prev, [char.id]: true }))
                    }
                  />
                ) : (
                  getMonogram(char.name)
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1.5">
                  <span
                    className="truncate text-xs font-semibold text-[#dfe6f6]"
                    title={locName.combined}
                  >
                    {locName.primary}
                    {locName.secondary && (
                      <span className="ml-1 text-[10px] font-normal text-[#8f9bbd]">
                        {locName.secondary}
                      </span>
                    )}
                  </span>
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold leading-none ${
                      char.rarity === 5
                        ? 'border border-[#e5c17b]/40 bg-[#e5c17b]/15 text-[#e5c17b]'
                        : 'border border-[#a884f3]/35 bg-[#a884f3]/12 text-[#c4b5fd]'
                    }`}
                  >
                    {char.rarity}★
                  </span>
                </div>
                {locTitle && (
                  <div
                    className="mt-0.5 truncate text-[10px] text-[#8f9bbd]/90"
                    title={`${locTitle} • ${getLocalizedFaction(char.faction, tOptional)}`}
                  >
                    {locTitle}
                  </div>
                )}
                <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[#8f9bbd]">
                  <span className="shrink-0 font-medium" style={{ color: meta.color }}>
                    {attrLabel}
                  </span>
                  <span>•</span>
                  <span className="truncate">
                    {stats.total} {t('common.mods')} •{' '}
                    <span className={stats.active > 0 ? 'font-semibold text-[#4ade80]' : ''}>
                      {stats.active} {t('common.active')}
                    </span>
                  </span>
                </div>
              </div>

              <span
                onClick={(e) => toggleFav(e, char.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') toggleFav(e as unknown as React.MouseEvent, char.id);
                }}
                className={`rounded p-1 transition ${
                  isFav
                    ? 'text-[#e5c17b]'
                    : 'text-[#8f9bbd]/30 opacity-0 group-hover:opacity-100 hover:text-[#e5c17b]'
                }`}
                title={isFav ? t('library.sidebar.unpinChar') : t('library.sidebar.pinChar')}
              >
                <Star className={`h-3.5 w-3.5 ${isFav ? 'fill-[#e5c17b]' : ''}`} />
              </span>
            </button>
          );
        })}

        {visibleCharacters.length === 0 && (
          <div className="py-8 text-center text-xs text-[#8f9bbd]">
            {t('library.sidebar.noRosterMatch')}
          </div>
        )}
      </div>

      {/* Add Custom Character CTA */}
      <div className="border-t border-[#dfe6f6]/10 p-3">
        <button
          onClick={() => setAddModalOpen(true)}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-[#e5c17b]/35 bg-[#e5c17b]/5 px-3 py-2 text-xs font-medium text-[#e5c17b] transition hover:border-[#e5c17b]/60 hover:bg-[#e5c17b]/15"
        >
          <Plus className="h-3.5 w-3.5" />
          {t('library.sidebar.addCustomBtn')}
        </button>
      </div>

      {/* Add Custom Character Modal */}
      {addModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setAddModalOpen(false)}
        >
          <form
            onSubmit={handleAddCustom}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md overflow-hidden rounded-2xl border border-[#e5c17b]/30 bg-[#0f1324] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#dfe6f6]/10 bg-[#12172a]/90 px-5 py-4">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#e5c17b]" />
                <h3 className="font-display text-sm font-semibold text-[#dfe6f6]">
                  {t('library.sidebar.addModalTitle')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="rounded p-1 text-[#8f9bbd] hover:bg-white/5 hover:text-[#dfe6f6]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 p-5">
              <label className="block">
                <span className="text-[11px] text-[#8f9bbd]">
                  {t('library.sidebar.charNameLabel')}
                </span>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder={t('library.sidebar.charNamePlaceholder')}
                  className="mt-1 w-full rounded-lg border border-[#dfe6f6]/15 bg-[#090b14] px-3 py-2 text-xs text-[#dfe6f6] outline-none focus:border-[#e5c17b]/60"
                />
              </label>

              <label className="block">
                <span className="text-[11px] text-[#8f9bbd]">
                  {t('library.sidebar.charTitleLabel')}
                </span>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder={t('library.sidebar.charTitlePlaceholder')}
                  className="mt-1 w-full rounded-lg border border-[#dfe6f6]/15 bg-[#090b14] px-3 py-2 text-xs text-[#dfe6f6] outline-none focus:border-[#e5c17b]/60"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-[11px] text-[#8f9bbd]">
                    {t('library.sidebar.attrLabel')}
                  </span>
                  <select
                    value={newAttribute}
                    onChange={(e) => setNewAttribute(e.target.value as ReactorAttribute)}
                    className="mt-1 w-full rounded-lg border border-[#dfe6f6]/15 bg-[#090b14] px-3 py-2 text-xs text-[#dfe6f6] outline-none focus:border-[#e5c17b]/60"
                  >
                    {(Object.keys(ATTRIBUTE_META) as ReactorAttribute[]).map((attr) => (
                      <option key={attr} value={attr}>
                        {getLocalizedAttributeLabel(attr, tOptional)}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="text-[11px] text-[#8f9bbd]">
                    {t('library.sidebar.rarityLabel')}
                  </span>
                  <select
                    value={newRarity}
                    onChange={(e) => setNewRarity(Number(e.target.value) as 5 | 4)}
                    className="mt-1 w-full rounded-lg border border-[#dfe6f6]/15 bg-[#090b14] px-3 py-2 text-xs text-[#dfe6f6] outline-none focus:border-[#e5c17b]/60"
                  >
                    <option value={5}>{t('library.filters.rarity5')}</option>
                    <option value={4}>{t('library.filters.rarity4')}</option>
                  </select>
                </label>
              </div>

              <label className="block">
                <span className="text-[11px] text-[#8f9bbd]">
                  {t('library.sidebar.roleLabel')}
                </span>
                <input
                  type="text"
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value)}
                  placeholder={t('library.sidebar.rolePlaceholder')}
                  className="mt-1 w-full rounded-lg border border-[#dfe6f6]/15 bg-[#090b14] px-3 py-2 text-xs text-[#dfe6f6] outline-none focus:border-[#e5c17b]/60"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 border-t border-[#dfe6f6]/10 bg-[#090b14]/60 px-5 py-3">
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="rounded-lg px-3 py-1.5 text-xs text-[#8f9bbd] hover:text-[#dfe6f6]"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                className="rounded-lg bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-4 py-1.5 text-xs font-semibold text-[#090b14]"
              >
                {t('library.sidebar.addEntryBtn')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
