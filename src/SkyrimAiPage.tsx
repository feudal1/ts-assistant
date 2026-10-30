import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  skyrimCapture,
  skyrimConversations,
  skyrimDeleteShot,
  skyrimEnd,
  skyrimLive,
  skyrimMantellaLog,
  skyrimReadConversation,
  skyrimSend,
  skyrimSetAuto,
  skyrimShots,
  skyrimStatus,
  skyrimShotUrl,
  type SkyrimConversationList,
  type SkyrimConversationRead,
  type SkyrimLiveEvent,
  type SkyrimMessage,
  type SkyrimShot,
  type SkyrimStatus,
} from "./skyrimApi";

/**
 * 老滚5随从页：三个功能——
 * 1) 实时对话：4999 镜像代理截取游戏↔Mantella 流量，聊天进行中实时显示双方台词；
 * 2) 游戏画面截图：ffmpeg 抓屏（独占全屏走 ddagrab 桌面复制），可手动截，也可
 *    开自动截图（定时器在 chat-proxy 进程里，重启后回到关闭）。截图存在
 *    E:\my_data\skyrim_ai\screenshots\，保留最近 300 张。
 * 3) 与 AI 的对话记录：读 Mantella 的对话历史（每个角色一份 JSON，对话结束才落盘），
 *    按角色浏览，玩家/NPC 分左右气泡，*旁白* 与多 NPC「名字:」前缀特殊渲染。只读不写。
 */

const STATUS_POLL_MS = 5000;
const SHOTS_POLL_MS = 8000;
const CONV_POLL_MS = 10000;

function fmtTime(ts: number): string {
  if (!ts) return "";
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function fmtHM(ts: number): string {
  if (!ts) return "";
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** 行首英文名前缀（多 NPC 对话里 Mantella 会写「Grelod: …」） */
const NAME_PREFIX_RE = /^([A-Za-z][A-Za-z'’\-. ]{0,24}):(\s+.*)?$/;

/** 一条消息内容 → 渲染段落：*星号* = 旁白（斜体灰），行首「Name:」加粗 */
function MessageContent({ content }: { content: string }) {
  const blocks = useMemo(() => {
    const out: { narration: boolean; text: string }[] = [];
    const re = /\*([^*]+)\*/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(content))) {
      if (m.index > last) out.push({ narration: false, text: content.slice(last, m.index) });
      out.push({ narration: true, text: m[1] });
      last = m.index + m[0].length;
    }
    if (last < content.length) out.push({ narration: false, text: content.slice(last) });
    return out;
  }, [content]);
  return (
    <>
      {blocks.map((b, i) =>
        b.narration ? (
          <div key={i} style={{ fontStyle: "italic", color: "#9a8c5a", opacity: 0.95 }}>
            *{b.text.trim()}*
          </div>
        ) : (
          <span key={i}>
            {b.text.split("\n").map((line, j, arr) => {
              const pm = line.match(NAME_PREFIX_RE);
              return (
                <span key={j}>
                  {pm ? (
                    <>
                      <b>{pm[1]}:</b>
                      {pm[2] ?? ""}
                    </>
                  ) : (
                    line
                  )}
                  {j < arr.length - 1 ? <br /> : null}
                </span>
              );
            })}
          </span>
        ),
      )}
    </>
  );
}

function StatusDot({ ok, label, sub }: { ok: boolean; label: string; sub?: string }) {
  return (
    <span
      title={sub || (ok ? "正常" : "未检测到")}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        fontSize: 12,
        color: ok ? "#1a7f37" : "#999",
        marginRight: 10,
        whiteSpace: "nowrap",
      }}
    >
      <span
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          background: ok ? "#2da44e" : "#ccc",
          display: "inline-block",
        }}
      />
      {label}
    </span>
  );
}

