import { useEffect, useRef, useState } from "react";
import type { KLine, MacdData, KdjData } from "./types";

export interface ChartMarker {
  /** 日线用 YYYY-MM-DD；分时可用完整 day */
  date: string;
  side: "buy" | "sell";
  price?: number;
  label?: string;
  /** 点击标记弹出的触发说明（买卖条件/原因） */
  detail?: string;
}

interface Props {
  klines: KLine[];
  macd: MacdData[];
  kdj: KdjData[];
  /** AI / 模拟买卖点，按 date 对齐 K 线 */
  markers?: ChartMarker[];
  /** 从最近一根往回数，画面上放多少根。不传则按宽度塞满。滚轮缩放以此为初始值 */
  visibleCount?: number;
  /** 主图均线周期，默认 [5,10,20] */
  maPeriods?: number[];
  width?: number;
  height?: number;
}

const MA_PERIODS = [5, 10, 20];
const MA_COLORS = ["#ffeb3b", "#4fc3f7", "#ff8a65", "#e040fb", "#8bc34a"];

export default function KLineChart({ klines, macd, kdj, markers, visibleCount, maPeriods, width = 960, height = 640 }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** end = 视窗右缘距最新一根多少根（0=最新）；count=显示根数（滚轮缩放改） */
  const [view, setView] = useState<{ count?: number; end: number }>({ end: 0 });
  const dragRef = useRef<{ x: number; end: number } | null>(null);
  const movedRef = useRef(false);
  /** 画标记时记下的命中框（CSS 像素坐标），点击气泡用 */
  const hitRef = useRef<Array<{ x1: number; y1: number; x2: number; y2: number; m: ChartMarker }>>([]);
  const [tip, setTip] = useState<{ x: number; y: number; m: ChartMarker } | null>(null);
  /** 遮蔽模式：开启后点击某根 K 线遮住它之后的记录（回看信号当时形态） */
  const [maskMode, setMaskMode] = useState(false);
  /** 绝对下标，>maskIdx 的 K 线被遮住；null=不遮 */
  const [maskIdx, setMaskIdx] = useState<number | null>(null);
  const periods = maPeriods ?? MA_PERIODS;

  // 换数据重置回最新视图
  useEffect(() => {
    setView({ end: 0 });
    setMaskIdx(null);
  }, [klines]);

  // 滚轮缩放（拉近拉远），非 passive 才能 preventDefault 阻止页面滚动
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setView((v) => {
        const n = klines.length;
        if (n === 0) return v;
        const chartW = width - 68;
        const base = v.count ?? Math.min(n, Math.max(1, visibleCount ?? Math.floor(chartW / 6)));
        const count = Math.min(n, Math.max(12, Math.round(base * (e.deltaY > 0 ? 1.12 : 1 / 1.12))));
        const end = Math.min(Math.max(0, v.end), Math.max(0, n - count));
        return { count, end };
      });
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [klines.length, visibleCount, width]);

  // 拖动平移（左右拖看前后段）
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const n = klines.length;
      const chartW = width - 68;
      const count = view.count ?? Math.min(n, Math.max(1, visibleCount ?? Math.floor(chartW / 6)));
      const slot = chartW / Math.max(count, 1);
      const dxBars = Math.round((e.clientX - drag.x) / slot);
      if (dxBars !== 0) movedRef.current = true;
      setView({ count: view.count, end: Math.min(Math.max(0, drag.end + dxBars), Math.max(0, n - count)) });
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [view, klines.length, visibleCount, width]);

  // 遮蔽状态下方向键逐根挪遮蔽点（输入框聚焦时不抢）
  useEffect(() => {
    if (maskIdx === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "ArrowLeft") setMaskIdx((v) => Math.max(0, (v ?? 0) - 1));
      else if (e.key === "ArrowRight") setMaskIdx((v) => Math.min(klines.length - 1, (v ?? 0) + 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [maskIdx === null, klines.length]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || klines.length === 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);
    hitRef.current = [];
    // 遮蔽模式下所有买卖标记都藏起来：选点复盘时不被任何交易剧透
    const drawnMarkers = maskMode ? undefined : markers;
    drawChart(ctx, klines, macd, kdj, width, height, visibleCount, drawnMarkers, view, periods, hitRef.current, maskIdx ?? undefined);
  }, [klines, macd, kdj, markers, width, height, visibleCount, view, periods, maskIdx, maskMode]);
  const n = klines.length;
  const chartW = width - 68;
  const effCount = Math.min(
    Math.max(1, n),
    Math.max(1, view.count ?? visibleCount ?? Math.floor(chartW / 6)),
  );
  const maxEnd = Math.max(0, n - effCount);
  const effEnd = Math.min(Math.max(0, view.end), maxEnd);
  return (
    <div style={{ position: "relative" }}>
      <canvas
        ref={canvasRef}
        style={{
          display: "block",
          background: "#1a1a1a",
          borderRadius: 6,
          cursor: maskMode ? "crosshair" : "grab",
          touchAction: "none",
        }}
        onMouseDown={(e) => {
          movedRef.current = false;
          dragRef.current = { x: e.clientX, end: view.end };
        }}
        onClick={(e) => {
          if (movedRef.current) {
            movedRef.current = false;
            return;
          }
          const canvas = canvasRef.current;
          if (!canvas) return;
          const rect = canvas.getBoundingClientRect();
          const cx = e.clientX - rect.left;
          const cy = e.clientY - rect.top;
          if (maskMode) {
            const padLeft = 56;
            const startIdx = Math.min(Math.max(0, n - effEnd - effCount), n - 1);
            const slot = chartW / Math.max(effCount, 1);
            const i = Math.floor((cx - padLeft) / slot);
            if (i >= 0 && i < effCount) setMaskIdx(Math.min(n - 1, startIdx + i));
            setTip(null);
            return;
          }
          const hit = hitRef.current.find((h) => cx >= h.x1 && cx <= h.x2 && cy >= h.y1 && cy <= h.y2);
          setTip(hit ? { x: cx, y: cy, m: hit.m } : null);
        }}
      />
      {tip && (
        <div
          className="stock-chart-tip"
          style={{ left: Math.min(tip.x + 14, width - 200), top: Math.max(4, tip.y - 8) }}
        >
          <b className={tip.m.side === "buy" ? "up" : "down"}>{tip.m.side === "buy" ? "买" : "卖"}</b>
          <span>{tip.m.date.slice(0, 16)}</span>
          {tip.m.price !== undefined && <span> @{tip.m.price.toFixed(2)}</span>}
          {tip.m.label && tip.m.label !== (tip.m.side === "buy" ? "买" : "卖") && (
            <span> · {tip.m.label}</span>
          )}
          {tip.m.detail && <div className="stock-chart-tip-reason">{tip.m.detail}</div>}
        </div>
      )}
      {n > 12 && (
        <div className="stock-chart-viewbar">
          <button
            className={`stock-tab stock-sim-tf${maskMode ? " active" : ""}`}
            title="开启后点击图上某根 K 线，遮住它之后的记录；再点一次或点清除取消"
            onClick={() => {
              setMaskMode((v) => !v);
              if (maskMode) setMaskIdx(null);
            }}
          >
            遮蔽
          </button>
          {maskIdx !== null && (
            <>
              <button
                className="stock-tab stock-sim-tf"
                title="遮蔽点往前挪一根（←）"
                onClick={() => setMaskIdx((v) => Math.max(0, (v ?? 0) - 1))}
              >
                ◀上一根
              </button>
              <span className="stock-chart-viewlbl">已遮蔽 {klines[maskIdx]?.date.slice(5, 16)} 之后</span>
              <button
                className="stock-tab stock-sim-tf"
                title="遮蔽点往后挪一根（→）"
                onClick={() => setMaskIdx((v) => Math.min(klines.length - 1, (v ?? 0) + 1))}
              >
                下一根▶
              </button>
              <button className="stock-tab stock-sim-tf" onClick={() => setMaskIdx(null)}>清除</button>
            </>
          )}
          <span className="stock-chart-viewlbl">密度</span>
          <input
            type="range"
            className="stock-chart-density"
            min={12}
            max={n}
            step={1}
            value={effCount}
            title={`显示 ${effCount}/${n} 根`}
            onChange={(e) => {
              const count = Number(e.target.value);
              setView((v) => ({ count, end: Math.min(v.end, Math.max(0, n - count)) }));
            }}
          />
          <span className="stock-chart-viewlbl">位置</span>
          <input
            type="range"
            className="stock-chart-scrollbar"
            min={0}
            max={maxEnd}
            step={1}
            value={maxEnd - effEnd}
            title="拖动看前后段（左老右新）"
            onChange={(e) => {
              setView((v) => ({ count: v.count, end: maxEnd - Number(e.target.value) }));
            }}
          />
        </div>
      )}
    </div>
  );
}

