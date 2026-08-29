import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { colorForCategoryIndex, parsePoints, type Point3 } from "./mateAnnotationPointCloudVisual";
import type { PartFaceCloudRow } from "./partFaceAnnotationTypes";

type Quat = [number, number, number, number];
type Vec3 = [number, number, number];
type ViewState = { quat: Quat; zoom: number; panX: number; panY: number };
type Bounds = { cx: number; cy: number; cz: number; span: number };
type DragMode = "orbit" | "pan";
type DragSession = {
  mode: DragMode;
  pointerId: number;
  startQuat: Quat;
  startBall: Vec3;
  startPanX: number;
  startPanY: number;
  startClientX: number;
  startClientY: number;
  fine: boolean;
};

const IDENTITY_QUAT: Quat = [1, 0, 0, 0];
const INITIAL_VIEW: ViewState = {
  quat: quatFromYawPitch(0.55, -0.32),
  zoom: 1.8,
  panX: 0,
  panY: 0,
};
const MIN_ZOOM = 0.08;
const MAX_ZOOM = 24;
const SELECTED_STROKE = "#f59e0b";
const EDGE_COLOR = "#0f172a";
const HOLE_COLOR = "#334155";
const CLICK_MOVE_PX = 6;
const PICK_RADIUS_PX = 12;
const FACE_PALETTE = [
  "#3b82f6",
  "#f97316",
  "#22c55e",
  "#a855f7",
  "#ef4444",
  "#06b6d4",
  "#eab308",
  "#ec4899",
  "#14b8a6",
  "#8b5cf6",
  "#84cc16",
  "#f43f5e",
  "#0ea5e9",
  "#d946ef",
  "#65a30d",
  "#fb7185",
];

function faceKey(face: PartFaceCloudRow): string {
  return `${face.bodyName}\0${face.faceIndex}`;
}

function displayName(face: PartFaceCloudRow): string {
  return face.faceLabel.trim() || face.predictedFaceLabel?.trim() || `面 ${face.faceIndex}`;
}

