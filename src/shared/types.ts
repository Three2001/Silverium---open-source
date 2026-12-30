export type NavTab = 'home' | 'library' | 'discover' | 'live' | 'archive' | 'settings';

export type UiThemeId =
  | 'silvernia-noir'
  | 'house-flora'
  | 'house-luna'
  | 'miss-emerald'
  | 'sovereign-amethyst'
  | 'ashen-cinders';

export type UiFrameStyle = 'victorian' | 'chamfered' | 'minimal';

export type UiSoundPackId = 'victorian-brass' | 'crystal-chime' | 'soft-tactile' | 'silent';

export type UiParticleStyle = 'motes' | 'petals' | 'snow' | 'none';

export interface UiCustomizationConfig {
  themeId: UiThemeId;
  frameStyle: UiFrameStyle;
  backdropId: string;
  customBackdropUrl?: string;
  backdropOpacity: number;
  backdropBlur: number;
  kenBurnsEnabled: boolean;
  ambientMotesEnabled: boolean;
  particleStyle?: UiParticleStyle;
  soundEnabled?: boolean;
  soundPack?: UiSoundPackId;
  soundVolume?: number;
  cardTiltEnabled?: boolean;
  customAccentHex?: string;
  sandboxUnlockAll?: boolean;
}

export interface CustomGalleryMeta {
  title?: string;
  artistName?: string;
  artistUrl?: string;
}

export interface DetectiveDailyState {
  dateKey: string;
  swaps: number;
  launches: number;
  visitedArchive: boolean;
  claimedQuestIds: string[];
}

export interface DetectiveProfileConfig {
  xp: number;
  lastCheckInDate?: string;
  checkInStreak: number;
  claimedCommissions: string[];
  equippedTitleId?: string;
  stats: {
    launches: number;
    installs: number;
    liveSwaps: number;
    modUpdates: number;
  };
  dailyState?: DetectiveDailyState;
  customGalleryArt: Record<string, string>;
  customGalleryMeta?: Record<string, CustomGalleryMeta>;
}

export type AppLanguage = 'en' | 'zh' | 'ja' | 'ko' | 'ru';

export type ModdingMode = 'safe' | 'hybrid' | 'xxmi-only';

export type LaunchTarget = 'auto' | 'launcher' | 'epic' | 'xxmi' | 'client';

export type LinuxRunnerType =
  | 'auto'
  | 'steam'
  | 'lutris'
  | 'heroic'
  | 'bottles'
  | 'umu'
  | 'wine'
  | 'custom';

export interface LinuxRunnerConfig {
  runnerType: LinuxRunnerType;
  winePrefix?: string;
  protonOrWineBinary?: string;
  steamAppId?: string;
  lutrisSlug?: string;
  bottlesName?: string;
  customLaunchCommand?: string;
  extraEnv?: string;
}

export interface LinuxDetectedRunner {
  id: string;
  type: Exclude<LinuxRunnerType, 'auto' | 'custom'>;
  label: string;
  binaryPath?: string;
  prefixPath?: string;
  steamAppId?: string;
  lutrisSlug?: string;
  bottlesName?: string;
}

export type ModFormat = 'xxmi' | 'ue5-pak' | 'win64-asi' | 'unknown';

export type ModCategoryTab = 'characters' | 'npcs' | 'weapons' | 'system';

export type ReactorAttribute =
  | 'Ignis'
  | 'Glacies'
  | 'Radiatio'
  | 'Alba'
  | 'Gravitas'
  | 'Fulmen'
  | 'Ferrugo'
  | 'Neutral';

export interface CharacterDef {
  id: string;
  name: string;
  title: string;
  attribute: ReactorAttribute;
  rarity: 5 | 4;
  role: string;
  faction: string;
  aliases: string[];
  category: ModCategoryTab;
  accentColor: string;
  avatarUrl?: string;
  isCustom?: boolean;
}

export interface ModIniKeybind {
  id: string;
  fileRelPath: string;
  section: string;
  key: string;
  back?: string;
  vars: Record<string, string>;
  activeValue?: string;
}

export interface ModToggleAction {
  id: string;
  label: string;
  originalKey: string;
  customKey?: string;
  kind: 'menu' | 'part' | 'variant';
  source?: 'auto' | 'custom';
}

