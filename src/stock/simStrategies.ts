import type { KLine } from "./types";
import { calcKdj } from "./calc";

/** 模拟页一次最多跑的股票数 */
export const SIM_MAX_STOCKS = 100;
export const SIM_DEFAULT_PRINCIPAL = 100_000;
const LOT = 100;

/** 模拟页统一指标口径：MACD(4,10,17)、KDJ(9,5,6)，策略和图都用这套 */
export const SIM_MACD_FAST = 4;
export const SIM_MACD_SLOW = 10;
export const SIM_MACD_SIGNAL = 17;
export const SIM_KDJ_N = 9;
export const SIM_KDJ_M1 = 5;
export const SIM_KDJ_M2 = 6;

export interface SimTrade {
  side: "buy" | "sell";
  day: string;
  price: number;
  shares: number;
  reason: string;
}

export interface SimResult {
  code: string;
  name: string;
  trades: SimTrade[];
  cash: number;
  shares: number;
  entry: number;
  lastClose: number;
  lastBar: string;
  realized: number;
  equity: number;
  cumPnl: number;
  /** 完整一买一卖次数 / 其中盈利次数 */
  trips: number;
  winTrips: number;
  /** 每根 15m 收盘后的权益（现金+持仓按收盘浮动计价），聚合画组合曲线用 */
  curve: Array<{ t: string; eq: number }>;
  /** 每股本金，聚合曲线给数据缺口补平用 */
  cash0: number;
  openReason?: string;
  error?: string;
}

export interface SimContext {
  code: string;
  name: string;
  /** 执行周期：15 分钟线（全部方法都按它撮合） */
  bars15: KLine[];
  /** 需要 60 分钟过滤的方法才有 */
  bars60?: KLine[];
  cash0: number;
}

export interface SimStrategy {
  id: string;
  name: string;
  buyRule: string;
  sellRule: string;
  /** 该方法要不要额外拉 60 分钟线 */
  needs60m?: boolean;
  run(ctx: SimContext): SimResult;
}

// ---------- 指标 ----------

function closesOf(bars: KLine[]): number[] {
  return bars.map((b) => b.close);
}

function smaSeries(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(Number.NaN);
  let s = 0;
  for (let i = 0; i < values.length; i++) {
    s += values[i];
    if (i >= period) s -= values[i - period];
    if (i >= period - 1) out[i] = s / period;
  }
  return out;
}

/** 与 calc.ts 的 ema / Python indicators 一致：首值做种子 */
function emaSeries(values: number[], period: number): number[] {
  const out = new Array<number>(values.length);
  if (values.length === 0) return out;
  const k = 2 / (period + 1);
  out[0] = values[0];
  for (let i = 1; i < values.length; i++) {
    out[i] = values[i] * k + out[i - 1] * (1 - k);
  }
  return out;
}

function difOf(values: number[], fast = 12, slow = 26): number[] {
  const e12 = emaSeries(values, fast);
  const e26 = emaSeries(values, slow);
  return values.map((_, i) => e12[i] - e26[i]);
}

function deaOf(dif: number[], period = 9): number[] {
  return emaSeries(dif, period);
}

/** i 处短线上穿长线（前一根 a<=b，本根 a>b） */
function crossUp(a: number[], b: number[]): boolean[] {
  const out = new Array<boolean>(a.length).fill(false);
  for (let i = 1; i < a.length; i++) {
    if (
      Number.isFinite(a[i]) && Number.isFinite(b[i]) &&
      Number.isFinite(a[i - 1]) && Number.isFinite(b[i - 1]) &&
      a[i - 1] <= b[i - 1] && a[i] > b[i]
    ) out[i] = true;
  }
  return out;
}

function crossDown(a: number[], b: number[]): boolean[] {
  const out = new Array<boolean>(a.length).fill(false);
  for (let i = 1; i < a.length; i++) {
    if (
      Number.isFinite(a[i]) && Number.isFinite(b[i]) &&
      Number.isFinite(a[i - 1]) && Number.isFinite(b[i - 1]) &&
      a[i - 1] >= b[i - 1] && a[i] < b[i]
    ) out[i] = true;
  }
  return out;
}

/** 最后一个 date <= t 的下标（day 是 'YYYY-MM-DD HH:MM:SS'，字典序可比较） */
function lastIndexLE(bars: KLine[], t: string): number {
  let lo = 0;
  let hi = bars.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].date <= t) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

// ---------- 撮合 ----------

interface Position {
  entry: number;
  peak: number;
  reason: string;
  /** 买入发生在第几根 15m bar（策略用它区分持仓批次，重置分批卖出状态） */
  since: number;
}

type BuyCheck = (i: number) => string | null;
/** 返回 string = 清仓；{frac} = 卖出当前持仓的 frac 比例（分批卖出用） */
type SellSignal = string | { reason: string; frac: number };
type SellCheck = (i: number, pos: Position) => SellSignal | null;

