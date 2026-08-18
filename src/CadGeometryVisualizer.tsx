import { useMemo } from "react";
import type { AnnotationGroup, GeometryItem } from "./CadAnnotationPage";

/** 标注配色（按标注顺序取色，保证同一标注的线段/尺寸线同色） */
const PALETTE = [
  "#d64545",
  "#1f6fb5",
  "#2e9e44",
  "#a05bb5",
  "#e08a00",
  "#0f8f8f",
  "#c0392b",
  "#7d8f24",
  "#8e44ad",
  "#d35400",
];

type Pt = { x: number; y: number };

function endpointPts(item: GeometryItem): Pt[] {
  const pts: Pt[] = [];
  if (Array.isArray(item.start)) pts.push({ x: item.start[0], y: item.start[1] });
  if (Array.isArray(item.end)) pts.push({ x: item.end[0], y: item.end[1] });
  return pts;
}

function arcCenter(item: GeometryItem): Pt | null {
  return Array.isArray(item.center) ? { x: item.center[0], y: item.center[1] } : null;
}

function allItemPoints(items: GeometryItem[]): Pt[] {
  const pts: Pt[] = [];
  for (const it of items) pts.push(...endpointPts(it));
  return pts;
}

/** 标注关联线段的最远端点对（尺寸线就画在这两点之间） */
function farthestExtent(items: GeometryItem[], ids: string[]): { p1: Pt; p2: Pt } | null {
  const pts: Pt[] = [];
  for (const id of ids) {
    const it = items.find((x) => x.id === id);
    if (it) pts.push(...endpointPts(it));
  }
  if (pts.length < 2) return null;
  let best = -1;
  let bp1 = pts[0];
  let bp2 = pts[1];
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const dx = pts[i].x - pts[j].x;
      const dy = pts[i].y - pts[j].y;
      const d = dx * dx + dy * dy;
      if (d > best) {
        best = d;
        bp1 = pts[i];
        bp2 = pts[j];
      }
    }
  }
  return { p1: bp1, p2: bp2 };
}

type View = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
};

