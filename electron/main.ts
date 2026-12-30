import { app, BrowserWindow, dialog, ipcMain, nativeImage, protocol, shell } from 'electron';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type {
  AppUpdateProgress,
  DownloadProgressEvent,
  GameLiveStatus,
  GraphicsEnhancerConfig,
  GraphicsInstallProgress,
  LaunchTarget,
  LibrarySnapshot,
  LiveSwapEvent,
  ModdingMode,
  ModItem,
  SilveriumConfig,
} from '../src/shared/types';
import { checkForAppUpdate, installAppUpdate } from './services/appUpdater';
import {
  detectSilverPalacePaths,
  ensureDirSync,
  fromMediaUrl,
  getSilveriumRoot,
  loadConfig,
  locateGameRoot,
  saveConfig,
  toMediaUrl,
} from './services/storage';
import {
  applyPreset,
  assignModCharacter,
  autoSortUnassigned,
  checkModUpdates,
  createRollbackBackup,
  deleteMod,
  deletePreset,
  disableAllMods,
  ensureActiveModsStaged,
  generateCharacterFolders,
  getInstalledModOverview,
  getLibrary,
  installModArchive,
  migrateLegacyPakDeployments,
  randomizeMods,
  restoreRollbackBackup,
  saveModIniBinding,
  savePreset,
  scanDisk,
  setLibraryChangeListener,
  setLiveSwapListener,
  setModConstantValue,
  setModdingMode,
  setModThumbnail,
  startLibraryWatcher,
  stopLibraryWatcher,
  sweepOrphanedPakFolders,
  syncCloudDb,
  syncModGbControls,
  toggleMod,
  triggerLiveRefresh,
  updateAllModsFromGb,
  updateModFromGb,
  updateModMeta,
} from './services/modManager';
import {
  deployBundledPakRuntime,
  fullRepairSilverium,
  getCachedGameStatus,
  getPakLoaderStatus,
  killZombieProcesses,
  launchGame,
  pulseGameKey,
  queryGameStatus,
  startGameStatusPolling,
  stopGameStatusPolling,
  triggerF10Reload,
  withdrawBundledPakRuntime,
} from './services/liveReload';
import {
  listLiveCharacterPieces,
  resetLiveCharacterPieces,
  runLiveSwapProbe,
  setLiveCharacterPiece,
} from './services/studioPipe';
import { syncPatternsToDisk } from './services/runtimePatterns';
import {
  gbDownloadAndInstall,
  gbGetCategories,
  gbGetFeed,
  gbGetModDetail,
} from './services/gamebanana';
import {
  applyUe5Tweaks,
  getUe5Tweaks,
  restoreUe5ConfigBackup,
} from './services/ue5Optimizer';
import {
  applyGraphicsSettings,
  downloadDlss5ModelToVault,
  getGraphicsStatus,
  importDlss5ModelFile,
  importReshadePresetFile,
  installOrUpdateGraphics,
  repairReshadeInstallation,
  syncGraphicsStackForMode,
} from './services/graphicsEnhancer';
import { autoFixMod } from './services/modFixer';
import { inspectModAssets } from './services/modInspector';
import { refreshDiscordRpc, startDiscordRpc, stopDiscordRpc } from './services/discordRpc';
import {
  closeOverlayWindow,
  registerOverlayShortcuts,
  sendToOverlay,
  syncCustomModToggleShortcuts,
  toggleOverlayWindow,
} from './services/overlayWindow';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'silverium-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      bypassCSP: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let servicesStopped = false;

function shutdownAllBackgroundServices(): void {
  if (servicesStopped) return;
  servicesStopped = true;
  try {
    stopLibraryWatcher();
  } catch {
    // ignore
  }
  try {
    stopGameStatusPolling();
  } catch {
    // ignore
  }
  try {
    stopDiscordRpc();
  } catch {
    // ignore
  }
  try {
    closeOverlayWindow();
  } catch {
    // ignore
  }
}

function sendToRenderer<T>(channel: string, payload: T): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
  sendToOverlay(channel, payload);
}

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.svg':
      return 'image/svg+xml';
    default:
      return 'application/octet-stream';
  }
}

