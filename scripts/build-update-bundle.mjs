import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { path7za } from '7zip-bin';

const rootDir = resolve(process.cwd());
const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf-8'));
const version = String(pkg.version || '0.0.0');
const electronPkgPath = join(rootDir, 'node_modules', 'electron', 'package.json');
const electronVersion = existsSync(electronPkgPath)
  ? String(JSON.parse(readFileSync(electronPkgPath, 'utf-8')).version || '')
  : '';

const releaseDir = join(rootDir, 'release');
const unpackedCandidates =
  process.platform === 'win32'
    ? [
        join(releaseDir, 'win-unpacked', 'resources', 'app.asar'),
        join(releaseDir, 'linux-unpacked', 'resources', 'app.asar'),
      ]
    : [
        join(releaseDir, 'linux-unpacked', 'resources', 'app.asar'),
        join(releaseDir, 'win-unpacked', 'resources', 'app.asar'),
      ];
const sourceAsar = unpackedCandidates.find((p) => existsSync(p));
if (!sourceAsar) {
  console.error(`[hot-update] Missing unpacked app.asar in ${releaseDir}. Run electron-builder first.`);
  process.exit(1);
}

const stageDir = join(releaseDir, '.hot-update-stage');
rmSync(stageDir, { recursive: true, force: true });
mkdirSync(stageDir, { recursive: true });

try {
  const payloadFile = 'app-payload.bin';
  const stagedPayload = join(stageDir, payloadFile);
  copyFileSync(sourceAsar, stagedPayload);

  const runtimeSrc = join(rootDir, 'resources', 'runtime');
  const runtimeDest = join(stageDir, 'runtime');
  for (const name of ['SilveriumRuntime.asi', 'winmm.dll']) {
    const file = join(runtimeSrc, name);
    if (existsSync(file)) {
      mkdirSync(runtimeDest, { recursive: true });
      copyFileSync(file, join(runtimeDest, name));
    }
  }

  const asarSha256 = createHash('sha256')
    .update(readFileSync(stagedPayload))
    .digest('hex')
    .toLowerCase();

  const manifest = {
    version,
    electronVersion,
    payloadFile,
    asarSha256,
    createdAt: new Date().toISOString(),
  };
  writeFileSync(join(stageDir, 'update-manifest.json'), JSON.stringify(manifest, null, 2), 'utf-8');

  const legacyZip = join(releaseDir, `silverium-hot-update-${version}.zip`);
  rmSync(legacyZip, { force: true });

  const outZip = join(releaseDir, `silverium-bundle-${version}.zip`);
  rmSync(outZip, { force: true });
  execFileSync(path7za, ['a', '-tzip', outZip, '*'], {
    cwd: stageDir,
    windowsHide: true,
    stdio: 'pipe',
  });

  const kb = Math.round(statSync(outZip).size / 1024);
  console.log(`[hot-update] Built ${outZip} (${kb} KB, Electron ${electronVersion})`);
} finally {
  rmSync(stageDir, { recursive: true, force: true });
}
