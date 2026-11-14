import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { loadCustomStocks } from "./stocks";
import type { KLine, StockInfo } from "./types";
import { calcKdj, calcMacd } from "./calc";
import { fetchStockMinuteInBrowser, MINUTE_LIMIT_MAX, type MinuteScale } from "./quote";
import {
  SIM_DEFAULT_PRINCIPAL,
  SIM_KDJ_M1,
  SIM_KDJ_M2,
  SIM_KDJ_N,
  SIM_MACD_FAST,
  SIM_MACD_SIGNAL,
  SIM_MACD_SLOW,
  SIM_MAX_STOCKS,
  SIM_STRATEGIES,
  simStrategyById,
  type SimResult,
} from "./simStrategies";
import { fetchAllStocksInBrowser, randomPick, stockNameFromUniverse } from "./universe";
import KLineChart, { type ChartMarker } from "./KLineChart";
import "./stock.css";

const STORAGE_KEY = "stock-sim-selection-v1";
const WH_KEY = "stock-sim-warehouses-v1";
const WH_SEQ_KEY = "stock-sim-wseq-v1";
const WH_MAX = 10;
const CONCURRENCY = 4;

/** 一个「模拟仓」= 一次完整模拟的快照，按「M-D 第N仓」命名留着翻 */
interface SimWarehouse {
  id: string;
  name: string;
  createdAt: number;
  strategyId: string;
  strategyName: string;
  cash0: number;
  codes: StockInfo[];
  /** results 里 per-stock curve 存储时剥掉省空间，聚合曲线单独存 aggCurve */
  results: SimResult[];
  aggCurve: Array<{ t: string; eq: number }>;
  principal: number;
}

function loadWarehouses(): SimWarehouse[] {
  try {
    const raw = localStorage.getItem(WH_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as SimWarehouse[]) : [];
  } catch {
    return [];
  }
}

function saveWarehouses(list: SimWarehouse[]): void {
  let cur = list.slice(0, WH_MAX);
  for (let attempt = 0; attempt < WH_MAX; attempt++) {
    try {
      localStorage.setItem(WH_KEY, JSON.stringify(cur));
      return;
    } catch {
      // 超配额：丢最老的再试
      cur = cur.slice(0, -1);
      if (cur.length === 0) return;
    }
  }
}

/** 「M-D 第N仓」：当天序号用单独计数器，删了仓也不重号 */
function nextWarehouseName(): string {
  const now = new Date();
  const day = `${now.getMonth() + 1}-${now.getDate()}`;
  let seq = 1;
  try {
    const raw = localStorage.getItem(WH_SEQ_KEY);
    const parsed = raw ? (JSON.parse(raw) as { day?: string; seq?: number }) : {};
    seq = parsed.day === day ? (parsed.seq ?? 0) + 1 : 1;
    localStorage.setItem(WH_SEQ_KEY, JSON.stringify({ day, seq }));
  } catch {
    /* 计数失败就用 1 */
  }
  return `${day} 第${seq}仓`;
}

interface StoredSimSelection {
  codes?: string[];
  strategyId?: string;
  cash0?: number;
}

function loadStoredSelection(): StoredSimSelection {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as StoredSimSelection;
  } catch {
    return {};
  }
}

function saveStoredSelection(sel: StoredSimSelection): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sel));
  } catch {
    /* 隐私模式写失败就算了 */
  }
}

/** 从任意文本里抠出 6 位代码（支持「600519 茅台，000157」这种粘贴） */
function parseCodes(text: string): string[] {
  const out: string[] = [];
  for (const m of text.match(/\d{6}/g) ?? []) {
    if (!out.includes(m)) out.push(m);
  }
  return out;
}

interface BarsPair {
  m15?: KLine[];
  m30?: KLine[];
  m60?: KLine[];
  name?: string;
}

