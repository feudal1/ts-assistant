import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import {
  eventDay,
  eventTime,
  fetchMusicRoomState,
  fmtDuration,
  musicRoomSendMessage,
  musicRoomSupervisorSay,
  type MusicRoomEvent,
  type MusicRoomSnapshot,
} from "./musicRoomApi";

const ACCENT = "#4a5a9a";
const SUBJECT_LABEL: Record<string, string> = {
  math: "考研数学一",
  english: "考研英语一",
  mechanical: "考研机械设计基础",
};

type SupervisorStatus = {
  running?: boolean;
  lastEntry?: { ts?: string; analysis?: string; model?: string } | null;
};

/** AI 监控室：正在听什么歌、做什么题、监督官点评、留言板、全量历史 */
export default function AiMonitorRoomPage() {
  const [snapshot, setSnapshot] = useState<MusicRoomSnapshot | null>(null);
  const [screenSupervisor, setScreenSupervisor] = useState<SupervisorStatus | null>(null);
  const [sayBusy, setSayBusy] = useState(false);
  const [messageText, setMessageText] = useState("");
  const [messageBusy, setMessageBusy] = useState(false);
  const [error, setError] = useState("");
  const [, setTick] = useState(0); // 秒级刷新在听进度

  const bottomRef = useRef<HTMLDivElement | null>(null);

  const refresh = useCallback(async () => {
    try {
      const snap = await fetchMusicRoomState();
      if (snap.ok) setSnapshot(snap);
    } catch {
      /* 下一轮再试 */
    }
  }, []);

  useEffect(() => {
    void refresh();
    void fetch("/api/supervisor/status")
      .then((r) => r.json())
      .then((d: SupervisorStatus) => setScreenSupervisor(d))
      .catch(() => {});
    const poll = window.setInterval(() => {
      void refresh();
      void fetch("/api/supervisor/status")
        .then((r) => r.json())
        .then((d: SupervisorStatus) => setScreenSupervisor(d))
        .catch(() => {});
    }, 10_000);
    const tick = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, [refresh]);

  async function supervisorSay() {
    if (sayBusy) return;
    setSayBusy(true);
    setError("");
    try {
      const res = await musicRoomSupervisorSay();
      if (!res.ok) throw new Error(res.message || "监督官没理人");
      void refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSayBusy(false);
    }
  }

  async function sendMessage() {
    const text = messageText.trim();
    if (!text || messageBusy) return;
    setMessageBusy(true);
    setError("");
    try {
      const res = await musicRoomSendMessage(text);
      if (!res.ok) throw new Error(res.message || "留言失败");
      setMessageText("");
      void refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setMessageBusy(false);
    }
  }

  const events = snapshot?.events ?? [];
  const messages = events.filter(
    (e) => e.type === "message-user" || e.type === "message-ai",
  ) as (MusicRoomEvent & { text: string })[];
  const latestSupervisor = events.find((e) => e.type === "supervisor");
  const latestQuiz = events.find((e) => e.type === "quiz-check") as
    | (MusicRoomEvent & { subject: string; score: number | null; stemSnippet?: string })
    | undefined;
  const np = snapshot?.state?.nowPlaying ?? null;
  const listening =
    np != null && Date.now() - Date.parse(np.startedAt) < np.durationSec * 1000 + 90_000;
  const npElapsed = np
    ? Math.min((Date.now() - Date.parse(np.startedAt)) / 1000, np.durationSec)
    : 0;

  // 时间线按天分组（events 已是新的在前）
  const dayGroups: { label: string; items: MusicRoomEvent[] }[] = [];
  for (const e of events) {
    const label = eventDay(e.ts);
    const last = dayGroups[dayGroups.length - 1];
    if (last && last.label === label) last.items.push(e);
    else dayGroups.push({ label, items: [e] });
  }

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "nearest" });
  }, [messages.length]);

  return (
    <div style={{ maxWidth: 860, margin: "0 auto", padding: "20px 16px 48px" }}>
      <h1 style={{ margin: "0 0 6px", fontSize: "1.35rem", color: ACCENT }}>AI 监控室</h1>
      <p style={{ margin: "0 0 16px", color: "#5c6b7a", fontSize: "0.85rem" }}>
        监督官在这里盯着你：在听什么歌、做什么题、批改结果，都能看到；留言板直接对话。
      </p>

      {/* 状态三卡片 */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
        <div style={cardStyle}>
          <div style={cardTitleStyle}>正在听</div>
          {listening && np ? (
            <>
              <div style={{ fontWeight: 650, color: "#2f3a4a", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {np.songName || np.title}
              </div>
              <div style={{ color: "#8a94a4", fontSize: "0.8rem", marginTop: 4 }}>
                {fmtDuration(npElapsed)} / {fmtDuration(np.durationSec)}
              </div>
              <div style={{ height: 4, background: "#e6e9f2", borderRadius: 2, marginTop: 6, overflow: "hidden" }}>
                <div
                  style={{
                    width: `${Math.min(100, (npElapsed / np.durationSec) * 100)}%`,
                    height: "100%",
                    background: "#fb7299",
                    transition: "width 1s linear",
                  }}
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  window.dispatchEvent(new CustomEvent("music-room:stop"));
                  void fetch("/api/music-room/stop", { method: "POST" }).catch(() => {});
                }}
                style={{ ...btn(ACCENT, false), marginTop: 8, fontSize: "0.78rem", padding: "4px 12px" }}
              >
                ⏹ 停止播放
              </button>
            </>
          ) : (
            <div style={{ color: "#8a94a4" }}>没在听歌</div>
          )}
        </div>
        <div style={cardStyle}>
          <div style={cardTitleStyle}>最近做题</div>
          {latestQuiz ? (
            <>
              <div style={{ fontWeight: 650, color: "#2f3a4a" }}>
                {SUBJECT_LABEL[latestQuiz.subject] || latestQuiz.subject}
                {latestQuiz.score != null ? (
                  <span
                    style={{
                      marginLeft: 8,
                      fontSize: "0.75rem",
                      padding: "1px 8px",
                      borderRadius: 8,
                      background: latestQuiz.score >= 8 ? "#e2f2e9" : latestQuiz.score >= 5 ? "#fdf3dd" : "#fae3e3",
                      color: latestQuiz.score >= 8 ? "#2a7a5c" : latestQuiz.score >= 5 ? "#a07840" : "#9b2c2c",
                    }}
                  >
                    {latestQuiz.score} / 10 分
                  </span>
                ) : null}
              </div>
              <div style={{ color: "#8a94a4", fontSize: "0.8rem", marginTop: 4 }}>
                {eventTime(latestQuiz.ts)} 批改 · {String(latestQuiz.stemSnippet || "").slice(0, 50) || "（无题干摘要）"}
              </div>
            </>
          ) : (
            <div style={{ color: "#8a94a4" }}>还没看到做题记录</div>
          )}
        </div>
        <div style={cardStyle}>
          <div style={cardTitleStyle}>监督官</div>
          {latestSupervisor ? (
            <div style={{ color: "#3c4658", fontSize: "0.85rem" }}>
              {eventTime(latestSupervisor.ts)} 开过腔（下面有全文）
            </div>
          ) : (
            <div style={{ color: "#8a94a4" }}>还没点评过，做题批改完会自动触发</div>
          )}
          <button type="button" onClick={() => void supervisorSay()} disabled={sayBusy} style={{ ...btn(ACCENT, false), marginTop: 8, fontSize: "0.8rem", padding: "6px 12px" }}>
            {sayBusy ? "监督官思考中…" : "让监督官说两句"}
          </button>
        </div>
      </div>

      {error ? <p style={{ color: "#9b2c2c", marginTop: 12 }}>{error}</p> : null}

      {/* 监督官点评 */}
      {latestSupervisor ? (
        <div
          style={{
            background: "#fdf6ec",
            border: "1px solid #ecd9b8",
            borderRadius: 14,
            padding: "14px 16px",
            marginTop: 14,
          }}
        >
          <div style={{ fontSize: "0.75rem", color: "#a07840", marginBottom: 6 }}>
            👁 监督官点评 · {eventTime(latestSupervisor.ts)}
          </div>
          <div style={{ color: "#6a5230", whiteSpace: "pre-wrap" }}>{String(latestSupervisor.text ?? "")}</div>
        </div>
      ) : null}

      {/* 屏幕监督（截图版监督代理）联动 */}
      {screenSupervisor?.lastEntry?.analysis ? (
        <div
          style={{
            background: "#f4f6fa",
            border: "1px solid #d9dfee",
            borderRadius: 14,
            padding: "12px 16px",
            marginTop: 12,
          }}
        >
          <div style={{ fontSize: "0.75rem", color: "#6a7694", marginBottom: 4 }}>
            🖥 屏幕监督（截图版「监督代理」页）· {eventTime(screenSupervisor.lastEntry.ts || "")} ·{" "}
            {screenSupervisor.running ? "运行中" : "未启动"}
          </div>
          <div style={{ color: "#3c4658", fontSize: "0.85rem", whiteSpace: "pre-wrap" }}>
            {screenSupervisor.lastEntry.analysis.slice(0, 400)}
            {screenSupervisor.lastEntry.analysis.length > 400 ? "…" : ""}
          </div>
        </div>
      ) : null}

      {/* 留言板 */}
      <div style={{ marginTop: 18 }}>
        <div style={{ fontWeight: 650, marginBottom: 8, color: "#3c4658" }}>留言板（我 ↔ AI）</div>
        <div
          style={{
            background: "#fff",
            border: "1px solid #d9dfee",
            borderRadius: 14,
            padding: 12,
            maxHeight: 320,
            overflowY: "auto",
          }}
        >
          {messages.length === 0 ? (
            <p style={{ color: "#8a94a4", margin: "8px 4px", fontSize: "0.85rem" }}>
              还没有留言，说点什么监督官会回你。
            </p>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                style={{
                  marginBottom: 10,
                  display: "flex",
                  flexDirection: m.type === "message-user" ? "row-reverse" : "row",
                }}
              >
                <div
                  style={{
                    maxWidth: "78%",
                    background: m.type === "message-user" ? "#e8f0ff" : "#f2f7f3",
                    border: `1px solid ${m.type === "message-user" ? "#ccd9f5" : "#d5e6da"}`,
                    borderRadius: 12,
                    padding: "8px 12px",
                    fontSize: "0.88rem",
                    color: "#2f3a4a",
                    whiteSpace: "pre-wrap",
                  }}
                >
                  <div style={{ fontSize: "0.7rem", color: "#8a94a4", marginBottom: 2 }}>
                    {m.type === "message-user" ? "我" : "AI"} · {eventTime(m.ts)}
                  </div>
                  {m.text}
                </div>
              </div>
            ))
          )}
          <div ref={bottomRef} />
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <input
            value={messageText}
            onChange={(e) => setMessageText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void sendMessage();
            }}
            placeholder="给 AI 留言…"
            style={{ flex: 1, font: "inherit", borderRadius: 10, border: "1px solid #c9d1e4", padding: "9px 12px" }}
          />
          <button type="button" onClick={() => void sendMessage()} disabled={messageBusy} style={btn(ACCENT, true)}>
            {messageBusy ? "AI 回复中…" : "留言"}
          </button>
        </div>
      </div>

      {/* 全量动态 */}
      <div style={{ marginTop: 18 }}>
        <div style={{ fontWeight: 650, marginBottom: 8, color: "#3c4658" }}>动态记录</div>
        {dayGroups.length === 0 ? (
          <p style={{ color: "#8a94a4", fontSize: "0.85rem" }}>还没有任何记录。</p>
        ) : (
          dayGroups.map((g) => (
            <div key={g.label} style={{ marginBottom: 12 }}>
              <div style={{ font: "600 0.75rem/1 system-ui,sans-serif", color: "#8a94a4", margin: "8px 0 6px", letterSpacing: "0.04em" }}>
                {g.label}
              </div>
              <ol style={{ listStyle: "none", padding: 0, margin: 0 }}>
                {g.items.map((e) => (
                  <li
                    key={e.id}
                    style={{
                      marginBottom: 6,
                      background: "#fff",
                      border: "1px solid #e2e6ef",
                      borderRadius: 8,
                      padding: "7px 10px",
                      fontSize: "0.85rem",
                      color: "#3c4658",
                    }}
                  >
                    <span style={{ color: "#8a94a4", marginRight: 8, fontSize: "0.78rem" }}>{eventTime(e.ts)}</span>
                    {eventLabel(e)}
                  </li>
                ))}
              </ol>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/** 时间线条目的一句话描述 */
function eventLabel(e: MusicRoomEvent): string {
  switch (e.type) {
    case "song-start":
      return `🎵 开始听「${String(e.songName || e.title || "")}」${
        e.chosenBy === "ai" ? "（GLM 选的）" : e.chosenBy === "user" ? "（自己从候选挑的）" : ""
      }`;
    case "song-end":
      return `🎼 听完「${String(e.title || "")}」${e.playedSec != null ? `（约 ${fmtDuration(Number(e.playedSec))}）` : ""}`;;
    case "pick": {
      const reason = e.reason ? `：${String(e.reason)}` : "";
      if (e.mode === "candidates") {
        const items = Array.isArray(e.candidates) ? (e.candidates as { title?: string }[]) : [];
        return `🎧 GLM 挑了 ${items.length} 首候选：${items.map((c) => c.title).filter(Boolean).join("、")}`;
      }
      return `🎧 GLM 选了「${String(e.title || "")}」${e.auto ? "（自动接播）" : ""}${reason}`;
    }
    case "quiz-check":
      return `✏️ 做了${SUBJECT_LABEL[String(e.subject)] || "题"}${
        e.score != null ? `，批改 ${e.score}/10 分` : "，已批改"
      }`;
    case "supervisor":
      return `👁 监督官：${String(e.text ?? "").slice(0, 80)}`;
    case "message-user":
      return `💬 我：${String(e.text ?? "").slice(0, 80)}`;
    case "message-ai":
      return `🤖 AI：${String(e.text ?? "").slice(0, 80)}`;
    default:
      return e.type;
  }
}

const cardStyle: CSSProperties = {
  background: "#fff",
  border: "1px solid #d9dfee",
  borderRadius: 14,
  padding: "12px 14px",
};

const cardTitleStyle: CSSProperties = {
  fontSize: "0.75rem",
  color: "#8a94a4",
  marginBottom: 6,
  letterSpacing: "0.04em",
};

function btn(accent: string, primary: boolean): CSSProperties {
  return {
    font: "inherit",
    fontSize: "0.95rem",
    borderRadius: 10,
    padding: "10px 16px",
    cursor: "pointer",
    border: primary ? "none" : `1px solid ${accent}`,
    background: primary ? accent : "#fff",
    color: primary ? "#fff" : accent,
  };
}
