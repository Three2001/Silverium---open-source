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
  RotateCcw,
  RefreshCw,
  Sliders,
  Sparkles,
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
type ShadingMode = 'lit' | 'lit-wire' | 'wireframe' | 'normals';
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

/**
 * Generates a procedural Victorian Silverium Faceted Emblem + Pedestal mesh
 * so .pak mods or virtual showcase items still render a crisp interactive 3D stage.
 */
function buildProceduralEmblemMeshes(): ModSubmeshPreview[] {
  const buildMesh = (name: string, tris: Array<[[number, number, number], [number, number, number], [number, number, number]]>): ModSubmeshPreview => {
    const positions: number[] = [];
    const normals: number[] = [];
    const indices: number[] = [];
    let vi = 0;
    for (const [a, b, c] of tris) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      for (const p of [a, b, c]) {
        positions.push(p[0], p[1], p[2]);
        normals.push(nx, ny, nz);
        indices.push(vi++);
      }
    }
    return {
      name,
      vertexCount: positions.length / 3,
      triangleCount: indices.length / 3,
      positions,
      normals,
      indices,
    };
  };

  // Submesh 1: Faceted Victorian Crystal Crest (elongated bipyramid + equatorial bevel)
  const crestTris: Array<[[number, number, number], [number, number, number], [number, number, number]]> = [];
  const segs = 8;
  const rMid = 0.56;
  const rBelt = 0.42;
  const yTop = 0.92;
  const yUpper = 0.24;
  const yLower = -0.18;
  const yBot = -0.68;

  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const pTop: [number, number, number] = [0, yTop, 0];
    const pBot: [number, number, number] = [0, yBot, 0];
    const u0: [number, number, number] = [Math.cos(a0) * rBelt, yUpper, Math.sin(a0) * rBelt];
    const u1: [number, number, number] = [Math.cos(a1) * rBelt, yUpper, Math.sin(a1) * rBelt];
    const m0: [number, number, number] = [Math.cos(a0) * rMid, 0.04, Math.sin(a0) * rMid];
    const m1: [number, number, number] = [Math.cos(a1) * rMid, 0.04, Math.sin(a1) * rMid];
    const l0: [number, number, number] = [Math.cos(a0) * rBelt, yLower, Math.sin(a0) * rBelt];
    const l1: [number, number, number] = [Math.cos(a1) * rBelt, yLower, Math.sin(a1) * rBelt];

    crestTris.push([pTop, u1, u0]);
    crestTris.push([u0, u1, m1], [u0, m1, m0]);
    crestTris.push([m0, m1, l1], [m0, l1, l0]);
    crestTris.push([l0, l1, pBot]);
  }

  // Submesh 2: Orbiting Halo Ring
  const haloTris: Array<[[number, number, number], [number, number, number], [number, number, number]]> = [];
  const ringSegs = 24;
  const R = 0.84;
  const rTube = 0.045;
  const tubeSegs = 6;
  const tilt = 0.36;
  const ptOnRing = (u: number, v: number): [number, number, number] => {
    const cu = Math.cos(u), su = Math.sin(u);
    const cv = Math.cos(v), sv = Math.sin(v);
    const x0 = (R + rTube * cv) * cu;
    const y0 = rTube * sv;
    const z0 = (R + rTube * cv) * su;
    const y = y0 * Math.cos(tilt) - z0 * Math.sin(tilt) + 0.08;
    const z = y0 * Math.sin(tilt) + z0 * Math.cos(tilt);
    return [x0, y, z];
  };
  for (let i = 0; i < ringSegs; i++) {
    const u0 = (i / ringSegs) * Math.PI * 2;
    const u1 = ((i + 1) / ringSegs) * Math.PI * 2;
    for (let j = 0; j < tubeSegs; j++) {
      const v0 = (j / tubeSegs) * Math.PI * 2;
      const v1 = ((j + 1) / tubeSegs) * Math.PI * 2;
      const p00 = ptOnRing(u0, v0);
      const p10 = ptOnRing(u1, v0);
      const p11 = ptOnRing(u1, v1);
      const p01 = ptOnRing(u0, v1);
      haloTris.push([p00, p10, p11], [p00, p11, p01]);
    }
  }

  // Submesh 3: Octagonal Pedestal Base
  const baseTris: Array<[[number, number, number], [number, number, number], [number, number, number]]> = [];
  const baseSegs = 8;
  const rBaseTop = 0.64;
  const rBaseBot = 0.78;
  const yBaseTop = -0.78;
  const yBaseBot = -0.94;
  for (let i = 0; i < baseSegs; i++) {
    const a0 = (i / baseSegs) * Math.PI * 2;
    const a1 = ((i + 1) / baseSegs) * Math.PI * 2;
    const t0: [number, number, number] = [Math.cos(a0) * rBaseTop, yBaseTop, Math.sin(a0) * rBaseTop];
    const t1: [number, number, number] = [Math.cos(a1) * rBaseTop, yBaseTop, Math.sin(a1) * rBaseTop];
    const b0: [number, number, number] = [Math.cos(a0) * rBaseBot, yBaseBot, Math.sin(a0) * rBaseBot];
    const b1: [number, number, number] = [Math.cos(a1) * rBaseBot, yBaseBot, Math.sin(a1) * rBaseBot];
    baseTris.push([[0, yBaseTop, 0], t1, t0]);
    baseTris.push([t0, t1, b1], [t0, b1, b0]);
  }

  return [
    buildMesh('Silverium_Crest_Core', crestTris),
    buildMesh('Gilded_Aether_Halo', haloTris),
    buildMesh('Nocturnal_Pedestal', baseTris),
  ];
}

