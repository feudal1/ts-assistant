import { getElectronApi } from "./electronApi";
import type {
  SwCommandBridgePayload,
  SwCommandBridgeResult,
  SwMcpToolInfo,
} from "./electronApiTypes";
import {
  describeHeavySwBridgePayload,
  isHeavySwBridgePayload,
} from "./swBridgeHeavyGate";
import {
  appendSwBridgeAuditMessage,
  shouldAuditSwBridgeCall,
} from "./swBridgeChatAudit";
import {
  notifyPartDrawingRowsMarkDrawn,
  notifyPartDrawingStatusSnapshotReload,
} from "./aiChatShared";
import { dispatchSwBridgeUserMessages } from "./swBridgeUserNotify";

/** 用户在界面显式点击时可设为 true，跳过耗时 SolidWorks 操作前的 confirm */
export type SwBridgeRequestOptions = {
  userInitiated?: boolean;
};

/** 这些命令会更新任务窗格出图状态并写 part_drawing_status_latest.json，前端应重新拉取快照 */
function shouldDispatchPartDrawingCacheRefresh(body: SwCommandBridgePayload): boolean {
  const action = String(body.action ?? "")
    .trim()
    .toLowerCase();
  const partDrawingPatchCommands = new Set([
    "drw2dwg",
    "opendwg",
    "asm_all_drw2dwg",
    "part_drawing_bulk_drw2dwg",
    "part_drawing_bulk_drw2dwg_prep_zero",
    "newdrw",
    "new_drw",
    "new_drw_menu",
    "new_drw_cnc",
    "new_drw_cnc_menu",
    "asm2newdrw",
    "mark_part_category",
    "mark_machining_part",
    "mark_other_part",
    "mark_purchased_part",
    "mark_square_tube",
  ]);
  if (action === "execute_command") {
    const n = String(
      (body as { commandName?: string }).commandName ?? "",
    )
      .trim()
      .toLowerCase();
    return partDrawingPatchCommands.has(n);
  }
  if (action === "invoke_action") {
    const n = String((body as { actionName?: string }).actionName ?? "")
      .trim()
      .toLowerCase();
    return partDrawingPatchCommands.has(n);
  }
  if (action === "call_tool") {
    const t = String((body as { toolName?: string }).toolName ?? "")
      .trim()
      .toLowerCase();
    if (/^sw_cmd_(1003|1004|1005|1006|1019|1043|1067|2001|2006|2007|2016|2017|2018|2020)$/.test(t)) {
      return true;
    }
  }
  return false;
}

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
  if (import.meta.env.DEV && typeof window !== "undefined") {
    const proto = window.location.protocol;
    if (proto === "http:" || proto === "https:") {
      return "/api/sw-command-bridge";
    }
  }
  if (import.meta.env.DEV) return "http://127.0.0.1:8789";
  return "";
}

function httpBridgePostUrl(base: string): string {
  const b = base.trim().replace(/\/$/, "");
  if (!b) return "";
  if (b.endsWith("sw-command-bridge")) return b;
  return `${b}/`;
}

/** 插件 HTTP 根（本机 8789 或经 chat-proxy 的 8787），用于 GET 插件日志等非 sw-command-bridge 路径 */
export function resolveSwPluginHttpOrigin(): string {
  const stripBridge = (s: string): string =>
    s.replace(/\/api\/sw-command-bridge\/?$/i, "").replace(/\/$/, "");
  const fromEnv = String(import.meta.env.VITE_SW_BRIDGE_URL ?? "").trim();
  if (fromEnv) {
    const trimmed = fromEnv.replace(/\/$/, "");
    const stripped = stripBridge(trimmed);
    return stripped.length > 0 ? stripped : trimmed;
  }
  const origin = chatProxyOrigin();
  if (origin) return origin.replace(/\/$/, "");
  if (import.meta.env.DEV) return "http://127.0.0.1:8789";
  return "";
}

/** 插件日志 URL；清空日志时对同一路径使用 `DELETE`（见插件桥与 chat-proxy）。 */
export function swPluginRuntimeLogGetUrl(): string {
  if (import.meta.env.DEV && typeof window !== "undefined") {
    const proto = window.location.protocol;
    if (proto === "http:" || proto === "https:") {
      return `${window.location.origin}/api/sw-plugin-log`;
    }
  }
  const o = resolveSwPluginHttpOrigin().replace(/\/$/, "");
  return o ? `${o}/api/sw-plugin-log` : "";
}

