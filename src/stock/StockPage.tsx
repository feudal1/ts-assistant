import { useEffect, useMemo, useState, type FormEvent } from "react";
import { loadCustomStocks, loadHoldings, saveCustomStocks, saveHoldings } from "./stocks";
import type { ChartPeriod, KLine, StockHolding, StockInfo } from "./types";
import { aggregateKLines, calcMacd, calcKdj } from "./calc";
import { analyzeAnalysis2, recentAnalysis2Signals } from "./analysis2";
import { markToMarket, type PaperLedger } from "./paper";
import paperLedgerJson from "./paper-000157.json";
import { fetchSelfSimLedger, selfSimAllTrades, selfSimBooks, selfSimLedger as bundledSelfSimLedger, selfSimMarkersForCode } from "./selfSim";
import {
  fetchStockExperience,
  putStockExperience,
  todayLocalDate,
  type StockExperienceItem,
} from "./experience";
import {
  fetchPickFiltersInBrowser,
  type PickFilterResult,
} from "./pickFilters";
import {
  daysAgo as bigMoneyDaysAgo,
  fetchBigMoneyInBrowser,
  fmtAmt,
  type BigMoneyResult,
} from "./bigMoney";
import { getElectronApi } from "../electronApi";
import { fetchStockDailyInBrowser, fetchStockMinuteInBrowser } from "./quote";
import KLineChart from "./KLineChart";
import "./stock.css";

