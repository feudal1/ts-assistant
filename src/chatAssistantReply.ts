import type {

  AgentMemoryBundle,

  AgentMemoryStoreV1,

} from "./agentMemoryGraphStore";

import {

  mergeBundles,

  parseAgentMemoryFromApiPayload,

  stripMemoryMarkersFromAssistantText,

} from "./agentMemoryGraphStore";

import type { ChatMessage } from "./aiChatShared";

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
  if (m.role === "sw") {
    body = m.content;
  } else if (m.role === "tool") {
    body = `【工具】\n${m.content}`;
  } else {
    body = m.content;
  }
  const role: "user" | "assistant" = m.role === "assistant" ? "assistant" : "user";
  return { role, content: chatMessageIdPrefix(m.id) + body };
}



export type RequestAssistantReplyOptions = {
  /**
   * 为 true 时请求 chat-proxy 走「无 tools」单次补全（每用户回合仅 1 次 DeepSeek 调用）。
   * 用于定时 SW 上下文等，避免 function calling 多轮放大计费。
   */
  plainCompletion?: boolean;
  /** 不注入 Agent 记忆 / 伴侣等人格 system，用于独立场景（如昨日复盘）自带人设的 prompt */
  noMemoryInject?: boolean;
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
};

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

    };

  }



  const historyForLlm = history.filter((m) => m.role !== "sw" && m.role !== "tool");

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

  const res = await fetch(base, {

    method: "POST",

    headers: { "Content-Type": "application/json" },

    body: JSON.stringify(payload),

  });

  const rawText = await res.text();

  if (!res.ok) {

    throw new Error(rawText || `HTTP ${res.status}`);

  }



  let apiBundle: AgentMemoryBundle | null = null;

  let memoryStoreReplace: AgentMemoryStoreV1 | null = null;

  let clearChatContext = false;

  let removeChatMessageIds: string[] = [];

  let toolTrace: LlmToolTraceItem[] = [];

  let usage: ChatUsage | null = null;

  let clientActions: AiClientAction[] = [];

  let stripSource = rawText.trim();



  try {

    const data = JSON.parse(rawText) as Record<string, unknown>;

    memoryStoreReplace = parseAgentMemoryStorePayload(data);

    apiBundle = parseAgentMemoryFromApiPayload(data);

    if (data.clearChatContext === true) {

      clearChatContext = true;

    }

    const rm = data.removeChatMessageIds;

    if (Array.isArray(rm)) {

      removeChatMessageIds = rm.filter((x): x is string => typeof x === "string" && x.length > 0);

    }

    const tt = data.toolTrace;

    if (Array.isArray(tt)) {

      toolTrace = tt

        .filter(

          (x): x is Record<string, unknown> =>

            x !== null && typeof x === "object" && typeof (x as { name?: unknown }).name === "string",

        )

        .map((x) => {

          const name = String(x.name);

          const argsSnippet =

            typeof x.argsSnippet === "string" ? x.argsSnippet : undefined;

          const thought =

            typeof x.thought === "string" ? x.thought : undefined;

          if (thought) {

            return argsSnippet !== undefined

              ? { name, argsSnippet, thought }

              : { name, thought };

          }

          return argsSnippet !== undefined ? { name, argsSnippet } : { name };

        });

    }

    usage = parseChatUsage(data.usage);

    clientActions = parseAiClientActions(data.clientActions);

    const reply = extractAssistantText(data);

    if (reply != null && reply.trim() !== "") {

      stripSource = reply.trim();

    }

  } catch {

    /* 非 JSON */

  }



  const { displayText, bundle: textBundle } = stripMemoryMarkersFromAssistantText(stripSource);

  const memoryBundle = memoryStoreReplace

    ? null

    : mergeBundles(apiBundle, textBundle);

  const trimmed = displayText.trim();

  const fallback =

    trimmed ||

    (memoryBundle || memoryStoreReplace

      ? "（已根据本轮对话更新「Agent 记忆图谱」）"

      : rawText.trim());

  return {

    displayText: fallback,

    memoryBundle,

    memoryStoreReplace,

    clearChatContext,

    removeChatMessageIds,

    toolTrace,

    usage,

    clientActions,

  };

}


