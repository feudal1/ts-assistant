import type { Analysis2RuleId, Analysis2Signal } from "./analysis2";

/** A 股一手 */
export const LOT_SIZE = 100;

/** 同日只有 1 条买入规则时，用可用现金的比例 */
export const MODEST_CASH_FRACTION = 0.2;

/** 同日 2 条及以上买入规则时，用可用现金的比例 */
export const STRONG_CASH_FRACTION = 0.4;

export const PAPER_CODE = "000157";
export const PAPER_NAME = "中联重科";
export const PAPER_INITIAL_CASH = 100_000;

const BUY_RULES: ReadonlySet<Analysis2RuleId> = new Set([
  "kdj_golden_cross",
  "kdj_bottom_turn",
  "macd_dif_zero_up",
  "macd_hist_zero_up",
]);

const SELL_RULES: ReadonlySet<Analysis2RuleId> = new Set([
  "kdj_death_cross",
  "kdj_break_75",
]);

export interface PaperTrade {
  date: string;
  side: "buy" | "sell";
  shares: number;
  price: number;
  reason: string;
}

export interface PaperLedger {
  code: string;
  name: string;
  initialCash: number;
  cash: number;
  shares: number;
  avgCost: number;
  trades: PaperTrade[];
}

export interface MarkToMarket {
  equity: number;
  pnl: number;
  pnlPercent: number;
}

export type PaperActionKind = "buy" | "sell" | "hold" | "skip";

export interface PaperAction {
  kind: PaperActionKind;
  date: string;
  shares: number;
  price: number;
  reason: string;
}

export function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

export function roundAvg(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function initialPaperLedger(): PaperLedger {
  return {
    code: PAPER_CODE,
    name: PAPER_NAME,
    initialCash: PAPER_INITIAL_CASH,
    cash: PAPER_INITIAL_CASH,
    shares: 0,
    avgCost: 0,
    trades: [],
  };
}

function isTrade(value: unknown): value is PaperTrade {
  if (!value || typeof value !== "object") return false;
  const t = value as PaperTrade;
  return (
    typeof t.date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(t.date) &&
    (t.side === "buy" || t.side === "sell") &&
    Number.isInteger(t.shares) &&
    t.shares > 0 &&
    typeof t.price === "number" &&
    Number.isFinite(t.price) &&
    t.price > 0 &&
    typeof t.reason === "string"
  );
}

/** 读入账本 JSON。缺字段或类型不对时抛错，避免把坏账写回去。 */
export function parsePaperLedger(raw: unknown): PaperLedger {
  if (!raw || typeof raw !== "object") throw new Error("账本不是对象");
  const o = raw as PaperLedger;
  if (typeof o.code !== "string" || !o.code) throw new Error("账本缺少 code");
  if (typeof o.name !== "string") throw new Error("账本缺少 name");
  if (typeof o.initialCash !== "number" || !Number.isFinite(o.initialCash)) throw new Error("账本 initialCash 无效");
  if (typeof o.cash !== "number" || !Number.isFinite(o.cash) || o.cash < 0) throw new Error("账本 cash 无效");
  if (!Number.isInteger(o.shares) || o.shares < 0) throw new Error("账本 shares 无效");
  if (typeof o.avgCost !== "number" || !Number.isFinite(o.avgCost) || o.avgCost < 0) throw new Error("账本 avgCost 无效");
  if (!Array.isArray(o.trades) || !o.trades.every(isTrade)) throw new Error("账本 trades 无效");
  return {
    code: o.code,
    name: o.name,
    initialCash: o.initialCash,
    cash: o.cash,
    shares: o.shares,
    avgCost: o.avgCost,
    trades: o.trades.map((t) => ({ ...t })),
  };
}

export function hasTradeOnDate(ledger: PaperLedger, date: string): boolean {
  return ledger.trades.some((t) => t.date === date);
}

/**
 * 记一笔成交。买入按金额加权更新成本；全部卖出后成本归零。
 * 不改入参。买入金额不能超过现金，卖出股数不能超过持仓，且必须是整手。
 */
export function applyTrade(ledger: PaperLedger, trade: PaperTrade): PaperLedger {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trade.date)) throw new Error("成交日期无效");
  if (trade.side !== "buy" && trade.side !== "sell") throw new Error("成交方向无效");
  if (!Number.isInteger(trade.shares) || trade.shares <= 0 || trade.shares % LOT_SIZE !== 0) {
    throw new Error("股数必须是 100 的正整数倍");
  }
  if (!Number.isFinite(trade.price) || trade.price <= 0) throw new Error("成交价无效");
  if (!trade.reason.trim()) throw new Error("成交原因不能为空");

  const notion = roundMoney(trade.shares * trade.price);
  const recorded: PaperTrade = {
    date: trade.date,
    side: trade.side,
    shares: trade.shares,
    price: trade.price,
    reason: trade.reason,
  };

  if (trade.side === "buy") {
    if (notion > ledger.cash + 0.001) throw new Error("现金不足");
    const shares = ledger.shares + trade.shares;
    const avgCost = roundAvg((ledger.shares * ledger.avgCost + notion) / shares);
    return {
      ...ledger,
      cash: roundMoney(ledger.cash - notion),
      shares,
      avgCost,
      trades: [...ledger.trades, recorded],
    };
  }

  if (trade.shares > ledger.shares) throw new Error("持股不足");
  const shares = ledger.shares - trade.shares;
  return {
    ...ledger,
    cash: roundMoney(ledger.cash + notion),
    shares,
    avgCost: shares === 0 ? 0 : ledger.avgCost,
    trades: [...ledger.trades, recorded],
  };
}

