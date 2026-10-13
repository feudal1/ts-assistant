/**
 * 挑股筛选：年报/季报是否盈利 + 大银行（内地+香港）近期是否增持。
 * 数据来源：东方财富 F10（国内公开接口，无需付费 key）。
 *
 * 「近期」约定：取最近一期已披露的十大流通股东报告期，以及再往前一期
 *（两期都落在「最近报告期末起 120 天内」的披露窗口；若只有一期则只看一期）。
 * 在这些报告期里，持股变动 HOLD_NUM_CHANGE 可解析为正数，或文案为「新进」，
 * 且股东名称含大银行字样 → 视为该银行近期增持。
 *
 * 数据缺失时 pickable 为 false（fail-closed），但仍返回已拿到的明细供 UI 展示。
 */

/**
 * 关注的大银行（内地 A 股 + 香港上市银行）。
 * code：展示用（A 股 6 位或港股代码）；匹配股东名时按 aliases 子串，
 * 东方财富流通股东常见写法如「汇丰银行股份有限公司」「香港上海汇丰银行有限公司」。
 * 港股优先写在前面，避免被内地简称误吸（如「中银香港」应先于「中国银行」）。
 */
export const BIG_BANKS: ReadonlyArray<{ shortName: string; code: string; aliases: string[] }> = [
  // —— 香港 / 港股银行 ——
  {
    shortName: "汇丰控股",
    code: "0005.HK",
    aliases: ["汇丰控股", "汇丰银行股份有限公司", "香港上海汇丰银行", "汇丰银行", "汇丰"],
  },
  {
    shortName: "渣打控股",
    code: "2888.HK",
    aliases: ["渣打控股", "渣打银行", "渣打"],
  },
  {
    shortName: "恒生控股",
    code: "0011.HK",
    aliases: ["恒生控股", "恒生银行", "恒生"],
  },
  {
    shortName: "中银香港",
    code: "2388.HK",
    aliases: ["中银香港", "中国银行（香港）", "中国银行(香港)", "中银香港有限公司"],
  },
  {
    shortName: "民生银行",
    code: "1988.HK",
    aliases: ["中国民生银行", "民生银行", "民生"],
  },
  // 原深圳发展银行（后并入平安银行）；股东名单偶见旧称。3968.HK 实为招商银行 H 股，此处不用该代码。
  {
    shortName: "深圳发展银行",
    code: "—",
    aliases: ["深圳发展银行", "深圳发展"],
  },
  // —— 内地大行 ——
  { shortName: "工商银行", code: "601398", aliases: ["工商银行", "中国工商银行"] },
  { shortName: "农业银行", code: "601288", aliases: ["农业银行", "中国农业银行"] },
  { shortName: "中国银行", code: "601988", aliases: ["中国银行"] },
  { shortName: "建设银行", code: "601939", aliases: ["建设银行", "中国建设银行"] },
  { shortName: "交通银行", code: "601328", aliases: ["交通银行"] },
  { shortName: "邮储银行", code: "601658", aliases: ["邮储银行", "邮政储蓄银行"] },
  { shortName: "招商银行", code: "600036", aliases: ["招商银行"] },
];

/** 最近披露窗口：相对最新报告期末的天数上限 */
export const RECENT_HOLDER_WINDOW_DAYS = 120;

export interface ProfitReportRow {
  reportDate: string;
  reportType: string;
  parentNetProfit: number | null;
  eps: number | null;
  profitable: boolean | null;
}

export interface ProfitFilterResult {
  /** 最新年报是否盈利；拿不到则为 null */
  annualProfit: boolean | null;
  /** 最新季报（一季报/中报/三季报）是否盈利；拿不到则为 null */
  quarterlyProfit: boolean | null;
  annual: ProfitReportRow | null;
  quarterly: ProfitReportRow | null;
  detail: string;
  error?: string;
}

export interface BankHoldingChange {
  bank: string;
  holderName: string;
  endDate: string;
  holdNum: number | null;
  changeRaw: string;
  changeNum: number | null;
  increased: boolean;
}

