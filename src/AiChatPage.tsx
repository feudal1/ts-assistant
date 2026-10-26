import { useCallback, useEffect, useRef, useState, type DragEvent, type PointerEvent } from "react";
import {
  AI_CHAT_STORAGE_KEY,
  type ChatMessage,
  type ChatArtifact,
  type SheetMetalPipelineStep,
  formatSheetMetalPipelineStepBubble,
  buildSheetMetalStepLlmContext,
  artifactBubbleHeadline,
  copyFileToClipboard,
  userMessageWantsPartSheetMetalPipeline,
  loadChatMessagesFromCache,
  saveChatMessagesToCache,
  SW_CHAT_PERSISTENCE_UPDATED,
  SW_CHAT_USAGE_UPDATED,
} from "./aiChatShared";
import { persistMediumShortLabel, removeAppCache } from "./appLocalCache";
import { onDocChanged } from "./docBus";
import { putDocCas, rememberDocRev } from "./docCasClient";
import { mergeChatMessageLists } from "./docMerge";
import {
  requestAssistantReply,
  getChatApiUrl,
  type LlmToolTraceItem,
  type ChatUsage,
} from "./chatAssistantReply";
import { getChatHistoryApiUrl, getChatArtifactDownloadUrl, uploadChatAttachmentFiles, expandChatAttachmentPaths } from "./chatProxyUrl";
import { applyAiClientActions } from "./aiClientActions";
import { executeCadBridgeCommand } from "./cadCommandRegistry";
import { getElectronApi, getFilePathFromDrag, isElectron } from "./electronApi";
import MarkdownContent from "./MarkdownContent";

export type { ChatMessage } from "./aiChatShared";

