import { requestAssistantReply, getChatApiUrl } from "./chatAssistantReply";
import {
  loadChatMessagesFromCache,
  saveChatMessagesToCache,
  SW_CHAT_PERSISTENCE_UPDATED,
  type ChatMessage,
} from "./aiChatShared";
import {
  loadAgentMemoryStore,
  mergeBundleIntoStore,
  saveAgentMemoryStore,
  notifyAgentMemoryStoreChanged,
} from "./agentMemoryGraphStore";
import { isSwBridgeAvailable, swBridgeRequest } from "./swMcpClient";
import type { PartDrawingRow } from "./partDrawingStatusTypes";

/** 每 10 分钟用 SW 出图状态等上下文请求一次 LLM，并写入 AI 对话缓存 */
const SW_CONTEXT_LLM_INTERVAL_MS = 10 * 60 * 1000;

export const SW_PERIODIC_CONTEXT_LLM_EVENT = "sw-periodic-context-llm-tick";

export type SwPeriodicContextLlmDetail = {
  /** 距下次触发的剩余毫秒数 */
  remainingMs: number;
  /** 计划触发的绝对时间（性能时间） */
  nextFireAt: number;
  /** 是否正在执行本轮 LLM 请求 */
  working: boolean;
};

let schedulerStarted = false;
let nextFireAt = 0;
let working = false;

function emit(): void {
  const remainingMs = Math.max(0, nextFireAt - Date.now());
  const detail: SwPeriodicContextLlmDetail = {
    remainingMs,
    nextFireAt,
    working,
  };
  window.dispatchEvent(
    new CustomEvent(SW_PERIODIC_CONTEXT_LLM_EVENT, { detail }),
  );
}

function formatPrompt(assemblyPath: string, rows: PartDrawingRow[]): string {
  const take = rows.slice(0, 55);
  const lines = take.map(
    (r) =>
      `- ${r.partName} | ${r.partType} | ${r.dimension} | 出图:${r.isDrawn} | 数量:${r.quantity}`,
  );
  const extra = rows.length > take.length ? `\n… 另有 ${rows.length - take.length} 条未列出` : "";
  return `【定时任务：SolidWorks 当前上下文】你是协作助手。请用简短中文（2～5 句）根据下列 BOM 出图状态给出提醒：有无漏图、可疑项或下一步建议；一切正常也可明确说「暂无明显问题」。

装配体路径：${assemblyPath.trim() || "（未能读取）"}
零件行数：${rows.length}
明细（节选）：
${lines.length ? lines.join("\n") : "（无明细）"}${extra}`;
}

async function runSwContextRound(): Promise<void> {
  const apiUrl = getChatApiUrl();
  if (!apiUrl || !isSwBridgeAvailable()) {
    nextFireAt = Date.now() + SW_CONTEXT_LLM_INTERVAL_MS;
    working = false;
    emit();
    return;
  }

  working = true;
  emit();

  try {
    const sw = await swBridgeRequest({ action: "refresh_part_drawing_status" });
    if (!sw.success) {
      const errText = sw.message || "刷新零件出图状态失败";
      const prev = await loadChatMessagesFromCache();
      const assistantMsg: ChatMessage = {
        id: `${Date.now()}-a-swctx-err`,
        role: "assistant",
        content: `【定时·SW 上下文】${errText}`,
        createdAt: Date.now(),
      };
      await saveChatMessagesToCache([...prev, assistantMsg]);
      window.dispatchEvent(new CustomEvent(SW_CHAT_PERSISTENCE_UPDATED));
    } else {
      const path = (sw.assemblyPath ?? "").trim();
      const rows = sw.partDrawingRows ?? [];
      const userLine = formatPrompt(path, rows);
      const history = await loadChatMessagesFromCache();
      const reply = await requestAssistantReply(history, userLine);
      const assistantMsg: ChatMessage = {
        id: `${Date.now()}-a-swctx`,
        role: "assistant",
        content: `【定时·SW 上下文】\n${reply.displayText}`,
        createdAt: Date.now(),
      };
      const next = [...history, assistantMsg];
      await saveChatMessagesToCache(next);
      if (reply.memoryBundle) {
        const store = await loadAgentMemoryStore();
        const merged = mergeBundleIntoStore(store, reply.memoryBundle);
        await saveAgentMemoryStore(merged);
        notifyAgentMemoryStoreChanged();
      }
      window.dispatchEvent(new CustomEvent(SW_CHAT_PERSISTENCE_UPDATED));
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const prev = await loadChatMessagesFromCache();
    const assistantMsg: ChatMessage = {
      id: `${Date.now()}-a-swctx-err`,
      role: "assistant",
      content: `【定时·SW 上下文】请求失败：${msg}`,
      createdAt: Date.now(),
    };
    await saveChatMessagesToCache([...prev, assistantMsg]);
    window.dispatchEvent(new CustomEvent(SW_CHAT_PERSISTENCE_UPDATED));
  } finally {
    working = false;
    nextFireAt = Date.now() + SW_CONTEXT_LLM_INTERVAL_MS;
    emit();
  }
}

/**
 * 启动 10 分钟 SW 上下文 → LLM 定时器，并每秒广播倒计时（见 {@link SW_PERIODIC_CONTEXT_LLM_EVENT}）。
 * 无 VITE_CHAT_API_URL 时不会拉 LLM，但仍可订阅事件（剩余时间仍走表，触发展开时无操作）。
 */
export function ensureSwPeriodicContextLlmStarted(): void {
  if (typeof window === "undefined") return;
  if (schedulerStarted) return;
  schedulerStarted = true;

  nextFireAt = Date.now() + SW_CONTEXT_LLM_INTERVAL_MS;
  emit();

  const oneSecond = () => {
    if (working) {
      emit();
      return;
    }
    if (Date.now() >= nextFireAt) {
      void runSwContextRound();
      return;
    }
    emit();
  };

  window.setInterval(oneSecond, 1000);
}
