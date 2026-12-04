import { useCallback, useEffect, useRef, useState } from "react";
import { getChatArtifactDownloadUrl, getChatLiteApiUrl, getChatLiteCaptureApiUrl } from "./chatProxyUrl";
import { appendChatLiteHistory, clearChatLiteHistory, fetchChatLiteHistory, mergeChatLiteHistory } from "./chatLiteHistory";
import { readScopedLocal, writeScopedLocal } from "./instanceScope";
import MarkdownContent from "./MarkdownContent";

type LiteRole = "user" | "assistant";

type LiteMessage = {
  id: string;
  role: LiteRole;
  text: string;
  /** 发送时的主屏幕截图（dataUrl 仅当前会话内存；刷新后用 shotPath 经接口回显） */
  shotDataUrl?: string;
  /** 截图在服务器磁盘上的存档路径 */
  shotPath?: string;
  backend?: string;
  durationMs?: number;
  failed?: boolean;
  createdAt: number;
};

type LiteBackend = "glm" | "cursor" | "buddy";

const BACKEND_LABELS: Record<LiteBackend, string> = {
  glm: "GLM（ZCode 无头）",
  cursor: "Cursor Agent",
  buddy: "陪玩 AI",
};

const HISTORY_STORAGE_KEY = "chat-lite-messages-v1";
const BACKEND_STORAGE_KEY = "chat-lite-backend";
const AUTOSHOT_STORAGE_KEY = "chat-lite-autoshot";
/** 无头 CLI 可能要跑几分钟 */
const REQUEST_TIMEOUT_MS = 290_000;
/** 服务端截屏一般 1–3 秒 */
const CAPTURE_TIMEOUT_MS = 20_000;

function loadStoredBackend(): LiteBackend {
  try {
    const saved = readScopedLocal(BACKEND_STORAGE_KEY);
    return saved === "cursor" || saved === "glm" ? saved : "buddy";
  } catch {
    return "buddy";
  }
}

function loadStoredMessages(): LiteMessage[] {
  try {
    const raw = readScopedLocal(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (m): m is LiteMessage =>
        m && typeof m === "object" &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.text === "string" &&
        typeof m.createdAt === "number",
    );
  } catch {
    return [];
  }
}

/** dataUrl 太大不入 localStorage；刷新后用 shotPath 经 /api/chat-artifact 回显缩略图 */
function persistMessages(messages: LiteMessage[]): void {
  try {
    writeScopedLocal(
      HISTORY_STORAGE_KEY,
      JSON.stringify(
        messages.slice(-200).map(({ shotDataUrl: _shot, ...rest }) => rest),
      ),
    );
  } catch {
    /* 写失败（如隐私模式）时忽略 */
  }
}

function shotImageSrc(m: LiteMessage): string {
  if (m.shotDataUrl) return m.shotDataUrl;
  return m.shotPath ? getChatArtifactDownloadUrl(m.shotPath) : "";
}

function formatDuration(ms?: number): string {
  if (!ms || ms < 0) return "";
  if (ms < 60_000) return `${Math.round(ms / 1000)} 秒`;
  return `${Math.floor(ms / 60_000)} 分 ${Math.round((ms % 60_000) / 1000)} 秒`;
}

