import { getChatProxyOrigin } from "./chatProxyUrl";

export const OPENCODE_DASHBOARD_URL = "http://127.0.0.1:8819";

export function opencodeDashboardIframeUrl(): string {
  return `${getChatProxyOrigin()}/opencode-dashboard-proxy/`;
}

export type OpenCodeDashboardResult = {
  ok: boolean;
  message: string;
  url?: string;
  started?: boolean;
};

export async function ensureOpenCodeDashboard(): Promise<OpenCodeDashboardResult> {
  let data: OpenCodeDashboardResult;
  try {
    const res = await fetch(`${getChatProxyOrigin()}/api/opencode-dashboard`, {
      method: "POST",
      signal: AbortSignal.timeout(35_000),
    });
    data = (await res.json()) as OpenCodeDashboardResult;
    if (!res.ok && data.ok !== false) {
      data = { ok: false, message: `打开 OpenCode 会话总览失败：HTTP ${res.status}。` };
    }
  } catch (err) {
    return {
      ok: false,
      message: `无法连接工作助手接口：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!data.ok) {
    return { ok: false, message: data.message || "打开 OpenCode 会话总览失败" };
  }
  return { ...data, url: data.url || OPENCODE_DASHBOARD_URL };
}
