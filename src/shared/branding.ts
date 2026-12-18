export interface SupportLink {
  id: 'patreon' | 'kofi' | 'buymeacoffee' | 'discord' | 'github';
  label: string;
  subtitle: string;
  url: string;
  accent: string;
  badge?: string;
}

export interface SupporterEntry {
  name: string;
  tier: 'Sovereign Patron' | 'Silver Benefactor' | 'Court Archivist';
  since: string;
}

export interface ChangelogRelease {
  version: string;
  date: string;
  title: string;
  highlights: string[];
}

export interface CodeTransparencySection {
  id: string;
  title: string;
  summary: string;
  fileRef: string;
  code: string;
}

export const SILVERIUM_BRANDING = {
  appName: 'Silverium',
  creatorName: '3',
  creatorLabel: 'by 3',
  appIconUrl: './icon.png',
  tagline: 'Silver Palace Mod Hub • by 3',
  version: '1.4.1',
  gameTitle: 'Silver Palace',
  gameBananaGameId: 24145,
  discordClientId: '1581903240440578110',
  githubRepoUrl: 'https://github.com/Three2001/Silverium---open-source',
  githubReleasesUrl: 'https://github.com/Three2001/Silverium---open-source/releases/latest',
  patreonPostUrl: 'https://www.patreon.com/3vr/posts/silverium-silver-178196163',
  discordInviteUrl: 'https://discord.gg/52KjpjsNu9',
  defaultCloudDbUrl:
    'https://raw.githubusercontent.com/Three2001/Silverium---open-source/main/cloud-db.json',
  supportLinks: [
    {
      id: 'patreon',
      label: 'Patreon',
      subtitle:
        'Support 3 monthly — unlock Discord Patron Sanctum, early builds & In-App Honor Roll',
      url: 'https://www.patreon.com/3vr',
      accent: '#f06a5a',
      badge: 'Official',
    },
    {
      id: 'kofi',
      label: 'Ko-fi',
      subtitle: 'Support 3 with a one-time tip on Ko-fi',
      url: 'https://ko-fi.com/B1L02CEG2K',
      accent: '#6ec8f5',
    },
    {
      id: 'discord',
      label: 'Discord Community',
      subtitle: 'Join the official Silverium & Silver Palace Modding Discord',
      url: 'https://discord.gg/52KjpjsNu9',
      accent: '#a884f3',
    },
    {
      id: 'github',
      label: 'GitHub Repository',
      subtitle: 'Official releases, source code, issue tracker & Cloud DB',
      url: 'https://github.com/Three2001/Silverium---open-source',
      accent: '#dfe6f6',
    },
  ] as SupportLink[],
  supporters: [] as SupporterEntry[],
} as const;

export const SILVERIUM_CHANGELOG: ChangelogRelease[] = [
  {
    version: '1.4.0',
    date: '2026-12-18',
    title: 'Client-Side Upscaler (OptiScaler) & Official Signed ReShade Studio',
    highlights: [
      '1-Click OptiScaler Integration (`OptiScaler.asi`): Download & manage real FSR 4.1 / 3.1, Intel XeSS 3.0, and NVIDIA DLSS/DLAA upscaling + sharpness overrides directly inside Silverium with in-game `Insert` menu support and zero `dxgi.dll` conflicts.',
      'Official Signed Standard ReShade Studio + Interactive Split Preview: Auto-downloads official depth-locked ReShade + `crosire/reshade-shaders`, includes 5 curated Silver Palace visual presets with a live Before/After preview slider, and chains cleanly through `winmm.dll`.',
      'Drag-and-Drop ReShade `.ini` Preset Import & Safe Mode Sync: Dropping any ReShade `.ini` preset into Silverium automatically imports and activates it, while switching to Vanilla / Safe Mode withdraws all upscaler & ReShade hooks off disk in one click.',
    ],
  },
  {
    version: '1.3.3',
    date: '2026-12-17',
    title: 'Silver Palace 1.0.1.11+ Pak Loader, WebGL Outfit Viewer & Simplified UI',
    highlights: [
      'Full Silver Palace 1.0.1.11+ Compatibility (`SilveriumRuntime.asi`): Built an open-source C++ runtime with dual `FPak` + `FIoStore` (`.utoc`/`.ucas`) signature bypass, out-of-`Content\\Paks` mounting (`Binaries\\Win64\\SilveriumMods`), and Over-the-Air `cloud-db.json` pattern updates.',
      'IoStore Container Preservation & Legacy `~mods` Auto-Migration: Automatically migrates mods out of `Content\\Paks\\~mods` so 1.0.1.11 sweeps never drop skins, while preserving cooked `.utoc`/`.ucas` and `pakchunk*` container names.',
      'GPU WebGL 3D Outfit Viewer (`.glb` / `.obj` / XXMI) + Piece Toggles: Upgraded the Mod Viewer with hardware WebGL rendering, unified full-body outfit scaling, submesh piece hide/show checkboxes, drag-and-drop `.glb`/`.obj` loading, and clean image showcase fallback for Oodle `.pak` mods.',
      'Streamlined Plain-English UI, Stuck Process Cleaner & Discord RPC Fix: Simplified button labels across all tabs, added 1-click cleanup for stuck background `SilverPalaceClient-Win64-Shipping.exe` processes, and fixed local Discord IPC framing.',
    ],
  },
  {
    version: '1.2.0',
    date: '2026-12-15',
    title: 'Modding Modes, Smart Launch & Pak Diagnostics',
    highlights: [
      'Smart Launch auto-discovers versioned `SilverPalaceLauncherGlobal\\<version>\\Launcher.exe` installs across all drives and wakes minimized/tray launcher instances.',
      '3 Dedicated Modding Modes (`Vanilla / Safe`, `Modded / Hybrid`, `XXMI Only`): Switch modes in 1 click without losing your saved mod selections.',
    ],
  },
  {
    version: '1.1.0',
    date: '2026-12-14',
    title: 'Character Portraits, Auto-Fixer & In-Game Menu',
    highlights: [
      'Bundled official Silver Palace character portraits, 1-Click Mod Repair, and the floating `+` In-Game Menu.',
    ],
  },
  {
    version: '1.0.0',
    date: '2026-12-13',
    title: 'Initial Public Release',
    highlights: [
      'Zero-copy Windows directory junctions, live GameBanana Silver Palace browser, conflict detector, and UE5 `Engine.ini` FPS tweaks.',
    ],
  },
];