export interface ModItem {
  id: string;
  name: string;
  folderName: string;
  sourcePath: string;
  deployedPath?: string;
  deployedFiles?: string[];
  characterId: string;
  category: ModCategoryTab;
  format: ModFormat;
  enabled: boolean;
  suspendedByMode?: boolean;
  favorite: boolean;
  locked: boolean;
  allowStack?: boolean;
  sizeBytes: number;
  tags: string[];
  author?: string;
  version?: string;
  gbModId?: number;
  gbFileId?: number;
  gbFileName?: string;
  gbFileDateAdded?: number;
  gbVersion?: string;
  gbProfileUrl?: string;
  gbInstalledAt?: string;
  updateAvailable?: ModUpdateInfo;
  thumbnailUrl?: string;
  shaderHashes: string[];
  iniKeybinds: ModIniKeybind[];
  pakToggles?: ModToggleAction[];
  asiVariants?: string[];
  selectedAsiVariant?: string;
  hasBackup: boolean;
  backupDate?: string;
  installedAt: string;
  updatedAt: string;
  notes?: string;
}

export interface ModClash {
  modIds: string[];
  reason: 'shader-hash' | 'same-character' | 'file-collision';
  detail: string;
}

export interface ModPreset {
  id: string;
  name: string;
  description?: string;
  enabledModIds: string[];
  createdAt: string;
}

export interface RuntimePatternTarget {
  id: 'fpak_sig' | 'iostore_sig' | 'fpak_mount' | 'fpak_unmount' | string;
  description?: string;
  action: 'patch' | 'hook_mount' | 'hook_unmount' | 'ret_true';
  offset?: number;
  patchHex?: string;
  patterns: string[];
}

export interface RuntimePatternConfig {
  schemaVersion: number;
  gameVersion: string;
  updatedAt: string;
  enableHeuristicFallback?: boolean;
  pakMountOrderBase?: number;
  targets: RuntimePatternTarget[];
}

export interface RuntimeTelemetryReport {
  runtimeVersion: string;
  pid: number;
  timestamp: string;
  exeSha256?: string;
  exeSize?: number;
  fpakPatched: boolean;
  iostorePatched: boolean;
  mountHooked: boolean;
  unmountHooked: boolean;
  mountedPaks: number;
  blockedUnmounts: number;
  matchedTargets: string[];
  unmatchedTargets: string[];
  studioTcpPort?: number;
  studioAuthToken?: string;
}

export type OptiScalerChannel = 'nightly' | 'stable';
export type OptiScalerVariant = 'standard' | 'dlss5-presr' | 'dlss5-nvfp4';
export type Dlss5PreSrPreset = 'quality' | 'balanced' | 'performance' | 'x8';
export type Dlss5Nvfp4Preset = 'auto' | '4' | '21' | '22' | '25' | '26';
export type Dlss5Style = 'default' | 'natural' | 'cinematic';
export type Dlss5RegionMask = 0 | 1 | 2;
export type UpscalerBackend = 'auto' | 'fsr31' | 'xess' | 'dlss';

export interface CommunityArtEntry {
  id: string;
  title: string;
  characterTag?: string;
  imageUrl: string;
  artistName: string;
  artistHandle?: string;
  sourcePlatform: 'Official' | 'X' | 'Pixiv' | 'Pinterest' | 'ArtStation' | 'Community';
  sourceUrl: string;
}

export interface LivePieceInfo {
  slotIndex: number;
  materialName: string;
  label: string;
  visible: boolean;
}

export interface LiveCharacterComponentPieces {
  compId: string;
  compName?: string;
  meshName: string;
  actorName: string;
  visible?: boolean;
  pieces: LivePieceInfo[];
}

export interface LiveCharacterPiecesResult {
  ok: boolean;
  runtimeVersion?: string;
  canToggleSections?: boolean;
  canToggleMeshes?: boolean;
  activeActorName?: string;
  detectionSource?: string;
  components: LiveCharacterComponentPieces[];
  error?: string;
}

export interface GraphicsPresetItem {
  id: string;
  name: string;
  description: string;
  fileName: string;
  builtIn: boolean;
  previewFilterCss?: string;
  accentHex?: string;
  tags?: string[];
  effects?: string[];
  perfCost?: 1 | 2 | 3;
  bestFor?: string;
}

