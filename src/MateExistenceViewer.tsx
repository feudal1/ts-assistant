import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  mapMateEntitiesToComponents,
  mateExistsInAssembly,
  mateLineCenters,
} from "./mateAnnotationExistence";
import {
  collectMatePointCloudLayers,
  componentDisplayLabel,
  type MatePointCloudLayer,
  type Point3,
} from "./mateAnnotationPointCloudVisual";
import type {
  AssemblyComponentPointCloudRow,
  RegisteredMateRow,
} from "./mateAnnotationTypes";

type Quat = [number, number, number, number];
type Vec3 = [number, number, number];

type ViewState = {
  quat: Quat;
  zoom: number;
  panX: number;
  panY: number;
};

const IDENTITY_QUAT: Quat = [1, 0, 0, 0];
const INITIAL_VIEW: ViewState = {
  quat: quatFromYawPitch(0.55, -0.32),
  zoom: 1,
  panX: 0,
  panY: 0,
};

const MISSING_COLOR = "#ea580c";
const MISSING_SELECTED = "#c2410c";
const EXISTING_COLOR = "#94a3b8";
const VIEW_PAD = 24;
const MAX_RENDER_POINTS = 15000;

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
};

type ProjectedMate = {
  mateName: string;
  exists: boolean;
  mid: { sx: number; sy: number };
};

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

