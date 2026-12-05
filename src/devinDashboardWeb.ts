import { getChatProxyOrigin } from "./chatProxyUrl";

export const DEVIN_DASHBOARD_URL = "http://127.0.0.1:8817";

/** iframe 走 chat-proxy 反代：远程/组网打开时不会误连访客设备自己的 127.0.0.1。 */
export function devinDashboardIframeUrl(): string {
  return `${getChatProxyOrigin()}/devin-dashboard-proxy/`;
}

export function devinDashboardServicesIframeUrl(): string {
  return `${getChatProxyOrigin()}/devin-dashboard-proxy/#services`;
}

export type DevinDashboardResult = {
  ok: boolean;
  message: string;
  url?: string;
  started?: boolean;
};

/** 8817 未响应时由 chat-proxy 拉起 devin-dashboard/server.mjs。 */
export async function ensureDevinDashboard(): Promise<DevinDashboardResult> {
  let data: DevinDashboardResult;
  try {
    const res = await fetch(`${getChatProxyOrigin()}/api/devin-dashboard`, {
      method: "POST",
      signal: AbortSignal.timeout(35_000),
    });
    data = (await res.json()) as DevinDashboardResult;
    if (!res.ok && data.ok !== false) {
      data = { ok: false, message: `打开 Devin 会话总览失败：HTTP ${res.status}。` };
    }
  } catch (err) {
    return {
      ok: false,
      message: `无法连接工作助手接口：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!data.ok) {
    return { ok: false, message: data.message || "打开 Devin 会话总览失败" };
  }
  return { ...data, url: data.url || DEVIN_DASHBOARD_URL };
}
