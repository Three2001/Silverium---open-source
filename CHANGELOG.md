# Changelog

All notable changes to Silverium are documented in this file.

## v2.5.1 (2026-12-31)

### Highlights

- **Automatic stale UE5 PSO cache cleanup.** Detects when Silver Palace updates `ShaderBytecode` or `pakchunk0-Project` and clears outdated `.upipelinecache` files before launch and inside **Full Silverium Repair**. Stops post-patch DX12 MMU faults and GPU TDR crashes (`error 80070057`) even without OptiScaler or ReShade loaded.
- **Extended OptiScaler INI sanitizer for Streamline Dynamic MFG.** Resets `[DLSSG] OverrideInterpolationCount`, `[FSRFG] AllowAsync`, `[V-Sync] OverrideVsync` and `ForceVsync`, and `[CAS] ContrastEnabled` and `Contrast` to `auto` across all three variants so OptiScaler does not conflict with Silver Palace native Dynamic Frame Generation.
- **Post-patch graphics binary re-sync.** Re-deploys missing `OptiScaler.asi` or `ReShade64.dll` automatically on launch when the Official Launcher clears `Binaries\Win64` during a patch.

## v2.5.0 (2026-12-30)

### Highlights

- **Live on-screen character outfit piece toggles (`SilveriumRuntime.asi` `v2.4.0-studio`).** Auto-detects the active on-screen playable character using tiered mesh, actor, and material matching plus codenames for Feys, Red Rose, Gucia, and Rex. Reads real `FSkeletalMaterial::MaterialSlotName` piece labels, supports whole-mesh toggles, collapses Face and Eyes cleanly, and enforces hidden pieces through a lock-free `UObject::ProcessEvent` hook so AnimBPs (such as Alf Lunabelle) cannot undo toggles.
- **DLSS 5 NVFP4 Multipass, Skynizz v1.3.0, and automatic UE5 INI sanitizer.** Adds DLSS 5 NVFP4 Multipass (`wilsjo2/OptiScaler-DLSSNR-PreSR-Multipass`), Skynizz v1.3.0 `RegionMask` and `Balanced` Post-SR preset, 1-click verified `nvngx_dlssnr.dll` downloads, and variant-isolated `OptiScaler.ini` persistence. Automatically sanitizes poisoned UE5 and DX12 keys (`[FrameGen]` FG hijack, `[InitFlags]` `DisplayResolution`, `JitterCancellation`, and `AutoExposure`, `[Mipmap]` negative bias overrides, `[fakenvapi]` Reflex overrides, stale `PreSrReduced=true`, and stale `Preset=22` and `SkinProtection=true`) across all variants and on launch.
- **ReShade DX12 stability, 145+ shaders, and 8 GB VRAM protection.** Defaults to Standard signed ReShade for DX12 command-queue stability and 8 GB GPU VRAM headroom, with an opt-in Depth-Safe Add-on Build toggle for depth effects. Adds `iMMERSE` (MXAO, Solaris, Launchpad), `Prod80`, `Glamarye`, and `Fubax` shader packs (`145+` `.fx` shaders), the built-in `Immersive` preset, UE5 depth anti-flicker (`DepthCopyBeforeClears=0` and `DisabledAddons=Generic Depth` on non-depth presets), and the `8 GB VRAM & Crisp Textures` UE5 Optimizer preset.
- **Community art submissions, cloud milestones, and Discover polish.** Adds a GitHub community art submission workflow, syncs `communityArt` and `cloudMilestones` from `cloud-db.json`, and fixes contrast on the Discover Options popover.

## v2.4.1 (2026-12-29)

### Highlights

- **Fixed Mods and Discover dropdown stacking.** Added `relative z-30` to the **Mods** and **Discover** header bars and elevated the Tools, Filter, Options, Language, and Launch dropdowns to `z-50` frosted glass so they never render behind mod cards.
- **Fixed splash art credits.** Updated the meadow splash art label from Alf & Tinsley to **Alf & Cynthia II**, updated the study art to **Tinsley's Study**, and refreshed the grand staircase caption.
- **Crisp circular portraits and icon cache-busting.** Switched the **Home** bottom dock and Featured Character card to clean circular portraits and appended `?v=241` to all 22 roster avatar URLs so updated official 2D icons display immediately after upgrades.
- **Clearer, simpler UI wording.** Renamed navigation tabs and labels to plain English (**Home**, **Mods**, **Discover**, **Graphics**, **Rewards**, **Settings**, **Art Gallery**, **Customize**, **Quests**, **Presets**, **Random Character**, **Mod Loader Ready/Standby**) and shortened quest and milestone copy.