function quatFromTwoVectors(v0: Vec3, v1: Vec3): Quat {
  const dot = Math.max(-1, Math.min(1, v0[0] * v1[0] + v0[1] * v1[1] + v0[2] * v1[2]));
  if (dot > 0.99995) return IDENTITY_QUAT;
  const angle = Math.acos(dot);
  if (dot < -0.99995) {
    const ortho: Vec3 = Math.abs(v0[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const ax = v0[1] * ortho[2] - v0[2] * ortho[1];
    const ay = v0[2] * ortho[0] - v0[0] * ortho[2];
    const az = v0[0] * ortho[1] - v0[1] * ortho[0];
    return quatFromAxisAngle(ax, ay, az, Math.PI);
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

function computePointBounds(points: Point3[]): Bounds | null {
  if (points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p[0]);
    minY = Math.min(minY, p[1]);
    minZ = Math.min(minZ, p[2]);
    maxX = Math.max(maxX, p[0]);
    maxY = Math.max(maxY, p[1]);
    maxZ = Math.max(maxZ, p[2]);
  }
  return {
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
    cz: (minZ + maxZ) / 2,
    span: Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1),
  };
}

function projectPoint(
  p: Point3,
  bounds: Bounds,
  view: ViewState,
  width: number,
  height: number,
): { sx: number; sy: number } {
  const baseScale = (Math.min(width, height) - VIEW_PAD * 2) / bounds.span;
  const scale = baseScale * view.zoom;
  const local: Point3 = [p[0] - bounds.cx, p[1] - bounds.cy, p[2] - bounds.cz];
  const [rx, ry] = quatApply(view.quat, local);
  return {
    sx: width / 2 + rx * scale + view.panX,
    sy: height / 2 - ry * scale + view.panY,
  };
}

function hasAssemblyPointCloud(components?: AssemblyComponentPointCloudRow[]): boolean {
  return Boolean(components?.some((c) => Array.isArray(c.points) && c.points.length > 0));
}

function uniquePartLabels(labels: { label: string }[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of labels) {
    const n = item.label.trim();
    if (!n || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out;
}

function drawCloudBoundingBox(
  ctx: CanvasRenderingContext2D,
  points: Point3[],
  bounds: Bounds,
  view: ViewState,
  width: number,
  height: number,
  color: string,
  alpha: number,
) {
  if (points.length === 0) return;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p[0]);
    minY = Math.min(minY, p[1]);
    minZ = Math.min(minZ, p[2]);
    maxX = Math.max(maxX, p[0]);
    maxY = Math.max(maxY, p[1]);
    maxZ = Math.max(maxZ, p[2]);
  }
  const corners: Point3[] = [
    [minX, minY, minZ],
    [maxX, minY, minZ],
    [minX, maxY, minZ],
    [maxX, maxY, minZ],
    [minX, minY, maxZ],
    [maxX, minY, maxZ],
    [minX, maxY, maxZ],
    [maxX, maxY, maxZ],
  ];
  const projected = corners.map((p) => projectPoint(p, bounds, view, width, height));
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.2;
  const edges = [
    [0, 1], [1, 3], [3, 2], [2, 0],
    [4, 5], [5, 7], [7, 6], [6, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  ctx.beginPath();
  for (const [i, j] of edges) {
    ctx.moveTo(projected[i].sx, projected[i].sy);
    ctx.lineTo(projected[j].sx, projected[j].sy);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function drawPointCloudLayers(
  ctx: CanvasRenderingContext2D,
  layers: MatePointCloudLayer[],
  bounds: Bounds,
  view: ViewState,
  width: number,
  height: number,
) {
  let totalPoints = 0;
  for (const layer of layers) totalPoints += layer.points.length;
  const sampleRate = totalPoints > MAX_RENDER_POINTS ? MAX_RENDER_POINTS / totalPoints : 1;

  for (const layer of layers) {
    const groups = layer.componentPoints && layer.componentPoints.length > 0
      ? layer.componentPoints
      : layer.points.length > 0
        ? [layer.points]
        : [];
    for (const pts of groups) {
      drawCloudBoundingBox(
        ctx,
        pts,
        bounds,
        view,
        width,
        height,
        layer.color,
        layer.muted ? 0.28 : 0.4,
      );
    }
  }

  const twoPi = Math.PI * 2;
  for (const layer of layers) {
    const pts = layer.points;
    if (pts.length === 0) continue;
    const step = sampleRate < 1 ? Math.max(1, Math.floor(1 / sampleRate)) : 1;
    ctx.globalAlpha = layer.muted ? 0.38 : 0.55;
    ctx.fillStyle = layer.color;
    ctx.beginPath();
    const radius = layer.muted ? 1.6 : 1.9;
    for (let i = 0; i < pts.length; i += step) {
      const pt = projectPoint(pts[i], bounds, view, width, height);
      ctx.moveTo(pt.sx + radius, pt.sy);
      ctx.arc(pt.sx, pt.sy, radius, 0, twoPi);
    }
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function fallbackLayoutCenters(mates: RegisteredMateRow[]): Map<string, Point3> {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const mate of mates) {
    for (const ent of mate.entities ?? []) {
      const n = (ent.componentName || ent.componentPath || "").trim() || "?";
      if (seen.has(n)) continue;
      seen.add(n);
      names.push(n);
    }
  }
  const map = new Map<string, Point3>();
  const count = Math.max(names.length, 1);
  names.forEach((name, i) => {
    const a = (i / count) * Math.PI * 2;
    map.set(name, [Math.cos(a) * 80, Math.sin(a) * 80, 0]);
  });
  return map;
}

type MateExistenceViewerProps = {
  mates: RegisteredMateRow[];
  assemblyComponents?: AssemblyComponentPointCloudRow[];
  existingMateNames: Set<string>;
  selectedMateName: string;
  onSelectMissingMate: (mateName: string) => void;
};

export default function MateExistenceViewer({
  mates,
  assemblyComponents,
  existingMateNames,
  selectedMateName,
  onSelectMissingMate,
}: MateExistenceViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const viewRef = useRef<ViewState>(INITIAL_VIEW);
  const hitRef = useRef<ProjectedMate[]>([]);
  const movedRef = useRef(false);

  const [view, setView] = useState<ViewState>(INITIAL_VIEW);
  const [size, setSize] = useState({ width: 520, height: 360 });
  viewRef.current = view;

  const fallbackCenters = useMemo(() => fallbackLayoutCenters(mates), [mates]);
  const hasCloud = hasAssemblyPointCloud(assemblyComponents);
  const cloudLayers = useMemo(
    () => collectMatePointCloudLayers(mates, assemblyComponents),
    [mates, assemblyComponents],
  );

  const mateDraws = useMemo(() => {
    return mates.map((mate) => {
      const exists = mateExistsInAssembly(mate.mateName, existingMateNames);
      const anchors = mapMateEntitiesToComponents(mate, assemblyComponents ?? []);
      let centers = mateLineCenters(anchors);
      let labels = anchors.map((a) => ({
        label: componentDisplayLabel(a.entity.componentName, a.entity.componentPath),
        center: a.center,
      }));
      if (centers.length < 2 && !hasCloud) {
        const names = (mate.entities ?? []).map(
          (e) => (e.componentName || e.componentPath || "").trim() || "?",
        );
        centers = names
          .map((n) => fallbackCenters.get(n))
          .filter((p): p is Point3 => p != null);
        labels = (mate.entities ?? []).map((ent) => {
          const n = (ent.componentName || ent.componentPath || "").trim() || "?";
          return {
            label: componentDisplayLabel(ent.componentName, ent.componentPath),
            center: fallbackCenters.get(n) ?? null,
          };
        });
      }
      return { mate, exists, centers, labels };
    });
  }, [mates, assemblyComponents, existingMateNames, fallbackCenters, hasCloud]);

  const bounds = useMemo(() => {
    // 有装配体点云时只按点云计算包围盒，与左侧预览一致。
    // 不要把示意图圆心（±80）或失败映射混进 mm 坐标，否则加载完成后整幅会被拉乱。
    if (hasCloud) {
      const pts: Point3[] = [];
      for (const layer of cloudLayers) {
        for (const p of layer.points) pts.push(p);
      }
      return computePointBounds(pts);
    }
    const pts: Point3[] = [];
    for (const layer of cloudLayers) {
      for (const p of layer.points) pts.push(p);
    }
    for (const row of mateDraws) {
      for (const c of row.centers) pts.push(c);
    }
    return computePointBounds(pts);
  }, [cloudLayers, hasCloud, mateDraws]);

  const onSelectMissingMateRef = useRef(onSelectMissingMate);
  onSelectMissingMateRef.current = onSelectMissingMate;

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { width, height } = size;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);

    if (!bounds || (mateDraws.length === 0 && cloudLayers.length === 0)) {
      ctx.fillStyle = "#86909c";
      ctx.font = "13px Microsoft YaHei UI, sans-serif";
      ctx.fillText("暂无记录配合可对照", 16, 28);
      hitRef.current = [];
      return;
    }

    if (cloudLayers.length > 0) {
      drawPointCloudLayers(ctx, cloudLayers, bounds, viewRef.current, width, height);
    }

    const hits: ProjectedMate[] = [];
    const existingRows = mateDraws.filter((r) => r.exists);
    const missingRows = mateDraws.filter((r) => !r.exists);

    const drawRow = (row: (typeof mateDraws)[number], selected: boolean) => {
      if (row.centers.length < 2) return;
      const projected = row.centers.map((p) => projectPoint(p, bounds, viewRef.current, width, height));
      const color = row.exists ? EXISTING_COLOR : selected ? MISSING_SELECTED : MISSING_COLOR;
      ctx.strokeStyle = color;
      ctx.lineWidth = selected ? 3.5 : row.exists ? 1.4 : 2.4;
      ctx.setLineDash(row.exists ? [5, 4] : []);
      ctx.beginPath();
      ctx.moveTo(projected[0].sx, projected[0].sy);
      for (let i = 1; i < projected.length; i++) {
        ctx.lineTo(projected[i].sx, projected[i].sy);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      for (const pt of projected) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, selected ? 5 : 3.5, 0, Math.PI * 2);
        ctx.fill();
      }

      const midIdx = Math.floor(projected.length / 2);
      const a = projected[midIdx - 1] ?? projected[0];
      const b = projected[midIdx] ?? projected[projected.length - 1];
      const mid = { sx: (a.sx + b.sx) / 2, sy: (a.sy + b.sy) / 2 };
      ctx.font = `${selected ? 12 : 11}px Microsoft YaHei UI, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      ctx.strokeText(row.mate.mateName, mid.sx, mid.sy - 6);
      ctx.fillStyle = color;
      ctx.fillText(row.mate.mateName, mid.sx, mid.sy - 6);
      hits.push({ mateName: row.mate.mateName, exists: row.exists, mid });
    };

    for (const row of existingRows) drawRow(row, false);
    for (const row of missingRows) {
      drawRow(row, row.mate.mateName === selectedMateName);
    }

    hitRef.current = hits;
  }, [bounds, cloudLayers, mateDraws, selectedMateName, size]);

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
      const h = Math.max(160, Math.floor(entry.contentRect.height));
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
      movedRef.current = false;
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
      };
      canvas.setPointerCapture(ev.pointerId);
    };

    const onPointerMove = (ev: PointerEvent) => {
      const session = dragRef.current;
      if (!session || session.pointerId !== ev.pointerId) return;
      if (Math.hypot(ev.clientX - session.startClientX, ev.clientY - session.startClientY) > 4) {
        movedRef.current = true;
      }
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
      const deltaQ = quatFromTwoVectors(session.startBall, endBall);
      setView((prev) => ({ ...prev, quat: quatMultiply(deltaQ, session.startQuat) }));
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (dragRef.current?.pointerId !== ev.pointerId) return;
      const dragged = movedRef.current;
      dragRef.current = null;
      try {
        canvas.releasePointerCapture(ev.pointerId);
      } catch {
        /* noop */
      }
      if (dragged || ev.button !== 0) return;
      const [x, y] = canvasPointerPos(ev, canvas);
      let best: ProjectedMate | null = null;
      let bestDist = 28;
      for (const hit of hitRef.current) {
        if (hit.exists) continue;
        const d = Math.hypot(hit.mid.sx - x, hit.mid.sy - y);
        if (d < bestDist) {
          bestDist = d;
          best = hit;
        }
      }
      if (best) onSelectMissingMateRef.current(best.mateName);
    };

    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const factor = ev.deltaY > 0 ? 0.9 : 1.1;
      setView((prev) => ({ ...prev, zoom: Math.max(0.2, Math.min(5, prev.zoom * factor)) }));
    };

    const onContextMenu = (ev: MouseEvent) => ev.preventDefault();
    const onDoubleClick = (ev: MouseEvent) => {
      ev.preventDefault();
      setView(INITIAL_VIEW);
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("contextmenu", onContextMenu);
    canvas.addEventListener("dblclick", onDoubleClick);
    return () => {
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("contextmenu", onContextMenu);
      canvas.removeEventListener("dblclick", onDoubleClick);
    };
  }, []);

  return (
    <div className="mate-annotation-viewer">
      <div className="mate-annotation-viewer-toolbar">
        <span>底层点云同左图 · 橙线=未生成（可点选） · 灰线=已存在（不可点） · 零件名见下方列表</span>
        <button type="button" className="part-drawing-btn" onClick={() => setView(INITIAL_VIEW)}>
          重置视角
        </button>
      </div>
      <div ref={wrapRef} className="mate-annotation-viewer-wrap">
        <canvas
          ref={canvasRef}
          className="mate-annotation-viewer-canvas"
          width={size.width}
          height={size.height}
          aria-label="记录配合在当前装配体中的存在情况"
        />
      </div>
      <ul className="mate-existence-part-list" aria-label="配合零件">
        {mateDraws.map((row) => {
          const parts = uniquePartLabels(row.labels);
          const selected = !row.exists && row.mate.mateName === selectedMateName;
          return (
            <li key={row.mate.mateName}>
              <button
                type="button"
                className={[
                  "mate-existence-part-row",
                  row.exists ? "mate-existence-part-row--exists" : "mate-existence-part-row--missing",
                  selected ? "mate-existence-part-row--selected" : "",
                ].join(" ")}
                disabled={row.exists}
                title={row.exists ? "已存在于装配体，不能生成" : "点选后可生成配合"}
                onClick={() => {
                  if (!row.exists) onSelectMissingMate(row.mate.mateName);
                }}
              >
                <span
                  className="mate-annotation-legend-swatch"
                  style={{ background: row.exists ? EXISTING_COLOR : MISSING_COLOR }}
                />
                <span className="mate-existence-part-row-mate">{row.mate.mateName}</span>
                <span className="mate-existence-part-row-parts">
                  {parts.length > 0 ? parts.join(" × ") : "无零件名"}
                </span>
                <span className="mate-existence-part-row-status">
                  {row.exists ? "已存在" : "未生成"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
