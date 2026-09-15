import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";

/**
 * 启动日志页：t.ps1 一体化启动脚本的输出（t-startup.log）单独一页展示，
 * 与「插件日志」面板（SolidWorks/CAXA/CAD 插件日志数据库）互不混写。
 * 每次隐藏启动 t.ps1 时 launch-t.vbs 用 *> 整文件覆盖重写该日志。
 */

const POLL_MS = 1500;

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(2)} MB`;
}

function formatMtime(mtimeMs: number): string {
  if (!mtimeMs) return "";
  const d = new Date(mtimeMs);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(
    d.getMinutes(),
  )}:${p(d.getSeconds())}`;
}

export default function TStartupLogPage() {
  const [exists, setExists] = useState(false);
  const [content, setContent] = useState("");
  const [mtimeMs, setMtimeMs] = useState(0);
  const [size, setSize] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [hint, setHint] = useState("");
  const [clearing, setClearing] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const lineCountRef = useRef(0);

  const refresh = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.readTStartupLog) {
      setHint("需要桌面版（Electron）才能读取 t-startup.log");
      return;
    }
    try {
      const result = await api.readTStartupLog();
      setExists(result.exists);
      setContent(result.content);
      setMtimeMs(result.mtimeMs);
      setSize(result.size);
    } catch (e) {
      setHint(`读取 t-startup.log 失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, refreshTick]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(id);
  }, [autoRefresh, refresh]);

  const allLines = useMemo(() => content.split(/\r?\n/), [content]);
  const visibleLines = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allLines;
    return allLines.filter((line) => line.toLowerCase().includes(q));
  }, [allLines, searchQuery]);

  // 新内容到达时贴底滚动（用户往上翻了就不打扰）
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const grew = allLines.length > lineCountRef.current;
    lineCountRef.current = allLines.length;
    if (!grew && allLines.length > 0) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < 64 || allLines.length === 0) {
      el.scrollTop = el.scrollHeight;
    }
  }, [allLines]);

  const copyAll = useCallback(async () => {
    const payload = visibleLines.join("\n");
    if (!payload) {
      setHint("当前日志为空，无可复制内容");
      return;
    }
    try {
      await navigator.clipboard.writeText(payload);
      setHint(`已复制 ${visibleLines.length} 行到剪贴板`);
    } catch {
      window.prompt("复制以下日志（Ctrl+C）：", payload);
    }
  }, [visibleLines]);

  const clearLog = useCallback(async () => {
    if (!window.confirm("确定清空 t-startup.log？该文件记录的是最近一次 t.ps1 启动的输出。")) {
      return;
    }
    setClearing(true);
    try {
      const api = getElectronApi();
      if (!api?.clearTStartupLog) {
        setHint("需要桌面版（Electron）才能清空 t-startup.log");
        return;
      }
      const res = await api.clearTStartupLog();
      if (res.ok) {
        setHint("已清空 t-startup.log");
        setRefreshTick((v) => v + 1);
      } else {
        setHint(`清空失败：${res.error ?? "未知错误"}（t.ps1 可能正在运行占用文件）`);
      }
    } finally {
      setClearing(false);
    }
  }, []);

  const statusLine = !exists
    ? "还没有 t-startup.log：通过桌面快捷方式隐藏启动一次 t.ps1 后，输出会写入该文件"
    : `最后写入 ${formatMtime(mtimeMs)} · ${formatBytes(size)} · ${allLines.length} 行`;

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>启动日志（t.ps1 一体化启动）</div>
          <div className="toolbar-muted" style={{ fontSize: 12, marginBottom: 8 }}>
            {statusLine}
          </div>
          <details className="toolbar-muted" style={{ maxWidth: "72vw", fontSize: 12 }}>
            <summary style={{ cursor: "pointer", userSelect: "none" }}>日志说明（展开）</summary>
            <div style={{ marginTop: 6 }}>
              本页只读启动脚本日志文件 <code>t-startup.log</code>（桌面快捷方式隐藏启动 t.ps1
              时落盘，每次启动整文件覆盖），与「插件日志」面板里的 SolidWorks/CAXA/CAD
              插件日志相互独立；直接运行 t.ps1 时输出仍在终端，不落这份文件。
            </div>
          </details>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button type="button" title="立即重新读取 t-startup.log" onClick={() => setRefreshTick((v) => v + 1)}>
            刷新
          </button>
          <label className="toolbar-muted" style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
            />
            自动刷新
          </label>
          <button type="button" disabled={visibleLines.length === 0} onClick={() => void copyAll()}>
            复制日志
          </button>
          <label className="toolbar-muted" style={{ display: "flex", gap: 6, alignItems: "center" }}>
            查找
            <input
              type="search"
              value={searchQuery}
              placeholder="过滤日志行…"
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ width: 180 }}
            />
          </label>
          {searchQuery.trim() ? (
            <span className="toolbar-muted">
              {visibleLines.length > 0
                ? `${visibleLines.length}/${allLines.length} 行`
                : "无匹配"}
            </span>
          ) : null}
          <button
            type="button"
            disabled={clearing || !exists}
            title="清空 t-startup.log"
            onClick={() => void clearLog()}
          >
            {clearing ? "清空中…" : "清空日志"}
          </button>
        </div>
      </header>
      {hint ? (
        <div
          className="header-panel"
          style={{ marginBottom: 8, fontSize: 13, borderLeft: "4px solid #faba14" }}
        >
          {hint}
        </div>
      ) : null}
      <section className="detail-panel" style={{ flex: 1, minHeight: 0 }}>
        <div className="asm-toolbar" style={{ flexShrink: 0 }}>
          <span className="toolbar-muted">
            {isElectron() ? "自动读取本机 t-startup.log" : "网页端无法读取本机文件，请用桌面版打开本页"}
          </span>
        </div>
        <div
          className="detail-scroll"
          style={{ flex: 1, minHeight: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}
        >
          <div
            ref={boxRef}
            style={{
              margin: 0,
              padding: 12,
              fontSize: 13,
              fontFamily: "Consolas, ui-monospace, monospace",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              border: "1px solid #e5e6eb",
              borderRadius: 8,
              flex: 1,
              minHeight: 0,
              overflowX: "hidden",
              overflowY: "auto",
              background: "#fafafa",
            }}
          >
            {!exists ? (
              "（暂无 t-startup.log）"
            ) : visibleLines.length > 0 ? (
              visibleLines.join("\n")
            ) : allLines.length > 0 ? (
              `（无匹配「${searchQuery}」）`
            ) : (
              "（日志为空）"
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
