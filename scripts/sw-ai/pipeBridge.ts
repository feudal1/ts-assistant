import type { BridgeResponse } from "./types.js";
import { logWorkflowCall, type WfAnnotation } from "./runLog.js";

function bridgeUrl(): string {
  const raw = String(process.env.SW_PLUGIN_BRIDGE_URL ?? "").trim();
  const base = (raw || "http://127.0.0.1:8789").replace(/\/$/, "");
  return `${base}/`;
}

/** 与插件内 CommandBridgeHttpServer 一致：HTTP POST JSON，响应 JSON。
 * 每次调用自动写入 AI 工作流程调用日志（runLog.ts），参数里可带 `_wf` 标注归属哪个流程步骤（不发给插件）。 */
export async function pipeRequest(
  body: Record<string, unknown>,
): Promise<BridgeResponse> {
  const { _wf, _clientTimeoutMs, ...bridgeBody } = body ?? {};
  const ann = (_wf ?? {}) as WfAnnotation;
  const startedAt = Date.now();
  const fail = (message: string): BridgeResponse => {
    logWorkflowCall(bridgeBody, { success: false, message }, Date.now() - startedAt, ann);
    return { success: false, message };
  };
  if (process.platform !== "win32") {
    return fail("SolidWorks 命令桥接仅在 Windows 上可用。");
  }
  const ac = new AbortController();
  const timeoutMs = typeof _clientTimeoutMs === "number" ? _clientTimeoutMs : 120_000;
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(bridgeUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(bridgeBody ?? {}),
      signal: ac.signal,
    });
    const data = (await res.json()) as BridgeResponse;
    if (!res.ok) {
      return fail(
        typeof data.message === "string" && data.message
          ? data.message
          : `HTTP ${res.status}`,
      );
    }
    logWorkflowCall(bridgeBody, data as Record<string, unknown>, Date.now() - startedAt, ann);
    return data;
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  } finally {
    clearTimeout(t);
  }
}
