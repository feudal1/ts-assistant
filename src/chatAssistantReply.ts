import type {

  AgentMemoryBundle,

  AgentMemoryStoreV1,

} from "./agentMemoryGraphStore";

import {

  mergeBundles,

  parseAgentMemoryFromApiPayload,

  stripMemoryMarkersFromAssistantText,

} from "./agentMemoryGraphStore";

import type { ChatMessage, ChatArtifact, SheetMetalPipelineStep } from "./aiChatShared";
import { artifactBubbleHeadline } from "./aiChatShared";

import type { AiClientAction } from "./aiClientActions";

import { parseAiClientActions } from "./aiClientActions";
import { getChatApiUrl } from "./chatProxyUrl";

export { getChatApiUrl } from "./chatProxyUrl";



function parseAgentMemoryStorePayload(

  data: Record<string, unknown>,

): AgentMemoryStoreV1 | null {

  const s = data.agentMemoryStore;

  if (!s || typeof s !== "object") {

    return null;

  }

  const o = s as Record<string, unknown>;

  if (o.version !== 1 || !Array.isArray(o.nodes)) {

    return null;

  }

  return {

    version: 1,

    nodes: o.nodes as AgentMemoryStoreV1["nodes"],

    edges: Array.isArray(o.edges) ? (o.edges as AgentMemoryStoreV1["edges"]) : [],

  };

}



function extractAssistantText(data: Record<string, unknown>): string | null {

  if (typeof data.reply === "string" && data.reply.trim()) return data.reply.trim();

  if (typeof data.content === "string" && data.content.trim()) return data.content.trim();

  if (typeof data.message === "string" && data.message.trim()) return data.message.trim();

  const nested = data.message;

  if (

    nested &&

    typeof nested === "object" &&

    typeof (nested as { content?: unknown }).content === "string"

  ) {

    const c = (nested as { content: string }).content.trim();

    if (c) return c;

  }

  return null;

}



/** 与 chat-proxy 约定：模型可通过此前缀识别每条界面消息的 id，便于 chat_history_delete_messages */
function chatMessageIdPrefix(id: string): string {
  return `[chat_message_id:${id}]\n`;
}

function toApiRoleContent(m: ChatMessage): { role: "user" | "assistant"; content: string } {
  let body: string;
  if (m.role === "artifact") {
    const a = m.artifacts?.[0];
    const path = a?.path?.trim() ?? "";
    const headline = a ? artifactBubbleHeadline(a) : m.content.trim();
    body = path
      ? `${headline}\n路径：${path}`
      : headline || m.content;
  } else if (m.role === "sw") {
    body = m.content;
  } else if (m.role === "tool") {
    body = `【工具】\n${m.content}`;
    if (m.llmContext?.trim()) {
      body += `\n\n${m.llmContext.trim()}`;
    }
  } else if (m.role === "user" && m.filePaths?.length) {
    body = m.content.includes("【附件路径】")
      ? m.content
      : `${m.content}\n\n【附件路径】\n${m.filePaths.map((p) => `- ${p}`).join("\n")}`;
  } else {
    body = m.content;
  }
  if (m.llmContext?.trim() && m.role !== "tool") {
    body = `${body}\n\n${m.llmContext.trim()}`;
  }
  const role: "user" | "assistant" = m.role === "assistant" ? "assistant" : "user";
  return { role, content: chatMessageIdPrefix(m.id) + body };
}

function shouldIncludeMessageInLlmHistory(m: ChatMessage): boolean {
  if (m.role === "sw") return false;
  if (m.role === "tool") return Boolean(m.llmContext?.trim());
  return true;
}



export type RequestAssistantReplyOptions = {
  /**
   * 为 true 时请求 chat-proxy 走「无 tools」单次补全（每用户回合仅 1 次 DeepSeek 调用）。
   * 用于定时 SW 上下文等，避免 function calling 多轮放大计费。
   */
  plainCompletion?: boolean;
  /** 不注入 Agent 记忆 / 伴侣等人格 system，用于独立场景（如昨日复盘）自带人设的 prompt */
  noMemoryInject?: boolean;
  /** 钣金流程每步完成时回调（启用 streamPipelineProgress） */
  onPipelineStep?: (step: SheetMetalPipelineStep) => void;
  /** ReAct 每执行一个工具时回调 */
  onToolTrace?: (item: LlmToolTraceItem) => void;
  /** 流程产物（合并 DWG 等）就绪时回调 */
  onChatArtifact?: (artifact: ChatArtifact) => void;
  /** 助手 Final Answer 增量文本 */
  onAssistantDelta?: (delta: string) => void;
  /** 请求 chat-proxy NDJSON 流式进度（默认：提供了任一 on* 回调时自动开启） */
  streamProgress?: boolean;
  /** 同一次对话共用的散件批次目录键（chat-proxy 侧映射） */
  chatSessionKey?: string;
  /** 用户已在对话窗口确认执行钣金一键流程 */
  sheetMetalPipelineConfirmed?: boolean;
};

