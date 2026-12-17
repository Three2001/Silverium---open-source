import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import type {
  ModInspectionData,
  ModSubmeshPreview,
  ModTextureEntry,
} from '../../src/shared/types';
import { loadConfig, loadLibraryDb, toMediaUrl } from './storage';

const MAX_TOTAL_TRIS = 120000;
const MAX_SUBMESHES = 24;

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

// ===================== UNIFIED OUTFIT NORMALIZER =====================
// Scales all outfit pieces together using a shared bounding box so Head, Hair,
// Jacket, Skirt, and Shoes stay in their proper positions relative to each other.

function normalizeSubmeshesTogether(submeshes: ModSubmeshPreview[]): ModSubmeshPreview[] {
  if (submeshes.length === 0) return submeshes;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (const m of submeshes) {
    const p = m.positions;
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i], y = p[i + 1], z = p[i + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
  }

  if (!Number.isFinite(minX)) return submeshes;

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 0.0001);
  const scale = 1.9 / span;

  for (const m of submeshes) {
    const p = m.positions;
    for (let i = 0; i < p.length; i += 3) {
      p[i] = (p[i] - cx) * scale;
      p[i + 1] = (p[i + 1] - cy) * scale;
      p[i + 2] = (p[i + 2] - cz) * scale;
    }
  }
  return submeshes;
}

function computeFlatVertexNormals(positions: number[], indices: number[]): number[] {
  const normals = new Array<number>(positions.length).fill(0);
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const i0 = indices[i] * 3;
    const i1 = indices[i + 1] * 3;
    const i2 = indices[i + 2] * 3;
    const ux = positions[i1] - positions[i0];
    const uy = positions[i1 + 1] - positions[i0 + 1];
    const uz = positions[i1 + 2] - positions[i0 + 2];
    const vx = positions[i2] - positions[i0];
    const vy = positions[i2 + 1] - positions[i0 + 1];
    const vz = positions[i2 + 2] - positions[i0 + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    normals[i0] += nx; normals[i0 + 1] += ny; normals[i0 + 2] += nz;
    normals[i1] += nx; normals[i1 + 1] += ny; normals[i1 + 2] += nz;
    normals[i2] += nx; normals[i2 + 1] += ny; normals[i2 + 2] += nz;
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= len;
    normals[i + 1] /= len;
    normals[i + 2] /= len;
  }
  return normals;
}

// ===================== NATIVE .GLB (glTF 2.0) & .OBJ OUTFIT PARSERS =====================

interface GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
}

interface GltfBufferView {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride?: number;
}

