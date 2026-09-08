import { useCallback, useEffect, useRef, useState } from "react";
import type { FleetActivityEntry } from "./electronApiTypes";
import {
  fetchFleetMachines,
  formatFleetRelativeTime,
  sendFleetGitPull,
  type FleetMachineRow,
} from "./fleetMachinesApi";

/** 一条命令/事件的展示文案（与「AI 工作流程」页调用日志同一来源） */
function fleetActivityLabel(a: FleetActivityEntry): string {
  if (a.kind === "event") {
    const note = (a.note ?? "").trim();
    return `${a.event === "ai" ? "AI 核对" : a.event || "事件"}${note ? `：${note}` : ""}`;
  }
  const wf = a.wfNum ? `（流程${a.wfNum}${a.wfStep ? `·${a.wfStep}` : ""}）` : "";
  return `${a.action || "未知命令"}${wf}`;
}

function fleetActivityTime(ts: number): string {
  if (!ts) return "—";
  return new Date(ts).toLocaleString("zh-CN", { hour12: false });
}

function GitVersionCell({ row }: { row: FleetMachineRow }): JSX.Element {
  const git = row.status?.git;
  if (!git || !git.ok) {
    return (
      <span className="toolbar-muted" title={git?.message || ""}>
        {git?.message || "—"}
      </span>
    );
  }
  const parts: string[] = [`${git.commit} (${git.branch})`];
  if (git.behind > 0) parts.push(`落后 ${git.behind}`);
  if (git.ahead > 0) parts.push(`领先 ${git.ahead}`);
  if (git.behind < 0) parts.push("落后未知");
  if (git.dirtyCount > 0) parts.push(`未提交 ${git.dirtyCount} 文件`);
  return (
    <span title={`仓库 ${row.status?.repoRoot ?? ""}`}>
      {parts.join("，")}
    </span>
  );
}

/**
 * 电脑状态 · 正在运行工作项目助手的电脑一览（源码机集中登记）。
 * 每台电脑的 Electron 每小时心跳上报电脑名 / git 版本 / 最近执行的命令；
 * 可远程下发 git pull（命令经心跳捎带到目标电脑执行，结果回显在行内）。
 */
