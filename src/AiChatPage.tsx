import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import {
  AI_CHAT_STORAGE_KEY,
  type ChatMessage,
  type ChatArtifact,
  type SheetMetalPipelineStep,
  formatSheetMetalPipelineStepBubble,
  buildSheetMetalStepLlmContext,
  artifactBubbleHeadline,
  copyTextToClipboard,
  userMessageWantsPartSheetMetalPipeline,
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
import { getElectronApi, getFilePathFromDrag, isElectron } from "./electronApi";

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
      (m.role === "sw" || m.role === "tool" || m.role === "artifact") && !remoteIds.has(m.id),
  );
  return [...remote, ...extraSw].sort((a, b) => a.createdAt - b.createdAt);
}

function placeholderReply(): string {
  return CHAT_API_URL
    ? "请求后端失败或未返回可读文本，请检查 VITE_CHAT_API_URL 对应服务与响应格式。"
    : "（未配置 VITE_CHAT_API_URL：当前为本地占位。请在 .env.local 填写你自己的对话后端地址；模型密钥放在服务端，不要写进前端。）";
}

/** 拖入对话的文件扩展名（SolidWorks / CAD / 常见工程格式） */
const CHAT_DROP_EXTENSIONS = new Set([
  ".sldprt",
  ".sldasm",
  ".slddrw",
  ".dwg",
  ".dxf",
  ".step",
  ".stp",
  ".xlsx",
  ".pdf",
]);

function formatUserMessageForApi(text: string, filePaths: string[]): string {
  const body = text.trim();
  if (!filePaths.length) {
    return body;
  }
  const lines = filePaths.map((p) => `- ${p}`).join("\n");
  const block = `【附件路径】\n${lines}`;
  return body ? `${body}\n\n${block}` : block;
}

function extractPathsFromFileList(files: FileList | File[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < files.length; i += 1) {
    const f = files[i];
    const electronPath = getFilePathFromDrag(f);
    if (!electronPath) continue;
    const ext = electronPath.includes(".")
      ? electronPath.slice(electronPath.lastIndexOf(".")).toLowerCase()
      : "";
    if (ext && !CHAT_DROP_EXTENSIONS.has(ext)) continue;
    const key = electronPath.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(electronPath);
  }
  return out;
}

function chatRoleLabel(role: ChatMessage["role"]): string {
  if (role === "user") return "你";
  if (role === "assistant") return "助手";
  if (role === "tool") return "工具";
  if (role === "artifact") return "生成文件";
  return "SolidWorks";
}

function formatLlmToolBubble(t: LlmToolTraceItem & { thought?: string; userMessages?: string[] }): string {
  if (t.pipelineStep) {
    return formatSheetMetalPipelineStepBubble({
      name: t.name,
      ok: t.argsSnippet !== "失败",
    });
  }
  const thought = t.thought?.trim();
  const args = t.argsSnippet?.trim();
  const lines: string[] = [];
  if (thought) lines.push(`思考：${thought}`);
  lines.push(`Action：${t.name}`);
  if (args) lines.push(`Action Input：${args}`);
  return lines.join("\n");
}

function createPipelineStepMessage(step: SheetMetalPipelineStep, tsBase: number, index: number): ChatMessage {
  const llmContext = buildSheetMetalStepLlmContext(step);
  return {
    id: `${tsBase}-pipeline-${step.name}-${index}`,
    role: "tool",
    content: formatSheetMetalPipelineStepBubble(step),
    createdAt: tsBase + index,
    ...(llmContext ? { llmContext } : {}),
  };
}

function createArtifactMessage(artifact: ChatArtifact, tsBase: number, index: number): ChatMessage {
  return {
    id: `${tsBase}-artifact-${index}-${Math.random().toString(36).slice(2, 8)}`,
    role: "artifact",
    content: artifactBubbleHeadline(artifact),
    createdAt: tsBase + index,
    artifacts: [artifact],
  };
}

