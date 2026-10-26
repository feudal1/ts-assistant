var _a;
import { app, session, ipcMain, dialog, shell, powerMonitor, BrowserWindow, screen, nativeImage, Tray, Menu } from "electron";
import { mkdirSync, appendFileSync, existsSync, statSync, readFileSync, writeFileSync, watch, openSync, closeSync, unlinkSync, createReadStream } from "node:fs";
import os from "node:os";
import { execFile, spawn, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import net from "node:net";
import { createHash, createDecipheriv } from "node:crypto";
const DAILY_LIMIT = 800;
function tencentSymbol(code) {
  if (code.startsWith("6") || code.startsWith("9")) return `sh${code}`;
  if (code.startsWith("4") || code.startsWith("8")) return `bj${code}`;
  return `sz${code}`;
}
function parseTencentBar(row) {
  if (!Array.isArray(row) || row.length < 6) return null;
  const [date, open, close, high, low, volume] = row;
  const bar = {
    date: String(date),
    open: Number(open),
    close: Number(close),
    high: Number(high),
    low: Number(low),
    volume: Number(volume)
  };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(bar.date)) return null;
  if (![bar.open, bar.close, bar.high, bar.low, bar.volume].every(Number.isFinite)) return null;
  return bar;
}
function tencentDailyUrl(symbol) {
  return `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${symbol},day,,,${DAILY_LIMIT},qfq`;
}
function parseTencentDaily(body, code, fallbackName) {
  var _a2, _b;
  const symbol = tencentSymbol(code);
  const node = body.data && !Array.isArray(body.data) ? body.data[symbol] : void 0;
  const rows = ((_a2 = node == null ? void 0 : node.qfqday) == null ? void 0 : _a2.length) ? node.qfqday : (node == null ? void 0 : node.day) ?? [];
  const klines = rows.map(parseTencentBar).filter((bar) => bar !== null);
  const quote = (_b = node == null ? void 0 : node.qt) == null ? void 0 : _b[symbol];
  const quotedName = Array.isArray(quote) ? String(quote[1] ?? "").trim() : "";
  const name = quotedName || fallbackName || code;
  if (klines.length === 0) {
    return { code, name, klines: [], error: "没有查到这只股票的行情" };
  }
  return { code, name, klines };
}
const BIG_BANKS = [
  // —— 香港 / 港股银行 ——
  {
    shortName: "汇丰控股",
    code: "0005.HK",
    aliases: ["汇丰控股", "汇丰银行股份有限公司", "香港上海汇丰银行", "汇丰银行", "汇丰"]
  },
  {
    shortName: "渣打控股",
    code: "2888.HK",
    aliases: ["渣打控股", "渣打银行", "渣打"]
  },
  {
    shortName: "恒生控股",
    code: "0011.HK",
    aliases: ["恒生控股", "恒生银行", "恒生"]
  },
  {
    shortName: "中银香港",
    code: "2388.HK",
    aliases: ["中银香港", "中国银行（香港）", "中国银行(香港)", "中银香港有限公司"]
  },
  {
    shortName: "民生银行",
    code: "1988.HK",
    aliases: ["中国民生银行", "民生银行", "民生"]
  },
  // 原深圳发展银行（后并入平安银行）；股东名单偶见旧称。3968.HK 实为招商银行 H 股，此处不用该代码。
  {
    shortName: "深圳发展银行",
    code: "—",
    aliases: ["深圳发展银行", "深圳发展"]
  },
  // —— 内地大行 ——
  { shortName: "工商银行", code: "601398", aliases: ["工商银行", "中国工商银行"] },
  { shortName: "农业银行", code: "601288", aliases: ["农业银行", "中国农业银行"] },
  { shortName: "中国银行", code: "601988", aliases: ["中国银行"] },
  { shortName: "建设银行", code: "601939", aliases: ["建设银行", "中国建设银行"] },
  { shortName: "交通银行", code: "601328", aliases: ["交通银行"] },
  { shortName: "邮储银行", code: "601658", aliases: ["邮储银行", "邮政储蓄银行"] },
  { shortName: "招商银行", code: "600036", aliases: ["招商银行"] }
];
const RECENT_HOLDER_WINDOW_DAYS = 120;
const cache$1 = /* @__PURE__ */ new Map();
const CACHE_TTL_MS$1 = 10 * 60 * 1e3;
function cacheGet$1(key) {
  const hit = cache$1.get(key);
  if (!hit) return void 0;
  if (Date.now() - hit.at > CACHE_TTL_MS$1) {
    cache$1.delete(key);
    return void 0;
  }
  return hit.value;
}
function cacheSet$1(key, value) {
  cache$1.set(key, { at: Date.now(), value });
  return value;
}
function eastmoneySecCode(code) {
  if (code.startsWith("6") || code.startsWith("9")) return `SH${code}`;
  if (code.startsWith("4") || code.startsWith("8")) return `BJ${code}`;
  return `SZ${code}`;
}
function zyzbUrl(code, viaProxy) {
  const sec = eastmoneySecCode(code);
  return `https://emweb.securities.eastmoney.com/PC_HSF10/NewFinanceAnalysis/ZYZBAjaxNew?type=0&code=${encodeURIComponent(sec)}`;
}
function sdltgdUrl(code, date, viaProxy) {
  const sec = eastmoneySecCode(code);
  const q = date ? `code=${encodeURIComponent(sec)}&date=${encodeURIComponent(date)}` : `code=${encodeURIComponent(sec)}`;
  return `https://emweb.securities.eastmoney.com/PC_HSF10/ShareholderResearch/PageSDLTGD?${q}`;
}
function holdersAjaxUrl(code, viaProxy) {
  const sec = eastmoneySecCode(code);
  return `https://emweb.securities.eastmoney.com/PC_HSF10/ShareholderResearch/PageAjax?code=${encodeURIComponent(sec)}`;
}
function ymd$1(raw) {
  if (!raw) return "";
  const m = String(raw).match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : "";
}
function daysBetween(a, b) {
  const ta = Date.parse(`${a}T00:00:00+08:00`);
  const tb = Date.parse(`${b}T00:00:00+08:00`);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return Number.POSITIVE_INFINITY;
  return Math.abs(ta - tb) / 864e5;
}
function parseHoldNumChange(raw) {
  if (raw === null || raw === void 0) return { changeNum: null, increased: false, raw: "" };
  const s = String(raw).trim();
  if (!s) return { changeNum: null, increased: false, raw: s };
  if (s === "不变" || s === "--" || s === "-") return { changeNum: 0, increased: false, raw: s };
  if (s.includes("新进") || s === "新进") return { changeNum: null, increased: true, raw: s };
  const n = Number(s.replace(/,/g, ""));
  if (!Number.isFinite(n)) return { changeNum: null, increased: false, raw: s };
  return { changeNum: n, increased: n > 0, raw: s };
}
function matchBigBank(holderName) {
  const name = holderName.trim();
  if (!name) return null;
  for (const bank of BIG_BANKS) {
    if (bank.aliases.some((a) => name.includes(a))) return bank.shortName;
  }
  return null;
}
function isAnnualType(t) {
  return t.includes("年报");
}
function isQuarterlyType(t) {
  return t.includes("一季报") || t.includes("三季报") || t.includes("中报") || t.includes("季报");
}
function rowProfit(parentNetProfit, eps) {
  if (parentNetProfit !== null && Number.isFinite(parentNetProfit)) return parentNetProfit > 0;
  if (eps !== null && Number.isFinite(eps)) return eps > 0;
  return null;
}
function parseProfitFromZyzb(body) {
  const payload = body;
  const rows = Array.isArray(payload == null ? void 0 : payload.data) ? payload.data : [];
  if (rows.length === 0) {
    return {
      annualProfit: null,
      quarterlyProfit: null,
      annual: null,
      quarterly: null,
      detail: "未拿到主要指标数据",
      error: "未拿到主要指标数据"
    };
  }
  const mapped = rows.map((r) => {
    const reportDate = ymd$1(String(r.REPORT_DATE ?? ""));
    const reportType = String(r.REPORT_TYPE ?? r.REPORT_DATE_NAME ?? "");
    const parentNetProfit = r.PARENTNETPROFIT === null || r.PARENTNETPROFIT === void 0 || r.PARENTNETPROFIT === "" ? null : Number(r.PARENTNETPROFIT);
    const eps = r.EPSJB === null || r.EPSJB === void 0 || r.EPSJB === "" ? null : Number(r.EPSJB);
    const pnp = parentNetProfit !== null && Number.isFinite(parentNetProfit) ? parentNetProfit : null;
    const e = eps !== null && Number.isFinite(eps) ? eps : null;
    return {
      reportDate,
      reportType,
      parentNetProfit: pnp,
      eps: e,
      profitable: rowProfit(pnp, e)
    };
  }).filter((r) => r.reportDate);
  mapped.sort((a, b) => a.reportDate < b.reportDate ? 1 : a.reportDate > b.reportDate ? -1 : 0);
  const annual = mapped.find((r) => isAnnualType(r.reportType)) ?? null;
  const quarterly = mapped.find((r) => isQuarterlyType(r.reportType) && !isAnnualType(r.reportType)) ?? null;
  const annualProfit = (annual == null ? void 0 : annual.profitable) ?? null;
  const quarterlyProfit = (quarterly == null ? void 0 : quarterly.profitable) ?? null;
  const bits = [];
  if (annual) {
    bits.push(
      `年报 ${annual.reportDate}（${annual.reportType}）净利润=${annual.parentNetProfit ?? "—"} EPS=${annual.eps ?? "—"} → ${annualProfit === true ? "盈利" : annualProfit === false ? "亏损" : "未知"}`
    );
  } else {
    bits.push("未找到年报");
  }
  if (quarterly) {
    bits.push(
      `季报 ${quarterly.reportDate}（${quarterly.reportType}）净利润=${quarterly.parentNetProfit ?? "—"} EPS=${quarterly.eps ?? "—"} → ${quarterlyProfit === true ? "盈利" : quarterlyProfit === false ? "亏损" : "未知"}`
    );
  } else {
    bits.push("未找到季报");
  }
  return {
    annualProfit,
    quarterlyProfit,
    annual,
    quarterly,
    detail: bits.join("；")
  };
}
function extractBankIncreases(rows, endDateFallback = "") {
  const out = [];
  for (const row of rows) {
    const holderName = String(row.HOLDER_NAME ?? "").trim();
    const bank = matchBigBank(holderName);
    if (!bank) continue;
    const parsed = parseHoldNumChange(row.HOLD_NUM_CHANGE);
    const holdNumRaw = row.HOLD_NUM;
    const holdNum = holdNumRaw === null || holdNumRaw === void 0 || holdNumRaw === "" ? null : Number(holdNumRaw);
    out.push({
      bank,
      holderName,
      endDate: ymd$1(row.END_DATE) || endDateFallback,
      holdNum: holdNum !== null && Number.isFinite(holdNum) ? holdNum : null,
      changeRaw: parsed.raw,
      changeNum: parsed.changeNum,
      increased: parsed.increased
    });
  }
  return out;
}
function parseBankHoldingFromReports(reportDates, rowsByDate) {
  const checked = reportDates.filter(Boolean);
  const changes = [];
  for (const d of checked) {
    const rows = rowsByDate[d] ?? [];
    changes.push(...extractBankIncreases(rows, d));
  }
  const added = [...new Set(changes.filter((c) => c.increased).map((c) => c.bank))];
  const detailParts = [];
  detailParts.push(
    checked.length ? `已检查报告期：${checked.join("、")}` : "没有可检查的流通股东报告期"
  );
  if (added.length) {
    detailParts.push(`近期增持银行：${added.join("、")}`);
  } else {
    const seen = [...new Set(changes.map((c) => c.bank))];
    detailParts.push(
      seen.length ? `名单中出现银行但无增持：${seen.join("、")}` : "流通股东中未出现关注的大银行"
    );
  }
  return {
    banksAdded: added,
    bankAddedCount: added.length,
    changes,
    reportDatesChecked: checked,
    detail: detailParts.join("。"),
    error: checked.length === 0 ? "没有可检查的流通股东报告期" : void 0
  };
}
function selectRecentHolderDates(dates) {
  const uniq = [...new Set(dates.map(ymd$1).filter(Boolean))].sort((a, b) => a < b ? 1 : -1);
  if (uniq.length === 0) return [];
  const latest = uniq[0];
  const selected = [latest];
  for (let i = 1; i < uniq.length; i++) {
    if (daysBetween(latest, uniq[i]) <= RECENT_HOLDER_WINDOW_DAYS) {
      selected.push(uniq[i]);
      break;
    }
  }
  return selected;
}
function evaluatePickable(profit, banks) {
  const annualOk = profit.annualProfit === true;
  const quarterlyOk = profit.quarterlyProfit === true;
  const bankOk = banks.bankAddedCount >= 1;
  const pickable = annualOk && quarterlyOk && bankOk;
  const fail = [];
  if (profit.annualProfit !== true) fail.push(profit.annualProfit === false ? "年报未盈利" : "年报数据缺失");
  if (profit.quarterlyProfit !== true) fail.push(profit.quarterlyProfit === false ? "季报未盈利" : "季报数据缺失");
  if (!bankOk) fail.push(banks.error ? `银行增持：${banks.error}` : "无大银行近期增持");
  return {
    pickable,
    detail: pickable ? `通过：年报盈利、季报盈利、大银行增持（${banks.banksAdded.join("、")}）` : `未通过：${fail.join("；")}`
  };
}
const FETCH_HEADERS$1 = {
  "User-Agent": "Mozilla/5.0",
  Referer: "https://emweb.securities.eastmoney.com/"
};
async function fetchJson$1(url) {
  const resp = await fetch(url, { headers: FETCH_HEADERS$1 });
  if (!resp.ok) throw new Error(`接口返回 ${resp.status}`);
  return resp.json();
}
async function fetchProfitFilter(code, viaProxy) {
  const key = `profit:${"d"}:${code}`;
  const cached = cacheGet$1(key);
  if (cached) return cached;
  try {
    const body = await fetchJson$1(zyzbUrl(code, viaProxy));
    return cacheSet$1(key, parseProfitFromZyzb(body));
  } catch (err) {
    return {
      annualProfit: null,
      quarterlyProfit: null,
      annual: null,
      quarterly: null,
      detail: err instanceof Error ? err.message : "盈利数据加载失败",
      error: err instanceof Error ? err.message : "盈利数据加载失败"
    };
  }
}
async function fetchBankHoldingFilter(code, viaProxy) {
  var _a2, _b;
  const key = `banks:${"d"}:${code}`;
  const cached = cacheGet$1(key);
  if (cached) return cached;
  try {
    const ajax = await fetchJson$1(holdersAjaxUrl(code, viaProxy));
    const dateList = (ajax.sdltgd_date ?? []).map((d) => ymd$1(d.END_DATE)).filter(Boolean);
    const fallbackLatest = ymd$1((_b = (_a2 = ajax.sdltgd) == null ? void 0 : _a2[0]) == null ? void 0 : _b.END_DATE);
    const candidates = dateList.length ? dateList : fallbackLatest ? [fallbackLatest] : [];
    const selected = selectRecentHolderDates(candidates);
    const rowsByDate = {};
    for (const d of selected) {
      if (fallbackLatest === d && Array.isArray(ajax.sdltgd) && ajax.sdltgd.length) {
        rowsByDate[d] = ajax.sdltgd;
        continue;
      }
      const page = await fetchJson$1(sdltgdUrl(code, d, viaProxy));
      rowsByDate[d] = page.sdltgd ?? [];
    }
    return cacheSet$1(key, parseBankHoldingFromReports(selected, rowsByDate));
  } catch (err) {
    return {
      banksAdded: [],
      bankAddedCount: 0,
      changes: [],
      reportDatesChecked: [],
      detail: err instanceof Error ? err.message : "股东数据加载失败",
      error: err instanceof Error ? err.message : "股东数据加载失败"
    };
  }
}
async function fetchPickFilters(code, viaProxy) {
  const trimmed = code.trim();
  if (!/^\d{6}$/.test(trimmed)) {
    return {
      code: trimmed,
      annualProfit: null,
      quarterlyProfit: null,
      banksAdded: [],
      bankAddedCount: 0,
      pickable: false,
      profit: {
        annualProfit: null,
        quarterlyProfit: null,
        annual: null,
        quarterly: null,
        detail: "股票代码无效",
        error: "股票代码无效"
      },
      banks: {
        banksAdded: [],
        bankAddedCount: 0,
        changes: [],
        reportDatesChecked: [],
        detail: "股票代码无效",
        error: "股票代码无效"
      },
      detail: "股票代码无效",
      error: "股票代码无效"
    };
  }
  const key = `pick:${"d"}:${trimmed}`;
  const cached = cacheGet$1(key);
  if (cached) return cached;
  const [profit, banks] = await Promise.all([
    fetchProfitFilter(trimmed, viaProxy),
    fetchBankHoldingFilter(trimmed, viaProxy)
  ]);
  const gate = evaluatePickable(profit, banks);
  const errors = [profit.error, banks.error].filter(Boolean);
  const result = {
    code: trimmed,
    annualProfit: profit.annualProfit,
    quarterlyProfit: profit.quarterlyProfit,
    banksAdded: banks.banksAdded,
    bankAddedCount: banks.bankAddedCount,
    pickable: gate.pickable,
    profit,
    banks,
    detail: `${gate.detail}｜${profit.detail}｜${banks.detail}`,
    error: errors.length ? errors.join("；") : void 0
  };
  return cacheSet$1(key, result);
}
function fetchPickFiltersDirect(code) {
  return fetchPickFilters(code, false);
}
const BIG_MONEY_WINDOW_DAYS = 60;
const cache = /* @__PURE__ */ new Map();
const CACHE_TTL_MS = 10 * 60 * 1e3;
function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return void 0;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return void 0;
  }
  return hit.value;
}
function cacheSet(key, value) {
  cache.set(key, { at: Date.now(), value });
  return value;
}
function datacenterQuery(reportName, filter, pageSize) {
  return [
    "sortColumns=TRADE_DATE",
    "sortTypes=-1",
    `pageSize=${pageSize}`,
    "pageNumber=1",
    `reportName=${reportName}`,
    "columns=ALL",
    `filter=${encodeURIComponent(filter)}`
  ].join("&");
}
function lhbUrl(code, viaProxy) {
  const q = datacenterQuery("RPT_DAILYBILLBOARD_DETAILSNEW", `(SECURITY_CODE="${code}")`, 8);
  return `https://datacenter-web.eastmoney.com/api/data/v1/get?${q}`;
}
function blockTradeUrl(code, viaProxy) {
  const q = datacenterQuery("RPT_DATA_BLOCKTRADE", `(SECURITY_CODE="${code}")`, 8);
  return `https://datacenter-web.eastmoney.com/api/data/v1/get?${q}`;
}
function sinaDaima(code) {
  if (code.startsWith("6") || code.startsWith("9")) return `sh${code}`;
  if (code.startsWith("4") || code.startsWith("8")) return `bj${code}`;
  return `sz${code}`;
}
function fundFlowUrl(code, viaProxy) {
  const q = `page=1&num=30&sort=opendate&asc=0&daima=${encodeURIComponent(sinaDaima(code))}`;
  return `https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_qsfx_lscjfb?${q}`;
}
function ymd(raw) {
  if (raw === null || raw === void 0) return "";
  const m = String(raw).match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : "";
}
function num(raw) {
  if (raw === null || raw === void 0 || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}
function daysAgo(date) {
  const t = Date.parse(`${date}T00:00:00+08:00`);
  if (!Number.isFinite(t)) return Number.POSITIVE_INFINITY;
  const today = /* @__PURE__ */ new Date();
  const t0 = Date.parse(
    `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}T00:00:00+08:00`
  );
  return Math.round((t0 - t) / 864e5);
}
function fmtAmt(n) {
  if (n === null || n === void 0 || !Number.isFinite(n)) return "—";
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (abs >= 1e8) return `${sign}${(abs / 1e8).toFixed(2)}亿`;
  if (abs >= 1e4) return `${sign}${(abs / 1e4).toFixed(abs >= 1e7 ? 0 : 1)}万`;
  return `${sign}${abs.toFixed(0)}`;
}
function parseLhbRows(body) {
  var _a2;
  const payload = body;
  const rows = Array.isArray((_a2 = payload == null ? void 0 : payload.result) == null ? void 0 : _a2.data) ? payload.result.data : [];
  return rows.map((r) => ({
    tradeDate: ymd(r.TRADE_DATE),
    changeRate: num(r.CHANGE_RATE),
    netAmt: num(r.BILLBOARD_NET_AMT),
    buyAmt: num(r.BILLBOARD_BUY_AMT),
    sellAmt: num(r.BILLBOARD_SELL_AMT),
    explain: String(r.EXPLAIN ?? "").trim(),
    reason: String(r.EXPLANATION ?? "").trim(),
    d1Chg: num(r.D1_CLOSE_ADJCHRATE),
    d5Chg: num(r.D5_CLOSE_ADJCHRATE)
  })).filter((r) => r.tradeDate);
}
function parseBlockTradeRows(body) {
  var _a2;
  const payload = body;
  const rows = Array.isArray((_a2 = payload == null ? void 0 : payload.result) == null ? void 0 : _a2.data) ? payload.result.data : [];
  return rows.map((r) => ({
    tradeDate: ymd(r.TRADE_DATE),
    dealPrice: num(r.DEAL_PRICE),
    premiumRatio: num(r.PREMIUM_RATIO),
    dealVolume: num(r.DEAL_VOLUME),
    dealAmt: num(r.DEAL_AMT),
    buyerName: String(r.BUYER_NAME ?? "").trim(),
    sellerName: String(r.SELLER_NAME ?? "").trim()
  })).filter((r) => r.tradeDate);
}
function parseFundFlowHistory(body) {
  const rows = Array.isArray(body) ? body : [];
  const out = [];
  for (const r of rows) {
    const date = String(r.opendate ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const huge = num(r.r0_net);
    const big = num(r.r1_net);
    if (huge === null || big === null) continue;
    const ratio = num(r.changeratio);
    out.push({
      date,
      mainIn: huge + big,
      bigIn: big,
      hugeIn: huge,
      close: num(r.trade),
      changeRate: ratio !== null ? ratio * 100 : null
    });
  }
  return out.reverse();
}
function sumMainIn(flows, lastN) {
  if (flows.length === 0) return null;
  return flows.slice(-lastN).reduce((sum, f) => sum + f.mainIn, 0);
}
function evaluateBigMoney(code, lhb, trades, flows) {
  const lhbRecent = lhb.filter((r) => daysAgo(r.tradeDate) <= BIG_MONEY_WINDOW_DAYS);
  const lhbNet60d = lhbRecent.reduce((sum, r) => sum + (r.netAmt ?? 0), 0);
  const tradesRecent = trades.filter((r) => daysAgo(r.tradeDate) <= BIG_MONEY_WINDOW_DAYS);
  const blockAmt60d = tradesRecent.reduce((sum, r) => sum + (r.dealAmt ?? 0), 0);
  const blockPremiumAmt60d = tradesRecent.filter((r) => (r.premiumRatio ?? -1) >= 0).reduce((sum, r) => sum + (r.dealAmt ?? 0), 0);
  const mainIn5d = sumMainIn(flows, 5);
  const mainIn20d = sumMainIn(flows, 20);
  const lhbHit = lhbNet60d > 0;
  const blockHit = blockPremiumAmt60d > 0;
  const flowHit = (mainIn20d ?? 0) > 0;
  const bigBuySignal = lhbHit || blockHit || flowHit;
  const bits = [];
  if (lhbRecent.length) {
    bits.push(`近${BIG_MONEY_WINDOW_DAYS}天龙虎榜上榜${lhbRecent.length}次、净买${fmtAmt(lhbNet60d)}`);
  } else {
    bits.push(`近${BIG_MONEY_WINDOW_DAYS}天无龙虎榜记录${lhb.length ? `（最近一次 ${lhb[0].tradeDate}）` : ""}`);
  }
  if (tradesRecent.length) {
    bits.push(
      `大宗交易${tradesRecent.length}笔共${fmtAmt(blockAmt60d)}${blockPremiumAmt60d > 0 ? `（平价/溢价${fmtAmt(blockPremiumAmt60d)}）` : "（全部折价）"}`
    );
  } else {
    bits.push(`近${BIG_MONEY_WINDOW_DAYS}天无大宗交易${trades.length ? `（最近一次 ${trades[0].tradeDate}）` : ""}`);
  }
  bits.push(`近5日主力净流入${fmtAmt(mainIn5d)}、近20日${fmtAmt(mainIn20d)}（新浪口径）`);
  const why = [lhbHit ? "龙虎榜净买" : "", blockHit ? "大宗溢价成交" : "", flowHit ? "近20日主力净流入" : ""].filter(Boolean);
  return {
    code,
    lhb,
    blockTrades: trades,
    flows,
    lhbNet60d,
    blockAmt60d,
    blockPremiumAmt60d,
    mainIn5d,
    mainIn20d,
    bigBuySignal,
    summary: bigBuySignal ? `有大客户大手笔买入迹象：${why.join("、")}` : "近期未见大手笔买入信号（三大来源均无净买入）"
  };
}
const FETCH_HEADERS = {
  "User-Agent": "Mozilla/5.0",
  Referer: "https://data.eastmoney.com/"
};
const SINA_FETCH_HEADERS = {
  "User-Agent": "Mozilla/5.0",
  Referer: "https://finance.sina.com.cn/"
};
async function fetchJson(url, headers = FETCH_HEADERS) {
  const resp = await fetch(url, { headers });
  if (!resp.ok) throw new Error(`接口返回 ${resp.status}`);
  return resp.json();
}
async function fetchBigMoney(code, viaProxy) {
  const trimmed = code.trim();
  if (!/^\d{6}$/.test(trimmed)) {
    return {
      ...evaluateBigMoney(trimmed, [], [], []),
      summary: "股票代码无效",
      error: "股票代码无效"
    };
  }
  const key = `bigmoney:${"d"}:${trimmed}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  const [lhbBody, tradeBody, flowBody] = await Promise.all([
    fetchJson(lhbUrl(trimmed)).catch(() => null),
    fetchJson(blockTradeUrl(trimmed)).catch(() => null),
    fetchJson(fundFlowUrl(trimmed), SINA_FETCH_HEADERS).catch(() => null)
  ]);
  const lhb = lhbBody ? parseLhbRows(lhbBody) : [];
  const trades = tradeBody ? parseBlockTradeRows(tradeBody) : [];
  const flows = flowBody ? parseFundFlowHistory(flowBody) : [];
  const result = evaluateBigMoney(trimmed, lhb, trades, flows);
  if (!lhbBody || !tradeBody || !flowBody) {
    const failed = [];
    if (!lhbBody) failed.push("龙虎榜");
    if (!tradeBody) failed.push("大宗交易");
    if (!flowBody) failed.push("资金流");
    result.error = `${failed.join("、")}数据加载失败`;
  }
  return cacheSet(key, result);
}
function fetchBigMoneyDirect(code) {
  return fetchBigMoney(code);
}
const ROOT_TAB_IDS = [
  "chat",
  "chatLite",
  "workflowHall",
  "aiWorkflow",
  "modelingWorkflow",
  "chili3d",
  "feudal3d",
  "simpleRobot",
  "radarTeach",
  "endfield",
  "assemblyBom",
  "partDrawing",
  "customBlankingBom",
  "partDrawingDimensions",
  "drawingTolerance",
  "benddimVisuals",
  "mateAnnotation",
  "mateFaceVisual",
  "topologyRegistry",
  "partFaceAnnotation",
  "vectorLabels",
  "dimensionChange",
  "partVersionTree",
  "knowledgeGraph",
  "aiMemory",
  "codeChatMemory",
  "todoTask",
  "dailySchedule",
  "planCards",
  "planQuota",
  "extraPartList",
  "pcMonitor",
  "fleetMachines",
  "tStartupLog",
  "gitLog",
  "diary",
  "ttsAudio",
  "yesterdayReview",
  "arxivReader",
  "ehentai",
  "hinaStory",
  "imageVector",
  "orders",
  "partInventory",
  "manualMaterialPrep",
  "materialPrepCalc",
  "insertMachine",
  "pythonCommands",
  "shellCommands",
  "cadCommands",
  "cadAnnotation",
  "calculationCommands",
  "about",
  "deepseekSettings",
  "modelSettings",
  "generalSettings",
  "stock",
  "supervisorAgent",
  "sketch",
  "kaoyanMath",
  "kaoyanEnglish",
  "kaoyanMechanical",
  "musicRoom",
  "aiMonitor"
];
const ROOT_TAB_LABELS = {
  chat: "AI 对话",
  chatLite: "AI 聊天",
  workflowHall: "流程大厅",
  aiWorkflow: "AI 工作流程",
  modelingWorkflow: "建模工作流",
  chili3d: "Chili3D",
  feudal3d: "Feudal3D",
  simpleRobot: "简易机器人",
  radarTeach: "雷达避让",
  endfield: "我的空间",
  assemblyBom: "装配体 BOM",
  partDrawing: "零件出图状态",
  customBlankingBom: "自选下料（导出BOM）",
  partDrawingDimensions: "出图尺寸记录",
  drawingTolerance: "公差记录",
  benddimVisuals: "可视化",
  mateAnnotation: "配合模板",
  mateFaceVisual: "配合面核对",
  topologyRegistry: "拓扑零件库",
  partFaceAnnotation: "零件面标注",
  vectorLabels: "向量标注库",
  dimensionChange: "尺寸变更规则",
  partVersionTree: "零件版本树",
  knowledgeGraph: "设计笔记图谱",
  aiMemory: "AI 记忆库",
  codeChatMemory: "代码对话记忆",
  todoTask: "待做任务",
  dailySchedule: "日程表",
  planCards: "订阅套餐",
  planQuota: "用量查询",
  extraPartList: "多做零件清单",
  pcMonitor: "电脑监控",
  fleetMachines: "电脑状态",
  tStartupLog: "启动日志",
  gitLog: "Git 记录",
  diary: "日记",
  ttsAudio: "语音试听",
  yesterdayReview: "昨日复盘",
  arxivReader: "arXiv 阅读",
  ehentai: "E-Hentai",
  hinaStory: "日奈剧情演绎",
  imageVector: "图片向量库",
  orders: "订单管理",
  partInventory: "零件库存",
  manualMaterialPrep: "手动备料",
  materialPrepCalc: "备料计算",
  insertMachine: "插入整机",
  pythonCommands: "Python 命令",
  shellCommands: "Shell 命令",
  cadCommands: "CAD 命令",
  cadAnnotation: "CAD 几何标注",
  calculationCommands: "计算命令",
  deepseekSettings: "DeepSeek 设置",
  modelSettings: "模型设置",
  generalSettings: "通用设置",
  about: "关于",
  stock: "股票行情",
  supervisorAgent: "监督代理",
  sketch: "手绘",
  kaoyanMath: "考研数学一",
  kaoyanEnglish: "考研英语一",
  kaoyanMechanical: "考研机械设计基础",
  musicRoom: "B站听歌",
  aiMonitor: "AI 监控室"
};
function groupAllTabs(group) {
  var _a2;
  if (!((_a2 = group.sections) == null ? void 0 : _a2.length)) return group.tabs;
  return [...group.tabs, ...group.sections.flatMap((s) => s.tabs)];
}
const ROOT_NAV_ITEMS = [
  {
    kind: "group",
    id: "all",
    label: "菜单",
    tabs: [],
    sections: [
      {
        label: "常用",
        tabs: [
          "chat",
          "chatLite",
          "sketch",
          "todoTask",
          "dailySchedule",
          "planCards",
          "planQuota",
          "partDrawing",
          "customBlankingBom",
          "partDrawingDimensions",
          "drawingTolerance",
          "benddimVisuals"
        ],
        links: [
          {
            id: "dsh-web",
            label: "DeepSeek Harness",
            title: "打开 http://127.0.0.1:3080；服务未启动时先启动再打开"
          }
        ]
      },
      { label: "学习", tabs: ["musicRoom", "aiMonitor"] },
      {
        label: "工作流",
        tabs: ["workflowHall", "aiWorkflow", "modelingWorkflow", "chili3d", "feudal3d", "simpleRobot", "radarTeach", "endfield"]
      },
      {
        label: "零件",
        tabs: [
          "extraPartList",
          "assemblyBom",
          "mateAnnotation",
          "mateFaceVisual",
          "partVersionTree",
          "partInventory",
          "manualMaterialPrep",
          "materialPrepCalc",
          "insertMachine",
          "orders"
        ]
      },
      { label: "监控", tabs: ["pcMonitor", "fleetMachines", "tStartupLog", "gitLog", "supervisorAgent"] },
      { label: "行情", tabs: ["stock"] },
      { label: "语音", tabs: ["ttsAudio"] },
      {
        label: "知识库",
        tabs: [
          "diary",
          "yesterdayReview",
          "arxivReader",
          "ehentai",
          "hinaStory",
          "topologyRegistry",
          "partFaceAnnotation",
          "vectorLabels",
          "dimensionChange",
          "knowledgeGraph",
          "aiMemory",
          "codeChatMemory",
          "imageVector",
          "kaoyanMath",
          "kaoyanEnglish",
          "kaoyanMechanical"
        ]
      },
      {
        label: "命令",
        tabs: [
          "pythonCommands",
          "shellCommands",
          "cadCommands",
          "cadAnnotation",
          "calculationCommands"
        ]
      },
      {
        label: "设置",
        tabs: ["generalSettings", "modelSettings", "deepseekSettings", "about"]
      }
    ]
  }
];
function collectNavTabIds() {
  const seen = /* @__PURE__ */ new Set();
  for (const item of ROOT_NAV_ITEMS) {
    if (item.kind === "tab") {
      seen.add(item.id);
    } else {
      for (const id of groupAllTabs(item)) seen.add(id);
    }
  }
  return seen;
}
const NAV_TAB_IDS = collectNavTabIds();
for (const id of ROOT_TAB_IDS) {
  if (!NAV_TAB_IDS.has(id)) {
    console.warn(`[rootTabs] 页面「${id}」未放入 ROOT_NAV_ITEMS，顶部导航会找不到它`);
  }
}
function isRootTab(value) {
  return ROOT_TAB_IDS.includes(value);
}
const SHELL_COMMAND_ROWS = [
  {
    id: "sw-plugin-hot-reload",
    label: "SW插件: 编译并热重载",
    description: "dotnet build sw_plugin → deploy core slot → Loader 热重载（不经 VS Code 调试器）",
    kind: "oneshot",
    launchConfig: "SW插件: 编译并热重载"
  },
  {
    id: "sw-plugin-hot-reload-skip-build",
    label: "SW插件: 热重载（deploy staging，不编译）",
    description: "从 hotreload_staging 部署 slot 并触发 reload（已有编译产物时使用）",
    kind: "oneshot",
    launchConfig: "SW插件: 热重载（deploy staging，不编译）"
  },
  {
    id: "sw-plugin-bridge-reload",
    label: "SW插件: 桥接触发 reload_plugin",
    description: "HTTP 8789 reload_plugin；桥不可达时写 reload.request 由 Loader 拾取",
    kind: "oneshot",
    launchConfig: "SW插件: 桥接触发 reload_plugin"
  },
  {
    id: "launch-solidworks",
    label: "打开 SolidWorks",
    description: "启动 SLDWORKS.exe（如已运行则直接返回 PID）",
    kind: "oneshot",
    launchConfig: "打开 SolidWorks"
  },
  {
    id: "launch-autocad",
    label: "打开 AutoCAD",
    description: "启动 acad.exe（如已运行则直接返回 PID）",
    kind: "oneshot",
    launchConfig: "打开 AutoCAD"
  },
  {
    id: "launch-caxa",
    label: "打开 CAXA",
    description: "启动 CDRAFT_M.exe 并等待命令桥就绪（如已运行则直接返回）",
    kind: "oneshot",
    launchConfig: "打开 CAXA"
  },
  {
    id: "compile-sw-plugin",
    label: "编译 SW 插件",
    description: "dotnet build csharp_sw/sw_plugin/sw_plugin.csproj -c Debug（输出到 hotreload_staging，PostBuild 自动部署+热重载）",
    kind: "oneshot",
    launchConfig: "编译 SW 插件"
  },
  {
    id: "compile-cad-plugin",
    label: "编译 CAD 插件",
    description: "dotnet build csharp_cad/cad_plugin/cad_plugin.csproj -c Debug",
    kind: "oneshot",
    launchConfig: "编译 CAD 插件"
  },
  {
    id: "compile-caxa-plugin",
    label: "编译 CAXA 插件",
    description: "自动查找 MSBuild，编译 Debug-VS2026|x64，并检查输出 x64/Debug-VS2026/mycaxa.crx",
    kind: "oneshot",
    launchConfig: "编译 CAXA 插件"
  },
  {
    id: "register-cad-plugin",
    label: "注册 CAD 插件",
    description: "把 cad_loader.dll 写入所有已装 AutoCAD 版本的 HKLM 注册表 Applications\\mycad（自动提权，需 UAC）",
    kind: "oneshot",
    launchConfig: "注册 CAD 插件"
  },
  {
    id: "register-sw-plugin",
    label: "注册 SW 插件",
    description: "编译最新 Loader+core → 清掉旧备份 CodeBase → RegAsm 仓库 DLL → 启动或重启 SolidWorks 加载（需 UAC）",
    kind: "oneshot",
    launchConfig: "注册 SW 插件"
  },
  {
    id: "register-caxa-plugin",
    label: "注册 CAXA 插件",
    description: "编译 mycaxa.crx → 部署 caxa_loader core 槽 → 触发 reload（首次需在 CAXA 命令行 CRXLOAD caxa_loader.crx）",
    kind: "oneshot",
    launchConfig: "注册 CAXA 插件"
  },
  {
    id: "git-commit-push",
    label: "Git: commit a & push",
    description: "git add -A → git commit -m a → git push（工作区根目录，与 launch.json 一致）",
    kind: "oneshot",
    launchConfig: "Git: commit a & push"
  },
  {
    id: "lca-jupyter-notebook",
    label: "LCA: Jupyter Notebook",
    description: "在 otherpeople_code/langchain-academy-main/lc-academy-env 虚拟环境中启动 python -m notebook",
    kind: "detached",
    launchConfig: "LCA: Jupyter Notebook"
  },
  {
    id: "slot-viz-render",
    label: "渲染: 方管插槽可视化",
    description: "python render_slot_viz.py → slot_visualization.png（先用插件桥跑一次 slot 逻辑生成 JSON）",
    kind: "oneshot",
    launchConfig: "渲染: 方管插槽可视化"
  }
];
const BOM_WORKFLOW_DEFAULT_DB = "E:\\my_data\\bom_workflow.db";
const PRODUCTION_STATUS_DEFAULT = "未提交";
const SHEET_METAL_PRODUCTION_STATUSES = [
  "未提交",
  "已下料折弯",
  "已喷漆入库"
];
const PURCHASED_PRODUCTION_STATUSES = ["未提交", "已提交", "已入库"];
const PIPE_PRODUCTION_STATUSES = [
  "未提交",
  "已提交",
  "已焊接",
  "已喷漆入库"
];
function shouldAppendProductionStatusLog(previousStatus, nextStatus, options) {
  const prev = (previousStatus ?? "").trim();
  const next = (nextStatus ?? "").trim();
  if (!next || prev === next) {
    return false;
  }
  if (!prev && next === PRODUCTION_STATUS_DEFAULT) {
    return false;
  }
  return true;
}
const PRODUCTION_CATEGORY_ORDER = [
  "钣金",
  "方管",
  "机加",
  "外购",
  "喷漆",
  "焊接件",
  "装配体",
  "组合件",
  "其他"
];
function productionCategoryRank(categoryGroup) {
  const c = (categoryGroup ?? "").trim();
  const idx = PRODUCTION_CATEGORY_ORDER.findIndex(
    (x) => x.toLowerCase() === c.toLowerCase()
  );
  return idx >= 0 ? idx : PRODUCTION_CATEGORY_ORDER.length;
}
function compareSpecDimension(a, b) {
  var _a2, _b;
  const da = (a ?? "").trim();
  const db = (b ?? "").trim();
  if (!da && !db) return 0;
  if (!da) return 1;
  if (!db) return -1;
  const numsA = ((_a2 = da.match(/-?\d+(?:\.\d+)?/g)) == null ? void 0 : _a2.map(Number)) ?? [];
  const numsB = ((_b = db.match(/-?\d+(?:\.\d+)?/g)) == null ? void 0 : _b.map(Number)) ?? [];
  const n = Math.max(numsA.length, numsB.length);
  for (let i = 0; i < n; i++) {
    const xa = numsA[i];
    const xb = numsB[i];
    if (xa === void 0 && xb === void 0) break;
    if (xa === void 0) return -1;
    if (xb === void 0) return 1;
    if (xa !== xb) return xa - xb;
  }
  return da.localeCompare(db, "zh-CN", { numeric: true, sensitivity: "base" });
}
function productionStatusOptions(categoryGroup) {
  const c = (categoryGroup ?? "").trim();
  if (c === "钣金") return SHEET_METAL_PRODUCTION_STATUSES;
  if (c === "方管") return PIPE_PRODUCTION_STATUSES;
  if (c === "外购") return PURCHASED_PRODUCTION_STATUSES;
  return PURCHASED_PRODUCTION_STATUSES;
}
function defaultProductionStatus(_categoryGroup) {
  return PRODUCTION_STATUS_DEFAULT;
}
function finalProductionStatus(categoryGroup) {
  const c = (categoryGroup ?? "").trim();
  if (c === "钣金" || c === "方管") return "已喷漆入库";
  if (c === "外购") return "已入库";
  return "已入库";
}
function coerceProductionStatus(categoryGroup, raw) {
  const text = (raw ?? "").trim();
  const options = productionStatusOptions(categoryGroup);
  if (text && options.includes(text)) {
    return text;
  }
  return defaultProductionStatus();
}
function productionStatusRank(categoryGroup, status) {
  const options = productionStatusOptions(categoryGroup);
  const idx = options.indexOf(coerceProductionStatus(categoryGroup, status));
  return idx >= 0 ? idx : options.length;
}
function isProductionComplete(categoryGroup, status) {
  return coerceProductionStatus(categoryGroup, status) === finalProductionStatus(categoryGroup);
}
function migrateLegacyIsProduced(categoryGroup, isProduced) {
  return isProduced ? finalProductionStatus(categoryGroup) : defaultProductionStatus();
}
function sortBomWorkflowItems(items) {
  return [...items].sort((a, b) => {
    const cat = productionCategoryRank(a.categoryGroup) - productionCategoryRank(b.categoryGroup);
    if (cat !== 0) return cat;
    const status = productionStatusRank(a.categoryGroup, a.productionStatus) - productionStatusRank(b.categoryGroup, b.productionStatus);
    if (status !== 0) return status;
    return a.partName.localeCompare(b.partName, "zh-CN");
  });
}
function mapExcelCategoryToGroup(raw, exportType) {
  const t = (raw ?? "").trim();
  if (t) {
    if (t.includes("钣金")) return "钣金";
    if (t.includes("管件") || t.includes("方管")) return "方管";
    if (t.includes("机加")) return "机加";
    if (t.includes("外购")) return "外购";
    if (t.includes("组合") || t.includes("装配")) return "装配体";
    return t;
  }
  const et = (exportType ?? "").trim();
  if (et === "喷漆" || et === "装配体层级表") return "喷漆";
  if (et.includes("钣金")) return "钣金";
  if (et.includes("管件") || et.includes("方管")) return "方管";
  if (et.includes("机加")) return "机加";
  return "其他";
}
function normalizeHeader(cell) {
  return (cell ?? "").trim().replace(/\s+/g, "");
}
function isPartNameHeader(cell) {
  const h = normalizeHeader(cell);
  return h === "零件号" || h === "零件名称" || h === "零件名";
}
function isMachineNameHeader(cell) {
  const h = normalizeHeader(cell);
  return h === "整机名称" || h === "整机名" || h === "机型名称";
}
function findHeaderRowIndex(matrix) {
  for (let i = 0; i < Math.min(matrix.length, 8); i++) {
    const row = matrix[i] ?? [];
    if (row.some((cell) => isPartNameHeader(cell) || isMachineNameHeader(cell))) {
      return i;
    }
  }
  return 0;
}
function columnIndex(headers, candidates) {
  for (let i = 0; i < headers.length; i++) {
    const h = normalizeHeader(headers[i] ?? "");
    for (const c of candidates) {
      if (h === normalizeHeader(c) || h.includes(normalizeHeader(c))) {
        return i;
      }
    }
  }
  return -1;
}
function parseQuantity(text) {
  const n = Math.floor(Number(String(text ?? "").trim()));
  return Number.isFinite(n) && n > 0 ? n : 1;
}
function cellAt(row, index) {
  if (index < 0) return "";
  return String(row[index] ?? "").trim();
}
function parseBomExcelMatrix(matrix, exportType) {
  if (matrix.length === 0) {
    return { assemblyDisplayName: "", headerRowIndex: -1, rows: [], kind: "empty" };
  }
  const headerRowIndex = findHeaderRowIndex(matrix);
  const headers = matrix[headerRowIndex] ?? [];
  const partCol = columnIndex(headers, ["零件号", "零件名称", "零件名"]);
  const machineCol = columnIndex(headers, ["整机名称", "整机名", "机型名称"]);
  if (partCol < 0 && machineCol >= 0) {
    const qtyCol2 = columnIndex(headers, ["套数", "数量", "总数"]);
    const dimCol2 = columnIndex(headers, ["尺寸", "规格尺寸", "展开尺寸"]);
    const catCol2 = columnIndex(headers, ["类别", "类型", "生产类型"]);
    const paintStatusCol2 = columnIndex(headers, ["喷漆/非喷漆", "喷漆状态"]);
    const paintColorCol2 = columnIndex(headers, ["喷漆颜色", "颜色"]);
    let assemblyDisplayName2 = "";
    if (headerRowIndex > 0) {
      const titleRow = matrix[headerRowIndex - 1] ?? [];
      assemblyDisplayName2 = cellAt(titleRow, 0) || titleRow.find((c) => c.trim()) || "";
    }
    const rows2 = [];
    for (let r = headerRowIndex + 1; r < matrix.length; r++) {
      const row = matrix[r] ?? [];
      if (row.every((c) => !String(c ?? "").trim())) continue;
      const machineName = cellAt(row, machineCol);
      if (!machineName || isMachineNameHeader(machineName)) continue;
      rows2.push({
        partName: machineName,
        quantity: qtyCol2 >= 0 ? parseQuantity(cellAt(row, qtyCol2)) : 1,
        dimension: dimCol2 >= 0 ? cellAt(row, dimCol2) : "",
        categoryGroup: catCol2 >= 0 ? mapExcelCategoryToGroup(cellAt(row, catCol2), exportType) || "目录" : "目录",
        paintStatus: paintStatusCol2 >= 0 ? cellAt(row, paintStatusCol2) : "",
        paintColor: paintColorCol2 >= 0 ? cellAt(row, paintColorCol2) : ""
      });
    }
    return { assemblyDisplayName: assemblyDisplayName2, headerRowIndex, rows: rows2, kind: "目录" };
  }
  if (partCol < 0) {
    return { assemblyDisplayName: "", headerRowIndex: -1, rows: [], kind: "empty" };
  }
  const qtyCol = columnIndex(headers, ["数量", "总数"]);
  const dimCol = columnIndex(headers, ["尺寸", "规格尺寸", "展开尺寸"]);
  const catCol = columnIndex(headers, ["类别", "生产类型"]);
  const paintStatusCol = columnIndex(headers, ["喷漆/非喷漆", "喷漆状态"]);
  const paintColorCol = columnIndex(headers, ["喷漆颜色", "颜色"]);
  let assemblyDisplayName = "";
  if (headerRowIndex > 0) {
    const titleRow = matrix[headerRowIndex - 1] ?? [];
    assemblyDisplayName = cellAt(titleRow, 0) || titleRow.find((c) => c.trim()) || "";
  }
  const rows = [];
  for (let r = headerRowIndex + 1; r < matrix.length; r++) {
    const row = matrix[r] ?? [];
    if (row.every((c) => !String(c ?? "").trim())) {
      continue;
    }
    const partName = cellAt(row, partCol);
    if (!partName || isPartNameHeader(partName)) {
      continue;
    }
    rows.push({
      partName,
      quantity: qtyCol >= 0 ? parseQuantity(cellAt(row, qtyCol)) : parseQuantity(cellAt(row, 2)),
      dimension: dimCol >= 0 ? cellAt(row, dimCol) : "",
      categoryGroup: mapExcelCategoryToGroup(
        catCol >= 0 ? cellAt(row, catCol) : "",
        exportType
      ),
      paintStatus: paintStatusCol >= 0 ? cellAt(row, paintStatusCol) : "",
      paintColor: paintColorCol >= 0 ? cellAt(row, paintColorCol) : ""
    });
  }
  return { assemblyDisplayName, headerRowIndex, rows, kind: "parts" };
}
function parsedRowsToWorkflowItems(exportId, parsed, existingStatuses) {
  return parsed.map((row, index) => {
    const section = String(row.sectionName ?? "").trim();
    const key = `${section}\0${row.partName.trim().toLowerCase()}\0${row.categoryGroup.trim().toLowerCase()}`;
    const legacyKey = `${row.partName.trim().toLowerCase()}\0${row.categoryGroup.trim().toLowerCase()}`;
    const preserved = existingStatuses.get(key) ?? existingStatuses.get(legacyKey);
    return {
      id: 0,
      exportId,
      rowIndex: index,
      partName: row.partName,
      quantity: row.quantity,
      dimension: row.dimension,
      categoryGroup: row.categoryGroup,
      paintStatus: row.paintStatus,
      paintColor: row.paintColor,
      productionStatus: preserved ?? defaultProductionStatus(row.categoryGroup),
      sectionName: section || void 0,
      statusHistory: []
    };
  });
}
const ORDER_SCOPE_PATH_MARKERS = ["订单", "散件", "打包机"];
function isOrderScopeAnchorSegment(segment) {
  const seg = String(segment ?? "");
  return ORDER_SCOPE_PATH_MARKERS.some((marker) => seg === marker || seg.includes(marker));
}
function isOrderScopedAbsolutePath(fullPath) {
  const p = String(fullPath ?? "").trim();
  if (!p) return false;
  return ORDER_SCOPE_PATH_MARKERS.some((marker) => p.includes(marker));
}
function resolveOrderFolderFromAbsolutePath(fullPath) {
  const raw = String(fullPath ?? "").trim();
  if (!isOrderScopedAbsolutePath(raw)) return null;
  const sep = raw.includes("\\") ? "\\" : "/";
  const parts = raw.replace(/[/\\]+$/, "").split(/[/\\]/).filter(Boolean);
  if (!parts.length) return null;
  for (let i = 0; i < parts.length; i++) {
    if (!isOrderScopeAnchorSegment(parts[i])) continue;
    if (i + 1 < parts.length) {
      return parts.slice(0, i + 2).join(sep);
    }
    return parts.slice(0, i + 1).join(sep);
  }
  return null;
}
function resolveOrderFolderForPartPaths(filePath, assemblyPath) {
  return resolveOrderFolderFromAbsolutePath(filePath) ?? (assemblyPath ? resolveOrderFolderFromAbsolutePath(assemblyPath) : null);
}
function isOrderScopedPartPaths(filePath, assemblyPath) {
  return isOrderScopedAbsolutePath(filePath) || isOrderScopedAbsolutePath(assemblyPath ?? "");
}
const PLUGIN_APPDATA_SUBDIR = "SolidWorksAddinStudy";
const PART_DRAWING_STATUS_LATEST_FILENAME = "part_drawing_status_latest.json";
function buildPartDrawingStatusLatestJsonFullPath(appDataDir) {
  const trimmed = (appDataDir ?? "").trim().replace(/[/\\]+$/, "");
  if (!trimmed) {
    return `${PLUGIN_APPDATA_SUBDIR}\\${PART_DRAWING_STATUS_LATEST_FILENAME}`;
  }
  return `${trimmed}\\${PLUGIN_APPDATA_SUBDIR}\\${PART_DRAWING_STATUS_LATEST_FILENAME}`;
}
const T0 = performance.timeOrigin;
function startupSeconds() {
  return (Date.now() - T0) / 1e3;
}
function startupTimingLogFile() {
  return path.join(app.getPath("userData"), "startup-timing.log");
}
function markStartup(step, detail = "") {
  const t = startupSeconds();
  console.log(`[startup-timing] main:${step} +${t.toFixed(2)}s${detail ? ` ${detail}` : ""}`);
  try {
    const file = startupTimingLogFile();
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, `${(/* @__PURE__ */ new Date()).toISOString()} main:${step} +${t.toFixed(2)}s${detail ? ` ${detail}` : ""}
`);
  } catch {
  }
}
function appendRendererTiming(message) {
  try {
    appendFileSync(startupTimingLogFile(), `${(/* @__PURE__ */ new Date()).toISOString()} ${message.trim()}
`);
  } catch {
  }
}
const __dirname$1 = path.dirname(fileURLToPath(import.meta.url));
const require$1 = createRequire(import.meta.url);
const ExcelJSWorkbook = require$1("exceljs").Workbook;
const execFileAsync = promisify(execFile);
process.env.APP_ROOT = path.join(__dirname$1, "..");
const SW_DATA_DIR = ((_a = process.env.SW_DATA_DIR) == null ? void 0 : _a.trim()) || "E:\\my_data";
const PART_DRAWING_DIMENSION_DEFAULT_DB = path.join(SW_DATA_DIR, "part_drawing_dimensions.db");
const PAINTED_PARTS_VECTOR_DEFAULT_DB = path.join(SW_DATA_DIR, "painted_parts_vector.db");
const ASSEMBLY_REFRESH_RECORD_DEFAULT_DB = path.join(SW_DATA_DIR, "assembly_refresh_records.db");
const TODO_TASKS_DEFAULT_DB = path.join(SW_DATA_DIR, "todo_tasks.db");
const EXTRA_PART_ITEMS_DEFAULT_DB = path.join(SW_DATA_DIR, "extra_part_items.db");
const TOPOLOGY_LABELS_DEFAULT_DB = path.join(SW_DATA_DIR, "topology_labels.db");
const CAD_GEOMETRY_PATTERNS_DEFAULT_DB = path.join(SW_DATA_DIR, "cad_geometry_patterns.db");
const SHEET_METAL_CARBON_DENSITY_KG_PER_MM3 = 7.85 / 1e6;
const SHEET_METAL_STAINLESS_DENSITY_KG_PER_MM3 = 7.93 / 1e6;
function formatSheetMetalMassKgDisplay(options) {
  const quantity = Math.max(1, Math.floor(options.quantity || 1));
  const thicknessMm = options.thicknessMm ?? 0;
  const surfaceArea = options.surfaceArea ?? 0;
  if (quantity <= 0 || thicknessMm <= 0 || surfaceArea <= 0) {
    return "";
  }
  const density = options.isStainless ? SHEET_METAL_STAINLESS_DENSITY_KG_PER_MM3 : SHEET_METAL_CARBON_DENSITY_KG_PER_MM3;
  const totalKg = quantity * thicknessMm * surfaceArea * density;
  return totalKg > 0 ? totalKg.toFixed(2) : "";
}
function formatPartDrawingPaintDisplay(row) {
  const color = String(row.paintColor ?? "").trim();
  if (color) {
    return color;
  }
  return row.isPainted ? "喷漆" : "";
}
function extractDocumentNameFromPath(filePath) {
  const base = path.basename(filePath.trim());
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}
async function loadPaintedDocumentNameSet() {
  const dbPath = PAINTED_PARTS_VECTOR_DEFAULT_DB;
  if (!existsSync(dbPath)) {
    return /* @__PURE__ */ new Set();
  }
  try {
    const SQL = await loadSqlJs();
    const fileBuffer = readFileSync(dbPath);
    const db = new SQL.Database(fileBuffer);
    try {
      const result = db.exec("SELECT document_name FROM painted_parts");
      const names = /* @__PURE__ */ new Set();
      if (result.length > 0) {
        for (const row of result[0].values) {
          const name = String(row[0] ?? "").trim();
          if (name) {
            names.add(name.toLowerCase());
          }
        }
      }
      return names;
    } finally {
      db.close();
    }
  } catch {
    return /* @__PURE__ */ new Set();
  }
}
function enrichPartDrawingRowsWithPaintVectorStore(rows, paintedNames) {
  if (paintedNames.size === 0) {
    return;
  }
  for (const row of rows) {
    if (row.isPainted) {
      continue;
    }
    const lookup = (row.partPath || row.partName || "").trim();
    if (!lookup) {
      continue;
    }
    const docName = extractDocumentNameFromPath(lookup).toLowerCase();
    if (docName && paintedNames.has(docName)) {
      row.isPainted = true;
    }
  }
}
let sqlJsInitPromise = null;
async function loadSqlJsModule() {
  const initSqlJs = require$1("sql.js");
  const root = process.env.APP_ROOT ?? path.join(__dirname$1, "..");
  const wasmPath = path.join(root, "node_modules", "sql.js", "dist", "sql-wasm.wasm");
  return initSqlJs({ locateFile: () => wasmPath });
}
async function loadSqlJs() {
  if (!sqlJsInitPromise) {
    sqlJsInitPromise = loadSqlJsModule();
  }
  return sqlJsInitPromise;
}
function partDrawingDbColumnExists(db, columnName) {
  var _a2, _b;
  const safeName = columnName.replace(/'/g, "''");
  const result = db.exec(
    `SELECT COUNT(*) FROM pragma_table_info('part_drawing_dimensions') WHERE name='${safeName}'`
  );
  const count = (_b = (_a2 = result[0]) == null ? void 0 : _a2.values[0]) == null ? void 0 : _b[0];
  return Number(count) > 0;
}
function partDrawingDbIndexExists(db, indexName) {
  var _a2, _b;
  const safeName = indexName.replace(/'/g, "''");
  const result = db.exec(
    `SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='${safeName}'`
  );
  const count = (_b = (_a2 = result[0]) == null ? void 0 : _a2.values[0]) == null ? void 0 : _b[0];
  return Number(count) > 0;
}
function dedupePartDrawingDimensionsByFilePath(db) {
  var _a2, _b, _c, _d;
  const before = db.exec("SELECT COUNT(*) FROM part_drawing_dimensions");
  const countBefore = Number(((_b = (_a2 = before[0]) == null ? void 0 : _a2.values[0]) == null ? void 0 : _b[0]) ?? 0);
  db.run(`
    DELETE FROM part_drawing_dimensions
    WHERE id NOT IN (
      SELECT MAX(id) FROM part_drawing_dimensions GROUP BY file_path
    )`);
  const after = db.exec("SELECT COUNT(*) FROM part_drawing_dimensions");
  const countAfter = Number(((_d = (_c = after[0]) == null ? void 0 : _c.values[0]) == null ? void 0 : _d[0]) ?? 0);
  return countAfter < countBefore;
}
function ensurePartDrawingDimensionSchema(db) {
  let modified = false;
  if (!partDrawingDbColumnExists(db, "assembly_path")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN assembly_path TEXT");
    modified = true;
  }
  if (!partDrawingDbColumnExists(db, "thickness_mm")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN thickness_mm REAL");
    modified = true;
  }
  if (!partDrawingDbColumnExists(db, "is_stainless")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN is_stainless INTEGER NOT NULL DEFAULT 0");
    modified = true;
  }
  if (!partDrawingDbColumnExists(db, "material_display")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN material_display TEXT");
    modified = true;
  }
  if (!partDrawingDbColumnExists(db, "is_cut")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN is_cut INTEGER NOT NULL DEFAULT 0");
    modified = true;
  }
  if (!partDrawingDbColumnExists(db, "part_path")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN part_path TEXT");
    modified = true;
  }
  if (!partDrawingDbColumnExists(db, "paint_color")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN paint_color TEXT");
    modified = true;
  }
  if (!partDrawingDbColumnExists(db, "is_painted")) {
    db.run("ALTER TABLE part_drawing_dimensions ADD COLUMN is_painted INTEGER NOT NULL DEFAULT 0");
    modified = true;
  }
  if (partDrawingDbColumnExists(db, "part_path")) {
    db.run(`
      UPDATE part_drawing_dimensions
      SET part_path = file_path
      WHERE (part_path IS NULL OR part_path = '')
        AND lower(file_path) LIKE '%.sldprt'`);
    modified = true;
  }
  const removed = dedupePartDrawingDimensionsByFilePath(db);
  if (removed) {
    modified = true;
  }
  if (!partDrawingDbIndexExists(db, "idx_pdd_file_path_unique")) {
    db.run(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_pdd_file_path_unique ON part_drawing_dimensions(file_path)"
    );
    modified = true;
  }
  return modified;
}
async function openPartDrawingDimensionDb(dbPath) {
  const SQL = await loadSqlJs();
  const buffer = await fs.readFile(dbPath);
  const db = new SQL.Database(buffer);
  if (ensurePartDrawingDimensionSchema(db)) {
    const exported = db.export();
    await fs.writeFile(dbPath, Buffer.from(exported));
  }
  return db;
}
function buildPartDrawingRecentSelectCols(hasAssemblyPath, hasThicknessCols, hasMaterialDisplayCol, hasIsCutCol, hasPartPathCol = false, hasPaintCols = false) {
  const cols = [
    "id",
    "part_name",
    "file_path",
    "drw_path",
    "category",
    "spec_dimension",
    "unfolded_dimension",
    "surface_area",
    "source",
    "created_at",
    "quantity"
  ];
  if (hasPartPathCol) {
    cols.push("part_path");
  }
  if (hasThicknessCols) {
    cols.push("thickness_mm", "is_stainless");
  }
  if (hasMaterialDisplayCol) {
    cols.push("material_display");
  }
  if (hasAssemblyPath) {
    cols.push("assembly_path");
  }
  if (hasIsCutCol) {
    cols.push("is_cut");
  }
  if (hasPaintCols) {
    cols.push("paint_color", "is_painted");
  }
  cols.push(
    "(CASE WHEN thumbnail_png IS NOT NULL AND length(thumbnail_png) > 0 THEN 1 ELSE 0 END) AS has_thumbnail"
  );
  return cols.join(", ");
}
function buildPartDrawingRecentSearchWhere(hasAssemblyPath, pat, hasPartPathCol = false, hasPaintCols = false) {
  const clauses = [
    `part_name LIKE '${pat}' COLLATE NOCASE`,
    `file_path LIKE '${pat}' COLLATE NOCASE`,
    `category LIKE '${pat}' COLLATE NOCASE`,
    `spec_dimension LIKE '${pat}' COLLATE NOCASE`,
    `unfolded_dimension LIKE '${pat}' COLLATE NOCASE`,
    `source LIKE '${pat}' COLLATE NOCASE`,
    `material_display LIKE '${pat}' COLLATE NOCASE`
  ];
  if (hasPartPathCol) {
    clauses.push(`part_path LIKE '${pat}' COLLATE NOCASE`);
  }
  if (hasAssemblyPath) {
    clauses.push(`assembly_path LIKE '${pat}' COLLATE NOCASE`);
  }
  if (hasPaintCols) {
    clauses.push(`paint_color LIKE '${pat}' COLLATE NOCASE`);
  }
  return `WHERE ${clauses.join(" OR ")}`;
}
const RENDERER_DIST = path.join(process.env.APP_ROOT, "dist");
const VITE_DEV_SERVER_URL = process.env["VITE_DEV_SERVER_URL"];
const TRAY_FALLBACK_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
let mainWindow = null;
let tray = null;
let isQuitting = false;
function resolveTrayIcon() {
  const root = process.env.APP_ROOT ?? path.join(__dirname$1, "..");
  const icoCandidates = [
    path.join(root, "public", "favicon.ico"),
    path.join(root, "dist", "favicon.ico")
  ];
  const svgCandidates = process.platform === "win32" ? [] : [
    path.join(root, "public", "favicon.svg"),
    path.join(root, "dist", "favicon.svg")
  ];
  for (const p of [...icoCandidates, ...svgCandidates]) {
    if (!existsSync(p)) {
      continue;
    }
    try {
      let img = nativeImage.createFromPath(p);
      if (img.isEmpty()) {
        continue;
      }
      if (process.platform === "win32") {
        const { width, height } = img.getSize();
        if (width > 32 || height > 32) {
          img = img.resize({ width: 16, height: 16 });
        }
      }
      return img;
    } catch {
    }
  }
  return nativeImage.createFromBuffer(Buffer.from(TRAY_FALLBACK_PNG_BASE64, "base64"));
}
function resolveWindowIconPath() {
  const root = process.env.APP_ROOT ?? path.join(__dirname$1, "..");
  const candidates = [
    path.join(root, "public", "favicon.ico"),
    path.join(root, "dist", "favicon.ico")
  ];
  for (const p of candidates) {
    if (existsSync(p)) {
      return p;
    }
  }
  return void 0;
}
function showMainWindow() {
  const win = mainWindow;
  if (!win || win.isDestroyed()) {
    return;
  }
  win.show();
  win.setSkipTaskbar(true);
  if (win.isMinimized()) {
    win.restore();
  }
  win.focus();
  win.webContents.focus();
}
function hideToTray() {
  const win = mainWindow;
  if (!win || win.isDestroyed()) {
    return;
  }
  win.hide();
  win.setSkipTaskbar(true);
}
function setupTray() {
  if (tray) {
    return;
  }
  const icon = resolveTrayIcon();
  tray = new Tray(icon);
  tray.setToolTip(app.name || "应用");
  tray.on("click", () => {
    showMainWindow();
  });
  rebuildTrayMenu();
}
function destroyTray() {
  if (tray) {
    tray.destroy();
    tray = null;
  }
}
const DESKTOP_BAR_HEIGHT = 40;
const DESKTOP_SHELL_PREF = "desktop-shell.json";
const WIN_TASKBAR_CSHARP = `
using System;
using System.Runtime.InteropServices;
public static class WinTaskbarCtrl {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr childAfter, string className, string windowName);
  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern bool GetClientRect(IntPtr hWnd, out RECT rc);
  [DllImport("user32.dll")]
  public static extern int SetWindowRgn(IntPtr hWnd, IntPtr hRgn, bool redraw);
  [DllImport("gdi32.dll")]
  public static extern IntPtr CreateRectRgn(int left, int top, int right, int bottom);
  [DllImport("user32.dll")]
  public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool SystemParametersInfo(uint uiAction, uint uiParam, ref RECT pvParam, uint fWinIni);
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int left, top, right, bottom; }
  public static string ShowTrayStrip(int trayPx) {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
    IntPtr h = FindWindow("Shell_TrayWnd", null);
    if (h == IntPtr.Zero) return "none";
    ShowWindow(h, 5);
    RECT rc;
    if (!GetClientRect(h, out rc)) return "none";
    int w = rc.right - rc.left;
    int ht = rc.bottom - rc.top;
    if (w < 80 || ht < 8) return "none";
    if (trayPx < 160) trayPx = 160;
    if (trayPx > w - 120) trayPx = w / 3;
    IntPtr rgn = CreateRectRgn(w - trayPx, 0, w, ht);
    if (SetWindowRgn(h, rgn, true) == 0) return "none";
    return trayPx.ToString();
  }
  public static void ClearRgn() {
    IntPtr h = FindWindow("Shell_TrayWnd", null);
    if (h == IntPtr.Zero) return;
    SetWindowRgn(h, IntPtr.Zero, true);
  }
  public static int Apply(int cmd) {
    int n = 0;
    IntPtr h = FindWindow("Shell_TrayWnd", null);
    if (h != IntPtr.Zero && ShowWindow(h, cmd)) n++;
    IntPtr after = IntPtr.Zero;
    for (int i = 0; i < 8; i++) {
      IntPtr s = FindWindowEx(IntPtr.Zero, after, "Shell_SecondaryTrayWnd", null);
      if (s == IntPtr.Zero) break;
      if (ShowWindow(s, cmd)) n++;
      after = s;
    }
    return n;
  }
  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  static void Reveal(IntPtr h) {
    if (h == IntPtr.Zero) return;
    ShowWindow(h, 5);
    ShowWindow(h, 9);
    SetWindowPos(h, IntPtr.Zero, 0, 0, 0, 0, 0x0040 | 0x0001 | 0x0002 | 0x0020);
  }
  public static string ShowAll() {
    ClearRgn();
    IntPtr h = FindWindow("Shell_TrayWnd", null);
    Reveal(h);
    IntPtr after = IntPtr.Zero;
    for (int i = 0; i < 8; i++) {
      IntPtr s = FindWindowEx(IntPtr.Zero, after, "Shell_SecondaryTrayWnd", null);
      if (s == IntPtr.Zero) break;
      Reveal(s);
      after = s;
    }
    if (h == IntPtr.Zero) return "none";
    if (!IsWindowVisible(h)) Reveal(h);
    return IsWindowVisible(h) ? "ok" : "hidden";
  }
  public static string GetWorkArea() {
    RECT rc = new RECT();
    if (!SystemParametersInfo(0x0030, 0, ref rc, 0)) return "err get";
    return rc.left + " " + rc.top + " " + rc.right + " " + rc.bottom;
  }
  public static bool SetWorkArea(int l, int t, int r, int b) {
    RECT rc = new RECT { left = l, top = t, right = r, bottom = b };
    return SystemParametersInfo(0x002F, 0, ref rc, 0x02);
  }
  public static string HideDwmNotify() {
    IntPtr h = FindWindow("Dwm", "DWM Notification Window");
    if (h == IntPtr.Zero) return "none";
    if (!IsWindowVisible(h)) return "hidden";
    ShowWindow(h, 0);
    return "ok";
  }
}
`;
let desktopBar = null;
let pageMenu = null;
let volumeWin = null;
let touchpadWin = null;
let touchpadCursorWin = null;
let touchpadCursorTimer = null;
let touchpadRevealTimer = null;
let touchpadHelper = null;
let touchpadHelperReady = false;
const touchpadHelperQueue = [];
let nativeTaskbarHidden = false;
let taskbarQuitRestoreInFlight = false;
let taskbarQuitRestoreDone = false;
let savedWorkArea = null;
let lastAppliedWorkAreaKey = "";
let taskbarHelper = null;
let taskbarHelperBuf = "";
const taskbarQueue = [];
let taskbarRehideTimer = null;
let desktopBarKeepVisibleTimer = null;
let desktopShellMetricsHooked = false;
function desktopShellPrefPath() {
  return path.join(app.getPath("userData"), DESKTOP_SHELL_PREF);
}
const DESKTOP_SHELL_USER_QUIT_FLAG = path.join(os.tmpdir(), "work-project-flow-desktop-quit");
function markDesktopShellUserQuit() {
  try {
    writeFileSync(DESKTOP_SHELL_USER_QUIT_FLAG, String(Date.now()), "utf8");
  } catch (err) {
    console.warn("[desktop-shell] 写入退出标记失败", err);
  }
}
function clearDesktopShellUserQuit() {
  try {
    if (existsSync(DESKTOP_SHELL_USER_QUIT_FLAG)) unlinkSync(DESKTOP_SHELL_USER_QUIT_FLAG);
  } catch (err) {
    console.warn("[desktop-shell] 清除退出标记失败", err);
  }
}
function nativeTaskbarHiddenMarkPath() {
  return path.join(app.getPath("userData"), "native-taskbar-hidden.txt");
}
function markNativeTaskbarHiddenOnDisk() {
  try {
    writeFileSync(nativeTaskbarHiddenMarkPath(), "1", "utf8");
  } catch (err) {
    console.warn("[desktop-shell] 记下任务栏已隐藏失败", err);
  }
}
function clearNativeTaskbarHiddenOnDisk() {
  try {
    const filePath = nativeTaskbarHiddenMarkPath();
    if (existsSync(filePath)) unlinkSync(filePath);
  } catch (err) {
    console.warn("[desktop-shell] 清除任务栏隐藏标记失败", err);
  }
}
function diskSaysNativeTaskbarHidden() {
  try {
    return existsSync(nativeTaskbarHiddenMarkPath());
  } catch {
    return false;
  }
}
function readHideNativeTaskbarPref() {
  try {
    const parsed = JSON.parse(readFileSync(desktopShellPrefPath(), "utf8"));
    if (typeof parsed.hideNativeTaskbar === "boolean") return parsed.hideNativeTaskbar;
  } catch {
  }
  return true;
}
function writeHideNativeTaskbarPref(hidden) {
  try {
    writeFileSync(
      desktopShellPrefPath(),
      JSON.stringify({ hideNativeTaskbar: hidden }),
      "utf8"
    );
  } catch (err) {
    console.warn("[desktop-shell] 写入偏好失败", err);
  }
}
function buildDesktopShellState() {
  return {
    nativeTaskbarHidden,
    platformSupported: process.platform === "win32"
  };
}
function broadcastDesktopShellChanged() {
  const state = buildDesktopShellState();
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    win.webContents.send("desktop-shell:changed", state);
  }
  rebuildTrayMenu();
}
function rebuildTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "在浏览器中打开", click: () => void openAppInBrowser({}) },
      {
        label: nativeTaskbarHidden ? "恢复 Windows 任务栏" : "隐藏 Windows 任务栏",
        click: () => {
          void setNativeTaskbarHidden(!nativeTaskbarHidden);
        }
      },
      { type: "separator" },
      {
        label: "退出",
        click: () => {
          isQuitting = true;
          app.quit();
        }
      }
    ])
  );
}
function taskbarHelperScriptPath() {
  return path.join(app.getPath("userData"), "win-taskbar-helper.ps1");
}
function ensureTaskbarHelperScript() {
  const filePath = taskbarHelperScriptPath();
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    "[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false",
    "[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false",
    "$taskbarSource = @'",
    WIN_TASKBAR_CSHARP.trim(),
    "'@",
    "Add-Type -TypeDefinition $taskbarSource -Language CSharp",
    "while ($true) {",
    "  $line = [Console]::In.ReadLine()",
    "  if ($null -eq $line) { break }",
    "  $line = $line.Trim()",
    "  if ($line -eq '') { continue }",
    "  try {",
    "    if ($line -eq 'hide') { [WinTaskbarCtrl]::ClearRgn(); [void][WinTaskbarCtrl]::Apply(0); [Console]::Out.WriteLine('ok') }",
    "    elseif ($line.StartsWith('traystrip ')) { [Console]::Out.WriteLine([WinTaskbarCtrl]::ShowTrayStrip([int]$line.Substring(10))) }",
    "    elseif ($line -eq 'show') { [Console]::Out.WriteLine([WinTaskbarCtrl]::ShowAll()) }",
    "    elseif ($line -eq 'hidedwm') { [Console]::Out.WriteLine([WinTaskbarCtrl]::HideDwmNotify()) }",
    "    elseif ($line -eq 'getworkarea') { [Console]::Out.WriteLine([WinTaskbarCtrl]::GetWorkArea()) }",
    "    elseif ($line.StartsWith('setworkarea ')) {",
    "      $p = $line.Substring(12).Split(' ')",
    "      if (-not [WinTaskbarCtrl]::SetWorkArea([int]$p[0],[int]$p[1],[int]$p[2],[int]$p[3])) { throw 'setworkarea failed' }",
    "      [Console]::Out.WriteLine('ok')",
    "    } else { [Console]::Out.WriteLine('err unknown') }",
    "  } catch {",
    "    [Console]::Out.WriteLine('err ' + $_.Exception.Message)",
    "  }",
    "  [Console]::Out.Flush()",
    "}",
    ""
  ].join("\r\n");
  writeFileSync(filePath, script, "utf8");
  return filePath;
}
function noteHelperPipeError(proc, err, clear, rejectQueued) {
  const error = err instanceof Error ? err : new Error(String(err));
  console.warn("[desktop-shell] 助手管道断开", error.message);
  clear();
  rejectQueued(error);
  if (proc.exitCode === null && !proc.killed) {
    try {
      proc.kill();
    } catch {
    }
  }
}
function writeHelperLine(proc, line, onError) {
  try {
    if (!proc.stdin.writable || proc.stdin.destroyed) {
      onError(new Error("助手管道已关闭"));
      return;
    }
    proc.stdin.write(`${line}
`, (err) => {
      if (err) onError(err);
    });
  } catch (err) {
    onError(err instanceof Error ? err : new Error(String(err)));
  }
}
function rejectTaskbarQueue(err) {
  while (taskbarQueue.length > 0) {
    const slot = taskbarQueue.shift();
    if (!slot || slot.done) continue;
    slot.done = true;
    slot.reject(err);
  }
}
function ensureTaskbarHelper() {
  if (taskbarHelper && taskbarHelper.exitCode === null && !taskbarHelper.killed) {
    return taskbarHelper;
  }
  const scriptPath = ensureTaskbarHelperScript();
  const proc = spawn(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath],
    { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }
  );
  taskbarHelper = proc;
  taskbarHelperBuf = "";
  const dropTaskbar = (err) => {
    noteHelperPipeError(
      proc,
      err,
      () => {
        if (taskbarHelper === proc) taskbarHelper = null;
      },
      rejectTaskbarQueue
    );
  };
  proc.stdin.on("error", dropTaskbar);
  proc.stdout.on("error", dropTaskbar);
  proc.stderr.on("error", dropTaskbar);
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk) => {
    taskbarHelperBuf += chunk;
    let idx = taskbarHelperBuf.indexOf("\n");
    while (idx >= 0) {
      const line = taskbarHelperBuf.slice(0, idx).replace(/\r$/, "").trim();
      taskbarHelperBuf = taskbarHelperBuf.slice(idx + 1);
      idx = taskbarHelperBuf.indexOf("\n");
      if (!line) continue;
      const slot = taskbarQueue.shift();
      if (!slot || slot.done) continue;
      slot.done = true;
      slot.resolve(line);
    }
  });
  proc.on("exit", () => {
    if (taskbarHelper === proc) taskbarHelper = null;
    rejectTaskbarQueue(new Error("任务栏助手进程已退出"));
  });
  proc.stderr.setEncoding("utf8");
  proc.stderr.on("data", (chunk) => {
    const text = chunk.trim();
    if (text) console.warn("[desktop-shell]", text);
  });
  return proc;
}
function sendTaskbarCommand(cmd) {
  const proc = ensureTaskbarHelper();
  return new Promise((resolve, reject) => {
    const slot = {
      done: false,
      resolve: (line) => resolve(line),
      reject
    };
    const timer = setTimeout(() => {
      if (slot.done) return;
      slot.done = true;
      reject(new Error(`任务栏命令超时: ${cmd}`));
    }, 8e3);
    const finish = slot.resolve;
    slot.resolve = (line) => {
      clearTimeout(timer);
      finish(line);
    };
    taskbarQueue.push(slot);
    writeHelperLine(proc, cmd, (err) => {
      if (slot.done) return;
      slot.done = true;
      clearTimeout(timer);
      const index = taskbarQueue.indexOf(slot);
      if (index >= 0) taskbarQueue.splice(index, 1);
      if (taskbarHelper === proc) taskbarHelper = null;
      reject(err);
    });
  });
}
function parseWorkArea(line) {
  const parts = line.trim().split(/\s+/).map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  return { l: parts[0], t: parts[1], r: parts[2], b: parts[3] };
}
function primaryCustomWorkArea() {
  const display = screen.getPrimaryDisplay();
  const scale = display.scaleFactor || 1;
  const bounds = display.bounds;
  const barPx = Math.max(1, Math.round(DESKTOP_BAR_HEIGHT * scale));
  const rect = {
    l: Math.round(bounds.x * scale),
    t: Math.round(bounds.y * scale),
    r: Math.round((bounds.x + bounds.width) * scale),
    b: Math.round((bounds.y + bounds.height) * scale) - barPx
  };
  if (rect.r <= rect.l || rect.b <= rect.t) return null;
  return rect;
}
async function captureWorkAreaIfNeeded() {
  if (savedWorkArea) return;
  const line = await sendTaskbarCommand("getworkarea");
  const rect = parseWorkArea(line);
  if (rect) savedWorkArea = rect;
}
async function applyCustomWorkArea() {
  const rect = primaryCustomWorkArea();
  if (!rect) return;
  const key = `${rect.l} ${rect.t} ${rect.r} ${rect.b}`;
  if (key === lastAppliedWorkAreaKey) return;
  const line = await sendTaskbarCommand(`setworkarea ${key}`);
  if (line !== "ok") throw new Error(line || "设置工作区失败");
  lastAppliedWorkAreaKey = key;
}
function suppressDwmNotificationWindow() {
  if (process.platform !== "win32") return;
  void sendTaskbarCommand("hidedwm").catch(() => void 0);
}
function layoutDesktopBar() {
  const win = desktopBar;
  if (!win || win.isDestroyed()) return;
  const bounds = screen.getPrimaryDisplay().bounds;
  win.setBounds({
    x: bounds.x,
    y: bounds.y + bounds.height - DESKTOP_BAR_HEIGHT,
    width: bounds.width,
    height: DESKTOP_BAR_HEIGHT
  });
}
function keepDesktopBarVisible() {
  const win = desktopBar;
  if (!win || win.isDestroyed()) return;
  if (!win.isVisible()) win.showInactive();
}
function stopDesktopBarKeepVisible() {
  if (!desktopBarKeepVisibleTimer) return;
  clearInterval(desktopBarKeepVisibleTimer);
  desktopBarKeepVisibleTimer = null;
}
function startDesktopBarKeepVisible() {
  keepDesktopBarVisible();
  if (desktopBarKeepVisibleTimer) return;
  desktopBarKeepVisibleTimer = setInterval(keepDesktopBarVisible, 5e3);
}
function startTaskbarRehide() {
  if (taskbarRehideTimer) return;
  taskbarRehideTimer = setInterval(() => {
    if (!nativeTaskbarHidden || taskbarQueue.length > 0) return;
    void sendTaskbarCommand("hide").catch(() => void 0);
  }, 5e3);
}
function stopTaskbarRehide() {
  if (!taskbarRehideTimer) return;
  clearInterval(taskbarRehideTimer);
  taskbarRehideTimer = null;
}
function restoreNativeTaskbarSync() {
  if (process.platform !== "win32") return;
  const restore = savedWorkArea ? `[void][WinTaskbarCtrl]::SetWorkArea(${savedWorkArea.l},${savedWorkArea.t},${savedWorkArea.r},${savedWorkArea.b})` : "";
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$taskbarSource = @'",
    WIN_TASKBAR_CSHARP.trim(),
    "'@",
    "Add-Type -TypeDefinition $taskbarSource -Language CSharp",
    "$shown = [WinTaskbarCtrl]::ShowAll()",
    `if ($shown -ne 'ok') { throw "show $shown" }`,
    restore
  ].join("\r\n");
  const filePath = path.join(app.getPath("userData"), "win-taskbar-restore-once.ps1");
  writeFileSync(filePath, script, "utf8");
  execFileSync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", filePath],
    { windowsHide: true, timeout: 2e4 }
  );
  nativeTaskbarHidden = false;
  lastAppliedWorkAreaKey = "";
  clearNativeTaskbarHiddenOnDisk();
}
async function restoreNativeTaskbarForQuit() {
  stopTaskbarRehide();
  if (process.platform !== "win32") return;
  nativeTaskbarHidden = true;
  const result = await setNativeTaskbarHidden(false, { persist: false });
  if (result.success && !nativeTaskbarHidden && !diskSaysNativeTaskbarHidden()) return;
  restoreNativeTaskbarSync();
}
function stopDesktopShell() {
  stopTaskbarRehide();
  stopDesktopBarKeepVisible();
  stopForegroundWatch();
  if (pageMenu && !pageMenu.isDestroyed()) pageMenu.destroy();
  pageMenu = null;
  if (volumeWin && !volumeWin.isDestroyed()) volumeWin.destroy();
  volumeWin = null;
  stopTouchpadCursor();
  if (touchpadWin && !touchpadWin.isDestroyed()) touchpadWin.destroy();
  touchpadWin = null;
  if (touchpadCursorWin && !touchpadCursorWin.isDestroyed()) touchpadCursorWin.destroy();
  touchpadCursorWin = null;
  const padProc = touchpadHelper;
  touchpadHelper = null;
  touchpadHelperReady = false;
  touchpadHelperQueue.length = 0;
  if (padProc && !padProc.killed) padProc.kill();
  const proc = taskbarHelper;
  taskbarHelper = null;
  if (proc && !proc.killed) proc.kill();
  const winProc = windowHelper;
  windowHelper = null;
  if (winProc && !winProc.killed) winProc.kill();
}
function createDesktopBar(cacheCleared) {
  if (desktopBar && !desktopBar.isDestroyed()) {
    layoutDesktopBar();
    return;
  }
  const iconPath = resolveWindowIconPath();
  const win = new BrowserWindow({
    ...iconPath ? { icon: iconPath } : {},
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    focusable: true,
    hasShadow: false,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: "#1b1b1b",
    webPreferences: {
      preload: path.join(__dirname$1, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false
    }
  });
  markStartup("bar-window-created");
  desktopBar = win;
  layoutDesktopBar();
  win.webContents.on("console-message", (_event, _level, message) => {
    const text = typeof message === "string" ? message : String(message ?? "");
    if (text.includes("[render-timing]")) appendRendererTiming(text);
  });
  win.webContents.on("did-finish-load", () => {
    if (win === desktopBar) markStartup("bar-did-finish-load");
  });
  win.setVisibleOnAllWorkspaces(true);
  suppressDwmNotificationWindow();
  win.on("close", (event) => {
    if (!isQuitting) event.preventDefault();
  });
  win.once("ready-to-show", () => {
    if (win.isDestroyed()) return;
    layoutDesktopBar();
    win.show();
    suppressDwmNotificationWindow();
    markStartup("bar-visible", "任务栏已可见");
  });
  void (cacheCleared ?? Promise.resolve()).then(() => {
    if (win.isDestroyed()) return;
    loadRendererInto(win, { shell: "taskbar" });
  });
}
function hidePageMenu() {
  if (pageMenu && !pageMenu.isDestroyed()) pageMenu.hide();
}
function showPageMenu() {
  const bounds = screen.getPrimaryDisplay().bounds;
  const barHeight = desktopBar && !desktopBar.isDestroyed() ? desktopBar.getBounds().height : DESKTOP_BAR_HEIGHT;
  const height = Math.min(560, Math.max(240, bounds.height - barHeight - 16));
  const width = 280;
  const x = bounds.x + 8;
  const y = bounds.y + bounds.height - barHeight - height;
  if (!pageMenu || pageMenu.isDestroyed()) {
    const iconPath = resolveWindowIconPath();
    const win = new BrowserWindow({
      ...iconPath ? { icon: iconPath } : {},
      frame: false,
      thickFrame: false,
      roundedCorners: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      autoHideMenuBar: true,
      backgroundColor: "#1b1b1b",
      webPreferences: {
        preload: path.join(__dirname$1, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    });
    pageMenu = win;
    win.setAlwaysOnTop(true, "pop-up-menu");
    win.on("blur", () => {
      setTimeout(() => {
        if (win.isDestroyed() || !win.isVisible() || win.isFocused()) return;
        win.hide();
      }, 160);
    });
    win.on("close", (event) => {
      if (!isQuitting) {
        event.preventDefault();
        win.hide();
      }
    });
    loadRendererInto(win, { shell: "taskbar", menu: "1" });
  }
  pageMenu.setBounds({ x, y, width, height });
  pageMenu.show();
  pageMenu.focus();
}
function togglePageMenu() {
  if (pageMenu && !pageMenu.isDestroyed() && pageMenu.isVisible()) {
    pageMenu.hide();
    return;
  }
  showPageMenu();
}
const TOUCHPAD_WIDTH = 340;
const TOUCHPAD_HEIGHT = 248;
function touchpadIsOpen() {
  return Boolean(touchpadWin && !touchpadWin.isDestroyed() && touchpadWin.isVisible());
}
function broadcastTouchpad(open) {
  for (const win of [desktopBar, touchpadWin]) {
    if (win && !win.isDestroyed()) win.webContents.send("desktop-shell:touchpad", open);
  }
}
function layoutVirtualTouchpad() {
  if (!touchpadWin || touchpadWin.isDestroyed()) return;
  const bounds = screen.getPrimaryDisplay().bounds;
  const barHeight = desktopBar && !desktopBar.isDestroyed() ? desktopBar.getBounds().height : DESKTOP_BAR_HEIGHT;
  touchpadWin.setBounds({
    x: bounds.x + bounds.width - TOUCHPAD_WIDTH - 8,
    y: bounds.y + bounds.height - barHeight - TOUCHPAD_HEIGHT - 6,
    width: TOUCHPAD_WIDTH,
    height: TOUCHPAD_HEIGHT
  });
}
function touchpadHelperScript() {
  return [
    "$src = @'",
    "using System;",
    "using System.Runtime.InteropServices;",
    "public static class PadMouse {",
    '  [DllImport("user32.dll")]',
    "  static extern void mouse_event(uint flags, int dx, int dy, uint data, UIntPtr extra);",
    '  [DllImport("user32.dll")]',
    "  static extern int ShowCursor(bool show);",
    "  public static void Reveal() {",
    "    int guard = 0;",
    "    int shown = ShowCursor(true);",
    "    while (shown < 0 && guard++ < 24) shown = ShowCursor(true);",
    "    if (shown > 0) ShowCursor(false);",
    "  }",
    "  public static void Move(int dx, int dy) { mouse_event(0x0001, dx, dy, 0, UIntPtr.Zero); Reveal(); }",
    "  static uint DownFlag(string side) {",
    '    if (side == "r") return 0x0008;',
    '    if (side == "m") return 0x0020;',
    "    return 0x0002;",
    "  }",
    "  static uint UpFlag(string side) {",
    '    if (side == "r") return 0x0010;',
    '    if (side == "m") return 0x0040;',
    "    return 0x0004;",
    "  }",
    "  public static void Click(string side) { mouse_event(DownFlag(side), 0, 0, 0, UIntPtr.Zero); mouse_event(UpFlag(side), 0, 0, 0, UIntPtr.Zero); }",
    "  public static void Down(string side) { mouse_event(DownFlag(side), 0, 0, 0, UIntPtr.Zero); }",
    "  public static void Up(string side) { mouse_event(UpFlag(side), 0, 0, 0, UIntPtr.Zero); }",
    "  public static void Wheel(int delta) { mouse_event(0x0800, 0, 0, unchecked((uint)delta), UIntPtr.Zero); }",
    "}",
    "'@",
    "Add-Type -TypeDefinition $src -Language CSharp",
    "[Console]::Out.WriteLine('ready')",
    "[Console]::Out.Flush()",
    "while ($true) {",
    "  $line = [Console]::In.ReadLine()",
    "  if ($null -eq $line) { break }",
    "  $line = $line.Trim()",
    "  if ($line -eq '') { continue }",
    "  try {",
    "    if ($line.StartsWith('m ')) {",
    "      $p = $line.Substring(2).Split(' ')",
    "      [PadMouse]::Move([int]$p[0], [int]$p[1])",
    "    } elseif ($line.StartsWith('c ')) {",
    "      [PadMouse]::Click($line.Substring(2).Trim())",
    "      [Console]::Out.WriteLine('ok')",
    "      [Console]::Out.Flush()",
    "    } elseif ($line.StartsWith('d ')) {",
    "      [PadMouse]::Down($line.Substring(2).Trim())",
    "    } elseif ($line.StartsWith('u ')) {",
    "      [PadMouse]::Up($line.Substring(2).Trim())",
    "    } elseif ($line.StartsWith('w ')) {",
    "      [PadMouse]::Wheel([int]$line.Substring(2))",
    "    } elseif ($line -eq 's') {",
    "      [PadMouse]::Reveal()",
    "    }",
    "  } catch { }",
    "}",
    ""
  ].join("\r\n");
}
function writeTouchpadLine(proc, line) {
  if (line.startsWith("c ")) beginTouchpadClickThrough();
  proc.stdin.write(`${line}
`);
}
let touchpadClickThroughTimer = null;
function beginTouchpadClickThrough() {
  const win = touchpadWin;
  if (!win || win.isDestroyed()) return;
  win.setIgnoreMouseEvents(true);
  if (touchpadClickThroughTimer) clearTimeout(touchpadClickThroughTimer);
  touchpadClickThroughTimer = setTimeout(() => endTouchpadClickThrough(), 400);
}
function endTouchpadClickThrough() {
  if (touchpadClickThroughTimer) {
    clearTimeout(touchpadClickThroughTimer);
    touchpadClickThroughTimer = null;
  }
  const win = touchpadWin;
  if (win && !win.isDestroyed()) win.setIgnoreMouseEvents(false);
}
function ensureTouchpadHelper() {
  if (touchpadHelper && touchpadHelper.exitCode === null && !touchpadHelper.killed) return touchpadHelper;
  const scriptPath = path.join(app.getPath("userData"), "win-touchpad-helper.ps1");
  writeFileSync(scriptPath, touchpadHelperScript(), "utf8");
  const proc = spawn(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath],
    { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }
  );
  touchpadHelper = proc;
  touchpadHelperReady = false;
  const drop = () => {
    if (touchpadHelper === proc) {
      touchpadHelper = null;
      touchpadHelperReady = false;
    }
  };
  proc.stdin.on("error", drop);
  proc.on("exit", drop);
  proc.stderr.setEncoding("utf8");
  proc.stderr.on("data", (chunk) => {
    const text = chunk.trim();
    if (text) console.warn("[desktop-shell] 触摸板", text);
  });
  proc.stdout.setEncoding("utf8");
  let buf = "";
  proc.stdout.on("data", (chunk) => {
    buf += chunk;
    let idx = buf.indexOf("\n");
    while (idx >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, "").trim();
      buf = buf.slice(idx + 1);
      idx = buf.indexOf("\n");
      if (line === "ready") {
        touchpadHelperReady = true;
        const queued = touchpadHelperQueue.splice(0);
        for (const item of queued) writeTouchpadLine(proc, item);
      } else if (line === "ok") {
        endTouchpadClickThrough();
      }
    }
  });
  return proc;
}
function sendTouchpadCommand(line) {
  try {
    const proc = ensureTouchpadHelper();
    if (!touchpadHelperReady) {
      const last = touchpadHelperQueue[touchpadHelperQueue.length - 1];
      if (line.startsWith("m ") && (last == null ? void 0 : last.startsWith("m "))) {
        const a = last.slice(2).split(" ");
        const b = line.slice(2).split(" ");
        const dx = Number(a[0]) + Number(b[0]);
        const dy = Number(a[1]) + Number(b[1]);
        touchpadHelperQueue[touchpadHelperQueue.length - 1] = `m ${dx} ${dy}`;
      } else if (touchpadHelperQueue.length < 80) {
        touchpadHelperQueue.push(line);
      }
      return;
    }
    writeTouchpadLine(proc, line);
  } catch (err) {
    console.warn("[desktop-shell] 触摸板输入失败", err);
  }
}
function clampTouchpadInt(value, limit) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.max(-limit, Math.min(limit, Math.round(n)));
}
function applyTouchpadInput(payload) {
  if (!payload || typeof payload !== "object") return;
  const row = payload;
  const side = row.button === "right" ? "r" : row.button === "middle" ? "m" : row.button === "left" ? "l" : "";
  if (row.kind === "move") {
    const dx = clampTouchpadInt(row.dx, 600);
    const dy = clampTouchpadInt(row.dy, 600);
    if (dx === null || dy === null || dx === 0 && dy === 0) return;
    sendTouchpadCommand(`m ${dx} ${dy}`);
    return;
  }
  if (side === "") {
    if (row.kind === "wheel") {
      const delta = clampTouchpadInt(row.delta, 2400);
      if (delta === null || delta === 0) return;
      sendTouchpadCommand(`w ${delta}`);
    }
    return;
  }
  if (row.kind === "click") sendTouchpadCommand(`c ${side}`);
  else if (row.kind === "down") sendTouchpadCommand(`d ${side}`);
  else if (row.kind === "up") sendTouchpadCommand(`u ${side}`);
}
const TOUCHPAD_CURSOR_SIZE = 128;
const TOUCHPAD_CURSOR_HOT_X = 8;
const TOUCHPAD_CURSOR_HOT_Y = 4;
function touchpadCursorHtml() {
  return [
    "<!DOCTYPE html>",
    '<html><head><meta charset="utf-8"><style>',
    "html,body{margin:0;background:transparent;overflow:hidden;}",
    "svg{display:block;}",
    "</style></head><body>",
    '<svg width="128" height="128" viewBox="0 0 32 32">',
    '<path d="M2 1 L2 24 L8.2 17.6 L14.2 28 L18.4 26 L12.2 15.4 L22 15.4 Z" fill="#ffffff" stroke="#111111" stroke-width="1.7" stroke-linejoin="round"/>',
    "</svg></body></html>"
  ].join("");
}
function placeTouchpadCursor() {
  const win = touchpadCursorWin;
  if (!win || win.isDestroyed()) return;
  const point = screen.getCursorScreenPoint();
  const x = Math.round(point.x - TOUCHPAD_CURSOR_HOT_X);
  const y = Math.round(point.y - TOUCHPAD_CURSOR_HOT_Y);
  const bounds = win.getBounds();
  if (bounds.x === x && bounds.y === y) return;
  win.setBounds({ x, y, width: TOUCHPAD_CURSOR_SIZE, height: TOUCHPAD_CURSOR_SIZE });
}
function showTouchpadCursor() {
  if (!touchpadCursorWin || touchpadCursorWin.isDestroyed()) {
    const htmlPath = path.join(app.getPath("userData"), "touchpad-cursor.html");
    writeFileSync(htmlPath, touchpadCursorHtml(), "utf8");
    const win = new BrowserWindow({
      frame: false,
      thickFrame: false,
      roundedCorners: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      show: false,
      backgroundColor: "#00000000",
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    touchpadCursorWin = win;
    win.setAlwaysOnTop(true, "screen-saver");
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.setIgnoreMouseEvents(true);
    win.once("ready-to-show", () => {
      if (win.isDestroyed() || !touchpadIsOpen()) return;
      placeTouchpadCursor();
      win.showInactive();
    });
    void win.loadFile(htmlPath);
  }
  const cursor = touchpadCursorWin;
  if (!cursor || cursor.isDestroyed()) return;
  placeTouchpadCursor();
  if (!cursor.webContents.isLoading()) cursor.showInactive();
  if (!touchpadCursorTimer) touchpadCursorTimer = setInterval(placeTouchpadCursor, 16);
  if (!touchpadRevealTimer) {
    touchpadRevealTimer = setInterval(() => {
      if (touchpadIsOpen()) sendTouchpadCommand("s");
    }, 200);
  }
  sendTouchpadCommand("s");
}
function stopTouchpadCursor() {
  if (touchpadCursorTimer) {
    clearInterval(touchpadCursorTimer);
    touchpadCursorTimer = null;
  }
  if (touchpadRevealTimer) {
    clearInterval(touchpadRevealTimer);
    touchpadRevealTimer = null;
  }
  if (touchpadCursorWin && !touchpadCursorWin.isDestroyed()) touchpadCursorWin.hide();
}
function showVirtualTouchpad() {
  if (!touchpadWin || touchpadWin.isDestroyed()) {
    const iconPath = resolveWindowIconPath();
    const win = new BrowserWindow({
      ...iconPath ? { icon: iconPath } : {},
      frame: false,
      thickFrame: false,
      roundedCorners: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable: false,
      show: false,
      autoHideMenuBar: true,
      backgroundColor: "#1b1b1b",
      webPreferences: {
        preload: path.join(__dirname$1, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    });
    touchpadWin = win;
    win.setAlwaysOnTop(true, "pop-up-menu");
    win.on("close", (event) => {
      if (!isQuitting) {
        event.preventDefault();
        hideVirtualTouchpad();
      }
    });
    loadRendererInto(win, { shell: "taskbar", pad: "1" });
  }
  layoutVirtualTouchpad();
  ensureTouchpadHelper();
  touchpadWin.showInactive();
  showTouchpadCursor();
  broadcastTouchpad(true);
}
function hideVirtualTouchpad() {
  endTouchpadClickThrough();
  stopTouchpadCursor();
  if (touchpadWin && !touchpadWin.isDestroyed()) touchpadWin.hide();
  broadcastTouchpad(false);
}
async function toggleVirtualTouchpad() {
  if (process.platform !== "win32") {
    return { success: false, message: "只有 Windows 能使用虚拟触摸板", open: false };
  }
  if (touchpadIsOpen()) {
    hideVirtualTouchpad();
    return { success: true, message: "", open: false };
  }
  const restoreTo = lastExternalForeground;
  if (desktopBar && !desktopBar.isDestroyed()) desktopBar.blur();
  showVirtualTouchpad();
  await restoreForegroundForKeyboard(restoreTo);
  return { success: true, message: "", open: true };
}
function hookDesktopShellMetrics() {
  if (desktopShellMetricsHooked) return;
  desktopShellMetricsHooked = true;
  screen.on("display-metrics-changed", () => {
    layoutDesktopBar();
    layoutVirtualTouchpad();
    if (!nativeTaskbarHidden) return;
    void applyCustomWorkArea().catch((err) => {
      console.warn("[desktop-shell] 更新工作区失败", err);
    });
  });
}
async function setNativeTaskbarHidden(hidden, opts) {
  if (process.platform !== "win32") {
    return { success: false, message: "只有 Windows 能隐藏任务栏" };
  }
  try {
    if (hidden) {
      await captureWorkAreaIfNeeded();
      const hideLine = await sendTaskbarCommand("hide");
      if (hideLine !== "ok") throw new Error(hideLine || "隐藏任务栏失败");
      nativeTaskbarHidden = true;
      markNativeTaskbarHiddenOnDisk();
      layoutDesktopBar();
      await applyCustomWorkArea();
      startTaskbarRehide();
    } else {
      stopTaskbarRehide();
      try {
        const showLine = await sendTaskbarCommand("show");
        if (showLine !== "ok") throw new Error(showLine || "恢复任务栏失败");
        layoutDesktopBar();
        if (savedWorkArea) {
          const key = `${savedWorkArea.l} ${savedWorkArea.t} ${savedWorkArea.r} ${savedWorkArea.b}`;
          const line = await sendTaskbarCommand(`setworkarea ${key}`);
          if (line !== "ok") throw new Error(line || "恢复工作区失败");
        }
        lastAppliedWorkAreaKey = "";
        nativeTaskbarHidden = false;
        clearNativeTaskbarHiddenOnDisk();
      } catch (err) {
        if (!isQuitting) startTaskbarRehide();
        throw err;
      }
    }
    if ((opts == null ? void 0 : opts.persist) !== false) writeHideNativeTaskbarPref(hidden);
    broadcastDesktopShellChanged();
    return {
      success: true,
      message: hidden ? "已隐藏 Windows 任务栏" : "已恢复 Windows 任务栏"
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { success: false, message };
  }
}
function appPageUrl(query) {
  if (!VITE_DEV_SERVER_URL) return null;
  const url = new URL(VITE_DEV_SERVER_URL);
  for (const [key, value] of Object.entries(query)) {
    if (value) url.searchParams.set(key, value);
  }
  return url.toString();
}
async function openAppInBrowser(query = {}) {
  const url = appPageUrl(query);
  if (!url) {
    return {
      success: false,
      message: "没有页面地址。请用开发服务启动后再从菜单打开。"
    };
  }
  await shell.openExternal(url);
  hidePageMenu();
  return { success: true, message: "已在浏览器打开" };
}
function toggleMainWindow() {
  if (process.env.FEUDAL_ELECTRON_WINDOWS === "1") {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isVisible()) {
        mainWindow.hide();
      } else {
        mainWindow.show();
        mainWindow.focus();
      }
      return true;
    }
    createWindow();
    void restoreDetachedWindowsOnStartup();
    void openDailyYesterdayReviewIfNeeded();
    return true;
  }
  void openAppInBrowser({});
  return true;
}
function pinnedTaskbarDir() {
  return path.join(
    app.getPath("appData"),
    "Microsoft",
    "Internet Explorer",
    "Quick Launch",
    "User Pinned",
    "TaskBar"
  );
}
function expandWindowsEnv(input) {
  return input.replace(/%([^%]+)%/g, (_, name) => {
    return process.env[name] ?? process.env[name.toUpperCase()] ?? `%${name}%`;
  });
}
function shortcutIconCandidates(lnkPath) {
  var _a2;
  const found = [];
  try {
    const link = shell.readShortcutLink(lnkPath);
    const rawIcon = expandWindowsEnv(((_a2 = (link.icon || "").split(",")[0]) == null ? void 0 : _a2.trim()) ?? "");
    const target = expandWindowsEnv((link.target || "").trim());
    if (rawIcon) found.push(rawIcon);
    if (target) found.push(target);
  } catch {
  }
  found.push(lnkPath);
  return found;
}
async function shortcutIconDataUrl(lnkPath) {
  for (const candidate of shortcutIconCandidates(lnkPath)) {
    if (!candidate || !existsSync(candidate)) continue;
    const ext = path.extname(candidate).toLowerCase();
    if (ext === ".ico" || ext === ".png" || ext === ".bmp") {
      const image = nativeImage.createFromPath(candidate);
      if (!image.isEmpty()) {
        return image.resize({ width: 32, height: 32 }).toDataURL();
      }
      continue;
    }
    try {
      const image = await app.getFileIcon(candidate, { size: "large" });
      if (!image.isEmpty()) return image.toDataURL();
    } catch {
    }
  }
  return "";
}
async function listTaskbarShortcuts() {
  if (process.platform !== "win32") return [];
  const dir = pinnedTaskbarDir();
  let names = [];
  try {
    names = (await fs.readdir(dir)).filter((name) => name.toLowerCase().endsWith(".lnk"));
  } catch {
    return [];
  }
  names.sort((a, b) => a.localeCompare(b, "zh-CN"));
  const shortcuts = [];
  for (const name of names) {
    const lnkPath = path.join(dir, name);
    shortcuts.push({
      name: name.replace(/\.lnk$/i, ""),
      lnkPath,
      iconDataUrl: await shortcutIconDataUrl(lnkPath)
    });
  }
  return shortcuts;
}
function shortcutExeName(lnkPath) {
  var _a2;
  try {
    const link = shell.readShortcutLink(lnkPath);
    const target = expandWindowsEnv((link.target || "").trim());
    const icon = expandWindowsEnv(((_a2 = (link.icon || "").split(",")[0]) == null ? void 0 : _a2.trim()) ?? "");
    const file = target || icon;
    return file ? path.basename(file) : "";
  } catch {
    return "";
  }
}
function isExeFileName(name) {
  return /^[A-Za-z0-9._-]+\.exe$/i.test(name);
}
let windowHelper = null;
let windowHelperBuf = "";
const windowQueue = [];
let foregroundWatch = null;
let lastExternalForeground = null;
function windowHelperScript() {
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    "[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false",
    "[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false",
    "$src = @'",
    "using System;",
    "using System.Collections.Generic;",
    "using System.Diagnostics;",
    "using System.Runtime.InteropServices;",
    "using System.Text;",
    "using System.Threading;",
    "using Microsoft.Win32;",
    '[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
    "public interface IVolDeviceEnumerator {",
    "  void EnumAudioEndpoints(int dataFlow, uint dwStateMask, out IntPtr ppDevices);",
    "  void GetDefaultAudioEndpoint(int dataFlow, int role, out IVolDevice ppEndpoint);",
    "}",
    '[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
    "public interface IVolDevice {",
    "  void Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);",
    "}",
    '[ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
    "public interface IVolEndpoint {",
    "  void RegisterControlChangeNotify(IntPtr pNotify);",
    "  void UnregisterControlChangeNotify(IntPtr pNotify);",
    "  void GetChannelCount(out uint pnChannelCount);",
    "  void SetMasterVolumeLevel(float fLevelDB, ref Guid pguidEventContext);",
    "  void SetMasterVolumeLevelScalar(float fLevel, ref Guid pguidEventContext);",
    "  void GetMasterVolumeLevel(out float pfLevelDB);",
    "  void GetMasterVolumeLevelScalar(out float pfLevel);",
    "  void SetChannelVolumeLevel(uint nChannel, float fLevelDB, ref Guid pguidEventContext);",
    "  void SetChannelVolumeLevelScalar(uint nChannel, float fLevel, ref Guid pguidEventContext);",
    "  void GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);",
    "  void GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);",
    "  void SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid pguidEventContext);",
    "  void GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);",
    "}",
    '[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]',
    "public class VolDeviceEnumerator { }",
    "public static class WinAct {",
    "  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);",
    "  static EnumProc keep;",
    '  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc lpEnumFunc, IntPtr lParam);',
    '  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);',
    '  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);',
    '  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);',
    '  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);',
    '  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int nMax);',
    '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);',
    '  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
    '  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);',
    '  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);',
    '  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);',
    '  [DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam, uint flags, uint timeout, out IntPtr result);',
    '  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint gaFlags);',
    '  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);',
    "  public delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);",
    '  [DllImport("user32.dll", SetLastError=true)] public static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint dwThreadId);',
    '  [DllImport("user32.dll")] public static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);',
    '  [DllImport("user32.dll")] public static extern int GetMessage(out MSG msg, IntPtr hWnd, uint min, uint max);',
    '  [DllImport("user32.dll")] public static extern bool TranslateMessage(ref MSG msg);',
    '  [DllImport("user32.dll")] public static extern IntPtr DispatchMessage(ref MSG msg);',
    '  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);',
    '  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT pt);',
    "  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int x, y; }",
    "  [StructLayout(LayoutKind.Sequential)] public struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public POINT pt; }",
    "  [StructLayout(LayoutKind.Sequential)] public struct MSLLHOOKSTRUCT { public POINT pt; public uint mouseData, flags, time; public IntPtr extra; }",
    "  [StructLayout(LayoutKind.Sequential)] public struct KBDLLHOOKSTRUCT { public uint vkCode, scanCode, flags, time; public IntPtr extra; }",
    "  static HookProc mouseProc;",
    "  static HookProc keyProc;",
    "  static IntPtr mouseHook;",
    "  static IntPtr keyHook;",
    "  static RECT[] qqCloseRects = new RECT[0];",
    "  static EnumProc qqKeep;",
    "  static int qqGuardStarted;",
    "  static Dictionary<long, WINDOWPLACEMENT> qqPark = new Dictionary<long, WINDOWPLACEMENT>();",
    "  static object qqParkGate = new object();",
    "  static int qqParkStarted;",
    '  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);',
    '  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);',
    '  [DllImport("user32.dll")] public static extern bool GetWindowPlacement(IntPtr hWnd, ref WINDOWPLACEMENT place);',
    '  [DllImport("user32.dll")] public static extern bool SetWindowPlacement(IntPtr hWnd, ref WINDOWPLACEMENT place);',
    '  [DllImport("user32.dll")] public static extern int GetDpiForWindow(IntPtr hWnd);',
    '  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);',
    '  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);',
    '  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool SetProp(IntPtr hWnd, string name, IntPtr data);',
    '  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr GetProp(IntPtr hWnd, string name);',
    '  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr RemoveProp(IntPtr hWnd, string name);',
    "  [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public int dwFlags; }",
    "  [StructLayout(LayoutKind.Sequential)] public struct WINDOWPLACEMENT { public int length, flags, showCmd; public POINT ptMinPosition, ptMaxPosition; public RECT rcNormalPosition; }",
    '  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);',
    '  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);',
    '  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();',
    '  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder cls, int nMax);',
    '  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rc);',
    '  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);',
    '  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out int value, int size);',
    '  [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);',
    '  [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] public static extern bool QueryFullProcessImageName(IntPtr h, int flags, StringBuilder exe, ref int size);',
    '  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);',
    "  [StructLayout(LayoutKind.Sequential)] public struct POWERSTATUS { public byte ACLineStatus; public byte BatteryFlag; public byte BatteryLifePercent; public byte SystemStatusFlag; public int BatteryLifeTime; public int BatteryFullLifeTime; }",
    '  [DllImport("kernel32.dll")] public static extern bool GetSystemPowerStatus(out POWERSTATUS status);',
    '  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);',
    '  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);',
    '  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);',
    "  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int left, top, right, bottom; }",
    "  public static string ExePath(IntPtr hWnd, out uint pid) {",
    '    pid = 0; GetWindowThreadProcessId(hWnd, out pid); if (pid == 0) return "";',
    '    IntPtr h = OpenProcess(0x1000, false, pid); if (h == IntPtr.Zero) return "";',
    "    try { var sb = new StringBuilder(1024); int n = sb.Capacity;",
    '      if (!QueryFullProcessImageName(h, 0, sb, ref n)) return "";',
    "      return sb.ToString();",
    "    } finally { CloseHandle(h); }",
    "  }",
    "  public static string ExeOf(IntPtr hWnd, out uint pid) {",
    "    string path = ExePath(hWnd, out pid);",
    '    return path.Length == 0 ? "" : System.IO.Path.GetFileName(path);',
    "  }",
    "  public static bool IsTaskButton(IntPtr hWnd, uint selfPid) {",
    "    if (!IsWindowVisible(hWnd) && !IsIconic(hWnd)) return false;",
    "    if ((GetWindowLong(hWnd, -20) & 0x80) != 0) return false;",
    "    int cloaked; DwmGetWindowAttribute(hWnd, 14, out cloaked, 4); if (cloaked != 0 && !IsIconic(hWnd)) return false;",
    "    RECT rc; if (!GetWindowRect(hWnd, out rc)) return false;",
    "    if (!IsIconic(hWnd) && (rc.right - rc.left < 80 || rc.bottom - rc.top < 80)) return false;",
    "    if (GetWindowTextLength(hWnd) <= 0) return false;",
    "    uint pid; string path = ExePath(hWnd, out pid);",
    "    if (pid == 0 || pid == selfPid) return false;",
    "    string exe = System.IO.Path.GetFileName(path);",
    "    var cls = new StringBuilder(256); GetClassName(hWnd, cls, cls.Capacity);",
    "    string c = cls.ToString();",
    '    if (c == "Progman" || c == "WorkerW" || c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd" || c == "Dwm") return false;',
    '    if (exe.Equals("dwm.exe", StringComparison.OrdinalIgnoreCase)) return false;',
    '    if (exe.Equals("explorer.exe", StringComparison.OrdinalIgnoreCase) && c != "CabinetWClass") return false;',
    '    if (exe.Equals("SearchHost.exe", StringComparison.OrdinalIgnoreCase)) return false;',
    '    if (exe.Equals("StartMenuExperienceHost.exe", StringComparison.OrdinalIgnoreCase)) return false;',
    '    if (exe.Equals("ShellExperienceHost.exe", StringComparison.OrdinalIgnoreCase)) return false;',
    '    if (exe.Equals("TextInputHost.exe", StringComparison.OrdinalIgnoreCase)) return false;',
    "    return true;",
    "  }",
    "  public static string Apps(uint selfPid) {",
    "    var list = new List<string>();",
    "    keep = (h, l) => {",
    "      if (!IsTaskButton(h, selfPid)) return true;",
    "      uint pid; string path = ExePath(h, out pid);",
    "      var title = new StringBuilder(512); GetWindowText(h, title, title.Capacity);",
    '      string text = title.ToString().Replace("\\t", " ").Replace("\\r", " ").Replace("\\n", " ").Replace("\\u001e", " ");',
    '      list.Add(h.ToInt64() + "\\t" + (IsParked(h) || IsIconic(h) ? "m" : "v") + "\\t" + path + "\\t" + text);',
    "      return true;",
    "    };",
    "    EnumWindows(keep, IntPtr.Zero);",
    '    return list.Count == 0 ? "none" : string.Join("\\u001e", list.ToArray());',
    "  }",
    "  public static bool IsUsable(IntPtr hWnd, string exe) {",
    "    if (!IsWindowVisible(hWnd) && !IsIconic(hWnd)) return false;",
    "    if ((GetWindowLong(hWnd, -20) & 0x80) != 0) return false;",
    "    int cloaked; DwmGetWindowAttribute(hWnd, 14, out cloaked, 4); if (cloaked != 0 && !IsIconic(hWnd)) return false;",
    "    RECT rc; if (!GetWindowRect(hWnd, out rc)) return false;",
    "    if (!IsIconic(hWnd) && (rc.right - rc.left < 80 || rc.bottom - rc.top < 80)) return false;",
    "    uint pid; string name = ExeOf(hWnd, out pid);",
    "    if (!name.Equals(exe, StringComparison.OrdinalIgnoreCase)) return false;",
    "    var cls = new StringBuilder(256); GetClassName(hWnd, cls, cls.Capacity);",
    '    if (exe.Equals("explorer.exe", StringComparison.OrdinalIgnoreCase)) return cls.ToString() == "CabinetWClass";',
    "    return GetWindowTextLength(hWnd) > 0;",
    "  }",
    "  public static string Foreground() {",
    '    IntPtr h = GetForegroundWindow(); if (h == IntPtr.Zero) return "none";',
    "    IntPtr root = GetAncestor(h, 2); if (root != IntPtr.Zero) h = root;",
    '    uint pid; string exe = ExeOf(h, out pid); if (exe.Length == 0) return "none";',
    '    return pid + " " + h.ToInt64() + " " + exe;',
    "  }",
    "  public static string List(string exe) {",
    "    var list = new List<string>();",
    '    keep = (h, l) => { if (IsUsable(h, exe)) list.Add(h.ToInt64() + (IsParked(h) || IsIconic(h) ? " m" : " v")); return true; };',
    "    EnumWindows(keep, IntPtr.Zero);",
    '    return list.Count == 0 ? "none" : string.Join("|", list.ToArray());',
    "  }",
    "  public static string Alive(long hwnd) {",
    "    IntPtr h = new IntPtr(hwnd);",
    '    if (!IsWindow(h)) return "no";',
    '    if (IsParked(h)) return "min";',
    '    if (!IsWindowVisible(h) && !IsIconic(h)) return "no";',
    '    if (!IsIconic(h)) { int cloaked; DwmGetWindowAttribute(h, 14, out cloaked, 4); if (cloaked != 0) return "no"; }',
    '    return IsIconic(h) ? "min" : "yes";',
    "  }",
    "  static bool IsParked(IntPtr h) {",
    "    lock (qqParkGate) { return qqPark.ContainsKey(h.ToInt64()); }",
    "  }",
    "  static string ParkPath() {",
    '    string dir = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "work-project-flow");',
    "    try { System.IO.Directory.CreateDirectory(dir); } catch { }",
    '    return System.IO.Path.Combine(dir, "qq-park.txt");',
    "  }",
    "  static void SaveParkLocked() {",
    "    var lines = new List<string>();",
    "    foreach (var kv in qqPark) {",
    "      WINDOWPLACEMENT wp = kv.Value;",
    '      lines.Add(kv.Key + "|" + wp.flags + "|" + wp.showCmd + "|" + wp.ptMinPosition.x + "|" + wp.ptMinPosition.y + "|" + wp.ptMaxPosition.x + "|" + wp.ptMaxPosition.y + "|" + wp.rcNormalPosition.left + "|" + wp.rcNormalPosition.top + "|" + wp.rcNormalPosition.right + "|" + wp.rcNormalPosition.bottom);',
    "    }",
    "    try { System.IO.File.WriteAllLines(ParkPath(), lines.ToArray()); } catch { }",
    "  }",
    "  static void LoadPark() {",
    "    string path = ParkPath();",
    "    if (!System.IO.File.Exists(path)) return;",
    "    string[] lines; try { lines = System.IO.File.ReadAllLines(path); } catch { return; }",
    "    lock (qqParkGate) {",
    "      foreach (string line in lines) {",
    "        string[] p = line.Split('|');",
    "        if (p.Length != 11) continue;",
    "        try {",
    "          long hwnd = long.Parse(p[0]);",
    "          IntPtr win = new IntPtr(hwnd);",
    '          if (!IsWindow(win) || GetProp(win, "MyQqPark") == IntPtr.Zero) continue;',
    "          WINDOWPLACEMENT wp = new WINDOWPLACEMENT();",
    "          wp.length = Marshal.SizeOf(typeof(WINDOWPLACEMENT));",
    "          wp.flags = int.Parse(p[1]); wp.showCmd = int.Parse(p[2]);",
    "          wp.ptMinPosition.x = int.Parse(p[3]); wp.ptMinPosition.y = int.Parse(p[4]);",
    "          wp.ptMaxPosition.x = int.Parse(p[5]); wp.ptMaxPosition.y = int.Parse(p[6]);",
    "          wp.rcNormalPosition.left = int.Parse(p[7]); wp.rcNormalPosition.top = int.Parse(p[8]);",
    "          wp.rcNormalPosition.right = int.Parse(p[9]); wp.rcNormalPosition.bottom = int.Parse(p[10]);",
    "          qqPark[hwnd] = wp;",
    "        } catch { }",
    "      }",
    "      SaveParkLocked();",
    "    }",
    "  }",
    "  static void Unpark(IntPtr h) {",
    "    WINDOWPLACEMENT wp = new WINDOWPLACEMENT();",
    "    lock (qqParkGate) {",
    "      long key = h.ToInt64();",
    "      if (!qqPark.ContainsKey(key)) return;",
    "      wp = qqPark[key];",
    "      qqPark.Remove(key);",
    "      SaveParkLocked();",
    "    }",
    '    RemoveProp(h, "MyQqPark");',
    "    wp.length = Marshal.SizeOf(typeof(WINDOWPLACEMENT));",
    "    SetWindowPlacement(h, ref wp);",
    "  }",
    "  static void MinimizeHwnd(IntPtr h) {",
    "    if (!IsWindow(h)) return;",
    "    if (IsParked(h)) Unpark(h);",
    "    if (IsIconic(h)) return;",
    "    ShowWindow(h, 6);",
    "  }",
    "  public static void Minimize(long hwnd) {",
    "    MinimizeHwnd(new IntPtr(hwnd));",
    "  }",
    "  public static void Activate(long hwnd) {",
    "    IntPtr h = new IntPtr(hwnd);",
    "    if (!IsWindow(h)) return;",
    "    Unpark(h);",
    "    IntPtr fg = GetForegroundWindow();",
    "    uint fgPid;",
    "    uint fgThread = fg == IntPtr.Zero ? 0 : GetWindowThreadProcessId(fg, out fgPid);",
    "    uint pid;",
    "    uint targetThread = GetWindowThreadProcessId(h, out pid);",
    "    uint currentThread = GetCurrentThreadId();",
    "    bool fgAttached = fgThread != 0 && fgThread != currentThread && AttachThreadInput(currentThread, fgThread, true);",
    "    bool targetAttached = targetThread != 0 && targetThread != currentThread && targetThread != fgThread && AttachThreadInput(currentThread, targetThread, true);",
    "    try {",
    "      if (IsIconic(h)) ShowWindow(h, 9); else ShowWindow(h, 5);",
    "      BringWindowToTop(h);",
    "      SetForegroundWindow(h);",
    "    } finally {",
    "      if (targetAttached) AttachThreadInput(currentThread, targetThread, false);",
    "      if (fgAttached) AttachThreadInput(currentThread, fgThread, false);",
    "    }",
    "  }",
    "  static bool IsQqMain(IntPtr h) {",
    "    if (!IsWindowVisible(h) || IsIconic(h)) return false;",
    "    uint pid; string exe = ExeOf(h, out pid);",
    '    if (!exe.Equals("QQ.exe", StringComparison.OrdinalIgnoreCase)) return false;',
    "    var cls = new StringBuilder(256); GetClassName(h, cls, cls.Capacity);",
    '    if (cls.ToString() != "Chrome_WidgetWin_1") return false;',
    "    var title = new StringBuilder(64); GetWindowText(h, title, title.Capacity);",
    '    return title.ToString() == "QQ";',
    "  }",
    "  static void RefreshQqCloseRects() {",
    "    var list = new List<RECT>();",
    "    qqKeep = (h, l) => {",
    "      if (!IsQqMain(h)) return true;",
    "      RECT rc; if (!GetWindowRect(h, out rc)) return true;",
    "      int w = rc.right - rc.left; int ht = rc.bottom - rc.top;",
    "      if (w < 200 || ht < 120) return true;",
    "      list.Add(new RECT { left = rc.right - 80, top = rc.top, right = rc.right - 8, bottom = rc.top + 64 });",
    "      return true;",
    "    };",
    "    EnumWindows(qqKeep, IntPtr.Zero);",
    "    qqCloseRects = list.ToArray();",
    "  }",
    "  static bool ForegroundIsQq() {",
    "    IntPtr h = GetForegroundWindow(); if (h == IntPtr.Zero) return false;",
    "    IntPtr root = GetAncestor(h, 2); if (root != IntPtr.Zero) h = root;",
    "    return IsQqMain(h);",
    "  }",
    "  static IntPtr OnQqMouse(int nCode, IntPtr wParam, IntPtr lParam) {",
    "    if (nCode >= 0) {",
    "      long msg = wParam.ToInt64();",
    "      if (msg == 0x201 || msg == 0x202 || msg == 0x204) {",
    "        MSLLHOOKSTRUCT hs = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));",
    "        RECT[] rects = qqCloseRects;",
    "        for (int i = 0; i < rects.Length; i++) {",
    "          RECT r = rects[i];",
    "          if (hs.pt.x >= r.left && hs.pt.x < r.right && hs.pt.y >= r.top && hs.pt.y < r.bottom) return (IntPtr)1;",
    "        }",
    "      }",
    "    }",
    "    return CallNextHookEx(mouseHook, nCode, wParam, lParam);",
    "  }",
    "  static IntPtr OnQqKey(int nCode, IntPtr wParam, IntPtr lParam) {",
    "    if (nCode >= 0) {",
    "      long msg = wParam.ToInt64();",
    "      if (msg == 0x100 || msg == 0x104) {",
    "        KBDLLHOOKSTRUCT kb = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));",
    "        bool alt = (kb.flags & 0x20) != 0 || (GetAsyncKeyState(0x12) & 0x8000) != 0;",
    "        if (kb.vkCode == 0x73 && alt && ForegroundIsQq()) return (IntPtr)1;",
    "      }",
    "    }",
    "    return CallNextHookEx(keyHook, nCode, wParam, lParam);",
    "  }",
    "  public static void EnsureQqGuard() {",
    "    if (System.Threading.Interlocked.Exchange(ref qqGuardStarted, 1) != 0) return;",
    "    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }",
    "    var thread = new Thread(() => {",
    "      mouseProc = OnQqMouse;",
    "      keyProc = OnQqKey;",
    "      mouseHook = SetWindowsHookEx(14, mouseProc, IntPtr.Zero, 0);",
    "      keyHook = SetWindowsHookEx(13, keyProc, IntPtr.Zero, 0);",
    "      var timer = new System.Threading.Timer(_ => { try { RefreshQqCloseRects(); } catch { } }, null, 0, 400);",
    "      MSG msg;",
    "      while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) {",
    "        TranslateMessage(ref msg);",
    "        DispatchMessage(ref msg);",
    "      }",
    "      timer.Dispose();",
    "    });",
    "    thread.IsBackground = true;",
    "    thread.Start();",
    "  }",
    "  public static string TrayRect() {",
    '    IntPtr taskbar = FindWindow("Shell_TrayWnd", null);',
    '    if (taskbar == IntPtr.Zero) return "none";',
    "    ShowWindow(taskbar, 5);",
    '    IntPtr tray = FindWindowEx(taskbar, IntPtr.Zero, "TrayNotifyWnd", null);',
    '    if (tray == IntPtr.Zero) return "none";',
    '    RECT rc; if (!GetWindowRect(tray, out rc)) return "none";',
    "    int w = rc.right - rc.left; int h = rc.bottom - rc.top;",
    '    if (w < 40 || h < 20) return "none";',
    '    return rc.left + " " + rc.top + " " + w + " " + h;',
    "  }",
    "  public static string Battery() {",
    "    POWERSTATUS s;",
    '    if (!GetSystemPowerStatus(out s)) return "none";',
    '    if (s.BatteryFlag == 128 || s.BatteryLifePercent > 100) return "none";',
    "    int charging = (s.BatteryFlag & 8) != 0 ? 1 : 0;",
    "    int ac = s.ACLineStatus == 1 ? 1 : 0;",
    '    return s.BatteryLifePercent + " " + ac + " " + charging;',
    "  }",
    "  static IVolEndpoint MasterVolume() {",
    "    var en = (IVolDeviceEnumerator)new VolDeviceEnumerator();",
    "    IVolDevice dev;",
    "    en.GetDefaultAudioEndpoint(0, 0, out dev);",
    "    Guid iid = typeof(IVolEndpoint).GUID;",
    "    object obj;",
    "    dev.Activate(ref iid, 23, IntPtr.Zero, out obj);",
    "    return (IVolEndpoint)obj;",
    "  }",
    "  static string FormatVolume(IVolEndpoint vol) {",
    "    float level; bool mute; Guid ctx = Guid.Empty;",
    "    vol.GetMasterVolumeLevelScalar(out level);",
    "    vol.GetMute(out mute);",
    "    int pct = (int)Math.Round(level * 100f);",
    "    if (pct < 0) pct = 0; if (pct > 100) pct = 100;",
    '    return pct + " " + (mute ? "1" : "0");',
    "  }",
    "  public static string Volume() {",
    '    try { return FormatVolume(MasterVolume()); } catch { return "none"; }',
    "  }",
    "  public static string VolumeSet(int pct) {",
    "    if (pct < 0) pct = 0; if (pct > 100) pct = 100;",
    "    var vol = MasterVolume();",
    "    Guid ctx = Guid.Empty;",
    "    vol.SetMasterVolumeLevelScalar(pct / 100f, ref ctx);",
    "    bool mute; vol.GetMute(out mute);",
    "    if (mute && pct > 0) vol.SetMute(false, ref ctx);",
    "    return FormatVolume(vol);",
    "  }",
    "  public static string VolumeMute() {",
    "    var vol = MasterVolume();",
    "    Guid ctx = Guid.Empty;",
    "    bool mute; vol.GetMute(out mute);",
    "    vol.SetMute(!mute, ref ctx);",
    "    return FormatVolume(vol);",
    "  }",
    "  static IntPtr OnQqParkMouse(int nCode, IntPtr wParam, IntPtr lParam) {",
    "    if (nCode >= 0 && wParam.ToInt64() == 0x201) {",
    "      MSLLHOOKSTRUCT hs = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));",
    "      IntPtr hit = WindowFromPoint(hs.pt);",
    "      if (hit != IntPtr.Zero) {",
    "        IntPtr root = GetAncestor(hit, 2); if (root != IntPtr.Zero) hit = root;",
    "        if (IsQqMain(hit)) {",
    "          RECT rc;",
    "          if (GetWindowRect(hit, out rc)) {",
    "            int dpi = GetDpiForWindow(hit); if (dpi < 96) dpi = 96;",
    "            int btn = dpi * 46 / 96; int cap = dpi * 36 / 96;",
    "            int minL = rc.right - btn * 3; int minR = rc.right - btn * 2;",
    "            if (hs.pt.x >= minL && hs.pt.x < minR && hs.pt.y >= rc.top && hs.pt.y < rc.top + cap) {",
    "              IntPtr target = hit;",
    "              System.Threading.ThreadPool.QueueUserWorkItem(delegate(object state) {",
    "                try { MinimizeHwnd((IntPtr)state); } catch { }",
    "              }, target);",
    "              return (IntPtr)1;",
    "            }",
    "          }",
    "        }",
    "      }",
    "    }",
    "    return CallNextHookEx(mouseHook, nCode, wParam, lParam);",
    "  }",
    "  public static void EnsureQqPark() {",
    "    if (System.Threading.Interlocked.Exchange(ref qqParkStarted, 1) != 0) return;",
    "    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }",
    "    LoadPark();",
    "    long[] parked;",
    "    lock (qqParkGate) {",
    "      parked = new long[qqPark.Count];",
    "      qqPark.Keys.CopyTo(parked, 0);",
    "    }",
    "    for (int i = 0; i < parked.Length; i++) {",
    "      try { MinimizeHwnd(new IntPtr(parked[i])); } catch { }",
    "    }",
    "    var thread = new Thread(() => {",
    "      mouseProc = OnQqParkMouse;",
    "      mouseHook = SetWindowsHookEx(14, mouseProc, IntPtr.Zero, 0);",
    "      MSG msg;",
    "      while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) {",
    "        TranslateMessage(ref msg);",
    "        DispatchMessage(ref msg);",
    "      }",
    "    });",
    "    thread.IsBackground = true;",
    "    thread.Start();",
    "  }",
    '  [DllImport("shell32.dll", CharSet=CharSet.Unicode)] public static extern int SHGetKnownFolderPath(ref Guid id, int flags, IntPtr token, out IntPtr path);',
    "  static string ResolveExe(string raw) {",
    '    if (string.IsNullOrEmpty(raw)) return "";',
    '    if (!raw.StartsWith("{")) return raw;',
    "    int end = raw.IndexOf('}');",
    "    Guid id;",
    "    if (end < 2 || !Guid.TryParse(raw.Substring(1, end - 1), out id)) return raw;",
    "    IntPtr ptr;",
    '    if (SHGetKnownFolderPath(ref id, 0, IntPtr.Zero, out ptr) != 0 || ptr == IntPtr.Zero) return "";',
    "    string root = Marshal.PtrToStringUni(ptr);",
    "    Marshal.FreeCoTaskMem(ptr);",
    "    string rest = raw.Substring(end + 1).TrimStart('\\\\');",
    "    return string.IsNullOrEmpty(rest) ? root : System.IO.Path.Combine(root, rest);",
    "  }",
    "  static IntPtr FindExeWindow(string exeName) {",
    "    IntPtr hidden = IntPtr.Zero;",
    "    IntPtr visible = IntPtr.Zero;",
    "    int bestVis = -1;",
    "    int bestHid = -1;",
    "    keep = (h, l) => {",
    "      uint pid; string exe = ExeOf(h, out pid);",
    "      if (!exe.Equals(exeName, StringComparison.OrdinalIgnoreCase)) return true;",
    "      if (GetWindowTextLength(h) <= 0) return true;",
    "      RECT rc; if (!GetWindowRect(h, out rc)) return true;",
    "      int area = Math.Abs((rc.right - rc.left) * (rc.bottom - rc.top));",
    "      if (IsWindowVisible(h)) { if (area >= bestVis) { visible = h; bestVis = area; } }",
    "      else if (area >= bestHid) { hidden = h; bestHid = area; }",
    "      return true;",
    "    };",
    "    EnumWindows(keep, IntPtr.Zero);",
    "    return visible != IntPtr.Zero ? visible : hidden;",
    "  }",
    "  static IntPtr FindNotifyHost(string exeName) {",
    "    IntPtr found = IntPtr.Zero;",
    "    keep = (h, l) => {",
    "      var cls = new StringBuilder(180); GetClassName(h, cls, cls.Capacity);",
    "      string c = cls.ToString();",
    '      if (c != "Electron_NotifyIconHostWindow" && c.IndexOf("TrayIcon") < 0) return true;',
    "      uint pid; string exe = ExeOf(h, out pid);",
    "      if (!exe.Equals(exeName, StringComparison.OrdinalIgnoreCase)) return true;",
    "      found = h;",
    "      return false;",
    "    };",
    "    EnumWindows(keep, IntPtr.Zero);",
    "    return found;",
    "  }",
    "  static bool ClickNotifyHost(string exeName, int uid) {",
    "    IntPtr host = FindNotifyHost(exeName);",
    "    if (host == IntPtr.Zero) return false;",
    "    PostMessage(host, 0x8001, (IntPtr)uid, (IntPtr)0x201);",
    "    return true;",
    "  }",
    "  public static string NotifyIcons() {",
    "    var list = new List<string>();",
    '    RegistryKey root = Registry.CurrentUser.OpenSubKey(@"Control Panel\\NotifyIconSettings");',
    '    if (root == null) return "none";',
    "    foreach (string name in root.GetSubKeyNames()) {",
    "      if (list.Count >= 16) break;",
    "      RegistryKey sub = root.OpenSubKey(name);",
    "      if (sub == null) continue;",
    "      try {",
    '        object promoted = sub.GetValue("IsPromoted");',
    "        if (!(promoted is int) || (int)promoted != 1) continue;",
    '        string exe = ResolveExe(Convert.ToString(sub.GetValue("ExecutablePath")));',
    "        if (exe.Length == 0 || !System.IO.File.Exists(exe)) continue;",
    "        string baseName = System.IO.Path.GetFileNameWithoutExtension(exe);",
    '        if (baseName.Equals("OneDrive", StringComparison.OrdinalIgnoreCase)) continue;',
    "        if (Process.GetProcessesByName(baseName).Length == 0) continue;",
    '        byte[] png = sub.GetValue("IconSnapshot") as byte[];',
    '        string b64 = png == null || png.Length == 0 ? "" : Convert.ToBase64String(png);',
    '        string label = baseName.Replace("\\t", " ").Replace("\\u001e", " ");',
    '        list.Add(name + "\\t" + label + "\\t" + b64);',
    "      } catch { }",
    "      finally { sub.Close(); }",
    "    }",
    "    root.Close();",
    '    return list.Count == 0 ? "none" : string.Join("\\u001e", list.ToArray());',
    "  }",
    "  public static string NotifyClick(string id) {",
    '    if (id.Length == 0) return "err id";',
    `    for (int i = 0; i < id.Length; i++) { if (id[i] < '0' || id[i] > '9') return "err id"; }`,
    '    RegistryKey sub = Registry.CurrentUser.OpenSubKey(@"Control Panel\\NotifyIconSettings\\" + id);',
    '    if (sub == null) return "err missing";',
    "    string exe; int uid = 0;",
    "    try {",
    '      exe = ResolveExe(Convert.ToString(sub.GetValue("ExecutablePath")));',
    '      object uidObj = sub.GetValue("UID");',
    "      if (uidObj is int) uid = (int)uidObj;",
    "    } finally { sub.Close(); }",
    '    if (exe.Length == 0) return "err path";',
    "    string baseName = System.IO.Path.GetFileName(exe);",
    '    if (ClickNotifyHost(baseName, uid)) return "ok";',
    '    if (baseName.Equals("QQ.exe", StringComparison.OrdinalIgnoreCase)) return "err no-tray-host";',
    "    IntPtr h = FindExeWindow(baseName);",
    "    if (h == IntPtr.Zero) {",
    '      try { Process.Start(new ProcessStartInfo(exe) { UseShellExecute = true }); return "ok"; }',
    '      catch (Exception ex) { return "err " + ex.Message.Replace("\\r", " ").Replace("\\n", " "); }',
    "    }",
    "    Unpark(h);",
    "    Activate(h.ToInt64());",
    '    return "ok";',
    "  }",
    "  public static void Search() {",
    "    keybd_event(0x5B, 0, 0, UIntPtr.Zero);",
    "    keybd_event(0x53, 0, 0, UIntPtr.Zero);",
    "    keybd_event(0x53, 0, 2, UIntPtr.Zero);",
    "    keybd_event(0x5B, 0, 2, UIntPtr.Zero);",
    "  }",
    "}",
    "'@",
    "Add-Type -TypeDefinition $src -Language CSharp",
    "[WinAct]::EnsureQqPark()",
    "while ($true) {",
    "  $line = [Console]::In.ReadLine()",
    "  if ($null -eq $line) { break }",
    "  $line = $line.Trim()",
    "  if ($line -eq '') { continue }",
    "  try {",
    "    if ($line -eq 'search') { [WinAct]::Search(); [Console]::Out.WriteLine('ok') }",
    "    elseif ($line -eq 'tray') { [Console]::Out.WriteLine([WinAct]::TrayRect()) }",
    "    elseif ($line -eq 'fg') { [Console]::Out.WriteLine([WinAct]::Foreground()) }",
    "    elseif ($line -eq 'battery') { [Console]::Out.WriteLine([WinAct]::Battery()) }",
    "    elseif ($line -eq 'vol') { [Console]::Out.WriteLine([WinAct]::Volume()) }",
    "    elseif ($line -eq 'volmute') { [Console]::Out.WriteLine([WinAct]::VolumeMute()) }",
    "    elseif ($line.StartsWith('volset ')) { [Console]::Out.WriteLine([WinAct]::VolumeSet([int]$line.Substring(7))) }",
    "    elseif ($line.StartsWith('apps ')) { [Console]::Out.WriteLine([WinAct]::Apps([uint32]$line.Substring(5))) }",
    "    elseif ($line -eq 'nicons') { [Console]::Out.WriteLine([WinAct]::NotifyIcons()) }",
    "    elseif ($line.StartsWith('nclick ')) { [Console]::Out.WriteLine([WinAct]::NotifyClick($line.Substring(7).Trim())) }",
    "    elseif ($line.StartsWith('alive ')) { [Console]::Out.WriteLine([WinAct]::Alive([int64]$line.Substring(6))) }",
    "    elseif ($line.StartsWith('list ')) { [Console]::Out.WriteLine([WinAct]::List($line.Substring(5))) }",
    "    elseif ($line.StartsWith('min ')) { [WinAct]::Minimize([int64]$line.Substring(4)); [Console]::Out.WriteLine('ok') }",
    "    elseif ($line.StartsWith('act ')) { [WinAct]::Activate([int64]$line.Substring(4)); [Console]::Out.WriteLine('ok') }",
    "    else { [Console]::Out.WriteLine('err unknown') }",
    "  } catch { [Console]::Out.WriteLine('err ' + $_.Exception.Message) }",
    "  [Console]::Out.Flush()",
    "}",
    ""
  ].join("\r\n");
}
function rejectWindowQueue(err) {
  while (windowQueue.length > 0) {
    const slot = windowQueue.shift();
    if (!slot || slot.done) continue;
    slot.done = true;
    slot.reject(err);
  }
}
function ensureWindowHelper() {
  if (windowHelper && windowHelper.exitCode === null && !windowHelper.killed) return windowHelper;
  const scriptPath = path.join(app.getPath("userData"), "win-window-helper.ps1");
  writeFileSync(scriptPath, windowHelperScript(), "utf8");
  const proc = spawn(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath],
    { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }
  );
  windowHelper = proc;
  windowHelperBuf = "";
  const dropWindow = (err) => {
    noteHelperPipeError(
      proc,
      err,
      () => {
        if (windowHelper === proc) windowHelper = null;
      },
      rejectWindowQueue
    );
  };
  proc.stdin.on("error", dropWindow);
  proc.stdout.on("error", dropWindow);
  proc.stderr.on("error", dropWindow);
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk) => {
    windowHelperBuf += chunk;
    let idx = windowHelperBuf.indexOf("\n");
    while (idx >= 0) {
      const line = windowHelperBuf.slice(0, idx).replace(/\r$/, "").trim();
      windowHelperBuf = windowHelperBuf.slice(idx + 1);
      idx = windowHelperBuf.indexOf("\n");
      if (!line) continue;
      const slot = windowQueue.shift();
      if (!slot || slot.done) continue;
      slot.done = true;
      slot.resolve(line);
    }
  });
  proc.on("exit", () => {
    if (windowHelper === proc) windowHelper = null;
    rejectWindowQueue(new Error("窗口助手进程已退出"));
  });
  proc.stderr.setEncoding("utf8");
  proc.stderr.on("data", (chunk) => {
    const text = chunk.trim();
    if (text) console.warn("[desktop-shell] window", text);
  });
  return proc;
}
function sendWindowCommand(cmd) {
  const proc = ensureWindowHelper();
  return new Promise((resolve, reject) => {
    const slot = { done: false, resolve, reject };
    const timer = setTimeout(() => {
      if (slot.done) return;
      slot.done = true;
      reject(new Error(`窗口命令超时: ${cmd}`));
    }, 8e3);
    const finish = slot.resolve;
    slot.resolve = (line) => {
      clearTimeout(timer);
      finish(line);
    };
    windowQueue.push(slot);
    writeHelperLine(proc, cmd, (err) => {
      if (slot.done) return;
      slot.done = true;
      clearTimeout(timer);
      const index = windowQueue.indexOf(slot);
      if (index >= 0) windowQueue.splice(index, 1);
      if (windowHelper === proc) windowHelper = null;
      reject(err);
    });
  });
}
async function rememberExternalForeground() {
  try {
    const line = await sendWindowCommand("fg");
    const matched = /^(\d+) (\d+) (\S+)$/.exec(line);
    if (!matched) return;
    const pid = Number(matched[1]);
    if (pid === process.pid) return;
    lastExternalForeground = { pid, hwnd: matched[2], exe: matched[3] };
  } catch {
  }
}
function startForegroundWatch() {
  if (foregroundWatch || process.platform !== "win32") return;
  void rememberExternalForeground();
  foregroundWatch = setInterval(() => {
    void rememberExternalForeground();
  }, 400);
}
function stopForegroundWatch() {
  if (!foregroundWatch) return;
  clearInterval(foregroundWatch);
  foregroundWatch = null;
}
async function openWindowsSearch() {
  if (process.platform !== "win32") {
    return { success: false, message: "只有 Windows 能打开搜索" };
  }
  try {
    if (desktopBar && !desktopBar.isDestroyed()) desktopBar.blur();
    const line = await sendWindowCommand("search");
    if (line !== "ok") return { success: false, message: line || "打不开搜索" };
    return { success: true, message: "已打开搜索" };
  } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : String(e) };
  }
}
function noteBroughtToFront(hwnd, exe) {
  lastExternalForeground = { pid: (lastExternalForeground == null ? void 0 : lastExternalForeground.pid) ?? 0, hwnd, exe };
}
function noteMinimizedFromBar(hwnd) {
  if ((lastExternalForeground == null ? void 0 : lastExternalForeground.hwnd) === hwnd) lastExternalForeground = null;
}
async function toggleOrLaunchShortcut(exeName) {
  if (!isExeFileName(exeName)) return false;
  const line = await sendWindowCommand(`list ${exeName}`);
  if (!line || line === "none" || line.startsWith("err")) return false;
  const windows = line.split("|").map((item) => {
    const [hwnd, flag] = item.trim().split(" ");
    return { hwnd, minimized: flag === "m" };
  }).filter((item) => /^\d+$/.test(item.hwnd));
  if (windows.length === 0) return false;
  if (desktopBar && !desktopBar.isDestroyed()) desktopBar.blur();
  const front = windows.find((item) => !item.minimized && item.hwnd === (lastExternalForeground == null ? void 0 : lastExternalForeground.hwnd));
  if (front) {
    const minimized = await sendWindowCommand(`min ${front.hwnd}`);
    if (minimized === "ok") noteMinimizedFromBar(front.hwnd);
    return minimized === "ok";
  }
  const target = windows.find((item) => !item.minimized) ?? windows[0];
  const activated = await sendWindowCommand(`act ${target.hwnd}`);
  if (activated === "ok") noteBroughtToFront(target.hwnd, exeName);
  return activated === "ok";
}
async function focusLaunchedShortcut(exeName) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 350));
    try {
      const line = await sendWindowCommand(`list ${exeName}`);
      if (!line || line === "none" || line.startsWith("err")) continue;
      const windows = line.split("|").map((item) => {
        const [hwnd, flag] = item.trim().split(" ");
        return { hwnd, minimized: flag === "m" };
      }).filter((item) => /^\d+$/.test(item.hwnd));
      const target = windows.find((item) => !item.minimized) ?? windows[0];
      if (!target) continue;
      if (desktopBar && !desktopBar.isDestroyed()) desktopBar.blur();
      const activated = await sendWindowCommand(`act ${target.hwnd}`);
      if (activated === "ok") {
        noteBroughtToFront(target.hwnd, exeName);
        return;
      }
    } catch {
    }
  }
}
const taskbarWindowIconCache = /* @__PURE__ */ new Map();
const taskbarWindowOrder = [];
const taskbarWindowSnapshot = /* @__PURE__ */ new Map();
async function windowAliveState(hwnd) {
  if (!/^\d+$/.test(hwnd)) return "no";
  try {
    const line = await sendWindowCommand(`alive ${hwnd}`);
    if (line === "min" || line === "yes") return line;
  } catch {
    return "yes";
  }
  return "no";
}
async function freezeTaskbarWindowOrder(current) {
  const byHwnd = new Map(current.map((item) => [item.hwnd, item]));
  for (const item of current) {
    const prev = taskbarWindowSnapshot.get(item.hwnd);
    const title = item.minimized && (prev == null ? void 0 : prev.title) ? prev.title : item.title || (prev == null ? void 0 : prev.title) || item.title;
    taskbarWindowSnapshot.set(item.hwnd, {
      title,
      iconDataUrl: item.iconDataUrl || (prev == null ? void 0 : prev.iconDataUrl) || "",
      exePath: item.exePath || (prev == null ? void 0 : prev.exePath) || ""
    });
    item.title = title;
    item.iconDataUrl = item.iconDataUrl || (prev == null ? void 0 : prev.iconDataUrl) || "";
  }
  const missing = [...taskbarWindowSnapshot.keys()].filter((hwnd) => !byHwnd.has(hwnd));
  await Promise.all(
    missing.map(async (hwnd) => {
      const snap = taskbarWindowSnapshot.get(hwnd);
      if (!snap) return;
      const state = await windowAliveState(hwnd);
      if (state === "no") {
        taskbarWindowSnapshot.delete(hwnd);
        return;
      }
      byHwnd.set(hwnd, {
        hwnd,
        title: snap.title,
        minimized: state === "min",
        active: false,
        iconDataUrl: snap.iconDataUrl,
        exePath: snap.exePath
      });
    })
  );
  const live = new Set(byHwnd.keys());
  const ordered = [];
  for (const hwnd of taskbarWindowOrder) {
    const item = byHwnd.get(hwnd);
    if (!item) continue;
    ordered.push(item);
    byHwnd.delete(hwnd);
  }
  for (const item of byHwnd.values()) ordered.push(item);
  taskbarWindowOrder.splice(
    0,
    taskbarWindowOrder.length,
    ...ordered.map((item) => item.hwnd).filter((hwnd) => live.has(hwnd))
  );
  return ordered;
}
async function taskbarWindowIcon(exePath) {
  const cached = taskbarWindowIconCache.get(exePath);
  if (cached !== void 0) return cached;
  let iconDataUrl = "";
  try {
    if (exePath && existsSync(exePath)) {
      const image = await app.getFileIcon(exePath, { size: "small" });
      if (!image.isEmpty()) iconDataUrl = image.toDataURL();
    }
  } catch {
    iconDataUrl = "";
  }
  taskbarWindowIconCache.set(exePath, iconDataUrl);
  return iconDataUrl;
}
async function listOpenTaskbarWindows() {
  if (process.platform !== "win32") return [];
  const line = await sendWindowCommand(`apps ${process.pid}`);
  if (!line || line === "none" || line.startsWith("err")) return [];
  const rows = line.split("");
  const windows = [];
  for (const row of rows) {
    const [hwnd, flag, exePath, ...titleParts] = row.split("	");
    if (!hwnd || !/^\d+$/.test(hwnd)) continue;
    const title = titleParts.join("	").trim();
    if (!title) continue;
    windows.push({
      hwnd,
      title,
      minimized: flag === "m",
      active: (lastExternalForeground == null ? void 0 : lastExternalForeground.hwnd) === hwnd,
      iconDataUrl: "",
      exePath: exePath ?? ""
    });
  }
  for (const item of windows) {
    item.iconDataUrl = await taskbarWindowIcon(item.exePath);
  }
  return (await freezeTaskbarWindowOrder(windows)).map((item) => ({
    hwnd: item.hwnd,
    title: item.title,
    minimized: item.minimized,
    active: item.active,
    iconDataUrl: item.iconDataUrl
  }));
}
async function listTrayIcons() {
  if (process.platform !== "win32") return [];
  const line = await sendWindowCommand("nicons");
  if (!line || line === "none" || line.startsWith("err")) return [];
  const rows = [];
  for (const row of line.split("")) {
    const [id, name, b64] = row.split("	");
    if (!id || !/^\d+$/.test(id)) continue;
    if (/onedrive/i.test(name || "")) continue;
    rows.push({
      id,
      name: name || "托盘",
      iconDataUrl: b64 ? `data:image/png;base64,${b64}` : ""
    });
  }
  return rows;
}
async function clickTrayIcon(id) {
  if (!/^\d+$/.test(id)) return { success: false, message: "托盘图标无效" };
  if (desktopBar && !desktopBar.isDestroyed()) desktopBar.blur();
  const line = await sendWindowCommand(`nclick ${id}`);
  if (line !== "ok") return { success: false, message: line || "打不开托盘图标" };
  return { success: true, message: "" };
}
async function toggleTaskbarWindow(hwnd) {
  if (!/^\d+$/.test(hwnd)) return { success: false, message: "窗口无效" };
  const windows = await listOpenTaskbarWindows();
  const target = windows.find((item) => item.hwnd === hwnd);
  if (!target) return { success: false, message: "窗口已关闭" };
  if (desktopBar && !desktopBar.isDestroyed()) desktopBar.blur();
  const front = !target.minimized && (lastExternalForeground == null ? void 0 : lastExternalForeground.hwnd) === hwnd;
  const line = await sendWindowCommand(front ? `min ${hwnd}` : `act ${hwnd}`);
  if (line !== "ok") return { success: false, message: line || "切换窗口失败" };
  if (front) noteMinimizedFromBar(hwnd);
  else noteBroughtToFront(hwnd, (lastExternalForeground == null ? void 0 : lastExternalForeground.exe) ?? "");
  return { success: true, message: "" };
}
async function launchTaskbarShortcut(lnkPath) {
  const dir = path.resolve(pinnedTaskbarDir());
  const resolved = path.resolve(String(lnkPath));
  const prefix = dir.endsWith(path.sep) ? dir : dir + path.sep;
  if (!resolved.toLowerCase().startsWith(prefix.toLowerCase()) || !resolved.toLowerCase().endsWith(".lnk")) {
    return { success: false, message: "快捷方式路径无效" };
  }
  const exeName = shortcutExeName(resolved);
  try {
    if (await toggleOrLaunchShortcut(exeName)) {
      return { success: true, message: "" };
    }
  } catch (e) {
    console.warn("[desktop-shell] 切换已有窗口失败，改为打开快捷方式", e);
  }
  const error = await shell.openPath(resolved);
  if (error) return { success: false, message: error };
  if (isExeFileName(exeName)) void focusLaunchedShortcut(exeName);
  return { success: true, message: "已打开" };
}
async function restoreForegroundForKeyboard(target) {
  if (!target || !/^\d+$/.test(target.hwnd)) return;
  try {
    const alive = await windowAliveState(target.hwnd);
    if (alive !== "yes") return;
    await sendWindowCommand(`act ${target.hwnd}`);
  } catch {
  }
}
async function toggleTouchKeyboard() {
  if (process.platform !== "win32") {
    return { success: false, message: "只有 Windows 能唤起虚拟键盘" };
  }
  const restoreTo = lastExternalForeground;
  if (desktopBar && !desktopBar.isDestroyed()) desktopBar.blur();
  const scriptPath = path.join(app.getPath("userData"), "touch-keyboard.ps1");
  const ps = [
    "$src = @'",
    "using System;",
    "using System.Runtime.InteropServices;",
    '[ComImport, Guid("4ce576fa-83dc-4F88-951c-9d0782b4e376")]',
    "public class UIHostNoLaunch {}",
    '[ComImport, Guid("37c994e7-432b-4834-a2f7-dce1f13b834b")]',
    "[InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]",
    "public interface ITipInvocation { void Toggle(IntPtr hwnd); }",
    "public static class TouchKeyboardToggle {",
    '  [DllImport("user32.dll")]',
    "  public static extern IntPtr GetDesktopWindow();",
    "  public static void Toggle() {",
    "    UIHostNoLaunch host = new UIHostNoLaunch();",
    "    ITipInvocation tip = (ITipInvocation)host;",
    "    tip.Toggle(GetDesktopWindow());",
    "    Marshal.ReleaseComObject(host);",
    "  }",
    "}",
    "'@",
    "Add-Type -TypeDefinition $src -Language CSharp",
    "[TouchKeyboardToggle]::Toggle()",
    ""
  ].join("\r\n");
  writeFileSync(scriptPath, ps, "utf8");
  try {
    await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath],
      { windowsHide: true, timeout: 15e3 }
    );
    await restoreForegroundForKeyboard(restoreTo);
    return { success: true, message: "已切换虚拟键盘" };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.warn("[desktop-shell] 触摸键盘切换失败，改开屏幕键盘", message);
    try {
      const child = spawn("osk.exe", [], { detached: true, stdio: "ignore", windowsHide: false });
      child.unref();
      await restoreForegroundForKeyboard(restoreTo);
      return { success: true, message: "已打开屏幕键盘" };
    } catch (err) {
      return {
        success: false,
        message: err instanceof Error ? err.message : message
      };
    }
  }
}
function openTaskManager() {
  if (process.platform !== "win32") {
    return { success: false, message: "只有 Windows 能打开任务管理器" };
  }
  const exe = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "taskmgr.exe");
  if (!existsSync(exe)) return { success: false, message: "找不到任务管理器" };
  try {
    const child = spawn(exe, [], { detached: true, stdio: "ignore", windowsHide: false });
    child.unref();
    return { success: true, message: "已打开任务管理器" };
  } catch (err) {
    return { success: false, message: err instanceof Error ? err.message : String(err) };
  }
}
const VOLUME_POPUP_WIDTH = 320;
const VOLUME_POPUP_HEIGHT = 480;
function hideVolumePopup() {
  if (volumeWin && !volumeWin.isDestroyed()) volumeWin.hide();
}
function showVolumePopup() {
  const bounds = screen.getPrimaryDisplay().bounds;
  const barHeight = desktopBar && !desktopBar.isDestroyed() ? desktopBar.getBounds().height : DESKTOP_BAR_HEIGHT;
  const x = bounds.x + bounds.width - VOLUME_POPUP_WIDTH - 8;
  const y = bounds.y + bounds.height - barHeight - VOLUME_POPUP_HEIGHT - 8;
  if (!volumeWin || volumeWin.isDestroyed()) {
    const iconPath = resolveWindowIconPath();
    const win = new BrowserWindow({
      ...iconPath ? { icon: iconPath } : {},
      x,
      y,
      width: VOLUME_POPUP_WIDTH,
      height: VOLUME_POPUP_HEIGHT,
      frame: false,
      thickFrame: false,
      roundedCorners: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      // 主动唤出的弹窗保持置顶（任务栏本体已不置顶，不受全屏游戏诉求影响）
      alwaysOnTop: true,
      focusable: true,
      show: false,
      autoHideMenuBar: true,
      backgroundColor: "#1b1b1b",
      webPreferences: {
        preload: path.join(__dirname$1, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    });
    volumeWin = win;
    win.setAlwaysOnTop(true, "pop-up-menu");
    win.on("blur", () => {
      setTimeout(() => {
        if (win.isDestroyed() || !win.isVisible() || win.isFocused()) return;
        win.hide();
      }, 160);
    });
    win.on("close", (event) => {
      if (!isQuitting) {
        event.preventDefault();
        win.hide();
      }
    });
    loadRendererInto(win, { shell: "taskbar", volume: "1" });
  }
  volumeWin.setBounds({ x, y, width: VOLUME_POPUP_WIDTH, height: VOLUME_POPUP_HEIGHT });
  volumeWin.show();
  volumeWin.focus();
}
function toggleVolumePopup() {
  if (volumeWin && !volumeWin.isDestroyed() && volumeWin.isVisible()) {
    hideVolumePopup();
    return false;
  }
  showVolumePopup();
  return true;
}
async function confirmPushThenShutdownFromBar() {
  const parent = desktopBar && !desktopBar.isDestroyed() ? desktopBar : mainWindow && !mainWindow.isDestroyed() ? mainWindow : void 0;
  const options = {
    type: "warning",
    buttons: ["取消", "push 并关机"],
    defaultId: 0,
    cancelId: 0,
    title: "push 后关机",
    message: "git push 成功后 60 秒关机",
    detail: "将执行 git add、commit、push。push 失败则不关机，关机前可在底栏取消。",
    noLink: true
  };
  const { response } = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
  if (response !== 1) return { success: false, message: "已取消" };
  return triggerGitPushNowFromUi(void 0, { shutdownAfter: true });
}
const QQ_OCCLUSION_FLAG = "--disable-features=CalculateNativeWinOcclusion";
async function patchQqShortcuts() {
  if (process.platform !== "win32") return;
  const roots = [
    path.join(process.env.ProgramData || "C:\\ProgramData", "Microsoft", "Windows", "Start Menu", "Programs"),
    path.join(process.env.APPDATA || "", "Microsoft", "Windows", "Start Menu"),
    path.join(process.env.APPDATA || "", "Microsoft", "Internet Explorer", "Quick Launch", "User Pinned", "TaskBar")
  ];
  const visit = async (dir) => {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(full);
        continue;
      }
      if (!entry.name.toLowerCase().endsWith(".lnk")) continue;
      try {
        const link = shell.readShortcutLink(full);
        if (path.basename(link.target || "").toLowerCase() !== "qq.exe") continue;
        const args = link.args || "";
        if (args.includes("CalculateNativeWinOcclusion")) continue;
        shell.writeShortcutLink(full, "update", {
          target: link.target,
          args: `${args} ${QQ_OCCLUSION_FLAG}`.trim()
        });
      } catch (err) {
        console.warn("[desktop-shell] 写入 QQ 启动参数失败", full, err);
      }
    }
  };
  for (const root of roots) await visit(root);
}
async function startDesktopShell(cacheCleared) {
  clearDesktopShellUserQuit();
  if (diskSaysNativeTaskbarHidden()) nativeTaskbarHidden = true;
  void patchQqShortcuts();
  hookDesktopShellMetrics();
  createDesktopBar(cacheCleared);
  startDesktopBarKeepVisible();
  setTimeout(suppressDwmNotificationWindow, 600);
  setTimeout(suppressDwmNotificationWindow, 1600);
  if (process.platform !== "win32") return;
  process.once("exit", () => {
    if (!nativeTaskbarHidden) return;
    try {
      restoreNativeTaskbarSync();
    } catch (err) {
      console.warn("[desktop-shell] 退出时恢复任务栏失败", err);
    }
  });
  startForegroundWatch();
  if (!readHideNativeTaskbarPref()) return;
  const result = await setNativeTaskbarHidden(true, { persist: false });
  markStartup("native-taskbar-hidden", result.success ? "ok" : `失败：${result.message}`);
  if (!result.success) {
    console.warn("[desktop-shell] 启动时隐藏任务栏失败", result.message);
  }
}
function resolveSafePath(requested) {
  const resolved = path.resolve(requested);
  return resolved;
}
async function ensureParentDir(filePath) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
}
const fileLockQueues = /* @__PURE__ */ new Map();
const FILE_LOCK_STALE_MS = 5e3;
const FILE_LOCK_RETRY_MS = 25;
const FILE_LOCK_TIMEOUT_MS = 5e3;
async function acquireLockFile(lockPath) {
  const deadline = Date.now() + FILE_LOCK_TIMEOUT_MS;
  await ensureParentDir(lockPath);
  for (; ; ) {
    try {
      const handle = await fs.open(lockPath, "wx");
      await handle.writeFile(String(process.pid), "utf8");
      await handle.close();
      return;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      try {
        const st = await fs.stat(lockPath);
        if (Date.now() - st.mtimeMs > FILE_LOCK_STALE_MS) {
          await fs.unlink(lockPath).catch(() => void 0);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() > deadline) {
        throw new Error(`获取文件锁超时：${lockPath}`);
      }
      await new Promise((r) => setTimeout(r, FILE_LOCK_RETRY_MS));
    }
  }
}
async function withFileLock(targetPath, fn) {
  const key = path.resolve(targetPath);
  const lockPath = `${key}.lock`;
  const prev = fileLockQueues.get(key) ?? Promise.resolve();
  const run = prev.then(
    async () => {
      await acquireLockFile(lockPath);
      try {
        return await fn();
      } finally {
        await fs.unlink(lockPath).catch(() => void 0);
      }
    },
    async () => {
      await acquireLockFile(lockPath);
      try {
        return await fn();
      } finally {
        await fs.unlink(lockPath).catch(() => void 0);
      }
    }
  );
  fileLockQueues.set(
    key,
    run.then(
      () => void 0,
      () => void 0
    )
  );
  return run;
}
async function writeFileAtomic(filePath, content) {
  await ensureParentDir(filePath);
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, content);
  await fs.rename(tmp, filePath);
}
async function writeWin32CodepageFile(filePath, content, codepage) {
  if (process.platform !== "win32") {
    await fs.writeFile(filePath, content, "utf8");
    return;
  }
  const tmp = `${filePath}.${process.pid}.utf8tmp`;
  await fs.writeFile(tmp, content, "utf8");
  const ps = [
    "$utf8 = New-Object System.Text.UTF8Encoding $false",
    `$enc = [Text.Encoding]::GetEncoding(${codepage})`,
    `$t = [IO.File]::ReadAllText(${JSON.stringify(tmp)}, $utf8)`,
    `[IO.File]::WriteAllText(${JSON.stringify(filePath)}, $t, $enc)`
  ].join("; ");
  try {
    await execFileAsync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps], {
      timeout: 12e4,
      windowsHide: true
    });
  } finally {
    await fs.unlink(tmp).catch(() => void 0);
  }
}
async function openCadDxfOnce(filePath) {
  if (process.platform !== "win32") {
    const err = await shell.openPath(filePath);
    return err || null;
  }
  const scriptPath = path.join(resolveRepoRoot(), ".vscode", "scripts", "open-cad-dxf.ps1");
  try {
    await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath, "-FilePath", filePath],
      { timeout: 9e4, windowsHide: true }
    );
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
const APP_CACHE_SUBDIR = "app-cache";
const YESTERDAY_REVIEW_DAILY_POPUP_KEY = "yesterday_review_daily_popup_last_date_v2";
const YESTERDAY_REVIEW_DAILY_POPUP_ENABLED_KEY = "yesterday_review_daily_popup_enabled_v1";
function appCacheFilePath(key) {
  const safe = key.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 180) || "key";
  return path.join(app.getPath("userData"), APP_CACHE_SUBDIR, `${safe}.json`);
}
function attachWindowToTray(win) {
  win.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      hideToTray();
    }
  });
}
function loadRendererInto(win, query) {
  if (VITE_DEV_SERVER_URL) {
    const u = new URL(VITE_DEV_SERVER_URL);
    for (const [k, v] of Object.entries(query)) {
      u.searchParams.set(k, v);
    }
    void win.loadURL(u.toString());
  } else {
    const indexPath = path.join(RENDERER_DIST, "index.html");
    const fileHref = pathToFileURL(indexPath).href;
    const u = new URL(fileHref);
    for (const [k, v] of Object.entries(query)) {
      u.searchParams.set(k, String(v));
    }
    void win.loadURL(u.toString());
  }
}
function attachWebContentsFocusOnActivate(win) {
  win.on("focus", () => {
    if (!win.isDestroyed() && win.isFocused()) {
      win.webContents.focus();
    }
  });
}
function isHttpOrHttpsUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}
function isAppRendererUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "file:") {
      return true;
    }
    if (!VITE_DEV_SERVER_URL) {
      return false;
    }
    return parsed.origin === new URL(VITE_DEV_SERVER_URL).origin;
  } catch {
    return false;
  }
}
function shouldOpenInDefaultBrowser(url) {
  return isHttpOrHttpsUrl(url) && !isAppRendererUrl(url);
}
function attachOpenExternalLinksInDefaultBrowser(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (shouldOpenInDefaultBrowser(url)) {
      void shell.openExternal(url);
      return { action: "deny" };
    }
    return { action: "allow" };
  });
  contents.on("will-navigate", (event, url) => {
    if (!shouldOpenInDefaultBrowser(url)) {
      return;
    }
    event.preventDefault();
    void shell.openExternal(url);
  });
}
function refocusRendererFromIpc(event) {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed() || !win.isFocused()) {
    return;
  }
  event.sender.focus();
}
function createWindow() {
  const iconPath = resolveWindowIconPath();
  const win = new BrowserWindow({
    ...iconPath ? { icon: iconPath } : {},
    width: 580,
    height: 800,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname$1, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  mainWindow = win;
  setupTray();
  attachWindowToTray(win);
  attachWebContentsFocusOnActivate(win);
  loadRendererInto(win, {});
  return win;
}
const DETACHED_WINDOW_DEFAULT = { width: 640, height: 820 };
const KIRA_MINI_INPUT_SIZE = { width: 480, height: 132 };
const DETACHED_WINDOW_SIZE = {
  todoTask: { width: 960, height: 820 },
  extraPartList: { width: 960, height: 820 },
  diary: { width: 1100, height: 860 },
  yesterdayReview: { width: 920, height: 860 },
  workflowHall: { width: 1100, height: 860 },
  materialPrepCalc: { width: 980, height: 820 }
};
const DETACHED_ORB_SIZE = 56;
const DETACHED_WINDOWS_SESSION_KEY = "detached_windows.v1";
const detachedExpandedBounds = /* @__PURE__ */ new Map();
const detachedOrbPosition = /* @__PURE__ */ new Map();
const detachedPopupBoundsByTab = /* @__PURE__ */ new Map();
const detachedWindowMeta = /* @__PURE__ */ new Map();
let persistDetachedSessionEnabled = true;
function detachedOrbCacheKey(tab) {
  return `detached_orb_position.v1.${tab}`;
}
async function loadDetachedOrbPosition(tab) {
  try {
    const raw = await fs.readFile(appCacheFilePath(detachedOrbCacheKey(tab)), "utf8");
    const j = JSON.parse(raw);
    const x = Number(j.x);
    const y = Number(j.y);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      return { x: Math.round(x), y: Math.round(y) };
    }
  } catch {
  }
  return null;
}
function saveDetachedOrbPosition(tab, pos) {
  void (async () => {
    try {
      const filePath = appCacheFilePath(detachedOrbCacheKey(tab));
      await ensureParentDir(filePath);
      await fs.writeFile(
        filePath,
        JSON.stringify({ x: Math.round(pos.x), y: Math.round(pos.y) }),
        "utf8"
      );
    } catch {
    }
  })();
}
function rememberDetachedOrbPosition(win, bounds) {
  const b = bounds ?? win.getBounds();
  const pos = { x: Math.round(b.x), y: Math.round(b.y) };
  detachedOrbPosition.set(win.id, pos);
  const meta = detachedWindowMeta.get(win.id);
  if (meta) {
    saveDetachedOrbPosition(meta.initialTab, pos);
  }
}
function normalizeOrbPosition(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const o = raw;
  const x = Number(o.x);
  const y = Number(o.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }
  return { x: Math.round(x), y: Math.round(y) };
}
function parseDetachedWindowMode(raw) {
  return raw === "popup" || raw === "float" ? raw : void 0;
}
function resolveDetachedWindowMode(extraQuery, restore, explicit) {
  return explicit ?? (extraQuery.autoReview === "1" ? "popup" : "float");
}
function parseDetachedExtraQuery(raw) {
  if (!raw || typeof raw !== "object") {
    return void 0;
  }
  const o = raw;
  const out = {};
  if (o.autoReview === true || o.autoReview === "1") {
    out.autoReview = "1";
  }
  return Object.keys(out).length > 0 ? out : void 0;
}
function collectDetachedWindowsForSession() {
  const out = [];
  for (const [winId, meta] of detachedWindowMeta) {
    if (meta.mode !== "float") {
      continue;
    }
    const win = BrowserWindow.fromId(winId);
    if (!win || win.isDestroyed()) {
      continue;
    }
    const bounds = win.getBounds();
    const expandedFromMap = normalizeDetachedBounds(detachedExpandedBounds.get(winId));
    const expandedBounds = expandedFromMap ?? {
      x: bounds.x,
      y: bounds.y,
      width: meta.defaultWidth,
      height: meta.defaultHeight
    };
    const orbPos = detachedOrbPosition.get(winId) ?? { x: bounds.x, y: bounds.y };
    const extraQuery = Object.keys(meta.extraQuery).length > 0 ? meta.extraQuery : void 0;
    out.push({
      tab: meta.initialTab,
      orbCollapsed: true,
      expandedBounds,
      mode: "float",
      orbBounds: orbPos,
      ...extraQuery ? { extraQuery } : {}
    });
  }
  return out;
}
function persistDetachedWindowsSession() {
  if (!persistDetachedSessionEnabled) {
    return;
  }
  void (async () => {
    try {
      const filePath = appCacheFilePath(DETACHED_WINDOWS_SESSION_KEY);
      await withFileLock(
        filePath,
        () => writeFileAtomic(filePath, JSON.stringify({ version: 1, windows: collectDetachedWindowsForSession() }))
      );
    } catch {
    }
  })();
}
async function loadDetachedWindowsSession() {
  try {
    const raw = await fs.readFile(appCacheFilePath(DETACHED_WINDOWS_SESSION_KEY), "utf8");
    const j = JSON.parse(raw);
    if (j.version !== 1 || !Array.isArray(j.windows)) {
      return [];
    }
    const out = [];
    for (const item of j.windows) {
      if (!item || typeof item !== "object") {
        continue;
      }
      const o = item;
      const tabRaw = typeof o.tab === "string" ? o.tab : "";
      if (!isRootTab(tabRaw)) {
        continue;
      }
      const expandedBounds = normalizeDetachedBounds(o.expandedBounds);
      if (!expandedBounds) {
        continue;
      }
      const orbBounds = normalizeOrbPosition(o.orbBounds) ?? void 0;
      const extraQuery = parseDetachedExtraQuery(o.extraQuery);
      const mode = parseDetachedWindowMode(o.mode);
      out.push({
        tab: tabRaw,
        orbCollapsed: o.orbCollapsed === true,
        expandedBounds,
        ...mode ? { mode } : {},
        ...orbBounds ? { orbBounds } : {},
        ...extraQuery ? { extraQuery } : {}
      });
    }
    return out;
  } catch {
    return [];
  }
}
async function restoreDetachedWindowsOnStartup() {
  if (process.env.FEUDAL_ELECTRON_WINDOWS !== "1") return;
  persistDetachedSessionEnabled = false;
  try {
    const entries = await loadDetachedWindowsSession();
    for (const entry of entries) {
      if (entry.mode === "popup") {
        continue;
      }
      openDetachedOrb(entry.tab, entry.extraQuery ?? {}, {
        orbBounds: entry.orbBounds,
        expandedBounds: entry.expandedBounds
      });
    }
  } finally {
    persistDetachedSessionEnabled = true;
    persistDetachedWindowsSession();
  }
}
function rememberDetachedPopupBoundsFromWindow(win) {
  var _a2;
  const meta = detachedWindowMeta.get(win.id);
  if (!meta || meta.mode !== "popup") {
    return;
  }
  if (((_a2 = meta.extraQuery) == null ? void 0 : _a2.mini) === "1") {
    return;
  }
  const bounds = win.getBounds();
  if (bounds.width <= DETACHED_ORB_SIZE || bounds.height <= DETACHED_ORB_SIZE) {
    return;
  }
  const saved = {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height
  };
  detachedExpandedBounds.set(win.id, saved);
  detachedPopupBoundsByTab.set(meta.initialTab, saved);
}
function attachDetachedWindowPersistenceHandlers(win) {
  const onBoundsChanged = () => {
    if (win.isDestroyed()) {
      return;
    }
    const meta = detachedWindowMeta.get(win.id);
    if (!meta) {
      return;
    }
    if (meta.mode === "float") {
      rememberDetachedOrbPosition(win);
      persistDetachedWindowsSession();
      return;
    }
    rememberDetachedPopupBoundsFromWindow(win);
    persistDetachedWindowsSession();
  };
  win.on("moved", onBoundsChanged);
  win.on("resized", onBoundsChanged);
}
function setDetachedOrbShape(win) {
  if (process.platform !== "win32" && process.platform !== "darwin") {
    return;
  }
  const size = DETACHED_ORB_SIZE;
  const radius = size / 2;
  const rects = [];
  for (let y = 0; y < size; y += 1) {
    const dy = y + 0.5 - radius;
    const halfWidth = Math.sqrt(Math.max(0, radius * radius - dy * dy));
    const width = Math.ceil(halfWidth * 2);
    const x = Math.floor(radius - halfWidth);
    if (width > 0) {
      rects.push({ x, y, width, height: 1 });
    }
  }
  win.setShape(rects);
}
function normalizeDetachedBounds(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const o = raw;
  const bounds = {
    x: Number(o.x),
    y: Number(o.y),
    width: Number(o.width),
    height: Number(o.height)
  };
  if (!Number.isFinite(bounds.x) || !Number.isFinite(bounds.y) || !Number.isFinite(bounds.width) || !Number.isFinite(bounds.height) || bounds.width <= DETACHED_ORB_SIZE || bounds.height <= DETACHED_ORB_SIZE) {
    return null;
  }
  return bounds;
}
function setupDetachedOrbWindow(win, orbPos) {
  win.setMinimumSize(DETACHED_ORB_SIZE, DETACHED_ORB_SIZE);
  win.setMaximumSize(DETACHED_ORB_SIZE, DETACHED_ORB_SIZE);
  win.setResizable(false);
  win.setBounds(
    {
      x: orbPos.x,
      y: orbPos.y,
      width: DETACHED_ORB_SIZE,
      height: DETACHED_ORB_SIZE
    },
    false
  );
  rememberDetachedOrbPosition(win, orbPos);
  setDetachedOrbShape(win);
}
function findDetachedWindowByTab(tab, mode, extraQuery) {
  var _a2, _b, _c, _d;
  const wantHall = ((extraQuery == null ? void 0 : extraQuery.hallTab) ?? "").trim();
  const wantExcel = ((extraQuery == null ? void 0 : extraQuery.excelPath) ?? "").trim().toLowerCase();
  const wantPrepMachine = ((extraQuery == null ? void 0 : extraQuery.prepMachineName) ?? "").trim();
  const wantPrepOrder = ((extraQuery == null ? void 0 : extraQuery.prepOrderFolderName) ?? "").trim();
  for (const [winId, meta] of detachedWindowMeta) {
    if (meta.initialTab !== tab) {
      continue;
    }
    if (mode && meta.mode !== mode) {
      continue;
    }
    const haveHall = (((_a2 = meta.extraQuery) == null ? void 0 : _a2.hallTab) ?? "").trim();
    if (wantHall !== haveHall) {
      continue;
    }
    const haveExcel = (((_b = meta.extraQuery) == null ? void 0 : _b.excelPath) ?? "").trim().toLowerCase();
    if (wantExcel !== haveExcel) {
      continue;
    }
    const havePrepMachine = (((_c = meta.extraQuery) == null ? void 0 : _c.prepMachineName) ?? "").trim();
    if (wantPrepMachine !== havePrepMachine) {
      continue;
    }
    const havePrepOrder = (((_d = meta.extraQuery) == null ? void 0 : _d.prepOrderFolderName) ?? "").trim();
    if (wantPrepOrder !== havePrepOrder) {
      continue;
    }
    const win = BrowserWindow.fromId(winId);
    if (win && !win.isDestroyed()) {
      return win;
    }
  }
  return null;
}
function detachedWindowTitle(initialTab, extraQuery) {
  if (extraQuery.mini === "1") {
    return "Kira 输入";
  }
  if (extraQuery.hallTab === "material") {
    return "备料汇总";
  }
  if (extraQuery.hallTab === "catalog") {
    return "整机目录BOM";
  }
  if (extraQuery.hallTab === "partBom") {
    const order = (extraQuery.orderFolderName ?? "").trim();
    return order ? `零件 BOM · ${order}` : "零件 BOM";
  }
  const prepMachine = (extraQuery.prepMachineName ?? "").trim();
  if (prepMachine) {
    const order = (extraQuery.prepOrderFolderName ?? "").trim();
    return order ? `${prepMachine} · ${order}` : prepMachine;
  }
  return ROOT_TAB_LABELS[initialTab];
}
function fillDetachedHallExtraQuery(o, extraQuery) {
  const hallTab = String(o.hallTab ?? "").trim();
  if (hallTab === "tables" || hallTab === "material" || hallTab === "catalog" || hallTab === "partBom") {
    extraQuery.hallTab = hallTab;
  }
  const excelPath = String(o.excelPath ?? "").trim();
  if (excelPath) {
    extraQuery.excelPath = excelPath;
  }
  const assemblyPath = String(o.assemblyPath ?? "").trim();
  if (assemblyPath) {
    extraQuery.assemblyPath = assemblyPath;
  }
  const orderFolderName = String(o.orderFolderName ?? "").trim();
  if (orderFolderName) {
    extraQuery.orderFolderName = orderFolderName;
  }
  const exportType = String(o.exportType ?? "").trim();
  if (exportType) {
    extraQuery.exportType = exportType;
  }
  const prepMachineName = String(o.prepMachineName ?? "").trim();
  if (prepMachineName) {
    extraQuery.prepMachineName = prepMachineName;
  }
  const prepOrderFolderName = String(o.prepOrderFolderName ?? "").trim();
  if (prepOrderFolderName) {
    extraQuery.prepOrderFolderName = prepOrderFolderName;
  }
  const targetUnits = String(o.targetUnits ?? "").trim();
  if (targetUnits) {
    extraQuery.targetUnits = targetUnits;
  }
}
function getDetachedWindowStatusForTab(tab) {
  var _a2;
  const orbWin = findDetachedWindowByTab(tab, "float");
  const popupWin = findDetachedWindowByTab(tab, "popup");
  if (!orbWin && !popupWin) {
    return { open: false };
  }
  return {
    open: !!orbWin,
    orbCollapsed: !!orbWin,
    popupOpen: !!popupWin,
    visible: (_a2 = orbWin ?? popupWin) == null ? void 0 : _a2.isVisible()
  };
}
function broadcastDetachedWindowStatus(tab) {
  const status = { tab, ...getDetachedWindowStatusForTab(tab) };
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send("detached-window:status-changed", status);
    }
  }
}
const PART_DRAWING_STATUS_IPC_CHANNEL = "part-drawing-status:cache-updated";
let partDrawingStatusWatchDebounce = null;
function broadcastPartDrawingStatusCacheUpdated() {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(PART_DRAWING_STATUS_IPC_CHANNEL);
    }
  }
}
function schedulePartDrawingStatusCacheBroadcast() {
  if (partDrawingStatusWatchDebounce) {
    clearTimeout(partDrawingStatusWatchDebounce);
  }
  partDrawingStatusWatchDebounce = setTimeout(() => {
    partDrawingStatusWatchDebounce = null;
    broadcastPartDrawingStatusCacheUpdated();
  }, 150);
}
function startPartDrawingStatusFileWatcher() {
  try {
    const jsonPath = buildPartDrawingStatusLatestJsonFullPath(app.getPath("appData"));
    const dir = path.dirname(jsonPath);
    const targetName = PART_DRAWING_STATUS_LATEST_FILENAME.toLowerCase();
    if (!existsSync(dir)) {
      try {
        mkdirSync(dir, { recursive: true });
      } catch {
        return;
      }
    }
    const watcher = watch(dir, (eventType, filename) => {
      if (!filename) {
        return;
      }
      if (String(filename).toLowerCase() !== targetName) {
        return;
      }
      if (eventType !== "change" && eventType !== "rename") {
        return;
      }
      schedulePartDrawingStatusCacheBroadcast();
    });
    watcher.on("error", (err) => {
      console.warn("[part-drawing-status] fs.watch 错误", err);
    });
  } catch (e) {
    console.warn("[part-drawing-status] 监听落盘 JSON 失败", e);
  }
}
function focusDetachedWindow(win) {
  if (win.isMinimized()) {
    win.restore();
  }
  win.show();
  win.focus();
  const meta = detachedWindowMeta.get(win.id);
  if (meta) {
    broadcastDetachedWindowStatus(meta.initialTab);
  }
}
function closeDetachedWindowForTab(tab) {
  for (const [winId, meta] of detachedWindowMeta) {
    if (meta.initialTab !== tab) {
      continue;
    }
    const win = BrowserWindow.fromId(winId);
    if (win && !win.isDestroyed()) {
      win.close();
    }
  }
}
function attachDetachedWindowClosedHandler(win, initialTab) {
  win.on("close", () => {
    if (!win.isDestroyed()) {
      rememberDetachedPopupBoundsFromWindow(win);
    }
  });
  win.on("closed", () => {
    detachedExpandedBounds.delete(win.id);
    detachedOrbPosition.delete(win.id);
    detachedWindowMeta.delete(win.id);
    persistDetachedWindowsSession();
    broadcastDetachedWindowStatus(initialTab);
  });
}
function resolveDetachedPopupBounds(tab, override) {
  const fromOverride = normalizeDetachedBounds(override);
  if (fromOverride) {
    return fromOverride;
  }
  const saved = normalizeDetachedBounds(detachedPopupBoundsByTab.get(tab));
  if (saved) {
    return saved;
  }
  const size = DETACHED_WINDOW_SIZE[tab] ?? DETACHED_WINDOW_DEFAULT;
  return { width: size.width, height: size.height };
}
function openDetachedOrb(initialTab, extraQuery = {}, restore) {
  if (process.env.FEUDAL_ELECTRON_WINDOWS !== "1") {
    void openAppInBrowser({ initialTab, ...extraQuery });
    return;
  }
  const existing = findDetachedWindowByTab(initialTab, "float", extraQuery);
  if (existing) {
    focusDetachedWindow(existing);
    return;
  }
  const iconPath = resolveWindowIconPath();
  const size = DETACHED_WINDOW_SIZE[initialTab] ?? DETACHED_WINDOW_DEFAULT;
  const tabLabel = detachedWindowTitle(initialTab, extraQuery);
  const savedOrb = (restore == null ? void 0 : restore.orbBounds) ?? null;
  const orbPos = savedOrb ?? { x: 0, y: 0 };
  const win = new BrowserWindow({
    ...iconPath ? { icon: iconPath } : {},
    x: orbPos.x,
    y: orbPos.y,
    width: DETACHED_ORB_SIZE,
    height: DETACHED_ORB_SIZE,
    minWidth: DETACHED_ORB_SIZE,
    minHeight: DETACHED_ORB_SIZE,
    maxWidth: DETACHED_ORB_SIZE,
    maxHeight: DETACHED_ORB_SIZE,
    resizable: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    title: tabLabel,
    show: false,
    webPreferences: {
      preload: path.join(__dirname$1, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  if (restore == null ? void 0 : restore.expandedBounds) {
    detachedExpandedBounds.set(win.id, restore.expandedBounds);
  } else {
    detachedExpandedBounds.set(win.id, {
      x: orbPos.x,
      y: orbPos.y,
      width: size.width,
      height: size.height
    });
  }
  detachedWindowMeta.set(win.id, {
    initialTab,
    defaultWidth: size.width,
    defaultHeight: size.height,
    extraQuery,
    orbCollapsed: true,
    mode: "float"
  });
  if (savedOrb) {
    detachedOrbPosition.set(win.id, savedOrb);
  } else {
    void loadDetachedOrbPosition(initialTab).then((pos) => {
      if (pos && !win.isDestroyed()) {
        detachedOrbPosition.set(win.id, pos);
        setupDetachedOrbWindow(win, pos);
      }
    });
  }
  attachDetachedWindowPersistenceHandlers(win);
  attachDetachedWindowClosedHandler(win, initialTab);
  attachWebContentsFocusOnActivate(win);
  win.once("ready-to-show", () => {
    const pos = detachedOrbPosition.get(win.id) ?? savedOrb ?? (() => {
      const display = screen.getPrimaryDisplay();
      const { width, height } = display.workAreaSize;
      const { x: wx, y: wy } = display.workArea;
      return {
        x: Math.round(wx + width - DETACHED_ORB_SIZE - 24),
        y: Math.round(wy + height - DETACHED_ORB_SIZE - 24)
      };
    })();
    setupDetachedOrbWindow(win, pos);
    win.show();
    suppressDwmNotificationWindow();
    persistDetachedWindowsSession();
    broadcastDetachedWindowStatus(initialTab);
  });
  loadRendererInto(win, {
    initialTab,
    detached: "1",
    windowMode: "float",
    ...extraQuery
  });
}
function openDetachedPopup(initialTab, extraQuery = {}) {
  if (process.env.FEUDAL_ELECTRON_WINDOWS !== "1") {
    void openAppInBrowser({ initialTab, ...extraQuery });
    return;
  }
  const existing = findDetachedWindowByTab(initialTab, "popup", extraQuery);
  if (existing) {
    focusDetachedWindow(existing);
    return;
  }
  const isMiniInput = extraQuery.mini === "1";
  const iconPath = resolveWindowIconPath();
  const size = isMiniInput ? KIRA_MINI_INPUT_SIZE : DETACHED_WINDOW_SIZE[initialTab] ?? DETACHED_WINDOW_DEFAULT;
  const tabLabel = detachedWindowTitle(initialTab, extraQuery);
  const bounds = isMiniInput ? { width: size.width, height: size.height } : resolveDetachedPopupBounds(initialTab);
  const win = new BrowserWindow({
    ...iconPath ? { icon: iconPath } : {},
    ...bounds,
    minWidth: isMiniInput ? 260 : 320,
    minHeight: isMiniInput ? 90 : 240,
    // 迷你输入浮窗：无边框（无标题栏/菜单栏），拖动与关闭由渲染层承接
    frame: !isMiniInput,
    ...isMiniInput ? { autoHideMenuBar: true } : {},
    alwaysOnTop: true,
    skipTaskbar: true,
    title: tabLabel,
    show: false,
    webPreferences: {
      preload: path.join(__dirname$1, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  detachedWindowMeta.set(win.id, {
    initialTab,
    defaultWidth: size.width,
    defaultHeight: size.height,
    extraQuery,
    orbCollapsed: false,
    mode: "popup"
  });
  const persistentBounds = normalizeDetachedBounds(bounds);
  if (persistentBounds) {
    detachedPopupBoundsByTab.set(initialTab, persistentBounds);
    detachedExpandedBounds.set(win.id, persistentBounds);
  }
  attachDetachedWindowPersistenceHandlers(win);
  attachDetachedWindowClosedHandler(win, initialTab);
  attachWebContentsFocusOnActivate(win);
  win.once("ready-to-show", () => {
    rememberDetachedPopupBoundsFromWindow(win);
    win.show();
    persistDetachedWindowsSession();
    broadcastDetachedWindowStatus(initialTab);
  });
  loadRendererInto(win, {
    initialTab,
    detached: "1",
    windowMode: "popup",
    ...extraQuery
  });
}
function openDetachedWindow(initialTab, extraQuery = {}, _restore, options) {
  if (!isRootTab(initialTab)) {
    return;
  }
  const mode = resolveDetachedWindowMode(extraQuery, _restore, options == null ? void 0 : options.mode);
  if (mode === "popup") {
    openDetachedPopup(initialTab, extraQuery);
    return;
  }
  openDetachedOrb(initialTab, extraQuery);
}
app.on("web-contents-created", (_event, contents) => {
  attachOpenExternalLinksInDefaultBrowser(contents);
});
app.whenReady().then(async () => {
  markStartup("whenReady");
  const cacheCleared = VITE_DEV_SERVER_URL ? session.defaultSession.clearCache().then(() => markStartup("clearCache-done")).catch((err) => {
    console.warn("[electron] 清空 HTTP 缓存失败（忽略）", err);
  }) : Promise.resolve();
  void startDesktopShell(cacheCleared);
  void bootDeferredServices();
  app.on("activate", () => {
    const bar = desktopBar;
    if (bar && !bar.isDestroyed()) {
      bar.show();
      return;
    }
    createDesktopBar();
  });
}).catch((err) => {
  console.error("[electron] app.whenReady 失败", err);
});
async function bootDeferredServices() {
  startPartDrawingStatusFileWatcher();
  void purgeTStartupRowsFromPluginLogDb();
  try {
    await initGitPushSchedule();
    await loadCodeSyncConfig();
    startCodeSyncWatcher();
    startCodeSyncLocalTriggerServer();
    void refreshGitNeedsPushCache();
    startGitNeedsPushCacheTimer();
  } catch (err) {
    console.error("[electron] 后台服务启动失败", err);
  }
}
app.on("window-all-closed", () => {
  if (desktopBar && !desktopBar.isDestroyed()) return;
  if (process.platform !== "darwin") app.quit();
});
app.on("before-quit", (event) => {
  isQuitting = true;
  persistDetachedWindowsSession();
  stopTaskbarRehide();
  if (!appRelaunchingForRestart) markDesktopShellUserQuit();
  const taskbarPending = process.platform === "win32" && !appRelaunchingForRestart && !taskbarQuitRestoreDone;
  if (taskbarPending) {
    event.preventDefault();
    if (!taskbarQuitRestoreInFlight) {
      taskbarQuitRestoreInFlight = true;
      void restoreNativeTaskbarForQuit().catch((err) => {
        console.warn("[desktop-shell] 退出时恢复任务栏失败", err);
      }).finally(() => {
        taskbarQuitRestoreDone = true;
        app.quit();
      });
    }
  }
  resetShutdownPushStateIfStale();
  if (!appRelaunchingForRestart && !shutdownGitPushState.settled) {
    event.preventDefault();
    void startShutdownGitPush().finally(() => {
      app.quit();
    });
  }
});
app.on("browser-window-created", (_event, win) => {
  if (process.platform !== "win32") return;
  win.on("query-session-end", (event) => {
    resetShutdownPushStateIfStale();
    if (shutdownGitPushState.settled) return;
    if (gitNeedsPushCache.cached !== true) {
      void startShutdownGitPush();
      return;
    }
    if (Array.isArray(event.reasons) && event.reasons.length > 0 && event.reasons.every((reason) => reason === "close-app")) {
      return;
    }
    const wantsLogoff = Array.isArray(event.reasons) && event.reasons.includes("logoff");
    event.preventDefault();
    void (async () => {
      try {
        await startShutdownGitPush();
        if (!shutdownGitPushState.rearmDone) {
          shutdownGitPushState.rearmDone = true;
          await armWindowsShutdown(
            3,
            wantsLogoff ? "关机自动 push 已完成，注销" : "关机自动 push 已完成，3 秒后继续关机",
            wantsLogoff ? "/l" : "/s"
          );
        }
      } catch {
      } finally {
        shutdownGitPushState.settled = true;
        shutdownGitPushState.settledAt = Date.now();
      }
    })();
  });
});
app.on("will-quit", () => {
  if (process.platform === "win32" && (nativeTaskbarHidden || diskSaysNativeTaskbarHidden())) {
    try {
      restoreNativeTaskbarSync();
    } catch (err) {
      console.warn("[desktop-shell] 退出时恢复任务栏失败", err);
    }
  }
  destroyTray();
  stopDesktopShell();
  clearGitPushScheduleTimer();
  clearSourceMachineAutoPushListeners();
  stopGitNeedsPushCacheTimer();
  stopCodeSyncWatcher();
  stopCodeSyncLocalTriggerServer();
});
ipcMain.handle("fs:readText", async (_e, filePath) => {
  const p = resolveSafePath(String(filePath));
  return await fs.readFile(p, "utf8");
});
ipcMain.handle("fs:stat", async (_e, filePath) => {
  const p = resolveSafePath(String(filePath));
  try {
    const st = await fs.stat(p);
    return { exists: true, mtimeMs: st.mtimeMs, size: st.size };
  } catch {
    return { exists: false, mtimeMs: 0, size: 0 };
  }
});
ipcMain.handle("fs:readBinary", async (_e, filePath) => {
  const p = resolveSafePath(String(filePath));
  return (await fs.readFile(p)).toString("base64");
});
ipcMain.handle("app:relaunch", () => {
  setTimeout(() => {
    isQuitting = true;
    appRelaunchingForRestart = true;
    app.relaunch();
    app.quit();
  }, 120);
});
ipcMain.handle("fs:writeText", async (_e, filePath, content, encoding) => {
  const p = resolveSafePath(String(filePath));
  await ensureParentDir(p);
  const enc = String(encoding || "utf8").toLowerCase();
  if (enc === "gbk" || enc === "gb2312" || enc === "cp936") {
    await writeWin32CodepageFile(p, String(content), 936);
    return;
  }
  await fs.writeFile(p, String(content), "utf8");
});
ipcMain.handle("plugin-logs:read", async () => {
  var _a2, _b, _c;
  const dbPath = path.join(app.getPath("appData"), "SolidWorksAddinStudy", "plugin_logs.db");
  try {
    const SQL = await loadSqlJs();
    const db = new SQL.Database(await fs.readFile(dbPath));
    let rows = [];
    let withDate = false;
    let withCaller = false;
    try {
      const dated = db.exec("SELECT id, timestamp_ms, plugin, title, content, year, month, day, local_date, caller_folder FROM plugin_logs ORDER BY timestamp_ms DESC, id DESC LIMIT 200");
      rows = ((_a2 = dated[0]) == null ? void 0 : _a2.values) ?? [];
      withDate = true;
      withCaller = true;
    } catch {
      try {
        const dated = db.exec("SELECT id, timestamp_ms, plugin, title, content, year, month, day, local_date FROM plugin_logs ORDER BY timestamp_ms DESC, id DESC LIMIT 200");
        rows = ((_b = dated[0]) == null ? void 0 : _b.values) ?? [];
        withDate = true;
      } catch {
        const result = db.exec("SELECT id, timestamp_ms, plugin, title, content FROM plugin_logs ORDER BY timestamp_ms DESC, id DESC LIMIT 200");
        rows = ((_c = result[0]) == null ? void 0 : _c.values) ?? [];
      }
    }
    db.close();
    return rows.map((row) => ({
      id: Number(row[0]),
      timestamp: Number(row[1]),
      plugin: String(row[2] ?? ""),
      title: String(row[3] ?? ""),
      content: String(row[4] ?? ""),
      year: withDate && row[5] != null ? Number(row[5]) : void 0,
      month: withDate && row[6] != null ? Number(row[6]) : void 0,
      day: withDate && row[7] != null ? Number(row[7]) : void 0,
      localDate: withDate && row[8] != null ? String(row[8]) : void 0,
      callerFolder: withCaller && row[9] != null ? String(row[9]) : void 0
    }));
  } catch {
    return [];
  }
});
ipcMain.handle("plugin-logs:clear", async () => {
  const dbPath = path.join(app.getPath("appData"), "SolidWorksAddinStudy", "plugin_logs.db");
  const SQL = await loadSqlJs();
  const db = new SQL.Database(await fs.readFile(dbPath));
  db.run("DELETE FROM plugin_logs");
  const exported = db.export();
  db.close();
  await fs.writeFile(dbPath, Buffer.from(exported));
});
const T_STARTUP_LOG_FILE = "t-startup.log";
function resolveTStartupLogPath() {
  const root = process.env.APP_ROOT ?? path.join(__dirname$1, "..");
  return path.join(root, T_STARTUP_LOG_FILE);
}
function decodeTStartupLog(raw) {
  return raw[0] === 255 && raw[1] === 254 ? raw.toString("utf16le").slice(1) : raw.toString("utf8");
}
ipcMain.handle("t-startup-log:read", async () => {
  const file = resolveTStartupLogPath();
  try {
    const [raw, stat] = await Promise.all([fs.readFile(file), fs.stat(file)]);
    return {
      exists: true,
      content: decodeTStartupLog(raw),
      mtimeMs: stat.mtimeMs,
      size: raw.length
    };
  } catch {
    return { exists: false, content: "", mtimeMs: 0, size: 0 };
  }
});
ipcMain.handle("t-startup-log:clear", async () => {
  const file = resolveTStartupLogPath();
  try {
    await fs.writeFile(file, "", "utf8");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});
async function purgeTStartupRowsFromPluginLogDb() {
  var _a2, _b, _c;
  const dbPath = path.join(app.getPath("appData"), "SolidWorksAddinStudy", "plugin_logs.db");
  if (!existsSync(dbPath)) return;
  try {
    const SQL = await loadSqlJs();
    const db = new SQL.Database(await fs.readFile(dbPath));
    try {
      const before = db.exec("SELECT COUNT(*) FROM plugin_logs WHERE plugin = '启动脚本'");
      const count = Number(((_c = (_b = (_a2 = before[0]) == null ? void 0 : _a2.values) == null ? void 0 : _b[0]) == null ? void 0 : _c[0]) ?? 0);
      if (count > 0) {
        db.run("DELETE FROM plugin_logs WHERE plugin = '启动脚本'");
        const exported = db.export();
        await fs.writeFile(dbPath, Buffer.from(exported));
        console.warn(`[electron] 已从插件日志库清理 ${count} 条历史 t.ps1 日志行`);
      }
    } finally {
      db.close();
    }
  } catch (err) {
    console.warn("[electron] 清理插件日志库中的 t.ps1 历史行失败（忽略）", err);
  }
}
ipcMain.handle("kira:auto-login", async () => {
  try {
    const candidates = [
      path.join(app.getAppPath(), "..", "..", "KiraAI", "data", "webui.json"),
      "E:\\code\\KiraAI\\data\\webui.json"
    ];
    let accessToken = "";
    for (const p of candidates) {
      try {
        const parsed = JSON.parse(await fs.readFile(p, "utf-8"));
        if (parsed.access_token) {
          accessToken = parsed.access_token;
          break;
        }
      } catch {
      }
    }
    if (!accessToken) {
      return { error: "未找到 KiraAI 访问令牌（E:\\code\\KiraAI\\data\\webui.json）" };
    }
    const resp = await fetch("http://127.0.0.1:5267/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ access_token: accessToken })
    });
    if (!resp.ok) return { error: `KiraAI 登录失败（HTTP ${resp.status}）` };
    const data = await resp.json();
    if (!data.access_token) return { error: "KiraAI 登录响应缺少 token" };
    return { jwt: data.access_token };
  } catch (err) {
    return { error: `KiraAI 登录异常：${String(err)}` };
  }
});
const KIRA_WEBUI_PORT = 5267;
const KIRA_ASSISTANT_LOG_REL = path.join("data", "kira_assistant.log");
const KIRA_LOG_MAX_CHARS = 4e5;
function kiraProjectCandidates(payload) {
  return [
    typeof (payload == null ? void 0 : payload.projectPath) === "string" ? payload.projectPath.trim() : "",
    path.join(app.getAppPath(), "..", "..", "KiraAI"),
    "E:\\code\\KiraAI"
  ].filter((candidate) => candidate.length > 0);
}
function kiraAssistantLogPath(projectDir) {
  return path.join(projectDir, KIRA_ASSISTANT_LOG_REL);
}
function findKiraProjectDir(payload) {
  for (const projectDir of kiraProjectCandidates(payload)) {
    const python = path.join(projectDir, "venv", "Scripts", "python.exe");
    const mainPy = path.join(projectDir, "main.py");
    if (existsSync(python) && existsSync(mainPy)) return projectDir;
  }
  return null;
}
function resolveKiraAssistantLogPath(payload) {
  for (const projectDir2 of kiraProjectCandidates(payload)) {
    const logPath = kiraAssistantLogPath(projectDir2);
    if (existsSync(logPath)) return logPath;
  }
  const projectDir = findKiraProjectDir(payload);
  return projectDir ? kiraAssistantLogPath(projectDir) : null;
}
async function findKiraPidByPort() {
  try {
    const { stdout } = await execFileAsync("netstat.exe", ["-ano"]);
    for (const line of stdout.split("\n")) {
      if (!line.includes(`:${KIRA_WEBUI_PORT} `) || !line.includes("LISTENING")) continue;
      const columns = line.trim().split(/\s+/);
      const pid = Number(columns[columns.length - 1]);
      if (Number.isInteger(pid) && pid > 0) return pid;
    }
  } catch {
  }
  return null;
}
function spawnKiraHidden(projectDir) {
  const python = path.join(projectDir, "venv", "Scripts", "python.exe");
  const dataDir = path.join(projectDir, "data");
  mkdirSync(dataDir, { recursive: true });
  const logPath = kiraAssistantLogPath(projectDir);
  const stamp = (/* @__PURE__ */ new Date()).toLocaleString("zh-CN", { hour12: false });
  appendFileSync(logPath, `
===== ${stamp} 启动 KiraAI（后台无窗口） =====
`, "utf8");
  const outFd = openSync(logPath, "a");
  try {
    const child = spawn(python, ["-u", "main.py", "--disable-webui-auth"], {
      cwd: projectDir,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", outFd, outFd],
      env: {
        ...process.env,
        PYTHONUNBUFFERED: "1",
        PYTHONIOENCODING: "utf-8"
      }
    });
    child.on("error", (err) => {
      try {
        appendFileSync(
          logPath,
          `[工作助手] 进程错误：${err instanceof Error ? err.message : String(err)}
`,
          "utf8"
        );
      } catch {
      }
    });
    child.unref();
    if (!child.pid) {
      return { success: false, message: "未能创建 KiraAI 进程（无 PID）。" };
    }
    return {
      success: true,
      message: "已在后台启动 KiraAI（不弹出终端），日志在本页下方，服务就绪后会自动加载。",
      detached: true
    };
  } catch (err) {
    return {
      success: false,
      message: `KiraAI 启动失败：${err instanceof Error ? err.message : String(err)}`
    };
  } finally {
    try {
      closeSync(outFd);
    } catch {
    }
  }
}
ipcMain.handle(
  "kira:start",
  async (_e, payload) => {
    if (process.platform !== "win32") {
      return { success: false, message: "KiraAI 启动当前仅在 Windows 上可用。" };
    }
    if (await findKiraPidByPort() !== null) {
      return { success: true, message: "KiraAI 已在运行（端口已监听），无需再次启动。" };
    }
    const projectDir = findKiraProjectDir(payload);
    if (!projectDir) {
      return {
        success: false,
        message: "未找到 KiraAI（目录下需同时存在 main.py 与 venv\\Scripts\\python.exe）。请在通用设置中填写正确的本地项目地址。"
      };
    }
    return spawnKiraHidden(projectDir);
  }
);
ipcMain.handle("kira:read-log", async (_e, payload) => {
  const logPath = resolveKiraAssistantLogPath(payload);
  if (!logPath || !existsSync(logPath)) {
    return { exists: false, content: "", mtimeMs: 0, size: 0, path: logPath ?? "" };
  }
  try {
    const st = statSync(logPath);
    let content = readFileSync(logPath, "utf8");
    if (content.length > KIRA_LOG_MAX_CHARS) content = content.slice(-KIRA_LOG_MAX_CHARS);
    return { exists: true, content, mtimeMs: st.mtimeMs, size: st.size, path: logPath };
  } catch (err) {
    return {
      exists: false,
      content: "",
      mtimeMs: 0,
      size: 0,
      path: logPath,
      error: err instanceof Error ? err.message : String(err)
    };
  }
});
ipcMain.handle("kira:clear-log", async (_e, payload) => {
  const logPath = resolveKiraAssistantLogPath(payload);
  if (!logPath) return { ok: false, error: "未找到 KiraAI 日志文件" };
  try {
    writeFileSync(logPath, "", "utf8");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});
ipcMain.handle(
  "kira:restart",
  async (_e, payload) => {
    if (process.platform !== "win32") {
      return { success: false, message: "KiraAI 重启当前仅在 Windows 上可用。" };
    }
    const pid = await findKiraPidByPort();
    if (pid === null) {
      return {
        success: false,
        message: `未发现正在运行的 KiraAI（端口 ${KIRA_WEBUI_PORT} 无监听进程）。`
      };
    }
    try {
      await execFileAsync("taskkill", ["/F", "/T", "/PID", String(pid)]);
    } catch (err) {
      return {
        success: false,
        message: `结束 KiraAI 进程失败：${err instanceof Error ? err.message : String(err)}`
      };
    }
    for (let i = 0; i < 20; i++) {
      if (await findKiraPidByPort() === null) break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    const projectDir = findKiraProjectDir(payload);
    if (!projectDir) {
      return {
        success: false,
        message: "重启时未找到 KiraAI（目录下需同时存在 main.py 与 venv\\Scripts\\python.exe）。请在通用设置中填写正确的本地项目地址。"
      };
    }
    const result = spawnKiraHidden(projectDir);
    if (result.success) {
      return { ...result, message: "已后台重启 KiraAI，日志在本页下方，服务就绪后会自动恢复。" };
    }
    return result;
  }
);
const PA_AGENT_PROJECT_DIR = "E:\\别人的code\\PA_Agent";
const PA_AGENT_LOG_REL = path.join("data", "pa_agent_launcher.log");
const PA_AGENT_LOG_MAX_CHARS = 4e5;
function paAgentProjectDir() {
  return PA_AGENT_PROJECT_DIR;
}
function paAgentPythonPath(projectDir) {
  return path.join(projectDir, ".venv", "Scripts", "python.exe");
}
function paAgentLauncherLogPath(projectDir) {
  return path.join(projectDir, PA_AGENT_LOG_REL);
}
function paAgentInstalled(projectDir) {
  return existsSync(paAgentPythonPath(projectDir)) && existsSync(path.join(projectDir, "run.py"));
}
async function findPaAgentPids() {
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Get-CimInstance Win32_Process -Filter "Name='python.exe' OR Name='pythonw.exe'" | Where-Object { ($_.CommandLine -match 'run\\.py') -and (($_.CommandLine -match 'PA_Agent') -or ($_.ExecutablePath -match 'PA_Agent')) } | ForEach-Object { $_.ProcessId }`
      ],
      { timeout: 1e4, windowsHide: true }
    );
    return stdout.split(/\r?\n/).map((line) => Number(line.trim())).filter((pid) => Number.isInteger(pid) && pid > 0);
  } catch {
  }
  return [];
}
function spawnPaAgentHidden(projectDir) {
  const python = paAgentPythonPath(projectDir);
  mkdirSync(path.join(projectDir, "data"), { recursive: true });
  const logPath = paAgentLauncherLogPath(projectDir);
  const stamp = (/* @__PURE__ */ new Date()).toLocaleString("zh-CN", { hour12: false });
  appendFileSync(logPath, `
===== ${stamp} 启动 PA_Agent（后台无窗口） =====
`, "utf8");
  const outFd = openSync(logPath, "a");
  try {
    const child = spawn(python, ["-u", "run.py"], {
      cwd: projectDir,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", outFd, outFd],
      env: {
        ...process.env,
        PYTHONUNBUFFERED: "1",
        PYTHONIOENCODING: "utf-8"
      }
    });
    child.on("error", (err) => {
      try {
        appendFileSync(
          logPath,
          `[PA_Agent] 进程错误：${err instanceof Error ? err.message : String(err)}
`,
          "utf8"
        );
      } catch {
      }
    });
    child.unref();
    if (!child.pid) {
      return { success: false, message: "未能创建 PA_Agent 进程（无 PID）。" };
    }
    return {
      success: true,
      message: "已在后台启动 PA_Agent（不弹出终端），程序窗口出现后即可使用，日志在本页下方。",
      detached: true
    };
  } catch (err) {
    return {
      success: false,
      message: `PA_Agent 启动失败：${err instanceof Error ? err.message : String(err)}`
    };
  } finally {
    try {
      closeSync(outFd);
    } catch {
    }
  }
}
ipcMain.handle("pa-agent:start", async () => {
  if (process.platform !== "win32") {
    return { success: false, message: "PA_Agent 管理当前仅在 Windows 上可用。" };
  }
  const projectDir = paAgentProjectDir();
  if (!paAgentInstalled(projectDir)) {
    return {
      success: false,
      message: `未找到 PA_Agent 部署（需同时存在 run.py 与 .venv\\Scripts\\python.exe）：${projectDir}`
    };
  }
  const existing = await findPaAgentPids();
  if (existing.length > 0) {
    return {
      success: true,
      message: `PA_Agent 已在运行（PID ${existing.join("、")}），无需再次启动。`
    };
  }
  return spawnPaAgentHidden(projectDir);
});
ipcMain.handle("pa-agent:stop", async () => {
  if (process.platform !== "win32") {
    return { success: false, message: "PA_Agent 管理当前仅在 Windows 上可用。" };
  }
  const pids = await findPaAgentPids();
  if (pids.length === 0) {
    return { success: true, message: "PA_Agent 未在运行。" };
  }
  const errors = [];
  for (const pid of pids) {
    try {
      await execFileAsync("taskkill", ["/F", "/T", "/PID", String(pid)]);
    } catch (err) {
      errors.push(`PID ${pid}：${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (errors.length > 0) {
    return { success: false, message: `结束 PA_Agent 进程失败：${errors.join("；")}` };
  }
  return { success: true, message: `已结束 PA_Agent 进程树（${pids.length} 个进程）。` };
});
ipcMain.handle("pa-agent:status", async () => {
  const projectDir = paAgentProjectDir();
  const pids = process.platform === "win32" ? await findPaAgentPids() : [];
  return {
    running: pids.length > 0,
    pids,
    installed: paAgentInstalled(projectDir),
    projectDir,
    pythonPath: paAgentPythonPath(projectDir),
    logPath: paAgentLauncherLogPath(projectDir)
  };
});
ipcMain.handle("pa-agent:read-log", async () => {
  const logPath = paAgentLauncherLogPath(paAgentProjectDir());
  if (!existsSync(logPath)) {
    return { exists: false, content: "", mtimeMs: 0, size: 0, path: logPath };
  }
  try {
    const st = statSync(logPath);
    let content = readFileSync(logPath, "utf8");
    if (content.length > PA_AGENT_LOG_MAX_CHARS) content = content.slice(-PA_AGENT_LOG_MAX_CHARS);
    return { exists: true, content, mtimeMs: st.mtimeMs, size: st.size, path: logPath };
  } catch (err) {
    return {
      exists: false,
      content: "",
      mtimeMs: 0,
      size: 0,
      path: logPath,
      error: err instanceof Error ? err.message : String(err)
    };
  }
});
ipcMain.handle("pa-agent:clear-log", async () => {
  const logPath = paAgentLauncherLogPath(paAgentProjectDir());
  if (!existsSync(logPath)) return { ok: false, error: "还没有 PA_Agent 启动日志文件" };
  try {
    writeFileSync(logPath, "", "utf8");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});
const KIRA_REPO_URL = "https://github.com/xxynet/KiraAI.git";
const KIRA_MIRROR_PREFIXES = [
  "https://gh-proxy.com/",
  "https://ghfast.top/",
  "https://github.moeyy.xyz/"
];
ipcMain.handle(
  "kira:download",
  async (_e, payload) => {
    const parentDir = typeof (payload == null ? void 0 : payload.parentDir) === "string" ? payload.parentDir.trim() : "";
    if (!parentDir) return { success: false, message: "未指定下载文件夹。" };
    if (!existsSync(parentDir)) {
      return { success: false, message: `文件夹不存在：${parentDir}` };
    }
    const projectPath = path.join(parentDir, "KiraAI");
    if (existsSync(path.join(projectPath, "main.py"))) {
      return {
        success: false,
        message: `该文件夹下已有 KiraAI（存在 main.py）：${projectPath}`
      };
    }
    if (existsSync(projectPath) && (await fs.readdir(projectPath)).length > 0) {
      return {
        success: false,
        message: `该文件夹下已有同名 KiraAI 目录且非空，请换一个文件夹或手动清空后重试：${projectPath}`
      };
    }
    const send = (progress) => {
      if (!_e.sender.isDestroyed()) _e.sender.send("kira:download-progress", progress);
    };
    const urls = [
      ...KIRA_MIRROR_PREFIXES.map((prefix) => `${prefix}${KIRA_REPO_URL}`),
      KIRA_REPO_URL
    ];
    for (const url of urls) {
      send({ phase: "clone", url, message: `正在下载：${url}` });
      await fs.rm(projectPath, { recursive: true, force: true });
      try {
        await new Promise((resolve, reject) => {
          var _a2;
          const child = spawn(
            "git",
            ["clone", "--progress", url, projectPath],
            { windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }
          );
          let lastPercent = -1;
          let errTail = "";
          (_a2 = child.stderr) == null ? void 0 : _a2.on("data", (chunk) => {
            const text = chunk.toString();
            const matches = [...text.matchAll(/(\d{1,3})%/g)];
            if (matches.length > 0) {
              const percent = Number(matches[matches.length - 1][1]);
              if (percent !== lastPercent) {
                lastPercent = percent;
                send({ phase: "clone", url, percent, message: "正在下载…" });
              }
            }
            errTail = (errTail + text).slice(-2e3);
          });
          child.on("error", (err) => {
            if (err.code === "ENOENT") {
              reject(new Error("未找到 git，请先安装 Git（https://git-scm.com）并加入 PATH。"));
            } else {
              reject(err);
            }
          });
          child.on("close", (code) => {
            if (code === 0) {
              resolve();
              return;
            }
            const lastLine = errTail.trim().split("\n").filter(Boolean).pop();
            reject(new Error(lastLine || `git clone 退出码 ${code}`));
          });
        });
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        if (reason.startsWith("未找到 git")) {
          await fs.rm(projectPath, { recursive: true, force: true });
          return { success: false, message: reason };
        }
        continue;
      }
      send({ phase: "done", url, message: `下载完成：${projectPath}` });
      return {
        success: true,
        message: `已下载到 ${projectPath}，已填入「本地项目地址」，点「保存」即可启用 KiraAI 页（首次运行前需在项目里自建 venv 并安装依赖）。`,
        projectPath
      };
    }
    await fs.rm(projectPath, { recursive: true, force: true });
    return { success: false, message: "所有镜像与直连均下载失败，请检查网络后重试。" };
  }
);
const CHILI3D_PORT = 5273;
let chili3dServer = null;
let chili3dServerDir = "";
const CHILI3D_MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".map": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
  ".webmanifest": "application/manifest+json"
};
function resolveChili3dDistDir(payloadProjectPath) {
  const candidates = [
    typeof payloadProjectPath === "string" ? payloadProjectPath.trim() : "",
    "C:\\othercode\\chili3d-0.7.0"
  ].filter((candidate) => candidate.length > 0);
  for (const projectDir of candidates) {
    if (existsSync(path.join(projectDir, "dist", "index.html"))) {
      return path.join(projectDir, "dist");
    }
    if (existsSync(path.join(projectDir, "index.html"))) {
      return projectDir;
    }
  }
  return null;
}
function startChili3dStaticServer(distDir) {
  return new Promise((resolve) => {
    const previous = chili3dServer;
    const boot = () => {
      const server = createServer((req, res) => {
        try {
          const rawUrl = decodeURIComponent((req.url ?? "/").split("?")[0]);
          const relative = rawUrl === "/" ? "index.html" : rawUrl.replace(/^\/+/, "");
          const filePath = path.normalize(path.join(distDir, relative));
          if (!filePath.startsWith(path.normalize(distDir + path.sep)) && filePath !== path.normalize(distDir)) {
            res.writeHead(403);
            res.end("Forbidden");
            return;
          }
          if (!existsSync(filePath) || !statSync(filePath).isFile()) {
            res.writeHead(404);
            res.end("Not Found");
            return;
          }
          const mime = CHILI3D_MIME_TYPES[path.extname(filePath).toLowerCase()] ?? "application/octet-stream";
          res.writeHead(200, { "Content-Type": mime, "Cache-Control": "no-cache" });
          createReadStream(filePath).pipe(res);
        } catch (err) {
          res.writeHead(500);
          res.end(`Internal Error: ${err instanceof Error ? err.message : String(err)}`);
        }
      });
      server.once("error", (err) => {
        resolve({
          success: false,
          message: `Chili3D 本地服务启动失败（端口 ${CHILI3D_PORT}）：${err instanceof Error ? err.message : String(err)}`
        });
      });
      server.listen(CHILI3D_PORT, "127.0.0.1", () => {
        chili3dServer = server;
        chili3dServerDir = distDir;
        resolve({
          success: true,
          message: `Chili3D 本地服务已就绪（http://127.0.0.1:${CHILI3D_PORT}，托管 ${distDir}）。`
        });
      });
    };
    if (previous) {
      chili3dServer = null;
      previous.close(() => boot());
    } else {
      boot();
    }
  });
}
ipcMain.handle(
  "chili3d:serve",
  async (_e, payload) => {
    const distDir = resolveChili3dDistDir(
      typeof (payload == null ? void 0 : payload.projectPath) === "string" ? payload.projectPath : ""
    );
    if (!distDir) {
      return {
        success: false,
        message: "未找到 Chili3D（目录下需存在 dist\\index.html，或本身就是含 index.html 的 dist 目录）。请在通用设置中填写正确的本地项目地址。"
      };
    }
    if (chili3dServer && chili3dServerDir === distDir) {
      return { success: true, message: "Chili3D 本地服务已在运行。" };
    }
    return startChili3dStaticServer(distDir);
  }
);
ipcMain.handle("fs:writeBinary", async (_e, filePath, base64) => {
  const p = resolveSafePath(String(filePath));
  await ensureParentDir(p);
  await fs.writeFile(p, Buffer.from(String(base64), "base64"));
});
ipcMain.handle(
  "fs:copyFile",
  async (_e, payload) => {
    const sourcePath = resolveSafePath(String((payload == null ? void 0 : payload.sourcePath) ?? "").trim());
    const destPath = resolveSafePath(String((payload == null ? void 0 : payload.destPath) ?? "").trim());
    if (!sourcePath || !destPath) {
      return { success: false, message: "sourcePath 与 destPath 不能为空" };
    }
    try {
      await fs.access(sourcePath);
    } catch {
      return { success: false, message: `源文件不存在:${sourcePath}` };
    }
    await ensureParentDir(destPath);
    await fs.copyFile(sourcePath, destPath);
    return { success: true, message: "已复制", destPath };
  }
);
function isPathInside(child, parent) {
  const rel = path.relative(parent, child);
  return Boolean(rel) && !rel.startsWith("..") && !path.isAbsolute(rel);
}
async function copyDirectoryRecursive(sourceDir, destDir) {
  await fs.mkdir(destDir, { recursive: true });
  let fileCount = 0;
  const entries = await fs.readdir(sourceDir, { withFileTypes: true });
  for (const ent of entries) {
    if (ent.name.startsWith("~$")) continue;
    if (ent.isSymbolicLink()) continue;
    const src = path.join(sourceDir, ent.name);
    const dest = path.join(destDir, ent.name);
    if (ent.isDirectory()) {
      fileCount += await copyDirectoryRecursive(src, dest);
    } else if (ent.isFile()) {
      await fs.copyFile(src, dest);
      fileCount += 1;
    }
  }
  return fileCount;
}
ipcMain.handle("fs:ensureDir", async (_e, dirPath) => {
  const p = resolveSafePath(String(dirPath ?? "").trim());
  if (!p) {
    return { success: false, message: "dirPath 不能为空" };
  }
  try {
    await fs.mkdir(p, { recursive: true });
    return { success: true, message: "ok", path: p };
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : String(err)
    };
  }
});
ipcMain.handle(
  "fs:copyDirectory",
  async (_e, payload) => {
    const sourceDir = resolveSafePath(String((payload == null ? void 0 : payload.sourceDir) ?? "").trim());
    const destDir = resolveSafePath(String((payload == null ? void 0 : payload.destDir) ?? "").trim());
    if (!sourceDir || !destDir) {
      return { success: false, message: "sourceDir 与 destDir 不能为空" };
    }
    if (sourceDir.toLowerCase() === destDir.toLowerCase()) {
      return { success: false, message: "目标目录不能与源目录相同" };
    }
    if (isPathInside(destDir, sourceDir)) {
      return { success: false, message: "目标目录不能位于源目录内" };
    }
    try {
      const st = await fs.stat(sourceDir);
      if (!st.isDirectory()) {
        return { success: false, message: "源路径不是文件夹" };
      }
    } catch {
      return { success: false, message: `源目录不存在:${sourceDir}` };
    }
    try {
      const fileCount = await copyDirectoryRecursive(sourceDir, destDir);
      return {
        success: true,
        message: `已复制 ${fileCount} 个文件`,
        destDir,
        fileCount
      };
    } catch (err) {
      return {
        success: false,
        message: err instanceof Error ? err.message : String(err)
      };
    }
  }
);
ipcMain.handle("fs:pathExists", async (_e, filePath) => {
  const p = resolveSafePath(String(filePath ?? "").trim());
  if (!p) return false;
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
});
ipcMain.handle(
  "fs:readdir",
  async (_e, dirPath, options) => {
    const p = resolveSafePath(String(dirPath ?? "").trim());
    if (!p) {
      return {
        success: false,
        message: "dirPath 不能为空",
        names: [],
        entries: []
      };
    }
    try {
      const st = await fs.stat(p);
      if (!st.isDirectory()) {
        return {
          success: false,
          message: "路径不是文件夹",
          names: [],
          entries: []
        };
      }
      let names = await fs.readdir(p);
      const ext = String((options == null ? void 0 : options.extension) ?? "").trim().toLowerCase();
      if (ext) {
        const withDot = ext.startsWith(".") ? ext : `.${ext}`;
        names = names.filter((n) => n.toLowerCase().endsWith(withDot));
      }
      const result = { success: true, message: `ok:${names.length}`, names };
      if (options == null ? void 0 : options.withFileTypes) {
        result.entries = await Promise.all(
          names.map(async (name) => ({
            name,
            isDirectory: await pathEntryKind(path.join(p, name)).then((kind) => kind === "dir").catch(() => false)
          }))
        );
      }
      return result;
    } catch (err) {
      return {
        success: false,
        message: err instanceof Error ? err.message : String(err),
        names: [],
        entries: []
      };
    }
  }
);
const INVALID_WIN_DIR_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;
ipcMain.handle(
  "fs:deleteFiles",
  async (_e, filePaths) => {
    const list = Array.isArray(filePaths) ? filePaths.map((x) => String(x ?? "").trim()) : [];
    const cleaned = list.filter((x) => x.length > 0);
    if (!cleaned.length) {
      return { success: false, message: "filePaths 不能为空", deleted: [], errors: [] };
    }
    const deleted = [];
    const errors = [];
    for (const raw of cleaned) {
      const p = resolveSafePath(raw);
      try {
        const st = await fs.stat(p);
        if (st.isDirectory()) {
          errors.push({ path: p, message: "路径是文件夹，拒绝删除" });
          continue;
        }
        await fs.rm(p, { force: true });
        deleted.push(p);
      } catch (err) {
        if (err.code === "ENOENT") {
          deleted.push(p);
          continue;
        }
        errors.push({ path: p, message: err instanceof Error ? err.message : String(err) });
      }
    }
    return {
      success: errors.length === 0,
      message: errors.length === 0 ? `已删除 ${deleted.length} 个文件` : `已删除 ${deleted.length} 个，${errors.length} 个失败`,
      deleted,
      errors
    };
  }
);
function sanitizeFsDirBaseMain(raw) {
  let s = String(raw ?? "").replace(INVALID_WIN_DIR_CHARS, "_").replace(/[. ]+$/g, "").trim();
  if (!s) s = "未命名";
  if (s.length > 180) s = s.slice(0, 180).trim() || "未命名";
  return s;
}
async function pathEntryKind(fullPath) {
  try {
    const st = await fs.stat(fullPath);
    return st.isDirectory() ? "dir" : "file";
  } catch (e) {
    if (e.code === "ENOENT") return "missing";
    throw e;
  }
}
function normPathKey(p) {
  return path.normalize(String(p)).replace(/\\/g, "/").toLowerCase();
}
ipcMain.handle(
  "fs:mkdirUniqueChild",
  async (_e, parentDir, baseName) => {
    const parent = resolveSafePath(String(parentDir ?? ""));
    const safe = sanitizeFsDirBaseMain(String(baseName ?? ""));
    try {
      await fs.mkdir(parent, { recursive: true });
    } catch (e) {
      return {
        ok: false,
        error: `无法创建或访问父目录:${e instanceof Error ? e.message : String(e)}`
      };
    }
    for (let counter = 0; counter < 500; counter++) {
      const label = counter === 0 ? safe : `${safe} (${counter + 1})`;
      const candidate = path.join(parent, label);
      const kind = await pathEntryKind(candidate);
      if (kind === "missing") {
        try {
          await fs.mkdir(candidate, { recursive: true });
          return { ok: true, path: candidate };
        } catch (e) {
          return {
            ok: false,
            error: `创建文件夹失败:${e instanceof Error ? e.message : String(e)}`
          };
        }
      }
      if (kind === "file") {
        continue;
      }
    }
    return { ok: false, error: "无法生成唯一文件夹名(重试次数过多)" };
  }
);
ipcMain.handle("path:join", (_e, segments) => {
  const arr = Array.isArray(segments) ? segments : [];
  if (!arr.length) return "";
  return path.join(...arr.map((x) => String(x ?? "")));
});
ipcMain.handle(
  "fs:renameOrderDirectory",
  async (_e, oldPathRaw, newOrderNameRaw) => {
    const oldPath = resolveSafePath(String(oldPathRaw ?? ""));
    const safeBase = sanitizeFsDirBaseMain(String(newOrderNameRaw ?? ""));
    let st;
    try {
      st = await fs.stat(oldPath);
    } catch {
      return { ok: false, error: "原订单文件夹不存在或无法访问" };
    }
    if (!st.isDirectory()) {
      return { ok: false, error: "原路径不是文件夹" };
    }
    const parent = path.dirname(oldPath);
    const normalizedOldKey = normPathKey(oldPath);
    for (let counter = 0; counter < 500; counter++) {
      const label = counter === 0 ? safeBase : `${safeBase} (${counter + 1})`;
      const candidate = path.join(parent, label);
      if (normPathKey(candidate) === normalizedOldKey) {
        return { ok: true, path: oldPath };
      }
      const kind = await pathEntryKind(candidate);
      if (kind === "missing") {
        try {
          await fs.rename(oldPath, candidate);
          return { ok: true, path: candidate };
        } catch (e) {
          return {
            ok: false,
            error: `重命名失败:${e instanceof Error ? e.message : String(e)}`
          };
        }
      }
      if (kind === "file") {
        continue;
      }
    }
    return { ok: false, error: "目标文件夹名均被占用,无法重命名" };
  }
);
ipcMain.handle("dialog:openFile", async (event, options) => {
  const res = await dialog.showOpenDialog({
    properties: ["openFile"],
    ...options
  });
  refocusRendererFromIpc(event);
  if (res.canceled || !res.filePaths[0]) return null;
  return res.filePaths[0];
});
ipcMain.handle("dialog:openFiles", async (event, options) => {
  const res = await dialog.showOpenDialog({
    properties: ["openFile", "multiSelections"],
    ...options
  });
  refocusRendererFromIpc(event);
  if (res.canceled) return [];
  return res.filePaths;
});
ipcMain.handle("dialog:openDirectory", async (event, options) => {
  const res = await dialog.showOpenDialog({
    properties: ["openDirectory"],
    ...options
  });
  refocusRendererFromIpc(event);
  if (res.canceled || !res.filePaths[0]) return null;
  return res.filePaths[0];
});
ipcMain.handle("dialog:saveFile", async (event, options) => {
  const res = await dialog.showSaveDialog(
    options
  );
  refocusRendererFromIpc(event);
  if (res.canceled || !res.filePath) return null;
  return res.filePath;
});
ipcMain.handle("app:getPath", (_e, name) => {
  return app.getPath(name);
});
ipcMain.handle("system:hostname", () => os.hostname());
const STARTUP_SHORTCUT_NAME = "工作项目助手.lnk";
function resolveWindowsStartupDir() {
  if (process.platform !== "win32") {
    return null;
  }
  const appData = process.env.APPDATA;
  if (!appData) {
    return null;
  }
  return path.join(appData, "Microsoft", "Windows", "Start Menu", "Programs", "Startup");
}
function resolveBootStartScriptPath() {
  const root = process.env.APP_ROOT ?? path.join(__dirname$1, "..");
  return path.join(root, "boot-start.ps1");
}
function resolveStartupShortcutPath() {
  const dir = resolveWindowsStartupDir();
  if (!dir) {
    return null;
  }
  return path.join(dir, STARTUP_SHORTCUT_NAME);
}
function shouldUseWindowsStartupScript() {
  return process.platform === "win32" && existsSync(resolveBootStartScriptPath());
}
function readOpenAtLoginSettings() {
  const shortcutPath = resolveStartupShortcutPath();
  if (shouldUseWindowsStartupScript() && shortcutPath && existsSync(shortcutPath)) {
    return { enabled: true, via: "startupShortcut", startupShortcutPath: shortcutPath };
  }
  const login = app.getLoginItemSettings();
  return {
    enabled: login.openAtLogin,
    via: login.openAtLogin ? "loginItem" : void 0,
    startupShortcutPath: shortcutPath && existsSync(shortcutPath) ? shortcutPath : null
  };
}
async function setWindowsStartupShortcut(enabled) {
  const shortcutPath = resolveStartupShortcutPath();
  const bootScript = resolveBootStartScriptPath();
  if (!shortcutPath) {
    throw new Error("无法解析 Windows 启动文件夹。");
  }
  if (!existsSync(bootScript)) {
    throw new Error(`缺少启动脚本:${bootScript}`);
  }
  if (!enabled) {
    if (existsSync(shortcutPath)) {
      await fs.unlink(shortcutPath);
    }
    return;
  }
  const workDir = path.dirname(bootScript);
  const psScript = `
$boot = @'
${bootScript}
'@
$work = @'
${workDir}
'@
$lnk = @'
${shortcutPath}
'@
$WshShell = New-Object -ComObject WScript.Shell
$sc = $WshShell.CreateShortcut($lnk)
$sc.TargetPath = "$env:SystemRoot\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"
$sc.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Minimized -File \`"$boot\`""
$sc.WorkingDirectory = $work
$sc.Description = "工作项目助手开机启动"
$sc.Save()
`.trim();
  await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psScript],
    { windowsHide: true }
  );
}
async function applyOpenAtLogin(enabled) {
  if (shouldUseWindowsStartupScript()) {
    await setWindowsStartupShortcut(enabled);
    app.setLoginItemSettings({ openAtLogin: false });
  } else {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      path: process.execPath,
      args: enabled ? process.argv.slice(1).filter((arg) => arg !== "--updated") : []
    });
  }
  return readOpenAtLoginSettings();
}
ipcMain.handle("app:getOpenAtLogin", () => readOpenAtLoginSettings());
ipcMain.handle("app:setOpenAtLogin", async (_e, enabled) => {
  if (typeof enabled !== "boolean") {
    throw new Error("enabled 须为 boolean");
  }
  return applyOpenAtLogin(enabled);
});
function resolveLauncherScriptPath() {
  const root = process.env.APP_ROOT ?? path.join(__dirname$1, "..");
  return path.join(root, "t.ps1");
}
async function createDesktopShortcut() {
  if (process.platform !== "win32") {
    throw new Error("仅支持 Windows。");
  }
  const launcher = resolveLauncherScriptPath();
  if (!existsSync(launcher)) {
    throw new Error(`缺少启动脚本:${launcher}`);
  }
  const workDir = path.dirname(launcher);
  const desktop = app.getPath("desktop");
  const lnkPath = path.join(desktop, STARTUP_SHORTCUT_NAME);
  const electronExe = path.join(workDir, "node_modules", "electron", "dist", "electron.exe");
  const icon = existsSync(electronExe) ? `${electronExe},0` : "";
  const vbsPath = path.join(workDir, "launch-t.vbs");
  const logPath = path.join(workDir, T_STARTUP_LOG_FILE);
  const vbsContent = [
    `'hidden launcher for t.ps1 (no console window); output -> t-startup.log`,
    `Set sh = CreateObject("WScript.Shell")`,
    `sh.CurrentDirectory = "${workDir.replace(/"/g, "")}"`,
    `sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ""& '${launcher.replace(/'/g, "")}' *> '${logPath.replace(/'/g, "")}'"" ", 0, False`
  ].join("\r\n");
  await fs.writeFile(vbsPath, vbsContent, "utf8");
  const psScript = `
$lnk = @'
${lnkPath}
'@
$vbs = @'
${vbsPath}
'@
$work = @'
${workDir}
'@
$icon = @'
${icon}
'@
$WshShell = New-Object -ComObject WScript.Shell
$sc = $WshShell.CreateShortcut($lnk)
$sc.TargetPath = "$env:SystemRoot\\System32\\wscript.exe"
$sc.Arguments = "\`"$vbs\`""
$sc.WorkingDirectory = $work
$sc.Description = "工作项目助手"
if ($icon) { $sc.IconLocation = $icon }
$sc.Save()
`.trim();
  await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psScript],
    { windowsHide: true }
  );
  return lnkPath;
}
ipcMain.handle("app:createDesktopShortcut", () => createDesktopShortcut());
ipcMain.handle("shell:openPath", async (_e, targetPath) => {
  const err = await shell.openPath(resolveSafePath(String(targetPath)));
  return err || null;
});
ipcMain.handle("shell:openCadDxf", async (_e, targetPath) => {
  const p = resolveSafePath(String(targetPath));
  return openCadDxfOnce(p);
});
async function fetchTencentDaily(code, name) {
  const resp = await fetch(tencentDailyUrl(tencentSymbol(code)), {
    headers: { "User-Agent": "Mozilla/5.0" }
  });
  if (!resp.ok) throw new Error(`行情接口返回 ${resp.status}`);
  return parseTencentDaily(await resp.json(), code, name);
}
ipcMain.handle("stock:fetch-daily", async (_e, rawCode, rawName) => {
  const code = String(rawCode ?? "").trim();
  const name = String(rawName ?? "").trim() || code;
  if (!/^\d{6}$/.test(code)) {
    return { code, name, klines: [], error: "请填写 6 位股票代码" };
  }
  try {
    return await fetchTencentDaily(code, name);
  } catch (err) {
    return {
      code,
      name,
      klines: [],
      error: err instanceof Error ? err.message : "行情加载失败"
    };
  }
});
ipcMain.handle("stock:fetch-big-money", async (_e, rawCode) => {
  const code = String(rawCode ?? "").trim();
  try {
    return await fetchBigMoneyDirect(code);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "大资金动向加载失败";
    return {
      code,
      lhb: [],
      blockTrades: [],
      flows: [],
      lhbNet60d: 0,
      blockAmt60d: 0,
      blockPremiumAmt60d: 0,
      mainIn5d: null,
      mainIn20d: null,
      bigBuySignal: false,
      summary: msg,
      error: msg
    };
  }
});
ipcMain.handle("stock:fetch-pick-filters", async (_e, rawCode) => {
  const code = String(rawCode ?? "").trim();
  try {
    return await fetchPickFiltersDirect(code);
  } catch (err) {
    return {
      code,
      annualProfit: null,
      quarterlyProfit: null,
      banksAdded: [],
      bankAddedCount: 0,
      pickable: false,
      profit: {
        annualProfit: null,
        quarterlyProfit: null,
        annual: null,
        quarterly: null,
        detail: err instanceof Error ? err.message : "挑股筛选失败",
        error: err instanceof Error ? err.message : "挑股筛选失败"
      },
      banks: {
        banksAdded: [],
        bankAddedCount: 0,
        changes: [],
        reportDatesChecked: [],
        detail: err instanceof Error ? err.message : "挑股筛选失败",
        error: err instanceof Error ? err.message : "挑股筛选失败"
      },
      detail: err instanceof Error ? err.message : "挑股筛选失败",
      error: err instanceof Error ? err.message : "挑股筛选失败"
    };
  }
});
ipcMain.handle("shell:openExternal", async (_e, rawUrl) => {
  if (typeof rawUrl !== "string" || !shouldOpenInDefaultBrowser(rawUrl)) {
    return { ok: false, error: "仅支持用默认浏览器打开 http(s) 外链" };
  }
  try {
    await shell.openExternal(rawUrl);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    };
  }
});
ipcMain.handle("shell:showItemInFolder", (_e, fullPath) => {
  shell.showItemInFolder(resolveSafePath(String(fullPath)));
});
ipcMain.handle("plan-quota:query", async () => {
  const modUrl = pathToFileURL(
    path.join(resolveRepoRoot(), "my_typescript", "server", "planQuota.mjs")
  ).href;
  const { queryPlanQuotas } = await import(modUrl);
  return queryPlanQuotas();
});
function resolveRepoRoot() {
  const appRoot = process.env.APP_ROOT ?? path.join(__dirname$1, "..");
  let current = path.resolve(appRoot);
  for (let i = 0; i < 6; i += 1) {
    if (existsSync(path.join(current, ".git"))) return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return path.resolve(appRoot, "..");
}
function joinOutput(stdout, stderr) {
  const parts = [stdout, stderr].map((chunk) => (chunk == null ? "" : String(chunk)).trim()).filter(Boolean);
  return parts.join("\n");
}
async function runPowerShellScript(repoRoot, scriptRelativePath, extraArgs = [], successMessage) {
  const scriptPath = path.join(repoRoot, scriptRelativePath);
  const dotnetExe = await resolveDotnetExecutable();
  try {
    const { stdout, stderr } = await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        scriptPath,
        ...extraArgs
      ],
      {
        cwd: repoRoot,
        maxBuffer: 20 * 1024 * 1024,
        windowsHide: true,
        env: dotnetExe ? envWithDotnet(dotnetExe) : process.env
      }
    );
    return {
      success: true,
      message: successMessage,
      output: joinOutput(stdout, stderr) || void 0
    };
  } catch (e) {
    const err = e;
    return {
      success: false,
      message: err.message || "PowerShell 脚本执行失败",
      output: joinOutput(err.stdout, err.stderr) || void 0,
      exitCode: typeof err.code === "number" ? err.code : void 0
    };
  }
}
async function runPythonScript(repoRoot, scriptRelativePath, venvRelativePath, extraArgs = [], successMessage = "Python 脚本执行完成") {
  const scriptPath = path.join(repoRoot, scriptRelativePath);
  const pythonExe = path.join(repoRoot, venvRelativePath);
  try {
    const { stdout, stderr } = await execFileAsync(
      pythonExe,
      [scriptPath, ...extraArgs],
      {
        cwd: path.dirname(scriptPath),
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true
      }
    );
    return {
      success: true,
      message: successMessage,
      output: joinOutput(stdout, stderr) || void 0
    };
  } catch (e) {
    const err = e;
    return {
      success: false,
      message: err.message || "Python 脚本执行失败",
      output: joinOutput(err.stdout, err.stderr) || void 0,
      exitCode: typeof err.code === "number" ? err.code : void 0
    };
  }
}
function normalizeGitCommitMessage(raw) {
  if (typeof raw !== "string") return "a";
  const trimmed = raw.trim().replace(/\r?\n/g, " ");
  return trimmed.length > 0 ? trimmed : "a";
}
async function runGitCommitAndPush(repoRoot, commitMessage, opts) {
  const message = normalizeGitCommitMessage(commitMessage);
  const fast = (opts == null ? void 0 : opts.fast) === true;
  const stepTimeoutMs = (normalMs, fastMs) => fast ? fastMs : normalMs;
  const outputParts = [];
  const runGit = async (args, timeoutMs = 3e5) => {
    try {
      const result = await execFileAsync("git", args, {
        cwd: repoRoot,
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
        encoding: "utf8",
        timeout: timeoutMs
      });
      return {
        ok: true,
        stdout: String(result.stdout ?? ""),
        stderr: String(result.stderr ?? "")
      };
    } catch (e) {
      const err = e;
      return {
        ok: false,
        stdout: err.stdout == null ? "" : String(err.stdout),
        stderr: err.stderr == null ? "" : String(err.stderr),
        code: err.code
      };
    }
  };
  const fail = (step, r) => {
    const detail = [r.stderr, r.stdout].map((x) => x.trim()).filter(Boolean).join("\n");
    const head = detail ? detail.split(/\r?\n/).filter(Boolean).slice(-3).join(" | ") : `${step} 失败`;
    return {
      success: false,
      message: `git push 失败：${head}`,
      output: [...outputParts, detail].filter(Boolean).join("\n") || void 0,
      exitCode: typeof r.code === "number" ? r.code : void 0
    };
  };
  const indexPath = path.join(repoRoot, ".git", "index.lock");
  try {
    const lockStat = await fs.stat(indexPath);
    if (Date.now() - lockStat.mtimeMs > 6e4) {
      await fs.rm(indexPath, { force: true });
    }
  } catch {
  }
  const branchResult = await runGit(["symbolic-ref", "--quiet", "--short", "HEAD"], stepTimeoutMs(15e3, 5e3));
  const branch = branchResult.stdout.trim();
  if (!branchResult.ok || !branch) {
    return {
      success: false,
      message: "git push 失败：当前不在任何 git 分支上（可能处于分离 HEAD 状态）"
    };
  }
  if (fast) {
    const pre = await runGit(["status", "--porcelain", "--branch"], stepTimeoutMs(6e4, 5e3));
    if (pre.ok && !/\[ahead \d+\]/.test(pre.stdout)) {
      const dirty = pre.stdout.split(/\r?\n/).some((line) => line.length > 0 && !line.startsWith("##"));
      if (!dirty) {
        return { success: true, message: "工作区干净,无需 push", output: "NO_CHANGES_TO_PUSH" };
      }
    }
  }
  const addResult = await runGit(["add", "-A", "."], stepTimeoutMs(3e5, 1e4));
  if (!addResult.ok) return fail("git add", addResult);
  outputParts.push(
    ...[addResult.stdout, addResult.stderr].map((s) => s.trim()).filter(Boolean)
  );
  const diffCached = await runGit(["diff", "--cached", "--quiet"], stepTimeoutMs(6e4, 5e3));
  const hasStaged = !diffCached.ok && diffCached.code === 1;
  if (!diffCached.ok && diffCached.code !== 1) {
    return fail("git diff --cached", diffCached);
  }
  const statusResult = await runGit(["status", "--porcelain", "--branch"], stepTimeoutMs(6e4, 5e3));
  const hasUnpushed = /\[ahead \d+\]/.test(statusResult.stdout);
  if (!hasStaged && !hasUnpushed) {
    return { success: true, message: "工作区干净,无需 push", output: "NO_CHANGES_TO_PUSH" };
  }
  if (hasStaged) {
    const commitResult = await runGit(["commit", "-m", message], stepTimeoutMs(3e5, 1e4));
    if (!commitResult.ok) return fail("git commit", commitResult);
    outputParts.push(
      ...[commitResult.stdout, commitResult.stderr].map((s) => s.trim()).filter(Boolean)
    );
  }
  if (!fast) {
    const lsRemote = await runGit(
      ["ls-remote", "--exit-code", "origin", `refs/heads/${branch}`],
      6e4
    );
    if (lsRemote.ok) {
      const fetchResult = await runGit(["fetch", "origin", branch]);
      if (!fetchResult.ok) return fail("git fetch", fetchResult);
      outputParts.push(
        ...[fetchResult.stdout, fetchResult.stderr].map((s) => s.trim()).filter(Boolean)
      );
      const behindResult = await runGit(
        ["rev-list", "--count", `HEAD..origin/${branch}`],
        6e4
      );
      const behind = Number.parseInt(behindResult.stdout.trim(), 10);
      if (behindResult.ok && Number.isFinite(behind) && behind > 0) {
        const rebaseResult = await runGit(["rebase", "--autostash", `origin/${branch}`]);
        if (!rebaseResult.ok) {
          await runGit(["rebase", "--abort"], 3e4);
          return fail(`git rebase（落后 ${behind} 个提交）`, rebaseResult);
        }
        outputParts.push(
          ...[rebaseResult.stdout, rebaseResult.stderr].map((s) => s.trim()).filter(Boolean)
        );
      }
    }
  }
  const pushResult = await runGit(["push", "-u", "origin", branch], stepTimeoutMs(3e5, 15e3));
  if (!pushResult.ok) return fail("git push", pushResult);
  outputParts.push(
    ...[pushResult.stdout, pushResult.stderr].map((s) => s.trim()).filter(Boolean)
  );
  return {
    success: true,
    message: "git add / commit / pull --rebase / push 已完成",
    output: outputParts.join("\n") || void 0
  };
}
const GIT_PUSH_SCHEDULE_DEFAULT_CONFIG = {
  enabled: true,
  hour: 5,
  minute: 30
};
const GIT_PUSH_SCHEDULE_HISTORY_CAP = 20;
const GIT_PUSH_SCHEDULE_CONFIG_FILENAME = "git-push-schedule.json";
const gitPushScheduleState = {
  config: { ...GIT_PUSH_SCHEDULE_DEFAULT_CONFIG },
  history: [],
  running: false,
  timer: null,
  sourceAutoPushListening: false,
  pushingOnLock: false
};
let gitPullRunning = false;
function gitPushScheduleConfigFilePath() {
  return path.join(app.getPath("userData"), GIT_PUSH_SCHEDULE_CONFIG_FILENAME);
}
function clampHour(value, fallback) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(23, Math.floor(n)));
}
function clampMinute(value, fallback) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(59, Math.floor(n)));
}
function normalizeGitPushScheduleConfig(raw) {
  const obj = raw && typeof raw === "object" ? raw : {};
  return {
    enabled: typeof obj.enabled === "boolean" ? obj.enabled : GIT_PUSH_SCHEDULE_DEFAULT_CONFIG.enabled,
    hour: clampHour(obj.hour, GIT_PUSH_SCHEDULE_DEFAULT_CONFIG.hour),
    minute: clampMinute(
      obj.minute,
      GIT_PUSH_SCHEDULE_DEFAULT_CONFIG.minute
    )
  };
}
function normalizeGitPushScheduleHistory(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item;
    if (typeof o.timestamp !== "number" || !Number.isFinite(o.timestamp)) continue;
    if (typeof o.message !== "string") continue;
    out.push({
      timestamp: o.timestamp,
      success: o.success === true,
      message: o.message,
      operation: o.operation === "pull" ? "pull" : "push",
      scheduled: o.scheduled === true,
      output: typeof o.output === "string" ? o.output : void 0
    });
  }
  return out.slice(0, GIT_PUSH_SCHEDULE_HISTORY_CAP);
}
async function loadGitPushSchedulePersistedState() {
  try {
    const filePath = gitPushScheduleConfigFilePath();
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    gitPushScheduleState.config = normalizeGitPushScheduleConfig(parsed.config);
    gitPushScheduleState.history = normalizeGitPushScheduleHistory(
      parsed.history
    );
  } catch {
  }
}
async function persistGitPushScheduleState() {
  const filePath = gitPushScheduleConfigFilePath();
  await ensureParentDir(filePath);
  const payload = {
    config: gitPushScheduleState.config,
    history: gitPushScheduleState.history
  };
  await fs.writeFile(filePath, JSON.stringify(payload, null, 2), "utf8");
}
function nextGitPushScheduleRunAt(cfg, fromMs = Date.now()) {
  if (!cfg.enabled) return null;
  const now = new Date(fromMs);
  const target = new Date(now);
  target.setHours(cfg.hour, cfg.minute, 0, 0);
  if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 1);
  }
  return target.getTime();
}
function buildGitPushScheduleStatus() {
  const cfg = gitPushScheduleState.config;
  return {
    config: { ...cfg },
    running: gitPushScheduleState.running,
    history: [...gitPushScheduleState.history],
    nextRunAt: nextGitPushScheduleRunAt(cfg),
    repoRoot: resolveRepoRoot()
  };
}
function broadcastGitPushScheduleChanged() {
  const status = buildGitPushScheduleStatus();
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    win.webContents.send("git-push-schedule:changed", status);
  }
}
function clearGitPushScheduleTimer() {
  if (gitPushScheduleState.timer) {
    clearTimeout(gitPushScheduleState.timer);
    gitPushScheduleState.timer = null;
  }
}
function armGitPushScheduleTimer() {
  clearGitPushScheduleTimer();
  const nextAt = nextGitPushScheduleRunAt(gitPushScheduleState.config);
  if (!nextAt) return;
  const delay = Math.max(1e3, nextAt - Date.now());
  gitPushScheduleState.timer = setTimeout(() => {
    gitPushScheduleState.timer = null;
    void runScheduledGitPush();
  }, delay);
}
function appendGitPushHistory(entry) {
  gitPushScheduleState.history = [entry, ...gitPushScheduleState.history].slice(
    0,
    GIT_PUSH_SCHEDULE_HISTORY_CAP
  );
  return gitPushScheduleState.history;
}
async function executeScheduledGitPushOnce(options) {
  if (gitPushScheduleState.running || gitPullRunning) return;
  gitPushScheduleState.running = true;
  broadcastGitPushScheduleChanged();
  const repoRoot = resolveRepoRoot();
  const startedAt = Date.now();
  let result;
  try {
    result = await runGitCommitAndPush(repoRoot, void 0, { fast: (options == null ? void 0 : options.fast) === true });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    result = { success: false, message };
  }
  const isCleanNoop = result.success && (result.output === "NO_CHANGES_TO_PUSH" || result.message.includes("工作区干净"));
  if (!((options == null ? void 0 : options.skipCleanNoopHistory) && isCleanNoop)) {
    const message = (options == null ? void 0 : options.label) ? `${options.label}：${result.message}` : result.message;
    appendGitPushHistory({
      timestamp: startedAt,
      success: result.success,
      message,
      operation: "push",
      scheduled: true,
      output: result.output
    });
    try {
      await persistGitPushScheduleState();
    } catch {
    }
  }
  gitPushScheduleState.running = false;
  broadcastGitPushScheduleChanged();
  broadcastGitBehindChanged();
  void refreshGitNeedsPushCache();
}
async function runScheduledGitPush() {
  if (gitPushScheduleState.running) return;
  if (gitPullRunning) {
    armGitPushScheduleTimer();
    return;
  }
  await executeScheduledGitPushOnce();
  armGitPushScheduleTimer();
}
function onSourceMachineLockOrSuspend() {
  if (gitPushScheduleState.pushingOnLock) return;
  gitPushScheduleState.pushingOnLock = true;
  void executeScheduledGitPushOnce({ skipCleanNoopHistory: true });
}
function onSourceMachineUnlockOrResume() {
  gitPushScheduleState.pushingOnLock = false;
}
function clearSourceMachineAutoPushListeners() {
  if (!gitPushScheduleState.sourceAutoPushListening) return;
  powerMonitor.removeListener("lock-screen", onSourceMachineLockOrSuspend);
  powerMonitor.removeListener("suspend", onSourceMachineLockOrSuspend);
  powerMonitor.removeListener("unlock-screen", onSourceMachineUnlockOrResume);
  powerMonitor.removeListener("resume", onSourceMachineUnlockOrResume);
  gitPushScheduleState.sourceAutoPushListening = false;
  gitPushScheduleState.pushingOnLock = false;
}
const SHUTDOWN_PUSH_BUDGET_MS = 2e4;
const shutdownGitPushState = { settled: false, settledAt: 0, promise: null, rearmDone: false };
function resetShutdownPushStateIfStale() {
  if (!shutdownGitPushState.settled) return;
  if (Date.now() - shutdownGitPushState.settledAt < 3e4) return;
  shutdownGitPushState.settled = false;
  shutdownGitPushState.rearmDone = false;
  shutdownGitPushState.promise = null;
}
const gitNeedsPushCache = { cached: null, checking: false, timer: null };
async function refreshGitNeedsPushCache() {
  if (gitNeedsPushCache.checking) return;
  gitNeedsPushCache.checking = true;
  try {
    const result = await execFileAsync(
      "git",
      ["status", "--porcelain", "--branch"],
      {
        cwd: resolveRepoRoot(),
        timeout: 1e4,
        windowsHide: true,
        maxBuffer: 10 * 1024 * 1024,
        encoding: "utf8"
      }
    );
    const out = String(result.stdout ?? "");
    const dirty = out.split(/\r?\n/).some((line) => line.length > 0 && !line.startsWith("##"));
    gitNeedsPushCache.cached = dirty || /\[ahead \d+\]/.test(out);
  } catch {
  } finally {
    gitNeedsPushCache.checking = false;
  }
}
function startGitNeedsPushCacheTimer() {
  var _a2, _b;
  if (gitNeedsPushCache.timer) return;
  gitNeedsPushCache.timer = setInterval(() => {
    void refreshGitNeedsPushCache();
  }, 6e4);
  (_b = (_a2 = gitNeedsPushCache.timer).unref) == null ? void 0 : _b.call(_a2);
}
function stopGitNeedsPushCacheTimer() {
  if (gitNeedsPushCache.timer) {
    clearInterval(gitNeedsPushCache.timer);
    gitNeedsPushCache.timer = null;
  }
}
let appRelaunchingForRestart = false;
function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function startShutdownGitPush() {
  if (shutdownGitPushState.promise) return shutdownGitPushState.promise;
  shutdownGitPushState.promise = (async () => {
    try {
      await Promise.race([
        (async () => {
          const deadline = Date.now() + SHUTDOWN_PUSH_BUDGET_MS;
          while ((gitPushScheduleState.running || gitPullRunning) && Date.now() < deadline) {
            await sleepMs(200);
          }
          await executeScheduledGitPushOnce({
            skipCleanNoopHistory: true,
            fast: true,
            label: "关机自动 push"
          });
        })(),
        sleepMs(SHUTDOWN_PUSH_BUDGET_MS)
      ]);
    } catch {
    } finally {
      shutdownGitPushState.settled = true;
      shutdownGitPushState.settledAt = Date.now();
    }
  })();
  return shutdownGitPushState.promise;
}
async function armWindowsShutdown(seconds, comment, switchFlag = "/s") {
  if (process.platform !== "win32") {
    return { success: false, message: "当前系统不支持 shutdown 命令" };
  }
  const args = switchFlag === "/l" ? ["/l"] : [switchFlag, "/t", String(seconds), "/c", comment.slice(0, 200)];
  try {
    const { stdout } = await execFileAsync("shutdown", args, {
      windowsHide: true,
      encoding: "utf8"
    });
    return {
      success: true,
      message: stdout.trim() || (switchFlag === "/l" ? "立即注销" : `${seconds} 秒后关机`)
    };
  } catch (e) {
    const err = e;
    return {
      success: false,
      message: String(err.stderr ?? err.message ?? e).trim() || "shutdown 执行失败"
    };
  }
}
async function cancelWindowsShutdown() {
  if (process.platform !== "win32") {
    return { success: false, message: "当前系统不支持 shutdown 命令" };
  }
  try {
    await execFileAsync("shutdown", ["/a"], {
      windowsHide: true,
      encoding: "utf8"
    });
    return { success: true, message: "已取消关机" };
  } catch (e) {
    const err = e;
    return {
      success: false,
      message: String(err.stderr ?? err.message ?? e).trim() || "没有正在进行的计划关机"
    };
  }
}
async function applyShutdownAfterPush(result) {
  if (!result.success) {
    return { ...result, message: `${result.message}（push 未成功，不关机）` };
  }
  const shutdown = await armWindowsShutdown(60, "git push 已完成，60 秒后关机");
  if (!shutdown.success) {
    return {
      ...result,
      message: `${result.message}；但计划关机失败：${shutdown.message}`
    };
  }
  return { ...result, message: `${result.message}；60 秒后关机（可取消）` };
}
async function triggerGitPushNowFromUi(commitMessage, opts) {
  if (gitPushScheduleState.running) {
    return {
      success: false,
      message: "已有 git push 正在执行,请稍候。"
    };
  }
  if (gitPullRunning) {
    return {
      success: false,
      message: "已有 git pull 正在执行,请稍候。"
    };
  }
  gitPushScheduleState.running = true;
  broadcastGitPushScheduleChanged();
  const repoRoot = resolveRepoRoot();
  const startedAt = Date.now();
  let result;
  try {
    result = await runGitCommitAndPush(repoRoot, commitMessage);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    result = { success: false, message };
  }
  if (opts == null ? void 0 : opts.shutdownAfter) {
    result = await applyShutdownAfterPush(result);
  }
  appendGitPushHistory({
    timestamp: startedAt,
    success: result.success,
    message: result.message,
    operation: "push",
    scheduled: false,
    output: result.output
  });
  try {
    await persistGitPushScheduleState();
  } catch {
  }
  gitPushScheduleState.running = false;
  broadcastGitPushScheduleChanged();
  broadcastGitBehindChanged();
  void refreshGitNeedsPushCache();
  return result;
}
async function runGitPull(repoRoot) {
  const runGit = async (args, cwd, timeoutMs = 12e4) => {
    try {
      const result = await execFileAsync("git", args, {
        cwd,
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
        encoding: "utf8",
        timeout: timeoutMs
      });
      return { ok: true, stdout: String(result.stdout ?? ""), stderr: String(result.stderr ?? "") };
    } catch (e) {
      const err = e;
      return {
        ok: false,
        stdout: err.stdout == null ? "" : String(err.stdout),
        stderr: err.stderr == null ? "" : String(err.stderr),
        code: err.code
      };
    }
  };
  const gitRootResult = await runGit(["rev-parse", "--show-toplevel"], repoRoot);
  const gitRoot = gitRootResult.stdout.trim();
  if (!gitRootResult.ok || !gitRoot) {
    const detail = (gitRootResult.stderr || gitRootResult.stdout).trim();
    return {
      success: false,
      message: `git pull 失败：找不到 Git 仓库（检查目录：${repoRoot}）${detail ? `：${detail}` : ""}`,
      output: detail || void 0,
      exitCode: typeof gitRootResult.code === "number" ? gitRootResult.code : 1
    };
  }
  const branchResult = await runGit(["symbolic-ref", "--quiet", "--short", "HEAD"], gitRoot);
  const branch = branchResult.stdout.trim();
  if (!branchResult.ok || !branch) {
    return {
      success: false,
      message: `git pull 失败：仓库 ${gitRoot} 当前不在任何分支上（可能处于分离 HEAD 状态）。请先执行 git switch <分支名>。`,
      output: branchResult.stderr.trim() || void 0,
      exitCode: typeof branchResult.code === "number" ? branchResult.code : 1
    };
  }
  const fetchResult = await runGit(["fetch", "origin", branch], gitRoot);
  if (!fetchResult.ok) {
    const detail = (fetchResult.stderr || fetchResult.stdout).trim();
    return {
      success: false,
      message: detail ? `git pull 失败：${detail.split(/\r?\n/).filter(Boolean).slice(-3).join(" | ")}` : "git pull 失败",
      output: [fetchResult.stdout, fetchResult.stderr].filter(Boolean).join("\n") || void 0,
      exitCode: typeof fetchResult.code === "number" ? fetchResult.code : 1
    };
  }
  const rebaseMergeDir = path.join(gitRoot, ".git", "rebase-merge");
  if (existsSync(path.join(rebaseMergeDir, "head-name"))) {
    return {
      success: false,
      message: "git pull 失败：仓库处于未完成的变基状态（上一次操作可能被中断）。请在该电脑上执行 git rebase --continue 或 git rebase --abort 后重试。"
    };
  }
  const autostashFile = path.join(rebaseMergeDir, "autostash");
  if (existsSync(autostashFile)) {
    const stashSha = readFileSync(autostashFile, "utf8").trim();
    const quitResult = await runGit(["rebase", "--quit"], gitRoot, 3e4);
    let recovered = quitResult.ok;
    if (recovered && stashSha) {
      const applyResult = await runGit(["stash", "apply", stashSha], gitRoot, 12e4);
      recovered = applyResult.ok;
      if (applyResult.ok) {
        await runGit(["stash", "drop"], gitRoot, 3e4);
      } else {
        const dirtyAfter = await runGit(
          ["status", "--porcelain", "--untracked-files=no"],
          gitRoot
        );
        if (dirtyAfter.ok && dirtyAfter.stdout.trim()) {
          await runGit(["stash", "drop"], gitRoot, 3e4);
          recovered = true;
        }
      }
    }
    if (!recovered) {
      return {
        success: false,
        message: `git pull 失败：发现被中断的变基残留（autostash=${stashSha.slice(0, 8) || "?"}），自动恢复失败。请在该电脑上检查 git stash list 与 git status 后重试。`
      };
    }
  }
  const behindCountResult = await runGit(["rev-list", "--count", `HEAD..origin/${branch}`], gitRoot);
  const aheadCountResult = await runGit(["rev-list", "--count", `origin/${branch}..HEAD`], gitRoot);
  const behindCount = Number.parseInt(behindCountResult.stdout.trim(), 10);
  const aheadCount = Number.parseInt(aheadCountResult.stdout.trim(), 10);
  if (behindCountResult.ok && aheadCountResult.ok && Number.isFinite(behindCount) && Number.isFinite(aheadCount) && behindCount === 0) {
    return {
      success: true,
      message: aheadCount > 0 ? `git pull 已完成（${branch}，已是最新；本地有 ${aheadCount} 个未推送提交）` : `git pull 已完成（${branch}，已是最新）`,
      output: joinOutput(fetchResult.stdout, fetchResult.stderr) || void 0
    };
  }
  if (behindCountResult.ok && aheadCountResult.ok && Number.isFinite(behindCount) && Number.isFinite(aheadCount) && aheadCount === 0) {
    const dirtyResult = await runGit(["status", "--porcelain", "--untracked-files=no"], gitRoot);
    let stashed = false;
    if (dirtyResult.ok && dirtyResult.stdout.trim()) {
      const stashResult = await runGit(
        ["stash", "push", "-m", "fleet pull autostash", "--"],
        gitRoot,
        12e4
      );
      if (!stashResult.ok) {
        return {
          success: false,
          message: "git pull 失败：本地修改暂存（stash push）失败，未改动工作区。",
          output: joinOutput(stashResult.stdout, stashResult.stderr) || void 0
        };
      }
      stashed = true;
    }
    const mergeResult = await runGit(["merge", "--ff-only", `origin/${branch}`], gitRoot);
    if (stashed) {
      const popResult = await runGit(["stash", "pop"], gitRoot, 12e4);
      if (!popResult.ok) {
        return {
          success: true,
          message: `git pull 已完成（${branch}），但本地修改恢复失败：修改保留在 stash 里，请执行 git stash pop`,
          output: [mergeResult.stdout, mergeResult.stderr, popResult.stdout, popResult.stderr].filter(Boolean).join("\n") || void 0
        };
      }
    }
    if (!mergeResult.ok) {
      const detail = (mergeResult.stderr || mergeResult.stdout).trim();
      return {
        success: false,
        message: detail ? `git pull 失败：${detail.split(/\r?\n/).filter(Boolean).slice(-3).join(" | ")}` : "git pull 失败",
        output: joinOutput(mergeResult.stdout, mergeResult.stderr) || void 0
      };
    }
    return {
      success: true,
      message: `git pull 已完成（${branch}，快进 ${behindCount} 个提交）`,
      output: [fetchResult.stdout, fetchResult.stderr, mergeResult.stdout, mergeResult.stderr].filter(Boolean).join("\n") || void 0
    };
  }
  const rebaseResult = await runGit(["rebase", "--autostash", `origin/${branch}`], gitRoot);
  if (!rebaseResult.ok) {
    const abortResult = await runGit(["rebase", "--abort"], gitRoot, 3e4);
    if (!abortResult.ok) {
      await runGit(["rebase", "--quit"], gitRoot, 3e4);
    }
    const detail = (rebaseResult.stderr || rebaseResult.stdout).trim();
    return {
      success: false,
      message: detail ? `git pull 失败：${detail.split(/\r?\n/).filter(Boolean).slice(-3).join(" | ")}` : "git pull 失败",
      output: [fetchResult.stdout, fetchResult.stderr, rebaseResult.stdout, rebaseResult.stderr].filter(Boolean).join("\n") || void 0,
      exitCode: typeof rebaseResult.code === "number" ? rebaseResult.code : 1
    };
  }
  return {
    success: true,
    message: `git pull 已完成（${branch}）`,
    output: [fetchResult.stdout, fetchResult.stderr, rebaseResult.stdout, rebaseResult.stderr].filter(Boolean).join("\n") || void 0
  };
}
async function triggerGitPullNowFromUi() {
  if (gitPushScheduleState.running) {
    return {
      success: false,
      message: "已有 git push 正在执行,请稍候。"
    };
  }
  if (gitPullRunning) {
    return {
      success: false,
      message: "已有 git pull 正在执行,请稍候。"
    };
  }
  gitPullRunning = true;
  const startedAt = Date.now();
  let result;
  try {
    result = await runGitPull(resolveRepoRoot());
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    result = { success: false, message };
  } finally {
    gitPullRunning = false;
  }
  appendGitPushHistory({
    timestamp: startedAt,
    success: result.success,
    message: result.message,
    operation: "pull",
    scheduled: false,
    output: result.output
  });
  try {
    await persistGitPushScheduleState();
  } catch {
  }
  broadcastGitPushScheduleChanged();
  broadcastGitBehindChanged();
  void refreshGitNeedsPushCache();
  return result;
}
let gitBehindCheckInFlight = null;
async function checkGitBehindStatus() {
  if (gitBehindCheckInFlight) return gitBehindCheckInFlight;
  gitBehindCheckInFlight = (async () => {
    const checkedAt = Date.now();
    const fail = (message) => ({
      ok: false,
      branch: "",
      behind: 0,
      ahead: 0,
      message,
      checkedAt
    });
    const runGit = async (args, timeoutMs) => {
      try {
        const result = await execFileAsync("git", args, {
          cwd: resolveRepoRoot(),
          maxBuffer: 10 * 1024 * 1024,
          windowsHide: true,
          encoding: "utf8",
          // fetch 走网络，给足超时避免打开应用时 IPC 久挂；rev-list 不会触发
          timeout: timeoutMs
        });
        return { ok: true, stdout: String(result.stdout ?? ""), stderr: String(result.stderr ?? "") };
      } catch (e) {
        const err = e;
        return {
          ok: false,
          stdout: err.stdout == null ? "" : String(err.stdout),
          stderr: err.stderr == null ? "" : String(err.stderr)
        };
      }
    };
    const gitRootResult = await runGit(["rev-parse", "--show-toplevel"]);
    const gitRoot = gitRootResult.stdout.trim();
    if (!gitRootResult.ok || !gitRoot) {
      return fail(`找不到 Git 仓库：${(gitRootResult.stderr || gitRootResult.stdout).trim()}`);
    }
    const branchResult = await runGit(["symbolic-ref", "--quiet", "--short", "HEAD"]);
    const branch = branchResult.stdout.trim();
    if (!branchResult.ok || !branch) {
      return fail("当前不在任何分支上（分离 HEAD），无法比较远程");
    }
    const fetchResult = await runGit(["fetch", "origin", branch], 2e4);
    if (!fetchResult.ok) {
      const detail = (fetchResult.stderr || fetchResult.stdout).trim();
      return fail(detail ? detail.split(/\r?\n/).filter(Boolean).slice(-2).join(" | ") : "git fetch 失败");
    }
    const behindResult = await runGit(["rev-list", "--count", `HEAD..origin/${branch}`]);
    const aheadResult = await runGit(["rev-list", "--count", `origin/${branch}..HEAD`]);
    if (!behindResult.ok || !aheadResult.ok) {
      return fail(`无法比较 origin/${branch}（远程可能没有该分支）`);
    }
    const behind = Number.parseInt(behindResult.stdout.trim(), 10);
    const ahead = Number.parseInt(aheadResult.stdout.trim(), 10);
    if (!Number.isFinite(behind) || !Number.isFinite(ahead)) {
      return fail("rev-list 输出无法解析");
    }
    return { ok: true, branch, behind, ahead, message: "", checkedAt };
  })();
  try {
    return await gitBehindCheckInFlight;
  } finally {
    gitBehindCheckInFlight = null;
  }
}
function broadcastGitBehindChanged() {
  void checkGitBehindStatus().then((status) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed()) continue;
      win.webContents.send("git-behind:changed", status);
    }
  }).catch(() => {
  });
}
const FLEET_GIT_SNAPSHOT_TTL_MS = 18e4;
const FLEET_ACTIVITY_TAIL_BYTES = 64 * 1024;
let fleetGitSnapshotCache = null;
async function runFleetGit(args) {
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd: resolveRepoRoot(),
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
      encoding: "utf8",
      timeout: 15e3
    });
    return String(stdout ?? "").trim();
  } catch {
    return "";
  }
}
async function collectFleetGitSnapshot() {
  const now = Date.now();
  if (fleetGitSnapshotCache && now - fleetGitSnapshotCache.at < FLEET_GIT_SNAPSHOT_TTL_MS) {
    return fleetGitSnapshotCache.value;
  }
  const commit = await runFleetGit(["rev-parse", "--short", "HEAD"]);
  if (!commit) {
    const value2 = {
      ok: false,
      message: "未找到 Git 仓库（非 git 检出安装？）",
      branch: "",
      commit: "",
      dirtyCount: 0,
      behind: 0,
      ahead: 0
    };
    fleetGitSnapshotCache = { at: now, value: value2 };
    return value2;
  }
  let branch = await runFleetGit(["branch", "--show-current"]);
  if (!branch) branch = "detached";
  const porcelain = await runFleetGit(["status", "--porcelain", "--untracked-files=no"]);
  const dirtyCount = porcelain ? porcelain.split("\n").filter(Boolean).length : 0;
  const behindStatus = await checkGitBehindStatus();
  const value = {
    ok: true,
    message: "",
    branch,
    commit,
    dirtyCount,
    behind: behindStatus.ok ? behindStatus.behind : -1,
    ahead: behindStatus.ok ? behindStatus.ahead : -1
  };
  fleetGitSnapshotCache = { at: now, value };
  return value;
}
async function readFleetRecentActivity() {
  const base = process.env.MY_DATA_DIR || "E:/my_data";
  const file = path.join(base, "ai_workflow_runs", "calls.jsonl");
  let text = "";
  try {
    const stat = await fs.stat(file);
    const start = Math.max(0, stat.size - FLEET_ACTIVITY_TAIL_BYTES);
    const handle = await fs.open(file, "r");
    try {
      const buffer = Buffer.alloc(stat.size - start);
      await handle.read(buffer, 0, buffer.length, start);
      text = buffer.toString("utf8");
    } finally {
      await handle.close();
    }
  } catch {
    return [];
  }
  const lines = text.split(/\r?\n/).filter(Boolean);
  const out = [];
  for (const line of lines.slice(-10 * 2)) {
    try {
      const raw = JSON.parse(line);
      const entry = { ts: Number(raw.ts) || 0 };
      if (raw.kind === "event") {
        entry.kind = "event";
        entry.event = typeof raw.event === "string" ? raw.event : "";
        if (typeof raw.note === "string") entry.note = raw.note.slice(0, 160);
      } else {
        entry.kind = "call";
        entry.action = typeof raw.action === "string" ? raw.action : "";
        entry.success = raw.success === true;
      }
      if (typeof raw.wfNum === "number") entry.wfNum = raw.wfNum;
      if (typeof raw.wfStep === "string") entry.wfStep = raw.wfStep;
      out.push(entry);
    } catch {
    }
  }
  return out.slice(-10);
}
async function probeLocalChatProxyLanUrls() {
  const port = Number(process.env.CHAT_PROXY_PORT || 8787);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/access-info`, {
      signal: controller.signal
    });
    if (!res.ok) return [];
    const data = await res.json();
    const host = typeof data.host === "string" ? data.host.trim() : "";
    if (host === "127.0.0.1" || host === "localhost") return [];
    if (!Array.isArray(data.lanUrls)) return [];
    return data.lanUrls.filter(
      (u) => typeof u === "string" && /^https?:\/\//i.test(u.trim()) && !!u.trim()
    );
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
async function collectFleetHeartbeatStatus() {
  const [git, activity, lanUrls] = await Promise.all([
    collectFleetGitSnapshot(),
    readFleetRecentActivity(),
    probeLocalChatProxyLanUrls()
  ]);
  return {
    name: os.hostname(),
    platform: `${process.platform} ${os.release()}`,
    appVersion: app.getVersion(),
    repoRoot: resolveRepoRoot(),
    git,
    activity,
    pullRunning: gitPullRunning,
    pushRunning: gitPushScheduleState.running,
    lanUrls,
    ts: Date.now()
  };
}
async function executeFleetCommand(command) {
  const finishedAt = Date.now();
  if (command.cmd !== "git-pull") {
    return {
      cmdId: command.cmdId,
      cmd: command.cmd,
      ok: false,
      message: `未知命令 ${command.cmd}`,
      finishedAt
    };
  }
  const result = await triggerGitPullNowFromUi();
  return {
    cmdId: command.cmdId,
    cmd: command.cmd,
    ok: result.success,
    message: result.message,
    output: result.output,
    finishedAt: Date.now()
  };
}
const CODE_SYNC_DEFAULT_CONFIG = {
  role: "copy",
  tunnelMachine: false,
  localPath: "",
  peerUrl: "",
  projectId: "work-project",
  token: "",
  enabled: false
};
const CODE_SYNC_CONFIG_FILENAME = "code-sync-config.json";
const CODE_SYNC_HISTORY_DIRNAME = "code-sync-history";
const CODE_SYNC_HISTORY_MAX_SESSIONS = 10;
const CODE_SYNC_TUNNEL_GIST_ID = "23062ac03eb13fccda5fdf845ec27258";
const CODE_SYNC_TUNNEL_REDIRECT_URL = "https://rjbbom.ifree.page/";
const codeSyncState = {
  config: { ...CODE_SYNC_DEFAULT_CONFIG },
  running: false,
  lastRunAt: null,
  lastSuccess: null,
  lastMessage: "尚未同步",
  pendingFiles: null,
  pendingMessage: null,
  watcher: null,
  debounce: null,
  eventAbort: null,
  reconnectTimer: null
};
function syncSourceMachineAutoPushListeners() {
  if (codeSyncState.config.role !== "source") {
    clearSourceMachineAutoPushListeners();
    return;
  }
  if (gitPushScheduleState.sourceAutoPushListening) return;
  powerMonitor.on("lock-screen", onSourceMachineLockOrSuspend);
  powerMonitor.on("suspend", onSourceMachineLockOrSuspend);
  powerMonitor.on("unlock-screen", onSourceMachineUnlockOrResume);
  powerMonitor.on("resume", onSourceMachineUnlockOrResume);
  gitPushScheduleState.sourceAutoPushListening = true;
}
let codeSyncLocalTriggerServer = null;
const CODE_SYNC_LOCAL_TRIGGER_PORT = Number(process.env.CODE_SYNC_LOCAL_TRIGGER_PORT || 8793);
function codeSyncConfigFilePath() {
  return path.join(app.getPath("userData"), CODE_SYNC_CONFIG_FILENAME);
}
function normalizeCodeSyncConfig(raw) {
  const obj = raw && typeof raw === "object" ? raw : {};
  const role = obj.role === "source" ? "source" : "copy";
  return {
    role,
    tunnelMachine: obj.tunnelMachine === true,
    localPath: typeof obj.localPath === "string" ? obj.localPath.trim() : "",
    peerUrl: typeof obj.peerUrl === "string" ? obj.peerUrl.trim().replace(/\/$/, "") : "",
    projectId: "work-project",
    token: typeof obj.token === "string" ? obj.token.trim() : "",
    enabled: obj.enabled === true
  };
}
function buildCodeSyncStatus() {
  return {
    config: { ...codeSyncState.config },
    running: codeSyncState.running,
    lastRunAt: codeSyncState.lastRunAt,
    lastSuccess: codeSyncState.lastSuccess,
    lastMessage: codeSyncState.lastMessage,
    pendingFiles: codeSyncState.pendingFiles,
    pendingMessage: codeSyncState.pendingMessage,
    history: listVisibleCodeSyncHistory()
  };
}
function broadcastCodeSyncChanged() {
  const status = buildCodeSyncStatus();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("code-sync:changed", status);
  }
}
async function persistCodeSyncConfig() {
  const filePath = codeSyncConfigFilePath();
  await ensureParentDir(filePath);
  await fs.writeFile(filePath, JSON.stringify(codeSyncState.config, null, 2), "utf8");
}
async function loadCodeSyncConfig() {
  try {
    const raw = await fs.readFile(codeSyncConfigFilePath(), "utf8");
    codeSyncState.config = normalizeCodeSyncConfig(JSON.parse(raw));
  } catch {
  }
  await loadCodeSyncHistory();
  syncSourceMachineAutoPushListeners();
}
let codeSyncHistory = [];
function codeSyncHistoryRoot() {
  return path.join(app.getPath("userData"), CODE_SYNC_HISTORY_DIRNAME);
}
function codeSyncHistoryIndexPath() {
  return path.join(codeSyncHistoryRoot(), "index.json");
}
function codeSyncHistorySessionDir(sessionId) {
  return path.join(codeSyncHistoryRoot(), "sessions", sessionId);
}
function codeSyncLastKnownRoot() {
  const key = createHash("sha256").update(codeSyncState.config.localPath.trim().toLowerCase()).digest("hex").slice(0, 16);
  return path.join(codeSyncHistoryRoot(), "last-known", key);
}
function resolveSafeRelFile(root, relativePath) {
  const rel = String(relativePath || "").replace(/\\/g, "/");
  if (!rel || rel.includes("..") || path.isAbsolute(rel)) return null;
  const full = path.resolve(root, ...rel.split("/"));
  const prefix = `${root}${path.sep}`;
  if (full !== root && !full.startsWith(prefix)) return null;
  return full;
}
function newCodeSyncHistoryId() {
  return `${Date.now().toString(36)}-${createHash("sha1").update(`${process.hrtime.bigint()}-${Math.random()}`).digest("hex").slice(0, 8)}`;
}
function normalizeCodeSyncHistorySession(raw) {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw;
  if (typeof obj.id !== "string" || !obj.id.trim()) return null;
  if (typeof obj.at !== "number" || !Number.isFinite(obj.at)) return null;
  const files = Array.isArray(obj.files) ? obj.files.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const file = item;
    if (typeof file.path !== "string" || !file.path.trim()) return [];
    const action = file.action === "create" ? "create" : "modify";
    return [{ path: file.path.replace(/\\/g, "/"), action }];
  }) : [];
  if (!files.length) return null;
  return {
    id: obj.id.trim(),
    at: obj.at,
    role: obj.role === "source" ? "source" : "copy",
    localPath: typeof obj.localPath === "string" ? obj.localPath : "",
    files
  };
}
function listVisibleCodeSyncHistory() {
  const localPath = codeSyncState.config.localPath.trim().toLowerCase();
  return codeSyncHistory.filter((session2) => !localPath || session2.localPath.trim().toLowerCase() === localPath).slice(0, CODE_SYNC_HISTORY_MAX_SESSIONS).map((session2) => {
    const verb = session2.role === "source" ? "上传" : "下载";
    return {
      id: session2.id,
      at: session2.at,
      role: session2.role,
      fileCount: session2.files.length,
      files: session2.files.slice(0, 8).map((item) => item.path),
      label: `${verb} ${session2.files.length} 个文件`
    };
  });
}
async function persistCodeSyncHistory() {
  const filePath = codeSyncHistoryIndexPath();
  await ensureParentDir(filePath);
  await fs.writeFile(filePath, JSON.stringify({ sessions: codeSyncHistory }, null, 2), "utf8");
}
async function loadCodeSyncHistory() {
  try {
    const raw = await fs.readFile(codeSyncHistoryIndexPath(), "utf8");
    const parsed = JSON.parse(raw);
    codeSyncHistory = Array.isArray(parsed.sessions) ? parsed.sessions.flatMap((item) => {
      const session2 = normalizeCodeSyncHistorySession(item);
      return session2 ? [session2] : [];
    }) : [];
  } catch {
    codeSyncHistory = [];
  }
}
async function pruneCodeSyncHistory() {
  while (codeSyncHistory.length > CODE_SYNC_HISTORY_MAX_SESSIONS) {
    const oldest = codeSyncHistory.pop();
    if (!oldest) break;
    try {
      await fs.rm(codeSyncHistorySessionDir(oldest.id), { recursive: true, force: true });
    } catch {
    }
  }
}
async function commitCodeSyncHistory(sessionId, files) {
  if (!files.length) {
    try {
      await fs.rm(codeSyncHistorySessionDir(sessionId), { recursive: true, force: true });
    } catch {
    }
    return;
  }
  codeSyncHistory.unshift({
    id: sessionId,
    at: Date.now(),
    role: codeSyncState.config.role,
    localPath: codeSyncState.config.localPath,
    files
  });
  await pruneCodeSyncHistory();
  await persistCodeSyncHistory();
}
async function copyToCodeSyncLastKnown(relativePath, sourceFile) {
  const dest = resolveSafeRelFile(codeSyncLastKnownRoot(), relativePath);
  if (!dest) return;
  await ensureParentDir(dest);
  await fs.copyFile(sourceFile, dest);
}
async function snapshotFileToHistorySession(sessionDir, relativePath, sourceFile) {
  const dest = resolveSafeRelFile(sessionDir, relativePath);
  if (!dest) return false;
  try {
    await fs.stat(sourceFile);
  } catch {
    return false;
  }
  await ensureParentDir(dest);
  await fs.copyFile(sourceFile, dest);
  return true;
}
async function capturePreviousForSourceUpload(item, remote, fileBase, projectQuery, sessionDir) {
  const lastKnown = resolveSafeRelFile(codeSyncLastKnownRoot(), item.path);
  if (lastKnown) {
    try {
      const oldHash = await sha256CodeSyncFile(lastKnown);
      if (oldHash !== item.hash && await snapshotFileToHistorySession(sessionDir, item.path, lastKnown)) {
        return { path: item.path, action: "modify" };
      }
      if (oldHash === item.hash) return null;
    } catch {
    }
  }
  if (!remote.has(item.path)) return { path: item.path, action: "create" };
  try {
    const fileRes = await fetch(`${fileBase}/file?${projectQuery}&path=${encodeURIComponent(item.path)}`, {
      signal: AbortSignal.timeout(12e4)
    });
    if (!fileRes.ok) return null;
    const body = Buffer.from(await fileRes.arrayBuffer());
    const oldHash = createHash("sha256").update(body).digest("hex");
    if (oldHash === item.hash) return null;
    const dest = resolveSafeRelFile(sessionDir, item.path);
    if (!dest) return null;
    await ensureParentDir(dest);
    await fs.writeFile(dest, body);
    return { path: item.path, action: "modify" };
  } catch {
    return null;
  }
}
async function putCodeSyncRemoteFile(base, projectQuery, relativePath, body, mtimeMs) {
  const uploadUrl = `${base}/agent/file?${projectQuery}&path=${encodeURIComponent(relativePath)}&mtimeMs=${mtimeMs}`;
  let result = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    result = await fetch(uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body,
      signal: AbortSignal.timeout(12e4)
    });
    if (result.status !== 429 || attempt === 4) break;
    const retryAfter = Number(result.headers.get("retry-after") || "");
    const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1e3, 3e4) : Math.min(2 ** attempt * 2e3, 3e4);
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
  if (!result) throw new Error(`上传 ${relativePath} 失败：没有收到服务器响应`);
  if (!result.ok) {
    const detail = (await result.text()).replace(/\s+/g, " ").trim().slice(0, 240);
    throw new Error(`上传 ${relativePath} 失败 HTTP ${result.status}${detail ? `：${detail}` : ""}`);
  }
}
async function deleteCodeSyncRemoteFile(base, projectQuery, relativePath) {
  const deleteUrl = `${base}/agent/file?${projectQuery}&path=${encodeURIComponent(relativePath)}`;
  const result = await fetch(deleteUrl, { method: "DELETE", signal: AbortSignal.timeout(3e4) });
  if (result.ok || result.status === 404) return;
  const detail = (await result.text()).replace(/\s+/g, " ").trim().slice(0, 240);
  throw new Error(`删除远端 ${relativePath} 失败 HTTP ${result.status}${detail ? `：${detail}` : ""}`);
}
async function undoCodeSync(payload) {
  if (codeSyncState.running) {
    return { success: false, message: "代码同步正在执行中，请稍候。" };
  }
  const cfg = codeSyncState.config;
  if (!cfg.localPath) return { success: false, message: "请先配置本机目录。" };
  const obj = payload && typeof payload === "object" ? payload : {};
  const localPath = cfg.localPath.trim().toLowerCase();
  const visible = codeSyncHistory.filter(
    (session2) => !localPath || session2.localPath.trim().toLowerCase() === localPath
  );
  if (!visible.length) return { success: false, message: "没有可撤回的同步记录。" };
  let count = 1;
  if (typeof obj.sessionId === "string" && obj.sessionId.trim()) {
    const sessionId = obj.sessionId.trim();
    const index = visible.findIndex((session2) => session2.id === sessionId);
    if (index < 0) return { success: false, message: "找不到该同步记录。" };
    count = index + 1;
  } else if (typeof obj.steps === "number" && Number.isFinite(obj.steps)) {
    count = Math.max(1, Math.min(Math.floor(obj.steps), visible.length));
  }
  const sessions = visible.slice(0, count);
  const root = path.resolve(cfg.localPath);
  const relayUrl = await resolveCodeSyncPeerUrl();
  if (!relayUrl) {
    return {
      success: false,
      message: `未获取到 API 地址。${codeSyncResolveDiagnostic || "请确认内网穿透已启动并已同步 Gist。"} 也可以在“同步 API 地址”中直接填写公网地址。`
    };
  }
  codeSyncState.running = true;
  broadcastCodeSyncChanged();
  stopCodeSyncWatcher();
  try {
    const base = `${relayUrl}/api/code-sync`;
    const projectQuery = `projectId=${encodeURIComponent(cfg.projectId)}`;
    const affected = /* @__PURE__ */ new Set();
    for (const session2 of sessions) {
      const sessionDir = codeSyncHistorySessionDir(session2.id);
      for (const file of session2.files) {
        const dest = resolveSafeRelFile(root, file.path);
        if (!dest) continue;
        if (file.action === "create") {
          try {
            await fs.unlink(dest);
          } catch {
          }
          affected.add(file.path);
          continue;
        }
        const blob = resolveSafeRelFile(sessionDir, file.path);
        if (!blob) continue;
        try {
          await ensureParentDir(dest);
          await fs.copyFile(blob, dest);
          affected.add(file.path);
        } catch (error) {
          if (error.code === "ENOENT") continue;
          throw error;
        }
      }
    }
    for (const relativePath of affected) {
      const dest = resolveSafeRelFile(root, relativePath);
      if (!dest) continue;
      try {
        const stat = await fs.stat(dest);
        const body = await fs.readFile(dest);
        await putCodeSyncRemoteFile(base, projectQuery, relativePath, body, stat.mtimeMs);
        await copyToCodeSyncLastKnown(relativePath, dest);
      } catch (error) {
        const missing = error.code === "ENOENT";
        if (!missing) throw error;
        await deleteCodeSyncRemoteFile(base, projectQuery, relativePath);
        const lastKnown = resolveSafeRelFile(codeSyncLastKnownRoot(), relativePath);
        if (lastKnown) {
          try {
            await fs.unlink(lastKnown);
          } catch {
          }
        }
      }
    }
    const undoneIds = new Set(sessions.map((session2) => session2.id));
    codeSyncHistory = codeSyncHistory.filter((session2) => !undoneIds.has(session2.id));
    await persistCodeSyncHistory();
    for (const session2 of sessions) {
      try {
        await fs.rm(codeSyncHistorySessionDir(session2.id), { recursive: true, force: true });
      } catch {
      }
    }
    codeSyncState.lastRunAt = Date.now();
    codeSyncState.lastSuccess = true;
    codeSyncState.lastMessage = `已撤回 ${sessions.length} 步（${affected.size} 个文件）`;
    return { success: true, message: codeSyncState.lastMessage };
  } catch (e) {
    codeSyncState.lastRunAt = Date.now();
    codeSyncState.lastSuccess = false;
    codeSyncState.lastMessage = `撤回失败：${e instanceof Error ? e.message : String(e)}`;
    return { success: false, message: codeSyncState.lastMessage };
  } finally {
    codeSyncState.running = false;
    startCodeSyncWatcher();
    broadcastCodeSyncChanged();
  }
}
function stopCodeSyncWatcher() {
  var _a2, _b;
  if (codeSyncState.debounce) clearTimeout(codeSyncState.debounce);
  codeSyncState.debounce = null;
  (_a2 = codeSyncState.watcher) == null ? void 0 : _a2.close();
  codeSyncState.watcher = null;
  (_b = codeSyncState.eventAbort) == null ? void 0 : _b.abort();
  codeSyncState.eventAbort = null;
  if (codeSyncState.reconnectTimer) clearTimeout(codeSyncState.reconnectTimer);
  codeSyncState.reconnectTimer = null;
}
function codeSyncServerConfigPath() {
  const repoRoot = resolveRepoRoot();
  const appRootConfig = path.join(repoRoot, "my_typescript", "code-sync-server.json");
  return existsSync(path.dirname(appRootConfig)) ? appRootConfig : path.join(repoRoot, "code-sync-server.json");
}
const CODE_SYNC_IGNORED_NAMES = /* @__PURE__ */ new Set([".git", "node_modules", "dist", "dist-electron", "dist-web"]);
const CODE_SYNC_BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const CODE_SYNC_PEER_CACHE_FILENAME = "code-sync-peer-cache.json";
let codeSyncResolveDiagnostic = "";
let codeSyncResolveInFlight = null;
let codeSyncGithubRateLimitedUntil = 0;
let codeSyncEventBackoffMs = 3e3;
let codeSyncIfreeCookie = "";
let codeSyncIfreeCookieUntil = 0;
async function readCodeSyncJson(response, requestUrl = "") {
  const body = await response.text();
  try {
    return JSON.parse(body);
  } catch {
    const contentType = response.headers.get("content-type") || "未知 Content-Type";
    const preview = body.replace(/\s+/g, " ").trim().slice(0, 160);
    const suffix = preview ? `，内容片段：${preview}` : "，响应为空";
    throw new Error(`API 服务器清单失败 HTTP ${response.status}（${contentType}）${requestUrl ? `：${requestUrl}` : ""}：返回了非 JSON 内容${suffix}。请检查隧道地址是否指向 chat-proxy`);
  }
}
async function resolveCodeSyncTunnelGistId() {
  try {
    const raw = await fs.readFile(path.join(resolveRepoRoot(), "my_typescript", "bom-tunnel.config.json"), "utf8");
    const cfg = JSON.parse(raw.charCodeAt(0) === 65279 ? raw.slice(1) : raw);
    if (typeof cfg.gistId === "string" && /^[a-f0-9]{32}$/i.test(cfg.gistId.trim())) return cfg.gistId.trim();
  } catch {
  }
  return CODE_SYNC_TUNNEL_GIST_ID;
}
async function resolveCodeSyncTunnelToken() {
  try {
    const raw = await fs.readFile(path.join(resolveRepoRoot(), "my_typescript", "bom-tunnel.config.json"), "utf8");
    const cfg = JSON.parse(raw.charCodeAt(0) === 65279 ? raw.slice(1) : raw);
    if (typeof cfg.githubToken === "string" && cfg.githubToken.trim()) return cfg.githubToken.trim();
  } catch {
  }
  return "";
}
function normalizeCodeSyncPeerUrl(raw) {
  const value = raw.trim();
  if (!value) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.origin;
  } catch {
    return "";
  }
}
async function sha256CodeSyncFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}
async function listLocalCodeSyncFiles(root, current = root, out = []) {
  if (current === root && out.length === 0) {
    try {
      const { stdout } = await execFileAsync("git", ["-C", root, "ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
        windowsHide: true,
        maxBuffer: 30 * 1024 * 1024
      });
      const { stdout: ignoredStdout } = await execFileAsync("git", ["-C", root, "ls-files", "-ci", "--exclude-standard", "-z"], {
        windowsHide: true,
        maxBuffer: 30 * 1024 * 1024
      });
      const ignored = new Set(String(ignoredStdout).split("\0").filter(Boolean));
      const files = String(stdout).split("\0").filter((relativePath) => relativePath && !ignored.has(relativePath));
      for (const relativePath of files) {
        const fullPath = path.resolve(root, ...relativePath.replace(/\\/g, "/").split("/"));
        try {
          const stat = await fs.stat(fullPath);
          if (stat.isFile()) out.push({ path: path.relative(root, fullPath).replace(/\\/g, "/"), size: stat.size, mtimeMs: stat.mtimeMs, fullPath, hash: await sha256CodeSyncFile(fullPath) });
        } catch {
        }
      }
      return out;
    } catch {
    }
  }
  for (const entry of await fs.readdir(current, { withFileTypes: true })) {
    if (CODE_SYNC_IGNORED_NAMES.has(entry.name)) continue;
    const fullPath = path.join(current, entry.name);
    if (entry.isDirectory()) await listLocalCodeSyncFiles(root, fullPath, out);
    else if (entry.isFile()) {
      const stat = await fs.stat(fullPath);
      out.push({ path: path.relative(root, fullPath).replace(/\\/g, "/"), size: stat.size, mtimeMs: stat.mtimeMs, fullPath, hash: await sha256CodeSyncFile(fullPath) });
    }
  }
  return out;
}
async function persistCodeSyncServerConfig() {
  const cfg = codeSyncState.config;
  const tunnelMarker = path.join(path.dirname(codeSyncServerConfigPath()), "tunnel-machine.enabled");
  if (cfg.tunnelMachine) await fs.writeFile(tunnelMarker, "enabled\n", "utf8");
  else {
    try {
      await fs.unlink(tunnelMarker);
    } catch {
    }
  }
  if (cfg.role !== "source" || !cfg.localPath) {
    try {
      await fs.unlink(codeSyncServerConfigPath());
    } catch {
    }
    return;
  }
  await fs.writeFile(codeSyncServerConfigPath(), JSON.stringify({
    root: path.resolve(cfg.localPath),
    projectId: cfg.projectId,
    token: cfg.token
  }, null, 2), "utf8");
}
function codeSyncPeerCachePath() {
  return path.join(app.getPath("userData"), CODE_SYNC_PEER_CACHE_FILENAME);
}
async function readCodeSyncLastKnownPeerUrl() {
  try {
    const raw = await fs.readFile(codeSyncPeerCachePath(), "utf8");
    const parsed = JSON.parse(raw);
    return typeof parsed.url === "string" ? normalizeCodeSyncPeerUrl(parsed.url) : "";
  } catch {
    return "";
  }
}
async function writeCodeSyncLastKnownPeerUrl(url) {
  const normalized = normalizeCodeSyncPeerUrl(url);
  if (!normalized) return;
  try {
    await fs.writeFile(codeSyncPeerCachePath(), JSON.stringify({ url: normalized, updatedAt: Date.now() }, null, 2), "utf8");
  } catch {
  }
}
function parseCodeSyncTunnelUrlFromText(raw) {
  const text = raw.trim();
  if (!text) return "";
  try {
    const parsed = JSON.parse(text);
    return typeof parsed.url === "string" ? parsed.url : "";
  } catch {
    return "";
  }
}
function solveInfinityFreeTestCookie(html) {
  const nums = [...html.matchAll(/toNumbers\("([0-9a-f]+)"\)/gi)].map((match) => match[1]);
  const keyHex = nums[0];
  const ivHex = nums[1];
  const dataHex = nums[2];
  if (!keyHex || !ivHex || !dataHex) return "";
  try {
    const decipher = createDecipheriv("aes-128-cbc", Buffer.from(keyHex, "hex"), Buffer.from(ivHex, "hex"));
    decipher.setAutoPadding(false);
    return Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]).toString("hex");
  } catch {
    return "";
  }
}
async function fetchCodeSyncUrlFromGithubGist(gistId) {
  var _a2;
  if (Date.now() < codeSyncGithubRateLimitedUntil) {
    return { url: "", note: `GitHub API 限额冷却中（约 ${Math.max(1, Math.ceil((codeSyncGithubRateLimitedUntil - Date.now()) / 6e4))} 分钟）` };
  }
  const token = await resolveCodeSyncTunnelToken();
  const gistHeaders = {
    Accept: "application/vnd.github+json",
    "User-Agent": "work-project-flow-code-sync"
  };
  if (token) gistHeaders.Authorization = `Bearer ${token}`;
  const res = await fetch(`https://api.github.com/gists/${gistId}?t=${Date.now()}`, {
    headers: gistHeaders,
    signal: AbortSignal.timeout(8e3)
  });
  if (res.status === 403) {
    const resetSec = Number(res.headers.get("x-ratelimit-reset") || 0);
    codeSyncGithubRateLimitedUntil = Number.isFinite(resetSec) && resetSec > 0 ? resetSec * 1e3 : Date.now() + 6e4;
    const body = await res.text().catch(() => "");
    const rateLimited = /rate limit/i.test(body) || res.headers.get("x-ratelimit-remaining") === "0";
    return { url: "", note: rateLimited ? "GitHub API HTTP 403（未认证限额 60 次/小时已用尽）" : `GitHub API HTTP 403` };
  }
  if (!res.ok) return { url: "", note: `GitHub API HTTP ${res.status}` };
  const gist = await res.json();
  const rawFile = (_a2 = gist.files) == null ? void 0 : _a2["latest.json"];
  const fromContent = parseCodeSyncTunnelUrlFromText((rawFile == null ? void 0 : rawFile.content) || "");
  if (fromContent) return { url: fromContent, note: "" };
  const rawUrl = typeof (rawFile == null ? void 0 : rawFile.raw_url) === "string" ? rawFile.raw_url : "";
  if (!rawUrl) return { url: "", note: "GitHub API 未包含 latest.json" };
  const rawRes = await fetch(`${rawUrl}${rawUrl.includes("?") ? "&" : "?"}t=${Date.now()}`, {
    signal: AbortSignal.timeout(6e3)
  });
  if (!rawRes.ok) return { url: "", note: `Gist raw HTTP ${rawRes.status}` };
  return { url: parseCodeSyncTunnelUrlFromText(await rawRes.text()), note: "" };
}
async function fetchCodeSyncUrlFromGistRawPage(gistId) {
  const res = await fetch(`https://gist.github.com/${gistId}/raw/latest.json?t=${Date.now()}`, {
    headers: { "User-Agent": CODE_SYNC_BROWSER_UA, Accept: "application/json,text/plain" },
    signal: AbortSignal.timeout(3e3)
  });
  if (!res.ok) return { url: "", note: `Gist 直链 HTTP ${res.status}` };
  return { url: parseCodeSyncTunnelUrlFromText(await res.text()), note: "" };
}
async function fetchCodeSyncUrlFromPhpRedirect() {
  const headers = {
    "User-Agent": CODE_SYNC_BROWSER_UA,
    Accept: "application/json,text/html"
  };
  if (codeSyncIfreeCookie && Date.now() < codeSyncIfreeCookieUntil) {
    headers.Cookie = `__test=${codeSyncIfreeCookie}`;
  }
  const requestUrl = `${CODE_SYNC_TUNNEL_REDIRECT_URL}?format=json&t=${Date.now()}`;
  let res = await fetch(requestUrl, {
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(1e4)
  });
  let body = await res.text();
  if (/toNumbers\("/i.test(body) && /__test=/.test(body)) {
    const cookie = solveInfinityFreeTestCookie(body);
    if (!cookie) return { url: "", note: "跳转入口返回 InfinityFree 验证页，但未能解开 cookie" };
    codeSyncIfreeCookie = cookie;
    codeSyncIfreeCookieUntil = Date.now() + 5 * 60 * 60 * 1e3;
    res = await fetch(requestUrl, {
      headers: { ...headers, Cookie: `__test=${cookie}` },
      redirect: "manual",
      signal: AbortSignal.timeout(1e4)
    });
    body = await res.text();
  }
  const location = res.headers.get("location") || "";
  if (location && !location.startsWith(CODE_SYNC_TUNNEL_REDIRECT_URL)) return { url: location, note: "" };
  const fromJson = parseCodeSyncTunnelUrlFromText(body);
  if (fromJson) return { url: fromJson, note: "" };
  if (res.url && !res.url.startsWith(CODE_SYNC_TUNNEL_REDIRECT_URL)) return { url: res.url, note: "" };
  if (/This site requires Javascript/i.test(body) || /slowAES\.decrypt/i.test(body)) {
    return { url: "", note: "跳转入口仍停在 InfinityFree JS 验证页" };
  }
  return { url: "", note: `跳转入口 HTTP ${res.status} 未返回地址` };
}
async function probeCodeSyncPeerUrl(candidate) {
  try {
    const probeUrl = `${candidate}/api/code-sync/manifest?projectId=${encodeURIComponent(codeSyncState.config.projectId)}`;
    const probe = await fetch(probeUrl, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8e3)
    });
    const body = await probe.json();
    if (Array.isArray(body.files)) return { ok: true, detail: "" };
    if (typeof body.message === "string") return { ok: true, detail: `HTTP ${probe.status}：${body.message}` };
    return { ok: false, detail: `${candidate}（JSON 无 files）` };
  } catch {
    return { ok: false, detail: candidate };
  }
}
async function resolveCodeSyncPeerUrlUncached() {
  const candidates = [];
  const notes = [];
  const addCandidate = (raw) => {
    const url = normalizeCodeSyncPeerUrl(raw);
    if (url && !candidates.includes(url)) candidates.push(url);
  };
  addCandidate(codeSyncState.config.peerUrl);
  addCandidate(await readCodeSyncLastKnownPeerUrl());
  const cachedCandidates = [...candidates];
  const probeList = async (urls, label) => {
    const failed = [];
    for (const candidate of urls) {
      const probed = await probeCodeSyncPeerUrl(candidate);
      if (probed.ok) {
        if (probed.detail) codeSyncResolveDiagnostic = `隧道地址 ${candidate} 可达，但服务端返回 ${probed.detail}`;
        await writeCodeSyncLastKnownPeerUrl(candidate);
        return candidate;
      }
      failed.push(probed.detail);
    }
    if (failed.length) notes.push(`${label}：${failed.join("、")}`);
    return "";
  };
  const existing = await probeList(cachedCandidates, "已缓存地址不可用");
  if (existing) return existing;
  const gistId = await resolveCodeSyncTunnelGistId();
  const discovered = await Promise.allSettled([
    fetchCodeSyncUrlFromGithubGist(gistId),
    fetchCodeSyncUrlFromGistRawPage(gistId),
    fetchCodeSyncUrlFromPhpRedirect()
  ]);
  const labels = ["GitHub API", "Gist 直链", "PHP 跳转"];
  discovered.forEach((result, index) => {
    if (result.status === "fulfilled") {
      addCandidate(result.value.url);
      if (result.value.note) notes.push(result.value.note);
      else if (!result.value.url) notes.push(`${labels[index]}未返回地址`);
    } else {
      const reason = result.reason instanceof Error ? result.reason.message : String(result.reason);
      notes.push(`${labels[index]}失败：${reason.replace(/\s+/g, " ").slice(0, 120)}`);
    }
  });
  const freshCandidates = candidates.filter((url) => !cachedCandidates.includes(url));
  const found = await probeList(freshCandidates, "新解析地址不可用");
  if (found) return found;
  const failedCandidates = [];
  for (const candidate of candidates) failedCandidates.push(candidate);
  const extra = notes.filter(Boolean).slice(0, 4).join("；");
  codeSyncResolveDiagnostic = `Gist ${gistId}；候选 ${candidates.length} 个均不可用${failedCandidates.length ? `：${failedCandidates.join("、")}` : "（Gist/API/跳转均未返回地址）"}${extra ? `。${extra}` : ""}`;
  return "";
}
async function resolveCodeSyncPeerUrl() {
  if (codeSyncResolveInFlight) return codeSyncResolveInFlight;
  codeSyncResolveInFlight = resolveCodeSyncPeerUrlUncached().finally(() => {
    codeSyncResolveInFlight = null;
  });
  return codeSyncResolveInFlight;
}
async function runCodeSync() {
  if (codeSyncState.running) {
    return { success: false, message: "代码同步正在执行中，请稍候。" };
  }
  const cfg = codeSyncState.config;
  if (cfg.role === "source") {
    const relayUrl2 = await resolveCodeSyncPeerUrl();
    if (!cfg.localPath) return { success: false, message: "请先配置源代码目录。" };
    if (!relayUrl2) return { success: false, message: `未获取到 API 地址。${codeSyncResolveDiagnostic || "请确认内网穿透已启动并已同步 Gist。"} 也可以在“同步 API 地址”中直接填写公网地址。` };
    codeSyncState.running = true;
    broadcastCodeSyncChanged();
    try {
      const base = `${relayUrl2}/api/code-sync`;
      const projectQuery = `projectId=${encodeURIComponent(cfg.projectId)}`;
      const localFiles = await listLocalCodeSyncFiles(path.resolve(cfg.localPath));
      const manifestUrl = `${base}/manifest?${projectQuery}`;
      const manifestRes = await fetch(manifestUrl, { signal: AbortSignal.timeout(3e4) });
      const remoteManifest = await readCodeSyncJson(manifestRes, manifestUrl);
      if (!manifestRes.ok) {
        const detail = typeof remoteManifest.message === "string" ? `：${remoteManifest.message}` : "";
        throw new Error(`API 服务器清单失败 HTTP ${manifestRes.status}${detail}`);
      }
      const remote = new Map((remoteManifest.files ?? []).map((item) => [item.path, item]));
      let uploaded = 0;
      const sessionId2 = newCodeSyncHistoryId();
      const sessionDir2 = codeSyncHistorySessionDir(sessionId2);
      const pendingHistory2 = [];
      let historyCommitted2 = false;
      const commitHistory2 = async () => {
        if (historyCommitted2) return;
        historyCommitted2 = true;
        await commitCodeSyncHistory(sessionId2, pendingHistory2);
      };
      try {
        for (const item of localFiles) {
          const old = remote.get(item.path);
          if (old && old.size === item.size && old.hash && old.hash === item.hash) continue;
          if (old && old.size === item.size && !old.hash && Math.abs(old.mtimeMs - item.mtimeMs) < 1500) continue;
          const previous = await capturePreviousForSourceUpload(item, remote, base, projectQuery, sessionDir2);
          const body = await fs.readFile(item.fullPath);
          await putCodeSyncRemoteFile(base, projectQuery, item.path, body, item.mtimeMs);
          if (previous) pendingHistory2.push(previous);
          await copyToCodeSyncLastKnown(item.path, item.fullPath);
          uploaded += 1;
        }
        await commitHistory2();
      } catch (error) {
        await commitHistory2();
        throw error;
      }
      codeSyncState.lastRunAt = Date.now();
      codeSyncState.lastSuccess = true;
      codeSyncState.lastMessage = `已发布（${uploaded} 个文件）`;
      return { success: true, message: codeSyncState.lastMessage };
    } catch (e) {
      codeSyncState.lastRunAt = Date.now();
      codeSyncState.lastSuccess = false;
      codeSyncState.lastMessage = `发布失败：${e instanceof Error ? e.message : String(e)}`;
      return { success: false, message: codeSyncState.lastMessage };
    } finally {
      codeSyncState.running = false;
      broadcastCodeSyncChanged();
    }
  }
  const relayUrl = await resolveCodeSyncPeerUrl();
  if (!cfg.localPath) return { success: false, message: "请先配置拷贝目录。" };
  if (!relayUrl) return { success: false, message: `未获取到 API 地址。${codeSyncResolveDiagnostic || "请确认内网穿透已启动并已同步 Gist。"} 也可以在“同步 API 地址”中直接填写公网地址。` };
  codeSyncState.running = true;
  broadcastCodeSyncChanged();
  const sessionId = newCodeSyncHistoryId();
  const sessionDir = codeSyncHistorySessionDir(sessionId);
  const pendingHistory = [];
  let historyCommitted = false;
  const commitHistory = async () => {
    if (historyCommitted) return;
    historyCommitted = true;
    await commitCodeSyncHistory(sessionId, pendingHistory);
  };
  try {
    const base = `${relayUrl}/api/code-sync`;
    const projectQuery = `projectId=${encodeURIComponent(cfg.projectId)}`;
    const manifestUrl = `${base}/manifest?${projectQuery}`;
    const manifestRes = await fetch(manifestUrl, { signal: AbortSignal.timeout(3e4) });
    const manifest = await readCodeSyncJson(manifestRes, manifestUrl);
    if (!manifestRes.ok) throw new Error(`同步清单失败 HTTP ${manifestRes.status}`);
    const root = path.resolve(cfg.localPath);
    let copied = 0;
    for (const item of manifest.files ?? []) {
      const rel = String(item.path || "").replace(/\\/g, "/");
      if (!rel || rel.includes("..") || path.isAbsolute(rel)) continue;
      const dest = path.resolve(root, ...rel.split("/"));
      if (!dest.startsWith(`${root}${path.sep}`)) continue;
      let same = false;
      try {
        const stat = await fs.stat(dest);
        same = stat.size === item.size && Math.abs(stat.mtimeMs - item.mtimeMs) < 1500;
      } catch {
      }
      if (same) continue;
      const existed = await snapshotFileToHistorySession(sessionDir, rel, dest);
      const fileRes = await fetch(`${base}/file?${projectQuery}&path=${encodeURIComponent(rel)}`, { signal: AbortSignal.timeout(12e4) });
      if (!fileRes.ok) throw new Error(`下载 ${rel} 失败 HTTP ${fileRes.status}`);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, Buffer.from(await fileRes.arrayBuffer()));
      pendingHistory.push({ path: rel, action: existed ? "modify" : "create" });
      await copyToCodeSyncLastKnown(rel, dest);
      copied += 1;
    }
    await commitHistory();
    codeSyncState.lastRunAt = Date.now();
    codeSyncState.lastSuccess = true;
    codeSyncState.lastMessage = `代码已下载（${copied} 个文件）`;
    return { success: true, message: codeSyncState.lastMessage };
  } catch (e) {
    await commitHistory();
    codeSyncState.lastRunAt = Date.now();
    codeSyncState.lastSuccess = false;
    codeSyncState.lastMessage = `同步失败：${e instanceof Error ? e.message : String(e)}`;
    return {
      success: false,
      message: codeSyncState.lastMessage
    };
  } finally {
    codeSyncState.running = false;
    broadcastCodeSyncChanged();
  }
}
async function refreshCodeSyncPendingCount() {
  const cfg = codeSyncState.config;
  codeSyncState.pendingFiles = null;
  codeSyncState.pendingMessage = null;
  broadcastCodeSyncChanged();
  try {
    const relayUrl = await resolveCodeSyncPeerUrl();
    if (!cfg.localPath || !relayUrl) throw new Error("同步配置未就绪");
    const base = `${relayUrl}/api/code-sync`;
    const projectQuery = `projectId=${encodeURIComponent(cfg.projectId)}`;
    const manifestUrl = `${base}/manifest?${projectQuery}`;
    const manifestRes = await fetch(manifestUrl, { signal: AbortSignal.timeout(3e4) });
    const manifest = await readCodeSyncJson(manifestRes, manifestUrl);
    if (!manifestRes.ok) throw new Error(`同步清单失败 HTTP ${manifestRes.status}`);
    const remote = new Map((manifest.files ?? []).map((item) => [item.path, item]));
    let pending = 0;
    if (cfg.role === "source") {
      const localFiles = await listLocalCodeSyncFiles(path.resolve(cfg.localPath));
      for (const item of localFiles) {
        const old = remote.get(item.path);
        if (!old || old.size !== item.size || (old.hash ? old.hash !== item.hash : Math.abs(old.mtimeMs - item.mtimeMs) >= 1500)) pending += 1;
      }
    } else {
      const root = path.resolve(cfg.localPath);
      for (const item of manifest.files ?? []) {
        const rel = String(item.path || "").replace(/\\/g, "/");
        if (!rel || rel.includes("..") || path.isAbsolute(rel)) continue;
        const dest = path.resolve(root, ...rel.split("/"));
        if (!dest.startsWith(`${root}${path.sep}`)) continue;
        try {
          const stat = await fs.stat(dest);
          if (stat.size !== item.size) pending += 1;
          else if (item.hash) {
            if (await sha256CodeSyncFile(dest) !== item.hash) pending += 1;
          } else if (Math.abs(stat.mtimeMs - item.mtimeMs) >= 1500) pending += 1;
        } catch {
          pending += 1;
        }
      }
    }
    codeSyncState.pendingFiles = pending;
  } catch (error) {
    codeSyncState.pendingFiles = null;
    codeSyncState.pendingMessage = error instanceof Error ? error.message : String(error);
  }
  broadcastCodeSyncChanged();
  return codeSyncState.pendingFiles;
}
async function inspectCodeSyncFiles() {
  const cfg = codeSyncState.config;
  const relayUrl = await resolveCodeSyncPeerUrl();
  if (!cfg.localPath || !relayUrl) throw new Error("同步配置未就绪");
  const base = `${relayUrl}/api/code-sync`;
  const projectQuery = `projectId=${encodeURIComponent(cfg.projectId)}`;
  const manifestUrl = `${base}/manifest?${projectQuery}`;
  const manifestRes = await fetch(manifestUrl, { signal: AbortSignal.timeout(3e4) });
  const manifest = await readCodeSyncJson(manifestRes, manifestUrl);
  if (!manifestRes.ok) throw new Error(`客户端清单失败 HTTP ${manifestRes.status}`);
  const remoteFiles = manifest.files ?? [];
  const remote = new Map(remoteFiles.map((item) => [item.path, item]));
  const localFiles = await listLocalCodeSyncFiles(path.resolve(cfg.localPath));
  const local = new Map(localFiles.map((item) => [item.path, item]));
  const toUpload = localFiles.filter((item) => {
    const old = remote.get(item.path);
    return !old || old.size !== item.size || (old.hash ? old.hash !== item.hash : Math.abs(old.mtimeMs - item.mtimeMs) >= 1500);
  });
  const remoteOnly = remoteFiles.filter((item) => !local.has(item.path));
  return {
    success: true,
    role: cfg.role,
    localRoot: path.resolve(cfg.localPath),
    remoteRoot: "客户端同步服务配置的 root",
    localCount: localFiles.length,
    remoteCount: remoteFiles.length,
    toUploadCount: toUpload.length,
    remoteOnlyCount: remoteOnly.length,
    toUpload: toUpload.map((item) => ({ path: item.path, size: item.size, mtimeMs: item.mtimeMs })),
    remoteOnly: remoteOnly.map((item) => ({ path: item.path, size: item.size, mtimeMs: item.mtimeMs })),
    remoteFiles: remoteFiles.map((item) => ({ path: item.path, size: item.size, mtimeMs: item.mtimeMs }))
  };
}
function startCodeSyncLocalTriggerServer() {
  if (codeSyncLocalTriggerServer) return;
  if (!Number.isInteger(CODE_SYNC_LOCAL_TRIGGER_PORT) || CODE_SYNC_LOCAL_TRIGGER_PORT < 1 || CODE_SYNC_LOCAL_TRIGGER_PORT > 65535) {
    console.warn(`[code-sync] 本机触发接口端口无效：${CODE_SYNC_LOCAL_TRIGGER_PORT}`);
    return;
  }
  codeSyncLocalTriggerServer = createServer((req, res) => {
    const requestUrl = new URL(req.url || "/", "http://127.0.0.1");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "GET" && requestUrl.pathname === "/api/code-sync/pending") {
      void refreshCodeSyncPendingCount().then((pendingFiles) => {
        res.writeHead(pendingFiles === null ? 503 : 200);
        res.end(JSON.stringify({ success: pendingFiles !== null, pendingFiles }));
      });
      return;
    }
    if (req.method === "GET" && requestUrl.pathname === "/api/code-sync/inspect") {
      void inspectCodeSyncFiles().then((result) => {
        res.writeHead(200);
        res.end(JSON.stringify(result));
      }).catch((error) => {
        res.writeHead(502);
        res.end(JSON.stringify({ success: false, message: error instanceof Error ? error.message : String(error) }));
      });
      return;
    }
    if (req.method !== "POST" || requestUrl.pathname !== "/api/code-sync/trigger") {
      res.writeHead(req.method === "POST" ? 404 : 405);
      res.end(JSON.stringify({ success: false, message: "仅支持 POST /api/code-sync/trigger" }));
      return;
    }
    void runCodeSync().then((result) => {
      res.writeHead(result.success ? 200 : 409);
      res.end(JSON.stringify(result));
    }).catch((error) => {
      res.writeHead(500);
      res.end(JSON.stringify({ success: false, message: error instanceof Error ? error.message : String(error) }));
    });
  });
  codeSyncLocalTriggerServer.on("error", (error) => {
    console.error("[code-sync] 本机触发接口启动失败", error);
    codeSyncLocalTriggerServer = null;
  });
  codeSyncLocalTriggerServer.listen(CODE_SYNC_LOCAL_TRIGGER_PORT, "127.0.0.1", () => {
    console.log(`[code-sync] 本机触发接口已启动：http://127.0.0.1:${CODE_SYNC_LOCAL_TRIGGER_PORT}/api/code-sync/trigger`);
  });
}
function stopCodeSyncLocalTriggerServer() {
  const server = codeSyncLocalTriggerServer;
  codeSyncLocalTriggerServer = null;
  server == null ? void 0 : server.close();
}
function startCodeSyncWatcher() {
  stopCodeSyncWatcher();
  if (!codeSyncState.config.enabled) return;
  if (codeSyncState.config.role === "copy") {
    void connectCodeSyncEvents();
    return;
  }
  const watchedPath = codeSyncState.config.localPath;
  if (!watchedPath) return;
  try {
    codeSyncState.watcher = watch(watchedPath, { recursive: true }, () => {
      if (codeSyncState.debounce) clearTimeout(codeSyncState.debounce);
      codeSyncState.debounce = setTimeout(() => {
        codeSyncState.debounce = null;
        void runCodeSync();
      }, 800);
    });
    codeSyncState.watcher.on("error", (err) => {
      codeSyncState.lastMessage = `自动监听失败：${err.message}`;
      broadcastCodeSyncChanged();
    });
  } catch (e) {
    codeSyncState.lastMessage = `无法监听目录：${e instanceof Error ? e.message : String(e)}`;
    broadcastCodeSyncChanged();
  }
}
function scheduleCodeSyncEventReconnect(resolveFailed) {
  if (codeSyncState.reconnectTimer) clearTimeout(codeSyncState.reconnectTimer);
  const delay = resolveFailed ? codeSyncEventBackoffMs : 3e3;
  if (resolveFailed) codeSyncEventBackoffMs = Math.min(codeSyncEventBackoffMs * 2, 5 * 60 * 1e3);
  else codeSyncEventBackoffMs = 3e3;
  codeSyncState.reconnectTimer = setTimeout(() => void connectCodeSyncEvents(), delay);
}
async function connectCodeSyncEvents() {
  const cfg = codeSyncState.config;
  if (cfg.role !== "copy" || !cfg.enabled) return;
  const relayUrl = await resolveCodeSyncPeerUrl();
  if (!relayUrl) {
    scheduleCodeSyncEventReconnect(true);
    return;
  }
  codeSyncEventBackoffMs = 3e3;
  const abort = new AbortController();
  codeSyncState.eventAbort = abort;
  try {
    const res = await fetch(`${relayUrl}/api/code-sync/events?projectId=${encodeURIComponent(cfg.projectId)}`, {
      headers: { Accept: "text/event-stream" },
      signal: abort.signal
    });
    if (!res.ok || !res.body) throw new Error(`事件连接 HTTP ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      buffer += decoder.decode(part.value, { stream: true });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() || "";
      for (const event of events) if (event.includes("data:")) void runCodeSync();
    }
  } catch {
    if (!abort.signal.aborted && codeSyncState.config.enabled) {
      scheduleCodeSyncEventReconnect(false);
    }
  }
}
async function setCodeSyncConfig(patch) {
  const obj = patch && typeof patch === "object" ? patch : {};
  codeSyncState.config = normalizeCodeSyncConfig({ ...codeSyncState.config, ...obj });
  await persistCodeSyncConfig();
  await persistCodeSyncServerConfig();
  startCodeSyncWatcher();
  syncSourceMachineAutoPushListeners();
  broadcastCodeSyncChanged();
  return buildCodeSyncStatus();
}
async function updateGitPushScheduleConfig(patch) {
  const obj = patch && typeof patch === "object" ? patch : {};
  const current = gitPushScheduleState.config;
  const next = {
    enabled: typeof obj.enabled === "boolean" ? obj.enabled : obj.enabled === void 0 ? current.enabled : Boolean(obj.enabled),
    hour: obj.hour === void 0 ? current.hour : clampHour(obj.hour, current.hour),
    minute: obj.minute === void 0 ? current.minute : clampMinute(obj.minute, current.minute)
  };
  gitPushScheduleState.config = next;
  try {
    await persistGitPushScheduleState();
  } catch {
  }
  armGitPushScheduleTimer();
  const status = buildGitPushScheduleStatus();
  broadcastGitPushScheduleChanged();
  return status;
}
async function initGitPushSchedule() {
  await loadGitPushSchedulePersistedState();
  if (gitPushScheduleState.config.enabled) {
    armGitPushScheduleTimer();
  }
}
function dotnetRootHasSdk(dotnetRoot) {
  return existsSync(path.join(dotnetRoot, "sdk"));
}
async function resolveDotnetExecutable() {
  const candidates = [];
  const add = (value) => {
    const raw = String(value ?? "").trim();
    if (!raw) return;
    const exe = /\.exe$/i.test(raw) || /(^|[\\/])dotnet$/i.test(raw) ? raw : path.join(raw, process.platform === "win32" ? "dotnet.exe" : "dotnet");
    candidates.push(path.normalize(exe));
  };
  add(process.env.DOTNET_EXE_PATH);
  add(process.env.DOTNET_ROOT);
  add(process.env.DOTNET_ROOT_X64);
  const home = process.env.USERPROFILE || process.env.HOME;
  if (home) add(path.join(home, ".dotnet"));
  if (process.env.ProgramFiles) add(path.join(process.env.ProgramFiles, "dotnet"));
  add("C:\\Program Files\\dotnet");
  try {
    const { stdout } = await execFileAsync("where.exe", ["dotnet"]);
    for (const line of String(stdout).split(/\r?\n/)) add(line);
  } catch {
  }
  const unique = [...new Set(candidates)];
  for (const exe of unique) {
    if (existsSync(exe) && dotnetRootHasSdk(path.dirname(exe))) return exe;
  }
  for (const exe of unique) {
    if (existsSync(exe)) return exe;
  }
  return "";
}
function envWithDotnet(dotnetExe) {
  const root = path.dirname(dotnetExe);
  const current = process.env.PATH || process.env.Path || "";
  const first = (current.split(path.delimiter)[0] || "").trim();
  const alreadyFirst = path.normalize(first).toLowerCase() === path.normalize(root).toLowerCase();
  return {
    ...process.env,
    DOTNET_ROOT: root,
    PATH: alreadyFirst ? current : `${root}${path.delimiter}${current}`
  };
}
async function runDotnetBuild(csprojPath, successMessage) {
  const dotnetExe = await resolveDotnetExecutable();
  if (!dotnetExe) {
    return {
      success: false,
      message: "未找到 dotnet.exe。请安装 .NET SDK（https://aka.ms/dotnet-download），或设置 DOTNET_ROOT / DOTNET_EXE_PATH。"
    };
  }
  if (!dotnetRootHasSdk(path.dirname(dotnetExe))) {
    return {
      success: false,
      message: `找到的 dotnet 没有 SDK：${dotnetExe}
C:\\Program Files\\dotnet 经常只有运行时。请安装 SDK，或使用用户级安装（%USERPROFILE%\\.dotnet）。`
    };
  }
  try {
    const { stdout, stderr } = await execFileAsync(
      dotnetExe,
      ["build", csprojPath, "-c", "Debug"],
      {
        cwd: path.dirname(csprojPath),
        maxBuffer: 30 * 1024 * 1024,
        windowsHide: true,
        env: envWithDotnet(dotnetExe)
      }
    );
    return {
      success: true,
      message: successMessage,
      output: joinOutput(stdout, stderr) || void 0
    };
  } catch (e) {
    const err = e;
    return {
      success: false,
      message: err.message || "dotnet build 失败",
      output: joinOutput(err.stdout, err.stderr) || void 0,
      exitCode: typeof err.code === "number" ? err.code : void 0
    };
  }
}
async function resolveMsbuildExecutable() {
  const candidates = /* @__PURE__ */ new Set();
  const addCandidate = (value) => {
    const candidate = String(value ?? "").trim();
    if (candidate) candidates.add(candidate);
  };
  addCandidate(process.env.MSBUILD_EXE_PATH);
  addCandidate(process.env.MSBUILD_PATH);
  addCandidate(
    process.env.VSINSTALLDIR ? path.join(process.env.VSINSTALLDIR, "MSBuild", "Current", "Bin", "MSBuild.exe") : ""
  );
  addCandidate("F:\\vsstudio\\MSBuild\\Current\\Bin\\MSBuild.exe");
  const programFiles = process.env.ProgramFiles;
  const programFilesX86 = process.env["ProgramFiles(x86)"];
  for (const root of [programFiles, programFilesX86]) {
    if (!root) continue;
    for (const edition of ["2022\\Community", "2022\\Professional", "2022\\Enterprise", "2022\\BuildTools"]) {
      addCandidate(path.join(root, "Microsoft Visual Studio", edition, "MSBuild", "Current", "Bin", "MSBuild.exe"));
    }
  }
  const vsWhereCandidates = [
    process.env["ProgramFiles(x86)"] ? path.join(process.env["ProgramFiles(x86)"], "Microsoft Visual Studio", "Installer", "vswhere.exe") : "",
    process.env.ProgramFiles ? path.join(process.env.ProgramFiles, "Microsoft Visual Studio", "Installer", "vswhere.exe") : ""
  ];
  for (const vsWhere of vsWhereCandidates) {
    if (!existsSync(vsWhere)) continue;
    try {
      const { stdout } = await execFileAsync(vsWhere, [
        "-latest",
        "-products",
        "*",
        "-requires",
        "Microsoft.Component.MSBuild",
        "-find",
        "MSBuild\\**\\Bin\\MSBuild.exe"
      ]);
      for (const line of String(stdout).split(/\r?\n/)) addCandidate(line);
    } catch {
    }
  }
  try {
    const { stdout } = await execFileAsync("where.exe", ["msbuild.exe"]);
    for (const line of String(stdout).split(/\r?\n/)) addCandidate(line);
  } catch {
  }
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return "";
}
async function runMsbuild(vcxprojPath, configuration, platform, successMessage) {
  const msbuildExe = await resolveMsbuildExecutable();
  if (!msbuildExe) {
    return {
      success: false,
      message: "未找到 MSBuild.exe。请设置 MSBUILD_EXE_PATH，或安装 Visual Studio C++/MSBuild。"
    };
  }
  try {
    const args = [vcxprojPath, `-p:Configuration=${configuration}`, `-p:Platform=${platform}`];
    const { stdout, stderr } = await execFileAsync(msbuildExe, args, {
      cwd: path.dirname(vcxprojPath),
      maxBuffer: 30 * 1024 * 1024,
      windowsHide: true
    });
    const outputPath = path.join(path.dirname(vcxprojPath), "x64", configuration, "mycaxa.crx");
    const output = joinOutput(stdout, stderr);
    if (!existsSync(outputPath)) {
      return {
        success: false,
        message: `MSBuild 返回成功，但未找到 CAXA 输出：${outputPath}`,
        output: output || void 0
      };
    }
    return {
      success: true,
      message: `${successMessage}：${outputPath}`,
      output: output || void 0
    };
  } catch (e) {
    const err = e;
    return {
      success: false,
      message: err.message || "msbuild 编译失败",
      output: joinOutput(err.stdout, err.stderr) || void 0,
      exitCode: typeof err.code === "number" ? err.code : void 0
    };
  }
}
async function runLcaJupyterNotebook(repoRoot) {
  const lcaDir = path.join(repoRoot, "otherpeople_code", "langchain-academy-main");
  const python = path.join(lcaDir, "lc-academy-env", "Scripts", "python.exe");
  if (!existsSync(python)) {
    return {
      success: false,
      message: `虚拟环境 Python 不存在:${python}
请在 ${lcaDir} 下创建 lc-academy-env 并安装 notebook(pip install notebook)。`
    };
  }
  if (!existsSync(lcaDir)) {
    return {
      success: false,
      message: `LangChain Academy 目录不存在:${lcaDir}`
    };
  }
  const child = spawn(
    "cmd.exe",
    ["/c", "start", "LCA Jupyter", "cmd", "/k", python, "-m", "notebook"],
    {
      cwd: lcaDir,
      detached: true,
      stdio: "ignore",
      windowsHide: false
    }
  );
  child.unref();
  return {
    success: true,
    message: "已在新的终端窗口启动 Jupyter Notebook。",
    detached: true
  };
}
async function runShellCommandById(commandId) {
  if (process.platform !== "win32") {
    return {
      success: false,
      message: "Shell 快捷命令当前仅在 Windows 上可用。"
    };
  }
  const known = SHELL_COMMAND_ROWS.find((row) => row.id === commandId);
  if (!known) {
    return {
      success: false,
      message: `未知命令:${commandId}`
    };
  }
  const repoRoot = resolveRepoRoot();
  switch (commandId) {
    case "sw-plugin-hot-reload":
      return runPowerShellScript(
        repoRoot,
        ".vscode/scripts/reload-sw-plugin.ps1",
        [],
        "SW 插件编译并热重载已完成"
      );
    case "sw-plugin-hot-reload-skip-build":
      return runPowerShellScript(
        repoRoot,
        ".vscode/scripts/reload-sw-plugin.ps1",
        ["-SkipBuild"],
        "SW 插件热重载(SkipBuild)已完成"
      );
    case "sw-plugin-bridge-reload":
      return runPowerShellScript(
        repoRoot,
        ".vscode/scripts/sw-bridge-reload-plugin.ps1",
        [],
        "桥接触发 reload_plugin 已完成"
      );
    case "launch-solidworks":
      return runPowerShellScript(
        repoRoot,
        ".vscode/scripts/launch-solidworks.ps1",
        [],
        "SolidWorks 已启动"
      );
    case "launch-autocad":
      return runPowerShellScript(
        repoRoot,
        ".vscode/scripts/launch-autocad.ps1",
        [],
        "AutoCAD 已启动"
      );
    case "launch-caxa":
      return runPowerShellScript(
        repoRoot,
        ".vscode/scripts/launch-caxa.ps1",
        [],
        "CAXA 已启动"
      );
    case "compile-sw-plugin":
      return runDotnetBuild(
        path.join(repoRoot, "csharp_sw", "sw_plugin", "sw_plugin.csproj"),
        "SW 插件编译完成"
      );
    case "compile-cad-plugin":
      return runDotnetBuild(
        path.join(repoRoot, "csharp_cad", "cad_plugin", "cad_plugin.csproj"),
        "CAD 插件编译完成"
      );
    case "compile-caxa-plugin":
      return runMsbuild(
        path.join(repoRoot, "my_caxa", "ObjectCRX_Samples", "mycaxa", "mycaxa.vcxproj"),
        "Debug-VS2026",
        "x64",
        "CAXA 插件编译完成"
      );
    case "register-cad-plugin":
      return runPowerShellScript(
        repoRoot,
        ".vscode/scripts/register-cad-plugin.ps1",
        [],
        "CAD 插件注册完成"
      );
    case "register-sw-plugin":
      return runPowerShellScript(
        repoRoot,
        ".vscode/scripts/register-sw-plugin.ps1",
        [],
        "SW 插件已注册并加载仓库最新版"
      );
    case "register-caxa-plugin":
      return runPowerShellScript(
        repoRoot,
        ".vscode/scripts/register-caxa-plugin.ps1",
        [],
        "CAXA 插件注册完成"
      );
    case "git-commit-push":
      return runGitCommitAndPush(repoRoot);
    case "lca-jupyter-notebook":
      return runLcaJupyterNotebook(repoRoot);
    case "slot-viz-render": {
      const vizResult = await runPythonScript(
        repoRoot,
        "render_slot_viz.py",
        "my_python/.venv/Scripts/python.exe",
        [],
        "方管插槽可视化已生成 → slot_visualization.png"
      );
      if (vizResult.success) {
        const htmlPath = path.join(repoRoot, "slot_visualization.html");
        await shell.openPath(htmlPath);
      }
      return vizResult;
    }
    default:
      return {
        success: false,
        message: `命令尚未实现:${commandId}`
      };
  }
}
ipcMain.handle("shell:runCommand", async (_e, body) => {
  const commandId = typeof body === "object" && body !== null && "commandId" in body && typeof body.commandId === "string" ? body.commandId.trim() : "";
  if (!commandId) {
    return { success: false, message: "缺少 commandId" };
  }
  return runShellCommandById(commandId);
});
async function copyFilesToClipboardWin(filePaths) {
  const safePaths = filePaths.map((p) => resolveSafePath(String(p).trim())).filter((p) => p.length > 0 && existsSync(p));
  if (safePaths.length === 0) {
    throw new Error("文件不存在或路径无效");
  }
  const addLines = safePaths.map((p) => {
    const esc = p.replace(/'/g, "''");
    return `$coll.Add('${esc}')`;
  }).join("\n");
  const ps = [
    "Add-Type -AssemblyName System.Windows.Forms",
    "$coll = New-Object System.Collections.Specialized.StringCollection",
    addLines,
    "[System.Windows.Forms.Clipboard]::SetFileDropList($coll)"
  ].join("\n");
  await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-STA", "-Command", ps],
    { windowsHide: true }
  );
}
ipcMain.handle("shell:copyFilesToClipboard", async (_e, filePaths) => {
  const list = Array.isArray(filePaths) ? filePaths.map((p) => String(p ?? "").trim()).filter(Boolean) : [];
  if (list.length === 0) {
    return { ok: false, error: "未指定文件" };
  }
  try {
    if (process.platform === "win32") {
      await copyFilesToClipboardWin(list);
      return { ok: true };
    }
    return { ok: false, error: "当前平台不支持复制文件到剪贴板" };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: msg };
  }
});
async function findLatestDistributionZip(repoRoot) {
  const distDir = path.join(repoRoot, "distribution");
  if (!existsSync(distDir)) {
    return void 0;
  }
  const entries = await fs.readdir(distDir, { withFileTypes: true });
  let latest = null;
  for (const entry of entries) {
    if (!entry.isFile() || path.extname(entry.name).toLowerCase() !== ".zip") {
      continue;
    }
    const stat = await fs.stat(path.join(distDir, entry.name));
    if (!latest || stat.mtimeMs > latest.mtimeMs) {
      latest = { name: entry.name, mtimeMs: stat.mtimeMs };
    }
  }
  return latest ? path.join(distDir, latest.name) : void 0;
}
function resolveBuildDistributionRoot() {
  const candidates = [resolveRepoRoot(), path.resolve(resolveRepoRoot(), ".."), process.cwd()];
  const seen = /* @__PURE__ */ new Set();
  for (const root of candidates) {
    const normalized = path.resolve(root);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    if (existsSync(path.join(normalized, "build_distribution.ps1"))) {
      return normalized;
    }
  }
  return void 0;
}
async function buildDistributionAndCopy() {
  if (process.platform !== "win32") {
    return { success: false, message: "仅 Windows 支持分发包构建" };
  }
  const repoRoot = resolveBuildDistributionRoot();
  if (!repoRoot) {
    return { success: false, message: "未找到 build_distribution.ps1" };
  }
  const scriptPath = path.join(repoRoot, "build_distribution.ps1");
  try {
    await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath, "-NoWait"],
      {
        cwd: repoRoot,
        maxBuffer: 80 * 1024 * 1024,
        windowsHide: true
      }
    );
  } catch (e) {
    const err = e;
    return {
      success: false,
      message: err.message || "构建分发包失败",
      ...joinOutput(err.stdout, err.stderr) ? { zipPath: joinOutput(err.stdout, err.stderr) } : {}
    };
  }
  const zipPath = await findLatestDistributionZip(repoRoot);
  if (!zipPath) {
    return { success: false, message: "未找到生成的 ZIP 文件" };
  }
  try {
    await copyFilesToClipboardWin([zipPath]);
    return { success: true, message: "分发包已构建并复制到剪贴板", zipPath };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { success: false, message: `构建完成但复制到剪贴板失败：${msg}`, zipPath };
  }
}
ipcMain.handle("distribution:build-and-copy", async () => buildDistributionAndCopy());
ipcMain.handle("app-cache:read", async (_e, key) => {
  const filePath = appCacheFilePath(String(key));
  try {
    return await fs.readFile(filePath, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") {
      return null;
    }
    throw e;
  }
});
ipcMain.handle("app-cache:write", async (_e, key, content) => {
  const filePath = appCacheFilePath(String(key));
  await withFileLock(filePath, () => writeFileAtomic(filePath, String(content)));
});
ipcMain.handle("app-cache:remove", async (_e, key) => {
  const filePath = appCacheFilePath(String(key));
  try {
    await fs.unlink(filePath);
  } catch (e) {
    if (e.code !== "ENOENT") {
      throw e;
    }
  }
});
async function openCadGeometryPatternsDb() {
  const SQL = await loadSqlJs();
  let db;
  try {
    db = new SQL.Database(await fs.readFile(CAD_GEOMETRY_PATTERNS_DEFAULT_DB));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    db = new SQL.Database();
  }
  db.run(`CREATE TABLE IF NOT EXISTS cad_geometry_patterns (
    signature TEXT PRIMARY KEY NOT NULL,
    payload TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`);
  return db;
}
function localDateKey(now = /* @__PURE__ */ new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
async function openDailyYesterdayReviewIfNeeded() {
  const enabledPath = appCacheFilePath(YESTERDAY_REVIEW_DAILY_POPUP_ENABLED_KEY);
  let enabled = "";
  try {
    enabled = (await fs.readFile(enabledPath, "utf8")).trim();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (enabled !== "1") return;
  const today = localDateKey();
  const cachePath = appCacheFilePath(YESTERDAY_REVIEW_DAILY_POPUP_KEY);
  let last = "";
  try {
    last = (await fs.readFile(cachePath, "utf8")).trim();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (last === today) return;
  await ensureParentDir(cachePath);
  await fs.writeFile(cachePath, today, "utf8");
  openDetachedPopup("yesterdayReview", { autoReview: "1" });
}
async function persistCadGeometryPatternsDb(db) {
  await ensureParentDir(CAD_GEOMETRY_PATTERNS_DEFAULT_DB);
  const exported = db.export();
  await fs.writeFile(CAD_GEOMETRY_PATTERNS_DEFAULT_DB, Buffer.from(exported));
}
ipcMain.handle("cad-patterns:list", async () => {
  var _a2;
  const db = await openCadGeometryPatternsDb();
  try {
    const result = db.exec("SELECT payload FROM cad_geometry_patterns ORDER BY updated_at DESC");
    return {
      success: true,
      patterns: (((_a2 = result[0]) == null ? void 0 : _a2.values) ?? []).map((row) => String(row[0] ?? ""))
    };
  } finally {
    db.close();
  }
});
ipcMain.handle("cad-patterns:save", async (_e, payload) => {
  try {
    const parsed = JSON.parse(String(payload));
    const signature = typeof (parsed == null ? void 0 : parsed.signature) === "string" ? parsed.signature.trim() : "";
    const updatedAt = Number(parsed == null ? void 0 : parsed.updatedAt);
    if (!signature || !Number.isFinite(updatedAt)) return { success: false, message: "图案数据无效" };
    const db = await openCadGeometryPatternsDb();
    try {
      db.run("INSERT INTO cad_geometry_patterns(signature, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(signature) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at", [signature, String(payload), updatedAt]);
      await persistCadGeometryPatternsDb(db);
      return { success: true };
    } finally {
      db.close();
    }
  } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : String(e) };
  }
});
ipcMain.handle("cad-patterns:remove", async (_e, signature) => {
  const db = await openCadGeometryPatternsDb();
  try {
    db.run("DELETE FROM cad_geometry_patterns WHERE signature = ?", [String(signature)]);
    await persistCadGeometryPatternsDb(db);
    return { success: true };
  } finally {
    db.close();
  }
});
ipcMain.handle(
  "part-drawing-dimensions:query",
  async (_e, payload) => {
    const dbPath = resolveSafePath(String((payload == null ? void 0 : payload.dbPath) ?? PART_DRAWING_DIMENSION_DEFAULT_DB));
    const search = String((payload == null ? void 0 : payload.search) ?? "").trim();
    const limit = Math.min(Math.max(Number((payload == null ? void 0 : payload.limit) ?? 500) || 500, 1), 5e3);
    if (!existsSync(dbPath)) {
      return {
        success: true,
        message: "数据库文件尚不存在(请先生成工程图)",
        dbPath,
        rows: []
      };
    }
    try {
      const db = await openPartDrawingDimensionDb(dbPath);
      try {
        const hasAssemblyPath = partDrawingDbColumnExists(db, "assembly_path");
        const hasThicknessCols = partDrawingDbColumnExists(db, "thickness_mm");
        const hasMaterialDisplayCol = partDrawingDbColumnExists(db, "material_display");
        const hasIsCutCol = partDrawingDbColumnExists(db, "is_cut");
        const hasPartPathCol = partDrawingDbColumnExists(db, "part_path");
        const hasPaintCols = partDrawingDbColumnExists(db, "paint_color");
        const selectCols = buildPartDrawingRecentSelectCols(
          hasAssemblyPath,
          hasThicknessCols,
          hasMaterialDisplayCol,
          hasIsCutCol,
          hasPartPathCol,
          hasPaintCols
        );
        const mapRow = (values) => {
          const byName = {};
          const names = selectCols.split(",").map((s) => s.trim());
          names.forEach((name, idx) => {
            byName[name] = values[idx];
          });
          const quantity = byName.quantity == null || byName.quantity === "" ? 1 : Math.max(1, Math.floor(Number(byName.quantity) || 1));
          const surfaceArea = byName.surface_area == null || byName.surface_area === "" ? null : Number(byName.surface_area);
          const thicknessMm = byName.thickness_mm == null || byName.thickness_mm === "" ? null : Number(byName.thickness_mm);
          const isStainless = Number(byName.is_stainless ?? 0) !== 0;
          const isCut = Number(byName.is_cut ?? 0) !== 0;
          const hasThumbnail = Number(byName.has_thumbnail ?? 0) !== 0;
          const isPainted = hasPaintCols && Number(byName.is_painted ?? 0) !== 0;
          const paintColor = hasPaintCols && byName.paint_color != null ? String(byName.paint_color) : "";
          const materialDisplay = byName.material_display == null ? "" : String(byName.material_display);
          return {
            id: Number(byName.id),
            partName: String(byName.part_name ?? ""),
            filePath: String(byName.file_path ?? ""),
            partPath: byName.part_path == null ? "" : String(byName.part_path),
            drwPath: byName.drw_path == null ? "" : String(byName.drw_path),
            category: String(byName.category ?? ""),
            specDimension: String(byName.spec_dimension ?? ""),
            unfoldedDimension: String(byName.unfolded_dimension ?? ""),
            surfaceArea,
            thicknessMm: thicknessMm != null && Number.isFinite(thicknessMm) && thicknessMm > 0 ? thicknessMm : null,
            isStainless,
            materialDisplay,
            massKg: formatSheetMetalMassKgDisplay({
              quantity,
              thicknessMm: thicknessMm != null && Number.isFinite(thicknessMm) ? thicknessMm : null,
              surfaceArea: surfaceArea != null && Number.isFinite(surfaceArea) ? surfaceArea : null,
              isStainless
            }),
            source: String(byName.source ?? ""),
            createdAt: String(byName.created_at ?? ""),
            quantity,
            isCut,
            hasThumbnail,
            isPainted,
            paintColor,
            assemblyPath: byName.assembly_path == null ? "" : String(byName.assembly_path)
          };
        };
        let rows = [];
        if (!search) {
          const sql = `SELECT ${selectCols}
            FROM part_drawing_dimensions
            ORDER BY created_at DESC, id DESC
            LIMIT ${limit}`;
          const result = db.exec(sql);
          if (result.length > 0 && result[0].values.length > 0) {
            rows = result[0].values.map((v) => mapRow(v));
          }
        } else {
          const pat = `%${search.replace(/'/g, "''")}%`;
          const sql = `SELECT ${selectCols}
            FROM part_drawing_dimensions
            ${buildPartDrawingRecentSearchWhere(hasAssemblyPath, pat, hasPartPathCol, hasPaintCols)}
            ORDER BY created_at DESC, id DESC
            LIMIT ${limit}`;
          const result = db.exec(sql);
          if (result.length > 0 && result[0].values.length > 0) {
            rows = result[0].values.map((v) => mapRow(v));
          }
        }
        const paintedNames = await loadPaintedDocumentNameSet();
        enrichPartDrawingRowsWithPaintVectorStore(rows, paintedNames);
        return {
          success: true,
          message: rows.length > 0 ? `共 ${rows.length} 条` : "尚无出图尺寸记录",
          dbPath,
          rows
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        dbPath,
        rows: []
      };
    }
  }
);
async function loadPartDrawingDimensionExportRows(dbPath, search, limit) {
  const db = await openPartDrawingDimensionDb(dbPath);
  try {
    const hasAssemblyPath = partDrawingDbColumnExists(db, "assembly_path");
    const hasThicknessCols = partDrawingDbColumnExists(db, "thickness_mm");
    const hasMaterialDisplayCol = partDrawingDbColumnExists(db, "material_display");
    const hasPartPathCol = partDrawingDbColumnExists(db, "part_path");
    const hasPaintCols = partDrawingDbColumnExists(db, "paint_color");
    const selectCols = [
      "part_name",
      "quantity",
      "unfolded_dimension",
      "surface_area",
      ...hasThicknessCols ? ["thickness_mm", "is_stainless"] : [],
      ...hasMaterialDisplayCol ? ["material_display"] : [],
      ...hasPaintCols ? ["paint_color", "is_painted"] : [],
      ...hasPartPathCol ? ["part_path"] : [],
      "category",
      "created_at",
      "source",
      ...hasAssemblyPath ? ["assembly_path"] : [],
      "thumbnail_png"
    ].join(", ");
    let sql;
    if (!search) {
      sql = `SELECT ${selectCols}
        FROM part_drawing_dimensions
        ORDER BY created_at DESC, id DESC
        LIMIT ${limit}`;
    } else {
      const pat = `%${search.replace(/'/g, "''")}%`;
      sql = `SELECT ${selectCols}
        FROM part_drawing_dimensions
        ${buildPartDrawingRecentSearchWhere(hasAssemblyPath, pat, hasPartPathCol, hasPaintCols)}
        ORDER BY created_at DESC, id DESC
        LIMIT ${limit}`;
    }
    const result = db.exec(sql);
    if (!result.length || !result[0].values.length) {
      return [];
    }
    const colNames = selectCols.split(",").map((s) => s.trim());
    const rows = result[0].values.map((values) => {
      const byName = {};
      colNames.forEach((name, idx) => {
        byName[name] = values[idx];
      });
      const thumbRaw = byName.thumbnail_png;
      let thumbnail = null;
      if (thumbRaw instanceof Uint8Array && thumbRaw.length > 0) {
        thumbnail = Buffer.from(thumbRaw);
      } else if (Buffer.isBuffer(thumbRaw) && thumbRaw.length > 0) {
        thumbnail = thumbRaw;
      }
      const quantity = Math.max(1, Math.floor(Number(byName.quantity) || 1));
      const surfaceAreaNum = byName.surface_area == null || byName.surface_area === "" ? null : Number(byName.surface_area);
      const thicknessMm = byName.thickness_mm == null || byName.thickness_mm === "" ? null : Number(byName.thickness_mm);
      const isStainless = Number(byName.is_stainless ?? 0) !== 0;
      const isPainted = hasPaintCols && Number(byName.is_painted ?? 0) !== 0;
      const paintColor = hasPaintCols && byName.paint_color != null ? String(byName.paint_color) : "";
      const row = {
        partName: String(byName.part_name ?? ""),
        partPath: hasPartPathCol && byName.part_path != null ? String(byName.part_path) : "",
        quantity,
        massKg: formatSheetMetalMassKgDisplay({
          quantity,
          thicknessMm: thicknessMm != null && Number.isFinite(thicknessMm) && thicknessMm > 0 ? thicknessMm : null,
          surfaceArea: surfaceAreaNum != null && Number.isFinite(surfaceAreaNum) && surfaceAreaNum > 0 ? surfaceAreaNum : null,
          isStainless
        }),
        materialDisplay: hasMaterialDisplayCol && byName.material_display != null ? String(byName.material_display) : "",
        paintDisplay: "",
        isPainted,
        paintColor,
        unfoldedDimension: String(byName.unfolded_dimension ?? ""),
        surfaceArea: byName.surface_area == null || byName.surface_area === "" ? "" : String(byName.surface_area),
        category: String(byName.category ?? ""),
        createdAt: String(byName.created_at ?? ""),
        source: String(byName.source ?? ""),
        assemblyPath: String(byName.assembly_path ?? ""),
        thumbnail
      };
      row.paintDisplay = formatPartDrawingPaintDisplay(row);
      return row;
    });
    const paintedNames = await loadPaintedDocumentNameSet();
    enrichPartDrawingRowsWithPaintVectorStore(rows, paintedNames);
    for (const row of rows) {
      row.paintDisplay = formatPartDrawingPaintDisplay(row);
    }
    return rows.map(({ partName, quantity, massKg, materialDisplay, paintDisplay, unfoldedDimension, surfaceArea, category, createdAt, source, assemblyPath, thumbnail }) => ({
      partName,
      quantity,
      massKg,
      materialDisplay,
      paintDisplay,
      unfoldedDimension,
      surfaceArea,
      category,
      createdAt,
      source,
      assemblyPath,
      thumbnail
    }));
  } finally {
    db.close();
  }
}
ipcMain.handle(
  "part-drawing-dimensions:export-excel",
  async (_e, payload) => {
    let excelPath = resolveSafePath(String((payload == null ? void 0 : payload.excelPath) ?? "").trim());
    if (!excelPath) {
      return { success: false, message: "excelPath 不能为空" };
    }
    if (!excelPath.toLowerCase().endsWith(".xlsx")) {
      excelPath = `${excelPath}.xlsx`;
    }
    const dbPath = resolveSafePath(String((payload == null ? void 0 : payload.dbPath) ?? PART_DRAWING_DIMENSION_DEFAULT_DB));
    const search = String((payload == null ? void 0 : payload.search) ?? "").trim();
    const limit = Math.min(Math.max(Number((payload == null ? void 0 : payload.limit) ?? 5e3) || 5e3, 1), 5e3);
    if (!existsSync(dbPath)) {
      return { success: false, message: "数据库文件尚不存在(请先生成工程图)" };
    }
    try {
      const rows = await loadPartDrawingDimensionExportRows(dbPath, search, limit);
      if (rows.length === 0) {
        return { success: false, message: "没有可导出的出图尺寸记录" };
      }
      await ensureParentDir(excelPath);
      const wb = new ExcelJSWorkbook();
      const ws = wb.addWorksheet("出图尺寸BOM");
      ws.columns = [
        { header: "缩略图", key: "thumb", width: 14 },
        { header: "零件号", key: "partName", width: 36 },
        { header: "数量", key: "quantity", width: 8 },
        { header: "质量(kg)", key: "massKg", width: 10 },
        { header: "材质", key: "materialDisplay", width: 12 },
        { header: "喷漆颜色", key: "paintDisplay", width: 12 },
        { header: "展开尺寸", key: "unfoldedDimension", width: 16 },
        { header: "表面积", key: "surfaceArea", width: 10 },
        { header: "类别", key: "category", width: 12 },
        { header: "出图时间", key: "createdAt", width: 20 },
        { header: "来源", key: "source", width: 12 },
        { header: "装配体", key: "assemblyPath", width: 48 }
      ];
      const headerRow = ws.getRow(1);
      headerRow.alignment = { vertical: "middle", horizontal: "center" };
      headerRow.font = { bold: true };
      let embedded = 0;
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const excelRowNumber = i + 2;
        ws.addRow({
          thumb: "",
          partName: row.partName,
          quantity: row.quantity,
          massKg: row.massKg,
          materialDisplay: row.materialDisplay,
          paintDisplay: row.paintDisplay,
          unfoldedDimension: row.unfoldedDimension,
          surfaceArea: row.surfaceArea,
          category: row.category,
          createdAt: row.createdAt,
          source: row.source,
          assemblyPath: row.assemblyPath
        });
        const dataRow = ws.getRow(excelRowNumber);
        dataRow.height = 56;
        dataRow.alignment = { vertical: "middle", horizontal: "center" };
        if (row.thumbnail && row.thumbnail.length > 0) {
          try {
            const imageId = wb.addImage({
              buffer: row.thumbnail,
              extension: "png"
            });
            ws.addImage(imageId, {
              tl: { col: 0, row: excelRowNumber - 1 },
              br: { col: 1, row: excelRowNumber },
              editAs: "twoCell"
              // 图片随单元格移动且缩放（move and size with cells）
            });
            embedded++;
          } catch {
          }
        }
      }
      await wb.xlsx.writeFile(excelPath);
      return {
        success: true,
        message: `已导出 BOM Excel(${rows.length} 行,${embedded} 张缩略图)`,
        excelPath
      };
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e)
      };
    }
  }
);
ipcMain.handle(
  "part-drawing-status:export-roller-bom",
  async (_e, payload) => {
    const excelPath = resolveSafePath(String((payload == null ? void 0 : payload.excelPath) ?? "").trim());
    if (!excelPath) {
      return { success: false, message: "未选择保存路径" };
    }
    const rawRows = Array.isArray(payload == null ? void 0 : payload.rows) ? payload.rows : [];
    if (rawRows.length === 0) {
      return { success: false, message: "没有可导出的滚筒零件" };
    }
    const outPath = excelPath.toLowerCase().endsWith(".xlsx") ? excelPath : `${excelPath}.xlsx`;
    try {
      await ensureParentDir(outPath);
      const decodeBase64Image = (raw) => {
        const s = String(raw ?? "").trim();
        if (!s) return null;
        try {
          const buf = Buffer.from(s, "base64");
          return buf.length > 0 ? buf : null;
        } catch {
          return null;
        }
      };
      const rows = rawRows.map((r) => {
        const row = r;
        const section = String(row.sectionName ?? "").trim();
        return {
          partName: String(row.partName ?? ""),
          partType: String(row.partType ?? ""),
          dimension: String(row.dimension ?? ""),
          quantity: String(row.quantity ?? ""),
          sectionName: section === "全部" ? "" : section,
          thumbnail: decodeBase64Image(row.thumbnailBase64)
        };
      });
      const wb = new ExcelJSWorkbook();
      const sheet = wb.addWorksheet("滚筒BOM");
      let embeddedThumbnails = 0;
      const boldCentered = {
        font: { bold: true },
        alignment: { vertical: "middle", horizontal: "center" }
      };
      const columns = [
        { header: "序号", width: 8 },
        { header: "缩略图", width: 14 },
        { header: "零件名称", width: 36 },
        { header: "零件类型", width: 12 },
        { header: "展开尺寸", width: 16 },
        { header: "数量", width: 10 }
      ];
      sheet.columns = columns.map((c) => ({ header: c.header, key: c.header, width: c.width }));
      const groupOrder = [];
      const rowsByGroup = /* @__PURE__ */ new Map();
      for (const r of rows) {
        let bucket = rowsByGroup.get(r.sectionName);
        if (!bucket) {
          bucket = [];
          rowsByGroup.set(r.sectionName, bucket);
          groupOrder.push(r.sectionName);
        }
        bucket.push(r);
      }
      const hasWholeMachineGroups = groupOrder.some((g) => g !== "");
      const assemblyTitle = String((payload == null ? void 0 : payload.assemblyName) ?? "").trim();
      let rowIdx = 0;
      if (assemblyTitle) {
        rowIdx++;
        sheet.mergeCells(rowIdx, 1, rowIdx, columns.length);
        const titleCell = sheet.getCell(rowIdx, 1);
        titleCell.value = assemblyTitle;
        titleCell.font = boldCentered.font;
        titleCell.alignment = boldCentered.alignment;
        sheet.getRow(rowIdx).height = 24;
      }
      rowIdx++;
      for (let c = 0; c < columns.length; c++) {
        const hc = sheet.getCell(rowIdx, c + 1);
        hc.value = columns[c].header;
        hc.font = boldCentered.font;
        hc.alignment = boldCentered.alignment;
      }
      let serialNo = 0;
      for (const group of groupOrder) {
        const bucket = rowsByGroup.get(group);
        if (bucket.length === 0) continue;
        if (hasWholeMachineGroups) {
          rowIdx++;
          rowIdx++;
          sheet.mergeCells(rowIdx, 1, rowIdx, columns.length);
          const groupCell = sheet.getCell(rowIdx, 1);
          groupCell.value = group || "其它";
          groupCell.font = boldCentered.font;
          groupCell.alignment = boldCentered.alignment;
        }
        for (const r of bucket) {
          rowIdx++;
          serialNo++;
          sheet.getRow(rowIdx).height = 56;
          const values = [
            serialNo,
            "",
            r.partName,
            r.partType,
            r.dimension,
            r.quantity
          ];
          for (let c = 0; c < values.length; c++) {
            const cell = sheet.getCell(rowIdx, c + 1);
            cell.value = values[c];
            cell.alignment = { vertical: "middle", horizontal: "center" };
          }
          if (r.thumbnail) {
            try {
              const imageId = wb.addImage({
                buffer: r.thumbnail,
                extension: "png"
              });
              sheet.addImage(imageId, {
                tl: { col: 1, row: rowIdx - 1 },
                br: { col: 2, row: rowIdx },
                editAs: "twoCell"
                // 图片随单元格移动且缩放（move and size with cells）
              });
              embeddedThumbnails++;
            } catch {
            }
          }
        }
      }
      await wb.xlsx.writeFile(outPath);
      const extras = [];
      try {
        await execFileAsync(
          "powershell.exe",
          [
            "-NoProfile",
            "-STA",
            "-Command",
            "Add-Type -AssemblyName System.Windows.Forms; $list = New-Object 'System.Collections.Specialized.StringCollection'; $null = $list.Add($env:ROLLER_BOM_CLIP); [System.Windows.Forms.Clipboard]::SetFileDropList($list)"
          ],
          {
            timeout: 8e3,
            windowsHide: true,
            env: { ...process.env, ROLLER_BOM_CLIP: outPath }
          }
        );
        extras.push("文件已复制到剪贴板");
      } catch {
      }
      try {
        const openErr = await shell.openPath(outPath);
        if (!openErr) extras.push("已打开");
      } catch {
      }
      const suffix = extras.length > 0 ? `，${extras.join("，")}` : "";
      const machineCount = groupOrder.filter((g) => g !== "").length;
      return {
        success: true,
        message: hasWholeMachineGroups ? `已导出滚筒BOM(${rows.length} 行，${machineCount} 个整机分组，${embeddedThumbnails} 张缩略图)${suffix}` : `已导出滚筒BOM(${rows.length} 行，${embeddedThumbnails} 张缩略图)${suffix}`,
        excelPath: outPath
      };
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e)
      };
    }
  }
);
async function loadAssemblyRefreshRecordExportRows(dbPath, search, limit) {
  var _a2, _b;
  const SQL = await loadSqlJs();
  const buffer = await fs.readFile(dbPath);
  const db = new SQL.Database(buffer);
  try {
    const selectCols = "assembly_name, assembly_path, first_refreshed_at, last_refreshed_at, thumbnail_png";
    let sql;
    const orderBy = "ORDER BY COALESCE(NULLIF(TRIM(last_refreshed_at), ''), first_refreshed_at) DESC, id DESC";
    if (!search) {
      sql = `SELECT ${selectCols}
        FROM assembly_refresh_records
        ${orderBy}
        LIMIT ${limit}`;
    } else {
      const pat = `%${search.replace(/'/g, "''")}%`;
      sql = `SELECT ${selectCols}
        FROM assembly_refresh_records
        WHERE assembly_name LIKE '${pat}' COLLATE NOCASE
           OR assembly_path LIKE '${pat}' COLLATE NOCASE
        ${orderBy}
        LIMIT ${limit}`;
    }
    let result;
    try {
      result = db.exec(sql);
    } catch {
      const legacyCols = "assembly_name, assembly_path, first_refreshed_at, thumbnail_png";
      if (!search) {
        sql = `SELECT ${legacyCols}
          FROM assembly_refresh_records
          ORDER BY first_refreshed_at DESC, id DESC
          LIMIT ${limit}`;
      } else {
        const pat = `%${search.replace(/'/g, "''")}%`;
        sql = `SELECT ${legacyCols}
          FROM assembly_refresh_records
          WHERE assembly_name LIKE '${pat}' COLLATE NOCASE
             OR assembly_path LIKE '${pat}' COLLATE NOCASE
          ORDER BY first_refreshed_at DESC, id DESC
          LIMIT ${limit}`;
      }
      result = db.exec(sql);
    }
    if (!result.length || !((_b = (_a2 = result[0]) == null ? void 0 : _a2.values) == null ? void 0 : _b.length)) {
      return [];
    }
    const { columns, values } = result[0];
    const idx = (name) => columns.indexOf(name);
    return values.map((row) => {
      const thumbVal = row[idx("thumbnail_png")];
      let thumbnail = null;
      if (thumbVal instanceof Uint8Array) {
        thumbnail = Buffer.from(thumbVal);
      } else if (Array.isArray(thumbVal)) {
        thumbnail = Buffer.from(thumbVal);
      }
      const firstRefreshedAt = String(row[idx("first_refreshed_at")] ?? "");
      const lastIdx = idx("last_refreshed_at");
      const lastRefreshedAt = lastIdx >= 0 ? String(row[lastIdx] ?? "").trim() || firstRefreshedAt : firstRefreshedAt;
      return {
        assemblyName: String(row[idx("assembly_name")] ?? ""),
        assemblyPath: String(row[idx("assembly_path")] ?? ""),
        firstRefreshedAt,
        lastRefreshedAt,
        thumbnail
      };
    });
  } finally {
    db.close();
  }
}
ipcMain.handle(
  "assembly-refresh-records:query",
  async (_e, payload) => {
    const dbPath = resolveSafePath(
      String((payload == null ? void 0 : payload.dbPath) ?? ASSEMBLY_REFRESH_RECORD_DEFAULT_DB).trim()
    );
    const search = String((payload == null ? void 0 : payload.search) ?? "").trim();
    const limit = Math.min(Math.max(Number((payload == null ? void 0 : payload.limit) ?? 500) || 500, 1), 5e3);
    try {
      if (!existsSync(dbPath)) {
        return {
          success: true,
          message: "尚无装配体刷新记录(请先对装配体执行「刷新模型」)",
          dbPath,
          rows: []
        };
      }
      const rawRows = await loadAssemblyRefreshRecordExportRows(dbPath, search, limit);
      const rows = rawRows.map((row) => ({
        assemblyName: row.assemblyName,
        assemblyPath: row.assemblyPath,
        firstRefreshedAt: row.firstRefreshedAt,
        lastRefreshedAt: row.lastRefreshedAt,
        ...row.thumbnail && row.thumbnail.length > 0 ? { thumbnailBase64: row.thumbnail.toString("base64") } : {}
      }));
      return {
        success: true,
        message: rows.length > 0 ? `共 ${rows.length} 条` : "暂无记录",
        dbPath,
        rows
      };
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        dbPath,
        rows: []
      };
    }
  }
);
ipcMain.handle(
  "assembly-refresh-records:export-excel",
  async (_e, payload) => {
    let excelPath = resolveSafePath(String((payload == null ? void 0 : payload.excelPath) ?? "").trim());
    if (!excelPath) {
      return { success: false, message: "excelPath 不能为空" };
    }
    if (!excelPath.toLowerCase().endsWith(".xlsx")) {
      excelPath = `${excelPath}.xlsx`;
    }
    const dbPath = resolveSafePath(
      String((payload == null ? void 0 : payload.dbPath) ?? ASSEMBLY_REFRESH_RECORD_DEFAULT_DB)
    );
    const search = String((payload == null ? void 0 : payload.search) ?? "").trim();
    const limit = Math.min(Math.max(Number((payload == null ? void 0 : payload.limit) ?? 5e3) || 5e3, 1), 5e3);
    if (!existsSync(dbPath)) {
      return { success: false, message: "尚无装配体刷新记录(请先对装配体执行「刷新模型」)" };
    }
    try {
      const rows = await loadAssemblyRefreshRecordExportRows(dbPath, search, limit);
      if (rows.length === 0) {
        return { success: false, message: "没有可导出的装配体刷新记录" };
      }
      await ensureParentDir(excelPath);
      const wb = new ExcelJSWorkbook();
      const ws = wb.addWorksheet("装配体刷新记录");
      ws.columns = [
        { header: "缩略图", key: "thumb", width: 14 },
        { header: "装配体名称", key: "assemblyName", width: 28 },
        { header: "装配体路径", key: "assemblyPath", width: 56 },
        { header: "最近更新时间", key: "lastRefreshedAt", width: 20 },
        { header: "首次刷新时间", key: "firstRefreshedAt", width: 20 }
      ];
      const headerRow = ws.getRow(1);
      headerRow.alignment = { vertical: "middle", horizontal: "center" };
      headerRow.font = { bold: true };
      let embedded = 0;
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const excelRowNumber = i + 2;
        ws.addRow({
          thumb: "",
          assemblyName: row.assemblyName,
          assemblyPath: row.assemblyPath,
          lastRefreshedAt: row.lastRefreshedAt || row.firstRefreshedAt,
          firstRefreshedAt: row.firstRefreshedAt
        });
        const dataRow = ws.getRow(excelRowNumber);
        dataRow.height = 56;
        dataRow.alignment = { vertical: "middle", horizontal: "center" };
        if (row.thumbnail && row.thumbnail.length > 0) {
          try {
            const imageId = wb.addImage({
              buffer: row.thumbnail,
              extension: "png"
            });
            ws.addImage(imageId, {
              tl: { col: 0, row: excelRowNumber - 1 },
              br: { col: 1, row: excelRowNumber },
              editAs: "twoCell"
              // 图片随单元格移动且缩放（move and size with cells）
            });
            embedded++;
          } catch {
          }
        }
      }
      await wb.xlsx.writeFile(excelPath);
      return {
        success: true,
        message: `已导出装配体刷新记录 Excel(${rows.length} 行,${embedded} 张缩略图)`,
        excelPath
      };
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e)
      };
    }
  }
);
function excelCellToDisplayText(value) {
  if (value == null) {
    return "";
  }
  if (value instanceof Date) {
    return value.toLocaleString("zh-CN", { hour12: false });
  }
  if (typeof value === "object") {
    const obj = value;
    if (Array.isArray(obj.richText)) {
      return obj.richText.map((part) => {
        if (part && typeof part === "object" && "text" in part) {
          return String(part.text ?? "");
        }
        return "";
      }).join("");
    }
    if (typeof obj.text === "string") {
      return obj.text;
    }
    if ("result" in obj && obj.result != null) {
      return excelCellToDisplayText(obj.result);
    }
    if (typeof obj.formula === "string") {
      return obj.formula;
    }
  }
  return String(value);
}
ipcMain.handle(
  "excel:read-preview",
  async (_e, payload) => {
    const filePath = resolveSafePath(String((payload == null ? void 0 : payload.filePath) ?? "").trim());
    if (!filePath) {
      return { success: false, message: "filePath 不能为空" };
    }
    if (!existsSync(filePath)) {
      return { success: false, message: "Excel 文件不存在" };
    }
    const lower = filePath.toLowerCase();
    if (!lower.endsWith(".xlsx") && !lower.endsWith(".xlsm")) {
      return { success: false, message: "仅支持 .xlsx / .xlsm 文件" };
    }
    const maxRows = Math.min(Math.max(Number((payload == null ? void 0 : payload.maxRows) ?? 200) || 200, 1), 2e3);
    try {
      const wb = new ExcelJSWorkbook();
      await wb.xlsx.readFile(filePath);
      const ws = wb.worksheets[0];
      if (!ws) {
        return { success: false, message: "Excel 中没有工作表" };
      }
      const matrix = [];
      ws.eachRow({ includeEmpty: true }, (row) => {
        const cells = [];
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          while (cells.length < colNumber - 1) {
            cells.push("");
          }
          cells[colNumber - 1] = excelCellToDisplayText(cell.value);
        });
        matrix.push(cells);
      });
      while (matrix.length > 0 && matrix[matrix.length - 1].every((cell) => !cell.trim())) {
        matrix.pop();
      }
      if (matrix.length === 0) {
        return {
          success: true,
          message: "工作表为空",
          sheetName: ws.name,
          headers: [],
          rows: [],
          totalRows: 0,
          truncated: false
        };
      }
      const colCount = matrix.reduce((max, row) => Math.max(max, row.length), 0);
      const normalized = matrix.map((row) => {
        const next = [...row];
        while (next.length < colCount) {
          next.push("");
        }
        return next;
      });
      const headers = normalized[0] ?? [];
      const dataRows = normalized.slice(1);
      const totalRows = dataRows.length;
      const truncated = totalRows > maxRows;
      const rows = truncated ? dataRows.slice(0, maxRows) : dataRows;
      return {
        success: true,
        message: truncated ? `已读取 ${maxRows} / ${totalRows} 行(仅预览前 ${maxRows} 行)` : `已读取 ${totalRows} 行`,
        sheetName: ws.name,
        headers,
        rows,
        totalRows,
        truncated
      };
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e)
      };
    }
  }
);
async function persistSqliteDatabase(db, dbPath) {
  const data = db.export();
  await withFileLock(dbPath, () => writeFileAtomic(dbPath, Buffer.from(data)));
}
ipcMain.handle(
  "part-drawing-dimensions:update-quantity",
  async (_e, payload) => {
    const dbPath = resolveSafePath(String((payload == null ? void 0 : payload.dbPath) ?? PART_DRAWING_DIMENSION_DEFAULT_DB));
    const id = Math.floor(Number(payload == null ? void 0 : payload.id) || 0);
    const quantity = Math.max(1, Math.floor(Number(payload == null ? void 0 : payload.quantity) || 1));
    if (id <= 0) {
      return { success: false, message: "记录 id 无效" };
    }
    if (!existsSync(dbPath)) {
      return { success: false, message: "数据库文件尚不存在" };
    }
    try {
      const SQL = await loadSqlJs();
      const buffer = await fs.readFile(dbPath);
      const db = new SQL.Database(buffer);
      try {
        db.run(
          "UPDATE part_drawing_dimensions SET quantity = ? WHERE id = ?",
          [quantity, id]
        );
        const changed = db.getRowsModified();
        if (changed <= 0) {
          return { success: false, message: `未找到 id=${id} 的出图尺寸记录` };
        }
        await persistSqliteDatabase(db, dbPath);
        return { success: true, message: `已更新 #${id} 数量为 ${quantity}` };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e)
      };
    }
  }
);
ipcMain.handle(
  "part-drawing-dimensions:update-is-cut",
  async (_e, payload) => {
    const dbPath = resolveSafePath(String((payload == null ? void 0 : payload.dbPath) ?? PART_DRAWING_DIMENSION_DEFAULT_DB));
    const id = Math.floor(Number(payload == null ? void 0 : payload.id) || 0);
    const isCut = (payload == null ? void 0 : payload.isCut) === true;
    if (id <= 0) {
      return { success: false, message: "记录 id 无效" };
    }
    if (!existsSync(dbPath)) {
      return { success: false, message: "数据库文件尚不存在" };
    }
    try {
      const db = await openPartDrawingDimensionDb(dbPath);
      try {
        db.run(
          "UPDATE part_drawing_dimensions SET is_cut = ? WHERE id = ?",
          [isCut ? 1 : 0, id]
        );
        const changed = db.getRowsModified();
        if (changed <= 0) {
          return { success: false, message: `未找到 id=${id} 的出图尺寸记录` };
        }
        await persistSqliteDatabase(db, dbPath);
        return { success: true, message: `已更新 #${id} 是否已切割为 ${isCut ? "是" : "否"}` };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e)
      };
    }
  }
);
ipcMain.handle(
  "part-drawing-dimensions:thumbnail",
  async (_e, payload) => {
    var _a2, _b;
    const dbPath = resolveSafePath(String((payload == null ? void 0 : payload.dbPath) ?? PART_DRAWING_DIMENSION_DEFAULT_DB));
    const id = Math.floor(Number(payload == null ? void 0 : payload.id) || 0);
    if (id <= 0) {
      return { success: false, message: "记录 id 无效" };
    }
    if (!existsSync(dbPath)) {
      return { success: false, message: "数据库文件尚不存在" };
    }
    try {
      const db = await openPartDrawingDimensionDb(dbPath);
      try {
        const result = db.exec(
          `SELECT thumbnail_png FROM part_drawing_dimensions WHERE id = ${id} AND thumbnail_png IS NOT NULL LIMIT 1`
        );
        const raw = (_b = (_a2 = result[0]) == null ? void 0 : _a2.values[0]) == null ? void 0 : _b[0];
        if (!raw) {
          return { success: false, message: `id=${id} 无缩略图` };
        }
        const buf = raw instanceof Uint8Array ? Buffer.from(raw) : Buffer.from(raw);
        if (buf.length === 0) {
          return { success: false, message: `id=${id} 无缩略图` };
        }
        return {
          success: true,
          message: "ok",
          base64: buf.toString("base64")
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e)
      };
    }
  }
);
function normalizeDbPath(dbPathRaw, fallback) {
  const p = String(dbPathRaw ?? "").trim();
  return p ? resolveSafePath(p) : fallback;
}
function bomWorkflowColumnExists(db, columnName) {
  return bomWorkflowTableColumnExists(db, "bom_export_items", columnName);
}
function bomWorkflowTableColumnExists(db, tableName, columnName) {
  var _a2, _b;
  const safeTable = tableName.replace(/'/g, "''");
  const safeName = columnName.replace(/'/g, "''");
  const result = db.exec(
    `SELECT COUNT(*) FROM pragma_table_info('${safeTable}') WHERE name='${safeName}'`
  );
  return Number(((_b = (_a2 = result[0]) == null ? void 0 : _a2.values[0]) == null ? void 0 : _b[0]) ?? 0) > 0;
}
function ensureBomExportsUniqueConstraint(db) {
  var _a2, _b, _c, _d, _e, _f;
  try {
    const idx = db.exec(
      `SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_be_assembly_export_uq' LIMIT 1`
    );
    if (idx.length && ((_b = (_a2 = idx[0]) == null ? void 0 : _a2.values) == null ? void 0 : _b.length)) {
      return;
    }
    const tableSql = db.exec(
      `SELECT sql FROM sqlite_master WHERE type='table' AND name='bom_exports' LIMIT 1`
    );
    const createSql = String(((_e = (_d = (_c = tableSql[0]) == null ? void 0 : _c.values) == null ? void 0 : _d[0]) == null ? void 0 : _e[0]) ?? "");
    if (createSql.toUpperCase().includes("UNIQUE(ASSEMBLY_PATH, EXPORT_TYPE)")) {
      return;
    }
    const orphans = db.exec(`
      SELECT id FROM bom_exports
      WHERE id NOT IN (
        SELECT MAX(id) FROM bom_exports GROUP BY assembly_path, export_type
      )
    `);
    const orphanIds = (((_f = orphans[0]) == null ? void 0 : _f.values) ?? []).map((row) => Number(row[0] ?? 0)).filter((id) => id > 0);
    for (const id of orphanIds) {
      db.run(`DELETE FROM bom_export_item_children WHERE export_id = ?`, [id]);
      db.run(`DELETE FROM bom_export_items WHERE export_id = ?`, [id]);
      db.run(`DELETE FROM bom_export_item_status_log WHERE export_id = ?`, [id]);
      db.run(`DELETE FROM bom_exports WHERE id = ?`, [id]);
    }
    db.run(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_be_assembly_export_uq ON bom_exports(assembly_path, export_type)`
    );
  } catch (e) {
    console.warn(
      "[bom_workflow] ensureBomExportsUniqueConstraint failed:",
      e instanceof Error ? e.message : e
    );
  }
}
function ensureBomWorkflowSchema(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS bom_exports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assembly_path TEXT NOT NULL,
      export_type TEXT NOT NULL,
      excel_path TEXT NOT NULL,
      assembly_display_name TEXT,
      exported_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE(assembly_path, export_type)
    );
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_be_excel_path ON bom_exports(excel_path);`);
  db.run(`
    CREATE TABLE IF NOT EXISTS bom_export_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      export_id INTEGER NOT NULL,
      row_index INTEGER NOT NULL,
      part_name TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      dimension TEXT,
      category_group TEXT NOT NULL DEFAULT '',
      paint_status TEXT,
      paint_color TEXT,
      production_status TEXT NOT NULL DEFAULT '未提交',
      UNIQUE(export_id, row_index)
    );
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_bei_export_id ON bom_export_items(export_id);`);
  db.run(`
    CREATE TABLE IF NOT EXISTS bom_export_item_status_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      export_id INTEGER NOT NULL,
      part_name TEXT NOT NULL,
      category_group TEXT NOT NULL,
      production_status TEXT NOT NULL,
      changed_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
  `);
  db.run(
    `CREATE INDEX IF NOT EXISTS idx_beisl_export_part ON bom_export_item_status_log(export_id, part_name, category_group);`
  );
  db.run(`
    CREATE TABLE IF NOT EXISTS bom_export_item_children (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      export_id INTEGER NOT NULL,
      parent_part_name TEXT NOT NULL,
      row_index INTEGER NOT NULL DEFAULT 0,
      part_name TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      dimension TEXT,
      category_group TEXT NOT NULL DEFAULT '',
      paint_status TEXT,
      paint_color TEXT,
      FOREIGN KEY(export_id) REFERENCES bom_exports(id) ON DELETE CASCADE
    );
  `);
  db.run(
    `CREATE INDEX IF NOT EXISTS idx_beic_export_parent ON bom_export_item_children(export_id, parent_part_name);`
  );
  ensureBomExportsUniqueConstraint(db);
  if (!bomWorkflowColumnExists(db, "production_status")) {
    db.run(`ALTER TABLE bom_export_items ADD COLUMN production_status TEXT NOT NULL DEFAULT '未提交'`);
  }
  if (!bomWorkflowColumnExists(db, "section_name")) {
    db.run(`ALTER TABLE bom_export_items ADD COLUMN section_name TEXT NOT NULL DEFAULT ''`);
  }
  if (!bomWorkflowTableColumnExists(db, "bom_exports", "workflow_complete")) {
    db.run(`ALTER TABLE bom_exports ADD COLUMN workflow_complete INTEGER NOT NULL DEFAULT 0`);
  }
  if (bomWorkflowColumnExists(db, "is_produced")) {
    const legacy = db.exec(
      `SELECT id, category_group, is_produced, production_status FROM bom_export_items`
    );
    if (legacy.length && legacy[0].values.length) {
      for (const row of legacy[0].values) {
        const v = row;
        const id = Number(v[0] ?? 0);
        const categoryGroup = String(v[1] ?? "");
        const isProduced = Number(v[2] ?? 0) !== 0;
        const current = String(v[3] ?? "").trim();
        if (!id || current && current !== defaultProductionStatus()) {
          continue;
        }
        const next = migrateLegacyIsProduced(categoryGroup, isProduced);
        db.run(`UPDATE bom_export_items SET production_status = ? WHERE id = ?`, [next, id]);
      }
    }
  }
}
async function openBomWorkflowDb(dbPath) {
  const SQL = await loadSqlJs();
  let db;
  if (existsSync(dbPath)) {
    const buffer = await fs.readFile(dbPath);
    db = new SQL.Database(buffer);
  } else {
    const dir = path.dirname(dbPath);
    await fs.mkdir(dir, { recursive: true });
    db = new SQL.Database();
  }
  ensureBomWorkflowSchema(db);
  return db;
}
function bomItemKey(partName, categoryGroup) {
  return `${partName.trim().toLowerCase()}\0${categoryGroup.trim().toLowerCase()}`;
}
function appendProductionStatusLog(db, exportId, partName, categoryGroup, productionStatus) {
  var _a2, _b, _c, _d;
  const status = coerceProductionStatus(categoryGroup, productionStatus);
  db.run(
    `INSERT INTO bom_export_item_status_log
      (export_id, part_name, category_group, production_status, changed_at)
     VALUES (?, ?, ?, ?, datetime('now','localtime'))`,
    [exportId, partName, categoryGroup, status]
  );
  const result = db.exec(`SELECT last_insert_rowid()`);
  const logId = Number(((_b = (_a2 = result[0]) == null ? void 0 : _a2.values[0]) == null ? void 0 : _b[0]) ?? 0);
  const timeResult = db.exec(
    `SELECT changed_at FROM bom_export_item_status_log WHERE id = ${Math.floor(logId)} LIMIT 1`
  );
  const changedAt = String(((_d = (_c = timeResult[0]) == null ? void 0 : _c.values[0]) == null ? void 0 : _d[0]) ?? "");
  return logId > 0 ? { id: logId, productionStatus: status, changedAt } : null;
}
function loadStatusHistoryMap(db, exportId) {
  const map = /* @__PURE__ */ new Map();
  const result = db.exec(
    `SELECT id, part_name, category_group, production_status, changed_at
     FROM bom_export_item_status_log
     WHERE export_id = ${Math.floor(exportId)}
     ORDER BY id DESC`
  );
  if (!result.length) {
    return map;
  }
  for (const row of result[0].values) {
    const v = row;
    const partName = String(v[1] ?? "");
    const categoryGroup = String(v[2] ?? "");
    const key = bomItemKey(partName, categoryGroup);
    const entry = {
      id: Number(v[0] ?? 0),
      productionStatus: String(v[3] ?? ""),
      changedAt: String(v[4] ?? "")
    };
    const list = map.get(key) ?? [];
    list.push(entry);
    map.set(key, list);
  }
  return map;
}
function readBomItemById(db, itemId) {
  const hasLegacy = bomWorkflowColumnExists(db, "is_produced");
  const selectCols = hasLegacy ? "export_id, part_name, category_group, production_status, is_produced" : "export_id, part_name, category_group, production_status";
  const result = db.exec(
    `SELECT ${selectCols} FROM bom_export_items WHERE id = ${Math.floor(itemId)} LIMIT 1`
  );
  if (!result.length || !result[0].values.length) {
    return null;
  }
  const v = result[0].values[0];
  const categoryGroup = String(v[2] ?? "");
  const rowRecord = { production_status: v[3] };
  if (hasLegacy) {
    rowRecord.is_produced = v[4];
  }
  return {
    exportId: Number(v[0] ?? 0),
    partName: String(v[1] ?? ""),
    categoryGroup,
    productionStatus: readBomItemProductionStatus(rowRecord, categoryGroup)
  };
}
function readBomItemProductionStatus(row, categoryGroup) {
  const fromColumn = String(row.production_status ?? "").trim();
  if (fromColumn) {
    return coerceProductionStatus(categoryGroup, fromColumn);
  }
  if ("is_produced" in row) {
    return migrateLegacyIsProduced(categoryGroup, Number(row.is_produced ?? 0) !== 0);
  }
  return defaultProductionStatus();
}
function readBomExportByExcelPath(db, excelPath) {
  var _a2;
  const hasComplete = bomWorkflowTableColumnExists(db, "bom_exports", "workflow_complete");
  const cols = hasComplete ? "id, assembly_path, export_type, excel_path, assembly_display_name, exported_at, workflow_complete" : "id, assembly_path, export_type, excel_path, assembly_display_name, exported_at";
  const result = db.exec(
    `SELECT ${cols}
     FROM bom_exports
     WHERE lower(excel_path) = lower('${excelPath.replace(/'/g, "''")}')
     LIMIT 1`
  );
  if (!result.length || !((_a2 = result[0]) == null ? void 0 : _a2.values.length)) {
    return null;
  }
  const v = result[0].values[0];
  return {
    id: Number(v[0] ?? 0),
    assemblyPath: String(v[1] ?? ""),
    exportType: String(v[2] ?? ""),
    excelPath: String(v[3] ?? ""),
    assemblyDisplayName: String(v[4] ?? ""),
    exportedAt: String(v[5] ?? ""),
    workflowComplete: hasComplete ? Number(v[6] ?? 0) !== 0 : false
  };
}
function readBomExportByAssemblyPath(db, assemblyPath, exportType) {
  var _a2;
  const asm = assemblyPath.replace(/'/g, "''");
  const type = exportType.replace(/'/g, "''");
  const hasComplete = bomWorkflowTableColumnExists(db, "bom_exports", "workflow_complete");
  const cols = hasComplete ? "id, assembly_path, export_type, excel_path, assembly_display_name, exported_at, workflow_complete" : "id, assembly_path, export_type, excel_path, assembly_display_name, exported_at";
  const result = db.exec(
    `SELECT ${cols}
     FROM bom_exports
     WHERE lower(assembly_path) = lower('${asm}')
       AND export_type = '${type}'
     LIMIT 1`
  );
  if (!result.length || !((_a2 = result[0]) == null ? void 0 : _a2.values.length)) {
    return null;
  }
  const v = result[0].values[0];
  return {
    id: Number(v[0] ?? 0),
    assemblyPath: String(v[1] ?? ""),
    exportType: String(v[2] ?? ""),
    excelPath: String(v[3] ?? ""),
    assemblyDisplayName: String(v[4] ?? ""),
    exportedAt: String(v[5] ?? ""),
    workflowComplete: hasComplete ? Number(v[6] ?? 0) !== 0 : false
  };
}
function readBomItemChildrenByExportId(db, exportId) {
  const map = /* @__PURE__ */ new Map();
  const result = db.exec(
    `SELECT parent_part_name, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color
     FROM bom_export_item_children
     WHERE export_id = ${Math.floor(exportId)}
     ORDER BY parent_part_name, row_index`
  );
  if (!result.length) {
    return map;
  }
  const cols = result[0].columns;
  for (const row of result[0].values) {
    const v = row;
    const get = (name) => {
      const idx = cols.indexOf(name);
      return idx >= 0 ? v[idx] : "";
    };
    const parentPartName = String(get("parent_part_name") ?? "");
    const child = {
      partName: String(get("part_name") ?? ""),
      quantity: Number(get("quantity") ?? 1) || 1,
      dimension: String(get("dimension") ?? ""),
      categoryGroup: String(get("category_group") ?? ""),
      paintStatus: String(get("paint_status") ?? ""),
      paintColor: String(get("paint_color") ?? "")
    };
    const bucket = map.get(parentPartName) ?? [];
    bucket.push(child);
    map.set(parentPartName, bucket);
  }
  return map;
}
function readBomItemsByExportId(db, exportId) {
  const hasLegacy = bomWorkflowColumnExists(db, "is_produced");
  const hasSection = bomWorkflowColumnExists(db, "section_name");
  const selectCols = [
    "id",
    "export_id",
    "row_index",
    "part_name",
    "quantity",
    "dimension",
    "category_group",
    "paint_status",
    "paint_color",
    "production_status",
    ...hasLegacy ? ["is_produced"] : [],
    ...hasSection ? ["section_name"] : []
  ].join(", ");
  const result = db.exec(
    `SELECT ${selectCols}
     FROM bom_export_items
     WHERE export_id = ${Math.floor(exportId)}`
  );
  if (!result.length) {
    return [];
  }
  const cols = result[0].columns;
  const historyMap = loadStatusHistoryMap(db, exportId);
  const childrenMap = readBomItemChildrenByExportId(db, exportId);
  const items = result[0].values.map((row) => {
    const v = row;
    const get = (name) => {
      const idx = cols.indexOf(name);
      return idx >= 0 ? v[idx] : "";
    };
    const categoryGroup = String(get("category_group") ?? "");
    const partName = String(get("part_name") ?? "");
    const rowRecord = {
      production_status: get("production_status")
    };
    if (hasLegacy) {
      rowRecord.is_produced = get("is_produced");
    }
    const children = childrenMap.get(partName) ?? [];
    const sectionName = hasSection ? String(get("section_name") ?? "").trim() : "";
    return {
      id: Number(get("id") ?? 0),
      exportId: Number(get("export_id") ?? 0),
      rowIndex: Number(get("row_index") ?? 0),
      partName,
      quantity: Number(get("quantity") ?? 1) || 1,
      dimension: String(get("dimension") ?? ""),
      categoryGroup,
      paintStatus: String(get("paint_status") ?? ""),
      paintColor: String(get("paint_color") ?? ""),
      productionStatus: readBomItemProductionStatus(rowRecord, categoryGroup),
      sectionName: sectionName || void 0,
      statusHistory: historyMap.get(bomItemKey(partName, categoryGroup)) ?? [],
      children: children.length > 0 ? children : void 0,
      childCount: children.length > 0 ? children.length : void 0
    };
  });
  return sortBomWorkflowItems(items);
}
function loadProductionStatuses(db, exportId) {
  const map = /* @__PURE__ */ new Map();
  const hasLegacy = bomWorkflowColumnExists(db, "is_produced");
  const hasSection = bomWorkflowColumnExists(db, "section_name");
  const selectCols = [
    "part_name",
    "category_group",
    "production_status",
    ...hasLegacy ? ["is_produced"] : [],
    ...hasSection ? ["section_name"] : []
  ].join(", ");
  const result = db.exec(
    `SELECT ${selectCols} FROM bom_export_items WHERE export_id = ${Math.floor(exportId)}`
  );
  if (!result.length) {
    return map;
  }
  const cols = result[0].columns;
  for (const row of result[0].values) {
    const v = row;
    const get = (name) => {
      const idx = cols.indexOf(name);
      return idx >= 0 ? v[idx] : "";
    };
    const partName = String(get("part_name") ?? "");
    const categoryGroup = String(get("category_group") ?? "");
    const section = hasSection ? String(get("section_name") ?? "").trim() : "";
    const rowRecord = {
      production_status: get("production_status")
    };
    if (hasLegacy) {
      rowRecord.is_produced = get("is_produced");
    }
    const status = readBomItemProductionStatus(rowRecord, categoryGroup);
    map.set(`${section}\0${partName.trim().toLowerCase()}\0${categoryGroup.trim().toLowerCase()}`, status);
    map.set(`${partName.trim().toLowerCase()}\0${categoryGroup.trim().toLowerCase()}`, status);
  }
  return map;
}
async function readExcelMatricesWithSheetNames(filePath) {
  const wb = new ExcelJSWorkbook();
  await wb.xlsx.readFile(filePath);
  const out = [];
  for (const ws of wb.worksheets) {
    const matrix = [];
    ws.eachRow({ includeEmpty: true }, (row) => {
      const cells = [];
      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        while (cells.length < colNumber - 1) {
          cells.push("");
        }
        cells[colNumber - 1] = excelCellToDisplayText(cell.value);
      });
      matrix.push(cells);
    });
    while (matrix.length > 0 && matrix[matrix.length - 1].every((cell) => !cell.trim())) {
      matrix.pop();
    }
    if (matrix.length) {
      out.push({ sheetName: String(ws.name ?? "").trim(), matrix });
    }
  }
  return out;
}
function pathLeafNameLocal(fullPath) {
  const t = String(fullPath ?? "").replace(/[\\/]+$/, "");
  const parts = t.split(/[/\\]/);
  return parts[parts.length - 1] ?? "";
}
function orderFolderMeta(assemblyPath, excelPath) {
  const folder = resolveOrderFolderFromAbsolutePath(excelPath) ?? resolveOrderFolderFromAbsolutePath(assemblyPath);
  return {
    orderFolder: folder,
    orderFolderName: folder ? pathLeafNameLocal(folder) : null
  };
}
function upsertBomExportHeader(db, assemblyPath, exportType, excelPath, assemblyDisplayName) {
  var _a2, _b;
  const hasComplete = bomWorkflowTableColumnExists(db, "bom_exports", "workflow_complete");
  if (hasComplete) {
    db.run(
      `INSERT INTO bom_exports (assembly_path, export_type, excel_path, assembly_display_name, exported_at, workflow_complete)
       VALUES (?, ?, ?, ?, datetime('now','localtime'), 0)
       ON CONFLICT(assembly_path, export_type) DO UPDATE SET
         excel_path = excluded.excel_path,
         assembly_display_name = excluded.assembly_display_name,
         exported_at = excluded.exported_at`,
      [assemblyPath, exportType, excelPath, assemblyDisplayName]
    );
  } else {
    db.run(
      `INSERT INTO bom_exports (assembly_path, export_type, excel_path, assembly_display_name, exported_at)
       VALUES (?, ?, ?, ?, datetime('now','localtime'))
       ON CONFLICT(assembly_path, export_type) DO UPDATE SET
         excel_path = excluded.excel_path,
         assembly_display_name = excluded.assembly_display_name,
         exported_at = excluded.exported_at`,
      [assemblyPath, exportType, excelPath, assemblyDisplayName]
    );
  }
  const result = db.exec(
    `SELECT id FROM bom_exports
     WHERE lower(assembly_path) = lower('${assemblyPath.replace(/'/g, "''")}')
       AND lower(export_type) = lower('${exportType.replace(/'/g, "''")}')
     LIMIT 1`
  );
  const id = (_b = (_a2 = result[0]) == null ? void 0 : _a2.values[0]) == null ? void 0 : _b[0];
  return Number(id ?? 0);
}
ipcMain.handle(
  "bom-workflow:query-by-excel",
  async (_e, payload) => {
    const excelPath = resolveSafePath(String((payload == null ? void 0 : payload.excelPath) ?? "").trim());
    const dbPath = normalizeDbPath(payload == null ? void 0 : payload.dbPath, BOM_WORKFLOW_DEFAULT_DB);
    if (!excelPath) {
      return { success: false, message: "excelPath 不能为空" };
    }
    if (!existsSync(dbPath)) {
      return {
        success: true,
        message: "数据库尚不存在,预览时将尝试从 Excel 导入",
        dbPath,
        export: null,
        items: []
      };
    }
    try {
      const db = await openBomWorkflowDb(dbPath);
      try {
        const exp = readBomExportByExcelPath(db, excelPath);
        if (!exp) {
          return {
            success: true,
            message: "数据库中尚无该 Excel 对应记录",
            dbPath,
            export: null,
            items: []
          };
        }
        const items = readBomItemsByExportId(db, exp.id);
        return {
          success: true,
          message: items.length > 0 ? `共 ${items.length} 条零件` : "尚无零件明细",
          dbPath,
          export: exp,
          items
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        dbPath,
        export: null,
        items: []
      };
    }
  }
);
ipcMain.handle(
  "bom-workflow:query-by-assembly",
  async (_e, payload) => {
    const assemblyPath = resolveSafePath(String((payload == null ? void 0 : payload.assemblyPath) ?? "").trim());
    const exportType = String((payload == null ? void 0 : payload.exportType) ?? "喷漆").trim() || "喷漆";
    const dbPath = normalizeDbPath(payload == null ? void 0 : payload.dbPath, BOM_WORKFLOW_DEFAULT_DB);
    if (!assemblyPath) {
      return { success: false, message: "assemblyPath 不能为空" };
    }
    if (!existsSync(dbPath)) {
      return {
        success: true,
        message: "数据库尚不存在",
        dbPath,
        export: null,
        items: []
      };
    }
    try {
      const db = await openBomWorkflowDb(dbPath);
      try {
        const exp = readBomExportByAssemblyPath(db, assemblyPath, exportType);
        if (!exp) {
          return {
            success: true,
            message: "数据库中尚无该装配体的喷漆 BOM 记录",
            dbPath,
            export: null,
            items: []
          };
        }
        const items = readBomItemsByExportId(db, exp.id);
        return {
          success: true,
          message: items.length > 0 ? `共 ${items.length} 条零件` : "尚无零件明细",
          dbPath,
          export: exp,
          items
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        dbPath,
        export: null,
        items: []
      };
    }
  }
);
const PAINT_BOM_EXPORT_TYPES = ["喷漆单位零件BOM", "喷漆", "装配体层级表"];
function queryBomWorkflowDetailInDb(db, assemblyPath, excelPaths, exportTypes) {
  var _a2;
  if (assemblyPath.trim() && exportTypes.length > 0) {
    const asm = assemblyPath.replace(/'/g, "''");
    const typeList = exportTypes.map((t) => `'${String(t ?? "").trim().replace(/'/g, "''").toLowerCase()}'`).filter((t) => t !== "''").join(", ");
    const typeOrder = exportTypes.map((t, i) => `WHEN lower(export_type) = '${String(t ?? "").trim().replace(/'/g, "''").toLowerCase()}' THEN ${i}`).join(" ");
    if (typeList) {
      const result = db.exec(
        `SELECT id, assembly_path, export_type, excel_path, assembly_display_name, exported_at
         FROM bom_exports
         WHERE lower(assembly_path) = lower('${asm}')
           AND lower(export_type) IN (${typeList})
         ORDER BY CASE ${typeOrder} ELSE 99 END, exported_at DESC, id DESC
         LIMIT 1`
      );
      if (result.length && ((_a2 = result[0]) == null ? void 0 : _a2.values.length)) {
        const v = result[0].values[0];
        const exp = {
          id: Number(v[0] ?? 0),
          assemblyPath: String(v[1] ?? ""),
          exportType: String(v[2] ?? ""),
          excelPath: String(v[3] ?? ""),
          assemblyDisplayName: String(v[4] ?? ""),
          exportedAt: String(v[5] ?? "")
        };
        const items = readBomItemsByExportId(db, exp.id);
        if (items.length > 0) {
          return { export: exp, items };
        }
      }
    }
  }
  const seenExcel = /* @__PURE__ */ new Set();
  for (const excelPath of excelPaths) {
    const key = excelPath.trim().toLowerCase();
    if (!key || seenExcel.has(key)) {
      continue;
    }
    seenExcel.add(key);
    const exp = readBomExportByExcelPath(db, excelPath);
    if (!exp) {
      continue;
    }
    const items = readBomItemsByExportId(db, exp.id);
    if (items.length > 0) {
      return { export: exp, items };
    }
  }
  return null;
}
ipcMain.handle(
  "bom-workflow:query-detail",
  async (_e, payload) => {
    const assemblyPath = resolveSafePath(String((payload == null ? void 0 : payload.assemblyPath) ?? "").trim());
    const dbPath = normalizeDbPath(payload == null ? void 0 : payload.dbPath, BOM_WORKFLOW_DEFAULT_DB);
    const excelPaths = (Array.isArray(payload == null ? void 0 : payload.excelPaths) ? payload.excelPaths : []).map((p) => resolveSafePath(String(p ?? "").trim())).filter(Boolean);
    const exportTypes = (Array.isArray(payload == null ? void 0 : payload.exportTypes) && payload.exportTypes.length > 0 ? payload.exportTypes : [...PAINT_BOM_EXPORT_TYPES]).map((t) => String(t ?? "").trim()).filter(Boolean);
    if (!assemblyPath && excelPaths.length === 0) {
      return { success: false, message: "assemblyPath 或 excelPaths 不能为空" };
    }
    if (!existsSync(dbPath)) {
      return {
        success: true,
        message: "数据库尚不存在",
        dbPath,
        export: null,
        items: []
      };
    }
    try {
      const db = await openBomWorkflowDb(dbPath);
      try {
        const hit = queryBomWorkflowDetailInDb(db, assemblyPath, excelPaths, exportTypes);
        if (!hit) {
          return {
            success: true,
            message: "数据库中尚无该装配体的 BOM 明细",
            dbPath,
            export: null,
            items: []
          };
        }
        return {
          success: true,
          message: `共 ${hit.items.length} 条 BOM 明细`,
          dbPath,
          export: hit.export,
          items: hit.items
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        dbPath,
        export: null,
        items: []
      };
    }
  }
);
ipcMain.handle(
  "bom-workflow:sync-from-excel",
  async (_e, payload) => {
    const excelPath = resolveSafePath(String((payload == null ? void 0 : payload.excelPath) ?? "").trim());
    const assemblyPath = resolveSafePath(String((payload == null ? void 0 : payload.assemblyPath) ?? "").trim());
    const exportType = String((payload == null ? void 0 : payload.exportType) ?? "").trim();
    const dbPath = normalizeDbPath(payload == null ? void 0 : payload.dbPath, BOM_WORKFLOW_DEFAULT_DB);
    if (!excelPath || !existsSync(excelPath)) {
      return { success: false, message: "Excel 文件不存在" };
    }
    if (!assemblyPath || !exportType) {
      return { success: false, message: "assemblyPath 与 exportType 不能为空" };
    }
    try {
      const sheets = await readExcelMatricesWithSheetNames(excelPath);
      const mergedRows = [];
      let assemblyDisplayName = "";
      let sheetOrder = 0;
      for (const sheet of sheets) {
        const one = parseBomExcelMatrix(sheet.matrix, exportType);
        if (!one.rows.length) continue;
        if (!assemblyDisplayName && one.assemblyDisplayName) {
          assemblyDisplayName = one.assemblyDisplayName;
        }
        const sectionName = one.kind === "目录" ? "目录" : String(sheet.sheetName ?? "").trim() || String(one.assemblyDisplayName ?? "").replace(/\s+\d+套$/, "").trim() || `页${sheetOrder + 1}`;
        sheetOrder += 1;
        for (const row of one.rows) {
          mergedRows.push({ ...row, sectionName });
        }
      }
      if (mergedRows.length === 0) {
        return { success: false, message: "未能从 Excel 解析出 BOM 零件行" };
      }
      const mergedByKey = /* @__PURE__ */ new Map();
      for (const row of mergedRows) {
        const section = String(row.sectionName ?? "").trim() || "全部";
        if (section === "目录") {
          mergedByKey.set(`目录\0${row.partName}\0${mergedByKey.size}`, { ...row, sectionName: section });
          continue;
        }
        const key = `${section}\0${String(row.partName ?? "").trim().toLowerCase()}\0${String(row.categoryGroup ?? "").trim().toLowerCase()}`;
        const prev = mergedByKey.get(key);
        if (!prev) {
          mergedByKey.set(key, { ...row, sectionName: section });
        } else {
          prev.quantity = (Number(prev.quantity) || 0) + (Number(row.quantity) || 0);
        }
      }
      const parsedRows = [...mergedByKey.values()];
      const db = await openBomWorkflowDb(dbPath);
      try {
        const existing = readBomExportByExcelPath(db, excelPath);
        const preserved = existing ? loadProductionStatuses(db, existing.id) : /* @__PURE__ */ new Map();
        const exportId = upsertBomExportHeader(
          db,
          assemblyPath,
          exportType,
          excelPath,
          String((payload == null ? void 0 : payload.assemblyDisplayName) ?? assemblyDisplayName ?? "").trim()
        );
        if (exportType.trim() === PART_BOM_EXPORT_TYPE) {
          dedupePartBomsByOrderFolder(db, { keepExportId: exportId });
        }
        db.run(`DELETE FROM bom_export_items WHERE export_id = ?`, [exportId]);
        const items = sortBomWorkflowItems(
          parsedRowsToWorkflowItems(exportId, parsedRows, preserved)
        );
        const hasSection = bomWorkflowColumnExists(db, "section_name");
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (hasSection) {
            db.run(
              `INSERT INTO bom_export_items
                (export_id, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color, production_status, section_name)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                exportId,
                i,
                item.partName,
                item.quantity,
                item.dimension,
                item.categoryGroup,
                item.paintStatus,
                item.paintColor,
                coerceProductionStatus(item.categoryGroup, item.productionStatus),
                String(item.sectionName ?? "").trim()
              ]
            );
          } else {
            db.run(
              `INSERT INTO bom_export_items
                (export_id, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color, production_status)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                exportId,
                i,
                item.partName,
                item.quantity,
                item.dimension,
                item.categoryGroup,
                item.paintStatus,
                item.paintColor,
                coerceProductionStatus(item.categoryGroup, item.productionStatus)
              ]
            );
          }
        }
        await persistSqliteDatabase(db, dbPath);
        const exp = readBomExportByExcelPath(db, excelPath);
        const savedItems = readBomItemsByExportId(db, exportId);
        return {
          success: true,
          message: `已从 Excel 导入 ${savedItems.length} 条零件`,
          dbPath,
          export: exp,
          items: savedItems
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e)
      };
    }
  }
);
ipcMain.handle(
  "bom-workflow:update-production-status",
  async (_e, payload) => {
    const itemId = Math.floor(Number(payload == null ? void 0 : payload.itemId) || 0);
    const categoryGroup = String((payload == null ? void 0 : payload.categoryGroup) ?? "").trim();
    const productionStatus = coerceProductionStatus(
      categoryGroup,
      String((payload == null ? void 0 : payload.productionStatus) ?? "")
    );
    const dbPath = normalizeDbPath(payload == null ? void 0 : payload.dbPath, BOM_WORKFLOW_DEFAULT_DB);
    if (itemId <= 0) {
      return { success: false, message: "itemId 无效" };
    }
    if (!existsSync(dbPath)) {
      return { success: false, message: "数据库文件尚不存在" };
    }
    try {
      const db = await openBomWorkflowDb(dbPath);
      try {
        const current = readBomItemById(db, itemId);
        if (!current) {
          return { success: false, message: `未找到 id=${itemId} 的零件记录` };
        }
        if (current.productionStatus === productionStatus) {
          return {
            success: true,
            message: `生产状态已是「${productionStatus}」`,
            logEntry: null
          };
        }
        db.run(`UPDATE bom_export_items SET production_status = ? WHERE id = ?`, [
          productionStatus,
          itemId
        ]);
        let logEntry = null;
        if (shouldAppendProductionStatusLog(current.productionStatus, productionStatus)) {
          logEntry = appendProductionStatusLog(
            db,
            current.exportId,
            current.partName,
            current.categoryGroup,
            productionStatus
          );
        }
        await persistSqliteDatabase(db, dbPath);
        return {
          success: true,
          message: `生产状态已更新为「${productionStatus}」`,
          changed: 1,
          logEntry
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e)
      };
    }
  }
);
ipcMain.handle(
  "bom-workflow:mark-category-status",
  async (_e, payload) => {
    const exportId = Math.floor(Number(payload == null ? void 0 : payload.exportId) || 0);
    const categoryGroup = String((payload == null ? void 0 : payload.categoryGroup) ?? "").trim();
    const productionStatus = coerceProductionStatus(
      categoryGroup,
      String((payload == null ? void 0 : payload.productionStatus) ?? finalProductionStatus(categoryGroup))
    );
    const dbPath = normalizeDbPath(payload == null ? void 0 : payload.dbPath, BOM_WORKFLOW_DEFAULT_DB);
    if (exportId <= 0) {
      return { success: false, message: "exportId 无效" };
    }
    if (!categoryGroup) {
      return { success: false, message: "categoryGroup 不能为空" };
    }
    if (!existsSync(dbPath)) {
      return { success: false, message: "数据库文件尚不存在" };
    }
    try {
      const db = await openBomWorkflowDb(dbPath);
      try {
        const beforeItems = readBomItemsByExportId(db, exportId).filter(
          (x) => x.categoryGroup === categoryGroup
        );
        db.run(
          `UPDATE bom_export_items SET production_status = ? WHERE export_id = ? AND category_group = ?`,
          [productionStatus, exportId, categoryGroup]
        );
        let changed = 0;
        for (const item of beforeItems) {
          if (item.productionStatus === productionStatus) {
            continue;
          }
          if (shouldAppendProductionStatusLog(item.productionStatus, productionStatus)) {
            appendProductionStatusLog(
              db,
              exportId,
              item.partName,
              item.categoryGroup,
              productionStatus
            );
          }
          changed++;
        }
        await persistSqliteDatabase(db, dbPath);
        return {
          success: true,
          message: `已将 ${changed} 条「${categoryGroup}」更新为「${productionStatus}」`,
          changed
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e)
      };
    }
  }
);
const PART_BOM_EXPORT_TYPE = "喷漆单位零件BOM";
function deleteBomExportCascade(db, exportId) {
  const id = Math.floor(Number(exportId) || 0);
  if (id <= 0) return;
  try {
    db.run(`DELETE FROM bom_export_item_status_log WHERE export_id = ?`, [id]);
  } catch {
  }
  db.run(`DELETE FROM bom_export_item_children WHERE export_id = ?`, [id]);
  db.run(`DELETE FROM bom_export_items WHERE export_id = ?`, [id]);
  db.run(`DELETE FROM bom_exports WHERE id = ?`, [id]);
}
function dedupePartBomsByOrderFolder(db, options) {
  const keepHint = Math.floor(Number(options == null ? void 0 : options.keepExportId) || 0);
  const typeKey = PART_BOM_EXPORT_TYPE.replace(/'/g, "''");
  const hasComplete = bomWorkflowTableColumnExists(db, "bom_exports", "workflow_complete");
  const cols = hasComplete ? "id, assembly_path, excel_path, exported_at, COALESCE(workflow_complete, 0)" : "id, assembly_path, excel_path, exported_at";
  const res = db.exec(
    `SELECT ${cols}
     FROM bom_exports
     WHERE lower(export_type) = lower('${typeKey}')
     ORDER BY exported_at DESC, id DESC`
  );
  if (!res.length) return 0;
  const keepByFolder = /* @__PURE__ */ new Map();
  const folderHadComplete = /* @__PURE__ */ new Map();
  const victims = [];
  for (const row of res[0].values) {
    const id = Number(row[0] ?? 0);
    const assemblyPath = String(row[1] ?? "");
    const excelPath = String(row[2] ?? "");
    const complete = hasComplete ? Number(row[4] ?? 0) !== 0 : false;
    const order = orderFolderMeta(assemblyPath, excelPath);
    if (!order.orderFolder) continue;
    const key = order.orderFolder.trim().replace(/[/\\]+$/, "").toLowerCase();
    if (complete) folderHadComplete.set(key, true);
    if (keepHint > 0 && id === keepHint) {
      const prev = keepByFolder.get(key);
      if (prev && prev !== id) victims.push(prev);
      keepByFolder.set(key, id);
      continue;
    }
    if (!keepByFolder.has(key)) {
      keepByFolder.set(key, id);
    } else if (keepByFolder.get(key) !== id) {
      victims.push(id);
    }
  }
  if (hasComplete) {
    for (const [folderKey, keepId] of keepByFolder) {
      if (!folderHadComplete.get(folderKey)) continue;
      db.run(`UPDATE bom_exports SET workflow_complete = 1 WHERE id = ?`, [keepId]);
    }
  }
  for (const id of victims) {
    deleteBomExportCascade(db, id);
  }
  return victims.length;
}
function listPartBomExportIdsInOrderFolder(db, orderFolder) {
  const key = orderFolder.trim().replace(/[/\\]+$/, "").toLowerCase();
  if (!key) return [];
  const typeKey = PART_BOM_EXPORT_TYPE.replace(/'/g, "''");
  const res = db.exec(
    `SELECT id, assembly_path, excel_path
     FROM bom_exports
     WHERE lower(export_type) = lower('${typeKey}')`
  );
  if (!res.length) return [];
  const ids = [];
  for (const row of res[0].values) {
    const id = Number(row[0] ?? 0);
    const order = orderFolderMeta(String(row[1] ?? ""), String(row[2] ?? ""));
    if (!order.orderFolder) continue;
    if (order.orderFolder.trim().replace(/[/\\]+$/, "").toLowerCase() !== key) continue;
    if (id > 0) ids.push(id);
  }
  return ids;
}
function sortPartBomExportRows(rows) {
  rows.sort((a, b) => {
    const ac = Boolean(a.workflowComplete);
    const bc = Boolean(b.workflowComplete);
    if (ac !== bc) return ac ? 1 : -1;
    return String(b.exportedAt).localeCompare(String(a.exportedAt));
  });
  return rows;
}
function countPartBomProgress(db, exportId) {
  const items = readBomItemsByExportId(db, exportId).filter((x) => {
    const sec = String(x.sectionName ?? "").trim();
    return sec !== "目录";
  });
  const completedItemCount = items.filter(
    (x) => isProductionComplete(x.categoryGroup, x.productionStatus)
  ).length;
  return { itemCount: items.length, completedItemCount };
}
ipcMain.handle(
  "bom-workflow:list-part-bom-exports",
  async (_e, payload) => {
    const dbPath = normalizeDbPath(payload == null ? void 0 : payload.dbPath, BOM_WORKFLOW_DEFAULT_DB);
    const includeCompleted = (payload == null ? void 0 : payload.includeCompleted) !== false;
    if (!existsSync(dbPath)) {
      return {
        success: true,
        message: "数据库尚不存在",
        dbPath,
        rows: []
      };
    }
    try {
      const db = await openBomWorkflowDb(dbPath);
      try {
        const removedDupes = dedupePartBomsByOrderFolder(db);
        if (removedDupes > 0) {
          await persistSqliteDatabase(db, dbPath);
        }
        const hasComplete = bomWorkflowTableColumnExists(db, "bom_exports", "workflow_complete");
        const cols = hasComplete ? "id, assembly_path, export_type, excel_path, assembly_display_name, exported_at, workflow_complete" : "id, assembly_path, export_type, excel_path, assembly_display_name, exported_at";
        const result = db.exec(
          `SELECT ${cols}
           FROM bom_exports
           WHERE lower(export_type) = lower('${PART_BOM_EXPORT_TYPE.replace(/'/g, "''")}')
           ORDER BY exported_at DESC, id DESC`
        );
        const rows = [];
        const seenOrderFolder = /* @__PURE__ */ new Set();
        if (result.length) {
          for (const row of result[0].values) {
            const v = row;
            const exportId = Number(v[0] ?? 0);
            const assemblyPath = String(v[1] ?? "");
            const excelPath = String(v[3] ?? "");
            const workflowComplete = hasComplete ? Number(v[6] ?? 0) !== 0 : false;
            if (!includeCompleted && workflowComplete) continue;
            const progress = countPartBomProgress(db, exportId);
            const order = orderFolderMeta(assemblyPath, excelPath);
            if (!order.orderFolder) continue;
            const folderKey = order.orderFolder.trim().replace(/[/\\]+$/, "").toLowerCase();
            if (seenOrderFolder.has(folderKey)) continue;
            seenOrderFolder.add(folderKey);
            rows.push({
              exportId,
              assemblyPath,
              assemblyDisplayName: String(v[4] ?? "") || pathLeafNameLocal(assemblyPath),
              excelPath,
              exportType: String(v[2] ?? ""),
              exportedAt: String(v[5] ?? ""),
              workflowComplete,
              itemCount: progress.itemCount,
              completedItemCount: progress.completedItemCount,
              orderFolder: order.orderFolder,
              orderFolderName: order.orderFolderName
            });
          }
        }
        sortPartBomExportRows(rows);
        return {
          success: true,
          message: rows.length > 0 ? `共 ${rows.length} 张有订单/项目的零件 BOM` : "尚无落在订单/散件/打包机下的零件 BOM",
          dbPath,
          rows
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        dbPath,
        rows: []
      };
    }
  }
);
ipcMain.handle(
  "bom-workflow:set-export-workflow-complete",
  async (_e, payload) => {
    var _a2, _b, _c, _d, _e2, _f, _g, _h, _i, _j;
    const exportIdHint = Math.floor(Number(payload == null ? void 0 : payload.exportId) || 0);
    const excelPathRaw = String((payload == null ? void 0 : payload.excelPath) ?? "").trim();
    const assemblyPathRaw = String((payload == null ? void 0 : payload.assemblyPath) ?? "").trim();
    const excelPath = excelPathRaw ? resolveSafePath(excelPathRaw) : "";
    const assemblyPath = assemblyPathRaw ? resolveSafePath(assemblyPathRaw) : "";
    const exportType = String((payload == null ? void 0 : payload.exportType) ?? "").trim() || PART_BOM_EXPORT_TYPE;
    const assemblyDisplayName = String((payload == null ? void 0 : payload.assemblyDisplayName) ?? "").trim() || (assemblyPath ? pathLeafNameLocal(assemblyPath).replace(/\.sldasm$/i, "") : "");
    const workflowComplete = Boolean(payload == null ? void 0 : payload.workflowComplete);
    const dbPath = normalizeDbPath(payload == null ? void 0 : payload.dbPath, BOM_WORKFLOW_DEFAULT_DB);
    if (exportIdHint <= 0 && !excelPath && !assemblyPath) {
      return { success: false, message: "exportId / excelPath / assemblyPath 不能为空" };
    }
    try {
      const db = await openBomWorkflowDb(dbPath);
      try {
        if (!bomWorkflowTableColumnExists(db, "bom_exports", "workflow_complete")) {
          db.run(
            `ALTER TABLE bom_exports ADD COLUMN workflow_complete INTEGER NOT NULL DEFAULT 0`
          );
        }
        let exportId = exportIdHint;
        if (exportId > 0) {
          const hit = db.exec(`SELECT id FROM bom_exports WHERE id = ${exportId} LIMIT 1`);
          if (!((_b = (_a2 = hit[0]) == null ? void 0 : _a2.values) == null ? void 0 : _b.length)) exportId = 0;
        }
        if (exportId <= 0 && excelPath) {
          exportId = ((_c = readBomExportByExcelPath(db, excelPath)) == null ? void 0 : _c.id) ?? 0;
        }
        if (exportId <= 0 && assemblyPath) {
          exportId = ((_d = readBomExportByAssemblyPath(db, assemblyPath, exportType)) == null ? void 0 : _d.id) ?? 0;
        }
        if (exportId <= 0 && assemblyPath && excelPath) {
          exportId = upsertBomExportHeader(
            db,
            assemblyPath,
            exportType,
            excelPath,
            assemblyDisplayName
          );
        }
        if (exportId <= 0) {
          return {
            success: false,
            message: "未找到对应的零件 BOM 导出记录（Excel 可能已移动或删除，且缺少装配体路径）"
          };
        }
        db.run(`UPDATE bom_exports SET workflow_complete = ? WHERE id = ?`, [
          workflowComplete ? 1 : 0,
          exportId
        ]);
        const header = db.exec(
          `SELECT assembly_path, excel_path FROM bom_exports WHERE id = ${exportId} LIMIT 1`
        );
        const headerAsm = String(((_g = (_f = (_e2 = header[0]) == null ? void 0 : _e2.values) == null ? void 0 : _f[0]) == null ? void 0 : _g[0]) ?? assemblyPath);
        const headerExcel = String(((_j = (_i = (_h = header[0]) == null ? void 0 : _h.values) == null ? void 0 : _i[0]) == null ? void 0 : _j[1]) ?? excelPath);
        const order = orderFolderMeta(headerAsm, headerExcel);
        let changed = 1;
        if (order.orderFolder) {
          for (const id of listPartBomExportIdsInOrderFolder(db, order.orderFolder)) {
            if (id === exportId) continue;
            db.run(`UPDATE bom_exports SET workflow_complete = ? WHERE id = ?`, [
              workflowComplete ? 1 : 0,
              id
            ]);
            changed += 1;
          }
        }
        await persistSqliteDatabase(db, dbPath);
        return {
          success: true,
          message: workflowComplete ? changed > 1 ? `已勾选为完成（同订单共 ${changed} 张）` : "已勾选为完成" : changed > 1 ? `已取消完成（同订单共 ${changed} 张）` : "已取消完成",
          changed,
          exportId,
          workflowComplete
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e)
      };
    }
  }
);
ipcMain.handle(
  "bom-workflow:aggregate-incomplete-parts",
  async (_e, payload) => {
    const dbPath = normalizeDbPath(payload == null ? void 0 : payload.dbPath, BOM_WORKFLOW_DEFAULT_DB);
    const keyword = String((payload == null ? void 0 : payload.partNameKeyword) ?? "").trim().toLowerCase();
    if (!existsSync(dbPath)) {
      return {
        success: true,
        message: "数据库尚不存在",
        dbPath,
        incompleteExportCount: 0,
        rows: []
      };
    }
    try {
      const db = await openBomWorkflowDb(dbPath);
      try {
        const hasComplete = bomWorkflowTableColumnExists(db, "bom_exports", "workflow_complete");
        const hasSection = bomWorkflowColumnExists(db, "section_name");
        const completeFilter = hasComplete ? "AND COALESCE(e.workflow_complete, 0) = 0" : "";
        const sectionSelect = hasSection ? "COALESCE(NULLIF(TRIM(i.section_name), ''), '全部')" : "'全部'";
        const sectionFilter = hasSection ? "AND TRIM(COALESCE(i.section_name, '')) != '目录'" : "";
        const detail = db.exec(
          `SELECT e.id, e.assembly_path, e.assembly_display_name, e.excel_path,
                  i.part_name, i.category_group, i.quantity, ${sectionSelect} AS section_name,
                  COALESCE(TRIM(i.dimension), '') AS dimension
           FROM bom_export_items i
           INNER JOIN bom_exports e ON e.id = i.export_id
           WHERE lower(e.export_type) = lower('${PART_BOM_EXPORT_TYPE.replace(/'/g, "''")}')
             ${completeFilter}
             ${sectionFilter}
           ORDER BY i.part_name COLLATE NOCASE, e.id, section_name`
        );
        const agg = /* @__PURE__ */ new Map();
        if (detail.length) {
          for (const row of detail[0].values) {
            const v = row;
            const exportId = Number(v[0] ?? 0);
            const assemblyPath = String(v[1] ?? "");
            const assemblyDisplayName = String(v[2] ?? "").trim() || pathLeafNameLocal(assemblyPath);
            const excelPath = String(v[3] ?? "");
            const partName = String(v[4] ?? "").trim();
            const categoryGroup = String(v[5] ?? "").trim();
            const quantity = Number(v[6] ?? 0) || 0;
            const sectionName = String(v[7] ?? "").trim() || "全部";
            const dimension = String(v[8] ?? "").trim();
            if (!partName || quantity <= 0) continue;
            if (keyword && !partName.toLowerCase().includes(keyword)) continue;
            const order = orderFolderMeta(assemblyPath, excelPath);
            if (!order.orderFolder) continue;
            const key = `${partName.toLowerCase()}\0${categoryGroup.toLowerCase()}`;
            let bucket = agg.get(key);
            if (!bucket) {
              bucket = {
                partName,
                categoryGroup,
                totalQuantity: 0,
                dimension: "",
                _dims: /* @__PURE__ */ new Set(),
                sources: []
              };
              agg.set(key, bucket);
            }
            bucket.totalQuantity += quantity;
            if (dimension) bucket._dims.add(dimension);
            const source = {
              exportId,
              assemblyPath,
              assemblyDisplayName,
              excelPath,
              sectionName,
              quantity,
              orderFolder: order.orderFolder,
              orderFolderName: order.orderFolderName
            };
            const existingSrc = bucket.sources.find(
              (s) => s.exportId === exportId && s.sectionName.toLowerCase() === sectionName.toLowerCase()
            );
            if (existingSrc) {
              existingSrc.quantity += quantity;
            } else {
              bucket.sources.push(source);
            }
          }
        }
        const rows = [...agg.values()].map((row) => {
          return {
            partName: row.partName,
            categoryGroup: row.categoryGroup,
            totalQuantity: row.totalQuantity,
            dimension: [...row._dims].sort(compareSpecDimension).join(" / "),
            sources: row.sources.sort(
              (a, b) => a.assemblyDisplayName.localeCompare(b.assemblyDisplayName, "zh-CN") || a.sectionName.localeCompare(b.sectionName, "zh-CN")
            )
          };
        });
        rows.sort(
          (a, b) => productionCategoryRank(a.categoryGroup) - productionCategoryRank(b.categoryGroup) || compareSpecDimension(a.dimension, b.dimension) || a.partName.localeCompare(b.partName, "zh-CN")
        );
        const scopedIncomplete = db.exec(
          `SELECT e.id, e.assembly_path, e.excel_path FROM bom_exports e
           WHERE lower(e.export_type) = lower('${PART_BOM_EXPORT_TYPE.replace(/'/g, "''")}')
           ${completeFilter}`
        );
        let scopedIncompleteCount = 0;
        if (scopedIncomplete.length) {
          for (const row of scopedIncomplete[0].values) {
            const order = orderFolderMeta(String(row[1] ?? ""), String(row[2] ?? ""));
            if (order.orderFolder) scopedIncompleteCount += 1;
          }
        }
        return {
          success: true,
          message: rows.length > 0 ? `未完成订单表 ${scopedIncompleteCount} 张，汇总 ${rows.length} 种零件` : scopedIncompleteCount > 0 ? "未完成订单表中尚无零件明细" : "没有未完成且带订单/项目的零件 BOM 表",
          dbPath,
          incompleteExportCount: scopedIncompleteCount,
          rows
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        dbPath,
        incompleteExportCount: 0,
        rows: []
      };
    }
  }
);
ipcMain.handle(
  "bom-workflow:aggregate-incomplete-machines",
  async (_e, payload) => {
    const dbPath = normalizeDbPath(payload == null ? void 0 : payload.dbPath, BOM_WORKFLOW_DEFAULT_DB);
    const keyword = String((payload == null ? void 0 : payload.machineNameKeyword) ?? "").trim().toLowerCase();
    if (!existsSync(dbPath)) {
      return {
        success: true,
        message: "数据库尚不存在",
        dbPath,
        incompleteExportCount: 0,
        rows: []
      };
    }
    try {
      const db = await openBomWorkflowDb(dbPath);
      try {
        const hasComplete = bomWorkflowTableColumnExists(db, "bom_exports", "workflow_complete");
        const hasSection = bomWorkflowColumnExists(db, "section_name");
        if (!hasSection) {
          return {
            success: true,
            message: "数据库尚无目录分页字段，请先从 Excel 刷新零件 BOM",
            dbPath,
            incompleteExportCount: 0,
            rows: []
          };
        }
        const completeFilter = hasComplete ? "AND COALESCE(e.workflow_complete, 0) = 0" : "";
        const detail = db.exec(
          `SELECT e.id, e.assembly_path, e.assembly_display_name, e.excel_path,
                  i.part_name, i.category_group, i.quantity,
                  COALESCE(TRIM(i.dimension), '') AS dimension,
                  COALESCE(TRIM(i.paint_status), '') AS paint_status,
                  COALESCE(TRIM(i.paint_color), '') AS paint_color
           FROM bom_export_items i
           INNER JOIN bom_exports e ON e.id = i.export_id
           WHERE lower(e.export_type) = lower('${PART_BOM_EXPORT_TYPE.replace(/'/g, "''")}')
             ${completeFilter}
             AND TRIM(COALESCE(i.section_name, '')) = '目录'
           ORDER BY i.part_name COLLATE NOCASE, e.id`
        );
        const sourceDetails = [detail].filter(
          (result) => result.length && result[0].values.length
        );
        const agg = /* @__PURE__ */ new Map();
        for (const sourceDetail of sourceDetails) {
          for (const row of sourceDetail[0].values) {
            const v = row;
            const exportId = Number(v[0] ?? 0);
            const assemblyPath = String(v[1] ?? "");
            const assemblyDisplayName = String(v[2] ?? "").trim() || pathLeafNameLocal(assemblyPath);
            const excelPath = String(v[3] ?? "");
            const machineName = String(v[4] ?? "").trim();
            const categoryGroup = String(v[5] ?? "").trim() || "目录";
            const quantity = Number(v[6] ?? 0) || 0;
            const dimension = String(v[7] ?? "").trim();
            const paintStatus = String(v[8] ?? "").trim();
            const paintColor = String(v[9] ?? "").trim();
            if (!machineName || quantity <= 0) continue;
            if (keyword && !machineName.toLowerCase().includes(keyword)) continue;
            const order = orderFolderMeta(assemblyPath, excelPath);
            if (!order.orderFolder) continue;
            const key = machineName.toLowerCase();
            let bucket = agg.get(key);
            if (!bucket) {
              bucket = {
                machineName,
                categoryGroup,
                totalQuantity: 0,
                dimension: "",
                paintStatus: "",
                paintColor: "",
                _dims: /* @__PURE__ */ new Set(),
                _paints: /* @__PURE__ */ new Set(),
                _colors: /* @__PURE__ */ new Set(),
                sources: []
              };
              agg.set(key, bucket);
            }
            bucket.totalQuantity += quantity;
            if (dimension) bucket._dims.add(dimension);
            if (paintStatus) bucket._paints.add(paintStatus);
            if (paintColor) bucket._colors.add(paintColor);
            if (categoryGroup && categoryGroup !== "目录") {
              bucket.categoryGroup = categoryGroup;
            }
            const source = {
              exportId,
              assemblyPath,
              assemblyDisplayName,
              excelPath,
              quantity,
              orderFolder: order.orderFolder,
              orderFolderName: order.orderFolderName,
              categoryGroup,
              dimension,
              paintStatus,
              paintColor
            };
            const existingSrc = bucket.sources.find((s) => s.exportId === exportId);
            if (existingSrc) {
              existingSrc.quantity += quantity;
            } else {
              bucket.sources.push(source);
            }
          }
        }
        const rows = [...agg.values()].map((row) => ({
          machineName: row.machineName,
          categoryGroup: row.categoryGroup,
          totalQuantity: row.totalQuantity,
          dimension: [...row._dims].join(" / "),
          paintStatus: [...row._paints].join(" / "),
          paintColor: [...row._colors].join(" / "),
          sources: row.sources.sort(
            (a, b) => String(a.orderFolderName || "").localeCompare(String(b.orderFolderName || ""), "zh-CN") || a.assemblyDisplayName.localeCompare(b.assemblyDisplayName, "zh-CN")
          )
        }));
        rows.sort((a, b) => a.machineName.localeCompare(b.machineName, "zh-CN"));
        const scopedIncomplete = db.exec(
          `SELECT e.id, e.assembly_path, e.excel_path FROM bom_exports e
           WHERE lower(e.export_type) = lower('${PART_BOM_EXPORT_TYPE.replace(/'/g, "''")}')
           ${completeFilter}`
        );
        let scopedIncompleteCount = 0;
        if (scopedIncomplete.length) {
          for (const row of scopedIncomplete[0].values) {
            const order = orderFolderMeta(String(row[1] ?? ""), String(row[2] ?? ""));
            if (order.orderFolder) scopedIncompleteCount += 1;
          }
        }
        return {
          success: true,
          message: rows.length > 0 ? `未完成订单表 ${scopedIncompleteCount} 张，汇总 ${rows.length} 种整机` : scopedIncompleteCount > 0 ? "未完成订单表中尚无整机分段（零件行无 section_name，且无目录页）" : "没有未完成且带订单/项目的零件 BOM 表",
          dbPath,
          incompleteExportCount: scopedIncompleteCount,
          rows
        };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        dbPath,
        incompleteExportCount: 0,
        rows: []
      };
    }
  }
);
function swPluginBridgePostUrl() {
  const raw = String(process.env.SW_PLUGIN_BRIDGE_URL ?? "").trim();
  const base = (raw || "http://127.0.0.1:8789").replace(/\/$/, "");
  return `${base}/`;
}
function swPluginHttpBase() {
  return swPluginBridgePostUrl().replace(/\/$/, "");
}
function localDateKeyFromDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function yesterdayDateKey(now = /* @__PURE__ */ new Date()) {
  const d = new Date(now);
  d.setDate(d.getDate() - 1);
  return localDateKeyFromDate(d);
}
function todayDateKey(now = /* @__PURE__ */ new Date()) {
  return localDateKeyFromDate(now);
}
function buildReviewPeriodLabel(reviewDate, includeToday) {
  const today = todayDateKey();
  if (includeToday && reviewDate !== today) {
    return `${reviewDate} ~ ${today}`;
  }
  return reviewDate;
}
function buildSqlDateRangeWhere(column, reviewDate, includeToday, useLocaltime = false) {
  const safeStart = reviewDate.replace(/'/g, "''");
  const today = todayDateKey();
  const endDate = includeToday ? today : reviewDate;
  const safeEnd = endDate.replace(/'/g, "''");
  const col = useLocaltime ? `date(${column}, 'localtime')` : `date(${column})`;
  if (reviewDate === endDate) {
    return `${col} = date('${safeStart}')`;
  }
  return `${col} >= date('${safeStart}') AND ${col} <= date('${safeEnd}')`;
}
function dayRangeMs(dateKey) {
  const parts = dateKey.split("-").map((x) => Number(x));
  const y = parts[0] ?? 1970;
  const m = parts[1] ?? 1;
  const day = parts[2] ?? 1;
  const start = new Date(y, m - 1, day, 0, 0, 0, 0);
  const end = new Date(y, m - 1, day + 1, 0, 0, 0, 0);
  return { startMs: start.getTime(), endMs: end.getTime() };
}
function dateKeyOffset(dateKey, deltaDays) {
  const { startMs } = dayRangeMs(dateKey);
  const d = new Date(startMs);
  d.setDate(d.getDate() + deltaDays);
  return localDateKeyFromDate(d);
}
async function openTodoTasksDb(dbPath) {
  const SQL = await loadSqlJs();
  await ensureParentDir(dbPath);
  let db;
  if (existsSync(dbPath)) {
    const buffer = await fs.readFile(dbPath);
    db = new SQL.Database(buffer);
  } else {
    db = new SQL.Database();
  }
  db.run(`
    CREATE TABLE IF NOT EXISTS todo_tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      image_data_url TEXT,
      completed INTEGER NOT NULL DEFAULT 0,
      created_at_ms INTEGER NOT NULL,
      completed_at_ms INTEGER,
      updated_at_ms INTEGER NOT NULL
    )`);
  try {
    db.run("ALTER TABLE todo_tasks ADD COLUMN awaiting_confirm INTEGER NOT NULL DEFAULT 0");
  } catch {
  }
  db.run(
    "CREATE INDEX IF NOT EXISTS idx_todo_created_at_ms ON todo_tasks(created_at_ms)"
  );
  return db;
}
function mapTodoTaskDbRow(values) {
  return {
    id: String(values[0] ?? ""),
    title: String(values[1] ?? ""),
    note: String(values[2] ?? ""),
    imageDataUrl: values[3] == null || values[3] === "" ? void 0 : String(values[3]),
    completed: Number(values[4] ?? 0) !== 0,
    awaitingConfirm: Number(values[7] ?? 0) !== 0,
    createdAt: Number(values[5] ?? 0),
    completedAt: values[6] == null || values[6] === "" ? void 0 : Number(values[6])
  };
}
function listTodoTasksFromDb(db) {
  const result = db.exec(`
    SELECT id, title, note, image_data_url, completed, created_at_ms, completed_at_ms, awaiting_confirm
    FROM todo_tasks
    ORDER BY completed ASC, created_at_ms DESC`);
  if (!result.length || !result[0].values.length) {
    return [];
  }
  return result[0].values.map((row) => mapTodoTaskDbRow(row));
}
function replaceTodoTasksInDb(db, tasks) {
  db.run("DELETE FROM todo_tasks");
  const now = Date.now();
  for (const task of tasks) {
    const id = String(task.id ?? "").replace(/'/g, "''");
    if (!id) continue;
    const title = String(task.title ?? "").replace(/'/g, "''");
    const note = String(task.note ?? "").replace(/'/g, "''");
    const image = task.imageDataUrl && task.imageDataUrl.length > 0 ? `'${String(task.imageDataUrl).replace(/'/g, "''")}'` : "NULL";
    const completed = task.completed ? 1 : 0;
    const awaitingConfirm = task.awaitingConfirm ? 1 : 0;
    const createdAt = Math.floor(Number(task.createdAt) || now);
    const completedAt = task.completedAt != null && Number.isFinite(task.completedAt) ? String(Math.floor(Number(task.completedAt))) : "NULL";
    const updatedAt = now;
    db.run(`
      INSERT INTO todo_tasks (
        id, title, note, image_data_url, completed, created_at_ms, completed_at_ms, updated_at_ms, awaiting_confirm
      ) VALUES (
        '${id}', '${title}', '${note}', ${image}, ${completed}, ${createdAt}, ${completedAt}, ${updatedAt}, ${awaitingConfirm}
      )`);
  }
}
async function openTopologyLabelsDb(dbPath) {
  if (!existsSync(dbPath)) {
    return null;
  }
  const SQL = await loadSqlJs();
  const buffer = await fs.readFile(dbPath);
  return new SQL.Database(buffer);
}
ipcMain.handle("todo-tasks:list", async (_e, payload) => {
  const dbPath = resolveSafePath(String((payload == null ? void 0 : payload.dbPath) ?? TODO_TASKS_DEFAULT_DB));
  try {
    const db = await openTodoTasksDb(dbPath);
    try {
      const tasks = listTodoTasksFromDb(db);
      return { success: true, message: `共 ${tasks.length} 项`, dbPath, tasks };
    } finally {
      db.close();
    }
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      dbPath,
      tasks: []
    };
  }
});
ipcMain.handle(
  "todo-tasks:save-all",
  async (_e, payload) => {
    const dbPath = resolveSafePath(String((payload == null ? void 0 : payload.dbPath) ?? TODO_TASKS_DEFAULT_DB));
    const rawTasks = Array.isArray(payload == null ? void 0 : payload.tasks) ? payload.tasks : [];
    const tasks = rawTasks.map((item) => {
      if (!item || typeof item !== "object") return null;
      const t = item;
      const id = typeof t.id === "string" ? t.id.trim() : "";
      const title = typeof t.title === "string" ? t.title.trim() : "";
      if (!id || !title) return null;
      return {
        id,
        title,
        note: typeof t.note === "string" ? t.note : "",
        imageDataUrl: typeof t.imageDataUrl === "string" && t.imageDataUrl.length > 0 ? t.imageDataUrl : void 0,
        completed: Boolean(t.completed),
        awaitingConfirm: Boolean(t.awaitingConfirm),
        createdAt: typeof t.createdAt === "number" && Number.isFinite(t.createdAt) ? t.createdAt : Date.now(),
        completedAt: typeof t.completedAt === "number" && Number.isFinite(t.completedAt) ? t.completedAt : void 0
      };
    }).filter((t) => t != null);
    try {
      const db = await openTodoTasksDb(dbPath);
      try {
        replaceTodoTasksInDb(db, tasks);
        await persistSqliteDatabase(db, dbPath);
        return { success: true, message: `已保存 ${tasks.length} 项`, dbPath };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        dbPath
      };
    }
  }
);
async function openExtraPartItemsDb(dbPath) {
  const SQL = await loadSqlJs();
  await ensureParentDir(dbPath);
  let db;
  if (existsSync(dbPath)) {
    const buffer = await fs.readFile(dbPath);
    db = new SQL.Database(buffer);
  } else {
    db = new SQL.Database();
  }
  db.run(`
    CREATE TABLE IF NOT EXISTS extra_part_items (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      qty REAL NOT NULL DEFAULT 1,
      note TEXT NOT NULL DEFAULT '',
      image_data_url TEXT,
      completed INTEGER NOT NULL DEFAULT 0,
      created_at_ms INTEGER NOT NULL,
      completed_at_ms INTEGER,
      updated_at_ms INTEGER NOT NULL
    )`);
  db.run(
    "CREATE INDEX IF NOT EXISTS idx_extra_part_created_at_ms ON extra_part_items(created_at_ms)"
  );
  return db;
}
function mapExtraPartItemDbRow(values) {
  return {
    id: String(values[0] ?? ""),
    title: String(values[1] ?? ""),
    qty: Number(values[2] ?? 1) || 0,
    note: String(values[3] ?? ""),
    imageDataUrl: values[4] == null || values[4] === "" ? void 0 : String(values[4]),
    completed: Number(values[5] ?? 0) !== 0,
    createdAt: Number(values[6] ?? 0),
    completedAt: values[7] == null || values[7] === "" ? void 0 : Number(values[7])
  };
}
function listExtraPartItemsFromDb(db) {
  const result = db.exec(`
    SELECT id, title, qty, note, image_data_url, completed, created_at_ms, completed_at_ms
    FROM extra_part_items
    ORDER BY completed ASC, created_at_ms DESC`);
  if (!result.length || !result[0].values.length) {
    return [];
  }
  return result[0].values.map((row) => mapExtraPartItemDbRow(row));
}
function replaceExtraPartItemsInDb(db, items) {
  db.run("DELETE FROM extra_part_items");
  const now = Date.now();
  for (const item of items) {
    const id = String(item.id ?? "").replace(/'/g, "''");
    if (!id) continue;
    const title = String(item.title ?? "").replace(/'/g, "''");
    const qty = Number(item.qty) > 0 ? Number(item.qty) : 1;
    const note = String(item.note ?? "").replace(/'/g, "''");
    const image = item.imageDataUrl && item.imageDataUrl.length > 0 ? `'${String(item.imageDataUrl).replace(/'/g, "''")}'` : "NULL";
    const completed = item.completed ? 1 : 0;
    const createdAt = Math.floor(Number(item.createdAt) || now);
    const completedAt = item.completedAt != null && Number.isFinite(item.completedAt) ? String(Math.floor(Number(item.completedAt))) : "NULL";
    const updatedAt = now;
    db.run(`
      INSERT INTO extra_part_items (
        id, title, qty, note, image_data_url, completed, created_at_ms, completed_at_ms, updated_at_ms
      ) VALUES (
        '${id}', '${title}', ${qty}, '${note}', ${image}, ${completed}, ${createdAt}, ${completedAt}, ${updatedAt}
      )`);
  }
}
ipcMain.handle("extra-part-items:list", async (_e, payload) => {
  const dbPath = resolveSafePath(String((payload == null ? void 0 : payload.dbPath) ?? EXTRA_PART_ITEMS_DEFAULT_DB));
  try {
    const db = await openExtraPartItemsDb(dbPath);
    try {
      const items = listExtraPartItemsFromDb(db);
      return { success: true, message: `共 ${items.length} 项`, dbPath, items };
    } finally {
      db.close();
    }
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      dbPath,
      items: []
    };
  }
});
ipcMain.handle(
  "extra-part-items:save-all",
  async (_e, payload) => {
    const dbPath = resolveSafePath(String((payload == null ? void 0 : payload.dbPath) ?? EXTRA_PART_ITEMS_DEFAULT_DB));
    const rawItems = Array.isArray(payload == null ? void 0 : payload.items) ? payload.items : [];
    const items = rawItems.map((item) => {
      if (!item || typeof item !== "object") return null;
      const t = item;
      const id = typeof t.id === "string" ? t.id.trim() : "";
      const title = typeof t.title === "string" ? t.title.trim() : "";
      if (!id || !title) return null;
      const qty = Number(t.qty);
      return {
        id,
        title,
        qty: Number.isFinite(qty) && qty > 0 ? qty : 1,
        note: typeof t.note === "string" ? t.note : "",
        imageDataUrl: typeof t.imageDataUrl === "string" && t.imageDataUrl.length > 0 ? t.imageDataUrl : void 0,
        completed: Boolean(t.completed),
        createdAt: typeof t.createdAt === "number" && Number.isFinite(t.createdAt) ? t.createdAt : Date.now(),
        completedAt: typeof t.completedAt === "number" && Number.isFinite(t.completedAt) ? t.completedAt : void 0
      };
    }).filter((t) => t != null);
    try {
      const db = await openExtraPartItemsDb(dbPath);
      try {
        replaceExtraPartItemsInDb(db, items);
        await persistSqliteDatabase(db, dbPath);
        return { success: true, message: `已保存 ${items.length} 项`, dbPath };
      } finally {
        db.close();
      }
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        dbPath
      };
    }
  }
);
ipcMain.handle(
  "yesterday-review:collect",
  async (_e, payload) => {
    const includeToday = (payload == null ? void 0 : payload.includeToday) !== false;
    const reviewDate = String((payload == null ? void 0 : payload.dateKey) ?? yesterdayDateKey()).trim();
    const throughDate = includeToday ? todayDateKey() : reviewDate;
    const reviewPeriodLabel = buildReviewPeriodLabel(reviewDate, includeToday);
    const todoEndMs = dayRangeMs(throughDate).endMs;
    const todoWindowStartDate = dateKeyOffset(
      throughDate,
      -4
    );
    const todoWindowStartMs = dayRangeMs(todoWindowStartDate).startMs;
    const todoDbPath = resolveSafePath(String((payload == null ? void 0 : payload.todoDbPath) ?? TODO_TASKS_DEFAULT_DB));
    const partDrawingDbPath = resolveSafePath(
      String((payload == null ? void 0 : payload.partDrawingDbPath) ?? PART_DRAWING_DIMENSION_DEFAULT_DB)
    );
    const topologyDbPath = resolveSafePath(
      String((payload == null ? void 0 : payload.topologyDbPath) ?? TOPOLOGY_LABELS_DEFAULT_DB)
    );
    const bomWorkflowDbPath = resolveSafePath(
      String((payload == null ? void 0 : payload.bomWorkflowDbPath) ?? BOM_WORKFLOW_DEFAULT_DB)
    );
    const newPartDrawingRows = [];
    const newTopologyParts = [];
    const newTodoTasks = [];
    const newWorkflowStatusChanges = [];
    try {
      if (existsSync(partDrawingDbPath)) {
        const db = await openPartDrawingDimensionDb(partDrawingDbPath);
        try {
          const hasAssemblyPath = partDrawingDbColumnExists(db, "assembly_path");
          const hasPartPathCol = partDrawingDbColumnExists(db, "part_path");
          const selectCols = buildPartDrawingRecentSelectCols(
            hasAssemblyPath,
            partDrawingDbColumnExists(db, "thickness_mm"),
            partDrawingDbColumnExists(db, "material_display"),
            partDrawingDbColumnExists(db, "is_cut"),
            hasPartPathCol
          );
          const sql = `SELECT ${selectCols}
            FROM part_drawing_dimensions
            WHERE ${buildSqlDateRangeWhere("created_at", reviewDate, includeToday)}
            ORDER BY created_at DESC, id DESC
            LIMIT 500`;
          const result = db.exec(sql);
          if (result.length > 0 && result[0].values.length > 0) {
            for (const values of result[0].values) {
              const byName = {};
              const names = selectCols.split(",").map((s) => s.trim());
              names.forEach((name, idx) => {
                byName[name] = values[idx];
              });
              const filePath = String(byName.file_path ?? "");
              const partPath = byName.part_path == null ? "" : String(byName.part_path);
              const assemblyPath = byName.assembly_path == null ? "" : String(byName.assembly_path);
              const scopePath = partPath || filePath;
              if (!isOrderScopedPartPaths(scopePath, assemblyPath)) {
                continue;
              }
              const orderFolder = resolveOrderFolderForPartPaths(scopePath, assemblyPath);
              if (!orderFolder) {
                continue;
              }
              newPartDrawingRows.push({
                partName: String(byName.part_name ?? ""),
                filePath,
                orderFolder,
                category: String(byName.category ?? ""),
                specDimension: String(byName.spec_dimension ?? ""),
                source: String(byName.source ?? ""),
                createdAt: String(byName.created_at ?? "")
              });
            }
          }
        } finally {
          db.close();
        }
      }
      const topologyDb = await openTopologyLabelsDb(topologyDbPath);
      if (topologyDb) {
        try {
          const sql = `SELECT part_name, file_path, datetime(created_at, 'localtime') AS created_at
            FROM parts
            WHERE ${buildSqlDateRangeWhere("created_at", reviewDate, includeToday, true)}
            ORDER BY datetime(created_at, 'localtime') DESC, id DESC
            LIMIT 500`;
          const result = topologyDb.exec(sql);
          if (result.length > 0 && result[0].values.length > 0) {
            for (const values of result[0].values) {
              const row = values;
              const filePath = String(row[1] ?? "");
              if (!isOrderScopedAbsolutePath(filePath)) {
                continue;
              }
              const orderFolder = resolveOrderFolderFromAbsolutePath(filePath);
              if (!orderFolder) {
                continue;
              }
              newTopologyParts.push({
                partName: String(row[0] ?? ""),
                filePath,
                orderFolder,
                createdAt: String(row[2] ?? "")
              });
            }
          }
        } finally {
          topologyDb.close();
        }
      }
      const todoDb = await openTodoTasksDb(todoDbPath);
      try {
        const allTasks = listTodoTasksFromDb(todoDb);
        for (const task of allTasks) {
          if (!task.completed && task.createdAt >= todoWindowStartMs && task.createdAt < todoEndMs) {
            newTodoTasks.push(task);
          }
        }
      } finally {
        todoDb.close();
      }
      if (existsSync(bomWorkflowDbPath)) {
        const db = await openBomWorkflowDb(bomWorkflowDbPath);
        try {
          const sql = `SELECT e.excel_path, l.part_name, l.category_group, l.production_status, l.changed_at
            FROM bom_export_item_status_log l
            INNER JOIN bom_exports e ON e.id = l.export_id
            WHERE ${buildSqlDateRangeWhere("l.changed_at", reviewDate, includeToday)}
            ORDER BY l.changed_at DESC, l.id DESC
            LIMIT 500`;
          const result = db.exec(sql);
          if (result.length > 0 && result[0].values.length > 0) {
            for (const values of result[0].values) {
              const row = values;
              const excelPath = String(row[0] ?? "").trim();
              const orderFolder = excelPath ? path.dirname(excelPath) : "";
              if (!orderFolder || !isOrderScopedAbsolutePath(orderFolder)) {
                continue;
              }
              newWorkflowStatusChanges.push({
                orderFolder,
                partName: String(row[1] ?? ""),
                categoryGroup: String(row[2] ?? ""),
                productionStatus: String(row[3] ?? ""),
                changedAt: String(row[4] ?? "")
              });
            }
          }
        } finally {
          db.close();
        }
      }
      return {
        success: true,
        message: "ok",
        reviewDate,
        throughDate,
        reviewPeriodLabel,
        includeToday,
        newPartDrawingRows,
        newTopologyParts,
        newTodoTasks,
        newWorkflowStatusChanges
      };
    } catch (e) {
      return {
        success: false,
        message: e instanceof Error ? e.message : String(e),
        reviewDate,
        throughDate,
        reviewPeriodLabel,
        includeToday,
        newPartDrawingRows,
        newTopologyParts,
        newTodoTasks,
        newWorkflowStatusChanges
      };
    }
  }
);
ipcMain.handle("window:focusRenderer", (event) => {
  refocusRendererFromIpc(event);
});
ipcMain.handle("window:adjustWidth", (_event, deltaWidth) => {
  const targetWin = mainWindow;
  if (!targetWin || targetWin.isDestroyed()) return;
  if (targetWin.isMaximized()) return;
  const dw = Number(deltaWidth);
  if (!Number.isFinite(dw) || dw === 0) return;
  const bounds = targetWin.getBounds();
  const display = screen.getDisplayMatching(bounds);
  const maxW = display.workAreaSize.width;
  let newWidth = bounds.width + Math.round(dw);
  if (newWidth > maxW) newWidth = maxW;
  if (newWidth < 200) newWidth = 200;
  targetWin.setBounds({
    x: bounds.x,
    y: bounds.y,
    width: newWidth,
    height: bounds.height
  });
});
ipcMain.handle("window:getAlwaysOnTop", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
  if (!win || win.isDestroyed()) return false;
  return win.isAlwaysOnTop();
});
ipcMain.handle("window:setAlwaysOnTop", (event, on) => {
  const win = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
  if (!win || win.isDestroyed()) return false;
  win.setAlwaysOnTop(Boolean(on));
  return win.isAlwaysOnTop();
});
ipcMain.handle("window:openDetached", (_e, payload) => {
  if (typeof payload === "string") {
    openDetachedWindow(payload);
    return;
  }
  const o = payload && typeof payload === "object" ? payload : {};
  const tab = String(o.tab ?? "");
  const extraQuery = {};
  if (o.autoReview === true || o.autoReview === "1") {
    extraQuery.autoReview = "1";
  }
  fillDetachedHallExtraQuery(o, extraQuery);
  const mode = parseDetachedWindowMode(o.mode);
  openDetachedWindow(tab, extraQuery, void 0, mode ? { mode } : void 0);
});
ipcMain.handle("window:openDetachedPopup", (_e, _payload) => {
  const o = _payload && typeof _payload === "object" ? _payload : {};
  const tab = String(o.tab ?? "");
  if (!isRootTab(tab)) {
    return;
  }
  const extraQuery = {};
  if (o.autoReview === true || o.autoReview === "1") {
    extraQuery.autoReview = "1";
  }
  if (o.mini === true || o.mini === "1") {
    extraQuery.mini = "1";
  }
  fillDetachedHallExtraQuery(o, extraQuery);
  openDetachedPopup(tab, extraQuery);
});
ipcMain.handle("window:setDetachedOrbMode", (event, _payload) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) {
    return null;
  }
  const meta = detachedWindowMeta.get(win.id);
  if ((meta == null ? void 0 : meta.mode) === "float") {
    openDetachedPopup(meta.initialTab, meta.extraQuery);
  }
  return win.getBounds();
});
ipcMain.handle("window:getDetachedBounds", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) {
    return null;
  }
  const bounds = win.getBounds();
  return normalizeDetachedBounds(bounds) ?? bounds;
});
ipcMain.handle("window:moveDetachedBy", (event, deltaX, deltaY) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) {
    return;
  }
  const dx = Number(deltaX);
  const dy = Number(deltaY);
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || dx === 0 && dy === 0) {
    return;
  }
  const bounds = win.getBounds();
  const next = {
    x: Math.round(bounds.x + dx),
    y: Math.round(bounds.y + dy),
    width: bounds.width,
    height: bounds.height
  };
  win.setBounds(next);
  const meta = detachedWindowMeta.get(win.id);
  if ((meta == null ? void 0 : meta.mode) === "float") {
    rememberDetachedOrbPosition(win, next);
    persistDetachedWindowsSession();
  }
});
ipcMain.handle("window:getDetachedStatus", (_event, tabRaw) => {
  const tab = String(tabRaw ?? "").trim();
  if (!isRootTab(tab)) {
    return { open: false };
  }
  return getDetachedWindowStatusForTab(tab);
});
ipcMain.handle("window:closeDetached", (_event, tabRaw) => {
  const tab = String(tabRaw ?? "").trim();
  if (!isRootTab(tab)) {
    return;
  }
  closeDetachedWindowForTab(tab);
});
ipcMain.handle("window:closeCurrentDetached", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) {
    return;
  }
  const meta = detachedWindowMeta.get(win.id);
  win.close();
  if (meta) {
    broadcastDetachedWindowStatus(meta.initialTab);
  }
});
ipcMain.handle("sw-toolbar:drain", async () => {
  if (process.platform !== "win32") {
    return [];
  }
  const url = `${swPluginHttpBase()}/api/sw-command-drain`;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 15e3);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: ac.signal
    });
    if (!res.ok) {
      return [];
    }
    const data = await res.json();
    return Array.isArray(data.names) ? data.names.map((x) => String(x)) : [];
  } catch {
    return [];
  } finally {
    clearTimeout(t);
  }
});
function ptoolsBridgePostUrl() {
  const raw = String(process.env.PTOOLS_BRIDGE_URL ?? "").trim();
  const base = (raw || "http://127.0.0.1:8790").replace(/\/$/, "");
  return `${base}/`;
}
function cadPluginBridgePostUrl() {
  const raw = String(process.env.CAD_BRIDGE_URL ?? "").trim();
  const base = (raw || "http://127.0.0.1:8792").replace(/\/$/, "");
  return `${base}/`;
}
let ensureBridgeMod = null;
async function loadEnsureBridgeModule() {
  if (!ensureBridgeMod) {
    const modUrl = pathToFileURL(
      path.join(path.dirname(fileURLToPath(import.meta.url)), "../server/ensurePluginBridge.mjs")
    ).href;
    ensureBridgeMod = await import(modUrl);
  }
  return ensureBridgeMod;
}
let swBridgeEnsureOkUntilMs = 0;
const SW_BRIDGE_ENSURE_TTL_MS = 3e4;
async function ensureSwBridgeForIpc() {
  if (process.platform !== "win32") return { ok: true };
  const now = Date.now();
  if (swBridgeEnsureOkUntilMs > now) {
    return { ok: true };
  }
  const mod = await loadEnsureBridgeModule();
  const result = await mod.ensureSwBridge({
    bridgeUrl: swPluginBridgePostUrl().replace(/\/$/, "")
  });
  if (result.ok) {
    swBridgeEnsureOkUntilMs = now + SW_BRIDGE_ENSURE_TTL_MS;
  } else {
    swBridgeEnsureOkUntilMs = now + 2e3;
  }
  return result;
}
async function ensureCadBridgeForIpc() {
  if (process.platform !== "win32") return { ok: true };
  const mod = await loadEnsureBridgeModule();
  return mod.ensureCadBridge({
    bridgeUrl: cadPluginBridgePostUrl().replace(/\/$/, "")
  });
}
ipcMain.handle("cad-bridge:request", async (_e, body) => {
  if (process.platform !== "win32") {
    return {
      success: false,
      message: "CAD 命令桥接仅在 Windows 上可用。"
    };
  }
  const ensured = await ensureCadBridgeForIpc();
  if (!ensured.ok) {
    return {
      success: false,
      message: ensured.message || "AutoCAD 桥不可用"
    };
  }
  const url = cadPluginBridgePostUrl();
  const payload = JSON.stringify(body ?? {});
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 18e4);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(payload, "utf8"))
      },
      body: payload,
      signal: ac.signal
    });
    const data = await res.json();
    if (!res.ok) {
      const msg = typeof data.message === "string" && data.message ? data.message : `HTTP ${res.status}`;
      return { success: false, message: msg };
    }
    return data;
  } catch (e) {
    const target = cadPluginBridgePostUrl();
    const msg = e instanceof Error ? e.name === "AbortError" ? `CAD 命令桥接超时(${target}):请确认 AutoCAD 已启动且已 NETLOAD cad_plugin。` : `无法连接 ${target}:${e.message}。请 NETLOAD cad_plugin;若改端口请设 CAD_BRIDGE_URL。` : String(e);
    return { success: false, message: msg };
  } finally {
    clearTimeout(t);
  }
});
ipcMain.handle("ptools-bridge:request", async (_e, body) => {
  const url = ptoolsBridgePostUrl();
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 6e5);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal: ac.signal
    });
    const data = await res.json();
    if (!res.ok) {
      const msg = typeof data.message === "string" && data.message ? data.message : `HTTP ${res.status}`;
      return { success: false, message: msg };
    }
    return data;
  } catch (e) {
    const msg = e instanceof Error ? e.name === "AbortError" ? "ptools 命令桥接超时:请确认已运行 python -m ptools.command_bridge_server。" : e.message : String(e);
    return { success: false, message: msg };
  } finally {
    clearTimeout(t);
  }
});
ipcMain.handle("ptools-bridge:start", async () => {
  if (process.platform !== "win32") {
    return {
      success: false,
      message: "ptools 命令桥启动当前仅在 Windows 上可用。"
    };
  }
  const mod = await loadEnsureBridgeModule();
  const result = await mod.ensurePtoolsBridge({
    bridgeUrl: ptoolsBridgePostUrl().replace(/\/$/, "")
  });
  if (result.ok) {
    return {
      success: true,
      message: result.launched ? "ptools 命令桥已启动并就绪(8790)。" : "ptools 命令桥已在运行。"
    };
  }
  return {
    success: false,
    message: result.message || "ptools 命令桥启动失败。请确认 my_python/.venv 已创建(setup_venv.ps1)。"
  };
});
ipcMain.handle(
  "git-push-schedule:get-status",
  () => buildGitPushScheduleStatus()
);
ipcMain.handle(
  "git-push-schedule:set-config",
  async (_e, patch) => updateGitPushScheduleConfig(patch)
);
ipcMain.handle(
  "git-push-schedule:trigger-now",
  async (_e, commitMessage, opts) => triggerGitPushNowFromUi(
    typeof commitMessage === "string" ? commitMessage : void 0,
    opts && typeof opts === "object" && opts.shutdownAfter === true ? { shutdownAfter: true } : void 0
  )
);
ipcMain.handle("system:shutdown-cancel", async () => cancelWindowsShutdown());
ipcMain.handle("desktop-shell:get-state", () => buildDesktopShellState());
ipcMain.handle(
  "desktop-shell:set-native-taskbar",
  async (_e, hidden) => setNativeTaskbarHidden(hidden === true)
);
ipcMain.handle("desktop-shell:toggle-main", () => toggleMainWindow());
ipcMain.handle("desktop-shell:toggle-menu", () => {
  togglePageMenu();
});
const DESKTOP_SUBTITLE_PORT = 8795;
function desktopSubtitleScriptPath() {
  const candidates = [
    path.resolve(__dirname$1, "../../desktop_subtitle.py"),
    path.resolve(__dirname$1, "../../../desktop_subtitle.py"),
    "C:\\code\\code\\desktop_subtitle.py"
  ];
  return candidates.find((item) => existsSync(item)) ?? candidates[0];
}
function pushDesktopSubtitle(text) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: "127.0.0.1", port: DESKTOP_SUBTITLE_PORT });
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      sock.removeAllListeners();
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(1e3);
    sock.once("connect", () => {
      sock.end(Buffer.from(text, "utf8"), () => done(true));
    });
    sock.once("timeout", () => done(false));
    sock.once("error", () => done(false));
  });
}
function launchDesktopSubtitle(preview) {
  const script = desktopSubtitleScriptPath();
  if (!existsSync(script)) return Promise.resolve(`找不到字幕脚本：${script}`);
  const exes = process.platform === "win32" ? ["pythonw", "pyw", "python"] : ["python3", "python"];
  const tryOne = (exe) => new Promise((resolve) => {
    const child = spawn(exe, [script, preview], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: { ...process.env, KIRA_SUBTITLE_PORT: String(DESKTOP_SUBTITLE_PORT) }
    });
    child.once("error", () => resolve("next"));
    child.once("spawn", () => {
      child.unref();
      resolve(null);
    });
  });
  return (async () => {
    for (const exe of exes) {
      const err = await tryOne(exe);
      if (err === null) return null;
    }
    return "拉不起桌面字幕：本机没有 pythonw / pyw / python";
  })();
}
async function showDesktopSubtitle(text) {
  const body = text.replace(/\s+/g, " ").trim();
  if (!body) return { success: false, message: "字幕内容为空" };
  if (await pushDesktopSubtitle(body)) return { success: true, message: "" };
  const preview = body.length > 1500 ? `${body.slice(0, 1500)}…` : body;
  const launchError = await launchDesktopSubtitle(preview);
  if (launchError) return { success: false, message: launchError };
  if (body.length > 1500) {
    for (let i = 0; i < 25; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (await pushDesktopSubtitle(body)) break;
    }
  }
  return { success: true, message: "" };
}
ipcMain.handle(
  "desktop-shell:show-subtitle",
  (_e, text) => showDesktopSubtitle(typeof text === "string" ? text : "")
);
ipcMain.handle("desktop-shell:open-page", async (_e, tab) => {
  const initialTab = typeof tab === "string" ? tab : "";
  if (!initialTab) return openAppInBrowser({});
  return openAppInBrowser({ initialTab });
});
ipcMain.handle("desktop-shell:list-shortcuts", () => listTaskbarShortcuts());
ipcMain.handle(
  "desktop-shell:launch-shortcut",
  (_e, lnkPath) => launchTaskbarShortcut(typeof lnkPath === "string" ? lnkPath : "")
);
ipcMain.handle("desktop-shell:list-windows", () => listOpenTaskbarWindows());
ipcMain.handle("desktop-shell:list-tray-icons", () => listTrayIcons());
ipcMain.handle(
  "desktop-shell:click-tray-icon",
  (_e, id) => clickTrayIcon(typeof id === "string" ? id : "")
);
async function readTaskbarBattery() {
  if (process.platform !== "win32") return null;
  try {
    const line = (await sendWindowCommand("battery")).trim();
    const parts = line.split(/\s+/);
    if (parts.length < 3) return null;
    const percent = Number(parts[0]);
    if (!Number.isInteger(percent) || percent < 0 || percent > 100) return null;
    return { percent, ac: parts[1] === "1", charging: parts[2] === "1" };
  } catch {
    return null;
  }
}
ipcMain.handle("desktop-shell:battery", () => readTaskbarBattery());
function parseTaskbarVolume(line) {
  const parts = line.trim().split(/\s+/);
  if (parts.length < 2 || parts[0] === "none" || parts[0] === "err") return null;
  const percent = Number(parts[0]);
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) return null;
  return { percent, muted: parts[1] === "1" };
}
async function readTaskbarVolume() {
  if (process.platform !== "win32") return null;
  try {
    return parseTaskbarVolume(await sendWindowCommand("vol"));
  } catch {
    return null;
  }
}
async function writeTaskbarVolume(percent) {
  if (process.platform !== "win32") return null;
  const next = Math.max(0, Math.min(100, Math.round(percent)));
  try {
    return parseTaskbarVolume(await sendWindowCommand(`volset ${next}`));
  } catch {
    return null;
  }
}
async function toggleTaskbarMute() {
  if (process.platform !== "win32") return null;
  try {
    return parseTaskbarVolume(await sendWindowCommand("volmute"));
  } catch {
    return null;
  }
}
ipcMain.handle("desktop-shell:volume", () => readTaskbarVolume());
ipcMain.handle(
  "desktop-shell:volume-set",
  (_e, percent) => writeTaskbarVolume(typeof percent === "number" ? percent : Number(percent))
);
ipcMain.handle("desktop-shell:volume-mute", () => toggleTaskbarMute());
ipcMain.handle(
  "desktop-shell:toggle-window",
  (_e, hwnd) => toggleTaskbarWindow(typeof hwnd === "string" ? hwnd : "")
);
ipcMain.handle("desktop-shell:toggle-keyboard", () => toggleTouchKeyboard());
ipcMain.handle("desktop-shell:toggle-touchpad", () => toggleVirtualTouchpad());
ipcMain.on("desktop-shell:touchpad-input", (event, payload) => {
  if (!touchpadWin || touchpadWin.isDestroyed() || event.sender !== touchpadWin.webContents) return;
  applyTouchpadInput(payload);
});
ipcMain.handle("desktop-shell:open-task-manager", () => openTaskManager());
ipcMain.handle("desktop-shell:toggle-volume-popup", () => toggleVolumePopup());
ipcMain.handle("desktop-shell:open-search", () => openWindowsSearch());
ipcMain.handle("desktop-shell:quit", () => {
  isQuitting = true;
  app.quit();
});
ipcMain.handle(
  "desktop-shell:confirm-push-shutdown",
  () => confirmPushThenShutdownFromBar()
);
ipcMain.handle("git-pull:trigger-now", async () => triggerGitPullNowFromUi());
ipcMain.handle("git-behind:check", async () => checkGitBehindStatus());
ipcMain.handle("fleet:collect-heartbeat", async () => collectFleetHeartbeatStatus());
ipcMain.handle(
  "fleet:execute-command",
  async (_e, command) => executeFleetCommand(command)
);
ipcMain.handle("code-sync:get-status", () => buildCodeSyncStatus());
ipcMain.handle(
  "code-sync:set-config",
  async (_e, patch) => setCodeSyncConfig(patch)
);
ipcMain.handle("code-sync:trigger-now", async () => runCodeSync());
ipcMain.handle("code-sync:undo", async (_e, payload) => undoCodeSync(payload));
ipcMain.handle("code-sync:refresh-pending", async () => refreshCodeSyncPendingCount());
async function postSwPluginBridge(body) {
  const url = swPluginBridgePostUrl();
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 6e5);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal: ac.signal
    });
    const data = await res.json();
    if (!res.ok) {
      const msg = typeof data.message === "string" && data.message ? data.message : `HTTP ${res.status}`;
      return { success: false, message: msg };
    }
    swBridgeEnsureOkUntilMs = Date.now() + SW_BRIDGE_ENSURE_TTL_MS;
    return data;
  } catch (e) {
    const msg = e instanceof Error ? e.name === "AbortError" ? "SolidWorks 命令桥接超时:请确认 SolidWorks 已启动且本仓库插件已加载。" : e.message : String(e);
    return { success: false, message: msg };
  } finally {
    clearTimeout(t);
  }
}
ipcMain.handle("sw-bridge:request", async (_e, body) => {
  if (process.platform !== "win32") {
    return {
      success: false,
      message: "SolidWorks 命令桥接仅在 Windows 上可用。"
    };
  }
  const now = Date.now();
  if (swBridgeEnsureOkUntilMs > now) {
    return postSwPluginBridge(body);
  }
  let data = await postSwPluginBridge(body);
  if (data.success !== false || !isSwBridgeConnectionError(data.message)) {
    return data;
  }
  const ensured = await ensureSwBridgeForIpc();
  if (!ensured.ok) {
    return {
      success: false,
      message: ensured.message || data.message || "SolidWorks 桥不可用"
    };
  }
  return postSwPluginBridge(body);
});
function isSwBridgeConnectionError(message) {
  if (typeof message !== "string" || !message.trim()) return true;
  const m = message.toLowerCase();
  return m.includes("econnrefused") || m.includes("fetch failed") || m.includes("network") || m.includes("connect") || m.includes("socket") || m.includes("桥接超时");
}
