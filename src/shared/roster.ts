import type { CharacterDef, ReactorAttribute } from './types';

export interface AttributeMeta {
  id: ReactorAttribute;
  label: string;
  color: string;
  bgTint: string;
  borderTint: string;
  glyph: string;
  description: string;
}

export const ATTRIBUTE_META: Record<ReactorAttribute, AttributeMeta> = {
  Ignis: {
    id: 'Ignis',
    label: 'Ignis',
    color: '#f06a5a',
    bgTint: 'rgba(240, 106, 90, 0.14)',
    borderTint: 'rgba(240, 106, 90, 0.38)',
    glyph: 'Flame',
    description: 'Pyro-alchemical combustion and crimson heat.',
  },
  Glacies: {
    id: 'Glacies',
    label: 'Glacies',
    color: '#6ec8f5',
    bgTint: 'rgba(110, 200, 245, 0.14)',
    borderTint: 'rgba(110, 200, 245, 0.38)',
    glyph: 'Snowflake',
    description: 'Cryogenic frost and crystalline stillness.',
  },
  Radiatio: {
    id: 'Radiatio',
    label: 'Radiatio',
    color: '#f2c15a',
    bgTint: 'rgba(242, 193, 90, 0.14)',
    borderTint: 'rgba(242, 193, 90, 0.38)',
    glyph: 'Sun',
    description: 'Luminous solar radiation and gilded flare.',
  },
  Alba: {
    id: 'Alba',
    label: 'Alba',
    color: '#dce8ff',
    bgTint: 'rgba(220, 232, 255, 0.14)',
    borderTint: 'rgba(220, 232, 255, 0.38)',
    glyph: 'Sparkles',
    description: 'Silver moonlight resonance and pure aether.',
  },
  Gravitas: {
    id: 'Gravitas',
    label: 'Gravitas',
    color: '#a884f3',
    bgTint: 'rgba(168, 132, 243, 0.14)',
    borderTint: 'rgba(168, 132, 243, 0.38)',
    glyph: 'Orbit',
    description: 'Gravitational distortion and abyssal weight.',
  },
  Fulmen: {
    id: 'Fulmen',
    label: 'Fulmen',
    color: '#6ce2d6',
    bgTint: 'rgba(108, 226, 214, 0.14)',
    borderTint: 'rgba(108, 226, 214, 0.38)',
    glyph: 'Zap',
    description: 'Voltaic arc discharge and tempest current.',
  },
  Ferrugo: {
    id: 'Ferrugo',
    label: 'Ferrugo',
    color: '#c9885b',
    bgTint: 'rgba(201, 136, 91, 0.14)',
    borderTint: 'rgba(201, 136, 91, 0.38)',
    glyph: 'Shield',
    description: 'Corrosive iron oxide and clockwork grit.',
  },
  Neutral: {
    id: 'Neutral',
    label: 'Neutral',
    color: '#9aa7c7',
    bgTint: 'rgba(154, 167, 199, 0.12)',
    borderTint: 'rgba(154, 167, 199, 0.32)',
    glyph: 'Compass',
    description: 'Universal or non-elemental Silver Palace assets.',
  },
};

