/** 单根 K 线数据 */
export interface KLine {
  /** 日期：日线 YYYY-MM-DD；分钟线 YYYY-MM-DD HH:MM:SS */
  date: string;
  /** 开盘价 */
  open: number;
  /** 最高价 */
  high: number;
  /** 最低价 */
  low: number;
  /** 收盘价 */
  close: number;
  /** 成交量 */
  volume: number;
}

/** MACD 指标 */
export interface MacdData {
  date: string;
  dif: number;
  dea: number;
  macd: number;
}

/** KDJ 指标 */
export interface KdjData {
  date: string;
  k: number;
  d: number;
  j: number;
}

/** 合成的技术指标快照 */
export interface StockIndicators {
  klines: KLine[];
  macd: MacdData[];
  kdj: KdjData[];
}

/** 支持的预设股票 */
export interface StockInfo {
  code: string;
  name: string;
}

/** 主进程拉到的日线。失败时带 error，K 线为空。 */
export interface StockDailyResult {
  code: string;
  name: string;
  klines: KLine[];
  error?: string;
}

/** K 线周期：日 / 周 / 月 / 15分钟 */
export type ChartPeriod = "day" | "week" | "month" | "m15";

/** 持仓：成本价（元）和股数。 */
export interface StockHolding {
  code: string;
  cost: number;
  shares: number;
}
