import { getElectronApi } from "./electronApi";
import type {
  CadCommandBridgePayload,
  CadCommandBridgeResult,
} from "./electronApiTypes";

export type CadBridgeRequestOptions = {
  userInitiated?: boolean;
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

export function describeCadBridgeTarget(): string {
  if (getElectronApi()?.cadCommandBridge) {
    const raw = String(import.meta.env.VITE_CAD_BRIDGE_URL ?? "").trim();
    const base = (raw || "http://127.0.0.1:8792").replace(/\/$/, "");
    return `Electron IPC → ${base}/`;
  }
  const base = httpBridgeBase();
  return base ? `HTTP POST ${httpBridgePostUrl(base)}` : "（无可用桥地址）";
}

function httpBridgeBase(): string {
  const fromEnv = String(import.meta.env.VITE_CAD_BRIDGE_URL ?? "").trim();
  if (fromEnv) return fromEnv.replace(/\/$/, "");
  const origin = chatProxyOrigin();
  if (origin) return `${origin}/api/cad-command-bridge`;
  if (import.meta.env.DEV && typeof window !== "undefined") {
    const proto = window.location.protocol;
    if (proto === "http:" || proto === "https:") {
      return "/api/cad-command-bridge";
    }
  }
  if (import.meta.env.DEV) return "http://127.0.0.1:8792";
  return "";
}

function httpBridgePostUrl(base: string): string {
  const b = base.trim().replace(/\/$/, "");
  if (!b) return "";
  if (b.endsWith("cad-command-bridge")) return b;
  return `${b}/`;
}

export function isCadBridgeAvailable(): boolean {
  return Boolean(getElectronApi()?.cadCommandBridge || httpBridgeBase());
}

export async function cadBridgeRequest(
  body: CadCommandBridgePayload,
  _options?: CadBridgeRequestOptions,
): Promise<CadCommandBridgeResult> {
  const ipc = getElectronApi()?.cadCommandBridge;
  if (ipc) return ipc(body);

  const base = httpBridgeBase();
  if (!base) {
    return {
      success: false,
      message:
        "无 CAD 桥：请用 Electron 打开，或启动 AutoCAD 并加载 cad_plugin，或设置 VITE_CAD_BRIDGE_URL / VITE_CHAT_API_URL。",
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
    const hint = describeCadBridgeTarget();
    const detail = e instanceof Error ? e.message : String(e);
    return {
      success: false,
      message: `无法连接 CAD 命令桥（${detail}）。目标：${hint}。请确认 AutoCAD 已加载 cad_plugin 并监听 8792。`,
    };
  }
  const data = (await res.json()) as CadCommandBridgeResult & { error?: string };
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
