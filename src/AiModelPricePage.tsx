import { useMemo, useState } from "react";
import {
  AI_MODEL_PRICE_POINTS,
  AI_PRICE_SNAPSHOT_DATE,
  AI_VENDOR_COLORS,
  blendedPrice,
  type AiModelPricePoint,
} from "./aiModelPriceData";

const W = 980;
const H = 560;
const MARGIN = { top: 24, right: 40, bottom: 64, left: 76 };
const PLOT_W = W - MARGIN.left - MARGIN.right;
const PLOT_H = H - MARGIN.top - MARGIN.bottom;

const X_MIN = 0.05;
const X_MAX = 100;
const Y_MIN = 35;
const Y_MAX = 78;

const X_TICKS = [0.1, 0.3, 1, 3, 10, 30, 100];
const Y_TICKS = [40, 50, 60, 70];

const LOG_X_MIN = Math.log10(X_MIN);
const LOG_X_MAX = Math.log10(X_MAX);

function xScale(price: number): number {
  const p = Math.min(Math.max(price, X_MIN), X_MAX);
  return MARGIN.left + ((Math.log10(p) - LOG_X_MIN) / (LOG_X_MAX - LOG_X_MIN)) * PLOT_W;
}

function yScale(intel: number): number {
  return MARGIN.top + (1 - (intel - Y_MIN) / (Y_MAX - Y_MIN)) * PLOT_H;
}

function fmtPrice(v: number): string {
  return v >= 10 ? `$${v.toFixed(0)}` : `$${v.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}`;
}

type Plotted = AiModelPricePoint & { blended: number; x: number; y: number };

function plotPoints(): Plotted[] {
  return AI_MODEL_PRICE_POINTS.map((m) => {
    const blended = blendedPrice(m);
    return { ...m, blended, x: xScale(blended), y: yScale(m.intelligence) };
  });
}

type LabelPos = { x: number; y: number; anchor: "start" | "end" };

/** 简单标签避让：候选 点右上→右下→左上→左下→继续上下错开，取第一个不与已放标签重叠的 */
function layoutLabels(points: Plotted[]): Map<string, LabelPos> {
  const LABEL_H = 13;
  const rects: { x1: number; x2: number; y1: number; y2: number }[] = [];
  const out = new Map<string, LabelPos>();
  const ordered = [...points].sort((a, b) => a.x - b.x);
  for (const p of ordered) {
    const w = p.name.length * 6.4;
    const rightOverflows = p.x + 8 + w > MARGIN.left + PLOT_W;
    // x1 = 文字盒左缘；anchor=end 时从点左侧向左排
    const candidates: LabelPos[] = [];
    const add = (anchor: "start" | "end", x1: number, y: number) =>
      candidates.push({ anchor, x: anchor === "start" ? x1 : x1 + w, y });
    for (const anchor of (rightOverflows ? ["end", "start"] : ["start", "end"]) as const) {
      const lx = anchor === "start" ? p.x + 8 : p.x - 8 - w;
      add(anchor, lx, p.y - 4);
      add(anchor, lx, p.y + LABEL_H + 2);
      for (let i = 1; i <= 4; i++) {
        add(anchor, lx, p.y - 4 - i * LABEL_H);
        add(anchor, lx, p.y + LABEL_H + 2 + i * LABEL_H);
      }
    }
    let best = candidates[0];
    for (const c of candidates) {
      const x1 = c.anchor === "start" ? c.x : c.x - w;
      const x2 = x1 + w;
      const y1 = c.y - LABEL_H;
      if (!rects.some((r) => x1 < r.x2 && x2 > r.x1 && y1 < r.y2 && c.y > r.y1)) {
        best = c;
        break;
      }
    }
    const bx1 = best.anchor === "start" ? best.x : best.x - w;
    out.set(p.name, best);
    rects.push({ x1: bx1, x2: bx1 + w, y1: best.y - LABEL_H, y2: best.y });
  }
  return out;
}