/** 插件日志数据库：每条方法/插件日志一条记录，GET 返回 JSON。 */
export function swPluginLogsGetUrl(): string {
  if (import.meta.env.DEV && typeof window !== "undefined") {
    const proto = window.location.protocol;
    if (proto === "http:" || proto === "https:") {
      return `${window.location.origin}/api/sw-plugin-logs`;
    }
  }
  const o = resolveSwPluginHttpOrigin().replace(/\/$/, "");
  return o ? `${o}/api/sw-plugin-logs` : "";
}

/** 可用 Electron 预加载桥，或本机 HTTP（插件 8789 / chat-proxy 转发） */
export function isSwBridgeAvailable(): boolean {
  return Boolean(getElectronApi()?.swCommandBridge || httpBridgeBase());
}

/** 单张新建工程图命令：须在 SW 内弹窗（板厚/材质等）；批量 asm2newdrw 除外。 */
const SINGLE_NEWDRW_COMMAND_KEYS = new Set([
  "newdrw",
  "new_drw",
  "new_drw_menu",
  "new_drw_cnc",
  "new_drw_cnc_menu",
]);

const SINGLE_NEWDRW_TOOL_IDS = new Set([
  "1004", // newdrw
  "1005", // new_drw_cnc
  "2001", // new_drw_menu
  "2006", // new_drw_cnc_menu
]);

function isSingleNewDrwBridgePayload(body: SwCommandBridgePayload): boolean {
  const action = String(body.action ?? "")
    .trim()
    .toLowerCase();
  if (action === "execute_command" || action === "invoke_action") {
    const n = String(
      (body as { commandName?: string; actionName?: string }).commandName ??
        (body as { actionName?: string }).actionName ??
        "",
    )
      .trim()
      .toLowerCase();
    return SINGLE_NEWDRW_COMMAND_KEYS.has(n);
  }
  if (action === "call_tool") {
    const t = String((body as { toolName?: string }).toolName ?? "")
      .trim()
      .toLowerCase();
    const m = /^sw_cmd_(\d+)$/.exec(t);
    return Boolean(m && SINGLE_NEWDRW_TOOL_IDS.has(m[1]!));
  }
  return false;
}

/**
 * HTTP 桥默认抑制 SolidWorks 模态框；提示经 userMessages 回传 TS 展示。
 * 例外：单张 newdrw 须弹窗（改为不锈钢 / 改铁板厚等）；批量 asm2newdrw 仍抑制并由 C# 写蓝底状态。
 */
function withBridgeDialogDefaults(
  body: SwCommandBridgePayload,
): SwCommandBridgePayload {
  if (body.allowSolidWorksDialogs === true) {
    return { ...body, suppressUserDialogs: false };
  }
  if (body.allowSolidWorksDialogs === false) {
    return { ...body, suppressUserDialogs: true };
  }
  if (isSingleNewDrwBridgePayload(body)) {
    return { ...body, allowSolidWorksDialogs: true, suppressUserDialogs: false };
  }
  return { ...body, suppressUserDialogs: true };
}