export const CODE_TRANSPARENCY_SECTIONS: CodeTransparencySection[] = [
  {
    id: 'win64-guard',
    title: '1. Official Win64 Binary & Managed Graphics Whitelist',
    summary:
      'Silverium enforces a strict whitelist of official Silver Palace binaries, Silverium runtime files, managed OptiScaler/ReShade hooks, and ACE-blocked proxy names so third-party archives can never corrupt game files.',
    fileRef: 'electron/services/modManager.ts',
    code: `const PROTECTED_WIN64_FILES = new Set([
  'silverpalaceclient-win64-shipping.exe',
  'silverpalaceclient-win64-shippingbase.dll',
  'winmm.dll',
  'silveriumruntime.asi',
  'optiscaler.asi',
  'reshade64.asi',
  'reshade64.dll',
  'version.dll',
  'dxgi.dll',
]);`,
  },
  {
    id: 'open-source-runtime',
    title: '2. Open-Source Client-Only Pak & Graphics Stack (native/SilveriumRuntime)',
    summary:
      'SilveriumRuntime.asi mounts cosmetic client skins from Binaries\\Win64\\SilveriumMods without touching Content\\Paks, while ReShade uses strictly the official signed Standard build with multiplayer depth-buffer protection locked.',
    fileRef: 'native/SilveriumRuntime/SilveriumRuntime.cpp & graphicsEnhancer.ts',
    code: `// Mounts staged cosmetic .pak/.utoc containers outside Content\\Paks
bool ok = g_origMount(pakPlatformFile, full.c_str(), order++, nullptr, true, nullptr);
// Strictly matches signed standard ReShade_Setup_X.Y.Z.exe (never _Addon.exe)`,
  },
  {
    id: 'junction-backup',
    title: '3. Zero-Copy Junctions & .silverium.bak Config Backups',
    summary:
      'Mods and graphics binaries stay safely inside %APPDATA%\\Silverium. Switching to Vanilla (Safe) Mode removes all staged mods, OptiScaler, and ReShade files from the game folder in one click while keeping your presets saved.',
    fileRef: 'electron/services/modManager.ts & graphicsEnhancer.ts',
    code: `// Zero-copy Windows directory junction
fs.symlinkSync(mod.sourcePath, targetPath, 'junction');

// Automatic Engine.ini backup before applying graphics tweaks
const backupPath = path.join(configDir, 'Engine.ini.silverium.bak');`,
  },
  {
    id: 'network-boundary',
    title: '4. Strict 3-Domain Network Boundary & Local Discord Pipe',
    summary:
      'Silverium makes HTTPS requests ONLY to gamebanana.com (Silver Palace mods), github.com / raw.githubusercontent.com (Cloud DB, OptiScaler & shaders), and reshade.me (official signed ReShade on user install). Zero analytics or telemetry.',
    fileRef: 'electron/services/gamebanana.ts, graphicsEnhancer.ts & discordRpc.ts',
    code: `// 1. https://gamebanana.com/apiv11/Game/24145/...
// 2. https://github.com (Cloud DB, OptiScaler releases & crosire/reshade-shaders)
// 3. https://reshade.me (User-initiated Official Signed ReShade download)
// Local Discord IPC pipe: \\\\.\\pipe\\discord-ipc-0`,
  },
];