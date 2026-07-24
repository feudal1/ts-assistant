import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import type { ShellRunResult } from "./electronApiTypes";
import { SHELL_COMMAND_ROWS } from "./shellCommandRegistry";
import { fetchSwPluginHostInfo, swPluginRuntimeLogGetUrl, type SwPluginHostInfo } from "./swMcpClient";

function splitLogLines(text: string): string[] {
  if (!text) return [];
  return text.split(/\r?\n/);
}

function countLineMatches(lines: string[], query: string): number[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: number[] = [];
  lines.forEach((line, index) => {
    if (line.toLowerCase().includes(q)) hits.push(index);
  });
  return hits;
}

function highlightLine(line: string, query: string, active: boolean) {
  const q = query.trim();
  if (!q) return line;
  const lowerLine = line.toLowerCase();
  const lowerQ = q.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let hit = lowerLine.indexOf(lowerQ, cursor);
  while (hit >= 0) {
    if (hit > cursor) parts.push(line.slice(cursor, hit));
    parts.push(
      <mark
        key={`${hit}-${cursor}`}
        style={{
          background: active ? "#ffd666" : "#ffe58f",
          padding: 0,
        }}
      >
        {line.slice(hit, hit + q.length)}
      </mark>,
    );
    cursor = hit + q.length;
    hit = lowerLine.indexOf(lowerQ, cursor);
  }
  if (cursor < line.length) parts.push(line.slice(cursor));
  return parts.length > 0 ? parts : line;
}

const SW_PLUGIN_HOT_RELOAD = SHELL_COMMAND_ROWS.find(
  (r) => r.id === "sw-plugin-hot-reload",
)!;

async function resolveRuntimeLogFilePath(): Promise<string | null> {
  const api = getElectronApi();
  if (!api?.getPath) return null;
  const appData = await api.getPath("appData");
  return `${appData}\\SolidWorksAddinStudy\\plugin_runtime_log.txt`;
}

/** 从文件绝对路径得到所在目录（Windows / 混用斜杠） */
function directoryOfFilePath(filePath: string): string {
  const t = filePath.trim();
  if (!t) return "";
  const i = Math.max(t.lastIndexOf("\\"), t.lastIndexOf("/"));
  if (i <= 0) return "";
  return t.slice(0, i);
}

