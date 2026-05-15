import { useCallback, useEffect, useRef, useState } from "react";
import {
  AI_CHAT_STORAGE_KEY,
  type ChatMessage,
  loadChatMessagesFromCache,
  saveChatMessagesToCache,
  SW_CHAT_PERSISTENCE_UPDATED,
  SW_CHAT_USAGE_UPDATED,
} from "./aiChatShared";
import { persistAssistantMemoryResult } from "./agentMemoryGraphStore";
import { persistMediumShortLabel, removeAppCache } from "./appLocalCache";
import {
  requestAssistantReply,
  getChatApiUrl,
  type LlmToolTraceItem,
  type ChatUsage,
} from "./chatAssistantReply";
import { applyAiClientActions } from "./aiClientActions";

export type { ChatMessage } from "./aiChatShared";

const CHAT_HISTORY_API_URL = import.meta.env.VITE_CHAT_HISTORY_API_URL?.trim() ?? "";
const AUTO_SYNC_DEBOUNCE_MS = 1000;

type ChatHistoryPayload = {
  version: 1;
  updatedAt: number;
  messages: ChatMessage[];
};

function getChatHistoryApiUrl(): string {
  if (CHAT_HISTORY_API_URL) {
    return CHAT_HISTORY_API_URL;
  }
  if (!CHAT_API_URL) {
    return "";
  }
  return CHAT_API_URL.replace(/\/api\/chat$/i, "/api/chat-history");
}

const CHAT_API_URL = getChatApiUrl();

/** 从服务器拉到的对话与本地合并：保留尚未同步到 chat-history 的 SolidWorks 行，避免整表替换把它们冲掉。 */
function mergeRemoteChatWithLocalSw(
  prev: ChatMessage[],
  remote: ChatMessage[],
): ChatMessage[] {
  if (remote.length === 0 && prev.length > 0) {
    return prev;
  }
  const remoteIds = new Set(remote.map((m) => m.id));
  const extraSw = prev.filter(
    (m) =>
      (m.role === "sw" || m.role === "tool") && !remoteIds.has(m.id),
  );
  return [...remote, ...extraSw].sort((a, b) => a.createdAt - b.createdAt);
}

function placeholderReply(): string {
  return CHAT_API_URL
    ? "请求后端失败或未返回可读文本，请检查 VITE_CHAT_API_URL 对应服务与响应格式。"
    : "（未配置 VITE_CHAT_API_URL：当前为本地占位。请在 .env.local 填写你自己的对话后端地址；模型密钥放在服务端，不要写进前端。）";
}

function chatRoleLabel(role: ChatMessage["role"]): string {
  if (role === "user") return "你";
  if (role === "assistant") return "助手";
  if (role === "tool") return "工具";
  return "SolidWorks";
}

function formatLlmToolBubble(t: LlmToolTraceItem): string {
  const args = t.argsSnippet?.trim();
  if (args) return `调用：${t.name}\n参数：${args}`;
  return `调用：${t.name}`;
}

