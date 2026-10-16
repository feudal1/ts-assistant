/**
 * 大资金动向：选股时查最近有没有「大客户大手笔买入」。
 * 数据来源（免费公开接口，无需 key）：
 *  - 东方财富 datacenter：龙虎榜 RPT_DAILYBILLBOARD_DETAILSNEW（机构/游资席位上榜，
 *    EXPLAIN 形如「1家机构买入，成功率52%」）、大宗交易 RPT_DATA_BLOCKTRADE（买卖营业部、溢价率）
 *  - 新浪财经：历史每日资金流 MoneyFlow.ssl_qsfx_lscjfb（r0 超大单 / r1 大单，主力净额 = r0_net + r1_net）。
 *    东财 push2his 历史资金流只认真服务 IPv6 + 类 curl 客户端、掐断一切 Node 出站连接，故用新浪。
 *
 * 「有大手笔买入」判定（近 60 天窗口，任意一条即算）：
 *  1) 龙虎榜上榜且当日净买额 > 0；
 *  2) 大宗交易平价/溢价成交（折价接盘多为股东减持，不算看多信号）；
 *  3) 近 20 日主力资金净流入 > 0（窗口放宽到 4 周，捕捉「9/30 那种一周前的大流入」）。
 * 明细全部返回供 UI 展示，数字透明、结论只做提示。注意主力分档口径新浪与东财不同，看方向即可。
 */

export const BIG_MONEY_WINDOW_DAYS = 60;

export interface LhbRow {
  tradeDate: string;
  changeRate: number | null;
  /** 龙虎榜净买额（元） */
  netAmt: number | null;
  buyAmt: number | null;
  sellAmt: number | null;
  /** 例：「1家机构买入，成功率52.02%」 */
  explain: string;
  /** 上榜原因 */
  reason: string;
  /** 上榜次日 / 5日涨幅（%） */
  d1Chg: number | null;
  d5Chg: number | null;
}

export interface BlockTradeRow {
  tradeDate: string;
  dealPrice: number | null;
  /** 溢价率（小数，-0.095 = 折价 9.5%） */
  premiumRatio: number | null;
  /** 成交量（股） */
  dealVolume: number | null;
  /** 成交额（元） */
  dealAmt: number | null;
  buyerName: string;
  sellerName: string;
}

/** 按日主力资金流（主力净额 = 超大单 + 大单，新浪口径） */
export interface FundFlowDay {
  date: string;
  mainIn: number;
  bigIn: number;
  hugeIn: number;
  close: number | null;
  changeRate: number | null;
}