/** chat-proxy 返回：AI 尝试调用钣金流程但尚未获得用户确认 */
export type SheetMetalConfirmRequired = {
  toolName: string;
  argsRaw: string;
};

/** chat-proxy 透传上游 usage（多轮工具调用时为各轮之和） */
export type ChatUsage = {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
};

function parseChatUsage(raw: unknown): ChatUsage | null {
  if (!raw || typeof raw !== "object") return null;
  const u = raw as Record<string, unknown>;
  const p = Number(u.prompt_tokens);
  const c = Number(u.completion_tokens);
  const t = Number(u.total_tokens);
  if (![p, c, t].some((n) => Number.isFinite(n))) return null;
  return {
    prompt_tokens: Number.isFinite(p) ? p : 0,
    completion_tokens: Number.isFinite(c) ? c : 0,
    total_tokens: Number.isFinite(t) ? t : 0,
  };
}

/** chat-proxy 返回，用于在对话里展示模型发起的 function calling */
export type LlmToolTraceItem = {
  name: string;
  argsSnippet?: string;
  /** ReAct Thought 节选 */
  thought?: string;
  /** 钣金流程单步（newdrw / exportdwg 等） */
  pipelineStep?: boolean;
  userMessages?: string[];
  partBase?: string;
};

function parseLlmToolTraceItem(x: Record<string, unknown>): LlmToolTraceItem | null {
  if (typeof x.name !== "string") return null;
  const name = String(x.name);
  const argsSnippet = typeof x.argsSnippet === "string" ? x.argsSnippet : undefined;
  const thought = typeof x.thought === "string" ? x.thought : undefined;
  const pipelineStep = x.pipelineStep === true;
  const userMessages = Array.isArray(x.userMessages)
    ? x.userMessages.map((m) => String(m ?? "").trim()).filter(Boolean)
    : undefined;
  const partBase = typeof x.partBase === "string" ? x.partBase.trim() : undefined;
  const base = pipelineStep ? { name, pipelineStep } : { name };
  const withPart = partBase ? { ...base, partBase } : base;
  const withNotes = userMessages?.length ? { ...withPart, userMessages } : withPart;
  if (thought) {
    return argsSnippet !== undefined
      ? { ...withNotes, argsSnippet, thought }
      : { ...withNotes, thought };
  }
  return argsSnippet !== undefined ? { ...withNotes, argsSnippet } : withNotes;
}

function parseToolTrace(raw: unknown): LlmToolTraceItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x) =>
      x !== null && typeof x === "object"
        ? parseLlmToolTraceItem(x as Record<string, unknown>)
        : null,
    )
    .filter((x): x is LlmToolTraceItem => x !== null);
}

type ParsedChatProxyPayload = {
  stripSource: string;
  memoryStoreReplace: AgentMemoryStoreV1 | null;
  apiBundle: AgentMemoryBundle | null;
  clearChatContext: boolean;
  removeChatMessageIds: string[];
  toolTrace: LlmToolTraceItem[];
  usage: ChatUsage | null;
  clientActions: AiClientAction[];
  chatArtifacts: ChatArtifact[];
  sheetMetalConfirmRequired: SheetMetalConfirmRequired | null;
};

function parseSheetMetalConfirmRequired(raw: unknown): SheetMetalConfirmRequired | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as { toolName?: unknown; argsRaw?: unknown };
  const toolName = typeof o.toolName === "string" ? o.toolName.trim() : "";
  if (!toolName) return null;
  return {
    toolName,
    argsRaw: typeof o.argsRaw === "string" ? o.argsRaw : "",
  };
}

function parseChatProxyPayload(data: Record<string, unknown>, fallbackText = ""): ParsedChatProxyPayload {
  const memoryStoreReplace = parseAgentMemoryStorePayload(data);
  const apiBundle = parseAgentMemoryFromApiPayload(data);
  let stripSource = fallbackText.trim();
  const reply = extractAssistantText(data);
  if (reply != null && reply.trim() !== "") {
    stripSource = reply.trim();
  }
  const rm = data.removeChatMessageIds;
  return {
    stripSource,
    memoryStoreReplace,
    apiBundle,
    clearChatContext: data.clearChatContext === true,
    removeChatMessageIds: Array.isArray(rm)
      ? rm.filter((x): x is string => typeof x === "string" && x.length > 0)
      : [],
    toolTrace: parseToolTrace(data.toolTrace),
    usage: parseChatUsage(data.usage),
    clientActions: parseAiClientActions(data.clientActions),
    chatArtifacts: parseChatArtifacts(data.chatArtifacts),
    sheetMetalConfirmRequired: parseSheetMetalConfirmRequired(data.sheetMetalConfirmRequired),
  };
}

