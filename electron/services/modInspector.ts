import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import type {
  ModInspectionData,
  ModSubmeshPreview,
  ModTextureEntry,
} from '../../src/shared/types';
import { loadConfig, loadLibraryDb, toMediaUrl } from './storage';

const MAX_TOTAL_TRIS = 25000;
const MAX_SUBMESHES = 8;

function getAllFiles(dirPath: string, maxDepth = 5, depth = 0): string[] {
  if (!fs.existsSync(dirPath) || depth > maxDepth) return [];
  const out: string[] = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const e of entries) {
    const full = path.join(dirPath, e.name);
    if (e.isDirectory()) {
      out.push(...getAllFiles(full, maxDepth, depth + 1));
    } else if (e.isFile()) {
      out.push(full);
    }
  }
  return out;
}

// ===================== PURE-JS PNG ENCODER (ZERO NATIVE DEPS) =====================

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaToPngDataUrl(width: number, height: number, rgba: Uint8Array): string {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(
      raw,
      y * (stride + 1) + 1
    );
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });
  const png = Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

// ===================== PURE-JS DDS DECODER (DXT1 / DXT3 / DXT5 / RGBA8) =====================

function rgb565ToRgb(c: number): [number, number, number] {
  const r = ((c >> 11) & 0x1f) * 255 / 31;
  const g = ((c >> 5) & 0x3f) * 255 / 63;
  const b = (c & 0x1f) * 255 / 31;
  return [Math.round(r), Math.round(g), Math.round(b)];
}