export default function SwPluginLogPage() {
  const [text, setText] = useState("");
  const [hint, setHint] = useState("");
  const [pollMs, setPollMs] = useState(1200);
  const [clearing, setClearing] = useState(false);
  const [hotReloadRunning, setHotReloadRunning] = useState(false);
  const [hotReloadResult, setHotReloadResult] = useState<ShellRunResult | null>(
    null,
  );
  const [openingSlotFolder, setOpeningSlotFolder] = useState(false);
  const [hostInfo, setHostInfo] = useState<SwPluginHostInfo | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [matchCursor, setMatchCursor] = useState(0);
  const [onlyMatchingLines, setOnlyMatchingLines] = useState(false);
  const bottomRef = useRef<HTMLPreElement>(null);
  const lineRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  /** HTTP 连通状态：仅在 true↔false 切换时更新 hint，轮询不中断 */
  const httpUpRef = useRef<boolean | null>(null);

  const logUrl = useMemo(() => swPluginRuntimeLogGetUrl(), []);

  const logLines = useMemo(() => splitLogLines(text), [text]);
  const matchLineIndices = useMemo(
    () => countLineMatches(logLines, searchQuery),
    [logLines, searchQuery],
  );
  const activeMatchLine =
    matchLineIndices.length > 0
      ? matchLineIndices[((matchCursor % matchLineIndices.length) + matchLineIndices.length) % matchLineIndices.length]
      : -1;

  const visibleLineEntries = useMemo(() => {
    const q = searchQuery.trim();
    if (!onlyMatchingLines || !q) {
      return logLines.map((line, index) => ({ line, index }));
    }
    return matchLineIndices.map((index) => ({ line: logLines[index] ?? "", index }));
  }, [logLines, matchLineIndices, onlyMatchingLines, searchQuery]);

  const gotoMatch = useCallback(
    (direction: 1 | -1) => {
      if (matchLineIndices.length === 0) return;
      setMatchCursor((prev) => {
        const len = matchLineIndices.length;
        const next = (prev + direction + len) % len;
        const lineIndex = matchLineIndices[next] ?? -1;
        window.requestAnimationFrame(() => {
          const el = lineRefs.current.get(lineIndex);
          el?.scrollIntoView({ block: "center", behavior: "smooth" });
        });
        return next;
      });
    },
    [matchLineIndices],
  );

  const markHttpDown = useCallback((message: string) => {
    if (httpUpRef.current === false) return;
    httpUpRef.current = false;
    setHint(message);
    if (import.meta.env.DEV) {
      console.warn("[sw-plugin-log]", message);
    }
  }, []);

  const markHttpUp = useCallback((t: string) => {
    const reconnected = httpUpRef.current === false;
    httpUpRef.current = true;
    setText(t);
    const hint = reconnected
      ? `已恢复连接 · ${t.length} 字符 · ${logUrl}`
      : `${t.length} 字符 · ${logUrl}（后端无内容时占位符仍会变灰说明已连通）`;
    setHint(hint);
    if (import.meta.env.DEV && reconnected) {
      console.info("[sw-plugin-log]", hint);
    }
  }, [logUrl]);

  const load = useCallback(async () => {
    const tryHttp = async (): Promise<boolean> => {
      if (!logUrl) {
        setHint(
          "未解析到日志地址（非浏览器环境？）。请在 .env 配置 VITE_CHAT_API_URL 或 VITE_SW_BRIDGE_URL。",
        );
        return false;
      }
      try {
        const r = await fetch(logUrl, { cache: "no-store" });
        const t = await r.text().catch(() => "");
        if (!r.ok) {
          markHttpDown(
            `HTTP ${r.status} — ${logUrl}${t.trim() ? ` · ${t.trim().slice(0, 200)}` : ""} · 插件 HTTP 不可用，轮询中…`,
          );
          return false;
        }
        markHttpUp(t);
        return true;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        markHttpDown(
          `请求失败「${msg}」— ${logUrl} · 请先启动 chat-proxy(8787) 与 SolidWorks 插件监听(8789) · 轮询中…`,
        );
        return false;
      }
    };

    const tryFile = async (): Promise<boolean> => {
      const api = getElectronApi();
      if (!api?.readTextFile) return false;
      try {
        const p = await resolveRuntimeLogFilePath();
        if (!p) return false;
        const raw = await api.readTextFile(p);
        setText(raw);
        if (httpUpRef.current !== false) {
          setHint(`来源：本机 ${p}`);
        }
        return true;
      } catch {
        return false;
      }
    };

    if (await tryHttp()) return;
    if (await tryFile()) return;

    setHint((h) =>
      h.trim().length > 0
        ? h
        : `无法通过 HTTP 或读盘加载日志。请求：${logUrl || "—"}`,
    );
  }, [logUrl, markHttpDown, markHttpUp]);

  const copyLog = useCallback(async () => {
    const payload = text;
    if (!payload) {
      setHint("当前日志为空，无可复制内容");
      return;
    }
    try {
      await navigator.clipboard.writeText(payload);
      setHint(`已复制 ${payload.length} 字符到剪贴板`);
    } catch (e) {
      try {
        window.prompt("复制以下日志（Ctrl+C）：", payload);
        setHint(`已弹出日志供手动复制 · ${payload.length} 字符`);
      } catch {
        const msg = e instanceof Error ? e.message : String(e);
        setHint(`复制失败：${msg}`);
      }
    }
  }, [text]);

  const clearLog = useCallback(async () => {
    setClearing(true);
    try {
      const tryHttp = async (): Promise<boolean> => {
        if (!logUrl) return false;
        try {
          const r = await fetch(logUrl, { method: "DELETE", cache: "no-store" });
          const t = await r.text().catch(() => "");
          if (!r.ok) {
            setHint(
              `清空失败 HTTP ${r.status} — ${logUrl}${t.trim() ? ` · ${t.trim().slice(0, 200)}` : ""}`,
            );
            return false;
          }
          setText("");
          setHint(`已清空 · ${t.trim() || "ok"} · ${logUrl}`);
          return true;
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          setHint(`清空请求失败「${msg}」— ${logUrl}`);
          return false;
        }
      };

      const tryFile = async (): Promise<boolean> => {
        const api = getElectronApi();
        if (!api?.writeTextFile) return false;
        try {
          const p = await resolveRuntimeLogFilePath();
          if (!p) return false;
          await api.writeTextFile(p, "");
          setText("");
          setHint(`已清空 · ${p}`);
          return true;
        } catch {
          return false;
        }
      };

      if (await tryHttp()) return;
      if (await tryFile()) return;

      setHint((h) =>
        h.trim().length > 0
          ? h
          : `无法清空（HTTP DELETE 与写盘均失败）。请求：${logUrl || "—"}`,
      );
    } finally {
      setClearing(false);
    }
  }, [logUrl]);

  const openCoreSlotFolder = useCallback(async () => {
    setOpeningSlotFolder(true);
    try {
      const info = await fetchSwPluginHostInfo();
      if (!info.connected) {
        setHint(info.message || "无法连接插件桥，请先启动 SolidWorks 并加载插件（8789）");
        return;
      }
      const corePath = info.pluginCorePath?.trim();
      if (!corePath) {
        setHint("未获取到当前 core DLL 路径");
        return;
      }
      const slotDir = directoryOfFilePath(corePath);
      if (!slotDir) {
        setHint(`无法从路径解析 slot 目录：${corePath}`);
        return;
      }
      const api = getElectronApi();
      if (isElectron() && api?.openPath) {
        const err = await api.openPath(slotDir);
        setHint(err ? `打开 slot 文件夹失败：${err}` : `已打开 core slot：${slotDir}`);
        return;
      }
      try {
        await navigator.clipboard.writeText(slotDir);
        setHint(`已复制 slot 路径到剪贴板：${slotDir}`);
      } catch {
        setHint(`slot 路径：${slotDir}（请用 Electron 版直接打开）`);
      }
    } finally {
      setOpeningSlotFolder(false);
    }
  }, []);

  const refreshHostInfo = useCallback(async () => {
    setHostInfo(await fetchSwPluginHostInfo());
  }, [setHostInfo]);

  const runHotReload = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.runShellCommand) {
      alert("需要 Electron 环境才能执行编译并热重载。");
      return;
    }
    setHotReloadRunning(true);
    setHotReloadResult(null);
    try {
      const res = await api.runShellCommand({
        commandId: SW_PLUGIN_HOT_RELOAD.id,
      });
      setHotReloadResult(res);
      if (res.success) {
        setHint(`${SW_PLUGIN_HOT_RELOAD.label} 已完成 · 正在刷新日志…`);
        window.setTimeout(() => { void load(); void refreshHostInfo(); }, 1200);
      }
    } catch (e) {
      setHotReloadResult({
        success: false,
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setHotReloadRunning(false);
    }
  }, [load, refreshHostInfo]);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), pollMs);
    return () => window.clearInterval(id);
  }, [load, pollMs]);

  useEffect(() => {
    void refreshHostInfo();
    const id = window.setInterval(() => void refreshHostInfo(), pollMs);
    return () => window.clearInterval(id);
  }, [refreshHostInfo, pollMs]);

  useEffect(() => {
    if (searchQuery.trim()) {
      setMatchCursor(0);
    }
  }, [searchQuery, text]);

  useEffect(() => {
    if (searchQuery.trim() && matchLineIndices.length > 0) {
      const lineIndex = matchLineIndices[0] ?? -1;
      window.requestAnimationFrame(() => {
        const el = lineRefs.current.get(lineIndex);
        el?.scrollIntoView({ block: "center", behavior: "smooth" });
      });
      return;
    }
    const el = bottomRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [text, searchQuery, matchLineIndices]);

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>SolidWorks 插件日志</div>
          <div className="toolbar-muted" style={{ fontSize: 12, marginBottom: 8 }}>
            {hostInfo?.connected
              ? `当前 SW 插件：版本 ${hostInfo.pluginVersion ?? "—"} · 创建时间 ${hostInfo.pluginCoreBuildTime ?? "—"}`
              : hostInfo
                ? `未连接：${hostInfo.message ?? "—"}`
                : "正在获取插件信息…"}
          </div>
          <div className="toolbar-muted" style={{ maxWidth: "72vw" }}>
            Console 镜像至 Roaming：<code>SolidWorksAddinStudy/plugin_runtime_log.txt</code>
            ，不再弹出 SW 侧的「实时输出」窗口；本页调用 <code>GET /api/sw-plugin-log</code>{" "}
            拉取末尾约 96KB（或通过 Electron 直接读日志文件）；「清空」对应{" "}
            <code>DELETE /api/sw-plugin-log</code>
            （Electron 下亦可直接写空文件）。
            <strong>仅</strong> <code>Console.WriteLine</code> 会进入此日志；SolidWorks 弹窗{" "}
            <code>SendMsgToUser</code> 不会，浏览器 DevTools 控制台也看不到插件输出。
            {logUrl ? (
              <>
                {" "}
                当前请求：<code style={{ wordBreak: "break-all" }}>{logUrl}</code>
              </>
            ) : null}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {isElectron() ? (
            <button
              type="button"
              className="primary"
              disabled={hotReloadRunning}
              title={SW_PLUGIN_HOT_RELOAD.description}
              onClick={() => void runHotReload()}
            >
              {hotReloadRunning ? "编译热重载中…" : SW_PLUGIN_HOT_RELOAD.label}
            </button>
          ) : null}
          <button
            type="button"
            disabled={openingSlotFolder}
            title="经 get_plugin_host_info 打开当前加载的 core slot 目录（含 sw_plugin.dll 与调试制品）"
            onClick={() => void openCoreSlotFolder()}
          >
            {openingSlotFolder ? "打开中…" : "打开 slot 文件夹"}
          </button>
          <button
            type="button"
            disabled={!text}
            title="将当前显示的日志全文复制到剪贴板"
            onClick={() => void copyLog()}
          >
            复制日志
          </button>
          <label className="toolbar-muted" style={{ display: "flex", gap: 6, alignItems: "center" }}>
            查找
            <input
              type="search"
              value={searchQuery}
              placeholder="关键字…"
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  gotoMatch(e.shiftKey ? -1 : 1);
                }
              }}
              style={{ width: 160 }}
            />
          </label>
          {searchQuery.trim() ? (
            <>
              <span className="toolbar-muted">
                {matchLineIndices.length > 0
                  ? `${matchCursor + 1}/${matchLineIndices.length} 行`
                  : "无匹配"}
              </span>
              <button
                type="button"
                disabled={matchLineIndices.length === 0}
                onClick={() => gotoMatch(-1)}
              >
                上一处
              </button>
              <button
                type="button"
                disabled={matchLineIndices.length === 0}
                onClick={() => gotoMatch(1)}
              >
                下一处
              </button>
              <label className="toolbar-muted" style={{ display: "flex", gap: 4, alignItems: "center" }}>
                <input
                  type="checkbox"
                  checked={onlyMatchingLines}
                  onChange={(e) => setOnlyMatchingLines(e.target.checked)}
                />
                仅匹配行
              </label>
            </>
          ) : null}
          <button
            type="button"
            disabled={clearing}
            onClick={() => void clearLog()}
          >
            {clearing ? "清空中…" : "清空日志"}
          </button>
          <label className="toolbar-muted" style={{ display: "flex", gap: 6, alignItems: "center" }}>
            轮询(ms)
            <input
              type="number"
              min={400}
              step={100}
              value={pollMs}
              onChange={(e) => setPollMs(Math.max(400, Number(e.target.value) || 1200))}
              style={{ width: 84 }}
            />
          </label>
        </div>
      </header>
      {hotReloadResult && !hotReloadResult.success ? (
        <div
          className="header-panel"
          style={{
            marginBottom: 8,
            fontSize: 13,
            borderLeft: "4px solid #f53f3f",
          }}
        >
          <strong>热重载失败</strong>
          <pre
            style={{
              margin: "8px 0 0",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              maxHeight: 160,
              overflow: "auto",
            }}
          >
            {hotReloadResult.message}
            {hotReloadResult.output ? `\n\n${hotReloadResult.output}` : ""}
          </pre>
        </div>
      ) : null}
      <section className="detail-panel" style={{ flex: 1, minHeight: 0 }}>
        <div className="asm-toolbar" style={{ flexShrink: 0 }}>
          <span className="toolbar-muted">{hint || "…"}</span>
        </div>
        <div className="detail-scroll" style={{ flex: 1, minHeight: 0 }}>
          <pre
            ref={bottomRef}
            style={{
              margin: 0,
              padding: 12,
              fontSize: 14,
              fontFamily: "Consolas, ui-monospace, monospace",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              border: "1px solid #e5e6eb",
              borderRadius: 8,
              minHeight: "48vh",
              maxHeight: "72vh",
              overflow: "auto",
              background: "#fafafa",
            }}
          >
            {visibleLineEntries.length > 0 ? (
              visibleLineEntries.map(({ line, index }) => (
                <div
                  key={`log-line-${index}`}
                  ref={(el) => {
                    if (el) lineRefs.current.set(index, el);
                    else lineRefs.current.delete(index);
                  }}
                  style={{
                    background:
                      index === activeMatchLine ? "rgba(255, 214, 102, 0.35)" : undefined,
                  }}
                >
                  {highlightLine(line, searchQuery, index === activeMatchLine)}
                  {index < logLines.length - 1 ? "\n" : null}
                </div>
              ))
            ) : (
              searchQuery.trim()
                ? `（无匹配「${searchQuery}」；可取消「仅匹配行」查看全文）`
                : "（暂无内容；插件加载后执行的命令会向日志追加 Console 输出。）"
            )}
          </pre>
        </div>
      </section>
    </div>
  );
}
