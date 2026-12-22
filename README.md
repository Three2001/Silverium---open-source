# Silverium (v2.0.0)

Created and maintained by 3.

Silverium is a free, open-source Windows mod manager and graphics hub for Silver Palace. Install character outfits, swap `.pak` skins live in-game without restarting, manage hotkeys through the `+` overlay, and configure OptiScaler or ReShade presets.

## Quick start for players

### 1. First-time install

1. Download **`Silverium.Setup.2.0.0.exe`** or **`Silverium-Portable-2.0.0.exe`** from [GitHub Releases](https://github.com/Three2001/Silverium---open-source/releases/latest).
2. Run the installer. If Windows SmartScreen appears, click **More info** and then **Run anyway**.
3. Open **Silverium**. It detects your Silver Palace installation automatically. If it asks for a folder, open **Settings** and select your game directory.

### 2. Update Silverium in one click

You do not need to download a new installer for future releases.

1. Open **Silverium**.
2. Click **Updates** in the left sidebar.
3. Click **Update & Restart Now**. Silverium downloads the update, verifies its SHA-256 hash, replaces the app bundle, and restarts automatically.

### 3. Install and enable mods

1. Open **Discover** to browse and install Silver Palace mods from GameBanana, or drag any `.zip`, `.rar`, `.7z`, or `.pak` file onto **Mods**.
2. Silverium extracts `.zip`, `.rar` (RAR4 and RAR5), and `.7z` archives automatically without WinRAR or 7-Zip.
3. Confirm the mode switcher at the top is set to **Modded**.
4. Flip the toggle switch on any mod you want to enable and click **Play**.

### 4. Swap outfits live in-game

1. While Silver Palace is running, toggle any `.pak` skin on or off inside **Mods** or the `+` in-game overlay.
2. Silverium swaps the outfit live on your character in under a second with no restart or Unstuck required.
3. Enabling a second outfit for the same character automatically swaps out the previous one so skins never stack or collide.
4. Press `+` in-game to open the Silverium overlay. Switch outfits under **Mods**, or open **Hotkeys** to trigger detected part toggles and assign custom keybinds. Creator menus on `F7` continue to work normally.

### 5. Switch to Vanilla anytime

1. Click **Vanilla** in the top bar, bottom bar, or `+` in-game overlay.
2. Silverium pauses all active mods and unmounts `.pak` files in one pass while keeping your active loadout saved.
3. Click **Restore Mods** (or **Modded**) to turn all paused mods back on in one click.

## What is new in v2.0.0

- **Instant live `.pak` outfit swapping.** Toggle UE5 `.pak` / `.utoc` / `.ucas` skins on or off while playing and watch outfits swap live in under a second without Unstuck or restarting.
- **Exclusive same-character switching.** Turning on a new outfit for a character automatically unmounts the previous active skin for that character and refreshes both in a single pass.
- **Crash fix for dynamic materials.** Removed unsafe in-memory `UMaterialInstanceDynamic` writes and clamped `SPMIEffectManager` slot counts when switching from modded meshes back to vanilla.
- **One-click Vanilla pause and restore.** Switch every active mod off to pure Vanilla in one pass and restore the exact saved loadout with a single click.
- **Redesigned `+` in-game overlay.** Rebuilt to match the main Silverium interface with a custom in-DOM character portrait picker that never snaps shut, instant search, artwork thumbnails, gold pill switches, inline outfit hotkeys, and smart live sync.
- **Clearer wording.** Renamed Mod Vault to **Mods** and Vanilla Shield to **Vanilla**, removed outdated beta probes and Unstuck prompts, and simplified labels across all four languages.
- **Clean shutdown, reinstall, and uninstall.** Closing Silverium now destroys hidden overlay windows and stops background watchers immediately so relaunching never hangs in Task Manager. Elevated NSIS installer and uninstaller hooks stop lingering processes cleanly and remove staged runtime files on uninstall while preserving your mods unless you choose to delete them.

See [CHANGELOG.md](CHANGELOG.md) for the complete version history.

## Core features

- **Out-of-`Paks` UE5 `.pak` and IoStore loader.** Stages mods inside `Binaries\Win64\SilveriumMods` via `winmm.dll` and `SilveriumRuntime.asi` (`v2.0.0-studio`) so launcher sweeps do not delete your outfits.
- **Live game bridge.** Communicates over the local named pipe `\\.\pipe\silverium-studio` for instant mount, unmount, and batched live refresh.
- **XXMI support.** Manages 3DMigoto mods using zero-copy NTFS directory junctions.
- **Discover browser.** Search, filter, preview, and install Silver Palace mods directly from GameBanana inside **Discover**.
- **3D outfit viewer.** Inspect `.glb` and `.obj` meshes and toggle pieces inside the mod inspector drawer.
- **Filters & FPS hub.** Install and configure OptiScaler (DLSS, FSR, XeSS) and official ReShade presets with 80+ `.fx` shaders.
- **Four languages.** Switch between English, Simplified Chinese, Japanese, and Korean in the top bar.

## Safety and transparency

- **Protected binary whitelist.** Official Silver Palace executables and DLLs are blocked from being overwritten or deleted.
- **Clean staging.** Mods and graphics binaries stay in `%APPDATA%\Silverium` and deploy into `Binaries\Win64\SilveriumMods`. Switching to **Vanilla** removes staged mod and graphics files from the game folder.
- **Open-source runtime.** The C++20 runtime lives in `native/SilveriumRuntime` and compiles via GitHub Actions.
- **Strict network boundary.** Silverium only connects to `gamebanana.com`, `github.com` / `raw.githubusercontent.com`, and `reshade.me` when you choose to install ReShade. It collects zero analytics or telemetry.

## Linux support (Wine / Proton)

Silverium runs natively on Linux and manages Silver Palace inside your Wine or Proton prefix:

- **Automatic Wine / Proton prefix discovery:** Scans Steam `compatdata`, Lutris, Heroic, Bottles, `~/.wine`, and `~/Games` (or use **Settings → Locate Game Folder**).
- **Multi-runner support:** Auto-detects and launches via Steam / Proton (GE-Proton, Proton-CachyOS, Proton Experimental), `umu-run`, Lutris, Heroic, Bottles, system Wine, or a custom shell command.
- **Automatic `winmm.dll` override:** Launching from Silverium in **Modded** mode automatically sets `WINEDLLOVERRIDES="winmm=n,b"` so Wine loads `winmm.dll` → `SilveriumRuntime.asi`. If you launch directly from the Steam UI, add `WINEDLLOVERRIDES="winmm=n,b" %command%` to your Steam Launch Options.
- **Cross-Wine live hot-swapping & key delivery:** `SilveriumRuntime.asi` exposes an authenticated loopback TCP bridge (`127.0.0.1`) alongside the Windows named pipe so in-game `.pak` hot-mounting and toggle hotkeys work across Wine/Proton and Wayland.
- **Native Linux integration:** `/proc`-based game & module detection, zero-copy directory symlinks for XXMI, Linux Discord/Vesktop Unix IPC sockets, and AppImage / `tar.gz` packaging.

## Build from source

### Windows

```powershell
npm install
npm run typecheck
npm run build
npm run dist:win
```

### Linux

```bash
npm install
npm run typecheck
npm run build
npm run dist:linux
# Optional: cross-compile SilveriumRuntime.asi on Linux (requires cmake, ninja, llvm-mingw or mingw-w64)
npm run build:runtime:linux
```

## Community and support

- **Discord:** https://discord.gg/52KjpjsNu9
- **GameBanana (Silver Palace):** https://gamebanana.com/games/24145
- **Patreon:** https://www.patreon.com/3vr
- **Ko-fi:** https://ko-fi.com/B1L02CEG2K
- **GitHub:** https://github.com/Three2001/Silverium---open-source
