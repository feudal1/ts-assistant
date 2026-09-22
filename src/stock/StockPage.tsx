import { useMemo, useState } from "react";
import { STOCKS } from "./stocks";
import { calcMacd, calcKdj, generateKLines } from "./calc";
import KLineChart from "./KLineChart";
import "./stock.css";

export default function StockPage() {
  const [selectedCode, setSelectedCode] = useState<string>(STOCKS[0].code);
  const klines = useMemo(() => generateKLines(selectedCode, 250), [selectedCode]);
  const macd = useMemo(() => calcMacd(klines), [klines]);
  const kdj = useMemo(() => calcKdj(klines), [klines]);
  const latest = klines[klines.length - 1];
  const prev = klines[klines.length - 2];
  const change = latest && prev ? latest.close - prev.close : 0;
  const changePercent = latest && prev && prev.close !== 0 ? (change / prev.close) * 100 : 0;
  const lastMacd = macd[macd.length - 1];
  const lastKdj = kdj[kdj.length - 1];
  return (
    <div className="stock-page">
      <header className="stock-header">
        <h2>股票行情</h2>
        <div className="stock-selector">
          {STOCKS.map((s) => (
            <button
              key={s.code}
              type="button"
              className={`stock-tab ${selectedCode === s.code ? "active" : ""}`}
              onClick={() => setSelectedCode(s.code)}
            >
              {s.code} {s.name}
            </button>
          ))}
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
      <section className="stock-chart">
        <KLineChart klines={klines} macd={macd} kdj={kdj} />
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
      </footer>
    </div>
  );
}
