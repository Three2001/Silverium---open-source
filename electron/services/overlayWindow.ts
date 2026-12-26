import { BrowserWindow, globalShortcut, screen } from 'electron';
import * as path from 'node:path';
import type { ModItem } from '../../src/shared/types';
import { loadConfig, saveConfig } from './storage';

let overlayWin: BrowserWindow | null = null;
let onOverlayStateChange: ((open: boolean) => void) | null = null;
let registeredAccelerators: string[] = [];
let customToggleAccelerators: string[] = [];
let topmostKeepAlive: NodeJS.Timeout | null = null;

export function isOverlayOpen(): boolean {
  return Boolean(overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible());
}

function notifyState(): void {
  if (onOverlayStateChange) {
    onOverlayStateChange(isOverlayOpen());
  }
}

function startTopmostKeepAlive(): void {
  if (topmostKeepAlive) clearInterval(topmostKeepAlive);
  topmostKeepAlive = setInterval(() => {
    if (
      overlayWin &&
      !overlayWin.isDestroyed() &&
      overlayWin.isVisible() &&
      !overlayWin.isFocused()
    ) {
      overlayWin.setAlwaysOnTop(true, 'screen-saver', 1);
    }
  }, 2500);
}

function stopTopmostKeepAlive(): void {
  if (topmostKeepAlive) {
    clearInterval(topmostKeepAlive);
    topmostKeepAlive = null;
  }
}

function createOverlayWindow(): BrowserWindow {
  const cfg = loadConfig();
  let display = screen.getPrimaryDisplay();
  try {
    const cursorPt = screen.getCursorScreenPoint();
    display = screen.getDisplayNearestPoint(cursorPt) || display;
  } catch {
    // Wayland may restrict global cursor queries when unfocused
  }
  const workArea = display.bounds;

  const width = 420;
  const height = 600;
  const defaultX = Math.max(workArea.x + 24, workArea.x + workArea.width - width - 36);
  const defaultY = workArea.y + 48;

  const x = typeof cfg.overlayBounds?.x === 'number' ? cfg.overlayBounds.x : defaultX;
  const y = typeof cfg.overlayBounds?.y === 'number' ? cfg.overlayBounds.y : defaultY;

  const win = new BrowserWindow({
    width,
    height,
    x,
    y,
    minWidth: 360,
    minHeight: 460,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    fullscreenable: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    show: false,
    title: 'Silverium HUD Overlay',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver', 1);
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void win.loadURL(`${devServerUrl}#overlay`);
  } else {
    const indexPath = path.join(__dirname, '..', 'dist', 'index.html');
    void win.loadFile(indexPath, { hash: 'overlay' });
  }

  let moveTimer: NodeJS.Timeout | null = null;
  win.on('moved', () => {
    if (moveTimer) clearTimeout(moveTimer);
    moveTimer = setTimeout(() => {
      if (win.isDestroyed()) return;
      const bounds = win.getBounds();
      saveConfig({ overlayBounds: { x: bounds.x, y: bounds.y } });
    }, 350);
  });

  win.on('show', () => {
    startTopmostKeepAlive();
    notifyState();
  });
  win.on('hide', () => {
    stopTopmostKeepAlive();
    notifyState();
  });
  win.on('closed', () => {
    stopTopmostKeepAlive();
    overlayWin = null;
    notifyState();
  });

  overlayWin = win;
  return win;
}

export function toggleOverlayWindow(forceOpen?: boolean): { open: boolean } {
  const cfg = loadConfig();
  if (cfg.overlayEnabled === false && forceOpen !== true) {
    if (overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()) {
      overlayWin.hide();
    }
    return { open: false };
  }

  if (!overlayWin || overlayWin.isDestroyed()) {
    if (forceOpen === false) return { open: false };
    const win = createOverlayWindow();
    win.once('ready-to-show', () => {
      if (!win.isDestroyed()) {
        win.setAlwaysOnTop(true, 'screen-saver', 1);
        win.show();
        win.moveTop();
        win.focus();
      }
    });
    return { open: true };
  }

  const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : !overlayWin.isVisible();
  if (shouldOpen) {
    overlayWin.setAlwaysOnTop(true, 'screen-saver', 1);
    overlayWin.show();
    overlayWin.moveTop();
    overlayWin.focus();
  } else {
    overlayWin.hide();
  }
  notifyState();
  return { open: shouldOpen };
}

export function sendToOverlay<T>(channel: string, payload: T): void {
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.webContents.send(channel, payload);
  }
}