export default function AiModelPricePage() {
  const points = useMemo(plotPoints, []);
  const labelY = useMemo(() => layoutLabels(points), [points]);
  const [hoverName, setHoverName] = useState<string | null>(null);
  const [vendorOnly, setVendorOnly] = useState<string | null>(null);

  const vendors = useMemo(
    () => [...new Set(AI_MODEL_PRICE_POINTS.map((m) => m.vendor))],
    [],
  );
  const isDim = (m: Plotted) => vendorOnly !== null && m.vendor !== vendorOnly;
  const tableRows = useMemo(
    () => [...points].sort((a, b) => b.intelligence - a.intelligence),
    [points],
  );

  return (
    <div className="ai-price-page">
      <div className="ai-price-head">
        <h2>AI 能力价格</h2>
        <span className="ai-price-note">
          {AI_PRICE_SNAPSHOT_DATE} · 纵轴 Artificial Analysis Intelligence Index ·
          横轴 API 混合价（3:1 输入/输出，USD/1M tokens，对数轴）· 数据见 src/aiModelPriceData.ts
        </span>
      </div>

      <div className="ai-price-legend">
        {vendors.map((v) => (
          <button
            key={v}
            type="button"
            className={
              vendorOnly === v
                ? "ai-price-chip ai-price-chip--active"
                : "ai-price-chip"
            }
            onClick={() => setVendorOnly((cur) => (cur === v ? null : v))}
            title={vendorOnly === v ? "取消筛选" : `只看 ${v}`}
          >
            <i style={{ background: AI_VENDOR_COLORS[v] ?? "#86909c" }} />
            {v}
          </button>
        ))}
      </div>

      <svg
        className="ai-price-chart"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="AI 模型能力-价格散点图"
      >
        {/* 网格 + 轴 */}
        {X_TICKS.map((t) => (
          <g key={`x${t}`}>
            <line
              x1={xScale(t)} y1={MARGIN.top}
              x2={xScale(t)} y2={MARGIN.top + PLOT_H}
              className="ai-price-grid"
            />
            <text x={xScale(t)} y={MARGIN.top + PLOT_H + 20} textAnchor="middle" className="ai-price-tick">
              {fmtPrice(t)}
            </text>
          </g>
        ))}
        {Y_TICKS.map((t) => (
          <g key={`y${t}`}>
            <line
              x1={MARGIN.left} y1={yScale(t)}
              x2={MARGIN.left + PLOT_W} y2={yScale(t)}
              className="ai-price-grid"
            />
            <text x={MARGIN.left - 10} y={yScale(t) + 4} textAnchor="end" className="ai-price-tick">
              {t}
            </text>
          </g>
        ))}
        <rect
          x={MARGIN.left} y={MARGIN.top}
          width={PLOT_W} height={PLOT_H}
          className="ai-price-frame"
        />
        <text x={MARGIN.left + PLOT_W / 2} y={H - 12} textAnchor="middle" className="ai-price-axis">
          价格（USD / 1M tokens · 3:1 混合价，对数轴）→ 越右越贵
        </text>
        <text
          x={16} y={MARGIN.top + PLOT_H / 2}
          textAnchor="middle"
          transform={`rotate(-90 16 ${MARGIN.top + PLOT_H / 2})`}
          className="ai-price-axis"
        >
          Artificial Analysis Intelligence Index → 越上越强
        </text>

        {/* 散点 */}
        {points.map((p) => (
          <circle
            key={p.name}
            cx={p.x}
            cy={p.y}
            r={hoverName === p.name ? 8 : 6}
            className={isDim(p) ? "ai-price-dot ai-price-dot--dim" : "ai-price-dot"}
            style={{ fill: AI_VENDOR_COLORS[p.vendor] ?? "#86909c" }}
            onMouseEnter={() => setHoverName(p.name)}
            onMouseLeave={() => setHoverName((cur) => (cur === p.name ? null : cur))}
          >
            <title>
              {`${p.name}（${p.vendor}）\nAA 指数 ${p.intelligence}\n` +
              `输入 ${fmtPrice(p.inputPer1M)} / 输出 ${fmtPrice(p.outputPer1M)} · 混合 ${fmtPrice(p.blended)} /1M`}
            </title>
          </circle>
        ))}

        {/* 标签（画在点上层 + 白描边光晕，避让已算好的位置） */}
        {points.map((p) => {
          const lp = labelY.get(p.name);
          return (
            <text
              key={`l${p.name}`}
              x={lp?.x ?? p.x + 8}
              y={lp?.y ?? p.y - 4}
              textAnchor={lp?.anchor ?? "start"}
              className={
                isDim(p)
                  ? "ai-price-label ai-price-label--dim"
                  : hoverName === p.name
                    ? "ai-price-label ai-price-label--hover"
                    : "ai-price-label"
              }
            >
              {p.name}
            </text>
          );
        })}
      </svg>

      <table className="ai-price-table">
        <thead>
          <tr>
            <th>模型</th>
            <th>厂商</th>
            <th className="num">AA 指数</th>
            <th className="num">输入 $/1M</th>
            <th className="num">输出 $/1M</th>
            <th className="num">混合价 $/1M</th>
          </tr>
        </thead>
        <tbody>
          {tableRows.map((m) => (
            <tr
              key={m.name}
              className={hoverName === m.name ? "ai-price-row--hover" : undefined}
              onMouseEnter={() => setHoverName(m.name)}
              onMouseLeave={() => setHoverName((cur) => (cur === m.name ? null : cur))}
            >
              <td>{m.name}</td>
              <td>
                <i className="ai-price-vdot" style={{ background: AI_VENDOR_COLORS[m.vendor] ?? "#86909c" }} />
                {m.vendor}
              </td>
              <td className="num">{m.intelligence}</td>
              <td className="num">{m.inputPer1M}</td>
              <td className="num">{m.outputPer1M}</td>
              <td className="num">{m.blended.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
