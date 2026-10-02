import { useEffect, useMemo, useState, type FormEvent } from "react";
import { loadCustomStocks, loadHoldings, saveCustomStocks, saveHoldings } from "./stocks";
import type { ChartPeriod, KLine, StockHolding, StockInfo } from "./types";
import { aggregateKLines, calcMacd, calcKdj } from "./calc";
import { analyzeAnalysis2, recentAnalysis2Signals } from "./analysis2";
import { getElectronApi } from "../electronApi";
import { fetchStockDailyInBrowser } from "./quote";
import KLineChart from "./KLineChart";
import "./stock.css";

export default function StockPage() {
  const [stocks, setStocks] = useState<StockInfo[]>(() => loadCustomStocks());
  const [selectedCode, setSelectedCode] = useState<string>(() => loadCustomStocks()[0]?.code ?? "");
  const [period, setPeriod] = useState<ChartPeriod>("day");
  const [zoom, setZoom] = useState(120);
  const [adding, setAdding] = useState(false);
  const [draftCode, setDraftCode] = useState("");
  const [draftName, setDraftName] = useState("");
  const [addError, setAddError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [daily, setDaily] = useState<KLine[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [holdings, setHoldings] = useState<StockHolding[]>(() => loadHoldings());
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [costDraft, setCostDraft] = useState("");
  const [sharesDraft, setSharesDraft] = useState("");
  const [holdingError, setHoldingError] = useState("");
  const [holdingOpen, setHoldingOpen] = useState(false);
  const [holdingPanel, setHoldingPanel] = useState<"write" | "list">("list");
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
    setLoading(true);
    setLoadError("");
    load(code).then((result) => {
      if (cancelled) return;
      setDaily(result.klines);
      setLoadError(result.error ?? "");
      const price = result.klines.at(-1)?.close;
      if (price !== undefined) setPrices((prev) => ({ ...prev, [code]: price }));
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
      setLoadError(err instanceof Error ? err.message : "行情加载失败");
    }).finally(() => {
      if (!cancelled) setLoading(false);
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
  const klines = useMemo(() => aggregateKLines(daily, period), [daily, period]);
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
    saveCustomStocks(next);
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
      <section className="stock-chart">
        <div className="period-bar" role="tablist" aria-label="K线周期">
          {([
            ["day", "日图"],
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
          <KLineChart klines={klines} macd={macd} kdj={kdj} visibleCount={shown} />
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
          分析2：KDJ金叉/死叉 · KDJ探底回升（K连跌后拐头且K或J&lt;20）· KDJ跌破75 · MACD DIF/柱上穿零轴
        </p>
      </footer>
    </div>
  );
}