export interface BigMoneyResult {
  code: string;
  lhb: LhbRow[];
  blockTrades: BlockTradeRow[];
  /** 最近 30 天按日资金流（升序） */
  flows: FundFlowDay[];
  /** 近 60 天龙虎榜净买额合计（元）；无上榜记录为 0 */
  lhbNet60d: number;
  /** 近 60 天大宗成交额合计；其中平价/溢价部分单独算 */
  blockAmt60d: number;
  blockPremiumAmt60d: number;
  mainIn5d: number | null;
  mainIn20d: number | null;
  bigBuySignal: boolean;
  summary: string;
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
export function clearBigMoneyCache(): void {
  cache.clear();
}

function datacenterQuery(reportName: string, filter: string, pageSize: number): string {
  return [
    "sortColumns=TRADE_DATE",
    "sortTypes=-1",
    `pageSize=${pageSize}`,
    "pageNumber=1",
    `reportName=${reportName}`,
    "columns=ALL",
    `filter=${encodeURIComponent(filter)}`,
  ].join("&");
}

export function lhbUrl(code: string, viaProxy: boolean): string {
  const q = datacenterQuery("RPT_DAILYBILLBOARD_DETAILSNEW", `(SECURITY_CODE="${code}")`, 8);
  if (viaProxy) return `/api/stock-lhb?${q}`;
  return `https://datacenter-web.eastmoney.com/api/data/v1/get?${q}`;
}

export function blockTradeUrl(code: string, viaProxy: boolean): string {
  const q = datacenterQuery("RPT_DATA_BLOCKTRADE", `(SECURITY_CODE="${code}")`, 8);
  if (viaProxy) return `/api/stock-dzjy?${q}`;
  return `https://datacenter-web.eastmoney.com/api/data/v1/get?${q}`;
}

/** 新浪股票代码带市场前缀：sz / sh / bj */
export function sinaDaima(code: string): string {
  if (code.startsWith("6") || code.startsWith("9")) return `sh${code}`;
  if (code.startsWith("4") || code.startsWith("8")) return `bj${code}`;
  return `sz${code}`;
}

/** 历史每日资金流（新浪，近 30 个交易日，降序返回） */
export function fundFlowUrl(code: string, viaProxy: boolean): string {
  const q = `page=1&num=30&sort=opendate&asc=0&daima=${encodeURIComponent(sinaDaima(code))}`;
  if (viaProxy) return `/api/stock-fflow?${q}`;
  return `https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_qsfx_lscjfb?${q}`;
}

function ymd(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  const m = String(raw).match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : "";
}

function num(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export function daysAgo(date: string): number {
  const t = Date.parse(`${date}T00:00:00+08:00`);
  if (!Number.isFinite(t)) return Number.POSITIVE_INFINITY;
  const today = new Date();
  const t0 = Date.parse(
    `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}T00:00:00+08:00`,
  );
  return Math.round((t0 - t) / 86_400_000);
}

/** 元 → 「3.23亿 / 1501万 / -3634.9万」；null 返回 "—" */
export function fmtAmt(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (abs >= 1e8) return `${sign}${(abs / 1e8).toFixed(2)}亿`;
  if (abs >= 1e4) return `${sign}${(abs / 1e4).toFixed(abs >= 1e7 ? 0 : 1)}万`;
  return `${sign}${abs.toFixed(0)}`;
}

type DatacenterPayload = {
  result?: { data?: Array<Record<string, unknown>> } | null;
  message?: string;
};

/** 解析龙虎榜个股上榜记录（按日期倒序） */
export function parseLhbRows(body: unknown): LhbRow[] {
  const payload = body as DatacenterPayload;
  const rows = Array.isArray(payload?.result?.data) ? payload.result.data : [];
  return rows
    .map((r) => ({
      tradeDate: ymd(r.TRADE_DATE),
      changeRate: num(r.CHANGE_RATE),
      netAmt: num(r.BILLBOARD_NET_AMT),
      buyAmt: num(r.BILLBOARD_BUY_AMT),
      sellAmt: num(r.BILLBOARD_SELL_AMT),
      explain: String(r.EXPLAIN ?? "").trim(),
      reason: String(r.EXPLANATION ?? "").trim(),
      d1Chg: num(r.D1_CLOSE_ADJCHRATE),
      d5Chg: num(r.D5_CLOSE_ADJCHRATE),
    }))
    .filter((r) => r.tradeDate);
}

/** 解析大宗交易明细（按日期倒序） */
export function parseBlockTradeRows(body: unknown): BlockTradeRow[] {
  const payload = body as DatacenterPayload;
  const rows = Array.isArray(payload?.result?.data) ? payload.result.data : [];
  return rows
    .map((r) => ({
      tradeDate: ymd(r.TRADE_DATE),
      dealPrice: num(r.DEAL_PRICE),
      premiumRatio: num(r.PREMIUM_RATIO),
      dealVolume: num(r.DEAL_VOLUME),
      dealAmt: num(r.DEAL_AMT),
      buyerName: String(r.BUYER_NAME ?? "").trim(),
      sellerName: String(r.SELLER_NAME ?? "").trim(),
    }))
    .filter((r) => r.tradeDate);
}

/**
 * 解析新浪历史资金流：r0_net 超大单净额、r1_net 大单净额（元），
 * 主力净额 = r0_net + r1_net。接口按日期降序，这里翻成升序返回。
 */
export function parseFundFlowHistory(body: unknown): FundFlowDay[] {
  const rows = Array.isArray(body) ? (body as Array<Record<string, unknown>>) : [];
  const out: FundFlowDay[] = [];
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
      changeRate: ratio !== null ? ratio * 100 : null,
    });
  }
  return out.reverse();
}

/** 取 flows（升序）末尾 N 天主力净流入合计；无数据为 null */
export function sumMainIn(flows: FundFlowDay[], lastN: number): number | null {
  if (flows.length === 0) return null;
  return flows.slice(-lastN).reduce((sum, f) => sum + f.mainIn, 0);
}

