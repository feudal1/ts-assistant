/**
 * 000157 模拟盘：收盘后按股票分析2 对最新一根日线决定买或卖。
 * 买入前须通过挑股筛选（年报/季报盈利 + 大银行（内地+香港）近期增持）；卖出不受限。
 * 运行：cd my_typescript && npx tsx scripts/paper-000157-decide.mts
 * 账本：src/stock/paper-000157.json（与页面共用）
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { calcKdj, calcMacd } from "../src/stock/calc.ts";
import { analyzeAnalysis2 } from "../src/stock/analysis2.ts";
import {
  decidePaperBar,
  initialPaperLedger,
  markToMarket,
  parsePaperLedger,
  type PaperLedger,
} from "../src/stock/paper.ts";
import { fetchPickFiltersDirect } from "../src/stock/pickFilters.ts";
import { parseTencentDaily, tencentDailyUrl, tencentSymbol } from "../src/stock/quote.ts";

const CODE = "000157";
const ledgerPath = join(dirname(fileURLToPath(import.meta.url)), "../src/stock/paper-000157.json");

function loadLedger(): { ledger: PaperLedger; existed: boolean } {
  if (!existsSync(ledgerPath)) {
    return { ledger: initialPaperLedger(), existed: false };
  }
  const raw: unknown = JSON.parse(readFileSync(ledgerPath, "utf8"));
  return { ledger: parsePaperLedger(raw), existed: true };
}

function saveLedger(ledger: PaperLedger): void {
  writeFileSync(ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`);
}

async function main(): Promise<void> {
  const symbol = tencentSymbol(CODE);
  const url = tencentDailyUrl(symbol);
  const resp = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0",
      Referer: "https://gu.qq.com/",
    },
  });
  if (!resp.ok) throw new Error(`行情接口返回 ${resp.status}`);
  const body: unknown = await resp.json();
  const daily = parseTencentDaily(body as Parameters<typeof parseTencentDaily>[0], CODE, "中联重科");
  if (daily.error || daily.klines.length === 0) {
    throw new Error(daily.error || "没有日线");
  }
  const last = daily.klines[daily.klines.length - 1];
  const macd = calcMacd(daily.klines);
  const kdj = calcKdj(daily.klines);
  const signals = analyzeAnalysis2(macd, kdj);
  const pick = await fetchPickFiltersDirect(CODE);
  const { ledger, existed } = loadLedger();
  if (ledger.code !== CODE) throw new Error(`账本代码不是 ${CODE}`);
  const { action, next } = decidePaperBar(
    ledger,
    { date: last.date, close: last.close },
    signals,
    { pickable: pick.pickable, pickDetail: pick.detail },
  );
  if (!existed || next !== ledger) saveLedger(next);
  const mtm = markToMarket(next, last.close);
  const line = [
    action.date,
    action.kind.toUpperCase(),
    String(action.shares),
    action.price.toFixed(2),
    action.reason,
    `pickable=${pick.pickable}`,
    `annual=${pick.annualProfit}`,
    `quarterly=${pick.quarterlyProfit}`,
    `banks=${pick.banksAdded.join("|") || "-"}`,
    `cash=${next.cash.toFixed(2)}`,
    `shares=${next.shares}`,
    `pnl=${mtm.pnl.toFixed(2)}`,
    `pnlPercent=${mtm.pnlPercent.toFixed(2)}`,
  ].join(" ");
  console.log(line);
  console.log(`挑股：${pick.detail}`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
