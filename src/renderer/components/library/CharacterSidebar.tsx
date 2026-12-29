import React, { useMemo, useState } from 'react';
import { Inbox, Layers, Plus, Sparkles, Star, X } from 'lucide-react';
import type {
  CharacterDef,
  ModCategoryTab,
  ModItem,
  ReactorAttribute,
} from '../../../shared/types';
import { ATTRIBUTE_META } from '../../../shared/roster';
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
  const { t, localizeChar, config, updateConfig, notify } = useApp();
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
      if (m.enabled && !m.suspendedByMode) map[key].active += 1;
    }
    return map;
  }, [mods]);

  const unassignedStats = modStatsByChar['unassigned'] ?? { total: 0, active: 0 };

  const categoryModsCount = useMemo(() => {
    const inCat = mods.filter((m) => m.category === category);
    return {
      total: inCat.length,
      active: inCat.filter((m) => m.enabled && !m.suspendedByMode).length,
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
    if (!trimmed) return;
    const id = `custom-${trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    const meta = ATTRIBUTE_META[newAttribute];
    const customChar: CharacterDef = {
      id,
      name: trimmed,
      title: newTitle.trim() || 'Custom',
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
    notify(`+${trimmed}`, 'success');
    setNewName('');
    setNewTitle('');
    setAddModalOpen(false);
    onSelectCharacter(id);
  };

  return (
    <div className="flex w-60 shrink-0 flex-col border-r border-[rgba(215,224,242,0.07)] bg-[#111318]">
      {/* Sticky Top: All + Unsorted */}
      <div className="space-y-1 border-b border-[rgba(215,224,242,0.06)] p-2.5">
        <button
          type="button"
          onClick={() => onSelectCharacter('all')}
          className={`flex w-full items-center justify-between rounded-[10px] border px-3 py-2 text-left transition ${
            selectedCharacterId === 'all'
              ? 'border-[rgba(var(--accent-rgb),0.42)] bg-[var(--bg-surface)]/88 text-[#ECEFF6]'
              : 'border-transparent text-[#9BA3B5] hover:bg-white/[0.03] hover:text-[#ECEFF6]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Layers className="h-3.5 w-3.5 shrink-0 text-[var(--brass-accent)]" />
            <span className="truncate text-xs font-medium">{t('allInCategory')}</span>
          </div>
          <span className="font-mono text-[10px] text-[#9BA3B5]">
            {categoryModsCount.active > 0
              ? `${categoryModsCount.active}/${categoryModsCount.total}`
              : categoryModsCount.total}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSelectCharacter('unassigned')}
          className={`flex w-full items-center justify-between rounded-[10px] border px-3 py-2 text-left transition ${
            selectedCharacterId === 'unassigned'
              ? 'border-[rgba(var(--accent-rgb),0.42)] bg-[var(--bg-surface)]/88 text-[#ECEFF6]'
              : 'border-transparent text-[#9BA3B5] hover:bg-white/[0.03] hover:text-[#ECEFF6]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Inbox className="h-3.5 w-3.5 shrink-0 text-[#5E6576]" />
            <span className="truncate text-xs font-medium">{t('unsorted')}</span>
          </div>
          <span
            className={`font-mono text-[10px] ${
              unassignedStats.total > 0 ? 'font-semibold text-[var(--brass-accent)]' : 'text-[#5E6576]'
            }`}
          >
            {unassignedStats.total}
          </span>
        </button>
      </div>

      {/* Roster Header */}
      <div className="flex items-center justify-between px-3.5 pt-2.5 pb-1">
        <span className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#5E6576]">
          {t('roster')}
        </span>
        <button
          type="button"
          onClick={() => setAddModalOpen(true)}
          title={t('addCustomChar')}
          className="flex h-5 w-5 items-center justify-center rounded text-[#9BA3B5] transition hover:bg-white/[0.06] hover:text-[var(--brass-accent)]"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Scrollable Character List */}
      <div className="flex-1 space-y-0.5 overflow-y-auto px-2.5 pb-3">
        {visibleCharacters.map((char) => {
          const stats = modStatsByChar[char.id] ?? { total: 0, active: 0 };
          const meta = ATTRIBUTE_META[char.attribute] ?? ATTRIBUTE_META.Neutral;
          const isSelected = selectedCharacterId === char.id;
          const isFav = favIds.includes(char.id);
          const loc = localizeChar(char);

          return (
            <button
              key={char.id}
              type="button"
              onClick={() => onSelectCharacter(char.id)}
              className={`group flex w-full items-center gap-2.5 rounded-[10px] border px-2.5 py-1.5 text-left transition ${
                isSelected
                  ? 'border-[rgba(var(--accent-rgb),0.42)] bg-[var(--bg-surface)]/88 text-[#ECEFF6]'
                  : 'border-transparent text-[#9BA3B5] hover:bg-white/[0.03] hover:text-[#ECEFF6]'
              }`}
            >
              <div className="relative shrink-0">
                <div
                  className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-full border border-[rgba(215,224,242,0.12)] bg-[var(--bg-surface)]/88 font-display text-[11px] font-semibold"
                  style={{ color: meta.color }}
                >
                  {char.avatarUrl && !failedAvatars[char.id] ? (
                    <img
                      src={char.avatarUrl}
                      alt={loc.name}
                      className="h-full w-full object-cover object-top"
                      loading="lazy"
                      decoding="async"
                      onError={() =>
                        setFailedAvatars((prev) => ({ ...prev, [char.id]: true }))
                      }
                    />
                  ) : (
                    getMonogram(loc.name)
                  )}
                </div>
                <span
                  title={`${char.attribute} • ${char.rarity}★`}
                  className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#111318]"
                  style={{ backgroundColor: meta.color }}
                />
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`truncate text-xs font-medium ${
                      isSelected || stats.total > 0 ? 'text-[#ECEFF6]' : 'text-[#9BA3B5]'
                    }`}
                  >
                    {loc.name}
                  </span>
                  {char.rarity === 5 && (
                    <span className="h-1 w-1 shrink-0 rounded-full bg-[var(--brass-accent)]" title="5★" />
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <span
                  onClick={(e) => toggleFav(e, char.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') toggleFav(e as unknown as React.MouseEvent, char.id);
                  }}
                  className={`rounded p-0.5 transition ${
                    isFav
                      ? 'text-[var(--brass-accent)]'
                      : 'text-[#5E6576] opacity-0 group-hover:opacity-100 hover:text-[var(--brass-accent)]'
                  }`}
                >
                  <Star className={`h-3 w-3 ${isFav ? 'fill-[#D4AF6A]' : ''}`} />
                </span>

                {stats.total > 0 ? (
                  <span
                    className={`min-w-[20px] text-right font-mono text-[10px] ${
                      stats.active > 0 ? 'font-semibold text-[#5CC48A]' : 'text-[#9BA3B5]'
                    }`}
                  >
                    {stats.active > 0 ? `${stats.active}/${stats.total}` : stats.total}
                  </span>
                ) : (
                  <span className="min-w-[20px] text-right font-mono text-[10px] text-[#5E6576]/45">
                    0
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Add Custom Character Modal */}
      {addModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setAddModalOpen(false)}
        >
          <form
            onSubmit={handleAddCustom}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md overflow-hidden rounded-[14px] border border-[rgba(var(--accent-rgb),0.35)] bg-[var(--bg-surface)]/88 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[rgba(215,224,242,0.07)] bg-[#111318] px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[var(--brass-accent)]" />
                <h3 className="font-display text-sm font-semibold text-[#ECEFF6]">
                  {t('addCustomChar')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="rounded p-1 text-[#9BA3B5] hover:text-[#ECEFF6]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 p-5">
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Name"
                className="w-full rounded-lg border border-[rgba(215,224,242,0.12)] bg-[var(--bg-rail)]/90 px-3 py-2 text-xs text-[#ECEFF6] outline-none focus:border-[var(--brass-accent)]"
              />
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Title"
                className="w-full rounded-lg border border-[rgba(215,224,242,0.12)] bg-[var(--bg-rail)]/90 px-3 py-2 text-xs text-[#ECEFF6] outline-none focus:border-[var(--brass-accent)]"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={newAttribute}
                  onChange={(e) => setNewAttribute(e.target.value as ReactorAttribute)}
                  className="w-full rounded-lg border border-[rgba(215,224,242,0.12)] bg-[var(--bg-rail)]/90 px-3 py-2 text-xs text-[#ECEFF6] outline-none"
                >
                  {(Object.keys(ATTRIBUTE_META) as ReactorAttribute[]).map((attr) => (
                    <option key={attr} value={attr}>
                      {attr}
                    </option>
                  ))}
                </select>
                <select
                  value={newRarity}
                  onChange={(e) => setNewRarity(Number(e.target.value) as 5 | 4)}
                  className="w-full rounded-lg border border-[rgba(215,224,242,0.12)] bg-[var(--bg-rail)]/90 px-3 py-2 text-xs text-[#ECEFF6] outline-none"
                >
                  <option value={5}>5★</option>
                  <option value={4}>4★</option>
                </select>
              </div>
              <input
                type="text"
                value={newRole}
                onChange={(e) => setNewRole(e.target.value)}
                placeholder="Role"
                className="w-full rounded-lg border border-[rgba(215,224,242,0.12)] bg-[var(--bg-rail)]/90 px-3 py-2 text-xs text-[#ECEFF6] outline-none focus:border-[var(--brass-accent)]"
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-[rgba(215,224,242,0.07)] bg-[#111318] px-5 py-3">
              <button type="submit" className="btn-gold rounded-lg px-4 py-1.5 text-xs">
                {t('save')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}