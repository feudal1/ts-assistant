import type { KLine, StockDailyResult } from "./types";

/** 腾讯行情一次最多返回这么多根日线，约三年，周图月图够用。 */
export const DAILY_LIMIT = 800;

/** 沪市 sh（6/9），北交所 bj（4/8），其余 sz。 */
export function tencentSymbol(code: string): string {
  if (code.startsWith("6") || code.startsWith("9")) return `sh${code}`;
  if (code.startsWith("4") || code.startsWith("8")) return `bj${code}`;
  return `sz${code}`;
}

/** qfqday/day 每根：[日期, 开, 收, 高, 低, 成交量(手)] */
export function parseTencentBar(row: unknown): KLine | null {
  if (!Array.isArray(row) || row.length < 6) return null;
  const [date, open, close, high, low, volume] = row;
  const bar: KLine = {
    date: String(date),
    open: Number(open),
    close: Number(close),
    high: Number(high),
    low: Number(low),
    volume: Number(volume),
  };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(bar.date)) return null;
  if (![bar.open, bar.close, bar.high, bar.low, bar.volume].every(Number.isFinite)) return null;
  return bar;
}

type TencentPayload = {
  code?: number;
  msg?: string;
  data?: Record<string, { qfqday?: unknown[]; day?: unknown[]; qt?: Record<string, unknown> }> | [];
};

export function tencentDailyUrl(symbol: string): string {
  return `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${symbol},day,,,${DAILY_LIMIT},qfq`;
}

/** 浏览器开发态走 Vite 代理；Electron 里由主进程直接请求。 */
export async function fetchStockDailyInBrowser(code: string, name = ""): Promise<StockDailyResult> {
  const symbol = tencentSymbol(code);
  const resp = await fetch(`/api/stock-kline?param=${symbol},day,,,${DAILY_LIMIT},qfq`);
  if (!resp.ok) throw new Error(`行情接口返回 ${resp.status}`);
  return parseTencentDaily(await resp.json(), code, name.trim() || code);
}

/** 把腾讯返回解析成日线。没有 K 线时带 error。 */
export function parseTencentDaily(body: TencentPayload, code: string, fallbackName: string): StockDailyResult {
  const symbol = tencentSymbol(code);
  const node = body.data && !Array.isArray(body.data) ? body.data[symbol] : undefined;
  const rows = node?.qfqday?.length ? node.qfqday : node?.day ?? [];
  const klines = rows.map(parseTencentBar).filter((bar): bar is KLine => bar !== null);
  const quote = node?.qt?.[symbol];
  const quotedName = Array.isArray(quote) ? String(quote[1] ?? "").trim() : "";
  const name = quotedName || fallbackName || code;
  if (klines.length === 0) {
    return { code, name, klines: [], error: "没有查到这只股票的行情" };
  }
  return { code, name, klines };
}


/** 新浪分钟线：scale=15/30/60/120/240，datalen 最多约 1023。 */
export const MINUTE_LIMIT = 480;
/** 模拟回测要更长历史时用的上限（新浪上限约 1023 根）。 */
export const MINUTE_LIMIT_MAX = 1023;
export type MinuteScale = 15 | 30 | 60 | 120 | 240;

export function sinaMinuteSymbol(code: string): string {
  return (code.startsWith("6") || code.startsWith("9") || code.startsWith("68") ? "sh" : "sz") + code;
}

type SinaMinuteBar = {
  day?: string;
  open?: string | number;
  high?: string | number;
  low?: string | number;
  close?: string | number;
  volume?: string | number;
};

export function parseSinaMinuteBars(rows: unknown, code: string, name: string): StockDailyResult {
  if (!Array.isArray(rows)) {
    return { code, name, klines: [], error: "分钟线返回格式不对" };
  }
  const klines: KLine[] = [];
  for (const row of rows as SinaMinuteBar[]) {
    if (!row || typeof row !== "object") continue;
    let day = String(row.day ?? "").trim();
    if (day.length === 16) day = `${day}:00`;
    const open = Number(row.open);
    const high = Number(row.high);
    const low = Number(row.low);
    const close = Number(row.close);
    const volume = Number(row.volume ?? 0);
    if (!day || ![open, high, low, close].every(Number.isFinite)) continue;
    klines.push({ date: day, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 });
  }
  klines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (klines.length === 0) {
    return { code, name, klines: [], error: "没有查到分钟线" };
  }
  return { code, name, klines };
}

/** 浏览器开发态走 Vite 代理拉新浪分钟线（15/30/60/120/240）。 */
export async function fetchStockMinuteInBrowser(
  code: string,
  scale: MinuteScale = 15,
  name = "",
  datalen: number = MINUTE_LIMIT,
): Promise<StockDailyResult> {
  const symbol = sinaMinuteSymbol(code);
  const q = new URLSearchParams({
    symbol,
    scale: String(scale),
    ma: "no",
    datalen: String(Math.min(MINUTE_LIMIT_MAX, datalen)),
  });
  const resp = await fetch(`/api/stock-minute?${q.toString()}`);
  if (!resp.ok) throw new Error(`分钟线接口返回 ${resp.status}`);
  const body = await resp.json();
  return parseSinaMinuteBars(body, code, name.trim() || code);
}