export interface GraphicsEnhancerConfig {
  optiscalerEnabled: boolean;
  optiscalerChannel: OptiScalerChannel;
  optiscalerVariant?: OptiScalerVariant;
  dlss5Preset?: Dlss5PreSrPreset;
  dlss5Style?: Dlss5Style;
  dlss5Passes?: 1 | 2 | 3;
  dlss5RegionMask?: Dlss5RegionMask;
  dlss5Nvfp4Preset?: Dlss5Nvfp4Preset;
  dlss5WorkingScale?: number;
  dlss5Rtx40Mfg?: boolean;
  upscalerBackend: UpscalerBackend;
  sharpnessOverride: boolean;
  sharpnessValue: number;
  dxgiSpoofing: 'auto' | 'false';
  fpsOverlayEnabled: boolean;
  reshadeEnabled: boolean;
  reshadeAddonBuild?: boolean;
  reshadeDepthAntiFlicker?: boolean;
  reshadePerformanceMode?: boolean;
  activePresetFile: string;
  effectToggleKey: 'F6' | 'ScrollLock' | 'End';
}

export interface GraphicsEnhancerStatus {
  optiscalerDownloaded: boolean;
  optiscalerVersion?: string;
  optiscalerDeployed: boolean;
  dlss5Downloaded?: boolean;
  dlss5Version?: string;
  nvfp4Downloaded?: boolean;
  nvfp4Version?: string;
  nvfp4FolderReady?: boolean;
  dlss5ModelReady?: boolean;
  dlss5ModelVariant?: 'rtx50-signed' | 'rtx20-50-compat' | 'custom' | 'missing';
  dlss5ModelPath?: string;
  reshadeDownloaded: boolean;
  reshadeVersion?: string;
  reshadeBuildType?: 'addon' | 'standard';
  reshadeDeployed: boolean;
  shaderCount?: number;
  chainingMode: 'optiscaler-chain' | 'asi-direct' | 'none';
  presets: GraphicsPresetItem[];
  settings: GraphicsEnhancerConfig;
}

export interface FullRepairReport {
  ok: boolean;
  closedProcesses: number;
  switchedGamePath?: string;
  activeWin64Path?: string;
  runtimeVerified: boolean;
  defenderExcluded: boolean;
  wineOverridesApplied?: boolean;
  vcRedistPresent: boolean;
  smartAppControlBlocked: boolean;
  restagedModsCount: number;
  steps: string[];
  warnings: string[];
  status: PakLoaderStatus;
  error?: string;
}

export interface GraphicsInstallProgress {
  component: 'optiscaler' | 'reshade' | 'deploy';
  stage: string;
  percent: number;
}

export interface SilveriumConfig {
  language?: AppLanguage;
  launcherPath: string;
  xxmiLauncherExePath?: string;
  gameClientExePath: string;
  shippingExePath: string;
  xxmiModsPath: string;
  ue5PakModsPath: string;
  win64PluginsPath: string;
  ue5ConfigDir: string;
  managedLibraryPath: string;
  deployMethod: 'junction' | 'disabled-prefix';
  autoReloadOnToggle: boolean;
  reloadKeyMode: 'postmessage' | 'sendinput';
  nsfwMode: 'blur' | 'hide' | 'show';
  cloudDbUrl: string;
  customCharacters: CharacterDef[];
  appliedUe5Tweaks: string[];
  cloudSupporters?: Array<{ name: string; tier: string; since?: string }>;
  communityArt?: CommunityArtEntry[];
  cloudMilestones?: import('./gameEvents').SilverPalaceMilestone[];
  latestRemoteVersion?: string;
  latestReleaseUrl?: string;
  preferredLaunchTarget?: LaunchTarget;
  customLaunchArgs?: string;
  discordRpcEnabled?: boolean;
  discordClientId?: string;
  overlayEnabled?: boolean;
  overlayHotkey?: string;
  overlayOpacity?: number;
  overlayBounds?: { x: number; y: number };
  moddingMode?: ModdingMode;
  lastModdedMode?: 'hybrid' | 'xxmi-only';
  pakDeployFolder?: '~mods' | 'SilveriumMods';
  runtimePatterns?: RuntimePatternConfig;
  graphics?: GraphicsEnhancerConfig;
  linuxRunner?: LinuxRunnerConfig;
  epicAppName?: string;
  uiStyle?: UiCustomizationConfig;
  detectiveProfile?: DetectiveProfileConfig;
}

