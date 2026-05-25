import { useCallback, useEffect, useMemo, useState } from "react";
import { readAppCache, writeAppCache } from "./appLocalCache";
import {
  describeCaxaBridgeTarget,
  isCaxaBridgeAvailable,
  caxaBridgeRequest,
} from "./caxaMcpClient";
import type { CaxaCommandBridgeResult } from "./electronApiTypes";
import {
  CAXA_COMMANDS_MRU_CACHE_KEY,
  executeCaxaRegisteredCommand,
  fetchCaxaBridgeCommands,
  orderCaxaCommands,
  type CaxaCommandRow,
} from "./caxaCommandRegistry";

const EXEC_LOG_CAP = 200;

function parseMruCache(raw: string | null): string[] {
  if (!raw?.trim()) return [];
  try {
    const j = JSON.parse(raw) as unknown;
    if (!Array.isArray(j)) return [];
    return j.filter((x): x is string => typeof x === "string");
  } catch {
    return [];
  }
}

export default function CaxaCommandsPage() {
  const [bridgeOk, setBridgeOk] = useState<boolean | null>(null);
  const [commands, setCommands] = useState<CaxaCommandRow[]>([]);
  const [syncHint, setSyncHint] = useState("");
  const [filter, setFilter] = useState("");
  const [mruKeys, setMruKeys] = useState<string[]>([]);
  const [executionLog, setExecutionLog] = useState<string[]>([]);
  const [runningKey, setRunningKey] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<CaxaCommandBridgeResult | null>(
    null,
  );

  useEffect(() => {
    void readAppCache(CAXA_COMMANDS_MRU_CACHE_KEY).then((raw) => {
      setMruKeys(parseMruCache(raw));
    });
  }, []);

  useEffect(() => {
    void writeAppCache(
      CAXA_COMMANDS_MRU_CACHE_KEY,
      JSON.stringify(mruKeys.slice(0, 80)),
    );
  }, [mruKeys]);

  const syncList = useCallback(async () => {
    if (!isCaxaBridgeAvailable()) {
      setBridgeOk(false);
      setSyncHint("当前无法连接 CAXA 命令桥。");
      return;
    }
    setSyncHint("同步中…");
    try {
      const ping = await caxaBridgeRequest({ action: "ping" });
      setBridgeOk(ping.success);
      if (!ping.success) {
        setCommands([]);
        setSyncHint(ping.message || "ping 失败");
        return;
      }

      const res = await fetchCaxaBridgeCommands();
      setCommands(res.commands);
      setSyncHint(
        res.success
          ? `已同步 ${res.commands.length} 条 C++ 命令`
          : res.message || "同步失败",
      );
    } catch (e) {
      setBridgeOk(false);
      setCommands([]);
      setSyncHint(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void syncList();
  }, [syncList]);

  useEffect(() => {
    if (bridgeOk !== false || !isCaxaBridgeAvailable()) return;
    const timer = window.setInterval(() => void syncList(), 3000);
    return () => window.clearInterval(timer);
  }, [bridgeOk, syncList]);

  const ordered = useMemo(
    () => orderCaxaCommands(commands, mruKeys),
    [commands, mruKeys],
  );

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return ordered;
    return ordered.filter((c) => {
      const blob = [c.id, c.name, c.localizedName, c.tooltip]
        .join(" ")
        .toLowerCase();
      return blob.includes(q);
    });
  }, [ordered, filter]);

  const runCommand = useCallback(async (row: CaxaCommandRow) => {
    const key = row.localizedName.trim().toLowerCase();
    setRunningKey(key);
    try {
      const res = await executeCaxaRegisteredCommand(row.localizedName);
      setLastResult(res);
      if (res.success) {
        setMruKeys((prev) => [key, ...prev.filter((x) => x !== key)]);
        setExecutionLog((prev) =>
          [...prev, row.localizedName].slice(-EXEC_LOG_CAP),
        );
      }
    } catch (e) {
      setLastResult(null);
      alert(e instanceof Error ? e.message : String(e));
    } finally {
      setRunningKey(null);
    }
  }, []);

  if (!isCaxaBridgeAvailable()) {
    return (
      <div className="workflow-shell">
        <h2>CAXA 命令（C++ / CRX）</h2>
        <p className="toolbar-muted">
          需要 Electron 暴露 <code>caxaCommandBridge</code>，或配置{" "}
          <code>VITE_CAXA_BRIDGE_URL</code> / <code>VITE_CHAT_API_URL</code>
          。请先启动 CAXA 并加载插件：
        </p>
        <pre
          style={{
            marginTop: 8,
            padding: 12,
            background: "#f7f8fa",
            borderRadius: 8,
            fontSize: 13,
          }}
        >
          {`CRXLOAD → 选择 mycaxa.crx\n插件启动后监听 http://127.0.0.1:8791/\n环境变量 MY_CAXA_BRIDGE_HTTP_PORT 可改端口`}
        </pre>
      </div>
    );
  }

  return (
    <div className="workflow-shell">
      <h2>CAXA 命令（C++ / CRX）</h2>
      <p className="toolbar-muted">
        与 SolidWorks「SW 命令」页相同：经 HTTP 桥 <code>list_commands</code> /{" "}
        <code>execute_command</code> 调用 mycaxa 注册的 C++ 命令（默认{" "}
        <code>127.0.0.1:8791</code>）。交互类命令（如聚类 OBB）会在 CAXA
        内弹出选集提示。
      </p>
      <p className="toolbar-muted" style={{ fontSize: 12 }}>
        当前请求目标：<code>{describeCaxaBridgeTarget()}</code>
      </p>
      <div className="toolbar-row" style={{ marginTop: 12, gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn" onClick={() => void syncList()}>
          刷新命令列表
        </button>
        <span className="toolbar-muted">
          桥状态：{bridgeOk === null ? "…" : bridgeOk ? "已连接" : "未连接"} — {syncHint}
        </span>
      </div>
      <input
        type="search"
        className="workflow-input"
        placeholder="筛选命令名 / 说明…"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        style={{ marginTop: 12, maxWidth: 420 }}
      />
      <div
        className="workflow-table-wrap"
        style={{ marginTop: 16, maxHeight: "42vh", overflow: "auto" }}
      >
        <table className="workflow-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>键名（localizedName）</th>
              <th>全局名</th>
              <th>说明</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {filtered.map((row) => {
              const key = row.localizedName.trim().toLowerCase();
              const busy = runningKey === key;
              return (
                <tr key={row.id}>
                  <td>{row.id}</td>
                  <td>
                    <code>{row.localizedName}</code>
                  </td>
                  <td>
                    <code>{row.name}</code>
                  </td>
                  <td>{row.tooltip || "—"}</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn--small"
                      disabled={busy}
                      onClick={() => void runCommand(row)}
                    >
                      {busy ? "执行中…" : "执行"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {filtered.length === 0 ? (
          <p className="toolbar-muted" style={{ padding: 12 }}>
            无匹配命令。请确认 CAXA 已加载 mycaxa.crx 后点「刷新」。
          </p>
        ) : null}
      </div>
      {lastResult ? (
        <pre
          style={{
            marginTop: 16,
            padding: 12,
            background: "#f7f8fa",
            borderRadius: 8,
            fontSize: 12,
            maxHeight: 160,
            overflow: "auto",
          }}
        >
          {JSON.stringify(lastResult, null, 2)}
        </pre>
      ) : null}
      {executionLog.length > 0 ? (
        <details style={{ marginTop: 12 }}>
          <summary>最近执行（{executionLog.length}）</summary>
          <ul style={{ fontSize: 13, marginTop: 8 }}>
            {executionLog
              .slice()
              .reverse()
              .slice(0, 30)
              .map((name, i) => (
                <li key={`${name}-${i}`}>{name}</li>
              ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
