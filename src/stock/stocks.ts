import type { StockHolding, StockInfo } from "./types";

const CUSTOM_STOCKS_KEY = "stock-custom-list-v1";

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
  localStorage.setItem(
    CUSTOM_STOCKS_KEY,
    JSON.stringify(stocks.map((s) => ({ code: s.code, name: s.name }))),
  );
}

const HOLDINGS_KEY = "stock-holdings-v1";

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
  localStorage.setItem(
    HOLDINGS_KEY,
    JSON.stringify(holdings.map((h) => ({ code: h.code, cost: h.cost, shares: h.shares }))),
  );
}
