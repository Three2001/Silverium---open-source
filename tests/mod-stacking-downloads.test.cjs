const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');

function loadTsModule(relPath) {
  const absPath = path.resolve(__dirname, '..', relPath);
  const built = esbuild.buildSync({
    entryPoints: [absPath],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['electron', '7zip-bin', 'node-unrar-js', 'chokidar'],
  });
  const mod = { exports: {} };
  const electronStub = {
    app: {
      isPackaged: false,
      getPath: () => os.tmpdir(),
      getAppPath: () => path.resolve(__dirname, '..'),
    },
    shell: {
      openExternal: async () => {},
      openPath: async () => '',
    },
  };
  const customRequire = (id) => {
    if (id === 'electron') return electronStub;
    return require(id);
  };
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', built.outputFiles[0].text);
  fn(customRequire, mod, mod.exports, absPath, path.dirname(absPath));
  return mod.exports;
}

const modMgr = loadTsModule('electron/services/modManager.ts');
const fastDl = loadTsModule('electron/services/fastDownload.ts');

function withTmp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'silverium-stack-dl-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function writeSyntheticUtoc(filePath, entries) {
  const hdrSize = 144;
  const buf = Buffer.alloc(hdrSize + entries.length * 12, 0);
  buf.write('-==--==--==--==-', 0, 'ascii');
  buf.writeUInt32LE(hdrSize, 0x14);
  buf.writeUInt32LE(entries.length, 0x18);
  entries.forEach((e, idx) => {
    const off = hdrSize + idx * 12;
    buf.writeBigUInt64LE(BigInt(e.id), off);
    buf[off + 11] = e.type;
  });
  fs.writeFileSync(filePath, buf);
}

function makeMod(overrides) {
  return {
    id: overrides.id,
    name: overrides.name || overrides.id,
    folderName: overrides.folderName || overrides.id,
    sourcePath: overrides.sourcePath,
    characterId: overrides.characterId || 'firtho',
    category: overrides.category || 'characters',
    format: overrides.format || 'ue5-pak',
    enabled: overrides.enabled ?? true,
    suspendedByMode: false,
    favorite: false,
    locked: false,
    allowStack: overrides.allowStack,
    sizeBytes: 1024,
    tags: [],
    shaderHashes: [],
    iniKeybinds: [],
    hasBackup: false,
    installedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

test('readModPakChunkIdsSync skips directory index chunks (type 6) and doModsOverlapOnCharacter respects disjoint sets and allowStack', () => {
  withTmp((tmp) => {
    const dirA = path.join(tmp, 'firtho-look');
    const dirB = path.join(tmp, 'firtho-vfx');
    const dirC = path.join(tmp, 'firtho-look-alt');
    fs.mkdirSync(dirA, { recursive: true });
    fs.mkdirSync(dirB, { recursive: true });
    fs.mkdirSync(dirC, { recursive: true });

    // Shared type-6 directory index chunk must NOT trigger a false overlap.
    writeSyntheticUtoc(path.join(dirA, 'Look_999_P.utoc'), [
      { id: 0x1111n, type: 1 },
      { id: 0x9999n, type: 6 },
    ]);
    writeSyntheticUtoc(path.join(dirB, 'Vfx_999_P.utoc'), [
      { id: 0x2222n, type: 1 },
      { id: 0x9999n, type: 6 },
    ]);
    writeSyntheticUtoc(path.join(dirC, 'LookAlt_999_P.utoc'), [
      { id: 0x1111n, type: 1 },
      { id: 0x3333n, type: 1 },
    ]);

    const idsA = modMgr.readModPakChunkIdsSync(dirA);
    assert.deepEqual([...idsA], ['1111']);

    const modA = makeMod({ id: 'a', sourcePath: dirA });
    const modB = makeMod({ id: 'b', sourcePath: dirB });
    const modC = makeMod({ id: 'c', sourcePath: dirC });
    const modCStack = makeMod({ id: 'c2', sourcePath: dirC, allowStack: true });

    assert.equal(modMgr.doModsOverlapOnCharacter(modA, modB), false);
    assert.equal(modMgr.doModsOverlapOnCharacter(modA, modC), true);
    assert.equal(modMgr.doModsOverlapOnCharacter(modA, modCStack), false);

    // Disjoint Firtho look + VFX produce zero same-character clashes.
    const disjointClashes = modMgr.computeClashes([modA, modB]);
    assert.equal(
      disjointClashes.some((c) => c.reason === 'same-character'),
      false
    );

    // Overlapping Firtho look + alt look produce a same-character clash.
    const overlapClashes = modMgr.computeClashes([modA, modC]);
    assert.equal(
      overlapClashes.some((c) => c.reason === 'same-character'),
      true
    );

    // Setting allowStack clears the same-character clash.
    const stackedClashes = modMgr.computeClashes([modA, modCStack]);
    assert.equal(
      stackedClashes.some((c) => c.reason === 'same-character'),
      false
    );
  });
});

test('downloadFileFast uses parallel byte ranges when supported and falls back cleanly on non-Range servers', async () => {
  const payload = crypto.randomBytes(10 * 1024 * 1024 + 137);
  const expectedSha = crypto.createHash('sha256').update(payload).digest('hex');

  const server = http.createServer((req, res) => {
    const isNoRange = req.url === '/no-range';
    if (req.method === 'HEAD') {
      res.writeHead(200, {
        'Content-Length': String(payload.length),
        ...(isNoRange ? {} : { 'Accept-Ranges': 'bytes' }),
      });
      res.end();
      return;
    }

    const range = req.headers.range;
    if (!isNoRange && range && /^bytes=\d+-\d+$/.test(range)) {
      const [s, e] = range.slice(6).split('-').map((n) => Number.parseInt(n, 10));
      const slice = payload.subarray(s, e + 1);
      res.writeHead(206, {
        'Content-Type': 'application/octet-stream',
        'Content-Range': `bytes ${s}-${e}/${payload.length}`,
        'Content-Length': String(slice.length),
        'Accept-Ranges': 'bytes',
      });
      res.end(slice);
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(payload.length),
    });
    res.end(payload);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'silverium-fastdl-'));
  try {
    const parallelPath = path.join(tmp, 'parallel.bin');
    const resParallel = await fastDl.downloadFileFast({
      url: `${baseUrl}/range`,
      destPath: parallelPath,
    });
    assert.equal(resParallel.usedParallelRanges, true);
    assert.equal(resParallel.totalBytes, payload.length);
    const actualParallelSha = crypto
      .createHash('sha256')
      .update(fs.readFileSync(parallelPath))
      .digest('hex');
    assert.equal(actualParallelSha, expectedSha);

    const fallbackPath = path.join(tmp, 'fallback.bin');
    const resFallback = await fastDl.downloadFileFast({
      url: `${baseUrl}/no-range`,
      destPath: fallbackPath,
    });
    assert.equal(resFallback.usedParallelRanges, false);
    assert.equal(resFallback.totalBytes, payload.length);
    const actualFallbackSha = crypto
      .createHash('sha256')
      .update(fs.readFileSync(fallbackPath))
      .digest('hex');
    assert.equal(actualFallbackSha, expectedSha);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
