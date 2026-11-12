export interface SelfSimTrade {
  side: "buy" | "sell";
  day: string;
  price: number;
  shares: number;
  cost?: number;
  strategy?: string;
  /** 触发的判断标准（哪条规则命中），由账本生成方填写 */
  reason?: string;
}

export interface SelfSimBook {
  code: string;
  name: string;
  strategy_id: string;
  cash: number;
  shares: number;
  entry: number;
  last_close: number;
  realized_pnl: number;
  trades: SelfSimTrade[];
  today_action?: string;
  equity?: number;
  cum_pnl?: number;
  unrealized?: number;
}

export interface SelfSimLedgerFile {
  version: number;
  updated_at?: string;
  as_of?: string;
  principal_per_symbol?: number;
  books: Record<string, SelfSimBook>;
}
