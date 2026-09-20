import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { getElectronApi, openUrlInDefaultBrowser } from "./electronApi";
import { kiraControlAvailable, kiraStart, kiraWebUiBase } from "./kiraApi";
import { useKiraProjectPath } from "./kiraSettings";
import KiraProcessLog from "./KiraProcessLog";

/** 本机 KiraAI 的 webchat 插件 API（部署见仓库 webchat plugin/README.md）。
 * 浏览器经 Vite 访问时 KiraAI 与 Vite 同机，基地址用当前主机名（kiraApi）。 */
function kiraWebchatApi(): string {
  return `${kiraWebUiBase()}/api/plugin/webchat_plugin`;
}

/** feudal_kira 插件：最近一次发给 LLM 的完整请求内容（llm_request 钩子落盘） */
function kiraRequestDumpApi(): string {
  return `${kiraWebUiBase()}/api/plugin/feudal_kira/request-dump`;
}

/** feudal_kira 插件：功能开关（GET 列表 / POST {key, enabled} 切换）。
 * 语音 = 「说话完插入语音播放」（speak_after_reply），改的是 KiraAI 侧真开关，各端共用。 */
function kiraFeaturesApi(): string {
  return `${kiraWebUiBase()}/api/plugin/feudal_kira/features`;
}

const VOICE_FEATURE_KEY = "speak_after_reply";

/** 服务端 reply_timeout 默认 120 秒，提示文案按此写 */
const DRAIN_INTERVAL_MS = 10_000;
const HISTORY_LIMIT = 200;

type KiraRole = "user" | "bot";

type KiraHistoryMessage = {
  ts: number;
  role: KiraRole;
  text: string;
};

type ChatMessage = KiraHistoryMessage & {
  /** pending：已发出、还没等到回复的自己那条 */
  pending?: boolean;
};

const offlinePlaceholderStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  width: "100%",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  color: "#909399",
  padding: 24,
  textAlign: "center",
};

const offlineButtonRowStyle: CSSProperties = {
  display: "flex",
  gap: 10,
  justifyContent: "center",
  flexWrap: "wrap",
  marginTop: 8,
};

const offlinePrimaryButtonStyle: CSSProperties = {
  padding: "7px 16px",
  borderRadius: 6,
  border: "1px solid #2563eb",
  backgroundColor: "#2563eb",
  color: "#fff",
  font: "inherit",
  cursor: "pointer",
};

const offlineButtonStyle: CSSProperties = {
  padding: "7px 16px",
  borderRadius: 6,
  border: "1px solid #d9dfe8",
  backgroundColor: "#fff",
  color: "#303133",
  font: "inherit",
  cursor: "pointer",
};

const dumpPanelStyle: CSSProperties = {
  margin: "10px 0 0",
  padding: 12,
  borderRadius: 8,
  background: "#f5f6f8",
  border: "1px solid #e4e7ee",
  maxHeight: 260,
  overflow: "auto",
  fontSize: 12,
  lineHeight: 1.6,
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
  color: "#303133",
  fontFamily: "Consolas, 'Microsoft YaHei', monospace",
};

function formatTs(ts: number): string {
  try {
    return new Date(ts * 1000).toLocaleTimeString("zh-CN", { hour12: false });
  } catch {
    return "";
  }
}

/** URL 带 mini=1 时（迷你输入浮窗）：整窗只有一个输入框，回复走语音+桌面字幕 */
function readMiniMode(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("mini") === "1";
  } catch {
    return false;
  }
}

/** 迷你输入浮窗：发出去就完事，Kira 的回复由语音和桌面字幕承接。
 * 无边框窗口：整个窗面就是拖动区，输入框/按钮/关闭键标 no-drag。 */