function decodeDdsToPreview(
  filePath: string
): { width?: number; height?: number; format?: string; previewDataUrl?: string } {
  let buf: Buffer;
  try {
    buf = fs.readFileSync(filePath);
  } catch {
    return {};
  }
  if (buf.length < 128 || buf.toString('ascii', 0, 4) !== 'DDS ') {
    return {};
  }

  const height = buf.readUInt32LE(12);
  const width = buf.readUInt32LE(16);
  const pfFlags = buf.readUInt32LE(80);
  const fourCC = buf.toString('ascii', 84, 88);
  const rgbBitCount = buf.readUInt32LE(88);

  if (!width || !height || width > 8192 || height > 8192) {
    return { width, height, format: fourCC.trim() || 'DDS' };
  }

  let format = (pfFlags & 0x4) !== 0 ? fourCC.trim() : `RGB${rgbBitCount}`;
  let dataOffset = 128;

  if (format === 'DX10' && buf.length >= 148) {
    const dxgiFormat = buf.readUInt32LE(128);
    dataOffset = 148;
    if (dxgiFormat === 71 || dxgiFormat === 72) format = 'DXT1';
    else if (dxgiFormat === 74 || dxgiFormat === 75) format = 'DXT3';
    else if (dxgiFormat === 77 || dxgiFormat === 78) format = 'DXT5';
    else if (dxgiFormat === 28 || dxgiFormat === 29) format = 'RGBA8';
    else if (dxgiFormat === 87 || dxgiFormat === 91) format = 'BGRA8';
    else return { width, height, format: `DXGI_${dxgiFormat}` };
  }

  const fullRgba = new Uint8Array(width * height * 4);

  if (format === 'DXT1' || format === 'DXT3' || format === 'DXT5') {
    const blockBytes = format === 'DXT1' ? 8 : 16;
    const bw = Math.max(1, Math.ceil(width / 4));
    const bh = Math.max(1, Math.ceil(height / 4));
    if (buf.length < dataOffset + bw * bh * blockBytes) {
      return { width, height, format };
    }

    let ptr = dataOffset;
    for (let by = 0; by < bh; by++) {
      for (let bx = 0; bx < bw; bx++) {
        const alphas = new Uint8Array(16).fill(255);

        if (format === 'DXT3') {
          for (let i = 0; i < 8; i++) {
            const byteVal = buf[ptr + i];
            alphas[i * 2] = (byteVal & 0x0f) * 17;
            alphas[i * 2 + 1] = ((byteVal >> 4) & 0x0f) * 17;
          }
          ptr += 8;
        } else if (format === 'DXT5') {
          const a0 = buf[ptr];
          const a1 = buf[ptr + 1];
          const palette = new Uint8Array(8);
          palette[0] = a0;
          palette[1] = a1;
          if (a0 > a1) {
            for (let k = 1; k <= 6; k++) {
              palette[k + 1] = Math.round(((7 - k) * a0 + k * a1) / 7);
            }
          } else {
            for (let k = 1; k <= 4; k++) {
              palette[k + 1] = Math.round(((5 - k) * a0 + k * a1) / 5);
            }
            palette[6] = 0;
            palette[7] = 255;
          }
          // 48 bits of 3-bit alpha indices
          const lo = buf.readUInt32LE(ptr + 2);
          const hi = buf.readUInt16LE(ptr + 6);
          for (let i = 0; i < 16; i++) {
            const bitPos = i * 3;
            let idx: number;
            if (bitPos <= 29) {
              idx = (lo >>> bitPos) & 0x7;
            } else if (bitPos === 30) {
              idx = ((lo >>> 30) & 0x3) | ((hi & 0x1) << 2);
            } else {
              idx = (hi >>> (bitPos - 32)) & 0x7;
            }
            alphas[i] = palette[idx];
          }
          ptr += 8;
        }

        const c0 = buf.readUInt16LE(ptr);
        const c1 = buf.readUInt16LE(ptr + 2);
        const bits = buf.readUInt32LE(ptr + 4);
        ptr += 8;

        const [r0, g0, b0] = rgb565ToRgb(c0);
        const [r1, g1, b1] = rgb565ToRgb(c1);
        const colors: Array<[number, number, number, number]> = [
          [r0, g0, b0, 255],
          [r1, g1, b1, 255],
          c0 > c1 || format !== 'DXT1'
            ? [Math.round((2 * r0 + r1) / 3), Math.round((2 * g0 + g1) / 3), Math.round((2 * b0 + b1) / 3), 255]
            : [Math.round((r0 + r1) / 2), Math.round((g0 + g1) / 2), Math.round((b0 + b1) / 2), 255],
          c0 > c1 || format !== 'DXT1'
            ? [Math.round((r0 + 2 * r1) / 3), Math.round((g0 + 2 * g1) / 3), Math.round((b0 + 2 * b1) / 3), 255]
            : [0, 0, 0, 0],
        ];

        for (let py = 0; py < 4; py++) {
          const y = by * 4 + py;
          if (y >= height) continue;
          for (let px = 0; px < 4; px++) {
            const x = bx * 4 + px;
            if (x >= width) continue;
            const i = py * 4 + px;
            const code = (bits >>> (i * 2)) & 0x3;
            const [r, g, b, ca] = colors[code];
            const outIdx = (y * width + x) * 4;
            fullRgba[outIdx] = r;
            fullRgba[outIdx + 1] = g;
            fullRgba[outIdx + 2] = b;
            fullRgba[outIdx + 3] = format === 'DXT1' ? ca : alphas[i];
          }
        }
      }
    }
  } else if (rgbBitCount === 32 || format === 'RGBA8' || format === 'BGRA8') {
    if (buf.length < dataOffset + width * height * 4) {
      return { width, height, format };
    }
    const rMask = buf.readUInt32LE(92);
    const isBgra = format === 'BGRA8' || rMask === 0x00ff0000;
    for (let i = 0; i < width * height; i++) {
      const s = dataOffset + i * 4;
      const d = i * 4;
      fullRgba[d] = isBgra ? buf[s + 2] : buf[s];
      fullRgba[d + 1] = buf[s + 1];
      fullRgba[d + 2] = isBgra ? buf[s] : buf[s + 2];
      fullRgba[d + 3] = buf[s + 3];
    }
    format = isBgra ? 'BGRA8' : 'RGBA8';
  } else {
    return { width, height, format };
  }

  // Downsample to max 512x512 for fast UI rendering
  const maxDim = 512;
  let outW = width;
  let outH = height;
  let outRgba = fullRgba;
  if (width > maxDim || height > maxDim) {
    const scale = Math.min(maxDim / width, maxDim / height);
    outW = Math.max(1, Math.round(width * scale));
    outH = Math.max(1, Math.round(height * scale));
    outRgba = new Uint8Array(outW * outH * 4);
    for (let y = 0; y < outH; y++) {
      const sy = Math.min(height - 1, Math.floor((y / outH) * height));
      for (let x = 0; x < outW; x++) {
        const sx = Math.min(width - 1, Math.floor((x / outW) * width));
        const si = (sy * width + sx) * 4;
        const di = (y * outW + x) * 4;
        outRgba[di] = fullRgba[si];
        outRgba[di + 1] = fullRgba[si + 1];
        outRgba[di + 2] = fullRgba[si + 2];
        outRgba[di + 3] = fullRgba[si + 3];
      }
    }
  }

  return {
    width,
    height,
    format,
    previewDataUrl: encodeRgbaToPngDataUrl(outW, outH, outRgba),
  };
}

