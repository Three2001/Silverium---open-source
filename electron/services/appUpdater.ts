import { app } from 'electron';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { path7za } from '7zip-bin';
import type { AppUpdateInfo, AppUpdateProgress } from '../../src/shared/types';
import { SILVERIUM_BRANDING } from '../../src/shared/branding';
import { ensureDirSync, getRuntimeVaultDir, getTempDir, saveConfig } from './storage';

const execFileAsync = promisify(execFile);

let rawFs: typeof fs = fs;
try {
  // Bypass Electron's ASAR virtual-fs patches when handling update payloads
  rawFs = require('original-fs') as typeof fs;
} catch {
  rawFs = fs;
}

const RELEASES_API_URL =
  'https://api.github.com/repos/Three2001/Silverium---open-source/releases/latest';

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
  hotBundle?: { url: string; name: string; size: number };
}

interface HotUpdateManifest {
  version?: string;
  electronVersion?: string;
  payloadFile?: string;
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
    const stream = rawFs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
    stream.on('error', reject);
  });
}

async function removeDirSafe(targetDir: string): Promise<void> {
  if (!rawFs.existsSync(targetDir)) return;
  try {
    await rawFs.promises.rm(targetDir, { recursive: true, force: true });
    return;
  } catch {
    // Fallback to external PowerShell when Electron/AV temporarily holds handles
  }
  try {
    const encoded = Buffer.from(
      `Remove-Item -LiteralPath '${psSingleQuote(targetDir)}' -Recurse -Force -ErrorAction SilentlyContinue`,
      'utf16le'
    ).toString('base64');
    await execFileAsync('powershell.exe', ['-NoProfile', '-EncodedCommand', encoded], {
      windowsHide: true,
      timeout: 15000,
    });
  } catch {
    // Non-fatal; caller extracts into a fresh timestamped directory
  }
}

async function cleanupOldExtractedDirs(stageDir: string): Promise<void> {
  try {
    if (!rawFs.existsSync(stageDir)) return;
    const entries = await rawFs.promises.readdir(stageDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && entry.name.startsWith('extracted')) {
        await removeDirSafe(path.join(stageDir, entry.name));
      }
    }
  } catch {
    // best effort only
  }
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