export interface BankHoldingFilterResult {
  banksAdded: string[];
  bankAddedCount: number;
  changes: BankHoldingChange[];
  reportDatesChecked: string[];
  detail: string;
  error?: string;
}

export interface PickFilterResult {
  code: string;
  annualProfit: boolean | null;
  quarterlyProfit: boolean | null;
  banksAdded: string[];
  bankAddedCount: number;
  /** 三项都明确通过才为 true；任一为 false/null → false */
  pickable: boolean;
  profit: ProfitFilterResult;
  banks: BankHoldingFilterResult;
  detail: string;
  error?: string;
}

type CacheEntry<T> = { at: number; value: T };
const cache = new Map<string, CacheEntry<unknown>>();
const CACHE_TTL_MS = 10 * 60 * 1000;

function cacheGet<T>(key: string): T | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return undefined;
  }
  return hit.value as T;
}

function cacheSet<T>(key: string, value: T): T {
  cache.set(key, { at: Date.now(), value });
  return value;
}

/** 清空内存缓存（测试用） */
export function clearPickFilterCache(): void {
  cache.clear();
}

/** 东方财富证券代码前缀：沪 SH / 深 SZ / 北 BJ */
export function eastmoneySecCode(code: string): string {
  if (code.startsWith("6") || code.startsWith("9")) return `SH${code}`;
  if (code.startsWith("4") || code.startsWith("8")) return `BJ${code}`;
  return `SZ${code}`;
}

export function zyzbUrl(code: string, viaProxy: boolean): string {
  const sec = eastmoneySecCode(code);
  if (viaProxy) return `/api/stock-zyzb?type=0&code=${encodeURIComponent(sec)}`;
  return `https://emweb.securities.eastmoney.com/PC_HSF10/NewFinanceAnalysis/ZYZBAjaxNew?type=0&code=${encodeURIComponent(sec)}`;
}

export function sdltgdUrl(code: string, date: string | undefined, viaProxy: boolean): string {
  const sec = eastmoneySecCode(code);
  const q = date
    ? `code=${encodeURIComponent(sec)}&date=${encodeURIComponent(date)}`
    : `code=${encodeURIComponent(sec)}`;
  if (viaProxy) return `/api/stock-sdltgd?${q}`;
  return `https://emweb.securities.eastmoney.com/PC_HSF10/ShareholderResearch/PageSDLTGD?${q}`;
}

export function holdersAjaxUrl(code: string, viaProxy: boolean): string {
  const sec = eastmoneySecCode(code);
  if (viaProxy) return `/api/stock-holders?code=${encodeURIComponent(sec)}`;
  return `https://emweb.securities.eastmoney.com/PC_HSF10/ShareholderResearch/PageAjax?code=${encodeURIComponent(sec)}`;
}

function ymd(raw: string | undefined | null): string {
  if (!raw) return "";
  const m = String(raw).match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : "";
}

function daysBetween(a: string, b: string): number {
  const ta = Date.parse(`${a}T00:00:00+08:00`);
  const tb = Date.parse(`${b}T00:00:00+08:00`);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return Number.POSITIVE_INFINITY;
  return Math.abs(ta - tb) / 86_400_000;
}

/** 解析持股变动：正数/新进 → 增持；不变 → 0；负数 → 减持 */
export function parseHoldNumChange(raw: unknown): { changeNum: number | null; increased: boolean; raw: string } {
  if (raw === null || raw === undefined) return { changeNum: null, increased: false, raw: "" };
  const s = String(raw).trim();
  if (!s) return { changeNum: null, increased: false, raw: s };
  if (s === "不变" || s === "--" || s === "-") return { changeNum: 0, increased: false, raw: s };
  if (s.includes("新进") || s === "新进") return { changeNum: null, increased: true, raw: s };
  const n = Number(s.replace(/,/g, ""));
  if (!Number.isFinite(n)) return { changeNum: null, increased: false, raw: s };
  return { changeNum: n, increased: n > 0, raw: s };
}

/** 股东名称是否匹配某一大银行（按简称/别名子串） */
export function matchBigBank(holderName: string): string | null {
  const name = holderName.trim();
  if (!name) return null;
  for (const bank of BIG_BANKS) {
    if (bank.aliases.some((a) => name.includes(a))) return bank.shortName;
  }
  return null;
}

