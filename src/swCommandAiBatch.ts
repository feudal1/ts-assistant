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

/** 拉取 SolidWorks 工具栏 POST 入队的名称并清空队列（与 C# SwToolbarEnqueueClient 对应）。
 *  返回 null = 桥不通；[] = 通了但队列空 */
async function pullToolbarQueueFromProxy(): Promise<string[] | null> {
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
  if (!base) return null;
  try {
    const r = await fetch(`${base}/api/sw-command-drain`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    if (!r.ok) return null;
    const j = (await r.json()) as { names?: unknown };
    return Array.isArray(j.names) ? j.names.map((x) => String(x)) : [];
  } catch {
    return null;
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

const FRONTEND_SIDE_EFFECT_COMMANDS = new Set([
  "refresh_model_and_workflow",
  "refresh_part_drawing_status",
  "asm2newdrw",
  "part_drawing_bulk_drw2dwg",
  "part_drawing_bulk_drw2dwg_prep_zero",
]);

/**
 * 启动 SolidWorks 工具栏队列轮询：drain 后只派发出图进度事件，不再写入 AI 对话。
 * 应在应用根组件 mount 时调用一次。
 */
export function ensureSwCommandAiBatchSchedulerStarted(): void {
  if (typeof window === "undefined") return;
  if (schedulerStarted) return;
  schedulerStarted = true;

  /** 连不上 8789 的失败计数：退避探活用（SW 插件没起时 4s 硬刷只会把控制台刷红） */
  let failStreak = 0;
  let pollTimer: number | null = null;

  const tick = async () => {
    try {
      const names = await pullToolbarQueueFromProxy();
      if (names === null) {
        failStreak += 1;
        if (failStreak === 1) {
          console.warn("[sw-command-drain] HTTP 桥不通（SolidWorks 插件没起？），降为低频探活");
        }
      } else {
        if (failStreak > 0) console.warn("[sw-command-drain] 桥恢复，回到正常轮询");
        failStreak = 0;
        for (const n of names) {
          const baseName = n.split("|")[0].trim().toLowerCase();
          if (!FRONTEND_SIDE_EFFECT_COMMANDS.has(baseName)) {
            continue;
          }
          window.dispatchEvent(
            new CustomEvent(SW_TOOLBAR_REFRESH_MODEL, { detail: n }),
          );
        }
      }
    } catch (e) {
      console.error("[swToolbarChatPoller] tick failed", e);
      failStreak += 1;
    }
    // 桥在 4s 一轮；桥不通按 8s→16s→32s→60s 退避探活，通了自己回来
    const delay = failStreak
      ? Math.min(60_000, 4000 * 2 ** Math.min(failStreak, 4))
      : 4000;
    pollTimer = window.setTimeout(() => void tick(), delay);
    takeoverWindowInterval(pollTimer);
  };

  void tick();

  const hot =
    typeof import.meta !== "undefined" ? (import.meta as ImportMeta).hot : undefined;
  if (hot) {
    hot.dispose(() => {
      const w = window as unknown as Record<string, number | undefined>;
      const handle = w[WINDOW_INTERVAL_KEY] ?? pollTimer ?? undefined;
      if (handle != null) window.clearTimeout(handle);
      if (w[WINDOW_INTERVAL_KEY] === pollTimer) {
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
