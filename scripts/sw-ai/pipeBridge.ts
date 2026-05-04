import type { BridgeResponse } from "./types.js";

function bridgeUrl(): string {
  const raw = String(process.env.SW_PLUGIN_BRIDGE_URL ?? "").trim();
  const base = (raw || "http://127.0.0.1:8789").replace(/\/$/, "");
  return `${base}/`;
}

/** 与插件内 CommandBridgeHttpServer 一致：HTTP POST JSON，响应 JSON */
export async function pipeRequest(
  body: Record<string, unknown>,
): Promise<BridgeResponse> {
  if (process.platform !== "win32") {
    return {
      success: false,
      message: "SolidWorks 命令桥接仅在 Windows 上可用。",
    };
  }
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 120_000);
  try {
    const res = await fetch(bridgeUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal: ac.signal,
    });
    const data = (await res.json()) as BridgeResponse;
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
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
    };
  } finally {
    clearTimeout(t);
  }
}
