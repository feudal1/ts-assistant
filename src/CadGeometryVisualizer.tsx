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

/** 尺寸线位置点太远时拉回测量段附近（保持所在侧），避免延伸线穿过整个图形。 */
function clampDimLinePoint(
  dimLinePoint: number[],
  p1w: Pt,
  p2w: Pt,
  rotation?: number,
): Pt {
  let ux = p2w.x - p1w.x;
  let uy = p2w.y - p1w.y;
  const ulen = Math.hypot(ux, uy);
  if (typeof rotation === "number") {
    ux = Math.cos(rotation);
    uy = Math.sin(rotation);
  } else if (ulen > 1e-9) {
    ux /= ulen;
    uy /= ulen;
  }
  // 法线（WCS，逆时针 90°）
  const nx = -uy;
  const ny = ux;
  const mid = { x: (p1w.x + p2w.x) / 2, y: (p1w.y + p2w.y) / 2 };
  const dlp = { x: dimLinePoint[0], y: dimLinePoint[1] };
  const offset = (dlp.x - mid.x) * nx + (dlp.y - mid.y) * ny;
  // 允许的最大垂向距离：测量段长度的 15% 或 2mm（取大者）——保证延伸线短、零件占满视图
  const maxOff = Math.max(2, ulen * 0.15);
  if (Math.abs(offset) <= maxOff) return dlp;
  const clamped = offset > 0 ? maxOff : -maxOff;
  return { x: mid.x + nx * clamped, y: mid.y + ny * clamped };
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

function lineDash(style: string | undefined, strokeW: number): string | undefined {
  if (style === "dashed") return `${Math.max(4, strokeW * 3)} ${Math.max(3, strokeW * 2)}`;
  if (style === "center") return `${Math.max(8, strokeW * 6)} ${Math.max(3, strokeW * 2)} ${Math.max(2, strokeW)} ${Math.max(3, strokeW * 2)}`;
  return undefined;
}

export default function CadGeometryVisualizer({
  items,
  annotations,
  selectedId,
  onSelect,
  variant = "full",
}: {
  items: GeometryItem[];
  annotations: AnnotationGroup[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** thumb：列表缩略图（无图例/句柄/尺寸文字，点击由外层放大） */
  variant?: "full" | "thumb";
}) {
  const isThumb = variant === "thumb";
  const SVG_W = isThumb ? 112 : 560;
  const SVG_H = isThumb ? 84 : 480;

  // 始终画出完整选集（含攻牙虚线/中心线）；有标注的图元再上色。
  const drawItems = items;
  const annotatedItems = useMemo(
    () => items.filter((it) => annotations.some((a) => a.geometryIds.includes(it.id))),
    [items, annotations],
  );

  const view = useMemo<View | null>(() => {
    const lineLengths = drawItems
      .filter((it) => it.type === "line" && Number.isFinite(it.length) && it.length > 0)
      .map((it) => it.length)
      .sort((a, b) => a - b);
    const medianLen = lineLengths.length > 0 ? lineLengths[Math.floor(lineLengths.length / 2)] : 0;
    const viewSource = drawItems.filter((it) => {
      if (it.lineStyle === "center") return false;
      if (it.type === "line" && medianLen > 0 && it.length > medianLen * 4) return false;
      return true;
    });
    const forView = viewSource.length > 0 ? viewSource : drawItems;
    if (forView.length === 0 && annotations.length === 0) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const it of forView) {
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
    // 尺寸位置也要纳入视图范围，避免尺寸线画到可视化区域外。
    // 缩略图只展示几何轮廓，不把尺寸线撑进视野，否则图形会被压得很小。
    if (!isThumb) {
      for (const a of annotations) {
        if (Array.isArray(a.defPoints)) {
          for (const dp of a.defPoints) {
            if (!dp) continue;
            minX = Math.min(minX, dp[0]);
            maxX = Math.max(maxX, dp[0]);
            minY = Math.min(minY, dp[1]);
            maxY = Math.max(maxY, dp[1]);
          }
        }
        if (Array.isArray(a.dimLinePoint) && a.dimLinePoint.length >= 2) {
          // 尺寸线位置点：视野用"拉回测量段附近"的版本，避免远处尺寸线把图形撑小
          let dp1w: Pt | null = null;
          let dp2w: Pt | null = null;
          if (Array.isArray(a.defPoints) && a.defPoints.length >= 2) {
            const d0 = a.defPoints[0];
            const d1 = a.defPoints[1];
            if (d0 && d1) {
              dp1w = { x: d0[0], y: d0[1] };
              dp2w = { x: d1[0], y: d1[1] };
            }
          }
          if (dp1w && dp2w) {
            const cp = clampDimLinePoint(a.dimLinePoint, dp1w, dp2w, a.dimRotation);
            minX = Math.min(minX, cp.x);
            maxX = Math.max(maxX, cp.x);
            minY = Math.min(minY, cp.y);
            maxY = Math.max(maxY, cp.y);
          } else {
            minX = Math.min(minX, a.dimLinePoint[0]);
            maxX = Math.max(maxX, a.dimLinePoint[0]);
            minY = Math.min(minY, a.dimLinePoint[1]);
            maxY = Math.max(maxY, a.dimLinePoint[1]);
          }
        }
      }
    }
    if (!Number.isFinite(minX)) return null;
    const padX = Math.max((maxX - minX) * 0.08, 1e-6);
    const padY = Math.max((maxY - minY) * 0.08, 1e-6);
    return { minX: minX - padX, minY: minY - padY, maxX: maxX + padX, maxY: maxY + padY };
  }, [drawItems, annotations, isThumb]);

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
    const fontSize = isThumb
      ? Math.max(3, Math.min(7, Math.max(w, h) * scale * 0.03))
      : Math.max(10, Math.min(15, Math.max(w, h) * scale * 0.022));
    const strokeW = isThumb
      ? Math.max(1.15, Math.max(w, h) * scale * 0.012)
      : Math.max(1.2, Math.max(w, h) * scale * 0.003);
    const dimOffset = fontSize * 2.6;
    return { sx, sy, fontSize, strokeW, dimOffset, scale };
  }, [view, isThumb]);

  const centroid = useMemo(() => {
    const pts = allItemPoints(drawItems.length > 0 ? drawItems : annotatedItems);
    if (pts.length === 0) return { x: 0, y: 0 };
    const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
    const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    return { x: cx, y: cy };
  }, [drawItems, annotatedItems]);

  if (!view || !geo) {
    if (isThumb) {
      return (
        <div
          className="toolbar-muted"
          style={{
            width: SVG_W,
            height: SVG_H,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 11,
            background: "#f8fafc",
          }}
        >
          无预览
        </div>
      );
    }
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
    let sweep = it.endAngle - a0;
    while (sweep <= 0) sweep += Math.PI * 2;
    // 不使用 SVG 的 large-arc/sweep 标志：屏幕坐标的 Y 轴与 CAD WCS 相反，
    // 大弧和方向很容易被翻转。逐点采样 WCS 角度可以严格保持 AutoCAD 的弧向。
    const steps = Math.max(24, Math.ceil((sweep / (Math.PI * 2)) * 96));
    const points = Array.from({ length: steps + 1 }, (_, index) => {
      const angle = a0 + sweep * index / steps;
      const world = { x: c.x + it.radius! * Math.cos(angle), y: c.y + it.radius! * Math.sin(angle) };
      return { x: sx(world), y: sy(world) };
    });
    return points.map((p, index) => `${index === 0 ? "M" : "L"} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(" ");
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

  // 尺寸线：优先用尺寸真实定义点（捕捉点）定位，缺失时取关联图元的最远端点对，
  // 在屏幕空间垂直偏移一段距离绘制
  const dimensionRects = annotations.flatMap((a) => {
    if (a.geometryIds.length === 0) return [];

    // 角度标注：顶点 + 两条射线点 → 画过两射线的小角弧（屏幕空间采样，避开 SVG 弧旗标换算）
    if (a.kind === "angle" && Array.isArray(a.defPoints) && a.defPoints.length >= 3) {
      const apex = { x: a.defPoints[0][0], y: a.defPoints[0][1] };
      const r1 = { x: a.defPoints[1][0], y: a.defPoints[1][1] };
      const r2 = { x: a.defPoints[2][0], y: a.defPoints[2][1] };
      const apexS = { x: sx(apex), y: sy(apex) };
      const r1s = { x: sx(r1), y: sy(r1) };
      const r2s = { x: sx(r2), y: sy(r2) };
      const rad = Math.max(fontSize * 1.5, Math.hypot(r1s.x - apexS.x, r1s.y - apexS.y));
      const a1s = Math.atan2(r1s.y - apexS.y, r1s.x - apexS.x);
      const a2s = Math.atan2(r2s.y - apexS.y, r2s.x - apexS.x);
      let dAng = a2s - a1s;
      while (dAng > Math.PI) dAng -= Math.PI * 2;
      while (dAng < -Math.PI) dAng += Math.PI * 2;
      if (Math.abs(dAng) < 0.02) return [];
      const steps = 12;
      const path: string[] = [];
      for (let k = 0; k <= steps; k++) {
        const ang = a1s + dAng * (k / steps);
        path.push(`${(apexS.x + rad * Math.cos(ang)).toFixed(2)} ${(apexS.y + rad * Math.sin(ang)).toFixed(2)}`);
      }
      const midAng = a1s + dAng / 2;
      const tp = {
        x: apexS.x + Math.cos(midAng) * rad * 1.45,
        y: apexS.y + Math.sin(midAng) * rad * 1.45,
      };
      const color = colorOf(a);
      const text = `${a.text}${a.hasTolerance && a.toleranceText ? ` ${a.toleranceText}` : ""}`;
      return [{
        key: a.id,
        color,
        text,
        tp,
        elements: (
          <g key={a.id}>
            <line x1={apexS.x} y1={apexS.y} x2={r1s.x} y2={r1s.y} stroke={color} strokeWidth={1} strokeDasharray="3 2" opacity={0.7} />
            <line x1={apexS.x} y1={apexS.y} x2={r2s.x} y2={r2s.y} stroke={color} strokeWidth={1} strokeDasharray="3 2" opacity={0.7} />
            <path d={`M ${path[0]} L ${path.slice(1).join(" L ")}`} fill="none" stroke={color} strokeWidth={isThumb ? 1.2 : 2} />
            {isThumb ? null : (
              <text x={tp.x} y={tp.y} textAnchor="middle" fontSize={fontSize} fontWeight={600} fill={color} stroke="#ffffff" strokeWidth={3} paintOrder="stroke">
                {text}
              </text>
            )}
          </g>
        ),
      }];
    }

    let p1w: Pt | null = null;
    let p2w: Pt | null = null;
    if (Array.isArray(a.defPoints) && a.defPoints.length >= 2) {
      const d0 = a.defPoints[0];
      const d1 = a.defPoints[1];
      if (d0 && d1) {
        p1w = { x: d0[0], y: d0[1] };
        p2w = { x: d1[0], y: d1[1] };
      }
    }
    const ext = p1w && p2w ? { p1: p1w, p2: p2w } : farthestExtent(annotatedItems, a.geometryIds);
    if (!ext) return [];
    const hasDefPoints = Boolean(p1w && p2w);
    const p1 = { x: sx(ext.p1), y: sy(ext.p1) };
    const p2 = { x: sx(ext.p2), y: sy(ext.p2) };
    let dx = p2.x - p1.x;
    let dy = p2.y - p1.y;
    // 测量方向：旋转线性尺寸用 AutoCAD 的 Rotation（屏幕 y 翻转 → y 取反）；其余用两点方向
    if (typeof a.dimRotation === "number") {
      dx = Math.cos(a.dimRotation);
      dy = -Math.sin(a.dimRotation);
    }
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) return [];
    dx /= len;
    dy /= len;
    // 箭头刻度方向：垂直于尺寸线方向（恒可用，与偏移分支无关）
    const tickX = -dy;
    const tickY = dx;
    // 尺寸线头尾（q1/q2）：
    //  ① 有 AutoCAD 尺寸线位置点 → 过该点、平行于测量方向的投影线（线性尺寸精确位置）
    //  ② 有实测头尾点（定义点）→ 直接画在头尾线段上（直径/半径标注穿过圆心/圆弧）
    //  ③ 都没有（回忆组等）→ 取关联图元最远端点对，垂直偏移远离图形重心
    let q1: Pt;
    let q2: Pt;
    const dimLinePt =
      Array.isArray(a.dimLinePoint) && a.dimLinePoint.length >= 2
        ? (() => {
            const cp = clampDimLinePoint(a.dimLinePoint, ext.p1, ext.p2, a.dimRotation);
            return { x: sx(cp), y: sy(cp) };
          })()
        : null;
    if (dimLinePt) {
      // 垂足投影：q = dlp + u * ((p - dlp)·u)，即 p 到"过 dlp、方向 u"的直线的垂足
      const t1 = (p1.x - dimLinePt.x) * dx + (p1.y - dimLinePt.y) * dy;
      const t2 = (p2.x - dimLinePt.x) * dx + (p2.y - dimLinePt.y) * dy;
      q1 = { x: dimLinePt.x + dx * t1, y: dimLinePt.y + dy * t1 };
      q2 = { x: dimLinePt.x + dx * t2, y: dimLinePt.y + dy * t2 };
    } else if (hasDefPoints) {
      q1 = p1;
      q2 = p2;
    } else {
      let nx = tickX;
      let ny = tickY;
      const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
      const cg = { x: sx(centroid), y: sy(centroid) };
      if ((mid.x - cg.x) * nx + (mid.y - cg.y) * ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      q1 = { x: p1.x + nx * dimOffset, y: p1.y + ny * dimOffset };
      q2 = { x: p2.x + nx * dimOffset, y: p2.y + ny * dimOffset };
    }
    // 箭头方向沿实际绘制的尺寸线
    let adx = q2.x - q1.x;
    let ady = q2.y - q1.y;
    const alen = Math.hypot(adx, ady);
    if (alen > 1e-9) {
      adx /= alen;
      ady /= alen;
    } else {
      adx = dx;
      ady = dy;
    }
    const color = colorOf(a);
    // 箭头：尺寸线两端各两条短斜线
    const arrow = (q: Pt, dir: Pt) => {
      const al = fontSize * 0.9;
      const bx = -dir.x;
      const by = -dir.y;
      const c1 = {
        x: q.x + (bx + tickX * 0.55) * al,
        y: q.y + (by + tickY * 0.55) * al,
      };
      const c2 = {
        x: q.x + (bx - tickX * 0.55) * al,
        y: q.y + (by - tickY * 0.55) * al,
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
            {isThumb ? null : arrow(q1, { x: adx, y: ady })}
            {isThumb ? null : arrow(q2, { x: -adx, y: -ady })}
            {/* 锚点标记：尺寸定义点（AutoCAD 捕捉点）——逆标注需要知道尺寸从哪到哪 */}
            {hasDefPoints && !isThumb ? (
              <g key={`${a.id}-anchors`} fill={color} stroke="#ffffff" strokeWidth={1.2} opacity={0.95}>
                <circle cx={p1.x} cy={p1.y} r={Math.max(3.5, strokeW * 2.4)} />
                <circle cx={p2.x} cy={p2.y} r={Math.max(3.5, strokeW * 2.4)} />
              </g>
            ) : null}
            {isThumb ? null : (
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
            )}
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
        style={{
          background: isThumb ? "transparent" : "#fbfcfe",
          border: isThumb ? "none" : "1px solid #e2e8f0",
          borderRadius: isThumb ? 0 : 8,
          display: "block",
          pointerEvents: isThumb ? "none" : undefined,
        }}
        onClick={isThumb ? undefined : () => onSelect(null)}
      >
        {/* 关联线段：选中某个标注时只高亮它对应的线段，其余压暗 */}
        {drawItems.map((it) => {
          const pts = endpointPts(it);
          const isArc = it.type === "arc";
          const isCircle = it.type === "circle";
          const a = annotationOfItem(it);
          const selected = selectedId != null;
          const isSel = selected && a != null && a.id === selectedId;
          const color = a && (selected ? isSel : true)
            ? colorOf(a)
            : it.lineStyle === "center"
              ? "#c45c5c"
              : "#64748b";
          const opacity = selected && !isSel ? 0.25 : a ? 1 : 0.85;
          const width = selected && isSel ? strokeW * 1.8 : strokeW;
          const dash = lineDash(it.lineStyle, width);
          if (isCircle && it.center && typeof it.radius === "number") {
            const c = arcCenter(it)!;
            return (
              <circle
                key={it.id}
                cx={sx(c)}
                cy={sy(c)}
                r={it.radius * geo.scale}
                fill="none"
                stroke={color}
                strokeWidth={width}
                strokeDasharray={dash}
                opacity={opacity}
                onClick={(e) => {
                  e.stopPropagation();
                  if (a) onSelect(a.id);
                }}
                style={{ cursor: a ? "pointer" : "default" }}
              />
            );
          }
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
                strokeDasharray={dash}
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
                strokeDasharray={dash}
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
        {isThumb ? null : dimensionRects.map((d) => d.elements)}

        {/* 线条 handle 标签 */}
        {!isThumb && annotatedItems.length <= 24
          ? annotatedItems.map((it) => {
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
      {!isThumb && annotations.length > 0 ? (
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
