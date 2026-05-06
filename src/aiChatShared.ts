import { readAppCache, writeAppCache } from "./appLocalCache";

/** 与 AiChatPage 原 STORAGE_KEY 一致 */
export const AI_CHAT_STORAGE_KEY = "work_project_ai_chat_v1";

/** SolidWorks / 桥接 写入对话缓存后广播，供 AiChatPage 立即刷新 */
export const SW_CHAT_PERSISTENCE_UPDATED = "sw-chat-persistence-updated";

/** 非用户发送（如定时 SW 上下文）完成 LLM 后广播 usage，供 Token 统计与手动发送一致 */
export const SW_CHAT_USAGE_UPDATED = "sw-chat-usage-updated";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "sw" | "tool";
  content: string;
  createdAt: number;
}

export function parseChatMessagesFromCache(raw: string | null): ChatMessage[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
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
  } catch {
    return [];
  }
}

export async function loadChatMessagesFromCache(): Promise<ChatMessage[]> {
  const raw = await readAppCache(AI_CHAT_STORAGE_KEY);
  return parseChatMessagesFromCache(raw);
}

export async function saveChatMessagesToCache(messages: ChatMessage[]): Promise<void> {
  await writeAppCache(AI_CHAT_STORAGE_KEY, JSON.stringify(messages));
}

export type SwChatLinePrefix = "[SolidWorks 插件]" | "[本应用桥接]";

export async function appendSwChatLine(
  prefix: SwChatLinePrefix,
  commandDisplayName: string,
): Promise<void> {
  const name = commandDisplayName.trim();
  if (!name) return;
  const content = `${prefix} ${name}`.trim();
  const prev = await loadChatMessagesFromCache();
  const next: ChatMessage[] = [
    ...prev,
    {
      id: `${Date.now()}-sw-${Math.random().toString(36).slice(2, 10)}`,
      role: "sw",
      content,
      createdAt: Date.now(),
    },
  ];
  await saveChatMessagesToCache(next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SW_CHAT_PERSISTENCE_UPDATED));
  }
}
