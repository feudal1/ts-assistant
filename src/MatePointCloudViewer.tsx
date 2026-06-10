import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AssemblyComponentPointCloudRow, RegisteredMateRow } from "./mateAnnotationTypes";
import {
  BACKGROUND_COLOR,
  collectMatePointCloudLayers,
  REGISTERED_ONLY_COLOR,
  REGISTERED_ONLY_STROKE,
  type MatePointCloudLayer,
  type Point3,
} from "./mateAnnotationPointCloudVisual";

/** 四元数 w,x,y,z */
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

type Bounds = {
  cx: number;
  cy: number;
  cz: number;
  span: number;
};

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
  return quatMultiply(
    quatFromAxisAngle(0, 1, 0, yaw),
    quatFromAxisAngle(1, 0, 0, pitch),
  );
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

/** Shoemake 轨迹球：拖拽方向与模型旋转一致 */
function mapToTrackball(x: number, y: number, width: number, height: number): Vec3 {
  const cx = width * 0.5;
  const cy = height * 0.5;
  const r = Math.min(width, height) * 0.46;
  let nx = (x - cx) / r;
  let ny = (cy - y) / r;
  const d2 = nx * nx + ny * ny;
  if (d2 <= 1) {
    return [nx, ny, Math.sqrt(1 - d2)];
  }
  const d = Math.sqrt(d2);
  return [nx / d, ny / d, 0];
}

function computeBounds(layers: MatePointCloudLayer[]): Bounds {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const layer of layers) {
    for (const p of layer.points) {
      minX = Math.min(minX, p[0]);
      minY = Math.min(minY, p[1]);
      minZ = Math.min(minZ, p[2]);
      maxX = Math.max(maxX, p[0]);
      maxY = Math.max(maxY, p[1]);
      maxZ = Math.max(maxZ, p[2]);
    }
  }

  return {
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
    cz: (minZ + maxZ) / 2,
    span: Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1),
  };
}

function drawPointCloud(
  ctx: CanvasRenderingContext2D,
  layers: MatePointCloudLayer[],
  bounds: Bounds,
  view: ViewState,
  width: number,
  height: number,
) {
  const pad = 24;
  const baseScale = (Math.min(width, height) - pad * 2) / bounds.span;
  const scale = baseScale * view.zoom;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);

  type DrawItem = {
    sx: number;
    sy: number;
    depth: number;
    color: string;
    radius: number;
    alpha: number;
    registeredOnly: boolean;
  };

  const items: DrawItem[] = [];

  for (const layer of layers) {
    const baseR = layer.registeredOnly
      ? 2.2
      : layer.muted
        ? 1.6
        : layer.points.length <= 48
          ? 3
          : 2.2;
    const baseAlpha = layer.muted ? (layer.registeredOnly ? 0.95 : 0.5) : 0.92;

    for (const p of layer.points) {
      const local: Point3 = [p[0] - bounds.cx, p[1] - bounds.cy, p[2] - bounds.cz];
      const [rx, ry, rz] = quatApply(view.quat, local);
      items.push({
        sx: width / 2 + rx * scale + view.panX,
        sy: height / 2 - ry * scale + view.panY,
        depth: rz,
        color: layer.color,
        radius: baseR,
        alpha: baseAlpha,
        registeredOnly: layer.registeredOnly === true,
      });
    }
  }

  items.sort((a, b) => a.depth - b.depth);

  for (const item of items) {
    const depthFactor = 0.72 + 0.28 * (1 / (1 + Math.exp(-item.depth / (bounds.span * 0.08))));
    ctx.globalAlpha = item.alpha * depthFactor;
    ctx.fillStyle = item.registeredOnly ? REGISTERED_ONLY_COLOR : item.color;
    ctx.beginPath();
    ctx.arc(item.sx, item.sy, item.radius, 0, Math.PI * 2);
    ctx.fill();
    if (item.registeredOnly) {
      ctx.strokeStyle = REGISTERED_ONLY_STROKE;
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }
  }

  ctx.globalAlpha = 1;
}

type MatePointCloudViewerProps = {
  mates: RegisteredMateRow[];
  assemblyComponents?: AssemblyComponentPointCloudRow[];
  hasFullAssembly?: boolean;
};

