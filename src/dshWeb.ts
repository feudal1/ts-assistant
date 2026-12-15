import { getChatProxyOrigin } from "./chatProxyUrl";
import { getElectronApi } from "./electronApi";

export const DSH_WEB_URL = "http://127.0.0.1:3080";
/** 固定标签页名：每次点菜单都导航同一个 dsh 标签页，旧 401 标签页不会再冒充结果。 */
const DSH_WINDOW_NAME = "dsh_web";

export type DshWebResult = {
  ok: boolean;
  message: string;
  url?: string;
  started?: boolean;
  /** false = 浏览器拦截了自动打开，界面需给出手动链接。 */
  opened?: boolean;
};

/**
 * dsh 地址改用与当前页面相同的主机名：桌面在 127.0.0.1/localhost 互认（Strict 会话 cookie 才能落地），
 * 手机/平板走局域网打开工作助手时（如 http://192.168.1.230:5173）也不能把 127.0.0.1 丢给访客设备。
 * 3080 反代已对局域网地址放行（见 server/dshWebGateway.mjs）。
 */
function preferPageHostUrl(raw: string): string {
  try {
    const url = new URL(raw);
    const pageHost = window.location.hostname;
    const isLoopback = (h: string) => h === "localhost" || h === "127.0.0.1" || h === "[::1]";
    if (pageHost && isLoopback(url.hostname) && pageHost !== url.hostname) {
      url.hostname = pageHost;
    }
    return url.href;
  } catch {
    return raw;
  }
}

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
  const url = preferPageHostUrl(data.url || DSH_WEB_URL);
  const api = getElectronApi();
  if (api?.openExternalUrl) {
    void api.openExternalUrl(url);
    return { ...data, url, opened: true };
  }
  // 不能带 noopener：带了 window.open 永远返回 null，会被误判成「浏览器拦截」（其实已经打开）。
  const win = window.open(url, DSH_WINDOW_NAME);
  if (win) {
    try {
      win.opener = null;
    } catch {
      /* 跨源时个别浏览器不允许赋值，忽略 */
    }
  }
  if (!win) {
    return { ...data, url, opened: false, message: "浏览器拦截了自动打开，请点下面的链接：" };
  }
  return { ...data, url, opened: true };
}