/** 权益 = 现金 + 持股 × 最新收盘；盈亏相对初始资金。 */
export function markToMarket(ledger: PaperLedger, lastClose: number): MarkToMarket {
  if (!Number.isFinite(lastClose) || lastClose < 0) throw new Error("收盘价无效");
  const equity = roundMoney(ledger.cash + ledger.shares * lastClose);
  const pnl = roundMoney(equity - ledger.initialCash);
  const pnlPercent = ledger.initialCash === 0 ? 0 : (pnl / ledger.initialCash) * 100;
  return { equity, pnl, pnlPercent };
}

/** 按可用现金和比例换算整手股数。不足一手返回 0。 */
export function lotSharesForCash(cash: number, price: number, fraction: number): number {
  if (!(price > 0) || !(cash > 0) || !(fraction > 0)) return 0;
  const lotCost = price * LOT_SIZE;
  if (cash + 1e-9 < lotCost) return 0;
  let shares = Math.floor((cash * fraction) / lotCost) * LOT_SIZE;
  if (shares < LOT_SIZE) shares = LOT_SIZE;
  const maxShares = Math.floor((cash + 1e-9) / lotCost) * LOT_SIZE;
  return Math.min(shares, maxShares);
}

/**
 * 只对最新一根日线做一次决定。
 * 当日已有成交则跳过。同日又买又卖：有仓则卖光，空仓则不买。
 * 卖出优先于买入。没有信号则持有不动。
 * options.pickable === false 时禁止新开买入（卖出仍执行）；缺省不拦。
 */
export function decidePaperBar(
  ledger: PaperLedger,
  bar: { date: string; close: number },
  signals: Analysis2Signal[],
  options?: { pickable?: boolean; pickDetail?: string },
): { action: PaperAction; next: PaperLedger } {
  const price = bar.close;
  if (!Number.isFinite(price) || price <= 0) throw new Error("收盘价无效");

  if (hasTradeOnDate(ledger, bar.date)) {
    return {
      action: { kind: "skip", date: bar.date, shares: 0, price, reason: "该日已有成交" },
      next: ledger,
    };
  }

  const day = signals.filter((s) => s.date === bar.date);
  const buys = day.filter((s) => BUY_RULES.has(s.rule));
  const sells = day.filter((s) => SELL_RULES.has(s.rule));

  if (sells.length > 0 && buys.length > 0 && ledger.shares <= 0) {
    return {
      action: { kind: "skip", date: bar.date, shares: 0, price, reason: "同日买卖冲突且空仓，不买" },
      next: ledger,
    };
  }

  if (sells.length > 0 && (buys.length === 0 || ledger.shares > 0)) {
    const shares = Math.floor(ledger.shares / LOT_SIZE) * LOT_SIZE;
    if (shares <= 0) {
      return {
        action: { kind: "hold", date: bar.date, shares: 0, price, reason: "卖出信号但没有可卖整手" },
        next: ledger,
      };
    }
    const reason = sells.map((s) => s.ruleLabel).join("、");
    const trade: PaperTrade = { date: bar.date, side: "sell", shares, price, reason };
    return {
      action: { kind: "sell", date: bar.date, shares, price, reason },
      next: applyTrade(ledger, trade),
    };
  }

  if (buys.length > 0 && options?.pickable === false) {
    const labels = buys.map((s) => s.ruleLabel).join("、");
    const gate = options.pickDetail?.trim() || "挑股筛选未通过";
    return {
      action: {
        kind: "skip",
        date: bar.date,
        shares: 0,
        price,
        reason: `有买入信号（${labels}）但${gate}`,
      },
      next: ledger,
    };
  }

  if (buys.length > 0) {
    const fraction = buys.length >= 2 ? STRONG_CASH_FRACTION : MODEST_CASH_FRACTION;
    const shares = lotSharesForCash(ledger.cash, price, fraction);
    const labels = buys.map((s) => s.ruleLabel).join("、");
    if (shares <= 0) {
      return {
        action: {
          kind: "skip",
          date: bar.date,
          shares: 0,
          price,
          reason: `现金不足一手（${labels}）`,
        },
        next: ledger,
      };
    }
    const pct = Math.round(fraction * 100);
    const reason = `${labels}（${buys.length >= 2 ? "多规则" : "单规则"}，约${pct}%现金）`;
    const trade: PaperTrade = { date: bar.date, side: "buy", shares, price, reason };
    return {
      action: { kind: "buy", date: bar.date, shares, price, reason },
      next: applyTrade(ledger, trade),
    };
  }

  return {
    action: { kind: "hold", date: bar.date, shares: 0, price, reason: "无信号" },
    next: ledger,
  };
}
