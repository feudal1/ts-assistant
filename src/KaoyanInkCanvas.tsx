import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";

export type InkStroke = { id: string; w: number; pts: number[][] };

const INK_COLOR = "#26315e";
const MIN_HEIGHT = 900;

function newStrokeId(): string {
  return `s_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

function pathD(pts: number[][]): string {
  if (!pts.length) return "";
  return pts.map((p, i) => `${i ? "L" : "M"}${p[0]} ${p[1]}`).join(" ");
}

function strokeBBox(strokes: InkStroke[]): { x: number; y: number; w: number; h: number } | null {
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

function ptsInRect(pts: number[][], r: { x: number; y: number; w: number; h: number }): boolean {
  const x1 = Math.min(r.x, r.x + r.w);
  const x2 = Math.max(r.x, r.x + r.w);
  const y1 = Math.min(r.y, r.y + r.h);
  const y2 = Math.max(r.y, r.y + r.h);
  return pts.some(([x, y]) => x >= x1 && x <= x2 && y >= y1 && y <= y2);
}

/**
 * 草稿纸手写层：笔（压感变粗细）/ 框选（选中后可拖动移动、复制、删除）/ 橡皮 / Ctrl+Z 撤销。
 * 画布高度随内容自动往下长。手指触摸不落笔（防手掌误触），笔和鼠标可写。
 */
export default function KaoyanInkCanvas({
  strokes,
  onChange,
}: {
  strokes: InkStroke[];
  onChange: (next: InkStroke[]) => void;
}) {
  const [tool, setTool] = useState<"pen" | "select" | "eraser">("pen");
  const svgRef = useRef<SVGSVGElement>(null);
  const undoStack = useRef<InkStroke[][]>([]);
  const [live, setLive] = useState<InkStroke | null>(null);
  const [band, setBand] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [selIds, setSelIds] = useState<string[]>([]);
  const dragRef = useRef<{ startX: number; startY: number; dx: number; dy: number; moved: boolean } | null>(null);
  const [dragOffset, setDragOffset] = useState<{ dx: number; dy: number } | null>(null);
  const [height, setHeight] = useState(MIN_HEIGHT);

  const selected = strokes.filter((s) => selIds.includes(s.id));
  const selBox = strokeBBox(selected);

  useEffect(() => {
    const box = strokeBBox(strokes);
    if (box) setHeight((h) => Math.max(h, box.y + box.h + 400));
  }, [strokes]);

  const commit = useCallback(
    (next: InkStroke[]) => {
      undoStack.current.push(strokes);
      if (undoStack.current.length > 60) undoStack.current.shift();
      onChange(next);
    },
    [strokes, onChange],
  );

  const undo = useCallback(() => {
    const prev = undoStack.current.pop();
    if (!prev) return;
    setSelIds([]);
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
    if (
      selBox &&
      x >= selBox.x - 8 &&
      x <= selBox.x + selBox.w + 8 &&
      y >= selBox.y - 8 &&
      y <= selBox.y + selBox.h + 8
    ) {
      dragRef.current = { startX: x, startY: y, dx: 0, dy: 0, moved: false };
      setDragOffset({ dx: 0, dy: 0 });
    } else {
      setSelIds([]);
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
      if (live.pts.length > 1) commit([...strokes, live]);
      setLive(null);
      return;
    }
    if (band) {
      const r = {
        x: Math.min(band.x1, band.x2),
        y: Math.min(band.y1, band.y2),
        w: Math.abs(band.x2 - band.x1),
        h: Math.abs(band.y2 - band.y1),
      };
      setBand(null);
      if (r.w > 4 || r.h > 4) {
        setSelIds(strokes.filter((s) => ptsInRect(s.pts, r)).map((s) => s.id));
      }
      return;
    }
    if (dragRef.current) {
      const { dx, dy, moved } = dragRef.current;
      dragRef.current = null;
      setDragOffset(null);
      if (moved && (dx !== 0 || dy !== 0)) {
        commit(
          strokes.map((s) =>
            selIds.includes(s.id)
              ? { ...s, pts: s.pts.map(([px, py]) => [px + dx, py + dy]) }
              : s,
          ),
        );
      }
    }
  }

  function eraseAt(x: number, y: number) {
    const rest = strokes.filter((s) => !s.pts.some(([px, py]) => Math.hypot(px - x, py - y) < 12));
    if (rest.length !== strokes.length) commit(rest);
  }

  function copySelection() {
    if (!selIds.length) return;
    const copies = strokes
      .filter((s) => selIds.includes(s.id))
      .map((s) => ({
        ...s,
        id: newStrokeId(),
        pts: s.pts.map(([px, py]) => [px + 24, py + 24]),
      }));
    commit([...strokes, ...copies]);
    setSelIds(copies.map((c) => c.id));
  }

  function deleteSelection() {
    if (!selIds.length) return;
    commit(strokes.filter((s) => !selIds.includes(s.id)));
    setSelIds([]);
  }

  function clearAll() {
    if (!strokes.length) return;
    if (window.confirm("清空整张手写草稿？")) {
      commit([]);
      setSelIds([]);
    }
  }

  const selCount = selIds.length;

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
          {tool === "select" && selCount ? `已选 ${selCount} 笔` : ""}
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
        <button type="button" onClick={clearAll} disabled={!strokes.length} style={toolBtn}>
          清空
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
          {strokes.map((s) => {
            const sel = selIds.includes(s.id);
            const t =
              sel && dragOffset ? `translate(${dragOffset.dx},${dragOffset.dy})` : undefined;
            return (
              <path
                key={s.id}
                d={pathD(s.pts)}
                stroke={sel ? "#3a5a9a" : INK_COLOR}
                strokeWidth={s.w}
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
                transform={t}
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
        用笔或鼠标书写；「框选」拖出虚线框选中后，可拖动移动、复制、删除；Ctrl+Z 撤销；纸会随内容自动加长。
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
