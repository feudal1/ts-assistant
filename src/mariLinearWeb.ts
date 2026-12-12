import { getChatProxyOrigin } from "./chatProxyUrl";
import { getElectronApi } from "./electronApi";

/** 打开地址跟随当前访问主机：组网/局域网设备拿到的 127.0.0.1 指向设备自己。 */
function mariLinearOpenUrl(): string {
  const host = typeof window !== "undefined" && window.location.hostname;
  return `http://${host || "127.0.0.1"}:8899`;
}
/** 固定标签页名，每次点开都用同一个换声网课标签页 */
const MARI_LINEAR_WINDOW_NAME = "mari_linear_web";

export type MariLinearWebResult = {
  ok: boolean;
  message: string;
  url?: string;
  started?: boolean;
  /** false = 浏览器拦截了自动打开，需要用户手动点链接 */
  opened?: boolean;
};

/** 8899 未响应时由 chat-proxy 拉起 media/linear_algebra_mari/server.mjs，就绪后用系统浏览器打开。 */
export async function openMariLinearWeb(): Promise<MariLinearWebResult> {
  let data: MariLinearWebResult;
  try {
    const res = await fetch(`${getChatProxyOrigin()}/api/mari-linear-web`, {
      method: "POST",
      signal: AbortSignal.timeout(45_000),
    });
    data = (await res.json()) as MariLinearWebResult;
    if (!res.ok && data.ok !== false) {
      data = { ok: false, message: `打开换声网课失败：HTTP ${res.status}。` };
    }
  } catch (err) {
    return {
      ok: false,
      message: `无法连接工作助手接口：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!data.ok) {
    return { ok: false, message: data.message || "打开换声网课失败" };
  }
  const url = mariLinearOpenUrl();
  const api = getElectronApi();
  if (api?.openExternalUrl) {
    void api.openExternalUrl(url);
    return { ...data, url, opened: true };
  }
  const win = window.open(url, MARI_LINEAR_WINDOW_NAME, "noopener,noreferrer");
  if (!win) {
    return { ...data, url, opened: false, message: "浏览器拦截了自动打开，请点下面的链接：" };
  }
  return { ...data, url, opened: true };
}
