import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import type { PaAgentStatus } from "./electronApiTypes";
import {
  paAgentClearLog,
  paAgentReadLog,
  paAgentStart,
  paAgentStatus,
  paAgentStop,
} from "./paAgentApi";

/**
 * PA_Agent 管理页：管理部署在本机 E:\别人的code\PA_Agent 的价格行为 AI K线分析
 * （PyQt6 桌面程序）。启动 = 后台拉起 .venv python run.py（程序窗口照常弹出，无终端
 * 黑窗）；显示 = 运行状态（进程匹配）+ 启动日志轮询展示。
 * 桌面版走主进程 IPC；纯浏览器（Electron 没开 / 局域网访问 Vite）自动降级走
 * chat-proxy 的 /api/pa-agent/*，控制的是 chat-proxy 所在机器上的 PA_Agent。
 * 页面只负责启停与日志，K线分析操作都在 PA_Agent 自己的窗口里进行。
 */

const POLL_MS = 3000;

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

export default function PaAgentPage() {
  const [status, setStatus] = useState<PaAgentStatus | null>(null);
  const [logExists, setLogExists] = useState(false);
  const [content, setContent] = useState("");
  const [mtimeMs, setMtimeMs] = useState(0);
  const [size, setSize] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [hint, setHint] = useState("");
  const [busy, setBusy] = useState<"" | "start" | "stop" | "clear">("");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const lineCountRef = useRef(0);

  const refresh = useCallback(async () => {
    try {
      const [nextStatus, log] = await Promise.all([paAgentStatus(), paAgentReadLog()]);
      setStatus(nextStatus);
      setLogExists(log.exists);
      setContent(log.content);
      setMtimeMs(log.mtimeMs);
      setSize(log.size);
    } catch (e) {
      setHint(
        `读取 PA_Agent 状态失败：${e instanceof Error ? e.message : String(e)}（浏览器模式需要本机或主机上的 chat-proxy 8787 在跑）`,
      );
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

  const startAgent = useCallback(async () => {
    setBusy("start");
    setHint("正在启动 PA_Agent…");
    try {
      const res = await paAgentStart();
      setHint(res.message);
      setRefreshTick((v) => v + 1);
    } catch (e) {
      setHint(`启动失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy("");
    }
  }, []);

  const stopAgent = useCallback(async () => {
    if (!window.confirm("确定停止 PA_Agent？未保存的分析内容会丢失。")) {
      return;
    }
    setBusy("stop");
    try {
      const res = await paAgentStop();
      setHint(res.message);
      setRefreshTick((v) => v + 1);
    } catch (e) {
      setHint(`停止失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy("");
    }
  }, []);

  const clearLog = useCallback(async () => {
    if (!window.confirm("确定清空 PA_Agent 启动日志？")) {
      return;
    }
    setBusy("clear");
    try {
      const res = await paAgentClearLog();
      if (res.ok) {
        setHint("已清空启动日志");
        setRefreshTick((v) => v + 1);
      } else {
        setHint(`清空失败：${res.error ?? "未知错误"}（PA_Agent 可能正在写日志）`);
      }
    } catch (e) {
      setHint(`清空失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy("");
    }
  }, []);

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

  const openProjectDir = useCallback(async () => {
    const dir = status?.projectDir;
    if (!dir) return;
    const api = getElectronApi();
    if (!api?.openPath) return;
    await api.openPath(dir);
  }, [status]);

  const running = status?.running ?? false;
  const statusLine = !status
    ? "正在读取 PA_Agent 状态…"
    : !status.installed
      ? `未找到 PA_Agent 部署：${status.projectDir}`
      : running
        ? `● 运行中（PID ${status.pids.join("、")}）`
        : "○ 未运行";

  const logMetaLine = !logExists
    ? "还没有启动日志：点上方「启动」后，stdout/stderr 会写入该文件"
    : `最后写入 ${formatMtime(mtimeMs)} · ${formatBytes(size)} · ${allLines.length} 行`;

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>
            PA Agent（价格行为 AI K线分析）
            <span
              style={{
                marginLeft: 10,
                fontSize: 13,
                fontWeight: 400,
                color: running ? "#1a7f37" : "#888",
              }}
            >
              {statusLine}
            </span>
          </div>
          <div className="toolbar-muted" style={{ fontSize: 12, marginBottom: 8 }}>
            {status?.installed ? `${status.projectDir} · 日志 ${logMetaLine}` : logMetaLine}
          </div>
          <details className="toolbar-muted" style={{ maxWidth: "72vw", fontSize: 12 }}>
            <summary style={{ cursor: "pointer", userSelect: "none" }}>说明（展开）</summary>
            <div style={{ marginTop: 6 }}>
            「启动」在后台拉起 .venv python run.py，PA_Agent 自己的程序窗口（PyQt）出现后，
            K线分析、追问、设置 API Key 都在那个窗口里做；本页负责启停、状态与启动日志。
            「停止」会结束整个进程树，等价于退出程序。状态按进程命令行匹配，
            用 py 启动器（py -3.x run.py）手动启动的实例检测不到。
            桌面版走 Electron 主进程；纯浏览器走 chat-proxy（8787）控制 PA_Agent 所在机器。
            PA_Agent 自身详细日志在项目 logs\pa_agent.log 与 logs\crash.log。
            </div>
          </details>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            disabled={busy !== ""}
            title="后台启动 PA_Agent（不弹终端，程序窗口照常出现）"
            onClick={() => void startAgent()}
          >
            {busy === "start" ? "启动中…" : "启动"}
          </button>
          <button
            type="button"
            disabled={busy !== "" || !running}
            title="结束 PA_Agent 进程树"
            onClick={() => void stopAgent()}
          >
            {busy === "stop" ? "停止中…" : "停止"}
          </button>
          <button
            type="button"
            disabled={!isElectron() || !status?.installed}
            title={isElectron() ? "在资源管理器中打开 PA_Agent 项目目录" : "打开项目目录仅桌面版支持"}
            onClick={() => void openProjectDir()}
          >
            打开项目
          </button>
          <button type="button" title="立即刷新状态与日志" onClick={() => setRefreshTick((v) => v + 1)}>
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
              {visibleLines.length > 0 ? `${visibleLines.length}/${allLines.length} 行` : "无匹配"}
            </span>
          ) : null}
          <button
            type="button"
            disabled={busy === "clear" || !logExists}
            title="清空 data/pa_agent_launcher.log"
            onClick={() => void clearLog()}
          >
            {busy === "clear" ? "清空中…" : "清空日志"}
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
            {isElectron()
              ? `日志文件：${status?.logPath ?? "data/pa_agent_launcher.log"}`
              : "浏览器模式：经 chat-proxy 控制其所在机器上的 PA_Agent（启动/停止/日志）"}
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
            {!logExists
              ? "（暂无 PA_Agent 启动日志）"
              : visibleLines.length > 0
                ? visibleLines.join("\n")
                : allLines.length > 0
                  ? `（无匹配「${searchQuery}」）`
                  : "（日志为空）"}
          </div>
        </div>
      </section>
    </div>
  );
}