function maybeDispatchBridgeUserMessages(data: SwCommandBridgeResult): void {
  if (typeof window === "undefined") return;
  const raw = data.userMessages;
  if (!Array.isArray(raw) || raw.length === 0) return;
  dispatchSwBridgeUserMessages(
    raw.filter((m): m is string => typeof m === "string" && m.trim().length > 0),
  );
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

/** 统一桥接入口。插件命令不再写入 AI 对话窗口（过程日志见 plugin_logs.db）。 */
export async function swBridgeRequest(
  body: SwCommandBridgePayload,
  options?: SwBridgeRequestOptions,
): Promise<SwCommandBridgeResult> {
  if (
    typeof window !== "undefined" &&
    isHeavySwBridgePayload(body) &&
    !options?.userInitiated &&
    import.meta.env.VITE_SW_SKIP_HEAVY_CONFIRM !== "1"
  ) {
    const detail = describeHeavySwBridgePayload(body);
    const ok = window.confirm(
      [
        "即将执行可能很耗时的 SolidWorks 操作（重建 BOM、批量导出等，可能数分钟并阻塞界面）。",
        "",
        `操作：${detail}`,
        "",
        "仅在您明确同意时继续。是否允许执行？",
      ].join("\n"),
    );
    if (!ok) {
      return {
        success: false,
        message:
          "已取消：未获得您的允许，不会调用该 SolidWorks 耗时命令。（界面按钮「刷新」等可先点允许再执行）",
      };
    }
  }

  const data = await rawBridgeRequest(withBridgeDialogDefaults(body));
  if (
    typeof window !== "undefined" &&
    !options?.userInitiated &&
    shouldAuditSwBridgeCall(body)
  ) {
    void appendSwBridgeAuditMessage(body, data);
  }
  maybeDispatchBridgeUserMessages(data);
  if (typeof window !== "undefined" && data.success && shouldDispatchPartDrawingCacheRefresh(body)) {
    const rawHints = data.partDrawingMarkDrawnHints;
    const hints = Array.isArray(rawHints)
      ? rawHints.filter((h): h is string => typeof h === "string" && h.trim().length > 0)
      : [];
    if (hints.length > 0) {
      notifyPartDrawingRowsMarkDrawn(hints);
    } else {
      notifyPartDrawingStatusSnapshotReload();
    }
  }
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
  options?: SwBridgeRequestOptions,
): Promise<SwCommandBridgeResult> {
  return swBridgeRequest(
    {
      action: "call_tool",
      toolName,
      arguments: argumentsObj,
    },
    options,
  );
}

export type SwPluginHostInfo = {
  connected: boolean;
  pluginVersion?: string;
  pluginHostMode?: string;
  pluginLoaderPath?: string;
  pluginCorePath?: string;
  pluginLoaderBuildTime?: string;
  pluginCoreBuildTime?: string;
  message?: string;
};

function describePluginHostMode(mode?: string): string {
  switch ((mode ?? "").trim().toLowerCase()) {
    case "loader":
      return "Loader 热重载";
    case "legacy-single-dll":
      return "旧版单 DLL";
    default:
      return mode?.trim() || "—";
  }
}

function parsePluginHostInfoMessage(message?: string): Partial<SwPluginHostInfo> {
  const text = (message ?? "").trim();
  if (!text) return {};
  const parsed: Partial<SwPluginHostInfo> = {};
  for (const part of text.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim().toLowerCase();
    const value = part.slice(idx + 1).trim();
    if (!value) continue;
    if (key === "host") parsed.pluginHostMode = describePluginHostMode(value);
    else if (key === "version") parsed.pluginVersion = value;
    else if (key === "loader") parsed.pluginLoaderBuildTime = value;
    else if (key === "core") parsed.pluginCoreBuildTime = value;
  }
  return parsed;
}

const SW_PLUGIN_BRIDGE_DOWN = "未连接（SolidWorks 插件桥不可用）";

/** 查询当前 SolidWorks 插件版本与 Loader/Core 构建信息（需插件 HTTP 桥可用）。 */
export async function fetchSwPluginHostInfo(): Promise<SwPluginHostInfo> {
  if (!isSwBridgeAvailable()) {
    return { connected: false, message: SW_PLUGIN_BRIDGE_DOWN };
  }
  try {
    const res = await swBridgeRequest({ action: "get_plugin_host_info" });
    if (!res.success) {
      return {
        connected: false,
        message: SW_PLUGIN_BRIDGE_DOWN,
      };
    }
    const fromMessage = parsePluginHostInfoMessage(res.message);
    return {
      connected: true,
      pluginVersion: res.pluginVersion ?? fromMessage.pluginVersion,
      pluginHostMode: describePluginHostMode(res.pluginHostMode) !== "—"
        ? describePluginHostMode(res.pluginHostMode)
        : fromMessage.pluginHostMode,
      pluginLoaderPath: res.pluginLoaderPath ?? res.activeDocumentPath,
      pluginCorePath: res.pluginCorePath ?? res.resolvedPartPath,
      pluginLoaderBuildTime: res.pluginLoaderBuildTime ?? fromMessage.pluginLoaderBuildTime,
      pluginCoreBuildTime: res.pluginCoreBuildTime ?? fromMessage.pluginCoreBuildTime,
      message: res.message,
    };
  } catch {
    // 勿把 fetch failed 等原始英文错误抛到 UI，避免状态条来回跳文案
    return {
      connected: false,
      message: SW_PLUGIN_BRIDGE_DOWN,
    };
  }
}
