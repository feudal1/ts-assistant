/** 单根 K 线数据 */
export interface KLine {
  /** 日期，格式 YYYY-MM-DD */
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