export default function StockSimPage() {
  const stored = useMemo(loadStoredSelection, []);
  const [pool, setPool] = useState<StockInfo[]>(() => {
    const custom = loadCustomStocks();
    const extras = (stored.codes ?? [])
      .filter((c) => !custom.some((s) => s.code === c))
      .map((c) => ({ code: c, name: c }));
    return [...custom, ...extras];
  });
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set((stored.codes ?? []).slice(0, SIM_MAX_STOCKS)),
  );
  const [strategyId, setStrategyId] = useState(
    stored.strategyId && SIM_STRATEGIES.some((s) => s.id === stored.strategyId)
      ? stored.strategyId
      : SIM_STRATEGIES[0].id,
  );
  const [cash0, setCash0] = useState(stored.cash0 ?? SIM_DEFAULT_PRINCIPAL);
  const [draft, setDraft] = useState("");
  const [running, setRunning] = useState(false);
  const [randomLoading, setRandomLoading] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [results, setResults] = useState<SimResult[]>([]);
  const [ranStrategyId, setRanStrategyId] = useState("");
  const [expanded, setExpanded] = useState("");
  /** 展开图当前看的周期（按钮切换，一次只显示一张） */
  const [chartTf, setChartTf] = useState<15 | 30 | 60>(15);
  const [statusMsg, setStatusMsg] = useState("");
  const [warehouses, setWarehouses] = useState<SimWarehouse[]>(() => loadWarehouses());
  const [activeWhId, setActiveWhId] = useState("");
  /** "" = 当前勾选；模拟仓 id = 用那仓的票重跑 */
  const [simSource, setSimSource] = useState("");
  const [aggOverride, setAggOverride] = useState<Array<{ t: string; eq: number }> | null>(null);
  const [barsVersion, setBarsVersion] = useState(0);

  const barsCache = useRef(new Map<string, BarsPair>());
  const runIdRef = useRef(0);

  const strategy = simStrategyById(strategyId);
  const selectedCodes = useMemo(
    () => pool.filter((s) => selected.has(s.code)).map((s) => s.code),
    [pool, selected],
  );

  useEffect(() => {
    saveStoredSelection({ codes: selectedCodes, strategyId, cash0 });
  }, [selectedCodes, strategyId, cash0]);

  function toggle(code: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(code)) {
        next.delete(code);
      } else if (next.size < SIM_MAX_STOCKS) {
        next.add(code);
      }
      return next;
    });
  }

  function addCodes(e: FormEvent) {
    e.preventDefault();
    const codes = parseCodes(draft);
    if (codes.length === 0) {
      setStatusMsg("没识别到 6 位股票代码");
      return;
    }
    setPool((prev) => {
      const next = [...prev];
      for (const c of codes) {
        if (!next.some((s) => s.code === c)) next.push({ code: c, name: c });
      }
      return next;
    });
    setSelected((prev) => {
      const next = new Set(prev);
      for (const c of codes) {
        if (next.size >= SIM_MAX_STOCKS) break;
        next.add(c);
      }
      return next;
    });
    setDraft("");
    setStatusMsg(`已加入 ${codes.length} 只`);
  }

  async function fetchBars(code: string, name: string, scale: MinuteScale): Promise<KLine[]> {
    const res = await fetchStockMinuteInBrowser(code, scale, name, MINUTE_LIMIT_MAX);
    if (res.error || res.klines.length < 30) {
      throw new Error(res.error || `${scale}m 数据太少`);
    }
    return res.klines;
  }

  async function runSim(
    refresh: boolean,
    codesOverride?: string[],
    names?: Map<string, string>,
    refreshStale = false,
    saveWh = true,
  ) {
    if (running) return;
    const codes = (codesOverride ?? selectedCodes).slice(0, SIM_MAX_STOCKS);
    if (codes.length === 0) {
      setStatusMsg("先勾选要模拟的股票（最多 100 只）");
      return;
    }
    if (refresh) barsCache.current.clear();
    const runId = ++runIdRef.current;
    setRunning(true);
    setStatusMsg("");
    setResults([]);
    setAggOverride(null);
    setProgress({ done: 0, total: codes.length });
    const acc: SimResult[] = [];
    let cursor = 0;

    async function worker() {
      while (cursor < codes.length && runIdRef.current === runId) {
        const code = codes[cursor++];
        const infoName = names?.get(code) ?? pool.find((s) => s.code === code)?.name ?? code;
        const pair = barsCache.current.get(code) ?? {};
        let result: SimResult;
        try {
          if (!pair.m15 || (refreshStale && barsStale(pair.m15))) {
            pair.m15 = await fetchBars(code, infoName, 15);
          }
          if (strategy.needs60m && (!pair.m60 || (refreshStale && barsStale(pair.m60)))) {
            pair.m60 = await fetchBars(code, infoName, 60);
          }
          pair.name = infoName || pair.name || code;
          barsCache.current.set(code, pair);
          result = strategy.run({
            code,
            name: pair.name,
            bars15: pair.m15,
            bars60: pair.m60,
            cash0,
          });
        } catch (err) {
          result = emptyResult(code, infoName, err instanceof Error ? err.message : "数据拉取失败");
        }
        acc.push(result);
        if (runIdRef.current !== runId) return;
        setResults(sortResults([...acc]));
        setProgress((p) => ({ ...p, done: p.done + 1 }));
      }
    }

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, codes.length) }, worker));
    if (runIdRef.current === runId) {
      setRanStrategyId(strategy.id);
      setRunning(false);
      if (saveWh) {
        setStatusMsg(`模拟完成：${codes.length} 只`);
        finishAsWarehouse(acc, codes, names);
      } else {
        setStatusMsg(`单股模拟完成：${codes.join("、")}（不落模拟仓）`);
      }
    }
  }

  /** 模拟跑完自动落成一个「模拟仓」存 localStorage */
  function finishAsWarehouse(acc: SimResult[], codes: string[], names?: Map<string, string>) {
    const okResults = acc.filter((r) => !r.error);
    if (okResults.length === 0) return;
    const wh: SimWarehouse = {
      id: `wh-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: nextWarehouseName(),
      createdAt: Date.now(),
      strategyId: strategy.id,
      strategyName: strategy.name,
      cash0,
      codes: codes.map((c) => ({
        code: c,
        name: names?.get(c) ?? pool.find((s) => s.code === c)?.name ?? c,
      })),
      results: acc.map((r) => ({ ...r, curve: [] })),
      aggCurve: aggregateEquity(acc),
      principal: okResults.reduce((s, r) => s + r.cash0, 0),
    };
    setWarehouses((prev) => {
      const next = [wh, ...prev].slice(0, WH_MAX);
      saveWarehouses(next);
      return next;
    });
    setActiveWhId(wh.id);
    setStatusMsg(`模拟完成：${codes.length} 只 → 已存「${wh.name}」`);
  }

  function stopSim() {
    runIdRef.current += 1;
    setRunning(false);
    setStatusMsg("已停止");
  }

  /** 随机抽 100 只全 A（剔除 ST/退市/北交所）并直接开跑 */
  async function randomHundred() {
    if (running || randomLoading) return;
    setRandomLoading(true);
    setStatusMsg("拉全 A 股票池…");
    try {
      const all = await fetchAllStocksInBrowser((d, t) => {
        setStatusMsg(`拉股票池 ${d}/${t}`);
      });
      const picks = randomPick(all, SIM_MAX_STOCKS);
      const names = new Map(picks.map((p) => [p.code, p.name]));
      setPool((prev) => {
        const next = [...prev];
        for (const p of picks) {
          if (!next.some((s) => s.code === p.code)) next.push(p);
        }
        return next;
      });
      const codes = picks.map((p) => p.code);
      setSelected(new Set(codes));
      setStatusMsg(`随机抽了 ${codes.length} 只，开始模拟…`);
      setRandomLoading(false);
      await runSim(false, codes, names);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "股票池拉取失败");
      setRandomLoading(false);
    }
  }

  /** 单股模拟：输入框第一个 6 位代码直接跑当前方法；这只的缓存行情旧了先重抓，跑完自动展开看图 */
  async function simSingle() {
    if (running) return;
    let code = parseCodes(draft)[0];
    if (!code) {
      // 没输满 6 位：池子里按前缀唯一匹配的也算（输 30083 → 300083）；或恰有一只被勾选
      const digits = draft.replace(/\D/g, "");
      const hits = digits ? pool.filter((s) => s.code.startsWith(digits)) : [];
      if (hits.length === 1) code = hits[0].code;
      else if (!digits && selected.size === 1) code = [...selected][0];
    }
    if (!code) {
      setStatusMsg("输入一个代码（输前几位也行，池子里唯一匹配即可）再点单股模拟");
      return;
    }
    const poolName = pool.find((s) => s.code === code)?.name;
    const name =
      (poolName && poolName !== code ? poolName : undefined) ??
      stockNameFromUniverse(code) ??
      code;
    setPool((prev) => {
      const i = prev.findIndex((s) => s.code === code);
      if (i < 0) return [...prev, { code, name }];
      if (prev[i].name === prev[i].code && name !== code) {
        const next = [...prev];
        next[i] = { code, name };
        return next;
      }
      return prev;
    });
    setDraft("");
    setExpanded("");
    await runSim(false, [code], new Map([[code, name]]), true, false);
    setExpanded(code);
  }

  /** 载入一个已存模拟仓：票池、结果、曲线全部恢复，可直接再用别的方法重跑 */
  function loadWarehouse(wh: SimWarehouse) {
    setPool((prev) => {
      const next = [...prev];
      for (const s of wh.codes) {
        const i = next.findIndex((x) => x.code === s.code);
        if (i < 0) next.push(s);
        else if (next[i].name === next[i].code) next[i] = s;
      }
      return next;
    });
    setSelected(new Set(wh.codes.map((s) => s.code)));
    setResults(wh.results);
    setAggOverride(wh.aggCurve.length > 1 ? wh.aggCurve : null);
    setRanStrategyId(wh.strategyId);
    setExpanded("");
    setActiveWhId(wh.id);
    setStatusMsg(`已载入「${wh.name}」（${wh.strategyName}）`);
  }

  function delWarehouse(id: string) {
    setWarehouses((prev) => {
      const next = prev.filter((w) => w.id !== id);
      saveWarehouses(next);
      return next;
    });
    if (activeWhId === id) setActiveWhId("");
    if (simSource === id) setSimSource("");
  }

  /** 开始模拟：选策略 + 选数据源（当前勾选 或 某个模拟仓的那批票，旧行情自动重抓），跑完另存新仓 */
  function startRun(refresh: boolean) {
    const src = warehouses.find((w) => w.id === simSource);
    if (src) {
      const names = new Map(src.codes.map((s) => [s.code, s.name]));
      void runSim(refresh, src.codes.map((s) => s.code), names, true);
    } else {
      void runSim(refresh);
    }
  }

  /** 换方法：已有缓存行情就直接重算 */
  function onStrategyChange(id: string) {
    setStrategyId(id);
    setExpanded("");
    setAggOverride(null);
    const next = simStrategyById(id);
    const codes = selectedCodes;
    if (
      codes.length > 0 &&
      codes.every((code) => {
        const p = barsCache.current.get(code);
        return p?.m15 && (!next.needs60m || p.m60);
      })
    ) {
      const out = codes.map((code) => {
        const p = barsCache.current.get(code)!;
        const name = p.name || pool.find((s) => s.code === code)?.name || code;
        try {
          return next.run({ code, name, bars15: p.m15!, bars60: p.m60, cash0 });
        } catch (err) {
          return emptyResult(code, name, err instanceof Error ? err.message : "模拟失败");
        }
      });
      setResults(sortResults(out));
      setRanStrategyId(next.id);
      setStatusMsg("已用缓存行情切换方法重算");
    } else if (results.length > 0) {
      setStatusMsg("该方法需要 60m 行情，点「开始模拟」拉取后重算");
    }
  }

  const totals = useMemo(() => {
    let pnl = 0;
    let equity = 0;
    let trips = 0;
    let wins = 0;
    let buys = 0;
    let sells = 0;
    let holding = 0;
    for (const r of results) {
      if (r.error) continue;
      pnl += r.cumPnl;
      equity += r.equity;
      trips += r.trips;
      wins += r.winTrips;
      buys += r.trades.filter((t) => t.side === "buy").length;
      sells += r.trades.filter((t) => t.side === "sell").length;
      if (r.shares > 0) holding += 1;
    }
    return { pnl, equity, trips, wins, buys, sells, holding };
  }, [results]);

  /** 展开行时把缺的 15m/30m/60m 行情补齐（模拟只用策略需要的周期，看图三周期都要） */
  useEffect(() => {
    if (!expanded) return;
    const pair = barsCache.current.get(expanded) ?? {};
    const need: Array<[MinuteScale, "m15" | "m30" | "m60"]> = [];
    if (!pair.m15?.length) need.push([15, "m15"]);
    if (!pair.m30?.length) need.push([30, "m30"]);
    if (!pair.m60?.length) need.push([60, "m60"]);
    if (need.length === 0) return;
    const name = pool.find((s) => s.code === expanded)?.name ?? expanded;
    let cancelled = false;
    Promise.all(
      need.map(([scale]) => fetchBars(expanded, name, scale).catch(() => null)),
    ).then((fetched) => {
      if (cancelled) return;
      const p = barsCache.current.get(expanded) ?? {};
      need.forEach(([, key], idx) => {
        const b = fetched[idx];
        if (b && b.length) p[key] = b;
      });
      p.name = name;
      barsCache.current.set(expanded, p);
      setBarsVersion((v) => v + 1);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded]);

  const expandedResult = results.find((r) => r.code === expanded);
  const expandedPair = useMemo(
    () => (expanded ? barsCache.current.get(expanded) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [expanded, barsVersion],
  );

  /** 所有成功个股权益曲线按时间戳对齐求和 = 组合总权益曲线（载入旧仓用快照里存的） */
  const aggCurve = useMemo(
    () => aggOverride ?? aggregateEquity(results),
    [results, aggOverride],
  );
  const principal = results.reduce((s, r) => s + (r.error ? 0 : r.cash0), 0);

  return (
    <div className="stock-page">
      <div className="stock-header">
        <h2>股票买卖模拟</h2>
        <label className="stock-sim-field">
          买卖方法
          <select
            className="stock-sim-select"
            value={strategyId}
            disabled={running}
            onChange={(e) => onStrategyChange(e.target.value)}
          >
            {SIM_STRATEGIES.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </label>
        <label className="stock-sim-field">
          每股本金
          <input
            className="stock-sim-input"
            type="number"
            min={10000}
            step={10000}
            value={cash0}
            disabled={running}
            onChange={(e) => setCash0(Math.max(0, Number(e.target.value) || SIM_DEFAULT_PRINCIPAL))}
          />
        </label>
        <select
          className="stock-sim-select"
          value={simSource}
          disabled={running}
          title="100 只模拟用哪批票：选某个模拟仓就用它那批股票重跑（旧行情自动重抓），结果另存为新仓"
          onChange={(e) => setSimSource(e.target.value)}
        >
          <option value="">当前勾选（{selectedCodes.length} 只）</option>
          {warehouses.map((w) => (
            <option key={w.id} value={w.id}>{w.name}（{w.codes.length} 只）</option>
          ))}
        </select>
        {running ? (
          <button className="stock-tab" onClick={stopSim}>停止</button>
        ) : (
          <>
            <button className="stock-tab stock-add-confirm" onClick={() => startRun(false)}>
              开始模拟（{(warehouses.find((w) => w.id === simSource)?.codes.length ?? selectedCodes.length)} 只）
            </button>
            <button
              className="stock-tab"
              title="清空缓存重新拉行情"
              onClick={() => startRun(true)}
            >
              重拉行情
            </button>
            <button
              className="stock-tab stock-sim-random"
              title="从全 A 随机抽 100 只，跑完存成一个新模拟仓"
              disabled={randomLoading}
              onClick={() => void randomHundred()}
            >
              {randomLoading ? "抽股中…" : "＋新建模拟仓"}
            </button>
          </>
        )}
        {running && (
          <span className="stock-sim-progress">
            拉取/计算中 {progress.done}/{progress.total}
          </span>
        )}
        {statusMsg && <span className="stock-sim-status">{statusMsg}</span>}
      </div>

      <div className="stock-sim-rules">
        <span><strong>买：</strong>{strategy.buyRule}</span>
        <span><strong>卖：</strong>{strategy.sellRule}</span>
        <span className="stock-sim-rules-note">
          空仓全仓买 / 持仓按信号卖出（可分批），按信号根 15m 收盘价成交，不计费用；数据=新浪 15m{strategy.needs60m ? "+60m" : ""} 最近约 {MINUTE_LIMIT_MAX} 根
        </span>
      </div>

      <div className="stock-sim-whbar">
        <span className="stock-sim-whlabel">模拟仓</span>
        {warehouses.length === 0 && (
          <span className="stock-sim-status">暂无（跑完一次模拟自动存成仓）</span>
        )}
        {warehouses.map((w) => {
            const pnl = w.results.reduce((s, r) => s + (r.error ? 0 : r.cumPnl), 0);
            return (
              <span key={w.id} className={`stock-sim-wh${activeWhId === w.id ? " active" : ""}`}>
                <button
                  type="button"
                  className="stock-sim-wh-open"
                  title={`${w.name} · ${w.strategyName}\n${w.codes.length} 只 · 总盈亏 ${fmtSigned(pnl)} · ${new Date(w.createdAt).toLocaleString()}`}
                  onClick={() => loadWarehouse(w)}
                >
                  {w.name}
                  <em className={pnl >= 0 ? "up" : "down"}>{fmtSigned(pnl)}</em>
                </button>
                <button
                  type="button"
                  className="stock-sim-wh-del"
                  title="删掉这个模拟仓"
                  onClick={() => delWarehouse(w.id)}
                >
                  ×
                </button>
              </span>
            );
          })}
      </div>

      <div className="stock-sim-poolbar">
        <form className="stock-add-form" onSubmit={addCodes}>
          <input
            className="stock-add-input stock-sim-code-input"
            placeholder="粘贴/输入代码，如 600519,000157"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button className="stock-tab stock-add-confirm" type="submit">加入并选中</button>
        </form>
        <button
          className="stock-tab"
          title="输入框第一个代码单独跑一遍当前买卖方法；这只的缓存行情旧了会自动重抓"
          onClick={() => void simSingle()}
        >
          单股模拟
        </button>
        <button className="stock-tab" onClick={() => setSelected(new Set(pool.slice(0, SIM_MAX_STOCKS).map((s) => s.code)))}>
          全选（前 {SIM_MAX_STOCKS}）
        </button>
        <button className="stock-tab" onClick={() => setSelected(new Set())}>清空</button>
        <span className="stock-sim-status">已选 {selected.size}/{SIM_MAX_STOCKS} · 自选股与手动添加都在下面</span>
      </div>

      <div className="stock-sim-pool">
        {pool.length === 0 && <span className="stock-status">股票池为空：去「股票行情」页加自选股，或在上面粘贴代码。</span>}
        {pool.map((s) => (
          <label key={s.code} className={`stock-sim-chip${selected.has(s.code) ? " active" : ""}`}>
            <input
              type="checkbox"
              checked={selected.has(s.code)}
              onChange={() => toggle(s.code)}
            />
            {s.code} {s.name !== s.code ? s.name : ""}
          </label>
        ))}
      </div>

      {results.length > 0 && (
        <div className="stock-sim-results">
          <div className="stock-summary">
            <div className="summary-item">
              <span className="label">方法</span>
              <span className="value">{simStrategyById(ranStrategyId || strategyId).name}</span>
            </div>
            <div className="summary-item">
              <span className="label">模拟只数</span>
              <span className="value">{results.filter((r) => !r.error).length}</span>
            </div>
            <div className="summary-item">
              <span className="label">总盈亏（含浮动）</span>
              <span className={`value ${totals.pnl >= 0 ? "up" : "down"}`}>
                {fmtSigned(totals.pnl)}
              </span>
            </div>
            <div className="summary-item">
              <span className="label">完整回合 / 胜率</span>
              <span className="value">
                {totals.trips} / {totals.trips ? `${Math.round((totals.wins / totals.trips) * 100)}%` : "—"}
              </span>
            </div>
            <div className="summary-item">
              <span className="label">买 / 卖 笔数</span>
              <span className="value">{totals.buys} / {totals.sells}</span>
            </div>
            <div className="summary-item">
              <span className="label">当前持仓只数</span>
              <span className="value">{totals.holding}</span>
            </div>
          </div>

          {aggCurve.length > 1 && (
            <div className="stock-sim-chart">
              <EquityChart curve={aggCurve} principal={principal} />
            </div>
          )}

          <div className="stock-sim-table-head stock-sim-row">
            <span className="c-code">代码</span>
            <span className="c-name">名称</span>
            <span className="c-num">买/卖</span>
            <span className="c-num">胜率</span>
            <span className="c-num">已实现</span>
            <span className="c-num">浮动/持仓</span>
            <span className="c-num">盈亏</span>
            <span className="c-sig">最近信号</span>
          </div>
          {results.map((r) => (
            <div key={r.code}>
              <button
                type="button"
                className={`stock-sim-row${expanded === r.code ? " active" : ""}`}
                onClick={() => setExpanded(expanded === r.code ? "" : r.code)}
              >
                <span className="c-code">{r.code}</span>
                <span className="c-name">{r.name}</span>
                {r.error ? (
                  <span className="c-sig stock-sim-err" style={{ gridColumn: "3 / -1" }}>{r.error}</span>
                ) : (
                  <>
                    <span className="c-num">
                      {r.trades.filter((t) => t.side === "buy").length}/
                      {r.trades.filter((t) => t.side === "sell").length}
                    </span>
                    <span className="c-num">
                      {r.trips ? `${r.winTrips}/${r.trips}` : "—"}
                    </span>
                    <span className={`c-num ${r.realized >= 0 ? "up" : "down"}`}>{fmtSigned(r.realized)}</span>
                    <span className="c-num">
                      {r.shares > 0 ? `${r.shares}股 ${fmtPct(r.lastClose / r.entry - 1)}` : "空仓"}
                    </span>
                    <span className={`c-num ${r.cumPnl >= 0 ? "up" : "down"}`}>{fmtSigned(r.cumPnl)}</span>
                    <span className="c-sig" title={lastTradeText(r)}>
                      {lastTradeText(r)}
                    </span>
                  </>
                )}
              </button>
              {expanded === r.code && expandedResult && (
                <div className="stock-sim-detail">
                  <div className="stock-sim-tfbar">
                    {([15, 30, 60] as const).map((tf) => (
                      <button
                        key={tf}
                        className={`stock-tab stock-sim-tf${chartTf === tf ? " active" : ""}`}
                        onClick={() => setChartTf(tf)}
                      >
                        {tf}m
                      </button>
                    ))}
                  </div>
                  {(() => {
                    const bars =
                      chartTf === 15 ? expandedPair?.m15
                      : chartTf === 30 ? expandedPair?.m30
                      : expandedPair?.m60;
                    return bars?.length ? (
                      <ExpandedChart
                        label={`${chartTf}m`}
                        code={r.code}
                        name={r.name}
                        bars={bars}
                        result={expandedResult}
                        visibleCount={chartTf === 15 ? 160 : chartTf === 30 ? 110 : 80}
                        height={chartTf === 15 ? 560 : 480}
                      />
                    ) : (
                      <div className="stock-status">{chartTf}m 行情拉取中或拉取失败</div>
                    );
                  })()}
                  <ul className="stock-paper-list stock-sim-trades">
                    {[...r.trades].reverse().map((t, i) => (
                      <li key={i} className="stock-paper-item">
                        <span className="date">{t.day.slice(0, 16)}</span>
                        <span className={`qty ${t.side === "buy" ? "up" : "down"}`}>
                          {t.side === "buy" ? "买" : "卖"} {t.shares}股 @{t.price.toFixed(2)}
                        </span>
                        <span className="detail">{t.reason}</span>
                      </li>
                    ))}
                    {r.trades.length === 0 && <li className="stock-paper-empty">这段行情里没触发过信号</li>}
                  </ul>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="stock-footer">
        <p>模拟口径：每只股票独立本金，空仓时信号成立即全仓买（100 股整手），持仓时按卖出信号卖出（双周期共振为 J&gt;95 卖 1/3 → J 跌破 70 卖 1/3 → 破 MA26 清仓），成交价 = 信号根 15 分钟收盘价，不计佣金印花税。</p>
        <p>60m 过滤按「最近一根已收 60m K」判定：DIF&gt;0 且 MA4 金叉 MA7 距今 ≤12 根 60m 线（约 3 个交易日）。</p>
        <p>历史区间取决于新浪分钟线长度（15m 约最近 3 个月）。指标口径：MACD(4,10,17)、KDJ(9,5,6)、图上均线 MA4/7/15/27。纸面模拟，非投资建议。</p>
      </div>
    </div>
  );
}

function ExpandedChart({ label, code, name, bars, result, visibleCount, height }: {
  label: string;
  code: string;
  name: string;
  bars: KLine[];
  result: SimResult;
  visibleCount: number;
  height: number;
}) {
  const macd = useMemo(() => calcMacd(bars, SIM_MACD_FAST, SIM_MACD_SLOW, SIM_MACD_SIGNAL), [bars]);
  const kdj = useMemo(() => calcKdj(bars, SIM_KDJ_N, SIM_KDJ_M1, SIM_KDJ_M2), [bars]);
  const markers: ChartMarker[] = result.trades.map((t) => ({
    date: t.day,
    side: t.side,
    price: t.price,
    label: t.side === "buy" ? "买" : "卖",
    detail: t.reason,
  }));
  return (
    <div className="stock-chart">
      <KLineChart klines={bars} macd={macd} kdj={kdj} markers={markers} visibleCount={visibleCount} height={height} maPeriods={[4, 7, 15, 27]} />
      <div className="stock-sim-status">
        {name}（{code}）{label}，最近 {Math.min(visibleCount, bars.length)} 根，共 {bars.length} 根
      </div>
    </div>
  );
}

/** 缓存行情旧不旧：最后一根不是今天，或离现在超 30 分钟（盘中落根了没拉进来）就算旧 */
function barsStale(klines: KLine[]): boolean {
  const last = klines.at(-1)?.date;
  if (!last) return true;
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  if (last.slice(0, 10) < today) return true;
  const t = new Date(last.replace(" ", "T")).getTime();
  return !Number.isFinite(t) || Date.now() - t > 30 * 60 * 1000;
}

function emptyResult(code: string, name: string, error: string): SimResult {
  return {
    code, name, error,
    trades: [], cash: 0, shares: 0, entry: 0, lastClose: 0, lastBar: "",
    realized: 0, equity: 0, cumPnl: 0, trips: 0, winTrips: 0,
    curve: [], cash0: 0,
  };
}

function sortResults(list: SimResult[]): SimResult[] {
  return [...list].sort((a, b) => (b.cumPnl - a.cumPnl) || a.code.localeCompare(b.code));
}

function lastTradeText(r: SimResult): string {
  if (r.shares > 0 && r.openReason) return `持有中 · ${r.openReason}`;
  const t = r.trades.at(-1);
  if (!t) return "无信号";
  return `${t.side === "buy" ? "买" : "卖"} ${t.day.slice(5, 16)} · ${t.reason}`;
}

/** 把各股票 15m 权益曲线对齐到时间戳并集求和；缺数据段用该票本金/最后权益补平 */
function aggregateEquity(results: SimResult[]): Array<{ t: string; eq: number }> {
  const books = results.filter((r) => !r.error && r.curve.length > 0 && r.cash0 > 0);
  if (books.length === 0) return [];
  const times = [...new Set(books.flatMap((b) => b.curve.map((p) => p.t)))].sort();
  const ptr = new Array<number>(books.length).fill(0);
  const lastEq = new Array<number>(books.length).fill(Number.NaN);
  const out: Array<{ t: string; eq: number }> = [];
  for (const t of times) {
    let sum = 0;
    for (let k = 0; k < books.length; k++) {
      const c = books[k].curve;
      let p = ptr[k];
      while (p < c.length && c[p].t <= t) {
        lastEq[k] = c[p].eq;
        p += 1;
      }
      ptr[k] = p;
      sum += Number.isFinite(lastEq[k]) ? lastEq[k] : books[k].cash0;
    }
    out.push({ t, eq: sum });
  }
  return out;
}

/** 组合总权益曲线（canvas 折线 + 本金基准线） */
function EquityChart({ curve, principal }: {
  curve: Array<{ t: string; eq: number }>;
  principal: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const W = 960;
  const H = 240;
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || curve.length < 2) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, W, H);

    const padL = 64;
    const padR = 12;
    const padT = 26;
    const padB = 20;
    const eqs = curve.map((p) => p.eq);
    const hi = Math.max(...eqs, principal);
    const lo = Math.min(...eqs, principal);
    const range = (hi - lo) || 1;
    const xAt = (i: number) => padL + ((W - padL - padR) * i) / (curve.length - 1);
    const yAt = (v: number) => padT + (H - padT - padB) * (1 - (v - lo) / range);

    ctx.strokeStyle = "#333";
    ctx.lineWidth = 0.5;
    ctx.fillStyle = "#999";
    ctx.font = "10px sans-serif";
    ctx.textAlign = "right";
    for (let i = 0; i <= 4; i++) {
      const v = lo + (range * i) / 4;
      const y = yAt(v);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(W - padR, y);
      ctx.stroke();
      ctx.fillText(fmtAxis(v), padL - 5, y + 3);
    }
    // 本金基准线
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "#777";
    ctx.beginPath();
    ctx.moveTo(padL, yAt(principal));
    ctx.lineTo(W - padR, yAt(principal));
    ctx.stroke();
    ctx.setLineDash([]);

    const last = curve[curve.length - 1].eq;
    const up = last >= principal;
    ctx.strokeStyle = up ? "#ef5350" : "#26c6da";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    curve.forEach((p, i) => {
      if (i === 0) ctx.moveTo(xAt(0), yAt(p.eq));
      else ctx.lineTo(xAt(i), yAt(p.eq));
    });
    ctx.stroke();

    // x 轴日期 + 标题信息
    ctx.fillStyle = "#888";
    ctx.textAlign = "center";
    const step = Math.max(1, Math.floor(curve.length / 8));
    for (let i = 0; i < curve.length; i += step) {
      ctx.fillText(curve[i].t.slice(5, 10), xAt(i), H - 6);
    }
    let peak = -Infinity;
    let maxDd = 0;
    for (const p of curve) {
      peak = Math.max(peak, p.eq);
      maxDd = Math.min(maxDd, p.eq / peak - 1);
    }
    ctx.textAlign = "left";
    ctx.font = "bold 11px sans-serif";
    ctx.fillStyle = up ? "#ef5350" : "#26c6da";
    ctx.fillText(
      `组合总权益  ${fmtAxis(last)}（${fmtSigned(last - principal)}）  最大回撤 ${(maxDd * 100).toFixed(1)}%`,
      padL + 4,
      padT - 10,
    );
    ctx.fillStyle = "#777";
    ctx.font = "10px sans-serif";
    ctx.fillText(`${curve[0].t.slice(0, 16)} → ${curve.at(-1)!.t.slice(0, 16)}`, padL + 4 + 330, padT - 10);
  }, [curve, principal]);
  return <canvas ref={ref} style={{ display: "block", background: "#1a1a1a", borderRadius: 6 }} />;
}

function fmtAxis(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1e8) return `${(v / 1e8).toFixed(2)}亿`;
  if (abs >= 1e4) return `${(v / 1e4).toFixed(1)}万`;
  return v.toFixed(0);
}

function fmtSigned(n: number): string {
  const abs = Math.abs(n);
  const sign = n > 0 ? "+" : n < 0 ? "-" : "";
  return `${sign}${abs >= 10000 ? `${(abs / 10000).toFixed(2)}万` : abs.toFixed(0)}`;
}

function fmtPct(x: number): string {
  if (!Number.isFinite(x)) return "";
  return `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`;
}
