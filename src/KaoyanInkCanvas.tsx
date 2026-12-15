import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type { PaperAnnotation } from "./kaoyanPaperAnnotations";

export type InkStroke = { id: string; w: number; pts: number[][] };
/** 贴在纸上的图片对象（题目截图等），与笔迹一样可框选/移动/复制/缩放 */
export type InkImage = {
  id: string;
  src: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** question：打开草稿纸时自动贴上的当前题目，复制出来的副本不带这个标记 */
  kind?: "question";
};
export type InkDoc = { strokes: InkStroke[]; images: InkImage[] };

export const INK_COLOR = "#26315e";
const MIN_HEIGHT = 900;

function newStrokeId(): string {
  return `s_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

function pathD(pts: number[][]): string {
  if (!pts.length) return "";
  return pts.map((p, i) => `${i ? "L" : "M"}${p[0]} ${p[1]}`).join(" ");
}

/** 单个笔画：memo 按引用比较 stroke 对象，每笔提交时没动过的笔画不重算 d 字符串。
 *  纸面笔画越多，省得越多（不然写一笔整页 d 全量重拼） */
const StrokePath = memo(function StrokePath({
  s,
  sel,
  xform,
}: {
  s: InkStroke;
  sel: boolean;
  xform?: string;
}) {
  return (
    <path
      d={pathD(s.pts)}
      stroke={sel ? "#3a5a9a" : INK_COLOR}
      strokeWidth={s.w}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      transform={xform}
      opacity={sel ? 0.9 : 1}
    />
  );
});

const ANNOTATION_COLOR = "#c0392b";

function wrapAnnotationText(text: string, perLine = 12): string[] {
  const chars = Array.from(text);
  const lines: string[] = [];
  for (let i = 0; i < chars.length; i += perLine) lines.push(chars.slice(i, i + perLine).join(""));
  return lines;
}

/** AI 红笔批注：圈 / 叉 / 勾 / 下划线 / 箭头 / 红字（纸面坐标，只显示，不参与编辑和框选） */
const AnnotationMark = memo(function AnnotationMark({ a }: { a: PaperAnnotation }) {
  const tip = a.note ? <title>{a.note}</title> : null;
  const strokeProps = {
    stroke: ANNOTATION_COLOR,
    fill: "none",
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  if (a.kind === "text") {
    const lines = wrapAnnotationText(a.text);
    return (
      <g>
        {tip}
        <text
          x={a.x}
          y={a.y}
          fill={ANNOTATION_COLOR}
          fontSize={a.size}
          fontWeight={650}
          fontFamily="system-ui,sans-serif"
        >
          {lines.map((line, i) => (
            <tspan key={i} x={a.x} dy={i === 0 ? a.size : a.size * 1.3}>
              {line}
            </tspan>
          ))}
        </text>
      </g>
    );
  }
  if (a.kind === "circle") {
    return (
      <g>
        {tip}
        <ellipse
          cx={a.x}
          cy={a.y}
          rx={a.r}
          ry={Math.max(8, a.r * 0.72)}
          {...strokeProps}
          strokeWidth={3}
        />
      </g>
    );
  }
  if (a.kind === "cross") {
    const s = a.size;
    return (
      <g>
        {tip}
        <line x1={a.x - s} y1={a.y - s} x2={a.x + s} y2={a.y + s} {...strokeProps} strokeWidth={3} />
        <line x1={a.x - s} y1={a.y + s} x2={a.x + s} y2={a.y - s} {...strokeProps} strokeWidth={3} />
      </g>
    );
  }
  if (a.kind === "check") {
    const s = a.size;
    const d = `M${a.x - s} ${a.y} L${a.x - s * 0.2} ${a.y + s * 0.75} L${a.x + s} ${a.y - s * 0.8}`;
    return (
      <g>
        {tip}
        <path d={d} {...strokeProps} strokeWidth={3.2} />
      </g>
    );
  }
  if (a.kind === "underline") {
    return (
      <g>
        {tip}
        <line x1={a.x1} y1={a.y1} x2={a.x2} y2={a.y2} {...strokeProps} strokeWidth={2.6} />
      </g>
    );
  }
  // arrow：线 + 箭头
  const dx = a.x2 - a.x1;
  const dy = a.y2 - a.y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const head = Math.min(18, Math.max(9, len * 0.22));
  const perpX = -uy;
  const perpY = ux;
  const p1 = `${a.x2 - ux * head + perpX * head * 0.55} ${a.y2 - uy * head + perpY * head * 0.55}`;
  const p2 = `${a.x2 - ux * head - perpX * head * 0.55} ${a.y2 - uy * head - perpY * head * 0.55}`;
  return (
    <g>
      {tip}
      <line x1={a.x1} y1={a.y1} x2={a.x2} y2={a.y2} {...strokeProps} strokeWidth={2.6} />
      <polygon points={`${a.x2} ${a.y2} ${p1} ${p2}`} fill={ANNOTATION_COLOR} />
    </g>
  );
});

type Box = { x: number; y: number; w: number; h: number };

function imageBox(im: InkImage): Box {
  return { x: im.x, y: im.y, w: im.w, h: im.h };
}

function strokesBBox(strokes: InkStroke[]): Box | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of strokes) {
    for (const [x, y] of s.pts) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function unionBox(a: Box | null, b: Box | null): Box | null {
  if (!a) return b;
  if (!b) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

function rectIntersectsBox(r: Box, b: Box): boolean {
  return r.x < b.x + b.w && r.x + r.w > b.x && r.y < b.y + b.h && r.y + r.h > b.y;
}

function ptsInRect(pts: number[][], r: Box): boolean {
  const x1 = Math.min(r.x, r.x + r.w);
  const x2 = Math.max(r.x, r.x + r.w);
  const y1 = Math.min(r.y, r.y + r.h);
  const y2 = Math.max(r.y, r.y + r.h);
  return pts.some(([x, y]) => x >= x1 && x <= x2 && y >= y1 && y <= y2);
}

function inBox(px: number, py: number, b: Box, pad = 8): boolean {
  return px >= b.x - pad && px <= b.x + b.w + pad && py >= b.y - pad && py <= b.y + b.h + pad;
}

/** 选框右下角的缩放手柄 */
function handleCenter(b: Box): [number, number] {
  return [b.x + b.w + 8, b.y + b.h + 8];
}

function nearHandle(px: number, py: number, b: Box): boolean {
  const [hx, hy] = handleCenter(b);
  return Math.hypot(px - hx, py - hy) <= 18;
}

function clampScale(factor: number, box: Box): number {
  let f = factor;
  if (!Number.isFinite(f) || f <= 0) return 1;
  if (box.w > 0 && box.w * f < 12) f = 12 / box.w;
  if (box.h > 0 && box.h * f < 12) f = 12 / box.h;
  if (box.w > 0 && box.w * f > 3600) f = 3600 / box.w;
  if (box.h > 0 && box.h * f > 3600) f = 3600 / box.h;
  return Math.max(0.15, Math.min(8, f));
}

/** 绕选区中心缩放；放大后如果顶出纸面，再挪回纸内 */
function applyScale(
  doc: InkDoc,
  strokeIds: string[],
  imageIds: string[],
  cx: number,
  cy: number,
  factor: number,
): InkDoc {
  const scaled: InkDoc = {
    strokes: doc.strokes.map((s) => {
      if (!strokeIds.includes(s.id)) return s;
      return {
        ...s,
        w: Math.max(0.8, Math.min(64, Math.round(s.w * factor * 10) / 10)),
        pts: s.pts.map(([px, py]) => [
          Math.round(cx + (px - cx) * factor),
          Math.round(cy + (py - cy) * factor),
        ]),
      };
    }),
    images: doc.images.map((im) => {
      if (!imageIds.includes(im.id)) return im;
      return {
        ...im,
        x: cx + (im.x - cx) * factor,
        y: cy + (im.y - cy) * factor,
        w: Math.max(12, im.w * factor),
        h: Math.max(12, im.h * factor),
      };
    }),
  };
  const box = unionBox(
    strokesBBox(scaled.strokes.filter((s) => strokeIds.includes(s.id))),
    scaled.images
      .filter((im) => imageIds.includes(im.id))
      .map(imageBox)
      .reduce<Box | null>((acc, b) => unionBox(acc, b), null),
  );
  if (!box) return scaled;
  const dx = box.x < 8 ? 8 - box.x : 0;
  const dy = box.y < 8 ? 8 - box.y : 0;
  if (!dx && !dy) return scaled;
  return {
    strokes: scaled.strokes.map((s) =>
      strokeIds.includes(s.id) ? { ...s, pts: s.pts.map(([px, py]) => [px + dx, py + dy]) } : s,
    ),
    images: scaled.images.map((im) =>
      imageIds.includes(im.id) ? { ...im, x: im.x + dx, y: im.y + dy } : im,
    ),
  };
}

/** SVG transform 从右往左作用：先绕中心缩放，再平移 */
function selectionTransform(box: Box, drag: { dx: number; dy: number } | null, scale: number | null): string | undefined {
  const parts: string[] = [];
  if (drag && (drag.dx || drag.dy)) parts.push(`translate(${drag.dx} ${drag.dy})`);
  if (scale != null && scale !== 1) {
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    parts.push(`translate(${cx} ${cy}) scale(${scale}) translate(${-cx} ${-cy})`);
  }
  return parts.length ? parts.join(" ") : undefined;
}

function loadImageEl(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("贴图加载失败"));
    img.src = src;
  });
}

/** 把选中的笔迹和贴图画成一张 PNG，方便粘贴到草稿纸外面 */
async function selectionToPngBlob(strokes: InkStroke[], images: InkImage[]): Promise<Blob> {
  const box = unionBox(
    strokesBBox(strokes),
    images.map(imageBox).reduce<Box | null>((acc, b) => unionBox(acc, b), null),
  );
  if (!box) throw new Error("没有可复制的内容");
  const inkPad = strokes.reduce((max, s) => Math.max(max, s.w), 0) / 2;
  const pad = 16 + inkPad;
  const w = Math.max(1, box.w + pad * 2);
  const h = Math.max(1, box.h + pad * 2);
  let scale = 2;
  if (w * scale > 4096) scale = 4096 / w;
  if (h * scale > 4096) scale = Math.min(scale, 4096 / h);
  scale = Math.max(1, scale);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建画布");
  ctx.scale(scale, scale);
  ctx.translate(pad - box.x, pad - box.y);
  ctx.fillStyle = "#fffdf6";
  ctx.fillRect(box.x - pad, box.y - pad, w, h);
  let drawn = false;
  for (const im of images) {
    try {
      ctx.drawImage(await loadImageEl(im.src), im.x, im.y, im.w, im.h);
      drawn = true;
    } catch {
      // 单张贴图画不出来就跳过
    }
  }
  ctx.strokeStyle = INK_COLOR;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const s of strokes) {
    if (s.pts.length < 2) continue;
    ctx.lineWidth = s.w;
    ctx.beginPath();
    ctx.moveTo(s.pts[0][0], s.pts[0][1]);
    for (let i = 1; i < s.pts.length; i++) ctx.lineTo(s.pts[i][0], s.pts[i][1]);
    ctx.stroke();
    drawn = true;
  }
  if (!drawn) throw new Error("选中内容画不出来");
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("图片编码失败");
  return blob;
}

/**
 * 草稿纸手写层：笔（压感变粗细）/ 框选（选中后可拖动、复制、删除、放大缩小）/ 橡皮 / Ctrl+Z 撤销。
 * 题目等图片对象贴在纸面上，与笔迹一起参与框选、移动、复制、缩放（橡皮只擦笔迹）。
 * 画布高度随内容自动往下长。手指触摸不落笔（防手掌误触），笔和鼠标可写。
 */
export default function KaoyanInkCanvas({
  doc,
  onChange,
  toolbarHost,
  annotations,
}: {
  doc: InkDoc;
  onChange: (next: InkDoc) => void;
  /** 工具条渲染进这个容器（草稿纸把它放在固定顶栏区），不传就画在纸上方原位 */
  toolbarHost?: RefObject<HTMLDivElement | null>;
  /** AI 红笔批注（纸面坐标）：只画在纸上，不参与编辑和框选 */
  annotations?: PaperAnnotation[];
}) {
  const { strokes, images } = doc;
  const [tool, setTool] = useState<"pen" | "select" | "eraser">("pen");
  // 工具条送进固定顶栏：宿主 div 与本组件同一帧挂载，布局效果里取到节点再用传送门搬过去
  const [toolbarHostEl, setToolbarHostEl] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    setToolbarHostEl(toolbarHost?.current ?? null);
  }, [toolbarHost]);
  const svgRef = useRef<SVGSVGElement>(null);
  const undoStack = useRef<InkDoc[]>([]);
  // 正在写的这一笔不进 React state：笔尖轨迹直接改 DOM 的 d，写完一笔才进 strokes。
  // 走 state 的话每个 pointermove 都重排整张 SVG（所有 path 的 d 全量重拼），
  // 纸面内容越多笔迹跟手写板就越慢一拍
  const liveRef = useRef<InkStroke | null>(null);
  const livePathRef = useRef<SVGPathElement>(null);
  // 画中的 d 字符串增量维护：每来一个新点只追加 "Lx y"，不整段重拼
  // （整段 pathD 是 O(笔画点数)，每个 move 跑一次 = 笔画越长越卡）
  const liveD = useRef("");
  // pointerrawupdate 收到过就让它独占收点：move 是帧对齐的（最多慢一帧），
  // rawupdate 按板子上报节奏来更跟手；不支持的浏览器自然回落 pointermove
  const sawRaw = useRef(false);
  // pointermove 走原生监听：React 合成事件派发（fiber 遍历+合成对象）在笔
  // 一两百 Hz 的上报率下持续白吃主线程；ref 每轮渲染换最新闭包，订阅只做一次
  const moveRef = useRef<(e: PointerEvent) => void>(() => {});

  /** 把一条原生 pointer 事件（含 coalesced 合并点）追加进正在写的笔画 */
  const appendLive = useCallback((native: PointerEvent) => {
    if (!liveRef.current) return;
    const coalesced =
      typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : null;
    const rect = svgRef.current?.getBoundingClientRect();
    const pts = liveRef.current.pts;
    let d = liveD.current;
    for (const ev of coalesced && coalesced.length ? coalesced : [native]) {
      if (!rect) break;
      const px = Math.round(ev.clientX - rect.left);
      const py = Math.round(ev.clientY - rect.top);
      const last = pts[pts.length - 1];
      if (Math.hypot(px - last[0], py - last[1]) >= 1.5) {
        pts.push([px, py]);
        d += ` L${px} ${py}`;
      }
    }
    liveD.current = d;
    livePathRef.current?.setAttribute("d", d);
    const tail = pts[pts.length - 1];
    setHeight((h) => Math.max(h, tail[1] + 300));
  }, []);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onRaw = (e: PointerEvent) => {
      if (!liveRef.current) return;
      sawRaw.current = true;
      appendLive(e);
    };
    const onMove = (e: PointerEvent) => moveRef.current(e);
    svg.addEventListener("pointerrawupdate", onRaw as EventListener);
    svg.addEventListener("pointermove", onMove);
    return () => {
      svg.removeEventListener("pointerrawupdate", onRaw as EventListener);
      svg.removeEventListener("pointermove", onMove);
    };
  }, [appendLive]);
  const [band, setBand] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [selIds, setSelIds] = useState<string[]>([]);
  const [selImageIds, setSelImageIds] = useState<string[]>([]);
  const dragRef = useRef<{ startX: number; startY: number; dx: number; dy: number; moved: boolean } | null>(null);
  const scaleRef = useRef<{ cx: number; cy: number; startDist: number; factor: number } | null>(null);
  const [dragOffset, setDragOffset] = useState<{ dx: number; dy: number } | null>(null);
  const [scaleLive, setScaleLive] = useState<number | null>(null);
  const [height, setHeight] = useState(MIN_HEIGHT);
  const [copyHint, setCopyHint] = useState("");
  const copyTimer = useRef<number | null>(null);
  const autoSelected = useRef(false);
  const selRef = useRef({ strokes: selIds, images: selImageIds });
  selRef.current = { strokes: selIds, images: selImageIds };

  const selBox = unionBox(
    strokesBBox(strokes.filter((s) => selIds.includes(s.id))),
    images
      .filter((im) => selImageIds.includes(im.id))
      .map(imageBox)
      .reduce<Box | null>((acc, b) => unionBox(acc, b), null),
  );

  useEffect(() => {
    let box = strokesBBox(strokes);
    for (const im of images) box = unionBox(box, imageBox(im));
    if (box) setHeight((h) => Math.max(h, box.y + box.h + 400));
  }, [strokes, images]);

  // 题目图一出现就选中，打开草稿纸就能直接复制
  useEffect(() => {
    if (autoSelected.current) return;
    const q = images.find((im) => im.kind === "question");
    if (!q) return;
    autoSelected.current = true;
    if (selRef.current.strokes.length || selRef.current.images.length) return;
    setSelImageIds([q.id]);
  }, [images]);

  const commit = useCallback(
    (next: InkDoc) => {
      undoStack.current.push(doc);
      if (undoStack.current.length > 60) undoStack.current.shift();
      onChange(next);
    },
    [doc, onChange],
  );

  const undo = useCallback(() => {
    const prev = undoStack.current.pop();
    if (!prev) return;
    setSelIds([]);
    setSelImageIds([]);
    onChange(prev);
  }, [onChange]);

  const scaleSelection = useCallback(
    (factor: number) => {
      if (!selBox || (!selIds.length && !selImageIds.length)) return false;
      const f = clampScale(factor, selBox);
      if (Math.abs(f - 1) < 0.01) return false;
      const cx = selBox.x + selBox.w / 2;
      const cy = selBox.y + selBox.h / 2;
      commit(applyScale(doc, selIds, selImageIds, cx, cy, f));
      return true;
    },
    [selBox, selIds, selImageIds, doc, commit],
  );

  const flash = useCallback((text: string) => {
    setCopyHint(text);
    if (copyTimer.current != null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopyHint(""), 2800);
  }, []);

  useEffect(
    () => () => {
      if (copyTimer.current != null) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  const copyAsImage = useCallback(() => {
    const pickedStrokes = strokes.filter((s) => selIds.includes(s.id));
    const pickedImages = images.filter((im) => selImageIds.includes(im.id));
    if (!pickedStrokes.length && !pickedImages.length) return;
    const clip = navigator.clipboard;
    if (!clip?.write || typeof ClipboardItem === "undefined") {
      flash("当前环境不能把图片写入剪贴板");
      return;
    }
    flash("正在复制…");
    const blobPromise = selectionToPngBlob(pickedStrokes, pickedImages);
    const done = () => flash("已复制为图片，可以粘贴出去");
    const failed = () => flash("复制图片失败，浏览器没有允许写入剪贴板");
    const fallback = async () => {
      try {
        const blob = await blobPromise;
        await clip.write([new ClipboardItem({ "image/png": blob })]);
        done();
      } catch {
        failed();
      }
    };
    try {
      void clip
        .write([new ClipboardItem({ "image/png": blobPromise })])
        .then(done)
        .catch(() => {
          void fallback();
        });
    } catch {
      void fallback();
    }
  }, [strokes, images, selIds, selImageIds, flash]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || (e.target as HTMLElement | null)?.isContentEditable) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
        if (!selRef.current.strokes.length && !selRef.current.images.length) return;
        e.preventDefault();
        copyAsImage();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "+" || e.key === "=") {
        if (scaleSelection(1.25)) e.preventDefault();
      } else if (e.key === "-" || e.key === "_") {
        if (scaleSelection(0.8)) e.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, scaleSelection, copyAsImage]);

  function posAt(clientX: number, clientY: number): [number, number] {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return [0, 0];
    return [Math.round(clientX - rect.left), Math.round(clientY - rect.top)];
  }

  function pos(e: ReactPointerEvent<SVGSVGElement>): [number, number] {
    return posAt(e.clientX, e.clientY);
  }

  function onPointerDown(e: ReactPointerEvent<SVGSVGElement>) {
    if (e.button !== 0) return;
    const [x, y] = pos(e);
    svgRef.current?.setPointerCapture(e.pointerId);
    if (tool === "pen") {
      if (e.pointerType === "touch") return;
      if (selIds.length || selImageIds.length) {
        setSelIds([]);
        setSelImageIds([]);
      }
      const w = Math.max(1.6, Math.min(4.5, 1.6 + (e.pressure || 0.4) * 3));
      liveRef.current = { id: newStrokeId(), w, pts: [[x, y]] };
      liveD.current = `M${x} ${y}`;
      sawRaw.current = false;
      const path = livePathRef.current;
      if (path) {
        path.setAttribute("stroke-width", String(w));
        path.setAttribute("d", liveD.current);
      }
      setHeight((h) => Math.max(h, y + 400));
      return;
    }
    if (tool === "eraser") {
      eraseAt(x, y);
      return;
    }
    if (selBox && nearHandle(x, y, selBox)) {
      const cx = selBox.x + selBox.w / 2;
      const cy = selBox.y + selBox.h / 2;
      scaleRef.current = { cx, cy, startDist: Math.max(12, Math.hypot(x - cx, y - cy)), factor: 1 };
      setScaleLive(1);
      return;
    }
    if (selBox && inBox(x, y, selBox)) {
      dragRef.current = { startX: x, startY: y, dx: 0, dy: 0, moved: false };
      setDragOffset({ dx: 0, dy: 0 });
    } else {
      setSelIds([]);
      setSelImageIds([]);
      setBand({ x1: x, y1: y, x2: x, y2: y });
    }
  }

  function onPointerMoveNative(e: PointerEvent) {
    const [x, y] = posAt(e.clientX, e.clientY);
    if (liveRef.current) {
      // rawupdate 通道在跑就让它独占收点（帧对齐的 move 最多慢一帧）；
      // 不支持 rawupdate 的环境这里继续兜底，getCoalescedEvents 的合并点全收
      if (!sawRaw.current) appendLive(e);
      return;
    }
    if (scaleRef.current && selBox) {
      const dist = Math.hypot(x - scaleRef.current.cx, y - scaleRef.current.cy);
      const factor = clampScale(dist / scaleRef.current.startDist, selBox);
      scaleRef.current.factor = factor;
      setScaleLive(factor);
      const cy = selBox.y + selBox.h / 2;
      const bottom = cy + (selBox.y + selBox.h - cy) * factor;
      setHeight((h) => Math.max(h, bottom + 400));
      return;
    }
    if (tool === "eraser" && e.buttons === 1) {
      eraseAt(x, y);
      return;
    }
    if (band) {
      setBand({ ...band, x2: x, y2: y });
      return;
    }
    if (dragRef.current) {
      dragRef.current.dx = x - dragRef.current.startX;
      dragRef.current.dy = y - dragRef.current.startY;
      dragRef.current.moved = true;
      setDragOffset({ dx: dragRef.current.dx, dy: dragRef.current.dy });
    }
  }
  moveRef.current = onPointerMoveNative;

  function onPointerUp(e: ReactPointerEvent<SVGSVGElement>) {
    if (scaleRef.current) {
      const { cx, cy, factor } = scaleRef.current;
      scaleRef.current = null;
      setScaleLive(null);
      if (Math.abs(factor - 1) >= 0.02) {
        commit(applyScale(doc, selIds, selImageIds, cx, cy, factor));
      }
      return;
    }
    if (liveRef.current) {
      // 提笔这一下的落点也补上，不然笔尾总比实际短一截
      const pts = liveRef.current.pts;
      const [ux, uy] = pos(e);
      const last = pts[pts.length - 1];
      if (Math.hypot(ux - last[0], uy - last[1]) >= 1) pts.push([ux, uy]);
      const stroke = liveRef.current;
      liveRef.current = null;
      liveD.current = "";
      livePathRef.current?.setAttribute("d", "");
      if (pts.length > 1) commit({ ...doc, strokes: [...strokes, stroke] });
      return;
    }
    if (band) {
      const r: Box = {
        x: Math.min(band.x1, band.x2),
        y: Math.min(band.y1, band.y2),
        w: Math.abs(band.x2 - band.x1),
        h: Math.abs(band.y2 - band.y1),
      };
      setBand(null);
      if (r.w > 4 || r.h > 4) {
        setSelIds(strokes.filter((s) => ptsInRect(s.pts, r)).map((s) => s.id));
        setSelImageIds(
          images.filter((im) => rectIntersectsBox(r, imageBox(im))).map((im) => im.id),
        );
      }
      return;
    }
    if (dragRef.current) {
      const { dx, dy, moved } = dragRef.current;
      dragRef.current = null;
      setDragOffset(null);
      if (moved && (dx !== 0 || dy !== 0)) {
        commit({
          strokes: strokes.map((s) =>
            selIds.includes(s.id)
              ? { ...s, pts: s.pts.map(([px, py]) => [px + dx, py + dy]) }
              : s,
          ),
          images: images.map((im) =>
            selImageIds.includes(im.id) ? { ...im, x: im.x + dx, y: im.y + dy } : im,
          ),
        });
      }
    }
  }

  function eraseAt(x: number, y: number) {
    const rest = strokes.filter((s) => !s.pts.some(([px, py]) => Math.hypot(px - x, py - y) < 12));
    if (rest.length !== strokes.length) commit({ ...doc, strokes: rest });
  }

  function copySelection() {
    if (!selIds.length && !selImageIds.length) return;
    const strokeCopies = strokes
      .filter((s) => selIds.includes(s.id))
      .map((s) => ({
        ...s,
        id: newStrokeId(),
        pts: s.pts.map(([px, py]) => [px + 24, py + 24]),
      }));
    const imageCopies = images
      .filter((im) => selImageIds.includes(im.id))
      .map((im) => ({
        id: newStrokeId(),
        src: im.src,
        x: im.x + 24,
        y: im.y + 24,
        w: im.w,
        h: im.h,
      }));
    commit({ strokes: [...strokes, ...strokeCopies], images: [...images, ...imageCopies] });
    setSelIds(strokeCopies.map((c) => c.id));
    setSelImageIds(imageCopies.map((c) => c.id));
  }

  function deleteSelection() {
    if (!selIds.length && !selImageIds.length) return;
    commit({
      strokes: strokes.filter((s) => !selIds.includes(s.id)),
      images: images.filter((im) => !selImageIds.includes(im.id)),
    });
    setSelIds([]);
    setSelImageIds([]);
  }

  function clearInk() {
    if (!strokes.length) return;
    if (window.confirm("清空手写笔迹？（贴图会保留）")) {
      commit({ ...doc, strokes: [] });
      setSelIds([]);
      setSelImageIds([]);
    }
  }

  const selCount = selIds.length + selImageIds.length;
  const xform = selBox ? selectionTransform(selBox, dragOffset, scaleLive) : undefined;

  const toolbarNode = (
    <div style={toolbarStyle}>
        <button type="button" onClick={() => setTool("pen")} style={tool === "pen" ? activeTool : toolBtn}>
          ✍ 笔
        </button>
        <button type="button" onClick={() => setTool("select")} style={tool === "select" ? activeTool : toolBtn}>
          ▭ 框选
        </button>
        <button type="button" onClick={() => setTool("eraser")} style={tool === "eraser" ? activeTool : toolBtn}>
          橡皮
        </button>
        <span style={{ flex: 1 }} />
        <span style={{ font: "0.75rem system-ui,sans-serif", color: "#8a94a4" }}>
          {copyHint
            ? copyHint
            : scaleLive != null && scaleLive !== 1
              ? `缩放 ${Math.round(scaleLive * 100)}%`
              : selCount
                ? `已选 ${selCount} 项`
                : ""}
        </span>
        <button
          type="button"
          onClick={() => scaleSelection(1.25)}
          disabled={!selCount}
          style={toolBtn}
          title="把选中的笔迹和图片放大（也可按 +）"
        >
          放大
        </button>
        <button
          type="button"
          onClick={() => scaleSelection(0.8)}
          disabled={!selCount}
          style={toolBtn}
          title="把选中的笔迹和图片缩小（也可按 -）"
        >
          缩小
        </button>
        <button
          type="button"
          onClick={copyAsImage}
          disabled={!selCount}
          style={toolBtn}
          title="把选中的笔迹和图片复制成一张图，可以粘贴到微信、文档等地方（Ctrl+C）"
        >
          复制为图片
        </button>
        <button type="button" onClick={copySelection} disabled={!selCount} style={toolBtn} title="在纸上再贴一份，方便接着改">
          再贴一份
        </button>
        <button type="button" onClick={deleteSelection} disabled={!selCount} style={toolBtn}>
          删除选中
        </button>
        <button type="button" onClick={undo} style={toolBtn}>
          撤销
        </button>
        <button type="button" onClick={clearInk} disabled={!strokes.length} style={toolBtn}>
          清空笔迹
        </button>
      </div>
  );

  return (
    <div>
      {toolbarHostEl ? createPortal(toolbarNode, toolbarHostEl) : toolbarNode}
      <div style={paperStyle}>
        {/* 底层：已落笔迹+贴图+选框，内容变才重绘；pointerEvents 全交给上层 */}
        <svg
          width="100%"
          height={height}
          style={{ display: "block", pointerEvents: "none" }}
        >
          {images.map((im) => {
            const sel = selImageIds.includes(im.id);
            return (
              <image
                key={im.id}
                href={im.src}
                x={im.x}
                y={im.y}
                width={im.w}
                height={im.h}
                opacity={sel ? 0.85 : 1}
                transform={sel ? xform : undefined}
              />
            );
          })}
          {strokes.map((s) => {
            const sel = selIds.includes(s.id);
            return <StrokePath key={s.id} s={s} sel={sel} xform={sel ? xform : undefined} />;
          })}
          {(annotations ?? []).map((a) => (
            <AnnotationMark key={a.id} a={a} />
          ))}
          {selBox ? (
            <g transform={xform}>
              <rect
                x={selBox.x - 8}
                y={selBox.y - 8}
                width={selBox.w + 16}
                height={selBox.h + 16}
                fill="none"
                stroke="#c27620"
                strokeDasharray="8 5"
                rx={8}
                pointerEvents="none"
              />
              {tool === "select" ? (
                <circle
                  cx={handleCenter(selBox)[0]}
                  cy={handleCenter(selBox)[1]}
                  r={7}
                  fill="#c27620"
                  stroke="#fff"
                  strokeWidth={2}
                  style={{ cursor: "nwse-resize" }}
                >
                  <title>拖动放大或缩小选中内容</title>
                </circle>
              ) : null}
            </g>
          ) : null}
        </svg>
        {/* 上层：正在写的这一笔 + 框选带 + 全部指针事件。独立一层，
            在线笔迹每帧只重绘这层，不带动底下几 MB 的题图位图重画 */}
        <svg
          ref={svgRef}
          width="100%"
          height={height}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            display: "block",
            touchAction: "none",
            cursor: tool === "pen" ? "crosshair" : tool === "eraser" ? "cell" : "default",
          }}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {band ? (
            <rect
              x={Math.min(band.x1, band.x2)}
              y={Math.min(band.y1, band.y2)}
              width={Math.abs(band.x2 - band.x1)}
              height={Math.abs(band.y2 - band.y1)}
              fill="rgba(58,90,154,0.06)"
              stroke="#3a5a9a"
              strokeDasharray="6 4"
            />
          ) : null}
          {/* 画中的这一笔：d/stroke-width 由 pointermove 直接写 DOM，不走 React，抬笔时清空 */}
          <path
            ref={livePathRef}
            stroke={INK_COLOR}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
            pointerEvents="none"
          />
        </svg>
      </div>
      <p style={{ margin: "8px 2px 0", font: "0.75rem system-ui,sans-serif", color: "#8a94a4" }}>
        打开时当前题目会变成图片贴在纸上，直接按 Ctrl+V 也能把剪贴板里的截图贴到纸面中间。已选中时可点「复制为图片」或按 Ctrl+C，粘贴到别处。「再贴一份」会在纸上留一份副本。框选后可拖动，或点「放大」「缩小」、拖右下角圆点缩放。Ctrl+Z 撤销。纸会随内容自动加长。
      </p>
    </div>
  );
}

const toolbarStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  flexWrap: "wrap",
  marginBottom: 8,
};

const toolBtn: CSSProperties = {
  font: "0.8rem system-ui,sans-serif",
  border: "1px solid #c9c4ae",
  background: "#fff",
  borderRadius: 8,
  padding: "5px 10px",
  cursor: "pointer",
  color: "#4a4636",
};

const activeTool: CSSProperties = {
  ...toolBtn,
  background: "#26315e",
  borderColor: "#26315e",
  color: "#fff",
  fontWeight: 600,
};

const paperStyle: CSSProperties = {
  position: "relative",
  background: "#fffdf6",
  border: "1px solid #e2ddcc",
  borderRadius: 12,
  backgroundImage: "radial-gradient(#ddd6c0 1px, transparent 1px)",
  backgroundSize: "22px 22px",
  overflow: "hidden",
};