function KiraMiniInput() {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState("");
  const noteTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (noteTimer.current !== null) {
        window.clearTimeout(noteTimer.current);
      }
    };
  }, []);

  const flashNote = useCallback((text: string) => {
    setNote(text);
    if (noteTimer.current !== null) {
      window.clearTimeout(noteTimer.current);
    }
    noteTimer.current = window.setTimeout(() => setNote(""), 4000);
  }, []);

  const send = useCallback(async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setNote("Kira 正在思考…");
    try {
      const res = await fetch(`${kiraWebchatApi()}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) {
        const detail =
          res.status === 409
            ? "上一条消息还在处理中"
            : res.status === 503
              ? "webchat 适配器未就绪"
              : `HTTP ${res.status}`;
        throw new Error(detail);
      }
      setDraft("");
      flashNote("已发送 ✓ 回复会用语音念出来");
    } catch (err) {
      flashNote(`发送失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSending(false);
    }
  }, [draft, sending, flashNote]);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 6,
        flex: 1,
        minHeight: 0,
        boxSizing: "border-box",
        padding: 10,
        background: "#fff",
        WebkitAppRegion: "drag",
      } as CSSProperties}
    >
      <div style={{ display: "flex", gap: 8, flex: 1, minHeight: 0 }}>
        <textarea
          autoFocus
          rows={2}
          placeholder="对 Kira 说…（Enter 发送，Esc 关闭）"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            } else if (e.key === "Escape") {
              void getElectronApi()?.closeCurrentDetachedWindow?.();
            }
          }}
          style={{
            flex: 1,
            resize: "none",
            border: "1px solid #d9dfe8",
            borderRadius: 8,
            padding: "8px 10px",
            font: "inherit",
            fontSize: 14,
            outline: "none",
            background: "#fff",
            color: "#303133",
            WebkitAppRegion: "no-drag",
          } as CSSProperties}
        />
        <button
          type="button"
          onClick={() => void send()}
          disabled={sending || !draft.trim()}
          style={{
            border: 0,
            borderRadius: 8,
            padding: "0 18px",
            font: "inherit",
            fontSize: 14,
            cursor: sending || !draft.trim() ? "not-allowed" : "pointer",
            color: "#fff",
            background: sending || !draft.trim() ? "#c3c8d4" : "#2563eb",
            whiteSpace: "nowrap",
            WebkitAppRegion: "no-drag",
          } as CSSProperties}
        >
          {sending ? "…" : "发送"}
        </button>
        <button
          type="button"
          title="关闭浮窗"
          onClick={() => void getElectronApi()?.closeCurrentDetachedWindow?.()}
          style={{
            border: 0,
            borderRadius: 8,
            padding: "0 8px",
            font: "inherit",
            fontSize: 14,
            cursor: "pointer",
            color: "#909399",
            background: "transparent",
            WebkitAppRegion: "no-drag",
          } as CSSProperties}
        >
          ✕
        </button>
      </div>
      <div
        style={{
          minHeight: 16,
          fontSize: 12,
          color: note.startsWith("发送失败") ? "#d48806" : "#b0b6c2",
        }}
      >
        {note || "按住此处可拖动浮窗"}
      </div>
    </div>
  );
}

async function fetchHistory(limit: number): Promise<KiraHistoryMessage[]> {
  const res = await fetch(`${kiraWebchatApi()}/history?limit=${limit}`);
  if (!res.ok) throw new Error(`history ${res.status}`);
  const data = (await res.json()) as { messages?: unknown };
  if (!Array.isArray(data.messages)) return [];
  const messages: KiraHistoryMessage[] = [];
  for (const item of data.messages) {
    if (!item || typeof item !== "object") continue;
    const rec = item as { ts?: unknown; role?: unknown; text?: unknown };
    if (typeof rec.text !== "string" || !rec.text) continue;
    const role: KiraRole = rec.role === "user" ? "user" : "bot";
    messages.push({
      ts: typeof rec.ts === "number" ? rec.ts : 0,
      role,
      text: rec.text,
    });
  }
  return messages;
}

/**
 * Kira 对话页：和 KiraAI 的同一个大脑聊天（共享人设与记忆，与 QQ 端并行）。
 * 走本机 webchat 插件 HTTP API：POST /send 收一条回复（机器人连发多条会收齐再返回），
 * GET /history 取最近记录，GET /drain 定时取走它主动发来的消息。
 */
