import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Camera,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  FileCode2,
  Image as ImageIcon,
  Layers,
  Loader2,
  Package,
  RefreshCw,
  RotateCcw,
  Sliders,
  Upload,
  Wrench,
  X,
  ZoomIn,
} from 'lucide-react';
import type {
  ModFixReport,
  ModInspectionData,
  ModItem,
  ModSubmeshPreview,
  ModTextureEntry,
} from '../../../shared/types';
import { useApp } from '../../state/AppContext';

type ViewerTab = 'stage3d' | 'textures' | 'manifest';
type ShadingMode = 'lit' | 'cel' | 'wireframe' | 'normals';
type ChannelFilter = 'RGB' | 'R' | 'G' | 'B' | 'A';

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function computeNormals(positions: number[], indices: number[]): number[] {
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

function normalizeMeshesTogether(meshes: ModSubmeshPreview[]): ModSubmeshPreview[] {
  if (meshes.length === 0) return meshes;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const m of meshes) {
    for (let i = 0; i < m.positions.length; i += 3) {
      const x = m.positions[i], y = m.positions[i + 1], z = m.positions[i + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z;
      if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z;
    }
  }
  if (!Number.isFinite(minX)) return meshes;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 0.0001);
  const scale = 1.9 / span;
  return meshes.map((m) => {
    const pos = m.positions.slice();
    for (let i = 0; i < pos.length; i += 3) {
      pos[i] = (pos[i] - cx) * scale;
      pos[i + 1] = (pos[i + 1] - cy) * scale;
      pos[i + 2] = (pos[i + 2] - cz) * scale;
    }
    return { ...m, positions: pos };
  });
}

// Client-side .glb / .obj loader for instant Blender outfit previewing
async function parseModelFileInBrowser(file: File): Promise<ModSubmeshPreview[]> {
  const ext = file.name.split('.').pop()?.toLowerCase();
  if (ext === 'glb') {
    const ab = await file.arrayBuffer();
    const dv = new DataView(ab);
    if (ab.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) return [];
    let offset = 12;
    let jsonStr = '';
    let binStart = 0;
    let binLen = 0;
    while (offset + 8 <= ab.byteLength) {
      const cLen = dv.getUint32(offset, true);
      const cType = dv.getUint32(offset + 4, true);
      offset += 8;
      if (offset + cLen > ab.byteLength) break;
      if (cType === 0x4e4f534a) {
        jsonStr = new TextDecoder().decode(new Uint8Array(ab, offset, cLen));
      } else if (cType === 0x004e4942) {
        binStart = offset;
        binLen = cLen;
      }
      offset += cLen;
    }
    if (!jsonStr || !binLen) return [];
    const doc = JSON.parse(jsonStr) as {
      meshes?: Array<{
        name?: string;
        primitives?: Array<{ attributes?: Record<string, number>; indices?: number; mode?: number }>;
      }>;
      accessors?: Array<{ bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string }>;
      bufferViews?: Array<{ byteOffset?: number; byteLength: number; byteStride?: number }>;
    };
    const out: ModSubmeshPreview[] = [];
    const accessors = doc.accessors || [];
    const views = doc.bufferViews || [];
    for (let mi = 0; mi < (doc.meshes || []).length; mi++) {
      const mesh = doc.meshes![mi];
      const prims = mesh.primitives || [];
      for (let pi = 0; pi < prims.length; pi++) {
        const prim = prims[pi];
        if (prim.mode !== undefined && prim.mode !== 4) continue;
        const posAcc = prim.attributes?.POSITION !== undefined ? accessors[prim.attributes.POSITION] : undefined;
        if (!posAcc || posAcc.componentType !== 5126 || posAcc.type !== 'VEC3') continue;
        const posView = posAcc.bufferView !== undefined ? views[posAcc.bufferView] : undefined;
        if (!posView) continue;
        const vCount = posAcc.count;
        const pStride = posView.byteStride || 12;
        const pBase = binStart + (posView.byteOffset || 0) + (posAcc.byteOffset || 0);
        const positions: number[] = new Array(vCount * 3);
        for (let v = 0; v < vCount; v++) {
          const o = pBase + v * pStride;
          positions[v * 3] = dv.getFloat32(o, true);
          positions[v * 3 + 1] = dv.getFloat32(o + 4, true);
          positions[v * 3 + 2] = dv.getFloat32(o + 8, true);
        }
        const indices: number[] = [];
        if (prim.indices !== undefined && accessors[prim.indices]) {
          const iAcc = accessors[prim.indices];
          const iView = iAcc.bufferView !== undefined ? views[iAcc.bufferView] : undefined;
          if (iView) {
            const iBase = binStart + (iView.byteOffset || 0) + (iAcc.byteOffset || 0);
            for (let i = 0; i < iAcc.count; i++) {
              let idx = 0;
              if (iAcc.componentType === 5121) idx = dv.getUint8(iBase + i);
              else if (iAcc.componentType === 5123) idx = dv.getUint16(iBase + i * 2, true);
              else if (iAcc.componentType === 5125) idx = dv.getUint32(iBase + i * 4, true);
              if (idx < vCount) indices.push(idx);
            }
          }
        } else {
          for (let i = 0; i < vCount - (vCount % 3); i++) indices.push(i);
        }
        if (indices.length < 3) continue;
        let normals: number[] = [];
        const nAcc = prim.attributes?.NORMAL !== undefined ? accessors[prim.attributes.NORMAL] : undefined;
        if (nAcc && nAcc.componentType === 5126 && nAcc.count === vCount && nAcc.bufferView !== undefined) {
          const nView = views[nAcc.bufferView];
          if (nView) {
            const nStride = nView.byteStride || 12;
            const nBase = binStart + (nView.byteOffset || 0) + (nAcc.byteOffset || 0);
            normals = new Array(vCount * 3);
            for (let v = 0; v < vCount; v++) {
              const o = nBase + v * nStride;
              normals[v * 3] = dv.getFloat32(o, true);
              normals[v * 3 + 1] = dv.getFloat32(o + 4, true);
              normals[v * 3 + 2] = dv.getFloat32(o + 8, true);
            }
          }
        }
        if (normals.length !== positions.length) {
          normals = computeNormals(positions, indices);
        }
        const label = mesh.name || file.name.replace(/\.[^.]+$/, '') || `Piece_${mi + 1}`;
        out.push({
          name: prims.length > 1 ? `${label}_${pi + 1}` : label,
          vertexCount: vCount,
          triangleCount: Math.floor(indices.length / 3),
          positions,
          normals,
          indices,
        });
      }
    }
    return normalizeMeshesTogether(out);
  }

  if (ext === 'obj') {
    const text = await file.text();
    const gVerts: Array<[number, number, number]> = [];
    const groups = new Map<string, Array<[number, number, number]>>();
    let curGroup = file.name.replace(/\.[^.]+$/, '') || 'Outfit';
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      if (t.startsWith('v ')) {
        const p = t.split(/\s+/);
        gVerts.push([parseFloat(p[1]) || 0, parseFloat(p[2]) || 0, parseFloat(p[3]) || 0]);
      } else if (t.startsWith('o ') || t.startsWith('g ')) {
        const n = t.slice(2).trim();
        if (n) curGroup = n;
      } else if (t.startsWith('f ')) {
        const p = t.slice(2).trim().split(/\s+/);
        if (p.length < 3) continue;
        const fIdx = p.map((tok) => {
          const vi = parseInt(tok.split('/')[0], 10);
          return vi < 0 ? gVerts.length + vi : vi - 1;
        });
        const list = groups.get(curGroup) || [];
        for (let i = 1; i + 1 < fIdx.length; i++) list.push([fIdx[0], fIdx[i], fIdx[i + 1]]);
        groups.set(curGroup, list);
      }
    }
    const out: ModSubmeshPreview[] = [];
    for (const [name, tris] of groups.entries()) {
      const positions: number[] = [];
      const indices: number[] = [];
      const remap = new Map<number, number>();
      for (const tri of tris) {
        if (!gVerts[tri[0]] || !gVerts[tri[1]] || !gVerts[tri[2]]) continue;
        for (const gi of tri) {
          let li = remap.get(gi);
          if (li === undefined) {
            li = positions.length / 3;
            positions.push(gVerts[gi][0], gVerts[gi][1], gVerts[gi][2]);
            remap.set(gi, li);
          }
          indices.push(li);
        }
      }
      if (indices.length < 3) continue;
      out.push({
        name,
        vertexCount: positions.length / 3,
        triangleCount: Math.floor(indices.length / 3),
        positions,
        normals: computeNormals(positions, indices),
        indices,
      });
    }
    return normalizeMeshesTogether(out);
  }

  return [];
}

