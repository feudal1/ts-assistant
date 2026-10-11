import type { KdjData, MacdData } from "./types";

/** 买卖方向 */
export type SignalSide = "buy" | "sell";

/**
 * 股票分析2 规则 ID（稳定键，用于过滤/统计）
 * - kdj_golden_cross: K 上穿 D（金叉）→ 买
 * - kdj_death_cross: K 下穿 D（死叉）→ 卖
 * - kdj_bottom_turn: K/J 下行后拐头向上，且拐头前处于超卖区 → 买
 * - kdj_break_75: K 下行并跌破 75 → 卖
 * - macd_dif_zero_up: DIF 由负转正（上穿零轴）→ 买
 * - macd_hist_zero_up: MACD 柱由负转正 → 买
 *
 * 金叉/死叉一律看 KDJ 的 K 与 D，不用均线（含 MA24/24 周期线）金叉。
 * 图表上的 MA5/10/20 仅作显示，不参与买卖信号。
 */
export type Analysis2RuleId =
  | "kdj_golden_cross"
  | "kdj_death_cross"
  | "kdj_bottom_turn"
  | "kdj_break_75"
  | "macd_dif_zero_up"
  | "macd_hist_zero_up";

/** 单条带日期的买卖信号 */
export interface Analysis2Signal {
  date: string;
  side: SignalSide;
  rule: Analysis2RuleId;
  /** 中文规则名，便于 UI 展示 */
  ruleLabel: string;
  detail: string;
}

/** 规则中文名 */
export const ANALYSIS2_RULE_LABELS: Record<Analysis2RuleId, string> = {
  kdj_golden_cross: "KDJ金叉",
  kdj_death_cross: "KDJ死叉",
  kdj_bottom_turn: "KDJ探底回升",
  kdj_break_75: "KDJ跌破75",
  macd_dif_zero_up: "MACD DIF上穿零轴",
  macd_hist_zero_up: "MACD柱上穿零轴",
};

/**
 * 探底回升阈值（可复现约定，写死便于测试）：
 * - OVERSOLD_K / OVERSOLD_J: 拐头前一日 K 或 J 低于该值才算「超卖区探底」
 * - FALL_BARS: 拐头前至少连续下跌的根数（不含拐头当日）
 */
const OVERSOLD_K = 20;
const OVERSOLD_J = 20;
const FALL_BARS = 2;

/** KDJ 跌破阈值：K 从 >=75 下行跌破 75 */
const KDJ_BREAK_LEVEL = 75;

function fmt(n: number, digits = 2): string {
  return n.toFixed(digits);
}

/**
 * KDJ：K 金叉/死叉 D
 * 金叉：前一日 K<=D 且当日 K>D → 买
 * 死叉：前一日 K>=D 且当日 K<D → 卖
 */
export function signalsKdjCross(kdj: KdjData[]): Analysis2Signal[] {
  const out: Analysis2Signal[] = [];
  for (let i = 1; i < kdj.length; i++) {
    const prev = kdj[i - 1];
    const curr = kdj[i];
    if (prev.k <= prev.d && curr.k > curr.d) {
      out.push({
        date: curr.date,
        side: "buy",
        rule: "kdj_golden_cross",
        ruleLabel: ANALYSIS2_RULE_LABELS.kdj_golden_cross,
        detail: `K ${fmt(prev.k)}→${fmt(curr.k)} 上穿 D ${fmt(prev.d)}→${fmt(curr.d)}`,
      });
    } else if (prev.k >= prev.d && curr.k < curr.d) {
      out.push({
        date: curr.date,
        side: "sell",
        rule: "kdj_death_cross",
        ruleLabel: ANALYSIS2_RULE_LABELS.kdj_death_cross,
        detail: `K ${fmt(prev.k)}→${fmt(curr.k)} 下穿 D ${fmt(prev.d)}→${fmt(curr.d)}`,
      });
    }
  }
  return out;
}

/**
 * KDJ 下行后探底回升 → 买
 * 条件（全部满足）：
 * 1) 以 K 为主：拐头前 FALL_BARS 根连续下跌（k[i-FALL_BARS] > ... > k[i-1]）
 * 2) 当日拐头向上：k[i] > k[i-1]
 * 3) 超卖：拐头前一日 k[i-1] < OVERSOLD_K 或 j[i-1] < OVERSOLD_J
 * （J 单独拐头不触发，避免与 K 重复噪音；超卖用 K 或 J 任一即可）
 */
