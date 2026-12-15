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
  version: '1.2.0',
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
    version: '1.2.0',
    date: '2026-12-15',
    title: 'Standalone Pak Runtime, IoStore 3D/4K Inspector & Modding Modes',
    highlights: [
      'Authenticated Launcher & Tray Handshake Fix: Smart Launch auto-discovers versioned `SilverPalaceLauncherGlobal\\<version>\\Launcher.exe` installs across all drives, wakes minimized/system-tray launcher instances, and transitions automatically to XXMI once SPMI is installed.',
      'Native UE5 IoStore `.utoc`/`.ucas` 3D Skeletal Mesh & 4K Texture Extractor + Vanilla Pak Diff: Extracts real `USkeletalMesh` geometry (`FPositionVertexBuffer` + index buffers up to 35k tris) and 4K `.ubulk`/`.uasset` textures (`PF_B8G8R8A8`, `PF_BC5`/`PF_BC4` normal maps, `PF_DXT1`/`DXT5`) and diffs asset paths against vanilla `pakchunk0`.',
      '3 Dedicated Modding Modes (`Safe`, `Hybrid`, `XXMI-Only`): Switch modes in 1 click — `Safe` withdraws all Silverium files from disk while remembering your enabled loadout (`suspendedByMode`), `Hybrid` deploys `.pak`/IoStore + Win64 Runtime + XXMI, and `XXMI-Only` deploys only 3DMigoto junctions.',
      'Standalone Win64 Pak Runtime Management: Deploys `.pak/.utoc/.ucas/.sig` IoStore sets into `Content\\Paks\\~mods` and manages client-side Win64 ASI loader + pak signature runtime plugins automatically.',
    ],
  },
  {
    version: '1.1.0',
    date: '2026-12-14',
    title: 'Portraits, 3D Inspector, In-Game Overlay & Smart Launch',
    highlights: [
      'Bundled all 22 official Silver Palace 1.0 + 1.1 character portraits directly in the roster sidebar.',
      'Added Smart Launch (`Auto`, `Official Launcher`, `XXMI`, `Direct Client`) with UAC-safe `Start-Process` execution and custom launch arguments.',
      'Upgraded `.pak` per-mod subfolder deployment and Win64 `.asi`/`.dll` companion-file deployment with automatic original-file backups.',
      'Introduced 1-Click Auto-Fix Mod engine for `.ini` normalization, shader hash migration (`cloud-db.json`), and broken deployment repair.',
      'Added interactive Mod Asset Inspector with 3D submesh wireframe/shaded preview, DDS/PNG texture preview, UE5 `.pak` asset list, and live `.ini` constant switcher.',
      'Added floating In-Game Overlay HUD (`+` configurable) for toggling mods, variants, and triggering F10 hot-reload without Alt-Tabbing.',
      'Added local-only Discord Rich Presence (`1581903240440578110`) showing active Silver Palace session & mod count.',
      'Added in-app Security & Code Transparency inspector with verifiable source excerpts and 1-Click Game Root Locator.',
    ],
  },
  {
    version: '1.0.0',
    date: '2026-12-13',
    title: 'Initial Public Release',
    highlights: [
      'Clean XXMI character subfolder architecture (`Playable Characters/<Character>`) with zero-copy Windows directory junctions.',
      'Live GameBanana Silver Palace (Game ID 24145) Discover browser with NSFW blur/hide controls and 1-click download & install.',
      'Live `F10` in-game hot-reload controller, `.ini` `[Key...]` rebinding, shader-hash clash detector, and binary-search broken-mod troubleshooter.',
      'Day-1 UE5 `Engine.ini` Optimizer with automatic `.silverium.bak` backup & restore and Cloud DB roster sync.',
    ],
  },
];