export const SILVER_PALACE_ROSTER: CharacterDef[] = [
  // ===================== IGNIS =====================
  {
    id: 'cinderella',
    name: 'Cinderella (Ashley)',
    title: 'The Vengeful Ant',
    attribute: 'Ignis',
    rarity: 5,
    role: 'Outlaw • Striker DPS',
    faction: 'Fableborne',
    aliases: ['cinderella', 'ashley', 'cindy', 'vengeful ant'],
    category: 'characters',
    accentColor: '#f06a5a',
    avatarUrl: './characters/cinderella.png?v=241',
  },
  {
    id: 'red-rose',
    name: 'Red Rose',
    title: 'The Rose as an Engine of War',
    attribute: 'Ignis',
    rarity: 5,
    role: 'Saviour • Combat Support',
    faction: 'House Flora (Royalty & Aristocracy)',
    aliases: ['red rose', 'redrose', 'rose', 'rosy', 'house flora'],
    category: 'characters',
    accentColor: '#e05263',
    avatarUrl: './characters/red-rose.png?v=241',
  },
  {
    id: 'alf',
    name: 'Alf',
    title: 'A Story Truly Yours',
    attribute: 'Ignis',
    rarity: 4,
    role: 'Hero • Resonance Striker',
    faction: 'MISS (Maid Institute)',
    aliases: ['alf'],
    category: 'characters',
    accentColor: '#ec7c54',
    avatarUrl: './characters/alf.png?v=241',
  },
  {
    id: 'cordelia',
    name: 'Cordelia',
    title: 'The Delinquent',
    attribute: 'Ignis',
    rarity: 4,
    role: 'Victim • Skill Breaker',
    faction: 'Oz School of Metallurgy',
    aliases: ['cordelia', 'cordy'],
    category: 'characters',
    accentColor: '#e86862',
    avatarUrl: './characters/cordelia.png?v=241',
  },

  // ===================== GLACIES =====================
  {
    id: 'gratia',
    name: 'Gratia',
    title: "Her Majesty's Protégé",
    attribute: 'Glacies',
    rarity: 5,
    role: 'Guardian • Survival & Sustain',
    faction: 'Royalty & Aristocracy',
    aliases: ['gratia', 'grace'],
    category: 'characters',
    accentColor: '#6ec8f5',
    avatarUrl: './characters/gratia.png?v=241',
  },
  {
    id: 'argos',
    name: 'Argos',
    title: 'The Eye of Argos',
    attribute: 'Glacies',
    rarity: 4,
    role: 'Guardian • Universal Support',
    faction: 'MISS (Maid Institute)',
    aliases: ['argos', 'argus'],
    category: 'characters',
    accentColor: '#58b4e6',
    avatarUrl: './characters/argos.png?v=241',
  },
  {
    id: 'bentham',
    name: 'Bentham',
    title: 'The Quartz Net',
    attribute: 'Glacies',
    rarity: 4,
    role: 'Outlaw • Resonance Striker',
    faction: 'United Mining Industry (UMI)',
    aliases: ['bentham', 'miss bentham'],
    category: 'characters',
    accentColor: '#7fd1f7',
    avatarUrl: './characters/bentham.png?v=241',
  },

  // ===================== RADIATIO =====================
  {
    id: 'firtho',
    name: 'Firtho',
    title: 'The Medical Lancet',
    attribute: 'Radiatio',
    rarity: 4,
    role: 'Guardian • Sustain Healer',
    faction: 'The Corner Clinic',
    aliases: ['firtho', 'doctor firtho'],
    category: 'characters',
    accentColor: '#f2c15a',
    avatarUrl: './characters/firtho.png?v=241',
  },
  {
    id: 'captain-kaboom',
    name: 'Captain Kaboom',
    title: 'Of Tinkers and Tunes',
    attribute: 'Radiatio',
    rarity: 4,
    role: 'Saviour • Skill Breaker',
    faction: 'United Mining Industry (UMI)',
    aliases: ['captain kaboom', 'kaboom', 'capt kaboom', 'captain_kaboom'],
    category: 'characters',
    accentColor: '#f0b14b',
    avatarUrl: './characters/captain-kaboom.png?v=241',
  },
  {
    id: 'skink',
    name: 'Skink',
    title: 'The Honeyed Tongue',
    attribute: 'Radiatio',
    rarity: 4,
    role: 'Outlaw • Universal Support',
    faction: 'Crag Edgers',
    aliases: ['skink'],
    category: 'characters',
    accentColor: '#e5c17b',
    avatarUrl: './characters/skink.png?v=241',
  },

  // ===================== ALBA =====================
  {
    id: 'cynthia-ii',
    name: 'Cynthia II',
    title: 'The Goldbud',
    attribute: 'Alba',
    rarity: 5,
    role: 'Witness • Combat Support',
    faction: 'House Luna',
    aliases: ['cynthia ii', 'cynthia 2', 'cynthia', 'cynthia_ii', 'goldbud'],
    category: 'characters',
    accentColor: '#dce8ff',
    avatarUrl: './characters/cynthia-ii.png?v=241',
  },
  {
    id: 'tinsley',
    name: 'Tinsley',
    title: 'Great Expectations',
    attribute: 'Alba',
    rarity: 5,
    role: 'Hero • Resonance Suppressor',
    faction: 'Oz School of Metallurgy',
    aliases: ['tinsley', 'tins'],
    category: 'characters',
    accentColor: '#cbdcf7',
    avatarUrl: './characters/tinsley.png?v=241',
  },
  {
    id: 'gucia',
    name: 'Gucia',
    title: 'From the Ivory Tower',
    attribute: 'Alba',
    rarity: 4,
    role: 'Saviour • Resonance Support',
    faction: "Hunters' Guild",
    aliases: ['gucia', 'guna'],
    category: 'characters',
    accentColor: '#e4ecfc',
    avatarUrl: './characters/gucia.png?v=241',
  },

  // ===================== GRAVITAS =====================
  {
    id: 'detective-female',
    name: 'Munin (Detective F)',
    title: "The Raven's Claws",
    attribute: 'Gravitas',
    rarity: 5,
    role: 'Hero • Skill Striker',
    faction: 'Silvernia Detective',
    aliases: [
      'munin',
      'muninfree',
      'munin og',
      'the detective (female)',
      'detective female',
      'female detective',
      'fmc',
      'mc female',
      'detective_f',
    ],
    category: 'characters',
    accentColor: '#a884f3',
    avatarUrl: './characters/detective-female.png?v=241',
  },
  {
    id: 'detective-male',
    name: 'Hugin (Detective M)',
    title: "The Raven's Beak",
    attribute: 'Gravitas',
    rarity: 5,
    role: 'Hero • Skill Striker',
    faction: 'Silvernia Detective',
    aliases: [
      'hugin',
      'huginfree',
      'hugin og',
      'the detective (male)',
      'detective male',
      'male detective',
      'mmc',
      'mc male',
      'detective_m',
    ],
    category: 'characters',
    accentColor: '#9472e6',
    avatarUrl: './characters/detective-male.png?v=241',
  },
  {
    id: 'feys',
    name: 'Feys',
    title: 'A Ship Adrift',
    attribute: 'Gravitas',
    rarity: 4,
    role: 'Guardian • Survival & Sustain',
    faction: 'MISS (Maid Institute)',
    aliases: ['feys', 'fey', 'faessy'],
    category: 'characters',
    accentColor: '#8d6ce0',
    avatarUrl: './characters/feys.png?v=241',
  },
  {
    id: 'susan',
    name: 'Susan',
    title: 'The Songless Bird, Lost',
    attribute: 'Gravitas',
    rarity: 4,
    role: 'Guardian • Combat Support',
    faction: 'United Mining Industry (UMI)',
    aliases: ['susan', 'suzie'],
    category: 'characters',
    accentColor: '#9c7ae8',
    avatarUrl: './characters/susan.png?v=241',
  },
  {
    id: 'bunsen',
    name: 'Bunsen (v1.1)',
    title: 'Twilight Morningstar',
    attribute: 'Gravitas',
    rarity: 5,
    role: 'Guardian • Skill Breaker',
    faction: 'United Mining Industry (UMI)',
    aliases: ['bunsen'],
    category: 'characters',
    accentColor: '#b594f6',
    avatarUrl: './characters/bunsen.png?v=241',
  },

  // ===================== FULMEN =====================
  {
    id: 'rex',
    name: 'Rex',
    title: 'The Scales of Black and White',
    attribute: 'Fulmen',
    rarity: 5,
    role: 'Hero • Resonance DPS',
    faction: 'River Constabulary',
    aliases: ['rex', 'rexhero', 'superintendent rex'],
    category: 'characters',
    accentColor: '#6ce2d6',
    avatarUrl: './characters/rex.png?v=241',
  },
  {
    id: 'lorin',
    name: 'Lorin',
    title: 'The Indispensable',
    attribute: 'Fulmen',
    rarity: 4,
    role: 'Guardian • Resonance Breaker',
    faction: 'River Constabulary',
    aliases: ['lorin', 'inspector lorin'],
    category: 'characters',
    accentColor: '#56d1c5',
    avatarUrl: './characters/lorin.png?v=241',
  },
  {
    id: 'grimm',
    name: 'Grimm',
    title: 'Silver-tongued Headliner',
    attribute: 'Fulmen',
    rarity: 4,
    role: 'Witness • Universal Support',
    faction: 'S.T.A.T.S.',
    aliases: ['grimm', 'grim'],
    category: 'characters',
    accentColor: '#7be8de',
    avatarUrl: './characters/grimm.png?v=241',
  },

  // ===================== FERRUGO =====================
  {
    id: 'morgane',
    name: 'Morgane',
    title: 'The Mind Witch',
    attribute: 'Ferrugo',
    rarity: 5,
    role: 'Victim • Resonance Support',
    faction: "Hunters' Guild",
    aliases: ['morgane', 'morgana', 'mind witch'],
    category: 'characters',
    accentColor: '#c9885b',
    avatarUrl: './characters/morgane.png?v=241',
  },

  // ===================== NPCS =====================
  {
    id: 'npcs-mounts',
    name: 'Silverium Pegasus',
    title: 'Starlight Steed & Nightstride',
    attribute: 'Alba',
    rarity: 5,
    role: 'Mount',
    faction: 'Equestrian Stables',
    aliases: ['silverium pegasus', 'pegasus', 'nightstride', 'horse', 'mount', 'carriage'],
    category: 'npcs',
    accentColor: '#dce8ff',
  },
  {
    id: 'npcs-royalty',
    name: 'Queen Feliana & Story NPCs',
    title: 'Monarch & Denizens of Silvernia',
    attribute: 'Alba',
    rarity: 5,
    role: 'Story NPC',
    faction: 'Royalty & Aristocracy',
    aliases: ['queen feliana', 'feliana', 'queen', 'domen', 'npc', 'citizen', 'vendor'],
    category: 'npcs',
    accentColor: '#e5c17b',
  },
  {
    id: 'npcs-enemies',
    name: 'Vita et Mors & Bosses',
    title: 'Major Bosses & Adversaries',
    attribute: 'Neutral',
    rarity: 5,
    role: 'Enemy / Boss',
    faction: 'Silvernia Adversaries',
    aliases: [
      'vita et mors',
      'unruly trio',
      'lord silverfist',
      'medallion knight',
      'redback spider',
      'bloodweeper',
      'boss',
      'enemy',
    ],
    category: 'npcs',
    accentColor: '#e05263',
  },

  // ===================== WEAPONS =====================
  {
    id: 'weapons-melee',
    name: 'Blades, Canes & Firearms',
    title: 'Armaments',
    attribute: 'Neutral',
    rarity: 5,
    role: 'Weapon',
    faction: 'Armory',
    aliases: ['weapon', 'weapons', 'sword', 'blade', 'cane', 'gun', 'pistol', 'rifle', 'revolver'],
    category: 'weapons',
    accentColor: '#e5c17b',
  },
  {
    id: 'weapons-gliders',
    name: 'Accessories & Relics',
    title: 'Equipment Cosmetics',
    attribute: 'Neutral',
    rarity: 4,
    role: 'Accessory',
    faction: 'Armory',
    aliases: ['accessory', 'relic', 'hat', 'cape', 'wings', 'lantern', 'umbrella'],
    category: 'weapons',
    accentColor: '#c89b4b',
  },

  // ===================== SYSTEM =====================
  {
    id: 'system-ui',
    name: 'UI, HUD & Menus',
    title: 'Interface Overhauls',
    attribute: 'Neutral',
    rarity: 5,
    role: 'System',
    faction: 'Silverium Core',
    aliases: [
      'ui',
      'hud',
      'menu',
      'font',
      'cursor',
      'loading',
      'title screen',
      'dualsense',
      'controller',
      'sprint',
      'dodge',
      'camera',
      'censor',
      'greendamn',
    ],
    category: 'system',
    accentColor: '#e5c17b',
  },
  {
    id: 'system-shaders',
    name: 'Shaders, Lighting & Visuals',
    title: 'Visual Enhancements',
    attribute: 'Radiatio',
    rarity: 5,
    role: 'Visuals',
    faction: 'Silverium Core',
    aliases: ['shader', 'reshade', 'lighting', 'fog', 'bloom', 'graphics', 'environment', 'sky'],
    category: 'system',
    accentColor: '#f2c15a',
  },
  {
    id: 'system-audio',
    name: 'Audio, Voices & Music',
    title: 'Soundscape Packs',
    attribute: 'Alba',
    rarity: 4,
    role: 'Audio',
    faction: 'Silverium Core',
    aliases: ['audio', 'sound', 'sfx', 'voice', 'bgm', 'music'],
    category: 'system',
    accentColor: '#6ec8f5',
  },
  {
    id: 'unassigned',
    name: 'Unassigned / General',
    title: 'Unsorted Mods',
    attribute: 'Neutral',
    rarity: 4,
    role: 'General',
    faction: 'Archive',
    aliases: ['unassigned', 'misc', 'other', 'general', 'unsorted'],
    category: 'system',
    accentColor: '#8f9bbd',
  },
];