function hashString(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

function colorForFace(face: PartFaceCloudRow): string {
  const custom = (face.colorHex ?? "").trim();
  if (custom) return custom.startsWith("#") ? custom : `#${custom}`;
  const labeled = face.faceLabel.trim();
  if (labeled) return colorForCategoryIndex(hashString(labeled));
  const predicted = face.predictedFaceLabel?.trim() ?? "";
  if (predicted) return colorForCategoryIndex(hashString(predicted));
  return FACE_PALETTE[Math.abs(face.faceIndex) % FACE_PALETTE.length];
}

function collectFacePoints(face: PartFaceCloudRow): Point3[] {
  const out: Point3[] = [];
  const push = (raw?: number[][]) => {
    for (const p of parsePoints(raw)) out.push(p);
  };
  push(face.meshVertices);
  if (face.loops) {
    for (const loop of face.loops) push(loop.points);
  }
  push(face.points);
  return out;
}

function parseHex(color: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return [59, 130, 246];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function shadeFill(hex: string, lambert: number, selected: boolean, labeled: boolean): string {
  const [r, g, b] = parseHex(hex);
  const k = 0.34 + 0.66 * Math.max(0.12, lambert);
  const boost = selected ? 1.1 : labeled ? 1 : 0.96;
  const a = selected ? 0.9 : labeled ? 0.82 : 0.72;
  return `rgba(${Math.min(255, Math.round(r * k * boost))},${Math.min(255, Math.round(g * k * boost))},${Math.min(255, Math.round(b * k * boost))},${a})`;
}

function pointInTriangle(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): boolean {
  const v0x = cx - ax;
  const v0y = cy - ay;
  const v1x = bx - ax;
  const v1y = by - ay;
  const v2x = px - ax;
  const v2y = py - ay;
  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;
  const denom = dot00 * dot11 - dot01 * dot01;
  if (Math.abs(denom) < 1e-12) return false;
  const u = (dot11 * dot02 - dot01 * dot12) / denom;
  const v = (dot00 * dot12 - dot01 * dot02) / denom;
  return u >= 0 && v >= 0 && u + v <= 1;
}

function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-8) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function quatFromAxisAngle(ax: number, ay: number, az: number, angle: number): Quat {
  const half = angle * 0.5;
  const s = Math.sin(half);
  const len = Math.hypot(ax, ay, az);
  if (len < 1e-8) return IDENTITY_QUAT;
  const inv = s / len;
  return [Math.cos(half), ax * inv, ay * inv, az * inv];
}

function quatMultiply(a: Quat, b: Quat): Quat {
  const [w1, x1, y1, z1] = a;
  const [w2, x2, y2, z2] = b;
  return [
    w1 * w2 - x1 * x2 - y1 * y2 - z1 * z2,
    w1 * x2 + x1 * w2 + y1 * z2 - z1 * y2,
    w1 * y2 - x1 * z2 + y1 * w2 + z1 * x2,
    w1 * z2 + x1 * y2 - y1 * x2 + z1 * w2,
  ];
}

function quatApply(q: Quat, p: Point3): Point3 {
  const [w, x, y, z] = q;
  const [px, py, pz] = p;
  const ix = w * px + y * pz - z * py;
  const iy = w * py + z * px - x * pz;
  const iz = w * pz + x * py - y * px;
  const iw = -x * px - y * py - z * pz;
  return [
    ix * w + iw * -x + iy * -z - iz * -y,
    iy * w + iw * -y + iz * -x - ix * -z,
    iz * w + iw * -z + ix * -y - iy * -x,
  ];
}

function quatFromYawPitch(yaw: number, pitch: number): Quat {
  return quatMultiply(quatFromAxisAngle(0, 1, 0, yaw), quatFromAxisAngle(1, 0, 0, pitch));
}

function quatFromTwoVectors(v0: Vec3, v1: Vec3, fine: boolean): Quat {
  const dot = Math.max(-1, Math.min(1, v0[0] * v1[0] + v0[1] * v1[1] + v0[2] * v1[2]));
  if (dot > 0.99995) return IDENTITY_QUAT;
  let angle = Math.acos(dot);
  if (fine) angle *= 0.32;
  if (dot < -0.99995) {
    const ortho: Vec3 = Math.abs(v0[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const ax = v0[1] * ortho[2] - v0[2] * ortho[1];
    const ay = v0[2] * ortho[0] - v0[0] * ortho[2];
    const az = v0[0] * ortho[1] - v0[1] * ortho[0];
    return quatFromAxisAngle(ax, ay, az, fine ? Math.PI * 0.32 : Math.PI);
  }
  const ax = v0[1] * v1[2] - v0[2] * v1[1];
  const ay = v0[2] * v1[0] - v0[0] * v1[2];
  const az = v0[0] * v1[1] - v0[1] * v1[0];
  return quatFromAxisAngle(ax, ay, az, angle);
}

function canvasPointerPos(ev: PointerEvent, canvas: HTMLCanvasElement): [number, number] {
  const rect = canvas.getBoundingClientRect();
  const x = ((ev.clientX - rect.left) / rect.width) * canvas.width;
  const y = ((ev.clientY - rect.top) / rect.height) * canvas.height;
  return [x, y];
}

function mapToTrackball(x: number, y: number, width: number, height: number): Vec3 {
  const cx = width * 0.5;
  const cy = height * 0.5;
  const r = Math.min(width, height) * 0.46;
  let nx = (x - cx) / r;
  let ny = (cy - y) / r;
  const d2 = nx * nx + ny * ny;
  if (d2 <= 1) return [nx, ny, Math.sqrt(1 - d2)];
  const d = Math.sqrt(d2);
  return [nx / d, ny / d, 0];
}

function computeBounds(faces: PartFaceCloudRow[]): Bounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  // 面片件的外形常比配合小数十倍。必须一起参与取景，否则外形会被裁掉，
  // 用户也无法判断彩色配合面在链条/面片上的实际位置。
  for (const face of faces) {
    for (const p of collectFacePoints(face)) {
      minX = Math.min(minX, p[0]);
      minY = Math.min(minY, p[1]);
      minZ = Math.min(minZ, p[2]);
      maxX = Math.max(maxX, p[0]);
      maxY = Math.max(maxY, p[1]);
      maxZ = Math.max(maxZ, p[2]);
    }
  }
  if (!Number.isFinite(minX)) return null;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1);
  return { cx, cy, cz, span };
}

type PickTri = {
  key: string;
  depth: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  cx: number;
  cy: number;
};

type PickEdge = {
  key: string;
  depth: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
};

type PickSet = { tris: PickTri[]; edges: PickEdge[] };

export default function PartFacePointCloudViewer({
  faces,
  selectedKey,
  onSelect,
}: {
  faces: PartFaceCloudRow[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ width: 640, height: 420 });
  const [view, setView] = useState<ViewState>(INITIAL_VIEW);
  const viewRef = useRef(view);
  const dragRef = useRef<DragSession | null>(null);
  const hitsRef = useRef<PickSet>({ tris: [], edges: [] });
  viewRef.current = view;

  const bounds = useMemo(() => computeBounds(faces), [faces]);
  const frameKey = faces.map((f) => `${f.bodyName}:${f.faceIndex}`).join("|");

  useEffect(() => {
    setView(INITIAL_VIEW);
  }, [frameKey]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !bounds) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    hitsRef.current = drawFaces(ctx, faces, selectedKey, bounds, viewRef.current, size.width, size.height);
  }, [bounds, faces, selectedKey, size.height, size.width]);

  useEffect(() => {
    redraw();
  }, [redraw, view]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(240, Math.floor(entry.contentRect.width));
      const h = Math.max(220, Math.floor(entry.contentRect.height));
      if (w <= 0 || h <= 0) return;
      setSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    });
    ro.observe(wrap);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const onPointerDown = (ev: PointerEvent) => {
      if (ev.button !== 0 && ev.button !== 2) return;
      ev.preventDefault();
      const [x, y] = canvasPointerPos(ev, canvas);
      dragRef.current = {
        mode: ev.button === 2 ? "pan" : "orbit",
        pointerId: ev.pointerId,
        startQuat: viewRef.current.quat,
        startBall: mapToTrackball(x, y, canvas.width, canvas.height),
        startPanX: viewRef.current.panX,
        startPanY: viewRef.current.panY,
        startClientX: ev.clientX,
        startClientY: ev.clientY,
        fine: ev.altKey,
      };
      canvas.setPointerCapture(ev.pointerId);
    };

    const onPointerMove = (ev: PointerEvent) => {
      const session = dragRef.current;
      if (!session || session.pointerId !== ev.pointerId) return;
      if (session.mode === "pan") {
        setView((prev) => ({
          ...prev,
          panX: session.startPanX + (ev.clientX - session.startClientX),
          panY: session.startPanY + (ev.clientY - session.startClientY),
        }));
        return;
      }
      const [x, y] = canvasPointerPos(ev, canvas);
      const endBall = mapToTrackball(x, y, canvas.width, canvas.height);
      const deltaQ = quatFromTwoVectors(session.startBall, endBall, session.fine);
      setView((prev) => ({ ...prev, quat: quatMultiply(deltaQ, session.startQuat) }));
    };

    const onPointerUp = (ev: PointerEvent) => {
      const session = dragRef.current;
      if (!session || session.pointerId !== ev.pointerId) return;
      dragRef.current = null;
      try {
        canvas.releasePointerCapture(ev.pointerId);
      } catch {
        /* noop */
      }
      if (session.mode !== "orbit") return;
      const moved = Math.hypot(ev.clientX - session.startClientX, ev.clientY - session.startClientY);
      if (moved > CLICK_MOVE_PX) return;
      const [x, y] = canvasPointerPos(ev, canvas);
      const { tris, edges } = hitsRef.current;
      const frontTris = [...tris].sort((a, b) => b.depth - a.depth);
      for (const tri of frontTris) {
        if (pointInTriangle(x, y, tri.ax, tri.ay, tri.bx, tri.by, tri.cx, tri.cy)) {
          onSelect(tri.key);
          return;
        }
      }
      let bestKey: string | null = null;
      let bestD = PICK_RADIUS_PX;
      let bestDepth = -Infinity;
      for (const edge of edges) {
        const d = distToSegment(x, y, edge.x1, edge.y1, edge.x2, edge.y2);
        if (d < bestD - 0.4 || (Math.abs(d - bestD) < 0.4 && edge.depth > bestDepth)) {
          bestD = d;
          bestDepth = edge.depth;
          bestKey = edge.key;
        }
      }
      if (bestKey) onSelect(bestKey);
    };

    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const step = ev.ctrlKey ? 0.06 : 0.16;
      const factor = ev.deltaY > 0 ? 1 - step : 1 + step;
      setView((prev) => ({ ...prev, zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prev.zoom * factor)) }));
    };

    const onDoubleClick = (ev: MouseEvent) => {
      ev.preventDefault();
      setView(INITIAL_VIEW);
    };

    const onContextMenu = (ev: MouseEvent) => ev.preventDefault();

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("dblclick", onDoubleClick);
    canvas.addEventListener("contextmenu", onContextMenu);
    return () => {
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("dblclick", onDoubleClick);
      canvas.removeEventListener("contextmenu", onContextMenu);
    };
  }, [onSelect]);

  const labeledNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const face of faces) {
      const name = face.faceLabel.trim() || face.predictedFaceLabel?.trim();
      if (!name) continue;
      if (!names.has(name)) names.set(name, colorForFace(face));
    }
    return [...names.entries()];
  }, [faces]);

  if (!bounds) {
    return <div className="mate-annotation-preview-empty">当前零件没有可显示的面几何。</div>;
  }

  return (
    <div className="mate-annotation-viewer">
      <div className="mate-annotation-viewer-toolbar">
        <span>色块=曲面 · 黑线=边框（细线=孔）· 单击选面 · 左拖旋转 · 右拖平移 · 滚轮放大看细节</span>
        <button type="button" className="part-drawing-btn" onClick={() => setView(INITIAL_VIEW)}>
          重置视角
        </button>
      </div>
      <div ref={wrapRef} className="mate-annotation-viewer-wrap part-face-viewer-wrap">
        <canvas
          ref={canvasRef}
          className="mate-annotation-viewer-canvas"
          width={size.width}
          height={size.height}
          aria-label="零件面曲面与边框，单击选中一个面"
        />
      </div>
      <ul className="mate-annotation-viewer-legend">
        <li>
          <span className="mate-annotation-legend-swatch" style={{ background: FACE_PALETTE[0] }} />
          未标注面（按索引上色）
        </li>
        <li>
          <span className="mate-annotation-legend-swatch" style={{ background: SELECTED_STROKE }} />
          当前选中
        </li>
        {labeledNames.slice(0, 8).map(([name, color]) => (
          <li key={name}>
            <span className="mate-annotation-legend-swatch" style={{ background: color }} />
            {name}
          </li>
        ))}
      </ul>
    </div>
  );
}

