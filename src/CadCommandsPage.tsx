import { useCallback, useEffect, useMemo, useState } from "react";
import { readAppCache, writeAppCache } from "./appLocalCache";
import { getElectronApi, isElectron } from "./electronApi";
import {
  describeCadBridgeTarget,
  isCadBridgeAvailable,
  cadBridgeRequest,
} from "./cadMcpClient";
import type { CadCommandBridgeResult, ShellRunResult } from "./electronApiTypes";
import {
  CAD_COMMANDS_MRU_CACHE_KEY,
  executeCadBridgeCommand,
  fetchCadBridgeCommands,
  orderCadCommands,
  type CadCommandRow,
} from "./cadCommandRegistry";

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

export default function CadCommandsPage() {
  const [bridgeOk, setBridgeOk] = useState<boolean | null>(null);
  const [commands, setCommands] = useState<CadCommandRow[]>([]);
  const [syncHint, setSyncHint] = useState("");
  const [filter, setFilter] = useState("");
  const [mruKeys, setMruKeys] = useState<string[]>([]);
  const [executionLog, setExecutionLog] = useState<string[]>([]);
  const [runningKey, setRunningKey] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<CadCommandBridgeResult | null>(
    null,
  );
  const [shellBusy, setShellBusy] = useState<string | null>(null);
  const [shellResult, setShellResult] = useState<ShellRunResult | null>(null);

  useEffect(() => {
    void readAppCache(CAD_COMMANDS_MRU_CACHE_KEY).then((raw) => {
      setMruKeys(parseMruCache(raw));
    });
  }, []);

  useEffect(() => {
    void writeAppCache(
      CAD_COMMANDS_MRU_CACHE_KEY,
      JSON.stringify(mruKeys.slice(0, 80)),
    );
  }, [mruKeys]);

  const syncList = useCallback(async () => {
    if (!isCadBridgeAvailable()) {
      setBridgeOk(false);
      setSyncHint("当前无法连接 CAD 命令桥。");
      return;
    }
    setSyncHint("同步中…");
    try {
      const ping = await cadBridgeRequest({ action: "ping" });
      setBridgeOk(ping.success);
      if (!ping.success) {
        setCommands([]);
        setSyncHint(ping.message || "ping 失败");
        return;
      }

      const res = await fetchCadBridgeCommands();
      setCommands(res.commands);
      setSyncHint(
        res.success
          ? `已同步 ${res.commands.length} 条命令`
          : res.message || "同步失败",
      );
    } catch (e) {
      setBridgeOk(false);
      setCommands([]);
      setSyncHint(e instanceof Error ? e.message : String(e));
    }
  }, []);

  // 页面打开时不自动连接/轮询；用户手动点「刷新命令列表」或「打开 AutoCAD」后再连接

  const ordered = useMemo(
    () => orderCadCommands(commands, mruKeys),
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

  const runCommand = useCallback(async (row: CadCommandRow) => {
    const key = row.name.trim().toLowerCase();
    setRunningKey(key);
    try {
      const res = await executeCadBridgeCommand(row.name);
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
      <h2>AutoCAD 命令</h2>
      <p className="toolbar-muted">
        经 HTTP 桥 <code>list_commands</code> / <code>execute_command</code> 调用
        AutoCAD 插件命令，默认 <code>127.0.0.1:8792</code>。常用：{" "}
        <code>mergedwg</code>（合并子文件夹 DWG）、<code>open_dwg</code>（打开图纸）。
      </p>
      <p className="toolbar-muted" style={{ fontSize: 12 }}>
        当前请求目标：<code>{describeCadBridgeTarget()}</code>
      </p>
      <div className="toolbar-row" style={{ marginTop: 12, gap: 8, flexWrap: "wrap" }}>
        {isElectron() ? (
          <>
            <button
              type="button"
              className="btn"
              disabled={shellBusy === "launch-autocad"}
              onClick={() => void runShell("launch-autocad")}
            >
              {shellBusy === "launch-autocad" ? "启动中…" : "打开 AutoCAD"}
            </button>
            <button
              type="button"
              className="btn"
              disabled={shellBusy === "compile-cad-plugin"}
              onClick={() => void runShell("compile-cad-plugin")}
            >
              {shellBusy === "compile-cad-plugin" ? "编译中…" : "编译插件"}
            </button>
            <button
              type="button"
              className="btn"
              disabled={shellBusy === "register-cad-plugin"}
              onClick={() => void runShell("register-cad-plugin")}
              title="把 cad_loader.dll 写入所有已装 AutoCAD 版本的注册表（需 UAC 确认）"
            >
              {shellBusy === "register-cad-plugin" ? "注册中…" : "注册插件"}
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
              <th>键名</th>
              <th>AutoCAD 命令</th>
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
            无匹配命令。请确认 AutoCAD 已 NETLOAD cad_plugin 后点「刷新」。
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
