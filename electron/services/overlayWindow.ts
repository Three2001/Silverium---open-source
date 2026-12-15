import { BrowserWindow, globalShortcut, screen } from 'electron';
import * as path from 'node:path';
import { loadConfig, saveConfig } from './storage';

let overlayWin: BrowserWindow | null = null;
let onOverlayStateChange: ((open: boolean) => void) | null = null;
let registeredAccelerators: string[] = [];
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
    if (overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()) {
      overlayWin.setAlwaysOnTop(true, 'screen-saver', 1);
    }
  }, 1500);
}

function stopTopmostKeepAlive(): void {
  if (topmostKeepAlive) {
    clearInterval(topmostKeepAlive);
    topmostKeepAlive = null;
  }
}

function createOverlayWindow(): BrowserWindow {
  const cfg = loadConfig();
  const cursorPt = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursorPt) || screen.getPrimaryDisplay();
  const workArea = display.bounds;

  const width = 390;
  const height = 540;
  const defaultX = Math.max(workArea.x + 24, workArea.x + workArea.width - width - 36);
  const defaultY = workArea.y + 48;

  const x = typeof cfg.overlayBounds?.x === 'number' ? cfg.overlayBounds.x : defaultX;
  const y = typeof cfg.overlayBounds?.y === 'number' ? cfg.overlayBounds.y : defaultY;

  const win = new BrowserWindow({
    width,
    height,
    x,
    y,
    minWidth: 340,
    minHeight: 420,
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

function mapHotkeyToAccelerators(hotkey: string): string[] {
  const trimmed = (hotkey || '+').trim();
  if (!trimmed || trimmed === '+' || trimmed === '=' || trimmed.toLowerCase() === 'plus') {
    // Supports Numpad +, Shift+= (top-row +), F7, and Alt+Shift+M
    return ['numadd', 'Shift+=', 'F7', 'Alt+Shift+M'];
  }
  const normalized = trimmed
    .replace(/\bCtrl\b/gi, 'CommandOrControl')
    .replace(/\bNum\+\b/gi, 'numadd')
    .replace(/\bNumpadAdd\b/gi, 'numadd');
  return [normalized, 'Alt+Shift+M'];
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
  unregisterOverlayShortcuts();
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.destroy();
  }
  overlayWin = null;
}