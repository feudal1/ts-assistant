/** 股票页「经验记录」：买股票经验一条条存仓库 `src/stock/experience.json`（git 管理），经 chat-proxy `/api/stock-experience` 读写。 */

export type StockExperienceItem = {
  id: string;
  date: string;
  title: string;
  content: string;
  tags: string[];
};

type StockExperiencePayload = {
  success?: boolean;
  message?: string;
  items?: StockExperienceItem[];
};

/** 本地时区的今天，YYYY-MM-DD（toISOString 是 UTC，晚上会差一天）。 */
export function todayLocalDate(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** 读经验列表。接口挂了返回 error，由页面提示。 */
export async function fetchStockExperience(): Promise<{ items: StockExperienceItem[]; error: string }> {
  try {
    const resp = await fetch("/api/stock-experience");
    const body = (await resp.json()) as StockExperiencePayload;
    if (!resp.ok || !body.success) throw new Error(body.message || `接口返回 ${resp.status}`);
    return { items: Array.isArray(body.items) ? body.items : [], error: "" };
  } catch (err) {
    return { items: [], error: err instanceof Error ? err.message : "经验记录加载失败" };
  }
}

/** 全量保存经验列表（页面增/删后整体 PUT）。返回空串=成功。 */
export async function putStockExperience(items: StockExperienceItem[]): Promise<string> {
  try {
    const resp = await fetch("/api/stock-experience", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
    });
    const body = (await resp.json()) as StockExperiencePayload;
    if (!resp.ok || !body.success) throw new Error(body.message || `接口返回 ${resp.status}`);
    return "";
  } catch (err) {
    return err instanceof Error ? err.message : "经验记录保存失败";
  }
}