function parseGlbFile(filePath: string, currentTris: number): ModSubmeshPreview[] {
  let buf: Buffer;
  try {
    buf = fs.readFileSync(filePath);
  } catch {
    return [];
  }
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) return []; // 'glTF'

  let offset = 12;
  let jsonStr = '';
  let binChunk: Buffer | null = null;

  while (offset + 8 <= buf.length) {
    const chunkLen = buf.readUInt32LE(offset);
    const chunkType = buf.readUInt32LE(offset + 4);
    offset += 8;
    if (offset + chunkLen > buf.length) break;
    if (chunkType === 0x4e4f534a) {
      jsonStr = buf.toString('utf-8', offset, offset + chunkLen);
    } else if (chunkType === 0x004e4942) {
      binChunk = buf.subarray(offset, offset + chunkLen);
    }
    offset += chunkLen;
  }

  if (!jsonStr || !binChunk) return [];

  let doc: {
    meshes?: Array<{
      name?: string;
      primitives?: Array<{
        attributes?: Record<string, number>;
        indices?: number;
        mode?: number;
      }>;
    }>;
    accessors?: GltfAccessor[];
    bufferViews?: GltfBufferView[];
  };

  try {
    doc = JSON.parse(jsonStr);
  } catch {
    return [];
  }

  const meshes = doc.meshes || [];
  const accessors = doc.accessors || [];
  const views = doc.bufferViews || [];
  const out: ModSubmeshPreview[] = [];
  let totalTris = currentTris;

  for (let mi = 0; mi < meshes.length; mi++) {
    const mesh = meshes[mi];
    const prims = mesh.primitives || [];
    for (let pi = 0; pi < prims.length; pi++) {
      if (out.length >= MAX_SUBMESHES || totalTris >= MAX_TOTAL_TRIS) break;
      const prim = prims[pi];
      if (prim.mode !== undefined && prim.mode !== 4) continue; // TRIANGLES only
      const posAccIdx = prim.attributes?.POSITION;
      if (posAccIdx === undefined) continue;

      const posAcc = accessors[posAccIdx];
      if (!posAcc || posAcc.componentType !== 5126 || posAcc.type !== 'VEC3') continue;
      const posView = posAcc.bufferView !== undefined ? views[posAcc.bufferView] : undefined;
      if (!posView) continue;

      const vertCount = posAcc.count;
      if (vertCount < 3 || vertCount > 200000) continue;

      const posStride = posView.byteStride || 12;
      const posBase = (posView.byteOffset || 0) + (posAcc.byteOffset || 0);
      if (posBase + (vertCount - 1) * posStride + 12 > binChunk.length) continue;

      const positions: number[] = new Array(vertCount * 3);
      for (let v = 0; v < vertCount; v++) {
        const o = posBase + v * posStride;
        positions[v * 3] = binChunk.readFloatLE(o);
        positions[v * 3 + 1] = binChunk.readFloatLE(o + 4);
        positions[v * 3 + 2] = binChunk.readFloatLE(o + 8);
      }

      let indices: number[] = [];
      if (prim.indices !== undefined && accessors[prim.indices]) {
        const idxAcc = accessors[prim.indices];
        const idxView = idxAcc.bufferView !== undefined ? views[idxAcc.bufferView] : undefined;
        if (idxView) {
          const idxBase = (idxView.byteOffset || 0) + (idxAcc.byteOffset || 0);
          const maxIdxCount = Math.min(idxAcc.count, (MAX_TOTAL_TRIS - totalTris) * 3);
          const usable = maxIdxCount - (maxIdxCount % 3);
          for (let i = 0; i < usable; i++) {
            let val = 0;
            if (idxAcc.componentType === 5121) val = binChunk.readUInt8(idxBase + i);
            else if (idxAcc.componentType === 5123) val = binChunk.readUInt16LE(idxBase + i * 2);
            else if (idxAcc.componentType === 5125) val = binChunk.readUInt32LE(idxBase + i * 4);
            if (val < vertCount) indices.push(val);
          }
        }
      } else {
        const usable = Math.min(vertCount, (MAX_TOTAL_TRIS - totalTris) * 3);
        for (let i = 0; i < usable - (usable % 3); i++) indices.push(i);
      }

      if (indices.length < 3) continue;

      let normals: number[] = [];
      const normAccIdx = prim.attributes?.NORMAL;
      if (normAccIdx !== undefined && accessors[normAccIdx]?.componentType === 5126) {
        const normAcc = accessors[normAccIdx];
        const normView = normAcc.bufferView !== undefined ? views[normAcc.bufferView] : undefined;
        if (normView && normAcc.count === vertCount) {
          const nStride = normView.byteStride || 12;
          const nBase = (normView.byteOffset || 0) + (normAcc.byteOffset || 0);
          if (nBase + (vertCount - 1) * nStride + 12 <= binChunk.length) {
            normals = new Array(vertCount * 3);
            for (let v = 0; v < vertCount; v++) {
              const o = nBase + v * nStride;
              normals[v * 3] = binChunk.readFloatLE(o);
              normals[v * 3 + 1] = binChunk.readFloatLE(o + 4);
              normals[v * 3 + 2] = binChunk.readFloatLE(o + 8);
            }
          }
        }
      }
      if (normals.length !== positions.length) {
        normals = computeFlatVertexNormals(positions, indices);
      }

      const triCount = Math.floor(indices.length / 3);
      totalTris += triCount;
      const baseLabel = mesh.name || path.basename(filePath, path.extname(filePath)) || `Piece_${mi + 1}`;
      out.push({
        name: prims.length > 1 ? `${baseLabel}_${pi + 1}` : baseLabel,
        vertexCount: vertCount,
        triangleCount: triCount,
        positions,
        normals,
        indices,
      });
    }
  }

  return out;
}