function simulateOne(ctx: SimContext, onBuy: BuyCheck, onSell: SellCheck): SimResult {
  const bars = ctx.bars15;
  let cash = ctx.cash0;
  let shares = 0;
  let entry = 0;
  let peak = 0;
  let since = -1;
  let openReason = "";
  let realized = 0;
  let trips = 0;
  let winTrips = 0;
  let tripPnl = 0;
  const trades: SimTrade[] = [];
  const curve: Array<{ t: string; eq: number }> = [];

  for (let i = 0; i < bars.length; i++) {
    const price = bars[i].close;
    if (!(price > 0)) continue;
    if (shares === 0) {
      const reason = onBuy(i);
      if (reason) {
        const lots = Math.floor(cash / (price * LOT)) * LOT;
        if (lots >= LOT) {
          cash -= lots * price;
          shares = lots;
          entry = price;
          peak = price;
          since = i;
          tripPnl = 0;
          openReason = reason;
          trades.push({ side: "buy", day: bars[i].date, price, shares: lots, reason });
        }
      }
    } else {
      peak = Math.max(peak, price);
      const sig = onSell(i, { entry, peak, reason: openReason, since });
      if (sig) {
        const reason = typeof sig === "string" ? sig : sig.reason;
        const frac = typeof sig === "string" ? 1 : Math.min(1, Math.max(0, sig.frac));
        const qty = frac >= 1 ? shares : Math.max(1, Math.floor(shares * frac));
        cash += qty * price;
        const pnl = qty * (price - entry);
        realized += pnl;
        tripPnl += pnl;
        trades.push({ side: "sell", day: bars[i].date, price, shares: qty, reason });
        shares -= qty;
        if (shares <= 0) {
          shares = 0;
          entry = 0;
          peak = 0;
          since = -1;
          openReason = "";
          trips += 1;
          if (tripPnl > 0) winTrips += 1;
          tripPnl = 0;
        }
      }
    }
    curve.push({ t: bars[i].date, eq: cash + shares * price });
  }

  const last = bars.at(-1);
  const lastClose = last?.close ?? 0;
  const equity = cash + shares * (lastClose > 0 ? lastClose : entry);
  return {
    code: ctx.code,
    name: ctx.name,
    trades,
    cash,
    shares,
    entry,
    lastClose,
    lastBar: last?.date ?? "",
    realized,
    equity,
    cumPnl: equity - ctx.cash0,
    trips,
    winTrips,
    curve,
    cash0: ctx.cash0,
    openReason: shares > 0 ? openReason : undefined,
  };
}

/** 15m 收盘跌破 MA26（前一根收在 MA26 上方、本根收到下方） */
function breakMa26(closes: number[], ma26: number[]) {
  return (i: number): boolean =>
    i >= 1 &&
    Number.isFinite(ma26[i]) && Number.isFinite(ma26[i - 1]) &&
    closes[i - 1] >= ma26[i - 1] && closes[i] < ma26[i];
}

/** 60m 过滤：DIF>0 且 MA4 金叉 MA7 距今 ≤12 根 60m 线（约 3 个交易日）。dif 由调用方按统一口径算好传入 */
function make60mGate(bars60: KLine[] | undefined, dif: number[] | undefined) {
  if (!bars60 || bars60.length === 0 || !dif) return null;
  const c60 = closesOf(bars60);
  const ma4 = smaSeries(c60, 4);
  const ma7 = smaSeries(c60, 7);
  const gold = crossUp(ma4, ma7);
  return (t: string): { ok: boolean; crossDay: string } => {
    const j = lastIndexLE(bars60, t);
    if (j < 0 || !(dif[j] > 0)) return { ok: false, crossDay: "" };
    for (let k = j; k >= Math.max(0, j - 11); k--) {
      if (gold[k]) return { ok: true, crossDay: bars60[k].date };
    }
    return { ok: false, crossDay: "" };
  };
}

// ---------- 买卖方法 ----------