function isAnnualType(t: string): boolean {
  return t.includes("年报");
}

function isQuarterlyType(t: string): boolean {
  return t.includes("一季报") || t.includes("三季报") || t.includes("中报") || t.includes("季报");
}

function rowProfit(parentNetProfit: number | null, eps: number | null): boolean | null {
  if (parentNetProfit !== null && Number.isFinite(parentNetProfit)) return parentNetProfit > 0;
  if (eps !== null && Number.isFinite(eps)) return eps > 0;
  return null;
}

type ZyzbPayload = {
  pages?: number;
  data?: Array<Record<string, unknown>>;
};

/** 从主要指标 JSON 解析年报/季报盈利 */
export function parseProfitFromZyzb(body: unknown): ProfitFilterResult {
  const payload = body as ZyzbPayload;
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  if (rows.length === 0) {
    return {
      annualProfit: null,
      quarterlyProfit: null,
      annual: null,
      quarterly: null,
      detail: "未拿到主要指标数据",
      error: "未拿到主要指标数据",
    };
  }

  const mapped: ProfitReportRow[] = rows.map((r) => {
    const reportDate = ymd(String(r.REPORT_DATE ?? ""));
    const reportType = String(r.REPORT_TYPE ?? r.REPORT_DATE_NAME ?? "");
    const parentNetProfit =
      r.PARENTNETPROFIT === null || r.PARENTNETPROFIT === undefined || r.PARENTNETPROFIT === ""
        ? null
        : Number(r.PARENTNETPROFIT);
    const eps =
      r.EPSJB === null || r.EPSJB === undefined || r.EPSJB === ""
        ? null
        : Number(r.EPSJB);
    const pnp = parentNetProfit !== null && Number.isFinite(parentNetProfit) ? parentNetProfit : null;
    const e = eps !== null && Number.isFinite(eps) ? eps : null;
    return {
      reportDate,
      reportType,
      parentNetProfit: pnp,
      eps: e,
      profitable: rowProfit(pnp, e),
    };
  }).filter((r) => r.reportDate);

  mapped.sort((a, b) => (a.reportDate < b.reportDate ? 1 : a.reportDate > b.reportDate ? -1 : 0));

  const annual = mapped.find((r) => isAnnualType(r.reportType)) ?? null;
  const quarterly =
    mapped.find((r) => isQuarterlyType(r.reportType) && !isAnnualType(r.reportType)) ?? null;

  const annualProfit = annual?.profitable ?? null;
  const quarterlyProfit = quarterly?.profitable ?? null;

  const bits: string[] = [];
  if (annual) {
    bits.push(
      `年报 ${annual.reportDate}（${annual.reportType}）净利润=${annual.parentNetProfit ?? "—"} EPS=${annual.eps ?? "—"} → ${annualProfit === true ? "盈利" : annualProfit === false ? "亏损" : "未知"}`,
    );
  } else {
    bits.push("未找到年报");
  }
  if (quarterly) {
    bits.push(
      `季报 ${quarterly.reportDate}（${quarterly.reportType}）净利润=${quarterly.parentNetProfit ?? "—"} EPS=${quarterly.eps ?? "—"} → ${quarterlyProfit === true ? "盈利" : quarterlyProfit === false ? "亏损" : "未知"}`,
    );
  } else {
    bits.push("未找到季报");
  }

  return {
    annualProfit,
    quarterlyProfit,
    annual,
    quarterly,
    detail: bits.join("；"),
  };
}

type HolderRow = {
  END_DATE?: string;
  HOLDER_NAME?: string;
  HOLD_NUM?: number | string;
  HOLD_NUM_CHANGE?: string | number;
};

type SdltgdPayload = { sdltgd?: HolderRow[] };
type AjaxPayload = {
  sdltgd_date?: Array<{ END_DATE?: string }>;
  sdltgd?: HolderRow[];
};

