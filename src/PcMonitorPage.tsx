import { useCallback, useEffect, useRef, useState } from "react";
import {
  appendPcMonitorLog,
  clearPcMonitorLogs,
  fetchPcMonitorDevice,
  fetchPcMonitorLogs,
  formatPcMonitorLogTime,
  formatPcMonitorMac,
  getPcMonitorComputerName,
  isPcMonitorComputerNameEditable,
  pcMonitorPowerOn,
  setPcMonitorComputerName,
  type PcMonitorDevice,
  type PcMonitorLogEntry,
} from "./pcMonitorApi";

type PowerPhase = "idle" | "armed" | "busy";
/** public = 公网共享记录（InfinityFree api.php）；local = 公网不可达时的本机 localStorage 兜底 */
type LogsSource = "public" | "local";

const LOG_STORAGE_KEY = "pcMonitor.logs";
const LOG_LIMIT = 50;
const ARM_TIMEOUT_MS = 5000;
const DEVICE_REFRESH_MS = 30000;

function readLocalLogs(): PcMonitorLogEntry[] {
  try {
    const raw = window.localStorage.getItem(LOG_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as PcMonitorLogEntry[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function appendLocalLog(ok: boolean, msg: string): PcMonitorLogEntry[] {
  const next = [
    { t: new Date().toLocaleString("zh-CN", { hour12: false }), ok, msg },
    ...readLocalLogs(),
  ];
  const trimmed = next.slice(0, LOG_LIMIT);
  try {
    window.localStorage.setItem(LOG_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // 存储满等异常不影响页面功能
  }
  return trimmed;
}

function clearLocalLogs(): void {
  try {
    window.localStorage.removeItem(LOG_STORAGE_KEY);
  } catch {
    // 忽略存储异常
  }
}

function formatHintTime(): string {
  return new Date().toLocaleTimeString("zh-CN", { hour12: false });
}

export default function PcMonitorPage() {
  const [device, setDevice] = useState<PcMonitorDevice | null>(null);
  const [deviceError, setDeviceError] = useState("");
  const [phase, setPhase] = useState<PowerPhase>("idle");
  const [hint, setHint] = useState<{ text: string; kind: "" | "ok" | "err" }>({
    text: "点击按钮后 5 秒内再点一次确认，防止误触",
    kind: "",
  });
  const [logs, setLogs] = useState<PcMonitorLogEntry[]>(readLocalLogs);
  const [logsSource, setLogsSource] = useState<LogsSource>("local");
  const [computerName, setComputerName] = useState("");
  const computerNameRef = useRef("");
  const armTimerRef = useRef<number | null>(null);

  const loadDevice = useCallback(async () => {
    try {
      const data = await fetchPcMonitorDevice();
      setDevice(data);
      setDeviceError("");
    } catch (err) {
      setDeviceError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const refreshLogs = useCallback(async () => {
    try {
      const serverLogs = await fetchPcMonitorLogs();
      setLogs(serverLogs);
      setLogsSource("public");
    } catch {
      setLogs(readLocalLogs());
      setLogsSource("local");
    }
  }, []);

  useEffect(() => {
    void getPcMonitorComputerName().then((name) => {
      computerNameRef.current = name;
      setComputerName(name);
    });
  }, []);

  useEffect(() => {
    void loadDevice();
    void refreshLogs();
    const timer = window.setInterval(() => {
      void loadDevice();
      void refreshLogs();
    }, DEVICE_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [loadDevice, refreshLogs]);

  const disarm = useCallback(() => {
    if (armTimerRef.current != null) {
      window.clearTimeout(armTimerRef.current);
      armTimerRef.current = null;
    }
    setPhase((prev) => (prev === "armed" ? "idle" : prev));
  }, []);

  useEffect(() => disarm, [disarm]);

  const handleRefresh = useCallback(() => {
    void loadDevice();
  }, [loadDevice]);

  /** 本地留底 + 写入公网共享记录；公网写入失败时回退展示本地记录 */
  const recordPowerResult = useCallback((ok: boolean, msg: string) => {
    const local = appendLocalLog(ok, msg);
    appendPcMonitorLog({
      ok,
      msg,
      computer: computerNameRef.current || "未知电脑",
    })
      .then((serverLogs) => {
        setLogs(serverLogs);
        setLogsSource("public");
      })
      .catch(() => {
        setLogs(local);
        setLogsSource("local");
      });
  }, []);

  const handleClearLogs = useCallback(async () => {
    clearLocalLogs();
    try {
      await clearPcMonitorLogs();
    } catch {
      // 公网不可达时仅清了本地
    }
    await refreshLogs();
  }, [refreshLogs]);

  const handlePowerClick = useCallback(async () => {
    if (phase === "busy") return;
    if (phase === "idle") {
      setPhase("armed");
      setHint({ text: "再点一次立即开机，5 秒无操作自动取消", kind: "" });
      armTimerRef.current = window.setTimeout(() => {
        armTimerRef.current = null;
        setPhase("idle");
        setHint({ text: "已取消（超时未确认）", kind: "" });
      }, ARM_TIMEOUT_MS);
      return;
    }
    // armed → 执行
    if (armTimerRef.current != null) {
      window.clearTimeout(armTimerRef.current);
      armTimerRef.current = null;
    }
    setPhase("busy");
    setHint({ text: `${formatHintTime()} 指令发送中，一般 10 秒内返回…`, kind: "" });
    try {
      await pcMonitorPowerOn();
      recordPowerResult(true, "远程开机");
      setHint({ text: `指令已下发，电脑正在启动（约 1 分钟）· ${formatHintTime()}`, kind: "ok" });
      window.setTimeout(() => void loadDevice(), 3000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      recordPowerResult(false, `远程开机：${msg}`);
      setHint({ text: `开机失败：${msg}`, kind: "err" });
    } finally {
      setPhase("idle");
    }
  }, [phase, loadDevice, recordPowerResult]);

  const powerLabel = phase === "busy" ? "下发中" : phase === "armed" ? "确认开机？" : "开机";
  const nameEditable = isPcMonitorComputerNameEditable();

  return (
    <div className="workflow-shell workflow-shell--page-scroll pc-monitor-page">
      <h2>电脑监控</h2>
      <p className="toolbar-muted">
        {device?.name ? `${device.name} · 远程开机与状态监控` : "远程开机与状态监控"}
        {deviceError ? <span className="pcm-error">（设备信息获取失败：{deviceError}）</span> : null}
      </p>

      <section className="pcm-card">
        <div className="pcm-card-head">
          <h3>电源状态</h3>
          <button type="button" className="pcm-mini-btn" onClick={handleRefresh}>
            刷新
          </button>
        </div>
        <span className="pcm-status-pill pcm-status-pill--unknown">
          <span className="pcm-status-dot" />
          未知
        </span>
        <p className="pcm-note">
          状态检测将接入 SSH 探测：连通即显示「在线」，连不上即「离线」，敬请期待。
        </p>
        <table className="pcm-info-table">
          <tbody>
            <tr>
              <th>设备类型</th>
              <td>{device?.type || "—"}</td>
            </tr>
            <tr>
              <th>绑定 MAC</th>
              <td>{formatPcMonitorMac(device?.mac)}</td>
            </tr>
            <tr>
              <th>购买时间</th>
              <td>{device?.buyTime || "—"}</td>
            </tr>
            <tr>
              <th>绑定时间</th>
              <td>{device?.createdTime || "—"}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section className="pcm-card">
        <div className="pcm-card-head">
          <h3>远程开机</h3>
        </div>
        <div className="pcm-power-zone">
          <button
            type="button"
            className={`pcm-power-btn${phase === "armed" ? " pcm-power-btn--armed" : ""}${phase === "busy" ? " pcm-power-btn--busy" : ""}`}
            onClick={() => void handlePowerClick()}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
              <path d="M12 2v9" />
              <path d="M18.4 5.6a9 9 0 1 1-12.8 0" />
            </svg>
            <span className="pcm-power-label">{powerLabel}</span>
          </button>
          <p className={`pcm-hint${hint.kind ? ` pcm-hint--${hint.kind}` : ""}`}>{hint.text}</p>
        </div>
      </section>

      <section className="pcm-card">
        <div className="pcm-card-head">
          <h3>
            操作记录
            <span className={`pcm-badge${logsSource === "public" ? " pcm-badge--public" : ""}`}>
              {logsSource === "public" ? "公网共享" : "本地（公网暂不可达）"}
            </span>
          </h3>
          <div className="pcm-head-actions">
            {nameEditable ? (
              <input
                className="pcm-name-input"
                value={computerName}
                placeholder="本机名称"
                title="记录到公网操作记录里，标识是哪台电脑发起的开机"
                aria-label="本机名称"
                onChange={(e) => {
                  setComputerName(e.target.value);
                  setPcMonitorComputerName(e.target.value);
                  computerNameRef.current = e.target.value.trim();
                }}
              />
            ) : (
              <span className="pcm-name-static">本机 {computerName}</span>
            )}
            <button type="button" className="pcm-mini-btn" onClick={() => void handleClearLogs()}>
              清空
            </button>
          </div>
        </div>
        {logs.length === 0 ? (
          <p className="pcm-note">
            {logsSource === "public" ? "暂无记录：任何电脑点开机都会记到这里" : "暂无记录"}
          </p>
        ) : (
          <ul className="pcm-log">
            {logs.map((entry, i) => (
              <li key={`${entry.t}-${i}`}>
                <span className="pcm-log-msg">
                  {entry.msg}
                  {entry.computer ? <span className="pcm-log-pc">{entry.computer}</span> : null}
                </span>
                <span className={`pcm-log-time${entry.ok ? "" : " pcm-log-time--fail"}`}>
                  {entry.ok ? "成功 " : "失败 "}
                  {formatPcMonitorLogTime(entry.t)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="pcm-card">
        <div className="pcm-card-head">
          <h3>
            SSH 控制
            <span className="pcm-badge">即将上线</span>
          </h3>
        </div>
        <p className="pcm-note">
          接入后将支持：① SSH 连通性探测，自动判定 在线 / 离线（替代上面的「未知」）；
          ② 常用命令快捷执行（关机 / 截图 / 自定义脚本）。
        </p>
      </section>
    </div>
  );
}