export const SILVER_PALACE_FACTIONS: string[] = Array.from(
  new Set(
    SILVER_PALACE_ROSTER.filter((c) => c.category === 'characters').map((c) => c.faction)
  )
).sort((a, b) => a.localeCompare(b));

export function getCharacterById(
  id: string,
  customCharacters: CharacterDef[] = []
): CharacterDef | undefined {
  return (
    SILVER_PALACE_ROSTER.find((c) => c.id === id) ??
    customCharacters.find((c) => c.id === id)
  );
}

export function getFullRoster(customCharacters: CharacterDef[] = []): CharacterDef[] {
  const seen = new Set(SILVER_PALACE_ROSTER.map((c) => c.id));
  const merged = [...SILVER_PALACE_ROSTER];
  for (const custom of customCharacters) {
    if (!seen.has(custom.id)) {
      seen.add(custom.id);
      merged.push({ ...custom, isCustom: true });
    }
  }
  return merged;
}

export function matchCharacterFromLivePieces(
  activeActorName: string | undefined,
  meshNames: string[],
  materialNames: string[] = [],
  roster: CharacterDef[] = SILVER_PALACE_ROSTER
): CharacterDef | undefined {
  const playable = roster.filter((c) => c.category === 'characters');
  const scoreInText = (haystack: string, baseWeight: number): CharacterDef | undefined => {
    const low = haystack.toLowerCase();
    if (!low.trim()) return undefined;
    let bestChar: CharacterDef | undefined;
    let bestScore = 0;
    for (const ch of playable) {
      const tokens = new Set<string>([
        ch.id.replace(/-/g, ''),
        ch.id.replace(/-/g, '_'),
        ...ch.aliases.map((a) => a.toLowerCase().trim()),
      ]);
      let score = 0;
      for (const tok of tokens) {
        if (!tok || tok.length < 3) continue;
        const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`(^|[^a-z])${escaped}($|[^a-z]|default)`, 'i').test(low)) {
          score = Math.max(score, baseWeight + tok.length + 10);
        } else if (low.includes(tok)) {
          score = Math.max(score, baseWeight + tok.length);
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestChar = ch;
      }
    }
    return bestScore > 0 ? bestChar : undefined;
  };

  // Tier 1: Mesh names (strongest signal; prevents MI_Munin_alf_cloth from hijacking Alf as Munin)
  const fromMeshes = scoreInText(meshNames.join(' '), 1000);
  if (fromMeshes) return fromMeshes;

  // Tier 2: Active root actor name
  const fromActor = scoreInText(activeActorName || '', 100);
  if (fromActor) return fromActor;

  // Tier 3: Material names (last-resort fallback only)
  return scoreInText(materialNames.join(' '), 1);
}
