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



export function getChatApiUrl(): string {

  return import.meta.env.VITE_CHAT_API_URL?.trim() ?? "";

}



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
};

function parseToolTrace(raw: unknown): LlmToolTraceItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (x): x is Record<string, unknown> =>
        x !== null && typeof x === "object" && typeof (x as { name?: unknown }).name === "string",
    )
    .map((x) => {
      const name = String(x.name);
      const argsSnippet = typeof x.argsSnippet === "string" ? x.argsSnippet : undefined;
      const thought = typeof x.thought === "string" ? x.thought : undefined;
      const pipelineStep = x.pipelineStep === true;
      const userMessages = Array.isArray(x.userMessages)
        ? x.userMessages.map((m) => String(m ?? "").trim()).filter(Boolean)
        : undefined;
      const base = pipelineStep ? { name, pipelineStep } : { name };
      const withNotes =
        userMessages?.length ? { ...base, userMessages } : base;
      if (thought) {
        return argsSnippet !== undefined
          ? { ...withNotes, argsSnippet, thought }
          : { ...withNotes, thought };
      }
      return argsSnippet !== undefined ? { ...withNotes, argsSnippet } : withNotes;
    });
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
};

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
  };
}

async function readNdjsonChatResponse(
  res: Response,
  onPipelineStep?: (step: SheetMetalPipelineStep) => void,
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
      if (obj.event === "pipelineStep" && obj.step && typeof obj.step === "object") {
        const s = obj.step as { name?: unknown; ok?: unknown; userMessages?: unknown };
        if (typeof s.name === "string") {
          const userMessages = Array.isArray(s.userMessages)
            ? s.userMessages
                .map((m) => String(m ?? "").trim())
                .filter(Boolean)
            : undefined;
          onPipelineStep?.({
            name: s.name,
            ok: s.ok !== false,
            ...(userMessages?.length ? { userMessages } : {}),
          });
        }
      } else if (obj.event === "done") {
        donePayload = obj;
      } else if (obj.event === "error") {
        throw new Error(typeof obj.message === "string" ? obj.message : "钣金流程失败");
      }
    }
  }

  const tail = buffer.trim();
  if (tail) {
    const obj = JSON.parse(tail) as Record<string, unknown>;
    if (obj.event === "done") {
      donePayload = obj;
    } else if (obj.event === "error") {
      throw new Error(typeof obj.message === "string" ? obj.message : "钣金流程失败");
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

    };

  }



  const historyForLlm = history.filter(shouldIncludeMessageInLlmHistory);

  const payload: Record<string, unknown> = {

    messages: [

      ...historyForLlm.map((m) => toApiRoleContent(m)),

      { role: "user" as const, content: userText },

    ],

  };

  if (options?.plainCompletion) {
    payload.plainCompletion = true;
  }
  if (options?.noMemoryInject) {
    payload.noMemoryInject = true;
  }
  if (options?.onPipelineStep) {
    payload.streamPipelineProgress = true;
  }

  const res = await fetch(base, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const contentType = res.headers.get("content-type") ?? "";
  const useNdjson = contentType.includes("ndjson");

  if (!res.ok) {
    const errText = useNdjson ? "钣金流程请求失败" : await res.text();
    if (!useNdjson) {
      throw new Error(errText || `HTTP ${res.status}`);
    }
    throw new Error(errText || `HTTP ${res.status}`);
  }

  let parsed: ParsedChatProxyPayload;
  if (useNdjson) {
    const donePayload = await readNdjsonChatResponse(res, options?.onPipelineStep);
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
  };
}