export default function SkyrimAiPage() {
  const [status, setStatus] = useState<SkyrimStatus | null>(null);
  const [shots, setShots] = useState<SkyrimShot[]>([]);
  const [convList, setConvList] = useState<SkyrimConversationList | null>(null);
  const [selectedKey, setSelectedKey] = useState("");
  const [conversation, setConversation] = useState<SkyrimConversationRead | null>(null);
  const [convError, setConvError] = useState("");
  const [hint, setHint] = useState("");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [busy, setBusy] = useState<"" | "capture" | "auto">("");
  const [lightbox, setLightbox] = useState<SkyrimShot | null>(null);
  const [liveMode, setLiveMode] = useState(false);
  const [liveEvents, setLiveEvents] = useState<SkyrimLiveEvent[]>([]);
  const [logMode, setLogMode] = useState(false);
  const [logLines, setLogLines] = useState<string[]>([]);
  const [sendText, setSendText] = useState("");
  const [sending, setSending] = useState(false);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const logScrollRef = useRef<HTMLDivElement>(null);

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await skyrimStatus());
    } catch (e) {
      setHint(`读取状态失败：${e instanceof Error ? e.message : String(e)}（需要本机 chat-proxy 8787 在跑）`);
    }
  }, []);

  const refreshShots = useCallback(async () => {
    try {
      const r = await skyrimShots(200);
      setShots(r.shots);
    } catch {
      // 列表失败不打扰（状态栏会有提示）
    }
  }, []);

  const refreshConvList = useCallback(async () => {
    try {
      const r = await skyrimConversations();
      setConvList(r);
    } catch {
      // 同上
    }
  }, []);

  const refreshConversation = useCallback(async (key: string) => {
    if (!key) return;
    try {
      const r = await skyrimReadConversation(key);
      setConversation(r);
      setConvError("");
    } catch (e) {
      setConvError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const refreshLive = useCallback(async () => {
    try {
      const r = await skyrimLive();
      setLiveEvents(r.events ?? []);
    } catch {
      // 探活失败不打扰（状态栏绿点会提示）
    }
  }, []);

  const refreshLog = useCallback(async () => {
    try {
      const r = await skyrimMantellaLog();
      setLogLines(r.lines ?? []);
    } catch {
      // 同上
    }
  }, []);

  const sendToGame = useCallback(async () => {
    const text = sendText.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      const r = await skyrimSend(text);
      setHint(r.success ? `已发送到游戏对话：${text}` : r.message);
      if (r.success) {
        setSendText("");
        setTimeout(() => void refreshLive(), 800);
      }
    } catch (e) {
      setHint(`发送失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSending(false);
    }
  }, [sendText, sending, refreshLive]);

  const endConversation = useCallback(async () => {
    setSending(true);
    try {
      const r = await skyrimEnd();
      setHint(r.message);
      await refreshStatus();
    } catch (e) {
      setHint(`结束失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSending(false);
    }
  }, [refreshStatus]);

  useEffect(() => {
    void refreshStatus();
    void refreshShots();
    void refreshConvList();
    void refreshLive();
    void refreshLog();
  }, [refreshStatus, refreshShots, refreshConvList, refreshLive, refreshLog]);

  useEffect(() => {
    if (!autoRefresh) return;
    const ids = [
      window.setInterval(() => void refreshStatus(), STATUS_POLL_MS),
      window.setInterval(() => void refreshShots(), SHOTS_POLL_MS),
      window.setInterval(() => void refreshConvList(), CONV_POLL_MS),
      window.setInterval(() => void refreshLive(), 2000),
      window.setInterval(() => void refreshLog(), 2000),
      window.setInterval(() => {
        if (selectedKey) void refreshConversation(selectedKey);
      }, CONV_POLL_MS),
    ];
    return () => ids.forEach((id) => window.clearInterval(id));
  }, [autoRefresh, refreshStatus, refreshShots, refreshConvList, refreshLive, refreshLog, refreshConversation, selectedKey]);

  // 第一次有角色列表时自动选最近的那个
  useEffect(() => {
    if (!selectedKey && convList?.characters.length) {
      setSelectedKey(convList.characters[0].key);
    }
  }, [convList, selectedKey]);

  useEffect(() => {
    if (selectedKey) void refreshConversation(selectedKey);
    else setConversation(null);
  }, [selectedKey, refreshConversation]);

  // 新对话内容到达时滚到底部（用户往上翻超过一屏就不打扰）
  useEffect(() => {
    const el = liveMode || logMode ? logScrollRef.current : chatScrollRef.current;
    if (!el) return;
    const hasContent = liveMode ? liveEvents.length > 0 : logMode ? logLines.length > 0 : !!conversation;
    if (!hasContent) return;
    const fromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (fromBottom < 240) el.scrollTop = el.scrollHeight;
  }, [conversation, liveEvents, liveMode, logLines, logMode]);

  const capture = useCallback(async () => {
    setBusy("capture");
    setHint("正在截图…");
    try {
      const r = await skyrimCapture();
      setHint(r.success ? `截图完成：${r.shot?.name}${r.shot?.note ? `（${r.shot.note}）` : ""}` : r.message);
      await refreshShots();
      await refreshStatus();
    } catch (e) {
      setHint(`截图失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy("");
    }
  }, [refreshShots, refreshStatus]);

  const setAuto = useCallback(
    async (next: { enabled?: boolean; intervalSec?: number }) => {
      setBusy("auto");
      try {
        const r = await skyrimSetAuto(next);
        setHint(
          r.success
            ? next.enabled
              ? `自动截图已开启：每 ${next.intervalSec ?? status?.autoCapture.intervalSec ?? 120} 秒一张`
              : "自动截图已关闭"
            : r.message || "设置失败",
        );
        await refreshStatus();
      } catch (e) {
        setHint(`设置失败：${e instanceof Error ? e.message : String(e)}`);
      } finally {
        setBusy("");
      }
    },
    [refreshStatus, status?.autoCapture.intervalSec],
  );

  const deleteShot = useCallback(
    async (shot: SkyrimShot) => {
      try {
        await skyrimDeleteShot(shot.name);
        setShots((list) => list.filter((s) => s.name !== shot.name));
        if (lightbox?.name === shot.name) setLightbox(null);
      } catch (e) {
        setHint(`删除失败：${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [lightbox],
  );

  const auto = status?.autoCapture;
  const characters = convList?.characters ?? [];
  const proc = status?.processes;
  // Mantella 进程活着但 HTTP 服务不响应 = 已知卡死病（对话等输入堵死事件循环），
  // 此时游戏里按 H / 网页 /health 全都没反应，唯一解法是重启 Mantella.exe
  const mantellaWedge = !!(proc?.mantella && status?.mantellaHttp && !status.mantellaHttp.up);

  const statusLine = !status
    ? "正在读取状态…"
    : [
        proc ? <StatusDot key="game" ok={proc.skyrim} label="游戏" sub="SkyrimSE.exe 进程" /> : null,
        proc ? <StatusDot key="mantella" ok={proc.mantella} label="Mantella" sub="Mantella.exe 进程" /> : null,
        status.mantellaHttp ? (
          <StatusDot
            key="mantellaHttp"
            ok={status.mantellaHttp.up}
            label={`网页输入 ${status.mantellaHttp.port}`}
            sub={
              status.mantellaHttp.up
                ? "Mantella HTTP 服务响应正常"
                : "Mantella HTTP 服务无响应（卡死）：关掉 Mantella 黑窗重开，再重施法术"
            }
          />
        ) : null,
        status.bridge ? (
          <StatusDot
            key="bridge"
            ok={status.bridge.up}
            label={`语音桥 ${status.bridge.port}`}
            sub="skyrim-ai TTS 桥 /health"
          />
        ) : null,
        status.ffmpeg.found ? null : (
          <span key="ffmpeg" style={{ fontSize: 12, color: "#b00", marginRight: 10 }}>
            缺 ffmpeg，截图不可用
          </span>
        ),
      ];

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>
            老滚5随从
            <span style={{ marginLeft: 10, fontWeight: 400 }}>{statusLine}</span>
          </div>
          <div className="toolbar-muted" style={{ fontSize: 12 }}>
            {status
              ? `截图 ${status.shots.count} 张（保留最近 300 张） · 对话角色 ${status.conversations.characterCount} 个 · 自动截图 ${
                  auto?.enabled ? `开（每 ${auto.intervalSec} 秒）` : "关"
                }${auto?.enabled && auto.nextCaptureAt ? `，下一张 ${fmtHM(auto.nextCaptureAt)}` : ""}`
              : "…"}
          </div>
          <details className="toolbar-muted" style={{ fontSize: 12, maxWidth: "72vw" }}>
            <summary style={{ cursor: "pointer", userSelect: "none" }}>说明（展开）</summary>
            <div style={{ marginTop: 6, lineHeight: 1.7 }}>
              <b>打字和 NPC 说话（0.14 只能游戏内打）</b>：先在 MCM（系统 → MOD 配置 → Mantella →
              General）把「Enabled」（麦克风）关掉，然后对 NPC 施法 → 左上角出现 Awaiting player
              input… → 按 <b>H</b> 弹出输入框 → 打字回车，NPC 用津风语音回应；每轮说完再按 H。
              本页的「网页输入」绿点 = Mantella HTTP 服务健康；红了就是卡死（对话等输入堵死事件循环，
              H 也不会有反应），重启 Mantella 黑窗即解。H 无效多半是：① 对话没在进行（先施法），
              ② MCM 里麦克风没关，③ 服务卡死（看绿点）。打字没有外部注入通道， Mantella 0.14
              的对话轮由游戏驱动，第三方程序发不了文本。
              <br />
              截图走 ffmpeg：游戏窗口化/无边框时抓游戏窗口，独占全屏时自动改用桌面复制（DXGI ddagrab，
              2026-10-30 实测全屏也能出图），再不行抓整个桌面。文件存在{" "}
              {status?.shots.dir || "E:\\my_data\\skyrim_ai\\screenshots\\"}。「自动截图」开着时 chat-proxy
              每隔所选秒数截一张（重启 chat-proxy 后自动关闭）。对话记录读的是 Mantella 的历史文件
              （每个角色一份 JSON，只读）；游戏里对 NPC 施放 Mantella 法术开聊后这里才有内容，
              根目录：{status?.conversations.root || "…"}。
            </div>
          </details>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            disabled={busy !== "" || status?.busy}
            title="抓一张当前游戏画面（独占全屏自动走桌面复制）"
            onClick={() => void capture()}
          >
            {busy === "capture" || status?.busy ? "截图中…" : "截游戏画面"}
          </button>
          <label
            className="toolbar-muted"
            style={{ display: "flex", gap: 6, alignItems: "center" }}
            title="定时自动截游戏画面（聊天代理进程内计时）"
          >
            <input
              type="checkbox"
              disabled={busy === "auto"}
              checked={auto?.enabled ?? false}
              onChange={(e) => void setAuto({ enabled: e.target.checked })}
            />
            自动截图
          </label>
          <select
            className="toolbar-muted"
            value={auto?.intervalSec ?? 120}
            disabled={busy === "auto"}
            title="自动截图间隔"
            onChange={(e) => void setAuto({ intervalSec: Number(e.target.value), enabled: auto?.enabled ?? false })}
          >
            {[30, 60, 120, 300].map((sec) => (
              <option key={sec} value={sec}>
                每 {sec} 秒
              </option>
            ))}
          </select>
          <label className="toolbar-muted" style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />
            自动刷新
          </label>
          <button
            type="button"
            onClick={() => {
              void refreshStatus();
              void refreshShots();
              void refreshConvList();
              if (selectedKey) void refreshConversation(selectedKey);
            }}
          >
            刷新
          </button>
        </div>
      </header>

      {hint ? (
        <div className="header-panel" style={{ marginBottom: 8, fontSize: 13, borderLeft: "4px solid #faba14" }}>
          {hint}
        </div>
      ) : null}
      {mantellaWedge ? (
        <div className="header-panel" style={{ marginBottom: 8, fontSize: 13, borderLeft: "4px solid #d33", color: "#a22" }}>
          Mantella 网页服务卡死（已知病：对话等输入会堵死它的 HTTP 服务，打字 / 按 H / 网页全都无响应）。
          处理：关掉 Mantella 黑窗重新打开 → 游戏里重新对 NPC 施法。
        </div>
      ) : null}
      {status?.lastError ? (
        <div className="header-panel" style={{ marginBottom: 8, fontSize: 13, borderLeft: "4px solid #d33", color: "#a22" }}>
          最近一次错误：{status.lastError}
        </div>
      ) : null}

      <div style={{ display: "flex", gap: 8, flex: 1, minHeight: 0, alignItems: "stretch" }}>
        {/* —— 左：对话记录 / 实时对话 —— */}
        <section className="detail-panel" style={{ flex: 3, minWidth: 0, minHeight: 0 }}>
          <div className="asm-toolbar" style={{ flexShrink: 0, display: "flex", gap: 10, alignItems: "center" }}>
            <span style={{ display: "inline-flex", gap: 0, border: "1px solid #d5d8de", borderRadius: 6, overflow: "hidden" }}>
              <button
                type="button"
                title="Mantella 历史记录（对话结束后落盘）"
                onClick={() => { setLiveMode(false); setLogMode(false); }}
                style={{
                  padding: "2px 12px",
                  fontSize: 12,
                  border: "none",
                  cursor: "pointer",
                  background: !liveMode && !logMode ? "#3b6fe0" : "transparent",
                  color: !liveMode && !logMode ? "#fff" : "inherit",
                }}
              >
                历史记录
              </button>
              <button
                type="button"
                title="镜像代理截取的实时流量（对话进行中即可见）"
                onClick={() => { setLiveMode(true); setLogMode(false); }}
                style={{
                  padding: "2px 12px",
                  fontSize: 12,
                  border: "none",
                  cursor: "pointer",
                  background: liveMode && !logMode ? "#3b6fe0" : "transparent",
                  color: liveMode && !logMode ? "#fff" : "inherit",
                }}
              >
                实时
              </button>
              <button
                type="button"
                title="Mantella 运行日志（logging.log 尾部 300 行）"
                onClick={() => { setLogMode(true); setLiveMode(false); }}
                style={{
                  padding: "2px 12px",
                  fontSize: 12,
                  border: "none",
                  cursor: "pointer",
                  background: logMode ? "#3b6fe0" : "transparent",
                  color: logMode ? "#fff" : "inherit",
                }}
              >
                Mantella 日志
              </button>
            </span>
            {logMode ? (
              <span className="toolbar-muted">Mantella 运行日志 · 2 秒刷新 · ERROR/WARNING 高亮（源码版 Mantella 的黑窗内容）</span>
            ) : !liveMode ? (
              <span className="toolbar-muted">
                {convList
                  ? convList.exists
                    ? `历史记录 · 角色 ${characters.length} 个（点角色切换）`
                    : "还没有对话记录"
                  : "…"}
              </span>
            ) : (
              <span className="toolbar-muted">
                实时对话 · 游戏里施法开聊、按 H 打字，这里 2 秒内跟上（来源：4999 镜像代理）
              </span>
            )}
          </div>
          <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
            {logMode ? (
              <div style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0, minHeight: 0 }}>
              <div
                ref={logScrollRef}
                style={{
                  flex: 1,
                  minHeight: 0,
                  overflowY: "auto",
                  padding: 12,
                  background: "#14171a",
                  borderRadius: 6,
                  fontFamily: "Consolas, 'Courier New', monospace",
                  fontSize: 11,
                  lineHeight: 1.5,
                }}
              >
                {logLines.map((l, i) => (
                  <div
                    key={i}
                    style={{
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-all",
                      color: l.includes("ERROR")
                        ? "#ff6b6b"
                        : l.includes("CRITICAL")
                          ? "#ff4444"
                          : l.includes("WARNING")
                            ? "#fabd2f"
                            : "#8ab4c8",
                    }}
                  >
                    {l}
                  </div>
                ))}
                {logLines.length === 0 ? <div style={{ color: "#666" }}>（日志为空）</div> : null}
              </div>
              </div>
            ) : liveMode ? (
              <div style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0, minHeight: 0 }}>
              <div ref={chatScrollRef} style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 12 }}>
                {liveEvents.length === 0 ? (
                  <div className="toolbar-muted" style={{ padding: 24, textAlign: "center", fontSize: 13 }}>
                    还没有实时事件：游戏里对 NPC 施法开聊，然后在下面打字发送，这里会实时跟上。
                    若「网页输入」红点（服务卡死），重启 Mantella 黑窗。
                  </div>
                ) : (
                  liveEvents.map((ev, i) => (
                    <div
                      key={i}
                      style={{
                        display: "flex",
                        justifyContent: ev.type === "player" ? "flex-end" : "flex-start",
                        marginBottom: 8,
                      }}
                    >
                      <div
                        style={{
                          maxWidth: "82%",
                          padding: "7px 11px",
                          borderRadius: 10,
                          fontSize: 13,
                          lineHeight: 1.65,
                          whiteSpace: "pre-wrap",
                          wordBreak: "break-word",
                          background: ev.type === "player" ? "#d9ecff" : "#f1f3f5",
                          border: `1px solid ${ev.type === "player" ? "#b9d7f7" : "#e0e3e7"}`,
                        }}
                      >
                        <div className="toolbar-muted" style={{ fontSize: 11, marginBottom: 2 }}>
                          {ev.type === "player" ? "玩家" : ev.speaker || "NPC"} · {fmtHM(ev.ts)}
                        </div>
                        {ev.narration ? (
                          <i style={{ color: "#9a8c5a" }}>*{ev.text}*</i>
                        ) : (
                          ev.text.split("\n").map((line, j, arr) => (
                            <span key={j}>
                              {line}
                              {j < arr.length - 1 ? <br /> : null}
                            </span>
                          ))
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
              <div
                style={{
                  display: "flex",
                  gap: 8,
                  padding: "8px 12px",
                  borderTop: "1px solid #e5e6eb",
                  flexShrink: 0,
                }}
              >
                <input
                  value={sendText}
                  disabled={sending}
                  maxLength={300}
                  placeholder="打中文发给 NPC（对话进行中），回车或点发送"
                  title="发送后会自动聚焦天际：开输入菜单 → 粘贴 → 回车，别切回游戏前自己先按 H"
                  onChange={(e) => setSendText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void sendToGame();
                  }}
                  style={{ flex: 1, fontSize: 13 }}
                />
                <button type="button" disabled={sending || !sendText.trim()} onClick={() => void sendToGame()}>
                  {sending ? "发送中…" : "发送到游戏"}
                </button>
                <button
                  type="button"
                  title="结束当前对话（换 NPC 前先点这个，避免卡死）"
                  disabled={sending}
                  onClick={() => void endConversation()}
                >
                  结束对话
                </button>
              </div>
              </div>
            ) : (
            <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
              <div style={{ width: 210, flexShrink: 0, borderRight: "1px solid #e5e6eb", overflowY: "auto" }}>
                {!convList?.exists ? (
                  <div className="toolbar-muted" style={{ padding: 12, fontSize: 12, lineHeight: 1.7 }}>
                    游戏里对 NPC 施放 Mantella 法术开始对话后，记录会出现在
                    <div style={{ wordBreak: "break-all", marginTop: 4 }}>{convList?.root || "…"}</div>
                  </div>
                ) : characters.length === 0 ? (
                  <div className="toolbar-muted" style={{ padding: 12, fontSize: 12 }}>
                    对话目录已存在，但还没有角色记录（先在游戏里聊一次）。
                  </div>
                ) : (
                  characters.map((c) => (
                    <div
                      key={c.key}
                      onClick={() => setSelectedKey(c.key)}
                      title={`${c.worldId} / ${c.name}\n${c.msgCount} 条消息 · 最近 ${fmtTime(c.lastTs)}`}
                      style={{
                        padding: "8px 10px",
                        cursor: "pointer",
                        background: c.key === selectedKey ? "#eef4ff" : "transparent",
                        borderLeft: c.key === selectedKey ? "3px solid #3b6fe0" : "3px solid transparent",
                      }}
                    >
                      <div style={{ fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis" }}>
                        {c.name}
                      </div>
                      <div className="toolbar-muted" style={{ fontSize: 11, marginTop: 2 }}>
                        {c.msgCount} 条 · {fmtTime(c.lastTs).slice(0, 11)}
                      </div>
                    </div>
                  ))
                )}
              </div>
              <div ref={chatScrollRef} style={{ flex: 1, minWidth: 0, overflowY: "auto", padding: 12 }}>
                {convError ? (
                  <div className="toolbar-muted" style={{ fontSize: 12, color: "#b00" }}>
                    {convError}
                  </div>
                ) : !conversation ? (
                  <div className="toolbar-muted" style={{ padding: 24, textAlign: "center", fontSize: 13 }}>
                    {characters.length === 0 ? "（左边选一个角色看对话）" : "正在读取对话…"}
                  </div>
                ) : (
                  <>
                    <div className="toolbar-muted" style={{ fontSize: 12, marginBottom: 10 }}>
                      {conversation.name} · 存档「{conversation.worldId}」· {conversation.segments.length} 段对话 /{" "}
                      {conversation.total} 条消息 · 最近 {fmtTime(conversation.lastTs)}
                    </div>
                    {conversation.segments.map((seg, si) => (
                      <div key={si} style={{ marginBottom: 16 }}>
                        <div
                          className="toolbar-muted"
                          style={{ fontSize: 11, textAlign: "center", margin: "6px 0 10px", letterSpacing: 1 }}
                        >
                          —— 第 {si + 1} 段 ——
                        </div>
                        {seg.map((m, mi) => (
                          <ChatBubble key={mi} message={m} />
                        ))}
                      </div>
                    ))}
                  </>
                )}
              </div>
              </div>
            )}
          </div>
        </section>

        {/* —— 右：游戏截图 —— */}
        <section className="detail-panel" style={{ flex: 2, minWidth: 0, minHeight: 0 }}>
          <div className="asm-toolbar" style={{ flexShrink: 0 }}>
            <span className="toolbar-muted">
              游戏截图 · 最近 {shots.length} 张（点开大图）
              {status?.lastCapture?.note ? ` · ${status.lastCapture.note}` : ""}
            </span>
          </div>
          <div className="detail-scroll" style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 8 }}>
            {shots.length === 0 ? (
              <div className="toolbar-muted" style={{ padding: 24, textAlign: "center", fontSize: 13 }}>
                （还没有截图：点「截游戏画面」试一张，或开自动截图）
              </div>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))", gap: 8 }}>
                {shots.map((s) => (
                  <div
                    key={s.name}
                    style={{ position: "relative", border: "1px solid #e5e6eb", borderRadius: 6, overflow: "hidden" }}
                  >
                    <img
                      src={skyrimShotUrl(s.name)}
                      alt={`截图 ${fmtTime(s.ts)}`}
                      loading="lazy"
                      style={{ width: "100%", height: 100, objectFit: "cover", display: "block", cursor: "zoom-in" }}
                      onClick={() => setLightbox(s)}
                    />
                    <button
                      type="button"
                      title="删除这张截图"
                      onClick={() => void deleteShot(s)}
                      style={{
                        position: "absolute",
                        top: 2,
                        right: 2,
                        width: 20,
                        height: 20,
                        lineHeight: "18px",
                        padding: 0,
                        fontSize: 12,
                        borderRadius: 10,
                        opacity: 0.75,
                      }}
                    >
                      ×
                    </button>
                    <div
                      className="toolbar-muted"
                      style={{ fontSize: 11, padding: "3px 6px", whiteSpace: "nowrap", overflow: "hidden" }}
                    >
                      {fmtTime(s.ts)} · {fmtSize(s.size)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {lightbox ? (
        <div
          onClick={() => setLightbox(null)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.86)",
            zIndex: 1000,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "zoom-out",
          }}
        >
          <img
            src={skyrimShotUrl(lightbox.name)}
            alt={`截图 ${fmtTime(lightbox.ts)}`}
            style={{ maxWidth: "94vw", maxHeight: "92vh", objectFit: "contain" }}
          />
          <div
            style={{
              position: "fixed",
              top: 10,
              right: 14,
              color: "#fff",
              fontSize: 13,
              background: "rgba(0,0,0,0.5)",
              padding: "4px 10px",
              borderRadius: 6,
            }}
          >
            {fmtTime(lightbox.ts)} · {fmtSize(lightbox.size)} ·{" "}
            <a href={skyrimShotUrl(lightbox.name)} target="_blank" rel="noreferrer" style={{ color: "#9cc3ff" }}>
              新窗口打开原图
            </a>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ChatBubble({ message }: { message: SkyrimMessage }) {
  const isUser = message.role === "user";
  return (
    <div
      style={{
        display: "flex",
        justifyContent: isUser ? "flex-end" : "flex-start",
        marginBottom: 8,
      }}
    >
      <div
        style={{
          maxWidth: "82%",
          padding: "7px 11px",
          borderRadius: 10,
          fontSize: 13,
          lineHeight: 1.65,
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
          background: isUser ? "#d9ecff" : "#f1f3f5",
          border: `1px solid ${isUser ? "#b9d7f7" : "#e0e3e7"}`,
        }}
      >
        <div className="toolbar-muted" style={{ fontSize: 11, marginBottom: 2 }}>
          {isUser ? "玩家" : "NPC"}
        </div>
        <MessageContent content={message.content} />
      </div>
    </div>
  );
}
