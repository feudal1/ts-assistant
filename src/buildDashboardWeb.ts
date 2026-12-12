import { getChatProxyOrigin } from "./chatProxyUrl";

export const BUILD_DASHBOARD_URL = "http://127.0.0.1:8818";

export function buildDashboardIframeUrl(): string {
  return `${getChatProxyOrigin()}/build-dashboard-proxy/`;
}

export type BuildDashboardResult = {
  ok: boolean;
  message: string;
  url?: string;
  started?: boolean;
};

export async function ensureBuildDashboard(): Promise<BuildDashboardResult> {
  let data: BuildDashboardResult;
  try {
    const res = await fetch(`${getChatProxyOrigin()}/api/build-dashboard`, {
      method: "POST",
      signal: AbortSignal.timeout(35_000),
    });
    data = (await res.json()) as BuildDashboardResult;
    if (!res.ok && data.ok !== false) {
      data = { ok: false, message: `打开 Build 会话总览失败：HTTP ${res.status}。` };
    }
  } catch (err) {
    return {
      ok: false,
      message: `无法连接工作助手接口：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!data.ok) {
    return { ok: false, message: data.message || "打开 Build 会话总览失败" };
  }
  return { ...data, url: data.url || BUILD_DASHBOARD_URL };
}