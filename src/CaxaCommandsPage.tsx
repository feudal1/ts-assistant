import { useCallback, useEffect, useMemo, useState } from "react";
import { readAppCache, writeAppCache } from "./appLocalCache";
import { getElectronApi, isElectron } from "./electronApi";
import {
  describeCaxaBridgeTarget,
  isCaxaBridgeAvailable,
  caxaBridgeRequest,
} from "./caxaMcpClient";
import type { CaxaCommandBridgeResult, ShellRunResult } from "./electronApiTypes";
import {
  CAXA_COMMANDS_MRU_CACHE_KEY,
  executeCaxaBridgeApi,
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
  const [shellBusy, setShellBusy] = useState<string | null>(null);
  const [shellResult, setShellResult] = useState<ShellRunResult | null>(null);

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
          ? `已同步 ${res.commands.length} 条 API`
          : res.message || "同步失败",
      );
    } catch (e) {
      setBridgeOk(false);
      setCommands([]);
      setSyncHint(e instanceof Error ? e.message : String(e));
    }
  }, []);

  // 页面打开时不自动连接/轮询；用户手动点「刷新命令列表」或「打开 CAXA」后再连接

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
    const key = row.name.trim().toLowerCase();
    setRunningKey(key);
    try {
      const res = await executeCaxaBridgeApi(row.name);
      setLastResult(res);
      if (res.success) {
        setMruKeys((prev) => [key, ...prev.filter((x) => x !== key)]);
        setExecutionLog((prev) =>
          [...prev, row.name].slice(-EXEC_LOG_CAP),
        );
      }
    } catch (e) {
      setLastResult(null);
      alert(e instanceof Error ? e.message : String(e));
    } finally {
      setRunningKey(null);
    }
  }, []);

  const runShell = useCallback(async (commandId: string) => {
    const api = getElectronApi();
    if (!api?.runShellCommand) {
      setShellResult({ success: false, message: "需要 Electron 环境才能执行此操作。" });
      return;
    }
    setShellBusy(commandId);
    try {
      const res = await api.runShellCommand({ commandId });
      setShellResult(res);
    } catch (e) {
      setShellResult({ success: false, message: e instanceof Error ? e.message : String(e) });
    } finally {
      setShellBusy(null);
    }
  }, []);

  return (
    <div className="workflow-shell">
      <h2>CAXA 命令（C++ / CRX）</h2>
      <p className="toolbar-muted">
        经 HTTP 桥 <code>list_commands</code> 列出 API，执行时 POST 的{" "}
        <code>action</code> 即为能力名（如 <code>cross_center</code>），默认{" "}
        <code>127.0.0.1:8791</code>。需选集且未传 <code>objectIds</code> 时，与在 CAXA 命令行执行
        <code>CrossCenter</code> 相同（可读当前选集或弹出选集提示）；传 <code>objectIds</code> 则全自动。
      </p>
      <p className="toolbar-muted" style={{ fontSize: 12 }}>
        当前请求目标：<code>{describeCaxaBridgeTarget()}</code>
      </p>
      <div className="toolbar-row" style={{ marginTop: 12, gap: 8, flexWrap: "wrap" }}>
        {isElectron() ? (
          <>
            <button
              type="button"
              className="btn"
              disabled={shellBusy === "launch-caxa"}
              onClick={() => void runShell("launch-caxa")}
            >
              {shellBusy === "launch-caxa" ? "启动中…" : "打开 CAXA"}
            </button>
            <button
              type="button"
              className="btn"
              disabled={shellBusy === "compile-caxa-plugin"}
              onClick={() => void runShell("compile-caxa-plugin")}
            >
              {shellBusy === "compile-caxa-plugin" ? "编译中…" : "编译插件"}
            </button>
            <button
              type="button"
              className="btn"
              disabled={shellBusy === "register-caxa-plugin"}
              onClick={() => void runShell("register-caxa-plugin")}
              title="编译 mycaxa.crx → 部署 caxa_loader core 槽 → 触发重载（首次需在 CAXA 命令行 CRXLOAD caxa_loader.crx）"
            >
              {shellBusy === "register-caxa-plugin" ? "注册中…" : "注册插件"}
            </button>
          </>
        ) : null}
        <button type="button" className="btn" onClick={() => void syncList()}>
          刷新命令列表
        </button>
        <span className="toolbar-muted">
          桥状态：{bridgeOk === null ? "未连接" : bridgeOk ? "已连接" : "未连接"} — {syncHint}
        </span>
      </div>
      {shellResult ? (
        <div
          className="header-panel"
          style={{
            marginTop: 8,
            marginBottom: 8,
            fontSize: 13,
            borderLeft: `4px solid ${shellResult.success ? "#00b42a" : "#f53f3f"}`,
          }}
        >
          <strong>{shellResult.success ? "成功" : "失败"}</strong>
          <pre
            style={{
              margin: "8px 0 0",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              maxHeight: 200,
              overflow: "auto",
            }}
          >
            {shellResult.message}
            {shellResult.output ? `\n\n${shellResult.output}` : ""}
          </pre>
        </div>
      ) : null}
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
              <th>action</th>
              <th>显示名</th>
              <th>说明</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {filtered.map((row) => {
              const key = row.name.trim().toLowerCase();
              const busy = runningKey === key;
              return (
                <tr key={row.id}>
                  <td>{row.id}</td>
                  <td>
                    <code>{row.name}</code>
                  </td>
                  <td>{row.localizedName}</td>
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