export type PakLoaderDiagnosticCode =
  | 'ok'
  | 'smart-app-control-blocked'
  | 'system32-winmm-fallback'
  | 'asi-blocked-after-winmm'
  | 'path-mismatch'
  | 'launcher-binding-mismatch'
  | 'missing-files'
  | 'stale-files';

export interface PakLoaderStatus {
  bundledRuntimeAvailable: boolean;
  asiLoaderPresent: boolean;
  asiLoaderFile?: string;
  sigBypassPluginPresent: boolean;
  sigBypassPluginFile?: string;
  pakModsEnabled: number;
  canLoadUnsignedPaks: boolean;
  advice: string;
  runtimeVersion?: string;
  fpakPatched?: boolean;
  iostorePatched?: boolean;
  unmountProtected?: boolean;
  mountedPakCount?: number;
  blockedUnmountCount?: number;
  patternMismatch?: boolean;
  diagnosticCode?: PakLoaderDiagnosticCode;
  loadedWinmmSource?: 'win64' | 'system32' | 'none' | 'unknown';
  smartAppControlBlocked?: boolean;
  gameRunningUnattached?: boolean;
  mismatchPath?: string;
}

export interface GameLiveStatus {
  running: boolean;
  pid?: number;
  zombiePids?: number[];
  processName: string;
  pathsDetected: {
    launcher: boolean;
    shippingExe: boolean;
    xxmiMods: boolean;
    ue5Paks: boolean;
    ue5Config: boolean;
    win64Plugins?: boolean;
    gameClientExe?: boolean;
    xxmiLauncherExe?: boolean;
    managedLibrary?: boolean;
  };
  lastReloadAt?: number;
  spmiReady?: boolean;
  overlayOpen?: boolean;
  rpcConnected?: boolean;
  rpcError?: string;
  moddingMode?: ModdingMode;
  pakLoader?: PakLoaderStatus;
  platform?: string;
  epicDetected?: boolean;
  epicAppName?: string;
  detectedRunners?: LinuxDetectedRunner[];
}

export interface GbCategory {
  id: number;
  name: string;
  itemCount: number;
  url?: string;
  parentId?: number;
  iconUrl?: string;
  children?: GbCategory[];
}

export interface GbModSummary {
  id: number;
  name: string;
  profileUrl: string;
  thumbnailUrl?: string;
  images: string[];
  authorName: string;
  authorAvatar?: string;
  categoryName: string;
  rootCategoryId?: number;
  subCategoryId?: number;
  subCategoryName?: string;
  likeCount: number;
  viewCount: number;
  postCount: number;
  dateAdded: number;
  dateModified: number;
  isNsfw: boolean;
  wasFeatured: boolean;
  hasFiles: boolean;
  version?: string;
}

export interface GbFileEntry {
  id: number;
  fileName: string;
  filesize: number;
  downloadUrl: string;
  downloadCount: number;
  md5?: string;
  avResult?: string;
  dateAdded: number;
  description?: string;
}

export interface GbModDetail extends GbModSummary {
  descriptionHtml: string;
  files: GbFileEntry[];
}

export interface ModUpdateInfo {
  latestVersion?: string;
  fileId: number;
  fileName: string;
  filesize: number;
  downloadUrl: string;
  description?: string;
  dateAdded: number;
  checkedAt: string;
}

export interface InstalledModOverview {
  modId: string;
  gbModId?: number;
  name: string;
  authorName?: string;
  authorAvatar?: string;
  profileUrl?: string;
  categoryName?: string;
  subCategoryName?: string;
  version?: string;
  likeCount?: number;
  viewCount?: number;
  postCount?: number;
  dateAdded?: number;
  dateModified?: number;
  images: string[];
  descriptionHtml?: string;
  readmeText?: string;
  files?: GbFileEntry[];
  updateAvailable?: ModUpdateInfo;
}

export interface DownloadProgressEvent {
  modId: number;
  fileId: number;
  modName: string;
  percent: number;
  status: 'downloading' | 'extracting' | 'installed' | 'error';
  error?: string;
}

