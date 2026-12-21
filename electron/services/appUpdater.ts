import { app } from 'electron';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { path7za } from '7zip-bin';
import type { AppUpdateInfo, AppUpdateProgress } from '../../src/shared/types';
import { SILVERIUM_BRANDING } from '../../src/shared/branding';
import { ensureDirSync, getRuntimeVaultDir, getTempDir, saveConfig } from './storage';
import { extractArchiveLinux, IS_LINUX, IS_WINDOWS } from './linuxSupport';

const execFileAsync = promisify(execFile);

const RELEASES_API_URL =
  'https://api.github.com/repos/Wolfkid200444/Silverium---open-source/releases/latest';

interface GitHubAsset {
  name?: string;
  size?: number;
  browser_download_url?: string;
}

interface GitHubRelease {
  tag_name?: string;
  html_url?: string;
  body?: string;
  published_at?: string;
  assets?: GitHubAsset[];
}

interface CachedReleaseInfo {
  info: AppUpdateInfo;
  setupExe?: { url: string; name: string; size: number };
  portableExe?: { url: string; name: string; size: number };
  appImage?: { url: string; name: string; size: number };
  hotBundle?: { url: string; name: string; size: number };
}

interface HotUpdateManifest {
  version?: string;
  electronVersion?: string;
  asarSha256?: string;
  createdAt?: string;
}

let cachedRelease: CachedReleaseInfo | null = null;
let updateInProgress = false;

export function isNewerSemver(remote: string | undefined, current: string): boolean {
  if (!remote) return false;
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const r = parse(remote);
  const c = parse(current);
  const len = Math.max(r.length, c.length);
  for (let i = 0; i < len; i++) {
    const rv = r[i] ?? 0;
    const cv = c[i] ?? 0;
    if (rv > cv) return true;
    if (rv < cv) return false;
  }
  return false;
}

function psSingleQuote(value: string): string {
  return value.replace(/'/g, "''");
}

function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
    stream.on('error', reject);
  });
}

