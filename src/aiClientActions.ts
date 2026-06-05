import { getElectronApi } from "./electronApi";

/** chat-proxy 下发的需在 Electron 渲染进程执行的动作（非浏览器实现）。 */
export type AiClientAction =
  | { type: "open_folder"; path: string }
  | { type: "show_item_in_folder"; path: string };

export function parseAiClientActions(raw: unknown): AiClientAction[] {
  if (!Array.isArray(raw)) return [];
  const out: AiClientAction[] = [];
  for (const x of raw) {
    if (!x || typeof x !== "object") continue;
    const o = x as { type?: unknown; path?: unknown };
    const p = typeof o.path === "string" ? o.path.trim() : "";
    if (!p) continue;
    if (o.type === "open_folder") {
      out.push({ type: "open_folder", path: p });
    } else if (o.type === "show_item_in_folder") {
      out.push({ type: "show_item_in_folder", path: p });
    }
  }
  return out;
}

/** 执行 AI 回合返回的本地动作（无 Electron API 时静默跳过）。 */
export async function applyAiClientActions(
  actions: AiClientAction[],
): Promise<void> {
  const api = getElectronApi();
  if (!api || actions.length === 0) return;
  for (const a of actions) {
    try {
      if (a.type === "open_folder") {
        await api.openPath(a.path);
      } else {
        await api.showItemInFolder(a.path);
      }
    } catch {
      /* 忽略单次失败，避免打断对话 */
    }
  }
}