export default function AiChatPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [cacheHydrated, setCacheHydrated] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [remoteStatus, setRemoteStatus] = useState(
    () => `未连接项目级同步（${persistMediumShortLabel()}）`,
  );
  /** 上一轮对话请求累计（chat-proxy 汇总上游 usage） */
  const [lastRoundUsage, setLastRoundUsage] = useState<ChatUsage | null>(null);
  /** 本会话 total_tokens 之和（清空对话时归零） */
  const [sessionUsageSum, setSessionUsageSum] = useState(0);
  const bottomRef = useRef<HTMLDivElement>(null);
  const chatHistoryApiUrl = getChatHistoryApiUrl();

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const local = await loadChatMessagesFromCache();
      if (cancelled) return;
      setMessages(local);
      setCacheHydrated(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!cacheHydrated) return;
    void saveChatMessagesToCache(messages);
  }, [messages, cacheHydrated]);

  useEffect(() => {
    if (!cacheHydrated) return;
    const reload = () => {
      void (async () => {
        const next = await loadChatMessagesFromCache();
        setMessages(next);
      })();
    };
    window.addEventListener(SW_CHAT_PERSISTENCE_UPDATED, reload);
    return () => {
      window.removeEventListener(SW_CHAT_PERSISTENCE_UPDATED, reload);
    };
  }, [cacheHydrated]);

  useEffect(() => {
    const onUsage = (ev: Event) => {
      const ce = ev as CustomEvent<ChatUsage>;
      const usageRound = ce.detail;
      if (!usageRound) return;
      setLastRoundUsage(usageRound);
      setSessionUsageSum((s) => s + usageRound.total_tokens);
    };
    window.addEventListener(SW_CHAT_USAGE_UPDATED, onUsage);
    return () => window.removeEventListener(SW_CHAT_USAGE_UPDATED, onUsage);
  }, []);

  useEffect(() => {
    if (!cacheHydrated) return;
    let cancelled = false;
    async function loadRemoteMessages() {
      if (!chatHistoryApiUrl) {
        setRemoteStatus(
          `未配置对话历史接口（数据写入 ${persistMediumShortLabel()}）`,
        );
        return;
      }
      try {
        const res = await fetch(chatHistoryApiUrl);
        const text = await res.text();
        if (!res.ok) {
          throw new Error(text || `HTTP ${res.status}`);
        }
        const payload = JSON.parse(text) as ChatHistoryPayload;
        if (!Array.isArray(payload.messages)) {
          throw new Error("返回数据格式无效");
        }
        const safeMessages = payload.messages.filter(
          (m): m is ChatMessage =>
            m &&
            typeof m === "object" &&
            typeof (m as ChatMessage).id === "string" &&
            ((m as ChatMessage).role === "user" ||
              (m as ChatMessage).role === "assistant" ||
              (m as ChatMessage).role === "sw" ||
              (m as ChatMessage).role === "tool") &&
            typeof (m as ChatMessage).content === "string",
        );
        if (cancelled) {
          return;
        }
        setMessages((prev) => mergeRemoteChatWithLocalSw(prev, safeMessages));
        setRemoteStatus(`已从项目文件加载（${new Date().toLocaleTimeString()}）`);
      } catch (error) {
        if (!cancelled) {
          setRemoteStatus(`对话历史加载失败：${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
    void loadRemoteMessages();
    return () => {
      cancelled = true;
    };
  }, [chatHistoryApiUrl, cacheHydrated]);

  useEffect(() => {
    if (!cacheHydrated || !chatHistoryApiUrl) {
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const payload: ChatHistoryPayload = {
          version: 1,
          updatedAt: Date.now(),
          messages,
        };
        const res = await fetch(chatHistoryApiUrl, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const text = await res.text();
        if (!res.ok) {
          throw new Error(text || `PUT ${res.status}`);
        }
        setRemoteStatus(`已同步到项目文件（${new Date().toLocaleTimeString()}）`);
      } catch (error) {
        setRemoteStatus(`对话历史同步失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }, AUTO_SYNC_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [messages, chatHistoryApiUrl, cacheHydrated]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  const send = useCallback(async () => {
    const text = draft.trim();
    if (!text || sending) return;
    const userMsg: ChatMessage = {
      id: `${Date.now()}-u`,
      role: "user",
      content: text,
      createdAt: Date.now(),
    };
    setDraft("");
    const historyForApi = [...messages, userMsg];
    setMessages((prev) => [...prev, userMsg]);

    if (!CHAT_API_URL) {
      const assistantMsg: ChatMessage = {
        id: `${Date.now()}-a`,
        role: "assistant",
        content: placeholderReply(),
        createdAt: Date.now(),
      };
      setMessages((prev) => [...prev, assistantMsg]);
      return;
    }

    setSending(true);
    try {
      const reply = await requestAssistantReply(historyForApi, text);
      const tsBase = Date.now();
      const toolMsgs: ChatMessage[] = reply.toolTrace.map((tr, i) => ({
        id: `${tsBase}-tool-${i}-${Math.random().toString(36).slice(2, 9)}`,
        role: "tool",
        content: formatLlmToolBubble(tr),
        createdAt: tsBase + i,
      }));
      const assistantMsg: ChatMessage = {
        id: `${tsBase}-a`,
        role: "assistant",
        content: reply.displayText,
        createdAt: tsBase + reply.toolTrace.length,
      };
      if (reply.clearChatContext) {
        setMessages([...toolMsgs, assistantMsg]);
        void removeAppCache(AI_CHAT_STORAGE_KEY);
      } else {
        const drop =
          reply.removeChatMessageIds.length > 0 ? new Set(reply.removeChatMessageIds) : null;
        setMessages((prev) => {
          const base = drop ? prev.filter((m) => !drop.has(m.id)) : prev;
          return [...base, ...toolMsgs, assistantMsg];
        });
      }
      setLastRoundUsage(reply.usage);
      const usageRound = reply.usage;
      if (usageRound) {
        setSessionUsageSum((s) => s + usageRound.total_tokens);
      }
      void applyAiClientActions(reply.clientActions);
      await persistAssistantMemoryResult(reply);
    } catch (e) {
      const assistantMsg: ChatMessage = {
        id: `${Date.now()}-a`,
        role: "assistant",
        content: `${placeholderReply()}\n\n详情：${e instanceof Error ? e.message : String(e)}`,
        createdAt: Date.now(),
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } finally {
      setSending(false);
    }
  }, [draft, messages, sending]);

  const clearChat = useCallback(() => {
    if (!messages.length) return;
    if (!window.confirm("清空当前对话记录？")) return;
    setMessages([]);
    setSessionUsageSum(0);
    setLastRoundUsage(null);
    void removeAppCache(AI_CHAT_STORAGE_KEY);
  }, [messages.length]);

  return (
    <div className="chat-shell">
      <div className="chat-header-row">
        <p className="chat-intro">
          在此与 AI 对话；使用仓库自带 chat-proxy 时，模型可调 memory_* 整理「Agent 记忆图谱」（服务端约定每轮至少写入一条记忆；每第 5、10… 轮还须遗忘一条）；另有 session_workflow_get / session_workflow_append 将 SolidWorks 操作顺序等写入「相关文档/设计笔记/ai-session-workflow.md」；以及 todo_tasks_get、chat_history_get / chat_history_delete_messages、clear_chat_context 等。
          SolidWorks 插件命令（工具栏或本应用桥接触发）执行成功后由插件入队并出现在下方对话中；非界面按钮触发的耗时桥接会以「工具」气泡展示请求与响应摘要。出图流程请在「流程管理」编辑。
          {CHAT_API_URL
            ? ` 已配置后端：${CHAT_API_URL}`
            : " 未配置 VITE_CHAT_API_URL 时使用占位回复；密钥请放服务端。"}
          {" "}
          {remoteStatus}
        </p>
        <button type="button" className="chat-clear" onClick={clearChat} disabled={!messages.length}>
          清空对话
        </button>
      </div>

      <div className="chat-thread" role="log" aria-live="polite">
        <div className="chat-thread-scroll">
          {messages.length === 0 ? (
            <p className="toolbar-muted chat-empty">暂无消息，在下方输入开始。</p>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`chat-bubble chat-bubble--${m.role}`}
              >
                <span className="chat-role">{chatRoleLabel(m.role)}</span>
                <div className="chat-content">{m.content}</div>
              </div>
            ))
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      {CHAT_API_URL ? (
        <div className="chat-token-meter" role="status" aria-live="polite">
          {lastRoundUsage ? (
            <>
              <span title="上一轮流式请求汇总（含 function calling 多轮上游调用）">
                上轮 Token：提示 {lastRoundUsage.prompt_tokens.toLocaleString("zh-CN")} · 生成{" "}
                {lastRoundUsage.completion_tokens.toLocaleString("zh-CN")} · 合计{" "}
                {lastRoundUsage.total_tokens.toLocaleString("zh-CN")}
              </span>
              <span className="chat-token-meter-gap" aria-hidden>
                |
              </span>
              <span title="本次打开页后，各轮「合计」之和">
                本会话累计：{sessionUsageSum.toLocaleString("zh-CN")}
              </span>
            </>
          ) : (
            <span className="toolbar-muted">
              Token：发送消息或定时 SW 上下文完成后显示用量（由 chat-proxy 汇总上游返回；仅文本对话约 1 次调用，带工具时多轮相加）
            </span>
          )}
        </div>
      ) : null}

      <div className="chat-composer">
        <textarea
          rows={3}
          placeholder="输入消息… Enter 发送，Shift+Enter 换行"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <button type="button" className="primary" onClick={() => void send()} disabled={sending}>
          {sending ? "请求中…" : "发送"}
        </button>
      </div>
    </div>
  );
}
