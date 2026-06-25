import { useCallback, useEffect, useMemo, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import type { ShellRunResult } from "./electronApiTypes";
import { readAppCache, writeAppCache } from "./appLocalCache";
import {
  orderShellCommands,
  SHELL_COMMAND_ROWS,
  SHELL_COMMANDS_MRU_CACHE_KEY,
  type ShellCommandRow,
} from "./shellCommandRegistry";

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

function kindLabel(kind: ShellCommandRow["kind"]): string {
  return kind === "detached" ? "后台窗口" : "一次性";
}

export default function ShellCommandsPage() {
  const [filter, setFilter] = useState("");
  const [mruKeys, setMruKeys] = useState<string[]>([]);
  const [executionLog, setExecutionLog] = useState<string[]>([]);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<ShellRunResult | null>(null);

  useEffect(() => {
    void readAppCache(SHELL_COMMANDS_MRU_CACHE_KEY).then((raw) => {
      setMruKeys(parseMruCache(raw));
    });
  }, []);

  useEffect(() => {
    void writeAppCache(
      SHELL_COMMANDS_MRU_CACHE_KEY,
      JSON.stringify(mruKeys.slice(0, 80)),
    );
  }, [mruKeys]);

  const ordered = useMemo(
    () => orderShellCommands(SHELL_COMMAND_ROWS, mruKeys),
    [mruKeys],
  );

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return ordered;
    return ordered.filter((row) => {
      const blob = [row.id, row.label, row.description, row.launchConfig]
        .join(" ")
        .toLowerCase();
      return blob.includes(q);
    });
  }, [ordered, filter]);

  const runCommand = useCallback(async (row: ShellCommandRow) => {
    const api = getElectronApi();
    if (!api?.runShellCommand) {
      alert("需要 Electron 环境才能执行 Shell 命令。");
      return;
    }
    setRunningId(row.id);
    try {
      const res = await api.runShellCommand({ commandId: row.id });
      setLastResult(res);
      if (res.success) {
        setMruKeys((prev) => [row.id, ...prev.filter((x) => x !== row.id)]);
        setExecutionLog((prev) => [...prev, row.label].slice(-EXEC_LOG_CAP));
      }
    } catch (e) {
      setLastResult({
        success: false,
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setRunningId(null);
    }
  }, []);

  if (!isElectron()) {
    return (
      <div className="workflow-shell">
        <p className="toolbar-muted">
          Shell 命令栏仅在 Electron 桌面版可用（经主进程执行 git / Jupyter 等本地命令）。
        </p>
      </div>
    );
  }

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <h2 style={{ margin: 0, fontSize: 16 }}>Shell 命令</h2>
          <p
            className="toolbar-muted"
            style={{ margin: "4px 0 0", fontSize: 12 }}
          >
            与 <code>.vscode/launch.json</code> / <code>tasks.json</code>{" "}
            对齐的本地快捷命令；经 Electron 主进程执行，不会挂上 VS Code
            调试器。一次性命令会等待结束并显示输出；Jupyter
            等长驻进程会在新终端窗口启动。
          </p>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <input
            type="search"
            placeholder="筛选命令…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            style={{
              minWidth: 220,
              padding: "6px 10px",
              borderRadius: 6,
              border: "1px solid #e5e6eb",
            }}
          />
        </div>
      </header>

      {lastResult ? (
        <div
          className="header-panel"
          style={{
            marginBottom: 12,
            fontSize: 13,
            borderLeft: `4px solid ${lastResult.success ? "#00b42a" : "#f53f3f"}`,
          }}
        >
          <strong>{lastResult.success ? "成功" : "失败"}</strong>
          {lastResult.detached ? (
            <span className="toolbar-muted"> · 已在新窗口启动</span>
          ) : null}
          <pre
            style={{
              margin: "8px 0 0",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              maxHeight: 240,
              overflow: "auto",
            }}
          >
            {lastResult.message}
            {lastResult.output ? `\n\n${lastResult.output}` : ""}
          </pre>
        </div>
      ) : null}

      <div className="header-panel" style={{ overflowX: "auto" }}>
        <table className="data-table" style={{ width: "100%", fontSize: 13 }}>
          <thead>
            <tr>
              <th>命令</th>
              <th>类型</th>
              <th>说明</th>
              <th>launch.json</th>
              <th style={{ width: 88 }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={5} className="toolbar-muted">
                  无匹配命令
                </td>
              </tr>
            ) : (
              filtered.map((row) => {
                const busy = runningId === row.id;
                return (
                  <tr key={row.id}>
                    <td>
                      <strong>{row.label}</strong>
                      <div className="toolbar-muted" style={{ fontSize: 11 }}>
                        <code>{row.id}</code>
                      </div>
                    </td>
                    <td>{kindLabel(row.kind)}</td>
                    <td>{row.description}</td>
                    <td>
                      <code>{row.launchConfig}</code>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        onClick={() => void runCommand(row)}
                      >
                        {busy ? "执行中…" : "执行"}
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {executionLog.length > 0 ? (
        <details className="header-panel" style={{ marginTop: 12 }}>
          <summary>最近执行（{executionLog.length}）</summary>
          <ol style={{ margin: "8px 0 0", paddingLeft: 20, fontSize: 13 }}>
            {[...executionLog].reverse().slice(0, 30).map((name, i) => (
              <li key={`${name}-${i}`}>{name}</li>
            ))}
          </ol>
        </details>
      ) : null}
    </div>
  );
}
