import { useCallback, useEffect, useRef, useState } from "react";
import {
  supervisorCaptureNow,
  supervisorSetAnnounce,
  supervisorSnapshotUrl,
  supervisorStart,
  supervisorStatus,
  supervisorStop,
  type SupervisorStatus,
} from "./supervisorApi";

/**
 * 监督代理页：按钮启动（默认不启动）。启动后 chat-proxy 每 10 分钟对全屏截一张图，
 * 交给 rabbitapi.online 的 grok-4.6 分析「用户此刻在干什么」，本页展示运行状态、
 * 倒计时、历史分析记录（附截图回看）与事件日志。定时器在 chat-proxy 进程内，
 * chat-proxy 重启后回到未启动状态。
 */

const POLL_MS = 3000;

function fmtTime(ts: number): string {
  if (!ts) return "";
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function fmtClock(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function fmtDuration(ms: number): string {
  if (ms < 60_000) return `${Math.round(ms / 1000)} 秒`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return s > 0 ? `${m} 分 ${s} 秒` : `${m} 分钟`;
}

export default function SupervisorAgentPage() {
  const [status, setStatus] = useState<SupervisorStatus | null>(null);
  const [hint, setHint] = useState("");
  const [busyAction, setBusyAction] = useState<"" | "start" | "stop" | "capture">("");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const [showEvents, setShowEvents] = useState(false);
  const refreshTickRef = useRef(0);

  const refresh = useCallback(async () => {
    try {
      setStatus(await supervisorStatus());
    } catch (e) {
      setHint(
        `读取监督代理状态失败：${e instanceof Error ? e.message : String(e)}（需要本机 chat-proxy 8787 在跑）`,
      );
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(id);
  }, [autoRefresh, refresh]);

  // 本地秒级时钟：驱动下一轮倒计时
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const start = useCallback(async () => {
    setBusyAction("start");
    setHint("正在启动监督代理…");
    try {
      const res = await supervisorStart();
      setHint(res.message);
      refreshTickRef.current += 1;
      await refresh();
    } catch (e) {
      setHint(`启动失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusyAction("");
    }
  }, [refresh]);

  const stop = useCallback(async () => {
    setBusyAction("stop");
    try {
      const res = await supervisorStop();
      setHint(res.message);
      await refresh();
    } catch (e) {
      setHint(`停止失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusyAction("");
    }
  }, [refresh]);

  const captureNow = useCallback(async () => {
    setBusyAction("capture");
    setHint("正在截图并调用模型分析，grok 思考可能要几分钟，请稍候…");
    try {
      const res = await supervisorCaptureNow();
      setHint(res.message);
      await refresh();
    } catch (e) {
      setHint(`手动截图失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusyAction("");
    }
  }, [refresh]);

  // 播报开关：乐观更新 + 落到 chat-proxy（存 settings.json），失败时刷新回滚并提示
  const setAnnounce = useCallback(
    async (next: { subtitle?: boolean; voice?: boolean }) => {
      setStatus((s) => (s ? { ...s, announce: { ...s.announce, ...next } } : s));
      try {
        await supervisorSetAnnounce(next);
      } catch (e) {
        setHint(`保存播报设置失败：${e instanceof Error ? e.message : String(e)}`);
      }
      await refresh();
    },
    [refresh],
  );

  const running = status?.running ?? false;
  const busy = status?.busy ?? false;
  const nextAt = status?.nextCaptureAt ?? 0;
  const countdown = running && nextAt > 0 ? Math.max(0, nextAt - now) : 0;
  const statusLine = !status
    ? "正在读取状态…"
    : status.candidates.length === 0
      ? "○ 未找到模型候选（检查 ZCode ~/.zcode/v2/provider_config.json 或设 SUPERVISOR_* 环境变量）"
      : busy
        ? "◐ 本轮截图/分析进行中…"
        : running
          ? `● 监督中 · 下一轮截图 ${fmtClock(nextAt)}（${fmtDuration(countdown)}后）`
          : "○ 未启动";

  const history = status?.history ?? [];
  const events = status?.events ?? [];

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>
            监督代理
            <span
              style={{
                marginLeft: 10,
                fontSize: 13,
                fontWeight: 400,
                color: busy ? "#b8860b" : running ? "#1a7f37" : "#888",
              }}
            >
              {statusLine}
            </span>
          </div>
          <div className="toolbar-muted" style={{ fontSize: 12, marginBottom: 8 }}>
            {status
              ? `模型 ${status.activeModel || `${status.defaultModel}（待首轮自动选择）`}${
                  status.activeSource ? ` · ${status.activeSource}` : ""
                } · 候选 ${status.candidates.length} 个（强制 grok-4.7 @ rab） · 每 ${fmtDuration(
                  status.intervalMs,
                )} 一轮 · 已完成 ${status.captureCount} 轮`
              : "…"}
          </div>
          <details className="toolbar-muted" style={{ maxWidth: "72vw", fontSize: 12 }}>
            <summary style={{ cursor: "pointer", userSelect: "none" }}>说明（展开）</summary>
            <div style={{ marginTop: 6 }}>
              点「启动监督」后，本机 chat-proxy 每 10 分钟把整块屏幕（含多显示器，ffmpeg gdigrab
              抓屏）截成一张缩放 JPEG，发给视觉模型分析「用户此刻在干什么」，结论与截图存到
              C:\my_data\supervisor_agent\（历史 JSONL + 最近约 12 小时的截图）。
              模型固定 grok-4.7 @ rab（rabbitapi.online），配置从 ZCode 供应商配置运行时读取。
              每轮结论默认推桌面字幕条（金黄歌词样式，可拖动，双击关闭）并用语音朗读（与
              Kira 同款 say 链路）；字幕在语音念完（无语音则按字数估时）后自动隐藏，期间
              Kira 若推了新字幕不会被误关。工具栏「字幕/语音」可单独关，设置重启保留。
              截图定时器挂在 chat-proxy 进程里：重启 chat-proxy / 关闭应用后自动回到「未启动」，
              不会自行恢复运行。「立即截一轮」不依赖监督开关，可随时手动测一张。
              grok 思考内容不流式，单轮分析花一两分钟属正常。
            </div>
          </details>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {!running ? (
            <button
              type="button"
              disabled={busyAction !== ""}
              title="开始定时监督：马上截第一张，之后每 10 分钟一轮"
              onClick={() => void start()}
            >
              {busyAction === "start" ? "启动中…" : "启动监督"}
            </button>
          ) : (
            <button
              type="button"
              disabled={busyAction !== ""}
              title="停止定时监督（保留已有记录）"
              onClick={() => void stop()}
            >
              {busyAction === "stop" ? "停止中…" : "停止监督"}
            </button>
          )}
          <button
            type="button"
            disabled={busyAction === "capture" || busy}
            title="马上截一张全屏图并分析（不需要先启动监督）"
            onClick={() => void captureNow()}
          >
            {busyAction === "capture" || busy ? "截图分析中…" : "立即截一轮"}
          </button>
          <button type="button" onClick={() => void refresh()}>
            刷新
          </button>
          <label className="toolbar-muted" style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
            />
            自动刷新
          </label>
          <label className="toolbar-muted" style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="checkbox"
              checked={showEvents}
              onChange={(e) => setShowEvents(e.target.checked)}
            />
            事件日志
          </label>
          <label
            className="toolbar-muted"
            style={{ display: "flex", gap: 6, alignItems: "center" }}
            title="每轮分析结论推送到桌面字幕条（与 Kira 回复共用同一条字幕）"
          >
            <input
              type="checkbox"
              disabled={!status}
              checked={status?.announce?.subtitle ?? true}
              onChange={(e) => void setAnnounce({ subtitle: e.target.checked })}
            />
            字幕
          </label>
          <label
            className="toolbar-muted"
            style={{ display: "flex", gap: 6, alignItems: "center" }}
            title="每轮分析结论用语音朗读（game_buddy.say：gsv 优先、edge 兜底）"
          >
            <input
              type="checkbox"
              disabled={!status}
              checked={status?.announce?.voice ?? true}
              onChange={(e) => void setAnnounce({ voice: e.target.checked })}
            />
            语音
          </label>
        </div>
      </header>

      {hint ? (
        <div
          className="header-panel"
          style={{ marginBottom: 8, fontSize: 13, borderLeft: "4px solid #faba14" }}
        >
          {hint}
        </div>
      ) : null}
      {status?.lastError ? (
        <div
          className="header-panel"
          style={{ marginBottom: 8, fontSize: 13, borderLeft: "4px solid #d33", color: "#a22" }}
        >
          最近一次错误：{status.lastError}
        </div>
      ) : null}

      <section className="detail-panel" style={{ flex: 1, minHeight: 0 }}>
        <div className="asm-toolbar" style={{ flexShrink: 0 }}>
          <span className="toolbar-muted">
            {history.length > 0
              ? `最近 ${history.length} 条记录（新→旧）· 点击缩略图看完整截图`
              : "还没有分析记录：点「启动监督」或「立即截一轮」开始第一轮"}
          </span>
        </div>
        <div
          className="detail-scroll"
          style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 8 }}
        >
          {showEvents ? (
            <div
              style={{
                marginBottom: 10,
                padding: 10,
                fontSize: 12,
                fontFamily: "Consolas, ui-monospace, monospace",
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
                border: "1px solid #e5e6eb",
                borderRadius: 8,
                background: "#fafafa",
                maxHeight: 180,
                overflowY: "auto",
              }}
            >
              {events.length === 0
                ? "（暂无事件）"
                : [...events]
                    .reverse()
                    .map((e) => `${fmtTime(e.ts)} [${e.level}] ${e.msg}`)
                    .join("\n")}
            </div>
          ) : null}
          {history.length === 0 ? (
            <div className="toolbar-muted" style={{ padding: 24, textAlign: "center", fontSize: 13 }}>
              （暂无监督记录）
            </div>
          ) : (
            history.map((entry) => (
              <div
                key={entry.ts}
                style={{
                  display: "flex",
                  gap: 12,
                  padding: 10,
                  marginBottom: 8,
                  border: "1px solid #e5e6eb",
                  borderRadius: 8,
                  background: "#fff",
                  alignItems: "flex-start",
                }}
              >
                {entry.imageFile ? (
                  <a
                    href={supervisorSnapshotUrl(entry.ts)}
                    target="_blank"
                    rel="noreferrer"
                    title="点击查看完整截图"
                    style={{ flexShrink: 0 }}
                  >
                    <img
                      src={supervisorSnapshotUrl(entry.ts)}
                      alt={`截图 ${fmtTime(entry.ts)}`}
                      style={{
                        width: 200,
                        maxHeight: 130,
                        objectFit: "cover",
                        borderRadius: 6,
                        border: "1px solid #e0e0e0",
                        display: "block",
                      }}
                    />
                  </a>
                ) : (
                  <div
                    style={{
                      width: 200,
                      height: 110,
                      flexShrink: 0,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 12,
                      color: "#b00",
                      background: "#faf1f1",
                      borderRadius: 6,
                      border: "1px solid #eed",
                    }}
                  >
                    截图未生成
                  </div>
                )}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 12, color: "#888", marginBottom: 4 }}>
                    {fmtTime(entry.ts)} · 耗时 {fmtDuration(entry.durationMs)}
                    {entry.manual ? " · 手动触发" : " · 定时"}
                    {` · ${entry.model}`}
                  </div>
                  {entry.error ? (
                    <div style={{ fontSize: 13, color: "#b00", whiteSpace: "pre-wrap" }}>
                      失败：{entry.error}
                    </div>
                  ) : (
                    <div style={{ fontSize: 13, lineHeight: 1.6, whiteSpace: "pre-wrap" }}>
                      {entry.analysis}
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
