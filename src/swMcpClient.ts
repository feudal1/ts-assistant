import { getElectronApi } from "./electronApi";
import type {
  SwCommandBridgePayload,
  SwCommandBridgeResult,
  SwMcpToolInfo,
} from "./electronApiTypes";
import { recordSwCommandBridgeInvocation } from "./swCommandAiBatch";

/** 从 VITE_CHAT_API_URL 推导 chat-proxy 根，与 SwToolbarEnqueueClient 默认 8787 一致 */
function chatProxyOrigin(): string {
  const u = String(import.meta.env.VITE_CHAT_API_URL ?? "").trim();
  if (!u) return "";
  try {
    const parsed = new URL(u);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return "";
  }
}

/** 浏览器 / 无 Electron IPC 时 POST 的地址：插件本机 HTTP（8789）或经 chat-proxy 转发 */
function httpBridgeBase(): string {
  const fromEnv = String(
    import.meta.env.VITE_SW_BRIDGE_URL ?? "",
  ).trim();
  if (fromEnv) return fromEnv.replace(/\/$/, "");
  const origin = chatProxyOrigin();
  if (origin) return `${origin}/api/sw-command-bridge`;
  if (import.meta.env.DEV) return "http://127.0.0.1:8789";
  return "";
}

function httpBridgePostUrl(base: string): string {
  const b = base.trim().replace(/\/$/, "");
  if (!b) return "";
  if (b.endsWith("sw-command-bridge")) return b;
  return `${b}/`;
}

/** 可用 Electron 预加载桥，或本机 HTTP（插件 8789 / chat-proxy 转发） */
export function isSwBridgeAvailable(): boolean {
  return Boolean(getElectronApi()?.swCommandBridge || httpBridgeBase());
}

async function rawBridgeRequest(
  body: SwCommandBridgePayload,
): Promise<SwCommandBridgeResult> {
  const ipc = getElectronApi()?.swCommandBridge;
  if (ipc) return ipc(body);

  const base = httpBridgeBase();
  if (!base) {
    throw new Error(
      "无 SolidWorks 桥：请用 Electron 打开，或启动 SolidWorks 插件（本机 HTTP），或设置 VITE_SW_BRIDGE_URL / VITE_CHAT_API_URL。",
    );
  }
  const res = await fetch(httpBridgePostUrl(base), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as SwCommandBridgeResult & { error?: string };
  if (!res.ok) {
    throw new Error(
      typeof data.message === "string" && data.message
        ? data.message
        : data.error || `HTTP ${res.status}`,
    );
  }
  return data;
}

function maybeRecordSuccessfulSwCommand(
  body: SwCommandBridgePayload,
  result: SwCommandBridgeResult,
): void {
  if (!result.success) return;
  const action = String(body.action ?? "").trim().toLowerCase();
  if (action === "execute_command") {
    const n = String(
      (body as { commandName?: string }).commandName ?? "",
    ).trim();
    if (n) recordSwCommandBridgeInvocation(n);
    return;
  }
  if (action === "call_tool") {
    const n = String((body as { toolName?: string }).toolName ?? "").trim();
    if (n) recordSwCommandBridgeInvocation(n);
    return;
  }
  if (action === "invoke_action") {
    const n = String(
      (body as { actionName?: string }).actionName ?? "",
    ).trim();
    if (n) recordSwCommandBridgeInvocation(n);
  }
}

/** 统一桥接入口：成功执行命令类 action 时在 TS 侧累计方法名，供定时上报 AI（C# 不存队列） */
export async function swBridgeRequest(
  body: SwCommandBridgePayload,
): Promise<SwCommandBridgeResult> {
  const data = await rawBridgeRequest(body);
  maybeRecordSuccessfulSwCommand(body, data);
  return data;
}

/** MCP 风格：列出插件侧注册的全部工具（含 sw_cmd_{id}）。 */
export async function swListTools(): Promise<SwMcpToolInfo[]> {
  const res = await swBridgeRequest({ action: "list_tools" });
  if (!res.success) {
    throw new Error(res.message || "list_tools 失败");
  }
  return res.tools ?? [];
}

/** MCP 风格：按工具名调用；arguments 会序列化为 JSON 对象传给插件。 */
export async function swCallTool(
  toolName: string,
  argumentsObj: Record<string, unknown> = {},
): Promise<SwCommandBridgeResult> {
  return swBridgeRequest({
    action: "call_tool",
    toolName,
    arguments: argumentsObj,
  });
}
