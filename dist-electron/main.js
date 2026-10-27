import { app as N, session as Li, ipcMain as S, dialog as tt, shell as te, powerMonitor as ke, BrowserWindow as W, screen as xe, nativeImage as Ln, Tray as Ri, Menu as vi } from "electron";
import { mkdirSync as rn, appendFileSync as nt, existsSync as I, statSync as Yn, readFileSync as Lt, writeFileSync as he, watch as Is, openSync as xs, closeSync as As, unlinkSync as Ds, createReadStream as Ns } from "node:fs";
import Kt from "node:os";
import { execFile as Oi, spawn as ye, execFileSync as $i } from "node:child_process";
import { promisify as Mi } from "node:util";
import _ from "node:fs/promises";
import u from "node:path";
import { fileURLToPath as ks, pathToFileURL as Xn } from "node:url";
import { createRequire as Wi } from "node:module";
import { createServer as Ls } from "node:http";
import Fi from "node:net";
import { createHash as sn, createDecipheriv as Bi } from "node:crypto";
const Ui = 800;
function Rs(t) {
  return t.startsWith("6") || t.startsWith("9") ? `sh${t}` : t.startsWith("4") || t.startsWith("8") ? `bj${t}` : `sz${t}`;
}
function Hi(t) {
  if (!Array.isArray(t) || t.length < 6) return null;
  const [e, n, r, s, o, i] = t, a = {
    date: String(e),
    open: Number(n),
    close: Number(r),
    high: Number(s),
    low: Number(o),
    volume: Number(i)
  };
  return !/^\d{4}-\d{2}-\d{2}$/.test(a.date) || ![a.open, a.close, a.high, a.low, a.volume].every(Number.isFinite) ? null : a;
}
function ji(t) {
  return `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${t},day,,,${Ui},qfq`;
}
function Gi(t, e, n) {
  var h, w;
  const r = Rs(e), s = t.data && !Array.isArray(t.data) ? t.data[r] : void 0, i = ((h = s == null ? void 0 : s.qfqday) != null && h.length ? s.qfqday : (s == null ? void 0 : s.day) ?? []).map(Hi).filter((d) => d !== null), a = (w = s == null ? void 0 : s.qt) == null ? void 0 : w[r], l = (Array.isArray(a) ? String(a[1] ?? "").trim() : "") || n || e;
  return i.length === 0 ? { code: e, name: l, klines: [], error: "没有查到这只股票的行情" } : { code: e, name: l, klines: i };
}
const qi = [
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
], Ki = 120, Rn = /* @__PURE__ */ new Map(), zi = 10 * 60 * 1e3;
function Jn(t) {
  const e = Rn.get(t);
  if (e) {
    if (Date.now() - e.at > zi) {
      Rn.delete(t);
      return;
    }
    return e.value;
  }
}
function Zn(t, e) {
  return Rn.set(t, { at: Date.now(), value: e }), e;
}
function Qn(t) {
  return t.startsWith("6") || t.startsWith("9") ? `SH${t}` : t.startsWith("4") || t.startsWith("8") ? `BJ${t}` : `SZ${t}`;
}
function Vi(t, e) {
  const n = Qn(t);
  return `https://emweb.securities.eastmoney.com/PC_HSF10/NewFinanceAnalysis/ZYZBAjaxNew?type=0&code=${encodeURIComponent(n)}`;
}
function Yi(t, e, n) {
  const r = Qn(t);
  return `https://emweb.securities.eastmoney.com/PC_HSF10/ShareholderResearch/PageSDLTGD?${e ? `code=${encodeURIComponent(r)}&date=${encodeURIComponent(e)}` : `code=${encodeURIComponent(r)}`}`;
}
function Xi(t, e) {
  const n = Qn(t);
  return `https://emweb.securities.eastmoney.com/PC_HSF10/ShareholderResearch/PageAjax?code=${encodeURIComponent(n)}`;
}
function It(t) {
  if (!t) return "";
  const e = String(t).match(/(\d{4}-\d{2}-\d{2})/);
  return e ? e[1] : "";
}
function Ji(t, e) {
  const n = Date.parse(`${t}T00:00:00+08:00`), r = Date.parse(`${e}T00:00:00+08:00`);
  return !Number.isFinite(n) || !Number.isFinite(r) ? Number.POSITIVE_INFINITY : Math.abs(n - r) / 864e5;
}
function Zi(t) {
  if (t == null) return { changeNum: null, increased: !1, raw: "" };
  const e = String(t).trim();
  if (!e) return { changeNum: null, increased: !1, raw: e };
  if (e === "不变" || e === "--" || e === "-") return { changeNum: 0, increased: !1, raw: e };
  if (e.includes("新进") || e === "新进") return { changeNum: null, increased: !0, raw: e };
  const n = Number(e.replace(/,/g, ""));
  return Number.isFinite(n) ? { changeNum: n, increased: n > 0, raw: e } : { changeNum: null, increased: !1, raw: e };
}
function Qi(t) {
  const e = t.trim();
  if (!e) return null;
  for (const n of qi)
    if (n.aliases.some((r) => e.includes(r))) return n.shortName;
  return null;
}
function Br(t) {
  return t.includes("年报");
}
function ea(t) {
  return t.includes("一季报") || t.includes("三季报") || t.includes("中报") || t.includes("季报");
}
function ta(t, e) {
  return t !== null && Number.isFinite(t) ? t > 0 : e !== null && Number.isFinite(e) ? e > 0 : null;
}
function na(t) {
  const e = t, n = Array.isArray(e == null ? void 0 : e.data) ? e.data : [];
  if (n.length === 0)
    return {
      annualProfit: null,
      quarterlyProfit: null,
      annual: null,
      quarterly: null,
      detail: "未拿到主要指标数据",
      error: "未拿到主要指标数据"
    };
  const r = n.map((l) => {
    const h = It(String(l.REPORT_DATE ?? "")), w = String(l.REPORT_TYPE ?? l.REPORT_DATE_NAME ?? ""), d = l.PARENTNETPROFIT === null || l.PARENTNETPROFIT === void 0 || l.PARENTNETPROFIT === "" ? null : Number(l.PARENTNETPROFIT), m = l.EPSJB === null || l.EPSJB === void 0 || l.EPSJB === "" ? null : Number(l.EPSJB), p = d !== null && Number.isFinite(d) ? d : null, g = m !== null && Number.isFinite(m) ? m : null;
    return {
      reportDate: h,
      reportType: w,
      parentNetProfit: p,
      eps: g,
      profitable: ta(p, g)
    };
  }).filter((l) => l.reportDate);
  r.sort((l, h) => l.reportDate < h.reportDate ? 1 : l.reportDate > h.reportDate ? -1 : 0);
  const s = r.find((l) => Br(l.reportType)) ?? null, o = r.find((l) => ea(l.reportType) && !Br(l.reportType)) ?? null, i = (s == null ? void 0 : s.profitable) ?? null, a = (o == null ? void 0 : o.profitable) ?? null, c = [];
  return s ? c.push(
    `年报 ${s.reportDate}（${s.reportType}）净利润=${s.parentNetProfit ?? "—"} EPS=${s.eps ?? "—"} → ${i === !0 ? "盈利" : i === !1 ? "亏损" : "未知"}`
  ) : c.push("未找到年报"), o ? c.push(
    `季报 ${o.reportDate}（${o.reportType}）净利润=${o.parentNetProfit ?? "—"} EPS=${o.eps ?? "—"} → ${a === !0 ? "盈利" : a === !1 ? "亏损" : "未知"}`
  ) : c.push("未找到季报"), {
    annualProfit: i,
    quarterlyProfit: a,
    annual: s,
    quarterly: o,
    detail: c.join("；")
  };
}
function ra(t, e = "") {
  const n = [];
  for (const r of t) {
    const s = String(r.HOLDER_NAME ?? "").trim(), o = Qi(s);
    if (!o) continue;
    const i = Zi(r.HOLD_NUM_CHANGE), a = r.HOLD_NUM, c = a == null || a === "" ? null : Number(a);
    n.push({
      bank: o,
      holderName: s,
      endDate: It(r.END_DATE) || e,
      holdNum: c !== null && Number.isFinite(c) ? c : null,
      changeRaw: i.raw,
      changeNum: i.changeNum,
      increased: i.increased
    });
  }
  return n;
}
function sa(t, e) {
  const n = t.filter(Boolean), r = [];
  for (const i of n) {
    const a = e[i] ?? [];
    r.push(...ra(a, i));
  }
  const s = [...new Set(r.filter((i) => i.increased).map((i) => i.bank))], o = [];
  if (o.push(
    n.length ? `已检查报告期：${n.join("、")}` : "没有可检查的流通股东报告期"
  ), s.length)
    o.push(`近期增持银行：${s.join("、")}`);
  else {
    const i = [...new Set(r.map((a) => a.bank))];
    o.push(
      i.length ? `名单中出现银行但无增持：${i.join("、")}` : "流通股东中未出现关注的大银行"
    );
  }
  return {
    banksAdded: s,
    bankAddedCount: s.length,
    changes: r,
    reportDatesChecked: n,
    detail: o.join("。"),
    error: n.length === 0 ? "没有可检查的流通股东报告期" : void 0
  };
}
function oa(t) {
  const e = [...new Set(t.map(It).filter(Boolean))].sort((s, o) => s < o ? 1 : -1);
  if (e.length === 0) return [];
  const n = e[0], r = [n];
  for (let s = 1; s < e.length; s++)
    if (Ji(n, e[s]) <= Ki) {
      r.push(e[s]);
      break;
    }
  return r;
}
function ia(t, e) {
  const n = t.annualProfit === !0, r = t.quarterlyProfit === !0, s = e.bankAddedCount >= 1, o = n && r && s, i = [];
  return t.annualProfit !== !0 && i.push(t.annualProfit === !1 ? "年报未盈利" : "年报数据缺失"), t.quarterlyProfit !== !0 && i.push(t.quarterlyProfit === !1 ? "季报未盈利" : "季报数据缺失"), s || i.push(e.error ? `银行增持：${e.error}` : "无大银行近期增持"), {
    pickable: o,
    detail: o ? `通过：年报盈利、季报盈利、大银行增持（${e.banksAdded.join("、")}）` : `未通过：${i.join("；")}`
  };
}
const aa = {
  "User-Agent": "Mozilla/5.0",
  Referer: "https://emweb.securities.eastmoney.com/"
};
async function vn(t) {
  const e = await fetch(t, { headers: aa });
  if (!e.ok) throw new Error(`接口返回 ${e.status}`);
  return e.json();
}
async function ca(t, e) {
  const n = `profit:d:${t}`, r = Jn(n);
  if (r) return r;
  try {
    const s = await vn(Vi(t, e));
    return Zn(n, na(s));
  } catch (s) {
    return {
      annualProfit: null,
      quarterlyProfit: null,
      annual: null,
      quarterly: null,
      detail: s instanceof Error ? s.message : "盈利数据加载失败",
      error: s instanceof Error ? s.message : "盈利数据加载失败"
    };
  }
}
async function la(t, e) {
  var s, o;
  const n = `banks:d:${t}`, r = Jn(n);
  if (r) return r;
  try {
    const i = await vn(Xi(t, e)), a = (i.sdltgd_date ?? []).map((d) => It(d.END_DATE)).filter(Boolean), c = It((o = (s = i.sdltgd) == null ? void 0 : s[0]) == null ? void 0 : o.END_DATE), l = a.length ? a : c ? [c] : [], h = oa(l), w = {};
    for (const d of h) {
      if (c === d && Array.isArray(i.sdltgd) && i.sdltgd.length) {
        w[d] = i.sdltgd;
        continue;
      }
      const m = await vn(Yi(t, d, e));
      w[d] = m.sdltgd ?? [];
    }
    return Zn(n, sa(h, w));
  } catch (i) {
    return {
      banksAdded: [],
      bankAddedCount: 0,
      changes: [],
      reportDatesChecked: [],
      detail: i instanceof Error ? i.message : "股东数据加载失败",
      error: i instanceof Error ? i.message : "股东数据加载失败"
    };
  }
}
async function ua(t, e) {
  const n = t.trim();
  if (!/^\d{6}$/.test(n))
    return {
      code: n,
      annualProfit: null,
      quarterlyProfit: null,
      banksAdded: [],
      bankAddedCount: 0,
      pickable: !1,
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
  const r = `pick:d:${n}`, s = Jn(r);
  if (s) return s;
  const [o, i] = await Promise.all([
    ca(n, e),
    la(n, e)
  ]), a = ia(o, i), c = [o.error, i.error].filter(Boolean), l = {
    code: n,
    annualProfit: o.annualProfit,
    quarterlyProfit: o.quarterlyProfit,
    banksAdded: i.banksAdded,
    bankAddedCount: i.bankAddedCount,
    pickable: a.pickable,
    profit: o,
    banks: i,
    detail: `${a.detail}｜${o.detail}｜${i.detail}`,
    error: c.length ? c.join("；") : void 0
  };
  return Zn(r, l);
}
function da(t) {
  return ua(t, !1);
}
const dt = 60, On = /* @__PURE__ */ new Map(), fa = 10 * 60 * 1e3;
function ma(t) {
  const e = On.get(t);
  if (e) {
    if (Date.now() - e.at > fa) {
      On.delete(t);
      return;
    }
    return e.value;
  }
}
function ha(t, e) {
  return On.set(t, { at: Date.now(), value: e }), e;
}
function vs(t, e, n) {
  return [
    "sortColumns=TRADE_DATE",
    "sortTypes=-1",
    `pageSize=${n}`,
    "pageNumber=1",
    `reportName=${t}`,
    "columns=ALL",
    `filter=${encodeURIComponent(e)}`
  ].join("&");
}
function pa(t, e) {
  return `https://datacenter-web.eastmoney.com/api/data/v1/get?${vs("RPT_DAILYBILLBOARD_DETAILSNEW", `(SECURITY_CODE="${t}")`, 8)}`;
}
function ga(t, e) {
  return `https://datacenter-web.eastmoney.com/api/data/v1/get?${vs("RPT_DATA_BLOCKTRADE", `(SECURITY_CODE="${t}")`, 8)}`;
}
function wa(t) {
  return t.startsWith("6") || t.startsWith("9") ? `sh${t}` : t.startsWith("4") || t.startsWith("8") ? `bj${t}` : `sz${t}`;
}
function ya(t, e) {
  return `https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_qsfx_lscjfb?${`page=1&num=30&sort=opendate&asc=0&daima=${encodeURIComponent(wa(t))}`}`;
}
function Os(t) {
  if (t == null) return "";
  const e = String(t).match(/(\d{4}-\d{2}-\d{2})/);
  return e ? e[1] : "";
}
function ee(t) {
  if (t == null || t === "") return null;
  const e = Number(t);
  return Number.isFinite(e) ? e : null;
}
function Ur(t) {
  const e = Date.parse(`${t}T00:00:00+08:00`);
  if (!Number.isFinite(e)) return Number.POSITIVE_INFINITY;
  const n = /* @__PURE__ */ new Date(), r = Date.parse(
    `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}T00:00:00+08:00`
  );
  return Math.round((r - e) / 864e5);
}
function ft(t) {
  if (t == null || !Number.isFinite(t)) return "—";
  const e = t < 0 ? "-" : "", n = Math.abs(t);
  return n >= 1e8 ? `${e}${(n / 1e8).toFixed(2)}亿` : n >= 1e4 ? `${e}${(n / 1e4).toFixed(n >= 1e7 ? 0 : 1)}万` : `${e}${n.toFixed(0)}`;
}
function ba(t) {
  var r;
  const e = t;
  return (Array.isArray((r = e == null ? void 0 : e.result) == null ? void 0 : r.data) ? e.result.data : []).map((s) => ({
    tradeDate: Os(s.TRADE_DATE),
    changeRate: ee(s.CHANGE_RATE),
    netAmt: ee(s.BILLBOARD_NET_AMT),
    buyAmt: ee(s.BILLBOARD_BUY_AMT),
    sellAmt: ee(s.BILLBOARD_SELL_AMT),
    explain: String(s.EXPLAIN ?? "").trim(),
    reason: String(s.EXPLANATION ?? "").trim(),
    d1Chg: ee(s.D1_CLOSE_ADJCHRATE),
    d5Chg: ee(s.D5_CLOSE_ADJCHRATE)
  })).filter((s) => s.tradeDate);
}
function Sa(t) {
  var r;
  const e = t;
  return (Array.isArray((r = e == null ? void 0 : e.result) == null ? void 0 : r.data) ? e.result.data : []).map((s) => ({
    tradeDate: Os(s.TRADE_DATE),
    dealPrice: ee(s.DEAL_PRICE),
    premiumRatio: ee(s.PREMIUM_RATIO),
    dealVolume: ee(s.DEAL_VOLUME),
    dealAmt: ee(s.DEAL_AMT),
    buyerName: String(s.BUYER_NAME ?? "").trim(),
    sellerName: String(s.SELLER_NAME ?? "").trim()
  })).filter((s) => s.tradeDate);
}
function _a(t) {
  const e = Array.isArray(t) ? t : [], n = [];
  for (const r of e) {
    const s = String(r.opendate ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) continue;
    const o = ee(r.r0_net), i = ee(r.r1_net);
    if (o === null || i === null) continue;
    const a = ee(r.changeratio);
    n.push({
      date: s,
      mainIn: o + i,
      bigIn: i,
      hugeIn: o,
      close: ee(r.trade),
      changeRate: a !== null ? a * 100 : null
    });
  }
  return n.reverse();
}
function Hr(t, e) {
  return t.length === 0 ? null : t.slice(-e).reduce((n, r) => n + r.mainIn, 0);
}
function jr(t, e, n, r) {
  const s = e.filter((y) => Ur(y.tradeDate) <= dt), o = s.reduce((y, E) => y + (E.netAmt ?? 0), 0), i = n.filter((y) => Ur(y.tradeDate) <= dt), a = i.reduce((y, E) => y + (E.dealAmt ?? 0), 0), c = i.filter((y) => (y.premiumRatio ?? -1) >= 0).reduce((y, E) => y + (E.dealAmt ?? 0), 0), l = Hr(r, 5), h = Hr(r, 20), w = o > 0, d = c > 0, m = (h ?? 0) > 0, p = w || d || m, g = [];
  s.length ? g.push(`近${dt}天龙虎榜上榜${s.length}次、净买${ft(o)}`) : g.push(`近${dt}天无龙虎榜记录${e.length ? `（最近一次 ${e[0].tradeDate}）` : ""}`), i.length ? g.push(
    `大宗交易${i.length}笔共${ft(a)}${c > 0 ? `（平价/溢价${ft(c)}）` : "（全部折价）"}`
  ) : g.push(`近${dt}天无大宗交易${n.length ? `（最近一次 ${n[0].tradeDate}）` : ""}`), g.push(`近5日主力净流入${ft(l)}、近20日${ft(h)}（新浪口径）`);
  const f = [w ? "龙虎榜净买" : "", d ? "大宗溢价成交" : "", m ? "近20日主力净流入" : ""].filter(Boolean);
  return {
    code: t,
    lhb: e,
    blockTrades: n,
    flows: r,
    lhbNet60d: o,
    blockAmt60d: a,
    blockPremiumAmt60d: c,
    mainIn5d: l,
    mainIn20d: h,
    bigBuySignal: p,
    summary: p ? `有大客户大手笔买入迹象：${f.join("、")}` : "近期未见大手笔买入信号（三大来源均无净买入）"
  };
}
const Ea = {
  "User-Agent": "Mozilla/5.0",
  Referer: "https://data.eastmoney.com/"
}, Pa = {
  "User-Agent": "Mozilla/5.0",
  Referer: "https://finance.sina.com.cn/"
};
async function pn(t, e = Ea) {
  const n = await fetch(t, { headers: e });
  if (!n.ok) throw new Error(`接口返回 ${n.status}`);
  return n.json();
}
async function Ta(t, e) {
  const n = t.trim();
  if (!/^\d{6}$/.test(n))
    return {
      ...jr(n, [], [], []),
      summary: "股票代码无效",
      error: "股票代码无效"
    };
  const r = `bigmoney:d:${n}`, s = ma(r);
  if (s) return s;
  const [o, i, a] = await Promise.all([
    pn(pa(n)).catch(() => null),
    pn(ga(n)).catch(() => null),
    pn(ya(n), Pa).catch(() => null)
  ]), c = o ? ba(o) : [], l = i ? Sa(i) : [], h = a ? _a(a) : [], w = jr(n, c, l, h);
  if (!o || !i || !a) {
    const d = [];
    o || d.push("龙虎榜"), i || d.push("大宗交易"), a || d.push("资金流"), w.error = `${d.join("、")}数据加载失败`;
  }
  return ha(r, w);
}
function Ca(t) {
  return Ta(t);
}
const $s = [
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
  "dailyNotes",
  "ttsAudio",
  "yesterdayReview",
  "arxivReader",
  "ehentai",
  "hinaStory",
  "kagurataisen",
  "github",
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
], Ia = {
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
  knowledgeGraph: "设计笔记",
  aiMemory: "AI 记忆库",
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
  dailyNotes: "一般笔记",
  ttsAudio: "语音试听",
  yesterdayReview: "昨日复盘",
  arxivReader: "arXiv 阅读",
  ehentai: "E-Hentai",
  hinaStory: "日奈剧情演绎",
  kagurataisen: "神楽大戦",
  github: "GitHub",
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
}, xa = /* @__PURE__ */ new Set(["kagurataisen"]);
function Aa(t) {
  return xa.has(t);
}
function Da(t) {
  var e;
  return (e = t.sections) != null && e.length ? [...t.tabs, ...t.sections.flatMap((n) => n.tabs)] : t.tabs;
}
const Na = [
  {
    kind: "group",
    id: "all",
    label: "菜单",
    tabs: [],
    sections: [
      {
        label: "常用",
        tabs: [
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
        label: "笔记",
        tabs: ["knowledgeGraph", "dailyNotes", "todoTask"]
      },
      {
        label: "知识库",
        tabs: [
          "diary",
          "yesterdayReview",
          "arxivReader",
          "ehentai",
          "hinaStory",
          "kagurataisen",
          "github",
          "topologyRegistry",
          "partFaceAnnotation",
          "vectorLabels",
          "dimensionChange",
          "aiMemory",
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
function ka() {
  const t = /* @__PURE__ */ new Set();
  for (const e of Na)
    if (e.kind === "tab")
      t.add(e.id);
    else
      for (const n of Da(e)) t.add(n);
  return t;
}
const La = ka();
for (const t of $s)
  La.has(t) || console.warn(`[rootTabs] 页面「${t}」未放入 ROOT_NAV_ITEMS，顶部导航会找不到它`);
function Rt(t) {
  return $s.includes(t);
}
const Ra = [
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
], pe = "E:\\my_data\\bom_workflow.db", Ms = "未提交", va = [
  "未提交",
  "已下料折弯",
  "已喷漆入库"
], Gr = ["未提交", "已提交", "已入库"], Oa = [
  "未提交",
  "已提交",
  "已焊接",
  "已喷漆入库"
];
function Ws(t, e, n) {
  const r = (t ?? "").trim(), s = (e ?? "").trim();
  return !(!s || r === s || !r && s === Ms);
}
const qr = [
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
function zt(t) {
  const e = (t ?? "").trim(), n = qr.findIndex(
    (r) => r.toLowerCase() === e.toLowerCase()
  );
  return n >= 0 ? n : qr.length;
}
function Kr(t, e) {
  var a, c;
  const n = (t ?? "").trim(), r = (e ?? "").trim();
  if (!n && !r) return 0;
  if (!n) return 1;
  if (!r) return -1;
  const s = ((a = n.match(/-?\d+(?:\.\d+)?/g)) == null ? void 0 : a.map(Number)) ?? [], o = ((c = r.match(/-?\d+(?:\.\d+)?/g)) == null ? void 0 : c.map(Number)) ?? [], i = Math.max(s.length, o.length);
  for (let l = 0; l < i; l++) {
    const h = s[l], w = o[l];
    if (h === void 0 && w === void 0) break;
    if (h === void 0) return -1;
    if (w === void 0) return 1;
    if (h !== w) return h - w;
  }
  return n.localeCompare(r, "zh-CN", { numeric: !0, sensitivity: "base" });
}
function Fs(t) {
  const e = (t ?? "").trim();
  return e === "钣金" ? va : e === "方管" ? Oa : Gr;
}
function vt(t) {
  return Ms;
}
function er(t) {
  const e = (t ?? "").trim();
  return e === "钣金" || e === "方管" ? "已喷漆入库" : "已入库";
}
function ve(t, e) {
  const n = (e ?? "").trim(), r = Fs(t);
  return n && r.includes(n) ? n : vt();
}
function zr(t, e) {
  const n = Fs(t), r = n.indexOf(ve(t, e));
  return r >= 0 ? r : n.length;
}
function $a(t, e) {
  return ve(t, e) === er(t);
}
function Bs(t, e) {
  return e ? er(t) : vt();
}
function Us(t) {
  return [...t].sort((e, n) => {
    const r = zt(e.categoryGroup) - zt(n.categoryGroup);
    if (r !== 0) return r;
    const s = zr(e.categoryGroup, e.productionStatus) - zr(n.categoryGroup, n.productionStatus);
    return s !== 0 ? s : e.partName.localeCompare(n.partName, "zh-CN");
  });
}
function Vr(t, e) {
  const n = (t ?? "").trim();
  if (n)
    return n.includes("钣金") ? "钣金" : n.includes("管件") || n.includes("方管") ? "方管" : n.includes("机加") ? "机加" : n.includes("外购") ? "外购" : n.includes("组合") || n.includes("装配") ? "装配体" : n;
  const r = (e ?? "").trim();
  return r === "喷漆" || r === "装配体层级表" ? "喷漆" : r.includes("钣金") ? "钣金" : r.includes("管件") || r.includes("方管") ? "方管" : r.includes("机加") ? "机加" : "其他";
}
function yt(t) {
  return (t ?? "").trim().replace(/\s+/g, "");
}
function Hs(t) {
  const e = yt(t);
  return e === "零件号" || e === "零件名称" || e === "零件名";
}
function js(t) {
  const e = yt(t);
  return e === "整机名称" || e === "整机名" || e === "机型名称";
}
function Ma(t) {
  for (let e = 0; e < Math.min(t.length, 8); e++)
    if ((t[e] ?? []).some((r) => Hs(r) || js(r)))
      return e;
  return 0;
}
function ae(t, e) {
  for (let n = 0; n < t.length; n++) {
    const r = yt(t[n] ?? "");
    for (const s of e)
      if (r === yt(s) || r.includes(yt(s)))
        return n;
  }
  return -1;
}
function gn(t) {
  const e = Math.floor(Number(String(t ?? "").trim()));
  return Number.isFinite(e) && e > 0 ? e : 1;
}
function Z(t, e) {
  return e < 0 ? "" : String(t[e] ?? "").trim();
}
function Wa(t, e) {
  if (t.length === 0)
    return { assemblyDisplayName: "", headerRowIndex: -1, rows: [], kind: "empty" };
  const n = Ma(t), r = t[n] ?? [], s = ae(r, ["零件号", "零件名称", "零件名"]), o = ae(r, ["整机名称", "整机名", "机型名称"]);
  if (s < 0 && o >= 0) {
    const m = ae(r, ["套数", "数量", "总数"]), p = ae(r, ["尺寸", "规格尺寸", "展开尺寸"]), g = ae(r, ["类别", "类型", "生产类型"]), f = ae(r, ["喷漆/非喷漆", "喷漆状态"]), y = ae(r, ["喷漆颜色", "颜色"]);
    let E = "";
    if (n > 0) {
      const x = t[n - 1] ?? [];
      E = Z(x, 0) || x.find((b) => b.trim()) || "";
    }
    const C = [];
    for (let x = n + 1; x < t.length; x++) {
      const b = t[x] ?? [];
      if (b.every((A) => !String(A ?? "").trim())) continue;
      const T = Z(b, o);
      !T || js(T) || C.push({
        partName: T,
        quantity: m >= 0 ? gn(Z(b, m)) : 1,
        dimension: p >= 0 ? Z(b, p) : "",
        categoryGroup: g >= 0 && Vr(Z(b, g), e) || "目录",
        paintStatus: f >= 0 ? Z(b, f) : "",
        paintColor: y >= 0 ? Z(b, y) : ""
      });
    }
    return { assemblyDisplayName: E, headerRowIndex: n, rows: C, kind: "目录" };
  }
  if (s < 0)
    return { assemblyDisplayName: "", headerRowIndex: -1, rows: [], kind: "empty" };
  const i = ae(r, ["数量", "总数"]), a = ae(r, ["尺寸", "规格尺寸", "展开尺寸"]), c = ae(r, ["类别", "生产类型"]), l = ae(r, ["喷漆/非喷漆", "喷漆状态"]), h = ae(r, ["喷漆颜色", "颜色"]);
  let w = "";
  if (n > 0) {
    const m = t[n - 1] ?? [];
    w = Z(m, 0) || m.find((p) => p.trim()) || "";
  }
  const d = [];
  for (let m = n + 1; m < t.length; m++) {
    const p = t[m] ?? [];
    if (p.every((f) => !String(f ?? "").trim()))
      continue;
    const g = Z(p, s);
    !g || Hs(g) || d.push({
      partName: g,
      quantity: i >= 0 ? gn(Z(p, i)) : gn(Z(p, 2)),
      dimension: a >= 0 ? Z(p, a) : "",
      categoryGroup: Vr(
        c >= 0 ? Z(p, c) : "",
        e
      ),
      paintStatus: l >= 0 ? Z(p, l) : "",
      paintColor: h >= 0 ? Z(p, h) : ""
    });
  }
  return { assemblyDisplayName: w, headerRowIndex: n, rows: d, kind: "parts" };
}
function Fa(t, e, n) {
  return e.map((r, s) => {
    const o = String(r.sectionName ?? "").trim(), i = `${o}\0${r.partName.trim().toLowerCase()}\0${r.categoryGroup.trim().toLowerCase()}`, a = `${r.partName.trim().toLowerCase()}\0${r.categoryGroup.trim().toLowerCase()}`, c = n.get(i) ?? n.get(a);
    return {
      id: 0,
      exportId: t,
      rowIndex: s,
      partName: r.partName,
      quantity: r.quantity,
      dimension: r.dimension,
      categoryGroup: r.categoryGroup,
      paintStatus: r.paintStatus,
      paintColor: r.paintColor,
      productionStatus: c ?? vt(r.categoryGroup),
      sectionName: o || void 0,
      statusHistory: []
    };
  });
}
const Gs = ["订单", "散件", "打包机"];
function Ba(t) {
  const e = String(t ?? "");
  return Gs.some((n) => e === n || e.includes(n));
}
function xt(t) {
  const e = String(t ?? "").trim();
  return e ? Gs.some((n) => e.includes(n)) : !1;
}
function At(t) {
  const e = String(t ?? "").trim();
  if (!xt(e)) return null;
  const n = e.includes("\\") ? "\\" : "/", r = e.replace(/[/\\]+$/, "").split(/[/\\]/).filter(Boolean);
  if (!r.length) return null;
  for (let s = 0; s < r.length; s++)
    if (Ba(r[s]))
      return s + 1 < r.length ? r.slice(0, s + 2).join(n) : r.slice(0, s + 1).join(n);
  return null;
}
function Ua(t, e) {
  return At(t) ?? (e ? At(e) : null);
}
function Ha(t, e) {
  return xt(t) || xt(e ?? "");
}
const Yr = "SolidWorksAddinStudy", $n = "part_drawing_status_latest.json";
function ja(t) {
  const e = (t ?? "").trim().replace(/[/\\]+$/, "");
  return e ? `${e}\\${Yr}\\${$n}` : `${Yr}\\${$n}`;
}
const Ga = performance.timeOrigin;
function qa() {
  return (Date.now() - Ga) / 1e3;
}
function qs() {
  return u.join(N.getPath("userData"), "startup-timing.log");
}
function Xe(t, e = "") {
  const n = qa();
  console.log(`[startup-timing] main:${t} +${n.toFixed(2)}s${e ? ` ${e}` : ""}`);
  try {
    const r = qs();
    rn(u.dirname(r), { recursive: !0 }), nt(r, `${(/* @__PURE__ */ new Date()).toISOString()} main:${t} +${n.toFixed(2)}s${e ? ` ${e}` : ""}
`);
  } catch {
  }
}
function Ka(t) {
  try {
    nt(qs(), `${(/* @__PURE__ */ new Date()).toISOString()} ${t.trim()}
`);
  } catch {
  }
}
const V = u.dirname(ks(import.meta.url)), Ks = Wi(import.meta.url), Ot = Ks("exceljs").Workbook, $ = Mi(Oi);
process.env.APP_ROOT = u.join(V, "..");
var Cs;
const Ke = ((Cs = process.env.SW_DATA_DIR) == null ? void 0 : Cs.trim()) || "E:\\my_data", ut = u.join(Ke, "part_drawing_dimensions.db"), za = u.join(Ke, "painted_parts_vector.db"), zs = u.join(Ke, "assembly_refresh_records.db"), tr = u.join(Ke, "todo_tasks.db"), Vs = u.join(Ke, "extra_part_items.db"), Va = u.join(Ke, "topology_labels.db"), Mn = u.join(Ke, "cad_geometry_patterns.db"), Ya = 7.85 / 1e6, Xa = 7.93 / 1e6;
function Ys(t) {
  const e = Math.max(1, Math.floor(t.quantity || 1)), n = t.thicknessMm ?? 0, r = t.surfaceArea ?? 0;
  if (e <= 0 || n <= 0 || r <= 0)
    return "";
  const s = t.isStainless ? Xa : Ya, o = e * n * r * s;
  return o > 0 ? o.toFixed(2) : "";
}
function Xr(t) {
  const e = String(t.paintColor ?? "").trim();
  return e || (t.isPainted ? "喷漆" : "");
}
function Ja(t) {
  const e = u.basename(t.trim()), n = e.lastIndexOf(".");
  return n > 0 ? e.slice(0, n) : e;
}
async function Xs() {
  const t = za;
  if (!I(t))
    return /* @__PURE__ */ new Set();
  try {
    const e = await ue(), n = Lt(t), r = new e.Database(n);
    try {
      const s = r.exec("SELECT document_name FROM painted_parts"), o = /* @__PURE__ */ new Set();
      if (s.length > 0)
        for (const i of s[0].values) {
          const a = String(i[0] ?? "").trim();
          a && o.add(a.toLowerCase());
        }
      return o;
    } finally {
      r.close();
    }
  } catch {
    return /* @__PURE__ */ new Set();
  }
}
function Js(t, e) {
  if (e.size !== 0)
    for (const n of t) {
      if (n.isPainted)
        continue;
      const r = (n.partPath || n.partName || "").trim();
      if (!r)
        continue;
      const s = Ja(r).toLowerCase();
      s && e.has(s) && (n.isPainted = !0);
    }
}
let wn = null;
async function Za() {
  const t = Ks("sql.js"), e = process.env.APP_ROOT ?? u.join(V, ".."), n = u.join(e, "node_modules", "sql.js", "dist", "sql-wasm.wasm");
  return t({ locateFile: () => n });
}
async function ue() {
  return wn || (wn = Za()), wn;
}
function M(t, e) {
  var o, i;
  const n = e.replace(/'/g, "''"), s = (i = (o = t.exec(
    `SELECT COUNT(*) FROM pragma_table_info('part_drawing_dimensions') WHERE name='${n}'`
  )[0]) == null ? void 0 : o.values[0]) == null ? void 0 : i[0];
  return Number(s) > 0;
}
function Qa(t, e) {
  var o, i;
  const n = e.replace(/'/g, "''"), s = (i = (o = t.exec(
    `SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='${n}'`
  )[0]) == null ? void 0 : o.values[0]) == null ? void 0 : i[0];
  return Number(s) > 0;
}
function ec(t) {
  var o, i, a, c;
  const e = t.exec("SELECT COUNT(*) FROM part_drawing_dimensions"), n = Number(((i = (o = e[0]) == null ? void 0 : o.values[0]) == null ? void 0 : i[0]) ?? 0);
  t.run(`
    DELETE FROM part_drawing_dimensions
    WHERE id NOT IN (
      SELECT MAX(id) FROM part_drawing_dimensions GROUP BY file_path
    )`);
  const r = t.exec("SELECT COUNT(*) FROM part_drawing_dimensions");
  return Number(((c = (a = r[0]) == null ? void 0 : a.values[0]) == null ? void 0 : c[0]) ?? 0) < n;
}
function tc(t) {
  let e = !1;
  return M(t, "assembly_path") || (t.run("ALTER TABLE part_drawing_dimensions ADD COLUMN assembly_path TEXT"), e = !0), M(t, "thickness_mm") || (t.run("ALTER TABLE part_drawing_dimensions ADD COLUMN thickness_mm REAL"), e = !0), M(t, "is_stainless") || (t.run("ALTER TABLE part_drawing_dimensions ADD COLUMN is_stainless INTEGER NOT NULL DEFAULT 0"), e = !0), M(t, "material_display") || (t.run("ALTER TABLE part_drawing_dimensions ADD COLUMN material_display TEXT"), e = !0), M(t, "is_cut") || (t.run("ALTER TABLE part_drawing_dimensions ADD COLUMN is_cut INTEGER NOT NULL DEFAULT 0"), e = !0), M(t, "part_path") || (t.run("ALTER TABLE part_drawing_dimensions ADD COLUMN part_path TEXT"), e = !0), M(t, "paint_color") || (t.run("ALTER TABLE part_drawing_dimensions ADD COLUMN paint_color TEXT"), e = !0), M(t, "is_painted") || (t.run("ALTER TABLE part_drawing_dimensions ADD COLUMN is_painted INTEGER NOT NULL DEFAULT 0"), e = !0), M(t, "part_path") && (t.run(`
      UPDATE part_drawing_dimensions
      SET part_path = file_path
      WHERE (part_path IS NULL OR part_path = '')
        AND lower(file_path) LIKE '%.sldprt'`), e = !0), ec(t) && (e = !0), Qa(t, "idx_pdd_file_path_unique") || (t.run(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_pdd_file_path_unique ON part_drawing_dimensions(file_path)"
  ), e = !0), e;
}
async function $t(t) {
  const e = await ue(), n = await _.readFile(t), r = new e.Database(n);
  if (tc(r)) {
    const s = r.export();
    await _.writeFile(t, Buffer.from(s));
  }
  return r;
}
function Zs(t, e, n, r, s = !1, o = !1) {
  const i = [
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
  return s && i.push("part_path"), e && i.push("thickness_mm", "is_stainless"), n && i.push("material_display"), t && i.push("assembly_path"), r && i.push("is_cut"), o && i.push("paint_color", "is_painted"), i.push(
    "(CASE WHEN thumbnail_png IS NOT NULL AND length(thumbnail_png) > 0 THEN 1 ELSE 0 END) AS has_thumbnail"
  ), i.join(", ");
}
function Qs(t, e, n = !1, r = !1) {
  const s = [
    `part_name LIKE '${e}' COLLATE NOCASE`,
    `file_path LIKE '${e}' COLLATE NOCASE`,
    `category LIKE '${e}' COLLATE NOCASE`,
    `spec_dimension LIKE '${e}' COLLATE NOCASE`,
    `unfolded_dimension LIKE '${e}' COLLATE NOCASE`,
    `source LIKE '${e}' COLLATE NOCASE`,
    `material_display LIKE '${e}' COLLATE NOCASE`
  ];
  return n && s.push(`part_path LIKE '${e}' COLLATE NOCASE`), t && s.push(`assembly_path LIKE '${e}' COLLATE NOCASE`), r && s.push(`paint_color LIKE '${e}' COLLATE NOCASE`), `WHERE ${s.join(" OR ")}`;
}
const nc = u.join(process.env.APP_ROOT, "dist"), Ge = process.env.VITE_DEV_SERVER_URL, rc = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
let Q = null, Te = null, be = !1;
function sc() {
  const t = process.env.APP_ROOT ?? u.join(V, ".."), e = [
    u.join(t, "public", "favicon.ico"),
    u.join(t, "dist", "favicon.ico")
  ], n = process.platform === "win32" ? [] : [
    u.join(t, "public", "favicon.svg"),
    u.join(t, "dist", "favicon.svg")
  ];
  for (const r of [...e, ...n])
    if (I(r))
      try {
        let s = Ln.createFromPath(r);
        if (s.isEmpty())
          continue;
        if (process.platform === "win32") {
          const { width: o, height: i } = s.getSize();
          (o > 32 || i > 32) && (s = s.resize({ width: 16, height: 16 }));
        }
        return s;
      } catch {
      }
  return Ln.createFromBuffer(Buffer.from(rc, "base64"));
}
function ze() {
  const t = process.env.APP_ROOT ?? u.join(V, ".."), e = [
    u.join(t, "public", "favicon.ico"),
    u.join(t, "dist", "favicon.ico")
  ];
  for (const n of e)
    if (I(n))
      return n;
}
function oc() {
  const t = Q;
  !t || t.isDestroyed() || (t.show(), t.setSkipTaskbar(!0), t.isMinimized() && t.restore(), t.focus(), t.webContents.focus());
}
function ic() {
  const t = Q;
  !t || t.isDestroyed() || (t.hide(), t.setSkipTaskbar(!0));
}
function ac() {
  if (Te)
    return;
  const t = sc();
  Te = new Ri(t), Te.setToolTip(N.name || "应用"), Te.on("click", () => {
    oc();
  }), so();
}
function cc() {
  Te && (Te.destroy(), Te = null);
}
const rt = 40, lc = "desktop-shell.json", eo = `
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
let k = null, q = null, X = null, B = null, le = null, bt = null, St = null, Pe = null, _t = !1;
const Ne = [];
let oe = !1, Jr = !1, Zr = !1, ce = null, Vt = "", ne = null, We = "";
const He = [];
let Et = null, Pt = null, Qr = !1;
function to() {
  return u.join(N.getPath("userData"), lc);
}
const Wn = u.join(Kt.tmpdir(), "work-project-flow-desktop-quit");
function uc() {
  try {
    he(Wn, String(Date.now()), "utf8");
  } catch (t) {
    console.warn("[desktop-shell] 写入退出标记失败", t);
  }
}
function dc() {
  try {
    I(Wn) && Ds(Wn);
  } catch (t) {
    console.warn("[desktop-shell] 清除退出标记失败", t);
  }
}
function nr() {
  return u.join(N.getPath("userData"), "native-taskbar-hidden.txt");
}
function fc() {
  try {
    he(nr(), "1", "utf8");
  } catch (t) {
    console.warn("[desktop-shell] 记下任务栏已隐藏失败", t);
  }
}
function no() {
  try {
    const t = nr();
    I(t) && Ds(t);
  } catch (t) {
    console.warn("[desktop-shell] 清除任务栏隐藏标记失败", t);
  }
}
function rr() {
  try {
    return I(nr());
  } catch {
    return !1;
  }
}
function mc() {
  try {
    const t = JSON.parse(Lt(to(), "utf8"));
    if (typeof t.hideNativeTaskbar == "boolean") return t.hideNativeTaskbar;
  } catch {
  }
  return !0;
}
function hc(t) {
  try {
    he(
      to(),
      JSON.stringify({ hideNativeTaskbar: t }),
      "utf8"
    );
  } catch (e) {
    console.warn("[desktop-shell] 写入偏好失败", e);
  }
}
function ro() {
  return {
    nativeTaskbarHidden: oe,
    platformSupported: process.platform === "win32"
  };
}
function pc() {
  const t = ro();
  for (const e of W.getAllWindows())
    e.isDestroyed() || e.webContents.send("desktop-shell:changed", t);
  so();
}
function so() {
  Te && Te.setContextMenu(
    vi.buildFromTemplate([
      { label: "在浏览器中打开", click: () => void st({}) },
      {
        label: oe ? "恢复 Windows 任务栏" : "隐藏 Windows 任务栏",
        click: () => {
          an(!oe);
        }
      },
      { type: "separator" },
      {
        label: "退出",
        click: () => {
          be = !0, N.quit();
        }
      }
    ])
  );
}
function gc() {
  return u.join(N.getPath("userData"), "win-taskbar-helper.ps1");
}
function wc() {
  const t = gc(), e = [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    "[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false",
    "[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false",
    "$taskbarSource = @'",
    eo.trim(),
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
  ].join(`\r
`);
  return he(t, e, "utf8"), t;
}
function oo(t, e, n, r) {
  const s = e instanceof Error ? e : new Error(String(e));
  if (console.warn("[desktop-shell] 助手管道断开", s.message), n(), r(s), t.exitCode === null && !t.killed)
    try {
      t.kill();
    } catch {
    }
}
function io(t, e, n) {
  try {
    if (!t.stdin.writable || t.stdin.destroyed) {
      n(new Error("助手管道已关闭"));
      return;
    }
    t.stdin.write(`${e}
`, (r) => {
      r && n(r);
    });
  } catch (r) {
    n(r instanceof Error ? r : new Error(String(r)));
  }
}
function es(t) {
  for (; He.length > 0; ) {
    const e = He.shift();
    !e || e.done || (e.done = !0, e.reject(t));
  }
}
function yc() {
  if (ne && ne.exitCode === null && !ne.killed)
    return ne;
  const t = wc(), e = ye(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", t],
    { windowsHide: !0, stdio: ["pipe", "pipe", "pipe"] }
  );
  ne = e, We = "";
  const n = (r) => {
    oo(
      e,
      r,
      () => {
        ne === e && (ne = null);
      },
      es
    );
  };
  return e.stdin.on("error", n), e.stdout.on("error", n), e.stderr.on("error", n), e.stdout.setEncoding("utf8"), e.stdout.on("data", (r) => {
    We += r;
    let s = We.indexOf(`
`);
    for (; s >= 0; ) {
      const o = We.slice(0, s).replace(/\r$/, "").trim();
      if (We = We.slice(s + 1), s = We.indexOf(`
`), !o) continue;
      const i = He.shift();
      !i || i.done || (i.done = !0, i.resolve(o));
    }
  }), e.on("exit", () => {
    ne === e && (ne = null), es(new Error("任务栏助手进程已退出"));
  }), e.stderr.setEncoding("utf8"), e.stderr.on("data", (r) => {
    const s = r.trim();
    s && console.warn("[desktop-shell]", s);
  }), e;
}
function je(t) {
  const e = yc();
  return new Promise((n, r) => {
    const s = {
      done: !1,
      resolve: (a) => n(a),
      reject: r
    }, o = setTimeout(() => {
      s.done || (s.done = !0, r(new Error(`任务栏命令超时: ${t}`)));
    }, 8e3), i = s.resolve;
    s.resolve = (a) => {
      clearTimeout(o), i(a);
    }, He.push(s), io(e, t, (a) => {
      if (s.done) return;
      s.done = !0, clearTimeout(o);
      const c = He.indexOf(s);
      c >= 0 && He.splice(c, 1), ne === e && (ne = null), r(a);
    });
  });
}
function bc(t) {
  const e = t.trim().split(/\s+/).map((n) => Number(n));
  return e.length !== 4 || e.some((n) => !Number.isFinite(n)) ? null : { l: e[0], t: e[1], r: e[2], b: e[3] };
}
function Sc() {
  const t = xe.getPrimaryDisplay(), e = t.scaleFactor || 1, n = t.bounds, r = Math.max(1, Math.round(rt * e)), s = {
    l: Math.round(n.x * e),
    t: Math.round(n.y * e),
    r: Math.round((n.x + n.width) * e),
    b: Math.round((n.y + n.height) * e) - r
  };
  return s.r <= s.l || s.b <= s.t ? null : s;
}
async function _c() {
  if (ce) return;
  const t = await je("getworkarea"), e = bc(t);
  e && (ce = e);
}
async function ao() {
  const t = Sc();
  if (!t) return;
  const e = `${t.l} ${t.t} ${t.r} ${t.b}`;
  if (e === Vt) return;
  const n = await je(`setworkarea ${e}`);
  if (n !== "ok") throw new Error(n || "设置工作区失败");
  Vt = e;
}
function Dt() {
  process.platform === "win32" && je("hidedwm").catch(() => {
  });
}
function Je() {
  const t = k;
  if (!t || t.isDestroyed()) return;
  const e = xe.getPrimaryDisplay().bounds;
  t.setBounds({
    x: e.x,
    y: e.y + e.height - rt,
    width: e.width,
    height: rt
  });
}
function ts() {
  const t = k;
  !t || t.isDestroyed() || t.isVisible() || t.showInactive();
}
function Ec() {
  Pt && (clearInterval(Pt), Pt = null);
}
function Pc() {
  ts(), !Pt && (Pt = setInterval(ts, 5e3));
}
function ns() {
  Et || (Et = setInterval(() => {
    !oe || He.length > 0 || je("hide").catch(() => {
    });
  }, 5e3));
}
function on() {
  Et && (clearInterval(Et), Et = null);
}
function sr() {
  if (process.platform !== "win32") return;
  const t = ce ? `[void][WinTaskbarCtrl]::SetWorkArea(${ce.l},${ce.t},${ce.r},${ce.b})` : "", e = [
    "$ErrorActionPreference = 'Stop'",
    "$taskbarSource = @'",
    eo.trim(),
    "'@",
    "Add-Type -TypeDefinition $taskbarSource -Language CSharp",
    "$shown = [WinTaskbarCtrl]::ShowAll()",
    `if ($shown -ne 'ok') { throw "show $shown" }`,
    t
  ].join(`\r
`), n = u.join(N.getPath("userData"), "win-taskbar-restore-once.ps1");
  he(n, e, "utf8"), $i(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", n],
    { windowsHide: !0, timeout: 2e4 }
  ), oe = !1, Vt = "", no();
}
async function Tc() {
  on(), !(process.platform !== "win32" || (oe = !0, (await an(!1, { persist: !1 })).success && !oe && !rr())) && sr();
}
function Cc() {
  on(), Ec(), Vc(), q && !q.isDestroyed() && q.destroy(), q = null, X && !X.isDestroyed() && X.destroy(), X = null, ho(), B && !B.isDestroyed() && B.destroy(), B = null, le && !le.isDestroyed() && le.destroy(), le = null;
  const t = Pe;
  Pe = null, _t = !1, Ne.length = 0, t && !t.killed && t.kill();
  const e = ne;
  ne = null, e && !e.killed && e.kill();
  const n = re;
  re = null, n && !n.killed && n.kill();
}
function co(t) {
  if (k && !k.isDestroyed()) {
    Je();
    return;
  }
  const e = ze(), n = new W({
    ...e ? { icon: e } : {},
    frame: !1,
    thickFrame: !1,
    roundedCorners: !1,
    resizable: !1,
    movable: !1,
    minimizable: !1,
    maximizable: !1,
    skipTaskbar: !0,
    focusable: !0,
    hasShadow: !1,
    show: !1,
    autoHideMenuBar: !0,
    backgroundColor: "#1b1b1b",
    webPreferences: {
      preload: u.join(V, "preload.cjs"),
      contextIsolation: !0,
      nodeIntegration: !1,
      sandbox: !1,
      backgroundThrottling: !1
    }
  });
  Xe("bar-window-created"), k = n, Je(), n.webContents.on("console-message", (r, s, o) => {
    const i = typeof o == "string" ? o : String(o ?? "");
    i.includes("[render-timing]") && Ka(i);
  }), n.webContents.on("did-finish-load", () => {
    n === k && Xe("bar-did-finish-load");
  }), n.setVisibleOnAllWorkspaces(!0), Dt(), n.on("close", (r) => {
    be || r.preventDefault();
  }), n.once("ready-to-show", () => {
    n.isDestroyed() || (Je(), n.show(), Dt(), Xe("bar-visible", "任务栏已可见"));
  }), (t ?? Promise.resolve()).then(() => {
    n.isDestroyed() || Ve(n, { shell: "taskbar" });
  });
}
function Ic() {
  q && !q.isDestroyed() && q.hide();
}
function xc() {
  const t = xe.getPrimaryDisplay().bounds, e = k && !k.isDestroyed() ? k.getBounds().height : rt, n = Math.min(560, Math.max(240, t.height - e - 16)), r = 280, s = t.x + 8, o = t.y + t.height - e - n;
  if (!q || q.isDestroyed()) {
    const i = ze(), a = new W({
      ...i ? { icon: i } : {},
      frame: !1,
      thickFrame: !1,
      roundedCorners: !1,
      resizable: !1,
      movable: !1,
      minimizable: !1,
      maximizable: !1,
      skipTaskbar: !0,
      alwaysOnTop: !0,
      show: !1,
      autoHideMenuBar: !0,
      backgroundColor: "#1b1b1b",
      webPreferences: {
        preload: u.join(V, "preload.cjs"),
        contextIsolation: !0,
        nodeIntegration: !1,
        sandbox: !1
      }
    });
    q = a, a.setAlwaysOnTop(!0, "pop-up-menu"), a.on("blur", () => {
      setTimeout(() => {
        a.isDestroyed() || !a.isVisible() || a.isFocused() || a.hide();
      }, 160);
    }), a.on("close", (c) => {
      be || (c.preventDefault(), a.hide());
    }), Ve(a, { shell: "taskbar", menu: "1" });
  }
  q.setBounds({ x: s, y: o, width: r, height: n }), q.show(), q.focus();
}
function Ac() {
  if (q && !q.isDestroyed() && q.isVisible()) {
    q.hide();
    return;
  }
  xc();
}
const rs = 340, ss = 248;
function Fn() {
  return !!(B && !B.isDestroyed() && B.isVisible());
}
function lo(t) {
  for (const e of [k, B])
    e && !e.isDestroyed() && e.webContents.send("desktop-shell:touchpad", t);
}
function uo() {
  if (!B || B.isDestroyed()) return;
  const t = xe.getPrimaryDisplay().bounds, e = k && !k.isDestroyed() ? k.getBounds().height : rt;
  B.setBounds({
    x: t.x + t.width - rs - 8,
    y: t.y + t.height - e - ss - 6,
    width: rs,
    height: ss
  });
}
function Dc() {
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
  ].join(`\r
`);
}
function fo(t, e) {
  e.startsWith("c ") && Nc(), t.stdin.write(`${e}
`);
}
let Ze = null;
function Nc() {
  const t = B;
  !t || t.isDestroyed() || (t.setIgnoreMouseEvents(!0), Ze && clearTimeout(Ze), Ze = setTimeout(() => or(), 400));
}
function or() {
  Ze && (clearTimeout(Ze), Ze = null);
  const t = B;
  t && !t.isDestroyed() && t.setIgnoreMouseEvents(!1);
}
function mo() {
  if (Pe && Pe.exitCode === null && !Pe.killed) return Pe;
  const t = u.join(N.getPath("userData"), "win-touchpad-helper.ps1");
  he(t, Dc(), "utf8");
  const e = ye(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", t],
    { windowsHide: !0, stdio: ["pipe", "pipe", "pipe"] }
  );
  Pe = e, _t = !1;
  const n = () => {
    Pe === e && (Pe = null, _t = !1);
  };
  e.stdin.on("error", n), e.on("exit", n), e.stderr.setEncoding("utf8"), e.stderr.on("data", (s) => {
    const o = s.trim();
    o && console.warn("[desktop-shell] 触摸板", o);
  }), e.stdout.setEncoding("utf8");
  let r = "";
  return e.stdout.on("data", (s) => {
    r += s;
    let o = r.indexOf(`
`);
    for (; o >= 0; ) {
      const i = r.slice(0, o).replace(/\r$/, "").trim();
      if (r = r.slice(o + 1), o = r.indexOf(`
`), i === "ready") {
        _t = !0;
        const a = Ne.splice(0);
        for (const c of a) fo(e, c);
      } else i === "ok" && or();
    }
  }), e;
}
function Be(t) {
  try {
    const e = mo();
    if (!_t) {
      const n = Ne[Ne.length - 1];
      if (t.startsWith("m ") && (n != null && n.startsWith("m "))) {
        const r = n.slice(2).split(" "), s = t.slice(2).split(" "), o = Number(r[0]) + Number(s[0]), i = Number(r[1]) + Number(s[1]);
        Ne[Ne.length - 1] = `m ${o} ${i}`;
      } else Ne.length < 80 && Ne.push(t);
      return;
    }
    fo(e, t);
  } catch (e) {
    console.warn("[desktop-shell] 触摸板输入失败", e);
  }
}
function yn(t, e) {
  const n = typeof t == "number" ? t : Number(t);
  return Number.isFinite(n) ? Math.max(-e, Math.min(e, Math.round(n))) : null;
}
function kc(t) {
  if (!t || typeof t != "object") return;
  const e = t, n = e.button === "right" ? "r" : e.button === "middle" ? "m" : e.button === "left" ? "l" : "";
  if (e.kind === "move") {
    const r = yn(e.dx, 600), s = yn(e.dy, 600);
    if (r === null || s === null || r === 0 && s === 0) return;
    Be(`m ${r} ${s}`);
    return;
  }
  if (n === "") {
    if (e.kind === "wheel") {
      const r = yn(e.delta, 2400);
      if (r === null || r === 0) return;
      Be(`w ${r}`);
    }
    return;
  }
  e.kind === "click" ? Be(`c ${n}`) : e.kind === "down" ? Be(`d ${n}`) : e.kind === "up" && Be(`u ${n}`);
}
const os = 128, Lc = 8, Rc = 4;
function vc() {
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
function bn() {
  const t = le;
  if (!t || t.isDestroyed()) return;
  const e = xe.getCursorScreenPoint(), n = Math.round(e.x - Lc), r = Math.round(e.y - Rc), s = t.getBounds();
  s.x === n && s.y === r || t.setBounds({ x: n, y: r, width: os, height: os });
}
function Oc() {
  if (!le || le.isDestroyed()) {
    const e = u.join(N.getPath("userData"), "touchpad-cursor.html");
    he(e, vc(), "utf8");
    const n = new W({
      frame: !1,
      thickFrame: !1,
      roundedCorners: !1,
      transparent: !0,
      resizable: !1,
      movable: !1,
      minimizable: !1,
      maximizable: !1,
      focusable: !1,
      skipTaskbar: !0,
      alwaysOnTop: !0,
      hasShadow: !1,
      show: !1,
      backgroundColor: "#00000000",
      webPreferences: {
        contextIsolation: !0,
        nodeIntegration: !1,
        sandbox: !0
      }
    });
    le = n, n.setAlwaysOnTop(!0, "screen-saver"), n.setVisibleOnAllWorkspaces(!0, { visibleOnFullScreen: !0 }), n.setIgnoreMouseEvents(!0), n.once("ready-to-show", () => {
      n.isDestroyed() || !Fn() || (bn(), n.showInactive());
    }), n.loadFile(e);
  }
  const t = le;
  !t || t.isDestroyed() || (bn(), t.webContents.isLoading() || t.showInactive(), bt || (bt = setInterval(bn, 16)), St || (St = setInterval(() => {
    Fn() && Be("s");
  }, 200)), Be("s"));
}
function ho() {
  bt && (clearInterval(bt), bt = null), St && (clearInterval(St), St = null), le && !le.isDestroyed() && le.hide();
}
function $c() {
  if (!B || B.isDestroyed()) {
    const t = ze(), e = new W({
      ...t ? { icon: t } : {},
      frame: !1,
      thickFrame: !1,
      roundedCorners: !1,
      resizable: !1,
      movable: !1,
      minimizable: !1,
      maximizable: !1,
      skipTaskbar: !0,
      alwaysOnTop: !0,
      focusable: !1,
      show: !1,
      autoHideMenuBar: !0,
      backgroundColor: "#1b1b1b",
      webPreferences: {
        preload: u.join(V, "preload.cjs"),
        contextIsolation: !0,
        nodeIntegration: !1,
        sandbox: !1
      }
    });
    B = e, e.setAlwaysOnTop(!0, "pop-up-menu"), e.on("close", (n) => {
      be || (n.preventDefault(), po());
    }), Ve(e, { shell: "taskbar", pad: "1" });
  }
  uo(), mo(), B.showInactive(), Oc(), lo(!0);
}
function po() {
  or(), ho(), B && !B.isDestroyed() && B.hide(), lo(!1);
}
async function Mc() {
  if (process.platform !== "win32")
    return { success: !1, message: "只有 Windows 能使用虚拟触摸板", open: !1 };
  if (Fn())
    return po(), { success: !0, message: "", open: !1 };
  const t = F;
  return k && !k.isDestroyed() && k.blur(), $c(), await Bn(t), { success: !0, message: "", open: !0 };
}
function Wc() {
  Qr || (Qr = !0, xe.on("display-metrics-changed", () => {
    Je(), uo(), oe && ao().catch((t) => {
      console.warn("[desktop-shell] 更新工作区失败", t);
    });
  }));
}
async function an(t, e) {
  if (process.platform !== "win32")
    return { success: !1, message: "只有 Windows 能隐藏任务栏" };
  try {
    if (t) {
      await _c();
      const n = await je("hide");
      if (n !== "ok") throw new Error(n || "隐藏任务栏失败");
      oe = !0, fc(), Je(), await ao(), ns();
    } else {
      on();
      try {
        const n = await je("show");
        if (n !== "ok") throw new Error(n || "恢复任务栏失败");
        if (Je(), ce) {
          const r = `${ce.l} ${ce.t} ${ce.r} ${ce.b}`, s = await je(`setworkarea ${r}`);
          if (s !== "ok") throw new Error(s || "恢复工作区失败");
        }
        Vt = "", oe = !1, no();
      } catch (n) {
        throw be || ns(), n;
      }
    }
    return (e == null ? void 0 : e.persist) !== !1 && hc(t), pc(), {
      success: !0,
      message: t ? "已隐藏 Windows 任务栏" : "已恢复 Windows 任务栏"
    };
  } catch (n) {
    return { success: !1, message: n instanceof Error ? n.message : String(n) };
  }
}
function Fc(t) {
  if (!Ge) return null;
  const e = new URL(Ge);
  for (const [n, r] of Object.entries(t))
    r && e.searchParams.set(n, r);
  return e.toString();
}
async function st(t = {}) {
  const e = Fc(t);
  return e ? (await te.openExternal(e), Ic(), { success: !0, message: "已在浏览器打开" }) : {
    success: !1,
    message: "没有页面地址。请用开发服务启动后再从菜单打开。"
  };
}
function Bc() {
  return process.env.FEUDAL_ELECTRON_WINDOWS === "1" ? Q && !Q.isDestroyed() ? (Q.isVisible() ? Q.hide() : (Q.show(), Q.focus()), !0) : (Cl(), vl(), fd(), !0) : (st({}), !0);
}
function go() {
  return u.join(
    N.getPath("appData"),
    "Microsoft",
    "Internet Explorer",
    "Quick Launch",
    "User Pinned",
    "TaskBar"
  );
}
function Yt(t) {
  return t.replace(/%([^%]+)%/g, (e, n) => process.env[n] ?? process.env[n.toUpperCase()] ?? `%${n}%`);
}
function Uc(t) {
  var n;
  const e = [];
  try {
    const r = te.readShortcutLink(t), s = Yt(((n = (r.icon || "").split(",")[0]) == null ? void 0 : n.trim()) ?? ""), o = Yt((r.target || "").trim());
    s && e.push(s), o && e.push(o);
  } catch {
  }
  return e.push(t), e;
}
async function Hc(t) {
  for (const e of Uc(t)) {
    if (!e || !I(e)) continue;
    const n = u.extname(e).toLowerCase();
    if (n === ".ico" || n === ".png" || n === ".bmp") {
      const r = Ln.createFromPath(e);
      if (!r.isEmpty())
        return r.resize({ width: 32, height: 32 }).toDataURL();
      continue;
    }
    try {
      const r = await N.getFileIcon(e, { size: "large" });
      if (!r.isEmpty()) return r.toDataURL();
    } catch {
    }
  }
  return "";
}
async function jc() {
  if (process.platform !== "win32") return [];
  const t = go();
  let e = [];
  try {
    e = (await _.readdir(t)).filter((r) => r.toLowerCase().endsWith(".lnk"));
  } catch {
    return [];
  }
  e.sort((r, s) => r.localeCompare(s, "zh-CN"));
  const n = [];
  for (const r of e) {
    const s = u.join(t, r);
    n.push({
      name: r.replace(/\.lnk$/i, ""),
      lnkPath: s,
      iconDataUrl: await Hc(s)
    });
  }
  return n;
}
function Gc(t) {
  var e;
  try {
    const n = te.readShortcutLink(t), r = Yt((n.target || "").trim()), s = Yt(((e = (n.icon || "").split(",")[0]) == null ? void 0 : e.trim()) ?? ""), o = r || s;
    return o ? u.basename(o) : "";
  } catch {
    return "";
  }
}
function wo(t) {
  return /^[A-Za-z0-9._-]+\.exe$/i.test(t);
}
let re = null, Fe = "";
const Qe = [];
let Tt = null, F = null;
function qc() {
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
  ].join(`\r
`);
}
function is(t) {
  for (; Qe.length > 0; ) {
    const e = Qe.shift();
    !e || e.done || (e.done = !0, e.reject(t));
  }
}
function Kc() {
  if (re && re.exitCode === null && !re.killed) return re;
  const t = u.join(N.getPath("userData"), "win-window-helper.ps1");
  he(t, qc(), "utf8");
  const e = ye(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", t],
    { windowsHide: !0, stdio: ["pipe", "pipe", "pipe"] }
  );
  re = e, Fe = "";
  const n = (r) => {
    oo(
      e,
      r,
      () => {
        re === e && (re = null);
      },
      is
    );
  };
  return e.stdin.on("error", n), e.stdout.on("error", n), e.stderr.on("error", n), e.stdout.setEncoding("utf8"), e.stdout.on("data", (r) => {
    Fe += r;
    let s = Fe.indexOf(`
`);
    for (; s >= 0; ) {
      const o = Fe.slice(0, s).replace(/\r$/, "").trim();
      if (Fe = Fe.slice(s + 1), s = Fe.indexOf(`
`), !o) continue;
      const i = Qe.shift();
      !i || i.done || (i.done = !0, i.resolve(o));
    }
  }), e.on("exit", () => {
    re === e && (re = null), is(new Error("窗口助手进程已退出"));
  }), e.stderr.setEncoding("utf8"), e.stderr.on("data", (r) => {
    const s = r.trim();
    s && console.warn("[desktop-shell] window", s);
  }), e;
}
function z(t) {
  const e = Kc();
  return new Promise((n, r) => {
    const s = { done: !1, resolve: n, reject: r }, o = setTimeout(() => {
      s.done || (s.done = !0, r(new Error(`窗口命令超时: ${t}`)));
    }, 8e3), i = s.resolve;
    s.resolve = (a) => {
      clearTimeout(o), i(a);
    }, Qe.push(s), io(e, t, (a) => {
      if (s.done) return;
      s.done = !0, clearTimeout(o);
      const c = Qe.indexOf(s);
      c >= 0 && Qe.splice(c, 1), re === e && (re = null), r(a);
    });
  });
}
async function as() {
  try {
    const t = await z("fg"), e = /^(\d+) (\d+) (\S+)$/.exec(t);
    if (!e) return;
    const n = Number(e[1]);
    if (n === process.pid) return;
    F = { pid: n, hwnd: e[2], exe: e[3] };
  } catch {
  }
}
function zc() {
  Tt || process.platform !== "win32" || (as(), Tt = setInterval(() => {
    as();
  }, 400));
}
function Vc() {
  Tt && (clearInterval(Tt), Tt = null);
}
async function Yc() {
  if (process.platform !== "win32")
    return { success: !1, message: "只有 Windows 能打开搜索" };
  try {
    k && !k.isDestroyed() && k.blur();
    const t = await z("search");
    return t !== "ok" ? { success: !1, message: t || "打不开搜索" } : { success: !0, message: "已打开搜索" };
  } catch (t) {
    return { success: !1, message: t instanceof Error ? t.message : String(t) };
  }
}
function ir(t, e) {
  F = { pid: (F == null ? void 0 : F.pid) ?? 0, hwnd: t, exe: e };
}
function yo(t) {
  (F == null ? void 0 : F.hwnd) === t && (F = null);
}
async function Xc(t) {
  if (!wo(t)) return !1;
  const e = await z(`list ${t}`);
  if (!e || e === "none" || e.startsWith("err")) return !1;
  const n = e.split("|").map((i) => {
    const [a, c] = i.trim().split(" ");
    return { hwnd: a, minimized: c === "m" };
  }).filter((i) => /^\d+$/.test(i.hwnd));
  if (n.length === 0) return !1;
  k && !k.isDestroyed() && k.blur();
  const r = n.find((i) => !i.minimized && i.hwnd === (F == null ? void 0 : F.hwnd));
  if (r) {
    const i = await z(`min ${r.hwnd}`);
    return i === "ok" && yo(r.hwnd), i === "ok";
  }
  const s = n.find((i) => !i.minimized) ?? n[0], o = await z(`act ${s.hwnd}`);
  return o === "ok" && ir(s.hwnd, t), o === "ok";
}
async function Jc(t) {
  for (let e = 0; e < 8; e += 1) {
    await new Promise((n) => setTimeout(n, 350));
    try {
      const n = await z(`list ${t}`);
      if (!n || n === "none" || n.startsWith("err")) continue;
      const r = n.split("|").map((i) => {
        const [a, c] = i.trim().split(" ");
        return { hwnd: a, minimized: c === "m" };
      }).filter((i) => /^\d+$/.test(i.hwnd)), s = r.find((i) => !i.minimized) ?? r[0];
      if (!s) continue;
      if (k && !k.isDestroyed() && k.blur(), await z(`act ${s.hwnd}`) === "ok") {
        ir(s.hwnd, t);
        return;
      }
    } catch {
    }
  }
}
const cs = /* @__PURE__ */ new Map(), Sn = [], mt = /* @__PURE__ */ new Map();
async function bo(t) {
  if (!/^\d+$/.test(t)) return "no";
  try {
    const e = await z(`alive ${t}`);
    if (e === "min" || e === "yes") return e;
  } catch {
    return "yes";
  }
  return "no";
}
async function Zc(t) {
  const e = new Map(t.map((o) => [o.hwnd, o]));
  for (const o of t) {
    const i = mt.get(o.hwnd), a = o.minimized && (i != null && i.title) ? i.title : o.title || (i == null ? void 0 : i.title) || o.title;
    mt.set(o.hwnd, {
      title: a,
      iconDataUrl: o.iconDataUrl || (i == null ? void 0 : i.iconDataUrl) || "",
      exePath: o.exePath || (i == null ? void 0 : i.exePath) || ""
    }), o.title = a, o.iconDataUrl = o.iconDataUrl || (i == null ? void 0 : i.iconDataUrl) || "";
  }
  const n = [...mt.keys()].filter((o) => !e.has(o));
  await Promise.all(
    n.map(async (o) => {
      const i = mt.get(o);
      if (!i) return;
      const a = await bo(o);
      if (a === "no") {
        mt.delete(o);
        return;
      }
      e.set(o, {
        hwnd: o,
        title: i.title,
        minimized: a === "min",
        active: !1,
        iconDataUrl: i.iconDataUrl,
        exePath: i.exePath
      });
    })
  );
  const r = new Set(e.keys()), s = [];
  for (const o of Sn) {
    const i = e.get(o);
    i && (s.push(i), e.delete(o));
  }
  for (const o of e.values()) s.push(o);
  return Sn.splice(
    0,
    Sn.length,
    ...s.map((o) => o.hwnd).filter((o) => r.has(o))
  ), s;
}
async function Qc(t) {
  const e = cs.get(t);
  if (e !== void 0) return e;
  let n = "";
  try {
    if (t && I(t)) {
      const r = await N.getFileIcon(t, { size: "small" });
      r.isEmpty() || (n = r.toDataURL());
    }
  } catch {
    n = "";
  }
  return cs.set(t, n), n;
}
async function So() {
  if (process.platform !== "win32") return [];
  const t = await z(`apps ${process.pid}`);
  if (!t || t === "none" || t.startsWith("err")) return [];
  const e = t.split(""), n = [];
  for (const r of e) {
    const [s, o, i, ...a] = r.split("	");
    if (!s || !/^\d+$/.test(s)) continue;
    const c = a.join("	").trim();
    c && n.push({
      hwnd: s,
      title: c,
      minimized: o === "m",
      active: (F == null ? void 0 : F.hwnd) === s,
      iconDataUrl: "",
      exePath: i ?? ""
    });
  }
  for (const r of n)
    r.iconDataUrl = await Qc(r.exePath);
  return (await Zc(n)).map((r) => ({
    hwnd: r.hwnd,
    title: r.title,
    minimized: r.minimized,
    active: r.active,
    iconDataUrl: r.iconDataUrl
  }));
}
async function el() {
  if (process.platform !== "win32") return [];
  const t = await z("nicons");
  if (!t || t === "none" || t.startsWith("err")) return [];
  const e = [];
  for (const n of t.split("")) {
    const [r, s, o] = n.split("	");
    !r || !/^\d+$/.test(r) || /onedrive/i.test(s || "") || e.push({
      id: r,
      name: s || "托盘",
      iconDataUrl: o ? `data:image/png;base64,${o}` : ""
    });
  }
  return e;
}
async function tl(t) {
  if (!/^\d+$/.test(t)) return { success: !1, message: "托盘图标无效" };
  k && !k.isDestroyed() && k.blur();
  const e = await z(`nclick ${t}`);
  return e !== "ok" ? { success: !1, message: e || "打不开托盘图标" } : { success: !0, message: "" };
}
async function nl(t) {
  if (!/^\d+$/.test(t)) return { success: !1, message: "窗口无效" };
  const n = (await So()).find((o) => o.hwnd === t);
  if (!n) return { success: !1, message: "窗口已关闭" };
  k && !k.isDestroyed() && k.blur();
  const r = !n.minimized && (F == null ? void 0 : F.hwnd) === t, s = await z(r ? `min ${t}` : `act ${t}`);
  return s !== "ok" ? { success: !1, message: s || "切换窗口失败" } : (r ? yo(t) : ir(t, (F == null ? void 0 : F.exe) ?? ""), { success: !0, message: "" });
}
async function rl(t) {
  const e = u.resolve(go()), n = u.resolve(String(t)), r = e.endsWith(u.sep) ? e : e + u.sep;
  if (!n.toLowerCase().startsWith(r.toLowerCase()) || !n.toLowerCase().endsWith(".lnk"))
    return { success: !1, message: "快捷方式路径无效" };
  const s = Gc(n);
  try {
    if (await Xc(s))
      return { success: !0, message: "" };
  } catch (i) {
    console.warn("[desktop-shell] 切换已有窗口失败，改为打开快捷方式", i);
  }
  const o = await te.openPath(n);
  return o ? { success: !1, message: o } : (wo(s) && Jc(s), { success: !0, message: "已打开" });
}
async function Bn(t) {
  if (!(!t || !/^\d+$/.test(t.hwnd)))
    try {
      if (await bo(t.hwnd) !== "yes") return;
      await z(`act ${t.hwnd}`);
    } catch {
    }
}
async function sl() {
  if (process.platform !== "win32")
    return { success: !1, message: "只有 Windows 能唤起虚拟键盘" };
  const t = F;
  k && !k.isDestroyed() && k.blur();
  const e = u.join(N.getPath("userData"), "touch-keyboard.ps1"), n = [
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
  ].join(`\r
`);
  he(e, n, "utf8");
  try {
    return await $(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", e],
      { windowsHide: !0, timeout: 15e3 }
    ), await Bn(t), { success: !0, message: "已切换虚拟键盘" };
  } catch (r) {
    const s = r instanceof Error ? r.message : String(r);
    console.warn("[desktop-shell] 触摸键盘切换失败，改开屏幕键盘", s);
    try {
      return ye("osk.exe", [], { detached: !0, stdio: "ignore", windowsHide: !1 }).unref(), await Bn(t), { success: !0, message: "已打开屏幕键盘" };
    } catch (o) {
      return {
        success: !1,
        message: o instanceof Error ? o.message : s
      };
    }
  }
}
function ol() {
  if (process.platform !== "win32")
    return { success: !1, message: "只有 Windows 能打开任务管理器" };
  const t = u.join(process.env.SystemRoot || "C:\\Windows", "System32", "taskmgr.exe");
  if (!I(t)) return { success: !1, message: "找不到任务管理器" };
  try {
    return ye(t, [], { detached: !0, stdio: "ignore", windowsHide: !1 }).unref(), { success: !0, message: "已打开任务管理器" };
  } catch (e) {
    return { success: !1, message: e instanceof Error ? e.message : String(e) };
  }
}
const _n = 320, En = 480;
function il() {
  X && !X.isDestroyed() && X.hide();
}
function al() {
  const t = xe.getPrimaryDisplay().bounds, e = k && !k.isDestroyed() ? k.getBounds().height : rt, n = t.x + t.width - _n - 8, r = t.y + t.height - e - En - 8;
  if (!X || X.isDestroyed()) {
    const s = ze(), o = new W({
      ...s ? { icon: s } : {},
      x: n,
      y: r,
      width: _n,
      height: En,
      frame: !1,
      thickFrame: !1,
      roundedCorners: !1,
      resizable: !1,
      movable: !1,
      minimizable: !1,
      maximizable: !1,
      skipTaskbar: !0,
      // 主动唤出的弹窗保持置顶（任务栏本体已不置顶，不受全屏游戏诉求影响）
      alwaysOnTop: !0,
      focusable: !0,
      show: !1,
      autoHideMenuBar: !0,
      backgroundColor: "#1b1b1b",
      webPreferences: {
        preload: u.join(V, "preload.cjs"),
        contextIsolation: !0,
        nodeIntegration: !1,
        sandbox: !1
      }
    });
    X = o, o.setAlwaysOnTop(!0, "pop-up-menu"), o.on("blur", () => {
      setTimeout(() => {
        o.isDestroyed() || !o.isVisible() || o.isFocused() || o.hide();
      }, 160);
    }), o.on("close", (i) => {
      be || (i.preventDefault(), o.hide());
    }), Ve(o, { shell: "taskbar", volume: "1" });
  }
  X.setBounds({ x: n, y: r, width: _n, height: En }), X.show(), X.focus();
}
function cl() {
  return X && !X.isDestroyed() && X.isVisible() ? (il(), !1) : (al(), !0);
}
async function ll() {
  const t = k && !k.isDestroyed() ? k : Q && !Q.isDestroyed() ? Q : void 0, e = {
    type: "warning",
    buttons: ["取消", "push 并关机"],
    defaultId: 0,
    cancelId: 0,
    title: "push 后关机",
    message: "git push 成功后 60 秒关机",
    detail: "将执行 git add、commit、push。push 失败则不关机，关机前可在底栏取消。",
    noLink: !0
  }, { response: n } = t ? await tt.showMessageBox(t, e) : await tt.showMessageBox(e);
  return n !== 1 ? { success: !1, message: "已取消" } : ti(void 0, { shutdownAfter: !0 });
}
const ul = "--disable-features=CalculateNativeWinOcclusion";
async function dl() {
  if (process.platform !== "win32") return;
  const t = [
    u.join(process.env.ProgramData || "C:\\ProgramData", "Microsoft", "Windows", "Start Menu", "Programs"),
    u.join(process.env.APPDATA || "", "Microsoft", "Windows", "Start Menu"),
    u.join(process.env.APPDATA || "", "Microsoft", "Internet Explorer", "Quick Launch", "User Pinned", "TaskBar")
  ], e = async (n) => {
    let r;
    try {
      r = await _.readdir(n, { withFileTypes: !0 });
    } catch {
      return;
    }
    for (const s of r) {
      const o = u.join(n, s.name);
      if (s.isDirectory()) {
        await e(o);
        continue;
      }
      if (s.name.toLowerCase().endsWith(".lnk"))
        try {
          const i = te.readShortcutLink(o);
          if (u.basename(i.target || "").toLowerCase() !== "qq.exe") continue;
          const a = i.args || "";
          if (a.includes("CalculateNativeWinOcclusion")) continue;
          te.writeShortcutLink(o, "update", {
            target: i.target,
            args: `${a} ${ul}`.trim()
          });
        } catch (i) {
          console.warn("[desktop-shell] 写入 QQ 启动参数失败", o, i);
        }
    }
  };
  for (const n of t) await e(n);
}
async function fl(t) {
  if (dc(), rr() && (oe = !0), dl(), Wc(), co(t), Pc(), setTimeout(Dt, 600), setTimeout(Dt, 1600), process.platform !== "win32" || (process.once("exit", () => {
    if (oe)
      try {
        sr();
      } catch (n) {
        console.warn("[desktop-shell] 退出时恢复任务栏失败", n);
      }
  }), zc(), !mc())) return;
  const e = await an(!0, { persist: !1 });
  Xe("native-taskbar-hidden", e.success ? "ok" : `失败：${e.message}`), e.success || console.warn("[desktop-shell] 启动时隐藏任务栏失败", e.message);
}
function D(t) {
  return u.resolve(t);
}
async function H(t) {
  await _.mkdir(u.dirname(t), { recursive: !0 });
}
const ls = /* @__PURE__ */ new Map(), ml = 5e3, hl = 25, pl = 5e3;
async function us(t) {
  const e = Date.now() + pl;
  for (await H(t); ; )
    try {
      const n = await _.open(t, "wx");
      await n.writeFile(String(process.pid), "utf8"), await n.close();
      return;
    } catch (n) {
      if (n.code !== "EEXIST") throw n;
      try {
        const r = await _.stat(t);
        if (Date.now() - r.mtimeMs > ml) {
          await _.unlink(t).catch(() => {
          });
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() > e)
        throw new Error(`获取文件锁超时：${t}`);
      await new Promise((r) => setTimeout(r, hl));
    }
}
async function ar(t, e) {
  const n = u.resolve(t), r = `${n}.lock`, o = (ls.get(n) ?? Promise.resolve()).then(
    async () => {
      await us(r);
      try {
        return await e();
      } finally {
        await _.unlink(r).catch(() => {
        });
      }
    },
    async () => {
      await us(r);
      try {
        return await e();
      } finally {
        await _.unlink(r).catch(() => {
        });
      }
    }
  );
  return ls.set(
    n,
    o.then(
      () => {
      },
      () => {
      }
    )
  ), o;
}
async function cr(t, e) {
  await H(t);
  const n = `${t}.${process.pid}.${Date.now()}.tmp`;
  await _.writeFile(n, e), await _.rename(n, t);
}
async function gl(t, e, n) {
  if (process.platform !== "win32") {
    await _.writeFile(t, e, "utf8");
    return;
  }
  const r = `${t}.${process.pid}.utf8tmp`;
  await _.writeFile(r, e, "utf8");
  const s = [
    "$utf8 = New-Object System.Text.UTF8Encoding $false",
    `$enc = [Text.Encoding]::GetEncoding(${n})`,
    `$t = [IO.File]::ReadAllText(${JSON.stringify(r)}, $utf8)`,
    `[IO.File]::WriteAllText(${JSON.stringify(t)}, $t, $enc)`
  ].join("; ");
  try {
    await $("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", s], {
      timeout: 12e4,
      windowsHide: !0
    });
  } finally {
    await _.unlink(r).catch(() => {
    });
  }
}
async function wl(t) {
  if (process.platform !== "win32")
    return await te.openPath(t) || null;
  const e = u.join(J(), ".vscode", "scripts", "open-cad-dxf.ps1");
  try {
    return await $(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", e, "-FilePath", t],
      { timeout: 9e4, windowsHide: !0 }
    ), null;
  } catch (n) {
    return n instanceof Error ? n.message : String(n);
  }
}
const yl = "app-cache", bl = "yesterday_review_daily_popup_last_date_v2", Sl = "yesterday_review_daily_popup_enabled_v1";
function Ce(t) {
  const e = t.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 180) || "key";
  return u.join(N.getPath("userData"), yl, `${e}.json`);
}
function _l(t) {
  t.on("close", (e) => {
    be || (e.preventDefault(), ic());
  });
}
function Ve(t, e) {
  if (Ge) {
    const n = new URL(Ge);
    for (const [r, s] of Object.entries(e))
      n.searchParams.set(r, s);
    t.loadURL(n.toString());
  } else {
    const n = u.join(nc, "index.html"), r = Xn(n).href, s = new URL(r);
    for (const [o, i] of Object.entries(e))
      s.searchParams.set(o, String(i));
    t.loadURL(s.toString());
  }
}
function lr(t) {
  t.on("focus", () => {
    !t.isDestroyed() && t.isFocused() && t.webContents.focus();
  });
}
function El(t) {
  try {
    const e = new URL(t);
    return e.protocol === "http:" || e.protocol === "https:";
  } catch {
    return !1;
  }
}
function Pl(t) {
  try {
    const e = new URL(t);
    return e.protocol === "file:" ? !0 : Ge ? e.origin === new URL(Ge).origin : !1;
  } catch {
    return !1;
  }
}
function Un(t) {
  return El(t) && !Pl(t);
}
function Tl(t) {
  t.setWindowOpenHandler(({ url: e }) => Un(e) ? (te.openExternal(e), { action: "deny" }) : { action: "allow" }), t.on("will-navigate", (e, n) => {
    Un(n) && (e.preventDefault(), te.openExternal(n));
  });
}
function Mt(t) {
  const e = W.fromWebContents(t.sender);
  !e || e.isDestroyed() || !e.isFocused() || t.sender.focus();
}
function Cl() {
  const t = ze(), e = new W({
    ...t ? { icon: t } : {},
    width: 580,
    height: 800,
    skipTaskbar: !0,
    webPreferences: {
      preload: u.join(V, "preload.cjs"),
      contextIsolation: !0,
      nodeIntegration: !1,
      sandbox: !1
    }
  });
  return Q = e, ac(), _l(e), lr(e), Ve(e, {}), e;
}
const ur = { width: 640, height: 820 }, Il = { width: 480, height: 132 }, dr = {
  todoTask: { width: 960, height: 820 },
  extraPartList: { width: 960, height: 820 },
  diary: { width: 1100, height: 860 },
  yesterdayReview: { width: 920, height: 860 },
  workflowHall: { width: 1100, height: 860 },
  materialPrepCalc: { width: 980, height: 820 },
  kagurataisen: { width: 1200, height: 860 }
}, j = 56, _o = "detached_windows.v1", ot = /* @__PURE__ */ new Map(), et = /* @__PURE__ */ new Map(), fr = /* @__PURE__ */ new Map(), ie = /* @__PURE__ */ new Map();
let Hn = !0;
function Eo(t) {
  return `detached_orb_position.v1.${t}`;
}
async function xl(t) {
  try {
    const e = await _.readFile(Ce(Eo(t)), "utf8"), n = JSON.parse(e), r = Number(n.x), s = Number(n.y);
    if (Number.isFinite(r) && Number.isFinite(s))
      return { x: Math.round(r), y: Math.round(s) };
  } catch {
  }
  return null;
}
function Al(t, e) {
  (async () => {
    try {
      const n = Ce(Eo(t));
      await H(n), await _.writeFile(
        n,
        JSON.stringify({ x: Math.round(e.x), y: Math.round(e.y) }),
        "utf8"
      );
    } catch {
    }
  })();
}
function mr(t, e) {
  const n = e ?? t.getBounds(), r = { x: Math.round(n.x), y: Math.round(n.y) };
  et.set(t.id, r);
  const s = ie.get(t.id);
  s && Al(s.initialTab, r);
}
function Dl(t) {
  if (!t || typeof t != "object")
    return null;
  const e = t, n = Number(e.x), r = Number(e.y);
  return !Number.isFinite(n) || !Number.isFinite(r) ? null : { x: Math.round(n), y: Math.round(r) };
}
function Po(t) {
  return t === "popup" || t === "float" ? t : void 0;
}
function Nl(t, e, n) {
  return n ?? (t.autoReview === "1" ? "popup" : "float");
}
function kl(t) {
  if (!t || typeof t != "object")
    return;
  const e = t, n = {};
  return (e.autoReview === !0 || e.autoReview === "1") && (n.autoReview = "1"), Object.keys(n).length > 0 ? n : void 0;
}
function Ll() {
  const t = [];
  for (const [e, n] of ie) {
    if (n.mode !== "float")
      continue;
    const r = W.fromId(e);
    if (!r || r.isDestroyed())
      continue;
    const s = r.getBounds(), i = it(ot.get(e)) ?? {
      x: s.x,
      y: s.y,
      width: n.defaultWidth,
      height: n.defaultHeight
    }, a = et.get(e) ?? { x: s.x, y: s.y }, c = Object.keys(n.extraQuery).length > 0 ? n.extraQuery : void 0;
    t.push({
      tab: n.initialTab,
      orbCollapsed: !0,
      expandedBounds: i,
      mode: "float",
      orbBounds: a,
      ...c ? { extraQuery: c } : {}
    });
  }
  return t;
}
function Oe() {
  Hn && (async () => {
    try {
      const t = Ce(_o);
      await ar(
        t,
        () => cr(t, JSON.stringify({ version: 1, windows: Ll() }))
      );
    } catch {
    }
  })();
}
async function Rl() {
  try {
    const t = await _.readFile(Ce(_o), "utf8"), e = JSON.parse(t);
    if (e.version !== 1 || !Array.isArray(e.windows))
      return [];
    const n = [];
    for (const r of e.windows) {
      if (!r || typeof r != "object")
        continue;
      const s = r, o = typeof s.tab == "string" ? s.tab : "";
      if (!Rt(o))
        continue;
      const i = it(s.expandedBounds);
      if (!i)
        continue;
      const a = Dl(s.orbBounds) ?? void 0, c = kl(s.extraQuery), l = Po(s.mode);
      n.push({
        tab: o,
        orbCollapsed: s.orbCollapsed === !0,
        expandedBounds: i,
        ...l ? { mode: l } : {},
        ...a ? { orbBounds: a } : {},
        ...c ? { extraQuery: c } : {}
      });
    }
    return n;
  } catch {
    return [];
  }
}
async function vl() {
  if (process.env.FEUDAL_ELECTRON_WINDOWS === "1") {
    Hn = !1;
    try {
      const t = await Rl();
      for (const e of t)
        e.mode !== "popup" && No(e.tab, e.extraQuery ?? {}, {
          orbBounds: e.orbBounds,
          expandedBounds: e.expandedBounds
        });
    } finally {
      Hn = !0, Oe();
    }
  }
}
function hr(t) {
  var s;
  const e = ie.get(t.id);
  if (!e || e.mode !== "popup" || ((s = e.extraQuery) == null ? void 0 : s.mini) === "1")
    return;
  const n = t.getBounds();
  if (n.width <= j || n.height <= j)
    return;
  const r = {
    x: n.x,
    y: n.y,
    width: n.width,
    height: n.height
  };
  ot.set(t.id, r), fr.set(e.initialTab, r);
}
function To(t) {
  const e = () => {
    if (t.isDestroyed())
      return;
    const n = ie.get(t.id);
    if (n) {
      if (n.mode === "float") {
        mr(t), Oe();
        return;
      }
      hr(t), Oe();
    }
  };
  t.on("moved", e), t.on("resized", e);
}
function Ol(t) {
  if (process.platform !== "win32" && process.platform !== "darwin")
    return;
  const e = j, n = e / 2, r = [];
  for (let s = 0; s < e; s += 1) {
    const o = s + 0.5 - n, i = Math.sqrt(Math.max(0, n * n - o * o)), a = Math.ceil(i * 2), c = Math.floor(n - i);
    a > 0 && r.push({ x: c, y: s, width: a, height: 1 });
  }
  t.setShape(r);
}
function it(t) {
  if (!t || typeof t != "object")
    return null;
  const e = t, n = {
    x: Number(e.x),
    y: Number(e.y),
    width: Number(e.width),
    height: Number(e.height)
  };
  return !Number.isFinite(n.x) || !Number.isFinite(n.y) || !Number.isFinite(n.width) || !Number.isFinite(n.height) || n.width <= j || n.height <= j ? null : n;
}
function ds(t, e) {
  t.setMinimumSize(j, j), t.setMaximumSize(j, j), t.setResizable(!1), t.setBounds(
    {
      x: e.x,
      y: e.y,
      width: j,
      height: j
    },
    !1
  ), mr(t, e), Ol(t);
}
function Xt(t, e, n) {
  var a, c, l, h;
  const r = ((n == null ? void 0 : n.hallTab) ?? "").trim(), s = ((n == null ? void 0 : n.excelPath) ?? "").trim().toLowerCase(), o = ((n == null ? void 0 : n.prepMachineName) ?? "").trim(), i = ((n == null ? void 0 : n.prepOrderFolderName) ?? "").trim();
  for (const [w, d] of ie) {
    if (d.initialTab !== t || e && d.mode !== e)
      continue;
    const m = (((a = d.extraQuery) == null ? void 0 : a.hallTab) ?? "").trim();
    if (r !== m)
      continue;
    const p = (((c = d.extraQuery) == null ? void 0 : c.excelPath) ?? "").trim().toLowerCase();
    if (s !== p)
      continue;
    const g = (((l = d.extraQuery) == null ? void 0 : l.prepMachineName) ?? "").trim();
    if (o !== g)
      continue;
    const f = (((h = d.extraQuery) == null ? void 0 : h.prepOrderFolderName) ?? "").trim();
    if (i !== f)
      continue;
    const y = W.fromId(w);
    if (y && !y.isDestroyed())
      return y;
  }
  return null;
}
function Co(t, e) {
  if (e.mini === "1")
    return "Kira 输入";
  if (e.hallTab === "material")
    return "备料汇总";
  if (e.hallTab === "catalog")
    return "整机目录BOM";
  if (e.hallTab === "partBom") {
    const r = (e.orderFolderName ?? "").trim();
    return r ? `零件 BOM · ${r}` : "零件 BOM";
  }
  const n = (e.prepMachineName ?? "").trim();
  if (n) {
    const r = (e.prepOrderFolderName ?? "").trim();
    return r ? `${n} · ${r}` : n;
  }
  return Ia[t];
}
function Io(t, e) {
  const n = String(t.hallTab ?? "").trim();
  (n === "tables" || n === "material" || n === "catalog" || n === "partBom") && (e.hallTab = n);
  const r = String(t.excelPath ?? "").trim();
  r && (e.excelPath = r);
  const s = String(t.assemblyPath ?? "").trim();
  s && (e.assemblyPath = s);
  const o = String(t.orderFolderName ?? "").trim();
  o && (e.orderFolderName = o);
  const i = String(t.exportType ?? "").trim();
  i && (e.exportType = i);
  const a = String(t.prepMachineName ?? "").trim();
  a && (e.prepMachineName = a);
  const c = String(t.prepOrderFolderName ?? "").trim();
  c && (e.prepOrderFolderName = c);
  const l = String(t.targetUnits ?? "").trim();
  l && (e.targetUnits = l);
}
function xo(t) {
  var r;
  const e = Xt(t, "float"), n = Xt(t, "popup");
  return !e && !n ? { open: !1 } : {
    open: !!e,
    orbCollapsed: !!e,
    popupOpen: !!n,
    visible: (r = e ?? n) == null ? void 0 : r.isVisible()
  };
}
function Wt(t) {
  const e = { tab: t, ...xo(t) };
  for (const n of W.getAllWindows())
    n.isDestroyed() || n.webContents.send("detached-window:status-changed", e);
}
const $l = "part-drawing-status:cache-updated";
let Ht = null;
function Ml() {
  for (const t of W.getAllWindows())
    t.isDestroyed() || t.webContents.send($l);
}
function Wl() {
  Ht && clearTimeout(Ht), Ht = setTimeout(() => {
    Ht = null, Ml();
  }, 150);
}
function Fl() {
  try {
    const t = ja(N.getPath("appData")), e = u.dirname(t), n = $n.toLowerCase();
    if (!I(e))
      try {
        rn(e, { recursive: !0 });
      } catch {
        return;
      }
    Is(e, (s, o) => {
      o && String(o).toLowerCase() === n && (s !== "change" && s !== "rename" || Wl());
    }).on("error", (s) => {
      console.warn("[part-drawing-status] fs.watch 错误", s);
    });
  } catch (t) {
    console.warn("[part-drawing-status] 监听落盘 JSON 失败", t);
  }
}
function Ao(t) {
  t.isMinimized() && t.restore(), t.show(), t.focus();
  const e = ie.get(t.id);
  e && Wt(e.initialTab);
}
function Bl(t) {
  for (const [e, n] of ie) {
    if (n.initialTab !== t)
      continue;
    const r = W.fromId(e);
    r && !r.isDestroyed() && r.close();
  }
}
function Do(t, e) {
  t.on("close", () => {
    t.isDestroyed() || hr(t);
  }), t.on("closed", () => {
    ot.delete(t.id), et.delete(t.id), ie.delete(t.id), Oe(), Wt(e);
  });
}
function Ul(t, e) {
  const n = it(e);
  if (n)
    return n;
  const r = it(fr.get(t));
  if (r)
    return r;
  const s = dr[t] ?? ur;
  return { width: s.width, height: s.height };
}
function No(t, e = {}, n) {
  if (process.env.FEUDAL_ELECTRON_WINDOWS !== "1") {
    st({
      initialTab: t,
      detached: "1",
      windowMode: "float",
      ...e
    });
    return;
  }
  const r = Xt(t, "float", e);
  if (r) {
    Ao(r);
    return;
  }
  const s = ze(), o = dr[t] ?? ur, i = Co(t, e), a = (n == null ? void 0 : n.orbBounds) ?? null, c = a ?? { x: 0, y: 0 }, l = new W({
    ...s ? { icon: s } : {},
    x: c.x,
    y: c.y,
    width: j,
    height: j,
    minWidth: j,
    minHeight: j,
    maxWidth: j,
    maxHeight: j,
    resizable: !1,
    frame: !1,
    transparent: !0,
    backgroundColor: "#00000000",
    hasShadow: !1,
    alwaysOnTop: !0,
    skipTaskbar: !0,
    title: i,
    show: !1,
    webPreferences: {
      preload: u.join(V, "preload.cjs"),
      contextIsolation: !0,
      nodeIntegration: !1,
      sandbox: !1
    }
  });
  n != null && n.expandedBounds ? ot.set(l.id, n.expandedBounds) : ot.set(l.id, {
    x: c.x,
    y: c.y,
    width: o.width,
    height: o.height
  }), ie.set(l.id, {
    initialTab: t,
    defaultWidth: o.width,
    defaultHeight: o.height,
    extraQuery: e,
    orbCollapsed: !0,
    mode: "float"
  }), a ? et.set(l.id, a) : xl(t).then((h) => {
    h && !l.isDestroyed() && (et.set(l.id, h), ds(l, h));
  }), To(l), Do(l, t), lr(l), l.once("ready-to-show", () => {
    const h = et.get(l.id) ?? a ?? (() => {
      const w = xe.getPrimaryDisplay(), { width: d, height: m } = w.workAreaSize, { x: p, y: g } = w.workArea;
      return {
        x: Math.round(p + d - j - 24),
        y: Math.round(g + m - j - 24)
      };
    })();
    ds(l, h), l.show(), Dt(), Oe(), Wt(t);
  }), Ve(l, {
    initialTab: t,
    detached: "1",
    windowMode: "float",
    ...e
  });
}
function cn(t, e = {}) {
  if (process.env.FEUDAL_ELECTRON_WINDOWS !== "1") {
    st({
      initialTab: t,
      detached: "1",
      windowMode: "popup",
      ...e
    });
    return;
  }
  const n = Xt(t, "popup", e);
  if (n) {
    Ao(n);
    return;
  }
  const r = e.mini === "1", s = ze(), o = r ? Il : dr[t] ?? ur, i = Co(t, e), a = r ? { width: o.width, height: o.height } : Ul(t), c = new W({
    ...s ? { icon: s } : {},
    ...a,
    minWidth: r ? 260 : 320,
    minHeight: r ? 90 : 240,
    // 迷你输入浮窗：无边框（无标题栏/菜单栏），拖动与关闭由渲染层承接
    frame: !r,
    ...r ? { autoHideMenuBar: !0 } : {},
    alwaysOnTop: r,
    skipTaskbar: r,
    title: i,
    show: !1,
    webPreferences: {
      preload: u.join(V, "preload.cjs"),
      contextIsolation: !0,
      nodeIntegration: !1,
      sandbox: !1
    }
  });
  ie.set(c.id, {
    initialTab: t,
    defaultWidth: o.width,
    defaultHeight: o.height,
    extraQuery: e,
    orbCollapsed: !1,
    mode: "popup"
  });
  const l = it(a);
  l && (fr.set(t, l), ot.set(c.id, l)), To(c), Do(c, t), lr(c), c.once("ready-to-show", () => {
    hr(c), c.show(), Oe(), Wt(t);
  }), Ve(c, {
    initialTab: t,
    detached: "1",
    windowMode: "popup",
    ...e
  });
}
function fs(t, e = {}, n, r) {
  if (!Rt(t))
    return;
  if ((Aa(t) ? "popup" : Nl(e, n, r == null ? void 0 : r.mode)) === "popup") {
    cn(t, e);
    return;
  }
  No(t, e);
}
N.on("web-contents-created", (t, e) => {
  Tl(e);
});
N.whenReady().then(async () => {
  Xe("whenReady");
  const t = Ge ? Li.defaultSession.clearCache().then(() => Xe("clearCache-done")).catch((e) => {
    console.warn("[electron] 清空 HTTP 缓存失败（忽略）", e);
  }) : Promise.resolve();
  fl(t), Hl(), N.on("activate", () => {
    const e = k;
    if (e && !e.isDestroyed()) {
      e.show();
      return;
    }
    co();
  });
}).catch((t) => {
  console.error("[electron] app.whenReady 失败", t);
});
async function Hl() {
  Fl(), Gl();
  try {
    await rd(), await ku(), Nr(), Qu(), Ft(), hu();
  } catch (t) {
    console.error("[electron] 后台服务启动失败", t);
  }
}
N.on("window-all-closed", () => {
  k && !k.isDestroyed() || process.platform !== "darwin" && N.quit();
});
N.on("before-quit", (t) => {
  be = !0, Oe(), on(), qt || uc(), process.platform === "win32" && !qt && !Zr && (t.preventDefault(), Jr || (Jr = !0, Tc().catch((n) => {
    console.warn("[desktop-shell] 退出时恢复任务栏失败", n);
  }).finally(() => {
    Zr = !0, N.quit();
  }))), Qo(), !qt && !K.settled && (t.preventDefault(), qn().finally(() => {
    N.quit();
  }));
});
N.on("browser-window-created", (t, e) => {
  process.platform === "win32" && e.on("query-session-end", (n) => {
    if (Qo(), K.settled) return;
    if (de.cached !== !0) {
      qn();
      return;
    }
    if (Array.isArray(n.reasons) && n.reasons.length > 0 && n.reasons.every((s) => s === "close-app"))
      return;
    const r = Array.isArray(n.reasons) && n.reasons.includes("logoff");
    n.preventDefault(), (async () => {
      try {
        await qn(), K.rearmDone || (K.rearmDone = !0, await ei(
          3,
          r ? "关机自动 push 已完成，注销" : "关机自动 push 已完成，3 秒后继续关机",
          r ? "/l" : "/s"
        ));
      } catch {
      } finally {
        K.settled = !0, K.settledAt = Date.now();
      }
    })();
  });
});
N.on("will-quit", () => {
  if (process.platform === "win32" && (oe || rr()))
    try {
      sr();
    } catch (t) {
      console.warn("[desktop-shell] 退出时恢复任务栏失败", t);
    }
  cc(), Cc(), Jo(), Zo(), pu(), Ar(), ed();
});
S.handle("fs:readText", async (t, e) => {
  const n = D(String(e));
  return await _.readFile(n, "utf8");
});
S.handle("fs:stat", async (t, e) => {
  const n = D(String(e));
  try {
    const r = await _.stat(n);
    return { exists: !0, mtimeMs: r.mtimeMs, size: r.size };
  } catch {
    return { exists: !1, mtimeMs: 0, size: 0 };
  }
});
S.handle("fs:readBinary", async (t, e) => {
  const n = D(String(e));
  return (await _.readFile(n)).toString("base64");
});
S.handle("app:relaunch", () => {
  setTimeout(() => {
    be = !0, qt = !0, N.relaunch(), N.quit();
  }, 120);
});
S.handle("fs:writeText", async (t, e, n, r) => {
  const s = D(String(e));
  await H(s);
  const o = String(r || "utf8").toLowerCase();
  if (o === "gbk" || o === "gb2312" || o === "cp936") {
    await gl(s, String(n), 936);
    return;
  }
  await _.writeFile(s, String(n), "utf8");
});
S.handle("plugin-logs:read", async () => {
  var e, n, r;
  const t = u.join(N.getPath("appData"), "SolidWorksAddinStudy", "plugin_logs.db");
  try {
    const s = await ue(), o = new s.Database(await _.readFile(t));
    let i = [], a = !1, c = !1;
    try {
      i = ((e = o.exec("SELECT id, timestamp_ms, plugin, title, content, year, month, day, local_date, caller_folder FROM plugin_logs ORDER BY timestamp_ms DESC, id DESC LIMIT 200")[0]) == null ? void 0 : e.values) ?? [], a = !0, c = !0;
    } catch {
      try {
        i = ((n = o.exec("SELECT id, timestamp_ms, plugin, title, content, year, month, day, local_date FROM plugin_logs ORDER BY timestamp_ms DESC, id DESC LIMIT 200")[0]) == null ? void 0 : n.values) ?? [], a = !0;
      } catch {
        i = ((r = o.exec("SELECT id, timestamp_ms, plugin, title, content FROM plugin_logs ORDER BY timestamp_ms DESC, id DESC LIMIT 200")[0]) == null ? void 0 : r.values) ?? [];
      }
    }
    return o.close(), i.map((l) => ({
      id: Number(l[0]),
      timestamp: Number(l[1]),
      plugin: String(l[2] ?? ""),
      title: String(l[3] ?? ""),
      content: String(l[4] ?? ""),
      year: a && l[5] != null ? Number(l[5]) : void 0,
      month: a && l[6] != null ? Number(l[6]) : void 0,
      day: a && l[7] != null ? Number(l[7]) : void 0,
      localDate: a && l[8] != null ? String(l[8]) : void 0,
      callerFolder: c && l[9] != null ? String(l[9]) : void 0
    }));
  } catch {
    return [];
  }
});
S.handle("plugin-logs:clear", async () => {
  const t = u.join(N.getPath("appData"), "SolidWorksAddinStudy", "plugin_logs.db"), e = await ue(), n = new e.Database(await _.readFile(t));
  n.run("DELETE FROM plugin_logs");
  const r = n.export();
  n.close(), await _.writeFile(t, Buffer.from(r));
});
const ko = "t-startup.log";
function Lo() {
  const t = process.env.APP_ROOT ?? u.join(V, "..");
  return u.join(t, ko);
}
function jl(t) {
  return t[0] === 255 && t[1] === 254 ? t.toString("utf16le").slice(1) : t.toString("utf8");
}
S.handle("t-startup-log:read", async () => {
  const t = Lo();
  try {
    const [e, n] = await Promise.all([_.readFile(t), _.stat(t)]);
    return {
      exists: !0,
      content: jl(e),
      mtimeMs: n.mtimeMs,
      size: e.length
    };
  } catch {
    return { exists: !1, content: "", mtimeMs: 0, size: 0 };
  }
});
S.handle("t-startup-log:clear", async () => {
  const t = Lo();
  try {
    return await _.writeFile(t, "", "utf8"), { ok: !0 };
  } catch (e) {
    return { ok: !1, error: e instanceof Error ? e.message : String(e) };
  }
});
async function Gl() {
  var e, n, r;
  const t = u.join(N.getPath("appData"), "SolidWorksAddinStudy", "plugin_logs.db");
  if (I(t))
    try {
      const s = await ue(), o = new s.Database(await _.readFile(t));
      try {
        const i = o.exec("SELECT COUNT(*) FROM plugin_logs WHERE plugin = '启动脚本'"), a = Number(((r = (n = (e = i[0]) == null ? void 0 : e.values) == null ? void 0 : n[0]) == null ? void 0 : r[0]) ?? 0);
        if (a > 0) {
          o.run("DELETE FROM plugin_logs WHERE plugin = '启动脚本'");
          const c = o.export();
          await _.writeFile(t, Buffer.from(c)), console.warn(`[electron] 已从插件日志库清理 ${a} 条历史 t.ps1 日志行`);
        }
      } finally {
        o.close();
      }
    } catch (s) {
      console.warn("[electron] 清理插件日志库中的 t.ps1 历史行失败（忽略）", s);
    }
}
S.handle("kira:auto-login", async () => {
  try {
    const t = [
      u.join(N.getAppPath(), "..", "..", "KiraAI", "data", "webui.json"),
      "E:\\code\\KiraAI\\data\\webui.json"
    ];
    let e = "";
    for (const s of t)
      try {
        const o = JSON.parse(await _.readFile(s, "utf-8"));
        if (o.access_token) {
          e = o.access_token;
          break;
        }
      } catch {
      }
    if (!e)
      return { error: "未找到 KiraAI 访问令牌（E:\\code\\KiraAI\\data\\webui.json）" };
    const n = await fetch("http://127.0.0.1:5267/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ access_token: e })
    });
    if (!n.ok) return { error: `KiraAI 登录失败（HTTP ${n.status}）` };
    const r = await n.json();
    return r.access_token ? { jwt: r.access_token } : { error: "KiraAI 登录响应缺少 token" };
  } catch (t) {
    return { error: `KiraAI 登录异常：${String(t)}` };
  }
});
const Ro = 5267, ql = u.join("data", "kira_assistant.log"), ms = 4e5;
function vo(t) {
  return [
    typeof (t == null ? void 0 : t.projectPath) == "string" ? t.projectPath.trim() : "",
    u.join(N.getAppPath(), "..", "..", "KiraAI"),
    "E:\\code\\KiraAI"
  ].filter((e) => e.length > 0);
}
function jn(t) {
  return u.join(t, ql);
}
function pr(t) {
  for (const e of vo(t)) {
    const n = u.join(e, "venv", "Scripts", "python.exe"), r = u.join(e, "main.py");
    if (I(n) && I(r)) return e;
  }
  return null;
}
function Oo(t) {
  for (const n of vo(t)) {
    const r = jn(n);
    if (I(r)) return r;
  }
  const e = pr(t);
  return e ? jn(e) : null;
}
async function Gn() {
  try {
    const { stdout: t } = await $("netstat.exe", ["-ano"]);
    for (const e of t.split(`
`)) {
      if (!e.includes(`:${Ro} `) || !e.includes("LISTENING")) continue;
      const n = e.trim().split(/\s+/), r = Number(n[n.length - 1]);
      if (Number.isInteger(r) && r > 0) return r;
    }
  } catch {
  }
  return null;
}
function $o(t) {
  const e = u.join(t, "venv", "Scripts", "python.exe"), n = u.join(t, "data");
  rn(n, { recursive: !0 });
  const r = jn(t), s = (/* @__PURE__ */ new Date()).toLocaleString("zh-CN", { hour12: !1 });
  nt(r, `
===== ${s} 启动 KiraAI（后台无窗口） =====
`, "utf8");
  const o = xs(r, "a");
  try {
    const i = ye(e, ["-u", "main.py", "--disable-webui-auth"], {
      cwd: t,
      detached: !0,
      windowsHide: !0,
      stdio: ["ignore", o, o],
      env: {
        ...process.env,
        PYTHONUNBUFFERED: "1",
        PYTHONIOENCODING: "utf-8"
      }
    });
    return i.on("error", (a) => {
      try {
        nt(
          r,
          `[工作助手] 进程错误：${a instanceof Error ? a.message : String(a)}
`,
          "utf8"
        );
      } catch {
      }
    }), i.unref(), i.pid ? {
      success: !0,
      message: "已在后台启动 KiraAI（不弹出终端），日志在本页下方，服务就绪后会自动加载。",
      detached: !0
    } : { success: !1, message: "未能创建 KiraAI 进程（无 PID）。" };
  } catch (i) {
    return {
      success: !1,
      message: `KiraAI 启动失败：${i instanceof Error ? i.message : String(i)}`
    };
  } finally {
    try {
      As(o);
    } catch {
    }
  }
}
S.handle(
  "kira:start",
  async (t, e) => {
    if (process.platform !== "win32")
      return { success: !1, message: "KiraAI 启动当前仅在 Windows 上可用。" };
    if (await Gn() !== null)
      return { success: !0, message: "KiraAI 已在运行（端口已监听），无需再次启动。" };
    const n = pr(e);
    return n ? $o(n) : {
      success: !1,
      message: "未找到 KiraAI（目录下需同时存在 main.py 与 venv\\Scripts\\python.exe）。请在通用设置中填写正确的本地项目地址。"
    };
  }
);
S.handle("kira:read-log", async (t, e) => {
  const n = Oo(e);
  if (!n || !I(n))
    return { exists: !1, content: "", mtimeMs: 0, size: 0, path: n ?? "" };
  try {
    const r = Yn(n);
    let s = Lt(n, "utf8");
    return s.length > ms && (s = s.slice(-ms)), { exists: !0, content: s, mtimeMs: r.mtimeMs, size: r.size, path: n };
  } catch (r) {
    return {
      exists: !1,
      content: "",
      mtimeMs: 0,
      size: 0,
      path: n,
      error: r instanceof Error ? r.message : String(r)
    };
  }
});
S.handle("kira:clear-log", async (t, e) => {
  const n = Oo(e);
  if (!n) return { ok: !1, error: "未找到 KiraAI 日志文件" };
  try {
    return he(n, "", "utf8"), { ok: !0 };
  } catch (r) {
    return { ok: !1, error: r instanceof Error ? r.message : String(r) };
  }
});
S.handle(
  "kira:restart",
  async (t, e) => {
    if (process.platform !== "win32")
      return { success: !1, message: "KiraAI 重启当前仅在 Windows 上可用。" };
    const n = await Gn();
    if (n === null)
      return {
        success: !1,
        message: `未发现正在运行的 KiraAI（端口 ${Ro} 无监听进程）。`
      };
    try {
      await $("taskkill", ["/F", "/T", "/PID", String(n)]);
    } catch (o) {
      return {
        success: !1,
        message: `结束 KiraAI 进程失败：${o instanceof Error ? o.message : String(o)}`
      };
    }
    for (let o = 0; o < 20 && await Gn() !== null; o++)
      await new Promise((i) => setTimeout(i, 500));
    const r = pr(e);
    if (!r)
      return {
        success: !1,
        message: "重启时未找到 KiraAI（目录下需同时存在 main.py 与 venv\\Scripts\\python.exe）。请在通用设置中填写正确的本地项目地址。"
      };
    const s = $o(r);
    return s.success ? { ...s, message: "已后台重启 KiraAI，日志在本页下方，服务就绪后会自动恢复。" } : s;
  }
);
const Kl = "E:\\别人的code\\PA_Agent", zl = u.join("data", "pa_agent_launcher.log"), hs = 4e5;
function ln() {
  return Kl;
}
function gr(t) {
  return u.join(t, ".venv", "Scripts", "python.exe");
}
function un(t) {
  return u.join(t, zl);
}
function Mo(t) {
  return I(gr(t)) && I(u.join(t, "run.py"));
}
async function wr() {
  try {
    const { stdout: t } = await $(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Get-CimInstance Win32_Process -Filter "Name='python.exe' OR Name='pythonw.exe'" | Where-Object { ($_.CommandLine -match 'run\\.py') -and (($_.CommandLine -match 'PA_Agent') -or ($_.ExecutablePath -match 'PA_Agent')) } | ForEach-Object { $_.ProcessId }`
      ],
      { timeout: 1e4, windowsHide: !0 }
    );
    return t.split(/\r?\n/).map((e) => Number(e.trim())).filter((e) => Number.isInteger(e) && e > 0);
  } catch {
  }
  return [];
}
function Vl(t) {
  const e = gr(t);
  rn(u.join(t, "data"), { recursive: !0 });
  const n = un(t), r = (/* @__PURE__ */ new Date()).toLocaleString("zh-CN", { hour12: !1 });
  nt(n, `
===== ${r} 启动 PA_Agent（后台无窗口） =====
`, "utf8");
  const s = xs(n, "a");
  try {
    const o = ye(e, ["-u", "run.py"], {
      cwd: t,
      detached: !0,
      windowsHide: !0,
      stdio: ["ignore", s, s],
      env: {
        ...process.env,
        PYTHONUNBUFFERED: "1",
        PYTHONIOENCODING: "utf-8"
      }
    });
    return o.on("error", (i) => {
      try {
        nt(
          n,
          `[PA_Agent] 进程错误：${i instanceof Error ? i.message : String(i)}
`,
          "utf8"
        );
      } catch {
      }
    }), o.unref(), o.pid ? {
      success: !0,
      message: "已在后台启动 PA_Agent（不弹出终端），程序窗口出现后即可使用，日志在本页下方。",
      detached: !0
    } : { success: !1, message: "未能创建 PA_Agent 进程（无 PID）。" };
  } catch (o) {
    return {
      success: !1,
      message: `PA_Agent 启动失败：${o instanceof Error ? o.message : String(o)}`
    };
  } finally {
    try {
      As(s);
    } catch {
    }
  }
}
S.handle("pa-agent:start", async () => {
  if (process.platform !== "win32")
    return { success: !1, message: "PA_Agent 管理当前仅在 Windows 上可用。" };
  const t = ln();
  if (!Mo(t))
    return {
      success: !1,
      message: `未找到 PA_Agent 部署（需同时存在 run.py 与 .venv\\Scripts\\python.exe）：${t}`
    };
  const e = await wr();
  return e.length > 0 ? {
    success: !0,
    message: `PA_Agent 已在运行（PID ${e.join("、")}），无需再次启动。`
  } : Vl(t);
});
S.handle("pa-agent:stop", async () => {
  if (process.platform !== "win32")
    return { success: !1, message: "PA_Agent 管理当前仅在 Windows 上可用。" };
  const t = await wr();
  if (t.length === 0)
    return { success: !0, message: "PA_Agent 未在运行。" };
  const e = [];
  for (const n of t)
    try {
      await $("taskkill", ["/F", "/T", "/PID", String(n)]);
    } catch (r) {
      e.push(`PID ${n}：${r instanceof Error ? r.message : String(r)}`);
    }
  return e.length > 0 ? { success: !1, message: `结束 PA_Agent 进程失败：${e.join("；")}` } : { success: !0, message: `已结束 PA_Agent 进程树（${t.length} 个进程）。` };
});
S.handle("pa-agent:status", async () => {
  const t = ln(), e = process.platform === "win32" ? await wr() : [];
  return {
    running: e.length > 0,
    pids: e,
    installed: Mo(t),
    projectDir: t,
    pythonPath: gr(t),
    logPath: un(t)
  };
});
S.handle("pa-agent:read-log", async () => {
  const t = un(ln());
  if (!I(t))
    return { exists: !1, content: "", mtimeMs: 0, size: 0, path: t };
  try {
    const e = Yn(t);
    let n = Lt(t, "utf8");
    return n.length > hs && (n = n.slice(-hs)), { exists: !0, content: n, mtimeMs: e.mtimeMs, size: e.size, path: t };
  } catch (e) {
    return {
      exists: !1,
      content: "",
      mtimeMs: 0,
      size: 0,
      path: t,
      error: e instanceof Error ? e.message : String(e)
    };
  }
});
S.handle("pa-agent:clear-log", async () => {
  const t = un(ln());
  if (!I(t)) return { ok: !1, error: "还没有 PA_Agent 启动日志文件" };
  try {
    return he(t, "", "utf8"), { ok: !0 };
  } catch (e) {
    return { ok: !1, error: e instanceof Error ? e.message : String(e) };
  }
});
const ps = "https://github.com/xxynet/KiraAI.git", Yl = [
  "https://gh-proxy.com/",
  "https://ghfast.top/",
  "https://github.moeyy.xyz/"
];
S.handle(
  "kira:download",
  async (t, e) => {
    const n = typeof (e == null ? void 0 : e.parentDir) == "string" ? e.parentDir.trim() : "";
    if (!n) return { success: !1, message: "未指定下载文件夹。" };
    if (!I(n))
      return { success: !1, message: `文件夹不存在：${n}` };
    const r = u.join(n, "KiraAI");
    if (I(u.join(r, "main.py")))
      return {
        success: !1,
        message: `该文件夹下已有 KiraAI（存在 main.py）：${r}`
      };
    if (I(r) && (await _.readdir(r)).length > 0)
      return {
        success: !1,
        message: `该文件夹下已有同名 KiraAI 目录且非空，请换一个文件夹或手动清空后重试：${r}`
      };
    const s = (i) => {
      t.sender.isDestroyed() || t.sender.send("kira:download-progress", i);
    }, o = [
      ...Yl.map((i) => `${i}${ps}`),
      ps
    ];
    for (const i of o) {
      s({ phase: "clone", url: i, message: `正在下载：${i}` }), await _.rm(r, { recursive: !0, force: !0 });
      try {
        await new Promise((a, c) => {
          var d;
          const l = ye(
            "git",
            ["clone", "--progress", i, r],
            { windowsHide: !0, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }
          );
          let h = -1, w = "";
          (d = l.stderr) == null || d.on("data", (m) => {
            const p = m.toString(), g = [...p.matchAll(/(\d{1,3})%/g)];
            if (g.length > 0) {
              const f = Number(g[g.length - 1][1]);
              f !== h && (h = f, s({ phase: "clone", url: i, percent: f, message: "正在下载…" }));
            }
            w = (w + p).slice(-2e3);
          }), l.on("error", (m) => {
            m.code === "ENOENT" ? c(new Error("未找到 git，请先安装 Git（https://git-scm.com）并加入 PATH。")) : c(m);
          }), l.on("close", (m) => {
            if (m === 0) {
              a();
              return;
            }
            const p = w.trim().split(`
`).filter(Boolean).pop();
            c(new Error(p || `git clone 退出码 ${m}`));
          });
        });
      } catch (a) {
        const c = a instanceof Error ? a.message : String(a);
        if (c.startsWith("未找到 git"))
          return await _.rm(r, { recursive: !0, force: !0 }), { success: !1, message: c };
        continue;
      }
      return s({ phase: "done", url: i, message: `下载完成：${r}` }), {
        success: !0,
        message: `已下载到 ${r}，已填入「本地项目地址」，点「保存」即可启用 KiraAI 页（首次运行前需在项目里自建 venv 并安装依赖）。`,
        projectPath: r
      };
    }
    return await _.rm(r, { recursive: !0, force: !0 }), { success: !1, message: "所有镜像与直连均下载失败，请检查网络后重试。" };
  }
);
const Pn = 5273;
let jt = null, Wo = "";
const Xl = {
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
function Jl(t) {
  const e = [
    typeof t == "string" ? t.trim() : "",
    "C:\\othercode\\chili3d-0.7.0"
  ].filter((n) => n.length > 0);
  for (const n of e) {
    if (I(u.join(n, "dist", "index.html")))
      return u.join(n, "dist");
    if (I(u.join(n, "index.html")))
      return n;
  }
  return null;
}
function Zl(t) {
  return new Promise((e) => {
    const n = jt, r = () => {
      const s = Ls((o, i) => {
        try {
          const a = decodeURIComponent((o.url ?? "/").split("?")[0]), c = a === "/" ? "index.html" : a.replace(/^\/+/, ""), l = u.normalize(u.join(t, c));
          if (!l.startsWith(u.normalize(t + u.sep)) && l !== u.normalize(t)) {
            i.writeHead(403), i.end("Forbidden");
            return;
          }
          if (!I(l) || !Yn(l).isFile()) {
            i.writeHead(404), i.end("Not Found");
            return;
          }
          const h = Xl[u.extname(l).toLowerCase()] ?? "application/octet-stream";
          i.writeHead(200, { "Content-Type": h, "Cache-Control": "no-cache" }), Ns(l).pipe(i);
        } catch (a) {
          i.writeHead(500), i.end(`Internal Error: ${a instanceof Error ? a.message : String(a)}`);
        }
      });
      s.once("error", (o) => {
        e({
          success: !1,
          message: `Chili3D 本地服务启动失败（端口 ${Pn}）：${o instanceof Error ? o.message : String(o)}`
        });
      }), s.listen(Pn, "127.0.0.1", () => {
        jt = s, Wo = t, e({
          success: !0,
          message: `Chili3D 本地服务已就绪（http://127.0.0.1:${Pn}，托管 ${t}）。`
        });
      });
    };
    n ? (jt = null, n.close(() => r())) : r();
  });
}
S.handle(
  "chili3d:serve",
  async (t, e) => {
    const n = Jl(
      typeof (e == null ? void 0 : e.projectPath) == "string" ? e.projectPath : ""
    );
    return n ? jt && Wo === n ? { success: !0, message: "Chili3D 本地服务已在运行。" } : Zl(n) : {
      success: !1,
      message: "未找到 Chili3D（目录下需存在 dist\\index.html，或本身就是含 index.html 的 dist 目录）。请在通用设置中填写正确的本地项目地址。"
    };
  }
);
S.handle("fs:writeBinary", async (t, e, n) => {
  const r = D(String(e));
  await H(r), await _.writeFile(r, Buffer.from(String(n), "base64"));
});
S.handle(
  "fs:copyFile",
  async (t, e) => {
    const n = D(String((e == null ? void 0 : e.sourcePath) ?? "").trim()), r = D(String((e == null ? void 0 : e.destPath) ?? "").trim());
    if (!n || !r)
      return { success: !1, message: "sourcePath 与 destPath 不能为空" };
    try {
      await _.access(n);
    } catch {
      return { success: !1, message: `源文件不存在:${n}` };
    }
    return await H(r), await _.copyFile(n, r), { success: !0, message: "已复制", destPath: r };
  }
);
function Ql(t, e) {
  const n = u.relative(e, t);
  return !!n && !n.startsWith("..") && !u.isAbsolute(n);
}
async function Fo(t, e) {
  await _.mkdir(e, { recursive: !0 });
  let n = 0;
  const r = await _.readdir(t, { withFileTypes: !0 });
  for (const s of r) {
    if (s.name.startsWith("~$") || s.isSymbolicLink()) continue;
    const o = u.join(t, s.name), i = u.join(e, s.name);
    s.isDirectory() ? n += await Fo(o, i) : s.isFile() && (await _.copyFile(o, i), n += 1);
  }
  return n;
}
S.handle("fs:ensureDir", async (t, e) => {
  const n = D(String(e ?? "").trim());
  if (!n)
    return { success: !1, message: "dirPath 不能为空" };
  try {
    return await _.mkdir(n, { recursive: !0 }), { success: !0, message: "ok", path: n };
  } catch (r) {
    return {
      success: !1,
      message: r instanceof Error ? r.message : String(r)
    };
  }
});
S.handle(
  "fs:copyDirectory",
  async (t, e) => {
    const n = D(String((e == null ? void 0 : e.sourceDir) ?? "").trim()), r = D(String((e == null ? void 0 : e.destDir) ?? "").trim());
    if (!n || !r)
      return { success: !1, message: "sourceDir 与 destDir 不能为空" };
    if (n.toLowerCase() === r.toLowerCase())
      return { success: !1, message: "目标目录不能与源目录相同" };
    if (Ql(r, n))
      return { success: !1, message: "目标目录不能位于源目录内" };
    try {
      if (!(await _.stat(n)).isDirectory())
        return { success: !1, message: "源路径不是文件夹" };
    } catch {
      return { success: !1, message: `源目录不存在:${n}` };
    }
    try {
      const s = await Fo(n, r);
      return {
        success: !0,
        message: `已复制 ${s} 个文件`,
        destDir: r,
        fileCount: s
      };
    } catch (s) {
      return {
        success: !1,
        message: s instanceof Error ? s.message : String(s)
      };
    }
  }
);
S.handle("fs:pathExists", async (t, e) => {
  const n = D(String(e ?? "").trim());
  if (!n) return !1;
  try {
    return await _.access(n), !0;
  } catch {
    return !1;
  }
});
S.handle(
  "fs:readdir",
  async (t, e, n) => {
    const r = D(String(e ?? "").trim());
    if (!r)
      return {
        success: !1,
        message: "dirPath 不能为空",
        names: [],
        entries: []
      };
    try {
      if (!(await _.stat(r)).isDirectory())
        return {
          success: !1,
          message: "路径不是文件夹",
          names: [],
          entries: []
        };
      let o = await _.readdir(r);
      const i = String((n == null ? void 0 : n.extension) ?? "").trim().toLowerCase();
      if (i) {
        const c = i.startsWith(".") ? i : `.${i}`;
        o = o.filter((l) => l.toLowerCase().endsWith(c));
      }
      const a = { success: !0, message: `ok:${o.length}`, names: o };
      return n != null && n.withFileTypes && (a.entries = await Promise.all(
        o.map(async (c) => ({
          name: c,
          isDirectory: await yr(u.join(r, c)).then((l) => l === "dir").catch(() => !1)
        }))
      )), a;
    } catch (s) {
      return {
        success: !1,
        message: s instanceof Error ? s.message : String(s),
        names: [],
        entries: []
      };
    }
  }
);
const eu = /[<>:"/\\|?*\u0000-\u001f]/g;
S.handle(
  "fs:deleteFiles",
  async (t, e) => {
    const r = (Array.isArray(e) ? e.map((i) => String(i ?? "").trim()) : []).filter((i) => i.length > 0);
    if (!r.length)
      return { success: !1, message: "filePaths 不能为空", deleted: [], errors: [] };
    const s = [], o = [];
    for (const i of r) {
      const a = D(i);
      try {
        if ((await _.stat(a)).isDirectory()) {
          o.push({ path: a, message: "路径是文件夹，拒绝删除" });
          continue;
        }
        await _.rm(a, { force: !0 }), s.push(a);
      } catch (c) {
        if (c.code === "ENOENT") {
          s.push(a);
          continue;
        }
        o.push({ path: a, message: c instanceof Error ? c.message : String(c) });
      }
    }
    return {
      success: o.length === 0,
      message: o.length === 0 ? `已删除 ${s.length} 个文件` : `已删除 ${s.length} 个，${o.length} 个失败`,
      deleted: s,
      errors: o
    };
  }
);
function Bo(t) {
  let e = String(t ?? "").replace(eu, "_").replace(/[. ]+$/g, "").trim();
  return e || (e = "未命名"), e.length > 180 && (e = e.slice(0, 180).trim() || "未命名"), e;
}
async function yr(t) {
  try {
    return (await _.stat(t)).isDirectory() ? "dir" : "file";
  } catch (e) {
    if (e.code === "ENOENT") return "missing";
    throw e;
  }
}
function gs(t) {
  return u.normalize(String(t)).replace(/\\/g, "/").toLowerCase();
}
S.handle(
  "fs:mkdirUniqueChild",
  async (t, e, n) => {
    const r = D(String(e ?? "")), s = Bo(String(n ?? ""));
    try {
      await _.mkdir(r, { recursive: !0 });
    } catch (o) {
      return {
        ok: !1,
        error: `无法创建或访问父目录:${o instanceof Error ? o.message : String(o)}`
      };
    }
    for (let o = 0; o < 500; o++) {
      const i = o === 0 ? s : `${s} (${o + 1})`, a = u.join(r, i), c = await yr(a);
      if (c === "missing")
        try {
          return await _.mkdir(a, { recursive: !0 }), { ok: !0, path: a };
        } catch (l) {
          return {
            ok: !1,
            error: `创建文件夹失败:${l instanceof Error ? l.message : String(l)}`
          };
        }
    }
    return { ok: !1, error: "无法生成唯一文件夹名(重试次数过多)" };
  }
);
S.handle("path:join", (t, e) => {
  const n = Array.isArray(e) ? e : [];
  return n.length ? u.join(...n.map((r) => String(r ?? ""))) : "";
});
S.handle(
  "fs:renameOrderDirectory",
  async (t, e, n) => {
    const r = D(String(e ?? "")), s = Bo(String(n ?? ""));
    let o;
    try {
      o = await _.stat(r);
    } catch {
      return { ok: !1, error: "原订单文件夹不存在或无法访问" };
    }
    if (!o.isDirectory())
      return { ok: !1, error: "原路径不是文件夹" };
    const i = u.dirname(r), a = gs(r);
    for (let c = 0; c < 500; c++) {
      const l = c === 0 ? s : `${s} (${c + 1})`, h = u.join(i, l);
      if (gs(h) === a)
        return { ok: !0, path: r };
      const w = await yr(h);
      if (w === "missing")
        try {
          return await _.rename(r, h), { ok: !0, path: h };
        } catch (d) {
          return {
            ok: !1,
            error: `重命名失败:${d instanceof Error ? d.message : String(d)}`
          };
        }
    }
    return { ok: !1, error: "目标文件夹名均被占用,无法重命名" };
  }
);
S.handle("dialog:openFile", async (t, e) => {
  const n = await tt.showOpenDialog({
    properties: ["openFile"],
    ...e
  });
  return Mt(t), n.canceled || !n.filePaths[0] ? null : n.filePaths[0];
});
S.handle("dialog:openFiles", async (t, e) => {
  const n = await tt.showOpenDialog({
    properties: ["openFile", "multiSelections"],
    ...e
  });
  return Mt(t), n.canceled ? [] : n.filePaths;
});
S.handle("dialog:openDirectory", async (t, e) => {
  const n = await tt.showOpenDialog({
    properties: ["openDirectory"],
    ...e
  });
  return Mt(t), n.canceled || !n.filePaths[0] ? null : n.filePaths[0];
});
S.handle("dialog:saveFile", async (t, e) => {
  const n = await tt.showSaveDialog(
    e
  );
  return Mt(t), n.canceled || !n.filePath ? null : n.filePath;
});
S.handle("app:getPath", (t, e) => N.getPath(e));
S.handle("system:hostname", () => Kt.hostname());
const Uo = "工作项目助手.lnk";
function tu() {
  if (process.platform !== "win32")
    return null;
  const t = process.env.APPDATA;
  return t ? u.join(t, "Microsoft", "Windows", "Start Menu", "Programs", "Startup") : null;
}
function Ho() {
  const t = process.env.APP_ROOT ?? u.join(V, "..");
  return u.join(t, "boot-start.ps1");
}
function jo() {
  const t = tu();
  return t ? u.join(t, Uo) : null;
}
function Go() {
  return process.platform === "win32" && I(Ho());
}
function qo() {
  const t = jo();
  if (Go() && t && I(t))
    return { enabled: !0, via: "startupShortcut", startupShortcutPath: t };
  const e = N.getLoginItemSettings();
  return {
    enabled: e.openAtLogin,
    via: e.openAtLogin ? "loginItem" : void 0,
    startupShortcutPath: t && I(t) ? t : null
  };
}
async function nu(t) {
  const e = jo(), n = Ho();
  if (!e)
    throw new Error("无法解析 Windows 启动文件夹。");
  if (!I(n))
    throw new Error(`缺少启动脚本:${n}`);
  if (!t) {
    I(e) && await _.unlink(e);
    return;
  }
  const r = u.dirname(n), s = `
$boot = @'
${n}
'@
$work = @'
${r}
'@
$lnk = @'
${e}
'@
$WshShell = New-Object -ComObject WScript.Shell
$sc = $WshShell.CreateShortcut($lnk)
$sc.TargetPath = "$env:SystemRoot\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"
$sc.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Minimized -File \`"$boot\`""
$sc.WorkingDirectory = $work
$sc.Description = "工作项目助手开机启动"
$sc.Save()
`.trim();
  await $(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", s],
    { windowsHide: !0 }
  );
}
async function ru(t) {
  return Go() ? (await nu(t), N.setLoginItemSettings({ openAtLogin: !1 })) : N.setLoginItemSettings({
    openAtLogin: t,
    path: process.execPath,
    args: t ? process.argv.slice(1).filter((e) => e !== "--updated") : []
  }), qo();
}
S.handle("app:getOpenAtLogin", () => qo());
S.handle("app:setOpenAtLogin", async (t, e) => {
  if (typeof e != "boolean")
    throw new Error("enabled 须为 boolean");
  return ru(e);
});
function su() {
  const t = process.env.APP_ROOT ?? u.join(V, "..");
  return u.join(t, "t.ps1");
}
async function ou() {
  if (process.platform !== "win32")
    throw new Error("仅支持 Windows。");
  const t = su();
  if (!I(t))
    throw new Error(`缺少启动脚本:${t}`);
  const e = u.dirname(t), n = N.getPath("desktop"), r = u.join(n, Uo), s = u.join(e, "node_modules", "electron", "dist", "electron.exe"), o = I(s) ? `${s},0` : "", i = u.join(e, "launch-t.vbs"), a = u.join(e, ko), c = [
    "'hidden launcher for t.ps1 (no console window); output -> t-startup.log",
    'Set sh = CreateObject("WScript.Shell")',
    `sh.CurrentDirectory = "${e.replace(/"/g, "")}"`,
    `sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ""& '${t.replace(/'/g, "")}' *> '${a.replace(/'/g, "")}'"" ", 0, False`
  ].join(`\r
`);
  await _.writeFile(i, c, "utf8");
  const l = `
$lnk = @'
${r}
'@
$vbs = @'
${i}
'@
$work = @'
${e}
'@
$icon = @'
${o}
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
  return await $(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", l],
    { windowsHide: !0 }
  ), r;
}
S.handle("app:createDesktopShortcut", () => ou());
S.handle("shell:openPath", async (t, e) => await te.openPath(D(String(e))) || null);
S.handle("shell:openCadDxf", async (t, e) => {
  const n = D(String(e));
  return wl(n);
});
async function iu(t, e) {
  const n = await fetch(ji(Rs(t)), {
    headers: { "User-Agent": "Mozilla/5.0" }
  });
  if (!n.ok) throw new Error(`行情接口返回 ${n.status}`);
  return Gi(await n.json(), t, e);
}
S.handle("stock:fetch-daily", async (t, e, n) => {
  const r = String(e ?? "").trim(), s = String(n ?? "").trim() || r;
  if (!/^\d{6}$/.test(r))
    return { code: r, name: s, klines: [], error: "请填写 6 位股票代码" };
  try {
    return await iu(r, s);
  } catch (o) {
    return {
      code: r,
      name: s,
      klines: [],
      error: o instanceof Error ? o.message : "行情加载失败"
    };
  }
});
S.handle("stock:fetch-big-money", async (t, e) => {
  const n = String(e ?? "").trim();
  try {
    return await Ca(n);
  } catch (r) {
    const s = r instanceof Error ? r.message : "大资金动向加载失败";
    return {
      code: n,
      lhb: [],
      blockTrades: [],
      flows: [],
      lhbNet60d: 0,
      blockAmt60d: 0,
      blockPremiumAmt60d: 0,
      mainIn5d: null,
      mainIn20d: null,
      bigBuySignal: !1,
      summary: s,
      error: s
    };
  }
});
S.handle("stock:fetch-pick-filters", async (t, e) => {
  const n = String(e ?? "").trim();
  try {
    return await da(n);
  } catch (r) {
    return {
      code: n,
      annualProfit: null,
      quarterlyProfit: null,
      banksAdded: [],
      bankAddedCount: 0,
      pickable: !1,
      profit: {
        annualProfit: null,
        quarterlyProfit: null,
        annual: null,
        quarterly: null,
        detail: r instanceof Error ? r.message : "挑股筛选失败",
        error: r instanceof Error ? r.message : "挑股筛选失败"
      },
      banks: {
        banksAdded: [],
        bankAddedCount: 0,
        changes: [],
        reportDatesChecked: [],
        detail: r instanceof Error ? r.message : "挑股筛选失败",
        error: r instanceof Error ? r.message : "挑股筛选失败"
      },
      detail: r instanceof Error ? r.message : "挑股筛选失败",
      error: r instanceof Error ? r.message : "挑股筛选失败"
    };
  }
});
S.handle("shell:openExternal", async (t, e) => {
  if (typeof e != "string" || !Un(e))
    return { ok: !1, error: "仅支持用默认浏览器打开 http(s) 外链" };
  try {
    return await te.openExternal(e), { ok: !0 };
  } catch (n) {
    return {
      ok: !1,
      error: n instanceof Error ? n.message : String(n)
    };
  }
});
S.handle("shell:showItemInFolder", (t, e) => {
  te.showItemInFolder(D(String(e)));
});
S.handle("plan-quota:query", async () => {
  const t = Xn(
    u.join(J(), "my_typescript", "server", "planQuota.mjs")
  ).href, { queryPlanQuotas: e } = await import(t);
  return e();
});
function J() {
  const t = process.env.APP_ROOT ?? u.join(V, "..");
  let e = u.resolve(t);
  for (let n = 0; n < 6; n += 1) {
    if (I(u.join(e, ".git"))) return e;
    const r = u.dirname(e);
    if (r === e) break;
    e = r;
  }
  return u.resolve(t, "..");
}
function se(t, e) {
  return [t, e].map((r) => (r == null ? "" : String(r)).trim()).filter(Boolean).join(`
`);
}
async function Ee(t, e, n = [], r) {
  const s = u.join(t, e), o = await gi();
  try {
    const { stdout: i, stderr: a } = await $(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        s,
        ...n
      ],
      {
        cwd: t,
        maxBuffer: 20971520,
        windowsHide: !0,
        env: o ? wi(o) : process.env
      }
    );
    return {
      success: !0,
      message: r,
      output: se(i, a) || void 0
    };
  } catch (i) {
    const a = i;
    return {
      success: !1,
      message: a.message || "PowerShell 脚本执行失败",
      output: se(a.stdout, a.stderr) || void 0,
      exitCode: typeof a.code == "number" ? a.code : void 0
    };
  }
}
async function au(t, e, n, r = [], s = "Python 脚本执行完成") {
  const o = u.join(t, e), i = u.join(t, n);
  try {
    const { stdout: a, stderr: c } = await $(
      i,
      [o, ...r],
      {
        cwd: u.dirname(o),
        maxBuffer: 10485760,
        windowsHide: !0
      }
    );
    return {
      success: !0,
      message: s,
      output: se(a, c) || void 0
    };
  } catch (a) {
    const c = a;
    return {
      success: !1,
      message: c.message || "Python 脚本执行失败",
      output: se(c.stdout, c.stderr) || void 0,
      exitCode: typeof c.code == "number" ? c.code : void 0
    };
  }
}
function cu(t) {
  if (typeof t != "string") return "a";
  const e = t.trim().replace(/\r?\n/g, " ");
  return e.length > 0 ? e : "a";
}
async function br(t, e, n) {
  const r = cu(e), s = (n == null ? void 0 : n.fast) === !0, o = (E, C) => s ? C : E, i = [], a = async (E, C = 3e5) => {
    try {
      const x = await $("git", E, {
        cwd: t,
        maxBuffer: 10485760,
        windowsHide: !0,
        encoding: "utf8",
        timeout: C
      });
      return {
        ok: !0,
        stdout: String(x.stdout ?? ""),
        stderr: String(x.stderr ?? "")
      };
    } catch (x) {
      const b = x;
      return {
        ok: !1,
        stdout: b.stdout == null ? "" : String(b.stdout),
        stderr: b.stderr == null ? "" : String(b.stderr),
        code: b.code
      };
    }
  }, c = (E, C) => {
    const x = [C.stderr, C.stdout].map((T) => T.trim()).filter(Boolean).join(`
`);
    return {
      success: !1,
      message: `git push 失败：${x ? x.split(/\r?\n/).filter(Boolean).slice(-3).join(" | ") : `${E} 失败`}`,
      output: [...i, x].filter(Boolean).join(`
`) || void 0,
      exitCode: typeof C.code == "number" ? C.code : void 0
    };
  }, l = u.join(t, ".git", "index.lock");
  try {
    const E = await _.stat(l);
    Date.now() - E.mtimeMs > 6e4 && await _.rm(l, { force: !0 });
  } catch {
  }
  const h = await a(["symbolic-ref", "--quiet", "--short", "HEAD"], o(15e3, 5e3)), w = h.stdout.trim();
  if (!h.ok || !w)
    return {
      success: !1,
      message: "git push 失败：当前不在任何 git 分支上（可能处于分离 HEAD 状态）"
    };
  if (s) {
    const E = await a(["status", "--porcelain", "--branch"], o(6e4, 5e3));
    if (E.ok && !/\[ahead \d+\]/.test(E.stdout) && !E.stdout.split(/\r?\n/).some((x) => x.length > 0 && !x.startsWith("##")))
      return { success: !0, message: "工作区干净,无需 push", output: "NO_CHANGES_TO_PUSH" };
  }
  const d = await a(["add", "-A", "."], o(3e5, 1e4));
  if (!d.ok) return c("git add", d);
  i.push(
    ...[d.stdout, d.stderr].map((E) => E.trim()).filter(Boolean)
  );
  const m = await a(["diff", "--cached", "--quiet"], o(6e4, 5e3)), p = !m.ok && m.code === 1;
  if (!m.ok && m.code !== 1)
    return c("git diff --cached", m);
  const g = await a(["status", "--porcelain", "--branch"], o(6e4, 5e3)), f = /\[ahead \d+\]/.test(g.stdout);
  if (!p && !f)
    return { success: !0, message: "工作区干净,无需 push", output: "NO_CHANGES_TO_PUSH" };
  if (p) {
    const E = await a(["commit", "-m", r], o(3e5, 1e4));
    if (!E.ok) return c("git commit", E);
    i.push(
      ...[E.stdout, E.stderr].map((C) => C.trim()).filter(Boolean)
    );
  }
  if (!s && (await a(
    ["ls-remote", "--exit-code", "origin", `refs/heads/${w}`],
    6e4
  )).ok) {
    const C = await a(["fetch", "origin", w]);
    if (!C.ok) return c("git fetch", C);
    i.push(
      ...[C.stdout, C.stderr].map((T) => T.trim()).filter(Boolean)
    );
    const x = await a(
      ["rev-list", "--count", `HEAD..origin/${w}`],
      6e4
    ), b = Number.parseInt(x.stdout.trim(), 10);
    if (x.ok && Number.isFinite(b) && b > 0) {
      const T = await a(["rebase", "--autostash", `origin/${w}`]);
      if (!T.ok)
        return await a(["rebase", "--abort"], 3e4), c(`git rebase（落后 ${b} 个提交）`, T);
      i.push(
        ...[T.stdout, T.stderr].map((A) => A.trim()).filter(Boolean)
      );
    }
  }
  const y = await a(["push", "-u", "origin", w], o(3e5, 15e3));
  return y.ok ? (i.push(
    ...[y.stdout, y.stderr].map((E) => E.trim()).filter(Boolean)
  ), {
    success: !0,
    message: "git add / commit / pull --rebase / push 已完成",
    output: i.join(`
`) || void 0
  }) : c("git push", y);
}
const Gt = {
  enabled: !0,
  hour: 5,
  minute: 30
}, Ko = 20, lu = "git-push-schedule.json", L = {
  config: { ...Gt },
  history: [],
  running: !1,
  timer: null,
  sourceAutoPushListening: !1,
  pushingOnLock: !1
};
let Re = !1;
function zo() {
  return u.join(N.getPath("userData"), lu);
}
function Vo(t, e) {
  const n = typeof t == "number" ? t : Number(t);
  return Number.isFinite(n) ? Math.max(0, Math.min(23, Math.floor(n))) : e;
}
function Yo(t, e) {
  const n = typeof t == "number" ? t : Number(t);
  return Number.isFinite(n) ? Math.max(0, Math.min(59, Math.floor(n))) : e;
}
function uu(t) {
  const e = t && typeof t == "object" ? t : {};
  return {
    enabled: typeof e.enabled == "boolean" ? e.enabled : Gt.enabled,
    hour: Vo(e.hour, Gt.hour),
    minute: Yo(
      e.minute,
      Gt.minute
    )
  };
}
function du(t) {
  if (!Array.isArray(t)) return [];
  const e = [];
  for (const n of t) {
    if (!n || typeof n != "object") continue;
    const r = n;
    typeof r.timestamp != "number" || !Number.isFinite(r.timestamp) || typeof r.message == "string" && e.push({
      timestamp: r.timestamp,
      success: r.success === !0,
      message: r.message,
      operation: r.operation === "pull" ? "pull" : "push",
      scheduled: r.scheduled === !0,
      output: typeof r.output == "string" ? r.output : void 0
    });
  }
  return e.slice(0, Ko);
}
async function fu() {
  try {
    const t = zo(), e = await _.readFile(t, "utf8"), n = JSON.parse(e);
    L.config = uu(n.config), L.history = du(
      n.history
    );
  } catch {
  }
}
async function dn() {
  const t = zo();
  await H(t);
  const e = {
    config: L.config,
    history: L.history
  };
  await _.writeFile(t, JSON.stringify(e, null, 2), "utf8");
}
function Xo(t, e = Date.now()) {
  if (!t.enabled) return null;
  const n = new Date(e), r = new Date(n);
  return r.setHours(t.hour, t.minute, 0, 0), r.getTime() <= n.getTime() && r.setDate(r.getDate() + 1), r.getTime();
}
function Sr() {
  const t = L.config;
  return {
    config: { ...t },
    running: L.running,
    history: [...L.history],
    nextRunAt: Xo(t),
    repoRoot: J()
  };
}
function at() {
  const t = Sr();
  for (const e of W.getAllWindows())
    e.isDestroyed() || e.webContents.send("git-push-schedule:changed", t);
}
function Jo() {
  L.timer && (clearTimeout(L.timer), L.timer = null);
}
function Jt() {
  Jo();
  const t = Xo(L.config);
  if (!t) return;
  const e = Math.max(1e3, t - Date.now());
  L.timer = setTimeout(() => {
    L.timer = null, mu();
  }, e);
}
function _r(t) {
  return L.history = [t, ...L.history].slice(
    0,
    Ko
  ), L.history;
}
async function Er(t) {
  if (L.running || Re) return;
  L.running = !0, at();
  const e = J(), n = Date.now();
  let r;
  try {
    r = await br(e, void 0, { fast: (t == null ? void 0 : t.fast) === !0 });
  } catch (o) {
    r = { success: !1, message: o instanceof Error ? o.message : String(o) };
  }
  const s = r.success && (r.output === "NO_CHANGES_TO_PUSH" || r.message.includes("工作区干净"));
  if (!(t != null && t.skipCleanNoopHistory && s)) {
    const o = t != null && t.label ? `${t.label}：${r.message}` : r.message;
    _r({
      timestamp: n,
      success: r.success,
      message: o,
      operation: "push",
      scheduled: !0,
      output: r.output
    });
    try {
      await dn();
    } catch {
    }
  }
  L.running = !1, at(), Tr(), Ft();
}
async function mu() {
  if (!L.running) {
    if (Re) {
      Jt();
      return;
    }
    await Er(), Jt();
  }
}
function Zt() {
  L.pushingOnLock || (L.pushingOnLock = !0, Er({ skipCleanNoopHistory: !0 }));
}
function Qt() {
  L.pushingOnLock = !1;
}
function Zo() {
  L.sourceAutoPushListening && (ke.removeListener("lock-screen", Zt), ke.removeListener("suspend", Zt), ke.removeListener("unlock-screen", Qt), ke.removeListener("resume", Qt), L.sourceAutoPushListening = !1, L.pushingOnLock = !1);
}
const ws = 2e4, K = { settled: !1, settledAt: 0, promise: null, rearmDone: !1 };
function Qo() {
  K.settled && (Date.now() - K.settledAt < 3e4 || (K.settled = !1, K.rearmDone = !1, K.promise = null));
}
const de = { cached: null, checking: !1, timer: null };
async function Ft() {
  if (!de.checking) {
    de.checking = !0;
    try {
      const t = await $(
        "git",
        ["status", "--porcelain", "--branch"],
        {
          cwd: J(),
          timeout: 1e4,
          windowsHide: !0,
          maxBuffer: 10485760,
          encoding: "utf8"
        }
      ), e = String(t.stdout ?? ""), n = e.split(/\r?\n/).some((r) => r.length > 0 && !r.startsWith("##"));
      de.cached = n || /\[ahead \d+\]/.test(e);
    } catch {
    } finally {
      de.checking = !1;
    }
  }
}
function hu() {
  var t, e;
  de.timer || (de.timer = setInterval(() => {
    Ft();
  }, 6e4), (e = (t = de.timer).unref) == null || e.call(t));
}
function pu() {
  de.timer && (clearInterval(de.timer), de.timer = null);
}
let qt = !1;
function ys(t) {
  return new Promise((e) => setTimeout(e, t));
}
function qn() {
  return K.promise || (K.promise = (async () => {
    try {
      await Promise.race([
        (async () => {
          const t = Date.now() + ws;
          for (; (L.running || Re) && Date.now() < t; )
            await ys(200);
          await Er({
            skipCleanNoopHistory: !0,
            fast: !0,
            label: "关机自动 push"
          });
        })(),
        ys(ws)
      ]);
    } catch {
    } finally {
      K.settled = !0, K.settledAt = Date.now();
    }
  })()), K.promise;
}
async function ei(t, e, n = "/s") {
  if (process.platform !== "win32")
    return { success: !1, message: "当前系统不支持 shutdown 命令" };
  const r = n === "/l" ? ["/l"] : [n, "/t", String(t), "/c", e.slice(0, 200)];
  try {
    const { stdout: s } = await $("shutdown", r, {
      windowsHide: !0,
      encoding: "utf8"
    });
    return {
      success: !0,
      message: s.trim() || (n === "/l" ? "立即注销" : `${t} 秒后关机`)
    };
  } catch (s) {
    const o = s;
    return {
      success: !1,
      message: String(o.stderr ?? o.message ?? s).trim() || "shutdown 执行失败"
    };
  }
}
async function gu() {
  if (process.platform !== "win32")
    return { success: !1, message: "当前系统不支持 shutdown 命令" };
  try {
    return await $("shutdown", ["/a"], {
      windowsHide: !0,
      encoding: "utf8"
    }), { success: !0, message: "已取消关机" };
  } catch (t) {
    const e = t;
    return {
      success: !1,
      message: String(e.stderr ?? e.message ?? t).trim() || "没有正在进行的计划关机"
    };
  }
}
async function wu(t) {
  if (!t.success)
    return { ...t, message: `${t.message}（push 未成功，不关机）` };
  const e = await ei(60, "git push 已完成，60 秒后关机");
  return e.success ? { ...t, message: `${t.message}；60 秒后关机（可取消）` } : {
    ...t,
    message: `${t.message}；但计划关机失败：${e.message}`
  };
}
async function ti(t, e) {
  if (L.running)
    return {
      success: !1,
      message: "已有 git push 正在执行,请稍候。"
    };
  if (Re)
    return {
      success: !1,
      message: "已有 git pull 正在执行,请稍候。"
    };
  L.running = !0, at();
  const n = J(), r = Date.now();
  let s;
  try {
    s = await br(n, t);
  } catch (o) {
    s = { success: !1, message: o instanceof Error ? o.message : String(o) };
  }
  e != null && e.shutdownAfter && (s = await wu(s)), _r({
    timestamp: r,
    success: s.success,
    message: s.message,
    operation: "push",
    scheduled: !1,
    output: s.output
  });
  try {
    await dn();
  } catch {
  }
  return L.running = !1, at(), Tr(), Ft(), s;
}
async function yu(t) {
  const e = async (p, g, f = 12e4) => {
    try {
      const y = await $("git", p, {
        cwd: g,
        maxBuffer: 10485760,
        windowsHide: !0,
        encoding: "utf8",
        timeout: f
      });
      return { ok: !0, stdout: String(y.stdout ?? ""), stderr: String(y.stderr ?? "") };
    } catch (y) {
      const E = y;
      return {
        ok: !1,
        stdout: E.stdout == null ? "" : String(E.stdout),
        stderr: E.stderr == null ? "" : String(E.stderr),
        code: E.code
      };
    }
  }, n = await e(["rev-parse", "--show-toplevel"], t), r = n.stdout.trim();
  if (!n.ok || !r) {
    const p = (n.stderr || n.stdout).trim();
    return {
      success: !1,
      message: `git pull 失败：找不到 Git 仓库（检查目录：${t}）${p ? `：${p}` : ""}`,
      output: p || void 0,
      exitCode: typeof n.code == "number" ? n.code : 1
    };
  }
  const s = await e(["symbolic-ref", "--quiet", "--short", "HEAD"], r), o = s.stdout.trim();
  if (!s.ok || !o)
    return {
      success: !1,
      message: `git pull 失败：仓库 ${r} 当前不在任何分支上（可能处于分离 HEAD 状态）。请先执行 git switch <分支名>。`,
      output: s.stderr.trim() || void 0,
      exitCode: typeof s.code == "number" ? s.code : 1
    };
  const i = await e(["fetch", "origin", o], r);
  if (!i.ok) {
    const p = (i.stderr || i.stdout).trim();
    return {
      success: !1,
      message: p ? `git pull 失败：${p.split(/\r?\n/).filter(Boolean).slice(-3).join(" | ")}` : "git pull 失败",
      output: [i.stdout, i.stderr].filter(Boolean).join(`
`) || void 0,
      exitCode: typeof i.code == "number" ? i.code : 1
    };
  }
  const a = u.join(r, ".git", "rebase-merge");
  if (I(u.join(a, "head-name")))
    return {
      success: !1,
      message: "git pull 失败：仓库处于未完成的变基状态（上一次操作可能被中断）。请在该电脑上执行 git rebase --continue 或 git rebase --abort 后重试。"
    };
  const c = u.join(a, "autostash");
  if (I(c)) {
    const p = Lt(c, "utf8").trim();
    let f = (await e(["rebase", "--quit"], r, 3e4)).ok;
    if (f && p) {
      const y = await e(["stash", "apply", p], r, 12e4);
      if (f = y.ok, y.ok)
        await e(["stash", "drop"], r, 3e4);
      else {
        const E = await e(
          ["status", "--porcelain", "--untracked-files=no"],
          r
        );
        E.ok && E.stdout.trim() && (await e(["stash", "drop"], r, 3e4), f = !0);
      }
    }
    if (!f)
      return {
        success: !1,
        message: `git pull 失败：发现被中断的变基残留（autostash=${p.slice(0, 8) || "?"}），自动恢复失败。请在该电脑上检查 git stash list 与 git status 后重试。`
      };
  }
  const l = await e(["rev-list", "--count", `HEAD..origin/${o}`], r), h = await e(["rev-list", "--count", `origin/${o}..HEAD`], r), w = Number.parseInt(l.stdout.trim(), 10), d = Number.parseInt(h.stdout.trim(), 10);
  if (l.ok && h.ok && Number.isFinite(w) && Number.isFinite(d) && w === 0)
    return {
      success: !0,
      message: d > 0 ? `git pull 已完成（${o}，已是最新；本地有 ${d} 个未推送提交）` : `git pull 已完成（${o}，已是最新）`,
      output: se(i.stdout, i.stderr) || void 0
    };
  if (l.ok && h.ok && Number.isFinite(w) && Number.isFinite(d) && d === 0) {
    const p = await e(["status", "--porcelain", "--untracked-files=no"], r);
    let g = !1;
    if (p.ok && p.stdout.trim()) {
      const y = await e(
        ["stash", "push", "-m", "fleet pull autostash", "--"],
        r,
        12e4
      );
      if (!y.ok)
        return {
          success: !1,
          message: "git pull 失败：本地修改暂存（stash push）失败，未改动工作区。",
          output: se(y.stdout, y.stderr) || void 0
        };
      g = !0;
    }
    const f = await e(["merge", "--ff-only", `origin/${o}`], r);
    if (g) {
      const y = await e(["stash", "pop"], r, 12e4);
      if (!y.ok)
        return {
          success: !0,
          message: `git pull 已完成（${o}），但本地修改恢复失败：修改保留在 stash 里，请执行 git stash pop`,
          output: [f.stdout, f.stderr, y.stdout, y.stderr].filter(Boolean).join(`
`) || void 0
        };
    }
    if (!f.ok) {
      const y = (f.stderr || f.stdout).trim();
      return {
        success: !1,
        message: y ? `git pull 失败：${y.split(/\r?\n/).filter(Boolean).slice(-3).join(" | ")}` : "git pull 失败",
        output: se(f.stdout, f.stderr) || void 0
      };
    }
    return {
      success: !0,
      message: `git pull 已完成（${o}，快进 ${w} 个提交）`,
      output: [i.stdout, i.stderr, f.stdout, f.stderr].filter(Boolean).join(`
`) || void 0
    };
  }
  const m = await e(["rebase", "--autostash", `origin/${o}`], r);
  if (!m.ok) {
    (await e(["rebase", "--abort"], r, 3e4)).ok || await e(["rebase", "--quit"], r, 3e4);
    const g = (m.stderr || m.stdout).trim();
    return {
      success: !1,
      message: g ? `git pull 失败：${g.split(/\r?\n/).filter(Boolean).slice(-3).join(" | ")}` : "git pull 失败",
      output: [i.stdout, i.stderr, m.stdout, m.stderr].filter(Boolean).join(`
`) || void 0,
      exitCode: typeof m.code == "number" ? m.code : 1
    };
  }
  return {
    success: !0,
    message: `git pull 已完成（${o}）`,
    output: [i.stdout, i.stderr, m.stdout, m.stderr].filter(Boolean).join(`
`) || void 0
  };
}
async function ni() {
  if (L.running)
    return {
      success: !1,
      message: "已有 git push 正在执行,请稍候。"
    };
  if (Re)
    return {
      success: !1,
      message: "已有 git pull 正在执行,请稍候。"
    };
  Re = !0;
  const t = Date.now();
  let e;
  try {
    e = await yu(J());
  } catch (n) {
    e = { success: !1, message: n instanceof Error ? n.message : String(n) };
  } finally {
    Re = !1;
  }
  _r({
    timestamp: t,
    success: e.success,
    message: e.message,
    operation: "pull",
    scheduled: !1,
    output: e.output
  });
  try {
    await dn();
  } catch {
  }
  return at(), Tr(), Ft(), e;
}
let ht = null;
async function Pr() {
  if (ht) return ht;
  ht = (async () => {
    const t = Date.now(), e = (d) => ({
      ok: !1,
      branch: "",
      behind: 0,
      ahead: 0,
      message: d,
      checkedAt: t
    }), n = async (d, m) => {
      try {
        const p = await $("git", d, {
          cwd: J(),
          maxBuffer: 10485760,
          windowsHide: !0,
          encoding: "utf8",
          // fetch 走网络，给足超时避免打开应用时 IPC 久挂；rev-list 不会触发
          timeout: m
        });
        return { ok: !0, stdout: String(p.stdout ?? ""), stderr: String(p.stderr ?? "") };
      } catch (p) {
        const g = p;
        return {
          ok: !1,
          stdout: g.stdout == null ? "" : String(g.stdout),
          stderr: g.stderr == null ? "" : String(g.stderr)
        };
      }
    }, r = await n(["rev-parse", "--show-toplevel"]), s = r.stdout.trim();
    if (!r.ok || !s)
      return e(`找不到 Git 仓库：${(r.stderr || r.stdout).trim()}`);
    const o = await n(["symbolic-ref", "--quiet", "--short", "HEAD"]), i = o.stdout.trim();
    if (!o.ok || !i)
      return e("当前不在任何分支上（分离 HEAD），无法比较远程");
    const a = await n(["fetch", "origin", i], 2e4);
    if (!a.ok) {
      const d = (a.stderr || a.stdout).trim();
      return e(d ? d.split(/\r?\n/).filter(Boolean).slice(-2).join(" | ") : "git fetch 失败");
    }
    const c = await n(["rev-list", "--count", `HEAD..origin/${i}`]), l = await n(["rev-list", "--count", `origin/${i}..HEAD`]);
    if (!c.ok || !l.ok)
      return e(`无法比较 origin/${i}（远程可能没有该分支）`);
    const h = Number.parseInt(c.stdout.trim(), 10), w = Number.parseInt(l.stdout.trim(), 10);
    return !Number.isFinite(h) || !Number.isFinite(w) ? e("rev-list 输出无法解析") : { ok: !0, branch: i, behind: h, ahead: w, message: "", checkedAt: t };
  })();
  try {
    return await ht;
  } finally {
    ht = null;
  }
}
function Tr() {
  Pr().then((t) => {
    for (const e of W.getAllWindows())
      e.isDestroyed() || e.webContents.send("git-behind:changed", t);
  }).catch(() => {
  });
}
const bu = 18e4, Su = 64 * 1024;
let pt = null;
async function Tn(t) {
  try {
    const { stdout: e } = await $("git", t, {
      cwd: J(),
      maxBuffer: 10485760,
      windowsHide: !0,
      encoding: "utf8",
      timeout: 15e3
    });
    return String(e ?? "").trim();
  } catch {
    return "";
  }
}
async function _u() {
  const t = Date.now();
  if (pt && t - pt.at < bu)
    return pt.value;
  const e = await Tn(["rev-parse", "--short", "HEAD"]);
  if (!e) {
    const a = {
      ok: !1,
      message: "未找到 Git 仓库（非 git 检出安装？）",
      branch: "",
      commit: "",
      dirtyCount: 0,
      behind: 0,
      ahead: 0
    };
    return pt = { at: t, value: a }, a;
  }
  let n = await Tn(["branch", "--show-current"]);
  n || (n = "detached");
  const r = await Tn(["status", "--porcelain", "--untracked-files=no"]), s = r ? r.split(`
`).filter(Boolean).length : 0, o = await Pr(), i = {
    ok: !0,
    message: "",
    branch: n,
    commit: e,
    dirtyCount: s,
    behind: o.ok ? o.behind : -1,
    ahead: o.ok ? o.ahead : -1
  };
  return pt = { at: t, value: i }, i;
}
async function Eu() {
  const t = process.env.MY_DATA_DIR || "E:/my_data", e = u.join(t, "ai_workflow_runs", "calls.jsonl");
  let n = "";
  try {
    const o = await _.stat(e), i = Math.max(0, o.size - Su), a = await _.open(e, "r");
    try {
      const c = Buffer.alloc(o.size - i);
      await a.read(c, 0, c.length, i), n = c.toString("utf8");
    } finally {
      await a.close();
    }
  } catch {
    return [];
  }
  const r = n.split(/\r?\n/).filter(Boolean), s = [];
  for (const o of r.slice(-10 * 2))
    try {
      const i = JSON.parse(o), a = { ts: Number(i.ts) || 0 };
      i.kind === "event" ? (a.kind = "event", a.event = typeof i.event == "string" ? i.event : "", typeof i.note == "string" && (a.note = i.note.slice(0, 160))) : (a.kind = "call", a.action = typeof i.action == "string" ? i.action : "", a.success = i.success === !0), typeof i.wfNum == "number" && (a.wfNum = i.wfNum), typeof i.wfStep == "string" && (a.wfStep = i.wfStep), s.push(a);
    } catch {
    }
  return s.slice(-10);
}
async function Pu() {
  const t = Number(process.env.CHAT_PROXY_PORT || 8787), e = new AbortController(), n = setTimeout(() => e.abort(), 2500);
  try {
    const r = await fetch(`http://127.0.0.1:${t}/api/access-info`, {
      signal: e.signal
    });
    if (!r.ok) return [];
    const s = await r.json(), o = typeof s.host == "string" ? s.host.trim() : "";
    return o === "127.0.0.1" || o === "localhost" ? [] : Array.isArray(s.lanUrls) ? s.lanUrls.filter(
      (i) => typeof i == "string" && /^https?:\/\//i.test(i.trim()) && !!i.trim()
    ) : [];
  } catch {
    return [];
  } finally {
    clearTimeout(n);
  }
}
async function Tu() {
  const [t, e, n] = await Promise.all([
    _u(),
    Eu(),
    Pu()
  ]);
  return {
    name: Kt.hostname(),
    platform: `${process.platform} ${Kt.release()}`,
    appVersion: N.getVersion(),
    repoRoot: J(),
    git: t,
    activity: e,
    pullRunning: Re,
    pushRunning: L.running,
    lanUrls: n,
    ts: Date.now()
  };
}
async function Cu(t) {
  const e = Date.now();
  if (t.cmd !== "git-pull")
    return {
      cmdId: t.cmdId,
      cmd: t.cmd,
      ok: !1,
      message: `未知命令 ${t.cmd}`,
      finishedAt: e
    };
  const n = await ni();
  return {
    cmdId: t.cmdId,
    cmd: t.cmd,
    ok: n.success,
    message: n.message,
    output: n.output,
    finishedAt: Date.now()
  };
}
const Iu = {
  role: "copy",
  tunnelMachine: !1,
  localPath: "",
  peerUrl: "",
  projectId: "work-project",
  token: "",
  enabled: !1
}, xu = "code-sync-config.json", Au = "code-sync-history", ri = 10, Du = "23062ac03eb13fccda5fdf845ec27258", Cn = "https://rjbbom.ifree.page/", P = {
  config: { ...Iu },
  running: !1,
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
function si() {
  if (P.config.role !== "source") {
    Zo();
    return;
  }
  L.sourceAutoPushListening || (ke.on("lock-screen", Zt), ke.on("suspend", Zt), ke.on("unlock-screen", Qt), ke.on("resume", Qt), L.sourceAutoPushListening = !0);
}
let Ue = null;
const Ye = Number(process.env.CODE_SYNC_LOCAL_TRIGGER_PORT || 8793);
function oi() {
  return u.join(N.getPath("userData"), xu);
}
function ii(t) {
  const e = t && typeof t == "object" ? t : {};
  return {
    role: e.role === "source" ? "source" : "copy",
    tunnelMachine: e.tunnelMachine === !0,
    localPath: typeof e.localPath == "string" ? e.localPath.trim() : "",
    peerUrl: typeof e.peerUrl == "string" ? e.peerUrl.trim().replace(/\/$/, "") : "",
    projectId: "work-project",
    token: typeof e.token == "string" ? e.token.trim() : "",
    enabled: e.enabled === !0
  };
}
function Cr() {
  return {
    config: { ...P.config },
    running: P.running,
    lastRunAt: P.lastRunAt,
    lastSuccess: P.lastSuccess,
    lastMessage: P.lastMessage,
    pendingFiles: P.pendingFiles,
    pendingMessage: P.pendingMessage,
    history: Ru()
  };
}
function fe() {
  const t = Cr();
  for (const e of W.getAllWindows())
    e.isDestroyed() || e.webContents.send("code-sync:changed", t);
}
async function Nu() {
  const t = oi();
  await H(t), await _.writeFile(t, JSON.stringify(P.config, null, 2), "utf8");
}
async function ku() {
  try {
    const t = await _.readFile(oi(), "utf8");
    P.config = ii(JSON.parse(t));
  } catch {
  }
  await vu(), si();
}
let we = [];
function Ir() {
  return u.join(N.getPath("userData"), Au);
}
function ai() {
  return u.join(Ir(), "index.json");
}
function ct(t) {
  return u.join(Ir(), "sessions", t);
}
function xr() {
  const t = sn("sha256").update(P.config.localPath.trim().toLowerCase()).digest("hex").slice(0, 16);
  return u.join(Ir(), "last-known", t);
}
function Le(t, e) {
  const n = String(e || "").replace(/\\/g, "/");
  if (!n || n.includes("..") || u.isAbsolute(n)) return null;
  const r = u.resolve(t, ...n.split("/")), s = `${t}${u.sep}`;
  return r !== t && !r.startsWith(s) ? null : r;
}
function bs() {
  return `${Date.now().toString(36)}-${sn("sha1").update(`${process.hrtime.bigint()}-${Math.random()}`).digest("hex").slice(0, 8)}`;
}
function Lu(t) {
  if (!t || typeof t != "object") return null;
  const e = t;
  if (typeof e.id != "string" || !e.id.trim() || typeof e.at != "number" || !Number.isFinite(e.at)) return null;
  const n = Array.isArray(e.files) ? e.files.flatMap((r) => {
    if (!r || typeof r != "object") return [];
    const s = r;
    if (typeof s.path != "string" || !s.path.trim()) return [];
    const o = s.action === "create" ? "create" : "modify";
    return [{ path: s.path.replace(/\\/g, "/"), action: o }];
  }) : [];
  return n.length ? {
    id: e.id.trim(),
    at: e.at,
    role: e.role === "source" ? "source" : "copy",
    localPath: typeof e.localPath == "string" ? e.localPath : "",
    files: n
  } : null;
}
function Ru() {
  const t = P.config.localPath.trim().toLowerCase();
  return we.filter((e) => !t || e.localPath.trim().toLowerCase() === t).slice(0, ri).map((e) => {
    const n = e.role === "source" ? "上传" : "下载";
    return {
      id: e.id,
      at: e.at,
      role: e.role,
      fileCount: e.files.length,
      files: e.files.slice(0, 8).map((r) => r.path),
      label: `${n} ${e.files.length} 个文件`
    };
  });
}
async function ci() {
  const t = ai();
  await H(t), await _.writeFile(t, JSON.stringify({ sessions: we }, null, 2), "utf8");
}
async function vu() {
  try {
    const t = await _.readFile(ai(), "utf8"), e = JSON.parse(t);
    we = Array.isArray(e.sessions) ? e.sessions.flatMap((n) => {
      const r = Lu(n);
      return r ? [r] : [];
    }) : [];
  } catch {
    we = [];
  }
}
async function Ou() {
  for (; we.length > ri; ) {
    const t = we.pop();
    if (!t) break;
    try {
      await _.rm(ct(t.id), { recursive: !0, force: !0 });
    } catch {
    }
  }
}
async function Ss(t, e) {
  if (!e.length) {
    try {
      await _.rm(ct(t), { recursive: !0, force: !0 });
    } catch {
    }
    return;
  }
  we.unshift({
    id: t,
    at: Date.now(),
    role: P.config.role,
    localPath: P.config.localPath,
    files: e
  }), await Ou(), await ci();
}
async function Kn(t, e) {
  const n = Le(xr(), t);
  n && (await H(n), await _.copyFile(e, n));
}
async function li(t, e, n) {
  const r = Le(t, e);
  if (!r) return !1;
  try {
    await _.stat(n);
  } catch {
    return !1;
  }
  return await H(r), await _.copyFile(n, r), !0;
}
async function $u(t, e, n, r, s) {
  const o = Le(xr(), t.path);
  if (o)
    try {
      const i = await tn(o);
      if (i !== t.hash && await li(s, t.path, o))
        return { path: t.path, action: "modify" };
      if (i === t.hash) return null;
    } catch {
    }
  if (!e.has(t.path)) return { path: t.path, action: "create" };
  try {
    const i = await fetch(`${n}/file?${r}&path=${encodeURIComponent(t.path)}`, {
      signal: AbortSignal.timeout(12e4)
    });
    if (!i.ok) return null;
    const a = Buffer.from(await i.arrayBuffer());
    if (sn("sha256").update(a).digest("hex") === t.hash) return null;
    const l = Le(s, t.path);
    return l ? (await H(l), await _.writeFile(l, a), { path: t.path, action: "modify" }) : null;
  } catch {
    return null;
  }
}
async function ui(t, e, n, r, s) {
  const o = `${t}/agent/file?${e}&path=${encodeURIComponent(n)}&mtimeMs=${s}`;
  let i = null;
  for (let a = 0; a < 5 && (i = await fetch(o, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body: r,
    signal: AbortSignal.timeout(12e4)
  }), !(i.status !== 429 || a === 4)); a += 1) {
    const c = Number(i.headers.get("retry-after") || ""), l = Number.isFinite(c) && c > 0 ? Math.min(c * 1e3, 3e4) : Math.min(2 ** a * 2e3, 3e4);
    await new Promise((h) => setTimeout(h, l));
  }
  if (!i) throw new Error(`上传 ${n} 失败：没有收到服务器响应`);
  if (!i.ok) {
    const a = (await i.text()).replace(/\s+/g, " ").trim().slice(0, 240);
    throw new Error(`上传 ${n} 失败 HTTP ${i.status}${a ? `：${a}` : ""}`);
  }
}
async function Mu(t, e, n) {
  const r = `${t}/agent/file?${e}&path=${encodeURIComponent(n)}`, s = await fetch(r, { method: "DELETE", signal: AbortSignal.timeout(3e4) });
  if (s.ok || s.status === 404) return;
  const o = (await s.text()).replace(/\s+/g, " ").trim().slice(0, 240);
  throw new Error(`删除远端 ${n} 失败 HTTP ${s.status}${o ? `：${o}` : ""}`);
}
async function Wu(t) {
  if (P.running)
    return { success: !1, message: "代码同步正在执行中，请稍候。" };
  const e = P.config;
  if (!e.localPath) return { success: !1, message: "请先配置本机目录。" };
  const n = t && typeof t == "object" ? t : {}, r = e.localPath.trim().toLowerCase(), s = we.filter(
    (l) => !r || l.localPath.trim().toLowerCase() === r
  );
  if (!s.length) return { success: !1, message: "没有可撤回的同步记录。" };
  let o = 1;
  if (typeof n.sessionId == "string" && n.sessionId.trim()) {
    const l = n.sessionId.trim(), h = s.findIndex((w) => w.id === l);
    if (h < 0) return { success: !1, message: "找不到该同步记录。" };
    o = h + 1;
  } else typeof n.steps == "number" && Number.isFinite(n.steps) && (o = Math.max(1, Math.min(Math.floor(n.steps), s.length)));
  const i = s.slice(0, o), a = u.resolve(e.localPath), c = await lt();
  if (!c)
    return {
      success: !1,
      message: `未获取到 API 地址。${Nt || "请确认内网穿透已启动并已同步 Gist。"} 也可以在“同步 API 地址”中直接填写公网地址。`
    };
  P.running = !0, fe(), Ar();
  try {
    const l = `${c}/api/code-sync`, h = `projectId=${encodeURIComponent(e.projectId)}`, w = /* @__PURE__ */ new Set();
    for (const m of i) {
      const p = ct(m.id);
      for (const g of m.files) {
        const f = Le(a, g.path);
        if (!f) continue;
        if (g.action === "create") {
          try {
            await _.unlink(f);
          } catch {
          }
          w.add(g.path);
          continue;
        }
        const y = Le(p, g.path);
        if (y)
          try {
            await H(f), await _.copyFile(y, f), w.add(g.path);
          } catch (E) {
            if (E.code === "ENOENT") continue;
            throw E;
          }
      }
    }
    for (const m of w) {
      const p = Le(a, m);
      if (p)
        try {
          const g = await _.stat(p), f = await _.readFile(p);
          await ui(l, h, m, f, g.mtimeMs), await Kn(m, p);
        } catch (g) {
          if (!(g.code === "ENOENT")) throw g;
          await Mu(l, h, m);
          const y = Le(xr(), m);
          if (y)
            try {
              await _.unlink(y);
            } catch {
            }
        }
    }
    const d = new Set(i.map((m) => m.id));
    we = we.filter((m) => !d.has(m.id)), await ci();
    for (const m of i)
      try {
        await _.rm(ct(m.id), { recursive: !0, force: !0 });
      } catch {
      }
    return P.lastRunAt = Date.now(), P.lastSuccess = !0, P.lastMessage = `已撤回 ${i.length} 步（${w.size} 个文件）`, { success: !0, message: P.lastMessage };
  } catch (l) {
    return P.lastRunAt = Date.now(), P.lastSuccess = !1, P.lastMessage = `撤回失败：${l instanceof Error ? l.message : String(l)}`, { success: !1, message: P.lastMessage };
  } finally {
    P.running = !1, Nr(), fe();
  }
}
function Ar() {
  var t, e;
  P.debounce && clearTimeout(P.debounce), P.debounce = null, (t = P.watcher) == null || t.close(), P.watcher = null, (e = P.eventAbort) == null || e.abort(), P.eventAbort = null, P.reconnectTimer && clearTimeout(P.reconnectTimer), P.reconnectTimer = null;
}
function In() {
  const t = J(), e = u.join(t, "my_typescript", "code-sync-server.json");
  return I(u.dirname(e)) ? e : u.join(t, "code-sync-server.json");
}
const Fu = /* @__PURE__ */ new Set([".git", "node_modules", "dist", "dist-electron", "dist-web"]), di = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36", Bu = "code-sync-peer-cache.json";
let Nt = "", gt = null, xn = 0, wt = 3e3, An = "", _s = 0;
async function en(t, e = "") {
  const n = await t.text();
  try {
    return JSON.parse(n);
  } catch {
    const r = t.headers.get("content-type") || "未知 Content-Type", s = n.replace(/\s+/g, " ").trim().slice(0, 160), o = s ? `，内容片段：${s}` : "，响应为空";
    throw new Error(`API 服务器清单失败 HTTP ${t.status}（${r}）${e ? `：${e}` : ""}：返回了非 JSON 内容${o}。请检查隧道地址是否指向 chat-proxy`);
  }
}
async function Uu() {
  try {
    const t = await _.readFile(u.join(J(), "my_typescript", "bom-tunnel.config.json"), "utf8"), e = JSON.parse(t.charCodeAt(0) === 65279 ? t.slice(1) : t);
    if (typeof e.gistId == "string" && /^[a-f0-9]{32}$/i.test(e.gistId.trim())) return e.gistId.trim();
  } catch {
  }
  return Du;
}
async function Hu() {
  try {
    const t = await _.readFile(u.join(J(), "my_typescript", "bom-tunnel.config.json"), "utf8"), e = JSON.parse(t.charCodeAt(0) === 65279 ? t.slice(1) : t);
    if (typeof e.githubToken == "string" && e.githubToken.trim()) return e.githubToken.trim();
  } catch {
  }
  return "";
}
function Dr(t) {
  const e = t.trim();
  if (!e) return "";
  try {
    const n = new URL(e);
    return n.protocol !== "http:" && n.protocol !== "https:" ? "" : n.origin;
  } catch {
    return "";
  }
}
async function tn(t) {
  return new Promise((e, n) => {
    const r = sn("sha256"), s = Ns(t);
    s.on("data", (o) => r.update(o)), s.on("end", () => e(r.digest("hex"))), s.on("error", n);
  });
}
async function fn(t, e = t, n = []) {
  if (e === t && n.length === 0)
    try {
      const { stdout: r } = await $("git", ["-C", t, "ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
        windowsHide: !0,
        maxBuffer: 31457280
      }), { stdout: s } = await $("git", ["-C", t, "ls-files", "-ci", "--exclude-standard", "-z"], {
        windowsHide: !0,
        maxBuffer: 30 * 1024 * 1024
      }), o = new Set(String(s).split("\0").filter(Boolean)), i = String(r).split("\0").filter((a) => a && !o.has(a));
      for (const a of i) {
        const c = u.resolve(t, ...a.replace(/\\/g, "/").split("/"));
        try {
          const l = await _.stat(c);
          l.isFile() && n.push({ path: u.relative(t, c).replace(/\\/g, "/"), size: l.size, mtimeMs: l.mtimeMs, fullPath: c, hash: await tn(c) });
        } catch {
        }
      }
      return n;
    } catch {
    }
  for (const r of await _.readdir(e, { withFileTypes: !0 })) {
    if (Fu.has(r.name)) continue;
    const s = u.join(e, r.name);
    if (r.isDirectory()) await fn(t, s, n);
    else if (r.isFile()) {
      const o = await _.stat(s);
      n.push({ path: u.relative(t, s).replace(/\\/g, "/"), size: o.size, mtimeMs: o.mtimeMs, fullPath: s, hash: await tn(s) });
    }
  }
  return n;
}
async function ju() {
  const t = P.config, e = u.join(u.dirname(In()), "tunnel-machine.enabled");
  if (t.tunnelMachine) await _.writeFile(e, `enabled
`, "utf8");
  else
    try {
      await _.unlink(e);
    } catch {
    }
  if (t.role !== "source" || !t.localPath) {
    try {
      await _.unlink(In());
    } catch {
    }
    return;
  }
  await _.writeFile(In(), JSON.stringify({
    root: u.resolve(t.localPath),
    projectId: t.projectId,
    token: t.token
  }, null, 2), "utf8");
}
function fi() {
  return u.join(N.getPath("userData"), Bu);
}
async function Gu() {
  try {
    const t = await _.readFile(fi(), "utf8"), e = JSON.parse(t);
    return typeof e.url == "string" ? Dr(e.url) : "";
  } catch {
    return "";
  }
}
async function qu(t) {
  const e = Dr(t);
  if (e)
    try {
      await _.writeFile(fi(), JSON.stringify({ url: e, updatedAt: Date.now() }, null, 2), "utf8");
    } catch {
    }
}
function nn(t) {
  const e = t.trim();
  if (!e) return "";
  try {
    const n = JSON.parse(e);
    return typeof n.url == "string" ? n.url : "";
  } catch {
    return "";
  }
}
function Ku(t) {
  const e = [...t.matchAll(/toNumbers\("([0-9a-f]+)"\)/gi)].map((o) => o[1]), n = e[0], r = e[1], s = e[2];
  if (!n || !r || !s) return "";
  try {
    const o = Bi("aes-128-cbc", Buffer.from(n, "hex"), Buffer.from(r, "hex"));
    return o.setAutoPadding(!1), Buffer.concat([o.update(Buffer.from(s, "hex")), o.final()]).toString("hex");
  } catch {
    return "";
  }
}
async function zu(t) {
  var l;
  if (Date.now() < xn)
    return { url: "", note: `GitHub API 限额冷却中（约 ${Math.max(1, Math.ceil((xn - Date.now()) / 6e4))} 分钟）` };
  const e = await Hu(), n = {
    Accept: "application/vnd.github+json",
    "User-Agent": "work-project-flow-code-sync"
  };
  e && (n.Authorization = `Bearer ${e}`);
  const r = await fetch(`https://api.github.com/gists/${t}?t=${Date.now()}`, {
    headers: n,
    signal: AbortSignal.timeout(8e3)
  });
  if (r.status === 403) {
    const h = Number(r.headers.get("x-ratelimit-reset") || 0);
    xn = Number.isFinite(h) && h > 0 ? h * 1e3 : Date.now() + 6e4;
    const w = await r.text().catch(() => "");
    return { url: "", note: /rate limit/i.test(w) || r.headers.get("x-ratelimit-remaining") === "0" ? "GitHub API HTTP 403（未认证限额 60 次/小时已用尽）" : "GitHub API HTTP 403" };
  }
  if (!r.ok) return { url: "", note: `GitHub API HTTP ${r.status}` };
  const o = (l = (await r.json()).files) == null ? void 0 : l["latest.json"], i = nn((o == null ? void 0 : o.content) || "");
  if (i) return { url: i, note: "" };
  const a = typeof (o == null ? void 0 : o.raw_url) == "string" ? o.raw_url : "";
  if (!a) return { url: "", note: "GitHub API 未包含 latest.json" };
  const c = await fetch(`${a}${a.includes("?") ? "&" : "?"}t=${Date.now()}`, {
    signal: AbortSignal.timeout(6e3)
  });
  return c.ok ? { url: nn(await c.text()), note: "" } : { url: "", note: `Gist raw HTTP ${c.status}` };
}
async function Vu(t) {
  const e = await fetch(`https://gist.github.com/${t}/raw/latest.json?t=${Date.now()}`, {
    headers: { "User-Agent": di, Accept: "application/json,text/plain" },
    signal: AbortSignal.timeout(3e3)
  });
  return e.ok ? { url: nn(await e.text()), note: "" } : { url: "", note: `Gist 直链 HTTP ${e.status}` };
}
async function Yu() {
  const t = {
    "User-Agent": di,
    Accept: "application/json,text/html"
  };
  An && Date.now() < _s && (t.Cookie = `__test=${An}`);
  const e = `${Cn}?format=json&t=${Date.now()}`;
  let n = await fetch(e, {
    headers: t,
    redirect: "manual",
    signal: AbortSignal.timeout(1e4)
  }), r = await n.text();
  if (/toNumbers\("/i.test(r) && /__test=/.test(r)) {
    const i = Ku(r);
    if (!i) return { url: "", note: "跳转入口返回 InfinityFree 验证页，但未能解开 cookie" };
    An = i, _s = Date.now() + 5 * 60 * 60 * 1e3, n = await fetch(e, {
      headers: { ...t, Cookie: `__test=${i}` },
      redirect: "manual",
      signal: AbortSignal.timeout(1e4)
    }), r = await n.text();
  }
  const s = n.headers.get("location") || "";
  if (s && !s.startsWith(Cn)) return { url: s, note: "" };
  const o = nn(r);
  return o ? { url: o, note: "" } : n.url && !n.url.startsWith(Cn) ? { url: n.url, note: "" } : /This site requires Javascript/i.test(r) || /slowAES\.decrypt/i.test(r) ? { url: "", note: "跳转入口仍停在 InfinityFree JS 验证页" } : { url: "", note: `跳转入口 HTTP ${n.status} 未返回地址` };
}
async function Xu(t) {
  try {
    const e = `${t}/api/code-sync/manifest?projectId=${encodeURIComponent(P.config.projectId)}`, n = await fetch(e, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8e3)
    }), r = await n.json();
    return Array.isArray(r.files) ? { ok: !0, detail: "" } : typeof r.message == "string" ? { ok: !0, detail: `HTTP ${n.status}：${r.message}` } : { ok: !1, detail: `${t}（JSON 无 files）` };
  } catch {
    return { ok: !1, detail: t };
  }
}
async function Ju() {
  const t = [], e = [], n = (m) => {
    const p = Dr(m);
    p && !t.includes(p) && t.push(p);
  };
  n(P.config.peerUrl), n(await Gu());
  const r = [...t], s = async (m, p) => {
    const g = [];
    for (const f of m) {
      const y = await Xu(f);
      if (y.ok)
        return y.detail && (Nt = `隧道地址 ${f} 可达，但服务端返回 ${y.detail}`), await qu(f), f;
      g.push(y.detail);
    }
    return g.length && e.push(`${p}：${g.join("、")}`), "";
  }, o = await s(r, "已缓存地址不可用");
  if (o) return o;
  const i = await Uu(), a = await Promise.allSettled([
    zu(i),
    Vu(i),
    Yu()
  ]), c = ["GitHub API", "Gist 直链", "PHP 跳转"];
  a.forEach((m, p) => {
    if (m.status === "fulfilled")
      n(m.value.url), m.value.note ? e.push(m.value.note) : m.value.url || e.push(`${c[p]}未返回地址`);
    else {
      const g = m.reason instanceof Error ? m.reason.message : String(m.reason);
      e.push(`${c[p]}失败：${g.replace(/\s+/g, " ").slice(0, 120)}`);
    }
  });
  const l = t.filter((m) => !r.includes(m)), h = await s(l, "新解析地址不可用");
  if (h) return h;
  const w = [];
  for (const m of t) w.push(m);
  const d = e.filter(Boolean).slice(0, 4).join("；");
  return Nt = `Gist ${i}；候选 ${t.length} 个均不可用${w.length ? `：${w.join("、")}` : "（Gist/API/跳转均未返回地址）"}${d ? `。${d}` : ""}`, "";
}
async function lt() {
  return gt || (gt = Ju().finally(() => {
    gt = null;
  }), gt);
}
async function mn() {
  if (P.running)
    return { success: !1, message: "代码同步正在执行中，请稍候。" };
  const t = P.config;
  if (t.role === "source") {
    const a = await lt();
    if (!t.localPath) return { success: !1, message: "请先配置源代码目录。" };
    if (!a) return { success: !1, message: `未获取到 API 地址。${Nt || "请确认内网穿透已启动并已同步 Gist。"} 也可以在“同步 API 地址”中直接填写公网地址。` };
    P.running = !0, fe();
    try {
      const c = `${a}/api/code-sync`, l = `projectId=${encodeURIComponent(t.projectId)}`, h = await fn(u.resolve(t.localPath)), w = `${c}/manifest?${l}`, d = await fetch(w, { signal: AbortSignal.timeout(3e4) }), m = await en(d, w);
      if (!d.ok) {
        const b = typeof m.message == "string" ? `：${m.message}` : "";
        throw new Error(`API 服务器清单失败 HTTP ${d.status}${b}`);
      }
      const p = new Map((m.files ?? []).map((b) => [b.path, b]));
      let g = 0;
      const f = bs(), y = ct(f), E = [];
      let C = !1;
      const x = async () => {
        C || (C = !0, await Ss(f, E));
      };
      try {
        for (const b of h) {
          const T = p.get(b.path);
          if (T && T.size === b.size && T.hash && T.hash === b.hash || T && T.size === b.size && !T.hash && Math.abs(T.mtimeMs - b.mtimeMs) < 1500) continue;
          const A = await $u(b, p, c, l, y), v = await _.readFile(b.fullPath);
          await ui(c, l, b.path, v, b.mtimeMs), A && E.push(A), await Kn(b.path, b.fullPath), g += 1;
        }
        await x();
      } catch (b) {
        throw await x(), b;
      }
      return P.lastRunAt = Date.now(), P.lastSuccess = !0, P.lastMessage = `已发布（${g} 个文件）`, { success: !0, message: P.lastMessage };
    } catch (c) {
      return P.lastRunAt = Date.now(), P.lastSuccess = !1, P.lastMessage = `发布失败：${c instanceof Error ? c.message : String(c)}`, { success: !1, message: P.lastMessage };
    } finally {
      P.running = !1, fe();
    }
  }
  const e = await lt();
  if (!t.localPath) return { success: !1, message: "请先配置拷贝目录。" };
  if (!e) return { success: !1, message: `未获取到 API 地址。${Nt || "请确认内网穿透已启动并已同步 Gist。"} 也可以在“同步 API 地址”中直接填写公网地址。` };
  P.running = !0, fe();
  const n = bs(), r = ct(n), s = [];
  let o = !1;
  const i = async () => {
    o || (o = !0, await Ss(n, s));
  };
  try {
    const a = `${e}/api/code-sync`, c = `projectId=${encodeURIComponent(t.projectId)}`, l = `${a}/manifest?${c}`, h = await fetch(l, { signal: AbortSignal.timeout(3e4) }), w = await en(h, l);
    if (!h.ok) throw new Error(`同步清单失败 HTTP ${h.status}`);
    const d = u.resolve(t.localPath);
    let m = 0;
    for (const p of w.files ?? []) {
      const g = String(p.path || "").replace(/\\/g, "/");
      if (!g || g.includes("..") || u.isAbsolute(g)) continue;
      const f = u.resolve(d, ...g.split("/"));
      if (!f.startsWith(`${d}${u.sep}`)) continue;
      let y = !1;
      try {
        const x = await _.stat(f);
        y = x.size === p.size && Math.abs(x.mtimeMs - p.mtimeMs) < 1500;
      } catch {
      }
      if (y) continue;
      const E = await li(r, g, f), C = await fetch(`${a}/file?${c}&path=${encodeURIComponent(g)}`, { signal: AbortSignal.timeout(12e4) });
      if (!C.ok) throw new Error(`下载 ${g} 失败 HTTP ${C.status}`);
      await _.mkdir(u.dirname(f), { recursive: !0 }), await _.writeFile(f, Buffer.from(await C.arrayBuffer())), s.push({ path: g, action: E ? "modify" : "create" }), await Kn(g, f), m += 1;
    }
    return await i(), P.lastRunAt = Date.now(), P.lastSuccess = !0, P.lastMessage = `代码已下载（${m} 个文件）`, { success: !0, message: P.lastMessage };
  } catch (a) {
    return await i(), P.lastRunAt = Date.now(), P.lastSuccess = !1, P.lastMessage = `同步失败：${a instanceof Error ? a.message : String(a)}`, {
      success: !1,
      message: P.lastMessage
    };
  } finally {
    P.running = !1, fe();
  }
}
async function mi() {
  const t = P.config;
  P.pendingFiles = null, P.pendingMessage = null, fe();
  try {
    const e = await lt();
    if (!t.localPath || !e) throw new Error("同步配置未就绪");
    const n = `${e}/api/code-sync`, r = `projectId=${encodeURIComponent(t.projectId)}`, s = `${n}/manifest?${r}`, o = await fetch(s, { signal: AbortSignal.timeout(3e4) }), i = await en(o, s);
    if (!o.ok) throw new Error(`同步清单失败 HTTP ${o.status}`);
    const a = new Map((i.files ?? []).map((l) => [l.path, l]));
    let c = 0;
    if (t.role === "source") {
      const l = await fn(u.resolve(t.localPath));
      for (const h of l) {
        const w = a.get(h.path);
        (!w || w.size !== h.size || (w.hash ? w.hash !== h.hash : Math.abs(w.mtimeMs - h.mtimeMs) >= 1500)) && (c += 1);
      }
    } else {
      const l = u.resolve(t.localPath);
      for (const h of i.files ?? []) {
        const w = String(h.path || "").replace(/\\/g, "/");
        if (!w || w.includes("..") || u.isAbsolute(w)) continue;
        const d = u.resolve(l, ...w.split("/"));
        if (d.startsWith(`${l}${u.sep}`))
          try {
            const m = await _.stat(d);
            m.size !== h.size ? c += 1 : h.hash ? await tn(d) !== h.hash && (c += 1) : Math.abs(m.mtimeMs - h.mtimeMs) >= 1500 && (c += 1);
          } catch {
            c += 1;
          }
      }
    }
    P.pendingFiles = c;
  } catch (e) {
    P.pendingFiles = null, P.pendingMessage = e instanceof Error ? e.message : String(e);
  }
  return fe(), P.pendingFiles;
}
async function Zu() {
  const t = P.config, e = await lt();
  if (!t.localPath || !e) throw new Error("同步配置未就绪");
  const n = `${e}/api/code-sync`, r = `projectId=${encodeURIComponent(t.projectId)}`, s = `${n}/manifest?${r}`, o = await fetch(s, { signal: AbortSignal.timeout(3e4) }), i = await en(o, s);
  if (!o.ok) throw new Error(`客户端清单失败 HTTP ${o.status}`);
  const a = i.files ?? [], c = new Map(a.map((m) => [m.path, m])), l = await fn(u.resolve(t.localPath)), h = new Map(l.map((m) => [m.path, m])), w = l.filter((m) => {
    const p = c.get(m.path);
    return !p || p.size !== m.size || (p.hash ? p.hash !== m.hash : Math.abs(p.mtimeMs - m.mtimeMs) >= 1500);
  }), d = a.filter((m) => !h.has(m.path));
  return {
    success: !0,
    role: t.role,
    localRoot: u.resolve(t.localPath),
    remoteRoot: "客户端同步服务配置的 root",
    localCount: l.length,
    remoteCount: a.length,
    toUploadCount: w.length,
    remoteOnlyCount: d.length,
    toUpload: w.map((m) => ({ path: m.path, size: m.size, mtimeMs: m.mtimeMs })),
    remoteOnly: d.map((m) => ({ path: m.path, size: m.size, mtimeMs: m.mtimeMs })),
    remoteFiles: a.map((m) => ({ path: m.path, size: m.size, mtimeMs: m.mtimeMs }))
  };
}
function Qu() {
  if (!Ue) {
    if (!Number.isInteger(Ye) || Ye < 1 || Ye > 65535) {
      console.warn(`[code-sync] 本机触发接口端口无效：${Ye}`);
      return;
    }
    Ue = Ls((t, e) => {
      const n = new URL(t.url || "/", "http://127.0.0.1");
      if (e.setHeader("Content-Type", "application/json; charset=utf-8"), e.setHeader("Cache-Control", "no-store"), t.method === "GET" && n.pathname === "/api/code-sync/pending") {
        mi().then((r) => {
          e.writeHead(r === null ? 503 : 200), e.end(JSON.stringify({ success: r !== null, pendingFiles: r }));
        });
        return;
      }
      if (t.method === "GET" && n.pathname === "/api/code-sync/inspect") {
        Zu().then((r) => {
          e.writeHead(200), e.end(JSON.stringify(r));
        }).catch((r) => {
          e.writeHead(502), e.end(JSON.stringify({ success: !1, message: r instanceof Error ? r.message : String(r) }));
        });
        return;
      }
      if (t.method !== "POST" || n.pathname !== "/api/code-sync/trigger") {
        e.writeHead(t.method === "POST" ? 404 : 405), e.end(JSON.stringify({ success: !1, message: "仅支持 POST /api/code-sync/trigger" }));
        return;
      }
      mn().then((r) => {
        e.writeHead(r.success ? 200 : 409), e.end(JSON.stringify(r));
      }).catch((r) => {
        e.writeHead(500), e.end(JSON.stringify({ success: !1, message: r instanceof Error ? r.message : String(r) }));
      });
    }), Ue.on("error", (t) => {
      console.error("[code-sync] 本机触发接口启动失败", t), Ue = null;
    }), Ue.listen(Ye, "127.0.0.1", () => {
      console.log(`[code-sync] 本机触发接口已启动：http://127.0.0.1:${Ye}/api/code-sync/trigger`);
    });
  }
}
function ed() {
  const t = Ue;
  Ue = null, t == null || t.close();
}
function Nr() {
  if (Ar(), !P.config.enabled) return;
  if (P.config.role === "copy") {
    hi();
    return;
  }
  const t = P.config.localPath;
  if (t)
    try {
      P.watcher = Is(t, { recursive: !0 }, () => {
        P.debounce && clearTimeout(P.debounce), P.debounce = setTimeout(() => {
          P.debounce = null, mn();
        }, 800);
      }), P.watcher.on("error", (e) => {
        P.lastMessage = `自动监听失败：${e.message}`, fe();
      });
    } catch (e) {
      P.lastMessage = `无法监听目录：${e instanceof Error ? e.message : String(e)}`, fe();
    }
}
function Es(t) {
  P.reconnectTimer && clearTimeout(P.reconnectTimer);
  const e = t ? wt : 3e3;
  t ? wt = Math.min(wt * 2, 5 * 60 * 1e3) : wt = 3e3, P.reconnectTimer = setTimeout(() => void hi(), e);
}
async function hi() {
  const t = P.config;
  if (t.role !== "copy" || !t.enabled) return;
  const e = await lt();
  if (!e) {
    Es(!0);
    return;
  }
  wt = 3e3;
  const n = new AbortController();
  P.eventAbort = n;
  try {
    const r = await fetch(`${e}/api/code-sync/events?projectId=${encodeURIComponent(t.projectId)}`, {
      headers: { Accept: "text/event-stream" },
      signal: n.signal
    });
    if (!r.ok || !r.body) throw new Error(`事件连接 HTTP ${r.status}`);
    const s = r.body.getReader(), o = new TextDecoder();
    let i = "";
    for (; ; ) {
      const a = await s.read();
      if (a.done) break;
      i += o.decode(a.value, { stream: !0 });
      const c = i.split(/\r?\n\r?\n/);
      i = c.pop() || "";
      for (const l of c) l.includes("data:") && mn();
    }
  } catch {
    !n.signal.aborted && P.config.enabled && Es(!1);
  }
}
async function td(t) {
  const e = t && typeof t == "object" ? t : {};
  return P.config = ii({ ...P.config, ...e }), await Nu(), await ju(), Nr(), si(), fe(), Cr();
}
async function nd(t) {
  const e = t && typeof t == "object" ? t : {}, n = L.config, r = {
    enabled: typeof e.enabled == "boolean" ? e.enabled : e.enabled === void 0 ? n.enabled : !!e.enabled,
    hour: e.hour === void 0 ? n.hour : Vo(e.hour, n.hour),
    minute: e.minute === void 0 ? n.minute : Yo(e.minute, n.minute)
  };
  L.config = r;
  try {
    await dn();
  } catch {
  }
  Jt();
  const s = Sr();
  return at(), s;
}
async function rd() {
  await fu(), L.config.enabled && Jt();
}
function pi(t) {
  return I(u.join(t, "sdk"));
}
async function gi() {
  const t = [], e = (s) => {
    const o = String(s ?? "").trim();
    if (!o) return;
    const i = /\.exe$/i.test(o) || /(^|[\\/])dotnet$/i.test(o) ? o : u.join(o, process.platform === "win32" ? "dotnet.exe" : "dotnet");
    t.push(u.normalize(i));
  };
  e(process.env.DOTNET_EXE_PATH), e(process.env.DOTNET_ROOT), e(process.env.DOTNET_ROOT_X64);
  const n = process.env.USERPROFILE || process.env.HOME;
  n && e(u.join(n, ".dotnet")), process.env.ProgramFiles && e(u.join(process.env.ProgramFiles, "dotnet")), e("C:\\Program Files\\dotnet");
  try {
    const { stdout: s } = await $("where.exe", ["dotnet"]);
    for (const o of String(s).split(/\r?\n/)) e(o);
  } catch {
  }
  const r = [...new Set(t)];
  for (const s of r)
    if (I(s) && pi(u.dirname(s))) return s;
  for (const s of r)
    if (I(s)) return s;
  return "";
}
function wi(t) {
  const e = u.dirname(t), n = process.env.PATH || process.env.Path || "", r = (n.split(u.delimiter)[0] || "").trim(), s = u.normalize(r).toLowerCase() === u.normalize(e).toLowerCase();
  return {
    ...process.env,
    DOTNET_ROOT: e,
    PATH: s ? n : `${e}${u.delimiter}${n}`
  };
}
async function Ps(t, e) {
  const n = await gi();
  if (!n)
    return {
      success: !1,
      message: "未找到 dotnet.exe。请安装 .NET SDK（https://aka.ms/dotnet-download），或设置 DOTNET_ROOT / DOTNET_EXE_PATH。"
    };
  if (!pi(u.dirname(n)))
    return {
      success: !1,
      message: `找到的 dotnet 没有 SDK：${n}
C:\\Program Files\\dotnet 经常只有运行时。请安装 SDK，或使用用户级安装（%USERPROFILE%\\.dotnet）。`
    };
  try {
    const { stdout: r, stderr: s } = await $(
      n,
      ["build", t, "-c", "Debug"],
      {
        cwd: u.dirname(t),
        maxBuffer: 31457280,
        windowsHide: !0,
        env: wi(n)
      }
    );
    return {
      success: !0,
      message: e,
      output: se(r, s) || void 0
    };
  } catch (r) {
    const s = r;
    return {
      success: !1,
      message: s.message || "dotnet build 失败",
      output: se(s.stdout, s.stderr) || void 0,
      exitCode: typeof s.code == "number" ? s.code : void 0
    };
  }
}
async function sd() {
  const t = /* @__PURE__ */ new Set(), e = (o) => {
    const i = String(o ?? "").trim();
    i && t.add(i);
  };
  e(process.env.MSBUILD_EXE_PATH), e(process.env.MSBUILD_PATH), e(
    process.env.VSINSTALLDIR ? u.join(process.env.VSINSTALLDIR, "MSBuild", "Current", "Bin", "MSBuild.exe") : ""
  ), e("F:\\vsstudio\\MSBuild\\Current\\Bin\\MSBuild.exe");
  const n = process.env.ProgramFiles, r = process.env["ProgramFiles(x86)"];
  for (const o of [n, r])
    if (o)
      for (const i of ["2022\\Community", "2022\\Professional", "2022\\Enterprise", "2022\\BuildTools"])
        e(u.join(o, "Microsoft Visual Studio", i, "MSBuild", "Current", "Bin", "MSBuild.exe"));
  const s = [
    process.env["ProgramFiles(x86)"] ? u.join(process.env["ProgramFiles(x86)"], "Microsoft Visual Studio", "Installer", "vswhere.exe") : "",
    process.env.ProgramFiles ? u.join(process.env.ProgramFiles, "Microsoft Visual Studio", "Installer", "vswhere.exe") : ""
  ];
  for (const o of s)
    if (I(o))
      try {
        const { stdout: i } = await $(o, [
          "-latest",
          "-products",
          "*",
          "-requires",
          "Microsoft.Component.MSBuild",
          "-find",
          "MSBuild\\**\\Bin\\MSBuild.exe"
        ]);
        for (const a of String(i).split(/\r?\n/)) e(a);
      } catch {
      }
  try {
    const { stdout: o } = await $("where.exe", ["msbuild.exe"]);
    for (const i of String(o).split(/\r?\n/)) e(i);
  } catch {
  }
  for (const o of t)
    if (I(o)) return o;
  return "";
}
async function od(t, e, n, r) {
  const s = await sd();
  if (!s)
    return {
      success: !1,
      message: "未找到 MSBuild.exe。请设置 MSBUILD_EXE_PATH，或安装 Visual Studio C++/MSBuild。"
    };
  try {
    const o = [t, `-p:Configuration=${e}`, `-p:Platform=${n}`], { stdout: i, stderr: a } = await $(s, o, {
      cwd: u.dirname(t),
      maxBuffer: 30 * 1024 * 1024,
      windowsHide: !0
    }), c = u.join(u.dirname(t), "x64", e, "mycaxa.crx"), l = se(i, a);
    return I(c) ? {
      success: !0,
      message: `${r}：${c}`,
      output: l || void 0
    } : {
      success: !1,
      message: `MSBuild 返回成功，但未找到 CAXA 输出：${c}`,
      output: l || void 0
    };
  } catch (o) {
    const i = o;
    return {
      success: !1,
      message: i.message || "msbuild 编译失败",
      output: se(i.stdout, i.stderr) || void 0,
      exitCode: typeof i.code == "number" ? i.code : void 0
    };
  }
}
async function id(t) {
  const e = u.join(t, "otherpeople_code", "langchain-academy-main"), n = u.join(e, "lc-academy-env", "Scripts", "python.exe");
  return I(n) ? I(e) ? (ye(
    "cmd.exe",
    ["/c", "start", "LCA Jupyter", "cmd", "/k", n, "-m", "notebook"],
    {
      cwd: e,
      detached: !0,
      stdio: "ignore",
      windowsHide: !1
    }
  ).unref(), {
    success: !0,
    message: "已在新的终端窗口启动 Jupyter Notebook。",
    detached: !0
  }) : {
    success: !1,
    message: `LangChain Academy 目录不存在:${e}`
  } : {
    success: !1,
    message: `虚拟环境 Python 不存在:${n}
请在 ${e} 下创建 lc-academy-env 并安装 notebook(pip install notebook)。`
  };
}
async function ad(t) {
  if (process.platform !== "win32")
    return {
      success: !1,
      message: "Shell 快捷命令当前仅在 Windows 上可用。"
    };
  if (!Ra.find((r) => r.id === t))
    return {
      success: !1,
      message: `未知命令:${t}`
    };
  const n = J();
  switch (t) {
    case "sw-plugin-hot-reload":
      return Ee(
        n,
        ".vscode/scripts/reload-sw-plugin.ps1",
        [],
        "SW 插件编译并热重载已完成"
      );
    case "sw-plugin-hot-reload-skip-build":
      return Ee(
        n,
        ".vscode/scripts/reload-sw-plugin.ps1",
        ["-SkipBuild"],
        "SW 插件热重载(SkipBuild)已完成"
      );
    case "sw-plugin-bridge-reload":
      return Ee(
        n,
        ".vscode/scripts/sw-bridge-reload-plugin.ps1",
        [],
        "桥接触发 reload_plugin 已完成"
      );
    case "launch-solidworks":
      return Ee(
        n,
        ".vscode/scripts/launch-solidworks.ps1",
        [],
        "SolidWorks 已启动"
      );
    case "launch-autocad":
      return Ee(
        n,
        ".vscode/scripts/launch-autocad.ps1",
        [],
        "AutoCAD 已启动"
      );
    case "launch-caxa":
      return Ee(
        n,
        ".vscode/scripts/launch-caxa.ps1",
        [],
        "CAXA 已启动"
      );
    case "compile-sw-plugin":
      return Ps(
        u.join(n, "csharp_sw", "sw_plugin", "sw_plugin.csproj"),
        "SW 插件编译完成"
      );
    case "compile-cad-plugin":
      return Ps(
        u.join(n, "csharp_cad", "cad_plugin", "cad_plugin.csproj"),
        "CAD 插件编译完成"
      );
    case "compile-caxa-plugin":
      return od(
        u.join(n, "my_caxa", "ObjectCRX_Samples", "mycaxa", "mycaxa.vcxproj"),
        "Debug-VS2026",
        "x64",
        "CAXA 插件编译完成"
      );
    case "register-cad-plugin":
      return Ee(
        n,
        ".vscode/scripts/register-cad-plugin.ps1",
        [],
        "CAD 插件注册完成"
      );
    case "register-sw-plugin":
      return Ee(
        n,
        ".vscode/scripts/register-sw-plugin.ps1",
        [],
        "SW 插件已注册并加载仓库最新版"
      );
    case "register-caxa-plugin":
      return Ee(
        n,
        ".vscode/scripts/register-caxa-plugin.ps1",
        [],
        "CAXA 插件注册完成"
      );
    case "git-commit-push":
      return br(n);
    case "lca-jupyter-notebook":
      return id(n);
    case "slot-viz-render": {
      const r = await au(
        n,
        "render_slot_viz.py",
        "my_python/.venv/Scripts/python.exe",
        [],
        "方管插槽可视化已生成 → slot_visualization.png"
      );
      if (r.success) {
        const s = u.join(n, "slot_visualization.html");
        await te.openPath(s);
      }
      return r;
    }
    default:
      return {
        success: !1,
        message: `命令尚未实现:${t}`
      };
  }
}
S.handle("shell:runCommand", async (t, e) => {
  const n = typeof e == "object" && e !== null && "commandId" in e && typeof e.commandId == "string" ? e.commandId.trim() : "";
  return n ? ad(n) : { success: !1, message: "缺少 commandId" };
});
async function yi(t) {
  const e = t.map((s) => D(String(s).trim())).filter((s) => s.length > 0 && I(s));
  if (e.length === 0)
    throw new Error("文件不存在或路径无效");
  const r = [
    "Add-Type -AssemblyName System.Windows.Forms",
    "$coll = New-Object System.Collections.Specialized.StringCollection",
    e.map((s) => `$coll.Add('${s.replace(/'/g, "''")}')`).join(`
`),
    "[System.Windows.Forms.Clipboard]::SetFileDropList($coll)"
  ].join(`
`);
  await $(
    "powershell.exe",
    ["-NoProfile", "-STA", "-Command", r],
    { windowsHide: !0 }
  );
}
S.handle("shell:copyFilesToClipboard", async (t, e) => {
  const n = Array.isArray(e) ? e.map((r) => String(r ?? "").trim()).filter(Boolean) : [];
  if (n.length === 0)
    return { ok: !1, error: "未指定文件" };
  try {
    return process.platform === "win32" ? (await yi(n), { ok: !0 }) : { ok: !1, error: "当前平台不支持复制文件到剪贴板" };
  } catch (r) {
    return { ok: !1, error: r instanceof Error ? r.message : String(r) };
  }
});
async function cd(t) {
  const e = u.join(t, "distribution");
  if (!I(e))
    return;
  const n = await _.readdir(e, { withFileTypes: !0 });
  let r = null;
  for (const s of n) {
    if (!s.isFile() || u.extname(s.name).toLowerCase() !== ".zip")
      continue;
    const o = await _.stat(u.join(e, s.name));
    (!r || o.mtimeMs > r.mtimeMs) && (r = { name: s.name, mtimeMs: o.mtimeMs });
  }
  return r ? u.join(e, r.name) : void 0;
}
function ld() {
  const t = [J(), u.resolve(J(), ".."), process.cwd()], e = /* @__PURE__ */ new Set();
  for (const n of t) {
    const r = u.resolve(n);
    if (!e.has(r) && (e.add(r), I(u.join(r, "build_distribution.ps1"))))
      return r;
  }
}
async function ud() {
  if (process.platform !== "win32")
    return { success: !1, message: "仅 Windows 支持分发包构建" };
  const t = ld();
  if (!t)
    return { success: !1, message: "未找到 build_distribution.ps1" };
  const e = u.join(t, "build_distribution.ps1");
  try {
    await $(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", e, "-NoWait"],
      {
        cwd: t,
        maxBuffer: 80 * 1024 * 1024,
        windowsHide: !0
      }
    );
  } catch (r) {
    const s = r;
    return {
      success: !1,
      message: s.message || "构建分发包失败",
      ...se(s.stdout, s.stderr) ? { zipPath: se(s.stdout, s.stderr) } : {}
    };
  }
  const n = await cd(t);
  if (!n)
    return { success: !1, message: "未找到生成的 ZIP 文件" };
  try {
    return await yi([n]), { success: !0, message: "分发包已构建并复制到剪贴板", zipPath: n };
  } catch (r) {
    return { success: !1, message: `构建完成但复制到剪贴板失败：${r instanceof Error ? r.message : String(r)}`, zipPath: n };
  }
}
S.handle("distribution:build-and-copy", async () => ud());
S.handle("app-cache:read", async (t, e) => {
  const n = Ce(String(e));
  try {
    return await _.readFile(n, "utf8");
  } catch (r) {
    if (r.code === "ENOENT")
      return null;
    throw r;
  }
});
S.handle("app-cache:write", async (t, e, n) => {
  const r = Ce(String(e));
  await ar(r, () => cr(r, String(n)));
});
S.handle("app-cache:remove", async (t, e) => {
  const n = Ce(String(e));
  try {
    await _.unlink(n);
  } catch (r) {
    if (r.code !== "ENOENT")
      throw r;
  }
});
async function kr() {
  const t = await ue();
  let e;
  try {
    e = new t.Database(await _.readFile(Mn));
  } catch (n) {
    if (n.code !== "ENOENT") throw n;
    e = new t.Database();
  }
  return e.run(`CREATE TABLE IF NOT EXISTS cad_geometry_patterns (
    signature TEXT PRIMARY KEY NOT NULL,
    payload TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`), e;
}
function dd(t = /* @__PURE__ */ new Date()) {
  const e = t.getFullYear(), n = String(t.getMonth() + 1).padStart(2, "0"), r = String(t.getDate()).padStart(2, "0");
  return `${e}-${n}-${r}`;
}
async function fd() {
  const t = Ce(Sl);
  let e = "";
  try {
    e = (await _.readFile(t, "utf8")).trim();
  } catch (o) {
    if (o.code !== "ENOENT") throw o;
  }
  if (e !== "1") return;
  const n = dd(), r = Ce(bl);
  let s = "";
  try {
    s = (await _.readFile(r, "utf8")).trim();
  } catch (o) {
    if (o.code !== "ENOENT") throw o;
  }
  s !== n && (await H(r), await _.writeFile(r, n, "utf8"), cn("yesterdayReview", { autoReview: "1" }));
}
async function bi(t) {
  await H(Mn);
  const e = t.export();
  await _.writeFile(Mn, Buffer.from(e));
}
S.handle("cad-patterns:list", async () => {
  var e;
  const t = await kr();
  try {
    return {
      success: !0,
      patterns: (((e = t.exec("SELECT payload FROM cad_geometry_patterns ORDER BY updated_at DESC")[0]) == null ? void 0 : e.values) ?? []).map((r) => String(r[0] ?? ""))
    };
  } finally {
    t.close();
  }
});
S.handle("cad-patterns:save", async (t, e) => {
  try {
    const n = JSON.parse(String(e)), r = typeof (n == null ? void 0 : n.signature) == "string" ? n.signature.trim() : "", s = Number(n == null ? void 0 : n.updatedAt);
    if (!r || !Number.isFinite(s)) return { success: !1, message: "图案数据无效" };
    const o = await kr();
    try {
      return o.run("INSERT INTO cad_geometry_patterns(signature, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(signature) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at", [r, String(e), s]), await bi(o), { success: !0 };
    } finally {
      o.close();
    }
  } catch (n) {
    return { success: !1, message: n instanceof Error ? n.message : String(n) };
  }
});
S.handle("cad-patterns:remove", async (t, e) => {
  const n = await kr();
  try {
    return n.run("DELETE FROM cad_geometry_patterns WHERE signature = ?", [String(e)]), await bi(n), { success: !0 };
  } finally {
    n.close();
  }
});
S.handle(
  "part-drawing-dimensions:query",
  async (t, e) => {
    const n = D(String((e == null ? void 0 : e.dbPath) ?? ut)), r = String((e == null ? void 0 : e.search) ?? "").trim(), s = Math.min(Math.max(Number((e == null ? void 0 : e.limit) ?? 500) || 500, 1), 5e3);
    if (!I(n))
      return {
        success: !0,
        message: "数据库文件尚不存在(请先生成工程图)",
        dbPath: n,
        rows: []
      };
    try {
      const o = await $t(n);
      try {
        const i = M(o, "assembly_path"), a = M(o, "thickness_mm"), c = M(o, "material_display"), l = M(o, "is_cut"), h = M(o, "part_path"), w = M(o, "paint_color"), d = Zs(
          i,
          a,
          c,
          l,
          h,
          w
        ), m = (f) => {
          const y = {};
          d.split(",").map((U) => U.trim()).forEach((U, Y) => {
            y[U] = f[Y];
          });
          const C = y.quantity == null || y.quantity === "" ? 1 : Math.max(1, Math.floor(Number(y.quantity) || 1)), x = y.surface_area == null || y.surface_area === "" ? null : Number(y.surface_area), b = y.thickness_mm == null || y.thickness_mm === "" ? null : Number(y.thickness_mm), T = Number(y.is_stainless ?? 0) !== 0, A = Number(y.is_cut ?? 0) !== 0, v = Number(y.has_thumbnail ?? 0) !== 0, O = w && Number(y.is_painted ?? 0) !== 0, R = w && y.paint_color != null ? String(y.paint_color) : "", G = y.material_display == null ? "" : String(y.material_display);
          return {
            id: Number(y.id),
            partName: String(y.part_name ?? ""),
            filePath: String(y.file_path ?? ""),
            partPath: y.part_path == null ? "" : String(y.part_path),
            drwPath: y.drw_path == null ? "" : String(y.drw_path),
            category: String(y.category ?? ""),
            specDimension: String(y.spec_dimension ?? ""),
            unfoldedDimension: String(y.unfolded_dimension ?? ""),
            surfaceArea: x,
            thicknessMm: b != null && Number.isFinite(b) && b > 0 ? b : null,
            isStainless: T,
            materialDisplay: G,
            massKg: Ys({
              quantity: C,
              thicknessMm: b != null && Number.isFinite(b) ? b : null,
              surfaceArea: x != null && Number.isFinite(x) ? x : null,
              isStainless: T
            }),
            source: String(y.source ?? ""),
            createdAt: String(y.created_at ?? ""),
            quantity: C,
            isCut: A,
            hasThumbnail: v,
            isPainted: O,
            paintColor: R,
            assemblyPath: y.assembly_path == null ? "" : String(y.assembly_path)
          };
        };
        let p = [];
        if (r) {
          const f = `%${r.replace(/'/g, "''")}%`, y = `SELECT ${d}
            FROM part_drawing_dimensions
            ${Qs(i, f, h, w)}
            ORDER BY created_at DESC, id DESC
            LIMIT ${s}`, E = o.exec(y);
          E.length > 0 && E[0].values.length > 0 && (p = E[0].values.map((C) => m(C)));
        } else {
          const f = `SELECT ${d}
            FROM part_drawing_dimensions
            ORDER BY created_at DESC, id DESC
            LIMIT ${s}`, y = o.exec(f);
          y.length > 0 && y[0].values.length > 0 && (p = y[0].values.map((E) => m(E)));
        }
        const g = await Xs();
        return Js(p, g), {
          success: !0,
          message: p.length > 0 ? `共 ${p.length} 条` : "尚无出图尺寸记录",
          dbPath: n,
          rows: p
        };
      } finally {
        o.close();
      }
    } catch (o) {
      return {
        success: !1,
        message: o instanceof Error ? o.message : String(o),
        dbPath: n,
        rows: []
      };
    }
  }
);
async function md(t, e, n) {
  const r = await $t(t);
  try {
    const s = M(r, "assembly_path"), o = M(r, "thickness_mm"), i = M(r, "material_display"), a = M(r, "part_path"), c = M(r, "paint_color"), l = [
      "part_name",
      "quantity",
      "unfolded_dimension",
      "surface_area",
      ...o ? ["thickness_mm", "is_stainless"] : [],
      ...i ? ["material_display"] : [],
      ...c ? ["paint_color", "is_painted"] : [],
      ...a ? ["part_path"] : [],
      "category",
      "created_at",
      "source",
      ...s ? ["assembly_path"] : [],
      "thumbnail_png"
    ].join(", ");
    let h;
    if (!e)
      h = `SELECT ${l}
        FROM part_drawing_dimensions
        ORDER BY created_at DESC, id DESC
        LIMIT ${n}`;
    else {
      const g = `%${e.replace(/'/g, "''")}%`;
      h = `SELECT ${l}
        FROM part_drawing_dimensions
        ${Qs(s, g, a, c)}
        ORDER BY created_at DESC, id DESC
        LIMIT ${n}`;
    }
    const w = r.exec(h);
    if (!w.length || !w[0].values.length)
      return [];
    const d = l.split(",").map((g) => g.trim()), m = w[0].values.map((g) => {
      const f = {};
      d.forEach((R, G) => {
        f[R] = g[G];
      });
      const y = f.thumbnail_png;
      let E = null;
      y instanceof Uint8Array && y.length > 0 ? E = Buffer.from(y) : Buffer.isBuffer(y) && y.length > 0 && (E = y);
      const C = Math.max(1, Math.floor(Number(f.quantity) || 1)), x = f.surface_area == null || f.surface_area === "" ? null : Number(f.surface_area), b = f.thickness_mm == null || f.thickness_mm === "" ? null : Number(f.thickness_mm), T = Number(f.is_stainless ?? 0) !== 0, A = c && Number(f.is_painted ?? 0) !== 0, v = c && f.paint_color != null ? String(f.paint_color) : "", O = {
        partName: String(f.part_name ?? ""),
        partPath: a && f.part_path != null ? String(f.part_path) : "",
        quantity: C,
        massKg: Ys({
          quantity: C,
          thicknessMm: b != null && Number.isFinite(b) && b > 0 ? b : null,
          surfaceArea: x != null && Number.isFinite(x) && x > 0 ? x : null,
          isStainless: T
        }),
        materialDisplay: i && f.material_display != null ? String(f.material_display) : "",
        paintDisplay: "",
        isPainted: A,
        paintColor: v,
        unfoldedDimension: String(f.unfolded_dimension ?? ""),
        surfaceArea: f.surface_area == null || f.surface_area === "" ? "" : String(f.surface_area),
        category: String(f.category ?? ""),
        createdAt: String(f.created_at ?? ""),
        source: String(f.source ?? ""),
        assemblyPath: String(f.assembly_path ?? ""),
        thumbnail: E
      };
      return O.paintDisplay = Xr(O), O;
    }), p = await Xs();
    Js(m, p);
    for (const g of m)
      g.paintDisplay = Xr(g);
    return m.map(({ partName: g, quantity: f, massKg: y, materialDisplay: E, paintDisplay: C, unfoldedDimension: x, surfaceArea: b, category: T, createdAt: A, source: v, assemblyPath: O, thumbnail: R }) => ({
      partName: g,
      quantity: f,
      massKg: y,
      materialDisplay: E,
      paintDisplay: C,
      unfoldedDimension: x,
      surfaceArea: b,
      category: T,
      createdAt: A,
      source: v,
      assemblyPath: O,
      thumbnail: R
    }));
  } finally {
    r.close();
  }
}
S.handle(
  "part-drawing-dimensions:export-excel",
  async (t, e) => {
    let n = D(String((e == null ? void 0 : e.excelPath) ?? "").trim());
    if (!n)
      return { success: !1, message: "excelPath 不能为空" };
    n.toLowerCase().endsWith(".xlsx") || (n = `${n}.xlsx`);
    const r = D(String((e == null ? void 0 : e.dbPath) ?? ut)), s = String((e == null ? void 0 : e.search) ?? "").trim(), o = Math.min(Math.max(Number((e == null ? void 0 : e.limit) ?? 5e3) || 5e3, 1), 5e3);
    if (!I(r))
      return { success: !1, message: "数据库文件尚不存在(请先生成工程图)" };
    try {
      const i = await md(r, s, o);
      if (i.length === 0)
        return { success: !1, message: "没有可导出的出图尺寸记录" };
      await H(n);
      const a = new Ot(), c = a.addWorksheet("出图尺寸BOM");
      c.columns = [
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
      const l = c.getRow(1);
      l.alignment = { vertical: "middle", horizontal: "center" }, l.font = { bold: !0 };
      let h = 0;
      for (let w = 0; w < i.length; w++) {
        const d = i[w], m = w + 2;
        c.addRow({
          thumb: "",
          partName: d.partName,
          quantity: d.quantity,
          massKg: d.massKg,
          materialDisplay: d.materialDisplay,
          paintDisplay: d.paintDisplay,
          unfoldedDimension: d.unfoldedDimension,
          surfaceArea: d.surfaceArea,
          category: d.category,
          createdAt: d.createdAt,
          source: d.source,
          assemblyPath: d.assemblyPath
        });
        const p = c.getRow(m);
        if (p.height = 56, p.alignment = { vertical: "middle", horizontal: "center" }, d.thumbnail && d.thumbnail.length > 0)
          try {
            const g = a.addImage({
              buffer: d.thumbnail,
              extension: "png"
            });
            c.addImage(g, {
              tl: { col: 0, row: m - 1 },
              br: { col: 1, row: m },
              editAs: "twoCell"
              // 图片随单元格移动且缩放（move and size with cells）
            }), h++;
          } catch {
          }
      }
      return await a.xlsx.writeFile(n), {
        success: !0,
        message: `已导出 BOM Excel(${i.length} 行,${h} 张缩略图)`,
        excelPath: n
      };
    } catch (i) {
      return {
        success: !1,
        message: i instanceof Error ? i.message : String(i)
      };
    }
  }
);
S.handle(
  "part-drawing-status:export-roller-bom",
  async (t, e) => {
    const n = D(String((e == null ? void 0 : e.excelPath) ?? "").trim());
    if (!n)
      return { success: !1, message: "未选择保存路径" };
    const r = Array.isArray(e == null ? void 0 : e.rows) ? e.rows : [];
    if (r.length === 0)
      return { success: !1, message: "没有可导出的滚筒零件" };
    const s = n.toLowerCase().endsWith(".xlsx") ? n : `${n}.xlsx`;
    try {
      await H(s);
      const o = (b) => {
        const T = String(b ?? "").trim();
        if (!T) return null;
        try {
          const A = Buffer.from(T, "base64");
          return A.length > 0 ? A : null;
        } catch {
          return null;
        }
      }, i = r.map((b) => {
        const T = b, A = String(T.sectionName ?? "").trim();
        return {
          partName: String(T.partName ?? ""),
          partType: String(T.partType ?? ""),
          dimension: String(T.dimension ?? ""),
          quantity: String(T.quantity ?? ""),
          sectionName: A === "全部" ? "" : A,
          thumbnail: o(T.thumbnailBase64)
        };
      }), a = new Ot(), c = a.addWorksheet("滚筒BOM");
      let l = 0;
      const h = {
        font: { bold: !0 },
        alignment: { vertical: "middle", horizontal: "center" }
      }, w = [
        { header: "序号", width: 8 },
        { header: "缩略图", width: 14 },
        { header: "零件名称", width: 36 },
        { header: "零件类型", width: 12 },
        { header: "展开尺寸", width: 16 },
        { header: "数量", width: 10 }
      ];
      c.columns = w.map((b) => ({ header: b.header, key: b.header, width: b.width }));
      const d = [], m = /* @__PURE__ */ new Map();
      for (const b of i) {
        let T = m.get(b.sectionName);
        T || (T = [], m.set(b.sectionName, T), d.push(b.sectionName)), T.push(b);
      }
      const p = d.some((b) => b !== ""), g = String((e == null ? void 0 : e.assemblyName) ?? "").trim();
      let f = 0;
      if (g) {
        f++, c.mergeCells(f, 1, f, w.length);
        const b = c.getCell(f, 1);
        b.value = g, b.font = h.font, b.alignment = h.alignment, c.getRow(f).height = 24;
      }
      f++;
      for (let b = 0; b < w.length; b++) {
        const T = c.getCell(f, b + 1);
        T.value = w[b].header, T.font = h.font, T.alignment = h.alignment;
      }
      let y = 0;
      for (const b of d) {
        const T = m.get(b);
        if (T.length !== 0) {
          if (p) {
            f++, f++, c.mergeCells(f, 1, f, w.length);
            const A = c.getCell(f, 1);
            A.value = b || "其它", A.font = h.font, A.alignment = h.alignment;
          }
          for (const A of T) {
            f++, y++, c.getRow(f).height = 56;
            const v = [
              y,
              "",
              A.partName,
              A.partType,
              A.dimension,
              A.quantity
            ];
            for (let O = 0; O < v.length; O++) {
              const R = c.getCell(f, O + 1);
              R.value = v[O], R.alignment = { vertical: "middle", horizontal: "center" };
            }
            if (A.thumbnail)
              try {
                const O = a.addImage({
                  buffer: A.thumbnail,
                  extension: "png"
                });
                c.addImage(O, {
                  tl: { col: 1, row: f - 1 },
                  br: { col: 2, row: f },
                  editAs: "twoCell"
                  // 图片随单元格移动且缩放（move and size with cells）
                }), l++;
              } catch {
              }
          }
        }
      }
      await a.xlsx.writeFile(s);
      const E = [];
      try {
        await $(
          "powershell.exe",
          [
            "-NoProfile",
            "-STA",
            "-Command",
            "Add-Type -AssemblyName System.Windows.Forms; $list = New-Object 'System.Collections.Specialized.StringCollection'; $null = $list.Add($env:ROLLER_BOM_CLIP); [System.Windows.Forms.Clipboard]::SetFileDropList($list)"
          ],
          {
            timeout: 8e3,
            windowsHide: !0,
            env: { ...process.env, ROLLER_BOM_CLIP: s }
          }
        ), E.push("文件已复制到剪贴板");
      } catch {
      }
      try {
        await te.openPath(s) || E.push("已打开");
      } catch {
      }
      const C = E.length > 0 ? `，${E.join("，")}` : "", x = d.filter((b) => b !== "").length;
      return {
        success: !0,
        message: p ? `已导出滚筒BOM(${i.length} 行，${x} 个整机分组，${l} 张缩略图)${C}` : `已导出滚筒BOM(${i.length} 行，${l} 张缩略图)${C}`,
        excelPath: s
      };
    } catch (o) {
      return {
        success: !1,
        message: o instanceof Error ? o.message : String(o)
      };
    }
  }
);
async function Si(t, e, n) {
  var i, a;
  const r = await ue(), s = await _.readFile(t), o = new r.Database(s);
  try {
    const c = "assembly_name, assembly_path, first_refreshed_at, last_refreshed_at, thumbnail_png";
    let l;
    const h = "ORDER BY COALESCE(NULLIF(TRIM(last_refreshed_at), ''), first_refreshed_at) DESC, id DESC";
    if (!e)
      l = `SELECT ${c}
        FROM assembly_refresh_records
        ${h}
        LIMIT ${n}`;
    else {
      const g = `%${e.replace(/'/g, "''")}%`;
      l = `SELECT ${c}
        FROM assembly_refresh_records
        WHERE assembly_name LIKE '${g}' COLLATE NOCASE
           OR assembly_path LIKE '${g}' COLLATE NOCASE
        ${h}
        LIMIT ${n}`;
    }
    let w;
    try {
      w = o.exec(l);
    } catch {
      const g = "assembly_name, assembly_path, first_refreshed_at, thumbnail_png";
      if (!e)
        l = `SELECT ${g}
          FROM assembly_refresh_records
          ORDER BY first_refreshed_at DESC, id DESC
          LIMIT ${n}`;
      else {
        const f = `%${e.replace(/'/g, "''")}%`;
        l = `SELECT ${g}
          FROM assembly_refresh_records
          WHERE assembly_name LIKE '${f}' COLLATE NOCASE
             OR assembly_path LIKE '${f}' COLLATE NOCASE
          ORDER BY first_refreshed_at DESC, id DESC
          LIMIT ${n}`;
      }
      w = o.exec(l);
    }
    if (!w.length || !((a = (i = w[0]) == null ? void 0 : i.values) != null && a.length))
      return [];
    const { columns: d, values: m } = w[0], p = (g) => d.indexOf(g);
    return m.map((g) => {
      const f = g[p("thumbnail_png")];
      let y = null;
      (f instanceof Uint8Array || Array.isArray(f)) && (y = Buffer.from(f));
      const E = String(g[p("first_refreshed_at")] ?? ""), C = p("last_refreshed_at"), x = C >= 0 && String(g[C] ?? "").trim() || E;
      return {
        assemblyName: String(g[p("assembly_name")] ?? ""),
        assemblyPath: String(g[p("assembly_path")] ?? ""),
        firstRefreshedAt: E,
        lastRefreshedAt: x,
        thumbnail: y
      };
    });
  } finally {
    o.close();
  }
}
S.handle(
  "assembly-refresh-records:query",
  async (t, e) => {
    const n = D(
      String((e == null ? void 0 : e.dbPath) ?? zs).trim()
    ), r = String((e == null ? void 0 : e.search) ?? "").trim(), s = Math.min(Math.max(Number((e == null ? void 0 : e.limit) ?? 500) || 500, 1), 5e3);
    try {
      if (!I(n))
        return {
          success: !0,
          message: "尚无装配体刷新记录(请先对装配体执行「刷新模型」)",
          dbPath: n,
          rows: []
        };
      const i = (await Si(n, r, s)).map((a) => ({
        assemblyName: a.assemblyName,
        assemblyPath: a.assemblyPath,
        firstRefreshedAt: a.firstRefreshedAt,
        lastRefreshedAt: a.lastRefreshedAt,
        ...a.thumbnail && a.thumbnail.length > 0 ? { thumbnailBase64: a.thumbnail.toString("base64") } : {}
      }));
      return {
        success: !0,
        message: i.length > 0 ? `共 ${i.length} 条` : "暂无记录",
        dbPath: n,
        rows: i
      };
    } catch (o) {
      return {
        success: !1,
        message: o instanceof Error ? o.message : String(o),
        dbPath: n,
        rows: []
      };
    }
  }
);
S.handle(
  "assembly-refresh-records:export-excel",
  async (t, e) => {
    let n = D(String((e == null ? void 0 : e.excelPath) ?? "").trim());
    if (!n)
      return { success: !1, message: "excelPath 不能为空" };
    n.toLowerCase().endsWith(".xlsx") || (n = `${n}.xlsx`);
    const r = D(
      String((e == null ? void 0 : e.dbPath) ?? zs)
    ), s = String((e == null ? void 0 : e.search) ?? "").trim(), o = Math.min(Math.max(Number((e == null ? void 0 : e.limit) ?? 5e3) || 5e3, 1), 5e3);
    if (!I(r))
      return { success: !1, message: "尚无装配体刷新记录(请先对装配体执行「刷新模型」)" };
    try {
      const i = await Si(r, s, o);
      if (i.length === 0)
        return { success: !1, message: "没有可导出的装配体刷新记录" };
      await H(n);
      const a = new Ot(), c = a.addWorksheet("装配体刷新记录");
      c.columns = [
        { header: "缩略图", key: "thumb", width: 14 },
        { header: "装配体名称", key: "assemblyName", width: 28 },
        { header: "装配体路径", key: "assemblyPath", width: 56 },
        { header: "最近更新时间", key: "lastRefreshedAt", width: 20 },
        { header: "首次刷新时间", key: "firstRefreshedAt", width: 20 }
      ];
      const l = c.getRow(1);
      l.alignment = { vertical: "middle", horizontal: "center" }, l.font = { bold: !0 };
      let h = 0;
      for (let w = 0; w < i.length; w++) {
        const d = i[w], m = w + 2;
        c.addRow({
          thumb: "",
          assemblyName: d.assemblyName,
          assemblyPath: d.assemblyPath,
          lastRefreshedAt: d.lastRefreshedAt || d.firstRefreshedAt,
          firstRefreshedAt: d.firstRefreshedAt
        });
        const p = c.getRow(m);
        if (p.height = 56, p.alignment = { vertical: "middle", horizontal: "center" }, d.thumbnail && d.thumbnail.length > 0)
          try {
            const g = a.addImage({
              buffer: d.thumbnail,
              extension: "png"
            });
            c.addImage(g, {
              tl: { col: 0, row: m - 1 },
              br: { col: 1, row: m },
              editAs: "twoCell"
              // 图片随单元格移动且缩放（move and size with cells）
            }), h++;
          } catch {
          }
      }
      return await a.xlsx.writeFile(n), {
        success: !0,
        message: `已导出装配体刷新记录 Excel(${i.length} 行,${h} 张缩略图)`,
        excelPath: n
      };
    } catch (i) {
      return {
        success: !1,
        message: i instanceof Error ? i.message : String(i)
      };
    }
  }
);
function Lr(t) {
  if (t == null)
    return "";
  if (t instanceof Date)
    return t.toLocaleString("zh-CN", { hour12: !1 });
  if (typeof t == "object") {
    const e = t;
    if (Array.isArray(e.richText))
      return e.richText.map((n) => n && typeof n == "object" && "text" in n ? String(n.text ?? "") : "").join("");
    if (typeof e.text == "string")
      return e.text;
    if ("result" in e && e.result != null)
      return Lr(e.result);
    if (typeof e.formula == "string")
      return e.formula;
  }
  return String(t);
}
S.handle(
  "excel:read-preview",
  async (t, e) => {
    const n = D(String((e == null ? void 0 : e.filePath) ?? "").trim());
    if (!n)
      return { success: !1, message: "filePath 不能为空" };
    if (!I(n))
      return { success: !1, message: "Excel 文件不存在" };
    const r = n.toLowerCase();
    if (!r.endsWith(".xlsx") && !r.endsWith(".xlsm"))
      return { success: !1, message: "仅支持 .xlsx / .xlsm 文件" };
    const s = Math.min(Math.max(Number((e == null ? void 0 : e.maxRows) ?? 200) || 200, 1), 2e3);
    try {
      const o = new Ot();
      await o.xlsx.readFile(n);
      const i = o.worksheets[0];
      if (!i)
        return { success: !1, message: "Excel 中没有工作表" };
      const a = [];
      for (i.eachRow({ includeEmpty: !0 }, (g) => {
        const f = [];
        g.eachCell({ includeEmpty: !0 }, (y, E) => {
          for (; f.length < E - 1; )
            f.push("");
          f[E - 1] = Lr(y.value);
        }), a.push(f);
      }); a.length > 0 && a[a.length - 1].every((g) => !g.trim()); )
        a.pop();
      if (a.length === 0)
        return {
          success: !0,
          message: "工作表为空",
          sheetName: i.name,
          headers: [],
          rows: [],
          totalRows: 0,
          truncated: !1
        };
      const c = a.reduce((g, f) => Math.max(g, f.length), 0), l = a.map((g) => {
        const f = [...g];
        for (; f.length < c; )
          f.push("");
        return f;
      }), h = l[0] ?? [], w = l.slice(1), d = w.length, m = d > s, p = m ? w.slice(0, s) : w;
      return {
        success: !0,
        message: m ? `已读取 ${s} / ${d} 行(仅预览前 ${s} 行)` : `已读取 ${d} 行`,
        sheetName: i.name,
        headers: h,
        rows: p,
        totalRows: d,
        truncated: m
      };
    } catch (o) {
      return {
        success: !1,
        message: o instanceof Error ? o.message : String(o)
      };
    }
  }
);
async function Ae(t, e) {
  const n = t.export();
  await ar(e, () => cr(e, Buffer.from(n)));
}
S.handle(
  "part-drawing-dimensions:update-quantity",
  async (t, e) => {
    const n = D(String((e == null ? void 0 : e.dbPath) ?? ut)), r = Math.floor(Number(e == null ? void 0 : e.id) || 0), s = Math.max(1, Math.floor(Number(e == null ? void 0 : e.quantity) || 1));
    if (r <= 0)
      return { success: !1, message: "记录 id 无效" };
    if (!I(n))
      return { success: !1, message: "数据库文件尚不存在" };
    try {
      const o = await ue(), i = await _.readFile(n), a = new o.Database(i);
      try {
        return a.run(
          "UPDATE part_drawing_dimensions SET quantity = ? WHERE id = ?",
          [s, r]
        ), a.getRowsModified() <= 0 ? { success: !1, message: `未找到 id=${r} 的出图尺寸记录` } : (await Ae(a, n), { success: !0, message: `已更新 #${r} 数量为 ${s}` });
      } finally {
        a.close();
      }
    } catch (o) {
      return {
        success: !1,
        message: o instanceof Error ? o.message : String(o)
      };
    }
  }
);
S.handle(
  "part-drawing-dimensions:update-is-cut",
  async (t, e) => {
    const n = D(String((e == null ? void 0 : e.dbPath) ?? ut)), r = Math.floor(Number(e == null ? void 0 : e.id) || 0), s = (e == null ? void 0 : e.isCut) === !0;
    if (r <= 0)
      return { success: !1, message: "记录 id 无效" };
    if (!I(n))
      return { success: !1, message: "数据库文件尚不存在" };
    try {
      const o = await $t(n);
      try {
        return o.run(
          "UPDATE part_drawing_dimensions SET is_cut = ? WHERE id = ?",
          [s ? 1 : 0, r]
        ), o.getRowsModified() <= 0 ? { success: !1, message: `未找到 id=${r} 的出图尺寸记录` } : (await Ae(o, n), { success: !0, message: `已更新 #${r} 是否已切割为 ${s ? "是" : "否"}` });
      } finally {
        o.close();
      }
    } catch (o) {
      return {
        success: !1,
        message: o instanceof Error ? o.message : String(o)
      };
    }
  }
);
S.handle(
  "part-drawing-dimensions:thumbnail",
  async (t, e) => {
    var s, o;
    const n = D(String((e == null ? void 0 : e.dbPath) ?? ut)), r = Math.floor(Number(e == null ? void 0 : e.id) || 0);
    if (r <= 0)
      return { success: !1, message: "记录 id 无效" };
    if (!I(n))
      return { success: !1, message: "数据库文件尚不存在" };
    try {
      const i = await $t(n);
      try {
        const c = (o = (s = i.exec(
          `SELECT thumbnail_png FROM part_drawing_dimensions WHERE id = ${r} AND thumbnail_png IS NOT NULL LIMIT 1`
        )[0]) == null ? void 0 : s.values[0]) == null ? void 0 : o[0];
        if (!c)
          return { success: !1, message: `id=${r} 无缩略图` };
        const l = (c instanceof Uint8Array, Buffer.from(c));
        return l.length === 0 ? { success: !1, message: `id=${r} 无缩略图` } : {
          success: !0,
          message: "ok",
          base64: l.toString("base64")
        };
      } finally {
        i.close();
      }
    } catch (i) {
      return {
        success: !1,
        message: i instanceof Error ? i.message : String(i)
      };
    }
  }
);
function Se(t, e) {
  const n = String(t ?? "").trim();
  return n ? D(n) : e;
}
function me(t, e) {
  return _e(t, "bom_export_items", e);
}
function _e(t, e, n) {
  var i, a;
  const r = e.replace(/'/g, "''"), s = n.replace(/'/g, "''"), o = t.exec(
    `SELECT COUNT(*) FROM pragma_table_info('${r}') WHERE name='${s}'`
  );
  return Number(((a = (i = o[0]) == null ? void 0 : i.values[0]) == null ? void 0 : a[0]) ?? 0) > 0;
}
function hd(t) {
  var e, n, r, s, o, i;
  try {
    const a = t.exec(
      "SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_be_assembly_export_uq' LIMIT 1"
    );
    if (a.length && ((n = (e = a[0]) == null ? void 0 : e.values) != null && n.length))
      return;
    const c = t.exec(
      "SELECT sql FROM sqlite_master WHERE type='table' AND name='bom_exports' LIMIT 1"
    );
    if (String(((o = (s = (r = c[0]) == null ? void 0 : r.values) == null ? void 0 : s[0]) == null ? void 0 : o[0]) ?? "").toUpperCase().includes("UNIQUE(ASSEMBLY_PATH, EXPORT_TYPE)"))
      return;
    const w = (((i = t.exec(`
      SELECT id FROM bom_exports
      WHERE id NOT IN (
        SELECT MAX(id) FROM bom_exports GROUP BY assembly_path, export_type
      )
    `)[0]) == null ? void 0 : i.values) ?? []).map((d) => Number(d[0] ?? 0)).filter((d) => d > 0);
    for (const d of w)
      t.run("DELETE FROM bom_export_item_children WHERE export_id = ?", [d]), t.run("DELETE FROM bom_export_items WHERE export_id = ?", [d]), t.run("DELETE FROM bom_export_item_status_log WHERE export_id = ?", [d]), t.run("DELETE FROM bom_exports WHERE id = ?", [d]);
    t.run(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_be_assembly_export_uq ON bom_exports(assembly_path, export_type)"
    );
  } catch (a) {
    console.warn(
      "[bom_workflow] ensureBomExportsUniqueConstraint failed:",
      a instanceof Error ? a.message : a
    );
  }
}
function pd(t) {
  if (t.run(`
    CREATE TABLE IF NOT EXISTS bom_exports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assembly_path TEXT NOT NULL,
      export_type TEXT NOT NULL,
      excel_path TEXT NOT NULL,
      assembly_display_name TEXT,
      exported_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE(assembly_path, export_type)
    );
  `), t.run("CREATE INDEX IF NOT EXISTS idx_be_excel_path ON bom_exports(excel_path);"), t.run(`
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
  `), t.run("CREATE INDEX IF NOT EXISTS idx_bei_export_id ON bom_export_items(export_id);"), t.run(`
    CREATE TABLE IF NOT EXISTS bom_export_item_status_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      export_id INTEGER NOT NULL,
      part_name TEXT NOT NULL,
      category_group TEXT NOT NULL,
      production_status TEXT NOT NULL,
      changed_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
  `), t.run(
    "CREATE INDEX IF NOT EXISTS idx_beisl_export_part ON bom_export_item_status_log(export_id, part_name, category_group);"
  ), t.run(`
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
  `), t.run(
    "CREATE INDEX IF NOT EXISTS idx_beic_export_parent ON bom_export_item_children(export_id, parent_part_name);"
  ), hd(t), me(t, "production_status") || t.run("ALTER TABLE bom_export_items ADD COLUMN production_status TEXT NOT NULL DEFAULT '未提交'"), me(t, "section_name") || t.run("ALTER TABLE bom_export_items ADD COLUMN section_name TEXT NOT NULL DEFAULT ''"), _e(t, "bom_exports", "workflow_complete") || t.run("ALTER TABLE bom_exports ADD COLUMN workflow_complete INTEGER NOT NULL DEFAULT 0"), me(t, "is_produced")) {
    const e = t.exec(
      "SELECT id, category_group, is_produced, production_status FROM bom_export_items"
    );
    if (e.length && e[0].values.length)
      for (const n of e[0].values) {
        const r = n, s = Number(r[0] ?? 0), o = String(r[1] ?? ""), i = Number(r[2] ?? 0) !== 0, a = String(r[3] ?? "").trim();
        if (!s || a && a !== vt())
          continue;
        const c = Bs(o, i);
        t.run("UPDATE bom_export_items SET production_status = ? WHERE id = ?", [c, s]);
      }
  }
}
async function ge(t) {
  const e = await ue();
  let n;
  if (I(t)) {
    const r = await _.readFile(t);
    n = new e.Database(r);
  } else {
    const r = u.dirname(t);
    await _.mkdir(r, { recursive: !0 }), n = new e.Database();
  }
  return pd(n), n;
}
function _i(t, e) {
  return `${t.trim().toLowerCase()}\0${e.trim().toLowerCase()}`;
}
function Ei(t, e, n, r, s) {
  var h, w, d, m;
  const o = ve(r, s);
  t.run(
    `INSERT INTO bom_export_item_status_log
      (export_id, part_name, category_group, production_status, changed_at)
     VALUES (?, ?, ?, ?, datetime('now','localtime'))`,
    [e, n, r, o]
  );
  const i = t.exec("SELECT last_insert_rowid()"), a = Number(((w = (h = i[0]) == null ? void 0 : h.values[0]) == null ? void 0 : w[0]) ?? 0), c = t.exec(
    `SELECT changed_at FROM bom_export_item_status_log WHERE id = ${Math.floor(a)} LIMIT 1`
  ), l = String(((m = (d = c[0]) == null ? void 0 : d.values[0]) == null ? void 0 : m[0]) ?? "");
  return a > 0 ? { id: a, productionStatus: o, changedAt: l } : null;
}
function gd(t, e) {
  const n = /* @__PURE__ */ new Map(), r = t.exec(
    `SELECT id, part_name, category_group, production_status, changed_at
     FROM bom_export_item_status_log
     WHERE export_id = ${Math.floor(e)}
     ORDER BY id DESC`
  );
  if (!r.length)
    return n;
  for (const s of r[0].values) {
    const o = s, i = String(o[1] ?? ""), a = String(o[2] ?? ""), c = _i(i, a), l = {
      id: Number(o[0] ?? 0),
      productionStatus: String(o[3] ?? ""),
      changedAt: String(o[4] ?? "")
    }, h = n.get(c) ?? [];
    h.push(l), n.set(c, h);
  }
  return n;
}
function wd(t, e) {
  const n = me(t, "is_produced"), r = n ? "export_id, part_name, category_group, production_status, is_produced" : "export_id, part_name, category_group, production_status", s = t.exec(
    `SELECT ${r} FROM bom_export_items WHERE id = ${Math.floor(e)} LIMIT 1`
  );
  if (!s.length || !s[0].values.length)
    return null;
  const o = s[0].values[0], i = String(o[2] ?? ""), a = { production_status: o[3] };
  return n && (a.is_produced = o[4]), {
    exportId: Number(o[0] ?? 0),
    partName: String(o[1] ?? ""),
    categoryGroup: i,
    productionStatus: Rr(a, i)
  };
}
function Rr(t, e) {
  const n = String(t.production_status ?? "").trim();
  return n ? ve(e, n) : "is_produced" in t ? Bs(e, Number(t.is_produced ?? 0) !== 0) : vt();
}
function kt(t, e) {
  var i;
  const n = _e(t, "bom_exports", "workflow_complete"), r = n ? "id, assembly_path, export_type, excel_path, assembly_display_name, exported_at, workflow_complete" : "id, assembly_path, export_type, excel_path, assembly_display_name, exported_at", s = t.exec(
    `SELECT ${r}
     FROM bom_exports
     WHERE lower(excel_path) = lower('${e.replace(/'/g, "''")}')
     LIMIT 1`
  );
  if (!s.length || !((i = s[0]) != null && i.values.length))
    return null;
  const o = s[0].values[0];
  return {
    id: Number(o[0] ?? 0),
    assemblyPath: String(o[1] ?? ""),
    exportType: String(o[2] ?? ""),
    excelPath: String(o[3] ?? ""),
    assemblyDisplayName: String(o[4] ?? ""),
    exportedAt: String(o[5] ?? ""),
    workflowComplete: n ? Number(o[6] ?? 0) !== 0 : !1
  };
}
function Pi(t, e, n) {
  var l;
  const r = e.replace(/'/g, "''"), s = n.replace(/'/g, "''"), o = _e(t, "bom_exports", "workflow_complete"), i = o ? "id, assembly_path, export_type, excel_path, assembly_display_name, exported_at, workflow_complete" : "id, assembly_path, export_type, excel_path, assembly_display_name, exported_at", a = t.exec(
    `SELECT ${i}
     FROM bom_exports
     WHERE lower(assembly_path) = lower('${r}')
       AND export_type = '${s}'
     LIMIT 1`
  );
  if (!a.length || !((l = a[0]) != null && l.values.length))
    return null;
  const c = a[0].values[0];
  return {
    id: Number(c[0] ?? 0),
    assemblyPath: String(c[1] ?? ""),
    exportType: String(c[2] ?? ""),
    excelPath: String(c[3] ?? ""),
    assemblyDisplayName: String(c[4] ?? ""),
    exportedAt: String(c[5] ?? ""),
    workflowComplete: o ? Number(c[6] ?? 0) !== 0 : !1
  };
}
function yd(t, e) {
  const n = /* @__PURE__ */ new Map(), r = t.exec(
    `SELECT parent_part_name, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color
     FROM bom_export_item_children
     WHERE export_id = ${Math.floor(e)}
     ORDER BY parent_part_name, row_index`
  );
  if (!r.length)
    return n;
  const s = r[0].columns;
  for (const o of r[0].values) {
    const i = o, a = (w) => {
      const d = s.indexOf(w);
      return d >= 0 ? i[d] : "";
    }, c = String(a("parent_part_name") ?? ""), l = {
      partName: String(a("part_name") ?? ""),
      quantity: Number(a("quantity") ?? 1) || 1,
      dimension: String(a("dimension") ?? ""),
      categoryGroup: String(a("category_group") ?? ""),
      paintStatus: String(a("paint_status") ?? ""),
      paintColor: String(a("paint_color") ?? "")
    }, h = n.get(c) ?? [];
    h.push(l), n.set(c, h);
  }
  return n;
}
function qe(t, e) {
  const n = me(t, "is_produced"), r = me(t, "section_name"), s = [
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
    ...n ? ["is_produced"] : [],
    ...r ? ["section_name"] : []
  ].join(", "), o = t.exec(
    `SELECT ${s}
     FROM bom_export_items
     WHERE export_id = ${Math.floor(e)}`
  );
  if (!o.length)
    return [];
  const i = o[0].columns, a = gd(t, e), c = yd(t, e), l = o[0].values.map((h) => {
    const w = h, d = (E) => {
      const C = i.indexOf(E);
      return C >= 0 ? w[C] : "";
    }, m = String(d("category_group") ?? ""), p = String(d("part_name") ?? ""), g = {
      production_status: d("production_status")
    };
    n && (g.is_produced = d("is_produced"));
    const f = c.get(p) ?? [], y = r ? String(d("section_name") ?? "").trim() : "";
    return {
      id: Number(d("id") ?? 0),
      exportId: Number(d("export_id") ?? 0),
      rowIndex: Number(d("row_index") ?? 0),
      partName: p,
      quantity: Number(d("quantity") ?? 1) || 1,
      dimension: String(d("dimension") ?? ""),
      categoryGroup: m,
      paintStatus: String(d("paint_status") ?? ""),
      paintColor: String(d("paint_color") ?? ""),
      productionStatus: Rr(g, m),
      sectionName: y || void 0,
      statusHistory: a.get(_i(p, m)) ?? [],
      children: f.length > 0 ? f : void 0,
      childCount: f.length > 0 ? f.length : void 0
    };
  });
  return Us(l);
}
function bd(t, e) {
  const n = /* @__PURE__ */ new Map(), r = me(t, "is_produced"), s = me(t, "section_name"), o = [
    "part_name",
    "category_group",
    "production_status",
    ...r ? ["is_produced"] : [],
    ...s ? ["section_name"] : []
  ].join(", "), i = t.exec(
    `SELECT ${o} FROM bom_export_items WHERE export_id = ${Math.floor(e)}`
  );
  if (!i.length)
    return n;
  const a = i[0].columns;
  for (const c of i[0].values) {
    const l = c, h = (f) => {
      const y = a.indexOf(f);
      return y >= 0 ? l[y] : "";
    }, w = String(h("part_name") ?? ""), d = String(h("category_group") ?? ""), m = s ? String(h("section_name") ?? "").trim() : "", p = {
      production_status: h("production_status")
    };
    r && (p.is_produced = h("is_produced"));
    const g = Rr(p, d);
    n.set(`${m}\0${w.trim().toLowerCase()}\0${d.trim().toLowerCase()}`, g), n.set(`${w.trim().toLowerCase()}\0${d.trim().toLowerCase()}`, g);
  }
  return n;
}
async function Sd(t) {
  const e = new Ot();
  await e.xlsx.readFile(t);
  const n = [];
  for (const r of e.worksheets) {
    const s = [];
    for (r.eachRow({ includeEmpty: !0 }, (o) => {
      const i = [];
      o.eachCell({ includeEmpty: !0 }, (a, c) => {
        for (; i.length < c - 1; )
          i.push("");
        i[c - 1] = Lr(a.value);
      }), s.push(i);
    }); s.length > 0 && s[s.length - 1].every((o) => !o.trim()); )
      s.pop();
    s.length && n.push({ sheetName: String(r.name ?? "").trim(), matrix: s });
  }
  return n;
}
function Bt(t) {
  const n = String(t ?? "").replace(/[\\/]+$/, "").split(/[/\\]/);
  return n[n.length - 1] ?? "";
}
function $e(t, e) {
  const n = At(e) ?? At(t);
  return {
    orderFolder: n,
    orderFolderName: n ? Bt(n) : null
  };
}
function Ti(t, e, n, r, s) {
  var c, l;
  _e(t, "bom_exports", "workflow_complete") ? t.run(
    `INSERT INTO bom_exports (assembly_path, export_type, excel_path, assembly_display_name, exported_at, workflow_complete)
       VALUES (?, ?, ?, ?, datetime('now','localtime'), 0)
       ON CONFLICT(assembly_path, export_type) DO UPDATE SET
         excel_path = excluded.excel_path,
         assembly_display_name = excluded.assembly_display_name,
         exported_at = excluded.exported_at`,
    [e, n, r, s]
  ) : t.run(
    `INSERT INTO bom_exports (assembly_path, export_type, excel_path, assembly_display_name, exported_at)
       VALUES (?, ?, ?, ?, datetime('now','localtime'))
       ON CONFLICT(assembly_path, export_type) DO UPDATE SET
         excel_path = excluded.excel_path,
         assembly_display_name = excluded.assembly_display_name,
         exported_at = excluded.exported_at`,
    [e, n, r, s]
  );
  const a = (l = (c = t.exec(
    `SELECT id FROM bom_exports
     WHERE lower(assembly_path) = lower('${e.replace(/'/g, "''")}')
       AND lower(export_type) = lower('${n.replace(/'/g, "''")}')
     LIMIT 1`
  )[0]) == null ? void 0 : c.values[0]) == null ? void 0 : l[0];
  return Number(a ?? 0);
}
S.handle(
  "bom-workflow:query-by-excel",
  async (t, e) => {
    const n = D(String((e == null ? void 0 : e.excelPath) ?? "").trim()), r = Se(e == null ? void 0 : e.dbPath, pe);
    if (!n)
      return { success: !1, message: "excelPath 不能为空" };
    if (!I(r))
      return {
        success: !0,
        message: "数据库尚不存在,预览时将尝试从 Excel 导入",
        dbPath: r,
        export: null,
        items: []
      };
    try {
      const s = await ge(r);
      try {
        const o = kt(s, n);
        if (!o)
          return {
            success: !0,
            message: "数据库中尚无该 Excel 对应记录",
            dbPath: r,
            export: null,
            items: []
          };
        const i = qe(s, o.id);
        return {
          success: !0,
          message: i.length > 0 ? `共 ${i.length} 条零件` : "尚无零件明细",
          dbPath: r,
          export: o,
          items: i
        };
      } finally {
        s.close();
      }
    } catch (s) {
      return {
        success: !1,
        message: s instanceof Error ? s.message : String(s),
        dbPath: r,
        export: null,
        items: []
      };
    }
  }
);
S.handle(
  "bom-workflow:query-by-assembly",
  async (t, e) => {
    const n = D(String((e == null ? void 0 : e.assemblyPath) ?? "").trim()), r = String((e == null ? void 0 : e.exportType) ?? "喷漆").trim() || "喷漆", s = Se(e == null ? void 0 : e.dbPath, pe);
    if (!n)
      return { success: !1, message: "assemblyPath 不能为空" };
    if (!I(s))
      return {
        success: !0,
        message: "数据库尚不存在",
        dbPath: s,
        export: null,
        items: []
      };
    try {
      const o = await ge(s);
      try {
        const i = Pi(o, n, r);
        if (!i)
          return {
            success: !0,
            message: "数据库中尚无该装配体的喷漆 BOM 记录",
            dbPath: s,
            export: null,
            items: []
          };
        const a = qe(o, i.id);
        return {
          success: !0,
          message: a.length > 0 ? `共 ${a.length} 条零件` : "尚无零件明细",
          dbPath: s,
          export: i,
          items: a
        };
      } finally {
        o.close();
      }
    } catch (o) {
      return {
        success: !1,
        message: o instanceof Error ? o.message : String(o),
        dbPath: s,
        export: null,
        items: []
      };
    }
  }
);
const _d = ["喷漆单位零件BOM", "喷漆", "装配体层级表"];
function Ed(t, e, n, r) {
  var o;
  if (e.trim() && r.length > 0) {
    const i = e.replace(/'/g, "''"), a = r.map((l) => `'${String(l ?? "").trim().replace(/'/g, "''").toLowerCase()}'`).filter((l) => l !== "''").join(", "), c = r.map((l, h) => `WHEN lower(export_type) = '${String(l ?? "").trim().replace(/'/g, "''").toLowerCase()}' THEN ${h}`).join(" ");
    if (a) {
      const l = t.exec(
        `SELECT id, assembly_path, export_type, excel_path, assembly_display_name, exported_at
         FROM bom_exports
         WHERE lower(assembly_path) = lower('${i}')
           AND lower(export_type) IN (${a})
         ORDER BY CASE ${c} ELSE 99 END, exported_at DESC, id DESC
         LIMIT 1`
      );
      if (l.length && ((o = l[0]) != null && o.values.length)) {
        const h = l[0].values[0], w = {
          id: Number(h[0] ?? 0),
          assemblyPath: String(h[1] ?? ""),
          exportType: String(h[2] ?? ""),
          excelPath: String(h[3] ?? ""),
          assemblyDisplayName: String(h[4] ?? ""),
          exportedAt: String(h[5] ?? "")
        }, d = qe(t, w.id);
        if (d.length > 0)
          return { export: w, items: d };
      }
    }
  }
  const s = /* @__PURE__ */ new Set();
  for (const i of n) {
    const a = i.trim().toLowerCase();
    if (!a || s.has(a))
      continue;
    s.add(a);
    const c = kt(t, i);
    if (!c)
      continue;
    const l = qe(t, c.id);
    if (l.length > 0)
      return { export: c, items: l };
  }
  return null;
}
S.handle(
  "bom-workflow:query-detail",
  async (t, e) => {
    const n = D(String((e == null ? void 0 : e.assemblyPath) ?? "").trim()), r = Se(e == null ? void 0 : e.dbPath, pe), s = (Array.isArray(e == null ? void 0 : e.excelPaths) ? e.excelPaths : []).map((i) => D(String(i ?? "").trim())).filter(Boolean), o = (Array.isArray(e == null ? void 0 : e.exportTypes) && e.exportTypes.length > 0 ? e.exportTypes : [..._d]).map((i) => String(i ?? "").trim()).filter(Boolean);
    if (!n && s.length === 0)
      return { success: !1, message: "assemblyPath 或 excelPaths 不能为空" };
    if (!I(r))
      return {
        success: !0,
        message: "数据库尚不存在",
        dbPath: r,
        export: null,
        items: []
      };
    try {
      const i = await ge(r);
      try {
        const a = Ed(i, n, s, o);
        return a ? {
          success: !0,
          message: `共 ${a.items.length} 条 BOM 明细`,
          dbPath: r,
          export: a.export,
          items: a.items
        } : {
          success: !0,
          message: "数据库中尚无该装配体的 BOM 明细",
          dbPath: r,
          export: null,
          items: []
        };
      } finally {
        i.close();
      }
    } catch (i) {
      return {
        success: !1,
        message: i instanceof Error ? i.message : String(i),
        dbPath: r,
        export: null,
        items: []
      };
    }
  }
);
S.handle(
  "bom-workflow:sync-from-excel",
  async (t, e) => {
    const n = D(String((e == null ? void 0 : e.excelPath) ?? "").trim()), r = D(String((e == null ? void 0 : e.assemblyPath) ?? "").trim()), s = String((e == null ? void 0 : e.exportType) ?? "").trim(), o = Se(e == null ? void 0 : e.dbPath, pe);
    if (!n || !I(n))
      return { success: !1, message: "Excel 文件不存在" };
    if (!r || !s)
      return { success: !1, message: "assemblyPath 与 exportType 不能为空" };
    try {
      const i = await Sd(n), a = [];
      let c = "", l = 0;
      for (const m of i) {
        const p = Wa(m.matrix, s);
        if (!p.rows.length) continue;
        !c && p.assemblyDisplayName && (c = p.assemblyDisplayName);
        const g = p.kind === "目录" ? "目录" : String(m.sheetName ?? "").trim() || String(p.assemblyDisplayName ?? "").replace(/\s+\d+套$/, "").trim() || `页${l + 1}`;
        l += 1;
        for (const f of p.rows)
          a.push({ ...f, sectionName: g });
      }
      if (a.length === 0)
        return { success: !1, message: "未能从 Excel 解析出 BOM 零件行" };
      const h = /* @__PURE__ */ new Map();
      for (const m of a) {
        const p = String(m.sectionName ?? "").trim() || "全部";
        if (p === "目录") {
          h.set(`目录\0${m.partName}\0${h.size}`, { ...m, sectionName: p });
          continue;
        }
        const g = `${p}\0${String(m.partName ?? "").trim().toLowerCase()}\0${String(m.categoryGroup ?? "").trim().toLowerCase()}`, f = h.get(g);
        f ? f.quantity = (Number(f.quantity) || 0) + (Number(m.quantity) || 0) : h.set(g, { ...m, sectionName: p });
      }
      const w = [...h.values()], d = await ge(o);
      try {
        const m = kt(d, n), p = m ? bd(d, m.id) : /* @__PURE__ */ new Map(), g = Ti(
          d,
          r,
          s,
          n,
          String((e == null ? void 0 : e.assemblyDisplayName) ?? c ?? "").trim()
        );
        s.trim() === Ie && Ci(d, { keepExportId: g }), d.run("DELETE FROM bom_export_items WHERE export_id = ?", [g]);
        const f = Us(
          Fa(g, w, p)
        ), y = me(d, "section_name");
        for (let x = 0; x < f.length; x++) {
          const b = f[x];
          y ? d.run(
            `INSERT INTO bom_export_items
                (export_id, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color, production_status, section_name)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              g,
              x,
              b.partName,
              b.quantity,
              b.dimension,
              b.categoryGroup,
              b.paintStatus,
              b.paintColor,
              ve(b.categoryGroup, b.productionStatus),
              String(b.sectionName ?? "").trim()
            ]
          ) : d.run(
            `INSERT INTO bom_export_items
                (export_id, row_index, part_name, quantity, dimension, category_group, paint_status, paint_color, production_status)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              g,
              x,
              b.partName,
              b.quantity,
              b.dimension,
              b.categoryGroup,
              b.paintStatus,
              b.paintColor,
              ve(b.categoryGroup, b.productionStatus)
            ]
          );
        }
        await Ae(d, o);
        const E = kt(d, n), C = qe(d, g);
        return {
          success: !0,
          message: `已从 Excel 导入 ${C.length} 条零件`,
          dbPath: o,
          export: E,
          items: C
        };
      } finally {
        d.close();
      }
    } catch (i) {
      return {
        success: !1,
        message: i instanceof Error ? i.message : String(i)
      };
    }
  }
);
S.handle(
  "bom-workflow:update-production-status",
  async (t, e) => {
    const n = Math.floor(Number(e == null ? void 0 : e.itemId) || 0), r = String((e == null ? void 0 : e.categoryGroup) ?? "").trim(), s = ve(
      r,
      String((e == null ? void 0 : e.productionStatus) ?? "")
    ), o = Se(e == null ? void 0 : e.dbPath, pe);
    if (n <= 0)
      return { success: !1, message: "itemId 无效" };
    if (!I(o))
      return { success: !1, message: "数据库文件尚不存在" };
    try {
      const i = await ge(o);
      try {
        const a = wd(i, n);
        if (!a)
          return { success: !1, message: `未找到 id=${n} 的零件记录` };
        if (a.productionStatus === s)
          return {
            success: !0,
            message: `生产状态已是「${s}」`,
            logEntry: null
          };
        i.run("UPDATE bom_export_items SET production_status = ? WHERE id = ?", [
          s,
          n
        ]);
        let c = null;
        return Ws(a.productionStatus, s) && (c = Ei(
          i,
          a.exportId,
          a.partName,
          a.categoryGroup,
          s
        )), await Ae(i, o), {
          success: !0,
          message: `生产状态已更新为「${s}」`,
          changed: 1,
          logEntry: c
        };
      } finally {
        i.close();
      }
    } catch (i) {
      return {
        success: !1,
        message: i instanceof Error ? i.message : String(i)
      };
    }
  }
);
S.handle(
  "bom-workflow:mark-category-status",
  async (t, e) => {
    const n = Math.floor(Number(e == null ? void 0 : e.exportId) || 0), r = String((e == null ? void 0 : e.categoryGroup) ?? "").trim(), s = ve(
      r,
      String((e == null ? void 0 : e.productionStatus) ?? er(r))
    ), o = Se(e == null ? void 0 : e.dbPath, pe);
    if (n <= 0)
      return { success: !1, message: "exportId 无效" };
    if (!r)
      return { success: !1, message: "categoryGroup 不能为空" };
    if (!I(o))
      return { success: !1, message: "数据库文件尚不存在" };
    try {
      const i = await ge(o);
      try {
        const a = qe(i, n).filter(
          (l) => l.categoryGroup === r
        );
        i.run(
          "UPDATE bom_export_items SET production_status = ? WHERE export_id = ? AND category_group = ?",
          [s, n, r]
        );
        let c = 0;
        for (const l of a)
          l.productionStatus !== s && (Ws(l.productionStatus, s) && Ei(
            i,
            n,
            l.partName,
            l.categoryGroup,
            s
          ), c++);
        return await Ae(i, o), {
          success: !0,
          message: `已将 ${c} 条「${r}」更新为「${s}」`,
          changed: c
        };
      } finally {
        i.close();
      }
    } catch (i) {
      return {
        success: !1,
        message: i instanceof Error ? i.message : String(i)
      };
    }
  }
);
const Ie = "喷漆单位零件BOM";
function Pd(t, e) {
  const n = Math.floor(Number(e) || 0);
  if (!(n <= 0)) {
    try {
      t.run("DELETE FROM bom_export_item_status_log WHERE export_id = ?", [n]);
    } catch {
    }
    t.run("DELETE FROM bom_export_item_children WHERE export_id = ?", [n]), t.run("DELETE FROM bom_export_items WHERE export_id = ?", [n]), t.run("DELETE FROM bom_exports WHERE id = ?", [n]);
  }
}
function Ci(t, e) {
  const n = Math.floor(Number(e == null ? void 0 : e.keepExportId) || 0), r = Ie.replace(/'/g, "''"), s = _e(t, "bom_exports", "workflow_complete"), o = s ? "id, assembly_path, excel_path, exported_at, COALESCE(workflow_complete, 0)" : "id, assembly_path, excel_path, exported_at", i = t.exec(
    `SELECT ${o}
     FROM bom_exports
     WHERE lower(export_type) = lower('${r}')
     ORDER BY exported_at DESC, id DESC`
  );
  if (!i.length) return 0;
  const a = /* @__PURE__ */ new Map(), c = /* @__PURE__ */ new Map(), l = [];
  for (const h of i[0].values) {
    const w = Number(h[0] ?? 0), d = String(h[1] ?? ""), m = String(h[2] ?? ""), p = s ? Number(h[4] ?? 0) !== 0 : !1, g = $e(d, m);
    if (!g.orderFolder) continue;
    const f = g.orderFolder.trim().replace(/[/\\]+$/, "").toLowerCase();
    if (p && c.set(f, !0), n > 0 && w === n) {
      const y = a.get(f);
      y && y !== w && l.push(y), a.set(f, w);
      continue;
    }
    a.has(f) ? a.get(f) !== w && l.push(w) : a.set(f, w);
  }
  if (s)
    for (const [h, w] of a)
      c.get(h) && t.run("UPDATE bom_exports SET workflow_complete = 1 WHERE id = ?", [w]);
  for (const h of l)
    Pd(t, h);
  return l.length;
}
function Td(t, e) {
  const n = e.trim().replace(/[/\\]+$/, "").toLowerCase();
  if (!n) return [];
  const r = Ie.replace(/'/g, "''"), s = t.exec(
    `SELECT id, assembly_path, excel_path
     FROM bom_exports
     WHERE lower(export_type) = lower('${r}')`
  );
  if (!s.length) return [];
  const o = [];
  for (const i of s[0].values) {
    const a = Number(i[0] ?? 0), c = $e(String(i[1] ?? ""), String(i[2] ?? ""));
    c.orderFolder && c.orderFolder.trim().replace(/[/\\]+$/, "").toLowerCase() === n && a > 0 && o.push(a);
  }
  return o;
}
function Cd(t) {
  return t.sort((e, n) => {
    const r = !!e.workflowComplete, s = !!n.workflowComplete;
    return r !== s ? r ? 1 : -1 : String(n.exportedAt).localeCompare(String(e.exportedAt));
  }), t;
}
function Id(t, e) {
  const n = qe(t, e).filter((s) => String(s.sectionName ?? "").trim() !== "目录"), r = n.filter(
    (s) => $a(s.categoryGroup, s.productionStatus)
  ).length;
  return { itemCount: n.length, completedItemCount: r };
}
S.handle(
  "bom-workflow:list-part-bom-exports",
  async (t, e) => {
    const n = Se(e == null ? void 0 : e.dbPath, pe), r = (e == null ? void 0 : e.includeCompleted) !== !1;
    if (!I(n))
      return {
        success: !0,
        message: "数据库尚不存在",
        dbPath: n,
        rows: []
      };
    try {
      const s = await ge(n);
      try {
        Ci(s) > 0 && await Ae(s, n);
        const i = _e(s, "bom_exports", "workflow_complete"), a = i ? "id, assembly_path, export_type, excel_path, assembly_display_name, exported_at, workflow_complete" : "id, assembly_path, export_type, excel_path, assembly_display_name, exported_at", c = s.exec(
          `SELECT ${a}
           FROM bom_exports
           WHERE lower(export_type) = lower('${Ie.replace(/'/g, "''")}')
           ORDER BY exported_at DESC, id DESC`
        ), l = [], h = /* @__PURE__ */ new Set();
        if (c.length)
          for (const w of c[0].values) {
            const d = w, m = Number(d[0] ?? 0), p = String(d[1] ?? ""), g = String(d[3] ?? ""), f = i ? Number(d[6] ?? 0) !== 0 : !1;
            if (!r && f) continue;
            const y = Id(s, m), E = $e(p, g);
            if (!E.orderFolder) continue;
            const C = E.orderFolder.trim().replace(/[/\\]+$/, "").toLowerCase();
            h.has(C) || (h.add(C), l.push({
              exportId: m,
              assemblyPath: p,
              assemblyDisplayName: String(d[4] ?? "") || Bt(p),
              excelPath: g,
              exportType: String(d[2] ?? ""),
              exportedAt: String(d[5] ?? ""),
              workflowComplete: f,
              itemCount: y.itemCount,
              completedItemCount: y.completedItemCount,
              orderFolder: E.orderFolder,
              orderFolderName: E.orderFolderName
            }));
          }
        return Cd(l), {
          success: !0,
          message: l.length > 0 ? `共 ${l.length} 张有订单/项目的零件 BOM` : "尚无落在订单/散件/打包机下的零件 BOM",
          dbPath: n,
          rows: l
        };
      } finally {
        s.close();
      }
    } catch (s) {
      return {
        success: !1,
        message: s instanceof Error ? s.message : String(s),
        dbPath: n,
        rows: []
      };
    }
  }
);
S.handle(
  "bom-workflow:set-export-workflow-complete",
  async (t, e) => {
    var w, d, m, p, g, f, y, E, C, x;
    const n = Math.floor(Number(e == null ? void 0 : e.exportId) || 0), r = String((e == null ? void 0 : e.excelPath) ?? "").trim(), s = String((e == null ? void 0 : e.assemblyPath) ?? "").trim(), o = r ? D(r) : "", i = s ? D(s) : "", a = String((e == null ? void 0 : e.exportType) ?? "").trim() || Ie, c = String((e == null ? void 0 : e.assemblyDisplayName) ?? "").trim() || (i ? Bt(i).replace(/\.sldasm$/i, "") : ""), l = !!(e != null && e.workflowComplete), h = Se(e == null ? void 0 : e.dbPath, pe);
    if (n <= 0 && !o && !i)
      return { success: !1, message: "exportId / excelPath / assemblyPath 不能为空" };
    try {
      const b = await ge(h);
      try {
        _e(b, "bom_exports", "workflow_complete") || b.run(
          "ALTER TABLE bom_exports ADD COLUMN workflow_complete INTEGER NOT NULL DEFAULT 0"
        );
        let T = n;
        if (T > 0 && ((d = (w = b.exec(`SELECT id FROM bom_exports WHERE id = ${T} LIMIT 1`)[0]) == null ? void 0 : w.values) != null && d.length || (T = 0)), T <= 0 && o && (T = ((m = kt(b, o)) == null ? void 0 : m.id) ?? 0), T <= 0 && i && (T = ((p = Pi(b, i, a)) == null ? void 0 : p.id) ?? 0), T <= 0 && i && o && (T = Ti(
          b,
          i,
          a,
          o,
          c
        )), T <= 0)
          return {
            success: !1,
            message: "未找到对应的零件 BOM 导出记录（Excel 可能已移动或删除，且缺少装配体路径）"
          };
        b.run("UPDATE bom_exports SET workflow_complete = ? WHERE id = ?", [
          l ? 1 : 0,
          T
        ]);
        const A = b.exec(
          `SELECT assembly_path, excel_path FROM bom_exports WHERE id = ${T} LIMIT 1`
        ), v = String(((y = (f = (g = A[0]) == null ? void 0 : g.values) == null ? void 0 : f[0]) == null ? void 0 : y[0]) ?? i), O = String(((x = (C = (E = A[0]) == null ? void 0 : E.values) == null ? void 0 : C[0]) == null ? void 0 : x[1]) ?? o), R = $e(v, O);
        let G = 1;
        if (R.orderFolder)
          for (const U of Td(b, R.orderFolder))
            U !== T && (b.run("UPDATE bom_exports SET workflow_complete = ? WHERE id = ?", [
              l ? 1 : 0,
              U
            ]), G += 1);
        return await Ae(b, h), {
          success: !0,
          message: l ? G > 1 ? `已勾选为完成（同订单共 ${G} 张）` : "已勾选为完成" : G > 1 ? `已取消完成（同订单共 ${G} 张）` : "已取消完成",
          changed: G,
          exportId: T,
          workflowComplete: l
        };
      } finally {
        b.close();
      }
    } catch (b) {
      return {
        success: !1,
        message: b instanceof Error ? b.message : String(b)
      };
    }
  }
);
S.handle(
  "bom-workflow:aggregate-incomplete-parts",
  async (t, e) => {
    const n = Se(e == null ? void 0 : e.dbPath, pe), r = String((e == null ? void 0 : e.partNameKeyword) ?? "").trim().toLowerCase();
    if (!I(n))
      return {
        success: !0,
        message: "数据库尚不存在",
        dbPath: n,
        incompleteExportCount: 0,
        rows: []
      };
    try {
      const s = await ge(n);
      try {
        const o = _e(s, "bom_exports", "workflow_complete"), i = me(s, "section_name"), a = o ? "AND COALESCE(e.workflow_complete, 0) = 0" : "", c = i ? "COALESCE(NULLIF(TRIM(i.section_name), ''), '全部')" : "'全部'", l = i ? "AND TRIM(COALESCE(i.section_name, '')) != '目录'" : "", h = s.exec(
          `SELECT e.id, e.assembly_path, e.assembly_display_name, e.excel_path,
                  i.part_name, i.category_group, i.quantity, ${c} AS section_name,
                  COALESCE(TRIM(i.dimension), '') AS dimension
           FROM bom_export_items i
           INNER JOIN bom_exports e ON e.id = i.export_id
           WHERE lower(e.export_type) = lower('${Ie.replace(/'/g, "''")}')
             ${a}
             ${l}
           ORDER BY i.part_name COLLATE NOCASE, e.id, section_name`
        ), w = /* @__PURE__ */ new Map();
        if (h.length)
          for (const g of h[0].values) {
            const f = g, y = Number(f[0] ?? 0), E = String(f[1] ?? ""), C = String(f[2] ?? "").trim() || Bt(E), x = String(f[3] ?? ""), b = String(f[4] ?? "").trim(), T = String(f[5] ?? "").trim(), A = Number(f[6] ?? 0) || 0, v = String(f[7] ?? "").trim() || "全部", O = String(f[8] ?? "").trim();
            if (!b || A <= 0 || r && !b.toLowerCase().includes(r)) continue;
            const R = $e(E, x);
            if (!R.orderFolder) continue;
            const G = `${b.toLowerCase()}\0${T.toLowerCase()}`;
            let U = w.get(G);
            U || (U = {
              partName: b,
              categoryGroup: T,
              totalQuantity: 0,
              dimension: "",
              _dims: /* @__PURE__ */ new Set(),
              sources: []
            }, w.set(G, U)), U.totalQuantity += A, O && U._dims.add(O);
            const Y = {
              exportId: y,
              assemblyPath: E,
              assemblyDisplayName: C,
              excelPath: x,
              sectionName: v,
              quantity: A,
              orderFolder: R.orderFolder,
              orderFolderName: R.orderFolderName
            }, Me = U.sources.find(
              (De) => De.exportId === y && De.sectionName.toLowerCase() === v.toLowerCase()
            );
            Me ? Me.quantity += A : U.sources.push(Y);
          }
        const d = [...w.values()].map((g) => ({
          partName: g.partName,
          categoryGroup: g.categoryGroup,
          totalQuantity: g.totalQuantity,
          dimension: [...g._dims].sort(Kr).join(" / "),
          sources: g.sources.sort(
            (f, y) => f.assemblyDisplayName.localeCompare(y.assemblyDisplayName, "zh-CN") || f.sectionName.localeCompare(y.sectionName, "zh-CN")
          )
        }));
        d.sort(
          (g, f) => zt(g.categoryGroup) - zt(f.categoryGroup) || Kr(g.dimension, f.dimension) || g.partName.localeCompare(f.partName, "zh-CN")
        );
        const m = s.exec(
          `SELECT e.id, e.assembly_path, e.excel_path FROM bom_exports e
           WHERE lower(e.export_type) = lower('${Ie.replace(/'/g, "''")}')
           ${a}`
        );
        let p = 0;
        if (m.length)
          for (const g of m[0].values)
            $e(String(g[1] ?? ""), String(g[2] ?? "")).orderFolder && (p += 1);
        return {
          success: !0,
          message: d.length > 0 ? `未完成订单表 ${p} 张，汇总 ${d.length} 种零件` : p > 0 ? "未完成订单表中尚无零件明细" : "没有未完成且带订单/项目的零件 BOM 表",
          dbPath: n,
          incompleteExportCount: p,
          rows: d
        };
      } finally {
        s.close();
      }
    } catch (s) {
      return {
        success: !1,
        message: s instanceof Error ? s.message : String(s),
        dbPath: n,
        incompleteExportCount: 0,
        rows: []
      };
    }
  }
);
S.handle(
  "bom-workflow:aggregate-incomplete-machines",
  async (t, e) => {
    const n = Se(e == null ? void 0 : e.dbPath, pe), r = String((e == null ? void 0 : e.machineNameKeyword) ?? "").trim().toLowerCase();
    if (!I(n))
      return {
        success: !0,
        message: "数据库尚不存在",
        dbPath: n,
        incompleteExportCount: 0,
        rows: []
      };
    try {
      const s = await ge(n);
      try {
        const o = _e(s, "bom_exports", "workflow_complete");
        if (!me(s, "section_name"))
          return {
            success: !0,
            message: "数据库尚无目录分页字段，请先从 Excel 刷新零件 BOM",
            dbPath: n,
            incompleteExportCount: 0,
            rows: []
          };
        const a = o ? "AND COALESCE(e.workflow_complete, 0) = 0" : "", l = [s.exec(
          `SELECT e.id, e.assembly_path, e.assembly_display_name, e.excel_path,
                  i.part_name, i.category_group, i.quantity,
                  COALESCE(TRIM(i.dimension), '') AS dimension,
                  COALESCE(TRIM(i.paint_status), '') AS paint_status,
                  COALESCE(TRIM(i.paint_color), '') AS paint_color
           FROM bom_export_items i
           INNER JOIN bom_exports e ON e.id = i.export_id
           WHERE lower(e.export_type) = lower('${Ie.replace(/'/g, "''")}')
             ${a}
             AND TRIM(COALESCE(i.section_name, '')) = '目录'
           ORDER BY i.part_name COLLATE NOCASE, e.id`
        )].filter(
          (p) => p.length && p[0].values.length
        ), h = /* @__PURE__ */ new Map();
        for (const p of l)
          for (const g of p[0].values) {
            const f = g, y = Number(f[0] ?? 0), E = String(f[1] ?? ""), C = String(f[2] ?? "").trim() || Bt(E), x = String(f[3] ?? ""), b = String(f[4] ?? "").trim(), T = String(f[5] ?? "").trim() || "目录", A = Number(f[6] ?? 0) || 0, v = String(f[7] ?? "").trim(), O = String(f[8] ?? "").trim(), R = String(f[9] ?? "").trim();
            if (!b || A <= 0 || r && !b.toLowerCase().includes(r)) continue;
            const G = $e(E, x);
            if (!G.orderFolder) continue;
            const U = b.toLowerCase();
            let Y = h.get(U);
            Y || (Y = {
              machineName: b,
              categoryGroup: T,
              totalQuantity: 0,
              dimension: "",
              paintStatus: "",
              paintColor: "",
              _dims: /* @__PURE__ */ new Set(),
              _paints: /* @__PURE__ */ new Set(),
              _colors: /* @__PURE__ */ new Set(),
              sources: []
            }, h.set(U, Y)), Y.totalQuantity += A, v && Y._dims.add(v), O && Y._paints.add(O), R && Y._colors.add(R), T && T !== "目录" && (Y.categoryGroup = T);
            const Me = {
              exportId: y,
              assemblyPath: E,
              assemblyDisplayName: C,
              excelPath: x,
              quantity: A,
              orderFolder: G.orderFolder,
              orderFolderName: G.orderFolderName,
              categoryGroup: T,
              dimension: v,
              paintStatus: O,
              paintColor: R
            }, De = Y.sources.find((Ut) => Ut.exportId === y);
            De ? De.quantity += A : Y.sources.push(Me);
          }
        const w = [...h.values()].map((p) => ({
          machineName: p.machineName,
          categoryGroup: p.categoryGroup,
          totalQuantity: p.totalQuantity,
          dimension: [...p._dims].join(" / "),
          paintStatus: [...p._paints].join(" / "),
          paintColor: [...p._colors].join(" / "),
          sources: p.sources.sort(
            (g, f) => String(g.orderFolderName || "").localeCompare(String(f.orderFolderName || ""), "zh-CN") || g.assemblyDisplayName.localeCompare(f.assemblyDisplayName, "zh-CN")
          )
        }));
        w.sort((p, g) => p.machineName.localeCompare(g.machineName, "zh-CN"));
        const d = s.exec(
          `SELECT e.id, e.assembly_path, e.excel_path FROM bom_exports e
           WHERE lower(e.export_type) = lower('${Ie.replace(/'/g, "''")}')
           ${a}`
        );
        let m = 0;
        if (d.length)
          for (const p of d[0].values)
            $e(String(p[1] ?? ""), String(p[2] ?? "")).orderFolder && (m += 1);
        return {
          success: !0,
          message: w.length > 0 ? `未完成订单表 ${m} 张，汇总 ${w.length} 种整机` : m > 0 ? "未完成订单表中尚无整机分段（零件行无 section_name，且无目录页）" : "没有未完成且带订单/项目的零件 BOM 表",
          dbPath: n,
          incompleteExportCount: m,
          rows: w
        };
      } finally {
        s.close();
      }
    } catch (s) {
      return {
        success: !1,
        message: s instanceof Error ? s.message : String(s),
        dbPath: n,
        incompleteExportCount: 0,
        rows: []
      };
    }
  }
);
function vr() {
  return `${(String(process.env.SW_PLUGIN_BRIDGE_URL ?? "").trim() || "http://127.0.0.1:8789").replace(/\/$/, "")}/`;
}
function xd() {
  return vr().replace(/\/$/, "");
}
function Or(t) {
  const e = t.getFullYear(), n = String(t.getMonth() + 1).padStart(2, "0"), r = String(t.getDate()).padStart(2, "0");
  return `${e}-${n}-${r}`;
}
function Ad(t = /* @__PURE__ */ new Date()) {
  const e = new Date(t);
  return e.setDate(e.getDate() - 1), Or(e);
}
function $r(t = /* @__PURE__ */ new Date()) {
  return Or(t);
}
function Dd(t, e) {
  const n = $r();
  return e && t !== n ? `${t} ~ ${n}` : t;
}
function Dn(t, e, n, r = !1) {
  const s = e.replace(/'/g, "''"), o = $r(), i = n ? o : e, a = i.replace(/'/g, "''"), c = r ? `date(${t}, 'localtime')` : `date(${t})`;
  return e === i ? `${c} = date('${s}')` : `${c} >= date('${s}') AND ${c} <= date('${a}')`;
}
function zn(t) {
  const e = t.split("-").map((a) => Number(a)), n = e[0] ?? 1970, r = e[1] ?? 1, s = e[2] ?? 1, o = new Date(n, r - 1, s, 0, 0, 0, 0), i = new Date(n, r - 1, s + 1, 0, 0, 0, 0);
  return { startMs: o.getTime(), endMs: i.getTime() };
}
function Nd(t, e) {
  const { startMs: n } = zn(t), r = new Date(n);
  return r.setDate(r.getDate() + e), Or(r);
}
async function Mr(t) {
  const e = await ue();
  await H(t);
  let n;
  if (I(t)) {
    const r = await _.readFile(t);
    n = new e.Database(r);
  } else
    n = new e.Database();
  n.run(`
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
    n.run("ALTER TABLE todo_tasks ADD COLUMN awaiting_confirm INTEGER NOT NULL DEFAULT 0");
  } catch {
  }
  return n.run(
    "CREATE INDEX IF NOT EXISTS idx_todo_created_at_ms ON todo_tasks(created_at_ms)"
  ), n;
}
function kd(t) {
  return {
    id: String(t[0] ?? ""),
    title: String(t[1] ?? ""),
    note: String(t[2] ?? ""),
    imageDataUrl: t[3] == null || t[3] === "" ? void 0 : String(t[3]),
    completed: Number(t[4] ?? 0) !== 0,
    awaitingConfirm: Number(t[7] ?? 0) !== 0,
    createdAt: Number(t[5] ?? 0),
    completedAt: t[6] == null || t[6] === "" ? void 0 : Number(t[6])
  };
}
function Ii(t) {
  const e = t.exec(`
    SELECT id, title, note, image_data_url, completed, created_at_ms, completed_at_ms, awaiting_confirm
    FROM todo_tasks
    ORDER BY completed ASC, created_at_ms DESC`);
  return !e.length || !e[0].values.length ? [] : e[0].values.map((n) => kd(n));
}
function Ld(t, e) {
  t.run("DELETE FROM todo_tasks");
  const n = Date.now();
  for (const r of e) {
    const s = String(r.id ?? "").replace(/'/g, "''");
    if (!s) continue;
    const o = String(r.title ?? "").replace(/'/g, "''"), i = String(r.note ?? "").replace(/'/g, "''"), a = r.imageDataUrl && r.imageDataUrl.length > 0 ? `'${String(r.imageDataUrl).replace(/'/g, "''")}'` : "NULL", c = r.completed ? 1 : 0, l = r.awaitingConfirm ? 1 : 0, h = Math.floor(Number(r.createdAt) || n), w = r.completedAt != null && Number.isFinite(r.completedAt) ? String(Math.floor(Number(r.completedAt))) : "NULL", d = n;
    t.run(`
      INSERT INTO todo_tasks (
        id, title, note, image_data_url, completed, created_at_ms, completed_at_ms, updated_at_ms, awaiting_confirm
      ) VALUES (
        '${s}', '${o}', '${i}', ${a}, ${c}, ${h}, ${w}, ${d}, ${l}
      )`);
  }
}
async function Rd(t) {
  if (!I(t))
    return null;
  const e = await ue(), n = await _.readFile(t);
  return new e.Database(n);
}
S.handle("todo-tasks:list", async (t, e) => {
  const n = D(String((e == null ? void 0 : e.dbPath) ?? tr));
  try {
    const r = await Mr(n);
    try {
      const s = Ii(r);
      return { success: !0, message: `共 ${s.length} 项`, dbPath: n, tasks: s };
    } finally {
      r.close();
    }
  } catch (r) {
    return {
      success: !1,
      message: r instanceof Error ? r.message : String(r),
      dbPath: n,
      tasks: []
    };
  }
});
S.handle(
  "todo-tasks:save-all",
  async (t, e) => {
    const n = D(String((e == null ? void 0 : e.dbPath) ?? tr)), s = (Array.isArray(e == null ? void 0 : e.tasks) ? e.tasks : []).map((o) => {
      if (!o || typeof o != "object") return null;
      const i = o, a = typeof i.id == "string" ? i.id.trim() : "", c = typeof i.title == "string" ? i.title.trim() : "";
      return !a || !c ? null : {
        id: a,
        title: c,
        note: typeof i.note == "string" ? i.note : "",
        imageDataUrl: typeof i.imageDataUrl == "string" && i.imageDataUrl.length > 0 ? i.imageDataUrl : void 0,
        completed: !!i.completed,
        awaitingConfirm: !!i.awaitingConfirm,
        createdAt: typeof i.createdAt == "number" && Number.isFinite(i.createdAt) ? i.createdAt : Date.now(),
        completedAt: typeof i.completedAt == "number" && Number.isFinite(i.completedAt) ? i.completedAt : void 0
      };
    }).filter((o) => o != null);
    try {
      const o = await Mr(n);
      try {
        return Ld(o, s), await Ae(o, n), { success: !0, message: `已保存 ${s.length} 项`, dbPath: n };
      } finally {
        o.close();
      }
    } catch (o) {
      return {
        success: !1,
        message: o instanceof Error ? o.message : String(o),
        dbPath: n
      };
    }
  }
);
async function xi(t) {
  const e = await ue();
  await H(t);
  let n;
  if (I(t)) {
    const r = await _.readFile(t);
    n = new e.Database(r);
  } else
    n = new e.Database();
  return n.run(`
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
    )`), n.run(
    "CREATE INDEX IF NOT EXISTS idx_extra_part_created_at_ms ON extra_part_items(created_at_ms)"
  ), n;
}
function vd(t) {
  return {
    id: String(t[0] ?? ""),
    title: String(t[1] ?? ""),
    qty: Number(t[2] ?? 1) || 0,
    note: String(t[3] ?? ""),
    imageDataUrl: t[4] == null || t[4] === "" ? void 0 : String(t[4]),
    completed: Number(t[5] ?? 0) !== 0,
    createdAt: Number(t[6] ?? 0),
    completedAt: t[7] == null || t[7] === "" ? void 0 : Number(t[7])
  };
}
function Od(t) {
  const e = t.exec(`
    SELECT id, title, qty, note, image_data_url, completed, created_at_ms, completed_at_ms
    FROM extra_part_items
    ORDER BY completed ASC, created_at_ms DESC`);
  return !e.length || !e[0].values.length ? [] : e[0].values.map((n) => vd(n));
}
function $d(t, e) {
  t.run("DELETE FROM extra_part_items");
  const n = Date.now();
  for (const r of e) {
    const s = String(r.id ?? "").replace(/'/g, "''");
    if (!s) continue;
    const o = String(r.title ?? "").replace(/'/g, "''"), i = Number(r.qty) > 0 ? Number(r.qty) : 1, a = String(r.note ?? "").replace(/'/g, "''"), c = r.imageDataUrl && r.imageDataUrl.length > 0 ? `'${String(r.imageDataUrl).replace(/'/g, "''")}'` : "NULL", l = r.completed ? 1 : 0, h = Math.floor(Number(r.createdAt) || n), w = r.completedAt != null && Number.isFinite(r.completedAt) ? String(Math.floor(Number(r.completedAt))) : "NULL", d = n;
    t.run(`
      INSERT INTO extra_part_items (
        id, title, qty, note, image_data_url, completed, created_at_ms, completed_at_ms, updated_at_ms
      ) VALUES (
        '${s}', '${o}', ${i}, '${a}', ${c}, ${l}, ${h}, ${w}, ${d}
      )`);
  }
}
S.handle("extra-part-items:list", async (t, e) => {
  const n = D(String((e == null ? void 0 : e.dbPath) ?? Vs));
  try {
    const r = await xi(n);
    try {
      const s = Od(r);
      return { success: !0, message: `共 ${s.length} 项`, dbPath: n, items: s };
    } finally {
      r.close();
    }
  } catch (r) {
    return {
      success: !1,
      message: r instanceof Error ? r.message : String(r),
      dbPath: n,
      items: []
    };
  }
});
S.handle(
  "extra-part-items:save-all",
  async (t, e) => {
    const n = D(String((e == null ? void 0 : e.dbPath) ?? Vs)), s = (Array.isArray(e == null ? void 0 : e.items) ? e.items : []).map((o) => {
      if (!o || typeof o != "object") return null;
      const i = o, a = typeof i.id == "string" ? i.id.trim() : "", c = typeof i.title == "string" ? i.title.trim() : "";
      if (!a || !c) return null;
      const l = Number(i.qty);
      return {
        id: a,
        title: c,
        qty: Number.isFinite(l) && l > 0 ? l : 1,
        note: typeof i.note == "string" ? i.note : "",
        imageDataUrl: typeof i.imageDataUrl == "string" && i.imageDataUrl.length > 0 ? i.imageDataUrl : void 0,
        completed: !!i.completed,
        createdAt: typeof i.createdAt == "number" && Number.isFinite(i.createdAt) ? i.createdAt : Date.now(),
        completedAt: typeof i.completedAt == "number" && Number.isFinite(i.completedAt) ? i.completedAt : void 0
      };
    }).filter((o) => o != null);
    try {
      const o = await xi(n);
      try {
        return $d(o, s), await Ae(o, n), { success: !0, message: `已保存 ${s.length} 项`, dbPath: n };
      } finally {
        o.close();
      }
    } catch (o) {
      return {
        success: !1,
        message: o instanceof Error ? o.message : String(o),
        dbPath: n
      };
    }
  }
);
S.handle(
  "yesterday-review:collect",
  async (t, e) => {
    const n = (e == null ? void 0 : e.includeToday) !== !1, r = String((e == null ? void 0 : e.dateKey) ?? Ad()).trim(), s = n ? $r() : r, o = Dd(r, n), i = zn(s).endMs, a = Nd(
      s,
      -4
    ), c = zn(a).startMs, l = D(String((e == null ? void 0 : e.todoDbPath) ?? tr)), h = D(
      String((e == null ? void 0 : e.partDrawingDbPath) ?? ut)
    ), w = D(
      String((e == null ? void 0 : e.topologyDbPath) ?? Va)
    ), d = D(
      String((e == null ? void 0 : e.bomWorkflowDbPath) ?? pe)
    ), m = [], p = [], g = [], f = [];
    try {
      if (I(h)) {
        const C = await $t(h);
        try {
          const x = M(C, "assembly_path"), b = M(C, "part_path"), T = Zs(
            x,
            M(C, "thickness_mm"),
            M(C, "material_display"),
            M(C, "is_cut"),
            b
          ), A = `SELECT ${T}
            FROM part_drawing_dimensions
            WHERE ${Dn("created_at", r, n)}
            ORDER BY created_at DESC, id DESC
            LIMIT 500`, v = C.exec(A);
          if (v.length > 0 && v[0].values.length > 0)
            for (const O of v[0].values) {
              const R = {};
              T.split(",").map((hn) => hn.trim()).forEach((hn, ki) => {
                R[hn] = O[ki];
              });
              const U = String(R.file_path ?? ""), Y = R.part_path == null ? "" : String(R.part_path), Me = R.assembly_path == null ? "" : String(R.assembly_path), De = Y || U;
              if (!Ha(De, Me))
                continue;
              const Ut = Ua(De, Me);
              Ut && m.push({
                partName: String(R.part_name ?? ""),
                filePath: U,
                orderFolder: Ut,
                category: String(R.category ?? ""),
                specDimension: String(R.spec_dimension ?? ""),
                source: String(R.source ?? ""),
                createdAt: String(R.created_at ?? "")
              });
            }
        } finally {
          C.close();
        }
      }
      const y = await Rd(w);
      if (y)
        try {
          const C = `SELECT part_name, file_path, datetime(created_at, 'localtime') AS created_at
            FROM parts
            WHERE ${Dn("created_at", r, n, !0)}
            ORDER BY datetime(created_at, 'localtime') DESC, id DESC
            LIMIT 500`, x = y.exec(C);
          if (x.length > 0 && x[0].values.length > 0)
            for (const b of x[0].values) {
              const T = b, A = String(T[1] ?? "");
              if (!xt(A))
                continue;
              const v = At(A);
              v && p.push({
                partName: String(T[0] ?? ""),
                filePath: A,
                orderFolder: v,
                createdAt: String(T[2] ?? "")
              });
            }
        } finally {
          y.close();
        }
      const E = await Mr(l);
      try {
        const C = Ii(E);
        for (const x of C)
          !x.completed && x.createdAt >= c && x.createdAt < i && g.push(x);
      } finally {
        E.close();
      }
      if (I(d)) {
        const C = await ge(d);
        try {
          const x = `SELECT e.excel_path, l.part_name, l.category_group, l.production_status, l.changed_at
            FROM bom_export_item_status_log l
            INNER JOIN bom_exports e ON e.id = l.export_id
            WHERE ${Dn("l.changed_at", r, n)}
            ORDER BY l.changed_at DESC, l.id DESC
            LIMIT 500`, b = C.exec(x);
          if (b.length > 0 && b[0].values.length > 0)
            for (const T of b[0].values) {
              const A = T, v = String(A[0] ?? "").trim(), O = v ? u.dirname(v) : "";
              !O || !xt(O) || f.push({
                orderFolder: O,
                partName: String(A[1] ?? ""),
                categoryGroup: String(A[2] ?? ""),
                productionStatus: String(A[3] ?? ""),
                changedAt: String(A[4] ?? "")
              });
            }
        } finally {
          C.close();
        }
      }
      return {
        success: !0,
        message: "ok",
        reviewDate: r,
        throughDate: s,
        reviewPeriodLabel: o,
        includeToday: n,
        newPartDrawingRows: m,
        newTopologyParts: p,
        newTodoTasks: g,
        newWorkflowStatusChanges: f
      };
    } catch (y) {
      return {
        success: !1,
        message: y instanceof Error ? y.message : String(y),
        reviewDate: r,
        throughDate: s,
        reviewPeriodLabel: o,
        includeToday: n,
        newPartDrawingRows: m,
        newTopologyParts: p,
        newTodoTasks: g,
        newWorkflowStatusChanges: f
      };
    }
  }
);
S.handle("window:focusRenderer", (t) => {
  Mt(t);
});
S.handle("window:adjustWidth", (t, e) => {
  const n = Q;
  if (!n || n.isDestroyed() || n.isMaximized()) return;
  const r = Number(e);
  if (!Number.isFinite(r) || r === 0) return;
  const s = n.getBounds(), i = xe.getDisplayMatching(s).workAreaSize.width;
  let a = s.width + Math.round(r);
  a > i && (a = i), a < 200 && (a = 200), n.setBounds({
    x: s.x,
    y: s.y,
    width: a,
    height: s.height
  });
});
S.handle("window:getAlwaysOnTop", (t) => {
  const e = W.fromWebContents(t.sender) ?? Q;
  return !e || e.isDestroyed() ? !1 : e.isAlwaysOnTop();
});
S.handle("window:setAlwaysOnTop", (t, e) => {
  const n = W.fromWebContents(t.sender) ?? Q;
  return !n || n.isDestroyed() ? !1 : (n.setAlwaysOnTop(!!e), n.isAlwaysOnTop());
});
S.handle("window:openDetached", (t, e) => {
  if (typeof e == "string") {
    fs(e);
    return;
  }
  const n = e && typeof e == "object" ? e : {}, r = String(n.tab ?? ""), s = {};
  (n.autoReview === !0 || n.autoReview === "1") && (s.autoReview = "1"), Io(n, s);
  const o = Po(n.mode);
  fs(r, s, void 0, o ? { mode: o } : void 0);
});
S.handle("window:openDetachedPopup", (t, e) => {
  const n = e && typeof e == "object" ? e : {}, r = String(n.tab ?? "");
  if (!Rt(r))
    return;
  const s = {};
  (n.autoReview === !0 || n.autoReview === "1") && (s.autoReview = "1"), (n.mini === !0 || n.mini === "1") && (s.mini = "1"), Io(n, s), cn(r, s);
});
S.handle("window:setDetachedOrbMode", (t, e) => {
  const n = W.fromWebContents(t.sender);
  if (!n)
    return null;
  const r = ie.get(n.id);
  return (r == null ? void 0 : r.mode) === "float" && cn(r.initialTab, r.extraQuery), n.getBounds();
});
S.handle("window:getDetachedBounds", (t) => {
  const e = W.fromWebContents(t.sender);
  if (!e)
    return null;
  const n = e.getBounds();
  return it(n) ?? n;
});
S.handle("window:moveDetachedBy", (t, e, n) => {
  const r = W.fromWebContents(t.sender);
  if (!r)
    return;
  const s = Number(e), o = Number(n);
  if (!Number.isFinite(s) || !Number.isFinite(o) || s === 0 && o === 0)
    return;
  const i = r.getBounds(), a = {
    x: Math.round(i.x + s),
    y: Math.round(i.y + o),
    width: i.width,
    height: i.height
  };
  r.setBounds(a);
  const c = ie.get(r.id);
  (c == null ? void 0 : c.mode) === "float" && (mr(r, a), Oe());
});
S.handle("window:getDetachedStatus", (t, e) => {
  const n = String(e ?? "").trim();
  return Rt(n) ? xo(n) : { open: !1 };
});
S.handle("window:closeDetached", (t, e) => {
  const n = String(e ?? "").trim();
  Rt(n) && Bl(n);
});
S.handle("window:closeCurrentDetached", (t) => {
  const e = W.fromWebContents(t.sender);
  if (!e || e.isDestroyed())
    return;
  const n = ie.get(e.id);
  e.close(), n && Wt(n.initialTab);
});
S.handle("sw-toolbar:drain", async () => {
  if (process.platform !== "win32")
    return [];
  const t = `${xd()}/api/sw-command-drain`, e = new AbortController(), n = setTimeout(() => e.abort(), 15e3);
  try {
    const r = await fetch(t, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: e.signal
    });
    if (!r.ok)
      return [];
    const s = await r.json();
    return Array.isArray(s.names) ? s.names.map((o) => String(o)) : [];
  } catch {
    return [];
  } finally {
    clearTimeout(n);
  }
});
function Ai() {
  return `${(String(process.env.PTOOLS_BRIDGE_URL ?? "").trim() || "http://127.0.0.1:8790").replace(/\/$/, "")}/`;
}
function Vn() {
  return `${(String(process.env.CAD_BRIDGE_URL ?? "").trim() || "http://127.0.0.1:8792").replace(/\/$/, "")}/`;
}
let Nn = null;
async function Wr() {
  return Nn || (Nn = await import(Xn(
    u.join(u.dirname(ks(import.meta.url)), "../server/ensurePluginBridge.mjs")
  ).href)), Nn;
}
let Ct = 0;
const Di = 3e4;
async function Md() {
  if (process.platform !== "win32") return { ok: !0 };
  const t = Date.now();
  if (Ct > t)
    return { ok: !0 };
  const n = await (await Wr()).ensureSwBridge({
    bridgeUrl: vr().replace(/\/$/, "")
  });
  return n.ok ? Ct = t + Di : Ct = t + 2e3, n;
}
async function Wd() {
  return process.platform !== "win32" ? { ok: !0 } : (await Wr()).ensureCadBridge({
    bridgeUrl: Vn().replace(/\/$/, "")
  });
}
S.handle("cad-bridge:request", async (t, e) => {
  if (process.platform !== "win32")
    return {
      success: !1,
      message: "CAD 命令桥接仅在 Windows 上可用。"
    };
  const n = await Wd();
  if (!n.ok)
    return {
      success: !1,
      message: n.message || "AutoCAD 桥不可用"
    };
  const r = Vn(), s = JSON.stringify(e ?? {}), o = new AbortController(), i = setTimeout(() => o.abort(), 18e4);
  try {
    const a = await fetch(r, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(s, "utf8"))
      },
      body: s,
      signal: o.signal
    }), c = await a.json();
    return a.ok ? c : { success: !1, message: typeof c.message == "string" && c.message ? c.message : `HTTP ${a.status}` };
  } catch (a) {
    const c = Vn();
    return { success: !1, message: a instanceof Error ? a.name === "AbortError" ? `CAD 命令桥接超时(${c}):请确认 AutoCAD 已启动且已 NETLOAD cad_plugin。` : `无法连接 ${c}:${a.message}。请 NETLOAD cad_plugin;若改端口请设 CAD_BRIDGE_URL。` : String(a) };
  } finally {
    clearTimeout(i);
  }
});
S.handle("ptools-bridge:request", async (t, e) => {
  const n = Ai(), r = new AbortController(), s = setTimeout(() => r.abort(), 6e5);
  try {
    const o = await fetch(n, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(e ?? {}),
      signal: r.signal
    }), i = await o.json();
    return o.ok ? i : { success: !1, message: typeof i.message == "string" && i.message ? i.message : `HTTP ${o.status}` };
  } catch (o) {
    return { success: !1, message: o instanceof Error ? o.name === "AbortError" ? "ptools 命令桥接超时:请确认已运行 python -m ptools.command_bridge_server。" : o.message : String(o) };
  } finally {
    clearTimeout(s);
  }
});
S.handle("ptools-bridge:start", async () => {
  if (process.platform !== "win32")
    return {
      success: !1,
      message: "ptools 命令桥启动当前仅在 Windows 上可用。"
    };
  const e = await (await Wr()).ensurePtoolsBridge({
    bridgeUrl: Ai().replace(/\/$/, "")
  });
  return e.ok ? {
    success: !0,
    message: e.launched ? "ptools 命令桥已启动并就绪(8790)。" : "ptools 命令桥已在运行。"
  } : {
    success: !1,
    message: e.message || "ptools 命令桥启动失败。请确认 my_python/.venv 已创建(setup_venv.ps1)。"
  };
});
S.handle(
  "git-push-schedule:get-status",
  () => Sr()
);
S.handle(
  "git-push-schedule:set-config",
  async (t, e) => nd(e)
);
S.handle(
  "git-push-schedule:trigger-now",
  async (t, e, n) => ti(
    typeof e == "string" ? e : void 0,
    n && typeof n == "object" && n.shutdownAfter === !0 ? { shutdownAfter: !0 } : void 0
  )
);
S.handle("system:shutdown-cancel", async () => gu());
S.handle("desktop-shell:get-state", () => ro());
S.handle(
  "desktop-shell:set-native-taskbar",
  async (t, e) => an(e === !0)
);
S.handle("desktop-shell:toggle-main", () => Bc());
S.handle("desktop-shell:toggle-menu", () => {
  Ac();
});
const Ni = 8795;
function Fd() {
  const t = [
    u.resolve(V, "../../desktop_subtitle.py"),
    u.resolve(V, "../../../desktop_subtitle.py"),
    "C:\\code\\code\\desktop_subtitle.py"
  ];
  return t.find((e) => I(e)) ?? t[0];
}
function Ts(t) {
  return new Promise((e) => {
    const n = Fi.connect({ host: "127.0.0.1", port: Ni });
    let r = !1;
    const s = (o) => {
      r || (r = !0, n.removeAllListeners(), n.destroy(), e(o));
    };
    n.setTimeout(1e3), n.once("connect", () => {
      n.end(Buffer.from(t, "utf8"), () => s(!0));
    }), n.once("timeout", () => s(!1)), n.once("error", () => s(!1));
  });
}
function Bd(t) {
  const e = Fd();
  if (!I(e)) return Promise.resolve(`找不到字幕脚本：${e}`);
  const n = process.platform === "win32" ? ["pythonw", "pyw", "python"] : ["python3", "python"], r = (s) => new Promise((o) => {
    const i = ye(s, [e, t], {
      detached: !0,
      stdio: "ignore",
      windowsHide: !0,
      env: { ...process.env, KIRA_SUBTITLE_PORT: String(Ni) }
    });
    i.once("error", () => o("next")), i.once("spawn", () => {
      i.unref(), o(null);
    });
  });
  return (async () => {
    for (const s of n)
      if (await r(s) === null) return null;
    return "拉不起桌面字幕：本机没有 pythonw / pyw / python";
  })();
}
async function Ud(t) {
  const e = t.replace(/\s+/g, " ").trim();
  if (!e) return { success: !1, message: "字幕内容为空" };
  if (await Ts(e)) return { success: !0, message: "" };
  const n = e.length > 1500 ? `${e.slice(0, 1500)}…` : e, r = await Bd(n);
  if (r) return { success: !1, message: r };
  if (e.length > 1500)
    for (let s = 0; s < 25 && (await new Promise((o) => setTimeout(o, 200)), !await Ts(e)); s += 1)
      ;
  return { success: !0, message: "" };
}
S.handle(
  "desktop-shell:show-subtitle",
  (t, e) => Ud(typeof e == "string" ? e : "")
);
S.handle("desktop-shell:open-page", async (t, e) => {
  const n = typeof e == "string" ? e : "";
  return st(n ? { initialTab: n } : {});
});
S.handle("desktop-shell:list-shortcuts", () => jc());
S.handle(
  "desktop-shell:launch-shortcut",
  (t, e) => rl(typeof e == "string" ? e : "")
);
S.handle("desktop-shell:list-windows", () => So());
S.handle("desktop-shell:list-tray-icons", () => el());
S.handle(
  "desktop-shell:click-tray-icon",
  (t, e) => tl(typeof e == "string" ? e : "")
);
async function Hd() {
  if (process.platform !== "win32") return null;
  try {
    const e = (await z("battery")).trim().split(/\s+/);
    if (e.length < 3) return null;
    const n = Number(e[0]);
    return !Number.isInteger(n) || n < 0 || n > 100 ? null : { percent: n, ac: e[1] === "1", charging: e[2] === "1" };
  } catch {
    return null;
  }
}
S.handle("desktop-shell:battery", () => Hd());
function Fr(t) {
  const e = t.trim().split(/\s+/);
  if (e.length < 2 || e[0] === "none" || e[0] === "err") return null;
  const n = Number(e[0]);
  return !Number.isInteger(n) || n < 0 || n > 100 ? null : { percent: n, muted: e[1] === "1" };
}
async function jd() {
  if (process.platform !== "win32") return null;
  try {
    return Fr(await z("vol"));
  } catch {
    return null;
  }
}
async function Gd(t) {
  if (process.platform !== "win32") return null;
  const e = Math.max(0, Math.min(100, Math.round(t)));
  try {
    return Fr(await z(`volset ${e}`));
  } catch {
    return null;
  }
}
async function qd() {
  if (process.platform !== "win32") return null;
  try {
    return Fr(await z("volmute"));
  } catch {
    return null;
  }
}
S.handle("desktop-shell:volume", () => jd());
S.handle(
  "desktop-shell:volume-set",
  (t, e) => Gd(typeof e == "number" ? e : Number(e))
);
S.handle("desktop-shell:volume-mute", () => qd());
S.handle(
  "desktop-shell:toggle-window",
  (t, e) => nl(typeof e == "string" ? e : "")
);
S.handle("desktop-shell:toggle-keyboard", () => sl());
S.handle("desktop-shell:toggle-touchpad", () => Mc());
S.on("desktop-shell:touchpad-input", (t, e) => {
  !B || B.isDestroyed() || t.sender !== B.webContents || kc(e);
});
S.handle("desktop-shell:open-task-manager", () => ol());
S.handle("desktop-shell:toggle-volume-popup", () => cl());
S.handle("desktop-shell:open-search", () => Yc());
S.handle("desktop-shell:quit", () => {
  be = !0, N.quit();
});
S.handle(
  "desktop-shell:confirm-push-shutdown",
  () => ll()
);
S.handle("git-pull:trigger-now", async () => ni());
S.handle("git-behind:check", async () => Pr());
S.handle("fleet:collect-heartbeat", async () => Tu());
S.handle(
  "fleet:execute-command",
  async (t, e) => Cu(e)
);
S.handle("code-sync:get-status", () => Cr());
S.handle(
  "code-sync:set-config",
  async (t, e) => td(e)
);
S.handle("code-sync:trigger-now", async () => mn());
S.handle("code-sync:undo", async (t, e) => Wu(e));
S.handle("code-sync:refresh-pending", async () => mi());
async function kn(t) {
  const e = vr(), n = new AbortController(), r = setTimeout(() => n.abort(), 6e5);
  try {
    const s = await fetch(e, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(t ?? {}),
      signal: n.signal
    }), o = await s.json();
    return s.ok ? (Ct = Date.now() + Di, o) : { success: !1, message: typeof o.message == "string" && o.message ? o.message : `HTTP ${s.status}` };
  } catch (s) {
    return { success: !1, message: s instanceof Error ? s.name === "AbortError" ? "SolidWorks 命令桥接超时:请确认 SolidWorks 已启动且本仓库插件已加载。" : s.message : String(s) };
  } finally {
    clearTimeout(r);
  }
}
S.handle("sw-bridge:request", async (t, e) => {
  if (process.platform !== "win32")
    return {
      success: !1,
      message: "SolidWorks 命令桥接仅在 Windows 上可用。"
    };
  const n = Date.now();
  if (Ct > n)
    return kn(e);
  let r = await kn(e);
  if (r.success !== !1 || !Kd(r.message))
    return r;
  const s = await Md();
  return s.ok ? kn(e) : {
    success: !1,
    message: s.message || r.message || "SolidWorks 桥不可用"
  };
});
function Kd(t) {
  if (typeof t != "string" || !t.trim()) return !0;
  const e = t.toLowerCase();
  return e.includes("econnrefused") || e.includes("fetch failed") || e.includes("network") || e.includes("connect") || e.includes("socket") || e.includes("桥接超时");
}
