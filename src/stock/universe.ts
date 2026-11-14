import type { StockInfo } from "./types";

/**
 * 全 A 股票池：东方财富 clist 一次一页 100 只（接口上限），分页拉完缓存 24h。
 * 买卖模拟页「随机100只」从这里抽样。
 */
const CACHE_KEY = "stock-universe-v1";
const CACHE_TTL_MS = 24 * 3600 * 1000;
const PAGE_SIZE = 100;
const CONCURRENCY = 6;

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

type ClistBody = {
  data?: { total?: number; diff?: Array<{ f12?: string; f14?: string }> } | null;
};

async function fetchPage(pn: number): Promise<ClistBody> {
  const q = new URLSearchParams({
    pn: String(pn),
    pz: String(PAGE_SIZE),
    po: "1",
    np: "1",
    fltt: "2",
    invt: "2",
    fid: "f3",
    fs: "m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23",
    fields: "f12,f14",
  });
  const resp = await fetch(`/api/stock-clist?${q.toString()}`);
  if (!resp.ok) throw new Error(`股票池接口返回 ${resp.status}`);
  return (await resp.json()) as ClistBody;
}

/** 拉全 A 股票池（有 24h 本地缓存）。onProgress(已拉/总数) 可选。 */
export async function fetchAllStocksInBrowser(
  onProgress?: (done: number, total: number) => void,
): Promise<StockInfo[]> {
  const cached = readCache();
  if (cached) {
    onProgress?.(cached.length, cached.length);
    return cached;
  }
  const first = await fetchPage(1);
  const total = Math.max(0, first.data?.total ?? 0);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const out: StockInfo[] = [];
  const pushRows = (body: ClistBody) => {
    for (const r of body.data?.diff ?? []) {
      const code = String(r.f12 ?? "");
      const name = String(r.f14 ?? "").trim() || code;
      if (keepStock(code, name) && !out.some((s) => s.code === code)) {
        out.push({ code, name });
      }
    }
  };
  pushRows(first);
  onProgress?.(out.length, total);
  for (let pn = 2; pn <= pages; pn += CONCURRENCY) {
    const batch = await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, pages - pn + 1) }, (_, k) => fetchPage(pn + k)),
    );
    batch.forEach(pushRows);
    onProgress?.(out.length, total);
  }
  writeCache(out);
  return out;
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
