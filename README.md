# Silverium (v2.5.0)

Created and maintained by 3.

Silverium is a free, open-source Windows and Linux mod manager and graphics hub for Silver Palace, supporting both the Official Global Launcher and Epic Games Store installs. Install character outfits, swap `.pak` skins live in-game without restarting, manage hotkeys through the `+` overlay, and configure OptiScaler or ReShade presets.

## Quick start for players

### 1. First-time install

**Windows**

1. Download **`Silverium.Setup.2.5.0.exe`** or **`Silverium-Portable-2.5.0.exe`** from [GitHub Releases](https://github.com/Three2001/Silverium---open-source/releases/latest).
2. Run the installer. If Windows SmartScreen appears, click **More info** and then **Run anyway**.
3. Open **Silverium**. It detects Official Global Launcher and Epic Games Store installations automatically. If it asks for a folder, open **Settings** and select your game directory.

**Linux (Wine, Proton, Heroic, Lutris, Bottles, UMU, Steam)**

1. Download **`Silverium-2.5.0-x64.AppImage`** (or `Silverium-2.5.0-x64.tar.gz`) from [GitHub Releases](https://github.com/Three2001/Silverium---open-source/releases/latest).
2. Make it executable with `chmod +x Silverium-2.5.0-x64.AppImage` and launch it.
3. Open **Settings -> Linux Wine & Proton Runner** to confirm your detected runner and `WINEPREFIX`. Silverium persists `WINEDLLOVERRIDES="winmm=n,b"` automatically when launching in Modded mode.

### 2. Update Silverium in one click

You do not need to download a new installer for future releases.

1. Open **Silverium**.
2. Click **Updates** in the left sidebar.
3. Click **Update & Restart Now**. Silverium downloads the update, verifies its SHA-256 hash or ELF integrity, replaces the app bundle or AppImage, and restarts automatically.

### 3. Install and enable mods

1. Open **Discover** to browse and install Silver Palace mods from GameBanana, or drag any `.zip`, `.rar`, `.7z`, or `.pak` file onto **Mods**.
2. Silverium extracts `.zip`, `.rar` (RAR4 and RAR5), and `.7z` archives automatically without WinRAR or 7-Zip.
3. Confirm the mode switcher at the top is set to **Modded**.
4. Flip the toggle switch on any mod you want to enable and click **Play** (or pick **Epic Games Store** from the dropdown).

### 4. Swap outfits live in-game

1. While Silver Palace is running, toggle any `.pak` skin on or off inside **Mods** or the `+` in-game overlay.
2. Silverium swaps the outfit live on your character in under a second with no restart or Unstuck required.
3. Enabling a second outfit for the same character automatically swaps out the previous one so skins never stack or collide.
4. Press `+` in-game to open the Silverium overlay. Switch outfits under **Mods**, or open **Hotkeys** to trigger detected part toggles and assign custom keybinds. Creator menus on `F7` continue to work normally.

### 5. Switch to Vanilla anytime

1. Click **Vanilla** in the top bar, bottom bar, or `+` in-game overlay.
2. Silverium pauses all active mods, persists live OptiScaler/ReShade `.ini` edits, and unmounts `.pak` files in one pass while keeping your active loadout saved.
3. Click **Restore Mods** (or **Modded**) to turn all paused mods back on in one click.

## What is new in v2.5.0

- **Live on-screen outfit piece toggles (`SilveriumRuntime.asi` `v2.4.0-studio`).** Auto-detects the active on-screen character (with Feys, Red Rose, Gucia, and Rex codenames), reads real `FSkeletalMaterial` slot names, supports whole-mesh toggles, collapses Face and Eyes, and keeps hidden pieces enforced across AnimBPs such as Alf Lunabelle.
- **DLSS 5 NVFP4 Multipass, Skynizz v1.3.0, and automatic INI sanitizer.** Adds NVFP4 Multipass, Skynizz `RegionMask` and `Balanced` Post-SR preset, 1-click verified `nvngx_dlssnr.dll` downloads, and automatic sanitization of unsafe `[FrameGen]`, `[InitFlags]`, `[Mipmap]`, `[fakenvapi]`, `PreSrReduced`, and `Preset=22` overrides across all variants and on launch.
- **ReShade DX12 stability, 145+ shaders, and 8 GB VRAM protection.** Defaults to Standard signed ReShade with an opt-in Add-on Build toggle for depth shaders, adds `iMMERSE`, `Prod80`, `Glamarye`, and `Fubax` packs plus the `Immersive` preset and UE5 depth anti-flicker, and adds the `8 GB VRAM & Crisp Textures` UE5 Optimizer preset.
- **Community art submissions and Discover polish.** Adds the GitHub art submission workflow, syncs `communityArt` and `cloudMilestones` from `cloud-db.json`, and fixes Discover Options popover contrast.

See [CHANGELOG.md](CHANGELOG.md) for v2.4.1, v2.4.0, v2.3.2, v2.3.1, v2.3.0, v2.2.0, v2.1.0, v2.0.0, and the complete version history.

## Core features

- **Out-of-`Paks` UE5 `.pak` and IoStore loader.** Stages mods inside `Binaries\Win64\SilveriumMods` via `winmm.dll` and `SilveriumRuntime.asi` (`v2.4.0-studio`) for both Global and Epic builds so launcher sweeps do not delete your outfits.
- **Live game bridge.** Uses the local named pipe `\\.\pipe\silverium-studio` on Windows and a token-authenticated `127.0.0.1` loopback TCP socket on Linux Wine/Proton for instant mount, unmount, live on-screen outfit piece toggles, and batched live refresh.
- **XXMI, UE4SS Lua, and `.asi`/`.dll` support.** Manages 3DMigoto mods using zero-copy junctions/symlinks, UE4SS Lua scripts with non-destructive `mods.txt` journaling, and multi-variant `.asi` plugins routed cleanly into `Binaries/Win64/plugins/`.
- **Discover browser.** Search, filter, preview, install, and update Silver Palace mods directly from GameBanana inside **Discover**.
- **3D outfit viewer.** Inspect `.glb` and `.obj` meshes and toggle pieces inside the mod inspector drawer.
- **Filters & FPS hub.** Switch between Standard OptiScaler, DLSS 5 Pre-SR Neural, and DLSS 5 NVFP4 Multipass with hover/drag comparison previews, and apply official ReShade presets across 10 curated `.fx` shader packs (145+ shaders including `SweetFX`, `qUINT`, `AstrayFX`, `OtisFX`, `iMMERSE`, `Prod80`, `Glamarye`, `Fubax`, `Legacy`, and `slim`).
- **Five languages.** Switch between English, Simplified Chinese, Japanese, Korean, and Russian in the top bar.

## Safety and transparency

- **Protected binary whitelist.** Official Silver Palace executables and DLLs are blocked from being overwritten or deleted.
- **Clean staging.** Mods and graphics binaries stay in `%APPDATA%\Silverium` (or `$XDG_CONFIG_HOME/Silverium` on Linux) and deploy into `Binaries/Win64/SilveriumMods`. Switching to **Vanilla** removes staged mod and graphics files from the game folder.
- **Open-source runtime.** The C++20 runtime lives in `native/SilveriumRuntime` and compiles via GitHub Actions.
- **Strict network boundary.** Silverium only connects to `gamebanana.com`, `github.com` / `raw.githubusercontent.com`, and `reshade.me` when you choose to install ReShade. It collects zero analytics or telemetry.

## Build from source

```bash
npm install
npm run typecheck
npm test
npm run build
npm run dist:win     # Windows installer, portable exe, and hot-update bundle
npm run dist:linux   # Linux AppImage
```

## Community and support

- **Discord:** https://discord.gg/52KjpjsNu9
- **GameBanana (Silver Palace):** https://gamebanana.com/games/24145
- **Patreon:** https://www.patreon.com/3vr
- **Ko-fi:** https://ko-fi.com/B1L02CEG2K
- **GitHub:** https://github.com/Three2001/Silverium---open-source
