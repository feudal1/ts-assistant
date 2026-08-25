import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import type { ShellRunResult } from "./electronApiTypes";
import { SHELL_COMMAND_ROWS } from "./shellCommandRegistry";
import { fetchSwPluginHostInfo, swPluginLogsGetUrl, type SwPluginHostInfo } from "./swMcpClient";

type PluginLogRecord = {
  id: number;
  timestamp: number;
  year?: number;
  month?: number;
  day?: number;
  localDate?: string;
  plugin: string;
  title: string;
  content: string;
  callerFolder?: string;
};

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

function directoryOfFilePath(filePath: string): string {
  const t = filePath.trim();
  if (!t) return "";
  const i = Math.max(t.lastIndexOf("\\"), t.lastIndexOf("/"));
  return i > 0 ? t.slice(0, i) : "";
}

function displayPluginName(plugin: string): string {
  return plugin.trim().toLowerCase() === "solidworks" ? "SW" : plugin;
}

function displayLogTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function localDayKeyFromTimestamp(timestamp: number): string {
  const d = new Date(timestamp);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function recordDayKey(record: PluginLogRecord): string {
  const stored = record.localDate?.trim() ?? "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(stored)) return stored;
  if (record.year && record.month && record.day) {
    return `${record.year}-${String(record.month).padStart(2, "0")}-${String(record.day).padStart(2, "0")}`;
  }
  return localDayKeyFromTimestamp(record.timestamp);
}

function formatDayDividerLabel(record: PluginLogRecord): string {
  const key = recordDayKey(record);
  const now = new Date();
  const todayKey = localDayKeyFromTimestamp(now.getTime());
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterdayKey = localDayKeyFromTimestamp(yesterday.getTime());
  const weekday = new Date(`${key}T00:00:00`).toLocaleDateString("zh-CN", { weekday: "short" });
  if (key === todayKey) return `今天 ${key} ${weekday}`;
  if (key === yesterdayKey) return `昨天 ${key} ${weekday}`;
  return `${key} ${weekday}`;
}

function displayLogStamp(record: PluginLogRecord): string {
  return `${recordDayKey(record)} ${displayLogTime(record.timestamp)}`;
}

function recordSearchHaystack(record: PluginLogRecord): string {
  return [
    record.title,
    record.plugin,
    displayPluginName(record.plugin),
    record.callerFolder ?? "",
    record.localDate ?? "",
    displayLogStamp(record),
  ].join("\n");
}

export default function SwPluginLogPage() {
  const [records, setRecords] = useState<PluginLogRecord[]>([]);
  const [detailPopupRecord, setDetailPopupRecord] = useState<PluginLogRecord | null>(null);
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
  const [onlyMatchingRows, setOnlyMatchingRows] = useState(false);
  const [detailSearchQuery, setDetailSearchQuery] = useState("");
  const [detailMatchCursor, setDetailMatchCursor] = useState(0);
  const [newLogPopup, setNewLogPopup] = useState<PluginLogRecord | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<Map<number, HTMLElement>>(new Map());
  const detailLineRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const linkStatusRef = useRef<"unknown" | "up" | "down">("unknown");
  const upStreakRef = useRef(0);
  const downStreakRef = useRef(0);
  const pollGenRef = useRef(0);
  const newestLogIdRef = useRef<number | null>(null);
  const popupTimerRef = useRef<number | null>(null);

  const recordsUrl = useMemo(() => swPluginLogsGetUrl(), []);
  const matchRecordIds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [] as number[];
    return records
      .filter((record) => recordSearchHaystack(record).toLowerCase().includes(q))
      .map((record) => record.id);
  }, [records, searchQuery]);
  const activeMatchRecordId =
    matchRecordIds.length > 0
      ? matchRecordIds[((matchCursor % matchRecordIds.length) + matchRecordIds.length) % matchRecordIds.length]
      : -1;
  const visibleRecords = useMemo(() => {
    if (!onlyMatchingRows || !searchQuery.trim()) return records;
    const hits = new Set(matchRecordIds);
    return records.filter((record) => hits.has(record.id));
  }, [matchRecordIds, onlyMatchingRows, records, searchQuery]);

  const detailLines = useMemo(
    () => (detailPopupRecord ? detailPopupRecord.content.split(/\r?\n/) : []),
    [detailPopupRecord],
  );
  const detailMatchLineIndices = useMemo(
    () => countLineMatches(detailLines, detailSearchQuery),
    [detailLines, detailSearchQuery],
  );
  const activeDetailMatchLine =
    detailMatchLineIndices.length > 0
      ? detailMatchLineIndices[
          ((detailMatchCursor % detailMatchLineIndices.length) + detailMatchLineIndices.length)
            % detailMatchLineIndices.length
        ]
      : -1;

  const gotoMatch = useCallback(
    (direction: 1 | -1) => {
      if (matchRecordIds.length === 0) return;
      setMatchCursor((prev) => {
        const len = matchRecordIds.length;
        const next = (prev + direction + len) % len;
        const recordId = matchRecordIds[next] ?? -1;
        window.requestAnimationFrame(() => {
          rowRefs.current.get(recordId)?.scrollIntoView({ block: "center", behavior: "smooth" });
        });
        return next;
      });
    },
    [matchRecordIds],
  );

  const gotoDetailMatch = useCallback(
    (direction: 1 | -1) => {
      if (detailMatchLineIndices.length === 0) return;
      setDetailMatchCursor((prev) => {
        const len = detailMatchLineIndices.length;
        const next = (prev + direction + len) % len;
        const lineIndex = detailMatchLineIndices[next] ?? -1;
        window.requestAnimationFrame(() => {
          detailLineRefs.current.get(lineIndex)?.scrollIntoView({ block: "center", behavior: "smooth" });
        });
        return next;
      });
    },
    [detailMatchLineIndices],
  );

  const applyLinkDown = useCallback(() => {
    if (linkStatusRef.current === "down") return;
    linkStatusRef.current = "down";
    upStreakRef.current = 0;
    setLinkStatus("down");
    setHostInfo({ connected: false, message: DISCONNECT_STATUS });
    setHint(DISCONNECT_STATUS);
  }, []);

  const applyLinkUp = useCallback((info: SwPluginHostInfo) => {
    const wasDown = linkStatusRef.current !== "up";
    linkStatusRef.current = "up";
    downStreakRef.current = 0;
    setLinkStatus("up");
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
    const nextHint = wasDown ? "已恢复连接 · 日志数据库已连接" : "日志数据库已连接";
    setHint((prev) => (prev === nextHint ? prev : nextHint));
  }, []);

  /** 轮询宿主状态与插件日志数据库；页面不再读取任何文本日志文件。 */
  const poll = useCallback(async () => {
    const gen = ++pollGenRef.current;

    const info = await fetchSwPluginHostInfo();
    if (gen !== pollGenRef.current) return;
    let databaseOk = false;
    if (recordsUrl) {
      try {
        const r = await fetch(recordsUrl, { cache: "no-store" });
        if (gen !== pollGenRef.current) return;
        if (r.ok) {
          const raw: unknown = await r.json();
          if (Array.isArray(raw)) {
            databaseOk = true;
            const nextRecords = raw.filter((item): item is PluginLogRecord => {
              if (!item || typeof item !== "object") return false;
              const o = item as Partial<PluginLogRecord>;
              return typeof o.id === "number" && typeof o.timestamp === "number" &&
                typeof o.plugin === "string" && typeof o.title === "string" &&
                typeof o.content === "string";
            }).map((item) => {
              const o = item as PluginLogRecord;
              return {
                ...o,
                year: typeof o.year === "number" ? o.year : undefined,
                month: typeof o.month === "number" ? o.month : undefined,
                day: typeof o.day === "number" ? o.day : undefined,
                localDate: typeof o.localDate === "string" ? o.localDate : undefined,
                callerFolder: typeof o.callerFolder === "string" ? o.callerFolder : undefined,
              };
            }).sort((a, b) => b.timestamp - a.timestamp || b.id - a.id);
            const newest = nextRecords[0] ?? null;
            if (newestLogIdRef.current == null) {
              newestLogIdRef.current = newest?.id ?? null;
            } else if (newest && newest.id > newestLogIdRef.current) {
              newestLogIdRef.current = newest.id;
              setNewLogPopup(newest);
              if (popupTimerRef.current != null) window.clearTimeout(popupTimerRef.current);
              popupTimerRef.current = window.setTimeout(() => setNewLogPopup(null), 6000);
            }
            setRecords(nextRecords);
          }
        }
      } catch {
        // 数据库接口不可用时显示断连状态，不回退到文本日志
      }
    }

    const probeOk = info.connected && databaseOk;

    if (probeOk) {
      downStreakRef.current = 0;
      upStreakRef.current += 1;
      if (linkStatusRef.current === "up" || upStreakRef.current >= CONNECT_STREAK_NEEDED) {
        applyLinkUp(info);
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

  }, [applyLinkDown, applyLinkUp, recordsUrl]);

  const copyLog = useCallback(async () => {
    const payload = records.map((record) =>
      `[${record.plugin}] ${record.title}\n${record.content}`,
    ).join("\n\n");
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
  }, [records]);

  const copyRecord = useCallback(async (record: PluginLogRecord) => {
    try {
      await navigator.clipboard.writeText(record.content);
      setHint(`已复制「${record.title}」· ${record.content.length} 字符`);
    } catch {
      window.prompt(`复制「${record.title}」日志（Ctrl+C）：`, record.content);
    }
  }, []);

  const clearLog = useCallback(async () => {
    setClearing(true);
    try {
      if (!recordsUrl) {
        setHint("日志数据库接口不可用");
        return;
      }
      const r = await fetch(recordsUrl, { method: "DELETE", cache: "no-store" });
      if (r.ok) {
        setRecords([]);
        setHint("已清空日志数据库");
        return;
      }
      setHint(`无法清空日志数据库（HTTP ${r.status}）`);
    } catch (e) {
      setHint(`无法清空日志数据库：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setClearing(false);
    }
  }, [recordsUrl]);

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
    return () => {
      if (popupTimerRef.current != null) window.clearTimeout(popupTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (searchQuery.trim()) {
      setMatchCursor(0);
    }
  }, [searchQuery, records]);

  useEffect(() => {
    setDetailSearchQuery("");
    setDetailMatchCursor(0);
    detailLineRefs.current.clear();
  }, [detailPopupRecord?.id]);

  const prevTextLenRef = useRef(0);
  useEffect(() => {
    if (searchQuery.trim() && matchRecordIds.length > 0) {
      const recordId = matchRecordIds[0] ?? -1;
      window.requestAnimationFrame(() => {
        rowRefs.current.get(recordId)?.scrollIntoView({ block: "center", behavior: "smooth" });
      });
      prevTextLenRef.current = records.length;
      return;
    }
    const el = bottomRef.current;
    if (!el) return;
    const grew = records.length > prevTextLenRef.current;
    prevTextLenRef.current = records.length;
    if (!grew && records.length > 0) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < 48 || records.length === 0) {
      el.scrollTop = el.scrollHeight;
    }
  }, [records, searchQuery, matchRecordIds]);

  useEffect(() => {
    if (!detailSearchQuery.trim() || detailMatchLineIndices.length === 0) return;
    const lineIndex = detailMatchLineIndices[0] ?? -1;
    window.requestAnimationFrame(() => {
      detailLineRefs.current.get(lineIndex)?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  }, [detailSearchQuery, detailMatchLineIndices, detailPopupRecord?.id]);

  const statusLine =
    linkStatus === "up"
      ? `当前 SW 插件：版本 ${hostInfo?.pluginVersion ?? "—"} · 创建时间 ${hostInfo?.pluginCoreBuildTime ?? "—"}`
      : linkStatus === "down"
        ? DISCONNECT_STATUS
        : "正在检测插件桥…";

  return (
    <div className="workflow-shell">
      {detailPopupRecord ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="插件日志详情"
          onClick={() => setDetailPopupRecord(null)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 30,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 24,
            background: "rgba(0, 0, 0, .38)",
          }}
        >
          <div
            onClick={(event) => event.stopPropagation()}
            style={{
              width: "min(1000px, 92vw)",
              maxHeight: "82vh",
              display: "flex",
              flexDirection: "column",
              padding: 16,
              borderRadius: 12,
              background: "#fff",
              boxShadow: "0 16px 48px rgba(0,0,0,.28)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
              <div style={{ minWidth: 0 }}>
                <strong>{detailPopupRecord.title}</strong>
                <span className="toolbar-muted" style={{ marginLeft: 10 }}>
                  {displayPluginName(detailPopupRecord.plugin)} · {displayLogStamp(detailPopupRecord)}
                </span>
                {detailPopupRecord.callerFolder ? (
                  <div className="toolbar-muted" style={{ marginTop: 4, fontSize: 12 }} title={detailPopupRecord.callerFolder}>
                    调用文件夹：{detailPopupRecord.callerFolder}
                  </div>
                ) : null}
              </div>
              <button type="button" onClick={() => setDetailPopupRecord(null)}>关闭</button>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 10 }}>
              <label className="toolbar-muted" style={{ display: "flex", gap: 6, alignItems: "center" }}>
                查找
                <input
                  type="search"
                  value={detailSearchQuery}
                  placeholder="正文关键字…"
                  onChange={(e) => setDetailSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      gotoDetailMatch(e.shiftKey ? -1 : 1);
                    }
                  }}
                  style={{ width: 200 }}
                />
              </label>
              {detailSearchQuery.trim() ? (
                <>
                  <span className="toolbar-muted">
                    {detailMatchLineIndices.length > 0
                      ? `${detailMatchCursor + 1}/${detailMatchLineIndices.length} 处`
                      : "无匹配"}
                  </span>
                  <button
                    type="button"
                    disabled={detailMatchLineIndices.length === 0}
                    onClick={() => gotoDetailMatch(-1)}
                  >
                    上一处
                  </button>
                  <button
                    type="button"
                    disabled={detailMatchLineIndices.length === 0}
                    onClick={() => gotoDetailMatch(1)}
                  >
                    下一处
                  </button>
                </>
              ) : null}
            </div>
            <div
              style={{
                margin: "12px 0 0",
                padding: 12,
                flex: 1,
                minHeight: 160,
                overflow: "auto",
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
                border: "1px solid #e5e6eb",
                borderRadius: 8,
                background: "#fafafa",
                fontFamily: "Consolas, ui-monospace, monospace",
                fontSize: 13,
              }}
            >
              {detailLines.length > 0 ? (
                detailLines.map((line, index) => (
                  <div
                    key={`detail-line-${index}`}
                    ref={(el) => {
                      if (el) detailLineRefs.current.set(index, el);
                      else detailLineRefs.current.delete(index);
                    }}
                    style={{
                      background:
                        index === activeDetailMatchLine ? "rgba(255, 214, 102, 0.35)" : undefined,
                    }}
                  >
                    {highlightLine(line, detailSearchQuery, index === activeDetailMatchLine)}
                    {index < detailLines.length - 1 ? "\n" : null}
                  </div>
                ))
              ) : (
                "（无正文）"
              )}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 10 }}>
              <button type="button" onClick={() => void copyRecord(detailPopupRecord)}>复制日志</button>
              <button type="button" className="primary" onClick={() => setDetailPopupRecord(null)}>完成</button>
            </div>
          </div>
        </div>
      ) : null}
      {newLogPopup ? (
        <div
          role="status"
          style={{
            position: "fixed",
            top: 18,
            right: 24,
            zIndex: 20,
            width: 360,
            padding: "12px 14px",
            border: "1px solid #91caff",
            borderRadius: 10,
            background: "#eaf4ff",
            boxShadow: "0 8px 28px rgba(0,0,0,.18)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            <strong>新插件日志</strong>
            <button type="button" onClick={() => setNewLogPopup(null)} aria-label="关闭">×</button>
          </div>
          <div style={{ marginTop: 6, fontSize: 13 }}>
            {displayPluginName(newLogPopup.plugin)} · {newLogPopup.title}
          </div>
          <div className="toolbar-muted" style={{ marginTop: 4, fontSize: 12 }}>
            {displayLogStamp(newLogPopup)}
            {newLogPopup.callerFolder ? ` · ${newLogPopup.callerFolder}` : ""}
          </div>
        </div>
      ) : null}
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
              本页只读取插件日志数据库 <code>GET/DELETE /api/sw-plugin-logs</code>；
              每次命令一条记录。顶部查找按日志行（标题/插件/调用文件夹/日期），打开后弹窗内查找正文。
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
            disabled={records.length === 0}
            title="复制日志数据库中的全部记录"
            onClick={() => void copyLog()}
          >
            复制日志
          </button>
          <label className="toolbar-muted" style={{ display: "flex", gap: 6, alignItems: "center" }}>
            查找
            <input
              type="search"
              value={searchQuery}
              placeholder="按行查找标题/文件夹…"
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
                {matchRecordIds.length > 0
                  ? `${matchCursor + 1}/${matchRecordIds.length} 行`
                  : "无匹配"}
              </span>
              <button
                type="button"
                disabled={matchRecordIds.length === 0}
                onClick={() => gotoMatch(-1)}
              >
                上一处
              </button>
              <button
                type="button"
                disabled={matchRecordIds.length === 0}
                onClick={() => gotoMatch(1)}
              >
                下一处
              </button>
              <label className="toolbar-muted" style={{ display: "flex", gap: 4, alignItems: "center" }}>
                <input
                  type="checkbox"
                  checked={onlyMatchingRows}
                  onChange={(e) => setOnlyMatchingRows(e.target.checked)}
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
          <div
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
            {!searchQuery.trim() && visibleRecords.length === 0 && records.length === 0 ? (
              "（暂无内容；插件加载后执行的命令会向日志追加 Console 输出。）"
            ) : visibleRecords.length > 0 ? (
              visibleRecords.map((record, index) => {
                const dayKey = recordDayKey(record);
                const prevDayKey = index > 0 ? recordDayKey(visibleRecords[index - 1]!) : "";
                const showDayDivider = dayKey !== prevDayKey;
                const isActiveMatch = record.id === activeMatchRecordId;
                const isMatch = matchRecordIds.includes(record.id);
                return (
                  <Fragment key={record.id}>
                    {showDayDivider ? (
                      <div className="plugin-log-day-divider" role="separator" aria-label={dayKey}>
                        <span>{formatDayDividerLabel(record)}</span>
                      </div>
                    ) : null}
                    <section
                      className="plugin-log-record"
                      role="button"
                      tabIndex={0}
                      ref={(el) => {
                        if (el) rowRefs.current.set(record.id, el);
                        else rowRefs.current.delete(record.id);
                      }}
                      onClick={() => setDetailPopupRecord(record)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          setDetailPopupRecord(record);
                        }
                      }}
                      style={{
                        cursor: "pointer",
                        background: isActiveMatch
                          ? "rgba(255, 214, 102, 0.35)"
                          : isMatch
                            ? "rgba(255, 229, 143, 0.35)"
                            : undefined,
                      }}
                    >
                      <div className="plugin-log-record-summary">
                        <strong className="plugin-log-record-title" title={record.title}>{record.title}</strong>
                        <span className="toolbar-muted plugin-log-record-meta">
                          {displayPluginName(record.plugin)} · {displayLogStamp(record)}
                        </span>
                        {record.callerFolder ? (
                          <span className="toolbar-muted plugin-log-record-folder" title={record.callerFolder}>
                            {record.callerFolder}
                          </span>
                        ) : null}
                      </div>
                    </section>
                  </Fragment>
                );
              })
            ) : (
              `（无匹配「${searchQuery}」；可取消「仅匹配行」查看全部日志行）`
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
