import * as fs from 'node:fs';
import * as path from 'node:path';

const TOC_MAGIC = '-==--==--==--==-';

const TOC_VERSION_NAMES = {
  1: 'Initial',
  2: 'DirectoryIndex',
  3: 'PartitionSize (UE4.27/5.0)',
  4: 'PerfectHash (UE5.0)',
  5: 'PerfectHashWithOverflow (UE5.1–5.3)',
  6: 'OnDemandMetaData (UE5.4)',
  7: 'RemovedOnDemandMetaData (UE5.4.4/5.5)',
  8: 'ReplaceIoChunkHashWithIoHash (UE5.5+)',
};

function findGameRoot(cliArg) {
  if (cliArg && fs.existsSync(cliArg)) return cliArg;
  const appData = process.env.APPDATA || '';
  const cfgCandidates = [
    path.join(appData, 'silverium', 'config.json'),
    path.join(appData, 'Silverium', 'config.json'),
  ];
  for (const cfgPath of cfgCandidates) {
    if (!fs.existsSync(cfgPath)) continue;
    try {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
      if (cfg.win64PluginsPath && fs.existsSync(cfg.win64PluginsPath)) {
        // SilverPalace\Binaries\Win64 -> GameRoot
        return path.resolve(cfg.win64PluginsPath, '..', '..', '..');
      }
      if (cfg.shippingExePath && fs.existsSync(cfg.shippingExePath)) {
        return path.resolve(path.dirname(cfg.shippingExePath), '..', '..', '..');
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function findFilesRecursive(dir, maxDepth, predicate, depth = 0) {
  if (!fs.existsSync(dir) || depth > maxDepth) return [];
  const out = [];
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      out.push(...findFilesRecursive(full, maxDepth, predicate, depth + 1));
    } else if (e.isFile() && predicate(e.name, full)) {
      out.push(full);
    }
  }
  return out;
}

function detectUeVersionFromExe(exePath) {
  if (!exePath || !fs.existsSync(exePath)) return 'Shipping EXE not found';
  const fd = fs.openSync(exePath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    const chunkSize = 16 * 1024 * 1024;
    const buf = Buffer.alloc(Math.min(chunkSize, stat.size));
    // Scan .rdata section region (typically in middle/upper half of UE5 shipping binary)
    const results = new Set();
    for (let pos = 0; pos < stat.size; pos += chunkSize - 512) {
      const bytesRead = fs.readSync(fd, buf, 0, Math.min(buf.length, stat.size - pos), pos);
      const slice = buf.subarray(0, bytesRead);
      // UTF-16LE search for "++UE5+Release-" or "5.4." / "5.5."
      const utf16 = slice.toString('utf16le');
      const m1 = utf16.match(/\+\+UE5\+Release-[0-9.]+/g);
      if (m1) m1.forEach((x) => results.add(x));
      const ascii = slice.toString('latin1');
      const m2 = ascii.match(/\+\+UE5\+Release-[0-9.]+/g);
      if (m2) m2.forEach((x) => results.add(x));
      if (results.size > 0) break;
    }
    return results.size > 0 ? Array.from(results).join(', ') : 'Custom / Stripped Version String';
  } finally {
    fs.closeSync(fd);
  }
}

function inspectUtoc(utocPath) {
  const fd = fs.openSync(utocPath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    const header = Buffer.alloc(144);
    fs.readSync(fd, header, 0, 144, 0);

    const magic = header.subarray(0, 16).toString('ascii');
    if (magic !== TOC_MAGIC) {
      return { file: path.basename(utocPath), valid: false, reason: 'Bad magic' };
    }

    const version = header.readUInt8(16);
    const headerSize = header.readUInt32LE(20);
    const entryCount = header.readUInt32LE(24);
    const compBlockCount = header.readUInt32LE(28);
    const compBlockEntrySize = header.readUInt32LE(32);
    const compMethodCount = header.readUInt32LE(36);
    const compMethodLen = header.readUInt32LE(40);
    const compBlockSize = header.readUInt32LE(44);
    const dirIndexSize = header.readUInt32LE(48);
    const partitionCount = header.readUInt32LE(52);
    const containerId = header.readBigUInt64LE(56).toString(16);
    const keyGuidHex = header.subarray(64, 80).toString('hex').toUpperCase();
    const flags = header.readUInt8(80);
    const perfectHashSeedsCount = header.readUInt32LE(84);
    const chunksWithoutPerfectHashCount = header.readUInt32LE(96);

    const flagNames = [];
    if (flags & 0x01) flagNames.push('Compressed');
    if (flags & 0x02) flagNames.push('Encrypted');
    if (flags & 0x04) flagNames.push('Signed');
    if (flags & 0x08) flagNames.push('Indexed');
    if (flags & 0x10) flagNames.push('OnDemand');

    // Compute exact offset to CompressionMethods table
    let offset = headerSize;
    offset += entryCount * 12; // ChunkIds
    offset += entryCount * 10; // OffsetAndLengths
    if (version >= 5) {
      offset += perfectHashSeedsCount * 4;
      offset += chunksWithoutPerfectHashCount * 4;
    }
    offset += compBlockCount * compBlockEntrySize;

    const methods = [];
    if (compMethodCount > 0 && compMethodLen > 0 && offset + compMethodCount * compMethodLen <= stat.size) {
      const methodBuf = Buffer.alloc(compMethodCount * compMethodLen);
      fs.readSync(fd, methodBuf, 0, methodBuf.length, offset);
      for (let i = 0; i < compMethodCount; i++) {
        const raw = methodBuf
          .subarray(i * compMethodLen, (i + 1) * compMethodLen)
          .toString('ascii')
          .replace(/\0+$/, '');
        if (raw) methods.push(raw);
      }
      offset += methodBuf.length;
    }

    // Advance past Signatures if Signed flag is set
    if (flags & 0x04 && offset + 4 <= stat.size) {
      const sigSizeBuf = Buffer.alloc(4);
      fs.readSync(fd, sigSizeBuf, 0, 4, offset);
      const hashSize = sigSizeBuf.readInt32LE(0);
      if (hashSize > 0 && hashSize < 4096) {
        offset += 4 + hashSize * 2 + compBlockCount * 20;
      }
    }

    // Peek at DirectoryIndex mount point to verify plaintext vs AES
    let mountPointPreview = 'N/A (No DirectoryIndex)';
    if ((flags & 0x08) && dirIndexSize >= 16 && offset + 64 <= stat.size) {
      const dirPeek = Buffer.alloc(64);
      fs.readSync(fd, dirPeek, 0, 64, offset);
      const strLen = dirPeek.readInt32LE(0);
      if (strLen > 0 && strLen < 48) {
        const str = dirPeek.subarray(4, 4 + strLen - 1).toString('ascii');
        if (/^[\x20-\x7e]+$/.test(str)) {
          mountPointPreview = `PLAINTEXT ("${str}")`;
        } else {
          mountPointPreview = 'AES-ENCRYPTED (High-entropy bytes)';
        }
      } else {
        mountPointPreview = 'AES-ENCRYPTED (Scrambled length header)';
      }
    }

    return {
      file: path.basename(utocPath),
      sizeMB: (stat.size / (1024 * 1024)).toFixed(2),
      version: `${version} — ${TOC_VERSION_NAMES[version] || 'Unknown'}`,
      entries: entryCount,
      compBlockSize,
      partitions: partitionCount,
      containerId: `0x${containerId}`,
      flags: flagNames.join(' | ') || 'None',
      encryptionGuid: keyGuidHex === '00000000000000000000000000000000' ? 'ZERO (None)' : keyGuidHex,
      compressionMethods: methods.length > 0 ? methods.join(', ') : 'Uncompressed',
      directoryIndex: mountPointPreview,
    };
  } finally {
    fs.closeSync(fd);
  }
}

const root = findGameRoot(process.argv[2]);
console.log('=== SILVERIUM STUDIO PHASE 1 RECON ===');
if (!root) {
  console.error('Could not auto-detect game root. Run: node recon-paks.mjs "D:\\Path\\To\\Silver Palace"');
  process.exit(1);
}
console.log('Game Root:', root);

const shippingExes = findFilesRecursive(root, 4, (n) => /shipping\.exe$/i.test(n));
const shippingExe = shippingExes[0];
console.log('Shipping EXE:', shippingExe || 'Not found');
if (shippingExe) {
  console.log('Detected UE5 Build:', detectUeVersionFromExe(shippingExe));
}

const oodleDlls = findFilesRecursive(root, 5, (n) => /^oo2core.*\.dll$/i.test(n));
console.log('Oodle DLLs:', oodleDlls.length ? oodleDlls : 'None found in game tree');

const utocFiles = findFilesRecursive(root, 5, (n, full) =>
  n.toLowerCase().endsWith('.utoc') && !full.toLowerCase().includes('silveriummods')
);
console.log(`\nFound ${utocFiles.length} vanilla .utoc container(s):`);
for (const u of utocFiles.slice(0, 12)) {
  console.log(inspectUtoc(u));
}
if (utocFiles.length > 12) {
  console.log(`... (${utocFiles.length - 12} additional .utoc containers omitted)`);
}