## v2.4.0 (2026-12-29)

### Highlights

- **Sanctum lobby and official Silver Palace splash art.** Added a full-bleed crossfading Sanctum lobby with 8 official Elementa splash arts credited to `https://x.com/SilverPalace_EN`, slideshow prev/next/pause controls, live event/banner/patch countdowns, daily reset clock, 7-day check-in streak dots, 1-click Quick Loadout pills, and a Surprise Operative shuffle button.
- **10-rank progression, daily quests, Mindscape Cinema, and locked rewards.** Expanded Detective Ranks to `LV.1` through `LV.10` with retroactive XP, 4 repeatable Daily Quests and Daily Check-In synced to the `04:00 UTC` server reset, 10 Mindscape Cinema plates (`M1` to `M10`) with Artist Spotlight submission links and custom artist credit editing, 6 themes (including `Ashen Cinders`), 4 ambient particle styles, 10 selectable Detective Titles, and 10 Milestone Commissions. Removed the Archive preview unlock bypass so Rank 2 through Rank 10 options stay locked until earned.
- **Official 2D character portrait icons.** Replaced in-game captures for Cordelia, Skink, Tinsley, Feys, Susan, Bunsen, and Morgane with centered circular `160x160` crops from official Elementa 2D character cards.
- **Half-blur default, 1-click Full Clear, and persistence fix.** Set default workspace backdrop blur to `12px` (midpoint of `0px` to `24px`) with `Full Clear (0px)`, `Half Blur (12px)`, and `Frosted (22px)` quick buttons and a lighter scrim at low blur, softened default NSFW card blur from `18px` to `12px`, and fixed `electron/services/storage.ts` so `uiStyle`, `detectiveProfile`, and `lastModdedMode` persist cleanly across reloads.
- **Web Audio UI sound engine.** Added a zero-asset synthesizer with `Victorian Brass`, `Crystal Chime`, `Soft Tactile`, and `Silent` packs, volume slider, test button, rank-up chimes, and a title bar mute toggle.
- **Full theme sweep and faster startup.** Unified 18 menus and modals onto dynamic theme CSS variables, switched Google Fonts to non-blocking loading, code-split Vite chunks (`index` entry reduced to `190.70 kB`) with lazy-loaded views and 3D viewer, added lazy image decoding, and deferred background watchers and Discord RPC until after first window paint.

## v2.3.2 (2026-12-28)

### Highlights

- **DLSS 5 80% loading crash fix and in-game save persistence.** Writes `AutoFollowsGameExposure=false` and `ScanExposure=false` inside `[DlssNr]` (and upgrades legacy `WhitePointSource=1` to `3`) to prevent the `Skynizz/optiscaler-dlss5` exposure use-after-free crash during loading scene teardown. Uses exact upstream Pre-SR keys (`PreSrReduced=true` on `x8`, strips obsolete `RunBeforeSR`, sets `CompareKey=119` when ReShade uses `F6`), preserves in-game OptiScaler Save INI tweaks, warns when `nvngx_dlssnr.dll` is missing, and adds an **Open `OptiScaler.ini`** button.
- **ReShade in-game save fix.** Persists every edited `.ini` preset in `SilveriumPresets` plus `ReShade.ini` back to the vault before sync, merges `ReShade.ini` in place to keep `[OVERLAY]` layout, `ShowFPS`, `PerformanceMode`, and custom hotkeys, and stops `ensureBuiltInPresets` from overwriting customized built-in presets.
- **Live swap invisible-character fix (`SilveriumRuntime.asi` `v2.2.0-studio`).** Remembers each component's vanilla `/Game/` mesh before swaps, restores it or preserves the active mesh instead of setting primary character meshes to `nullptr`, clears pending late-material timers at swap start, and skips renaming mod UI widget textures under `/Game/Mods/.../(Pictures|UI|Widget|Icons|HUD)/`.
- **Same-character `.pak` stacking (appearance + VFX).** Reads `.utoc` IoStore chunk IDs (skipping type `6` directory index chunks) so non-overlapping mods on the same character stack automatically without false conflict badges. Adds a per-mod **Stack with other mods** switch in the Mod Inspector and a **Stack Together** button in the Clash Inspector.
- **One-click Update All and faster downloads.** Adds an **Update All** button in the Mods header bar and Tools menu, introduces parallel multi-range HTTP downloads (`downloadFileFast`) with stall timeouts and automatic single-stream fallback, parallelizes ReShade shader-pack and GameBanana index fetches, and uses instant same-drive directory moves during install and update.

