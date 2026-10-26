import { getChatProxyOrigin } from "./chatProxyUrl";
import { openUrlInDefaultBrowser } from "./electronApi";

export const DSH_WEB_URL = "http://127.0.0.1:3080";

export type DshWebResult = {
  ok: boolean;
  message: string;
  url?: string;
  started?: boolean;
};

/** 3080 未响应时由 chat-proxy 拉起 dsh web，就绪后用系统浏览器打开。 */
export async function openDshWeb(): Promise<DshWebResult> {
  let data: DshWebResult;
  try {
    const res = await fetch(`${getChatProxyOrigin()}/api/dsh-web`, { method: "POST" });
    data = (await res.json()) as DshWebResult;
    if (!res.ok && data.ok !== false) {
      data = { ok: false, message: `启动 DeepSeek Harness 失败（HTTP ${res.status}）` };
    }
  } catch (err) {
    return {
      ok: false,
      message: `无法连接工作助手接口：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!data.ok) {
    return { ok: false, message: data.message || "启动 DeepSeek Harness 失败" };
  }
  openUrlInDefaultBrowser(data.url || DSH_WEB_URL);
  return data;
}