export const SIM_STRATEGIES: SimStrategy[] = [
  {
    id: "dual-tf-ma4x7",
    name: "双周期共振：60m+15m MA4×MA7（DIF>0）",
    buyRule: "60分钟 DIF>0 且 MA4 金叉 MA7 在 3 个交易日内；15分钟 DIF>0 且 MA4 金叉 MA7 —— 两者同时满足",
    sellRule: "15m J>95 卖 1/3 → J 跌破 70 再卖 1/3 → 收盘跌破 MA26 清仓（每档一次）",
    needs60m: true,
    run(ctx) {
      const c = closesOf(ctx.bars15);
      const ma4 = smaSeries(c, 4);
      const ma7 = smaSeries(c, 7);
      const ma26 = smaSeries(c, 26);
      const dif = difOf(c, SIM_MACD_FAST, SIM_MACD_SLOW);
      const gold = crossUp(ma4, ma7);
      const gate60 = make60mGate(
        ctx.bars60,
        ctx.bars60 ? difOf(closesOf(ctx.bars60), SIM_MACD_FAST, SIM_MACD_SLOW) : undefined,
      );
      const broke26 = breakMa26(c, ma26);
      // 15m KDJ(9,5,6) 的 J 值（calcKdj 从第 9 根开始出值，对齐回 bars 下标）
      const jArr = new Array<number>(c.length).fill(Number.NaN);
      calcKdj(ctx.bars15, SIM_KDJ_N, SIM_KDJ_M1, SIM_KDJ_M2).forEach((k, idx) => {
        jArr[idx + SIM_KDJ_N - 1] = k.j;
      });
      // 每个持仓批次里 J>95 / J 破 70 各只触发一次，靠 pos.since 识别新买入
      let stageKey = -1;
      let soldJ95 = false;
      let soldJ70 = false;
      return simulateOne(
        ctx,
        (i) => {
          if (!gate60 || !gold[i] || !(dif[i] > 0)) return null;
          const g = gate60(ctx.bars15[i].date);
          if (!g.ok) return null;
          return `15m MA4金叉MA7 且 DIF>0；60m ${g.crossDay.slice(5, 16)} 金叉(3日内) DIF>0`;
        },
        (i, pos) => {
          if (pos.since !== stageKey) {
            stageKey = pos.since;
            soldJ95 = false;
            soldJ70 = false;
          }
          const j = jArr[i];
          const jp = jArr[i - 1];
          if (!soldJ95 && Number.isFinite(j) && j > 95) {
            soldJ95 = true;
            return { frac: 1 / 3, reason: `15m J=${j.toFixed(1)}>95 止盈卖 1/3` };
          }
          if (!soldJ70 && Number.isFinite(j) && Number.isFinite(jp) && jp >= 70 && j < 70) {
            soldJ70 = true;
            return { frac: 1 / 3, reason: `15m J 跌破 70(${j.toFixed(1)}) 卖 1/3` };
          }
          if (broke26(i)) return "15m 收盘跌破 MA26 清仓";
          return null;
        },
      );
    },
  },
  {
    id: "ma4x7-15m",
    name: "15m MA4×MA7 金叉 + DIF>0（单周期对照）",
    buyRule: "15分钟 DIF>0 且 MA4 金叉 MA7",
    sellRule: "15分钟收盘跌破 MA26",
    run(ctx) {
      const c = closesOf(ctx.bars15);
      const ma4 = smaSeries(c, 4);
      const ma7 = smaSeries(c, 7);
      const ma26 = smaSeries(c, 26);
      const dif = difOf(c, SIM_MACD_FAST, SIM_MACD_SLOW);
      const gold = crossUp(ma4, ma7);
      const broke26 = breakMa26(c, ma26);
      return simulateOne(
        ctx,
        (i) => (gold[i] && dif[i] > 0 ? "15m MA4金叉MA7 且 DIF>0" : null),
        (i) => (broke26(i) ? "15m 收盘跌破 MA26" : null),
      );
    },
  },
  {
    id: "ma8x15-s12",
    name: "15m MA8×15 金叉上行 + 止损回撤（S12 风格）",
    buyRule: "15分钟 MA8 金叉 MA15 且 MA15 上行",
    sellRule: "MACD 死叉 / 跌破成本 -2% / 收盘自峰值回撤 4%",
    run(ctx) {
      const c = closesOf(ctx.bars15);
      const ma8 = smaSeries(c, 8);
      const ma15 = smaSeries(c, 15);
      const dif = difOf(c, SIM_MACD_FAST, SIM_MACD_SLOW);
      const dea = deaOf(dif, SIM_MACD_SIGNAL);
      const gold = crossUp(ma8, ma15);
      const macdDeath = crossDown(dif, dea);
      const ma15Up = (i: number) =>
        i >= 8 && Number.isFinite(ma15[i]) && Number.isFinite(ma15[i - 8]) && ma15[i] > ma15[i - 8];
      return simulateOne(
        ctx,
        (i) => (gold[i] && ma15Up(i) ? "MA8金叉MA15 且 MA15上行" : null),
        (i, pos) => {
          if (macdDeath[i]) return "MACD 死叉";
          if (c[i] <= pos.entry * 0.98) return "跌破成本 -2%";
          if (c[i] <= pos.peak * 0.96) return "峰值回撤 4%";
          return null;
        },
      );
    },
  },
  {
    id: "ma8x15-gold-death",
    name: "15m MA8×15 金叉买 / 死叉卖（基线）",
    buyRule: "15分钟 MA8 金叉 MA15",
    sellRule: "15分钟 MA8 死叉 MA15",
    run(ctx) {
      const c = closesOf(ctx.bars15);
      const ma8 = smaSeries(c, 8);
      const ma15 = smaSeries(c, 15);
      const gold = crossUp(ma8, ma15);
      const death = crossDown(ma8, ma15);
      return simulateOne(
        ctx,
        (i) => (gold[i] ? "MA8金叉MA15" : null),
        (i) => (death[i] ? "MA8死叉MA15" : null),
      );
    },
  },
];

export function simStrategyById(id: string): SimStrategy {
  return SIM_STRATEGIES.find((s) => s.id === id) ?? SIM_STRATEGIES[0];
}
