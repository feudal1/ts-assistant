import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import SketchReferencePanel, { REF_PANEL_MIN_WIDTH, type SketchRef } from "./SketchReferencePanel";
import { getChatProxyOrigin } from "./chatProxyUrl";
import {
  activeLayer,
  cloneDoc,
  docSignature,
  enqueueSketchPersist,
  getSketchImage,
  listSketchSnaps,
  loadDocLocal,
  loadSketchSnap,
  maxStrokeId,
  pruneSketchHistory,
  putSketchImage,
  saveDocLocal,
  saveSketchSnap,
  type MaskStroke,
  type Point,
  type SketchDoc,
  type SketchLayer,
  type SketchRefRecord,
  type SketchSnap,
  type Stroke,
} from "./sketchDocument";
import {
  clearSketchRefs,
  deleteSketchRef,
  loadSketchRefs,
  saveSketchRef,
  type StoredSketchRef,
} from "./sketchReferenceStore";

type Tool = "draw" | "erase" | "copy" | "select";

type Bounds = { minX: number; minY: number; maxX: number; maxY: number };
type ScaleHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
type SelectHandle = ScaleHandle | "rotate";
type SelectGesture = {
  mode: "move" | "scale" | "rotate";
  handle: SelectHandle | "move";
  start: Point;
  ids: number[];
  originals: Stroke[];
  bounds: Bounds;
  anchor: Point;
  cx: number;
  cy: number;
  dx: number;
  dy: number;
  sx: number;
  sy: number;
  rot: number;
};

const COLORS = ["#1a1a1a", "#e53935", "#1664ff", "#2e7d32", "#f9a825", "#8e24aa"];
const BACKUP_DEBOUNCE_MS = 1500;
const MINUTE_MS = 60_000;
const MIN_POINT_DIST = 1.2;
const REF_WIDTH_KEY = "sketch-page-ref-width-v1";
const REF_OPEN_KEY = "sketch-page-ref-open-v1";
const LAYERS_OPEN_KEY = "sketch-page-layers-open-v1";
const MAX_REFS = 20;

/** 手绘对照用的外部图库文章。点工具栏「参考图文章列表」后在新标签打开。 */
const SKETCH_REF_ARTICLES: { id: string; title: string; url: string }[] = [
  {
    id: "safebooru-1girl",
    title: "Safebooru · 1girl",
    url: "https://safebooru.org/index.php?page=post&s=list&tags=1girl",
  },
];
/** 按下 Ctrl+V 后等浏览器的 paste 事件；等不到（如 Safari 焦点不在可编辑区）就改用 Clipboard API 兜底。 */
const PASTE_FALLBACK_MS = 160;

let strokeSeq = 1;

function nextStrokeId(): number {
  strokeSeq += 1;
  return strokeSeq;
}

function cloneStrokes(strokes: Stroke[]): Stroke[] {
  return strokes.map((stroke) => ({
    ...stroke,
    points: stroke.points.map((point) => ({ ...point })),
  }));
}

function distToSegment(px: number, py: number, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - a.x, py - a.y);
  let t = ((px - a.x) * dx + (py - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

function strokeHitsPoint(stroke: Stroke, x: number, y: number, pad: number): boolean {
  const points = stroke.points;
  for (let i = 1; i < points.length; i += 1) {
    if (distToSegment(x, y, points[i - 1], points[i]) <= stroke.width / 2 + pad) return true;
  }
  return false;
}

/** 线段 ab 与 cd 相交时，返回交点在 ab 上的比例，不含端点。 */
function segmentCutT(a: Point, b: Point, c: Point, d: Point): number | null {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-8) return null;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / denom;
  const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / denom;
  if (t <= 1e-4 || t >= 1 - 1e-4 || u < -1e-4 || u > 1 + 1e-4) return null;
  return t;
}

function simplifyPath(path: Point[], minDist: number): Point[] {
  const out: Point[] = [path[0]];
  for (const point of path.slice(1)) {
    const last = out[out.length - 1];
    if (Math.hypot(point.x - last.x, point.y - last.y) >= minDist) out.push(point);
  }
  const end = path[path.length - 1];
  const last = out[out.length - 1];
  if (last.x !== end.x || last.y !== end.y) out.push(end);
  return out;
}

function polygonArea(poly: Point[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

/** 圈没合上时，不要用收口直线去包住整条长线；只取笔画自己交叉围出来的那一块。合不上就放弃。 */
function lassoPolygon(path: Point[]): Point[] | null {
  const simplified = simplifyPath(path, 3);
  if (simplified.length < 3) return null;
  const gap = Math.hypot(simplified[0].x - simplified[simplified.length - 1].x, simplified[0].y - simplified[simplified.length - 1].y);
  if (gap <= 72) return simplified;
  let best: Point[] | null = null;
  let bestArea = 0;
  const count = simplified.length;
  for (let i = 0; i < count - 3; i += 1) {
    for (let j = i + 2; j < count - 1; j += 1) {
      const t = segmentCutT(simplified[i], simplified[i + 1], simplified[j], simplified[j + 1]);
      if (t === null) continue;
      const hit = lerpPoint(simplified[i], simplified[i + 1], t);
      const loop = [hit, ...simplified.slice(i + 1, j + 1)];
      const area = polygonArea(loop);
      if (area > bestArea) {
        bestArea = area;
        best = loop;
      }
    }
  }
  if (best && bestArea >= 120) return best;
  return null;
}

function walkPolyline(points: Point[], step: number): Point[] {
  const out: Point[] = [];
  const push = (point: Point) => {
    const last = out[out.length - 1];
    if (!last || Math.hypot(point.x - last.x, point.y - last.y) >= 0.4) out.push(point);
  };
  push(points[0]);
  for (let i = 1; i < points.length; i += 1) {
    const from = points[i - 1];
    const to = points[i];
    const len = Math.hypot(to.x - from.x, to.y - from.y);
    const parts = Math.max(1, Math.ceil(len / step));
    for (let part = 1; part <= parts; part += 1) push(lerpPoint(from, to, part / parts));
  }
  return out;
}

function distToPolyEdge(point: Point, poly: Point[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i += 1) {
    best = Math.min(best, distToSegment(point.x, point.y, poly[i], poly[(i + 1) % poly.length]));
  }
  return best;
}

/** 按手绘圈把笔画切开。只保留真正落在圈内部的那一段，贴着圈边或整段中点碰巧在圈里的长线不会整段带走。 */
function splitStrokeByLasso(stroke: Stroke, poly: Point[]): { inside: Stroke[]; outside: Stroke[] } | null {
  if (poly.length < 3 || stroke.points.length < 2) return null;
  const samples = walkPolyline(stroke.points, 4);
  const insideAt = samples.map((point) => pointInFrame(point, poly) && distToPolyEdge(point, poly) > 0.8);
  if (!insideAt.some(Boolean)) return null;
  const pieces: { inside: boolean; points: Point[] }[] = [];
  let index = 0;
  while (index < samples.length) {
    const inside = insideAt[index];
    let end = index;
    while (end + 1 < samples.length && insideAt[end + 1] === inside) end += 1;
    const from = Math.max(0, index - (index > 0 ? 1 : 0));
    const to = Math.min(samples.length - 1, end + (end < samples.length - 1 ? 1 : 0));
    const points = samples.slice(from, to + 1);
    if (points.length >= 2 && polylineLength(points) >= 1.2) pieces.push({ inside, points });
    index = end + 1;
  }
  const inside = pieces.filter((piece) => piece.inside);
  const outside = pieces.filter((piece) => !piece.inside);
  if (inside.length === 0) return null;
  if (outside.length === 0 && inside.length === 1 && insideAt.every(Boolean)) return { inside: [stroke], outside: [] };
  return {
    inside: inside.map((piece) => ({ ...stroke, id: nextStrokeId(), points: piece.points })),
    outside: outside.map((piece) => ({ ...stroke, id: nextStrokeId(), points: piece.points })),
  };
}

function polylineLength(points: Point[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i += 1) length += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  return length;
}

/** 绕一圈或明显拐弯的是截断；近乎直线的拖动才是移动已截出的那段。 */
function pathIsCut(path: Point[]): boolean {
  if (path.length < 3) return false;
  let travel = 0;
  for (let i = 1; i < path.length; i += 1) travel += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
  const chord = Math.hypot(path[path.length - 1].x - path[0].x, path[path.length - 1].y - path[0].y);
  return travel > 28 && travel > chord * 1.35;
}

function circleCrossings(a: Point, b: Point, center: Point, radius: number): number[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const fx = a.x - center.x;
  const fy = a.y - center.y;
  const aa = dx * dx + dy * dy;
  const bb = 2 * (fx * dx + fy * dy);
  const cc = fx * fx + fy * fy - radius * radius;
  const disc = bb * bb - 4 * aa * cc;
  if (aa === 0 || disc < 0) return [];
  const root = Math.sqrt(disc);
  return [(-bb - root) / (2 * aa), (-bb + root) / (2 * aa)]
    .filter((t) => t >= 0 && t <= 1)
    .sort((p, q) => p - q);
}

function lerpPoint(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function pointOutside(point: Point, center: Point, radius: number): boolean {
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return dx * dx + dy * dy > radius * radius;
}

/** 用橡皮圆切开笔画，圆外的线段保留。 */
function eraseStroke<T extends { id: number; points: Point[]; width: number }>(stroke: T, center: Point, radius: number): T[] {
  const points = stroke.points;
  let touched = points.some((point) => !pointOutside(point, center, radius));
  const runs: Point[][] = [];
  let run: Point[] = [];
  const flush = () => {
    if (run.length >= 2) runs.push(run);
    run = [];
  };
  const push = (point: Point) => {
    const last = run[run.length - 1];
    if (!last || last.x !== point.x || last.y !== point.y) run.push(point);
  };

  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const aOut = pointOutside(a, center, radius);
    const bOut = pointOutside(b, center, radius);
    const ts = circleCrossings(a, b, center, radius);
    if (!aOut || !bOut || ts.length >= 2) touched = true;
    if (aOut && bOut && ts.length < 2) {
      push(a);
      push(b);
    } else if (aOut && bOut) {
      push(a);
      push(lerpPoint(a, b, ts[0]));
      flush();
      push(lerpPoint(a, b, ts[1]));
      push(b);
    } else if (aOut) {
      push(a);
      push(lerpPoint(a, b, ts[0] ?? 1));
      flush();
    } else if (bOut) {
      push(lerpPoint(a, b, ts[ts.length - 1] ?? 0));
      push(b);
    } else {
      flush();
    }
  }
  flush();
  if (!touched) return [stroke];
  return runs.map((runPoints) => ({ ...stroke, id: nextStrokeId(), points: runPoints }));
}

function eraseAt<T extends { id: number; points: Point[]; width: number }>(strokes: T[], x: number, y: number, radius: number): T[] {
  const center = { x, y };
  return strokes.flatMap((stroke) => eraseStroke(stroke, center, radius));
}

function translateStroke(stroke: Stroke, dx: number, dy: number): Stroke {
  return {
    ...stroke,
    id: nextStrokeId(),
    points: stroke.points.map((point) => ({ x: point.x + dx, y: point.y + dy })),
  };
}

/** 焦点在文字输入框里时，快捷键和粘贴都交还给输入框。滑块、按钮之类不算。 */
function isTextEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) {
    return !["range", "checkbox", "radio", "button", "submit", "reset", "color", "file", "image"].includes(target.type);
  }
  return false;
}

function makeRefId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function toSketchRef(row: StoredSketchRef): SketchRef {
  return { id: row.id, name: row.name, src: row.blob ? URL.createObjectURL(row.blob) : row.url ?? "" };
}

function revokeRef(ref: SketchRef) {
  if (ref.src.startsWith("blob:")) URL.revokeObjectURL(ref.src);
}

function imageFilesFrom(dt: DataTransfer | null): File[] {
  if (!dt) return [];
  const files: File[] = [];
  for (const item of Array.from(dt.items ?? [])) {
    if (item.kind !== "file" || !item.type.startsWith("image/")) continue;
    const file = item.getAsFile();
    if (file) files.push(file);
  }
  if (files.length === 0) {
    for (const file of Array.from(dt.files ?? [])) if (file.type.startsWith("image/")) files.push(file);
  }
  return files;
}

/** 没有图片文件时（如从网页拖图、部分应用复制的 HTML），尝试取图片地址。 */
function imageUrlFrom(dt: DataTransfer | null): string | null {
  if (!dt) return null;
  const html = dt.getData("text/html");
  if (html) {
    try {
      const src = new DOMParser().parseFromString(html, "text/html").querySelector("img")?.getAttribute("src")?.trim();
      if (src && /^(https?:|data:image\/)/i.test(src)) return src;
    } catch {
      /* 忽略 */
    }
  }
  const uri = dt
    .getData("text/uri-list")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith("#"));
  if (uri && /^https?:\/\/\S+\.(png|jpe?g|gif|webp|bmp|svg|avif)(\?\S*)?$/i.test(uri)) return uri;
  return null;
}

