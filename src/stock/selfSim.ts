import type { SelfSimLedgerFile } from "./selfSimTypes";
import raw from "./self_sim_ledger.json";

export type { SelfSimBook, SelfSimLedgerFile, SelfSimTrade } from "./selfSimTypes";

export const selfSimLedger = raw as SelfSimLedgerFile;

export function selfSimBooks(ledger: SelfSimLedgerFile = selfSimLedger) {
  return Object.values(ledger.books).sort((a, b) => a.code.localeCompare(b.code));
}

export function selfSimAllTrades(ledger: SelfSimLedgerFile = selfSimLedger) {
  const rows: Array<{
    code: string;
    name: string;
    strategy: string;
    side: "buy" | "sell";
    day: string;
    price: number;
    shares: number;
  }> = [];
  for (const book of selfSimBooks(ledger)) {
    for (const t of book.trades) {
      rows.push({
        code: book.code,
        name: book.name,
        strategy: t.strategy || book.strategy_id,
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