## v2.3.1 (2026-12-26)

### Highlights

- **1-click Fix ReShade button and Full Silverium Repair integration.** Added a **Fix ReShade** button in **Filters & FPS -> Visual Filters** and ran the same repair engine inside **Full Silverium Repair**. Works whether ReShade is enabled or turned off in Silverium.
- **ReShade 6.9.1 add-on banner fix.** Sets `[ADDON] AddonPath=.\reshade-shaders\Addons` in `ReShade.ini`, creates the empty `Addons` subfolder during install and staging, and quarantines stray `*.addon`, `*.addon64`, `*.addon32`, and external ReShade-addon `.asi` plugins into `Binaries\Win64\DisabledAddons`.
- **Double-ReShade and ghost ReShade cleanup.** Hardened the elevated PowerShell sync with `-ErrorAction Stop` so locked `ReShade64.asi` files never stay beside `ReShade64.dll`. Removes leftover or duplicate ReShade binaries (`dxgi.dll`, `d3d12-ReShade64.dll`, `ReShade32.*`, and duplicate `plugins/ReShade*.asi`), preserves unrelated wrappers such as DXVK `d3d11.dll`, and wipes leftover `ReShade.ini`, `reshade-shaders`, and `SilveriumPresets` when ReShade is off.
- **Binary checks, `ReShade.log` parsing, and tests.** Reads diagnostic add-on/compile error lines from `ReShade.log` before clearing it and adds unit tests in `tests/qol-graphics-repair.test.cjs`.

## v2.3.0 (2026-12-26)

### Highlights

- **DLSS 5 Pre-SR Neural Rendering toggle and hover preview.** Added a switch between Standard OptiScaler and DLSS 5 Pre-SR Neural (`Skynizz/optiscaler-dlss5`) inside **Filters & FPS**. Includes `Quality (1x)`, `Performance (2x)`, and `Ultra FPS (x8)` Pre-SR cadences, `Natural`, `Default`, and `Cinematic` styles, `nvngx_dlssnr.dll` discovery and vault backup (so Vanilla mode never deletes it), rate-limit-proof GitHub release resolution, and an interactive hover/drag split comparison stage supporting pasted or dropped screenshots.
- **ReShade shader repair, expanded `.fx` packs, and clean preset names.** Added the missing `CeeJayDK/SweetFX` repository plus `AstrayFX` and `OtisFX` alongside `qUINT`, `Legacy`, and `crosire/reshade-shaders` `slim` (applied last inside root `Shaders/` so ReShade 6.x headers are never overwritten). Fixed technique references to `ContrastAdaptiveSharpen@CAS.fx`, renamed built-in presets to simple single-word names (`Rose`, `Gold`, `Sunset`, `Crisp`, `Vivid`, `Noir`, `Soft`, `Cinema`, `HDR`, and `Dream`), and migrated old `.ini` filenames automatically.
- **One-click Full Silverium Repair.** Added a **Full Silverium Repair** button in **Filters & FPS -> Pak Loader**, **Settings**, and the bottom status bar whenever Pak Loader is on standby. It closes stuck game and launcher processes, selects the real game folder when duplicate installs exist, removes conflicting proxy DLLs (`dinput8.dll`, `dwmapi.dll`, `dsound.dll`), refreshes `winmm.dll` and `SilveriumRuntime.asi` with SHA-256 verification, applies Windows Security exclusions and direct Linux Wine `user.reg` `DllOverrides`, checks VC++ Redistributable and Smart App Control, re-stages active mods, and displays a checklist report.
- **Russian (`RU` / `Русский`) switcher fix.** Replaced hardcoded 4-language checks in `AppContext.tsx` with `isSupportedLanguage` derived from `LANGUAGE_OPTIONS`, so Russian persists properly across reloads. Added translations across all five languages for the renamed presets, DLSS 5 controls, and Full Repair actions.
- **Automated test coverage.** Added `tests/qol-graphics-repair.test.cjs` covering language validation, preset migration, technique names, shader merge header protection, DLSS 5 `OptiScaler.ini` output, and idempotent Wine `user.reg` patching.

## v2.2.0 (2026-12-25)

### Highlights