function traceStroke(ctx: CanvasRenderingContext2D, points: Point[], width: number, color: string) {
  const [first, ...rest] = points;
  if (!first) return;
  ctx.beginPath();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.moveTo(first.x, first.y);
  for (const point of rest) ctx.lineTo(point.x, point.y);
  ctx.stroke();
}

function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke) {
  traceStroke(ctx, stroke.points, stroke.width, stroke.color);
}

function drawContain(ctx: CanvasRenderingContext2D, img: CanvasImageSource & { naturalWidth: number; naturalHeight: number }, w: number, h: number) {
  const ir = img.naturalWidth / img.naturalHeight;
  if (!Number.isFinite(ir) || ir <= 0) return;
  const cr = w / h;
  const dw = ir > cr ? w : h * ir;
  const dh = ir > cr ? w / ir : h;
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

function sizedCanvas(slot: { current: HTMLCanvasElement | null }, w: number, h: number): HTMLCanvasElement {
  if (!slot.current) slot.current = document.createElement("canvas");
  const canvas = slot.current;
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return canvas;
}

function formatBackupTime(at: number): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  if (date.toDateString() === new Date().toDateString()) return time;
  return `${date.getMonth() + 1}/${date.getDate()} ${time}`;
}

function nextLayerName(layers: SketchLayer[]): string {
  let max = 0;
  for (const layer of layers) {
    const matched = /^图层\s*(\d+)$/.exec(layer.name);
    if (matched) max = Math.max(max, Number(matched[1]));
  }
  return `图层 ${Math.max(max, layers.length) + 1}`;
}

function strokeBounds(stroke: Stroke): Bounds {
  const pad = stroke.width / 2;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of stroke.points) {
    minX = Math.min(minX, point.x - pad);
    minY = Math.min(minY, point.y - pad);
    maxX = Math.max(maxX, point.x + pad);
    maxY = Math.max(maxY, point.y + pad);
  }
  return { minX, minY, maxX, maxY };
}

function unionBounds(strokes: Stroke[]): Bounds | null {
  if (strokes.length === 0) return null;
  const bounds = strokeBounds(strokes[0]);
  for (const stroke of strokes.slice(1)) {
    const next = strokeBounds(stroke);
    bounds.minX = Math.min(bounds.minX, next.minX);
    bounds.minY = Math.min(bounds.minY, next.minY);
    bounds.maxX = Math.max(bounds.maxX, next.maxX);
    bounds.maxY = Math.max(bounds.maxY, next.maxY);
  }
  return bounds;
}

function cornerPoints(bounds: Bounds): [Point, Point, Point, Point] {
  return [
    { x: bounds.minX, y: bounds.minY },
    { x: bounds.maxX, y: bounds.minY },
    { x: bounds.maxX, y: bounds.maxY },
    { x: bounds.minX, y: bounds.maxY },
  ];
}

function midPoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function mapSelectPoint(point: Point, gesture: SelectGesture): Point {
  if (gesture.mode === "move") return { x: point.x + gesture.dx, y: point.y + gesture.dy };
  if (gesture.mode === "rotate") {
    const x = point.x - gesture.cx;
    const y = point.y - gesture.cy;
    const c = Math.cos(gesture.rot);
    const s = Math.sin(gesture.rot);
    return { x: gesture.cx + x * c - y * s, y: gesture.cy + x * s + y * c };
  }
  return {
    x: gesture.anchor.x + (point.x - gesture.anchor.x) * gesture.sx,
    y: gesture.anchor.y + (point.y - gesture.anchor.y) * gesture.sy,
  };
}

function mapSelectStroke(stroke: Stroke, gesture: SelectGesture): Stroke {
  const width =
    gesture.mode === "scale" ? Math.max(0.4, (stroke.width * (Math.abs(gesture.sx) + Math.abs(gesture.sy))) / 2) : stroke.width;
  return { ...stroke, width, points: stroke.points.map((point) => mapSelectPoint(point, gesture)) };
}

function selectionFrame(bounds: Bounds, gesture: SelectGesture | null): Point[] {
  const corners = cornerPoints(bounds);
  if (!gesture) return corners;
  return corners.map((point) => mapSelectPoint(point, gesture));
}

function rotateHandle(corners: Point[]): Point {
  const top = midPoint(corners[0], corners[1]);
  const center = midPoint(corners[0], corners[2]);
  const dx = top.x - center.x;
  const dy = top.y - center.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: top.x + (dx / len) * 28, y: top.y + (dy / len) * 28 };
}

function frameHandles(corners: Point[]): Record<SelectHandle, Point> {
  return {
    nw: corners[0],
    n: midPoint(corners[0], corners[1]),
    ne: corners[1],
    e: midPoint(corners[1], corners[2]),
    se: corners[2],
    s: midPoint(corners[2], corners[3]),
    sw: corners[3],
    w: midPoint(corners[3], corners[0]),
    rotate: rotateHandle(corners),
  };
}

function nearestHandle(point: Point, corners: Point[]): SelectHandle | null {
  const handles = frameHandles(corners);
  let best: SelectHandle | null = null;
  let bestDist = Infinity;
  for (const key of Object.keys(handles) as SelectHandle[]) {
    const dist = Math.hypot(point.x - handles[key].x, point.y - handles[key].y);
    const limit = key === "rotate" ? 14 : 12;
    if (dist <= limit && dist < bestDist) {
      best = key;
      bestDist = dist;
    }
  }
  return best;
}

function pointInFrame(point: Point, corners: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = corners.length - 1; i < corners.length; j = i, i += 1) {
    const a = corners[i];
    const b = corners[j];
    const hit = a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y || 1e-6) + a.x;
    if (hit) inside = !inside;
  }
  return inside;
}

const OPPOSITE_HANDLE: Record<ScaleHandle, ScaleHandle> = {
  nw: "se",
  n: "s",
  ne: "sw",
  e: "w",
  se: "nw",
  s: "n",
  sw: "ne",
  w: "e",
};