function drawChart(
  ctx: CanvasRenderingContext2D,
  klines: KLine[],
  macd: MacdData[],
  kdj: KdjData[],
  W: number,
  H: number,
  requestedCount?: number,
  markers?: ChartMarker[],
  view?: { count?: number; end: number },
  maPeriods: number[] = MA_PERIODS,
  hitOut?: Array<{ x1: number; y1: number; x2: number; y2: number; m: ChartMarker }>,
  /** 绝对下标：这根之后的记录全部遮住 */
  maskAt?: number,
) {
  const padLeft = 56;
  const padRight = 12;
  const padTop = 32;
  const chartW = W - padLeft - padRight;
  const n = klines.length;
  const visibleCount = Math.min(n, Math.max(1, view?.count ?? requestedCount ?? Math.floor(chartW / 6)));
  const startIdx = Math.min(Math.max(0, n - (view?.end ?? 0) - visibleCount), n - 1);
  const windowKlines = klines.slice(startIdx, startIdx + visibleCount);
  // 遮蔽：maskAt 之后的数据直接不参与绘制/量程/标记对齐（不是画完再盖）
  const keepCount =
    maskAt === undefined
      ? windowKlines.length
      : Math.min(windowKlines.length, Math.max(0, maskAt - startIdx + 1));
  const visibleKlines = windowKlines.slice(0, keepCount);
  const count = windowKlines.length;
  const slot = chartW / Math.max(count, 1);
  const xAt = (i: number) => padLeft + slot * (i + 0.5);
  const dateIndex = new Map(visibleKlines.map((k, i) => [k.date, i]));
  const mainH = H * 0.5;
  const macdH = H * 0.2;
  const kdjH = H * 0.2;
  const gap = 8;
  const prices = visibleKlines.flatMap((k) => [k.high, k.low]);
  const maxP = prices.length ? Math.max(...prices) * 1.01 : 1;
  const minP = prices.length ? Math.min(...prices) * 0.99 : 0;
  const priceRange = maxP - minP || 1;
  const yMain = (p: number) => padTop + mainH - ((p - minP) / priceRange) * mainH;
  const visibleMacd = macd.filter((m) => dateIndex.has(m.date));
  const macdVals = visibleMacd.flatMap((m) => [m.dif, m.dea, m.macd]);
  const macdMax = Math.max(...macdVals, 0.0001) * 1.1;
  const macdMin = Math.min(...macdVals, 0.0001) * 1.1;
  const macdRange = macdMax - macdMin || 1;
  const yMacd = (v: number) => padTop + mainH + gap + macdH - ((v - macdMin) / macdRange) * macdH;
  const macdCenter = padTop + mainH + gap + macdH / 2;
  const visibleKdj = kdj.filter((k) => dateIndex.has(k.date));
  const kdjVals = visibleKdj.flatMap((k) => [k.k, k.d, k.j]);
  const kdjMax = Math.max(...kdjVals, 100) * 1.05;
  const kdjMin = Math.min(...kdjVals, 0) * 0.95;
  const kdjRange = kdjMax - kdjMin || 1;
  const yKdj = (v: number) => padTop + mainH + gap + macdH + gap + kdjH - ((v - kdjMin) / kdjRange) * kdjH;
  ctx.strokeStyle = "#333";
  ctx.lineWidth = 0.5;
  ctx.fillStyle = "#999";
  ctx.font = "10px sans-serif";
  ctx.textAlign = "right";
  for (let i = 0; i <= 5; i++) {
    const p = minP + (priceRange / 5) * i;
    const y = yMain(p);
    ctx.beginPath(); ctx.moveTo(padLeft, y); ctx.lineTo(W - padRight, y); ctx.stroke();
    ctx.fillText(p.toFixed(2), padLeft - 4, y + 3);
  }
  for (let i = 0; i <= 2; i++) {
    const y = padTop + mainH + gap + (macdH / 2) * i;
    ctx.beginPath(); ctx.moveTo(padLeft, y); ctx.lineTo(W - padRight, y); ctx.stroke();
  }
  ctx.textAlign = "left";
  ctx.fillText(macdMax.toFixed(2), W - padRight - 4, padTop + mainH + gap + 10);
  ctx.fillText(macdMin.toFixed(2), W - padRight - 4, padTop + mainH + gap + macdH - 4);
  for (let i = 0; i <= 2; i++) {
    const y = padTop + mainH + gap + macdH + gap + (kdjH / 2) * i;
    ctx.beginPath(); ctx.moveTo(padLeft, y); ctx.lineTo(W - padRight, y); ctx.stroke();
  }
  ctx.fillText(kdjMax.toFixed(0), W - padRight - 4, padTop + mainH + gap + macdH + gap + 10);
  ctx.fillText(kdjMin.toFixed(0), W - padRight - 4, padTop + mainH + gap + macdH + gap + kdjH - 4);
  ctx.strokeStyle = "#555";
  ctx.setLineDash([3, 3]);
  ctx.beginPath(); ctx.moveTo(padLeft, macdCenter); ctx.lineTo(W - padRight, macdCenter); ctx.stroke();
  [30, 70].forEach((v) => {
    const y = yKdj(v);
    ctx.beginPath(); ctx.moveTo(padLeft, y); ctx.lineTo(W - padRight, y); ctx.stroke();
  });
  ctx.setLineDash([]);
  ctx.strokeStyle = "#888";
  ctx.font = "10px sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("MACD", padLeft + 4, padTop + mainH + gap + 10);
  ctx.fillText("KDJ", padLeft + 4, padTop + mainH + gap + macdH + gap + 10);
  ctx.textAlign = "center";
  ctx.fillStyle = "#888";
  const dateStep = Math.max(1, Math.floor(visibleKlines.length / 6));
  const minuteMode = visibleKlines.some((k) => k.date.length > 10);
  visibleKlines.forEach((k, i) => {
    if (i % dateStep === 0) {
      const label = minuteMode
        ? (k.date.slice(5, 16) || k.date.slice(5))
        : k.date.slice(5);
      ctx.fillText(label, xAt(i), H - 4);
    }
  });
  const closes = klines.map((k) => k.close);
  const maColors = MA_COLORS;
  maPeriods.forEach((period, idx) => {
    const series = sma(closes, period);
    const points: LinePoint[] = [];
    for (let i = 0; i < visibleKlines.length; i++) {
      const v = series[startIdx + i];
      if (!Number.isNaN(v)) points.push({ i, v });
    }
    drawLine(ctx, points, xAt, (v) => yMain(v), maColors[idx], 1);
  });
  const candleW = Math.max(1, Math.min(slot * 0.7, 14));
  visibleKlines.forEach((k, i) => {
    const x = xAt(i);
    const isUp = k.close >= k.open;
    const color = isUp ? "#ef5350" : "#26c6da";
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1;
    const yOpen = yMain(k.open), yClose = yMain(k.close), yHigh = yMain(k.high), yLow = yMain(k.low);
    ctx.beginPath(); ctx.moveTo(x, yHigh); ctx.lineTo(x, yLow); ctx.stroke();
    const top = Math.min(yOpen, yClose);
    const h = Math.max(1, Math.abs(yClose - yOpen));
    ctx.fillRect(x - candleW / 2, top, candleW, h);
  });
  visibleMacd.forEach((m) => {
    const i = dateIndex.get(m.date);
    if (i === undefined) return;
    const x = xAt(i);
    const isPos = m.macd >= 0;
    ctx.fillStyle = isPos ? "#ef5350" : "#26c6da";
    const top = yMacd(0);
    const y = yMacd(m.macd);
    const h = Math.abs(top - y);
    ctx.fillRect(x - candleW / 2, Math.min(top, y), candleW, Math.max(1, h));
  });
  drawLine(ctx, seriesPoints(visibleMacd, dateIndex, (m) => m.dif), xAt, (v) => yMacd(v), "#ffeb3b", 1.2);
  drawLine(ctx, seriesPoints(visibleMacd, dateIndex, (m) => m.dea), xAt, (v) => yMacd(v), "#4fc3f7", 1.2);
  drawLine(ctx, seriesPoints(visibleKdj, dateIndex, (k) => k.k), xAt, (v) => yKdj(v), "#ffeb3b", 1.2);
  drawLine(ctx, seriesPoints(visibleKdj, dateIndex, (k) => k.d), xAt, (v) => yKdj(v), "#4fc3f7", 1.2);
  drawLine(ctx, seriesPoints(visibleKdj, dateIndex, (k) => k.j), xAt, (v) => yKdj(v), "#ff8a65", 1.2);

  if (markers && markers.length) {
    const byDate = new Map<string, number>();
    visibleKlines.forEach((k, i) => {
      byDate.set(k.date.slice(0, 10), i);
      byDate.set(k.date, i);
      if (k.date.length >= 16) byDate.set(k.date.slice(0, 16), i);
    });
    const findIndex = (raw: string): number | undefined => {
      let day = raw;
      if (day.length === 16) day = `${day}:00`;
      const exact = byDate.get(day) ?? byDate.get(day.slice(0, 16)) ?? byDate.get(day.slice(0, 10));
      if (exact !== undefined) return exact;
      // 分钟图：对齐到最近一根（买卖在 30 分节点时 15 分图也能落点）
      if (!minuteMode || day.length < 16) return undefined;
      const target = Date.parse(day.replace(" ", "T"));
      if (!Number.isFinite(target)) return undefined;
      let bestI = -1;
      let bestDiff = Infinity;
      visibleKlines.forEach((k, i) => {
        const ts = Date.parse(k.date.replace(" ", "T"));
        if (!Number.isFinite(ts)) return;
        const d = Math.abs(ts - target);
        if (d < bestDiff) {
          bestDiff = d;
          bestI = i;
        }
      });
      return bestI >= 0 && bestDiff <= 30 * 60 * 1000 ? bestI : undefined;
    };
    markers.forEach((m) => {
      const i = findIndex(m.date);
      if (i === undefined) return;
      const k = visibleKlines[i];
      const x = xAt(i);
      const isBuy = m.side === "buy";
      const col = isBuy ? "#ef5350" : "#26c6da";
      const y = yMain(m.price ?? (isBuy ? k.low : k.high));
      const size = 10;
      // 大三角 + 深色描边
      ctx.beginPath();
      if (isBuy) {
        ctx.moveTo(x, y + size + 5);
        ctx.lineTo(x - size, y + 1);
        ctx.lineTo(x + size, y + 1);
      } else {
        ctx.moveTo(x, y - size - 5);
        ctx.lineTo(x - size, y - 1);
        ctx.lineTo(x + size, y - 1);
      }
      ctx.closePath();
      ctx.fillStyle = col;
      ctx.fill();
      ctx.strokeStyle = "#0d0d0d";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      // 文字做成色底白字小牌子
      const label = m.label || (isBuy ? "买" : "卖");
      ctx.font = "bold 12px sans-serif";
      const bw = ctx.measureText(label).width + 12;
      const bh = 17;
      const by = isBuy ? y + size + 9 : y - size - 9 - bh;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.roundRect(x - bw / 2, by, bw, bh, 4);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, x, by + bh / 2 + 0.5);
      ctx.textBaseline = "alphabetic";
      // 三角+牌子的整体命中框，点哪边都算点到这个标记
      const triTop = isBuy ? y + 1 : y - size - 5;
      const triBot = isBuy ? y + size + 5 : y - 1;
      const half = Math.max(size, bw / 2) + 4;
      hitOut?.push({
        x1: x - half,
        x2: x + half,
        y1: Math.min(triTop, by),
        y2: Math.max(triBot, by + bh),
        m,
      });
    });
  }

  ctx.textAlign = "left";
  ctx.font = "bold 11px sans-serif";
  let lx = padLeft + 4;
  const ly = padTop - 18;
  maPeriods.forEach((p, i) => {
    ctx.fillStyle = maColors[i]; ctx.fillRect(lx, ly, 12, 8);
    ctx.fillStyle = "#ddd"; ctx.fillText("MA" + p, lx + 16, ly + 8);
    lx += 60;
  });
  [{ c: "#ffeb3b", t: "DIF" }, { c: "#4fc3f7", t: "DEA" }, { c: "#aaa", t: "MACD(柱)" }].forEach((item, i) => {
    const x = padLeft + lx + i * 64;
    ctx.fillStyle = item.c; ctx.fillRect(x, ly, 12, 8);
    ctx.fillStyle = "#ddd"; ctx.fillText(item.t, x + 16, ly + 8);
  });
  ctx.fillStyle = "#666";
  ctx.font = "10px sans-serif";
  ctx.textAlign = "right";
  ctx.fillText("滚轮缩放 · 拖动平移", W - padRight - 4, H - 6);

  // 遮蔽边界：maskAt 右缘一条虚线标「已遮蔽」（之后的压根没画，不存在泄漏）
  if (maskAt !== undefined && maskAt < startIdx + count) {
    const rel = Math.max(0, maskAt - startIdx);
    const xEdge = rel < count ? xAt(rel) + slot / 2 : padLeft;
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "#ffa726";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(xEdge, padTop);
    ctx.lineTo(xEdge, H - 18);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#ffa726";
    ctx.font = "bold 11px sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("已遮蔽", Math.min(xEdge + 5, W - padRight - 40), padTop + 12);
  }
}

interface LinePoint {
  i: number;
  v: number;
}

function seriesPoints<T extends { date: string }>(
  series: T[],
  dateIndex: Map<string, number>,
  valueOf: (item: T) => number,
): LinePoint[] {
  const points: LinePoint[] = [];
  for (const item of series) {
    const i = dateIndex.get(item.date);
    if (i === undefined || Number.isNaN(valueOf(item))) continue;
    points.push({ i, v: valueOf(item) });
  }
  return points;
}

function drawLine(
  ctx: CanvasRenderingContext2D,
  points: LinePoint[],
  xFn: (i: number) => number,
  yFn: (v: number) => number,
  color: string,
  lineWidth: number,
) {
  if (points.length === 0) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  points.forEach((p, n) => {
    const x = xFn(p.i);
    const y = yFn(p.v);
    if (n === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
}

function sma(values: number[], period: number): number[] {
  return values.map((_, i) => {
    if (i < period - 1) return NaN;
    let sum = 0;
    for (let j = 0; j < period; j++) sum += values[i - j];
    return sum / period;
  });
}