function ChatArtifactBubble({ message }: { message: ChatMessage }) {
  const artifact = message.artifacts?.[0];
  if (!artifact) {
    return <div className="chat-content">{message.content}</div>;
  }
  const label = artifact.label?.trim() || artifact.path.split(/[/\\]/).pop() || artifact.path;
  const [copied, setCopied] = useState(false);

  const openArtifact = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.openPath) return;
    await api.openPath(artifact.path);
  }, [artifact.path]);

  const locateArtifact = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.showItemInFolder) return;
    await api.showItemInFolder(artifact.path);
  }, [artifact.path]);

  const copyPath = useCallback(async () => {
    const ok = await copyTextToClipboard(artifact.path);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  }, [artifact.path]);

  return (
    <div className="chat-content chat-artifact-bubble">
      <p className="chat-artifact-headline">{message.content}</p>
      <code className="chat-artifact-path" title={artifact.path}>
        {label}
      </code>
      <div className="chat-artifact-actions">
        <button type="button" className="btn btn--xs" onClick={() => void copyPath()}>
          {copied ? "已复制" : "复制路径"}
        </button>
        {isElectron() ? (
          <>
            <button type="button" className="btn btn--xs" onClick={() => void openArtifact()}>
              打开
            </button>
            <button type="button" className="btn btn--xs" onClick={() => void locateArtifact()}>
              定位
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}

export default function AiChatPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [cacheHydrated, setCacheHydrated] = useState(false);
  const [draft, setDraft] = useState("");
  const [pendingPaths, setPendingPaths] = useState<string[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [dropHint, setDropHint] = useState("");
  const [sending, setSending] = useState(false);
  const [sendingHint, setSendingHint] = useState("");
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
              (m as ChatMessage).role === "tool" ||
              (m as ChatMessage).role === "artifact") &&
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
    const filePaths = pendingPaths.slice();
    if ((!text && !filePaths.length) || sending) return;
    const apiText = formatUserMessageForApi(text, filePaths);
    const displayText =
      text ||
      (filePaths.length === 1
        ? `（附件：${filePaths[0]}）`
        : `（${filePaths.length} 个附件）`);
    const userMsg: ChatMessage = {
      id: `${Date.now()}-u`,
      role: "user",
      content: displayText,
      createdAt: Date.now(),
      ...(filePaths.length ? { filePaths } : {}),
    };
    setDraft("");
    setPendingPaths([]);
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
    const wantsSheetMetalPipeline =
      userMessageWantsPartSheetMetalPipeline(text) &&
      (filePaths.some((p) => /\.sldprt$/i.test(p)) || /\.sldprt/i.test(apiText));
    setSendingHint(
      wantsSheetMetalPipeline
        ? "正在执行钣金一键流程（出图→展开→转 DWG→CAD 合并），每步成功会显示在对话中…"
        : filePaths.some((p) => /\.sldprt$/i.test(p)) ||
            /出图|newdrw|导出展开|exportdwg|工程图/i.test(text)
          ? "正在调用 SolidWorks 插件，可能需要数分钟；完成后助手才会回复。"
          : "正在请求助手…",
    );
    const streamedPipelineSteps = new Set<string>();
    let pipelineStepIndex = 0;
    const tsBase = Date.now();
    try {
      const reply = await requestAssistantReply(historyForApi, apiText, {
        onPipelineStep: wantsSheetMetalPipeline
          ? (step) => {
              if (streamedPipelineSteps.has(step.name)) return;
              streamedPipelineSteps.add(step.name);
              const stepMsg = createPipelineStepMessage(step, tsBase, pipelineStepIndex);
              pipelineStepIndex += 1;
              setMessages((prev) => [...prev, stepMsg]);
            }
          : undefined,
      });
      const toolMsgs: ChatMessage[] = reply.toolTrace
        .filter((tr) => !tr.pipelineStep || !streamedPipelineSteps.has(tr.name))
        .map((tr, i) => {
          const stepContext =
            tr.pipelineStep && tr.userMessages?.length
              ? buildSheetMetalStepLlmContext({
                  name: tr.name,
                  ok: tr.argsSnippet !== "失败",
                  userMessages: tr.userMessages,
                })
              : undefined;
          return {
            id: `${tsBase}-tool-${i}-${Math.random().toString(36).slice(2, 9)}`,
            role: "tool" as const,
            content: formatLlmToolBubble(tr),
            createdAt: tsBase + pipelineStepIndex + i,
            ...(stepContext ? { llmContext: stepContext } : {}),
          };
        });
      const artifactMsgs: ChatMessage[] = reply.chatArtifacts.map((a, i) =>
        createArtifactMessage(a, tsBase, pipelineStepIndex + toolMsgs.length + i + 1),
      );
      const assistantMsg: ChatMessage = {
        id: `${tsBase}-a`,
        role: "assistant",
        content: reply.displayText,
        createdAt: tsBase + pipelineStepIndex + toolMsgs.length + artifactMsgs.length,
      };
      if (reply.clearChatContext) {
        setMessages([...toolMsgs, assistantMsg, ...artifactMsgs]);
        void removeAppCache(AI_CHAT_STORAGE_KEY);
      } else {
        const drop =
          reply.removeChatMessageIds.length > 0 ? new Set(reply.removeChatMessageIds) : null;
        setMessages((prev) => {
          const base = drop ? prev.filter((m) => !drop.has(m.id)) : prev;
          return [...base, ...toolMsgs, assistantMsg, ...artifactMsgs];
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
      setSendingHint("");
    }
  }, [draft, messages, pendingPaths, sending]);

  const handleDroppedFiles = useCallback((files: FileList | File[]) => {
    const paths = extractPathsFromFileList(files);
    if (paths.length) {
      setDropHint("");
      setPendingPaths((prev) => {
        const seen = new Set(prev.map((p) => p.toLowerCase()));
        const next = [...prev];
        for (const p of paths) {
          const key = p.toLowerCase();
          if (!seen.has(key)) {
            seen.add(key);
            next.push(p);
          }
        }
        return next;
      });
      return;
    }
    const count = "length" in files ? files.length : 0;
    if (count > 0) {
      setDropHint(
        "未能识别拖入的文件路径，或扩展名不在支持列表（.sldprt / .sldasm / .slddrw / .dwg / .dxf / .step / .stp / .xlsx / .pdf）",
      );
    }
  }, []);

  const addDroppedPaths = useCallback((paths: string[]) => {
    if (!paths.length) return;
    setPendingPaths((prev) => {
      const seen = new Set(prev.map((p) => p.toLowerCase()));
      const next = [...prev];
      for (const p of paths) {
        const key = p.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          next.push(p);
        }
      }
      return next;
    });
  }, []);

  const pickFiles = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.openFiles) return;
    const picked = await api.openFiles({
      title: "选择零件 / 图纸文件",
      filters: [
        {
          name: "SolidWorks / CAD",
          extensions: ["sldprt", "sldasm", "slddrw", "dwg", "dxf", "step", "stp"],
        },
        { name: "所有文件", extensions: ["*"] },
      ],
    });
    if (picked?.length) {
      addDroppedPaths(picked);
    }
  }, [addDroppedPaths]);

  useEffect(() => {
    if (!dropHint) return;
    const timer = window.setTimeout(() => setDropHint(""), 5000);
    return () => window.clearTimeout(timer);
  }, [dropHint]);

  const onChatDragOver = useCallback((e: DragEvent) => {
    if (!isElectron()) return;
    e.preventDefault();
    e.stopPropagation();
    setDragOver(true);
  }, []);

  const onChatDragLeave = useCallback((e: DragEvent) => {
    if (!isElectron()) return;
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDragOver(false);
  }, []);

  const onChatDrop = useCallback(
    (e: DragEvent) => {
      if (!isElectron()) return;
      e.preventDefault();
      e.stopPropagation();
      setDragOver(false);
      if (e.dataTransfer.files?.length) {
        handleDroppedFiles(e.dataTransfer.files);
      }
    },
    [handleDroppedFiles],
  );

  const clearChat = useCallback(() => {
    if (!messages.length) return;
    if (!window.confirm("清空当前对话记录？")) return;
    setMessages([]);
    setSessionUsageSum(0);
    setLastRoundUsage(null);
    void removeAppCache(AI_CHAT_STORAGE_KEY);
  }, [messages.length]);

  return (
    <div
      className={dragOver ? "chat-shell chat-shell--drag-over" : "chat-shell"}
      onDragOver={onChatDragOver}
      onDragLeave={onChatDragLeave}
      onDrop={onChatDrop}
    >
      <div className="chat-header-row">
        <p className="chat-intro">
          在此与 AI 对话；可拖入或添加 .sldprt / .dwg 等文件，AI 将读取绝对路径并可通过 SolidWorks / CAD 桥执行命令（如 newdrw、exportdwg、mergedwg）。
          说「钣金流程」或拖入 .sldprt 可一键：出工程图 → 导出展开 → CAD 合并工程图 DWG；生成文件会以独立气泡展示，可复制路径。
          后端使用 ReAct 多轮推理，可调用 memory_*、sw_part_sheet_metal_pipeline（钣金一键流程）、sw_newdrw_for_part、sw_export_unfold_for_part、cad_execute_command 等工具。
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
                {m.role === "artifact" ? (
                  <ChatArtifactBubble message={m} />
                ) : (
                  <div className="chat-content">
                    {m.content}
                    {m.filePaths?.length ? (
                      <ul className="chat-attachment-list">
                        {m.filePaths.map((p) => (
                          <li key={p}>
                            <code>{p}</code>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                )}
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
              Token：发送消息后显示用量（ReAct 多轮上游调用相加）
            </span>
          )}
        </div>
      ) : null}

      {dropHint ? (
        <p className="chat-drop-hint" role="status">
          {dropHint}
        </p>
      ) : null}

      <div className="chat-composer">
        {pendingPaths.length > 0 ? (
          <div className="chat-pending-attachments">
            {pendingPaths.map((p) => (
              <span key={p} className="chat-attachment-chip" title={p}>
                {p.split(/[/\\]/).pop() ?? p}
                <button
                  type="button"
                  aria-label="移除附件"
                  onClick={() =>
                    setPendingPaths((prev) => prev.filter((x) => x !== p))
                  }
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        ) : null}
        <div className="chat-composer-row">
        <textarea
          rows={3}
          placeholder={
            isElectron()
              ? "输入消息… 可拖入 .sldprt / .dwg 等文件；Enter 发送"
              : "输入消息… Enter 发送，Shift+Enter 换行（拖入文件需 Electron 客户端）"
          }
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        {isElectron() ? (
          <button type="button" className="btn" onClick={() => void pickFiles()} disabled={sending}>
            添加文件
          </button>
        ) : null}
        <button type="button" className="primary" onClick={() => void send()} disabled={sending}>
          {sending ? "请求中…" : "发送"}
        </button>
        </div>
        {sendingHint ? (
          <p className="chat-sending-hint" role="status">
            {sendingHint}
          </p>
        ) : null}
      </div>
    </div>
  );
}