export default function MatePointCloudViewer({
  mates,
  assemblyComponents,
  hasFullAssembly = false,
}: MatePointCloudViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const viewRef = useRef<ViewState>(INITIAL_VIEW);

  const [view, setView] = useState<ViewState>(INITIAL_VIEW);
  const [size, setSize] = useState({ width: 720, height: 420 });

  viewRef.current = view;

  const layers = useMemo(
    () => collectMatePointCloudLayers(mates, assemblyComponents),
    [mates, assemblyComponents],
  );

  const bounds = useMemo(() => computeBounds(layers), [layers]);
  const legendLayers = useMemo(() => layers.filter((l) => !l.muted), [layers]);
  const unregisteredLayer = useMemo(
    () => layers.find((l) => l.muted && !l.registeredOnly),
    [layers],
  );
  const registeredOnlyLayer = useMemo(() => layers.find((l) => l.registeredOnly), [layers]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || layers.length === 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    drawPointCloud(ctx, layers, bounds, viewRef.current, size.width, size.height);
  }, [layers, bounds, size.width, size.height]);

  useEffect(() => {
    redraw();
  }, [redraw, view]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(320, Math.floor(entry.contentRect.width));
      const h = Math.max(280, Math.min(520, Math.floor(w * 0.58)));
      setSize({ width: w, height: h });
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
      const mode: DragMode = ev.button === 2 ? "pan" : "orbit";
      dragRef.current = {
        mode,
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
      setView((prev) => ({
        ...prev,
        quat: quatMultiply(deltaQ, session.startQuat),
      }));
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (dragRef.current?.pointerId !== ev.pointerId) return;
      dragRef.current = null;
      try {
        canvas.releasePointerCapture(ev.pointerId);
      } catch {
        /* noop */
      }
    };

    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const step = ev.ctrlKey ? 0.04 : 0.1;
      const factor = ev.deltaY > 0 ? 1 - step : 1 + step;
      setView((prev) => ({
        ...prev,
        zoom: Math.max(0.2, Math.min(5, prev.zoom * factor)),
      }));
    };

    const onDoubleClick = (ev: MouseEvent) => {
      ev.preventDefault();
      setView(INITIAL_VIEW);
    };

    const onContextMenu = (ev: MouseEvent) => {
      ev.preventDefault();
    };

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
  }, []);

  const resetView = () => setView(INITIAL_VIEW);

  if (layers.length === 0) return null;

  return (
    <div className="mate-annotation-viewer">
      <div className="mate-annotation-viewer-toolbar">
        <span>左拖旋转 · 右拖平移 · Alt 精细旋转 · 滚轮缩放 · 双击重置</span>
        <button type="button" className="part-drawing-btn" onClick={resetView}>
          重置视角
        </button>
      </div>
      <div ref={wrapRef} className="mate-annotation-viewer-wrap">
        <canvas
          ref={canvasRef}
          className="mate-annotation-viewer-canvas"
          width={size.width}
          height={size.height}
          aria-label="可旋转的装配体点云预览"
        />
      </div>
      <ul className="mate-annotation-viewer-legend">
        {hasFullAssembly && unregisteredLayer ? (
          <li>
            <span className="mate-annotation-legend-swatch" style={{ background: BACKGROUND_COLOR }} />
            未注册零件（{unregisteredLayer.points.length} 点）
          </li>
        ) : null}
        {hasFullAssembly && registeredOnlyLayer ? (
          <li>
            <span
              className="mate-annotation-legend-swatch"
              style={{
                background: REGISTERED_ONLY_COLOR,
                boxShadow: `inset 0 0 0 1px ${REGISTERED_ONLY_STROKE}`,
              }}
            />
            已注册拓扑·无配合（{registeredOnlyLayer.points.length} 点）
          </li>
        ) : null}
        {legendLayers.slice(0, 10).map((layer) => (
          <li key={layer.label}>
            <span className="mate-annotation-legend-swatch" style={{ background: layer.color }} />
            {layer.label}（{layer.points.length} 点）
          </li>
        ))}
        {legendLayers.length > 10 ? (
          <li className="mate-annotation-viewer-legend-more">
            … 另有 {legendLayers.length - 10} 个功能构件类型
          </li>
        ) : null}
      </ul>
    </div>
  );
}
