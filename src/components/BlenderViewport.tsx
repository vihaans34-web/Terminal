import React, { useEffect, useRef, useState } from 'react';

interface BlenderViewportProps {
  onQuit: () => void;
  onRenderFrame: () => void;
}

type MeshKind = 'cube' | 'sphere' | 'cone' | 'pyramid';
type ShadingMode = 'wireframe' | 'solid' | 'rendered';

interface SceneObject {
  id: string;
  name: string;
  kind: MeshKind;
  pos: [number, number, number];
  scale: number;
  color: string;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface MeshGeometry {
  verts: Vec3[];
  faces: number[][];
}

function buildGeometry(kind: MeshKind, scale: number): MeshGeometry {
  const s = scale;
  if (kind === 'cube') {
    const verts: Vec3[] = [
      { x: -s, y: -s, z: -s },
      { x: s, y: -s, z: -s },
      { x: s, y: s, z: -s },
      { x: -s, y: s, z: -s },
      { x: -s, y: -s, z: s },
      { x: s, y: -s, z: s },
      { x: s, y: s, z: s },
      { x: -s, y: s, z: s },
    ];
    const faces = [
      [0, 3, 2, 1],
      [4, 5, 6, 7],
      [0, 1, 5, 4],
      [2, 3, 7, 6],
      [1, 2, 6, 5],
      [0, 4, 7, 3],
    ];
    return { verts, faces };
  }

  if (kind === 'pyramid') {
    const verts: Vec3[] = [
      { x: -s, y: -s, z: -s },
      { x: s, y: -s, z: -s },
      { x: s, y: -s, z: s },
      { x: -s, y: -s, z: s },
      { x: 0, y: s * 1.2, z: 0 },
    ];
    const faces = [
      [0, 1, 2, 3],
      [0, 4, 1],
      [1, 4, 2],
      [2, 4, 3],
      [3, 4, 0],
    ];
    return { verts, faces };
  }

  if (kind === 'cone') {
    const segs = 14;
    const verts: Vec3[] = [{ x: 0, y: s * 1.25, z: 0 }, { x: 0, y: -s, z: 0 }];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      verts.push({ x: Math.cos(a) * s, y: -s, z: Math.sin(a) * s });
    }
    const faces: number[][] = [];
    for (let i = 0; i < segs; i++) {
      const next = (i + 1) % segs;
      faces.push([0, 2 + next, 2 + i]);
      faces.push([1, 2 + i, 2 + next]);
    }
    return { verts, faces };
  }

  // UV Sphere
  const rings = 8;
  const sectors = 14;
  const verts: Vec3[] = [];
  for (let r = 0; r <= rings; r++) {
    const phi = (r / rings) * Math.PI;
    for (let c = 0; c < sectors; c++) {
      const theta = (c / sectors) * Math.PI * 2;
      verts.push({
        x: Math.sin(phi) * Math.cos(theta) * s,
        y: Math.cos(phi) * s,
        z: Math.sin(phi) * Math.sin(theta) * s,
      });
    }
  }
  const faces: number[][] = [];
  for (let r = 0; r < rings; r++) {
    for (let c = 0; c < sectors; c++) {
      const nextC = (c + 1) % sectors;
      const a = r * sectors + c;
      const b = r * sectors + nextC;
      const d = (r + 1) * sectors + c;
      const e = (r + 1) * sectors + nextC;
      faces.push([a, b, e, d]);
    }
  }
  return { verts, faces };
}