// ===================== HARDWARE WEBGL 3D SHADERS =====================

const VERT_SRC = `
attribute vec3 aPos;
attribute vec3 aNorm;
uniform mat4 uProj;
uniform float uYaw;
uniform float uPitch;
uniform float uDist;
uniform vec2 uPan;
varying vec3 vNorm;
varying vec3 vViewPos;

void main() {
  float cy = cos(uYaw), sy = sin(uYaw);
  float cp = cos(uPitch), sp = sin(uPitch);

  vec3 p1 = vec3(aPos.x * cy - aPos.z * sy, aPos.y, aPos.x * sy + aPos.z * cy);
  vec3 p2 = vec3(p1.x + uPan.x, p1.y * cp - p1.z * sp + uPan.y, p1.y * sp + p1.z * cp - uDist);

  vec3 n1 = vec3(aNorm.x * cy - aNorm.z * sy, aNorm.y, aNorm.x * sy + aNorm.z * cy);
  vec3 n2 = vec3(n1.x, n1.y * cp - n1.z * sp, n1.y * sp + n1.z * cp);

  vNorm = normalize(n2);
  vViewPos = p2;
  gl_Position = uProj * vec4(p2, 1.0);
}
`;

const FRAG_SRC = `
precision mediump float;
varying vec3 vNorm;
varying vec3 vViewPos;
uniform int uMode;
uniform vec3 uBaseColor;

void main() {
  if (uMode == 2) {
    gl_FragColor = vec4(0.90, 0.76, 0.48, 0.85);
    return;
  }
  vec3 n = normalize(vNorm);
  if (!gl_FrontFacing) n = -n;

  if (uMode == 3) {
    gl_FragColor = vec4(n * 0.5 + 0.5, 1.0);
    return;
  }

  vec3 lKey = normalize(vec3(0.45, 0.65, 0.61));
  vec3 lRim = normalize(vec3(-0.65, 0.30, -0.70));
  vec3 viewDir = normalize(-vViewPos);

  float ndl = max(dot(n, lKey), 0.0);
  if (uMode == 1) {
    // Anime Cel-Shaded Banding
    ndl = ndl > 0.55 ? 0.96 : (ndl > 0.2 ? 0.62 : 0.32);
  }
  float rim = pow(1.0 - max(dot(n, viewDir), 0.0), 2.6) * 0.38;
  float fill = max(dot(n, lRim), 0.0) * 0.22;

  vec3 col = uBaseColor * (0.28 + ndl * 0.74 + fill) + vec3(0.90, 0.78, 0.52) * rim;
  gl_FragColor = vec4(col, 1.0);
}
`;