export default function FleetMachinesPage() {
  const [rows, setRows] = useState<FleetMachineRow[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [pullBusyIds, setPullBusyIds] = useState<Set<string>>(new Set());
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const pullAllBusyRef = useRef(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 4000);
  }, []);

  const hydrate = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await fetchFleetMachines());
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void hydrate();
    const timer = setInterval(() => void hydrate(), 5000);
    return () => clearInterval(timer);
  }, [hydrate]);

  const pullOne = useCallback(
    async (row: FleetMachineRow) => {
      setPullBusyIds((prev) => new Set(prev).add(row.id));
      try {
        const res = await sendFleetGitPull(row.id);
        showToast(`${row.name}：${res.message}`);
        void hydrate();
      } catch (e) {
        showToast(
          `${row.name} 下发失败：${e instanceof Error ? e.message : String(e)}`,
        );
      } finally {
        setPullBusyIds((prev) => {
          const next = new Set(prev);
          next.delete(row.id);
          return next;
        });
      }
    },
    [hydrate, showToast],
  );

  const pullAll = useCallback(async () => {
    if (pullAllBusyRef.current) return;
    pullAllBusyRef.current = true;
    const targets = rows.filter((r) => r.online);
    if (targets.length === 0) {
      showToast("没有在线的电脑可下发");
      pullAllBusyRef.current = false;
      return;
    }
    let okCount = 0;
    for (const row of targets) {
      try {
        await sendFleetGitPull(row.id);
        okCount += 1;
      } catch {
        // 单台失败不阻断其余电脑
      }
    }
    pullAllBusyRef.current = false;
    showToast(`已向 ${okCount}/${targets.length} 台在线电脑下发 git pull`);
    void hydrate();
  }, [hydrate, rows, showToast]);

  const onlineCount = rows.filter((r) => r.online).length;

  return (
    <div className="material-prep-embedded">
      <div className="toolbar-muted material-prep-hint">
        正在运行工作项目助手的电脑每小时心跳上报一次（电脑名 · git 版本 ·
        最近执行的命令）；启动 t.ps1 时会自动 git pull，这里可随时远程补拉——命令经心跳
        捎带到目标电脑执行（最长约 1 小时后取走），结果随即回显在行内。
      </div>

      <div className="material-prep-toolbar">
        <span className="toolbar-muted">
          在线 {onlineCount} 台 · 离线 {rows.length - onlineCount} 台 · 共登记{" "}
          {rows.length} 台
        </span>
        <button
          type="button"
          className="btn-secondary"
          disabled={loading}
          onClick={() => void hydrate()}
        >
          {loading ? "刷新中…" : "刷新"}
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={onlineCount === 0}
          title="向所有在线电脑下发 git pull"
          onClick={() => void pullAll()}
        >
          全部 pull
        </button>
      </div>

      {error ? (
        <div className="empty-hint" style={{ padding: 16 }}>
          读取电脑列表失败：{error}（须源码机 chat-proxy 在线）
        </div>
      ) : null}

      {rows.length === 0 && !error ? (
        <div className="empty-hint" style={{ padding: 24 }}>
          还没有电脑上线。各台电脑需先更新到含「电脑状态」功能的版本并打开工作项目助手，
          打开后首次心跳立即上报，即可在这里看到它们。
        </div>
      ) : (
        <div className="workflow-table-wrap material-prep-table-wrap">
          <table className="workflow-table material-prep-table">
            <thead>
              <tr>
                <th style={{ minWidth: 150 }}>电脑名称</th>
                <th style={{ width: 130 }}>状态</th>
                <th>代码版本</th>
                <th>最近命令</th>
                <th style={{ width: 220 }}>上次远程 pull</th>
                <th style={{ width: 90 }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const activity = row.status?.activity ?? [];
                const visible = expandedId === row.id ? activity : activity.slice(-3).reverse();
                const pullBusy = pullBusyIds.has(row.id);
                return (
                  <tr key={row.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{row.name}</div>
                      <div className="toolbar-muted" style={{ fontSize: 12 }}>
                        {row.status
                          ? `${row.status.platform} · 助手 v${row.status.appVersion}`
                          : "—"}
                      </div>
                    </td>
                    <td>
                      <span
                        style={{
                          color: row.online ? "#15803d" : "#94a3b8",
                          fontWeight: 600,
                        }}
                      >
                        {row.online ? "● 在线" : "○ 离线"}
                      </span>
                      <div className="toolbar-muted" style={{ fontSize: 12 }}>
                        心跳 {formatFleetRelativeTime(row.lastSeen)}
                      </div>
                    </td>
                    <td>
                      <GitVersionCell row={row} />
                    </td>
                    <td>
                      {activity.length === 0 ? (
                        <span className="toolbar-muted">最近无命令</span>
                      ) : (
                        <div style={{ fontSize: 12, lineHeight: 1.7 }}>
                          {visible.map((a, i) => (
                            <div key={`${a.ts}-${i}`}>
                              <span className="toolbar-muted">
                                {fleetActivityTime(a.ts)}{" "}
                              </span>
                              <span title={fleetActivityLabel(a)}>
                                {a.kind === "call" && a.success === false ? "✗ " : ""}
                                {fleetActivityLabel(a).slice(0, 60)}
                              </span>
                            </div>
                          ))}
                          {activity.length > 3 ? (
                            <button
                              type="button"
                              className="btn-link"
                              onClick={() =>
                                setExpandedId(expandedId === row.id ? null : row.id)
                              }
                            >
                              {expandedId === row.id
                                ? "收起"
                                : `展开全部 ${activity.length} 条`}
                            </button>
                          ) : null}
                        </div>
                      )}
                    </td>
                    <td>
                      {row.pendingCommands > 0 ? (
                        <span style={{ color: "#b45309", fontWeight: 600 }}>
                          命令待执行/回报中…
                        </span>
                      ) : row.lastCommand ? (
                        <div style={{ fontSize: 12 }}>
                          <span
                            style={{
                              color: row.lastCommand.ok ? "#15803d" : "#b91c1c",
                              fontWeight: 600,
                            }}
                          >
                            {row.lastCommand.ok ? "✓" : "✗"}
                          </span>{" "}
                          <span title={row.lastCommand.output || row.lastCommand.message}>
                            {row.lastCommand.message.slice(0, 40) || "（无消息）"}
                          </span>
                          <div className="toolbar-muted">
                            {formatFleetRelativeTime(row.lastCommand.finishedAt)}
                          </div>
                        </div>
                      ) : (
                        <span className="toolbar-muted">—</span>
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={!row.online || pullBusy || row.pendingCommands > 0}
                        title={
                          row.online
                            ? "远程让这台电脑执行 git pull（fetch + rebase --autostash）"
                            : "电脑离线，无法下发"
                        }
                        onClick={() => void pullOne(row)}
                      >
                        {pullBusy ? "下发中…" : "git pull"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {toast ? <div className="toast-banner">{toast}</div> : null}
    </div>
  );
}