export const BlenderViewport: React.FC<BlenderViewportProps> = ({
  onQuit,
  onRenderFrame,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [objects, setObjects] = useState<SceneObject[]>([
    { id: 'obj-cube', name: 'Cube', kind: 'cube', pos: [0, 0, 0], scale: 1, color: '#9ca3af' },
  ]);
  const [selectedId, setSelectedId] = useState<string>('obj-cube');
  const [shading, setShading] = useState<ShadingMode>('solid');
  const [yaw, setYaw] = useState(0.65);
  const [pitch, setPitch] = useState(0.45);
  const [zoom, setZoom] = useState(5.6);
  const [statusMsg, setStatusMsg] = useState('Blender 4.3.2 · Default Scene');
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({
    active: false,
    x: 0,
    y: 0,
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onQuit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onQuit]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const w = rect.width;
    const h = rect.height;
    const focal = Math.min(w, h) * 0.9;

    // Background
    ctx.fillStyle = shading === 'rendered' ? '#14171f' : '#2b2b2b';
    ctx.fillRect(0, 0, w, h);

    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);

    const project = (p: Vec3): { x: number; y: number; z: number } | null => {
      // Rotate around Y (yaw) then X (pitch)
      const x1 = p.x * cosY - p.z * sinY;
      const z1 = p.x * sinY + p.z * cosY;
      const y2 = p.y * cosP - z1 * sinP;
      const z2 = p.y * sinP + z1 * cosP + zoom;
      if (z2 <= 0.2) return null;
      return {
        x: w / 2 + (x1 * focal) / z2,
        y: h / 2 - (y2 * focal) / z2,
        z: z2,
      };
    };

    // Draw floor grid
    ctx.lineWidth = 1;
    const gridExtent = 6;
    for (let i = -gridExtent; i <= gridExtent; i++) {
      const a = project({ x: i, y: -1, z: -gridExtent });
      const b = project({ x: i, y: -1, z: gridExtent });
      if (a && b) {
        ctx.strokeStyle = i === 0 ? 'rgba(74, 222, 128, 0.45)' : 'rgba(255, 255, 255, 0.08)';
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      const c = project({ x: -gridExtent, y: -1, z: i });
      const d = project({ x: gridExtent, y: -1, z: i });
      if (c && d) {
        ctx.strokeStyle = i === 0 ? 'rgba(248, 113, 113, 0.5)' : 'rgba(255, 255, 255, 0.08)';
        ctx.beginPath();
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(d.x, d.y);
        ctx.stroke();
      }
    }

    // Light vector
    const light = { x: 0.45, y: 0.78, z: -0.43 };

    const drawPolys: Array<{
      pts: Array<{ x: number; y: number }>;
      depth: number;
      fill: string;
      stroke: string;
      lineWidth: number;
    }> = [];

    for (const obj of objects) {
      const geom = buildGeometry(obj.kind, obj.scale);
      const isSel = obj.id === selectedId;
      const worldVerts = geom.verts.map((v) => ({
        x: v.x + obj.pos[0],
        y: v.y + obj.pos[1],
        z: v.z + obj.pos[2],
      }));

      for (const face of geom.faces) {
        const v0 = worldVerts[face[0]];
        const v1 = worldVerts[face[1]];
        const v2 = worldVerts[face[2]];

        const ux = v1.x - v0.x;
        const uy = v1.y - v0.y;
        const uz = v1.z - v0.z;
        const vx = v2.x - v0.x;
        const vy = v2.y - v0.y;
        const vz = v2.z - v0.z;

        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz) || 1;
        const dot = Math.max(0.18, (nx * light.x + ny * light.y + nz * light.z) / len);

        const projected = face.map((idx) => project(worldVerts[idx]));
        if (projected.some((p) => p === null)) continue;
        const valid = projected as Array<{ x: number; y: number; z: number }>;

        // Backface cull for solid/rendered
        if (shading !== 'wireframe' && valid.length >= 3) {
          const cross2d =
            (valid[1].x - valid[0].x) * (valid[2].y - valid[0].y) -
            (valid[1].y - valid[0].y) * (valid[2].x - valid[0].x);
          if (cross2d > 0) continue;
        }

        const avgZ = valid.reduce((s, p) => s + p.z, 0) / valid.length;
        const baseShade = shading === 'rendered' ? Math.round(70 + dot * 165) : Math.round(65 + dot * 130);
        const fill =
          shading === 'wireframe'
            ? 'transparent'
            : shading === 'rendered'
            ? `rgb(${Math.min(255, baseShade + 10)}, ${Math.min(255, baseShade + 4)}, ${Math.max(
                40,
                baseShade - 10
              )})`
            : `rgb(${baseShade}, ${baseShade}, ${baseShade + 4})`;

        drawPolys.push({
          pts: valid.map((p) => ({ x: p.x, y: p.y })),
          depth: avgZ,
          fill,
          stroke: isSel
            ? shading === 'wireframe'
              ? '#f97316'
              : 'rgba(249, 115, 22, 0.7)'
            : 'rgba(15, 23, 42, 0.55)',
          lineWidth: isSel ? 1.4 : 0.8,
        });
      }
    }

    drawPolys.sort((a, b) => b.depth - a.depth);
    for (const poly of drawPolys) {
      ctx.beginPath();
      poly.pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      if (poly.fill !== 'transparent') {
        ctx.fillStyle = poly.fill;
        ctx.fill();
      }
      ctx.strokeStyle = poly.stroke;
      ctx.lineWidth = poly.lineWidth;
      ctx.stroke();
    }
  }, [objects, selectedId, shading, yaw, pitch, zoom]);

  const addMesh = (kind: MeshKind) => {
    const idx = objects.length;
    const offset = ((idx % 4) - 1.5) * 1.6;
    const newObj: SceneObject = {
      id: `obj-${Date.now()}`,
      name: `${kind.charAt(0).toUpperCase() + kind.slice(1)}.00${idx}`,
      kind,
      pos: [offset, 0, ((Math.floor(idx / 4) % 3) - 1) * 1.6],
      scale: 0.9,
      color: '#9ca3af',
    };
    setObjects((prev) => [...prev, newObj]);
    setSelectedId(newObj.id);
    setStatusMsg(`Added ${newObj.name}`);
  };

  const deleteSelected = () => {
    setObjects((prev) => {
      const next = prev.filter((o) => o.id !== selectedId);
      if (next.length > 0) setSelectedId(next[0].id);
      return next;
    });
  };

  return (
    <div className="flex flex-1 flex-col min-h-0 bg-[#1d1d1d] text-slate-200 font-sans">
      {/* Blender Top Menu Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-3 py-2 bg-[#232323] border-b border-[#383838] text-xs shrink-0">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="font-semibold text-amber-400">Blender 4.3.2</span>
          <span className="text-slate-500">|</span>
          <button
            type="button"
            onClick={() => addMesh('cube')}
            className="px-2 py-1 rounded bg-[#323232] hover:bg-[#3e3e3e] transition-colors"
          >
            + Cube
          </button>
          <button
            type="button"
            onClick={() => addMesh('sphere')}
            className="px-2 py-1 rounded bg-[#323232] hover:bg-[#3e3e3e] transition-colors"
          >
            + UV Sphere
          </button>
          <button
            type="button"
            onClick={() => addMesh('cone')}
            className="px-2 py-1 rounded bg-[#323232] hover:bg-[#3e3e3e] transition-colors"
          >
            + Cone
          </button>
          <button
            type="button"
            onClick={() => addMesh('pyramid')}
            className="px-2 py-1 rounded bg-[#323232] hover:bg-[#3e3e3e] transition-colors"
          >
            + Pyramid
          </button>
          <button
            type="button"
            onClick={deleteSelected}
            className="px-2 py-1 rounded bg-[#323232] hover:bg-rose-900/60 text-slate-300 transition-colors"
          >
            Delete
          </button>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {(['wireframe', 'solid', 'rendered'] as ShadingMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setShading(mode)}
              className={`px-2.5 py-1 rounded capitalize transition-colors ${
                shading === mode
                  ? 'bg-[#e87d0d] text-white font-medium'
                  : 'bg-[#323232] text-slate-300 hover:bg-[#3e3e3e]'
              }`}
            >
              {mode}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              onRenderFrame();
              setStatusMsg('Rendered frame saved to ~/render_0001.png (Cycles)');
            }}
            className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white font-medium transition-colors"
          >
            Render
          </button>
          <button
            type="button"
            onClick={onQuit}
            className="px-2.5 py-1 rounded bg-[#3a3a3a] hover:bg-[#4a4a4a] text-slate-100 transition-colors"
          >
            Quit (Esc)
          </button>
        </div>
      </div>

      {/* Interactive 3D Viewport + Scene Outliner */}
      <div className="flex flex-1 min-h-0">
        <div className="flex-1 relative min-w-0">
          <canvas
            ref={canvasRef}
            onMouseDown={(e) => {
              dragRef.current = { active: true, x: e.clientX, y: e.clientY };
            }}
            onMouseMove={(e) => {
              if (!dragRef.current.active) return;
              const dx = e.clientX - dragRef.current.x;
              const dy = e.clientY - dragRef.current.y;
              dragRef.current = { active: true, x: e.clientX, y: e.clientY };
              setYaw((y) => y + dx * 0.008);
              setPitch((p) => Math.max(-1.4, Math.min(1.4, p + dy * 0.008)));
            }}
            onMouseUp={() => {
              dragRef.current.active = false;
            }}
            onMouseLeave={() => {
              dragRef.current.active = false;
            }}
            onWheel={(e) => {
              setZoom((z) => Math.max(2.4, Math.min(16, z + e.deltaY * 0.004)));
            }}
            className="w-full h-full block cursor-grab active:cursor-grabbing"
          />
          <div className="absolute top-3 left-3 text-[11px] font-mono text-slate-300/80 pointer-events-none">
            User Perspective · {shading.toUpperCase()}
          </div>
        </div>

        {/* Minimal Scene Collection Panel */}
        <div className="w-48 bg-[#252525] border-l border-[#383838] p-2.5 text-xs hidden sm:flex flex-col gap-1.5 overflow-y-auto">
          <div className="text-[11px] font-semibold text-slate-400 mb-1">Scene Collection</div>
          {objects.map((obj) => (
            <button
              key={obj.id}
              type="button"
              onClick={() => setSelectedId(obj.id)}
              className={`px-2 py-1.5 rounded text-left truncate transition-colors ${
                obj.id === selectedId
                  ? 'bg-[#e87d0d]/25 text-amber-300 border border-[#e87d0d]/50'
                  : 'text-slate-300 hover:bg-[#323232] border border-transparent'
              }`}
            >
              {obj.name}
            </button>
          ))}
        </div>
      </div>

      {/* Status Bar */}
      <div className="flex items-center justify-between px-3 py-1 bg-[#181818] border-t border-[#383838] text-[11px] font-mono text-slate-400 shrink-0">
        <span>{statusMsg}</span>
        <span>Drag: Orbit · Scroll: Zoom · Objects: {objects.length}</span>
      </div>
    </div>
  );
};
