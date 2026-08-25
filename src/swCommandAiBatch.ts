import { appendSwChatLine } from "./aiChatShared";
import { getElectronApi } from "./electronApi";

/**
 * 工具栏队列所在 HTTP 根地址（与 C# SwToolbarEnqueueClient 目标一致）。
 * 优先 VITE_SW_QUEUE_PROXY_BASE（仍要用 chat-proxy 文件队列时可设为 http://127.0.0.1:8787）；
 * 默认本机 8789（插件 HTTP 命令桥内置 /api/sw-command-enqueue|drain，无需单独起 chat-proxy）。
 */
function getChatProxyBase(): string {
  const explicit = import.meta.env.VITE_SW_QUEUE_PROXY_BASE?.trim() ?? "";
  if (explicit) {
    return explicit.replace(/\/$/, "");
  }
  return "http://127.0.0.1:8789";
}

/** 拉取 SolidWorks 工具栏 POST 入队的名称并清空队列（与 C# SwToolbarEnqueueClient 对应） */
async function pullToolbarQueueFromProxy(): Promise<string[]> {
  const api = getElectronApi();
  if (api?.swToolbarDrain) {
    try {
      const names = await api.swToolbarDrain();
      return Array.isArray(names) ? names.map((x) => String(x)) : [];
    } catch (e) {
      console.warn("[swToolbarDrain] IPC 失败，回退 fetch", e);
    }
  }
  const base = getChatProxyBase();
  if (!base) return [];
  try {
    const r = await fetch(`${base}/api/sw-command-drain`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    if (!r.ok) return [];
    const j = (await r.json()) as { names?: unknown };
    return Array.isArray(j.names) ? j.names.map((x) => String(x)) : [];
  } catch (e) {
    console.warn("[sw-command-drain] fetch 失败（请确认 SolidWorks 插件已加载且 HTTP 桥已监听）", e);
    return [];
  }
}

let schedulerStarted = false;

const WINDOW_INTERVAL_KEY = "__sqhSwCommandBatchIntervalId" as const;

function takeoverWindowInterval(handle: number): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as Record<string, number | undefined>;
  const prev = w[WINDOW_INTERVAL_KEY];
  if (prev != null) window.clearInterval(prev);
  w[WINDOW_INTERVAL_KEY] = handle;
}

/** SW 工具栏触发刷新模型 / 钣金批量 newdrw 等，通知 PartDrawingStatusPage 打开进度弹窗。 */
export const SW_TOOLBAR_REFRESH_MODEL = "sw-toolbar-refresh-model";

/** @deprecated 历史名保留：现仅启动工具栏队列轮询，不再做整点 AI 汇总。 */
export const SW_CHAT_HISTORY_EXTERNAL_SYNC = "sw-chat-history-external-sync";

/** 兼容旧调用；已无实际操作。 */
export async function flushSwCommandAiBatch(): Promise<void> {}

/** 不写入 AI 对话窗口的命令（纯本地 UI / 过程日志已入 plugin_logs.db；与插件 C# EnqueueToolbarName 过滤保持一致）。 */
const SW_CHAT_WINDOW_SUPPRESSED_COMMANDS = new Set([
  "open_part_folder_menu",
  "opendwg",
  "sw_cmd_1006",
  "new_drw_menu",
  "register_mate_annotation",
  "register_mate_annotations",
  "register_all_mate_annotations",
  "标注配合",
  "sw_cmd_1059",
  "query_plugin_logs",
  "list_plugin_logs",
]);

function isSuppressedFromAiChatWindow(name: string): boolean {
  const base = String(name).split("|")[0].trim().toLowerCase();
  return SW_CHAT_WINDOW_SUPPRESSED_COMMANDS.has(base);
}

/**
 * 启动 SolidWorks 工具栏消息轮询：定期 drain HTTP 队列并写入 AI 对话缓存。
 * 应在应用根组件 mount 时调用一次。
 */
export function ensureSwCommandAiBatchSchedulerStarted(): void {
  if (typeof window === "undefined") return;
  if (schedulerStarted) return;
  schedulerStarted = true;

  const tick = async () => {
    try {
      const names = await pullToolbarQueueFromProxy();
      for (const n of names) {
        const baseName = n.split("|")[0];
        if (isSuppressedFromAiChatWindow(baseName)) {
          continue;
        }
        if (
          baseName === "refresh_model_and_workflow" ||
          baseName === "refresh_part_drawing_status" ||
          baseName === "asm2newdrw" ||
          baseName === "part_drawing_bulk_drw2dwg"
        ) {
          if (typeof window !== "undefined") {
            window.dispatchEvent(
              new CustomEvent(SW_TOOLBAR_REFRESH_MODEL, { detail: n }),
            );
          }
          continue;
        }
        await appendSwChatLine("[SolidWorks 插件]", n);
      }
    } catch (e) {
      console.error("[swToolbarChatPoller] tick failed", e);
    }
  };

  const intervalId = window.setInterval(() => void tick(), 4000);
  const idNum = intervalId as unknown as number;
  takeoverWindowInterval(idNum);
  void tick();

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

if (typeof import.meta !== "undefined" && import.meta.hot && typeof window !== "undefined") {
  import.meta.hot.accept(() => {
    schedulerStarted = false;
    ensureSwCommandAiBatchSchedulerStarted();
  });
}