export default function KiraChatPage() {
  const projectPath = useKiraProjectPath();
  const isMiniInput = useMemo(readMiniMode, []);
  const [kiraRunning, setKiraRunning] = useState<boolean | null>(null);
  const [startMessage, setStartMessage] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendHint, setSendHint] = useState("");
  const [loadError, setLoadError] = useState("");
  const [dumpOpen, setDumpOpen] = useState(false);
  const [dumpLoading, setDumpLoading] = useState(false);
  const [dumpText, setDumpText] = useState("");
  const [dumpNote, setDumpNote] = useState("");
  /** 语音开关（feudal_kira speak_after_reply）：null=还没读到/插件不可用 */
  const [voiceEnabled, setVoiceEnabled] = useState<boolean | null>(null);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceNote, setVoiceNote] = useState("");
  const bottomRef = useRef<HTMLDivElement | null>(null);

  /** 探测 KiraAI 是否在线（history 是免鉴权 GET，能通即在线且 webchat 插件可用） */
  const probe = useCallback(async (): Promise<boolean> => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      const res = await fetch(`${kiraWebchatApi()}/history?limit=1`, {
        signal: controller.signal,
      });
      clearTimeout(timer);
      return res.ok;
    } catch {
      return false;
    }
  }, []);

  const refreshOnline = useCallback(async () => {
    setKiraRunning(await probe());
  }, [probe]);

  useEffect(() => {
    void refreshOnline();
  }, [refreshOnline]);

  // KiraAI 未启动时每 8 秒自动重试
  useEffect(() => {
    if (kiraRunning !== false) return;
    const timer = setInterval(() => void refreshOnline(), 8000);
    return () => clearInterval(timer);
  }, [kiraRunning, refreshOnline]);

  const startKira = useCallback(async () => {
    if (!kiraControlAvailable() || !projectPath) return;
    setStartMessage("正在启动 KiraAI…");
    try {
      const result = await kiraStart({ projectPath });
      setStartMessage(result.message);
    } catch (err) {
      setStartMessage(`启动失败：${err instanceof Error ? err.message : String(err)}`);
    }
    void refreshOnline();
  }, [projectPath, refreshOnline]);

  /** 拉历史记录（进页 / 手动刷新）；成功即代表在线 */
  const loadHistory = useCallback(async () => {
    try {
      const records = await fetchHistory(HISTORY_LIMIT);
      setMessages(records);
      setLoadError("");
      setKiraRunning(true);
    } catch {
      setKiraRunning(false);
      setLoadError("读取聊天记录失败，KiraAI 或 webchat 插件未就绪。");
    }
  }, []);

  useEffect(() => {
    if (kiraRunning) void loadHistory();
  }, [kiraRunning, loadHistory]);

  /** KiraAI 在线时读一次语音开关当前值（插件没装/没加载时置 null 并提示） */
  useEffect(() => {
    if (!kiraRunning) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(kiraFeaturesApi(), { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as {
          features?: Array<{ key?: unknown; enabled?: unknown }>;
        };
        const speak = data.features?.find((f) => f && f.key === VOICE_FEATURE_KEY);
        if (!cancelled) {
          setVoiceEnabled(typeof speak?.enabled === "boolean" ? speak.enabled : null);
          setVoiceNote(typeof speak?.enabled === "boolean" ? "" : "语音开关不可用（feudal_kira 插件未就绪）");
        }
      } catch (err) {
        if (!cancelled) {
          setVoiceEnabled(null);
          setVoiceNote(`语音开关不可用：${err instanceof Error ? err.message : String(err)}`);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [kiraRunning]);

  /** 切换语音开关：直接改 KiraAI 侧 feudal_kira 的 speak_after_reply，所有聊天端生效 */
  const toggleVoice = useCallback(async () => {
    if (voiceBusy || voiceEnabled === null) return;
    setVoiceBusy(true);
    const next = !voiceEnabled;
    try {
      const res = await fetch(kiraFeaturesApi(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: VOICE_FEATURE_KEY, enabled: next }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setVoiceEnabled(next);
      setVoiceNote("");
    } catch (err) {
      setVoiceNote(`切换失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setVoiceBusy(false);
    }
  }, [voiceEnabled, voiceBusy]);

  // 定时取走 AI 主动发来的未读消息（无请求等待期间的回复会进 drain 队列）
  useEffect(() => {
    if (!kiraRunning) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`${kiraWebchatApi()}/drain`);
        if (!res.ok) return;
        const data = (await res.json()) as { messages?: unknown };
        if (!Array.isArray(data.messages) || data.messages.length === 0) return;
        const incoming: ChatMessage[] = [];
        for (const item of data.messages) {
          if (!item || typeof item !== "object") continue;
          const rec = item as { ts?: unknown; text?: unknown };
          if (typeof rec.text !== "string" || !rec.text) continue;
          incoming.push({
            ts: typeof rec.ts === "number" ? rec.ts : Math.floor(Date.now() / 1000),
            role: "bot",
            text: rec.text,
          });
        }
        if (incoming.length) setMessages((prev) => [...prev, ...incoming]);
      } catch {
        /* 轮询失败忽略，下轮再取 */
      }
    }, DRAIN_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [kiraRunning]);

  // 新消息自动滚到底
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages, sending]);

  // 迷你输入浮窗：不做探测/历史，直接给输入框（Kira 未启动时发送会报错提示）
  if (isMiniInput) {
    return <KiraMiniInput />;
  }

  /** 查看/收起「最近一次发给 LLM 的完整请求」（feudal_kira 插件每次对话落盘） */
  const toggleDump = useCallback(async () => {
    if (dumpOpen) {
      setDumpOpen(false);
      return;
    }
    setDumpLoading(true);
    try {
      const res = await fetch(kiraRequestDumpApi(), { cache: "no-store" });
      const data = (await res.json()) as { ok?: boolean; message?: string; text?: string; mtime?: number };
      if (!res.ok || !data.ok) {
        setDumpText("");
        setDumpNote(data.message || `HTTP ${res.status}`);
      } else {
        const when = typeof data.mtime === "number" ? new Date(data.mtime * 1000).toLocaleTimeString("zh-CN", { hour12: false }) : "";
        setDumpText(data.text ?? "");
        setDumpNote(when ? `记录时间 ${when}，展开的是上一次对话时 AI 实际收到的内容` : "");
      }
      setDumpOpen(true);
    } catch (err) {
      setDumpText("");
      setDumpNote(`读取失败：${err instanceof Error ? err.message : String(err)}`);
      setDumpOpen(true);
    } finally {
      setDumpLoading(false);
    }
  }, [dumpOpen]);

  const send = useCallback(async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setDraft("");
    setSending(true);
    setSendHint("Kira 正在思考…（人设/记忆走完整流水线，可能要等一会儿）");
    const now = Math.floor(Date.now() / 1000);
    setMessages((prev) => [...prev, { ts: now, role: "user", text, pending: true }]);
    try {
      const res = await fetch(`${kiraWebchatApi()}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) {
        const detail =
          res.status === 409
            ? "上一条消息还在处理中"
            : res.status === 503
              ? "webchat 适配器未就绪（检查 KiraAI 插件页）"
              : `HTTP ${res.status}`;
        throw new Error(detail);
      }
      const data = (await res.json()) as { reply?: unknown };
      const reply = typeof data.reply === "string" ? data.reply : "";
      setMessages((prev) => {
        // 自己那条去掉 pending；回复可能为空（超时占位文本服务端会给，理论上非空）
        const next = prev.map((m) =>
          m.pending && m.role === "user" ? { ...m, pending: false } : m,
        );
        return reply ? [...next, { ts: Math.floor(Date.now() / 1000), role: "bot", text: reply }] : next;
      });
      setSendHint("");
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      setMessages((prev) =>
        prev.map((m) => (m.pending && m.role === "user" ? { ...m, pending: false } : m)),
      );
      setSendHint(`发送失败：${reason}`);
      // 连不上时进入离线态，走自动重试
      void refreshOnline();
    } finally {
      setSending(false);
    }
  }, [draft, sending, refreshOnline]);

  if (kiraRunning === false) {
    return (
      <div style={offlinePlaceholderStyle}>
        <div style={{ fontSize: 18, fontWeight: 600, color: "#303133" }}>
          KiraAI 未启动
        </div>
        <div>启动并加载 webchat 插件后，本页面会自动进入对话（每 8 秒自动探测）。</div>
        <div style={offlineButtonRowStyle}>
          {kiraControlAvailable() ? (
            <button
              type="button"
              style={offlinePrimaryButtonStyle}
              onClick={() => void startKira()}
            >
              启动 KiraAI
            </button>
          ) : null}
          <button
            type="button"
            style={offlineButtonStyle}
            onClick={() => openUrlInDefaultBrowser(kiraWebUiBase())}
          >
            在浏览器打开
          </button>
        </div>
        {startMessage ? <div style={{ fontSize: 13 }}>{startMessage}</div> : null}
        {loadError ? <div style={{ fontSize: 12, color: "#d48806" }}>{loadError}</div> : null}
        <div style={{ fontSize: 12 }}>
          首次使用需部署 webchat 插件（仓库 webchat plugin/scripts/deploy.bat）。
        </div>
        {projectPath ? (
          <div style={{ width: "100%", maxWidth: 960, marginTop: 12, height: 240 }}>
            <KiraProcessLog projectPath={projectPath} height={240} />
          </div>
        ) : null}
      </div>
    );
  }

  if (kiraRunning === null) {
    return (
      <div style={offlinePlaceholderStyle}>
        <div>正在探测本机 KiraAI…</div>
      </div>
    );
  }

  return (
    <div className="chat-shell">
      <div className="chat-header-row">
        <p className="chat-intro">
          和 KiraAI 的同一个大脑聊天（共享人设与记忆；它回复后还会按 feudal_kira
          插件的配置自动发声/上字幕）。连发多条会收齐再显示；它主动搭话会在 10 秒内出现。
          {voiceNote ? (
            <span style={{ color: "#d48806" }}>　{voiceNote}</span>
          ) : null}
        </p>
        <button
          type="button"
          className={`chat-clear chat-voice-toggle${voiceEnabled ? " is-on" : ""}`}
          title={
            voiceEnabled === null
              ? "读不到语音开关（feudal_kira 插件未就绪）"
              : voiceEnabled
                ? "回复后自动发声中，点击关闭（feudal_kira「说话完插入语音播放」，各聊天端共用）"
                : "回复后已静音，点击开启自动发声（feudal_kira「说话完插入语音播放」，各聊天端共用）"
          }
          onClick={() => void toggleVoice()}
          disabled={voiceBusy || voiceEnabled === null}
        >
          {voiceEnabled === null ? "语音：—" : voiceEnabled ? "🔊 语音：开" : "🔇 语音：关"}
        </button>
        <button
          type="button"
          className="chat-clear"
          title="打开只带输入框的迷你浮窗（回复走语音+桌面字幕）"
          onClick={() =>
            void getElectronApi()?.openDetachedPopup?.("kiraChat", { mini: true })
          }
        >
          输入浮窗
        </button>
        <button
          type="button"
          className="chat-clear"
          onClick={() => void toggleDump()}
          disabled={dumpLoading}
        >
          {dumpLoading ? "读取中…" : dumpOpen ? "收起 AI 视角" : "查看发给 AI 的消息"}
        </button>
        <button
          type="button"
          className="chat-clear"
          onClick={() => void loadHistory()}
          disabled={sending}
        >
          刷新记录
        </button>
      </div>
      {dumpOpen ? (
        <div style={dumpPanelStyle}>
          {dumpNote ? (
            <div style={{ color: "#7a8194", marginBottom: 6 }}>{dumpNote}</div>
          ) : null}
          {dumpText || "（暂无内容）"}
        </div>
      ) : null}
      <div className="chat-thread" role="log" aria-live="polite">
        <div className="chat-thread-scroll">
          {messages.length === 0 ? (
            <p className="toolbar-muted chat-empty">暂无消息，在下方输入开始。</p>
          ) : (
            messages.map((m, i) => (
              <div
                key={`${m.ts}-${i}`}
                className={`chat-bubble chat-bubble--${m.role === "user" ? "user" : "assistant"}`}
                style={m.pending ? { opacity: 0.6 } : undefined}
              >
                <span className="chat-role">
                  {m.role === "user" ? "我" : "Kira"} · {formatTs(m.ts)}
                  {m.pending ? " · 等待回复…" : ""}
                </span>
                <div className="chat-content">{m.text}</div>
              </div>
            ))
          )}
          <div ref={bottomRef} />
        </div>
      </div>
      <div className="chat-composer">
        <div className="chat-composer-row">
          <textarea
            rows={3}
            placeholder="输入想对 Kira 说的话…（Enter 发送，Shift+Enter 换行）"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div className="chat-composer-actions">
            <button
              type="button"
              className="primary"
              onClick={() => void send()}
              disabled={sending || !draft.trim()}
            >
              {sending ? "等待回复…" : "发送"}
            </button>
          </div>
        </div>
        {sendHint ? (
          <p className="chat-sending-hint" role="status">
            {sendHint}
          </p>
        ) : null}
      </div>
    </div>
  );
}