export default function CadGeometryVisualizer({
  items,
  annotations,
  selectedId,
  onSelect,
}: {
  items: GeometryItem[];
  annotations: AnnotationGroup[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const SVG_W = 560;
  const SVG_H = 480;

  const view = useMemo<View | null>(() => {
    if (items.length === 0) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const it of items) {
      for (const p of endpointPts(it)) {
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y);
        maxY = Math.max(maxY, p.y);
      }
      const c = arcCenter(it);
      if (c && typeof it.radius === "number") {
        minX = Math.min(minX, c.x - it.radius);
        maxX = Math.max(maxX, c.x + it.radius);
        minY = Math.min(minY, c.y - it.radius);
        maxY = Math.max(maxY, c.y + it.radius);
      }
    }
    if (!Number.isFinite(minX)) return null;
    const padX = Math.max((maxX - minX) * 0.08, 1e-6);
    const padY = Math.max((maxY - minY) * 0.08, 1e-6);
    return { minX: minX - padX, minY: minY - padY, maxX: maxX + padX, maxY: maxY + padY };
  }, [items]);

  const geo = useMemo(() => {
    if (!view) return null;
    const w = view.maxX - view.minX;
    const h = view.maxY - view.minY;
    const scale = Math.min(SVG_W / w, SVG_H / h);
    const ox = (SVG_W - w * scale) / 2;
    const oy = (SVG_H - h * scale) / 2;
    const sx = (p: Pt) => ox + (p.x - view.minX) * scale;
    const sy = (p: Pt) => oy + (view.maxY - p.y) * scale;
    // 像素级尺寸（viewBox 与像素 1:1）
    const fontSize = Math.max(10, Math.min(15, Math.max(w, h) * scale * 0.022));
    const strokeW = Math.max(1.2, Math.max(w, h) * scale * 0.003);
    const dimOffset = fontSize * 2.6;
    return { sx, sy, fontSize, strokeW, dimOffset, scale };
  }, [view]);

  const centroid = useMemo(() => {
    const pts = allItemPoints(items);
    if (pts.length === 0) return { x: 0, y: 0 };
    const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
    const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    return { x: cx, y: cy };
  }, [items]);

  if (!view || !geo) {
    return (
      <div className="toolbar-muted" style={{ padding: 16 }}>
        没有可绘制的几何：请先在 AutoCAD 中预选线条/圆弧和尺寸标注后点击读取。
      </div>
    );
  }

  const { sx, sy, fontSize, strokeW, dimOffset } = geo;
  const colorOf = (a: AnnotationGroup) => {
    const idx = annotations.findIndex((x) => x.id === a.id);
    return PALETTE[(idx < 0 ? 0 : idx) % PALETTE.length];
  };
  const annotationOfItem = (it: GeometryItem): AnnotationGroup | undefined =>
    annotations.find((a) => a.geometryIds.includes(it.id));

  const arcPath = (it: GeometryItem): string | null => {
    const c = arcCenter(it);
    if (!c || typeof it.radius !== "number" || typeof it.startAngle !== "number" || typeof it.endAngle !== "number") {
      return null;
    }
    const a0 = it.startAngle;
    const a1 = it.endAngle;
    let sweep = a1 - a0;
    while (sweep <= 0) sweep += Math.PI * 2;
    const large = sweep > Math.PI ? 1 : 0;
    const start = { x: c.x + it.radius * Math.cos(a0), y: c.y + it.radius * Math.sin(a0) };
    const end = { x: c.x + it.radius * Math.cos(a1), y: c.y + it.radius * Math.sin(a1) };
    const s = { x: sx(start), y: sy(start) };
    const e = { x: sx(end), y: sy(end) };
    // 屏幕坐标（y 翻转）下 CAD 逆时针弧恒为 sweep-flag=0
    return `M ${s.x} ${s.y} A ${it.radius * geo.scale} ${it.radius * geo.scale} 0 ${large} 0 ${e.x} ${e.y}`;
  };

  const midPoint = (it: GeometryItem): Pt | null => {
    const pts = endpointPts(it);
    if (pts.length === 2) {
      return { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
    }
    const c = arcCenter(it);
    if (c && typeof it.startAngle === "number" && typeof it.endAngle === "number") {
      const mid = (it.startAngle + it.endAngle) / 2;
      return { x: c.x + (it.radius ?? 0) * Math.cos(mid), y: c.y + (it.radius ?? 0) * Math.sin(mid) };
    }
    return pts[0] ?? null;
  };

  const itemLabel = (it: GeometryItem): Pt | null => {
    const m = midPoint(it);
    if (!m) return null;
    const pts = endpointPts(it);
    if (pts.length === 2) {
      const dx = pts[1].x - pts[0].x;
      const dy = pts[1].y - pts[0].y;
      const len = Math.hypot(dx, dy) || 1;
      const px = -dy / len;
      const py = dx / len;
      return { x: m.x + px * 8, y: m.y + py * 8 };
    }
    return { x: m.x, y: m.y };
  };

  // 尺寸线：取标注关联线段的最远端点对，在屏幕空间垂直偏移一段距离绘制
  const dimensionRects = annotations.flatMap((a) => {
    if (a.geometryIds.length === 0) return [];
    const ext = farthestExtent(items, a.geometryIds);
    if (!ext) return [];
    const p1 = { x: sx(ext.p1), y: sy(ext.p1) };
    const p2 = { x: sx(ext.p2), y: sy(ext.p2) };
    let dx = p2.x - p1.x;
    let dy = p2.y - p1.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) return [];
    dx /= len;
    dy /= len;
    // 法线方向取远离图形重心的一侧
    let nx = -dy;
    let ny = dx;
    const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    const cg = { x: sx(centroid), y: sy(centroid) };
    if ((mid.x - cg.x) * nx + (mid.y - cg.y) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    const q1 = { x: p1.x + nx * dimOffset, y: p1.y + ny * dimOffset };
    const q2 = { x: p2.x + nx * dimOffset, y: p2.y + ny * dimOffset };
    const color = colorOf(a);
    // 箭头：尺寸线两端各两条短斜线
    const arrow = (q: Pt, dir: Pt) => {
      const al = fontSize * 0.9;
      const bx = -dir.x;
      const by = -dir.y;
      const c1 = {
        x: q.x + (bx + nx * 0.55) * al,
        y: q.y + (by + ny * 0.55) * al,
      };
      const c2 = {
        x: q.x + (bx - nx * 0.55) * al,
        y: q.y + (by - ny * 0.55) * al,
      };
      return (
        <g key={`${a.id}-arrow-${q.x.toFixed(1)}`} stroke={color} strokeWidth={1.4}>
          <line x1={q.x} y1={q.y} x2={c1.x} y2={c1.y} />
          <line x1={q.x} y1={q.y} x2={c2.x} y2={c2.y} />
        </g>
      );
    };
    const text = `${a.text}${a.hasTolerance && a.toleranceText ? ` ${a.toleranceText}` : ""}`;
    const tp = { x: (q1.x + q2.x) / 2, y: (q1.y + q2.y) / 2 - fontSize * 0.9 };
    return [
      {
        key: a.id,
        color,
        text,
        tp,
        elements: (
          <g key={a.id}>
            <line x1={p1.x} y1={p1.y} x2={q1.x} y2={q1.y} stroke={color} strokeWidth={1} strokeDasharray="3 2" opacity={0.7} />
            <line x1={p2.x} y1={p2.y} x2={q2.x} y2={q2.y} stroke={color} strokeWidth={1} strokeDasharray="3 2" opacity={0.7} />
            <line x1={q1.x} y1={q1.y} x2={q2.x} y2={q2.y} stroke={color} strokeWidth={2} />
            {arrow(q1, { x: dx, y: dy })}
            {arrow(q2, { x: -dx, y: -dy })}
            <text
              x={tp.x}
              y={tp.y}
              textAnchor="middle"
              fontSize={fontSize}
              fontWeight={600}
              fill={color}
              stroke="#ffffff"
              strokeWidth={3}
              paintOrder="stroke"
            >
              {text}
            </text>
          </g>
        ),
      },
    ];
  });

  return (
    <div style={{ flex: "0 0 auto" }}>
      <svg
        width={SVG_W}
        height={SVG_H}
        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
        style={{ background: "#fbfcfe", border: "1px solid #e2e8f0", borderRadius: 8, display: "block" }}
        onClick={() => onSelect(null)}
      >
        {/* 关联线段：选中某个标注时只高亮它对应的线段，其余压暗 */}
        {items.map((it) => {
          const pts = endpointPts(it);
          const isArc = it.type === "arc";
          const a = annotationOfItem(it);
          const selected = selectedId != null;
          const isSel = selected && a != null && a.id === selectedId;
          const color = a && (selected ? isSel : true) ? colorOf(a) : "#94a3b8";
          const opacity = selected && !isSel ? 0.25 : 1;
          const width = selected && isSel ? strokeW * 1.8 : strokeW;
          if (isArc) {
            const d = arcPath(it);
            if (!d) return null;
            return (
              <path
                key={it.id}
                d={d}
                fill="none"
                stroke={color}
                strokeWidth={width}
                opacity={opacity}
                onClick={(e) => {
                  e.stopPropagation();
                  if (a) onSelect(a.id);
                }}
                style={{ cursor: a ? "pointer" : "default" }}
              />
            );
          }
          if (pts.length === 2) {
            return (
              <line
                key={it.id}
                x1={sx(pts[0])}
                y1={sy(pts[0])}
                x2={sx(pts[1])}
                y2={sy(pts[1])}
                stroke={color}
                strokeWidth={width}
                opacity={opacity}
                onClick={(e) => {
                  e.stopPropagation();
                  if (a) onSelect(a.id);
                }}
                style={{ cursor: a ? "pointer" : "default" }}
              />
            );
          }
          return null;
        })}

        {/* 尺寸线 + 公差文字（在几何之上，避免被压暗） */}
        {dimensionRects.map((d) => d.elements)}

        {/* 线条 handle 标签 */}
        {items.length <= 24
          ? items.map((it) => {
              const p = itemLabel(it);
              if (!p) return null;
              const a = annotationOfItem(it);
              const dimmed = selectedId != null && a != null && a.id !== selectedId;
              return (
                <text
                  key={`label-${it.id}`}
                  x={sx(p)}
                  y={sy(p)}
                  textAnchor="middle"
                  fontSize={Math.max(9, fontSize * 0.72)}
                  fill={dimmed ? "#cbd5e1" : "#64748b"}
                >
                  {it.id}
                </text>
              );
            })
          : null}
      </svg>

      {/* 图例 */}
      {annotations.length > 0 ? (
        <div style={{ marginTop: 8, display: "flex", flexWrap: "wrap", gap: "4px 14px", fontSize: 12 }}>
          {annotations.map((a) => {
            const color = colorOf(a);
            const sel = a.id === selectedId;
            return (
              <button
                key={a.id}
                type="button"
                onClick={() => onSelect(sel ? null : a.id)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  border: sel ? `1.5px solid ${color}` : "1px solid #e2e8f0",
                  borderRadius: 10,
                  padding: "1px 8px",
                  background: sel ? `${color}14` : "#fff",
                  cursor: "pointer",
                  fontSize: 12,
                  color: "#334155",
                }}
              >
                <span style={{ width: 9, height: 9, borderRadius: "50%", background: color, flex: "0 0 auto" }} />
                {a.text}
                {a.hasTolerance && a.toleranceText ? <span style={{ color }}>{a.toleranceText}</span> : null}
                <span style={{ color: "#94a3b8" }}>{a.geometryIds.length}线</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