/** 从流通股东列表里挑出大银行增持 */
export function extractBankIncreases(rows: HolderRow[], endDateFallback = ""): BankHoldingChange[] {
  const out: BankHoldingChange[] = [];
  for (const row of rows) {
    const holderName = String(row.HOLDER_NAME ?? "").trim();
    const bank = matchBigBank(holderName);
    if (!bank) continue;
    const parsed = parseHoldNumChange(row.HOLD_NUM_CHANGE);
    const holdNumRaw = row.HOLD_NUM;
    const holdNum =
      holdNumRaw === null || holdNumRaw === undefined || holdNumRaw === ""
        ? null
        : Number(holdNumRaw);
    out.push({
      bank,
      holderName,
      endDate: ymd(row.END_DATE) || endDateFallback,
      holdNum: holdNum !== null && Number.isFinite(holdNum) ? holdNum : null,
      changeRaw: parsed.raw,
      changeNum: parsed.changeNum,
      increased: parsed.increased,
    });
  }
  return out;
}

export function parseBankHoldingFromReports(
  reportDates: string[],
  rowsByDate: Record<string, HolderRow[]>,
): BankHoldingFilterResult {
  const checked = reportDates.filter(Boolean);
  const changes: BankHoldingChange[] = [];
  for (const d of checked) {
    const rows = rowsByDate[d] ?? [];
    changes.push(...extractBankIncreases(rows, d));
  }
  const added = [...new Set(changes.filter((c) => c.increased).map((c) => c.bank))];
  const detailParts: string[] = [];
  detailParts.push(
    checked.length
      ? `已检查报告期：${checked.join("、")}`
      : "没有可检查的流通股东报告期",
  );
  if (added.length) {
    detailParts.push(`近期增持银行：${added.join("、")}`);
  } else {
    const seen = [...new Set(changes.map((c) => c.bank))];
    detailParts.push(
      seen.length
        ? `名单中出现银行但无增持：${seen.join("、")}`
        : "流通股东中未出现关注的大银行",
    );
  }
  return {
    banksAdded: added,
    bankAddedCount: added.length,
    changes,
    reportDatesChecked: checked,
    detail: detailParts.join("。"),
    error: checked.length === 0 ? "没有可检查的流通股东报告期" : undefined,
  };
}