export interface AppUpdateInfo {
  ok: boolean;
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  updateMode: 'hot-bundle' | 'silent-installer' | 'portable' | 'external';
  downloadUrl?: string;
  assetName?: string;
  assetSize?: number;
  releaseUrl: string;
  releaseNotes?: string;
  publishedAt?: string;
  isPackaged: boolean;
  error?: string;
}

export interface AppUpdateProgress {
  stage: 'checking' | 'downloading' | 'verifying' | 'applying' | 'restarting' | 'done' | 'error';
  percent: number;
  transferredBytes?: number;
  totalBytes?: number;
  message: string;
}

export interface Ue5TweakPreset {
  id: string;
  title: string;
  subtitle: string;
  category: 'clarity' | 'performance' | 'framerate';
  risk: 'safe' | 'moderate';
  applied: boolean;
  cvars: Record<string, string>;
}

export interface LibrarySnapshot {
  mods: ModItem[];
  presets: ModPreset[];
  clashes: ModClash[];
}

export interface ModFixItemResult {
  modId: string;
  modName: string;
  fixed: boolean;
  actions: string[];
}

export interface ModFixReport {
  ok: boolean;
  checkedCount: number;
  fixedCount: number;
  results: ModFixItemResult[];
  summary: string;
}

export interface ModSubmeshPreview {
  name: string;
  vertexCount: number;
  triangleCount: number;
  positions: number[];
  normals: number[];
  indices: number[];
}

export interface ModTextureEntry {
  name: string;
  relPath: string;
  ext: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  format?: string;
  previewDataUrl?: string;
}

export interface IoStoreAssetEntry {
  path: string;
  sizeBytes: number;
  kind: 'texture' | 'mesh' | 'material' | 'animation' | 'other';
  overridesVanilla?: boolean;
  pixelFormat?: string;
  width?: number;
  height?: number;
}

export interface IoStoreSummary {
  containerFile: string;
  tocVersion: number;
  compression: string[];
  encrypted: boolean;
  signed: boolean;
  indexed: boolean;
  mountPoint: string;
  chunkCount: number;
  assets: IoStoreAssetEntry[];
  parseError?: string;
}

export interface ModInspectionData {
  modId: string;
  modName: string;
  format: ModFormat;
  totalFiles: number;
  totalSizeBytes: number;
  files: Array<{ relPath: string; sizeBytes: number; ext: string }>;
  meshes: ModSubmeshPreview[];
  textures: ModTextureEntry[];
  pakMountPoint?: string;
  pakAssetPaths: string[];
  shaderHashes: string[];
  iniConstants: Array<{
    fileRelPath: string;
    name: string;
    currentValue: string;
    options: string[];
    sectionHint?: string;
  }>;
  ioStore?: IoStoreSummary[];
  galleryImages?: string[];
  previewSource?: 'xxmi-buffers' | 'ue5-skeletal-mesh' | 'procedural';
}

export interface LiveSwapEvent {
  modName: string;
  enabled: boolean;
  paks: string[];
  ok: boolean;
  refreshedInPlace?: boolean;
  reloadedPackages?: number;
  swappedComponents?: number;
  error?: string;
}

export interface LiveRefreshTriggerResult {
  ok: boolean;
  method: string;
  pakRefreshed?: boolean;
  f10Sent?: boolean;
  reloadedPackages?: number;
  swappedComponents?: number;
  error?: string;
}

export interface LiveSwapProbeResult {
  ok: boolean;
  objectCount?: number;
  functionMatches?: number;
  logPath?: string;
  error?: string;
}

export interface ReshadeRepairReport {
  ok: boolean;
  reshadeEnabled: boolean;
  closedProcesses: number;
  switchedGamePath?: string;
  quarantinedAddons: string[];
  removedDuplicates: string[];
  detectedLogErrors: string[];
  steps: string[];
  warnings: string[];
  status: GraphicsEnhancerStatus;
  error?: string;
}

export interface SilveriumAPI {
  // Window chrome controls
  minimizeWindow(): Promise<void>;
  maximizeWindow(): Promise<void>;
  closeWindow(): Promise<void>;