function registerMediaProtocol(): void {
  protocol.handle('silverium-media', async (request) => {
    const localPath = fromMediaUrl(request.url);
    if (!localPath) {
      return new Response('Not Found', { status: 404 });
    }
    try {
      const data = await fs.promises.readFile(localPath);
      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': getMimeType(localPath),
          'Cache-Control': 'no-cache',
        },
      });
    } catch (error: unknown) {
      const code = (error as { code?: string })?.code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return new Response('Not Found', { status: 404 });
      }
      return new Response('Forbidden', { status: 403 });
    }
  });
}

async function resyncAllStagedAssetsForPathChange(cfg: SilveriumConfig): Promise<void> {
  await syncPatternsToDisk(cfg);
  await ensureActiveModsStaged(cfg);
  if ((cfg.moddingMode || 'hybrid') === 'hybrid' && !getCachedGameStatus().running) {
    await deployBundledPakRuntime(cfg);
  }
  await syncGraphicsStackForMode(cfg.moddingMode || 'hybrid', cfg);
}

function registerIpcHandlers(): void {
  // Window chrome controls
  ipcMain.handle('window:minimize', () => {
    mainWindow?.minimize();
  });
  ipcMain.handle('window:maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
  });
  ipcMain.handle('window:close', () => {
    mainWindow?.close();
  });

  // Config & path management
  ipcMain.handle('config:get', () => loadConfig());
  ipcMain.handle('config:save', async (_e, partial: Partial<SilveriumConfig>) => {
    const updated = saveConfig(partial);
    if (partial.overlayEnabled !== undefined || partial.overlayHotkey !== undefined) {
      registerOverlayShortcuts(() => {
        sendToRenderer('game:status', getCachedGameStatus());
      });
    }
    if (partial.discordRpcEnabled !== undefined || partial.discordClientId !== undefined) {
      refreshDiscordRpc();
    }
    if (
      partial.ue5PakModsPath !== undefined ||
      partial.win64PluginsPath !== undefined ||
      partial.shippingExePath !== undefined ||
      partial.gameClientExePath !== undefined
    ) {
      await resyncAllStagedAssetsForPathChange(updated);
    }
    sendToRenderer('game:status', getCachedGameStatus());
    return updated;
  });

  ipcMain.handle('config:detectPaths', async () => {
    const current = loadConfig();
    const {
      launcherPath: _lp,
      gameClientExePath: _gc,
      shippingExePath: _se,
      xxmiLauncherExePath: _xl,
      xxmiModsPath: _xm,
      ue5PakModsPath: _up,
      win64PluginsPath: _wp,
      ue5ConfigDir: _uc,
      ...preservedSettings
    } = current;
    const detected = detectSilverPalacePaths(preservedSettings);
    const saved = saveConfig(detected);
    await resyncAllStagedAssetsForPathChange(saved);
    sendToRenderer('game:status', getCachedGameStatus());
    return saved;
  });

  ipcMain.handle('dialog:selectFolder', async (_e, title?: string) => {
    const result = await dialog.showOpenDialog(mainWindow || undefined!, {
      title: title || 'Select Folder',
      properties: ['openDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle(
    'dialog:selectExecutable',
    async (_e, title?: string, defaultPath?: string) => {
      const result = await dialog.showOpenDialog(mainWindow || undefined!, {
        title: title || 'Select Executable',
        defaultPath: defaultPath && fs.existsSync(defaultPath) ? defaultPath : undefined,
        properties: ['openFile'],
        filters:
          process.platform === 'win32'
            ? [
                { name: 'Windows Executables', extensions: ['exe', 'bat', 'cmd', 'lnk'] },
                { name: 'All Files', extensions: ['*'] },
              ]
            : [
                { name: 'All Files', extensions: ['*'] },
                { name: 'Executables & Scripts', extensions: ['exe', 'sh', 'AppImage'] },
              ],
      });
      if (result.canceled || result.filePaths.length === 0) return null;
      return result.filePaths[0];
    }
  );

  ipcMain.handle('config:locateGameRoot', async (_e, folderPath?: string) => {
    let target = folderPath;
    if (!target) {
      const result = await dialog.showOpenDialog(mainWindow || undefined!, {
        title:
          process.platform === 'win32'
            ? 'Locate Silver Palace Game Folder (e.g. D:\\Silver Palace)'
            : 'Locate Silver Palace Game Folder (e.g. ~/Games/Silver Palace or prefix drive_c)',
        properties: ['openDirectory'],
      });
      if (result.canceled || result.filePaths.length === 0) return null;
      target = result.filePaths[0];
    }
    const updated = locateGameRoot(target);
    await resyncAllStagedAssetsForPathChange(updated);
    sendToRenderer('game:status', getCachedGameStatus());
    return updated;
  });

  ipcMain.handle('dialog:selectArchive', async () => {
    const result = await dialog.showOpenDialog(mainWindow || undefined!, {
      title: 'Select Silver Palace Mod Archive(s)',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Mod Archives & Packages',
          extensions: ['zip', '7z', 'rar', 'pak', 'asi', 'dll', 'ini'],
        },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (result.canceled) return [];
    return result.filePaths;
  });

  ipcMain.handle('shell:openPath', async (_e, targetPath: string) => {
    if (!targetPath) return;
    if (!fs.existsSync(targetPath)) {
      const parent = path.dirname(targetPath);
      if (fs.existsSync(parent)) {
        await shell.openPath(parent);
      }
      return;
    }
    const stat = fs.statSync(targetPath);
    if (stat.isFile()) {
      shell.showItemInFolder(targetPath);
    } else {
      await shell.openPath(targetPath);
    }
  });

  ipcMain.handle('shell:openExternal', async (_e, url: string) => {
    if (url && /^https?:\/\//i.test(url)) {
      await shell.openExternal(url);
    }
  });

  // Mod library management
  ipcMain.handle('mods:getLibrary', () => getLibrary());
  ipcMain.handle('mods:scanDisk', () => scanDisk());
  ipcMain.handle('mods:generateCharacterFolders', () => generateCharacterFolders());
  ipcMain.handle('mods:installArchive', (_e, filePath: string, characterId?: string) =>
    installModArchive(filePath, characterId)
  );
  ipcMain.handle('mods:toggle', (_e, modId: string, enabled: boolean) =>
    toggleMod(modId, enabled)
  );
  ipcMain.handle('mods:disableAll', () => disableAllMods());
  ipcMain.handle('mods:randomize', () => randomizeMods());
  ipcMain.handle('mods:assignCharacter', (_e, modId: string, characterId: string) =>
    assignModCharacter(modId, characterId)
  );
  ipcMain.handle(
    'mods:updateMeta',
    (
      _e,
      modId: string,
      patch: Partial<
        Pick<
          ModItem,
          | 'name'
          | 'favorite'
          | 'locked'
          | 'allowStack'
          | 'tags'
          | 'author'
          | 'version'
          | 'notes'
          | 'characterId'
          | 'category'
          | 'pakToggles'
          | 'selectedAsiVariant'
        >
      >
    ) => updateModMeta(modId, patch)
  );
  ipcMain.handle('mods:setThumbnail', (_e, modId: string, imageDataUrlOrPath: string) =>
    setModThumbnail(modId, imageDataUrlOrPath)
  );
  ipcMain.handle('mods:delete', (_e, modId: string) => deleteMod(modId));
  ipcMain.handle('mods:createBackup', (_e, modId: string) => createRollbackBackup(modId));
  ipcMain.handle('mods:restoreBackup', (_e, modId: string) => restoreRollbackBackup(modId));
  ipcMain.handle('mods:autoSort', () => autoSortUnassigned());

  // INI keybind & constant editor
  ipcMain.handle(
    'mods:saveIniBinding',
    (
      _e,
      params: {
        modId: string;
        fileRelPath: string;
        section: string;
        key: string;
        activeValue?: string;
      }
    ) => saveModIniBinding(params)
  );
  ipcMain.handle(
    'mods:setConstantValue',
    (
      _e,
      params: {
        modId: string;
        fileRelPath: string;
        varName: string;
        value: string;
      }
    ) => setModConstantValue(params)
  );

  // Auto-Fixer, 3D Asset Inspector & Overlay
  ipcMain.handle('mods:autoFix', (_e, modId?: string) => autoFixMod(modId));
  ipcMain.handle('mods:inspectAssets', (_e, modId: string) => inspectModAssets(modId));
  ipcMain.handle('overlay:toggle', (_e, forceOpen?: boolean) => {
    const res = toggleOverlayWindow(forceOpen);
    sendToRenderer('game:status', getCachedGameStatus());
    return res;
  });
  ipcMain.handle('mods:triggerToggleKey', (_e, params: { modId?: string; key: string }) =>
    pulseGameKey(params?.key || '')
  );
  ipcMain.handle('mods:syncGbControls', (_e, modId: string) => syncModGbControls(modId));
  ipcMain.handle('mods:getOverview', (_e, modId: string) => getInstalledModOverview(modId));
  ipcMain.handle('mods:checkUpdates', (_e, options?: { force?: boolean }) =>
    checkModUpdates(options)
  );
  ipcMain.handle('mods:updateFromGb', (_e, params: { modId: string; fileId?: number }) =>
    updateModFromGb(params, (event: DownloadProgressEvent) => {
      sendToRenderer('gb:downloadProgress', event);
    })
  );
  ipcMain.handle('mods:updateAllFromGb', () =>
    updateAllModsFromGb((event: DownloadProgressEvent) => {
      sendToRenderer('gb:downloadProgress', event);
    })
  );

  // Loadout presets
  ipcMain.handle('presets:save', (_e, name: string, description?: string) =>
    savePreset(name, description)
  );
  ipcMain.handle('presets:apply', (_e, presetId: string) => applyPreset(presetId));
  ipcMain.handle('presets:delete', (_e, presetId: string) => deletePreset(presetId));

  // Modding modes & Native Pak Runtime
  ipcMain.handle('mods:setMode', async (_e, mode: ModdingMode) => {
    const res = await setModdingMode(mode);
    sendToRenderer('game:status', getCachedGameStatus());
    return res;
  });
  ipcMain.handle('mods:getPakLoaderStatus', () => getPakLoaderStatus());
  ipcMain.handle('mods:deployPakRuntime', async () => {
    const res = await deployBundledPakRuntime(undefined, {
      forceCloseGame: true,
      fullRepair: true,
    });
    await ensureActiveModsStaged();
    sendToRenderer('mods:updated', getLibrary());
    sendToRenderer('game:status', await queryGameStatus(true));
    return res;
  });
  ipcMain.handle('mods:fullRepair', async () => {
    const report = await fullRepairSilverium();
    await ensureActiveModsStaged();
    const cfgAfter = loadConfig();
    const rsReport = await repairReshadeInstallation({
      cfg: cfgAfter,
      skipProcessClose: true,
    }).catch(() => null);
    if (rsReport) {
      for (const s of rsReport.steps) {
        if (!report.steps.includes(s)) report.steps.push(s);
      }
      for (const w of rsReport.warnings) {
        if (!report.warnings.includes(w)) report.warnings.push(w);
      }
      if (!rsReport.ok && rsReport.error && !report.warnings.includes(rsReport.error)) {
        report.warnings.push(rsReport.error);
      }
    }
    const lib = getLibrary();
    report.restagedModsCount = lib.mods.filter((m) => m.enabled && !m.suspendedByMode).length;
    if (report.restagedModsCount > 0) {
      report.steps.push(`Re-staged ${report.restagedModsCount} active mod(s).`);
    }
    sendToRenderer('mods:updated', lib);
    sendToRenderer('game:status', await queryGameStatus(true));
    return report;
  });

  // Live game bridge
  ipcMain.handle('game:getStatus', () => queryGameStatus());
  ipcMain.handle('game:killZombies', async () => {
    const res = await killZombieProcesses();
    sendToRenderer('game:status', getCachedGameStatus());
    return res;
  });
  ipcMain.handle('game:triggerF10Reload', (_e, mode?: 'postmessage' | 'sendinput') =>
    triggerF10Reload(mode, (status: GameLiveStatus) => {
      sendToRenderer('game:status', status);
    })
  );
  ipcMain.handle('game:triggerLiveRefresh', async (_e, options?: { forceF10?: boolean }) => {
    const res = await triggerLiveRefresh(options);
    sendToRenderer('game:status', getCachedGameStatus());
    return res;
  });
  ipcMain.handle('game:launch', async (_e, target?: LaunchTarget) => {
    await ensureActiveModsStaged();
    const res = await launchGame(target);
    sendToRenderer('game:status', getCachedGameStatus());
    return res;
  });
  ipcMain.handle('game:liveSwapProbe', () => runLiveSwapProbe());
  ipcMain.handle('studio:listPieces', () => listLiveCharacterPieces());
  ipcMain.handle(
    'studio:setPiece',
    (_e, params: { compId: string; slotIndex: number; visible: boolean }) =>
      setLiveCharacterPiece(params)
  );
  ipcMain.handle('studio:resetPieces', () => resetLiveCharacterPieces());

  // GameBanana integration
  ipcMain.handle('gb:getCategories', () => gbGetCategories());
  ipcMain.handle(
    'gb:getFeed',
    (
      _e,
      params: {
        page?: number;
        perPage?: number;
        sort?: string;
        categoryId?: number;
        search?: string;
      }
    ) => gbGetFeed(params || {})
  );
  ipcMain.handle('gb:getModDetail', (_e, modId: number) => gbGetModDetail(modId));
  ipcMain.handle(
    'gb:downloadAndInstall',
    (
      _e,
      params: {
        modId: number;
        fileId: number;
        downloadUrl: string;
        fileName: string;
        modName: string;
        authorName?: string;
        thumbnailUrl?: string;
        characterId?: string;
        descriptionHtml?: string;
        version?: string;
        isMultiFileVariant?: boolean;
        categoryName?: string;
        subCategoryName?: string;
        fileDateAdded?: number;
        profileUrl?: string;
        images?: string[];
      }
    ) =>
      gbDownloadAndInstall(params, (event: DownloadProgressEvent) => {
        sendToRenderer('gb:downloadProgress', event);
      })
  );

  // Cloud DB, App Updater & UE5 Engine tweaks
  ipcMain.handle('cloud:syncDb', async () => {
    const res = await syncCloudDb();
    sendToRenderer('game:status', getCachedGameStatus());
    return res;
  });
  ipcMain.handle('updater:check', () => checkForAppUpdate());
  ipcMain.handle('updater:install', () =>
    installAppUpdate((evt: AppUpdateProgress) => {
      sendToRenderer('updater:progress', evt);
    })
  );
  ipcMain.handle('ue5:getTweaks', () => getUe5Tweaks());
  ipcMain.handle('ue5:applyTweaks', (_e, tweakIds: string[]) => applyUe5Tweaks(tweakIds));
  ipcMain.handle('ue5:restoreBackup', () => restoreUe5ConfigBackup());

  // Client-Side Graphics Enhancer (OptiScaler + DLSS 5 Pre-SR + Official Signed ReShade)
  ipcMain.handle('graphics:getStatus', () => getGraphicsStatus());
  ipcMain.handle(
    'graphics:install',
    async (_e, target: 'optiscaler' | 'dlss5' | 'dlss5-nvfp4' | 'reshade' | 'both') => {
      const res = await installOrUpdateGraphics(target, (evt: GraphicsInstallProgress) => {
        sendToRenderer('graphics:progress', evt);
      });
      sendToRenderer('game:status', getCachedGameStatus());
      return res;
    }
  );
  ipcMain.handle(
    'graphics:downloadDlss5Model',
    async (_e, variant: 'rtx50-signed' | 'rtx20-50-compat') => {
      const res = await downloadDlss5ModelToVault(variant, (evt: GraphicsInstallProgress) => {
        sendToRenderer('graphics:progress', evt);
      });
      sendToRenderer('game:status', getCachedGameStatus());
      return res;
    }
  );
  ipcMain.handle('graphics:repairReshade', async () => {
    const res = await repairReshadeInstallation({
      onProgress: (evt: GraphicsInstallProgress) => {
        sendToRenderer('graphics:progress', evt);
      },
    });
    sendToRenderer('game:status', getCachedGameStatus());
    return res;
  });
  ipcMain.handle(
    'graphics:apply',
    async (_e, patch: Partial<GraphicsEnhancerConfig>) => {
      const res = await applyGraphicsSettings(patch, (evt: GraphicsInstallProgress) => {
        sendToRenderer('graphics:progress', evt);
      });
      sendToRenderer('game:status', getCachedGameStatus());
      return res;
    }
  );
  ipcMain.handle('graphics:importPreset', async () => {
    const result = await dialog.showOpenDialog(mainWindow || undefined!, {
      title: 'Import ReShade Preset (.ini)',
      properties: ['openFile'],
      filters: [{ name: 'ReShade Preset', extensions: ['ini'] }],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false, status: getGraphicsStatus() };
    }
    const res = await importReshadePresetFile(result.filePaths[0], true);
    sendToRenderer('game:status', getCachedGameStatus());
    return res;
  });
  ipcMain.handle('ui:importCustomArt', async (_e, slotId: string) => {
    const result = await dialog.showOpenDialog(mainWindow || undefined!, {
      title: 'Select Custom Fanart or Wallpaper',
      properties: ['openFile'],
      filters: [
        { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false };
    }
    try {
      const src = result.filePaths[0];
      const ext = path.extname(src).toLowerCase() || '.png';
      const safeSlot = String(slotId || 'custom')
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 40);
      const customDir = path.join(getSilveriumRoot(), 'CustomArt');
      ensureDirSync(customDir);
      const dest = path.join(customDir, `${safeSlot}-${Date.now()}${ext}`);
      fs.copyFileSync(src, dest);
      return { ok: true, mediaUrl: toMediaUrl(dest) };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });
  ipcMain.handle('graphics:importDlss5Model', async () => {
    const result = await dialog.showOpenDialog(mainWindow || undefined!, {
      title: 'Select NVIDIA DLSS 5 Model (nvngx_dlssnr.dll)',
      properties: ['openFile'],
      filters: [{ name: 'NVIDIA NGX Model DLL', extensions: ['dll'] }],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false, status: getGraphicsStatus() };
    }
    const res = await importDlss5ModelFile(result.filePaths[0]);
    sendToRenderer('game:status', getCachedGameStatus());
    return res;
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runScreenshotCaptureMode(
  win: BrowserWindow,
  screenshotDir: string
): Promise<void> {
  try {
    ensureDirSync(screenshotDir);
    await sleep(2500);
    await win.webContents.executeJavaScript(
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`
    );

    const targets: Array<[string, string]> = [
      ['library', 'library.png'],
      ['viewer', 'viewer.png'],
      ['transparency', 'transparency.png'],
      ['overlay', 'overlay.png'],
      ['settings', 'settings.png'],
    ];

    for (const [view, fileName] of targets) {
      await win.webContents.executeJavaScript(
        `window.__silveriumSetView && window.__silveriumSetView('${view}')`
      );
      await sleep(view === 'discover' ? 3200 : 1200);
      await win.webContents.executeJavaScript(
        `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`
      );
      await sleep(120);
      const image = await win.webContents.capturePage();
      fs.writeFileSync(path.join(screenshotDir, fileName), image.toPNG());
    }
    app.exit(0);
  } catch (err) {
    console.error('[silverium] Screenshot capture failed:', err);
    app.exit(1);
  }
}

function resolveWindowIcon(): string | undefined {
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(process.resourcesPath, 'icon.ico'),
          path.join(__dirname, '..', 'build', 'icon.ico'),
          path.join(__dirname, '..', 'public', 'icon.png'),
          path.join(__dirname, '..', 'dist', 'icon.png'),
          path.join(__dirname, '..', 'build', 'icon.png'),
        ]
      : [
          path.join(process.resourcesPath, 'icon.png'),
          path.join(__dirname, '..', 'build', 'icon.png'),
          path.join(__dirname, '..', 'public', 'icon.png'),
          path.join(__dirname, '..', 'dist', 'icon.png'),
        ];
  return candidates.find((p) => Boolean(p) && fs.existsSync(p));
}

function createMainWindow(): void {
  const screenshotDir = process.env.SILVERIUM_SCREENSHOT_DIR;
  const isScreenshotMode = Boolean(screenshotDir);
  const iconPath = resolveWindowIcon();
  const appIcon = iconPath ? nativeImage.createFromPath(iconPath) : undefined;

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 720,
    frame: false,
    show: isScreenshotMode,
    paintWhenInitiallyHidden: true,
    backgroundColor: '#0D0E12',
    title: 'Silverium',
    icon: appIcon && !appIcon.isEmpty() ? appIcon : iconPath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  let showTimer: NodeJS.Timeout | null = null;
  if (!isScreenshotMode) {
    let shown = false;
    const showSafe = () => {
      if (showTimer) {
        clearTimeout(showTimer);
        showTimer = null;
      }
      if (shown || !mainWindow || mainWindow.isDestroyed()) return;
      shown = true;
      mainWindow.show();
      mainWindow.focus();
    };
    mainWindow.once('ready-to-show', showSafe);
    showTimer = setTimeout(showSafe, 1200);
  }

  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    if (details.reason !== 'clean-exit' && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.reload();
    }
  });

  if (appIcon && !appIcon.isEmpty()) {
    mainWindow.setIcon(appIcon);
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    const indexPath = path.join(__dirname, '..', 'dist', 'index.html');
    void mainWindow.loadFile(indexPath);
  }

  if (isScreenshotMode && screenshotDir) {
    mainWindow.webContents.once('did-finish-load', () => {
      if (mainWindow) {
        void runScreenshotCaptureMode(mainWindow, screenshotDir);
      }
    });
  }

  mainWindow.on('closed', () => {
    if (showTimer) {
      clearTimeout(showTimer);
      showTimer = null;
    }
    mainWindow = null;
    shutdownAllBackgroundServices();
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}

if (process.platform === 'win32') {
  app.setAppUserModelId('com.creator3.silverium');
}

try {
  if (!process.defaultApp && !(process.platform === 'linux' && process.env.APPIMAGE)) {
    app.setAsDefaultProtocolClient('silverium');
  }
} catch {
  // ignore protocol registration errors
}

const isVerifyScreenshotRun = Boolean(process.env.SILVERIUM_SCREENSHOT_DIR);
let shouldBootMainApp = true;
if (isVerifyScreenshotRun) {
  app.setPath('userData', path.join(os.tmpdir(), 'silverium-verify-profile'));
} else {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    shouldBootMainApp = false;
    app.quit();
  } else {
    app.on('second-instance', () => {
      if (!app.isReady()) return;
      if (!mainWindow || mainWindow.isDestroyed()) {
        servicesStopped = false;
        createMainWindow();
        return;
      }
      if (mainWindow.isMinimized()) mainWindow.restore();
      if (!mainWindow.isVisible()) mainWindow.show();
      mainWindow.moveTop();
      mainWindow.focus();
    });
  }
}

if (shouldBootMainApp) {
  app.whenReady().then(async () => {
    registerMediaProtocol();
    registerIpcHandlers();

    setLibraryChangeListener((snapshot: LibrarySnapshot) => {
      sendToRenderer('mods:updated', snapshot);
      sendToRenderer('game:status', getCachedGameStatus());
      refreshDiscordRpc();
    });
    setLiveSwapListener((evt: LiveSwapEvent) => {
      sendToRenderer('mods:liveSwap', evt);
    });

    createMainWindow();

    // Defer disk scans, watchers, polling, and Discord RPC until after first window paint
    let deferredStarted = false;
    const runDeferredStartupServices = () => {
      if (deferredStarted || !mainWindow || mainWindow.isDestroyed()) return;
      deferredStarted = true;

      const cfg = loadConfig();
      const initialLib = getLibrary();
      ensureDirSync(cfg.managedLibraryPath);
      generateCharacterFolders();
      void migrateLegacyPakDeployments();

      if (!process.env.SILVERIUM_SCREENSHOT_DIR) {
        startLibraryWatcher();
        let wasGameRunning = false;
        startGameStatusPolling((status: GameLiveStatus) => {
          if (wasGameRunning && !status.running) {
            void sweepOrphanedPakFolders();
            if ((loadConfig().moddingMode || 'hybrid') !== 'hybrid') {
              void withdrawBundledPakRuntime();
            }
          }
          wasGameRunning = status.running;
          sendToRenderer('game:status', status);
          refreshDiscordRpc();
        }, 4000);
        registerOverlayShortcuts(() => {
          sendToRenderer('game:status', getCachedGameStatus());
        });
        syncCustomModToggleShortcuts(initialLib.mods, (originalKey) => {
          void pulseGameKey(originalKey);
        });
        setTimeout(() => {
          void checkForAppUpdate();
        }, 4000);
        setTimeout(() => {
          if (!mainWindow || mainWindow.isDestroyed()) return;
          startDiscordRpc(
            () => {
              const lib = getLibrary();
              const st = getCachedGameStatus();
              return {
                activeModCount: lib.mods.filter((m) => m.enabled && !m.suspendedByMode).length,
                totalModCount: lib.mods.length,
                gameRunning: st.running,
              };
            },
            () => {
              sendToRenderer('game:status', getCachedGameStatus());
            }
          );
        }, 1500);
      }
    };

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.once('ready-to-show', () => {
        setImmediate(runDeferredStartupServices);
      });
    }
    const fallbackTimer = setTimeout(runDeferredStartupServices, 600);
    fallbackTimer.unref();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });
}

app.on('before-quit', () => {
  shutdownAllBackgroundServices();
});

app.on('will-quit', () => {
  const forceExit = setTimeout(() => {
    app.exit(0);
  }, 1500);
  forceExit.unref();
});

app.on('window-all-closed', () => {
  shutdownAllBackgroundServices();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});