async function downloadFileWithProgress(
  url: string,
  destPath: string,
  expectedSize: number,
  onProgress: (evt: AppUpdateProgress) => void,
  label: string
): Promise<void> {
  ensureDirSync(path.dirname(destPath));
  const res = await fetch(url, {
    headers: { 'User-Agent': `Silverium/${SILVERIUM_BRANDING.version}` },
    redirect: 'follow',
    signal: AbortSignal.timeout(180000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${label}`);
  }

  const totalBytes = Number(res.headers.get('content-length') || expectedSize || 0);
  const out = fs.createWriteStream(destPath);
  const reader = res.body?.getReader();
  if (!reader) {
    const buf = Buffer.from(await res.arrayBuffer());
    await fs.promises.writeFile(destPath, buf);
    onProgress({
      stage: 'downloading',
      percent: 90,
      transferredBytes: buf.length,
      totalBytes: totalBytes || buf.length,
      message: `Downloaded ${label}.`,
    });
    return;
  }

  let transferred = 0;
  let lastEmit = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        transferred += value.byteLength;
        if (!out.write(Buffer.from(value))) {
          await new Promise<void>((resolve) => out.once('drain', resolve));
        }
        const now = Date.now();
        if (now - lastEmit > 120) {
          lastEmit = now;
          const pct = totalBytes > 0 ? Math.min(89, Math.round((transferred / totalBytes) * 89)) : 45;
          onProgress({
            stage: 'downloading',
            percent: pct,
            transferredBytes: transferred,
            totalBytes: totalBytes || undefined,
            message: `Downloading ${label} (${Math.round((transferred / 1024 / 1024) * 10) / 10} MB)...`,
          });
        }
      }
    }
    await new Promise<void>((resolve, reject) => {
      out.end((err?: Error | null) => (err ? reject(err) : resolve()));
    });
  } catch (err) {
    out.destroy();
    throw err;
  }
}

function shSingleQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function spawnDetachedSh(scriptPath: string): void {
  fs.chmodSync(scriptPath, 0o755);
  const child = spawn('/bin/sh', [scriptPath], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
}

async function extractZipClean(zipPath: string, destDir: string): Promise<void> {
  if (fs.existsSync(destDir)) {
    await fs.promises.rm(destDir, { recursive: true, force: true });
  }
  ensureDirSync(destDir);
  const resolved7za = path7za.replace('app.asar', 'app.asar.unpacked');
  if (!IS_WINDOWS) {
    await extractArchiveLinux(zipPath, destDir, [resolved7za, path7za]);
    return;
  }
  for (const bin of [resolved7za, path7za]) {
    if (!fs.existsSync(bin)) continue;
    try {
      await execFileAsync(bin, ['x', zipPath, `-o${destDir}`, '-y'], {
        windowsHide: true,
        timeout: 60000,
      });
      return;
    } catch {
      // fall through to PowerShell
    }
  }
  const encoded = Buffer.from(
    `Expand-Archive -LiteralPath '${psSingleQuote(zipPath)}' -DestinationPath '${psSingleQuote(destDir)}' -Force`,
    'utf16le'
  ).toString('base64');
  await execFileAsync('powershell.exe', ['-NoProfile', '-EncodedCommand', encoded], {
    windowsHide: true,
    timeout: 60000,
  });
}

function spawnDetachedPs(scriptPath: string): void {
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath],
    {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }
  );
  child.unref();
}

export async function checkForAppUpdate(): Promise<AppUpdateInfo> {
  const currentVersion = SILVERIUM_BRANDING.version;
  const isPackaged = app.isPackaged;
  const isPortable = Boolean(process.env.PORTABLE_EXECUTABLE_FILE || process.env.APPIMAGE);

  try {
    const res = await fetch(RELEASES_API_URL, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `Silverium/${currentVersion}`,
      },
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      throw new Error(`GitHub API returned HTTP ${res.status}`);
    }

    const rel = (await res.json()) as GitHubRelease;
    const latestVersion = (rel.tag_name || currentVersion).replace(/^v/i, '').trim();
    const releaseUrl = rel.html_url || SILVERIUM_BRANDING.githubReleasesUrl;
    const hasUpdate = isNewerSemver(latestVersion, currentVersion);

    const assets = Array.isArray(rel.assets) ? rel.assets : [];
    let hotBundle: CachedReleaseInfo['hotBundle'];
    let setupExe: CachedReleaseInfo['setupExe'];
    let portableExe: CachedReleaseInfo['portableExe'];
    let appImage: CachedReleaseInfo['appImage'];

    for (const a of assets) {
      const name = String(a.name || '');
      const url = String(a.browser_download_url || '');
      const size = Number(a.size || 0);
      if (!name || !url) continue;

      if (/^silverium-(?:hot-)?update-.*\.zip$/i.test(name)) {
        hotBundle = { url, name, size };
      } else if (/\.appimage$/i.test(name)) {
        appImage = { url, name, size };
      } else if (/\.exe$/i.test(name) && /portable/i.test(name)) {
        portableExe = { url, name, size };
      } else if (/\.exe$/i.test(name) && (/setup/i.test(name) || !setupExe)) {
        setupExe = { url, name, size };
      }
    }

    let updateMode: AppUpdateInfo['updateMode'] = 'external';
    let targetAsset: { url: string; name: string; size: number } | undefined;

    if (IS_LINUX) {
      if (process.env.APPIMAGE && appImage) {
        updateMode = 'portable';
        targetAsset = appImage;
      } else if (hotBundle && !process.env.APPIMAGE) {
        updateMode = 'hot-bundle';
        targetAsset = hotBundle;
      } else if (appImage) {
        updateMode = 'external';
        targetAsset = appImage;
      }
    } else if (isPortable && portableExe) {
      updateMode = 'portable';
      targetAsset = portableExe;
    } else if (hotBundle) {
      updateMode = 'hot-bundle';
      targetAsset = hotBundle;
    } else if (setupExe) {
      updateMode = 'silent-installer';
      targetAsset = setupExe;
    }

    saveConfig({
      latestRemoteVersion: latestVersion,
      latestReleaseUrl: releaseUrl,
    });

    const info: AppUpdateInfo = {
      ok: true,
      currentVersion,
      latestVersion,
      hasUpdate,
      updateMode,
      downloadUrl: targetAsset?.url,
      assetName: targetAsset?.name,
      assetSize: targetAsset?.size,
      releaseUrl,
      releaseNotes: rel.body || undefined,
      publishedAt: rel.published_at || undefined,
      isPackaged,
    };

    cachedRelease = { info, setupExe, portableExe, appImage, hotBundle };
    return info;
  } catch (err) {
    return {
      ok: false,
      currentVersion,
      latestVersion: currentVersion,
      hasUpdate: false,
      updateMode: 'external',
      releaseUrl: SILVERIUM_BRANDING.githubReleasesUrl,
      isPackaged,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function applySilentInstaller(
  installerUrl: string,
  installerName: string,
  installerSize: number,
  stageDir: string,
  onProgress: (evt: AppUpdateProgress) => void
): Promise<void> {
  const installerPath = path.join(stageDir, installerName);
  await downloadFileWithProgress(installerUrl, installerPath, installerSize, onProgress, installerName);

  onProgress({ stage: 'verifying', percent: 92, message: 'Verifying installer integrity...' });
  const stat = await fs.promises.stat(installerPath);
  const fd = fs.openSync(installerPath, 'r');
  const mz = Buffer.alloc(2);
  fs.readSync(fd, mz, 0, 2, 0);
  fs.closeSync(fd);
  if (stat.size < 1_000_000 || mz[0] !== 0x4d || mz[1] !== 0x5a) {
    throw new Error('Downloaded installer failed integrity verification.');
  }

  onProgress({ stage: 'applying', percent: 96, message: 'Launching silent installer...' });
  const scriptPath = path.join(stageDir, 'apply-installer.ps1');
  const psScript = [
    `$targetPid = ${process.pid}`,
    `$installer = '${psSingleQuote(installerPath)}'`,
    `$exe = '${psSingleQuote(process.execPath)}'`,
    `$stageDir = '${psSingleQuote(stageDir)}'`,
    `Wait-Process -Id $targetPid -Timeout 25 -ErrorAction SilentlyContinue`,
    `Start-Sleep -Milliseconds 300`,
    `$p = Start-Process -FilePath $installer -ArgumentList '/S' -Wait -PassThru`,
    `Start-Sleep -Milliseconds 400`,
    `if (Test-Path -LiteralPath $exe) {`,
    `  $running = Get-Process -Name ([System.IO.Path]::GetFileNameWithoutExtension($exe)) -ErrorAction SilentlyContinue`,
    `  if (-not $running) { Start-Process -FilePath $exe }`,
    `}`,
    `Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue`,
  ].join('\r\n');
  await fs.promises.writeFile(scriptPath, psScript, 'utf-8');
  spawnDetachedPs(scriptPath);
  onProgress({ stage: 'restarting', percent: 100, message: 'Restarting Silverium...' });
  setTimeout(() => app.quit(), 250);
}

export async function installAppUpdate(
  onProgress: (evt: AppUpdateProgress) => void
): Promise<{ ok: boolean; error?: string }> {
  if (!app.isPackaged) {
    const error =
      'In-app self-update runs in packaged Silverium builds. Pull and run npm run build in development.';
    onProgress({ stage: 'error', percent: 0, message: error });
    return { ok: false, error };
  }
  if (updateInProgress) {
    return { ok: false, error: 'An update is already in progress.' };
  }

  updateInProgress = true;
  const stageDir = path.join(getTempDir(), 'SelfUpdate');
  try {
    ensureDirSync(stageDir);
    onProgress({ stage: 'checking', percent: 3, message: 'Checking latest release...' });
    const latest = cachedRelease?.info.hasUpdate ? cachedRelease.info : await checkForAppUpdate();
    if (!latest.ok) {
      throw new Error(latest.error || 'Could not reach GitHub Releases.');
    }
    if (!latest.hasUpdate) {
      onProgress({
        stage: 'done',
        percent: 100,
        message: `Already up to date (v${SILVERIUM_BRANDING.version}).`,
      });
      return { ok: true };
    }

    const release = cachedRelease!;
    if (IS_LINUX && latest.updateMode === 'portable' && release.appImage && process.env.APPIMAGE) {
      const targetAppImage = process.env.APPIMAGE;
      const dlPath = path.join(stageDir, release.appImage.name);
      await downloadFileWithProgress(
        release.appImage.url,
        dlPath,
        release.appImage.size,
        onProgress,
        release.appImage.name
      );
      onProgress({ stage: 'verifying', percent: 92, message: 'Verifying AppImage integrity...' });
      const stat = await fs.promises.stat(dlPath);
      const fd = fs.openSync(dlPath, 'r');
      const elf = Buffer.alloc(4);
      fs.readSync(fd, elf, 0, 4, 0);
      fs.closeSync(fd);
      if (stat.size < 1_000_000 || elf[0] !== 0x7f || elf[1] !== 0x45 || elf[2] !== 0x4c || elf[3] !== 0x46) {
        throw new Error('Downloaded AppImage failed ELF integrity check.');
      }

      const scriptPath = path.join(stageDir, 'apply-appimage.sh');
      const shScript = [
        '#!/bin/sh',
        `TARGET_PID=${process.pid}`,
        `SRC=${shSingleQuote(dlPath)}`,
        `DST=${shSingleQuote(targetAppImage)}`,
        `STAGE=${shSingleQuote(stageDir)}`,
        'i=0; while kill -0 "$TARGET_PID" 2>/dev/null && [ $i -lt 50 ]; do sleep 0.5; i=$((i+1)); done',
        'chmod +x "$SRC"',
        'mv -f "$SRC" "$DST" || cp -f "$SRC" "$DST"',
        'chmod +x "$DST"',
        '"$DST" >/dev/null 2>&1 &',
        'rm -rf "$STAGE"',
      ].join('\n');
      await fs.promises.writeFile(scriptPath, shScript, 'utf-8');
      spawnDetachedSh(scriptPath);
      onProgress({ stage: 'restarting', percent: 100, message: 'Restarting Silverium...' });
      setTimeout(() => app.quit(), 250);
      return { ok: true };
    }

    if (latest.updateMode === 'portable' && release.portableExe) {
      const targetExe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
      const dlPath = path.join(stageDir, release.portableExe.name);
      await downloadFileWithProgress(
        release.portableExe.url,
        dlPath,
        release.portableExe.size,
        onProgress,
        release.portableExe.name
      );
      onProgress({ stage: 'verifying', percent: 92, message: 'Verifying portable executable...' });
      const stat = await fs.promises.stat(dlPath);
      const fd = fs.openSync(dlPath, 'r');
      const mz = Buffer.alloc(2);
      fs.readSync(fd, mz, 0, 2, 0);
      fs.closeSync(fd);
      if (stat.size < 1_000_000 || mz[0] !== 0x4d || mz[1] !== 0x5a) {
        throw new Error('Downloaded portable executable failed integrity check.');
      }

      const scriptPath = path.join(stageDir, 'apply-portable.ps1');
      const psScript = [
        `$targetPid = ${process.pid}`,
        `$src = '${psSingleQuote(dlPath)}'`,
        `$dst = '${psSingleQuote(targetExe)}'`,
        `$stageDir = '${psSingleQuote(stageDir)}'`,
        `Wait-Process -Id $targetPid -Timeout 25 -ErrorAction SilentlyContinue`,
        `Start-Sleep -Milliseconds 600`,
        `for ($i = 0; $i -lt 10; $i++) {`,
        `  try { Copy-Item -LiteralPath $src -Destination $dst -Force -ErrorAction Stop; break } catch { Start-Sleep -Milliseconds 500 }`,
        `}`,
        `Start-Process -FilePath $dst`,
        `Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue`,
      ].join('\r\n');
      await fs.promises.writeFile(scriptPath, psScript, 'utf-8');
      spawnDetachedPs(scriptPath);
      onProgress({ stage: 'restarting', percent: 100, message: 'Restarting Silverium...' });
      setTimeout(() => app.quit(), 250);
      return { ok: true };
    }

    if (latest.updateMode === 'hot-bundle' && release.hotBundle) {
      const zipPath = path.join(stageDir, release.hotBundle.name);
      await downloadFileWithProgress(
        release.hotBundle.url,
        zipPath,
        release.hotBundle.size,
        onProgress,
        release.hotBundle.name
      );

      onProgress({ stage: 'verifying', percent: 91, message: 'Extracting hot-update bundle...' });
      const extractedDir = path.join(stageDir, 'extracted');
      await extractZipClean(zipPath, extractedDir);

      const manifestPath = path.join(extractedDir, 'update-manifest.json');
      const newAsarPath = path.join(extractedDir, 'app.asar');
      if (!fs.existsSync(newAsarPath)) {
        throw new Error('Hot-update bundle is missing app.asar.');
      }

      let manifest: HotUpdateManifest = {};
      if (fs.existsSync(manifestPath)) {
        manifest = JSON.parse(await fs.promises.readFile(manifestPath, 'utf-8')) as HotUpdateManifest;
      }

      // If Electron runtime major/minor changed, fall back automatically to silent Setup.exe
      if (manifest.electronVersion && manifest.electronVersion !== process.versions.electron) {
        if (release.setupExe) {
          onProgress({
            stage: 'downloading',
            percent: 10,
            message: 'Electron runtime updated, switching to full silent installer...',
          });
          await applySilentInstaller(
            release.setupExe.url,
            release.setupExe.name,
            release.setupExe.size,
            stageDir,
            onProgress
          );
          return { ok: true };
        }
        throw new Error(
          `Hot-update requires Electron ${manifest.electronVersion}, current is ${process.versions.electron}. Download the latest Setup.exe from GitHub.`
        );
      }

      if (manifest.asarSha256) {
        const actualHash = await sha256File(newAsarPath);
        if (actualHash !== manifest.asarSha256.trim().toLowerCase()) {
          throw new Error('app.asar SHA-256 checksum mismatch.');
        }
      }

      onProgress({ stage: 'applying', percent: 96, message: 'Applying update and restarting...' });
      const destAsar = path.join(process.resourcesPath, 'app.asar');
      const srcRuntime = path.join(extractedDir, 'runtime');
      const destRuntime = path.join(process.resourcesPath, 'runtime');
      const vaultRuntime = getRuntimeVaultDir();

      if (!IS_WINDOWS) {
        const scriptPath = path.join(stageDir, 'apply-update.sh');
        const shScript = [
          '#!/bin/sh',
          `TARGET_PID=${process.pid}`,
          `SRC_ASAR=${shSingleQuote(newAsarPath)}`,
          `DST_ASAR=${shSingleQuote(destAsar)}`,
          `SRC_RT=${shSingleQuote(srcRuntime)}`,
          `DST_RT=${shSingleQuote(destRuntime)}`,
          `VAULT_RT=${shSingleQuote(vaultRuntime)}`,
          `EXE=${shSingleQuote(process.execPath)}`,
          `STAGE=${shSingleQuote(stageDir)}`,
          'i=0; while kill -0 "$TARGET_PID" 2>/dev/null && [ $i -lt 50 ]; do sleep 0.5; i=$((i+1)); done',
          'cp -f "$SRC_ASAR" "$DST_ASAR"',
          'if [ -d "$SRC_RT" ]; then',
          '  mkdir -p "$DST_RT" "$VAULT_RT"',
          '  cp -f "$SRC_RT"/* "$DST_RT"/ 2>/dev/null || true',
          '  cp -f "$SRC_RT"/* "$VAULT_RT"/ 2>/dev/null || true',
          'fi',
          '"$EXE" >/dev/null 2>&1 &',
          'rm -rf "$STAGE"',
        ].join('\n');
        await fs.promises.writeFile(scriptPath, shScript, 'utf-8');
        spawnDetachedSh(scriptPath);
        onProgress({ stage: 'restarting', percent: 100, message: 'Restarting Silverium...' });
        setTimeout(() => app.quit(), 250);
        return { ok: true };
      }

      const scriptPath = path.join(stageDir, 'apply-update.ps1');

      const psScript = [
        `$targetPid = ${process.pid}`,
        `$srcAsar = '${psSingleQuote(newAsarPath)}'`,
        `$dstAsar = '${psSingleQuote(destAsar)}'`,
        `$srcRuntime = '${psSingleQuote(srcRuntime)}'`,
        `$dstRuntime = '${psSingleQuote(destRuntime)}'`,
        `$vaultRuntime = '${psSingleQuote(vaultRuntime)}'`,
        `$exe = '${psSingleQuote(process.execPath)}'`,
        `$stageDir = '${psSingleQuote(stageDir)}'`,
        `Wait-Process -Id $targetPid -Timeout 25 -ErrorAction SilentlyContinue`,
        `Start-Sleep -Milliseconds 350`,
        `for ($i = 0; $i -lt 5; $i++) {`,
        `  try { Copy-Item -LiteralPath $srcAsar -Destination $dstAsar -Force -ErrorAction Stop; break } catch { Start-Sleep -Milliseconds 400 }`,
        `}`,
        `if (Test-Path -LiteralPath $srcRuntime) {`,
        `  New-Item -ItemType Directory -Force -Path $dstRuntime | Out-Null`,
        `  New-Item -ItemType Directory -Force -Path $vaultRuntime | Out-Null`,
        `  Get-ChildItem -LiteralPath $srcRuntime -File | ForEach-Object {`,
        `    Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $dstRuntime $_.Name) -Force -ErrorAction SilentlyContinue`,
        `    Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $vaultRuntime $_.Name) -Force -ErrorAction SilentlyContinue`,
        `  }`,
        `}`,
        `Start-Process -FilePath $exe`,
        `Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue`,
      ].join('\r\n');

      await fs.promises.writeFile(scriptPath, psScript, 'utf-8');
      spawnDetachedPs(scriptPath);
      onProgress({ stage: 'restarting', percent: 100, message: 'Restarting Silverium...' });
      setTimeout(() => app.quit(), 250);
      return { ok: true };
    }

    if (latest.updateMode === 'silent-installer' && release.setupExe) {
      await applySilentInstaller(
        release.setupExe.url,
        release.setupExe.name,
        release.setupExe.size,
        stageDir,
        onProgress
      );
      return { ok: true };
    }

    throw new Error('No downloadable update asset found on the latest GitHub release.');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    onProgress({ stage: 'error', percent: 0, message: msg });
    return { ok: false, error: msg };
  } finally {
    updateInProgress = false;
  }
}
