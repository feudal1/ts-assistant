import type { StockInfo } from "./types";

/**
 * 全 A 股票池：新浪 Market_Center.getHQNodeData 分页拉（与 stock-sim-qqbot
 * 同一接口，Node 代理可用；东财 clist 会掐 Node 连接返回 500，不用）。
 * 一页 80 只约 70 页，拉完缓存 24h。买卖模拟页「随机」从这里抽样。
 */
const CACHE_KEY = "stock-universe-v1";
const CACHE_TTL_MS = 24 * 3600 * 1000;
const PAGE_SIZE = 80;
const BATCH = 5;
const BATCH_GAP_MS = 120;

interface CachedUniverse {
  at: number;
  list: StockInfo[];
}

function readCache(): StockInfo[] | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedUniverse;
    if (!Array.isArray(parsed.list) || parsed.list.length === 0) return null;
    if (Date.now() - parsed.at > CACHE_TTL_MS) return null;
    return parsed.list;
  } catch {
    return null;
  }
}

function writeCache(list: StockInfo[]): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), list } satisfies CachedUniverse));
  } catch {
    /* 存不下就算了，下次重拉 */
  }
}

function keepStock(code: string, name: string): boolean {
  if (!/^\d{6}$/.test(code)) return false;
  // 只留沪深主板/创业/科创：60/00/30/68；北交所 4/8 开头新浪分钟线没有
  if (!code.startsWith("60") && !code.startsWith("00") && !code.startsWith("30") && !code.startsWith("68")) {
    return false;
  }
  const up = name.toUpperCase();
  return !up.includes("ST") && !name.includes("退");
}

type SinaRow = { code?: string | number; name?: string; symbol?: string };

async function fetchCount(): Promise<number> {
  try {
    const resp = await fetch("/api/stock-sina/Market_Center.getHQNodeStockCount?node=hs_a");
    if (resp.ok) {
      const n = Number((await resp.text()).trim());
      if (Number.isFinite(n) && n > 0) return n;
    }
  } catch {
    /* 用下面的兜底 */
  }
  return 5600;
}

async function fetchPage(pn: number): Promise<StockInfo[]> {
  const q = new URLSearchParams({
    page: String(pn),
    num: String(PAGE_SIZE),
    sort: "symbol",
    asc: "1",
    node: "hs_a",
    symbol: "",
    _s_r_a: "init",
  });
  const resp = await fetch(`/api/stock-sina/Market_Center.getHQNodeData?${q.toString()}`);
  if (!resp.ok) throw new Error(`股票池接口返回 ${resp.status}`);
  const rows = (await resp.json()) as unknown;
  if (!Array.isArray(rows)) return [];
  const out: StockInfo[] = [];
  for (const r of rows as SinaRow[]) {
    const code = String(r?.code ?? "").padStart(6, "0");
    const name = String(r?.name ?? "").trim() || code;
    if (keepStock(code, name)) out.push({ code, name });
  }
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 拉全 A 股票池（有 24h 本地缓存）。onProgress(已拉/总数) 可选。 */
export async function fetchAllStocksInBrowser(
  onProgress?: (done: number, total: number) => void,
): Promise<StockInfo[]> {
  const cached = readCache();
  if (cached) {
    onProgress?.(cached.length, cached.length);
    return cached;
  }
  const total = await fetchCount();
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const out: StockInfo[] = [];
  const seen = new Set<string>();
  const pushRows = (rows: StockInfo[]) => {
    for (const s of rows) {
      if (!seen.has(s.code)) {
        seen.add(s.code);
        out.push(s);
      }
    }
  };
  for (let pn = 1; pn <= pages; pn += BATCH) {
    const batch = await Promise.all(
      Array.from({ length: Math.min(BATCH, pages - pn + 1) }, (_, k) =>
        fetchPage(pn + k).catch(() => [] as StockInfo[])),
    );
    batch.forEach(pushRows);
    onProgress?.(out.length, total);
    if (pn + BATCH <= pages) await sleep(BATCH_GAP_MS);
  }
  if (out.length === 0) throw new Error("股票池一只都没拉到");
  writeCache(out);
  return out;
}

/** 从本地缓存的全 A 池里查名字（没缓存或没这只返回 undefined） */
export function stockNameFromUniverse(code: string): string | undefined {
  return readCache()?.find((s) => s.code === code)?.name;
}

/** Fisher-Yates 抽 n 只 */
export function randomPick(list: StockInfo[], n: number): StockInfo[] {
  const idx = list.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx.slice(0, Math.min(n, list.length)).map((i) => list[i]);
}
