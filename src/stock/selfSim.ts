import type { SelfSimLedgerFile } from "./selfSimTypes";
import raw from "./self_sim_ledger.json";
import { getElectronApi } from "../electronApi";

export type { SelfSimBook, SelfSimLedgerFile, SelfSimTrade } from "./selfSimTypes";

export const bundledSelfSimLedger = raw as SelfSimLedgerFile;
/** 打包进页面的副本，仅作回退；页面启动时应调用 fetchSelfSimLedger。 */
export const selfSimLedger = bundledSelfSimLedger;

function isSelfSimLedger(value: unknown): value is SelfSimLedgerFile {
  return !!value && typeof value === "object" && "books" in value;
}

/** 打开页面时读磁盘/接口上最新的账本，失败则回退到打包副本。 */
export async function fetchSelfSimLedger(): Promise<SelfSimLedgerFile> {
  const api = getElectronApi();
  if (api && typeof api.fetchSelfSimLedger === "function") {
    try {
      const data = await api.fetchSelfSimLedger();
      if (isSelfSimLedger(data)) return data;
    } catch {
      // fall through to HTTP
    }
  }
  try {
    const resp = await fetch("/api/self-sim-ledger", { cache: "no-store" });
    if (resp.ok) {
      const data = await resp.json();
      if (isSelfSimLedger(data)) return data;
    }
  } catch {
    // fall through to bundled copy
  }
  return bundledSelfSimLedger;
}


export function selfSimBooks(ledger: SelfSimLedgerFile = selfSimLedger) {
  return Object.values(ledger.books).sort((a, b) => a.code.localeCompare(b.code));
}

/** 账本没写 reason 时按策略给通用判断标准兜底（30分钟线）。 */
const STRATEGY_RULES: Record<string, { buy: string; sell: string }> = {
  "S13-flex": {
    buy: "弱市内：金叉+15均线上行+crash分<veto，或低吸+crash分<safe",
    sell: "MACD死叉 / 跌破成本-2% / 峰值回撤4%",
  },
  S7: {
    buy: "MA8/15金叉",
    sell: "收盘跌破峰值-1.8×ATR14跟踪止损",
  },
  S2: {
    buy: "MA8/15金叉且60均线上行",
    sell: "K下破80 / MACD死叉",
  },
};

export function selfSimTradeRule(
  strategy: string,
  side: "buy" | "sell",
  reason?: string,
): string {
  if (reason) return reason;
  return STRATEGY_RULES[strategy]?.[side] ?? "";
}

export function selfSimAllTrades(ledger: SelfSimLedgerFile = selfSimLedger) {
  const rows: Array<{
    code: string;
    name: string;
    strategy: string;
    rule: string;
    side: "buy" | "sell";
    day: string;
    price: number;
    shares: number;
  }> = [];
  for (const book of selfSimBooks(ledger)) {
    for (const t of book.trades) {
      const strategy = t.strategy || book.strategy_id;
      rows.push({
        code: book.code,
        name: book.name,
        strategy,
        rule: selfSimTradeRule(strategy, t.side, t.reason),
        side: t.side,
        day: t.day,
        price: t.price,
        shares: t.shares,
      });
    }
  }
  rows.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  return rows;
}

/**
 * Chart markers for one code.
 * period=m15/m30 用完整 day 对齐分钟 K；日/周/月用 YYYY-MM-DD。
 */
export function selfSimMarkersForCode(
  code: string,
  ledger: SelfSimLedgerFile = selfSimLedger,
  period: "day" | "week" | "month" | "m15" | "m30" = "day",
) {
  const book = ledger.books[code];
  if (!book) return [] as Array<{ date: string; side: "buy" | "sell"; price: number; label: string }>;
  const minute = period === "m15" || period === "m30";
  return book.trades.map((t) => {
    let day = t.day;
    if (day.length === 16) day = `${day}:00`;
    return {
      date: minute ? day : day.slice(0, 10),
      side: t.side,
      price: t.price,
      label: `${t.side === "buy" ? "买" : "卖"} ${t.price.toFixed(2)}`,
    };
  });
}
