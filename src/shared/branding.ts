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
  version: '2.5.1',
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
    version: '2.5.1',
    date: '2026-12-31',
    title: 'Silver Palace 1.0.1.25/26 Patch Crash Fix, OptiScaler DLSSG/VSync Sanitizer & Auto Graphics Re-Sync',
    highlights: [
      'Automatic stale UE5 PSO cache cleanup. Detects when Silver Palace updates ShaderBytecode or pakchunk0-Project and clears outdated .upipelinecache files before launch (and in Full Silverium Repair) to stop post-patch DX12 MMU faults and GPU TDR crashes (error 80070057).',
      'Extended OptiScaler INI sanitizer for Streamline Dynamic MFG. Resets DLSSG OverrideInterpolationCount, FSRFG AllowAsync, V-Sync OverrideVsync and ForceVsync, and CAS ContrastEnabled and Contrast back to auto across all three variants so OptiScaler does not collide with Silver Palace native Dynamic Frame Generation.',
      'Post-patch graphics binary re-sync. Automatically re-deploys missing OptiScaler.asi or ReShade64.dll on launch whenever the Official Launcher sweeps Win64 during a game update.',
    ],
  },
  {
    version: '2.5.0',
    date: '2026-12-30',
    title: 'Live Outfit Piece Toggles, DLSS 5 NVFP4 & INI Sanitizer, ReShade DX12 Stability & 8 GB VRAM Fix',
    highlights: [
      'Live on-screen character outfit piece toggles (SilveriumRuntime.asi v2.4.0-studio). Auto-detects the active on-screen playable character with tiered mesh, actor, and material matching plus codenames for Feys, Red Rose, Gucia, and Rex. Reads real FSkeletalMaterial slot names, supports whole-mesh toggles, collapses Face and Eyes cleanly, and keeps hidden pieces enforced with a lock-free UObject::ProcessEvent hook so AnimBPs (including Alf Lunabelle) cannot undo toggles.',
      'DLSS 5 NVFP4 Multipass, Skynizz v1.3.0, and automatic UE5 INI sanitizer. Adds DLSS 5 NVFP4 Multipass (wilsjo2/OptiScaler-DLSSNR-PreSR-Multipass), Skynizz v1.3.0 RegionMask and Balanced Post-SR preset, 1-click verified nvngx_dlssnr.dll downloads, and variant-isolated OptiScaler.ini persistence. Automatically resets unsafe UE5 and DX12 keys (FrameGen hijacks, InitFlags DisplayResolution/JitterCancellation/AutoExposure, Mipmap negative bias overrides, fakenvapi Reflex overrides, stale PreSrReduced=true, and stale Preset=22/SkinProtection=true) across all variants and on launch.',
      'ReShade DX12 stability, 145+ shaders, and 8 GB VRAM protection. Defaults to Standard signed ReShade for DX12 command-queue stability and 8 GB VRAM headroom, with an opt-in Depth-Safe Add-on Build toggle for depth effects. Adds iMMERSE (MXAO, Solaris, Launchpad), Prod80, Glamarye, and Fubax packs (145+ .fx shaders), the built-in Immersive preset, UE5 depth anti-flicker (DepthCopyBeforeClears=0 and DisabledAddons=Generic Depth on non-depth presets), and the 8 GB VRAM & Crisp Textures UE5 Optimizer preset.',
      'Community art submissions, cloud milestones, and Discover polish. Adds a GitHub community art submission workflow, syncs communityArt and cloudMilestones from cloud-db.json, and improves contrast on the Discover Options popover.',
    ],
  },
  {
    version: '2.4.1',
    date: '2026-12-29',
    title: 'Dropdown Fix, Accurate Splash Art Credits, Crisp Circular Icons & Clearer Labels',
    highlights: [
      'Fixed Mods & Discover Dropdowns: Added proper stacking order (relative z-30) on the Mods and Discover headers and z-50 frosted panels on the Tools, Filter, Options, Language, and Launch dropdowns so menus always render cleanly above mod cards.',
      'Fixed Splash Art Labels: Updated the meadow splash art credit from Alf & Tinsley to Alf & Cynthia II, updated the study splash art to Tinsley\'s Study, and updated the grand staircase caption to include Munin, Hugin, Alf, Cynthia II, and Red Rose.',
      'Crisp Circular Character Portraits: Switched the Home portrait dock to clean rounded-full circles, replaced the upscaled rectangular portrait on the Featured Character card with a sharp circular medallion, and added a cache-buster (?v=241) on all 22 character icon URLs so updated portraits always load immediately.',
      'Clearer, Simpler Wording: Renamed tabs and labels to plain English (Home, Mods, Discover, Graphics, Rewards, Settings, Art Gallery, Customize, Quests, Presets, Random Character, and Mod Loader Ready/Standby) and simplified daily quest and milestone descriptions.',
    ],
  },
  {
    version: '2.4.0',
    date: '2026-12-29',
    title: 'Sanctum UI Revamp, Official Splash Art, Web Audio SFX, 10-Rank Progression & Faster Startup',
    highlights: [
      'Sanctum Lobby & Official Silver Palace Art: Added a full-bleed crossfading Sanctum lobby featuring 8 official Elementa splash arts with clickable @SilverPalace_EN credits (https://x.com/SilverPalace_EN), prev/next/pause slideshow controls, live event/banner/patch countdowns, daily reset timer, 7-day check-in streak dots, 1-click Quick Loadout pills, and a Surprise Operative shuffle button.',
      'Archive, 10-Rank Progression & Locked Rewards: Expanded Detective Ranks to LV.1 through LV.10 with retroactive XP, 10 Mindscape Cinema plates (M1 through M10) with Artist Spotlight submission links and custom artist credit editing, 6 themes (adding Ashen Cinders), 4 ambient particle styles, 10 selectable Detective Titles, 4 repeatable Daily Quests synced with Daily Check-In to the 04:00 UTC server reset, and 10 Milestone Commissions. Removed the Archive preview bypass checkbox so Rank 2 through Rank 10 rewards stay locked until earned.',
      'Official 2D Character Portrait Icons: Updated Cordelia, Skink, Tinsley, Feys, Susan, Bunsen, and Morgane with centered circular 160x160 crops from their official 2D Elementa character cards matching the rest of the roster.',
      'Half-Blur Default, Full Clear Option & Persistence Fix: Set the workspace backdrop blur default to 12px (midpoint of 0px to 24px) with 1-click Full Clear (0px), Half Blur (12px), and Frosted (22px) presets plus lighter scrim contrast when unblurred, softened default NSFW card blur from 18px to 12px, and fixed electron/services/storage.ts so uiStyle, detectiveProfile, and lastModdedMode persist across restarts.',
      'Web Audio UI Sound Effects: Added a zero-asset Web Audio synthesizer (Victorian Brass, Crystal Chime, Soft Tactile, Silent) with volume control, test chime preview, rank-up celebration toast, and a quick mute button in the title bar.',
      'Theme Consistency & Faster Startup: Unified 18 menus and modals onto dynamic theme CSS variables, switched Google Fonts to non-blocking loading, split Vite chunks with lazy-loaded views and 3D viewer (index entry reduced to 190.70 kB), added lazy image decoding, and deferred background watchers and Discord RPC until after first window paint.',
    ],
  },
  {
    version: '2.3.2',
    date: '2026-12-28',
    title: 'DLSS 5 & ReShade Save Fixes, Live-Swap Stability, .PAK Stacking, Update All & Faster Downloads',
    highlights: [
      'DLSS 5 80% Loading Crash Fix & Save Persistence: Writes AutoFollowsGameExposure=false and ScanExposure=false in [DlssNr] and upgrades legacy WhitePointSource=1 to 3 to avoid the Skynizz/optiscaler-dlss5 exposure use-after-free crash during scene teardown. Maps exact upstream Pre-SR keys (PreSrReduced=true on x8, strips obsolete RunBeforeSR, avoids F6 ReShade compare-key clash), preserves in-game OptiScaler Save INI tweaks, warns when nvngx_dlssnr.dll is missing, and adds an Open OptiScaler.ini shortcut.',
      'ReShade In-Game Save Fix: Backs up every edited .ini preset inside SilveriumPresets plus ReShade.ini before syncing, merges ReShade.ini in place so [OVERLAY] layout, ShowFPS, PerformanceMode, and custom hotkeys survive syncs, and stops ensureBuiltInPresets from overwriting customized built-in presets.',
      'Live Swap Invisible-Character Fix (SilveriumRuntime.asi v2.2.0-studio): Remembers each component vanilla /Game/ mesh before swaps, restores it or keeps the current mesh visible instead of setting primary character meshes to null, clears pending late-material timers at swap start, and skips renaming mod UI widget textures under /Game/Mods/.../(Pictures|UI|Widget|Icons|HUD)/.',
      'Same-Character .PAK Stacking: Reads .utoc IoStore chunk IDs (skipping type 6 directory index chunks) so non-overlapping mods on the same character (such as appearance plus VFX) stay enabled together without false conflict badges. Adds a per-mod Stack with other mods switch in Mod Inspector and a Stack Together button in the Clash Inspector.',
      'One-Click Update All & Faster Downloads: Adds an Update All button in the Mods bar and Tools menu (3 concurrent downloads), parallel multi-range HTTP downloads with stall timeouts and single-stream fallback, parallel ReShade shader-pack and GameBanana index fetches, and instant same-drive directory moves on install and update.',
    ],
  },
  {
    version: '2.3.1',
    date: '2026-12-26',
    title: '1-Click ReShade Repair, Double-ReShade Prevention & Ghost ReShade Cleanup',
    highlights: [
      '1-Click Fix ReShade Button & Full Repair Integration: Added a Fix ReShade button inside Filters & FPS -> Visual Filters and wired the same repair engine into Full Silverium Repair. Works whether ReShade is turned ON or OFF in Silverium.',
      'ReShade Add-On Error Fix: Isolates [ADDON] AddonPath=.\\reshade-shaders\\Addons in ReShade.ini and quarantines stray *.addon, *.addon64, *.addon32, and external ReShade-addon .asi plugins into Binaries\\Win64\\DisabledAddons.',
      'Double-ReShade & Leftover Proxy Protection: Hardens elevated batch removal with -ErrorAction Stop so locked ReShade64.asi and ReShade64.dll files cannot coexist, removes duplicate or manual ReShade hooks (dxgi.dll, d3d12-ReShade64.dll, ReShade32.*, plugins/ReShade*.asi), and clears leftover ReShade configs when ReShade is off.',
      'ReShade.log Diagnostics & Binary Verification: Parses ReShade.log error lines before clearing and fingerprints ReShade binaries cleanly without touching unrelated DXVK or game DLLs.',
    ],
  },
  {
    version: '2.3.0',
    date: '2026-12-26',
    title: 'DLSS 5 Pre-SR Neural Mode, Expanded ReShade Shaders, 1-Click Full Repair & Russian Fix',
    highlights: [
      'DLSS 5 Pre-SR Neural Rendering Toggle & Hover Preview: Switch between Standard OptiScaler and DLSS 5 Pre-SR Neural (Skynizz/optiscaler-dlss5) inside Filters & FPS. Choose Quality (1x), Performance (2x), or Ultra FPS (x8) cadences with Natural, Default, or Cinematic styles, import and auto-back up nvngx_dlssnr.dll safely in the vault, and compare results live with the hover and drag split preview.',
      'ReShade Shader Repair, Expanded Packs & Simple Preset Names: Added missing CeeJayDK/SweetFX alongside qUINT, AstrayFX, OtisFX, Legacy, and core ReShade slim (applied last so ReShade 6.x headers stay intact). Fixed preset technique names to ContrastAdaptiveSharpen@CAS.fx, renamed built-in presets to simple single-word names (Rose, Gold, Sunset, Crisp, Vivid, Noir, Soft, Cinema, HDR, Dream), and migrated legacy .ini names automatically.',
      '1-Click Full Silverium Repair: Added a Full Silverium Repair button in Pak Loader, Settings, and the bottom status bar on standby. It closes stuck game and launcher processes, picks the active install across dual folders, removes conflicting proxy DLLs, verifies winmm.dll and SilveriumRuntime.asi SHA-256 hashes, updates Windows Security exclusions and Linux Wine user.reg overrides, checks VC++ runtime and Smart App Control, and re-stages active mods.',
      'Russian Language Switcher Fix: Fixed the RU / Русский selector reverting to English on reload by validating against LANGUAGE_OPTIONS in AppContext, and added Russian and CJK translations for all new presets, DLSS 5 options, and repair labels.',
    ],
  },
  {
    version: '2.2.0',
    date: '2026-12-25',
    title: 'Linux & Proton Support, Epic Games Store Support, Russian Language & UE4SS / ASI Upgrades',
    highlights: [
      'Linux Support (AppImage, Wine, Proton, Heroic, Lutris, Bottles & UMU): Auto-detects Linux runners and Wine prefixes, persists WINEDLLOVERRIDES="winmm=n,b", monitors game processes via /proc, supports AppImage and POSIX self-updates, and bridges native Linux Silverium to Wine via an authenticated 127.0.0.1 loopback TCP socket for live .pak outfit swapping. (Linux Wine and Proton runner port contributed by @Wolfkid200444 in #6)',
      'Epic Games Store Support (Windows & Linux): Auto-detects Epic manifests, LauncherInstalled.dat, .egstore roots, and nested SilverPalaceLauncherEpic folders. Launches via Epic Games Launcher or Heroic Games Launcher with Pak Loader armed. Upgrades SilveriumRuntime.asi (v2.1.0-studio) with .pdata constellation matching so Epic builds get full live in-place .pak swapping.',
      'Full Russian (RU / Русский) Localization: Added a fifth language across the switcher, UI strings, Graphics Studio upscaler labels, and all playable character, NPC, weapon, and system entries.',
      'UE4SS Lua & Win64 Plugin Upgrades: Detects Scripts/main.lua mods with non-destructive mods.txt journaling while preserving pre-installed UE4SS.dll. Adds multi-variant .asi/.dll switching, bundled proxy DLL conflict protection, and OptiScaler/ReShade .ini persist-back when toggling Vanilla mode. (UE4SS Lua mod deployment contributed by @kaze-as in #7)',
    ],
  },
  {
    version: '2.1.0',
    date: '2026-12-23',
    title: 'Installed Mod Pages, 1-Click Mod Updates & Linked GameBanana Character Categories',
    highlights: [
      'Discovery-Style Pages for Installed Mods: Open full descriptions, author notes, screenshot carousels, and offline README fallbacks for any installed mod directly from Mods cards, the Mod Inspector drawer, or Discover -> Installed.',
      'Mod Update Detection & 1-Click In-Place Replacement: Automatically checks installed GameBanana mods for newer releases, displays an Update Available badge on outdated cards, and replaces old files in one click while keeping your enabled state, character assignment, favorites, notes, custom cover art, and hotkeys.',
      'Direct GameBanana Character Category Linking: Linked Discover character filters directly to official GameBanana Skins subcategories so mods with creative titles or alternate spellings always appear under the right character and auto-assign accurately on install.',
    ],
  },
  {
    version: '2.0.0',
    date: '2026-12-22',
    title: 'Instant Live .PAK Outfit Swapping, Redesigned In-Game Overlay & 1-Click Vanilla',
    highlights: [
      'Instant Live In-Game .PAK Outfit Swapping (No Unstuck or Restart Needed): Turn UE5 .pak / .utoc / .ucas skins on or off while playing and watch outfits swap live on your character in under a second. Selecting a new skin for a character automatically swaps out the previous one.',
      '1-Click Vanilla Pause & Restore: Switch all active mods off to pure Vanilla in a single pass and restore your exact active loadout in one click.',
      'Redesigned In-Game + Overlay: Rebuilt to match the main Silverium interface with custom character portrait filtering, search, artwork thumbnails, inline outfit hotkeys, and smart live sync.',
      'Clean Lifecycle, Reinstall & Uninstall: Guaranteed clean background shutdown on window close, elevated installer and uninstaller process handling with zero Task Manager hangs, and automatic runtime cleanup on uninstall.',
    ],
  },
  {
    version: '1.7.1',
    date: '2026-12-21',
    title: 'Instant Hardlink Pak Shield, Force-Close Repair & Loader Diagnostics',
    highlights: [
      'Atomic Hardlink Launch Shield: Stages winmm.dll and SilveriumRuntime.asi in a same-volume .silverium-runtime cache and restores deleted files via NTFS hardlinks in under 1 ms to eliminate the 7.92 MB copy race that caused Silver Palace to fall back to System32 winmm.dll.',
      '1-Click Force Close & Repair Loader: Clicking Verify/Repair while Silver Palace is stuck in Standby force-closes game and bootstrapper processes, removes conflicting files, grants Binaries\\Win64 ACLs even when Silverium runs elevated, strips Zone.Identifier blocks, and adds a Windows Security exclusion automatically.',
      'Accurate Diagnostics & Path Auto-Heal: Detects Smart App Control enforcement, System32 winmm.dll fallback, blocked .asi loads, and dual-install Launcher binding mismatches using elevation-proof process path probing.',
    ],
  },
  {
    version: '1.7.0',
    date: '2026-12-21',
    title: 'In-App Self-Updater, Native RAR5 Extraction, Universal Toggle HUD & UI Polish',
    highlights: [
      '1-Click In-App Self-Updater: Updates Silverium directly from the new Updates tab using compact hot-update bundles (~2 MB app.asar + runtime) with automatic silent Setup.exe fallback when Electron updates.',
      'Native RAR4/RAR5 archive extraction (node-unrar-js WASM) with magic-byte detection so .rar mods and misnamed .rar-as-.zip downloads install reliably on every PC without requiring 7-Zip or WinRAR.',
      'Universal In-Game Toggle Menu: Added an Active Toggles view to the HUD overlay that detects creator .pak toggle keys from mod READMEs and GameBanana pages, supports custom key overrides, and stops hijacking F7 globally.',
      'Faster startup, unified Argent Vault modal styling, GameBanana Discover Skins filter fix, and inline mod renaming, version tags, notes, and multi-file variant suffixes.',
    ],
  },
  {
    version: '1.6.0',
    date: '2026-12-20',
    title: 'Pak Loader Reliability Overhaul, Custom Drive Auto-Discovery & HDD Startup Hardening',
    highlights: [
      'Automatic Official Launcher game path discovery (`game_install_binding.conf.dat` and `hesdk_monitor_meta.json`) across custom `D:\\` and `E:\\` folders, plus verified on-disk path badges in Settings.',
      'Hardened `SilveriumRuntime.asi` (`v1.5.2-studio`) and Runtime Vault `winmm.dll` auto-sync, HDD startup grace window eliminating false Standby or Install Pak Loader resets while the game unpacks, persistent pre-load file shield with folder ACL unlock, and `%APPDATA%` telemetry mirror.',
      'Full Unicode, CJK, and `[bracket]` path support in PowerShell helpers plus 6-level nested `.pak` archive staging.',
    ],
  },
  {
    version: '1.5.1',
    date: '2026-12-18',
    title: 'Live In-Game .PAK Skin Hot-Swapping, Multi-Language (EN/中/日/한) & 80+ .FX Shaders',
    highlights: [
      'Live In-Game .PAK / .UTOC Skin Hot-Swapping (No Restart Needed!): Upgraded `SilveriumRuntime.asi` with a live Named Pipe bridge (`\\\\.\\pipe\\silverium-studio`) and priority stacking. Toggle a new `.pak` outfit ON in Mod Vault or the `+` In-Game HUD, then click **Unstuck** in the game menu to swap skins in seconds!',
      'Full 4-Language Support (`English`, `简体中文`, `日本語`, `한국어`): Added a 1-click `[EN / 中 / 日 / 한]` language switcher in the top bar with localized menus, Filter Gallery descriptions, and official regional *Silver Palace* (*白银之城 / 白銀の城 / 실버 팰리스*) character names.',
      'Expanded 80+ `.FX` ReShade Auto-Installer & Deferred Lock Cleanup: Automatically merges Core, SweetFX, and Marty McFly qUINT `.fx` shader suites on install, and cleanly sweeps disabled `.pak` folders automatically when the game exits.',
    ],
  },
  {
    version: '1.4.0',
    date: '2026-12-18',
    title: 'Argent Vault UI Overhaul, ReShade Preset Gallery & OptiScaler (DLSS / FSR 4.1 / XeSS)',
    highlights: [
      'Preset Gallery & Interactive Split-Preview: Drag the live Before/After divider, paste your own screenshots with `Ctrl+V`, and apply 8 built-in Silver Palace visual presets (`Home` / `F6` in-game) or drag-and-drop any `.ini` preset.',
      '1-Click OptiScaler Upscaling (`Insert` in-game): Native DLSS / Neural passthrough, AMD FSR 4.1 / 3.1, Intel XeSS 3.0, and sharpness overrides chained cleanly through `winmm.dll` with zero `dxgi.dll` conflicts.',
      'Complete "Argent Vault" Launcher Redesign: Streamlined 2-bar header, collapsible sidebar rail, gallery-clean 16:9 mod cards, slide-out right-hand Mod Inspector Drawer, and refreshed GameBanana Discover feed.',
    ],
  },
  {
    version: '1.3.3',
    date: '2026-12-17',
    title: 'Silver Palace 1.0.1.11+ Pak Loader, WebGL Outfit Viewer & Simplified UI',
    highlights: [
      'Full Silver Palace 1.0.1.11+ Compatibility (`SilveriumRuntime.asi`): Open-source C++ runtime with dual `FPak` + `FIoStore` (`.utoc`/`.ucas`) signature bypass and out-of-`Content\\Paks` mounting (`Binaries\\Win64\\SilveriumMods`).',
      'GPU WebGL 3D Outfit Viewer (`.glb` / `.obj` / XXMI) + Stuck Process Cleaner.',
    ],
  },
  {
    version: '1.2.0',
    date: '2026-12-15',
    title: 'Modding Modes, Smart Launch & Pak Diagnostics',
    highlights: [
      '3 Dedicated Modding Modes (`Vanilla`, `Modded`, `XXMI`) & Smart Launch auto-discovery.',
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
    title: '2. Open-Source Pak Runtime & Live Hot-Mount Bridge (native/SilveriumRuntime)',
    summary:
      'SilveriumRuntime.asi (v2.4.0-studio) mounts cosmetic client skins from Binaries\\Win64\\SilveriumMods without touching Content\\Paks, supports Global and Epic Games Store builds via .pdata constellation matching, and accepts local Game-Thread hot-mount and outfit piece toggle commands for live .pak swapping.',
    fileRef: 'native/SilveriumRuntime/SilveriumRuntime.cpp & studioPipe.ts',
    code: `// Game-thread hot-mount via \\\\.\\pipe\\silverium-studio (Windows)
// or token-authenticated 127.0.0.1 loopback TCP (Linux Wine/Proton bridge)
bool ok = g_origMount(pakPlatform, normalized.c_str(), req->priority, nullptr, true, nullptr);`,
  },
  {
    id: 'junction-backup',
    title: '3. Zero-Copy Junctions / Symlinks & .silverium.bak Config Backups',
    summary:
      'Mods and graphics binaries stay safely in Silverium app storage. Switching to Vanilla Mode removes staged mods, OptiScaler, and ReShade files from the game folder in one click while keeping your presets and live .ini edits saved.',
    fileRef: 'electron/services/modManager.ts & graphicsEnhancer.ts',
    code: `// Zero-copy NTFS directory junction (Windows) or POSIX directory symlink (Linux)
fs.symlinkSync(mod.sourcePath, targetPath, process.platform === 'win32' ? 'junction' : 'dir');

// Automatic Engine.ini backup before applying graphics tweaks
const backupPath = path.join(configDir, 'Engine.ini.silverium.bak');`,
  },
  {
    id: 'network-boundary',
    title: '4. Strict 3-Domain Network Boundary & Local-Only IPC',
    summary:
      'Silverium makes HTTPS requests ONLY to gamebanana.com (Silver Palace mods), github.com / raw.githubusercontent.com (Cloud DB, OptiScaler & shaders), and reshade.me (official signed ReShade on user install). Zero analytics or telemetry.',
    fileRef: 'electron/services/gamebanana.ts, graphicsEnhancer.ts & studioPipe.ts',
    code: `// 1. https://gamebanana.com/apiv11/Game/24145/...
// 2. https://github.com (Cloud DB, OptiScaler & ReShade .fx packs)
// 3. https://reshade.me (Official Signed ReShade download)
// Local-only IPC: \\\\.\\pipe\\silverium-studio, authenticated 127.0.0.1 TCP (Linux), discord-ipc-0`,
  },
];