- **Linux support (Wine, Proton, Heroic, Lutris, Bottles, UMU, Steam, AppImage).** Silverium now ships Linux AppImage and `tar.gz` builds, auto-discovers Wine/Proton prefixes and runners, persists `WINEDLLOVERRIDES="winmm=n,b"` in the prefix registry, detects game processes through `/proc`, supports Unix Discord RPC sockets (Discord, Flatpak, Vesktop, Snap), handles Wayland overlay quirks, extracts archives with `7z`/`unrar`/`unar`/`unzip`/`tar`, and self-updates AppImage and POSIX bundles. (Linux Wine and Proton runner port contributed by @Wolfkid200444 in #6)
- **Authenticated loopback TCP live-swap bridge (`SilveriumRuntime.asi` `v2.1.0-studio`).** Adds a `127.0.0.1` loopback TCP server secured with a 128-bit `BCryptGenRandom` session token alongside the Windows Named Pipe so native Linux Electron can hot-swap `.pak` outfits inside Wine/Proton using `pakRelPath`.
- **Epic Games Store support (Windows and Linux).** Auto-detects Windows Epic manifests (`*.item`), `LauncherInstalled.dat`, `.egstore` markers, `EOSSDK-Win64-Shipping.dll`, and nested `SilverPalaceLauncherEpic` folders. Adds an **Epic Games Store** launch target (`com.epicgames.launcher://apps/...` on Windows and `heroic://launch` on Linux). Updates `SilveriumRuntime.asi` `.pdata` resolution to match the 4-function UE 5.4.1 constellation across Global (`delta=0`), Epic (`delta=-0x1A0`), and shifted builds, falling back to dynamic `GUObjectArray` discovery and `ProcessEvent` (`setAndVerifyMesh`) for live swaps.
- **Russian (`RU` / `Русский`) localization.** Added full Russian UI strings, Graphics Studio upscaler descriptions, language detection, and localized names and titles for every playable character, NPC, weapon, and system category.
- **UE4SS Lua and Win64 plugin upgrades.** Detects `Scripts/main.lua` UE4SS mods, manages `ue4ss/Mods/mods.txt` non-destructively via a row journal, preserves pre-installed `UE4SS.dll`, and saves edited mod `.ini` files on disable. Adds multi-variant `.asi`/`.dll` selection in the Mod Inspector, skips conflicting bundled proxy DLLs when `.asi` plugins are present, routes `.asi` plugins into `Binaries/Win64/plugins/`, and persists live `OptiScaler.ini`, `fakenvapi.ini`, and ReShade preset edits back to the vault before Vanilla cleanup. (UE4SS Lua mod deployment contributed by @kaze-as in #7)
- **Cross-platform tooling and tests.** Added `scripts/dev.mjs`, `scripts/build-runtime-linux.mjs`, `.github/workflows/release-linux.yml`, and automated `node:test` suites covering 5-language i18n parity, Epic manifest discovery, Linux path/override helpers, media URL round-trips, UE4SS deployment, `.asi` multi-variant detection, and security invariants.

## v2.1.0 (2026-12-23)

### Highlights

- **Discovery-style pages for installed mods.** Open full descriptions, author notes, screenshot carousels, and offline `README` fallbacks for any installed mod from **Mods** cards, the **Mod Inspector** drawer, or **Discover -> Installed**. Cached metadata persists inside each mod folder as `.silverium-gb.json`.
- **Mod update detection and one-click in-place replacement.** Silverium runs a fast `/Mod/Index` pre-pass on startup and on demand via **Tools -> Check Mod Updates**, displays **Update Available** badges on outdated cards, adds an **Update Available (N)** filter pill in **Mods**, matches multi-file variants by trailing variant names with Jaccard similarity, saves an automatic rollback backup, replaces old files in place while preserving user settings and custom hotkeys, cleans stale staged `.pak` files, and redeploys live if the mod is enabled.
- **Direct GameBanana character category linking.** Linked **Discover** character filters directly to GameBanana `Mods -> Skins -> <Character>` subcategory IDs (`52708` through `52728`) with live per-character counts, fuzzy and localized character search suggestions, server-side global sorting, combined category and search filtering, a local **Discover -> Installed** list covering every installed mod, and category-guided character detection during install.
- **Inline inspector descriptions.** Added a collapsible **Description & Notes** panel and a **Mod Page & Info** trigger directly inside the **Mod Inspector** drawer.

## v2.0.0 (2026-12-22)

### Highlights

- **Instant live `.pak` outfit swapping.** Toggle UE5 `.pak` / `.utoc` / `.ucas` character skins on or off while Silver Palace is running and see outfits swap live in under a second with no restart or Unstuck required.
- **Exclusive same-character skin switching.** Enabling a second skin for the same character automatically disables and unmounts the previous active skin and refreshes the union of outgoing and incoming packages in one pass.
- **Material streaming crash fix (`SilveriumRuntime.asi` `v2.0.0-studio`).** Removed unsafe in-memory `UMaterialInstanceDynamic` writes that raced with UE5 background texture streaming and added slot count clamping and stale material checks in `SPMIEffectManager`.
- **One-click Vanilla pause and restore.** Click **Vanilla** in the top bar, bottom bar, or `+` overlay to pause all active mods and revert to pure Vanilla in a single batched pass. Click **Restore Mods** anytime to turn those exact mods back on.
- **Redesigned `+` in-game overlay.** Matched the main Silverium interface with obsidian surfaces, brass accents, `16:9` artwork thumbnails, gold pill switches, inline quick controls, instant search, and a custom in-DOM character portrait dropdown that fixes premature closing.
- **Smart Live Sync reload.** Replaced the hardcoded F10 pulse control with a smart reload that refreshes live `.pak` packages over the Studio pipe and sends F10 only when XXMI mods are active.
- **Clearer wording across all four languages.** Renamed Mod Vault to **Mods**, renamed Vanilla Shield to **Vanilla**, removed the beta Live Swap Probe button and outdated Unstuck prompts, and simplified technical descriptions.
- **Clean close, reopen, reinstall, and uninstall.** Destroys hidden overlay windows and stops background watchers on window close so Silverium exits cleanly without staying in Task Manager. Recreates the main window on `second-instance` if needed. Added an elevated NSIS `build/installer.nsh` that terminates lingering processes during reinstall/uninstall and cleans staged runtime files from `Binaries\Win64` on uninstall while asking before removing saved mods in `%APPDATA%\Silverium`.

## v1.7.1 (2026-12-21)

- Added atomic hardlink Pak Loader shield via a same-volume `.silverium-runtime` cache to prevent `System32` `winmm.dll` fallback races.
- Added one-click Force Close & Repair Loader with automatic process cleanup, `Binaries\Win64` ACL grants, `Zone.Identifier` unblocking, and Windows Security exclusions.
- Added diagnostics for Smart App Control enforcement, `System32` `winmm.dll` fallback, blocked `.asi` execution, and dual-install launcher binding mismatches.
- Fixed in-app updater detached PowerShell relaunch and bypassed Electron ASAR virtual-fs locking.

## v1.7.0 (2026-12-21)

- Added one-click in-app self-updater using compact hot-update bundles with silent installer fallback.
- Added native RAR4/RAR5 WASM extraction (`node-unrar-js`) with magic-byte detection.
- Added the initial universal in-game toggle HUD with GameBanana hotkey detection and custom key overrides, freeing `F7` for creator menus.
- Improved startup speed, fixed Discover Skins filtering, and added inline mod renaming, version tags, and notes.

## v1.6.0 (2026-12-20)

- Added automatic Official Launcher game path discovery across custom drives.
- Hardened `SilveriumRuntime.asi` startup grace windows for HDD installs and added Unicode / bracket path support in PowerShell helpers.

## v1.5.1 (2026-12-18)

- Added initial Named Pipe bridge (`\\.\pipe\silverium-studio`) for live `.pak` hot-mounting with Unstuck.
- Added full 4-language UI (`en`, `zh`, `ja`, `ko`) and 80+ `.fx` ReShade shaders.

## v1.4.0 (2026-12-18)

- Redesigned launcher UI with two-bar layout, collapsible sidebar, `16:9` cards, and slide-out inspector drawer.
- Added ReShade preset gallery with interactive before/after slider and one-click OptiScaler setup.

## v1.3.3 (2026-12-17)

- Added Silver Palace `1.0.1.11+` compatibility via `SilveriumRuntime.asi` and out-of-`Content\Paks` staging in `Binaries\Win64\SilveriumMods`.
- Added WebGL 3D outfit viewer and stuck process cleaner.

## v1.2.0 (2026-12-15)

- Added `Vanilla`, `Modded`, and `XXMI` modes with Smart Launch auto-discovery.

## v1.0.0 (2026-12-13)

- Initial public release with zero-copy NTFS junctions, GameBanana browser, conflict detector, and UE5 `Engine.ini` FPS tweaks.
