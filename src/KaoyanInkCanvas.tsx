import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";

export type InkStroke = { id: string; w: number; pts: number[][] };
/** 贴在纸上的图片对象（题目截图等），与笔迹一样可框选/移动/复制 */
export type InkImage = { id: string; src: string; x: number; y: number; w: number; h: number };
export type InkDoc = { strokes: InkStroke[]; images: InkImage[] };

const INK_COLOR = "#26315e";
const MIN_HEIGHT = 900;

function newStrokeId(): string {
  return `s_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

function pathD(pts: number[][]): string {
  if (!pts.length) return "";
  return pts.map((p, i) => `${i ? "L" : "M"}${p[0]} ${p[1]}`).join(" ");
}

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

/**
 * 草稿纸手写层：笔（压感变粗细）/ 框选（选中后可拖动移动、复制、删除）/ 橡皮 / Ctrl+Z 撤销。
 * 题目等图片对象贴在纸面上，与笔迹一起参与框选、移动、复制（橡皮只擦笔迹）。
 * 画布高度随内容自动往下长。手指触摸不落笔（防手掌误触），笔和鼠标可写。
 */
export default function KaoyanInkCanvas({
  doc,
  onChange,
}: {
  doc: InkDoc;
  onChange: (next: InkDoc) => void;
}) {
  const { strokes, images } = doc;
  const [tool, setTool] = useState<"pen" | "select" | "eraser">("pen");
  const svgRef = useRef<SVGSVGElement>(null);
  const undoStack = useRef<InkDoc[]>([]);
  const [live, setLive] = useState<InkStroke | null>(null);
  const [band, setBand] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [selIds, setSelIds] = useState<string[]>([]);
  const [selImageIds, setSelImageIds] = useState<string[]>([]);
  const dragRef = useRef<{ startX: number; startY: number; dx: number; dy: number; moved: boolean } | null>(null);
  const [dragOffset, setDragOffset] = useState<{ dx: number; dy: number } | null>(null);
  const [height, setHeight] = useState(MIN_HEIGHT);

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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo]);

  function pos(e: ReactPointerEvent<SVGSVGElement>): [number, number] {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return [0, 0];
    return [Math.round(e.clientX - rect.left), Math.round(e.clientY - rect.top)];
  }

  function onPointerDown(e: ReactPointerEvent<SVGSVGElement>) {
    if (e.button !== 0) return;
    const [x, y] = pos(e);
    svgRef.current?.setPointerCapture(e.pointerId);
    if (tool === "pen") {
      if (e.pointerType === "touch") return;
      const w = Math.max(1.6, Math.min(4.5, 1.6 + (e.pressure || 0.4) * 3));
      setLive({ id: newStrokeId(), w, pts: [[x, y]] });
      setHeight((h) => Math.max(h, y + 400));
      return;
    }
    if (tool === "eraser") {
      eraseAt(x, y);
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

  function onPointerMove(e: ReactPointerEvent<SVGSVGElement>) {
    const [x, y] = pos(e);
    if (live) {
      const pts = live.pts;
      const last = pts[pts.length - 1];
      if (Math.hypot(x - last[0], y - last[1]) < 1.5) return;
      setLive({ ...live, pts: [...pts, [x, y]] });
      setHeight((h) => Math.max(h, y + 300));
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

  function onPointerUp() {
    if (live) {
      if (live.pts.length > 1) commit({ ...doc, strokes: [...strokes, live] });
      setLive(null);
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
      .map((im) => ({ ...im, id: newStrokeId(), x: im.x + 24, y: im.y + 24 }));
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
  const t = dragOffset ? `translate(${dragOffset.dx},${dragOffset.dy})` : undefined;

  return (
    <div>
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
          {tool === "select" && selCount ? `已选 ${selCount} 项` : ""}
        </span>
        <button type="button" onClick={copySelection} disabled={!selCount} style={toolBtn}>
          复制选中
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
      <div style={paperStyle}>
        <svg
          ref={svgRef}
          width="100%"
          height={height}
          style={{
            display: "block",
            touchAction: "none",
            cursor: tool === "pen" ? "crosshair" : tool === "eraser" ? "cell" : "default",
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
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
                transform={sel ? t : undefined}
              />
            );
          })}
          {strokes.map((s) => {
            const sel = selIds.includes(s.id);
            return (
              <path
                key={s.id}
                d={pathD(s.pts)}
                stroke={sel ? "#3a5a9a" : INK_COLOR}
                strokeWidth={s.w}
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
                transform={sel ? t : undefined}
                opacity={sel ? 0.9 : 1}
              />
            );
          })}
          {live ? (
            <path
              d={pathD(live.pts)}
              stroke={INK_COLOR}
              strokeWidth={live.w}
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}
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
          {selBox ? (
            <rect
              x={selBox.x - 8 + (dragOffset?.dx || 0)}
              y={selBox.y - 8 + (dragOffset?.dy || 0)}
              width={selBox.w + 16}
              height={selBox.h + 16}
              fill="none"
              stroke="#c27620"
              strokeDasharray="8 5"
              rx={8}
              pointerEvents="none"
            />
          ) : null}
        </svg>
      </div>
      <p style={{ margin: "8px 2px 0", font: "0.75rem system-ui,sans-serif", color: "#8a94a4" }}>
        用笔或鼠标书写；「框选」可框住笔迹或题目贴图，拖动移动、复制、删除；Ctrl+Z 撤销；纸会随内容自动加长。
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
  background: "#fffdf6",
  border: "1px solid #e2ddcc",
  borderRadius: 12,
  backgroundImage: "radial-gradient(#ddd6c0 1px, transparent 1px)",
  backgroundSize: "22px 22px",
  overflow: "hidden",
};
