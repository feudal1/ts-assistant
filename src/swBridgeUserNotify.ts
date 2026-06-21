/** 插件 HTTP 桥在抑制 SW 弹窗时回传的用户提示，由 App 全局 toast 展示 */
export const SW_BRIDGE_USER_MESSAGES_EVENT = "sw-bridge-user-messages";

export function dispatchSwBridgeUserMessages(messages: string[]): void {
  if (typeof window === "undefined") return;
  const list = messages.map((m) => String(m ?? "").trim()).filter(Boolean);
  if (list.length === 0) return;
  window.dispatchEvent(
    new CustomEvent(SW_BRIDGE_USER_MESSAGES_EVENT, { detail: list }),
  );
}

export function formatSwBridgeUserMessages(messages: string[]): string {
  const list = messages.map((m) => String(m ?? "").trim()).filter(Boolean);
  if (list.length === 0) return "";
  if (list.length === 1) return list[0]!;
  return list.join("\n\n");
}