function parsePipelineStepFromNdjson(raw: unknown): SheetMetalPipelineStep | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as { name?: unknown; ok?: unknown; partBase?: unknown; userMessages?: unknown };
  if (typeof s.name !== "string") return null;
  const userMessages = Array.isArray(s.userMessages)
    ? s.userMessages.map((m) => String(m ?? "").trim()).filter(Boolean)
    : undefined;
  const partBase = typeof s.partBase === "string" ? s.partBase.trim() : undefined;
  return {
    name: s.name,
    ok: s.ok !== false,
    ...(partBase ? { partBase } : {}),
    ...(userMessages?.length ? { userMessages } : {}),
  };
}

type ChatNdjsonHandlers = {
  onPipelineStep?: (step: SheetMetalPipelineStep) => void;
  onToolTrace?: (item: LlmToolTraceItem) => void;
  onChatArtifact?: (artifact: ChatArtifact) => void;
  onAssistantDelta?: (delta: string) => void;
};

function handleChatNdjsonObject(obj: Record<string, unknown>, handlers: ChatNdjsonHandlers): void {
  if (obj.event === "pipelineStep") {
    const step = parsePipelineStepFromNdjson(obj.step);
    if (step) handlers.onPipelineStep?.(step);
    return;
  }
  if (obj.event === "toolTrace" && obj.item && typeof obj.item === "object") {
    const item = parseLlmToolTraceItem(obj.item as Record<string, unknown>);
    if (item) handlers.onToolTrace?.(item);
    return;
  }
  if (obj.event === "chatArtifact" && obj.artifact && typeof obj.artifact === "object") {
    const artifacts = parseChatArtifacts([obj.artifact]);
    if (artifacts[0]) handlers.onChatArtifact?.(artifacts[0]);
    return;
  }
  if (obj.event === "assistantDelta" && typeof obj.delta === "string" && obj.delta) {
    handlers.onAssistantDelta?.(obj.delta);
  }
}

async function readNdjsonChatResponse(
  res: Response,
  handlers: ChatNdjsonHandlers = {},
): Promise<Record<string, unknown>> {
  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error("流式响应不可用");
  }
  const decoder = new TextDecoder();
  let buffer = "";
  let donePayload: Record<string, unknown> | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      if (obj.event === "done") {
        donePayload = obj;
      } else if (obj.event === "error") {
        throw new Error(typeof obj.message === "string" ? obj.message : "对话流式请求失败");
      } else {
        handleChatNdjsonObject(obj, handlers);
      }
    }
  }

  const tail = buffer.trim();
  if (tail) {
    const obj = JSON.parse(tail) as Record<string, unknown>;
    if (obj.event === "done") {
      donePayload = obj;
    } else if (obj.event === "error") {
      throw new Error(typeof obj.message === "string" ? obj.message : "对话流式请求失败");
    } else {
      handleChatNdjsonObject(obj, handlers);
    }
  }

  if (!donePayload) {
    throw new Error("流式响应未收到完成事件");
  }
  return donePayload;
}

function parseChatArtifacts(raw: unknown): ChatArtifact[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatArtifact[] = [];
  for (const x of raw) {
    if (!x || typeof x !== "object") continue;
    const o = x as { path?: unknown; label?: unknown; kind?: unknown };
    const p = typeof o.path === "string" ? o.path.trim() : "";
    if (!p) continue;
    out.push({
      path: p,
      label: typeof o.label === "string" ? o.label.trim() : undefined,
      kind: o.kind === "dwg" || o.kind === "folder" ? o.kind : undefined,
    });
  }
  return out;
}