export function ModViewerModal({
  mod,
  onClose,
}: {
  mod: ModItem | null;
  onClose: () => void;
}) {
  const { refreshLibrary, notify } = useApp();

  const [activeTab, setActiveTab] = useState<ViewerTab>('stage3d');
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<ModInspectionData | null>(null);
  const [usingProceduralMesh, setUsingProceduralMesh] = useState(false);

  // 3D Stage State
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [shading, setShading] = useState<ShadingMode>('lit-wire');
  const [autoRotate, setAutoRotate] = useState(true);
  const [hiddenSubmeshes, setHiddenSubmeshes] = useState<Set<string>>(new Set());
  const [savingThumb, setSavingThumb] = useState(false);

  const cameraRef = useRef({
    yaw: 0.55,
    pitch: 0.28,
    distance: 3.1,
    panX: 0,
    panY: 0,
  });
  const dragRef = useRef<{
    active: boolean;
    button: number;
    lastX: number;
    lastY: number;
  }>({ active: false, button: 0, lastX: 0, lastY: 0 });

  // Texture Inspector State
  const [selectedTexIdx, setSelectedTexIdx] = useState(0);
  const [texZoom, setTexZoom] = useState(100);
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>('RGB');
  const texCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Auto-Fixer & Constants State
  const [fixing, setFixing] = useState(false);
  const [fixReport, setFixReport] = useState<ModFixReport | null>(null);
  const [updatingConst, setUpdatingConst] = useState<string | null>(null);

  const proceduralMeshes = useMemo(() => buildProceduralEmblemMeshes(), []);

  const loadInspection = useCallback(async () => {
    if (!mod) return;
    setLoading(true);
    setFixReport(null);
    setHiddenSubmeshes(new Set());
    setSelectedTexIdx(0);

    try {
      if (window.silverium?.inspectModAssets) {
        const res = await window.silverium.inspectModAssets(mod.id);
        setData(res);
        setUsingProceduralMesh(!res.meshes || res.meshes.length === 0);
      } else {
        setData(null);
        setUsingProceduralMesh(true);
      }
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
      });
      setUsingProceduralMesh(true);
    } finally {
      setLoading(false);
    }
  }, [mod]);

  useEffect(() => {
    if (mod) {
      setActiveTab('stage3d');
      loadInspection();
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
    if (data?.meshes && data.meshes.length > 0) return data.meshes;
    return proceduralMeshes;
  }, [data?.meshes, proceduralMeshes]);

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

  // 3D Software Rasterizer Loop
  useEffect(() => {
    if (!mod || activeTab !== 'stage3d') return;
    let rafId = 0;

    const renderFrame = () => {
      const canvas = canvasRef.current;
      if (!canvas) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(320, Math.floor(rect.width * dpr));
      const height = Math.max(240, Math.floor(rect.height * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }

      const cam = cameraRef.current;
      if (autoRotate && !dragRef.current.active) {
        cam.yaw += 0.0085;
      }

      // Nocturnal Victorian Stage Background
      const bgGrad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.45,
        width * 0.04,
        width * 0.5,
        height * 0.5,
        width * 0.72
      );
      bgGrad.addColorStop(0, '#18203c');
      bgGrad.addColorStop(0.55, '#0e1326');
      bgGrad.addColorStop(1, '#070912');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, width, height);

      // Camera transform helpers
      const cosY = Math.cos(cam.yaw);
      const sinY = Math.sin(cam.yaw);
      const cosP = Math.cos(cam.pitch);
      const sinP = Math.sin(cam.pitch);
      const fov = Math.min(width, height) * 0.92;
      const cx = width * 0.5 + cam.panX * dpr;
      const cy = height * 0.52 + cam.panY * dpr;

      const project = (x: number, y: number, z: number) => {
        // Rotate around Y (yaw)
        const x1 = x * cosY - z * sinY;
        const z1 = x * sinY + z * cosY;
        // Rotate around X (pitch)
        const y2 = y * cosP - z1 * sinP;
        const z2 = y * sinP + z1 * cosP;
        const zCam = z2 + cam.distance;
        if (zCam <= 0.15) return null;
        const scale = fov / zCam;
        return {
          sx: cx + x1 * scale,
          sy: cy - y2 * scale,
          zCam,
          vx: x1,
          vy: y2,
          vz: z2,
        };
      };

      // Draw subtle turntable floor grid
      ctx.save();
      ctx.strokeStyle = 'rgba(229, 193, 123, 0.11)';
      ctx.lineWidth = 1 * dpr;
      const gridY = -0.98;
      for (let g = -2; g <= 2; g++) {
        const p1 = project(g * 0.55, gridY, -1.1);
        const p2 = project(g * 0.55, gridY, 1.1);
        if (p1 && p2) {
          ctx.beginPath();
          ctx.moveTo(p1.sx, p1.sy);
          ctx.lineTo(p2.sx, p2.sy);
          ctx.stroke();
        }
        const p3 = project(-1.1, gridY, g * 0.55);
        const p4 = project(1.1, gridY, g * 0.55);
        if (p3 && p4) {
          ctx.beginPath();
          ctx.moveTo(p3.sx, p3.sy);
          ctx.lineTo(p4.sx, p4.sy);
          ctx.stroke();
        }
      }
      ctx.restore();

      // Collect & depth-sort triangles across visible submeshes
      interface DrawTri {
        x0: number; y0: number;
        x1: number; y1: number;
        x2: number; y2: number;
        depth: number;
        nx: number; ny: number; nz: number;
        meshIdx: number;
      }

      const drawList: DrawTri[] = [];
      for (let mIdx = 0; mIdx < activeMeshes.length; mIdx++) {
        const mesh = activeMeshes[mIdx];
        if (hiddenSubmeshes.has(mesh.name)) continue;
        const pos = mesh.positions;
        const idx = mesh.indices;
        const triCount = Math.floor(idx.length / 3);

        for (let t = 0; t < triCount; t++) {
          const i0 = idx[t * 3] * 3;
          const i1 = idx[t * 3 + 1] * 3;
          const i2 = idx[t * 3 + 2] * 3;
          const a = project(pos[i0], pos[i0 + 1], pos[i0 + 2]);
          const b = project(pos[i1], pos[i1 + 1], pos[i1 + 2]);
          const c = project(pos[i2], pos[i2 + 1], pos[i2 + 2]);
          if (!a || !b || !c) continue;

          // View-space normal
          const ux = b.vx - a.vx, uy = b.vy - a.vy, uz = b.vz - a.vz;
          const vx = c.vx - a.vx, vy = c.vy - a.vy, vz = c.vz - a.vz;
          let nx = uy * vz - uz * vy;
          let ny = uz * vx - ux * vz;
          let nz = ux * vy - uy * vx;
          const len = Math.hypot(nx, ny, nz) || 1;
          nx /= len; ny /= len; nz /= len;

          drawList.push({
            x0: a.sx, y0: a.sy,
            x1: b.sx, y1: b.sy,
            x2: c.sx, y2: c.sy,
            depth: (a.zCam + b.zCam + c.zCam) / 3,
            nx, ny, nz,
            meshIdx: mIdx,
          });
        }
      }

      // Painter's sort back-to-front
      drawList.sort((a, b) => b.depth - a.depth);

      // Two-point Victorian lighting (Warm antique gold key + cool moonlight rim)
      const lx1 = 0.52, ly1 = 0.68, lz1 = -0.51;
      const lx2 = -0.68, ly2 = 0.25, lz2 = 0.68;

      for (const tri of drawList) {
        ctx.beginPath();
        ctx.moveTo(tri.x0, tri.y0);
        ctx.lineTo(tri.x1, tri.y1);
        ctx.lineTo(tri.x2, tri.y2);
        ctx.closePath();

        if (shading === 'wireframe') {
          ctx.strokeStyle = tri.meshIdx % 2 === 0
            ? 'rgba(229, 193, 123, 0.78)'
            : 'rgba(223, 230, 246, 0.62)';
          ctx.lineWidth = 0.85 * dpr;
          ctx.stroke();
          continue;
        }

        if (shading === 'normals') {
          const r = Math.round((Math.abs(tri.nx) * 0.75 + 0.2) * 255);
          const g = Math.round((Math.abs(tri.ny) * 0.75 + 0.2) * 255);
          const b = Math.round((Math.abs(tri.nz) * 0.75 + 0.2) * 255);
          ctx.fillStyle = `rgb(${r},${g},${b})`;
          ctx.fill();
          continue;
        }

        // Lit or Lit + Wireframe
        const ndl1 = Math.max(0, Math.abs(tri.nx * lx1 + tri.ny * ly1 + tri.nz * lz1));
        const ndl2 = Math.max(0, Math.abs(tri.nx * lx2 + tri.ny * ly2 + tri.nz * lz2));
        const ambient = 0.26;
        const isGoldPart = tri.meshIdx % 3 === 1;

        const baseR = isGoldPart ? 229 : 196;
        const baseG = isGoldPart ? 193 : 210;
        const baseB = isGoldPart ? 123 : 238;

        const r = Math.min(255, Math.round(baseR * (ambient + ndl1 * 0.72) + ndl2 * 36));
        const g = Math.min(255, Math.round(baseG * (ambient + ndl1 * 0.68) + ndl2 * 44));
        const b = Math.min(255, Math.round(baseB * (ambient + ndl1 * 0.62) + ndl2 * 72));

        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fill();

        if (shading === 'lit-wire') {
          ctx.strokeStyle = 'rgba(229, 193, 123, 0.26)';
          ctx.lineWidth = 0.65 * dpr;
          ctx.stroke();
        }
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [mod, activeTab, activeMeshes, hiddenSubmeshes, shading, autoRotate]);

  // Render Texture Channel Filter on Canvas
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

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      button: e.button,
      lastX: e.clientX,
      lastY: e.clientY,
    };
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
      cameraRef.current.pitch = Math.max(-1.35, Math.min(1.35, cameraRef.current.pitch + dy * 0.008));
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
      1.3,
      Math.min(7.5, cameraRef.current.distance + e.deltaY * 0.0025)
    );
  };

  const handleResetCamera = () => {
    cameraRef.current = { yaw: 0.55, pitch: 0.28, distance: 3.1, panX: 0, panY: 0 };
  };

  const handleSaveStageThumb = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setSavingThumb(true);
    try {
      const dataUrl = canvas.toDataURL('image/png');
      await window.silverium.setModThumbnail(mod.id, dataUrl);
      await refreshLibrary();
      notify(`Saved 3D turntable snapshot as thumbnail for "${mod.name}".`, 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Could not save thumbnail.', 'error');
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
      notify(`Updated "${mod.name}" card thumbnail from ${selectedTexture.name}.`, 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Could not save texture thumbnail.', 'error');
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
      notify(report.summary || 'Mod Auto-Fixer completed.', report.fixedCount > 0 ? 'success' : 'info');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Auto-Fixer failed.', 'error');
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
                c.fileRelPath === fileRelPath && c.name === varName ? { ...c, currentValue: value } : c
              ),
            }
          : prev
      );
      notify(`Updated $${varName} = ${value} (pushed live).`, 'success');
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Failed to update .ini constant.', 'error');
    } finally {
      setUpdatingConst(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#04060d]/85 backdrop-blur-md p-5"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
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
              <p className="text-[11px] text-[#8f9bbd]">
                Silverium 3D Turntable, .DDS Texture Inspector & Asset Manifest
              </p>
            </div>
          </div>

          {/* Tabs */}
          <div className="flex items-center gap-1 rounded-xl bg-[#090b14] border border-[#dfe6f6]/12 p-1">
            {(
              [
                { id: 'stage3d', label: '3D Turntable & Mesh Stage', icon: Box },
                {
                  id: 'textures',
                  label: `Textures & .DDS (${data?.textures?.length ?? 0})`,
                  icon: ImageIcon,
                },
                { id: 'manifest', label: 'Manifest, Hashes & Auto-Fix', icon: FileCode2 },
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
            aria-label="Close 3D Mod Viewer"
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1a223d]/80 border border-[#dfe6f6]/12 text-[#8f9bbd] hover:text-[#dfe6f6] hover:border-[#dfe6f6]/25 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-hidden">
          {loading ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-xs text-[#8f9bbd]">
              <Loader2 className="h-7 w-7 animate-spin text-[#e5c17b]" />
              <span>Parsing mod buffers, .DDS textures & .pak manifest…</span>
            </div>
          ) : activeTab === 'stage3d' ? (
            <div className="flex h-full min-h-0">
              {/* Interactive 3D Canvas */}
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

                {/* Top-left Stage HUD */}
                <div className="pointer-events-none absolute top-4 left-4 flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-[#090b14]/80 backdrop-blur-md border border-[#dfe6f6]/15 px-3 py-1 font-mono text-[11px] text-[#dfe6f6]">
                    {stats.vertices.toLocaleString()} verts • {stats.triangles.toLocaleString()} tris
                  </span>
                  {usingProceduralMesh && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e5c17b]/15 backdrop-blur-md border border-[#e5c17b]/35 px-3 py-1 text-[11px] text-[#e5c17b]">
                      <Sparkles className="h-3 w-3" />
                      {mod.format === 'ue5-pak'
                        ? 'UE5 .PAK Container — Procedural Stage Preview'
                        : 'Silverium Procedural Emblem Stage'}
                    </span>
                  )}
                </div>

                {/* Bottom-left Controls Hint */}
                <div className="pointer-events-none absolute bottom-4 left-4 rounded-lg bg-[#090b14]/75 backdrop-blur-md border border-[#dfe6f6]/10 px-3 py-1.5 text-[11px] text-[#8f9bbd]">
                  Left-drag: Orbit • Right-drag / Shift-drag: Pan • Scroll: Zoom
                </div>

                {/* Bottom-right Quick Stage Controls */}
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
                    Auto-Rotate
                  </button>
                  <button
                    type="button"
                    onClick={handleResetCamera}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#090b14]/80 backdrop-blur-md border border-[#dfe6f6]/15 px-3 py-1.5 text-xs font-medium text-[#dfe6f6] hover:border-[#e5c17b]/40 hover:text-[#e5c17b] transition-colors"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset Camera
                  </button>
                </div>
              </div>

              {/* Right 3D Inspector Panel */}
              <aside className="flex w-80 shrink-0 flex-col border-l border-[#dfe6f6]/10 bg-[#101528]/95 overflow-y-auto p-4 space-y-5">
                {/* Shading Mode */}
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#e5c17b]">
                    <Sliders className="h-3.5 w-3.5" />
                    Shading Mode
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'lit', label: 'Victorian Lit' },
                        { id: 'lit-wire', label: 'Lit + Wire' },
                        { id: 'wireframe', label: 'Wireframe' },
                        { id: 'normals', label: 'Normals' },
                      ] as const
                    ).map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => setShading(mode.id)}
                        className={`rounded-lg border px-2.5 py-2 text-xs font-medium transition-all ${
                          shading === mode.id
                            ? 'bg-[#e5c17b]/18 border-[#e5c17b]/50 text-[#e5c17b]'
                            : 'bg-[#090b14]/70 border-[#dfe6f6]/10 text-[#8f9bbd] hover:text-[#dfe6f6]'
                        }`}
                      >
                        {mode.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Save Snapshot CTA */}
                <button
                  type="button"
                  disabled={savingThumb}
                  onClick={handleSaveStageThumb}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-4 py-2.5 text-xs font-semibold text-[#090b14] shadow-[0_4px_18px_rgba(229,193,123,0.22)] hover:brightness-110 disabled:opacity-55 transition-all"
                >
                  {savingThumb ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Camera className="h-3.5 w-3.5" />
                  )}
                  Save View as Mod Thumbnail
                </button>

                {/* Submeshes */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.16em] text-[#8f9bbd]">
                    <span className="inline-flex items-center gap-1.5">
                      <Layers className="h-3.5 w-3.5 text-[#e5c17b]" />
                      Submeshes ({stats.visibleCount}/{stats.totalCount})
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {activeMeshes.map((mesh) => {
                      const visible = !hiddenSubmeshes.has(mesh.name);
                      return (
                        <button
                          key={mesh.name}
                          type="button"
                          onClick={() =>
                            setHiddenSubmeshes((prev) => {
                              const next = new Set(prev);
                              if (next.has(mesh.name)) next.delete(mesh.name);
                              else next.add(mesh.name);
                              return next;
                            })
                          }
                          className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-all ${
                            visible
                              ? 'bg-[#090b14]/75 border-[#dfe6f6]/12 text-[#dfe6f6]'
                              : 'bg-[#090b14]/35 border-[#dfe6f6]/6 text-[#8f9bbd]/60'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="truncate font-mono text-[11px] font-medium">
                              {mesh.name}
                            </div>
                            <div className="text-[10px] text-[#8f9bbd]">
                              {mesh.triangleCount.toLocaleString()} tris
                            </div>
                          </div>
                          {visible ? (
                            <Eye className="h-3.5 w-3.5 shrink-0 text-[#e5c17b]" />
                          ) : (
                            <EyeOff className="h-3.5 w-3.5 shrink-0 text-[#8f9bbd]/60" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* UE5 Pak Asset Overrides (when present) */}
                {data?.pakAssetPaths && data.pakAssetPaths.length > 0 && (
                  <div className="space-y-2 border-t border-[#dfe6f6]/10 pt-4">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#e5c17b]">
                      <Package className="h-3.5 w-3.5" />
                      UE5 Pak Asset Overrides ({data.pakAssetPaths.length})
                    </div>
                    {data.pakMountPoint && (
                      <div className="rounded bg-[#090b14]/80 px-2 py-1 font-mono text-[10px] text-[#8f9bbd]">
                        Mount: {data.pakMountPoint}
                      </div>
                    )}
                    <div className="max-h-48 overflow-y-auto space-y-1 rounded-lg bg-[#090b14]/75 border border-[#dfe6f6]/10 p-2">
                      {data.pakAssetPaths.map((p) => (
                        <div
                          key={p}
                          className="truncate font-mono text-[10px] text-[#dfe6f6]/80"
                          title={p}
                        >
                          {p}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </aside>
            </div>
          ) : activeTab === 'textures' ? (
            <div className="flex h-full min-h-0">
              {/* Texture List Sidebar */}
              <aside className="flex w-72 shrink-0 flex-col border-r border-[#dfe6f6]/10 bg-[#101528]/90 overflow-y-auto p-3 space-y-1.5">
                <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#e5c17b]">
                  Decoded Textures ({data?.textures?.length ?? 0})
                </div>
                {!data?.textures?.length ? (
                  <div className="rounded-xl bg-[#090b14]/60 border border-[#dfe6f6]/10 p-4 text-center text-xs text-[#8f9bbd]">
                    No loose .dds / .png / .jpg / .webp textures detected in this mod folder.
                  </div>
                ) : (
                  data.textures.map((tex, idx) => {
                    const active = idx === selectedTexIdx;
                    return (
                      <button
                        key={tex.relPath}
                        type="button"
                        onClick={() => setSelectedTexIdx(idx)}
                        className={`flex w-full items-center gap-3 rounded-xl border p-2.5 text-left transition-all ${
                          active
                            ? 'bg-[#e5c17b]/15 border-[#e5c17b]/45'
                            : 'bg-[#090b14]/60 border-[#dfe6f6]/8 hover:border-[#dfe6f6]/20'
                        }`}
                      >
                        <div className="h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-[#090b14] border border-[#dfe6f6]/10">
                          {tex.previewDataUrl ? (
                            <img
                              src={tex.previewDataUrl}
                              alt={tex.name}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-[#8f9bbd]/50">
                              <ImageIcon className="h-4 w-4" />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium text-[#dfe6f6]">
                            {tex.name}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-[#8f9bbd]">
                            <span className="uppercase text-[#e5c17b]">{tex.format || tex.ext}</span>
                            {tex.width && tex.height && (
                              <span>
                                {tex.width}×{tex.height}
                              </span>
                            )}
                            <span>{formatBytes(tex.sizeBytes)}</span>
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </aside>

              {/* Texture Canvas Stage */}
              <div className="flex flex-1 min-w-0 flex-col bg-[#070912]">
                {selectedTexture ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#dfe6f6]/10 bg-[#101528]/80 px-5 py-3">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-[#dfe6f6]">
                          {selectedTexture.name}
                        </span>
                        {selectedTexture.width && selectedTexture.height && (
                          <span className="rounded bg-[#090b14] border border-[#dfe6f6]/12 px-2 py-0.5 font-mono text-[10px] text-[#e5c17b]">
                            {selectedTexture.width}×{selectedTexture.height} •{' '}
                            {selectedTexture.format || selectedTexture.ext.toUpperCase()}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        {/* Channel Filter */}
                        <div className="inline-flex rounded-lg bg-[#090b14] border border-[#dfe6f6]/12 p-0.5">
                          {(['RGB', 'R', 'G', 'B', 'A'] as const).map((ch) => (
                            <button
                              key={ch}
                              type="button"
                              onClick={() => setChannelFilter(ch)}
                              className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-semibold transition-all ${
                                channelFilter === ch
                                  ? 'bg-[#e5c17b]/20 text-[#e5c17b]'
                                  : 'text-[#8f9bbd] hover:text-[#dfe6f6]'
                              }`}
                            >
                              {ch === 'A' ? 'Alpha' : ch}
                            </button>
                          ))}
                        </div>

                        {/* Zoom Slider */}
                        <div className="flex items-center gap-2 text-xs text-[#8f9bbd]">
                          <ZoomIn className="h-3.5 w-3.5" />
                          <input
                            type="range"
                            min={50}
                            max={400}
                            step={10}
                            value={texZoom}
                            onChange={(e) => setTexZoom(Number(e.target.value))}
                            className="w-24 accent-[#e5c17b]"
                          />
                          <span className="w-10 font-mono text-[11px] text-[#dfe6f6]">
                            {texZoom}%
                          </span>
                        </div>

                        {/* Use as Card Thumbnail */}
                        {selectedTexture.previewDataUrl && (
                          <button
                            type="button"
                            disabled={savingThumb}
                            onClick={handleUseTextureAsThumb}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-3 py-1.5 text-xs font-semibold text-[#090b14] hover:brightness-110 disabled:opacity-55 transition-all"
                          >
                            <Camera className="h-3.5 w-3.5" />
                            Use as Card Thumbnail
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
                          Preview unavailable for this texture compression format ({selectedTexture.format || selectedTexture.ext}).
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="flex flex-1 items-center justify-center text-xs text-[#8f9bbd]">
                    Select a texture on the left to inspect channels and dimensions.
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Tab 3: Manifest, Hashes & Auto-Fix */
            <div className="h-full overflow-y-auto p-6 space-y-6">
              {/* Auto-Fixer Banner */}
              <section className="rounded-2xl bg-[#12172a]/85 border border-[#e5c17b]/25 p-5 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#e5c17b]/15 border border-[#e5c17b]/35 text-[#e5c17b]">
                      <Wrench className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="font-serif text-base font-semibold text-[#dfe6f6]">
                        1-Click Mod & Hash Auto-Fixer
                      </h3>
                      <p className="text-xs text-[#8f9bbd]">
                        Creates a rollback backup, fixes double-nested `.pak` folders & `_P` patch naming, syncs Win64 companion configs, and applies cloud `.ini` hash migrations.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={fixing}
                    onClick={handleRunAutoFix}
                    className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#c89b4b] to-[#e5c17b] px-4 py-2 text-xs font-semibold text-[#090b14] shadow-[0_4px_16px_rgba(229,193,123,0.22)] hover:brightness-110 disabled:opacity-55 transition-all"
                  >
                    {fixing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Wrench className="h-3.5 w-3.5" />
                    )}
                    Run Mod Auto-Fixer
                  </button>
                </div>

                {fixReport && (
                  <div className="rounded-xl bg-[#090b14]/80 border border-emerald-400/25 p-3.5 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                      <CheckCircle2 className="h-4 w-4" />
                      {fixReport.summary}
                    </div>
                    {fixReport.results.map((r) => (
                      <div key={r.modId} className="text-xs text-[#8f9bbd] space-y-0.5 pl-6">
                        {r.actions.length > 0 ? (
                          r.actions.map((act, i) => <div key={i}>• {act}</div>)
                        ) : (
                          <div>• Structure and hashes verified healthy — no changes required.</div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Toggleable [Constants] */}
              {data?.iniConstants && data.iniConstants.length > 0 && (
                <section className="rounded-2xl bg-[#12172a]/80 border border-[#dfe6f6]/10 p-5 space-y-3">
                  <h3 className="font-serif text-sm font-semibold uppercase tracking-[0.16em] text-[#e5c17b]">
                    Live [Constants] Variants ({data.iniConstants.length})
                  </h3>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {data.iniConstants.map((c) => {
                      const key = `${c.fileRelPath}:${c.name}`;
                      const busy = updatingConst === key;
                      return (
                        <div
                          key={key}
                          className="rounded-xl bg-[#090b14]/75 border border-[#dfe6f6]/10 p-3.5 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-xs font-semibold text-[#dfe6f6]">
                              ${c.name}
                            </span>
                            <span className="truncate font-mono text-[10px] text-[#8f9bbd]">
                              {c.fileRelPath}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {c.options.map((opt) => {
                              const selected = c.currentValue === opt;
                              return (
                                <button
                                  key={opt}
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleSetConstant(c.fileRelPath, c.name, opt)}
                                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-mono text-[11px] font-medium transition-all ${
                                    selected
                                      ? 'bg-[#e5c17b]/20 border-[#e5c17b]/55 text-[#e5c17b]'
                                      : 'bg-[#12172a] border-[#dfe6f6]/10 text-[#8f9bbd] hover:text-[#dfe6f6]'
                                  }`}
                                >
                                  {selected && <Check className="h-3 w-3" />}
                                  {opt}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Shader Hashes + File Manifest */}
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <section className="rounded-2xl bg-[#12172a]/80 border border-[#dfe6f6]/10 p-5 space-y-3">
                  <h3 className="font-serif text-sm font-semibold uppercase tracking-[0.16em] text-[#e5c17b]">
                    Shader / Buffer Hashes ({data?.shaderHashes?.length ?? 0})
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
                    <p className="text-xs text-[#8f9bbd]">No 3DMigoto shader hashes detected.</p>
                  )}
                </section>

                <section className="rounded-2xl bg-[#12172a]/80 border border-[#dfe6f6]/10 p-5 space-y-3">
                  <h3 className="font-serif text-sm font-semibold uppercase tracking-[0.16em] text-[#e5c17b]">
                    Internal Files ({data?.totalFiles ?? 0} • {formatBytes(data?.totalSizeBytes ?? 0)})
                  </h3>
                  <div className="max-h-60 overflow-y-auto space-y-1 rounded-xl bg-[#090b14]/75 border border-[#dfe6f6]/10 p-2.5">
                    {data?.files && data.files.length > 0 ? (
                      data.files.map((f) => (
                        <div
                          key={f.relPath}
                          className="flex items-center justify-between gap-3 rounded px-2 py-1 text-[11px] hover:bg-[#12172a]/60"
                        >
                          <span className="truncate font-mono text-[#dfe6f6]/85">{f.relPath}</span>
                          <span className="shrink-0 font-mono text-[#8f9bbd]">
                            {formatBytes(f.sizeBytes)}
                          </span>
                        </div>
                      ))
                    ) : (
                      <div className="py-4 text-center text-xs text-[#8f9bbd]">
                        No files indexed.
                      </div>
                    )}
                  </div>
                </section>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