// ===================== XXMI .INI + .IB/.VB/.BUF MESH PARSER =====================

interface IniResourceSpec {
  name: string;
  filePath: string;
  stride?: number;
  format?: string;
}

function parseSubmeshesFromIni(modDir: string, iniFiles: string[]): ModSubmeshPreview[] {
  const resources: IniResourceSpec[] = [];

  for (const iniFile of iniFiles) {
    let raw: string;
    try {
      raw = fs.readFileSync(iniFile, 'utf-8');
    } catch {
      continue;
    }
    const iniDir = path.dirname(iniFile);
    const lines = raw.split(/\r?\n/);
    let current: { name: string; filename?: string; stride?: number; format?: string } | null = null;

    const flush = () => {
      if (current && current.filename) {
        const abs = path.resolve(iniDir, current.filename);
        if (fs.existsSync(abs)) {
          resources.push({
            name: current.name,
            filePath: abs,
            stride: current.stride,
            format: current.format,
          });
        }
      }
      current = null;
    };

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith(';')) continue;
      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        flush();
        const sec = trimmed.slice(1, -1).trim();
        if (/^resource/i.test(sec)) {
          current = { name: sec };
        }
        continue;
      }
      if (!current) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const k = trimmed.slice(0, eq).trim().toLowerCase();
      const v = trimmed.slice(eq + 1).trim();
      if (k === 'filename') current.filename = v;
      else if (k === 'stride') current.stride = Number.parseInt(v, 10) || undefined;
      else if (k === 'format') current.format = v;
    }
    flush();
  }

  const vbResources = resources.filter(
    (r) =>
      (r.stride && r.stride >= 12) ||
      /\.(vb|buf)$/i.test(r.filePath) && /position|vb0/i.test(r.name + path.basename(r.filePath))
  );
  const ibResources = resources.filter(
    (r) =>
      /\.ib$/i.test(r.filePath) ||
      (r.format && /R(16|32)_UINT/i.test(r.format))
  );

  const submeshes: ModSubmeshPreview[] = [];
  let totalTris = 0;

  for (const vb of vbResources) {
    if (submeshes.length >= MAX_SUBMESHES || totalTris >= MAX_TOTAL_TRIS) break;
    const stride = vb.stride && vb.stride >= 12 ? vb.stride : 40;
    let vbBuf: Buffer;
    try {
      vbBuf = fs.readFileSync(vb.filePath);
    } catch {
      continue;
    }
    const vertCount = Math.floor(vbBuf.length / stride);
    if (vertCount < 3 || vertCount > 150000) continue;

    // Pair with matching IB if available
    const vbStem = path.basename(vb.filePath).replace(/Position|VB0|\.[^.]+$/gi, '').toLowerCase();
    const matchedIb =
      ibResources.find((ib) =>
        path.basename(ib.filePath).toLowerCase().includes(vbStem)
      ) || ibResources[submeshes.length];

    let indices: number[] = [];
    if (matchedIb) {
      try {
        const ibBuf = fs.readFileSync(matchedIb.filePath);
        const is16 = /R16_UINT/i.test(matchedIb.format || '');
        const elemSize = is16 ? 2 : 4;
        const count = Math.floor(ibBuf.length / elemSize);
        const maxIndices = Math.min(count, (MAX_TOTAL_TRIS - totalTris) * 3);
        const usable = maxIndices - (maxIndices % 3);
        for (let i = 0; i < usable; i++) {
          const idx = is16 ? ibBuf.readUInt16LE(i * 2) : ibBuf.readUInt32LE(i * 4);
          if (idx < vertCount) indices.push(idx);
          else {
            indices = [];
            break;
          }
        }
      } catch {
        indices = [];
      }
    }

    // Fallback sequential triangles if no valid IB paired
    if (indices.length < 3) {
      const maxVerts = Math.min(vertCount, (MAX_TOTAL_TRIS - totalTris) * 3);
      const usable = maxVerts - (maxVerts % 3);
      for (let i = 0; i < usable; i++) indices.push(i);
    }

    if (indices.length < 3) continue;

    const positions: number[] = [];
    const normals: number[] = [];
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

    for (let v = 0; v < vertCount; v++) {
      const off = v * stride;
      const x = vbBuf.readFloatLE(off);
      const y = vbBuf.readFloatLE(off + 4);
      const z = vbBuf.readFloatLE(off + 8);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        positions.push(0, 0, 0);
      } else {
        positions.push(x, y, z);
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (z < minZ) minZ = z;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        if (z > maxZ) maxZ = z;
      }

      if (stride >= 24) {
        const nx = vbBuf.readFloatLE(off + 12);
        const ny = vbBuf.readFloatLE(off + 16);
        const nz = vbBuf.readFloatLE(off + 20);
        if (Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz)) {
          normals.push(nx, ny, nz);
        } else {
          normals.push(0, 1, 0);
        }
      } else {
        normals.push(0, 1, 0);
      }
    }

    // Normalize into [-1, 1] bounding sphere for clean turntable framing
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const cz = (minZ + maxZ) / 2;
    const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 0.0001);
    const scale = 2 / span;
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] = (positions[i] - cx) * scale;
      positions[i + 1] = (positions[i + 1] - cy) * scale;
      positions[i + 2] = (positions[i + 2] - cz) * scale;
    }

    const triCount = Math.floor(indices.length / 3);
    totalTris += triCount;
    submeshes.push({
      name: vb.name.replace(/^Resource/i, '') || path.basename(vb.filePath),
      vertexCount: vertCount,
      triangleCount: triCount,
      positions,
      normals,
      indices,
    });
  }

  return submeshes;
}

