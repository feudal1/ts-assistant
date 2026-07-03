import { useCallback, useEffect, useMemo, useState } from "react";
import {
  persistMediumShortLabel,
  readAppCache,
  writeAppCache,
} from "./appLocalCache";
import { getElectronApi } from "./electronApi";
import {
  isPtoolsBridgeAvailable,
  ptoolsBridgeRequest,
  startPtoolsCommandBridge,
} from "./ptoolsMcpClient";
import type { PtoolsCommandBridgeResult } from "./electronApiTypes";
import {
  PTOOLS_COMMANDS_MRU_CACHE_KEY,
  executePtoolsRegisteredCommand,
  fetchPtoolsBridgeCommands,
  orderPtoolsCommands,
  type PtoolsCommandRow,
} from "./ptoolsCommandRegistry";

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

export default function PythonCommandsPage() {
  const [bridgeOk, setBridgeOk] = useState<boolean | null>(null);
  const [commands, setCommands] = useState<PtoolsCommandRow[]>([]);
  const [syncHint, setSyncHint] = useState("");
  const [filter, setFilter] = useState("");
  const [mruKeys, setMruKeys] = useState<string[]>([]);
  const [executionLog, setExecutionLog] = useState<string[]>([]);
  const [runningKey, setRunningKey] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<PtoolsCommandBridgeResult | null>(
    null,
  );
  const [extraArgs, setExtraArgs] = useState<Record<string, string>>({});
  const [startingBridge, setStartingBridge] = useState(false);
  const canStartBridge = Boolean(getElectronApi()?.startPtoolsCommandBridge);

  useEffect(() => {
    void readAppCache(PTOOLS_COMMANDS_MRU_CACHE_KEY).then((raw) => {
      setMruKeys(parseMruCache(raw));
    });
  }, []);

  useEffect(() => {
    void writeAppCache(
      PTOOLS_COMMANDS_MRU_CACHE_KEY,
      JSON.stringify(mruKeys.slice(0, 80)),
    );
  }, [mruKeys]);

  const syncList = useCallback(async () => {
    if (!isPtoolsBridgeAvailable()) {
      setBridgeOk(false);
      setSyncHint("当前无法连接 ptools 命令桥。");
      return;
    }
    setSyncHint("同步中…");
    try {
      const ping = await ptoolsBridgeRequest({ action: "ping" });
      setBridgeOk(ping.success);
      const res = await fetchPtoolsBridgeCommands();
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

  useEffect(() => {
    void syncList();
  }, [syncList]);

  const handleStartBridge = useCallback(async () => {
    setStartingBridge(true);
    setSyncHint("正在启动 Python 服务…");
    try {
      const res = await startPtoolsCommandBridge();
      if (res.success) {
        await syncList();
        setSyncHint(res.message);
      } else {
        setBridgeOk(false);
        setSyncHint(res.message);
      }
    } catch (e) {
      setBridgeOk(false);
      setSyncHint(e instanceof Error ? e.message : String(e));
    } finally {
      setStartingBridge(false);
    }
  }, [syncList]);

  const ordered = useMemo(
    () => orderPtoolsCommands(commands, mruKeys),
    [commands, mruKeys],
  );

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return ordered;
    return ordered.filter((c) => {
      const blob = [
        c.id,
        c.group,
        c.name,
        c.localizedName,
        c.tooltip,
        c.usage,
      ]
        .join(" ")
        .toLowerCase();
      return blob.includes(q);
    });
  }, [ordered, filter]);

  const runCommand = useCallback(
    async (row: PtoolsCommandRow) => {
      const key = row.localizedName.trim().toLowerCase();
      const arg = extraArgs[key] ?? "";
      setRunningKey(key);
      try {
        const res = await executePtoolsRegisteredCommand(row.localizedName, {
          userInitiated: true,
          argument: arg,
        });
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
    },
    [extraArgs],
  );

  if (!isPtoolsBridgeAvailable()) {
    return (
      <div className="workflow-shell">
        <p className="toolbar-muted">
          需要 Electron 暴露 <code>ptoolsCommandBridge</code>，或配置{" "}
          <code>VITE_PTOOLS_BRIDGE_URL</code> / <code>VITE_CHAT_API_URL</code>
          ，并先在本机启动 Python 命令桥（默认{" "}
          <code>127.0.0.1:8790</code>）：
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
          {`cd my_python\npython -m ptools.command_bridge_server`}
        </pre>
      </div>
    );
  }

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <h2 style={{ margin: 0, fontSize: 16 }}>Python 命令（ptools）</h2>
          <p
            className="toolbar-muted"
            style={{ margin: "4px 0 0", fontSize: 12 }}
          >
            列表来自 <code>list_commands</code>（每次同步会刷新 Python 侧注册表）；执行走{" "}
            <code>execute_command</code>（键名为 <code>组:命令</code>，如{" "}
            <code>blender:start</code>）。可选「额外参数」会追加到 CLI。数据写入{" "}
            {persistMediumShortLabel()}。
          </p>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <input
            type="search"
            placeholder="筛选 组 / 命令 / 说明…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            style={{
              minWidth: 220,
              padding: "6px 10px",
              borderRadius: 6,
              border: "1px solid #e5e6eb",
            }}
          />
          <button type="button" className="btn" onClick={() => void syncList()}>
            同步列表
          </button>
          {canStartBridge ? (
            <button
              type="button"
              className="btn"
              disabled={startingBridge || bridgeOk === true}
              onClick={() => void handleStartBridge()}
            >
              {startingBridge
                ? "启动中…"
                : bridgeOk === true
                  ? "服务已运行"
                  : "启动 Python 服务"}
            </button>
          ) : null}
          <span className="toolbar-muted" style={{ fontSize: 13 }}>
            {bridgeOk === true ? "桥已连接" : bridgeOk === false ? "桥未连接" : "…"}
            {syncHint ? ` · ${syncHint}` : ""}
          </span>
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
          <pre
            style={{
              margin: "8px 0 0",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              maxHeight: 200,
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
              <th style={{ width: 48 }}>ID</th>
              <th>组</th>
              <th>命令</th>
              <th>键名</th>
              <th>说明</th>
              <th style={{ minWidth: 140 }}>额外参数</th>
              <th style={{ width: 88 }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="toolbar-muted">
                  {commands.length === 0
                    ? canStartBridge
                      ? "暂无数据。请点击「启动 Python 服务」，就绪后再点「同步列表」。"
                      : "暂无数据。请启动 python -m ptools.command_bridge_server 后点「同步列表」（更新 Python 命令后重启命令桥或再点一次同步）。"
                    : "无匹配命令"}
                </td>
              </tr>
            ) : (
              filtered.map((c) => {
                const key = c.localizedName.trim().toLowerCase();
                const busy = runningKey === key;
                return (
                  <tr key={`${c.id}-${c.localizedName}`}>
                    <td>{c.id}</td>
                    <td>
                      <code>{c.group || "—"}</code>
                    </td>
                    <td>
                      <code>{c.name}</code>
                    </td>
                    <td>
                      <code>{c.localizedName}</code>
                    </td>
                    <td>{c.tooltip || "—"}</td>
                    <td>
                      <input
                        type="text"
                        placeholder="可选 CLI 参数"
                        value={extraArgs[key] ?? ""}
                        onChange={(e) =>
                          setExtraArgs((prev) => ({
                            ...prev,
                            [key]: e.target.value,
                          }))
                        }
                        style={{
                          width: "100%",
                          padding: "4px 8px",
                          fontSize: 12,
                          borderRadius: 4,
                          border: "1px solid #e5e6eb",
                        }}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        onClick={() => void runCommand(c)}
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
              <li key={`${name}-${i}`}>
                <code>{name}</code>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </div>
  );
}
