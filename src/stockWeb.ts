import { getChatProxyOrigin } from "./chatProxyUrl";
import { getElectronApi } from "./electronApi";

export const STOCK_WEB_URL = "http://localhost:5174";
/** 固定标签页名：每次点菜单都导航同一个股票标签页。 */
const STOCK_WINDOW_NAME = "stock_web";

export type StockWebResult = {
  ok: boolean;
  message: string;
  url?: string;
  started?: boolean;
  /** false = 浏览器拦截了自动打开，界面需给出手动链接。 */
  opened?: boolean;
};

/** 5174 未响应时由 chat-proxy 拉起 stock-sim-qqbot/web 的 vite，就绪后用系统浏览器打开。 */
export async function openStockWeb(): Promise<StockWebResult> {
  let data: StockWebResult;
  try {
    const res = await fetch(`${getChatProxyOrigin()}/api/stock-web`, { method: "POST" });
    data = (await res.json()) as StockWebResult;
    if (!res.ok && data.ok !== false) {
      data = { ok: false, message: `启动股票模拟失败（HTTP ${res.status}）` };
    }
  } catch (err) {
    return {
      ok: false,
      message: `无法连接工作助手接口：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!data.ok) {
    return { ok: false, message: data.message || "启动股票模拟失败" };
  }
  const url = data.url || STOCK_WEB_URL;
  const api = getElectronApi();
  if (api?.openExternalUrl) {
    void api.openExternalUrl(url);
    return { ...data, url, opened: true };
  }
  const win = window.open(url, STOCK_WINDOW_NAME, "noopener,noreferrer");
  if (!win) {
    return { ...data, url, opened: false, message: "浏览器拦截了自动打开，请点下面的链接：" };
  }
  return { ...data, url, opened: true };
}