export default function SketchPage() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const layerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseFileRef = useRef<HTMLInputElement | null>(null);
  const baseImgRef = useRef<HTMLImageElement | null>(null);
  const [doc, setDoc] = useState<SketchDoc>(() => {
    const loaded = loadDocLocal();
    strokeSeq = Math.max(strokeSeq, maxStrokeId(loaded));
    return loaded;
  });
  const docRef = useRef(doc);
  const undoRef = useRef<SketchDoc[]>([]);
  const toolRef = useRef<Tool>("draw");
  const colorRef = useRef(COLORS[0]);
  const widthRef = useRef(3);
  const draftRef = useRef<Stroke | MaskStroke | null>(null);
  const draftKindRef = useRef<"stroke" | "mask">("stroke");
  const maskEditingRef = useRef(false);
  const eraserRef = useRef<Point | null>(null);
  const marqueeRef = useRef<Point[] | null>(null);
  const copyDragRef = useRef<{
    x: number;
    y: number;
    dx: number;
    dy: number;
    ids: number[];
  } | null>(null);
  const selectGestureRef = useRef<SelectGesture | null>(null);
  const clipboardRef = useRef<Stroke[]>([]);
  const pasteNudgeRef = useRef(0);
  const drawingRef = useRef(false);
  const loadedAtRef = useRef(doc.updatedAt);
  const minuteSigRef = useRef("");

  const [tool, setTool] = useState<Tool>("draw");
  const [color, setColor] = useState(COLORS[0]);
  const [lineWidth, setLineWidth] = useState(3);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [status, setStatus] = useState("");
  const [canUndo, setCanUndo] = useState(false);
  const [maskEditing, setMaskEditing] = useState(false);
  const [tempAt, setTempAt] = useState<number | null>(null);
  const [minuteAt, setMinuteAt] = useState<number | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [recordsOpen, setRecordsOpen] = useState(false);
  const [records, setRecords] = useState<SketchSnap[]>([]);
  const [, setTick] = useState(0);

  const selectedRef = useRef<number[]>([]);

  // ---- 右侧参考图（只显示，不画进画布） ----
  const [refs, setRefs] = useState<SketchRef[]>([]);
  const refsRef = useRef<SketchRef[]>([]);
  const refRecordsRef = useRef<StoredSketchRef[]>([]);
  const [activeRefId, setActiveRefId] = useState<string | null>(null);
  const [refOpen, setRefOpen] = useState(() => {
    try {
      return localStorage.getItem(REF_OPEN_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const [refWidth, setRefWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(REF_WIDTH_KEY));
      return Number.isFinite(saved) && saved >= REF_PANEL_MIN_WIDTH ? saved : 360;
    } catch {
      return 360;
    }
  });
  const [dragOver, setDragOver] = useState(false);
  const [layersOpen, setLayersOpen] = useState(() => {
    try {
      return localStorage.getItem(LAYERS_OPEN_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const [articlesOpen, setArticlesOpen] = useState(false);
  const articlesWrapRef = useRef<HTMLDivElement | null>(null);
  /** 最近一次在本页 Ctrl+C 复制笔画的时间 */
  const strokeCopyAtRef = useRef(0);
  /** 系统剪贴板可能被换掉的最近时间（离开窗口 / 切走标签页 / 复制图片按钮 / 原生复制） */
  const systemClipAtRef = useRef(0);
  const pasteTimerRef = useRef<number | null>(null);

  const readActive = () => activeLayer(docRef.current);

  const commitDoc = useCallback((next: SketchDoc, rememberUndo: boolean) => {
    const stamped = { ...next, updatedAt: Date.now() };
    if (rememberUndo) {
      undoRef.current.push(cloneDoc(docRef.current));
      if (undoRef.current.length > 40) undoRef.current.shift();
      setCanUndo(true);
    }
    docRef.current = stamped;
    setDoc(stamped);
  }, []);

  const replaceActive = useCallback(
    (patch: Partial<SketchLayer>, rememberUndo: boolean) => {
      const current = docRef.current;
      commitDoc(
        {
          ...current,
          layers: current.layers.map((layer) => (layer.id === current.activeLayerId ? { ...layer, ...patch } : layer)),
        },
        rememberUndo,
      );
    },
    [commitDoc],
  );

  const paintLayer = (ctx: CanvasRenderingContext2D, layer: SketchLayer, w: number, h: number) => {
    if (!layer.mask) {
      for (const stroke of layer.strokes) drawStroke(ctx, stroke);
      return;
    }
    const colorCanvas = sizedCanvas(layerCanvasRef, w, h);
    const maskCanvas = sizedCanvas(maskCanvasRef, w, h);
    const colorCtx = colorCanvas.getContext("2d");
    const maskCtx = maskCanvas.getContext("2d");
    if (!colorCtx || !maskCtx) {
      for (const stroke of layer.strokes) drawStroke(ctx, stroke);
      return;
    }
    colorCtx.setTransform(1, 0, 0, 1, 0, 0);
    colorCtx.globalCompositeOperation = "source-over";
    colorCtx.clearRect(0, 0, w, h);
    for (const stroke of layer.strokes) drawStroke(colorCtx, stroke);
    maskCtx.setTransform(1, 0, 0, 1, 0, 0);
    maskCtx.globalCompositeOperation = "source-over";
    maskCtx.clearRect(0, 0, w, h);
    for (const stroke of layer.mask) {
      maskCtx.globalCompositeOperation = stroke.mode === "hide" ? "source-over" : "destination-out";
      traceStroke(maskCtx, stroke.points, stroke.width, "#ffffff");
    }
    maskCtx.globalCompositeOperation = "source-over";
    const wash = 1 - Math.max(0, Math.min(100, layer.maskFade ?? 90)) / 100;
    if (wash > 0) {
      colorCtx.globalCompositeOperation = "source-atop";
      colorCtx.globalAlpha = wash;
      colorCtx.drawImage(maskCanvas, 0, 0);
      colorCtx.globalAlpha = 1;
      colorCtx.globalCompositeOperation = "source-over";
    }
    ctx.drawImage(colorCanvas, 0, 0);
  };

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;
    const rect = stage.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    const base = baseImgRef.current;
    if (base && base.complete && base.naturalWidth > 0) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(100, docRef.current.baseFade)) / 100;
      drawContain(ctx, base, w, h);
      ctx.restore();
    }
    const draft = draftRef.current;
    const activeId = docRef.current.activeLayerId;
    const gesture = selectGestureRef.current;
    for (const layer of docRef.current.layers) {
      if (!layer.visible) continue;
      let shown = layer;
      if (gesture && layer.id === activeId) {
        const idSet = new Set(gesture.ids);
        shown = {
          ...shown,
          strokes: shown.strokes.map((stroke) => (idSet.has(stroke.id) ? mapSelectStroke(stroke, gesture) : stroke)),
        };
      }
      if (draft && layer.id === activeId) {
        if (draftKindRef.current === "mask" && layer.mask) shown = { ...shown, mask: [...(shown.mask ?? []), draft as MaskStroke] };
        else if (draftKindRef.current === "stroke") shown = { ...shown, strokes: [...shown.strokes, draft as Stroke] };
      }
      paintLayer(ctx, shown, w, h);
    }
    const drag = copyDragRef.current;
    const activeStrokes = readActive().strokes;
    if (drag && (drag.dx !== 0 || drag.dy !== 0)) {
      ctx.save();
      ctx.globalAlpha = 0.55;
      for (const stroke of activeStrokes) {
        if (!drag.ids.includes(stroke.id)) continue;
        drawStroke(ctx, {
          ...stroke,
          points: stroke.points.map((point) => ({ x: point.x + drag.dx, y: point.y + drag.dy })),
        });
      }
      ctx.restore();
    }
    const selected = new Set(selectedRef.current);
    if (toolRef.current === "select" && selected.size > 0 && readActive().visible) {
      ctx.save();
      ctx.strokeStyle = "#1664ff";
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (const stroke of activeStrokes) {
        if (!selected.has(stroke.id)) continue;
        const shown = gesture ? mapSelectStroke(stroke, gesture) : stroke;
        traceStroke(ctx, shown.points, Math.max(shown.width, 2), "#1664ff");
      }
      ctx.restore();
      const bounds = gesture ? gesture.bounds : unionBounds(activeStrokes.filter((stroke) => selected.has(stroke.id)));
      if (bounds) {
        const corners = selectionFrame(bounds, gesture);
        const handles = frameHandles(corners);
        ctx.save();
        ctx.strokeStyle = "#1664ff";
        ctx.fillStyle = "#1664ff";
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(corners[0].x, corners[0].y);
        for (const corner of corners.slice(1)) ctx.lineTo(corner.x, corner.y);
        ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([]);
        const top = midPoint(corners[0], corners[1]);
        ctx.beginPath();
        ctx.moveTo(top.x, top.y);
        ctx.lineTo(handles.rotate.x, handles.rotate.y);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(handles.rotate.x, handles.rotate.y, 5, 0, Math.PI * 2);
        ctx.fill();
        for (const key of ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as ScaleHandle[]) {
          const handle = handles[key];
          ctx.fillRect(handle.x - 4, handle.y - 4, 8, 8);
        }
        ctx.restore();
      }
    } else if (selected.size > 0 && readActive().visible && toolRef.current === "copy") {
      ctx.save();
      ctx.strokeStyle = "#1664ff";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      for (const stroke of activeStrokes) {
        if (!selected.has(stroke.id)) continue;
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const point of stroke.points) {
          minX = Math.min(minX, point.x);
          minY = Math.min(minY, point.y);
          maxX = Math.max(maxX, point.x);
          maxY = Math.max(maxY, point.y);
        }
        const pad = stroke.width / 2 + 4;
        ctx.strokeRect(minX - pad, minY - pad, maxX - minX + pad * 2, maxY - minY + pad * 2);
      }
      ctx.restore();
    }
    const marquee = marqueeRef.current;
    if (marquee && marquee.length > 0) {
      ctx.save();
      ctx.strokeStyle = "#1664ff";
      ctx.fillStyle = "rgba(22, 100, 255, 0.08)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(marquee[0].x, marquee[0].y);
      for (const point of marquee.slice(1)) ctx.lineTo(point.x, point.y);
      const gap = Math.hypot(marquee[0].x - marquee[marquee.length - 1].x, marquee[0].y - marquee[marquee.length - 1].y);
      if (marquee.length > 2 && gap <= 72) ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    const eraser = eraserRef.current;
    if (toolRef.current === "erase" && eraser) {
      ctx.beginPath();
      ctx.arc(eraser.x, eraser.y, Math.max(8, widthRef.current * 2), 0, Math.PI * 2);
      ctx.strokeStyle = "#9aa0a6";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }, []);

  useEffect(() => {
    redraw();
  }, [doc, selectedIds, maskEditing, redraw]);

  useEffect(() => {
    if (!articlesOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const wrap = articlesWrapRef.current;
      if (wrap && event.target instanceof Node && wrap.contains(event.target)) return;
      setArticlesOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setArticlesOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [articlesOpen]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new ResizeObserver(() => redraw());
    observer.observe(stage);
    return () => observer.disconnect();
  }, [redraw]);

  useEffect(() => {
    try {
      saveDocLocal(doc);
    } catch {
      setStatus("浏览器空间不够，这份画会改写入临时备份");
    }
  }, [doc]);

  useEffect(() => {
    const key = doc.baseImageKey;
    if (!key) {
      baseImgRef.current = null;
      redraw();
      return;
    }
    let cancelled = false;
    let url: string | null = null;
    void getSketchImage(key).then((blob) => {
      if (cancelled || !blob) return;
      url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        baseImgRef.current = img;
        redraw();
      };
      img.src = url;
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [doc.baseImageKey, redraw]);

  const snapshotRefRecords = async (): Promise<SketchRefRecord[]> => {
    const records: SketchRefRecord[] = [];
    for (const row of refRecordsRef.current) {
      let imageKey: string | null = null;
      if (row.blob) {
        imageKey = `ref:${row.id}`;
        await putSketchImage(imageKey, row.blob);
      }
      records.push({ id: row.id, name: row.name, createdAt: row.createdAt, imageKey, url: row.url });
    }
    return records;
  };

  const [backupReady, setBackupReady] = useState(false);
  const backupReadyRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const loadedAt = docRef.current.updatedAt;
    const loadedSig = docSignature(docRef.current);
    void (async () => {
      const temp = await loadSketchSnap("temp");
      if (!cancelled && temp) setTempAt(temp.at);
      if (
        !cancelled &&
        temp &&
        docRef.current.updatedAt === loadedAt &&
        temp.doc.updatedAt > loadedAt &&
        docSignature(temp.doc) !== loadedSig
      ) {
        strokeSeq = Math.max(strokeSeq, maxStrokeId(temp.doc));
        docRef.current = temp.doc;
        setDoc(temp.doc);
        setStatus("已从临时备份恢复");
      }
      const saved = await loadSketchSnap("saved");
      if (!cancelled && saved) setSavedAt(saved.at);
      if (!cancelled) {
        backupReadyRef.current = true;
        setBackupReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!backupReady) return;
    const timer = window.setTimeout(() => {
      const current = docRef.current;
      void enqueueSketchPersist(async () => {
        const refs = await snapshotRefRecords();
        const ok = await saveSketchSnap({ id: "temp", kind: "temp", at: Date.now(), doc: current, refs });
        if (ok) setTempAt(Date.now());
      });
    }, BACKUP_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [doc, refs, backupReady]);

  useEffect(() => {
    const paintSig = () => `${docSignature(docRef.current)}\n${refRecordsRef.current.map((row) => row.id).join(",")}`;
    minuteSigRef.current = paintSig();
    const writeTemp = () => {
      if (!backupReadyRef.current) return;
      const current = docRef.current;
      void enqueueSketchPersist(async () => {
        const refs = await snapshotRefRecords();
        await saveSketchSnap({ id: "temp", kind: "temp", at: Date.now(), doc: current, refs });
      });
    };
    const timer = window.setInterval(() => {
      const current = docRef.current;
      const sig = paintSig();
      if (sig === minuteSigRef.current) return;
      minuteSigRef.current = sig;
      const at = Date.now();
      void enqueueSketchPersist(async () => {
        const refs = await snapshotRefRecords();
        const ok = await saveSketchSnap({ id: `m-${at}`, kind: "minute", at, doc: current, refs });
        if (!ok) return;
        await pruneSketchHistory(current.baseImageKey ? [current.baseImageKey] : []);
        setMinuteAt(at);
      });
    }, MINUTE_MS);
    const onHide = () => {
      if (document.visibilityState === "hidden") writeTemp();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", writeTemp);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", writeTemp);
    };
  }, []);

  const localPoint = (event: ReactPointerEvent<HTMLCanvasElement>): Point => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const selectIds = (ids: number[]) => {
    selectedRef.current = ids;
    setSelectedIds(ids);
  };

  const undo = useCallback(() => {
    const prev = undoRef.current.pop();
    if (!prev) {
      setStatus("没有可撤销的操作");
      return;
    }
    const stamped = { ...prev, updatedAt: Date.now() };
    docRef.current = stamped;
    setDoc(stamped);
    selectIds([]);
    setCanUndo(undoRef.current.length > 0);
    setStatus("已撤销");
  }, []);

  const copyImage = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) {
      setStatus("导出图片失败");
      return;
    }
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      systemClipAtRef.current = Date.now();
      setStatus("已复制图片到剪贴板");
      return;
    } catch {
      // 浏览器不支持写剪贴板图片（非安全上下文 / Firefox），改走电脑接口
    }
    try {
      const res = await fetch(`${getChatProxyOrigin()}/api/clipboard-image`, {
        method: "POST",
        headers: { "Content-Type": "image/png" },
        body: blob,
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && data.ok) {
        systemClipAtRef.current = Date.now();
        setStatus("已通过电脑接口复制图片到剪贴板");
        return;
      }
      setStatus(`复制图片失败：${data.error || `接口返回 ${res.status}`}`);
      return;
    } catch {
      // 电脑接口也不可达（比如手机离线用）→ 下载兜底
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sketch-${Date.now()}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setStatus("剪贴板不可用，已改为下载 PNG 文件");
  }, []);

  const copySelection = useCallback(() => {
    const ids = new Set(selectedRef.current);
    const picked = readActive().strokes.filter((stroke) => ids.has(stroke.id));
    if (picked.length === 0) {
      setStatus("先用复制工具圈选笔画");
      return;
    }
    clipboardRef.current = cloneStrokes(picked);
    pasteNudgeRef.current = 0;
    strokeCopyAtRef.current = Date.now();
    setStatus(`已复制 ${picked.length} 笔，可再粘贴`);
  }, []);

  const pasteClipboard = useCallback(() => {
    const source = clipboardRef.current;
    if (source.length === 0) {
      setStatus("剪贴板里没有笔画");
      return;
    }
    pasteNudgeRef.current += 1;
    const nudge = 16 * pasteNudgeRef.current;
    const copies = source.map((stroke) => translateStroke(stroke, nudge, nudge));
    replaceActive({ strokes: [...readActive().strokes, ...copies] }, true);
    selectIds(copies.map((stroke) => stroke.id));
    setStatus(`已粘贴 ${copies.length} 笔`);
  }, [replaceActive]);

  const updateRefs = useCallback((next: SketchRef[]) => {
    refsRef.current = next;
    setRefs(next);
  }, []);

  const addRefs = useCallback(
    (items: Array<{ name: string; blob?: Blob; url?: string }>) => {
      if (items.length === 0) return;
      void (async () => {
      const resolved = await Promise.all(
        items.map(async (item) => {
          if (item.blob || !item.url) return item;
          try {
            const response = await fetch(item.url);
            if (!response.ok) return item;
            const blob = await response.blob();
            if (!blob.type.startsWith("image/")) return item;
            return { ...item, blob };
          } catch {
            return item;
          }
        }),
      );
      const now = Date.now();
      const rows: StoredSketchRef[] = resolved.map((item, index) => ({
        id: makeRefId(),
        name: item.name || "参考图",
        createdAt: now + index,
        blob: item.blob,
        url: item.url,
      }));
      const added = rows.map(toSketchRef);
      const all = [...refsRef.current, ...added];
      const dropped = all.length > MAX_REFS ? all.slice(0, all.length - MAX_REFS) : [];
      for (const ref of dropped) {
        revokeRef(ref);
        void deleteSketchRef(ref.id);
      }
      const kept = all.slice(-MAX_REFS);
      refRecordsRef.current = [
        ...refRecordsRef.current.filter((row) => kept.some((ref) => ref.id === row.id)),
        ...rows.filter((row) => kept.some((ref) => ref.id === row.id)),
      ];
      updateRefs(kept);
      setActiveRefId(added[added.length - 1].id);
      setRefOpen(true);
      for (const row of rows) void saveSketchRef(row);
      setStatus(added.length > 1 ? `已添加 ${added.length} 张参考图，会随备份保存` : "已添加参考图，会随备份保存");
      })();
    },
    [updateRefs],
  );

  const removeRef = useCallback(
    (id: string) => {
      const target = refsRef.current.find((ref) => ref.id === id);
      if (!target) return;
      const index = refsRef.current.indexOf(target);
      const next = refsRef.current.filter((ref) => ref.id !== id);
      revokeRef(target);
      void deleteSketchRef(id);
      refRecordsRef.current = refRecordsRef.current.filter((row) => row.id !== id);
      updateRefs(next);
      setActiveRefId(next[Math.min(index, next.length - 1)]?.id ?? null);
      setStatus(next.length > 0 ? "已删除这张参考图" : "参考图已全部删除");
    },
    [updateRefs],
  );

  const clearRefs = useCallback(() => {
    for (const ref of refsRef.current) revokeRef(ref);
    void clearSketchRefs();
    refRecordsRef.current = [];
    updateRefs([]);
    setActiveRefId(null);
    setStatus("参考图已全部删除");
  }, [updateRefs]);

  const applyRefRecords = useCallback(
    async (records: SketchRefRecord[]) => {
      const rows: StoredSketchRef[] = [];
      for (const record of records) {
        const blob = record.imageKey ? (await getSketchImage(record.imageKey)) ?? undefined : undefined;
        if (!blob && !record.url) continue;
        rows.push({ id: record.id, name: record.name, createdAt: record.createdAt, blob: blob ?? undefined, url: record.url });
      }
      for (const ref of refsRef.current) revokeRef(ref);
      await clearSketchRefs();
      for (const row of rows) await saveSketchRef(row);
      refRecordsRef.current = rows;
      const shown = rows.map(toSketchRef);
      updateRefs(shown);
      setActiveRefId(shown[shown.length - 1]?.id ?? null);
      if (shown.length > 0) setRefOpen(true);
    },
    [updateRefs],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let rows = await loadSketchRefs();
      if (cancelled) return;
      if (rows.length === 0) {
        const temp = await loadSketchSnap("temp");
        if (cancelled || !temp?.refs?.length) return;
        await applyRefRecords(temp.refs);
        return;
      }
      refRecordsRef.current = rows;
      const loaded = rows.map(toSketchRef);
      const known = new Set(refsRef.current.map((ref) => ref.id));
      updateRefs([...loaded.filter((ref) => !known.has(ref.id)), ...refsRef.current]);
      setActiveRefId((current) => current ?? loaded[loaded.length - 1].id);
    })();
    return () => {
      cancelled = true;
    };
  }, [applyRefRecords, updateRefs]);

  useEffect(
    () => () => {
      for (const ref of refsRef.current) revokeRef(ref);
      if (pasteTimerRef.current !== null) window.clearTimeout(pasteTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    try {
      localStorage.setItem(REF_OPEN_KEY, refOpen ? "1" : "0");
      localStorage.setItem(REF_WIDTH_KEY, String(refWidth));
      localStorage.setItem(LAYERS_OPEN_KEY, layersOpen ? "1" : "0");
    } catch {
      /* 忽略 */
    }
  }, [refOpen, refWidth, layersOpen]);

  /** 用 Clipboard API 读图（「粘贴参考图」按钮、以及 Ctrl+V 收不到 paste 事件时的兜底）。 */
  const readClipboardImages = useCallback(async (): Promise<Blob[] | null> => {
    const clip = navigator.clipboard;
    if (!clip || typeof clip.read !== "function") return null;
    try {
      const items = await clip.read();
      const blobs: Blob[] = [];
      for (const item of items) {
        const type = item.types.find((t) => t.startsWith("image/"));
        if (type) blobs.push(await item.getType(type));
      }
      return blobs;
    } catch {
      return null;
    }
  }, []);

  const pasteRefFromButton = useCallback(async () => {
    const blobs = await readClipboardImages();
    if (blobs === null) {
      setStatus("浏览器不允许按钮读取剪贴板，请直接按 Ctrl+V，或把图片拖进来");
    } else if (blobs.length === 0) {
      setStatus("剪贴板里没有图片，先复制一张图片");
    } else {
      addRefs(blobs.map((blob) => ({ name: "粘贴的图片", blob })));
    }
  }, [addRefs, readClipboardImages]);

  /** 刚在本页 Ctrl+C 复制了笔画、之后没离开过页面 → Ctrl+V 粘贴笔画；否则优先把剪贴板图片当参考图。 */
  const strokesPreferred = useCallback(
    () => clipboardRef.current.length > 0 && strokeCopyAtRef.current > systemClipAtRef.current,
    [],
  );

  const fallbackPaste = useCallback(async () => {
    if (strokesPreferred()) {
      pasteClipboard();
      return;
    }
    const blobs = await readClipboardImages();
    if (blobs && blobs.length > 0) {
      addRefs(blobs.map((blob) => ({ name: "粘贴的图片", blob })));
    } else if (clipboardRef.current.length > 0) {
      pasteClipboard();
    } else {
      setStatus(blobs === null ? "读取剪贴板失败，可以把图片拖进来" : "剪贴板里没有图片或笔画");
    }
  }, [addRefs, pasteClipboard, readClipboardImages, strokesPreferred]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTextEditable(event.target)) return;
      const meta = event.ctrlKey || event.metaKey;
      if (meta && event.key.toLowerCase() === "z") {
        event.preventDefault();
        undo();
      } else if (meta && event.key.toLowerCase() === "c") {
        event.preventDefault();
        copySelection();
      } else if (meta && event.key.toLowerCase() === "v") {
        // 这里不能 preventDefault，否则浏览器不触发 paste 事件，拿不到系统剪贴板里的图片
        if (pasteTimerRef.current !== null) window.clearTimeout(pasteTimerRef.current);
        pasteTimerRef.current = window.setTimeout(() => {
          pasteTimerRef.current = null;
          void fallbackPaste();
        }, PASTE_FALLBACK_MS);
      }
    };
    const onPaste = (event: ClipboardEvent) => {
      if (isTextEditable(event.target)) return;
      if (pasteTimerRef.current !== null) {
        window.clearTimeout(pasteTimerRef.current);
        pasteTimerRef.current = null;
      }
      event.preventDefault();
      if (strokesPreferred()) {
        pasteClipboard();
        return;
      }
      const files = imageFilesFrom(event.clipboardData);
      if (files.length > 0) {
        addRefs(files.map((file) => ({ name: file.name || "粘贴的图片", blob: file })));
        return;
      }
      const url = imageUrlFrom(event.clipboardData);
      if (url) {
        addRefs([{ name: "粘贴的图片", url }]);
      } else if (clipboardRef.current.length > 0) {
        pasteClipboard();
      } else {
        setStatus("剪贴板里没有图片，先复制一张图片再按 Ctrl+V");
      }
    };
    const markSystemClip = () => {
      systemClipAtRef.current = Date.now();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") markSystemClip();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("paste", onPaste);
    window.addEventListener("blur", markSystemClip);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("copy", markSystemClip);
    document.addEventListener("cut", markSystemClip);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("blur", markSystemClip);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("copy", markSystemClip);
      document.removeEventListener("cut", markSystemClip);
    };
  }, [addRefs, copySelection, fallbackPaste, pasteClipboard, strokesPreferred, undo]);

  const isDroppable = (event: ReactDragEvent<HTMLDivElement>) => {
    const types = Array.from(event.dataTransfer.types ?? []);
    return types.includes("Files") || types.includes("text/uri-list");
  };

  const onDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!isDroppable(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (!dragOver) setDragOver(true);
  };

  const onDragLeave = (event: ReactDragEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    setDragOver(false);
  };

  const onDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    setDragOver(false);
    const files = imageFilesFrom(event.dataTransfer);
    const url = files.length === 0 ? imageUrlFrom(event.dataTransfer) : null;
    if (files.length === 0 && !url) {
      if (isDroppable(event)) {
        event.preventDefault();
        setStatus("只能拖入图片");
      }
      return;
    }
    event.preventDefault();
    if (files.length > 0) addRefs(files.map((file) => ({ name: file.name || "拖入的图片", blob: file })));
    else if (url) addRefs([{ name: "拖入的图片", url }]);
  };

  const applyLive = (patch: Partial<SketchLayer>) => {
    const current = docRef.current;
    const stamped: SketchDoc = {
      ...current,
      updatedAt: Date.now(),
      layers: current.layers.map((layer) => (layer.id === current.activeLayerId ? { ...layer, ...patch } : layer)),
    };
    docRef.current = stamped;
    setDoc(stamped);
  };

  const pushUndo = () => {
    undoRef.current.push(cloneDoc(docRef.current));
    if (undoRef.current.length > 40) undoRef.current.shift();
    setCanUndo(true);
  };

  const startSelectGesture = (mode: SelectGesture["mode"], handle: SelectGesture["handle"], point: Point, ids: number[]) => {
    const originals = cloneStrokes(readActive().strokes.filter((stroke) => ids.includes(stroke.id)));
    const bounds = unionBounds(originals);
    if (!bounds) return;
    const corners = cornerPoints(bounds);
    const handles = frameHandles(corners);
    const anchor = handle !== "move" && handle !== "rotate" ? handles[OPPOSITE_HANDLE[handle]] : { x: bounds.minX, y: bounds.minY };
    selectGestureRef.current = {
      mode,
      handle,
      start: point,
      ids: [...ids],
      originals,
      bounds,
      anchor,
      cx: (bounds.minX + bounds.maxX) / 2,
      cy: (bounds.minY + bounds.maxY) / 2,
      dx: 0,
      dy: 0,
      sx: 1,
      sy: 1,
      rot: 0,
    };
  };

  const beginSelect = (point: Point) => {
    const ids = selectedRef.current;
    const selected = readActive().strokes.filter((stroke) => ids.includes(stroke.id));
    const bounds = unionBounds(selected);
    if (bounds && toolRef.current === "select") {
      const handle = nearestHandle(point, cornerPoints(bounds));
      if (handle) {
        startSelectGesture(handle === "rotate" ? "rotate" : "scale", handle, point, ids);
        marqueeRef.current = null;
        copyDragRef.current = null;
        return;
      }
    }
    selectGestureRef.current = null;
    copyDragRef.current = null;
    marqueeRef.current = [point];
  };

  const updateSelectGesture = (point: Point) => {
    const gesture = selectGestureRef.current;
    if (!gesture) return;
    if (gesture.mode === "move") {
      gesture.dx = point.x - gesture.start.x;
      gesture.dy = point.y - gesture.start.y;
    } else if (gesture.mode === "rotate") {
      const start = Math.atan2(gesture.start.y - gesture.cy, gesture.start.x - gesture.cx);
      const now = Math.atan2(point.y - gesture.cy, point.x - gesture.cx);
      gesture.rot = now - start;
    } else {
      const lockX = gesture.handle === "n" || gesture.handle === "s";
      const lockY = gesture.handle === "e" || gesture.handle === "w";
      const baseX = gesture.start.x - gesture.anchor.x;
      const baseY = gesture.start.y - gesture.anchor.y;
      let sx = lockX ? 1 : (point.x - gesture.anchor.x) / (baseX || 1e-6);
      let sy = lockY ? 1 : (point.y - gesture.anchor.y) / (baseY || 1e-6);
      if (!Number.isFinite(sx) || Math.abs(sx) < 0.05) sx = 0.05 * Math.sign(sx || 1);
      if (!Number.isFinite(sy) || Math.abs(sy) < 0.05) sy = 0.05 * Math.sign(sy || 1);
      gesture.sx = sx;
      gesture.sy = sy;
    }
  };

  const finishDrawnSelection = () => {
    const path = marqueeRef.current;
    marqueeRef.current = null;
    if (!path || path.length < 2) return;
    const end = path[path.length - 1];
    const dx = end.x - path[0].x;
    const dy = end.y - path[0].y;
    const selected = readActive().strokes.filter((stroke) => selectedRef.current.includes(stroke.id));
    const startedOnSelection = selected.some((stroke) => strokeHitsPoint(stroke, path[0].x, path[0].y, 8));
    if (!pathIsCut(path) && startedOnSelection && Math.hypot(dx, dy) >= 4) {
      if (toolRef.current === "copy") {
        const copies = selected.map((stroke) => translateStroke(stroke, dx, dy));
        clipboardRef.current = cloneStrokes(selected);
        pasteNudgeRef.current = 0;
        replaceActive({ strokes: [...readActive().strokes, ...copies] }, true);
        selectIds(copies.map((stroke) => stroke.id));
        setStatus(`已复制 ${copies.length} 段`);
      } else {
        const idSet = new Set(selectedRef.current);
        replaceActive(
          {
            strokes: readActive().strokes.map((stroke) =>
              idSet.has(stroke.id)
                ? { ...stroke, points: stroke.points.map((point) => ({ x: point.x + dx, y: point.y + dy })) }
                : stroke,
            ),
          },
          true,
        );
        setStatus(`已移动 ${selected.length} 段`);
      }
      return;
    }
    if (!pathIsCut(path)) {
      setStatus("画出一圈才会截断，按住线拖动不会把整条选走");
      return;
    }
    const poly = lassoPolygon(path);
    if (!poly) {
      selectIds([]);
      setStatus("圈还没合上，不会把整条线选走");
      return;
    }
    const next: Stroke[] = [];
    const ids: number[] = [];
    let cut = false;
    for (const stroke of readActive().strokes) {
      const parts = splitStrokeByLasso(stroke, poly);
      if (!parts) {
        next.push(stroke);
        continue;
      }
      const whole = parts.outside.length === 0 && parts.inside.length === 1 && parts.inside[0].id === stroke.id;
      if (whole) {
        next.push(stroke);
        ids.push(stroke.id);
        continue;
      }
      cut = true;
      next.push(...parts.outside, ...parts.inside);
      ids.push(...parts.inside.map((piece) => piece.id));
    }
    if (ids.length === 0) {
      selectIds([]);
      setStatus("圈里没有笔画");
      return;
    }
    if (cut) replaceActive({ strokes: next }, true);
    selectIds(ids);
    setStatus(
      toolRef.current === "select"
        ? `已截出 ${ids.length} 段，直线拖动这段可移动，方块缩放，圆点旋转`
        : `已截出 ${ids.length} 段，直线拖动这段可复制`,
    );
  };

  const finishSelectGesture = () => {
    const gesture = selectGestureRef.current;
    selectGestureRef.current = null;
    if (!gesture) return;
    const moved = gesture.mode === "move" && Math.hypot(gesture.dx, gesture.dy) >= 2;
    const scaled = gesture.mode === "scale" && (Math.abs(gesture.sx - 1) > 0.01 || Math.abs(gesture.sy - 1) > 0.01);
    const rotated = gesture.mode === "rotate" && Math.abs(gesture.rot) > 0.01;
    if (!moved && !scaled && !rotated) return;
    const mapped = new Map(gesture.originals.map((stroke) => [stroke.id, mapSelectStroke(stroke, gesture)]));
    replaceActive(
      { strokes: readActive().strokes.map((stroke) => mapped.get(stroke.id) ?? stroke) },
      true,
    );
    const label = gesture.mode === "move" ? "已移动" : gesture.mode === "rotate" ? "已旋转" : "已缩放";
    setStatus(`${label} ${gesture.ids.length} 笔`);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* 指针已结束时忽略 */
    }
    const point = localPoint(event);
    const layer = readActive();
    drawingRef.current = true;
    if (!layer.visible) setStatus("当前图层已隐藏，画上去要等显示后才看得见");
    if (toolRef.current === "draw") {
      if (maskEditingRef.current) {
        if (!layer.mask) {
          drawingRef.current = false;
          setStatus("先给当前图层加蒙版");
          return;
        }
        draftKindRef.current = "mask";
        draftRef.current = { id: nextStrokeId(), points: [point], width: Math.max(1, widthRef.current), mode: "hide" };
      } else {
        draftKindRef.current = "stroke";
        draftRef.current = {
          id: nextStrokeId(),
          points: [point],
          color: colorRef.current,
          width: widthRef.current,
        };
      }
      selectIds([]);
    } else if (toolRef.current === "erase") {
      pushUndo();
      eraserRef.current = point;
      const radius = Math.max(8, widthRef.current * 2);
      if (maskEditingRef.current) {
        if (!layer.mask) {
          undoRef.current.pop();
          setCanUndo(undoRef.current.length > 0);
          drawingRef.current = false;
          setStatus("先给当前图层加蒙版");
          return;
        }
        applyLive({ mask: eraseAt(layer.mask, point.x, point.y, radius) });
      } else {
        applyLive({ strokes: eraseAt(layer.strokes, point.x, point.y, radius) });
      }
    } else {
      beginSelect(point);
    }
    setTick((n) => n + 1);
    redraw();
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const point = localPoint(event);
    if (toolRef.current === "erase") {
      eraserRef.current = point;
      if (drawingRef.current) {
        const radius = Math.max(8, widthRef.current * 2);
        const layer = readActive();
        if (maskEditingRef.current && layer.mask) applyLive({ mask: eraseAt(layer.mask, point.x, point.y, radius) });
        else if (!maskEditingRef.current) applyLive({ strokes: eraseAt(layer.strokes, point.x, point.y, radius) });
      } else {
        redraw();
      }
      return;
    }
    if (!drawingRef.current) return;
    if (toolRef.current === "draw" && draftRef.current) {
      const last = draftRef.current.points[draftRef.current.points.length - 1];
      if (!last || Math.hypot(point.x - last.x, point.y - last.y) >= MIN_POINT_DIST) {
        draftRef.current.points.push(point);
      }
    } else if (selectGestureRef.current) {
      updateSelectGesture(point);
    } else if (copyDragRef.current) {
      copyDragRef.current.dx = point.x - copyDragRef.current.x;
      copyDragRef.current.dy = point.y - copyDragRef.current.y;
    } else if (marqueeRef.current) {
      const path = marqueeRef.current;
      const last = path[path.length - 1];
      if (!last || Math.hypot(point.x - last.x, point.y - last.y) >= 2) path.push(point);
    }
    redraw();
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (toolRef.current === "draw" && draftRef.current) {
      const draft = draftRef.current;
      const kind = draftKindRef.current;
      draftRef.current = null;
      if (draft.points.length === 1) {
        const only = draft.points[0];
        draft.points.push({ x: only.x + 0.5, y: only.y + 0.5 });
      }
      if (draft.points.length >= 2) {
        if (kind === "mask") replaceActive({ mask: [...(readActive().mask ?? []), draft as MaskStroke] }, true);
        else replaceActive({ strokes: [...readActive().strokes, draft as Stroke] }, true);
      }
    } else if (toolRef.current === "erase") {
      const before = undoRef.current[undoRef.current.length - 1];
      const current = docRef.current;
      if (before && activeLayer(before).id === activeLayer(current).id) {
        const prevLayer = activeLayer(before);
        const nowLayer = activeLayer(current);
        const unchanged =
          JSON.stringify(prevLayer.strokes) === JSON.stringify(nowLayer.strokes) &&
          JSON.stringify(prevLayer.mask) === JSON.stringify(nowLayer.mask);
        if (unchanged) {
          undoRef.current.pop();
          setCanUndo(undoRef.current.length > 0);
        }
      }
    } else if (selectGestureRef.current) {
      finishSelectGesture();
    } else if (copyDragRef.current) {
      const drag = copyDragRef.current;
      copyDragRef.current = null;
      if (Math.hypot(drag.dx, drag.dy) >= 4) {
        const idSet = new Set(drag.ids);
        const source = readActive().strokes;
        const copies = source.filter((stroke) => idSet.has(stroke.id)).map((stroke) => translateStroke(stroke, drag.dx, drag.dy));
        const originals = source.filter((stroke) => idSet.has(stroke.id));
        clipboardRef.current = cloneStrokes(originals);
        pasteNudgeRef.current = 0;
        replaceActive({ strokes: [...source, ...copies] }, true);
        selectIds(copies.map((stroke) => stroke.id));
        setStatus(`已复制 ${copies.length} 笔`);
      }
    } else if (marqueeRef.current) {
      finishDrawnSelection();
    }
    redraw();
  };

  const clearAll = () => {
    const layer = readActive();
    if (maskEditingRef.current) {
      if (!layer.mask || layer.mask.length === 0) return;
      replaceActive({ mask: [] }, true);
      setStatus("已清空当前蒙版");
      return;
    }
    if (layer.strokes.length === 0) return;
    replaceActive({ strokes: [] }, true);
    selectIds([]);
    setStatus("已清空当前图层");
  };

  const hint = maskEditing
    ? "蒙版：笔刷过的颜色变淡，浓淡默认 90；橡皮把淡化擦掉，线条形状不变"
    : tool === "draw"
      ? "按住拖动画线；底图浓淡默认 90；未保存也会写临时备份"
      : tool === "erase"
        ? "按住擦除当前图层经过的笔画"
        : tool === "select"
          ? "把圈画到快合上，只截断圈里面的一段，线头留在原地"
          : "把圈画到快合上，只截断圈里面的一段，再直线拖动可复制";

  const selectTool = (id: Tool) => {
    toolRef.current = id;
    setTool(id);
    if (id !== "copy" && id !== "select") selectIds([]);
    selectGestureRef.current = null;
    eraserRef.current = null;
    redraw();
  };

  const exitMaskEdit = () => {
    maskEditingRef.current = false;
    setMaskEditing(false);
  };

  const selectLayer = (id: string) => {
    if (docRef.current.activeLayerId === id) return;
    exitMaskEdit();
    const next = { ...docRef.current, activeLayerId: id };
    docRef.current = next;
    setDoc(next);
    selectIds([]);
  };

  const toggleVisible = (id: string) => {
    const current = docRef.current;
    const layer = current.layers.find((item) => item.id === id);
    if (!layer) return;
    if (layer.visible && maskEditingRef.current && current.activeLayerId === id) exitMaskEdit();
    commitDoc(
      {
        ...current,
        layers: current.layers.map((item) => (item.id === id ? { ...item, visible: !item.visible } : item)),
      },
      true,
    );
  };

  const toggleMaskEdit = (id: string) => {
    const current = docRef.current;
    const layer = current.layers.find((item) => item.id === id);
    if (!layer) return;
    if (!layer.visible) {
      setStatus("先显示这个图层，再编蒙版");
      return;
    }
    if (maskEditingRef.current && current.activeLayerId === id) {
      exitMaskEdit();
      return;
    }
    const next: SketchDoc = layer.mask
      ? { ...current, activeLayerId: id }
      : {
          ...current,
          activeLayerId: id,
          layers: current.layers.map((item) => (item.id === id ? { ...item, mask: [] } : item)),
        };
    if (layer.mask) {
      docRef.current = next;
      setDoc(next);
    } else {
      commitDoc(next, true);
    }
    maskEditingRef.current = true;
    setMaskEditing(true);
    selectTool("draw");
    selectIds([]);
    setStatus(layer.mask ? "正在编蒙版，涂过的颜色会变淡" : "已加蒙版，涂过的颜色变淡，线条不会被切断");
  };

  const deleteMask = (id: string) => {
    const current = docRef.current;
    const layer = current.layers.find((item) => item.id === id);
    if (!layer?.mask) return;
    if (maskEditingRef.current && current.activeLayerId === id) exitMaskEdit();
    commitDoc(
      {
        ...current,
        layers: current.layers.map((item) => (item.id === id ? { ...item, mask: null } : item)),
      },
      true,
    );
    setStatus("已删除蒙版");
  };

  const moveLayer = (id: string, dir: -1 | 1) => {
    const layers = [...docRef.current.layers];
    const index = layers.findIndex((layer) => layer.id === id);
    const target = index + dir;
    if (index < 0 || target < 0 || target >= layers.length) return;
    const [item] = layers.splice(index, 1);
    layers.splice(target, 0, item);
    commitDoc({ ...docRef.current, layers }, true);
  };

  const addLayer = () => {
    exitMaskEdit();
    const current = docRef.current;
    const id = `layer-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const layer: SketchLayer = { id, name: nextLayerName(current.layers), visible: true, strokes: [], mask: null, maskFade: 90 };
    commitDoc({ ...current, activeLayerId: id, layers: [...current.layers, layer] }, true);
    selectIds([]);
    setStatus(`已新建${layer.name}`);
  };

  const deleteActiveLayer = () => {
    const current = docRef.current;
    if (current.layers.length < 2) return;
    exitMaskEdit();
    const index = current.layers.findIndex((layer) => layer.id === current.activeLayerId);
    const layers = current.layers.filter((layer) => layer.id !== current.activeLayerId);
    const activeLayerId = layers[Math.max(0, index - 1)]?.id ?? layers[0].id;
    commitDoc({ ...current, layers, activeLayerId }, true);
    selectIds([]);
    setStatus("已删除图层");
  };

  const setMaskFade = (id: string, maskFade: number) => {
    const next = {
      ...docRef.current,
      updatedAt: Date.now(),
      layers: docRef.current.layers.map((layer) => (layer.id === id ? { ...layer, maskFade } : layer)),
    };
    docRef.current = next;
    setDoc(next);
    redraw();
  };

  const setBaseFade = (baseFade: number) => {
    const next = { ...docRef.current, baseFade, updatedAt: Date.now() };
    docRef.current = next;
    setDoc(next);
    redraw();
  };

  const applyBaseBlob = async (blob: Blob) => {
    if (!blob.type.startsWith("image/")) {
      setStatus("底图需要是图片");
      return;
    }
    const key = `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const ok = await putSketchImage(key, blob);
    if (!ok) {
      setStatus("底图没写进本地备份");
      return;
    }
    commitDoc({ ...docRef.current, baseImageKey: key }, true);
    setStatus("已设为底图");
  };

  const useActiveRefAsBase = async () => {
    const ref = refsRef.current.find((item) => item.id === activeRefId) ?? refsRef.current[refsRef.current.length - 1];
    if (!ref?.src) {
      baseFileRef.current?.click();
      setStatus("先选一张参考图，或直接上传底图");
      return;
    }
    try {
      const response = await fetch(ref.src);
      if (!response.ok) throw new Error("fetch failed");
      await applyBaseBlob(await response.blob());
    } catch {
      setStatus("这张参考图读不到像素，请改用上传底图");
    }
  };

  const clearBase = () => {
    if (!docRef.current.baseImageKey) return;
    commitDoc({ ...docRef.current, baseImageKey: null }, true);
    setStatus("已清除底图");
  };

  const savePainting = () => {
    const at = Date.now();
    const next = { ...docRef.current, updatedAt: at };
    docRef.current = next;
    setDoc(next);
    void enqueueSketchPersist(async () => {
      const refs = await snapshotRefRecords();
      return saveSketchSnap({ id: "saved", kind: "saved", at, doc: next, refs });
    }).then((ok) => {
      if (!ok) {
        setStatus("保存失败，临时备份仍会继续写");
        return;
      }
      setSavedAt(at);
      setStatus("已保存");
    });
  };

  const openRecords = async () => {
    const snaps = await listSketchSnaps();
    setRecords(snaps);
    setRecordsOpen(true);
  };

  const restoreSnap = (snap: SketchSnap) => {
    strokeSeq = Math.max(strokeSeq, maxStrokeId(snap.doc));
    exitMaskEdit();
    commitDoc(snap.doc, true);
    selectIds([]);
    setRecordsOpen(false);
    if (snap.refs) void applyRefRecords(snap.refs);
    const label = snap.kind === "temp" ? "临时备份" : snap.kind === "saved" ? "手动保存" : "每分钟记录";
    setStatus(`已恢复${label} ${formatBackupTime(snap.at)}`);
  };

  const currentLayer = activeLayer(doc);
  const canClear = maskEditing ? (currentLayer.mask?.length ?? 0) > 0 : currentLayer.strokes.length > 0;
  const dirty = savedAt === null || doc.updatedAt > savedAt;

  return (
    <div className="sketch-page" onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
      <div className="sketch-toolbar">
        <button
          type="button"
          className={tool === "select" ? "sketch-tool sketch-tool--active" : "sketch-tool"}
          onClick={() => selectTool("select")}
        >
          选取
        </button>
        <button
          type="button"
          className={tool === "copy" ? "sketch-tool sketch-tool--active" : "sketch-tool"}
          onClick={() => selectTool("copy")}
        >
          复制
        </button>
        <div className="sketch-colors">
          {COLORS.map((swatch) => (
            <button
              key={swatch}
              type="button"
              className={color === swatch ? "sketch-swatch sketch-swatch--active" : "sketch-swatch"}
              style={{ background: swatch }}
              aria-label={swatch}
              onClick={() => {
                colorRef.current = swatch;
                setColor(swatch);
              }}
            />
          ))}
        </div>
        <label className="sketch-width">
          {tool === "erase" ? "橡皮" : "线宽"}
          <input
            type="range"
            min={1}
            max={24}
            value={lineWidth}
            onChange={(event) => {
              const value = Number(event.target.value);
              widthRef.current = value;
              setLineWidth(value);
            }}
          />
          <span>{lineWidth}</span>
        </label>
        <button type="button" onClick={clearAll} disabled={!canClear}>
          清空
        </button>
        <button type="button" onClick={() => void copyImage()}>
          复制图片
        </button>
        <button type="button" onClick={() => void pasteRefFromButton()} title="把剪贴板里的图片放到右侧当参考（Ctrl+V 也可以）">
          粘贴参考图
        </button>
        <div className="sketch-articles" ref={articlesWrapRef}>
          <button
            type="button"
            className={articlesOpen ? "sketch-tool sketch-tool--active" : "sketch-tool"}
            aria-expanded={articlesOpen}
            aria-haspopup="dialog"
            title="打开参考图文章列表"
            onClick={() => setArticlesOpen((open) => !open)}
          >
            参考图文章列表
          </button>
          {articlesOpen ? (
            <div className="sketch-articles-panel" role="dialog" aria-label="参考图文章列表">
              <div className="sketch-articles-title">参考图文章</div>
              <ul>
                {SKETCH_REF_ARTICLES.map((article) => (
                  <li key={article.id}>
                    <a href={article.url} target="_blank" rel="noreferrer" onClick={() => setArticlesOpen(false)}>
                      {article.title}
                    </a>
                    <span>{article.url}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
        {refs.length > 0 ? (
          <button
            type="button"
            className={refOpen ? "sketch-tool sketch-tool--active" : "sketch-tool"}
            onClick={() => setRefOpen((open) => !open)}
            title={refOpen ? "收起参考图" : "展开参考图"}
          >
            参考图 {refs.length}
          </button>
        ) : null}
        <span className="sketch-hint">{status || hint}</span>
      </div>
      <div className="sketch-board">
        {layersOpen ? null : (
          <button type="button" className="sketch-layers-tab" onClick={() => setLayersOpen(true)}>
            图层
          </button>
        )}
        {layersOpen ? (
        <aside className="sketch-layers">
          <div className="sketch-layers-title">
            <span>图层</span>
            <button type="button" onClick={() => setLayersOpen(false)}>
              收起
            </button>
          </div>
          <div className="sketch-base">
            <div className="sketch-base-row">
              <span>底图</span>
              <button type="button" onClick={() => void useActiveRefAsBase()}>
                用参考图
              </button>
              <button type="button" onClick={() => baseFileRef.current?.click()}>
                上传
              </button>
              <button type="button" onClick={clearBase} disabled={!doc.baseImageKey}>
                清除
              </button>
            </div>
            <label className="sketch-width" title="100 是原来的颜色，数字越小底图越淡">
              浓淡
              <input
                type="range"
                min={0}
                max={100}
                value={doc.baseFade}
                onChange={(event) => setBaseFade(Number(event.target.value))}
              />
              <span>{doc.baseFade}</span>
            </label>
            <input
              ref={baseFileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void applyBaseBlob(file);
              }}
            />
          </div>
          <div className="sketch-layer-list">
            {[...doc.layers].reverse().map((layer) => {
              const selected = layer.id === doc.activeLayerId;
              return (
                <div
                  key={layer.id}
                  className={
                    selected
                      ? layer.visible
                        ? "sketch-layer sketch-layer--active"
                        : "sketch-layer sketch-layer--active sketch-layer--hidden"
                      : layer.visible
                        ? "sketch-layer"
                        : "sketch-layer sketch-layer--hidden"
                  }
                  onClick={() => selectLayer(layer.id)}
                >
                  <div className="sketch-layer-main">
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        toggleVisible(layer.id);
                      }}
                    >
                      {layer.visible ? "隐藏" : "显示"}
                    </button>
                    <span className="sketch-layer-name">
                      {layer.name}
                      {layer.mask ? " · 蒙版" : ""}
                    </span>
                  </div>
                  {selected ? (
                    <div className="sketch-layer-ops">
                      <button
                        type="button"
                        className={maskEditing ? "sketch-tool sketch-tool--active" : "sketch-tool"}
                        onClick={(event) => {
                          event.stopPropagation();
                          toggleMaskEdit(layer.id);
                        }}
                      >
                        {maskEditing ? "退出蒙版" : layer.mask ? "编蒙版" : "加蒙版"}
                      </button>
                      <button
                        type="button"
                        disabled={!layer.mask}
                        onClick={(event) => {
                          event.stopPropagation();
                          deleteMask(layer.id);
                        }}
                      >
                        删蒙版
                      </button>
                      {layer.mask ? (
                        <label
                          className="sketch-width"
                          title="100 是原来的颜色，数字越小蒙到的地方越淡"
                          onClick={(event) => event.stopPropagation()}
                        >
                          浓淡
                          <input
                            type="range"
                            min={0}
                            max={100}
                            value={layer.maskFade}
                            onChange={(event) => setMaskFade(layer.id, Number(event.target.value))}
                          />
                          <span>{layer.maskFade}</span>
                        </label>
                      ) : null}
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          moveLayer(layer.id, 1);
                        }}
                      >
                        上
                      </button>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          moveLayer(layer.id, -1);
                        }}
                      >
                        下
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
          <div className="sketch-layer-actions">
            <button type="button" onClick={addLayer}>
              新建图层
            </button>
            <button type="button" onClick={deleteActiveLayer} disabled={doc.layers.length < 2}>
              删除图层
            </button>
            <button type="button" onClick={savePainting}>
              保存
            </button>
            <button type="button" onClick={() => void openRecords()}>
              绘画记录
            </button>
          </div>
          <p className="sketch-backup-status">
            {dirty ? "未保存" : "已保存"}
            {tempAt ? ` · 临时备份 ${formatBackupTime(tempAt)}` : " · 临时备份写入中"}
            {minuteAt ? ` · 记录 ${formatBackupTime(minuteAt)}` : " · 每分钟记录一次"}
          </p>
          {recordsOpen ? (
            <div className="sketch-records" role="dialog" aria-label="绘画记录">
              <div className="sketch-records-head">
                <span>绘画记录</span>
                <button type="button" onClick={() => setRecordsOpen(false)}>
                  关闭
                </button>
              </div>
              {records.length === 0 ? <p>还没有记录</p> : null}
              {records.map((snap) => (
                <button key={snap.id} type="button" onClick={() => restoreSnap(snap)}>
                  {snap.kind === "temp" ? "临时备份" : snap.kind === "saved" ? "手动保存" : "每分钟"} · {formatBackupTime(snap.at)}
                </button>
              ))}
            </div>
          ) : null}
        </aside>
        ) : null}
        <div className="sketch-stage" ref={stageRef}>
        <canvas
          ref={canvasRef}
          className={
            tool === "erase"
              ? "sketch-canvas sketch-canvas--erase"
              : tool === "copy"
                ? "sketch-canvas sketch-canvas--copy"
                : tool === "select"
                  ? "sketch-canvas sketch-canvas--select"
                  : "sketch-canvas"
          }
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={() => {
            if (toolRef.current === "erase") {
              eraserRef.current = null;
              redraw();
            }
          }}
        />
        </div>
        {refs.length > 0 && refOpen ? (
          <SketchReferencePanel
            refs={refs}
            activeId={activeRefId}
            width={refWidth}
            onWidthChange={setRefWidth}
            onSelect={setActiveRefId}
            onRemove={removeRef}
            onClear={clearRefs}
            onPaste={() => void pasteRefFromButton()}
            onOpenFiles={(files) => addRefs(files.map((file) => ({ name: file.name || "参考图", blob: file })))}
            onCollapse={() => setRefOpen(false)}
          />
        ) : null}
        <div className="sketch-side-group">
        <button
          type="button"
          className={tool === "draw" ? "sketch-side-tool sketch-side-tool--active" : "sketch-side-tool"}
          onClick={() => selectTool("draw")}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M4 20.2 5.2 16 16.6 4.6a2 2 0 0 1 2.8 0l.2.2a2 2 0 0 1 0 2.8L8.2 19Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <path d="M14.2 7 17.2 10" fill="none" stroke="currentColor" strokeWidth="1.8" />
          </svg>
          笔
        </button>
        <button
          type="button"
          className={tool === "erase" ? "sketch-side-tool sketch-side-tool--active" : "sketch-side-tool"}
          onClick={() => selectTool("erase")}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M14.2 4.4 19.6 9.8a1.6 1.6 0 0 1 0 2.3L12.2 19.5H6.4L3.6 16.7a1.6 1.6 0 0 1 0-2.3L12 6.1a1.6 1.6 0 0 1 2.2-.2Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <path d="M6.4 19.5h12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
          橡皮
        </button>
        <button type="button" className="sketch-side-tool" onClick={undo} disabled={!canUndo}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M9 7H4.5v4.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M5.2 10.2A7 7 0 1 1 6.5 17"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
          撤销
        </button>
        </div>
      </div>
      {dragOver ? <div className="sketch-drop-overlay">松开即可添加参考图（显示在右侧）</div> : null}
    </div>
  );
}