export default function StockPage() {
  const [stocks, setStocks] = useState<StockInfo[]>(() => loadCustomStocks());
  const [selectedCode, setSelectedCode] = useState<string>(() => loadCustomStocks()[0]?.code ?? "");
  const [period, setPeriod] = useState<ChartPeriod>("day");
  const [selfSimLedger, setSelfSimLedger] = useState(bundledSelfSimLedger);
  const [zoom, setZoom] = useState(120);
  const [adding, setAdding] = useState(false);
  const [draftCode, setDraftCode] = useState("");
  const [draftName, setDraftName] = useState("");
  const [addError, setAddError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [daily, setDaily] = useState<KLine[]>([]);
  const [minute, setMinute] = useState<KLine[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [holdings, setHoldings] = useState<StockHolding[]>(() => loadHoldings());
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [costDraft, setCostDraft] = useState("");
  const [sharesDraft, setSharesDraft] = useState("");
  const [holdingError, setHoldingError] = useState("");
  const [holdingOpen, setHoldingOpen] = useState(false);
  const [holdingPanel, setHoldingPanel] = useState<"write" | "list">("list");
  const paperLedger = paperLedgerJson as PaperLedger;
  const [paperClose, setPaperClose] = useState<number | null>(null);
  const [paperCloseDate, setPaperCloseDate] = useState("");
  const [pickFilter, setPickFilter] = useState<PickFilterResult | null>(null);
  const [pickLoading, setPickLoading] = useState(false);
  const [pickError, setPickError] = useState("");
  const [bigMoney, setBigMoney] = useState<BigMoneyResult | null>(null);
  const [bigMoneyLoading, setBigMoneyLoading] = useState(false);
  const [bigMoneyError, setBigMoneyError] = useState("");
  const [expOpen, setExpOpen] = useState(false);
  const [expPanel, setExpPanel] = useState<"write" | "list">("list");
  const [expItems, setExpItems] = useState<StockExperienceItem[]>([]);
  const [expLoading, setExpLoading] = useState(false);
  const [expError, setExpError] = useState("");
  const [expTitleDraft, setExpTitleDraft] = useState("");
  const [expContentDraft, setExpContentDraft] = useState("");
  const [expTagsDraft, setExpTagsDraft] = useState("");
  const [expFormError, setExpFormError] = useState("");
  const [expSaving, setExpSaving] = useState(false);
  useEffect(() => {
    if (selectedCode === paperLedger.code && daily.length > 0) {
      const last = daily[daily.length - 1];
      setPaperClose(last.close);
      setPaperCloseDate(last.date);
    }
  }, [selectedCode, daily, paperLedger.code]);
  useEffect(() => {
    if (selectedCode === paperLedger.code) return;
    const load = getElectronApi()?.fetchStockDaily ?? fetchStockDailyInBrowser;
    let cancelled = false;
    load(paperLedger.code, paperLedger.name).then((result) => {
      if (cancelled) return;
      const last = result.klines.at(-1);
      if (!last) return;
      setPaperClose(last.close);
      setPaperCloseDate(last.date);
    }).catch(() => {
      if (!cancelled) {
        setPaperClose(null);
        setPaperCloseDate("");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedCode, paperLedger.code, paperLedger.name]);
  useEffect(() => {
    const code = selectedCode;
    if (!code) {
      setDaily([]);
      setLoadError("");
      setLoading(false);
      return;
    }
    const load = getElectronApi()?.fetchStockDaily ?? fetchStockDailyInBrowser;
    let cancelled = false;
    // 15分图由分钟线 effect 管 loading，避免日线回来把转圈关掉
    if (period !== "m15") {
      setLoading(true);
      setLoadError("");
    }
    load(code).then((result) => {
      if (cancelled) return;
      setDaily(result.klines);
      if (period !== "m15") setLoadError(result.error ?? "");
      const price = result.klines.at(-1)?.close;
      if (price !== undefined && period !== "m15") setPrices((prev) => ({ ...prev, [code]: price }));
      const quotedName = result.name.trim();
      if (!quotedName || quotedName === code || result.klines.length === 0) return;
      setStocks((prev) => {
        const current = prev.find((s) => s.code === code);
        if (!current || current.name === quotedName) return prev;
        const next = prev.map((s) => (s.code === code ? { ...s, name: quotedName } : s));
        saveCustomStocks(next);
        return next;
      });
    }).catch((err: unknown) => {
      if (cancelled) return;
      setDaily([]);
      if (period !== "m15") setLoadError(err instanceof Error ? err.message : "行情加载失败");
    }).finally(() => {
      if (!cancelled && period !== "m15") setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedCode, period]);

  useEffect(() => {
    const code = selectedCode;
    if (!code || period !== "m15") {
      if (period !== "m15") setMinute([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    const loadMinute = getElectronApi()?.fetchStockMinute
      ? getElectronApi()!.fetchStockMinute(code, 15)
      : fetchStockMinuteInBrowser(code, 15);
    loadMinute.then((result) => {
      if (cancelled) return;
      setMinute(result.klines);
      setLoadError(result.error ?? "");
      const price = result.klines.at(-1)?.close;
      if (price !== undefined) setPrices((prev) => ({ ...prev, [code]: price }));
    }).catch((err: unknown) => {
      if (cancelled) return;
      setMinute([]);
      setLoadError(err instanceof Error ? err.message : "分钟线加载失败");
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedCode, period]);
  useEffect(() => {
    const code = selectedCode;
    if (!code) {
      setPickFilter(null);
      setPickError("");
      setPickLoading(false);
      return;
    }
    const load = getElectronApi()?.fetchStockPickFilters ?? fetchPickFiltersInBrowser;
    let cancelled = false;
    setPickLoading(true);
    setPickError("");
    load(code).then((result) => {
      if (cancelled) return;
      setPickFilter(result);
      setPickError(result.error ?? "");
    }).catch((err: unknown) => {
      if (cancelled) return;
      setPickFilter(null);
      setPickError(err instanceof Error ? err.message : "挑股筛选加载失败");
    }).finally(() => {
      if (!cancelled) setPickLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedCode]);
  useEffect(() => {
    const code = selectedCode;
    if (!code) {
      setBigMoney(null);
      setBigMoneyError("");
      setBigMoneyLoading(false);
      return;
    }
    const load = getElectronApi()?.fetchStockBigMoney ?? fetchBigMoneyInBrowser;
    let cancelled = false;
    setBigMoneyLoading(true);
    setBigMoneyError("");
    load(code).then((result) => {
      if (cancelled) return;
      setBigMoney(result);
      setBigMoneyError(result.error ?? "");
    }).catch((err: unknown) => {
      if (cancelled) return;
      setBigMoney(null);
      setBigMoneyError(err instanceof Error ? err.message : "大资金动向加载失败");
    }).finally(() => {
      if (!cancelled) setBigMoneyLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedCode]);
  useEffect(() => {
    if (!holdingOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setHoldingOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [holdingOpen]);
  useEffect(() => {
    if (!expOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setExpOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expOpen]);
  useEffect(() => {
    if (!expOpen) return;
    let cancelled = false;
    setExpLoading(true);
    setExpError("");
    fetchStockExperience().then(({ items, error }) => {
      if (cancelled) return;
      setExpItems(items);
      setExpError(error);
    }).finally(() => {
      if (!cancelled) setExpLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [expOpen]);
  useEffect(() => {
    const current = holdings.find((h) => h.code === selectedCode);
    setCostDraft(current ? String(current.cost) : "");
    setSharesDraft(current ? String(current.shares) : "");
    setHoldingError("");
  }, [selectedCode, holdings]);
  const heldCodes = useMemo(() => holdings.map((h) => h.code).join(","), [holdings]);
  useEffect(() => {
    const codes = heldCodes.split(",").filter((code) => code && code !== selectedCode);
    if (codes.length === 0) return;
    const load = getElectronApi()?.fetchStockDaily ?? fetchStockDailyInBrowser;
    let cancelled = false;
    Promise.all(codes.map((code) => load(code).catch(() => null))).then((results) => {
      if (cancelled) return;
      setPrices((prev) => {
        const next = { ...prev };
        results.forEach((result, i) => {
          const price = result?.klines.at(-1)?.close;
          if (price !== undefined) next[codes[i]] = price;
        });
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [heldCodes, selectedCode]);
  const klines = useMemo(() => (period === "m15" ? minute : aggregateKLines(daily, period)), [daily, minute, period]);
  const shown = Math.min(Math.max(zoom, 20), Math.max(klines.length, 20));
  const zoomLabel = klines.length > 0
    ? `${klines[Math.max(0, klines.length - shown)].date} 至 ${klines[klines.length - 1].date}`
    : "";
  const macd = useMemo(() => calcMacd(klines), [klines]);
  const kdj = useMemo(() => calcKdj(klines), [klines]);
  // 信号一律用日线指标，与当前图周期无关
  const dailyMacd = useMemo(() => calcMacd(daily), [daily]);
  const dailyKdj = useMemo(() => calcKdj(daily), [daily]);
  const analysis2Signals = useMemo(
    () => analyzeAnalysis2(dailyMacd, dailyKdj),
    [dailyMacd, dailyKdj],
  );
  const analysis2Recent = useMemo(
    () => recentAnalysis2Signals(analysis2Signals, 12),
    [analysis2Signals],
  );
  const analysis2Latest = analysis2Recent[0];
  const paperMtm = paperClose !== null ? markToMarket(paperLedger, paperClose) : null;
  const paperTrades = paperLedger.trades.slice(-8).reverse();
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const next = await fetchSelfSimLedger();
        if (!cancelled) setSelfSimLedger(next);
      } catch {
        // keep the bundled copy already on screen
      }
    };
    void load();
    const onVis = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);
  const selfSimBooksList = useMemo(() => selfSimBooks(selfSimLedger), [selfSimLedger]);
  const selfSimTrades = useMemo(() => selfSimAllTrades(selfSimLedger), [selfSimLedger]);
  const selfSimMarkers = useMemo(
    () => (selectedCode ? selfSimMarkersForCode(selectedCode, selfSimLedger, period) : []),
    [selectedCode, period, selfSimLedger],
  );
  const selfSimTotalPnl = selfSimBooksList.reduce((s, b) => s + (b.cum_pnl ?? 0), 0);
  const latest = klines[klines.length - 1];
  const prev = klines[klines.length - 2];
  const change = latest && prev ? latest.close - prev.close : 0;
  const changePercent = latest && prev && prev.close !== 0 ? (change / prev.close) * 100 : 0;
  const lastMacd = macd[macd.length - 1];
  const lastKdj = kdj[kdj.length - 1];
  const holdingRows = holdings.flatMap((h) => {
    const stock = stocks.find((s) => s.code === h.code);
    const price = prices[h.code];
    if (!stock || price === undefined) return [];
    const profit = (price - h.cost) * h.shares;
    return [{ ...h, name: stock.name, price, profit, percent: (price - h.cost) / h.cost * 100 }];
  });
  const totalProfit = holdingRows.reduce((sum, row) => sum + row.profit, 0);

  function daysAgoLabel(date: string): string {
    const d = bigMoneyDaysAgo(date);
    if (!Number.isFinite(d) || d < 0) return "";
    if (d === 0) return "（今天）";
    if (d === 1) return "（昨天）";
    return `（${d}天前）`;
  }

  function cancelAdd() {
    setAdding(false);
    setDraftCode("");
    setDraftName("");
    setAddError("");
  }

  async function submitAdd(event: FormEvent) {
    event.preventDefault();
    const code = draftCode.trim();
    const name = draftName.trim() || code;
    if (!/^\d{6}$/.test(code)) {
      setAddError("请填写 6 位股票代码");
      return;
    }
    if (stocks.some((s) => s.code === code)) {
      setAddError("这只股票已在栏里");
      return;
    }
    const load = getElectronApi()?.fetchStockDaily ?? fetchStockDailyInBrowser;
    setSubmitting(true);
    setAddError("");
    try {
      const result = await load(code, name);
      if (result.error || result.klines.length === 0) {
        setAddError(result.error || "没有查到这只股票的行情");
        return;
      }
      const next = [...stocks, { code, name: result.name || name }];
      setStocks(next);
      saveCustomStocks(next);
      setDaily(result.klines);
      setLoadError("");
      setSelectedCode(code);
      cancelAdd();
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "行情加载失败");
    } finally {
      setSubmitting(false);
    }
  }

  function removeStock(code: string) {
    const next = stocks.filter((s) => s.code !== code);
    setStocks(next);
    try {
      saveCustomStocks(next);
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "本地存储失败");
    }
    if (selectedCode === code) setSelectedCode(next[0]?.code ?? "");
    clearHolding(code);
  }

  function saveHolding(event: FormEvent) {
    event.preventDefault();
    const cost = Number(costDraft);
    const shares = Number(sharesDraft);
    if (!Number.isFinite(cost) || cost <= 0) {
      setHoldingError("请填写买入价");
      return;
    }
    if (!Number.isInteger(shares) || shares <= 0) {
      setHoldingError("股数要是正整数");
      return;
    }
    if (!selectedCode) {
      setHoldingError("先添加一只股票");
      return;
    }
    const next = [...holdings.filter((h) => h.code !== selectedCode), { code: selectedCode, cost, shares }];
    setHoldings(next);
    saveHoldings(next);
    setHoldingError("");
  }

  function clearHolding(code: string) {
    const next = holdings.filter((h) => h.code !== code);
    if (next.length === holdings.length) return;
    setHoldings(next);
    saveHoldings(next);
  }

  async function submitExperience(event: FormEvent) {
    event.preventDefault();
    const title = expTitleDraft.trim();
    const content = expContentDraft.trim();
    if (!title) {
      setExpFormError("填一下标题");
      return;
    }
    if (!content) {
      setExpFormError("填一下内容");
      return;
    }
    const tags = expTagsDraft.split(/[,,、\s]+/).map((t) => t.trim()).filter(Boolean);
    const item: StockExperienceItem = {
      id: `exp-${Date.now()}`,
      date: todayLocalDate(),
      title,
      content,
      tags,
    };
    setExpSaving(true);
    setExpFormError("");
    const next = [item, ...expItems];
    const error = await putStockExperience(next);
    setExpSaving(false);
    if (error) {
      setExpFormError(error);
      return;
    }
    setExpItems(next);
    setExpTitleDraft("");
    setExpContentDraft("");
    setExpTagsDraft("");
    setExpPanel("list");
  }

  async function removeExperience(id: string) {
    const next = expItems.filter((it) => it.id !== id);
    if (next.length === expItems.length) return;
    setExpError("");
    const error = await putStockExperience(next);
    if (error) {
      setExpError(error);
      return;
    }
    setExpItems(next);
  }

  return (
    <div className="stock-page">
      <header className="stock-header">
        <h2>股票行情</h2>
        <button
          type="button"
          className={`stock-tab stock-holding-btn ${holdingOpen ? "active" : ""} ${holdingRows.length > 0 ? (totalProfit >= 0 ? "up" : "down") : ""}`}
          onClick={() => {
            setHoldingPanel("list");
            setHoldingOpen(true);
          }}
        >
          持仓{holdingRows.length > 0
            ? ` ${holdingRows.length}只 ${totalProfit >= 0 ? "+" : ""}${totalProfit.toFixed(2)}`
            : ""}
        </button>
        <button
          type="button"
          className={`stock-tab stock-holding-btn ${expOpen ? "active" : ""}`}
          onClick={() => {
            setExpPanel("list");
            setExpOpen(true);
          }}
        >
          经验{expItems.length > 0 ? ` ${expItems.length}` : ""}
        </button>
        <div className="stock-selector">
          {stocks.map((s) => (
            <span key={s.code} className={`stock-tab-wrap ${selectedCode === s.code ? "active" : ""}`}>
              <button
                type="button"
                className={`stock-tab ${selectedCode === s.code ? "active" : ""}`}
                onClick={() => setSelectedCode(s.code)}
              >
                {s.code} {s.name}
              </button>
              <button
                type="button"
                className="stock-tab-remove"
                aria-label={`删除 ${s.name}`}
                onClick={() => removeStock(s.code)}
              >
                ×
              </button>
            </span>
          ))}
          {adding ? (
            <form className="stock-add-form" onSubmit={submitAdd}>
              <input
                className="stock-add-input"
                value={draftCode}
                onChange={(e) => {
                  setDraftCode(e.target.value);
                  setAddError("");
                }}
                placeholder="代码"
                aria-label="股票代码"
                autoFocus
              />
              <input
                className="stock-add-input"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder="名称"
                aria-label="股票名称"
              />
              <button type="submit" className="stock-tab stock-add-confirm" disabled={submitting}>
                {submitting ? "加载中" : "确定"}
              </button>
              <button type="button" className="stock-tab" onClick={cancelAdd}>
                取消
              </button>
              {addError ? <span className="stock-add-error">{addError}</span> : null}
            </form>
          ) : (
            <button type="button" className="stock-tab stock-add" onClick={() => setAdding(true)}>
              + 添加
            </button>
          )}
        </div>
      </header>
      <section className="stock-summary">
        <div className="summary-item">
          <span className="label">最新价</span>
          <span className="value">{latest?.close.toFixed(2) ?? "-"}</span>
        </div>
        <div className="summary-item">
          <span className="label">涨跌</span>
          <span className={`value ${change >= 0 ? "up" : "down"}`}>
            {change >= 0 ? "+" : ""}{change.toFixed(2)}（{changePercent >= 0 ? "+" : ""}{changePercent.toFixed(2)}%）
          </span>
        </div>
        <div className="summary-item">
          <span className="label">最高 / 最低</span>
          <span className="value">{latest ? `${latest.high.toFixed(2)} / ${latest.low.toFixed(2)}` : "-"}</span>
        </div>
        <div className="summary-item">
          <span className="label">成交量</span>
          <span className="value">{latest ? `${(latest.volume / 10000).toFixed(0)}万` : "-"}</span>
        </div>
        {lastMacd && (
          <div className="summary-item">
            <span className="label">DIF / DEA / MACD</span>
            <span className="value">{lastMacd.dif.toFixed(3)} / {lastMacd.dea.toFixed(3)} / {lastMacd.macd.toFixed(3)}</span>
          </div>
        )}
        {lastKdj && (
          <div className="summary-item">
            <span className="label">KDJ</span>
            <span className="value">K={lastKdj.k.toFixed(2)} / D={lastKdj.d.toFixed(2)} / {lastKdj.j.toFixed(2)}</span>
          </div>
        )}
      </section>
      {holdingOpen ? (
        <div className="stock-modal-backdrop" onClick={() => setHoldingOpen(false)}>
          <section
            className="stock-modal"
            role="dialog"
            aria-modal="true"
            aria-label="持仓"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="stock-modal-head">
              <div className="stock-holding-tabs" role="tablist" aria-label="持仓">
                <button
                  type="button"
                  role="tab"
                  aria-selected={holdingPanel === "write"}
                  className={`stock-tab ${holdingPanel === "write" ? "active" : ""}`}
                  onClick={() => setHoldingPanel("write")}
                >
                  写入
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={holdingPanel === "list"}
                  className={`stock-tab ${holdingPanel === "list" ? "active" : ""}`}
                  onClick={() => setHoldingPanel("list")}
                >
                  持有{holdingRows.length > 0 ? ` ${holdingRows.length}` : ""}
                </button>
              </div>
              <button type="button" className="stock-tab" onClick={() => setHoldingOpen(false)}>
                关闭
              </button>
            </div>
            {holdingPanel === "write" ? (
              <form className="stock-holding-form" onSubmit={saveHolding}>
                <span className="stock-holding-target">{selectedCode} {stocks.find((s) => s.code === selectedCode)?.name}</span>
                <label>
                  买入价
                  <input
                    className="stock-add-input"
                    value={costDraft}
                    onChange={(e) => {
                      setCostDraft(e.target.value);
                      setHoldingError("");
                    }}
                    inputMode="decimal"
                    placeholder="6.1851"
                    aria-label="买入价"
                  />
                </label>
                <label>
                  股数
                  <input
                    className="stock-add-input"
                    value={sharesDraft}
                    onChange={(e) => {
                      setSharesDraft(e.target.value);
                      setHoldingError("");
                    }}
                    inputMode="numeric"
                    placeholder="100"
                    aria-label="股数"
                  />
                </label>
                <button type="submit" className="stock-tab stock-add-confirm">保存</button>
                {holdingError ? <span className="stock-add-error">{holdingError}</span> : null}
              </form>
            ) : holdingRows.length > 0 ? (
              <div className="stock-holding-list">
                {holdingRows.map((row) => (
                  <div key={row.code} className={`holding-row ${selectedCode === row.code ? "active" : ""}`}>
                    <button
                      type="button"
                      className="holding-row-main"
                      onClick={() => setSelectedCode(row.code)}
                    >
                      <span>{row.code} {row.name}</span>
                      <span>{row.shares}股 · 成本 {row.cost.toFixed(4)} · 现价 {row.price.toFixed(2)}</span>
                      <span className={row.profit >= 0 ? "up" : "down"}>
                        {row.profit >= 0 ? "+" : ""}{row.profit.toFixed(2)}（{row.percent >= 0 ? "+" : ""}{row.percent.toFixed(2)}%）
                      </span>
                    </button>
                    <button
                      type="button"
                      className="stock-tab holding-row-remove"
                      aria-label={`删除 ${row.name} 持仓`}
                      onClick={() => clearHolding(row.code)}
                    >
                      删除
                    </button>
                  </div>
                ))}
                <div className="holding-total">
                  <span>合计</span>
                  <span className={totalProfit >= 0 ? "up" : "down"}>
                    {totalProfit >= 0 ? "+" : ""}{totalProfit.toFixed(2)}
                  </span>
                </div>
              </div>
            ) : (
              <p className="stock-holding-empty">还没有持仓。切到「写入」填买入价和股数。</p>
            )}
          </section>
        </div>
      ) : null}
      {expOpen ? (
        <div className="stock-modal-backdrop" onClick={() => setExpOpen(false)}>
          <section
            className="stock-modal"
            role="dialog"
            aria-modal="true"
            aria-label="经验记录"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="stock-modal-head">
              <div className="stock-holding-tabs" role="tablist" aria-label="经验记录">
                <button
                  type="button"
                  role="tab"
                  aria-selected={expPanel === "write"}
                  className={`stock-tab ${expPanel === "write" ? "active" : ""}`}
                  onClick={() => setExpPanel("write")}
                >
                  写入
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={expPanel === "list"}
                  className={`stock-tab ${expPanel === "list" ? "active" : ""}`}
                  onClick={() => setExpPanel("list")}
                >
                  经验{expItems.length > 0 ? ` ${expItems.length}` : ""}
                </button>
              </div>
              <button type="button" className="stock-tab" onClick={() => setExpOpen(false)}>
                关闭
              </button>
            </div>
            {expPanel === "write" ? (
              <form className="stock-holding-form stock-exp-form" onSubmit={submitExperience}>
                <label>
                  标题
                  <input
                    className="stock-add-input stock-exp-wide"
                    value={expTitleDraft}
                    onChange={(e) => {
                      setExpTitleDraft(e.target.value);
                      setExpFormError("");
                    }}
                    placeholder="如：底背离是买入信号"
                    aria-label="经验标题"
                  />
                </label>
                <label>
                  内容
                  <textarea
                    className="stock-add-input stock-exp-content"
                    value={expContentDraft}
                    onChange={(e) => {
                      setExpContentDraft(e.target.value);
                      setExpFormError("");
                    }}
                    placeholder="什么情况下会涨/跌，看到什么信号怎么做…"
                    aria-label="经验内容"
                  />
                </label>
                <label>
                  标签
                  <input
                    className="stock-add-input stock-exp-wide"
                    value={expTagsDraft}
                    onChange={(e) => setExpTagsDraft(e.target.value)}
                    placeholder="MACD，买入（可选，逗号分隔）"
                    aria-label="经验标签"
                  />
                </label>
                <button type="submit" className="stock-tab stock-add-confirm" disabled={expSaving}>
                  {expSaving ? "保存中" : "保存"}
                </button>
                {expFormError ? <span className="stock-add-error">{expFormError}</span> : null}
              </form>
            ) : expLoading ? (
              <p className="stock-holding-empty">正在加载经验…</p>
            ) : expError ? (
              <p className="stock-holding-empty stock-status-error">{expError}</p>
            ) : expItems.length > 0 ? (
              <div className="stock-exp-list">
                {expItems.map((it) => (
                  <div key={it.id} className="holding-row">
                    <div className="stock-exp-main">
                      <span className="stock-exp-title">{it.title}</span>
                      <span className="stock-exp-date">
                        {it.date}
                        {it.tags.length > 0 ? ` · ${it.tags.join(" / ")}` : ""}
                      </span>
                      <span className="stock-exp-text">{it.content}</span>
                    </div>
                    <button
                      type="button"
                      className="stock-tab holding-row-remove"
                      aria-label={`删除 ${it.title}`}
                      onClick={() => removeExperience(it.id)}
                    >
                      删除
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="stock-holding-empty">还没有经验记录。切到「写入」记一条。</p>
            )}
          </section>
        </div>
      ) : null}
      <section className="stock-chart">
        <div className="period-bar" role="tablist" aria-label="K线周期">
          {([
            ["day", "日图"],
            ["m15", "15分"],
            ["week", "周图"],
            ["month", "月图"],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={period === id}
              className={`period-tab ${period === id ? "active" : ""}`}
              onClick={() => setPeriod(id)}
            >
              {label}
            </button>
          ))}
        </div>
        {klines.length > 1 ? (
          <label className="zoom-bar">
            <span>拉远</span>
            <input
              type="range"
              min={20}
              max={klines.length}
              step={1}
              value={klines.length + 20 - shown}
              aria-label="日期范围"
              aria-valuetext={zoomLabel}
              onChange={(e) => setZoom(klines.length + 20 - Number(e.target.value))}
            />
            <span>拉近</span>
            <span className="zoom-label">{zoomLabel}</span>
          </label>
        ) : null}
        {!selectedCode ? (
          <p className="stock-status">还没有股票，点「+ 添加」填 6 位代码。</p>
        ) : loading && daily.length === 0 ? (
          <p className="stock-status">正在加载行情…</p>
        ) : loadError && daily.length === 0 ? (
          <p className="stock-status stock-status-error">{loadError}</p>
        ) : (
          <KLineChart klines={klines} macd={macd} kdj={kdj} markers={selfSimMarkers} visibleCount={shown} />
        )}
      </section>
      <section className="stock-analysis2" aria-label="股票分析2">
        <div className="stock-analysis2-head">
          <h3>股票分析2</h3>
          <span className="stock-analysis2-note">基于日K（与上方日/周/月图周期无关）</span>
        </div>
        {!selectedCode ? (
          <p className="stock-analysis2-empty">添加股票后显示买卖信号。</p>
        ) : loading && daily.length === 0 ? (
          <p className="stock-analysis2-empty">正在计算信号…</p>
        ) : loadError && daily.length === 0 ? (
          <p className="stock-analysis2-empty">行情不可用，无法分析。</p>
        ) : analysis2Latest ? (
          <>
            <div className="stock-analysis2-latest">
              <span className="label">最新结论</span>
              <span className={`stock-analysis2-side ${analysis2Latest.side}`}>
                {analysis2Latest.side === "buy" ? "买入" : "卖出"}
              </span>
              <span className="stock-analysis2-rule">{analysis2Latest.ruleLabel}</span>
              <span className="stock-analysis2-date">{analysis2Latest.date}</span>
              <span className="stock-analysis2-detail">{analysis2Latest.detail}</span>
            </div>
            <ul className="stock-analysis2-list">
              {analysis2Recent.map((s) => (
                <li key={`${s.date}-${s.rule}`} className="stock-analysis2-item">
                  <span className={`stock-analysis2-side ${s.side}`}>
                    {s.side === "buy" ? "买" : "卖"}
                  </span>
                  <span className="date">{s.date}</span>
                  <span className="rule">{s.ruleLabel}</span>
                  <span className="detail">{s.detail}</span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="stock-analysis2-empty">
            日线已加载（{daily.length} 根），暂无符合规则的信号。
          </p>
        )}
      </section>
      <section className="stock-pick" aria-label="挑股筛选">
        <div className="stock-pick-head">
          <h3>挑股筛选</h3>
          <span className="stock-pick-note">年报/季报盈利 + 大银行（内地+香港）近期增持（东方财富）；金叉看 KDJ，不用均线</span>
        </div>
        {!selectedCode ? (
          <p className="stock-pick-empty">添加股票后显示筛选结果。</p>
        ) : pickLoading && !pickFilter ? (
          <p className="stock-pick-empty">正在加载财务与股东数据…</p>
        ) : pickError && !pickFilter ? (
          <p className="stock-pick-empty stock-status-error">{pickError}</p>
        ) : pickFilter ? (
          <>
            <div className="stock-pick-stats">
              <div className="summary-item">
                <span className="label">年报盈利</span>
                <span className={`value ${pickFilter.annualProfit === true ? "up" : pickFilter.annualProfit === false ? "down" : ""}`}>
                  {pickFilter.annualProfit === true ? "是" : pickFilter.annualProfit === false ? "否" : "未知"}
                  {pickFilter.profit.annual ? `（${pickFilter.profit.annual.reportDate}）` : ""}
                </span>
              </div>
              <div className="summary-item">
                <span className="label">季报盈利</span>
                <span className={`value ${pickFilter.quarterlyProfit === true ? "up" : pickFilter.quarterlyProfit === false ? "down" : ""}`}>
                  {pickFilter.quarterlyProfit === true ? "是" : pickFilter.quarterlyProfit === false ? "否" : "未知"}
                  {pickFilter.profit.quarterly ? `（${pickFilter.profit.quarterly.reportDate} ${pickFilter.profit.quarterly.reportType}）` : ""}
                </span>
              </div>
              <div className="summary-item">
                <span className="label">大银行近期增持</span>
                <span className={`value ${pickFilter.bankAddedCount > 0 ? "up" : ""}`}>
                  {pickFilter.bankAddedCount > 0 ? pickFilter.banksAdded.join("、") : "无"}
                </span>
              </div>
              <div className="summary-item">
                <span className="label">是否通过</span>
                <span className={`value ${pickFilter.pickable ? "up" : "down"}`}>
                  {pickFilter.pickable ? "通过" : "未通过"}
                </span>
              </div>
            </div>
            {pickError ? <p className="stock-pick-warn">{pickError}</p> : null}
            <p className="stock-pick-detail">{pickFilter.detail}</p>
          </>
        ) : (
          <p className="stock-pick-empty">暂无筛选数据。</p>
        )}
      </section>
      <section className="stock-bigmoney" aria-label="大资金动向">
        <div className="stock-bigmoney-head">
          <h3>大资金动向</h3>
          <span className="stock-bigmoney-note">最近有没有大客户大手笔买入：龙虎榜 / 大宗交易 / 主力资金（东方财富）</span>
        </div>
        {!selectedCode ? (
          <p className="stock-bigmoney-empty">添加股票后显示大资金动向。</p>
        ) : bigMoneyLoading && !bigMoney ? (
          <p className="stock-bigmoney-empty">正在加载龙虎榜、大宗交易与主力资金…</p>
        ) : bigMoneyError && !bigMoney ? (
          <p className="stock-bigmoney-empty stock-status-error">{bigMoneyError}</p>
        ) : bigMoney ? (
          <>
            <div className="stock-bigmoney-stats">
              <div className="summary-item">
                <span className="label">大手笔买入</span>
                <span className={`value ${bigMoney.bigBuySignal ? "up" : "down"}`}>
                  {bigMoney.bigBuySignal ? "有迹象" : "未见到"}
                </span>
              </div>
              <div className="summary-item">
                <span className="label">近5日主力净流入</span>
                <span className={`value ${(bigMoney.mainIn5d ?? 0) >= 0 ? "up" : "down"}`}>
                  {fmtAmt(bigMoney.mainIn5d)}
                </span>
              </div>
              <div className="summary-item">
                <span className="label">近20日主力净流入</span>
                <span className={`value ${(bigMoney.mainIn20d ?? 0) >= 0 ? "up" : "down"}`}>
                  {fmtAmt(bigMoney.mainIn20d)}
                </span>
              </div>
              <div className="summary-item">
                <span className="label">近60日龙虎榜净买</span>
                <span className={`value ${bigMoney.lhbNet60d > 0 ? "up" : bigMoney.lhbNet60d < 0 ? "down" : ""}`}>
                  {bigMoney.lhbNet60d === 0 ? "无上榜" : fmtAmt(bigMoney.lhbNet60d)}
                </span>
              </div>
              <div className="summary-item">
                <span className="label">近60日大宗交易</span>
                <span className={`value ${bigMoney.blockPremiumAmt60d > 0 ? "up" : ""}`}>
                  {bigMoney.blockAmt60d === 0
                    ? "无成交"
                    : `${fmtAmt(bigMoney.blockAmt60d)}${bigMoney.blockPremiumAmt60d > 0 ? `（溢价${fmtAmt(bigMoney.blockPremiumAmt60d)}）` : "（全折价）"}`}
                </span>
              </div>
            </div>
            {bigMoneyError ? <p className="stock-bigmoney-warn">{bigMoneyError}</p> : null}
            <p className="stock-bigmoney-detail">{bigMoney.summary}</p>
            {bigMoney.lhb.length > 0 || bigMoney.blockTrades.length > 0 || bigMoney.flows.length > 0 ? (
              <ul className="stock-bigmoney-list">
                {bigMoney.lhb.slice(0, 3).map((r) => (
                  <li key={`lhb-${r.tradeDate}`} className="stock-bigmoney-item">
                    <span className="stock-bigmoney-tag lhb">榜</span>
                    <span className="date">{r.tradeDate}{daysAgoLabel(r.tradeDate)}</span>
                    <span className={`amt ${(r.netAmt ?? 0) >= 0 ? "up" : "down"}`}>
                      净买{fmtAmt(r.netAmt)}
                    </span>
                    <span className="sub">当日{(r.changeRate ?? 0) >= 0 ? "+" : ""}{r.changeRate?.toFixed(2) ?? "—"}%</span>
                    {r.explain ? <span className="explain">{r.explain}</span> : null}
                    {r.reason ? <span className="sub">{r.reason}</span> : null}
                    {r.d5Chg !== null ? (
                      <span className={`sub ${(r.d5Chg) >= 0 ? "up" : "down"}`}>
                        后5日{(r.d5Chg) >= 0 ? "+" : ""}{r.d5Chg.toFixed(2)}%
                      </span>
                    ) : null}
                  </li>
                ))}
                {bigMoney.blockTrades.slice(0, 3).map((r) => (
                  <li key={`dzjy-${r.tradeDate}-${r.dealAmt ?? 0}`} className="stock-bigmoney-item">
                    <span className="stock-bigmoney-tag dzjy">宗</span>
                    <span className="date">{r.tradeDate}{daysAgoLabel(r.tradeDate)}</span>
                    <span className="amt">{fmtAmt(r.dealAmt)}</span>
                    {r.dealPrice !== null ? (
                      <span className={`sub ${(r.premiumRatio ?? 0) >= 0 ? "up" : "down"}`}>
                        @{r.dealPrice.toFixed(2)}（{(r.premiumRatio ?? 0) >= 0 ? "溢价" : "折价"}
                        {Math.abs((r.premiumRatio ?? 0) * 100).toFixed(2)}%）
                      </span>
                    ) : null}
                    <span className="party" title={`${r.buyerName} ← ${r.sellerName}`}>
                      买：{r.buyerName || "—"}
                    </span>
                    <span className="party" title={r.sellerName}>卖：{r.sellerName || "—"}</span>
                  </li>
                ))}
                {bigMoney.flows.slice(-5).reverse().map((f) => (
                  <li key={`flow-${f.date}`} className="stock-bigmoney-item">
                    <span className="stock-bigmoney-tag flow">资</span>
                    <span className="date">{f.date}</span>
                    <span className={`amt ${f.mainIn >= 0 ? "up" : "down"}`}>主力{fmtAmt(f.mainIn)}</span>
                    <span className={`sub ${f.hugeIn >= 0 ? "up" : "down"}`}>超大单{fmtAmt(f.hugeIn)}</span>
                    <span className={`sub ${f.bigIn >= 0 ? "up" : "down"}`}>大单{fmtAmt(f.bigIn)}</span>
                    {f.changeRate !== null ? (
                      <span className={`sub ${f.changeRate >= 0 ? "up" : "down"}`}>
                        当日{f.changeRate >= 0 ? "+" : ""}{f.changeRate.toFixed(2)}%
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : (
          <p className="stock-bigmoney-empty">暂无大资金数据。</p>
        )}
      </section>
      <section className="stock-paper" aria-label="AI自选8只跟盘">
        <div className="stock-paper-head">
          <h3>AI自选跟盘 · 8只</h3>
          <span className="stock-paper-note">
            {selfSimLedger.as_of ? `截至 ${selfSimLedger.as_of}` : "纸面跟盘"} · 持仓按收盘浮动计价（当天买入也会显示浮动）· 点列表切行情，15分图可看买卖点
          </span>
        </div>
        <div className="stock-paper-stats">
          <div className="summary-item">
            <span className="label">合计盈亏</span>
            <span className={`value ${selfSimTotalPnl > 0 ? "up" : selfSimTotalPnl < 0 ? "down" : ""}`}>
              {selfSimTotalPnl > 0 ? "+" : ""}{selfSimTotalPnl.toFixed(2)}
            </span>
          </div>
          <div className="summary-item">
            <span className="label">成交笔数</span>
            <span className="value">{selfSimTrades.length}</span>
          </div>
        </div>
        <ul className="stock-paper-list stock-selfsim-books">
          {selfSimBooksList.map((b) => (
            <li key={b.code}>
              <button
                type="button"
                className={`stock-paper-item stock-selfsim-book ${selectedCode === b.code ? "active" : ""}`}
                onClick={() => {
                  if (!stocks.some((s) => s.code === b.code)) {
                    const next = [...stocks, { code: b.code, name: b.name }];
                    setStocks(next);
                    try {
                      saveCustomStocks(next);
                    } catch (err) {
                      setAddError(err instanceof Error ? err.message : "本地存储失败");
                      return;
                    }
                  }
                  setSelectedCode(b.code);
                }}
              >
                <span className="date">{b.code}</span>
                <span className="qty">{b.name}</span>
                <span className="detail">{b.strategy_id} · {b.today_action || "—"}</span>
                <span className={`qty ${(b.cum_pnl ?? 0) > 0 ? "up" : (b.cum_pnl ?? 0) < 0 ? "down" : ""}`}>
                  {b.shares > 0 ? "浮动 " : "累计 "}
                  {(b.cum_pnl ?? 0) > 0 ? "+" : ""}{(b.cum_pnl ?? 0).toFixed(2)}
                </span>
                <span className="detail">
                  {b.shares > 0 ? `持仓 ${b.shares} @ ${b.entry.toFixed(2)}（今买也会按收盘浮动）` : "空仓"} · 收 {b.last_close.toFixed(2)}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {selfSimTrades.length > 0 ? (
          <ul className="stock-paper-list" style={{ marginTop: 8 }}>
            {selfSimTrades.map((t, i) => (
              <li key={`${t.code}-${t.day}-${t.side}-${i}`} className="stock-paper-item">
                <span className={`stock-analysis2-side ${t.side}`}>{t.side === "buy" ? "买" : "卖"}</span>
                <span className="date">{t.day.slice(0, 16)}</span>
                <button
                  type="button"
                  className="stock-selfsim-code"
                  onClick={() => {
                    if (!stocks.some((s) => s.code === t.code)) {
                      const next = [...stocks, { code: t.code, name: t.name }];
                      setStocks(next);
                      try {
                        saveCustomStocks(next);
                      } catch (err) {
                        setAddError(err instanceof Error ? err.message : "本地存储失败");
                        return;
                      }
                    }
                    setSelectedCode(t.code);
                  }}
                >
                  {t.code} {t.name}
                </button>
                <span className="qty">{t.shares}股 @ {t.price.toFixed(2)}</span>
                <span className="detail">{t.strategy}{t.rule ? ` · ${t.rule}` : ""}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
      <section className="stock-paper" aria-label="AI模拟盘 000157">
        <div className="stock-paper-head">
          <h3>AI模拟盘 · {paperLedger.code}</h3>
          <span className="stock-paper-note">{paperLedger.name} · 收盘后按分析2模拟买卖，不真实下单</span>
        </div>
        <div className="stock-paper-stats">
          <div className="summary-item">
            <span className="label">总盈亏</span>
            <span className={`value ${paperMtm ? (paperMtm.pnl > 0 ? "up" : paperMtm.pnl < 0 ? "down" : "") : ""}`}>
              {paperMtm
                ? `${paperMtm.pnl > 0 ? "+" : ""}${paperMtm.pnl.toFixed(2)}（${paperMtm.pnlPercent > 0 ? "+" : ""}${paperMtm.pnlPercent.toFixed(2)}%）`
                : "等待行情"}
            </span>
          </div>
          <div className="summary-item">
            <span className="label">现金</span>
            <span className="value">{paperLedger.cash.toFixed(2)}</span>
          </div>
          <div className="summary-item">
            <span className="label">持股</span>
            <span className="value">{paperLedger.shares}</span>
          </div>
          <div className="summary-item">
            <span className="label">成本</span>
            <span className="value">{paperLedger.shares > 0 ? paperLedger.avgCost.toFixed(3) : "—"}</span>
          </div>
          <div className="summary-item">
            <span className="label">最近收盘</span>
            <span className="value">{paperClose !== null ? `${paperClose.toFixed(2)}${paperCloseDate ? ` ${paperCloseDate}` : ""}` : "—"}</span>
          </div>
        </div>
        {paperTrades.length === 0 ? (
          <p className="stock-paper-empty">还没有模拟成交。</p>
        ) : (
          <ul className="stock-paper-list">
            {paperTrades.map((t, i) => (
              <li key={`${t.date}-${t.side}-${i}`} className="stock-paper-item">
                <span className={`stock-analysis2-side ${t.side}`}>{t.side === "buy" ? "买" : "卖"}</span>
                <span className="date">{t.date}</span>
                <span className="qty">{t.shares}股 @ {t.price.toFixed(2)}</span>
                <span className="detail">{t.reason}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <footer className="stock-footer">
        <p>
          MACD：<strong>DIF</strong>（快线，EMA12-EMA26）·{" "}
          <strong>DEA</strong>（慢线，EMA9 of DIF）·{" "}
          <strong>MACD柱</strong> =（DIF-DEA）×2
        </p>
        <p>
          KDJ：<strong>K</strong>（RSV的3日EMA）·{" "}
          <strong>D</strong>（K的3日EMA）· <strong>J</strong>（3K-2D）
        </p>
        <p>
          分析2：KDJ金叉/死叉（不用均线/24周期线）· KDJ探底回升（K连跌后拐头且K或J&lt;20）· KDJ跌破75 · MACD DIF/柱上穿零轴
        </p>
        <p>
          挑股：最新年报与最新季报净利润&gt;0（或 EPS&gt;0）且至少一家大银行（内地工农中建交邮储招行，或汇丰/渣打/恒生/民生/中银香港等港股银行）在近期流通股东披露中增持；缺数据则不通过
        </p>
        <p>
          大资金：近60天龙虎榜净买&gt;0、大宗平价/溢价成交、近20日主力净流入&gt;0（新浪口径），任一命中即「有大手笔买入迹象」
        </p>
        <p>
          跟盘策略（30分钟线）：S13-flex=弱市门内金叉+15均线上行或低吸，crash模型分过滤，MACD死叉/跌破成本-2%/峰值回撤4%卖；S7=金叉买、峰值-1.8×ATR14跟踪止损卖；S2=60均线上行才金叉买、K下破80或MACD死叉卖。每笔成交旁的「· 」后是该次触发的判断标准
        </p>
      </footer>
    </div>
  );
}