  // Config & path management
  getConfig(): Promise<SilveriumConfig>;
  saveConfig(partial: Partial<SilveriumConfig>): Promise<SilveriumConfig>;
  detectPaths(): Promise<SilveriumConfig>;
  selectFolder(title?: string): Promise<string | null>;
  selectExecutable(title?: string, defaultPath?: string): Promise<string | null>;
  locateGameRoot(folderPath?: string): Promise<SilveriumConfig | null>;
  selectArchive(): Promise<string[]>;
  openPath(targetPath: string): Promise<void>;
  openExternal(url: string): Promise<void>;

  // Mod library management
  getLibrary(): Promise<LibrarySnapshot>;
  scanDisk(): Promise<LibrarySnapshot>;
  generateCharacterFolders(): Promise<{ created: number; basePath: string }>;
  installModArchive(filePath: string, characterId?: string): Promise<ModItem>;
  toggleMod(modId: string, enabled: boolean): Promise<LibrarySnapshot>;
  disableAllMods(): Promise<LibrarySnapshot>;
  randomizeMods(): Promise<LibrarySnapshot>;
  assignModCharacter(modId: string, characterId: string): Promise<LibrarySnapshot>;
  updateModMeta(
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
  ): Promise<LibrarySnapshot>;
  setModThumbnail(modId: string, imageDataUrlOrPath: string): Promise<LibrarySnapshot>;
  deleteMod(modId: string): Promise<LibrarySnapshot>;
  createRollbackBackup(modId: string): Promise<LibrarySnapshot>;
  restoreRollbackBackup(modId: string): Promise<LibrarySnapshot>;
  autoSortUnassigned(): Promise<{ moved: number; snapshot: LibrarySnapshot }>;

  // INI keybind editor & Mod Inspector / Auto-Fix / Overlay
  saveModIniBinding(params: {
    modId: string;
    fileRelPath: string;
    section: string;
    key: string;
    activeValue?: string;
  }): Promise<LibrarySnapshot>;
  setModConstantValue(params: {
    modId: string;
    fileRelPath: string;
    varName: string;
    value: string;
  }): Promise<LibrarySnapshot>;
  autoFixMod(modId?: string): Promise<ModFixReport>;
  inspectModAssets(modId: string): Promise<ModInspectionData>;
  toggleOverlayWindow(forceOpen?: boolean): Promise<{ open: boolean }>;
  triggerModToggleKey(params: { modId?: string; key: string }): Promise<{ ok: boolean; error?: string }>;
  syncModGbControls(modId: string): Promise<LibrarySnapshot>;

  // Loadout presets
  savePreset(name: string, description?: string): Promise<LibrarySnapshot>;
  applyPreset(presetId: string): Promise<LibrarySnapshot>;
  deletePreset(presetId: string): Promise<LibrarySnapshot>;

  // Modding modes & Native Pak Runtime
  setModdingMode(mode: ModdingMode): Promise<{
    ok: boolean;
    mode: ModdingMode;
    deployed: number;
    withheld: number;
    warnings: string[];
    snapshot: LibrarySnapshot;
    config: SilveriumConfig;
  }>;
  getPakLoaderStatus(): Promise<PakLoaderStatus>;
  deployBundledPakRuntime(): Promise<{
    ok: boolean;
    deployedFiles: string[];
    status: PakLoaderStatus;
    error?: string;
    gameClosed?: boolean;
    closedCount?: number;
    switchedGamePath?: string;
    defenderExcluded?: boolean;
    smartAppControlBlocked?: boolean;
  }>;
  fullRepairSilverium(): Promise<FullRepairReport>;

  // Live game bridge
  getGameStatus(): Promise<GameLiveStatus>;
  killZombieProcesses(): Promise<{ ok: boolean; killed: number; error?: string }>;
  triggerF10Reload(
    mode?: 'postmessage' | 'sendinput'
  ): Promise<{ ok: boolean; method: string; error?: string }>;
  triggerLiveRefresh(options?: { forceF10?: boolean }): Promise<LiveRefreshTriggerResult>;
  launchGame(target?: LaunchTarget): Promise<{
    ok: boolean;
    launchedExe?: string;
    usedTarget?: LaunchTarget;
    note?: string;
    error?: string;
  }>;
  runLiveSwapProbe(): Promise<LiveSwapProbeResult>;
  listLiveCharacterPieces(): Promise<LiveCharacterPiecesResult>;
  setLiveCharacterPiece(params: {
    compId: string;
    slotIndex: number;
    visible: boolean;
  }): Promise<{ ok: boolean; visible?: boolean; error?: string }>;
  resetLiveCharacterPieces(): Promise<{ ok: boolean; restored?: number; error?: string }>;

