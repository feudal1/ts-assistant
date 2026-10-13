/**
 * 股票分析2 + 挑股筛选冒烟：
 * - 金叉/死叉必须是 KDJ（断言无均线/MA24 规则）
 * - 探底/跌破75/MACD零轴
 * - 挑股筛选解析（年报/季报盈利、大银行增持）
 * 运行：cd my_typescript && npx tsx scripts/smoke-stock-analysis2.mts
 */
import { generateKLines, calcMacd, calcKdj } from "../src/stock/calc.ts";
import {
  analyzeAnalysis2,
  signalsKdjCross,
  signalsKdjBottomTurn,
  signalsKdjBreak75,
  signalsMacdZeroUp,
  ANALYSIS2_RULE_LABELS,
} from "../src/stock/analysis2.ts";
import {
  evaluatePickable,
  matchBigBank,
  parseHoldNumChange,
  parseProfitFromZyzb,
  parseBankHoldingFromReports,
  selectRecentHolderDates,
  clearPickFilterCache,
} from "../src/stock/pickFilters.ts";
import { decidePaperBar, initialPaperLedger } from "../src/stock/paper.ts";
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
assert(crosses.every((s) => s.rule === "kdj_golden_cross" || s.rule === "kdj_death_cross"), "cross rules must be KDJ-only");
assert(!Object.keys(ANALYSIS2_RULE_LABELS).some((id) => /ma24|ma_|均线/i.test(id)), "no MA24 rule id");
assert(!Object.values(ANALYSIS2_RULE_LABELS).some((label) => /24周期|均线金叉/.test(label)), "no MA24 labels");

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
assert(all.length >= 1, `expected some signals on synthetic series, got ${all.length}`);
assert(all.every((s) => !/ma24|均线/i.test(s.rule) && !/24周期|均线金叉/.test(s.ruleLabel)), "signals must not be MA golden cross");

// --- 挑股筛选解析 ---
clearPickFilterCache();
assert(matchBigBank("中国工商银行股份有限公司-某某基金") === "工商银行", "match ICBC");
assert(matchBigBank("招商银行股份有限公司") === "招商银行", "match CMB");
assert(matchBigBank("汇丰银行股份有限公司") === "汇丰控股", "match HSBC holder");
assert(matchBigBank("香港上海汇丰银行有限公司") === "汇丰控股", "match HSBC HK name");
assert(matchBigBank("渣打银行（中国）有限公司") === "渣打控股", "match StanChart");
assert(matchBigBank("恒生银行有限公司") === "恒生控股", "match Hang Seng");
assert(matchBigBank("中银香港（控股）有限公司") === "中银香港", "match BOCHK");
assert(matchBigBank("中国银行（香港）有限公司") === "中银香港", "match BOCHK CN");
assert(matchBigBank("中国民生银行股份有限公司") === "民生银行", "match Minsheng");
assert(matchBigBank("深圳发展银行股份有限公司") === "深圳发展银行", "match SDB");
assert(matchBigBank("湖南兴湘投资控股集团有限公司") === null, "non-bank");

assert(parseHoldNumChange("7578000").increased === true, "positive change = increase");
assert(parseHoldNumChange("-100").increased === false, "negative not increase");
assert(parseHoldNumChange("新进").increased === true, "新进 = increase");
assert(parseHoldNumChange("不变").changeNum === 0, "不变 = 0");

const profitOk = parseProfitFromZyzb({
  data: [
    {
      REPORT_DATE: "2025-12-31 00:00:00",
      REPORT_TYPE: "年报",
      PARENTNETPROFIT: 100,
      EPSJB: 0.5,
    },
    {
      REPORT_DATE: "2026-03-31 00:00:00",
      REPORT_TYPE: "一季报",
      PARENTNETPROFIT: 20,
      EPSJB: 0.1,
    },
  ],
});
assert(profitOk.annualProfit === true && profitOk.quarterlyProfit === true, "profit both true");

const profitLoss = parseProfitFromZyzb({
  data: [
    { REPORT_DATE: "2025-12-31", REPORT_TYPE: "年报", PARENTNETPROFIT: -1, EPSJB: -0.1 },
    { REPORT_DATE: "2026-03-31", REPORT_TYPE: "一季报", PARENTNETPROFIT: 5, EPSJB: 0.1 },
  ],
});
assert(profitLoss.annualProfit === false && profitLoss.quarterlyProfit === true, "annual loss");

assert(selectRecentHolderDates(["2026-06-30", "2026-03-31", "2025-12-31"]).join(",") === "2026-06-30,2026-03-31", "select two recent");

const banks = parseBankHoldingFromReports(
  ["2026-06-30"],
  {
    "2026-06-30": [
      {
        END_DATE: "2026-06-30",
        HOLDER_NAME: "招商银行股份有限公司",
        HOLD_NUM: 1000,
        HOLD_NUM_CHANGE: "500",
      },
      {
        END_DATE: "2026-06-30",
        HOLDER_NAME: "其它机构",
        HOLD_NUM: 1,
        HOLD_NUM_CHANGE: "1",
      },
    ],
  },
);
assert(banks.bankAddedCount === 1 && banks.banksAdded.includes("招商银行"), "bank added");

const gatePass = evaluatePickable(profitOk, banks);
assert(gatePass.pickable === true, "pickable when all ok");
const gateFail = evaluatePickable(profitLoss, banks);
assert(gateFail.pickable === false, "fail-closed when annual loss");
const gateNoBank = evaluatePickable(profitOk, { ...banks, banksAdded: [], bankAddedCount: 0 });
assert(gateNoBank.pickable === false, "fail-closed without bank");

// --- 模拟盘：挑股未通过时不买 ---
const ledger = initialPaperLedger();
const buySig = crosses.filter((s) => s.side === "buy");
const blocked = decidePaperBar(
  ledger,
  { date: "2024-01-02", close: 6 },
  buySig,
  { pickable: false, pickDetail: "挑股筛选未通过" },
);
assert(blocked.action.kind === "skip", "block buy when not pickable");
assert(blocked.next.shares === 0, "no shares bought");
const allowed = decidePaperBar(
  ledger,
  { date: "2024-01-02", close: 6 },
  buySig,
  { pickable: true },
);
assert(allowed.action.kind === "buy" && allowed.action.shares >= 100, "buy when pickable");

const rules = new Set(all.map((s) => s.rule));
console.log("smoke-stock-analysis2 OK");
console.log(`  synthetic bars=${klines.length} signals=${all.length} rules=[${[...rules].join(", ")}]`);
console.log(`  hand: cross=${crosses.length} bottom=${bottoms.length} break75=${breaks.length} macd=${macdSigs.length}`);
console.log(`  pick: annual/quarterly/bank gate + paper buy block asserted`);