export default function AiChatLitePage() {
  const [messages, setMessages] = useState<LiteMessage[]>(() => loadStoredMessages());
  const [draft, setDraft] = useState("");
  const [backend, setBackend] = useState<LiteBackend>(() => loadStoredBackend());
  const [autoShot, setAutoShot] = useState(() => {
    try {
      return readScopedLocal(AUTOSHOT_STORAGE_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const [sending, setSending] = useState(false);
  const [sendingHint, setSendingHint] = useState("");
  const [notice, setNotice] = useState("");
  const [zoomShot, setZoomShot] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const sendingRef = useRef(false);
  const clearingHistory = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const pull = async () => {
      if (clearingHistory.current) return;
      try {
        const remote = await fetchChatLiteHistory();
        if (cancelled || clearingHistory.current) return;
        setMessages((prev) => mergeChatLiteHistory(prev, remote));
      } catch {
        /* chat-proxy 没开时仍用本页已有记录 */
      }
    };
    void pull();
    const timer = window.setInterval(() => void pull(), 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    persistMessages(messages);
  }, [messages]);

  useEffect(() => {
    try {
      writeScopedLocal(BACKEND_STORAGE_KEY, backend);
    } catch {
      /* ignore */
    }
  }, [backend]);

  useEffect(() => {
    try {
      writeScopedLocal(AUTOSHOT_STORAGE_KEY, autoShot ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [autoShot]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  const focusTextarea = useCallback(() => {
    textareaRef.current?.focus();
  }, []);

  const send = useCallback(async () => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setNotice("");

    const text = draft.trim();
    const tsBase = Date.now();
    const historyBefore = messages;

    // 先截屏（约 2 秒）：截图要立即显示在对话流里，回复阶段复用这张图
    let shotPath = "";
    let shotDataUrl = "";
    if (autoShot) {
      setSendingHint("正在截取主屏幕…");
      try {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), CAPTURE_TIMEOUT_MS);
        const res = await fetch(getChatLiteCaptureApiUrl(), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
          signal: controller.signal,
        });
        window.clearTimeout(timer);
        const data = (await res.json()) as {
          ok?: boolean;
          screenshotPath?: string;
          screenshotDataUrl?: string;
          error?: string;
        };
        if (data.ok && data.screenshotPath) {
          shotPath = data.screenshotPath;
          shotDataUrl = data.screenshotDataUrl || "";
        } else {
          setNotice(`截屏失败：${data.error || `HTTP ${res.status}`}`);
        }
      } catch (e) {
        setNotice(
          `截屏失败：${e instanceof DOMException && e.name === "AbortError"
            ? "超时"
            : e instanceof Error
              ? e.message
              : String(e)}`,
        );
      }
    }

    setSendingHint("");
    if (!text && !shotPath) {
      setNotice((prev) => prev || "没有输入文字，且这次截屏没成功——至少要有一项。");
      sendingRef.current = false;
      setSending(false);
      requestAnimationFrame(() => focusTextarea());
      return;
    }

    setDraft("");
    const userMsgId = `${tsBase}-u`;
    setMessages((prev) => [
      ...prev,
      {
        id: userMsgId,
        role: "user",
        text,
        ...(shotDataUrl ? { shotDataUrl } : {}),
        ...(shotPath ? { shotPath } : {}),
        createdAt: tsBase,
      },
    ]);

    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      const res = await fetch(getChatLiteApiUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          backend,
          screenshotPath: shotPath,
          userMessageId: userMsgId,
          assistantMessageId: `${tsBase}-a`,
          createdAt: tsBase,
          recent: historyBefore.slice(-8).map((m) => ({ role: m.role, text: m.text })),
        }),
        signal: controller.signal,
      });
      window.clearTimeout(timer);
      const data = (await res.json()) as {
        ok?: boolean;
        reply?: string;
        error?: string;
        backend?: string;
        durationMs?: number;
      };
      if (!res.ok && !data.error) {
        throw new Error(`HTTP ${res.status}`);
      }
      const assistantMsg: LiteMessage = {
        id: `${tsBase}-a`,
        role: "assistant",
        text: (data.reply || "").trim() || data.error || "（空回复）",
        backend: data.backend,
        durationMs: data.durationMs,
        failed: !data.ok,
        createdAt: tsBase + 1,
      };
      setMessages((prev) => [...prev, assistantMsg]);
      void appendChatLiteHistory([
        { id: userMsgId, role: "user", text, ...(shotPath ? { shotPath } : {}), createdAt: tsBase },
        assistantMsg,
      ]);
    } catch (e) {
      const detail =
        e instanceof DOMException && e.name === "AbortError"
          ? `请求超时（>${Math.round(REQUEST_TIMEOUT_MS / 1000)} 秒）`
          : e instanceof Error
            ? e.message
            : String(e);
      const assistantMsg: LiteMessage = {
        id: `${tsBase}-a`,
        role: "assistant",
        text: `请求失败：${detail}`,
        failed: true,
        createdAt: tsBase + 1,
      };
      setMessages((prev) => [...prev, assistantMsg]);
      void appendChatLiteHistory([
        { id: userMsgId, role: "user", text, ...(shotPath ? { shotPath } : {}), createdAt: tsBase },
        assistantMsg,
      ]);
    } finally {
      sendingRef.current = false;
      setSending(false);
      requestAnimationFrame(() => focusTextarea());
    }
  }, [autoShot, backend, draft, focusTextarea, messages]);

  const clearChat = useCallback(() => {
    if (!messages.length) return;
    if (!window.confirm("清空聊天记录？（不影响已保存在服务器上的截图）")) {
      requestAnimationFrame(() => focusTextarea());
      return;
    }
    clearingHistory.current = true;
    setMessages([]);
    void clearChatLiteHistory()
      .catch(() => undefined)
      .finally(() => {
        clearingHistory.current = false;
      });
    requestAnimationFrame(() => focusTextarea());
  }, [messages.length, focusTextarea]);

  return (
    <div className="chat-shell">
      <div className="chat-header-row">
        <p className="chat-intro">
          聊天版 AI 对话：发送时自动附上本机主屏幕的截图（由 chat-proxy 在服务端抓取，无需授权弹窗），
          截图会立即显示在对话里，AI 结合截图回答；GLM/Cursor 是无头 CLI，只分析不执行操作。
          可以只发截图不打字，也可以关掉「自动截图」发纯文字。
          后端可选陪玩 AI（game-buddy 人设/记忆，回复同步出字幕语音）、GLM（ZCode --prompt --attach）或 Cursor Agent（--print）。
        </p>
      </div>

      <div className="chat-thread" role="log" aria-live="polite">
        <div className="chat-thread-scroll">
          {messages.length === 0 ? (
            <p className="toolbar-muted chat-empty">暂无消息；输入文字（可留空）后发送开始。</p>
          ) : (
            messages.map((m) => {
              const shotSrc = shotImageSrc(m);
              return (
                <div key={m.id} className={`chat-bubble chat-bubble--${m.role}`}>
                  <span className="chat-role">
                    {m.role === "user" ? "我" : BACKEND_LABELS[(m.backend as LiteBackend) ?? backend] ?? m.backend}
                  </span>
                  {m.role === "assistant" ? (
                    <MarkdownContent markdown={m.text} className="chat-content" />
                  ) : (
                    <div className="chat-content">{m.text || "（只发截图）"}</div>
                  )}
                  {m.role === "user" && shotSrc ? (
                    <img
                      className="chat-lite-shot-thumb"
                      src={shotSrc}
                      alt="发送时的主屏幕截图"
                      title={m.shotPath}
                      onClick={() => setZoomShot(shotSrc)}
                    />
                  ) : null}
                  {m.role === "assistant" && m.durationMs ? (
                    <p className="chat-lite-meta">耗时 {formatDuration(m.durationMs)}</p>
                  ) : null}
                </div>
              );
            })
          )}
          {messages.length > 0 && messages[messages.length - 1]?.role === "user" ? (
            <p className="chat-sending-hint">正在回复…</p>
          ) : null}
          <div ref={bottomRef} />
        </div>
      </div>

      {notice ? (
        <p className="chat-drop-hint" role="status">
          {notice}
        </p>
      ) : null}

      <div className="chat-composer">
        <div className="chat-composer-row">
          <textarea
            ref={textareaRef}
            rows={3}
            placeholder="输入消息（可留空，仅发截图）… Enter 发送"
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
            <label className="chat-lite-option" title="发送时由 chat-proxy 抓取主屏幕截图随消息发给 AI">
              <input
                type="checkbox"
                checked={autoShot}
                onChange={(e) => setAutoShot(e.target.checked)}
              />
              自动截图
            </label>
            <select
              className="chat-lite-backend"
              value={backend}
              onChange={(e) => {
                const value = e.target.value;
                setBackend(value === "cursor" || value === "buddy" ? value : "glm");
              }}
              title="选择接收消息的后端"
            >
              <option value="buddy">{BACKEND_LABELS.buddy}</option>
              <option value="glm">{BACKEND_LABELS.glm}</option>
              <option value="cursor">{BACKEND_LABELS.cursor}</option>
            </select>
            <button type="button" className="chat-clear" onClick={clearChat} disabled={!messages.length}>
              清空
            </button>
            <button type="button" className="primary" onClick={() => void send()} disabled={sending}>
              {sending ? "请求中…" : "发送"}
            </button>
          </div>
        </div>
        {sendingHint ? (
          <p className="chat-sending-hint" role="status">
            {sendingHint}
          </p>
        ) : null}
        {sending && !sendingHint ? (
          <p className="chat-sending-hint" role="status">
            {backend === "buddy" ? "陪玩 AI" : backend === "glm" ? "GLM/ZCode" : "Cursor Agent"} 处理中，可能需要几十秒到几分钟…
          </p>
        ) : null}
      </div>

      {zoomShot ? (
        <div
          className="chat-lite-shot-modal"
          onClick={() => setZoomShot(null)}
          role="dialog"
          aria-label="查看截图"
        >
          <img src={zoomShot} alt="主屏幕截图放大" />
        </div>
      ) : null}
    </div>
  );
}