function makePerspective(fovRad: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1.0 / Math.tan(fovRad / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

const PIECE_PALETTE: Array<[number, number, number]> = [
  [0.84, 0.87, 0.95],
  [0.89, 0.76, 0.49],
  [0.72, 0.78, 0.92],
  [0.92, 0.84, 0.74],
  [0.68, 0.84, 0.88],
];

export function ModViewerModal({
  mod,
  onClose,
}: {
  mod: ModItem | null;
  onClose: () => void;
}) {
  const { refreshLibrary, notify, t } = useApp();

  const [activeTab, setActiveTab] = useState<ViewerTab>('stage3d');
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<ModInspectionData | null>(null);
  const [importedMeshes, setImportedMeshes] = useState<ModSubmeshPreview[] | null>(null);
  const [selectedGalleryIdx, setSelectedGalleryIdx] = useState(0);

  // 3D Stage State
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const modelInputRef = useRef<HTMLInputElement | null>(null);
  const [shading, setShading] = useState<ShadingMode>('cel');
  const [autoRotate, setAutoRotate] = useState(true);
  const [hiddenSubmeshes, setHiddenSubmeshes] = useState<Set<string>>(new Set());
  const [savingThumb, setSavingThumb] = useState(false);

  const cameraRef = useRef({
    yaw: 0.45,
    pitch: 0.16,
    distance: 2.65,
    panX: 0,
    panY: 0,
  });
  const dragRef = useRef({ active: false, button: 0, lastX: 0, lastY: 0 });

  // Texture Inspector State
  const [selectedTexIdx, setSelectedTexIdx] = useState(0);
  const [texZoom, setTexZoom] = useState(100);
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>('RGB');
  const texCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Auto-Fixer & Constants State
  const [fixing, setFixing] = useState(false);
  const [fixReport, setFixReport] = useState<ModFixReport | null>(null);
  const [updatingConst, setUpdatingConst] = useState<string | null>(null);

  const loadInspection = useCallback(async () => {
    if (!mod) return;
    setLoading(true);
    setFixReport(null);
    setImportedMeshes(null);
    setHiddenSubmeshes(new Set());
    setSelectedTexIdx(0);
    setSelectedGalleryIdx(0);

    try {
      const res = await window.silverium.inspectModAssets(mod.id);
      setData(res);
    } catch {
      setData({
        modId: mod.id,
        modName: mod.name,
        format: mod.format,
        totalFiles: 0,
        totalSizeBytes: mod.sizeBytes || 0,
        files: [],
        meshes: [],
        textures: [],
        pakAssetPaths: [],
        shaderHashes: mod.shaderHashes || [],
        iniConstants: [],
        galleryImages: mod.thumbnailUrl ? [mod.thumbnailUrl] : [],
      });
    } finally {
      setLoading(false);
    }
  }, [mod]);

  useEffect(() => {
    if (mod) {
      setActiveTab('stage3d');
      void loadInspection();
    }
  }, [mod, loadInspection]);

  useEffect(() => {
    if (!mod) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mod, onClose]);

  const activeMeshes = useMemo<ModSubmeshPreview[]>(() => {
    if (importedMeshes && importedMeshes.length > 0) return importedMeshes;
    return data?.meshes ?? [];
  }, [importedMeshes, data?.meshes]);

  const hasReal3dMesh = activeMeshes.length > 0;
  const galleryImages = useMemo(() => {
    const list = data?.galleryImages ? [...data.galleryImages] : [];
    if (mod?.thumbnailUrl && !list.includes(mod.thumbnailUrl)) {
      list.unshift(mod.thumbnailUrl);
    }
    return list;
  }, [data?.galleryImages, mod?.thumbnailUrl]);

  const stats = useMemo(() => {
    let vertices = 0;
    let triangles = 0;
    let visibleCount = 0;
    for (const m of activeMeshes) {
      if (!hiddenSubmeshes.has(m.name)) {
        vertices += m.vertexCount;
        triangles += m.triangleCount;
        visibleCount++;
      }
    }
    return { vertices, triangles, visibleCount, totalCount: activeMeshes.length };
  }, [activeMeshes, hiddenSubmeshes]);

  // WebGL 3D Outfit Render Loop
  useEffect(() => {
    if (!mod || activeTab !== 'stage3d' || !hasReal3dMesh) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext('webgl', {
      antialias: true,
      preserveDrawingBuffer: true,
      alpha: false,
    });
    if (!gl) return;

    const extUint = gl.getExtension('OES_element_index_uint');

    const compileShader = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compileShader(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return;

    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;

    const aPos = gl.getAttribLocation(prog, 'aPos');
    const aNorm = gl.getAttribLocation(prog, 'aNorm');
    const uProj = gl.getUniformLocation(prog, 'uProj');
    const uYaw = gl.getUniformLocation(prog, 'uYaw');
    const uPitch = gl.getUniformLocation(prog, 'uPitch');
    const uDist = gl.getUniformLocation(prog, 'uDist');
    const uPan = gl.getUniformLocation(prog, 'uPan');
    const uMode = gl.getUniformLocation(prog, 'uMode');
    const uBaseColor = gl.getUniformLocation(prog, 'uBaseColor');

    // Upload GPU buffers per outfit submesh
    const gpuMeshes = activeMeshes.map((m, idx) => {
      const posBuf = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m.positions), gl.STATIC_DRAW);

      const normBuf = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m.normals), gl.STATIC_DRAW);

      const use32 = Boolean(extUint && m.vertexCount > 65535);
      const triBuf = gl.createBuffer()!;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, triBuf);
      gl.bufferData(
        gl.ELEMENT_ARRAY_BUFFER,
        use32 ? new Uint32Array(m.indices) : new Uint16Array(m.indices),
        gl.STATIC_DRAW
      );

      // Wireframe edge buffer
      const lineIndices: number[] = [];
      for (let i = 0; i + 2 < m.indices.length; i += 3) {
        const a = m.indices[i], b = m.indices[i + 1], c = m.indices[i + 2];
        lineIndices.push(a, b, b, c, c, a);
      }
      const lineBuf = gl.createBuffer()!;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, lineBuf);
      gl.bufferData(
        gl.ELEMENT_ARRAY_BUFFER,
        use32 ? new Uint32Array(lineIndices) : new Uint16Array(lineIndices),
        gl.STATIC_DRAW
      );

      return {
        name: m.name,
        posBuf,
        normBuf,
        triBuf,
        triCount: m.indices.length,
        lineBuf,
        lineCount: lineIndices.length,
        indexType: use32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
        color: PIECE_PALETTE[idx % PIECE_PALETTE.length],
      };
    });

    // Turntable floor grid buffer
    const gridVerts: number[] = [];
    const gridNorms: number[] = [];
    for (let g = -4; g <= 4; g++) {
      const v = g * 0.3;
      gridVerts.push(v, -0.96, -1.2, v, -0.96, 1.2, -1.2, -0.96, v, 1.2, -0.96, v);
      for (let k = 0; k < 4; k++) gridNorms.push(0, 1, 0);
    }
    const gridPosBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, gridPosBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(gridVerts), gl.STATIC_DRAW);
    const gridNormBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, gridNormBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(gridNorms), gl.STATIC_DRAW);

    let rafId = 0;
    const render = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(320, Math.floor(rect.width * dpr));
      const h = Math.max(240, Math.floor(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      const cam = cameraRef.current;
      if (autoRotate && !dragRef.current.active) {
        cam.yaw += 0.0065;
      }

      gl.viewport(0, 0, w, h);
      gl.clearColor(0.04, 0.055, 0.11, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);

      gl.useProgram(prog);
      gl.uniformMatrix4fv(uProj, false, makePerspective(0.78, w / h, 0.08, 40.0));
      gl.uniform1f(uYaw, cam.yaw);
      gl.uniform1f(uPitch, cam.pitch);
      gl.uniform1f(uDist, cam.distance);
      gl.uniform2f(uPan, cam.panX * 0.003, -cam.panY * 0.003);

      // Draw subtle floor grid
      gl.bindBuffer(gl.ARRAY_BUFFER, gridPosBuf);
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, gridNormBuf);
      gl.enableVertexAttribArray(aNorm);
      gl.vertexAttribPointer(aNorm, 3, gl.FLOAT, false, 0, 0);
      gl.uniform1i(uMode, 2);
      gl.drawArrays(gl.LINES, 0, gridVerts.length / 3);

      const modeInt =
        shading === 'cel' ? 1 : shading === 'wireframe' ? 2 : shading === 'normals' ? 3 : 0;

      for (const gm of gpuMeshes) {
        if (hiddenSubmeshes.has(gm.name)) continue;

        gl.bindBuffer(gl.ARRAY_BUFFER, gm.posBuf);
        gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, gm.normBuf);
        gl.vertexAttribPointer(aNorm, 3, gl.FLOAT, false, 0, 0);

        if (shading === 'wireframe') {
          gl.uniform1i(uMode, 2);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gm.lineBuf);
          gl.drawElements(gl.LINES, gm.lineCount, gm.indexType, 0);
        } else {
          gl.uniform1i(uMode, modeInt);
          gl.uniform3f(uBaseColor, gm.color[0], gm.color[1], gm.color[2]);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gm.triBuf);
          gl.drawElements(gl.TRIANGLES, gm.triCount, gm.indexType, 0);
        }
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      for (const gm of gpuMeshes) {
        gl.deleteBuffer(gm.posBuf);
        gl.deleteBuffer(gm.normBuf);
        gl.deleteBuffer(gm.triBuf);
        gl.deleteBuffer(gm.lineBuf);
      }
      gl.deleteBuffer(gridPosBuf);
      gl.deleteBuffer(gridNormBuf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, [mod, activeTab, hasReal3dMesh, activeMeshes, hiddenSubmeshes, shading, autoRotate]);

  // Texture Channel Filter
  const selectedTexture: ModTextureEntry | undefined = data?.textures?.[selectedTexIdx];
  useEffect(() => {
    if (activeTab !== 'textures' || !selectedTexture?.previewDataUrl) return;
    const canvas = texCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      canvas.width = img.width;
      canvas.height = img.height;
      ctx.clearRect(0, 0, img.width, img.height);
      ctx.drawImage(img, 0, 0);

      if (channelFilter !== 'RGB') {
        const imgData = ctx.getImageData(0, 0, img.width, img.height);
        const d = imgData.data;
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
          if (channelFilter === 'R') {
            d[i] = r; d[i + 1] = 0; d[i + 2] = 0; d[i + 3] = 255;
          } else if (channelFilter === 'G') {
            d[i] = 0; d[i + 1] = g; d[i + 2] = 0; d[i + 3] = 255;
          } else if (channelFilter === 'B') {
            d[i] = 0; d[i + 1] = 0; d[i + 2] = b; d[i + 3] = 255;
          } else if (channelFilter === 'A') {
            d[i] = a; d[i + 1] = a; d[i + 2] = a; d[i + 3] = 255;
          }
        }
        ctx.putImageData(imgData, 0, 0);
      }
    };
    img.src = selectedTexture.previewDataUrl;
  }, [activeTab, selectedTexture, channelFilter]);

  if (!mod) return null;

  const handleLoadModelFile = async (file: File) => {
    try {
      const parsed = await parseModelFileInBrowser(file);
      if (parsed.length === 0) {
        notify(t('modals.viewer.toasts.noMeshesFound'), 'warning');
        return;
      }
      setImportedMeshes(parsed);
      setHiddenSubmeshes(new Set());
      setActiveTab('stage3d');
      notify(
        t('modals.viewer.toasts.loadedPieces', { count: parsed.length, fileName: file.name }),
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : t('modals.viewer.toasts.parseFailed'), 'error');
    }
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { active: true, button: e.button, lastX: e.clientX, lastY: e.clientY };
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.lastX;
    const dy = e.clientY - dragRef.current.lastY;
    dragRef.current.lastX = e.clientX;
    dragRef.current.lastY = e.clientY;

    if (dragRef.current.button === 2 || e.shiftKey) {
      cameraRef.current.panX += dx;
      cameraRef.current.panY += dy;
    } else {
      cameraRef.current.yaw += dx * 0.008;
      cameraRef.current.pitch = Math.max(
        -1.35,
        Math.min(1.35, cameraRef.current.pitch + dy * 0.008)
      );
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current.active = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleCanvasWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    cameraRef.current.distance = Math.max(
      1.1,
      Math.min(7.5, cameraRef.current.distance + e.deltaY * 0.0025)
    );
  };

  const handleResetCamera = () => {
    cameraRef.current = { yaw: 0.45, pitch: 0.16, distance: 2.65, panX: 0, panY: 0 };
  };

  const handleSaveStageThumb = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setSavingThumb(true);
    try {
      const dataUrl = canvas.toDataURL('image/png');
      await window.silverium.setModThumbnail(mod.id, dataUrl);
      await refreshLibrary();
      notify(t('modals.viewer.toasts.saved3dThumb', { name: mod.name }), 'success');
    } catch (err: unknown) {
      notify(
        err instanceof Error ? err.message : t('modals.viewer.toasts.saveThumbFailed'),
        'error'
      );
    } finally {
      setSavingThumb(false);
    }
  };

  const handleUseTextureAsThumb = async () => {
    if (!selectedTexture?.previewDataUrl) return;
    setSavingThumb(true);
    try {
      await window.silverium.setModThumbnail(mod.id, selectedTexture.previewDataUrl);
      await refreshLibrary();
      notify(t('modals.viewer.toasts.updatedThumb', { name: mod.name }), 'success');
    } catch (err: unknown) {
      notify(
        err instanceof Error ? err.message : t('modals.viewer.toasts.saveThumbFailed'),
        'error'
      );
    } finally {
      setSavingThumb(false);
    }
  };

  const handleRunAutoFix = async () => {
    setFixing(true);
    try {
      const report = await window.silverium.autoFixMod(mod.id);
      setFixReport(report);
      await refreshLibrary();
      await loadInspection();
      notify(
        report.summary || t('modals.viewer.toasts.repairCompleted'),
        report.fixedCount > 0 ? 'success' : 'info'
      );
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : t('modals.viewer.toasts.repairFailed'), 'error');
    } finally {
      setFixing(false);
    }
  };

  const handleSetConstant = async (fileRelPath: string, varName: string, value: string) => {
    const key = `${fileRelPath}:${varName}`;
    setUpdatingConst(key);
    try {
      await window.silverium.setModConstantValue({
        modId: mod.id,
        fileRelPath,
        varName,
        value,
      });
      await refreshLibrary();
      setData((prev) =>
        prev
          ? {
              ...prev,
              iniConstants: prev.iniConstants.map((c) =>
                c.fileRelPath === fileRelPath && c.name === varName
                  ? { ...c, currentValue: value }
                  : c
              ),
            }
          : prev
      );
      const cleanName = varName.startsWith('$') ? varName : `$${varName}`;
      notify(
        t('modals.viewer.toasts.updatedVariant', { name: cleanName, value }),
        'success'
      );
    } catch (err: unknown) {
      notify(
        err instanceof Error ? err.message : t('modals.viewer.toasts.updateVariantFailed'),
        'error'
      );
    } finally {
      setUpdatingConst(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#04060d]/85 backdrop-blur-md p-5"
      onClick={onClose}
    >
      <input
        ref={modelInputRef}
        type="file"
        accept=".glb,.obj"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleLoadModelFile(f);
          e.target.value = '';
        }}
      />

      <div
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f && /\.(glb|obj)$/i.test(f.name)) {
            void handleLoadModelFile(f);
          }
        }}
        className="relative flex h-[86vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-[#0d1122] border border-[#e5c17b]/30 shadow-[0_28px_90px_rgba(0,0,0,0.82)]"
      >
        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#dfe6f6]/10 bg-[#12172a]/95 px-6 py-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#e5c17b]/15 border border-[#e5c17b]/35 text-[#e5c17b]">
              <Box className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate font-serif text-lg font-semibold text-[#dfe6f6]">
                  {mod.name}
                </h2>
                <span className="rounded bg-[#e5c17b]/15 border border-[#e5c17b]/35 px-2 py-0.5 font-mono text-[10px] uppercase text-[#e5c17b]">
                  {mod.format}
                </span>
              </div>
              <p className="text-[11px] text-[#8f9bbd]">{t('modals.viewer.subtitle')}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => modelInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#161c34] border border-[#e5c17b]/35 px-3 py-1.5 text-xs font-semibold text-[#e5c17b] hover:bg-[#e5c17b]/15 transition"
              title={t('modals.viewer.loadModelTooltip')}
            >
              <Upload className="h-3.5 w-3.5" />
              {t('modals.viewer.loadModelBtn')}
            </button>

            {/* Tabs */}
            <div className="flex items-center gap-1 rounded-xl bg-[#090b14] border border-[#dfe6f6]/12 p-1">
              {(
                [
                  {
                    id: 'stage3d',
                    label: hasReal3dMesh
                      ? t('modals.viewer.tabStage3d')
                      : t('modals.viewer.tabOutfitPreview'),
                    icon: Box,
                  },
                  {
                    id: 'textures',
                    label: t('modals.viewer.tabTextures', {
                      count: data?.textures?.length ?? 0,
                    }),
                    icon: ImageIcon,
                  },
                  { id: 'manifest', label: t('modals.viewer.tabManifest'), icon: FileCode2 },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                      active
                        ? 'bg-[#e5c17b]/20 text-[#e5c17b] border border-[#e5c17b]/40'
                        : 'text-[#8f9bbd] hover:text-[#dfe6f6] border border-transparent'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label={t('modals.viewer.closeAria')}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1a223d]/80 border border-[#dfe6f6]/12 text-[#8f9bbd] hover:text-[#dfe6f6] hover:border-[#dfe6f6]/25 transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-hidden">
          {loading ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-xs text-[#8f9bbd]">
              <Loader2 className="h-7 w-7 animate-spin text-[#e5c17b]" />
              <span>{t('modals.viewer.loadingText')}</span>
            </div>
          ) : activeTab === 'stage3d' ? (
            hasReal3dMesh ? (
              <div className="flex h-full min-h-0">
                {/* Hardware WebGL 3D Outfit Canvas */}
                <div className="relative flex-1 min-w-0 bg-[#070912]">
                  <canvas
                    ref={canvasRef}
                    onPointerDown={handleCanvasPointerDown}
                    onPointerMove={handleCanvasPointerMove}
                    onPointerUp={handleCanvasPointerUp}
                    onWheel={handleCanvasWheel}
                    onContextMenu={(e) => e.preventDefault()}
                    className="h-full w-full cursor-grab active:cursor-grabbing block"
                  />

                  <div className="pointer-events-none absolute top-4 left-4 flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-[#090b14]/80 backdrop-blur-md border border-[#dfe6f6]/15 px-3 py-1 font-mono text-[11px] text-[#dfe6f6]">
                      {t('modals.viewer.statsBar', {
                        verts: stats.vertices.toLocaleString(),
                        tris: stats.triangles.toLocaleString(),
                        visible: stats.visibleCount,
                        total: stats.totalCount,
                      })}
                    </span>
                  </div>

                  <div className="pointer-events-none absolute bottom-4 left-4 rounded-lg bg-[#090b14]/75 backdrop-blur-md border border-[#dfe6f6]/10 px-3 py-1.5 text-[11px] text-[#8f9bbd]">
                    {t('modals.viewer.controlsHint')}
                  </div>

                  <div className="absolute bottom-4 right-4 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAutoRotate((v) => !v)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium backdrop-blur-md transition-all ${
                        autoRotate
                          ? 'bg-[#e5c17b]/20 border-[#e5c17b]/45 text-[#e5c17b]'
                          : 'bg-[#090b14]/80 border-[#dfe6f6]/15 text-[#8f9bbd] hover:text-[#dfe6f6]'
                      }`}
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${autoRotate ? 'animate-spin' : ''}`} />
                      {t('modals.viewer.turnBtn')}
                    </button>
                    <button
                      type="button"
                      onClick={handleResetCamera}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#090b14]/80 backdrop-blur-md border border-[#dfe6f6]/15 px-3 py-1.5 text-xs font-medium text-[#dfe6f6] hover:border-[#e5c17b]/40 hover:text-[#e5c17b] transition-colors"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      {t('modals.viewer.resetViewBtn')}
                    </button>
                  </div>
                </div>

                {/* Right Outfit Piece Toggler Sidebar */}
                <aside className="flex w-80 shrink-0 flex-col border-l border-[#dfe6f6]/10 bg-[#101528]/95 overflow-y-auto p-4 space-y-5">
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#e5c17b]">
                      <Sliders className="h-3.5 w-3.5" />
                      {t('modals.viewer.lightingTitle')}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          { id: 'cel', label: t('modals.viewer.shading.cel') },
                          { id: 'lit', label: t('modals.viewer.shading.lit') },
                          { id: 'wireframe', label: t('modals.viewer.shading.wireframe') },
                          { id: 'normals', label: t('modals.viewer.shading.normals') },
                        ] as const
                      ).map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => setShading(mode.id)}
                          className={`rounded-lg border px-2.5 py-2 text-xs font-medium transition-all ${
                            shading === mode.id
                              ? 'bg-[#e5c17b]/18 border-[#e5c17b]/50 text-[#e5c17b]'
                              : 'bg-[#090b14]/70 border-[#dfe6f6]/10 text-[#8f9bbd] hover:text-[#dfe6f6] hover:border-[#dfe6f6]/25'
                          }`}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Outfit Pieces Visibility Toggles */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#e5c17b]">
                        <Layers className="h-3.5 w-3.5" />
                        {t('modals.viewer.outfitPiecesTitle', {
                          visible: stats.visibleCount,
                          total: stats.totalCount,
                        })}
                      </div>
                      {hiddenSubmeshes.size > 0 && (
                        <button
                          type="button"
                          onClick={() => setHiddenSubmeshes(new Set())}
                          className="text-[11px] text-[#e5c17b] hover:underline"
                        >
                          {t('modals.viewer.showAllBtn')}
                        </button>
                      )}
                    </div>

                    <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                      {activeMeshes.map((mesh) => {
                        const isHidden = hiddenSubmeshes.has(mesh.name);
                        return (
                          <button
                            key={mesh.name}
                            type="button"
                            onClick={() => {
                              setHiddenSubmeshes((prev) => {
                                const next = new Set(prev);
                                if (next.has(mesh.name)) next.delete(mesh.name);
                                else next.add(mesh.name);
                                return next;
                              });
                            }}
                            className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-all ${
                              isHidden
                                ? 'bg-[#090b14]/45 border-[#dfe6f6]/8 text-[#647091]'
                                : 'bg-[#090b14]/80 border-[#dfe6f6]/15 text-[#dfe6f6] hover:border-[#e5c17b]/35'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className={`truncate font-medium ${isHidden ? 'line-through' : ''}`}>
                                {mesh.name}
                              </div>
                              <div className="text-[10px] text-[#8f9bbd] font-mono">
                                {t('modals.viewer.trisCount', {
                                  count: mesh.triangleCount.toLocaleString(),
                                })}
                              </div>
                            </div>
                            {isHidden ? (
                              <EyeOff className="h-3.5 w-3.5 shrink-0 text-[#647091]" />
                            ) : (
                              <Eye className="h-3.5 w-3.5 shrink-0 text-[#e5c17b]" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* INI Variant Constants */}
                  {data?.iniConstants && data.iniConstants.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#e5c17b]">
                        {t('modals.viewer.iniVariantsTitle', {
                          count: data.iniConstants.length,
                        })}
                      </div>
                      <div className="space-y-2.5">
                        {data.iniConstants.map((c) => {
                          const opts = c.options.length > 0 ? c.options : ['0', '1'];
                          const key = `${c.fileRelPath}:${c.name}`;
                          const isBusy = updatingConst === key;
                          return (
                            <div
                              key={key}
                              className="rounded-lg bg-[#090b14]/70 border border-[#dfe6f6]/10 p-2.5 space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="font-mono font-semibold text-[#e5c17b] truncate">
                                  {c.name}
                                </span>
                                <span className="text-[10px] text-[#8f9bbd] truncate">
                                  {c.sectionHint || c.fileRelPath}
                                </span>
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {opts.map((opt) => {
                                  const active = c.currentValue === opt;
                                  return (
                                    <button
                                      key={opt}
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => void handleSetConstant(c.fileRelPath, c.name, opt)}
                                      className={`rounded-md border px-2 py-0.5 font-mono text-[11px] transition-all ${
                                        active
                                          ? 'bg-[#e5c17b]/25 border-[#e5c17b]/60 text-[#e5c17b] font-semibold'
                                          : 'bg-[#12172a] border-[#dfe6f6]/12 text-[#8f9bbd] hover:text-[#dfe6f6]'
                                      }`}
                                    >
                                      {opt}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* UE5 Pak Asset Overrides (when present) */}
                  {data?.pakAssetPaths && data.pakAssetPaths.length > 0 && (
                    <div className="space-y-2 border-t border-[#dfe6f6]/10 pt-4">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#e5c17b]">
                        <Package className="h-3.5 w-3.5" />
                        {t('modals.viewer.pakOverridesTitle', {
                          count: data.pakAssetPaths.length,
                        })}
                      </div>
                      {data.pakMountPoint && (
                        <div className="rounded bg-[#090b14]/80 px-2 py-1 font-mono text-[10px] text-[#8f9bbd] truncate" title={data.pakMountPoint}>
                          {t('modals.viewer.pakMountPoint', { mount: data.pakMountPoint })}
                        </div>
                      )}
                      <div className="max-h-48 overflow-y-auto space-y-1 rounded-lg bg-[#090b14]/75 border border-[#dfe6f6]/10 p-2">
                        {data.pakAssetPaths.map((p, idx) => (
                          <div
                            key={`${p}-${idx}`}
                            className="truncate font-mono text-[10px] text-[#dfe6f6]/80"
                            title={p}
                          >
                            {p}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Save 3D Stage Snapshot CTA */}
                  <div className="pt-2 mt-auto border-t border-[#dfe6f6]/10">
                    <button
                      type="button"
                      disabled={savingThumb}
                      onClick={handleSaveStageThumb}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-4 py-2.5 text-xs font-semibold text-[#090b14] shadow-md hover:brightness-110 disabled:opacity-55 transition-all"
                    >
                      {savingThumb ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Camera className="h-3.5 w-3.5" />
                      )}
                      {t('modals.viewer.saveSnapshotBtn')}
                    </button>
                  </div>
                </aside>
              </div>
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-4 bg-[#070912] p-8 text-center">
                {galleryImages.length > 0 ? (
                  <>
                    <div className="relative flex max-h-[60vh] w-full max-w-3xl flex-1 items-center justify-center overflow-hidden rounded-2xl border border-[#dfe6f6]/12 bg-[#0b0e1a] p-4">
                      <img
                        src={galleryImages[selectedGalleryIdx] || galleryImages[0]}
                        alt={mod.name}
                        className="max-h-full max-w-full rounded-xl object-contain"
                      />
                    </div>
                    {galleryImages.length > 1 && (
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        {galleryImages.map((imgSrc, idx) => (
                          <button
                            key={`${imgSrc}-${idx}`}
                            type="button"
                            onClick={() => setSelectedGalleryIdx(idx)}
                            className={`h-14 w-20 overflow-hidden rounded-lg border transition-all ${
                              selectedGalleryIdx === idx
                                ? 'border-[#e5c17b] ring-2 ring-[#e5c17b]/30'
                                : 'border-[#dfe6f6]/15 opacity-65 hover:opacity-100'
                            }`}
                          >
                            <img src={imgSrc} alt="" className="h-full w-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                    <p className="text-xs text-[#8f9bbd]">
                      {t('modals.viewer.noRawMeshBefore')}{' '}
                      <button
                        type="button"
                        onClick={() => modelInputRef.current?.click()}
                        className="text-[#e5c17b] hover:underline"
                      >
                        {t('modals.viewer.loadGlbLink')}
                      </button>{' '}
                      {t('modals.viewer.noRawMeshAfter')}
                    </p>
                  </>
                ) : (
                  <div className="max-w-md space-y-3 rounded-2xl border border-dashed border-[#e5c17b]/30 bg-[#12172a]/50 p-8">
                    <Box className="mx-auto h-10 w-10 text-[#e5c17b]/70" />
                    <h3 className="font-serif text-base font-semibold text-[#dfe6f6]">
                      {t('modals.viewer.emptyStageTitle')}
                    </h3>
                    <p className="text-xs leading-relaxed text-[#8f9bbd]">
                      {t('modals.viewer.emptyStageDescBefore')}{' '}
                      <code className="text-[#e5c17b]">.glb</code>{' '}
                      {t('modals.viewer.emptyStageDescMiddle')}{' '}
                      <code className="text-[#e5c17b]">.obj</code>{' '}
                      {t('modals.viewer.emptyStageDescAfter')}
                    </p>
                    <button
                      type="button"
                      onClick={() => modelInputRef.current?.click()}
                      className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-4 py-2 text-xs font-semibold text-[#090b14] hover:brightness-110 transition-all"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {t('modals.viewer.loadModelBtn')}
                    </button>
                  </div>
                )}
              </div>
            )
          ) : activeTab === 'textures' ? (
            <div className="flex h-full min-h-0">
              {/* Left Texture List */}
              <aside className="w-72 shrink-0 overflow-y-auto border-r border-[#dfe6f6]/10 bg-[#0b0e1a]/80 p-3 space-y-1.5">
                {data?.textures && data.textures.length > 0 ? (
                  data.textures.map((tex, idx) => (
                    <button
                      key={`${tex.relPath}-${idx}`}
                      type="button"
                      onClick={() => setSelectedTexIdx(idx)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left text-xs transition-all ${
                        selectedTexIdx === idx
                          ? 'bg-[#e5c17b]/15 border-[#e5c17b]/45 text-[#dfe6f6]'
                          : 'bg-[#12172a]/60 border-[#dfe6f6]/10 text-[#8f9bbd] hover:text-[#dfe6f6]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[#dfe6f6]">{tex.name}</div>
                        <div className="truncate text-[10px] text-[#8f9bbd] font-mono">
                          {tex.width && tex.height ? `${tex.width}x${tex.height} • ` : ''}
                          {tex.format || tex.ext} • {formatBytes(tex.sizeBytes)}
                        </div>
                      </div>
                      <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[#e5c17b]/80" />
                    </button>
                  ))
                ) : (
                  <div className="py-12 text-center text-xs text-[#8f9bbd]">
                    {t('modals.viewer.noTextures')}
                  </div>
                )}
              </aside>

              {/* Right Texture Preview Canvas */}
              <div className="flex flex-1 min-w-0 flex-col bg-[#070912]">
                {selectedTexture ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#dfe6f6]/10 bg-[#101528]/85 px-5 py-3">
                      <div className="flex items-center gap-1.5">
                        {(['RGB', 'R', 'G', 'B', 'A'] as const).map((ch) => (
                          <button
                            key={ch}
                            type="button"
                            onClick={() => setChannelFilter(ch)}
                            className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] font-semibold transition-all ${
                              channelFilter === ch
                                ? 'bg-[#e5c17b]/20 border-[#e5c17b]/50 text-[#e5c17b]'
                                : 'bg-[#090b14] border-[#dfe6f6]/12 text-[#8f9bbd] hover:text-[#dfe6f6]'
                            }`}
                          >
                            {ch}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="flex items-center gap-2">
                          <ZoomIn className="h-3.5 w-3.5 text-[#e5c17b]" />
                          <input
                            type="range"
                            min={50}
                            max={250}
                            step={10}
                            value={texZoom}
                            onChange={(e) => setTexZoom(Number(e.target.value))}
                            className="w-28 accent-[#e5c17b]"
                          />
                          <span className="w-10 text-right font-mono text-xs text-[#dfe6f6]">
                            {texZoom}%
                          </span>
                        </div>

                        {selectedTexture.previewDataUrl && (
                          <button
                            type="button"
                            disabled={savingThumb}
                            onClick={handleUseTextureAsThumb}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-3 py-1.5 text-xs font-semibold text-[#090b14] hover:brightness-110 disabled:opacity-55 transition-all"
                          >
                            <Camera className="h-3.5 w-3.5" />
                            {t('modals.viewer.useAsThumbBtn')}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex-1 overflow-auto flex items-center justify-center p-6">
                      {selectedTexture.previewDataUrl ? (
                        <canvas
                          ref={texCanvasRef}
                          style={{
                            transform: `scale(${texZoom / 100})`,
                            transformOrigin: 'center',
                          }}
                          className="max-h-full max-w-full rounded-lg border border-[#dfe6f6]/15 shadow-[0_12px_40px_rgba(0,0,0,0.65)] transition-transform duration-150"
                        />
                      ) : (
                        <div className="text-xs text-[#8f9bbd]">
                          {t('modals.viewer.texUnavailable', {
                            format: selectedTexture.format || selectedTexture.ext,
                          })}
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="flex flex-1 items-center justify-center text-xs text-[#8f9bbd]">
                    {t('modals.viewer.selectTextureHint')}
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Files & Repair Manifest Tab */
            <div className="flex h-full flex-col overflow-y-auto bg-[#090b14] p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#dfe6f6]/10 bg-[#12172a]/80 p-4">
                <div className="flex items-center gap-3">
                  <Package className="h-5 w-5 text-[#e5c17b]" />
                  <div>
                    <div className="text-sm font-semibold text-[#dfe6f6]">
                      {t('modals.viewer.filesSummary', {
                        count: data?.totalFiles ?? 0,
                        size: formatBytes(data?.totalSizeBytes ?? 0),
                      })}
                    </div>
                    <div className="text-xs text-[#8f9bbd] font-mono truncate max-w-xl">
                      {mod.sourcePath}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={fixing}
                  onClick={handleRunAutoFix}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-4 py-2 text-xs font-semibold text-[#090b14] hover:brightness-110 disabled:opacity-55 transition-all"
                >
                  {fixing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wrench className="h-3.5 w-3.5" />
                  )}
                  {t('modals.viewer.runAutoFixBtn')}
                </button>
              </div>

              {fixReport && (
                <div className="rounded-xl border border-[#4ade80]/35 bg-[#4ade80]/10 p-4 text-xs text-[#d1fae5] space-y-2">
                  <div className="flex items-center gap-2 font-semibold">
                    <CheckCircle2 className="h-4 w-4 text-[#4ade80]" />
                    <span>{fixReport.summary}</span>
                  </div>
                  {fixReport.results.map((r) => (
                    <div key={r.modId} className="space-y-1 pl-6">
                      {r.actions.map((act, i) => (
                        <div key={i} className="flex items-center gap-1.5 text-[11px]">
                          <Check className="h-3 w-3 text-[#4ade80]" />
                          <span>{act}</span>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}

              {data?.pakAssetPaths && data.pakAssetPaths.length > 0 && (
                <div className="rounded-xl border border-[#dfe6f6]/10 bg-[#12172a]/70 p-4 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#e5c17b]">
                    <Layers className="h-4 w-4" />
                    {t('modals.viewer.pakAssetPathsTitle', {
                      count: data.pakAssetPaths.length,
                    })}
                  </div>
                  {data.pakMountPoint && (
                    <div className="rounded bg-[#090b14]/80 px-2.5 py-1 font-mono text-[11px] text-[#8f9bbd] truncate" title={data.pakMountPoint}>
                      {t('modals.viewer.pakMountPoint', { mount: data.pakMountPoint })}
                    </div>
                  )}
                  <div className="max-h-48 overflow-y-auto space-y-1 font-mono text-[11px] text-[#b8c4e0]">
                    {data.pakAssetPaths.map((p, idx) => (
                      <div key={`${p}-${idx}`} className="truncate">
                        {p}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <section className="rounded-xl border border-[#dfe6f6]/10 bg-[#12172a]/70 p-4 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-[#e5c17b]">
                  {t('modals.viewer.shaderHashesTitle', {
                    count: data?.shaderHashes?.length ?? 0,
                  })}
                </h3>
                {data?.shaderHashes && data.shaderHashes.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {data.shaderHashes.map((h) => (
                      <code
                        key={h}
                        className="rounded-lg bg-[#090b14]/85 border border-[#dfe6f6]/12 px-2.5 py-1 font-mono text-xs text-[#dfe6f6]"
                      >
                        {h}
                      </code>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[#8f9bbd]">
                    {t('modals.viewer.noShaderHashes')}
                  </p>
                )}
              </section>

              <div className="rounded-xl border border-[#dfe6f6]/10 bg-[#12172a]/70 overflow-hidden">
                <div className="border-b border-[#dfe6f6]/10 bg-[#151b31] px-4 py-2.5 text-xs font-semibold text-[#dfe6f6]">
                  {t('modals.viewer.modDirFilesTitle')}
                </div>
                <div className="max-h-80 overflow-y-auto divide-y divide-[#dfe6f6]/8">
                  {data?.files && data.files.length > 0 ? (
                    data.files.map((f) => (
                      <div
                        key={f.relPath}
                        className="flex items-center justify-between gap-4 px-4 py-2 text-xs"
                      >
                        <span className="truncate font-mono text-[#dfe6f6]">{f.relPath}</span>
                        <span className="shrink-0 font-mono text-[11px] text-[#8f9bbd]">
                          {formatBytes(f.sizeBytes)}
                        </span>
                      </div>
                    ))
                  ) : (
                    <div className="p-6 text-center text-xs text-[#8f9bbd]">
                      {t('modals.viewer.noFilesListed')}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}