export function unregisterOverlayShortcuts(): void {
  for (const acc of registeredAccelerators) {
    try {
      globalShortcut.unregister(acc);
    } catch {
      // ignore
    }
  }
  registeredAccelerators = [];
}

export function mapHotkeyToAccelerators(hotkey: string): string[] {
  const trimmed = (hotkey || '+').trim();
  if (!trimmed || trimmed === '+' || trimmed === '=' || trimmed.toLowerCase() === 'plus') {
    // Do NOT register F7 globally — Silver Palace mod menus (Gratia, Munin, Bentham, HUD Control) use F7.
    return ['numadd', 'Shift+=', 'Alt+Shift+M'];
  }
  const normalized = trimmed
    .replace(/\bCtrl\b/gi, 'CommandOrControl')
    .replace(/\bNum\+\b/gi, 'numadd')
    .replace(/\bNumpadAdd\b/gi, 'numadd');
  return [normalized, 'Alt+Shift+M'];
}

function normalizeCustomAccelerator(raw: string): string {
  return raw
    .trim()
    .replace(/\bCtrl\b/gi, 'CommandOrControl')
    .replace(/\bNum\+\b/gi, 'numadd')
    .replace(/\bNumpadAdd\b/gi, 'numadd');
}

export function unregisterCustomModToggleShortcuts(): void {
  for (const acc of customToggleAccelerators) {
    try {
      globalShortcut.unregister(acc);
    } catch {
      // ignore
    }
  }
  customToggleAccelerators = [];
}

export function syncCustomModToggleShortcuts(
  mods: ModItem[],
  onTriggerKey: (originalKey: string, modName: string, label: string) => void
): void {
  unregisterCustomModToggleShortcuts();
  if (process.env.SILVERIUM_SCREENSHOT_DIR) return;

  const reserved = new Set(registeredAccelerators.map((a) => a.toLowerCase()));
  const bound = new Set<string>();

  for (const mod of mods) {
    if (!mod.enabled || mod.suspendedByMode || !mod.pakToggles?.length) continue;
    for (const action of mod.pakToggles) {
      const custom = action.customKey?.trim();
      if (!custom) continue;
      const acc = normalizeCustomAccelerator(custom);
      const low = acc.toLowerCase();
      if (!acc || reserved.has(low) || bound.has(low)) continue;
      try {
        const ok = globalShortcut.register(acc, () => {
          onTriggerKey(action.originalKey, mod.name, action.label);
        });
        if (ok) {
          customToggleAccelerators.push(acc);
          bound.add(low);
        }
      } catch {
        // ignore unsupported accelerator format
      }
    }
  }
}

export function registerOverlayShortcuts(onStateChange?: (open: boolean) => void): void {
  if (onStateChange) {
    onOverlayStateChange = onStateChange;
  }
  unregisterOverlayShortcuts();

  if (process.env.SILVERIUM_SCREENSHOT_DIR) return;
  const cfg = loadConfig();
  if (cfg.overlayEnabled === false) return;

  const accelerators = mapHotkeyToAccelerators(cfg.overlayHotkey || '+');
  for (const acc of accelerators) {
    try {
      const ok = globalShortcut.register(acc, () => {
        toggleOverlayWindow();
      });
      if (ok) {
        registeredAccelerators.push(acc);
      }
    } catch {
      // ignore unsupported key names on specific layouts
    }
  }
}

export function closeOverlayWindow(): void {
  stopTopmostKeepAlive();
  unregisterCustomModToggleShortcuts();
  unregisterOverlayShortcuts();
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.destroy();
  }
  overlayWin = null;
}