export async function requestAssistantReply(

  history: ChatMessage[],

  userText: string,

  options?: RequestAssistantReplyOptions,

): Promise<{

  displayText: string;

  memoryBundle: AgentMemoryBundle | null;

  memoryStoreReplace: AgentMemoryStoreV1 | null;

  /** 后端（如 chat-proxy）若返回 true，前端应清空对话列表中的历史消息 */

  clearChatContext: boolean;

  /** 后端按 id 从对话历史中移除的消息（与 chat_history_delete_messages 一致） */

  removeChatMessageIds: string[];

  /** 本轮模型调用的工具列表（仅 chat-proxy 带 tools 时有） */

  toolTrace: LlmToolTraceItem[];

  /** 本轮上游累计 token（含多轮 function calling） */

  usage: ChatUsage | null;

  /** Electron 侧执行的本地动作（如打开文件夹），来自 chat-proxy clientActions */

  clientActions: AiClientAction[];

  /** 流程产物（如合并 DWG），在对话气泡内展示打开/定位 */

  chatArtifacts: ChatArtifact[];

  sheetMetalConfirmRequired: SheetMetalConfirmRequired | null;

}> {

  const base = getChatApiUrl();

  if (!base) {

    return {

      displayText: "（未配置 VITE_CHAT_API_URL）",

      memoryBundle: null,

      memoryStoreReplace: null,

      clearChatContext: false,

      removeChatMessageIds: [],

      toolTrace: [],

      usage: null,

      clientActions: [],

      chatArtifacts: [],

      sheetMetalConfirmRequired: null,

    };

  }



  const historyForLlm = history.filter(shouldIncludeMessageInLlmHistory);
  const lastInHistory = historyForLlm[historyForLlm.length - 1];
  const userTextTrimmed = userText.trim();
  const userTurnAlreadyInHistory =
    Boolean(userTextTrimmed) &&
    lastInHistory?.role === "user" &&
    (lastInHistory.content.trim() === userTextTrimmed ||
      lastInHistory.content.includes(userTextTrimmed));

  const payload: Record<string, unknown> = {
    messages: [
      ...historyForLlm.map((m) => toApiRoleContent(m)),
      ...(userTurnAlreadyInHistory
        ? []
        : [{ role: "user" as const, content: userText }]),
    ],
  };

  if (options?.plainCompletion) {
    payload.plainCompletion = true;
  }
  if (options?.noMemoryInject) {
    payload.noMemoryInject = true;
  }
  const wantsStream =
    options?.streamProgress === true ||
    Boolean(options?.onPipelineStep) ||
    Boolean(options?.onToolTrace) ||
    Boolean(options?.onChatArtifact) ||
    Boolean(options?.onAssistantDelta);
  if (wantsStream) {
    payload.streamProgress = true;
    payload.streamPipelineProgress = true;
  }
  if (options?.chatSessionKey?.trim()) {
    payload.chatSessionKey = options.chatSessionKey.trim();
  }
  if (options?.sheetMetalPipelineConfirmed) {
    payload.sheetMetalPipelineConfirmed = true;
  }

  const res = await fetch(base, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const contentType = res.headers.get("content-type") ?? "";

  if (!res.ok) {
    const errText = await res.text();
    let message = errText || `HTTP ${res.status}`;
    try {
      const errJson = JSON.parse(errText) as { error?: unknown; message?: unknown };
      if (typeof errJson.error === "string" && errJson.error.trim()) {
        message = errJson.error.trim();
      } else if (typeof errJson.message === "string" && errJson.message.trim()) {
        message = errJson.message.trim();
      }
    } catch {
      /* 非 JSON 错误体，沿用原文 */
    }
    throw new Error(message);
  }

  const useNdjson = contentType.includes("ndjson") || wantsStream;

  let parsed: ParsedChatProxyPayload;
  if (useNdjson) {
    const donePayload = await readNdjsonChatResponse(res, {
      onPipelineStep: options?.onPipelineStep,
      onToolTrace: options?.onToolTrace,
      onChatArtifact: options?.onChatArtifact,
      onAssistantDelta: options?.onAssistantDelta,
    });
    parsed = parseChatProxyPayload(donePayload);
  } else {
    const rawText = await res.text();
    try {
      parsed = parseChatProxyPayload(JSON.parse(rawText) as Record<string, unknown>, rawText);
    } catch {
      parsed = {
        stripSource: rawText.trim(),
        memoryStoreReplace: null,
        apiBundle: null,
        clearChatContext: false,
        removeChatMessageIds: [],
        toolTrace: [],
        usage: null,
        clientActions: [],
        chatArtifacts: [],
        sheetMetalConfirmRequired: null,
      };
    }
  }

  const {
    stripSource,
    memoryStoreReplace,
    apiBundle,
    clearChatContext,
    removeChatMessageIds,
    toolTrace,
    usage,
    clientActions,
    chatArtifacts,
    sheetMetalConfirmRequired,
  } = parsed;

  const { displayText, bundle: textBundle } = stripMemoryMarkersFromAssistantText(stripSource);
  const memoryBundle = memoryStoreReplace ? null : mergeBundles(apiBundle, textBundle);
  const trimmed = displayText.trim();
  const fallback =
    trimmed ||
    (memoryBundle || memoryStoreReplace
      ? "（已根据本轮对话更新「Agent 记忆图谱」）"
      : stripSource);

  return {
    displayText: fallback,
    memoryBundle,
    memoryStoreReplace,
    clearChatContext,
    removeChatMessageIds,
    toolTrace,
    usage,
    clientActions,
    chatArtifacts,
    sheetMetalConfirmRequired,
  };
}


