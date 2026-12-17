import { contextBridge, ipcRenderer } from 'electron';
import type {
  DownloadProgressEvent,
  GameLiveStatus,
  LibrarySnapshot,
  SilveriumAPI,
} from '../src/shared/types';

const api: SilveriumAPI = {
  // Window chrome controls
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  maximizeWindow: () => ipcRenderer.invoke('window:maximize'),
  closeWindow: () => ipcRenderer.invoke('window:close'),

  // Config & path management
  getConfig: () => ipcRenderer.invoke('config:get'),
  saveConfig: (partial) => ipcRenderer.invoke('config:save', partial),
  detectPaths: () => ipcRenderer.invoke('config:detectPaths'),
  selectFolder: (title) => ipcRenderer.invoke('dialog:selectFolder', title),
  selectExecutable: (title, defaultPath) =>
    ipcRenderer.invoke('dialog:selectExecutable', title, defaultPath),
  locateGameRoot: (folderPath) => ipcRenderer.invoke('config:locateGameRoot', folderPath),
  selectArchive: () => ipcRenderer.invoke('dialog:selectArchive'),
  openPath: (targetPath) => ipcRenderer.invoke('shell:openPath', targetPath),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),

  // Mod library management
  getLibrary: () => ipcRenderer.invoke('mods:getLibrary'),
  scanDisk: () => ipcRenderer.invoke('mods:scanDisk'),
  generateCharacterFolders: () => ipcRenderer.invoke('mods:generateCharacterFolders'),
  installModArchive: (filePath, characterId) =>
    ipcRenderer.invoke('mods:installArchive', filePath, characterId),
  toggleMod: (modId, enabled) => ipcRenderer.invoke('mods:toggle', modId, enabled),
  disableAllMods: () => ipcRenderer.invoke('mods:disableAll'),
  randomizeMods: () => ipcRenderer.invoke('mods:randomize'),
  assignModCharacter: (modId, characterId) =>
    ipcRenderer.invoke('mods:assignCharacter', modId, characterId),
  updateModMeta: (modId, patch) => ipcRenderer.invoke('mods:updateMeta', modId, patch),
  setModThumbnail: (modId, imageDataUrlOrPath) =>
    ipcRenderer.invoke('mods:setThumbnail', modId, imageDataUrlOrPath),
  deleteMod: (modId) => ipcRenderer.invoke('mods:delete', modId),
  createRollbackBackup: (modId) => ipcRenderer.invoke('mods:createBackup', modId),
  restoreRollbackBackup: (modId) => ipcRenderer.invoke('mods:restoreBackup', modId),
  autoSortUnassigned: () => ipcRenderer.invoke('mods:autoSort'),

  // INI keybind & constant editor
  saveModIniBinding: (params) => ipcRenderer.invoke('mods:saveIniBinding', params),
  setModConstantValue: (params) => ipcRenderer.invoke('mods:setConstantValue', params),

  // Auto-Fixer, 3D Asset Inspector & Overlay
  autoFixMod: (modId) => ipcRenderer.invoke('mods:autoFix', modId),
  inspectModAssets: (modId) => ipcRenderer.invoke('mods:inspectAssets', modId),
  toggleOverlayWindow: (forceOpen) => ipcRenderer.invoke('overlay:toggle', forceOpen),

  // Loadout presets
  savePreset: (name, description) => ipcRenderer.invoke('presets:save', name, description),
  applyPreset: (presetId) => ipcRenderer.invoke('presets:apply', presetId),
  deletePreset: (presetId) => ipcRenderer.invoke('presets:delete', presetId),

  // Modding modes & Native Pak Runtime
  setModdingMode: (mode) => ipcRenderer.invoke('mods:setMode', mode),
  getPakLoaderStatus: () => ipcRenderer.invoke('mods:getPakLoaderStatus'),
  deployBundledPakRuntime: () => ipcRenderer.invoke('mods:deployPakRuntime'),

  // Live game bridge
  getGameStatus: () => ipcRenderer.invoke('game:getStatus'),
  killZombieProcesses: () => ipcRenderer.invoke('game:killZombies'),
  triggerF10Reload: (mode) => ipcRenderer.invoke('game:triggerF10Reload', mode),
  launchGame: (target) => ipcRenderer.invoke('game:launch', target),

  // GameBanana integration
  gbGetCategories: () => ipcRenderer.invoke('gb:getCategories'),
  gbGetFeed: (params) => ipcRenderer.invoke('gb:getFeed', params),
  gbGetModDetail: (modId) => ipcRenderer.invoke('gb:getModDetail', modId),
  gbDownloadAndInstall: (params) => ipcRenderer.invoke('gb:downloadAndInstall', params),

  // Cloud DB & UE5 Engine tweaks
  syncCloudDb: () => ipcRenderer.invoke('cloud:syncDb'),
  getUe5Tweaks: () => ipcRenderer.invoke('ue5:getTweaks'),
  applyUe5Tweaks: (tweakIds) => ipcRenderer.invoke('ue5:applyTweaks', tweakIds),
  restoreUe5ConfigBackup: () => ipcRenderer.invoke('ue5:restoreBackup'),

  // i18n / External language packs
  getExternalLocales: () => ipcRenderer.invoke('i18n:getExternalLocales'),
  openLocalesDir: () => ipcRenderer.invoke('i18n:openLocalesDir'),

  // Main -> Renderer push events
  onModsUpdated: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: LibrarySnapshot) => {
      cb(snapshot);
    };
    ipcRenderer.on('mods:updated', handler);
    return () => {
      ipcRenderer.removeListener('mods:updated', handler);
    };
  },
  onGameStatus: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, status: GameLiveStatus) => {
      cb(status);
    };
    ipcRenderer.on('game:status', handler);
    return () => {
      ipcRenderer.removeListener('game:status', handler);
    };
  },
  onDownloadProgress: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, event: DownloadProgressEvent) => {
      cb(event);
    };
    ipcRenderer.on('download:progress', handler);
    return () => {
      ipcRenderer.removeListener('download:progress', handler);
    };
  },
  onConfigUpdated: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, cfg: import('../src/shared/types').SilveriumConfig) => {
      cb(cfg);
    };
    ipcRenderer.on('config:updated', handler);
    return () => {
      ipcRenderer.removeListener('config:updated', handler);
    };
  },
};

contextBridge.exposeInMainWorld('silverium', api);