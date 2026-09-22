import type { StockInfo } from "./types";

/** 预设股票列表（A股示例） */
export const STOCKS: readonly StockInfo[] = [
  { code: "600519", name: "贵州茅台" },
  { code: "000001", name: "平安银行" },
  { code: "000651", name: "格力电器" },
  { code: "600036", name: "招商银行" },
  { code: "002594", name: "比亚迪" },
  { code: "300750", name: "宁德时代" },
  { code: "601318", name: "中国平安" },
  { code: "000858", name: "五粮液" },
  { code: "600276", name: "恒瑞医药" },
  { code: "002475", name: "立讯精密" },
  { code: "600030", name: "中信证券" },
  { code: "601888", name: "中国中车" },
] as const;

export function findStock(code: string): StockInfo | undefined {
  return STOCKS.find((s) => s.code === code);
}