export function signalsKdjBottomTurn(kdj: KdjData[]): Analysis2Signal[] {
  const out: Analysis2Signal[] = [];
  const need = FALL_BARS + 1; // 下跌段 + 拐头日
  for (let i = need - 1; i < kdj.length; i++) {
    let falling = true;
    for (let b = 0; b < FALL_BARS - 1; b++) {
      const a = kdj[i - FALL_BARS + b].k;
      const c = kdj[i - FALL_BARS + b + 1].k;
      if (!(a > c)) {
        falling = false;
        break;
      }
    }
    if (!falling) continue;
    const prev = kdj[i - 1];
    const curr = kdj[i];
    if (!(curr.k > prev.k)) continue;
    const oversold = prev.k < OVERSOLD_K || prev.j < OVERSOLD_J;
    if (!oversold) continue;
    out.push({
      date: curr.date,
      side: "buy",
      rule: "kdj_bottom_turn",
      ruleLabel: ANALYSIS2_RULE_LABELS.kdj_bottom_turn,
      detail: `K 连跌${FALL_BARS}日后拐头 ${fmt(prev.k)}→${fmt(curr.k)}（前一日 K=${fmt(prev.k)} J=${fmt(prev.j)}，超卖阈 K/J<${OVERSOLD_K}）`,
    });
  }
  return out;
}

/**
 * KDJ 下行并跌破 75 → 卖
 * 条件：当日 K < 前一日 K（下行），且前一日 K >= 75、当日 K < 75
 */
export function signalsKdjBreak75(kdj: KdjData[]): Analysis2Signal[] {
  const out: Analysis2Signal[] = [];
  for (let i = 1; i < kdj.length; i++) {
    const prev = kdj[i - 1];
    const curr = kdj[i];
    if (curr.k < prev.k && prev.k >= KDJ_BREAK_LEVEL && curr.k < KDJ_BREAK_LEVEL) {
      out.push({
        date: curr.date,
        side: "sell",
        rule: "kdj_break_75",
        ruleLabel: ANALYSIS2_RULE_LABELS.kdj_break_75,
        detail: `K 下行跌破 ${KDJ_BREAK_LEVEL}：${fmt(prev.k)}→${fmt(curr.k)}`,
      });
    }
  }
  return out;
}

/**
 * MACD 上穿零轴 → 买
 * - DIF：前一日 < 0 且当日 >= 0
 * - 柱（macd 字段，即 (DIF-DEA)*2）：前一日 < 0 且当日 >= 0
 * 同一天可同时产出两条（规则不同）
 */
export function signalsMacdZeroUp(macd: MacdData[]): Analysis2Signal[] {
  const out: Analysis2Signal[] = [];
  for (let i = 1; i < macd.length; i++) {
    const prev = macd[i - 1];
    const curr = macd[i];
    if (prev.dif < 0 && curr.dif >= 0) {
      out.push({
        date: curr.date,
        side: "buy",
        rule: "macd_dif_zero_up",
        ruleLabel: ANALYSIS2_RULE_LABELS.macd_dif_zero_up,
        detail: `DIF ${fmt(prev.dif, 3)}→${fmt(curr.dif, 3)}`,
      });
    }
    if (prev.macd < 0 && curr.macd >= 0) {
      out.push({
        date: curr.date,
        side: "buy",
        rule: "macd_hist_zero_up",
        ruleLabel: ANALYSIS2_RULE_LABELS.macd_hist_zero_up,
        detail: `MACD柱 ${fmt(prev.macd, 3)}→${fmt(curr.macd, 3)}`,
      });
    }
  }
  return out;
}

/**
 * 汇总「股票分析2」全部信号，按日期升序；同日按规则名稳定排序。
 * 入参应为日线算出的 macd/kdj（与图表周期无关时由调用方保证）。
 */
export function analyzeAnalysis2(macd: MacdData[], kdj: KdjData[]): Analysis2Signal[] {
  const all = [
    ...signalsKdjCross(kdj),
    ...signalsKdjBottomTurn(kdj),
    ...signalsKdjBreak75(kdj),
    ...signalsMacdZeroUp(macd),
  ];
  all.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0;
  });
  return all;
}

/** 取最近 N 条（从新到旧），默认 12 */
export function recentAnalysis2Signals(signals: Analysis2Signal[], limit = 12): Analysis2Signal[] {
  if (limit <= 0) return [];
  return signals.slice(-limit).reverse();
}
