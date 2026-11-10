import type { StockHolding, StockInfo } from "./types";

const CUSTOM_STOCKS_KEY = "stock-custom-list-v1";
const HOLDINGS_KEY = "stock-holdings-v1";

/** Keys we may drop first when localStorage is full (non-critical). */
const DISPOSABLE_KEYS = [
  "stock-experience-cache-v1",
  "stock-experience-v1",
  "code-chat-memory-cache",
];

function trySetItem(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
    return;
  } catch (err) {
    const name = err instanceof DOMException ? err.name : "";
    const quota =
      name === "QuotaExceededError" ||
      name === "NS_ERROR_DOM_QUOTA_REACHED" ||
      (err instanceof DOMException && err.code === 22);
    if (!quota) throw err;
    for (const disposable of DISPOSABLE_KEYS) {
      try {
        localStorage.removeItem(disposable);
      } catch {
        /* ignore */
      }
    }
    try {
      localStorage.setItem(key, value);
      return;
    } catch {
      throw new Error("浏览器本地存储已满，清掉站点数据后再试，或先删几只自选股");
    }
  }
}

/** 用户自己加进股票栏的股票。 */
export function loadCustomStocks(): StockInfo[] {
  try {
    const raw = localStorage.getItem(CUSTOM_STOCKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: StockInfo[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const code = String((item as StockInfo).code ?? "").trim();
      const name = String((item as StockInfo).name ?? "").trim();
      if (!code) continue;
      if (out.some((s) => s.code === code)) continue;
      out.push({ code, name: name || code });
    }
    return out;
  } catch {
    return [];
  }
}

export function saveCustomStocks(stocks: readonly StockInfo[]): void {
  trySetItem(
    CUSTOM_STOCKS_KEY,
    JSON.stringify(stocks.map((s) => ({ code: s.code, name: s.name }))),
  );
}

/** 每只股票的成本价和股数。没填的不在里面。 */
export function loadHoldings(): StockHolding[] {
  try {
    const raw = localStorage.getItem(HOLDINGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: StockHolding[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const code = String((item as StockHolding).code ?? "").trim();
      const cost = Number((item as StockHolding).cost);
      const shares = Number((item as StockHolding).shares);
      if (!/^\d{6}$/.test(code) || !Number.isFinite(cost) || cost <= 0) continue;
      if (!Number.isInteger(shares) || shares <= 0 || out.some((h) => h.code === code)) continue;
      out.push({ code, cost, shares });
    }
    return out;
  } catch {
    return [];
  }
}

export function saveHoldings(holdings: readonly StockHolding[]): void {
  trySetItem(
    HOLDINGS_KEY,
    JSON.stringify(holdings.map((h) => ({ code: h.code, cost: h.cost, shares: h.shares }))),
  );
}