function parseObjFile(filePath: string, currentTris: number): ModSubmeshPreview[] {
  let raw = '';
  try {
    raw = fs.readFileSync(filePath, 'utf-8');
  } catch {
    return [];
  }

  const globalVerts: Array<[number, number, number]> = [];
  const groups = new Map<string, Array<[number, number, number]>>();
  let currentGroup = path.basename(filePath, path.extname(filePath)) || 'Outfit';

  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    if (t.startsWith('v ')) {
      const parts = t.split(/\s+/);
      globalVerts.push([
        Number.parseFloat(parts[1]) || 0,
        Number.parseFloat(parts[2]) || 0,
        Number.parseFloat(parts[3]) || 0,
      ]);
    } else if (t.startsWith('o ') || t.startsWith('g ')) {
      const name = t.slice(2).trim();
      if (name) currentGroup = name;
    } else if (t.startsWith('f ')) {
      const parts = t.slice(2).trim().split(/\s+/);
      if (parts.length < 3) continue;
      const faceIdx = parts.map((tok) => {
        const vIdx = Number.parseInt(tok.split('/')[0], 10);
        return vIdx < 0 ? globalVerts.length + vIdx : vIdx - 1;
      });
      let list = groups.get(currentGroup);
      if (!list) {
        list = [];
        groups.set(currentGroup, list);
      }
      for (let i = 1; i + 1 < faceIdx.length; i++) {
        list.push([faceIdx[0], faceIdx[i], faceIdx[i + 1]]);
      }
    }
  }

  const out: ModSubmeshPreview[] = [];
  let totalTris = currentTris;

  for (const [groupName, tris] of groups.entries()) {
    if (out.length >= MAX_SUBMESHES || totalTris >= MAX_TOTAL_TRIS) break;
    const maxTris = Math.min(tris.length, MAX_TOTAL_TRIS - totalTris);
    if (maxTris < 1) continue;

    const positions: number[] = [];
    const indices: number[] = [];
    const remap = new Map<number, number>();

    for (let t = 0; t < maxTris; t++) {
      const tri = tris[t];
      if (
        !globalVerts[tri[0]] ||
        !globalVerts[tri[1]] ||
        !globalVerts[tri[2]]
      ) {
        continue;
      }
      for (const gi of tri) {
        let li = remap.get(gi);
        if (li === undefined) {
          li = positions.length / 3;
          const gv = globalVerts[gi];
          positions.push(gv[0], gv[1], gv[2]);
          remap.set(gi, li);
        }
        indices.push(li);
      }
    }

    if (indices.length < 3) continue;
    const normals = computeFlatVertexNormals(positions, indices);
    const triCount = Math.floor(indices.length / 3);
    totalTris += triCount;
    out.push({
      name: groupName,
      vertexCount: positions.length / 3,
      triangleCount: triCount,
      positions,
      normals,
      indices,
    });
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
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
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
  const r = (((c >> 11) & 0x1f) * 255) / 31;
  const g = (((c >> 5) & 0x3f) * 255) / 63;
  const b = ((c & 0x1f) * 255) / 31;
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
            ? [
                Math.round((2 * r0 + r1) / 3),
                Math.round((2 * g0 + g1) / 3),
                Math.round((2 * b0 + b1) / 3),
                255,
              ]
            : [
                Math.round((r0 + r1) / 2),
                Math.round((g0 + g1) / 2),
                Math.round((b0 + b1) / 2),
                255,
              ],
          c0 > c1 || format !== 'DXT1'
            ? [
                Math.round((r0 + 2 * r1) / 3),
                Math.round((g0 + 2 * g1) / 3),
                Math.round((b0 + 2 * b1) / 3),
                255,
              ]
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

function parseSubmeshesFromIni(iniFiles: string[], currentTris: number): ModSubmeshPreview[] {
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
      (/\.(vb|buf)$/i.test(r.filePath) && /position|vb0/i.test(r.name + path.basename(r.filePath)))
  );
  const ibResources = resources.filter(
    (r) => /\.ib$/i.test(r.filePath) || (r.format && /R(16|32)_UINT/i.test(r.format))
  );

  const submeshes: ModSubmeshPreview[] = [];
  let totalTris = currentTris;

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
    if (vertCount < 3 || vertCount > 180000) continue;

    const vbStem = path
      .basename(vb.filePath)
      .replace(/Position|VB0|\.[^.]+$/gi, '')
      .toLowerCase();
    const matchedIb =
      ibResources.find((ib) => path.basename(ib.filePath).toLowerCase().includes(vbStem)) ||
      ibResources[submeshes.length];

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

    if (indices.length < 3) {
      const maxVerts = Math.min(vertCount, (MAX_TOTAL_TRIS - totalTris) * 3);
      const usable = maxVerts - (maxVerts % 3);
      for (let i = 0; i < usable; i++) indices.push(i);
    }

    if (indices.length < 3) continue;

    const positions: number[] = [];
    const normals: number[] = [];

    for (let v = 0; v < vertCount; v++) {
      const off = v * stride;
      const x = vbBuf.readFloatLE(off);
      const y = vbBuf.readFloatLE(off + 4);
      const z = vbBuf.readFloatLE(off + 8);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        positions.push(0, 0, 0);
      } else {
        positions.push(x, y, z);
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

      const headLen = Math.min(stat.size, 192 * 1024);
      const headBuf = Buffer.alloc(headLen);
      fs.readSync(fd, headBuf, 0, headLen, 0);
      chunks.push(headBuf.toString('latin1'));

      if (stat.size > headLen) {
        const tailLen = Math.min(stat.size - headLen, 768 * 1024);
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
            if (found.size >= 250) break;
          }
        }
      }
    } catch {
      // ignore unreadable pak
    }
    if (found.size >= 250) break;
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
      galleryImages: mod?.thumbnailUrl ? [mod.thumbnailUrl] : [],
      previewSource: 'procedural',
    };
  }

  const allFiles = getAllFiles(mod.sourcePath, 5);
  let totalSizeBytes = 0;
  const files: ModInspectionData['files'] = [];
  const textures: ModTextureEntry[] = [];
  const galleryImages: string[] = [];
  const iniFiles: string[] = [];
  const pakFiles: string[] = [];
  const glbFiles: string[] = [];
  const objFiles: string[] = [];

  if (mod.thumbnailUrl) {
    galleryImages.push(mod.thumbnailUrl);
  }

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
    } else if (ext === '.glb') {
      glbFiles.push(fullPath);
    } else if (ext === '.obj') {
      objFiles.push(fullPath);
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
      ext === '.png' ||
      ext === '.jpg' ||
      ext === '.jpeg' ||
      ext === '.webp' ||
      ext === '.svg'
    ) {
      const mediaUrl = toMediaUrl(fullPath);
      if (!galleryImages.includes(mediaUrl) && galleryImages.length < 16) {
        galleryImages.push(mediaUrl);
      }
      if (textures.length < 24) {
        textures.push({
          name: path.basename(fullPath),
          relPath,
          ext,
          sizeBytes,
          format: ext.slice(1).toUpperCase(),
          previewDataUrl: mediaUrl,
        });
      }
    }
  }

  const rawMeshes: ModSubmeshPreview[] = [];
  let runningTris = 0;

  for (const glb of glbFiles) {
    const parsed = parseGlbFile(glb, runningTris);
    for (const m of parsed) runningTris += m.triangleCount;
    rawMeshes.push(...parsed);
  }
  for (const obj of objFiles) {
    if (runningTris >= MAX_TOTAL_TRIS) break;
    const parsed = parseObjFile(obj, runningTris);
    for (const m of parsed) runningTris += m.triangleCount;
    rawMeshes.push(...parsed);
  }
  if (iniFiles.length > 0 && runningTris < MAX_TOTAL_TRIS) {
    const parsed = parseSubmeshesFromIni(iniFiles, runningTris);
    rawMeshes.push(...parsed);
  }

  const meshes = normalizeSubmeshesTogether(rawMeshes);
  const { pakMountPoint, pakAssetPaths } = scanPakAssetPaths(pakFiles);
  const iniConstants = extractIniConstants(mod.sourcePath, iniFiles);

  const previewSource: ModInspectionData['previewSource'] =
    meshes.length > 0
      ? glbFiles.length > 0 || objFiles.length > 0
        ? 'ue5-skeletal-mesh'
        : 'xxmi-buffers'
      : 'procedural';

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
    galleryImages,
    previewSource,
  };
}