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

/** 断连状态文案：固定一条，勿轮询切换 fetch failed / 桥不可用等 */
const DISCONNECT_STATUS = "未连接（SolidWorks 插件桥不可用）";
const CONNECT_STREAK_NEEDED = 2;
const DISCONNECT_STREAK_NEEDED = 3;

async function resolveRuntimeLogFilePath(): Promise<string | null> {
  const api = getElectronApi();
  if (!api?.getPath) return null;
  const appData = await api.getPath("appData");
  return `${appData}\\SolidWorksAddinStudy\\plugin_runtime_log.txt`;
}

async function resolveCaxaBridgeLogFilePath(): Promise<string | null> {
  const api = getElectronApi();
  if (!api?.getPath) return null;
  const temp = await api.getPath("temp");
  return `${temp}\\mycaxa-bridge.log`;
}

async function resolveCadBridgeLogFilePath(): Promise<string | null> {
  const api = getElectronApi();
  if (!api?.getPath) return null;
  const temp = await api.getPath("temp");
  return `${temp}\\mycad-bridge.log`;
}

function mergePluginLogText(swText: string, caxaText: string, cadText: string): string {
  const sw = swText.trimEnd();
  // CAD / CAXA 若已写入共享 plugin_runtime_log.txt（带 [CAD] / [CAXA] 标记），不再重复拼专属文件
  const caxa = sw.includes("[CAXA]") ? "" : caxaText.trimEnd();
  const cad = sw.includes("[CAD]") ? "" : cadText.trimEnd();
  const sections: string[] = [];
  if (sw) sections.push(`===== SolidWorks 插件日志 =====\n${sw}`);
  if (caxa) sections.push(`===== CAXA 命令桥日志 =====\n${caxa}`);
  if (cad) sections.push(`===== CAD 插件日志 =====\n${cad}`);
  return sections.length > 0 ? sections.join("\n\n") : "";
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
  /** unknown | up | down —— 与 hostInfo 分离，避免 message 文案抖动 */
  const [linkStatus, setLinkStatus] = useState<"unknown" | "up" | "down">("unknown");
  const [hostInfo, setHostInfo] = useState<SwPluginHostInfo | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [matchCursor, setMatchCursor] = useState(0);
  const [onlyMatchingLines, setOnlyMatchingLines] = useState(false);
  const bottomRef = useRef<HTMLPreElement>(null);
  const lineRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const linkStatusRef = useRef<"unknown" | "up" | "down">("unknown");
  const upStreakRef = useRef(0);
  const downStreakRef = useRef(0);
  const pollGenRef = useRef(0);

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

  const applyLinkDown = useCallback(() => {
    if (linkStatusRef.current === "down") return;
    linkStatusRef.current = "down";
    upStreakRef.current = 0;
    setLinkStatus("down");
    setHostInfo({ connected: false, message: DISCONNECT_STATUS });
    setHint(DISCONNECT_STATUS);
  }, []);

  const applyLinkUp = useCallback((t: string, info: SwPluginHostInfo) => {
    const wasDown = linkStatusRef.current !== "up";
    linkStatusRef.current = "up";
    downStreakRef.current = 0;
    setLinkStatus("up");
    setText((prev) => (prev === t ? prev : t));
    setHostInfo((prev) => {
      if (
        prev &&
        prev.connected === info.connected &&
        prev.pluginVersion === info.pluginVersion &&
        prev.pluginCoreBuildTime === info.pluginCoreBuildTime &&
        prev.pluginCorePath === info.pluginCorePath
      ) {
        return prev;
      }
      return info;
    });
    const nextHint = wasDown ? `已恢复连接 · ${t.length} 字符` : `${t.length} 字符`;
    setHint((prev) => (prev === nextHint ? prev : nextHint));
  }, []);

  const readCaxaLogFromFileQuiet = useCallback(async (): Promise<string | null> => {
    const api = getElectronApi();
    if (!api?.readTextFile) return null;
    try {
      const p = await resolveCaxaBridgeLogFilePath();
      if (!p) return null;
      return await api.readTextFile(p);
    } catch {
      return null;
    }
  }, []);

  const readCadLogFromFileQuiet = useCallback(async (): Promise<string | null> => {
    const api = getElectronApi();
    if (!api?.readTextFile) return null;
    try {
      const p = await resolveCadBridgeLogFilePath();
      if (!p) return null;
      return await api.readTextFile(p);
    } catch {
      return null;
    }
  }, []);

  const readLogFromFileQuiet = useCallback(async (): Promise<string | null> => {
    const api = getElectronApi();
    if (!api?.readTextFile) return null;
    try {
      const p = await resolveRuntimeLogFilePath();
      const swText = p ? await api.readTextFile(p) : "";
      const caxaText = await readCaxaLogFromFileQuiet();
      const cadText = await readCadLogFromFileQuiet();
      if (!swText && caxaText === null && cadText === null) return null;
      return mergePluginLogText(swText, caxaText ?? "", cadText ?? "");
    } catch {
      return null;
    }
  }, [readCaxaLogFromFileQuiet, readCadLogFromFileQuiet]);

  /** 合并轮询：宿主 + 日志；升/降连都要连续多次才改状态条 */
  const poll = useCallback(async () => {
    const gen = ++pollGenRef.current;

    const info = await fetchSwPluginHostInfo();
    if (gen !== pollGenRef.current) return;

    let logText: string | null = null;
    if (logUrl) {
      try {
        const r = await fetch(logUrl, { cache: "no-store" });
        if (gen !== pollGenRef.current) return;
        if (r.ok) {
          logText = await r.text().catch(() => "");
        }
      } catch {
        // 代理/桥不可用
      }
    }
    if (gen !== pollGenRef.current) return;
    if (logText !== null) {
      const caxaText = await readCaxaLogFromFileQuiet();
      const cadText = await readCadLogFromFileQuiet();
      if (gen !== pollGenRef.current) return;
      if (caxaText !== null || cadText !== null) {
        logText = mergePluginLogText(logText, caxaText ?? "", cadText ?? "");
      }
    }

    const probeOk = info.connected && logText !== null;

    if (probeOk) {
      downStreakRef.current = 0;
      upStreakRef.current += 1;
      if (linkStatusRef.current === "up" || upStreakRef.current >= CONNECT_STREAK_NEEDED) {
        applyLinkUp(logText!, info);
      } else {
        // 尚未达到升连阈值：只静默刷新正文，状态条保持未连接
        setText((prev) => (prev === logText! ? prev : logText!));
      }
      return;
    }

    upStreakRef.current = 0;
    downStreakRef.current += 1;
    // 首次检测或已连续失败够次数 → 钉死未连接；已连接时偶发失败不立刻翻脸
    if (
      linkStatusRef.current === "unknown" ||
      linkStatusRef.current === "down" ||
      downStreakRef.current >= DISCONNECT_STREAK_NEEDED
    ) {
      applyLinkDown();
    }

    const fromFile = await readLogFromFileQuiet();
    if (gen !== pollGenRef.current) return;
    if (fromFile !== null) {
      setText((prev) => (prev === fromFile ? prev : fromFile));
    }
  }, [applyLinkDown, applyLinkUp, logUrl, readCaxaLogFromFileQuiet, readCadLogFromFileQuiet, readLogFromFileQuiet]);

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
      let detail = "";
      const tryHttp = async (): Promise<boolean> => {
        if (!logUrl) return false;
        try {
          const r = await fetch(logUrl, { method: "DELETE", cache: "no-store" });
          const t = await r.text().catch(() => "");
          if (!r.ok) {
            detail = `HTTP ${r.status} — ${logUrl}${t.trim() ? ` · ${t.trim().slice(0, 200)}` : ""}`;
            return false;
          }
          return true;
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          detail = `请求失败「${msg}」— ${logUrl}`;
          return false;
        }
      };

      const tryFile = async (pathResolver: () => Promise<string | null>): Promise<boolean> => {
        const api = getElectronApi();
        if (!api?.writeTextFile) return false;
        try {
          const p = await pathResolver();
          if (!p) return false;
          await api.writeTextFile(p, "");
          return true;
        } catch {
          return false;
        }
      };

      let clearedSw = await tryHttp();
      if (!clearedSw) {
        clearedSw = await tryFile(resolveRuntimeLogFilePath);
      }
      const clearedCaxa = await tryFile(resolveCaxaBridgeLogFilePath);
      const clearedCad = await tryFile(resolveCadBridgeLogFilePath);
      if (clearedSw || clearedCaxa || clearedCad) {
        setText("");
        const parts = [
          clearedSw ? "SolidWorks" : "",
          clearedCaxa ? "CAXA" : "",
          clearedCad ? "CAD" : "",
        ].filter(Boolean);
        setHint(`已清空 ${parts.join(" + ")} 日志`);
        return;
      }

      setHint(`无法清空日志${detail ? `：${detail}` : `（请求：${logUrl || "—"}）`}`);
    } finally {
      setClearing(false);
    }
  }, [logUrl]);

  const openCoreSlotFolder = useCallback(async () => {
    setOpeningSlotFolder(true);
    try {
      const info = await fetchSwPluginHostInfo();
      if (!info.connected) {
        setHint(DISCONNECT_STATUS);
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
        upStreakRef.current = CONNECT_STREAK_NEEDED;
        window.setTimeout(() => { void poll(); }, 1200);
      }
    } catch (e) {
      setHotReloadResult({
        success: false,
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setHotReloadRunning(false);
    }
  }, [poll]);

  useEffect(() => {
    void poll();
    // 断连时放慢轮询，减少无意义请求与 UI 抖动
    const ms = linkStatus === "down" ? Math.max(pollMs, 4000) : pollMs;
    const id = window.setInterval(() => void poll(), ms);
    return () => window.clearInterval(id);
  }, [poll, pollMs, linkStatus]);

  useEffect(() => {
    if (searchQuery.trim()) {
      setMatchCursor(0);
    }
  }, [searchQuery, text]);

  const prevTextLenRef = useRef(0);
  useEffect(() => {
    if (searchQuery.trim() && matchLineIndices.length > 0) {
      const lineIndex = matchLineIndices[0] ?? -1;
      window.requestAnimationFrame(() => {
        const el = lineRefs.current.get(lineIndex);
        el?.scrollIntoView({ block: "center", behavior: "smooth" });
      });
      prevTextLenRef.current = text.length;
      return;
    }
    const el = bottomRef.current;
    if (!el) return;
    const grew = text.length > prevTextLenRef.current;
    prevTextLenRef.current = text.length;
    if (!grew && text.length > 0) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < 48 || text.length === 0) {
      el.scrollTop = el.scrollHeight;
    }
  }, [text, searchQuery, matchLineIndices]);

  const statusLine =
    linkStatus === "up"
      ? `当前 SW 插件：版本 ${hostInfo?.pluginVersion ?? "—"} · 创建时间 ${hostInfo?.pluginCoreBuildTime ?? "—"}`
      : linkStatus === "down"
        ? DISCONNECT_STATUS
        : "正在检测插件桥…";

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>插件日志（SolidWorks + CAXA + CAD）</div>
          <div className="toolbar-muted" style={{ fontSize: 12, marginBottom: 8 }}>
            {statusLine}
          </div>
          <details className="toolbar-muted" style={{ maxWidth: "72vw", fontSize: 12 }}>
            <summary style={{ cursor: "pointer", userSelect: "none" }}>
              日志说明（展开）
            </summary>
            <div style={{ marginTop: 6 }}>
              SolidWorks Console 镜像文件：<code>Roaming/SolidWorksAddinStudy/plugin_runtime_log.txt</code>；
              Electron 版同时读取 CAXA：<code>Temp/mycaxa-bridge.log</code>、CAD：<code>Temp/mycad-bridge.log</code>；
              CAXA/CAD 亦写入共享日志（带 <code>[CAXA]</code> / <code>[CAD]</code> 标记）。
              本页 <code>GET/DELETE /api/sw-plugin-log</code>。
              {logUrl ? (
                <>
                  {" "}
                  请求：<code style={{ wordBreak: "break-all" }}>{logUrl}</code>
                </>
              ) : null}
            </div>
          </details>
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
        {/* 外层不滚动，避免与 pre 双滚筒条在临界高度显隐闪烁 */}
        <div
          className="detail-scroll"
          style={{ flex: 1, minHeight: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}
        >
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
              flex: 1,
              minHeight: 0,
              overflowX: "hidden",
              overflowY: "auto",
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
