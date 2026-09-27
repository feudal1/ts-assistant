import { getChatLiteHistoryApiUrl } from "./chatProxyUrl";

export type ChatLiteHistoryMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  shotPath?: string;
  backend?: string;
  durationMs?: number;
  failed?: boolean;
  createdAt: number;
};

function isHistoryMessage(value: unknown): value is ChatLiteHistoryMessage {
  if (!value || typeof value !== "object") return false;
  const item = value as ChatLiteHistoryMessage;
  return (
    (item.role === "user" || item.role === "assistant") &&
    typeof item.id === "string" &&
    typeof item.text === "string" &&
    typeof item.createdAt === "number"
  );
}

export function mergeChatLiteHistory<T extends ChatLiteHistoryMessage>(current: T[], incoming: ChatLiteHistoryMessage[]): T[] {
  if (!incoming.length) return current;
  const byId = new Map<string, T>();
  for (const item of current) byId.set(item.id, item);
  let changed = false;
  for (const item of incoming) {
    const prev = byId.get(item.id);
    if (!prev) {
      changed = true;
      byId.set(item.id, item as T);
      continue;
    }
    let next = prev;
    if (item.shotPath && item.shotPath !== prev.shotPath) {
      next = { ...next, shotPath: item.shotPath };
    }
    if (item.role === "assistant" && item.text && item.text !== prev.text) {
      next = {
        ...next,
        text: item.text,
        failed: item.failed,
        backend: item.backend ?? prev.backend,
        durationMs: item.durationMs ?? prev.durationMs,
      };
    }
    if (next !== prev) {
      changed = true;
      byId.set(item.id, next);
    }
  }
  if (!changed) return current;
  return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt).slice(-200) as T[];
}

export async function fetchChatLiteHistory(): Promise<ChatLiteHistoryMessage[]> {
  const res = await fetch(getChatLiteHistoryApiUrl(), { cache: "no-store" });
  if (!res.ok) return [];
  const data = (await res.json()) as { messages?: unknown };
  if (!Array.isArray(data.messages)) return [];
  return data.messages.filter(isHistoryMessage);
}

export async function appendChatLiteHistory(messages: ChatLiteHistoryMessage[]): Promise<void> {
  const slim = messages.filter(isHistoryMessage).map((item) => ({
    id: item.id,
    role: item.role,
    text: item.text,
    createdAt: item.createdAt,
    ...(item.shotPath ? { shotPath: item.shotPath } : {}),
    ...(item.backend ? { backend: item.backend } : {}),
    ...(typeof item.durationMs === "number" ? { durationMs: item.durationMs } : {}),
    ...(item.failed ? { failed: true } : {}),
  }));
  if (!slim.length) return;
  await fetch(getChatLiteHistoryApiUrl(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: slim }),
  });
}

export async function clearChatLiteHistory(): Promise<void> {
  await fetch(getChatLiteHistoryApiUrl(), { method: "DELETE" });
}
