import { readAppCache, writeAppCache } from "./appLocalCache";
import { getElectronApi, isDetachedRenderer } from "./electronApi";

export const YESTERDAY_REVIEW_DAILY_POPUP_KEY = "yesterday_review_daily_popup_last_date_v1";
export const YESTERDAY_REVIEW_DAILY_POPUP_ENABLED_KEY = "yesterday_review_daily_popup_enabled_v1";

function localDateKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** 主窗口每日首次启动：打开「昨日复盘」页（Electron 独立窗口 / 浏览器切 tab） */
export async function consumeYesterdayReviewDailyPopupAction(): Promise<
  "detached" | "tab" | null
> {
  if (isDetachedRenderer()) {
    return null;
  }

  const enabled = await readAppCache(YESTERDAY_REVIEW_DAILY_POPUP_ENABLED_KEY);
  if (enabled !== "1") {
    return null;
  }

  const today = localDateKey();
  const last = await readAppCache(YESTERDAY_REVIEW_DAILY_POPUP_KEY);
  if (last === today) {
    return null;
  }

  await writeAppCache(YESTERDAY_REVIEW_DAILY_POPUP_KEY, today);
  return getElectronApi() ? "detached" : "tab";
}