// ===================== UE5 .PAK / .UTOC ASSET PATH SCANNER =====================

function scanPakAssetPaths(pakFiles: string[]): {
  pakMountPoint?: string;
  pakAssetPaths: string[];
} {
  const found = new Set<string>();
  let mountPoint: string | undefined;

  for (const filePath of pakFiles) {
    try {
      const stat = fs.statSync(filePath);
      const fd = fs.openSync(filePath, 'r');
      const chunks: string[] = [];

      // Read first 128KB and last 512KB (UE5 pak index sits at the tail)
      const headLen = Math.min(stat.size, 128 * 1024);
      const headBuf = Buffer.alloc(headLen);
      fs.readSync(fd, headBuf, 0, headLen, 0);
      chunks.push(headBuf.toString('latin1'));

      if (stat.size > headLen) {
        const tailLen = Math.min(stat.size - headLen, 512 * 1024);
        const tailBuf = Buffer.alloc(tailLen);
        fs.readSync(fd, tailBuf, 0, tailLen, stat.size - tailLen);
        chunks.push(tailBuf.toString('latin1'));
      }
      fs.closeSync(fd);

      const combined = chunks.join('\n');

      if (!mountPoint) {
        const mpMatch = combined.match(/(\.\.\/\.\.\/\.\.\/[A-Za-z0-9_/-]{2,80}\/)/);
        if (mpMatch) mountPoint = mpMatch[1];
      }

      const matches = combined.match(
        /(?:\/Game\/|SilverPalace\/Content\/|Engine\/)[A-Za-z0-9_/.-]{3,160}/g
      );
      if (matches) {
        for (const m of matches) {
          const clean = m.replace(/[\x00-\x1f]+/g, '').trim();
          if (clean.length >= 6) {
            found.add(clean);
            if (found.size >= 200) break;
          }
        }
      }
    } catch {
      // ignore unreadable pak
    }
    if (found.size >= 200) break;
  }

  return {
    pakMountPoint: mountPoint,
    pakAssetPaths: Array.from(found).sort(),
  };
}

// ===================== [CONSTANTS] EXTRACTOR =====================