async function extractZipClean(zipPath: string, destDir: string): Promise<void> {
  await removeDirSafe(destDir);
  ensureDirSync(destDir);
  const resolved7za = path7za.replace('app.asar', 'app.asar.unpacked');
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

async function launchDetachedPowerShell(scriptPath: string): Promise<void> {
  const escaped = psSingleQuote(scriptPath);
  const cmd = `Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -WorkingDirectory $env:TEMP -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File','"${escaped}"')`;
  const encoded = Buffer.from(cmd, 'utf16le').toString('base64');
  await execFileAsync('powershell.exe', ['-NoProfile', '-EncodedCommand', encoded], {
    windowsHide: true,
    timeout: 10000,
  });
}

function buildWaitForAppExitLines(targetPid: number, exeVar: string): string[] {
  return [
    `Set-Location -LiteralPath $env:TEMP`,
    `Wait-Process -Id ${targetPid} -Timeout 25 -ErrorAction SilentlyContinue`,
    `$exeNorm = ''`,
    `try { $exeNorm = [System.IO.Path]::GetFullPath(${exeVar}).ToLowerInvariant() } catch {}`,
    `$exeName = [System.IO.Path]::GetFileNameWithoutExtension(${exeVar})`,
    `$deadline = (Get-Date).AddSeconds(5)`,
    `while ((Get-Date) -lt $deadline) {`,
    `  $left = @(Get-Process -Name $exeName -ErrorAction SilentlyContinue | Where-Object {`,
    `    try { $exeNorm -and ([System.IO.Path]::GetFullPath($_.Path).ToLowerInvariant() -eq $exeNorm) } catch { $false }`,
    `  })`,
    `  if ($left.Count -eq 0) { break }`,
    `  Start-Sleep -Milliseconds 250`,
    `}`,
    `Get-Process -Name $exeName -ErrorAction SilentlyContinue | Where-Object {`,
    `  try { $exeNorm -and ([System.IO.Path]::GetFullPath($_.Path).ToLowerInvariant() -eq $exeNorm) } catch { $false }`,
    `} | Stop-Process -Force -ErrorAction SilentlyContinue`,
    `Start-Sleep -Milliseconds 300`,
  ];
}

export async function checkForAppUpdate(): Promise<AppUpdateInfo> {
  const currentVersion = SILVERIUM_BRANDING.version;
  const isPackaged = app.isPackaged;
  const isPortable = Boolean(process.env.PORTABLE_EXECUTABLE_FILE);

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

    for (const a of assets) {
      const name = String(a.name || '');
      const url = String(a.browser_download_url || '');
      const size = Number(a.size || 0);
      if (!name || !url) continue;

      if (/^silverium-bundle-.*\.zip$/i.test(name)) {
        hotBundle = { url, name, size };
      } else if (/\.exe$/i.test(name) && /portable/i.test(name)) {
        portableExe = { url, name, size };
      } else if (/\.exe$/i.test(name) && (/setup/i.test(name) || !setupExe)) {
        setupExe = { url, name, size };
      }
    }

    let updateMode: AppUpdateInfo['updateMode'] = 'external';
    let targetAsset: { url: string; name: string; size: number } | undefined;

    if (isPortable && portableExe) {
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

    cachedRelease = { info, setupExe, portableExe, hotBundle };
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
  const scriptPath = path.join(getTempDir(), `silverium-apply-update-${Date.now()}.ps1`);
  const psScript = [
    `$ErrorActionPreference = 'Continue'`,
    `$errLog = Join-Path $env:TEMP 'silverium-updater-error.log'`,
    `$installer = '${psSingleQuote(installerPath)}'`,
    `$exe = '${psSingleQuote(process.execPath)}'`,
    `$stageDir = '${psSingleQuote(stageDir)}'`,
    `try {`,
    ...buildWaitForAppExitLines(process.pid, '$exe'),
    `  try { Unblock-File -LiteralPath $installer -ErrorAction SilentlyContinue } catch {}`,
    `  $p = Start-Process -FilePath $installer -ArgumentList '/S' -Wait -PassThru`,
    `  Start-Sleep -Milliseconds 400`,
    `  if (Test-Path -LiteralPath $exe) {`,
    `    $workDir = Split-Path -Parent $exe`,
    `    $running = Get-Process -Name ([System.IO.Path]::GetFileNameWithoutExtension($exe)) -ErrorAction SilentlyContinue`,
    `    if (-not $running) { try { Start-Process -FilePath $exe -WorkingDirectory $workDir -ErrorAction Stop } catch { Start-Process -FilePath $exe -WorkingDirectory $workDir -Verb RunAs -ErrorAction SilentlyContinue } }`,
    `  }`,
    `} catch {`,
    `  try { Add-Content -LiteralPath $errLog -Value ("[" + (Get-Date -Format o) + "] installer: " + $_.Exception.Message) } catch {}`,
    `} finally {`,
    `  Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue`,
    `  if ($MyInvocation.MyCommand.Path) { Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue }`,
    `}`,
  ].join('\r\n');
  await fs.promises.writeFile(scriptPath, `\uFEFF${psScript}`, 'utf-8');
  await launchDetachedPowerShell(scriptPath);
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

      const scriptPath = path.join(getTempDir(), `silverium-apply-update-${Date.now()}.ps1`);
      const psScript = [
        `$ErrorActionPreference = 'Continue'`,
        `$errLog = Join-Path $env:TEMP 'silverium-updater-error.log'`,
        `$src = '${psSingleQuote(dlPath)}'`,
        `$dst = '${psSingleQuote(targetExe)}'`,
        `$stageDir = '${psSingleQuote(stageDir)}'`,
        `try {`,
        ...buildWaitForAppExitLines(process.pid, '$dst'),
        `  try { Unblock-File -LiteralPath $src -ErrorAction SilentlyContinue } catch {}`,
        `  for ($i = 0; $i -lt 15; $i++) {`,
        `    try { Copy-Item -LiteralPath $src -Destination $dst -Force -ErrorAction Stop; break } catch { Start-Sleep -Milliseconds 400 }`,
        `  }`,
        `  if (Test-Path -LiteralPath $dst) {`,
        `    try { Start-Process -FilePath $dst -WorkingDirectory (Split-Path -Parent $dst) -ErrorAction Stop } catch { Start-Process -FilePath $dst -WorkingDirectory (Split-Path -Parent $dst) -Verb RunAs -ErrorAction SilentlyContinue }`,
        `  }`,
        `} catch {`,
        `  try { Add-Content -LiteralPath $errLog -Value ("[" + (Get-Date -Format o) + "] portable: " + $_.Exception.Message) } catch {}`,
        `} finally {`,
        `  Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue`,
        `  if ($MyInvocation.MyCommand.Path) { Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue }`,
        `}`,
      ].join('\r\n');
      await fs.promises.writeFile(scriptPath, `\uFEFF${psScript}`, 'utf-8');
      await launchDetachedPowerShell(scriptPath);
      onProgress({ stage: 'restarting', percent: 100, message: 'Restarting Silverium...' });
      setTimeout(() => app.quit(), 250);
      return { ok: true };
    }

    if (latest.updateMode === 'hot-bundle' && release.hotBundle) {
      try {
        await cleanupOldExtractedDirs(stageDir);
        const zipPath = path.join(stageDir, release.hotBundle.name);
        await downloadFileWithProgress(
          release.hotBundle.url,
          zipPath,
          release.hotBundle.size,
          onProgress,
          release.hotBundle.name
        );

        onProgress({ stage: 'verifying', percent: 91, message: 'Extracting hot-update bundle...' });
        const extractedDir = path.join(stageDir, `extracted-${Date.now()}`);
        await extractZipClean(zipPath, extractedDir);

        const manifestPath = path.join(extractedDir, 'update-manifest.json');
        let manifest: HotUpdateManifest = {};
        if (rawFs.existsSync(manifestPath)) {
          manifest = JSON.parse(
            await rawFs.promises.readFile(manifestPath, 'utf-8')
          ) as HotUpdateManifest;
        }

        const binCandidate = path.join(extractedDir, manifest.payloadFile || 'app-payload.bin');
        const legacyCandidate = path.join(extractedDir, 'app.asar');
        const newAsarPath = rawFs.existsSync(binCandidate)
          ? binCandidate
          : rawFs.existsSync(legacyCandidate)
            ? legacyCandidate
            : '';
        if (!newAsarPath) {
          throw new Error('Update bundle is missing app payload.');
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
            throw new Error('Update payload SHA-256 checksum mismatch.');
          }
        }

        onProgress({ stage: 'applying', percent: 96, message: 'Applying update and restarting...' });
        const destAsar = path.join(process.resourcesPath, 'app.asar');
        const srcRuntime = path.join(extractedDir, 'runtime');
        const destRuntime = path.join(process.resourcesPath, 'runtime');
        const vaultRuntime = getRuntimeVaultDir();
        const scriptPath = path.join(getTempDir(), `silverium-apply-update-${Date.now()}.ps1`);

        const psScript = [
          `$ErrorActionPreference = 'Continue'`,
          `$errLog = Join-Path $env:TEMP 'silverium-updater-error.log'`,
          `$srcAsar = '${psSingleQuote(newAsarPath)}'`,
          `$dstAsar = '${psSingleQuote(destAsar)}'`,
          `$srcRuntime = '${psSingleQuote(srcRuntime)}'`,
          `$dstRuntime = '${psSingleQuote(destRuntime)}'`,
          `$vaultRuntime = '${psSingleQuote(vaultRuntime)}'`,
          `$exe = '${psSingleQuote(process.execPath)}'`,
          `$stageDir = '${psSingleQuote(stageDir)}'`,
          `try {`,
          ...buildWaitForAppExitLines(process.pid, '$exe'),
          `  try { Unblock-File -LiteralPath $srcAsar -ErrorAction SilentlyContinue } catch {}`,
          `  $copied = $false`,
          `  for ($i = 0; $i -lt 20; $i++) {`,
          `    try { Copy-Item -LiteralPath $srcAsar -Destination $dstAsar -Force -ErrorAction Stop; $copied = $true; break } catch { Start-Sleep -Milliseconds 400 }`,
          `  }`,
          `  if (-not $copied) { throw 'Timed out replacing app.asar' }`,
          `  if (Test-Path -LiteralPath $srcRuntime) {`,
          `    New-Item -ItemType Directory -Force -Path $dstRuntime | Out-Null`,
          `    New-Item -ItemType Directory -Force -Path $vaultRuntime | Out-Null`,
          `    Get-ChildItem -LiteralPath $srcRuntime -File | ForEach-Object {`,
          `      try { Unblock-File -LiteralPath $_.FullName -ErrorAction SilentlyContinue } catch {}`,
          `      Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $dstRuntime $_.Name) -Force -ErrorAction SilentlyContinue`,
          `      Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $vaultRuntime $_.Name) -Force -ErrorAction SilentlyContinue`,
          `    }`,
          `  }`,
          `  if (Test-Path -LiteralPath $exe) {`,
          `    try { Start-Process -FilePath $exe -WorkingDirectory (Split-Path -Parent $exe) -ErrorAction Stop } catch { Start-Process -FilePath $exe -WorkingDirectory (Split-Path -Parent $exe) -Verb RunAs -ErrorAction SilentlyContinue }`,
          `  }`,
          `} catch {`,
          `  try { Add-Content -LiteralPath $errLog -Value ("[" + (Get-Date -Format o) + "] hot-bundle: " + $_.Exception.Message) } catch {}`,
          `  if (Test-Path -LiteralPath $exe) {`,
          `    try { Start-Process -FilePath $exe -WorkingDirectory (Split-Path -Parent $exe) -ErrorAction Stop } catch { Start-Process -FilePath $exe -WorkingDirectory (Split-Path -Parent $exe) -Verb RunAs -ErrorAction SilentlyContinue }`,
          `  }`,
          `} finally {`,
          `  Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue`,
          `  if ($MyInvocation.MyCommand.Path) { Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue }`,
          `}`,
        ].join('\r\n');

        await fs.promises.writeFile(scriptPath, `\uFEFF${psScript}`, 'utf-8');
        await launchDetachedPowerShell(scriptPath);
        onProgress({ stage: 'restarting', percent: 100, message: 'Restarting Silverium...' });
        setTimeout(() => app.quit(), 250);
        return { ok: true };
      } catch (hotErr) {
        if (release.setupExe) {
          onProgress({
            stage: 'downloading',
            percent: 10,
            message: 'Fast update bundle failed, switching to full silent installer...',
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
        throw hotErr;
      }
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
