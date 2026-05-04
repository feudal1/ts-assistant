import type { AgentMemoryBundle } from "./agentMemoryGraphStore";
import {
  mergeBundles,
  parseAgentMemoryFromApiPayload,
  stripMemoryMarkersFromAssistantText,
} from "./agentMemoryGraphStore";
import type { ChatMessage } from "./aiChatShared";

export function getChatApiUrl(): string {
  return import.meta.env.VITE_CHAT_API_URL?.trim() ?? "";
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

function toApiRoleContent(m: ChatMessage): { role: "user" | "assistant"; content: string } {
  if (m.role === "sw") {
    return { role: "user", content: m.content };
  }
  return { role: m.role, content: m.content };
}

export async function requestAssistantReply(
  history: ChatMessage[],
  userText: string,
): Promise<{ displayText: string; memoryBundle: AgentMemoryBundle | null }> {
  const base = getChatApiUrl();
  if (!base) {
    return { displayText: "（未配置 VITE_CHAT_API_URL）", memoryBundle: null };
  }
  const payload = {
    messages: [
      ...history.map((m) => toApiRoleContent(m)),
      { role: "user" as const, content: userText },
    ],
  };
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
  let stripSource = rawText.trim();

  try {
    const data = JSON.parse(rawText) as Record<string, unknown>;
    apiBundle = parseAgentMemoryFromApiPayload(data);
    const reply = extractAssistantText(data);
    if (reply != null && reply.trim() !== "") {
      stripSource = reply.trim();
    }
  } catch {
    /* 非 JSON */
  }

  const { displayText, bundle: textBundle } = stripMemoryMarkersFromAssistantText(stripSource);
  const memoryBundle = mergeBundles(apiBundle, textBundle);
  const trimmed = displayText.trim();
  const fallback =
    trimmed ||
    (memoryBundle ? "（已根据本轮对话更新「Agent 记忆图谱」）" : rawText.trim());
  return { displayText: fallback, memoryBundle };
}
