/**
 * Cursor 套餐用量：读本机 Cursor 登录态 + DashboardService GetCurrentPeriodUsage。
 * 任务栏展示的百分比与 IDE/账单里的「included total usage」对齐（autoModel 文案），
 * 不用 remaining/limit 美分（那是另一套「included usage」口径，往往会大很多）。
 */
import { humanizeCursorApiFailure, postCursorApi } from "./cursorSessionAuth.mjs";

const USAGE_URL =
  "https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage";

/** @param {string | undefined} text */
function parsePercentFromMessage(text) {
  if (!text) return null;
  const m = /(\d+(?:\.\d+)?)\s*%/.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n * 10) / 10));
}

/**
 * 与 Cursor 设置里 Usage summary / 账单「total usage」一致：优先 auto 模型汇总文案。
 * @param {Record<string, unknown>} data
 */
export function pickBillingUsedPercent(data) {
  const auto = parsePercentFromMessage(
    typeof data.autoModelSelectedDisplayMessage === "string"
      ? data.autoModelSelectedDisplayMessage
      : "",
  );
  if (auto != null) return auto;
  const api = parsePercentFromMessage(
    typeof data.namedModelSelectedDisplayMessage === "string"
      ? data.namedModelSelectedDisplayMessage
      : "",
  );
  if (api != null) return api;
  const included = parsePercentFromMessage(
    typeof data.displayMessage === "string" ? data.displayMessage : "",
  );
  if (included != null) return included;
  const plan = /** @type {Record<string, unknown>} */ (data.planUsage || {});
  const total = Number(plan.totalPercentUsed);
  if (Number.isFinite(total) && total >= 0 && total <= 1) {
    return Math.round(total * 1000) / 10;
  }
  return null;
}

let cache = /** @type {{ at: number; body: object } | null} */ (null);
const CACHE_MS = 45_000;

/**
 * @returns {Promise<{ ok: boolean; percent: number; remainingPercent: number; usedUsd?: number; limitUsd?: number; tip: string; error?: string }>}
 */
export async function getCursorQuotaForTaskbar() {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS) {
    return cache.body;
  }

  try {
    const res = await postCursorApi(USAGE_URL, "{}", {
      userAgent: "ts-assistant-taskbar/1.0",
    });
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(await humanizeCursorApiFailure(res.status, detail));
    }
    const data = await res.json();
    let used = pickBillingUsedPercent(data);
    if (used == null) used = 0;
    const remaining = Math.max(0, Math.min(100, Math.round((100 - used) * 10) / 10));

    const plan = data.planUsage || {};
    const limitCents = Number(plan.limit) || 0;
    const spendCents = Number(plan.totalSpend) || 0;

    const tipParts = [
      `Cursor 额度已用 ${used}%（剩余 ${remaining}%）`,
      limitCents > 0
        ? `本期消费约 $${(spendCents / 100).toFixed(2)} / $${(limitCents / 100).toFixed(2)}（美分口径，与上方 % 可能不同）`
        : "",
      typeof data.autoModelSelectedDisplayMessage === "string"
        ? data.autoModelSelectedDisplayMessage
        : "",
    ].filter(Boolean);

    const body = {
      ok: true,
      percent: used,
      remainingPercent: remaining,
      usedUsd: limitCents > 0 ? Math.round(spendCents) / 100 : undefined,
      limitUsd: limitCents > 0 ? Math.round(limitCents) / 100 : undefined,
      tip: tipParts.join(" · "),
    };
    cache = { at: now, body };
    return body;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      percent: 0,
      remainingPercent: 100,
      tip: "Cursor 额度",
      error: message,
    };
  }
}