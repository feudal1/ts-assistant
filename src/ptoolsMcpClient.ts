import { getElectronApi } from "./electronApi";
import type {
  PtoolsCommandBridgePayload,
  PtoolsCommandBridgeResult,
  ShellRunResult,
} from "./electronApiTypes";

export type PtoolsBridgeRequestOptions = {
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

/** 浏览器 / 无 Electron IPC 时 POST：本机 8790 或经 chat-proxy 转发 */
export function ptoolsHttpBridgeBase(): string {
  const fromEnv = String(import.meta.env.VITE_PTOOLS_BRIDGE_URL ?? "").trim();
  if (fromEnv) return fromEnv.replace(/\/$/, "");
  const origin = chatProxyOrigin();
  if (origin) return `${origin}/api/ptools-command-bridge`;
  if (import.meta.env.DEV && typeof window !== "undefined") {
    const proto = window.location.protocol;
    if (proto === "http:" || proto === "https:") {
      return "/api/ptools-command-bridge";
    }
  }
  if (import.meta.env.DEV) return "http://127.0.0.1:8790";
  return "";
}

function ptoolsHttpBridgePostUrl(base: string): string {
  const b = base.trim().replace(/\/$/, "");
  if (!b) return "";
  if (b.endsWith("ptools-command-bridge")) return b;
  return `${b}/`;
}

export function isPtoolsBridgeAvailable(): boolean {
  return Boolean(getElectronApi()?.ptoolsCommandBridge || ptoolsHttpBridgeBase());
}

async function rawPtoolsBridgeRequest(
  body: PtoolsCommandBridgePayload,
): Promise<PtoolsCommandBridgeResult> {
  const ipc = getElectronApi()?.ptoolsCommandBridge;
  if (ipc) return ipc(body);

  const base = ptoolsHttpBridgeBase();
  if (!base) {
    throw new Error(
      "无 ptools 桥：请先启动 python -m ptools.command_bridge_server，或设置 VITE_PTOOLS_BRIDGE_URL / VITE_CHAT_API_URL。",
    );
  }
  const res = await fetch(ptoolsHttpBridgePostUrl(base), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as PtoolsCommandBridgeResult & { error?: string };
  if (!res.ok) {
    throw new Error(
      typeof data.message === "string" && data.message
        ? data.message
        : data.error || `HTTP ${res.status}`,
    );
  }
  return data;
}

export async function ptoolsBridgeRequest(
  body: PtoolsCommandBridgePayload,
  _options?: PtoolsBridgeRequestOptions,
): Promise<PtoolsCommandBridgeResult> {
  return rawPtoolsBridgeRequest(body);
}

/** Electron 桌面窗：后台启动 ptools 命令桥（8790） */
export async function startPtoolsCommandBridge(): Promise<ShellRunResult> {
  const api = getElectronApi()?.startPtoolsCommandBridge;
  if (!api) {
    return {
      success: false,
      message:
        "仅 Electron 桌面窗可一键启动。请手动运行：cd my_python && python -m ptools.command_bridge_server",
    };
  }
  return api();
}