  // GameBanana integration
  gbGetCategories(): Promise<GbCategory[]>;
  gbGetFeed(params: {
    page?: number;
    perPage?: number;
    sort?: string;
    categoryId?: number;
    search?: string;
  }): Promise<{
    items: GbModSummary[];
    total: number;
    page: number;
    isComplete: boolean;
  }>;
  gbGetModDetail(modId: number): Promise<GbModDetail>;
  gbDownloadAndInstall(params: {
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
  }): Promise<ModItem>;
  getInstalledModOverview(modId: string): Promise<InstalledModOverview>;
  checkModUpdates(options?: { force?: boolean }): Promise<{
    checked: number;
    updatesFound: number;
    snapshot: LibrarySnapshot;
  }>;
  updateModFromGb(params: { modId: string; fileId?: number }): Promise<LibrarySnapshot>;
  updateAllModsFromGb(): Promise<{
    updated: number;
    failed: Array<{ modId: string; name: string; error: string }>;
    snapshot: LibrarySnapshot;
  }>;

  // Cloud DB, App Updater & UE5 Engine tweaks
  syncCloudDb(): Promise<{
    ok: boolean;
    added: number;
    updated: number;
    message: string;
    config?: SilveriumConfig;
  }>;
  checkAppUpdate(): Promise<AppUpdateInfo>;
  installAppUpdate(): Promise<{ ok: boolean; error?: string }>;
  getUe5Tweaks(): Promise<Ue5TweakPreset[]>;
  applyUe5Tweaks(tweakIds: string[]): Promise<{
    ok: boolean;
    configPath: string;
    tweaks: Ue5TweakPreset[];
    error?: string;
  }>;
  restoreUe5ConfigBackup(): Promise<{ ok: boolean; message: string }>;

  // Graphics Enhancer (OptiScaler + DLSS 5 Pre-SR / NVFP4 + ReShade Filters)
  getGraphicsStatus(): Promise<GraphicsEnhancerStatus>;
  installOrUpdateGraphics(
    target: 'optiscaler' | 'dlss5' | 'dlss5-nvfp4' | 'reshade' | 'both'
  ): Promise<{
    ok: boolean;
    status: GraphicsEnhancerStatus;
    error?: string;
  }>;
  downloadDlss5Model(variant: 'rtx50-signed' | 'rtx20-50-compat'): Promise<{
    ok: boolean;
    status: GraphicsEnhancerStatus;
    modelVariant?: string;
    error?: string;
  }>;
  applyGraphicsSettings(patch: Partial<GraphicsEnhancerConfig>): Promise<{
    ok: boolean;
    status: GraphicsEnhancerStatus;
    error?: string;
  }>;
  importReshadePreset(): Promise<{
    ok: boolean;
    importedFile?: string;
    status: GraphicsEnhancerStatus;
    error?: string;
  }>;
  importCustomArt(slotId: string): Promise<{
    ok: boolean;
    mediaUrl?: string;
    error?: string;
  }>;
  importDlss5Model(): Promise<{
    ok: boolean;
    status: GraphicsEnhancerStatus;
    modelVariant?: string;
    error?: string;
  }>;
  repairReshade(): Promise<ReshadeRepairReport>;

  // Main -> Renderer push events
  onModsUpdated(cb: (snapshot: LibrarySnapshot) => void): () => void;
  onGameStatus(cb: (status: GameLiveStatus) => void): () => void;
  onDownloadProgress(cb: (event: DownloadProgressEvent) => void): () => void;
  onGraphicsProgress(cb: (event: GraphicsInstallProgress) => void): () => void;
  onAppUpdateProgress(cb: (event: AppUpdateProgress) => void): () => void;
  onLiveSwap(cb: (event: LiveSwapEvent) => void): () => void;
}

declare global {
  interface Window {
    silverium: SilveriumAPI;
    __silveriumSetView?: (
      view: NavTab | 'support' | 'viewer' | 'transparency' | 'overlay'
    ) => void;
  }
}