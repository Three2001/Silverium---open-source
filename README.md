# Silverium (v1.7.1)

Created and maintained by 3.

Silverium is a free Windows mod manager and graphics hub for Silver Palace. Use it to install character outfits, manage `.pak` and XXMI mods, toggle parts in-game, and apply OptiScaler or ReShade presets.

## Quick start for players

### 1. First-time install

1. Download **`Silverium Setup 1.7.1.exe`** from [GitHub Releases](https://github.com/Three2001/Silverium---open-source/releases/latest).
2. Run the installer. If Windows SmartScreen appears, click **More info** and then **Run anyway**.
3. Open **Silverium**. It detects your Silver Palace folder automatically. If it asks for a path, open **Settings** and select your game folder.

### 2. How to update Silverium later

You do not need to download a new `Setup.exe` for future updates.

1. Open **Silverium**.
2. Click **Updates** in the left sidebar.
3. Click **Update & Restart Now**. Silverium installs the update and restarts automatically.

### 3. How to install and enable mods

1. Open **Discover** to download skins straight from GameBanana, or drag any `.zip`, `.rar`, `.7z`, or `.pak` file onto **Mod Vault**.
2. Silverium extracts `.zip`, `.rar` (RAR4 and RAR5), and `.7z` archives automatically. You do not need WinRAR or 7-Zip.
3. Make sure the mode switch at the top is set to **Modded**.
4. Flip the switch on the mods you want to use.
5. Click **Play**.

### 4. How to swap skins and toggle outfit parts in-game

1. While the game is open, switch a new `.pak` skin on inside Silverium or the in-game menu.
2. Open the in-game menu and click **Unstuck**. Your character reloads with the new outfit in a few seconds.
3. Press `+` in-game to open the Silverium overlay.
4. Open **Active Toggles** to view detected hotkeys for your active skins, click a part to toggle it, or set your own keybind. Creator menus on `F7` continue to work normally.

### 5. How to play clean vanilla anytime

1. Click **Vanilla** at the top of Silverium.
2. Silverium removes all staged mod and graphics files from your game folder and saves your loadout for later.

## What is new in v1.7.1

- **Instant hardlink Pak Loader shield.** Stages `winmm.dll` and `SilveriumRuntime.asi` in a same-volume `.silverium-runtime` cache and restores deleted files via NTFS hardlinks in under 1 ms to prevent the `System32` `winmm.dll` fallback race.
- **One-click Force Close & Repair Loader.** Closes unattached `SilverPalaceClient-Win64-Shipping.exe` and `SilverPalaceClient.exe` processes, removes conflicting files, grants `Binaries\Win64` ACLs even when Silverium runs elevated, strips `Zone.Identifier` blocks, and adds a Windows Security exclusion automatically.
- **Accurate loader diagnostics.** Detects Windows Smart App Control enforcement, `System32` `winmm.dll` fallback, blocked `.asi` execution, and dual-install launcher binding mismatches using `QueryFullProcessImageNameW`.
- **Automatic vault sync.** Syncs bundled `SilveriumRuntime.asi` and `winmm.dll` into `%APPDATA%\Silverium\Runtime` before restoration so outdated vault binaries cannot overwrite newer releases.

## Core features

- **Out-of-`Paks` UE5 `.pak` and IoStore loader.** Stages mods inside `Binaries\Win64\SilveriumMods` using `winmm.dll` and `SilveriumRuntime.asi` so launcher sweeps do not delete your outfits.
- **XXMI support.** Organizes 3DMigoto mods using zero-copy NTFS directory junctions.
- **Live GameBanana browser.** Browse, filter, preview, and install Silver Palace mods directly inside **Discover**.
- **3D outfit viewer.** Inspect `.glb` and `.obj` meshes and toggle individual pieces inside the **Mod Vault** inspector drawer.
- **Graphics hub.** Install and configure OptiScaler (DLSS, FSR, XeSS) and official ReShade presets inside **Filters & FPS**.
- **Four languages.** Switch between English, Simplified Chinese, Japanese, and Korean in the top bar.

## Safety and transparency

- **Protected binary whitelist.** Official Silver Palace executables and DLLs are blocked from being overwritten or deleted.
- **Safe staging.** Mods and graphics binaries stay in `%APPDATA%\Silverium` and deploy cleanly to `Binaries\Win64\SilveriumMods`. Clicking **Vanilla** removes every deployed file.
- **Open-source runtime.** The C++20 runtime source code lives in `native/SilveriumRuntime` and builds via GitHub Actions.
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