/** 汇总判定：近 60 天有没有大客户大手笔买入 */
export function evaluateBigMoney(code: string, lhb: LhbRow[], trades: BlockTradeRow[], flows: FundFlowDay[]): BigMoneyResult {
  const lhbRecent = lhb.filter((r) => daysAgo(r.tradeDate) <= BIG_MONEY_WINDOW_DAYS);
  const lhbNet60d = lhbRecent.reduce((sum, r) => sum + (r.netAmt ?? 0), 0);
  const tradesRecent = trades.filter((r) => daysAgo(r.tradeDate) <= BIG_MONEY_WINDOW_DAYS);
  const blockAmt60d = tradesRecent.reduce((sum, r) => sum + (r.dealAmt ?? 0), 0);
  const blockPremiumAmt60d = tradesRecent
    .filter((r) => (r.premiumRatio ?? -1) >= 0)
    .reduce((sum, r) => sum + (r.dealAmt ?? 0), 0);
  const mainIn5d = sumMainIn(flows, 5);
  const mainIn20d = sumMainIn(flows, 20);

  const lhbHit = lhbNet60d > 0;
  const blockHit = blockPremiumAmt60d > 0;
  const flowHit = (mainIn20d ?? 0) > 0;
  const bigBuySignal = lhbHit || blockHit || flowHit;

  const bits: string[] = [];
  if (lhbRecent.length) {
    bits.push(`近${BIG_MONEY_WINDOW_DAYS}天龙虎榜上榜${lhbRecent.length}次、净买${fmtAmt(lhbNet60d)}`);
  } else {
    bits.push(`近${BIG_MONEY_WINDOW_DAYS}天无龙虎榜记录${lhb.length ? `（最近一次 ${lhb[0].tradeDate}）` : ""}`);
  }
  if (tradesRecent.length) {
    bits.push(
      `大宗交易${tradesRecent.length}笔共${fmtAmt(blockAmt60d)}${blockPremiumAmt60d > 0 ? `（平价/溢价${fmtAmt(blockPremiumAmt60d)}）` : "（全部折价）"}`,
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
    summary: bigBuySignal
      ? `有大客户大手笔买入迹象：${why.join("、")}`
      : "近期未见大手笔买入信号（三大来源均无净买入）",
  };
}

const FETCH_HEADERS: Record<string, string> = {
  "User-Agent": "Mozilla/5.0",
  Referer: "https://data.eastmoney.com/",
};

const SINA_FETCH_HEADERS: Record<string, string> = {
  "User-Agent": "Mozilla/5.0",
  Referer: "https://finance.sina.com.cn/",
};

async function fetchJson(url: string, headers: Record<string, string> = FETCH_HEADERS): Promise<unknown> {
  const resp = await fetch(url, { headers });
  if (!resp.ok) throw new Error(`接口返回 ${resp.status}`);
  return resp.json();
}

async function fetchBigMoney(code: string, viaProxy: boolean): Promise<BigMoneyResult> {
  const trimmed = code.trim();
  if (!/^\d{6}$/.test(trimmed)) {
    return {
      ...evaluateBigMoney(trimmed, [], [], []),
      summary: "股票代码无效",
      error: "股票代码无效",
    };
  }
  const key = `bigmoney:${viaProxy ? "p" : "d"}:${trimmed}`;
  const cached = cacheGet<BigMoneyResult>(key);
  if (cached) return cached;

  const [lhbBody, tradeBody, flowBody] = await Promise.all([
    fetchJson(lhbUrl(trimmed, viaProxy)).catch(() => null),
    fetchJson(blockTradeUrl(trimmed, viaProxy)).catch(() => null),
    fetchJson(fundFlowUrl(trimmed, viaProxy), SINA_FETCH_HEADERS).catch(() => null),
  ]);
  const lhb = lhbBody ? parseLhbRows(lhbBody) : [];
  const trades = tradeBody ? parseBlockTradeRows(tradeBody) : [];
  const flows = flowBody ? parseFundFlowHistory(flowBody) : [];
  const result = evaluateBigMoney(trimmed, lhb, trades, flows);
  if (!lhbBody || !tradeBody || !flowBody) {
    const failed: string[] = [];
    if (!lhbBody) failed.push("龙虎榜");
    if (!tradeBody) failed.push("大宗交易");
    if (!flowBody) failed.push("资金流");
    result.error = `${failed.join("、")}数据加载失败`;
  }
  return cacheSet(key, result);
}

/** 浏览器开发态：走 Vite 代理，避免跨域 */
export function fetchBigMoneyInBrowser(code: string): Promise<BigMoneyResult> {
  return fetchBigMoney(code, true);
}

/** Node / Electron 主进程：直连东方财富 */
export function fetchBigMoneyDirect(code: string): Promise<BigMoneyResult> {
  return fetchBigMoney(code, false);
}
