import { getElectronApi } from "./electronApi";
import type {
  CaxaCommandBridgePayload,
  CaxaCommandBridgeResult,
} from "./electronApiTypes";

export type CaxaBridgeRequestOptions = {
  userInitiated?: boolean;
};

export type CaxaPluginInfo = {
  connected: boolean;
  name?: string;
  version?: string;
  build?: string;
  message?: string;
};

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

/** 当前渲染进程将请求发往的地址（便于界面排错） */
export function describeCaxaBridgeTarget(): string {
  if (getElectronApi()?.caxaCommandBridge) {
    const raw = String(import.meta.env.VITE_CAXA_BRIDGE_URL ?? "").trim();
    const base = (raw || "http://127.0.0.1:8791").replace(/\/$/, "");
    return `Electron IPC → ${base}/`;
  }
  const base = httpBridgeBase();
  return base ? `HTTP POST ${httpBridgePostUrl(base)}` : "（无可用桥地址）";
}

function httpBridgeBase(): string {
  const fromEnv = String(import.meta.env.VITE_CAXA_BRIDGE_URL ?? "").trim();
  if (fromEnv) return fromEnv.replace(/\/$/, "");
  const origin = chatProxyOrigin();
  if (origin) return `${origin}/api/caxa-command-bridge`;
  if (import.meta.env.DEV && typeof window !== "undefined") {
    const proto = window.location.protocol;
    if (proto === "http:" || proto === "https:") {
      return "/api/caxa-command-bridge";
    }
  }
  if (import.meta.env.DEV) return "http://127.0.0.1:8791";
  return "";
}

function httpBridgePostUrl(base: string): string {
  const b = base.trim().replace(/\/$/, "");
  if (!b) return "";
  if (b.endsWith("caxa-command-bridge")) return b;
  return `${b}/`;
}

export function isCaxaBridgeAvailable(): boolean {
  return Boolean(getElectronApi()?.caxaCommandBridge || httpBridgeBase());
}

export async function caxaBridgeRequest(
  body: CaxaCommandBridgePayload,
  _options?: CaxaBridgeRequestOptions,
): Promise<CaxaCommandBridgeResult> {
  const ipc = getElectronApi()?.caxaCommandBridge;
  if (ipc) return ipc(body);

  const base = httpBridgeBase();
  if (!base) {
    return {
      success: false,
      message:
        "无 CAXA 桥：请用 Electron 打开，或启动 CAXA 并 CRXLOAD mycaxa.crx，或设置 VITE_CAXA_BRIDGE_URL / VITE_CHAT_API_URL。",
    };
  }

  let res: Response;
  try {
    res = await fetch(httpBridgePostUrl(base), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (e) {
    const hint = describeCaxaBridgeTarget();
    const detail = e instanceof Error ? e.message : String(e);
    return {
      success: false,
      message: `无法连接 CAXA 命令桥（${detail}）。目标：${hint}。请确认 CAXA 已 CRXLOAD mycaxa.crx，并在 CAXA 命令行执行 BridgeStatus 或查看是否打印「命令桥 HTTP 已启动」。若改端口请同步 CAXA_BRIDGE_URL / VITE_CAXA_BRIDGE_URL。`,
    };
  }
  const data = (await res.json()) as CaxaCommandBridgeResult & { error?: string };
  if (!res.ok) {
    return {
      success: false,
      message:
        typeof data.message === "string" && data.message
          ? data.message
          : `HTTP ${res.status}`,
    };
  }
  return data;
}

export async function fetchCaxaPluginInfo(): Promise<CaxaPluginInfo> {
  if (!isCaxaBridgeAvailable()) {
    return { connected: false, message: "未连接（CAXA 插件桥不可用）" };
  }
  try {
    const result = await caxaBridgeRequest({ action: "plugin_info" });
    const raw = result.output || result.message || "";
    const marker = "CAXA_PLUGIN_INFO:";
    const start = raw.indexOf(marker);
    if (!result.success || start < 0) {
      return { connected: false, message: result.message || "未读取到 CAXA 插件信息" };
    }
    const parsed = JSON.parse(raw.slice(start + marker.length).trim()) as Partial<CaxaPluginInfo>;
    return {
      connected: true,
      name: typeof parsed.name === "string" ? parsed.name : undefined,
      version: typeof parsed.version === "string" ? parsed.version : undefined,
      build: typeof parsed.build === "string" ? parsed.build : undefined,
      message: result.message,
    };
  } catch (error) {
    return { connected: false, message: error instanceof Error ? error.message : String(error) };
  }
}