/** 去掉助手偶尔包裹的 ```markdown 围栏 */
function normalizeAssistantMarkdown(text: string): string {
  const trimmed = String(text ?? "").trim();
  const fenced = trimmed.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

const CHAT_API_URL = getChatApiUrl();
const AUTO_SYNC_DEBOUNCE_MS = 1000;

function confirmSheetMetalPipelineExecution(): boolean {
  if (typeof window === "undefined") return true;
  return window.confirm(
    [
      "即将执行钣金一键流程（出工程图 → 导出展开 → 工程图转 DWG → CAD 合并）。",
      "该过程可能耗时数分钟，并调用 SolidWorks / AutoCAD 插件。",
      "",
      "是否允许继续？",
    ].join("\n"),
  );
}

function createChatSessionKey(): string {
  return `chat-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

type ChatHistoryPayload = {
  version: 1;
  updatedAt: number;
  messages: ChatMessage[];
};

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
  ".zip",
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

function filterChatDropFiles(files: FileList | File[]): File[] {
  const out: File[] = [];
  for (let i = 0; i < files.length; i += 1) {
    const f = files[i];
    const name = f.name.trim();
    const ext = name.includes(".") ? name.slice(name.lastIndexOf(".")).toLowerCase() : "";
    if (ext && !CHAT_DROP_EXTENSIONS.has(ext)) continue;
    out.push(f);
  }
  return out;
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

function toolTraceDedupeKey(tr: LlmToolTraceItem): string {
  if (tr.pipelineStep) {
    return `pipeline:${tr.partBase ?? ""}:${tr.name}`;
  }
  return `tool:${tr.name}:${tr.argsSnippet ?? ""}:${tr.thought ?? ""}`;
}

function createToolTraceMessage(tr: LlmToolTraceItem, tsBase: number, index: number): ChatMessage {
  if (tr.pipelineStep) {
    return createPipelineStepMessage(
      {
        name: tr.name,
        ok: tr.argsSnippet !== "失败",
        ...(tr.partBase ? { partBase: tr.partBase } : {}),
        ...(tr.userMessages?.length ? { userMessages: tr.userMessages } : {}),
      },
      tsBase,
      index,
    );
  }
  return {
    id: `${tsBase}-tool-${index}-${Math.random().toString(36).slice(2, 9)}`,
    role: "tool" as const,
    content: formatLlmToolBubble(tr),
    createdAt: tsBase + index,
  };
}

function isDwgChatArtifact(artifact: ChatArtifact): boolean {
  if (artifact.kind === "dwg") return true;
  return /\.dwg$/i.test(artifact.path.trim());
}

function ChatArtifactBubble({ message }: { message: ChatMessage }) {
  const artifact = message.artifacts?.[0];
  if (!artifact) {
    return <div className="chat-content">{message.content}</div>;
  }
  const label = artifact.label?.trim() || artifact.path.split(/[/\\]/).pop() || artifact.path;
  const [copied, setCopied] = useState(false);
  const [openError, setOpenError] = useState("");

  const copyArtifactFile = useCallback(async () => {
    const ok = await copyFileToClipboard(artifact.path);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  }, [artifact.path]);

  const downloadArtifact = useCallback(() => {
    const url = getChatArtifactDownloadUrl(artifact.path);
    if (!url) return;
    const a = document.createElement("a");
    a.href = url;
    a.download = label;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, [artifact.path, label]);

  const openArtifact = useCallback(async () => {
    setOpenError("");
    if (isDwgChatArtifact(artifact)) {
      const res = await executeCadBridgeCommand("open_dwg", {
        documentPath: artifact.path,
      });
      if (!res.success) {
        setOpenError(res.message?.trim() || "CAD 打开 DWG 失败");
      }
      return;
    }
    const api = getElectronApi();
    if (!api?.openPath) return;
    await api.openPath(artifact.path);
  }, [artifact]);

  const locateArtifact = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.showItemInFolder) return;
    await api.showItemInFolder(artifact.path);
  }, [artifact.path]);

  const showOpenButton = isDwgChatArtifact(artifact) || isElectron();

  return (
    <div className="chat-content chat-artifact-bubble">
      <p className="chat-artifact-headline">{message.content}</p>
      <code className="chat-artifact-path" title={artifact.path}>
        {label}
      </code>
      <div className="chat-artifact-actions">
        <button
          type="button"
          className="btn btn--xs"
          onClick={() => void copyArtifactFile()}
        >
          {copied ? "已复制" : "复制文件"}
        </button>
        {!isElectron() ? (
          <button type="button" className="btn btn--xs" onClick={downloadArtifact}>
            下载
          </button>
        ) : null}
        {showOpenButton ? (
          <button type="button" className="btn btn--xs" onClick={() => void openArtifact()}>
            打开
          </button>
        ) : null}
        {isElectron() ? (
          <button type="button" className="btn btn--xs" onClick={() => void locateArtifact()}>
            定位
          </button>
        ) : null}
        {openError ? (
          <span className="chat-artifact-open-error" title={openError}>打开失败</span>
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
  const [uploadingAttachments, setUploadingAttachments] = useState(false);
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
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const chatSessionKeyRef = useRef(createChatSessionKey());
  const resetChatSessionKey = useCallback(() => {
    chatSessionKeyRef.current = createChatSessionKey();
  }, []);
  const sendingRef = useRef(false);
  const skipChatSave = useRef(false);
  const pendingCacheReloadRef = useRef(false);
  const chatHistoryApiUrl = getChatHistoryApiUrl();

  useEffect(() => {
    sendingRef.current = sending;
    if (sending || !pendingCacheReloadRef.current) {
      return;
    }
    pendingCacheReloadRef.current = false;
    void (async () => {
      const cached = await loadChatMessagesFromCache();
      setMessages((prev) => mergeChatMessageLists(cached, prev));
    })();
  }, [sending]);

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
      if (sendingRef.current) {
        pendingCacheReloadRef.current = true;
        return;
      }
      void (async () => {
        const cached = await loadChatMessagesFromCache();
        setMessages((prev) => mergeChatMessageLists(cached, prev));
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
        const payload = JSON.parse(text) as ChatHistoryPayload & { rev?: number };
        rememberDocRev("chat-history", payload.rev);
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
        setMessages((prev) => mergeChatMessageLists(safeMessages, prev));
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
    if (!chatHistoryApiUrl) return;
    return onDocChanged((id) => {
      if (id !== "chat-history") return;
      void (async () => {
        try {
          const res = await fetch(chatHistoryApiUrl);
          const payload = (await res.json()) as ChatHistoryPayload & { rev?: number };
          if (!Array.isArray(payload.messages)) return;
          rememberDocRev("chat-history", payload.rev);
          setMessages((prev) => {
            const next = mergeChatMessageLists(payload.messages, prev);
            if (JSON.stringify(next) === JSON.stringify(prev)) return prev;
            skipChatSave.current = true;
            return next;
          });
        } catch {
          /* 其它窗口通知时拉失败则保持当前 */
        }
      })();
    });
  }, [chatHistoryApiUrl]);

  useEffect(() => {
    if (!cacheHydrated || !chatHistoryApiUrl) {
      return;
    }
    if (skipChatSave.current) {
      skipChatSave.current = false;
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const result = await putDocCas(
          "chat-history",
          chatHistoryApiUrl,
          { version: 1, updatedAt: Date.now(), messages } as ChatHistoryPayload & Record<string, unknown>,
          (local, remote) => {
            const remoteMessages = (remote.messages as ChatMessage[] | undefined) ?? [];
            const localMessages = (local.messages as ChatMessage[] | undefined) ?? [];
            return {
              ...remote,
              ...local,
              messages: mergeChatMessageLists(remoteMessages, localMessages),
              updatedAt: Date.now(),
            };
          },
        );
        const applied = (result.applied.messages as ChatMessage[] | undefined) ?? messages;
        if (JSON.stringify(applied) !== JSON.stringify(messages)) {
          skipChatSave.current = true;
          setMessages(applied);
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

  const focusTextarea = useCallback(() => {
    textareaRef.current?.focus();
    if (document.hasFocus()) {
      void getElectronApi()?.focusRenderer?.();
    }
  }, []);

  useEffect(() => {
    const resetDragOver = () => setDragOver(false);
    window.addEventListener("dragend", resetDragOver);
    return () => window.removeEventListener("dragend", resetDragOver);
  }, []);

  const onComposerPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (target.closest("button")) return;
      focusTextarea();
    },
    [focusTextarea],
  );

  const onTextareaPointerDown = useCallback(() => {
    focusTextarea();
  }, [focusTextarea]);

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

    const wantsSheetMetalPipeline = userMessageWantsPartSheetMetalPipeline(apiText);
    if (wantsSheetMetalPipeline && !confirmSheetMetalPipelineExecution()) {
      const assistantMsg: ChatMessage = {
        id: `${Date.now()}-a`,
        role: "assistant",
        content: "已取消钣金一键流程，未调用 SolidWorks 插件。",
        createdAt: Date.now(),
      };
      setMessages((prev) => [...prev, assistantMsg]);
      requestAnimationFrame(() => focusTextarea());
      return;
    }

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
    const multiPartCount = filePaths.filter((p) => /\.sldprt$/i.test(p)).length;
    const sheetMetalPipelineConfirmed = wantsSheetMetalPipeline;
    setSendingHint(
      wantsSheetMetalPipeline
        ? multiPartCount > 1
          ? `已确认，正在由 AI 规划并执行多钣金流程（${multiPartCount} 件），可能需要数分钟…`
          : "已确认，正在执行钣金一键流程（出图→展开→转 DWG→CAD 合并），每步成功会显示在对话中…"
        : filePaths.some((p) => /\.sldprt$/i.test(p)) ||
            /出图|newdrw|导出展开|exportdwg|工程图/i.test(text)
          ? "正在调用 SolidWorks 插件，步骤与回复将逐条显示…"
          : "正在请求助手，工具步骤与回复将逐条显示…",
    );
    const tsBase = Date.now();
    const streamedPipelineSteps = new Set<string>();
    const streamedToolKeys = new Set<string>();
    const streamedArtifactPaths = new Set<string>();
    let streamBubbleIndex = 0;
    let assistantMsgId: string | null = null;
    const assistantCreatedAt = tsBase + 5000;

    const appendStreamMessage = (msg: ChatMessage) => {
      streamBubbleIndex += 1;
      setMessages((prev) => [...prev, msg]);
    };

    const appendPipelineStep = (step: SheetMetalPipelineStep) => {
      const stepKey = `${step.partBase ?? ""}:${step.name}`;
      if (streamedPipelineSteps.has(stepKey)) return;
      streamedPipelineSteps.add(stepKey);
      streamedToolKeys.add(toolTraceDedupeKey({ name: step.name, pipelineStep: true, partBase: step.partBase }));
      appendStreamMessage(createPipelineStepMessage(step, tsBase, streamBubbleIndex));
    };

    const appendToolTrace = (tr: LlmToolTraceItem) => {
      const key = toolTraceDedupeKey(tr);
      if (streamedToolKeys.has(key)) return;
      streamedToolKeys.add(key);
      if (tr.pipelineStep) {
        streamedPipelineSteps.add(`${tr.partBase ?? ""}:${tr.name}`);
      }
      appendStreamMessage(createToolTraceMessage(tr, tsBase, streamBubbleIndex));
    };

    const appendArtifact = (artifact: ChatArtifact) => {
      if (streamedArtifactPaths.has(artifact.path)) return;
      streamedArtifactPaths.add(artifact.path);
      appendStreamMessage(createArtifactMessage(artifact, tsBase, streamBubbleIndex));
    };

    try {
      const requestOpts = {
        streamProgress: true as const,
        chatSessionKey: chatSessionKeyRef.current,
        sheetMetalPipelineConfirmed,
        onPipelineStep: appendPipelineStep,
        onToolTrace: appendToolTrace,
        onChatArtifact: appendArtifact,
        onAssistantDelta: (delta: string) => {
          if (!delta) return;
          if (assistantMsgId) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId ? { ...m, content: m.content + delta } : m,
              ),
            );
            return;
          }
          assistantMsgId = `${tsBase}-a`;
          appendStreamMessage({
            id: assistantMsgId,
            role: "assistant",
            content: delta,
            createdAt: assistantCreatedAt,
          });
        },
      };

      let reply = await requestAssistantReply(historyForApi, apiText, requestOpts);

      if (reply.sheetMetalConfirmRequired && !sheetMetalPipelineConfirmed) {
        if (confirmSheetMetalPipelineExecution()) {
          reply = await requestAssistantReply(historyForApi, apiText, {
            ...requestOpts,
            sheetMetalPipelineConfirmed: true,
          });
        }
      }

      const finalAssistantText = reply.displayText.trim() || placeholderReply();
      const pendingToolMsgs: ChatMessage[] = [];
      let pendingIndex = streamBubbleIndex;
      for (const tr of reply.toolTrace) {
        if (streamedToolKeys.has(toolTraceDedupeKey(tr))) continue;
        pendingIndex += 1;
        pendingToolMsgs.push(createToolTraceMessage(tr, tsBase, pendingIndex));
      }
      const pendingArtifactMsgs: ChatMessage[] = [];
      for (const a of reply.chatArtifacts) {
        if (streamedArtifactPaths.has(a.path)) continue;
        pendingIndex += 1;
        pendingArtifactMsgs.push(createArtifactMessage(a, tsBase, pendingIndex));
      }

      const applyReplyMessages = (prev: ChatMessage[]) => {
        let base = prev;
        if (reply.removeChatMessageIds.length > 0) {
          const drop = new Set(reply.removeChatMessageIds);
          base = base.filter((m) => !drop.has(m.id));
        }
        if (assistantMsgId) {
          base = base.map((m) =>
            m.id === assistantMsgId ? { ...m, content: finalAssistantText } : m,
          );
        }
        const pendingAssistant: ChatMessage[] = assistantMsgId
          ? []
          : [
              {
                id: `${tsBase}-a`,
                role: "assistant" as const,
                content: finalAssistantText,
                createdAt: tsBase + pendingIndex + 1,
              },
            ];
        if (reply.clearChatContext) {
          return [...pendingToolMsgs, ...pendingAssistant, ...pendingArtifactMsgs];
        }
        return [...base, ...pendingToolMsgs, ...pendingAssistant, ...pendingArtifactMsgs];
      };

      if (reply.clearChatContext) {
        resetChatSessionKey();
        setMessages(applyReplyMessages([]));
        void removeAppCache(AI_CHAT_STORAGE_KEY);
      } else {
        setMessages((prev) => applyReplyMessages(prev));
      }
      setLastRoundUsage(reply.usage);
      const usageRound = reply.usage;
      if (usageRound) {
        setSessionUsageSum((s) => s + usageRound.total_tokens);
      }
      await applyAiClientActions(reply.clientActions);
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
      requestAnimationFrame(() => focusTextarea());
    }
  }, [draft, messages, pendingPaths, sending, focusTextarea, resetChatSessionKey]);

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

  const ingestAttachmentPaths = useCallback(
    async (paths: string[]) => {
      if (!paths.length) return;
      const hasZip = paths.some((p) => /\.zip$/i.test(p));
      if (!hasZip) {
        addDroppedPaths(paths);
        return;
      }
      setUploadingAttachments(true);
      setDropHint("正在解压 ZIP 并扫描零件…");
      try {
        const expanded = await expandChatAttachmentPaths(paths, chatSessionKeyRef.current);
        if (expanded.length) {
          setDropHint("");
          addDroppedPaths(expanded);
        } else {
          setDropHint("ZIP 内未找到 .sldprt / .sldasm 零件");
        }
      } catch (e) {
        setDropHint(`ZIP 处理失败：${e instanceof Error ? e.message : String(e)}`);
      } finally {
        setUploadingAttachments(false);
        requestAnimationFrame(() => focusTextarea());
      }
    },
    [addDroppedPaths, focusTextarea],
  );

  const handleDroppedFiles = useCallback(
    async (files: FileList | File[]) => {
      const filtered = filterChatDropFiles(files);
      const count = "length" in files ? files.length : 0;
      if (!filtered.length) {
        if (count > 0) {
          setDropHint(
            "扩展名不在支持列表（.sldprt / .sldasm / .slddrw / .dwg / .dxf / .step / .stp / .xlsx / .pdf / .zip）",
          );
        }
        return;
      }

      if (isElectron()) {
        const paths = extractPathsFromFileList(filtered);
        if (paths.length) {
          setDropHint("");
          await ingestAttachmentPaths(paths);
          return;
        }
        setDropHint("未能识别拖入的文件路径");
        return;
      }

      setUploadingAttachments(true);
      setDropHint("正在上传附件到本机 chat-proxy…");
      try {
        const { paths, sessionKey } = await uploadChatAttachmentFiles(
          filtered,
          chatSessionKeyRef.current,
        );
        if (sessionKey) {
          chatSessionKeyRef.current = sessionKey;
        }
        if (paths.length) {
          setDropHint("");
          addDroppedPaths(paths);
        } else {
          setDropHint("上传完成但未返回有效路径");
        }
      } catch (e) {
        setDropHint(`上传失败：${e instanceof Error ? e.message : String(e)}`);
      } finally {
        setUploadingAttachments(false);
        requestAnimationFrame(() => focusTextarea());
      }
    },
    [addDroppedPaths, ingestAttachmentPaths, focusTextarea],
  );

  const pickFiles = useCallback(async () => {
    const api = getElectronApi();
    if (isElectron() && api?.openFiles) {
      const picked = await api.openFiles({
        title: "选择零件 / 图纸文件",
        filters: [
          {
            name: "SolidWorks / CAD / ZIP",
            extensions: ["sldprt", "sldasm", "slddrw", "dwg", "dxf", "step", "stp", "zip"],
          },
          { name: "所有文件", extensions: ["*"] },
        ],
      });
      if (picked?.length) {
        await ingestAttachmentPaths(picked);
      }
      requestAnimationFrame(() => focusTextarea());
      return;
    }
    fileInputRef.current?.click();
  }, [ingestAttachmentPaths, focusTextarea]);

  const onFileInputChange = useCallback(
    (ev: React.ChangeEvent<HTMLInputElement>) => {
      const list = ev.target.files;
      ev.target.value = "";
      if (!list?.length) return;
      void handleDroppedFiles(list);
    },
    [handleDroppedFiles],
  );

  useEffect(() => {
    if (!dropHint) return;
    const timer = window.setTimeout(() => setDropHint(""), 5000);
    return () => window.clearTimeout(timer);
  }, [dropHint]);

  const onChatDragOver = useCallback((e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(true);
  }, []);

  const onChatDragLeave = useCallback((e: DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDragOver(false);
  }, []);

  const onChatDrop = useCallback(
    (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setDragOver(false);
      if (e.dataTransfer.files?.length) {
        void handleDroppedFiles(e.dataTransfer.files);
      }
    },
    [handleDroppedFiles],
  );

  const clearChat = useCallback(() => {
    if (!messages.length) return;
    if (!window.confirm("清空当前对话记录？")) {
      requestAnimationFrame(() => focusTextarea());
      return;
    }
    setMessages([]);
    setSessionUsageSum(0);
    setLastRoundUsage(null);
    resetChatSessionKey();
    void removeAppCache(AI_CHAT_STORAGE_KEY);
    requestAnimationFrame(() => focusTextarea());
  }, [messages.length, resetChatSessionKey, focusTextarea]);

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
          拖入 .sldprt（未说「出图」「导出展开」等其它操作时）可走钣金一键流程，发送前会弹出确认；也可明说「钣金流程」。可说「把链板保存到链板文件夹」归档当前零件或装配体中的链条护板。
          后端使用 ReAct，可调用 sw_save_chain_plate_to_folder、sw_part_sheet_metal_pipeline（须确认）、sw_newdrw_for_part、cad_execute_command 等工具。
          {CHAT_API_URL
            ? ` 已配置后端：${CHAT_API_URL}`
            : " 未配置 VITE_CHAT_API_URL 时使用占位回复；密钥请放服务端。"}
          {" "}
          {remoteStatus}
        </p>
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
                ) : m.role === "assistant" ? (
                  <MarkdownContent
                    markdown={normalizeAssistantMarkdown(m.content)}
                    className="chat-content"
                  />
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

      <div
        className="chat-composer"
        onPointerDown={onComposerPointerDown}
      >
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
            ref={textareaRef}
            rows={3}
            placeholder={
              isElectron()
                ? "输入消息… 可拖入 .sldprt / .zip / .dwg 等文件；消息里写 § 会把这段对话写成代码记忆；Enter 发送"
                : "输入消息… 可拖入或添加 .sldprt / .zip / .dwg 等文件（将上传到本机 chat-proxy）；消息里写 § 会把这段对话写成代码记忆；Enter 发送"
            }
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onPointerDown={onTextareaPointerDown}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
          />
          <div className="chat-composer-actions">
            <button
              type="button"
              className="chat-clear"
              onClick={clearChat}
              disabled={!messages.length}
            >
              清空对话
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => void pickFiles()}
              disabled={sending || uploadingAttachments}
            >
              添加文件
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => void send()}
              disabled={sending || uploadingAttachments}
            >
              {uploadingAttachments ? "上传中…" : sending ? "请求中…" : "发送"}
            </button>
          </div>
        </div>
        {sendingHint ? (
          <p className="chat-sending-hint" role="status">
            {sendingHint}
          </p>
        ) : null}
      </div>
      <input
        ref={fileInputRef}
        type="file"
        accept=".sldprt,.sldasm,.slddrw,.dwg,.dxf,.step,.stp,.xlsx,.pdf,.zip"
        multiple
        hidden
        onChange={onFileInputChange}
      />
    </div>
  );
}
