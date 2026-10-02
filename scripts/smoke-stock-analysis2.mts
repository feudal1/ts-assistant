/**
 * 股票分析2 信号助手冒烟：合成 K 线 + 手工序列，断言金叉/死叉/探底/跌破75/MACD零轴。
 * 运行：cd my_typescript && npx tsx scripts/smoke-stock-analysis2.mts
 */
import { generateKLines, calcMacd, calcKdj } from "../src/stock/calc.ts";
import {
  analyzeAnalysis2,
  signalsKdjCross,
  signalsKdjBottomTurn,
  signalsKdjBreak75,
  signalsMacdZeroUp,
} from "../src/stock/analysis2.ts";
import type { KdjData, MacdData } from "../src/stock/types.ts";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

// --- 手工 KDJ：金叉、死叉、探底、跌破75 ---
const handKdj: KdjData[] = [
  { date: "2024-01-01", k: 40, d: 45, j: 30 },
  { date: "2024-01-02", k: 48, d: 46, j: 52 }, // 金叉 K 40→48 上穿 D
  { date: "2024-01-03", k: 55, d: 50, j: 65 },
  { date: "2024-01-04", k: 52, d: 53, j: 50 }, // 死叉
  // 探底：K 连跌 2 日到超卖再拐头
  { date: "2024-01-05", k: 25, d: 40, j: 0 },
  { date: "2024-01-06", k: 15, d: 35, j: -5 }, // 连跌中，K=15<20
  { date: "2024-01-07", k: 18, d: 30, j: 0 }, // 拐头向上 → 探底买
  // 跌破 75：从 80 下行到 70
  { date: "2024-01-08", k: 80, d: 70, j: 100 },
  { date: "2024-01-09", k: 70, d: 72, j: 66 }, // 跌破 75 卖
];

const crosses = signalsKdjCross(handKdj);
assert(crosses.some((s) => s.date === "2024-01-02" && s.side === "buy" && s.rule === "kdj_golden_cross"), "expect golden cross");
assert(crosses.some((s) => s.date === "2024-01-04" && s.side === "sell" && s.rule === "kdj_death_cross"), "expect death cross");

const bottoms = signalsKdjBottomTurn(handKdj);
assert(bottoms.some((s) => s.date === "2024-01-07" && s.side === "buy"), "expect bottom turn buy");

const breaks = signalsKdjBreak75(handKdj);
assert(breaks.some((s) => s.date === "2024-01-09" && s.side === "sell"), "expect break 75 sell");

// --- 手工 MACD：DIF / 柱上穿零轴 ---
const handMacd: MacdData[] = [
  { date: "2024-02-01", dif: -0.2, dea: -0.1, macd: -0.2 },
  { date: "2024-02-02", dif: 0.05, dea: -0.05, macd: 0.2 }, // DIF 与柱均上穿
];
const macdSigs = signalsMacdZeroUp(handMacd);
assert(macdSigs.some((s) => s.rule === "macd_dif_zero_up"), "expect DIF zero up");
assert(macdSigs.some((s) => s.rule === "macd_hist_zero_up"), "expect hist zero up");

// --- 合成日线全链路 ---
const klines = generateKLines("600519", 260);
const macd = calcMacd(klines);
const kdj = calcKdj(klines);
const all = analyzeAnalysis2(macd, kdj);
assert(klines.length > 100, "enough klines");
assert(macd.length > 0 && kdj.length > 0, "indicators computed");
assert(Array.isArray(all), "signals array");
// 确定性数据应至少产出若干交叉类信号
assert(all.length >= 1, `expected some signals on synthetic series, got ${all.length}`);

const rules = new Set(all.map((s) => s.rule));
console.log("smoke-stock-analysis2 OK");
console.log(`  synthetic bars=${klines.length} signals=${all.length} rules=[${[...rules].join(", ")}]`);
console.log(`  hand: cross=${crosses.length} bottom=${bottoms.length} break75=${breaks.length} macd=${macdSigs.length}`);