/** 选定要检查的报告期：最新一期 + 再往前一期（窗口内） */
export function selectRecentHolderDates(dates: string[]): string[] {
  const uniq = [...new Set(dates.map(ymd).filter(Boolean))].sort((a, b) => (a < b ? 1 : -1));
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

export function evaluatePickable(
  profit: ProfitFilterResult,
  banks: BankHoldingFilterResult,
): { pickable: boolean; detail: string } {
  const annualOk = profit.annualProfit === true;
  const quarterlyOk = profit.quarterlyProfit === true;
  const bankOk = banks.bankAddedCount >= 1;
  const pickable = annualOk && quarterlyOk && bankOk;
  const fail: string[] = [];
  if (profit.annualProfit !== true) fail.push(profit.annualProfit === false ? "年报未盈利" : "年报数据缺失");
  if (profit.quarterlyProfit !== true) fail.push(profit.quarterlyProfit === false ? "季报未盈利" : "季报数据缺失");
  if (!bankOk) fail.push(banks.error ? `银行增持：${banks.error}` : "无大银行近期增持");
  return {
    pickable,
    detail: pickable
      ? `通过：年报盈利、季报盈利、大银行增持（${banks.banksAdded.join("、")}）`
      : `未通过：${fail.join("；")}`,
  };
}

const FETCH_HEADERS: Record<string, string> = {
  "User-Agent": "Mozilla/5.0",
  Referer: "https://emweb.securities.eastmoney.com/",
};

async function fetchJson(url: string): Promise<unknown> {
  const resp = await fetch(url, { headers: FETCH_HEADERS });
  if (!resp.ok) throw new Error(`接口返回 ${resp.status}`);
  return resp.json();
}

/** 拉盈利数据（可走代理） */
export async function fetchProfitFilter(code: string, viaProxy: boolean): Promise<ProfitFilterResult> {
  const key = `profit:${viaProxy ? "p" : "d"}:${code}`;
  const cached = cacheGet<ProfitFilterResult>(key);
  if (cached) return cached;
  try {
    const body = await fetchJson(zyzbUrl(code, viaProxy));
    return cacheSet(key, parseProfitFromZyzb(body));
  } catch (err) {
    return {
      annualProfit: null,
      quarterlyProfit: null,
      annual: null,
      quarterly: null,
      detail: err instanceof Error ? err.message : "盈利数据加载失败",
      error: err instanceof Error ? err.message : "盈利数据加载失败",
    };
  }
}

/** 拉大银行增持（可走代理） */
export async function fetchBankHoldingFilter(code: string, viaProxy: boolean): Promise<BankHoldingFilterResult> {
  const key = `banks:${viaProxy ? "p" : "d"}:${code}`;
  const cached = cacheGet<BankHoldingFilterResult>(key);
  if (cached) return cached;
  try {
    const ajax = (await fetchJson(holdersAjaxUrl(code, viaProxy))) as AjaxPayload;
    const dateList = (ajax.sdltgd_date ?? [])
      .map((d) => ymd(d.END_DATE))
      .filter(Boolean);
    // 若日期列表空，退回当前 ajax 自带的 sdltgd 期末
    const fallbackLatest = ymd(ajax.sdltgd?.[0]?.END_DATE);
    const candidates = dateList.length ? dateList : fallbackLatest ? [fallbackLatest] : [];
    const selected = selectRecentHolderDates(candidates);
    const rowsByDate: Record<string, HolderRow[]> = {};
    for (const d of selected) {
      // 最新一期可直接用 PageAjax 里的 sdltgd（若日期一致）
      if (fallbackLatest === d && Array.isArray(ajax.sdltgd) && ajax.sdltgd.length) {
        rowsByDate[d] = ajax.sdltgd;
        continue;
      }
      const page = (await fetchJson(sdltgdUrl(code, d, viaProxy))) as SdltgdPayload;
      rowsByDate[d] = page.sdltgd ?? [];
    }
    return cacheSet(key, parseBankHoldingFromReports(selected, rowsByDate));
  } catch (err) {
    return {
      banksAdded: [],
      bankAddedCount: 0,
      changes: [],
      reportDatesChecked: [],
      detail: err instanceof Error ? err.message : "股东数据加载失败",
      error: err instanceof Error ? err.message : "股东数据加载失败",
    };
  }
}

/** 汇总挑股筛选 */
export async function fetchPickFilters(code: string, viaProxy: boolean): Promise<PickFilterResult> {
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
        error: "股票代码无效",
      },
      banks: {
        banksAdded: [],
        bankAddedCount: 0,
        changes: [],
        reportDatesChecked: [],
        detail: "股票代码无效",
        error: "股票代码无效",
      },
      detail: "股票代码无效",
      error: "股票代码无效",
    };
  }

  const key = `pick:${viaProxy ? "p" : "d"}:${trimmed}`;
  const cached = cacheGet<PickFilterResult>(key);
  if (cached) return cached;

  const [profit, banks] = await Promise.all([
    fetchProfitFilter(trimmed, viaProxy),
    fetchBankHoldingFilter(trimmed, viaProxy),
  ]);
  const gate = evaluatePickable(profit, banks);
  const errors = [profit.error, banks.error].filter(Boolean);
  const result: PickFilterResult = {
    code: trimmed,
    annualProfit: profit.annualProfit,
    quarterlyProfit: profit.quarterlyProfit,
    banksAdded: banks.banksAdded,
    bankAddedCount: banks.bankAddedCount,
    pickable: gate.pickable,
    profit,
    banks,
    detail: `${gate.detail}｜${profit.detail}｜${banks.detail}`,
    error: errors.length ? errors.join("；") : undefined,
  };
  return cacheSet(key, result);
}

/** 浏览器开发态：走 Vite 代理，避免跨域 */
export function fetchPickFiltersInBrowser(code: string): Promise<PickFilterResult> {
  return fetchPickFilters(code, true);
}

/** Node / Electron 主进程：直连东方财富 */
export function fetchPickFiltersDirect(code: string): Promise<PickFilterResult> {
  return fetchPickFilters(code, false);
}