function extractIniConstants(
  modDir: string,
  iniFiles: string[]
): ModInspectionData['iniConstants'] {
  const results: ModInspectionData['iniConstants'] = [];

  for (const iniFile of iniFiles) {
    let raw: string;
    try {
      raw = fs.readFileSync(iniFile, 'utf-8');
    } catch {
      continue;
    }
    const rel = path.relative(modDir, iniFile).replace(/\\/g, '/');
    const lines = raw.split(/\r?\n/);

    const constants = new Map<string, string>();
    const optionsMap = new Map<string, { options: string[]; sectionHint?: string }>();

    let currentSection = '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith(';')) continue;
      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        currentSection = trimmed.slice(1, -1).trim();
        continue;
      }

      if (currentSection.toLowerCase() === 'constants') {
        const m = trimmed.match(/(\$[A-Za-z0-9_]+)\s*=\s*(.+)$/);
        if (m) {
          constants.set(m[1], m[2].trim());
        }
      } else if (/^key/i.test(currentSection)) {
        const m = trimmed.match(/^(\$[A-Za-z0-9_]+)\s*=\s*(.+)$/);
        if (m) {
          const opts = m[2]
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          if (opts.length > 0) {
            optionsMap.set(m[1], { options: opts, sectionHint: currentSection });
          }
        }
      }
    }

    for (const [name, currentValue] of constants.entries()) {
      const hint = optionsMap.get(name);
      results.push({
        fileRelPath: rel,
        name,
        currentValue,
        options: hint?.options || ['0', '1'],
        sectionHint: hint?.sectionHint,
      });
    }
  }

  return results;
}

export async function inspectModAssets(modId: string): Promise<ModInspectionData> {
  const cfg = loadConfig();
  const db = loadLibraryDb(cfg);
  const mod = db.mods.find((m) => m.id === modId);

  if (!mod || !fs.existsSync(mod.sourcePath)) {
    return {
      modId,
      modName: mod?.name || 'Silverium Showcase Preview',
      format: mod?.format || 'unknown',
      totalFiles: 0,
      totalSizeBytes: 0,
      files: [],
      meshes: [],
      textures: [],
      pakAssetPaths: [],
      shaderHashes: mod?.shaderHashes || [],
      iniConstants: [],
    };
  }

  const allFiles = getAllFiles(mod.sourcePath, 5);
  let totalSizeBytes = 0;
  const files: ModInspectionData['files'] = [];
  const textures: ModTextureEntry[] = [];
  const iniFiles: string[] = [];
  const pakFiles: string[] = [];

  for (const fullPath of allFiles) {
    let sizeBytes = 0;
    try {
      sizeBytes = fs.statSync(fullPath).size;
    } catch {
      // ignore
    }
    totalSizeBytes += sizeBytes;
    const relPath = path.relative(mod.sourcePath, fullPath).replace(/\\/g, '/');
    const ext = path.extname(fullPath).toLowerCase();
    files.push({ relPath, sizeBytes, ext });

    if (ext === '.ini') {
      iniFiles.push(fullPath);
    } else if (ext === '.pak' || ext === '.utoc') {
      pakFiles.push(fullPath);
    } else if (ext === '.dds' && textures.length < 24) {
      const decoded = decodeDdsToPreview(fullPath);
      textures.push({
        name: path.basename(fullPath),
        relPath,
        ext,
        sizeBytes,
        width: decoded.width,
        height: decoded.height,
        format: decoded.format || 'DDS',
        previewDataUrl: decoded.previewDataUrl,
      });
    } else if (
      (ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp' || ext === '.svg') &&
      textures.length < 24
    ) {
      textures.push({
        name: path.basename(fullPath),
        relPath,
        ext,
        sizeBytes,
        format: ext.slice(1).toUpperCase(),
        previewDataUrl: toMediaUrl(fullPath),
      });
    }
  }

  const meshes = parseSubmeshesFromIni(mod.sourcePath, iniFiles);
  const { pakMountPoint, pakAssetPaths } = scanPakAssetPaths(pakFiles);
  const iniConstants = extractIniConstants(mod.sourcePath, iniFiles);

  return {
    modId: mod.id,
    modName: mod.name,
    format: mod.format,
    totalFiles: files.length,
    totalSizeBytes,
    files: files.slice(0, 250),
    meshes,
    textures,
    pakMountPoint,
    pakAssetPaths,
    shaderHashes: mod.shaderHashes || [],
    iniConstants,
  };
}