function drawFaces(
  ctx: CanvasRenderingContext2D,
  faces: PartFaceCloudRow[],
  selectedKey: string | null,
  bounds: Bounds,
  view: ViewState,
  width: number,
  height: number,
): PickSet {
  const pad = 24;
  const scale = ((Math.min(width, height) - pad * 2) / bounds.span) * view.zoom;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(0, 0, width, height);

  const project = (p: Point3) => {
    const local: Point3 = [p[0] - bounds.cx, p[1] - bounds.cy, p[2] - bounds.cz];
    const [rx, ry, rz] = quatApply(view.quat, local);
    return {
      sx: width / 2 + rx * scale + view.panX,
      sy: height / 2 - ry * scale + view.panY,
      x: rx,
      y: ry,
      z: rz,
    };
  };

  type FillTri = {
    background: boolean;
    selected: boolean;
    fill: string;
    depth: number;
    ax: number;
    ay: number;
    bx: number;
    by: number;
    cx: number;
    cy: number;
  };
  type StrokeLoop = {
    selected: boolean;
    isOuter: boolean;
    depth: number;
    pts: { sx: number; sy: number }[];
  };

  const fillTris: FillTri[] = [];
  const strokeLoops: StrokeLoop[] = [];
  const pick: PickSet = { tris: [], edges: [] };
  const light: Point3 = [0.28, 0.46, 0.84];

  for (const face of faces) {
    const key = faceKey(face);
    const background = face.isBackground === true;
    const selected = key === selectedKey;
    const labeled = !!face.faceLabel.trim();
    const base = colorForFace(face);
    const verts = parsePoints(face.meshVertices);
    const indices = face.meshIndices ?? [];
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const ia = indices[i];
      const ib = indices[i + 1];
      const ic = indices[i + 2];
      const pa = verts[ia];
      const pb = verts[ib];
      const pc = verts[ic];
      if (!pa || !pb || !pc) continue;
      const a = project(pa);
      const b = project(pb);
      const c = project(pc);
      const e1x = b.x - a.x;
      const e1y = b.y - a.y;
      const e1z = b.z - a.z;
      const e2x = c.x - a.x;
      const e2y = c.y - a.y;
      const e2z = c.z - a.z;
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      const nlen = Math.hypot(nx, ny, nz) || 1;
      const lambert = Math.abs((nx * light[0] + ny * light[1] + nz * light[2]) / nlen);
      const depth = (a.z + b.z + c.z) / 3;
      fillTris.push({
        background,
        selected: background ? false : selected,
        fill: background
          ? `rgba(51, 65, 85, ${0.72 + 0.20 * Math.max(0.12, lambert)})`
          : shadeFill(base, lambert, selected, labeled),
        depth,
        ax: a.sx,
        ay: a.sy,
        bx: b.sx,
        by: b.sy,
        cx: c.sx,
        cy: c.sy,
      });
      if (!background) {
        pick.tris.push({
          key,
          depth,
          ax: a.sx,
          ay: a.sy,
          bx: b.sx,
          by: b.sy,
          cx: c.sx,
          cy: c.sy,
        });
      }
    }

    const loops = face.loops ?? [];
    for (const loop of loops) {
      const pts = parsePoints(loop.points).map(project);
      if (pts.length < 2) continue;
      const depth = pts.reduce((s, p) => s + p.z, 0) / pts.length;
      strokeLoops.push({
        selected: background ? false : selected,
        isOuter: loop.isOuter !== false,
        depth: background ? depth - 1_000_000 : depth,
        pts,
      });
      if (!background) {
        for (let i = 0; i < pts.length - 1; i++) {
          pick.edges.push({
            key,
            depth: (pts[i].z + pts[i + 1].z) / 2,
            x1: pts[i].sx,
            y1: pts[i].sy,
            x2: pts[i + 1].sx,
            y2: pts[i + 1].sy,
          });
        }
      }
    }

    if (!background && verts.length === 0 && loops.length === 0) {
      const pts = parsePoints(face.points);
      for (const p of pts) {
        const q = project(p);
        pick.edges.push({
          key,
          depth: q.z,
          x1: q.sx,
          y1: q.sy,
          x2: q.sx,
          y2: q.sy,
        });
      }
    }
  }

  // 面片外形先画成半透明底图；配合面后画，不能被外形网格遮住。
  fillTris.sort(
    (a, b) => Number(b.background) - Number(a.background) || a.depth - b.depth || Number(a.selected) - Number(b.selected),
  );
  for (const tri of fillTris) {
    ctx.beginPath();
    ctx.moveTo(tri.ax, tri.ay);
    ctx.lineTo(tri.bx, tri.by);
    ctx.lineTo(tri.cx, tri.cy);
    ctx.closePath();
    ctx.fillStyle = tri.fill;
    ctx.fill();
  }

  strokeLoops.sort((a, b) => a.depth - b.depth || Number(a.selected) - Number(b.selected));
  for (const loop of strokeLoops) {
    if (loop.pts.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(loop.pts[0].sx, loop.pts[0].sy);
    for (let i = 1; i < loop.pts.length; i++) {
      ctx.lineTo(loop.pts[i].sx, loop.pts[i].sy);
    }
    ctx.closePath();
    ctx.strokeStyle = loop.selected ? SELECTED_STROKE : loop.isOuter ? EDGE_COLOR : HOLE_COLOR;
    ctx.lineWidth = loop.selected ? (loop.isOuter ? 2.4 : 1.8) : loop.isOuter ? 1.15 : 0.9;
    ctx.globalAlpha = loop.selected ? 1 : 0.88;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  const fallbackFaces = faces.filter(
    (face) =>
      (!face.meshIndices || face.meshIndices.length < 3) &&
      (!face.loops || face.loops.length === 0),
  );
  for (const face of fallbackFaces) {
    const key = faceKey(face);
    const background = face.isBackground === true;
    const selected = key === selectedKey;
    const pts = parsePoints(face.points).map(project);
    if (pts.length === 0) continue;
    ctx.fillStyle = background ? "#64748b" : selected ? SELECTED_STROKE : colorForFace(face);
    ctx.globalAlpha = background ? 0.34 : selected ? 1 : 0.75;
    ctx.beginPath();
    const r = background ? 1.1 : selected ? 3.4 : 2.4;
    for (const p of pts) {
      ctx.moveTo(p.sx + r, p.sy);
      ctx.arc(p.sx, p.sy, r, 0, Math.PI * 2);
    }
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  return pick;
}

export { displayName, faceKey };
