import type {
  SwCommandBridgePayload,
  SwCommandBridgeResult,
} from "./electronApiTypes";
import {
  loadChatMessagesFromCache,
  saveChatMessagesToCache,
  SW_CHAT_PERSISTENCE_UPDATED,
  type ChatMessage,
} from "./aiChatShared";

/** 仅在对话中展示审计记录的动作（避免刷屏 ping/list 等） */
const AUDIT_TOP_LEVEL_ACTIONS = new Set([
  "call_tool",
  "execute_command",
  "invoke_action",
  "refresh_part_drawing_status",
  "refresh_model_and_workflow",
  "create_variant",
  "capture_assembly_equations",
]);

export function shouldAuditSwBridgeCall(body: SwCommandBridgePayload): boolean {
  const a = String(body.action ?? "").trim().toLowerCase();
  return AUDIT_TOP_LEVEL_ACTIONS.has(a);
}

function safeJson(obj: unknown): string {
  try {
    return JSON.stringify(obj, null, 2);
  } catch {
    return String(obj);
  }
}

function compactBridgeResultForAudit(r: SwCommandBridgeResult): Record<string, unknown> {
  const base = { ...r } as Record<string, unknown>;
  const rows = base.partDrawingRows;
  if (Array.isArray(rows) && rows.length > 12) {
    base.partDrawingRows = [
      ...rows.slice(0, 8),
      {
        _note: `…共 ${rows.length} 条，此处仅展示前 8 条`,
      },
    ] as unknown[];
  }
  return base;
}

function formatAuditContent(
  body: SwCommandBridgePayload,
  result: SwCommandBridgeResult,
): string {
  const lines = [
    `【SolidWorks 桥接】${String(body.action ?? "")}`,
    "",
    "请求 JSON：",
    safeJson(body),
    "",
    "响应摘要：",
    safeJson(compactBridgeResultForAudit(result)),
  ];
  return lines.join("\n");
}

/** 将桥接调用写入 AI 对话缓存，便于用户查看 AI/自动化触发的工具与参数 */
export async function appendSwBridgeAuditMessage(
  body: SwCommandBridgePayload,
  result: SwCommandBridgeResult,
): Promise<void> {
  if (typeof window === "undefined") return;
  const content = formatAuditContent(body, result);
  const prev = await loadChatMessagesFromCache();
  const msg: ChatMessage = {
    id: `${Date.now()}-bridge-audit-${Math.random().toString(36).slice(2, 10)}`,
    role: "tool",
    content,
    createdAt: Date.now(),
  };
  await saveChatMessagesToCache([...prev, msg]);
  window.dispatchEvent(new CustomEvent(SW_CHAT_PERSISTENCE_UPDATED));
}
