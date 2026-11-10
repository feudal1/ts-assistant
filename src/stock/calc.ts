import type { ChartPeriod, KLine, MacdData, KdjData } from "./types";

function ema(values: number[], period: number): number[] {
  const result: number[] = [];
  const k = 2 / (period + 1);
  values.forEach((v, i) => {
    if (i === 0) {
      result.push(v);
    } else {
      result.push(v * k + result[i - 1] * (1 - k));
    }
  });
  return result;
}

/**
 * 计算 MACD 指标
 * DIF = EMA(close, 12) - EMA(close, 26)
 * DEA = EMA(DIF, 9)
 * MACD = (DIF - DEA) * 2
 */
export function calcMacd(klines: KLine[], fast = 12, slow = 26, signal = 9): MacdData[] {
  const closes = klines.map((k) => k.close);
  if (closes.length < slow) return [];
  const emaFast = ema(closes, fast);
  const emaSlow = ema(closes, slow);
  const dif = emaFast.map((v, i) => v - emaSlow[i]);
  const dea = ema(dif, signal);
  return klines.slice(slow - 1).map((k, i) => ({
    date: k.date,
    dif: dif[slow - 1 + i],
    dea: dea[slow - 1 + i],
    macd: (dif[slow - 1 + i] - dea[slow - 1 + i]) * 2,
  }));
}

/**
 * 计算 KDJ 指标
 * RSV = (CLOSE - LLV(LOW, N)) / (HHV(HIGH, N) - LLV(LOW, N)) * 100
 * K = SMA(RSV, M1, 1)
 * D = SMA(K, M2, 1)
 * J = 3*K - 2*D
 */
export function calcKdj(klines: KLine[], n = 9, m1 = 3, m2 = 3): KdjData[] {
  if (klines.length < n) return [];
  const result: KdjData[] = [];
  let prevK = 50;
  let prevD = 50;
  for (let i = 0; i < klines.length; i++) {
    const window = klines.slice(Math.max(0, i - n + 1), i + 1);
    const low = Math.min(...window.map((k) => k.low));
    const high = Math.max(...window.map((k) => k.high));
    const close = klines[i].close;
    const rsv = high === low ? 50 : ((close - low) / (high - low)) * 100;
    const k = (prevK * (m1 - 1) + rsv) / m1;
    const d = (prevD * (m2 - 1) + k) / m2;
    const j = 3 * k - 2 * d;
    if (i >= n - 1) {
      result.push({
        date: klines[i].date,
        k,
        d,
        j,
      });
    }
    prevK = k;
    prevD = d;
  }
  return result;
}

/** 简单移动平均 */
export function sma(values: number[], period: number): number[] {
  return values.map((_, i) => {
    if (i < period - 1) return NaN;
    let sum = 0;
    for (let j = 0; j < period; j++) sum += values[i - j];
    return sum / period;
  });
}

/**
 * 基于代码 deterministic 伪随机生成 K 线数据
 * 保证每次刷新页面数据一致，便于开发和演示
 */
export function generateKLines(code: string, count = 250): KLine[] {
  let seed = 0;
  for (let i = 0; i < code.length; i++) seed = (seed * 31 + code.charCodeAt(i)) >>> 0;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  const gauss = () => {
    const u = Math.max(rand(), 1e-9);
    const v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const startDate = new Date(2024, 0, 2);
  const basePrice = 10 + rand() * 50;
  let price = basePrice;
  const lines: KLine[] = [];
  let volume = 1000000 + rand() * 9000000;
  for (let i = 0; i < count; i++) {
    const d = new Date(startDate);
    d.setDate(d.getDate() + i);
    if (d.getDay() === 0 || d.getDay() === 6) continue;
    const changePercent = gauss() * 0.02;
    const open = price;
    const close = price * (1 + changePercent);
    const high = Math.max(open, close) * (1 + rand() * 0.012);
    const low = Math.min(open, close) * (1 - rand() * 0.012);
    volume = Math.max(100000, volume * (0.8 + rand() * 0.5));
    lines.push({
      date: d.toISOString().slice(0, 10),
      open: +open.toFixed(2),
      high: +high.toFixed(2),
      low: +low.toFixed(2),
      close: +close.toFixed(2),
      volume: Math.round(volume),
    });
    price = close;
  }
  return lines;
}

function formatDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** 周线按周一归桶，月线按年月归桶 */
function periodKey(date: string, period: Exclude<ChartPeriod, "day" | "m15">): string {
  if (period === "month") return date.slice(0, 7);
  const d = new Date(`${date}T00:00:00`);
  const weekday = d.getDay();
  const back = weekday === 0 ? 6 : weekday - 1;
  d.setDate(d.getDate() - back);
  return formatDate(d);
}

/**
 * 把日线合成周线或月线。
 * 开盘取周期第一根，收盘取最后一根，高低取极值，成交量相加。
 */
export function aggregateKLines(klines: KLine[], period: ChartPeriod): KLine[] {
  if (period === "day" || period === "m15") return klines;
  const groups = new Map<string, KLine>();
  for (const k of klines) {
    const key = periodKey(k.date, period);
    const prev = groups.get(key);
    if (!prev) {
      groups.set(key, { ...k });
      continue;
    }
    prev.high = Math.max(prev.high, k.high);
    prev.low = Math.min(prev.low, k.low);
    prev.close = k.close;
    prev.volume += k.volume;
    prev.date = k.date;
  }
  return [...groups.values()];
}

/** 日图约一年，周图约六年，月图约十六年，保证长周期也有足够 K 线 */
export function dailyCountFor(period: ChartPeriod): number {
  if (period === "week") return 260 * 6;
  if (period === "month") return 260 * 16;
  if (period === "m15") return 0;
  return 260;
}