export const CODE_TRANSPARENCY_SECTIONS: CodeTransparencySection[] = [
  {
    id: 'win64-guard',
    title: '1. Official Win64 Binary Protection Whitelist',
    summary:
      'Silverium maintains a strict hard-coded whitelist of official Silver Palace engine binaries and SDK DLLs that can never be overwritten or deleted when deploying or removing Win64 plugins.',
    fileRef: 'electron/services/modManager.ts',
    code: `const PROTECTED_WIN64_FILES = new Set([
  'silverpalaceclient-win64-shipping.exe',
  'silverpalaceclient-win64-shippingbase.dll',
  'opencolorio_2_3.dll',
  'openimagedenoise.dll',
  'perfsight.dll',
  'play_pc_sdk.dll',
  'tbb.dll',
  'tbb12.dll',
  'tbbmalloc.dll',
]);

function isProtectedWin64File(fileName: string): boolean {
  return PROTECTED_WIN64_FILES.has(fileName.trim().toLowerCase());
}`,
  },
  {
    id: 'junction-backup',
    title: '2. Zero-Copy Junctions & .silverium.bak Config Backups',
    summary:
      'XXMI mods are staged in %APPDATA%\\Silverium and linked via standard Windows directory junctions without touching core game archives. Before editing Engine.ini or replacing any non-protected Win64 file, Silverium writes a restorable backup.',
    fileRef: 'electron/services/modManager.ts & ue5Optimizer.ts',
    code: `// Zero-copy Windows directory junction (no admin required, instant rollback)
fs.symlinkSync(mod.sourcePath, targetPath, 'junction');

// UE5 Engine.ini safety backup prior to applying any CVars
const backupPath = path.join(configDir, 'Engine.ini.silverium.bak');
if (!fs.existsSync(backupPath) && fs.existsSync(engineIniPath)) {
  fs.copyFileSync(engineIniPath, backupPath);
}`,
  },
  {
    id: 'network-boundary',
    title: '3. Strict 2-Domain Network Boundary & Local-Only Discord IPC',
    summary:
      'Silverium makes outbound HTTPS requests ONLY to GameBanana API v11 (gamebanana.com) for mod browsing/downloads and GitHub (github.com / raw.githubusercontent.com) for Cloud DB & release checks. Discord Rich Presence talks exclusively to the local Windows named pipe \\\\.\\pipe\\discord-ipc-0 with zero telemetry.',
    fileRef: 'electron/services/gamebanana.ts & discordRpc.ts',
    code: `// Allowed remote endpoints:
// 1. https://gamebanana.com/apiv11/Game/24145/...
// 2. https://raw.githubusercontent.com/Three2001/Silverium---open-source/main/cloud-db.json
//    https://api.github.com/repos/Three2001/Silverium---open-source/releases/latest

// Local-only Discord IPC named pipe (no outbound network calls, no bot tokens)
const DISCORD_CLIENT_ID = '1581903240440578110';
const pipePath = '\\\\\\\\.\\\\pipe\\\\discord-ipc-' + slot;`,
  },
  {
    id: 'electron-sandbox',
    title: '4. Sandboxed Electron Isolation & Standard Win32 VK_F10',
    summary:
      'The renderer runs with contextIsolation: true and nodeIntegration: false, accessing only typed IPC methods in preload.ts. Live 3DMigoto reloading sends a standard Win32 WM_KEYDOWN/WM_KEYUP VK_F10 (0x79) keypress.',
    fileRef: 'electron/main.ts & liveReload.ts',
    code: `webPreferences: {
  preload: path.join(__dirname, 'preload.cjs'),
  contextIsolation: true,
  nodeIntegration: false,
}

// Standard Win32 F10 keypress for 3DMigoto/XXMI shader reload
const uint WM_KEYDOWN = 0x0100;
const uint WM_KEYUP   = 0x0101;
const int  VK_F10     = 0x79;
PostMessage(hWnd, WM_KEYDOWN, (IntPtr)VK_F10, IntPtr.Zero);`,
  },
  {
    id: 'modding-modes-pak-diagnostics',
    title: '5. Non-Destructive Modding Modes & Reversible Runtime Deployment',
    summary:
      'Safe Mode withdraws every Silverium-deployed file and Win64 runtime plugin from disk in one click while preserving your enabled mod selections in library-db.json.',
    fileRef: 'electron/services/modManager.ts & liveReload.ts',
    code: `function isModAllowedInMode(format: ModFormat, mode: ModdingMode): boolean {
  if (mode === 'safe') return false;        // Zero Silverium files on disk
  if (mode === 'hybrid') return true;       // UE5 Pak/IoStore + Win64 + XXMI
  return format === 'xxmi' || format === 'unknown'; // XXMI-Only junctions
}`,
  },
];