import { requestAssistantReply, getChatApiUrl } from "./chatAssistantReply";
import {
  loadChatMessagesFromCache,
  saveChatMessagesToCache,
  SW_CHAT_PERSISTENCE_UPDATED,
  SW_CHAT_USAGE_UPDATED,
  type ChatMessage,
} from "./aiChatShared";
import { persistAssistantMemoryResult } from "./agentMemoryGraphStore";
import { getElectronApi } from "./electronApi";
import { isSwBridgeAvailable } from "./swMcpClient";
import {
  buildPartDrawingStatusLatestJsonFullPath,
} from "./partDrawingStatusPaths";
import type {
  PartDrawingRow,
  PartDrawingStatusSnapshot,
} from "./partDrawingStatusTypes";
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

/** HMR / 重复入口：用 window 上唯一 id，避免多套 setInterval 叠加（兼容 DOM number / Node Timer） */
const WINDOW_INTERVAL_KEY = "__sqhSwPeriodicContextLlmIntervalId" as const;

function takeoverWindowInterval(handle: number): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as Record<string, number | undefined>;
  const prev = w[WINDOW_INTERVAL_KEY];
  if (prev != null) window.clearInterval(prev);
  w[WINDOW_INTERVAL_KEY] = handle;
}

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

/**
 * 读取插件写入的 BOM 快照（不触发 SolidWorks 内耗时重建）。
 * 定时 LLM 仅用此数据，避免未经用户同意的 refresh_part_drawing_status。
 */
async function loadPartDrawingSnapshotFromPluginCache(): Promise<{
  assemblyPath: string;
  rows: PartDrawingRow[];
} | null> {
  const api = getElectronApi();
  if (!api?.readTextFile || !api?.getPath) {
    return null;
  }
  try {
    const appData = await api.getPath("appData");
    const p = buildPartDrawingStatusLatestJsonFullPath(appData);
    const text = await api.readTextFile(p);
    const parsed = JSON.parse(text) as PartDrawingStatusSnapshot;
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    const rows = Array.isArray(parsed.parts) ? parsed.parts : [];
    const assemblyPath =
      typeof parsed.assemblyPath === "string" ? parsed.assemblyPath : "";
    return { assemblyPath, rows };
  } catch {
    return null;
  }
}

async function buildPeriodicSwUserPrompt(): Promise<string> {
  const cached = await loadPartDrawingSnapshotFromPluginCache();
  const assemblyPath = cached?.assemblyPath?.trim() ?? "";
  const rows = cached?.rows ?? [];
  const bridgeOk = isSwBridgeAvailable();

  const take = rows.slice(0, 55);
  const lines = take.map(
    (r) =>
      `- ${r.partName} | ${r.partType} | ${r.dimension} | SLDDRW:${r.hasSlddrw ?? "—"} | 工程图:${r.engineeringDrawing ?? r.isDrawn ?? "—"} | 展开:${r.expanded ?? "—"} | 数量:${r.quantity}`,
  );
  const extra =
    rows.length > take.length ? `\n… 另有 ${rows.length - take.length} 条未列出` : "";

  return `【定时任务：SolidWorks 上下文】你是协作助手。说明：本轮仅为后台把「下方缓存节选」交给模型做摘要，没有调用任何 SolidWorks/工具接口——因此若下面没有零件行，就不要写成「好像查了 BOM 却没查到」的语气；应如实说当前没有插件写入的出图状态快照，无法在此核对漏图，需要的话请用户在主对话里发起拉取。

请用简短中文（2～5 句）：有明细则提醒漏图/可疑项/下一步；无明细则一两句说明「暂无缓存、本轮未拉装配体」即可，避免反复强调「BOM」一词（用户容易误以为后台已经去查了 BOM）。若需「待做任务」或记忆图谱，请用户在主对话里提问。

可选数据源（用户下次在主对话里可自行决定是否让人拉取；本轮定时任务未自动调用任何耗时 SolidWorks 接口）：
1) 本机缓存：Electron 可读时可能包含插件写入的 part_drawing_status_latest.json（以下为若能读到的节选；读不到则下面明细为空）。
2) 命令桥（${bridgeOk ? "当前可用" : "当前不可用"}）：可通过动作如 refresh_part_drawing_status、refresh_model_and_workflow、call_tool（sw_cmd_*）、invoke_action 等拉取装配体/BOM；耗时操作在前端会弹窗确认。

装配体路径：${assemblyPath || "（未从缓存读取）"}
零件行数：${rows.length}
明细（节选，仅供参考）：
${lines.length ? lines.join("\n") : "（无）"}${extra}`;
}

async function runSwContextRound(): Promise<void> {
  const apiUrl = getChatApiUrl();
  if (!apiUrl) {
    nextFireAt = Date.now() + SW_CONTEXT_LLM_INTERVAL_MS;
    working = false;
    emit();
    return;
  }

  working = true;
  emit();

  try {
    const userLine = await buildPeriodicSwUserPrompt();
    const history = await loadChatMessagesFromCache();
    const reply = await requestAssistantReply(history, userLine, {
      plainCompletion: true,
    });
    const assistantMsg: ChatMessage = {
      id: `${Date.now()}-a-swctx`,
      role: "assistant",
      content: `【定时·SW 上下文】\n${reply.displayText}`,
      createdAt: Date.now(),
    };
    const drop =
      reply.removeChatMessageIds.length > 0 ? new Set(reply.removeChatMessageIds) : null;
    const next = reply.clearChatContext
      ? [assistantMsg]
      : drop
        ? [...history.filter((m) => !drop.has(m.id)), assistantMsg]
        : [...history, assistantMsg];
    await saveChatMessagesToCache(next);
    await persistAssistantMemoryResult(reply);
    if (reply.usage && typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent(SW_CHAT_USAGE_UPDATED, { detail: reply.usage }),
      );
    }
    window.dispatchEvent(new CustomEvent(SW_CHAT_PERSISTENCE_UPDATED));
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

  const intervalId = window.setInterval(oneSecond, 1000);
  const idNum = intervalId as unknown as number;
  takeoverWindowInterval(idNum);

  /** Vite HMR：旧模块卸载时清掉 Interval，否则会与下一版模块并存 */
  const hot =
    typeof import.meta !== "undefined" ? (import.meta as ImportMeta).hot : undefined;
  if (hot) {
    hot.dispose(() => {
      window.clearInterval(intervalId);
      const w = window as unknown as Record<string, number | undefined>;
      if (w[WINDOW_INTERVAL_KEY] === idNum) {
        w[WINDOW_INTERVAL_KEY] = undefined;
      }
      schedulerStarted = false;
    });
  }
}

/** 仅本文件 HMR 时父组件未必重挂载，需在替换后重新 arm 定时器 */
if (typeof import.meta !== "undefined" && import.meta.hot && typeof window !== "undefined") {
  import.meta.hot.accept(() => {
    schedulerStarted = false;
    ensureSwPeriodicContextLlmStarted();
  });
}
