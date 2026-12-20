# Silverium, Silver Palace Mod Hub (v1.6.0)

**Created & maintained by 3**

Silverium is a free Windows desktop mod manager built specifically for **Silver Palace** — combining dedicated Modding Modes (`Safe`, `Hybrid`, `XXMI-Only`), UE5 IoStore `.utoc`/`.ucas` 3D mesh inspection, Aurora & XXMI loader integration, all 22 official Silver Palace 1.0 + 1.1 character portraits, a floating In-Game Overlay HUD, live `F10` hot-reloading, an integrated GameBanana Discover browser, 1-click Auto-Fix, and a Day-1 UE5 `Engine.ini` optimizer inside a Victorian nocturnal desktop app.

---

## Core Features

- **Official 22-Character Portrait Roster (1.0 + 1.1)** — Bundled official portraits for all 22 playable Silver Palace characters with Reactor Attribute, Rarity, and Faction filters.
- **Clean XXMI Character Subfolders** — Organizes mods into `Playable Characters/<Character>`, `NPCs`, `Weapons & Relics`, `UI & System`, and `Unassigned` inside `%APPDATA%\XXMI Launcher\SPMI\Mods` using zero-copy Windows directory junctions or `DISABLED ` prefixes.
- **Dedicated Modding Modes (`Safe` / `Hybrid` / `XXMI-Only`)** — Switch in one click between **Safe Mode** (zero Silverium-deployed files on disk anywhere while remembering your enabled loadout), **Hybrid Mode** (`.pak`/IoStore + Win64 + XXMI), and **XXMI-Only Mode** (3DMigoto junctions only; `.pak` & Win64 withheld).
- **Official Launcher Hand-Off & Aurora Integration** — Launches reliably via `Launcher.exe` or detected **Aurora Launcher** (routing UE5 `.pak`/`.utoc`/`.ucas` mods to `AuroraMods` or `~mods` automatically with live unsigned-pak loader diagnostics).
- **UE5 IoStore & 3D Mesh Mod Inspector** — Parses UE5 `.utoc`/`.ucas` Directory Indexes and `USkeletalMesh` geometry (`FPositionVertexBuffer` + index buffers) alongside XXMI `.buf` submeshes, DDS/PNG textures, shader hashes, and live `.ini` variant constants.
- **1-Click Auto-Fix Mod Engine** — Automatically repairs malformed `.ini` headers, applies shader hash migrations from `cloud-db.json`, and fixes broken deployment links.
- **Floating In-Game Overlay HUD & Discord Rich Presence** — Toggle mods, switch variants, and pulse `F10` live reloads via hotkey (`Alt+Shift+M`), plus optional local-only Discord Rich Presence.
- **Live GameBanana Browser (Game ID 24145)** — Browse, filter (with configurable NSFW blur/hide), inspect previews, and 1-click download & auto-install mods directly from [GameBanana Silver Palace](https://gamebanana.com/games/24145).
- **Day-1 UE5 `Engine.ini` Optimizer & Bisect Troubleshooter** — Apply safe visual/performance presets with automatic `Engine.ini.silverium.bak` backup & restore, detect shader-hash clashes, and isolate broken mods with binary search.

---

## Security & Code Transparency

Silverium is designed to be safe, predictable, and verifiable:

1. **Official Win64 Binary Whitelist** — Official Silver Palace binaries (`SilverPalaceClient-Win64-Shipping.exe`, `SilverPalaceClient-Win64-ShippingBase.dll`, `play_pc_sdk.dll`, `tbb*.dll`, etc.) are hard-coded as protected and can never be overwritten or deleted.
2. **Non-Destructive Staging & Backups** — XXMI mods live in `%APPDATA%\Silverium` and link via standard Windows directory junctions. UE5 `Engine.ini` and non-protected Win64 files are automatically backed up before modification.
3. **Strict 2-Domain Network Boundary** — Silverium only connects to `gamebanana.com` (mod catalog & downloads) and `github.com` / `raw.githubusercontent.com` (Cloud DB & release checks). Discord Rich Presence uses the local Windows named pipe (`\\.\pipe\discord-ipc-*`) only. Zero analytics or telemetry.
4. **Zero Sig-Bypass / Memory-Patching Binaries** — Runs with `contextIsolation: true` and `nodeIntegration: false`. Silverium never ships, writes, or injects any pak signature-bypass or memory-patching DLL/ASI (integrating optionally with external user-chosen tools such as Aurora or XXMI), and **Safe Mode** removes all Silverium deployments from disk immediately.

You can also inspect these exact implementation excerpts directly inside Silverium via **Settings -> Security & Code Transparency**.

---

## Installation

1. Download **`Silverium Setup 1.6.0.exe`** from [GitHub Releases](https://github.com/Three2001/Silverium---open-source/releases/latest).
2. Run the installer *(if Windows SmartScreen appears on an unsigned build, click **More info -> Run anyway**)*.
3. Launch **Silverium** — your Silver Palace paths are auto-detected (or use **1-Click Locate Game Folder** in Settings).

### Building from Source

```powershell
npm install
npm run typecheck
npm run build
npm run dist:win
```

---

## Community & Support

Silverium is **100% free forever**. If you'd like to support ongoing development by **3**:

- **Discord Community:** https://discord.gg/52KjpjsNu9
- **GameBanana (Silver Palace):** https://gamebanana.com/games/24145
- **Patreon:** https://www.patreon.com/3vr
- **Ko-fi:** https://ko-fi.com/B1L02CEG2K
- **GitHub:** https://github.com/Three2001/Silverium---open-source
