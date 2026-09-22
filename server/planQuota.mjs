import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

function fail(error) {
  return { ok: false, error };
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function formatReset(ms) {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function dateOnly(value) {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value || ""));
  return match ? match[1] : "";
}

function daysUntil(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return null;
  const target = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

function localDateFromMs(ms) {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function asNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

async function readCursorToken() {
  const { DatabaseSync } = await import("node:sqlite");
  const dbPath = path.join(
    process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"),
    "Cursor",
    "User",
    "globalStorage",
    "state.vscdb",
  );
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const row = db.prepare("SELECT value FROM ItemTable WHERE key = ?").get("cursorAuth/accessToken");
    const raw = row?.value;
    const token = Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw ?? "");
    if (!token) throw new Error("empty");
    return token;
  } finally {
    db.close();
  }
}

async function cursorPost(token, method) {
  const res = await fetch(`https://api2.cursor.sh/aiserver.v1.DashboardService/${method}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "Connect-Protocol-Version": "1",
    },
    body: "{}",
    signal: AbortSignal.timeout(12_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Cursor ${method} HTTP ${res.status}`);
  return JSON.parse(text);
}

async function queryCursor() {
  let token = "";
  try {
    token = await readCursorToken();
  } catch {
    return fail("读不到 Cursor 登录态");
  }
  try {
    const [usage, plan] = await Promise.all([
      cursorPost(token, "GetCurrentPeriodUsage"),
      cursorPost(token, "GetPlanInfo"),
    ]);
    const planUsage = usage?.planUsage ?? {};
    const remainingCents = asNumber(planUsage.remaining);
    const limitCents = asNumber(planUsage.limit);
    const totalPercentUsed = asNumber(planUsage.totalPercentUsed);
    const planName = String(plan?.planInfo?.planName || "Pro");
    const endMs = Number(plan?.planInfo?.billingCycleEnd || usage?.billingCycleEnd || 0);
    const renewalDate = localDateFromMs(endMs);
    const usedCents =
      remainingCents != null && limitCents != null ? Math.max(0, limitCents - remainingCents) : null;
    const packageLeft =
      totalPercentUsed == null
        ? ""
        : String(Math.max(0, Math.min(100, Math.round(100 - totalPercentUsed))));
    const hintParts = [];
    if (packageLeft) hintParts.push(`包含用量剩余 ${packageLeft}%`);
    if (usedCents != null && limitCents != null) {
      hintParts.push(`金额已用 ${(usedCents / 100).toFixed(2)} / ${(limitCents / 100).toFixed(2)} 美元`);
    }
    if (renewalDate) hintParts.push(`本周期至 ${renewalDate}`);
    hintParts.push("没有单独的日额度或周额度");
    return {
      ok: true,
      plan: planName.toLowerCase().startsWith("cursor") ? planName : `Cursor ${planName}`,
      renewalDate,
      packageLeft,
      packageUnit: packageLeft ? "%" : "",
      dailyLeft: "",
      dailyUnit: "",
      weeklyLeft: "",
      weeklyUnit: "",
      hint: hintParts.join("，"),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/timeout|fetch failed|ENOTFOUND|ECONN/i.test(message)) return fail("连不上 Cursor 用量接口");
    return fail("Cursor 用量查询失败");
  }
}

async function readGlmKey() {
  const configPath = path.join(os.homedir(), ".zcode", "v2", "config.json");
  const config = JSON.parse(await readFile(configPath, "utf8"));
  const key = config?.provider?.["builtin:bigmodel-coding-plan"]?.options?.apiKey;
  if (typeof key !== "string" || !key.trim()) throw new Error("empty");
  return key.trim();
}

function glmWindow(limits, unit, number) {
  return (limits || []).find(
    (row) =>
      String(row?.type || "").toUpperCase() === "CREDIT_LIMIT" &&
      Number(row.unit) === unit &&
      Number(row.number) === number,
  );
}

function creditRemaining(row) {
  const remaining = asNumber(row?.remaining);
  if (remaining == null) return "";
  return String(Math.max(0, Math.round(remaining)));
}

async function queryGlm() {
  let key = "";
  try {
    key = await readGlmKey();
  } catch {
    return fail("未找到 GLM Coding Plan 密钥");
  }
  const headers = { Authorization: `Bearer ${key}`, Accept: "application/json" };
  try {
    const [quotaRes, subRes] = await Promise.all([
      fetch("https://open.bigmodel.cn/api/monitor/usage/quota/limit", {
        headers,
        signal: AbortSignal.timeout(12_000),
      }),
      fetch("https://open.bigmodel.cn/api/biz/subscription/list", {
        headers,
        signal: AbortSignal.timeout(12_000),
      }),
    ]);
    const quota = await quotaRes.json();
    const subs = await subRes.json();
    if (!quotaRes.ok || quota?.success === false) return fail("GLM 额度接口失败");
    const limits = quota?.data?.limits;
    const level = String(quota?.data?.level || "");
    const fiveHour = glmWindow(limits, 3, 5);
    const weekly = glmWindow(limits, 6, 1);
    const list = Array.isArray(subs?.data) ? subs.data : [];
    const current =
      list.find((row) => row?.inCurrentPeriod && String(row?.status) === "VALID") ||
      list.find((row) => String(row?.status) === "VALID") ||
      null;
    const productName = String(current?.productName || "").trim();
    const plan = productName || (level ? `GLM Coding ${level}` : "GLM Coding");
    const renewalDate = dateOnly(current?.nextRenewTime);
    const days = renewalDate ? daysUntil(renewalDate) : null;
    const resetMs = Number(weekly?.nextResetTime || 0);
    const hintParts = [];
    if (resetMs) hintParts.push(`周积分 ${formatReset(resetMs)} 重置`);
    hintParts.push("日余量是 5 小时积分窗口");
    if (current && Number(current.autoRenew) === 0) hintParts.push("自动续费关闭");
    return {
      ok: true,
      plan,
      renewalDate,
      packageLeft: days == null ? "" : String(days),
      packageUnit: "天",
      dailyLeft: creditRemaining(fiveHour),
      dailyUnit: "5小时",
      weeklyLeft: creditRemaining(weekly),
      weeklyUnit: "积分",
      hint: hintParts.join("，"),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/timeout|fetch failed|ENOTFOUND|ECONN/i.test(message)) return fail("连不上智谱额度接口");
    return fail("GLM 用量查询失败");
  }
}

function windowSeconds(row) {
  return Number(row?.limit_window_seconds ?? row?.limitWindowSeconds ?? row?.window_seconds ?? 0);
}

function windowRemaining(row) {
  if (!row || typeof row !== "object") return "";
  const used = asNumber(row.used_percent ?? row.usedPercent);
  if (used == null) return "";
  return String(Math.max(0, Math.round(100 - used)));
}

function windowResetHint(row, label) {
  const resetAt = Number(row?.reset_at ?? row?.resetAt ?? 0);
  if (!resetAt) return "";
  const ms = resetAt > 1e12 ? resetAt : resetAt * 1000;
  return `${label} ${formatReset(ms)} 重置`;
}

async function queryGpt() {
  let token = "";
  let accountId = "";
  try {
    const auth = JSON.parse(await readFile(path.join(os.homedir(), ".codex", "auth.json"), "utf8"));
    token = String(auth?.tokens?.access_token || "");
    accountId = String(auth?.tokens?.account_id || "");
  } catch {
    return fail("未找到 GPT 登录态");
  }
  if (!token) return fail("未找到 GPT 登录态");
  try {
    let res = null;
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        res = await fetch("https://chatgpt.com/backend-api/wham/usage", {
          headers: {
            Authorization: `Bearer ${token}`,
            "ChatGPT-Account-Id": accountId,
            Accept: "application/json",
          },
          signal: AbortSignal.timeout(15_000),
        });
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
      }
    }
    if (!res) throw lastError;
    const text = await res.text();
    if (res.status === 401 || res.status === 403) return fail("GPT 登录已过期");
    if (!res.ok) return fail(`GPT 用量接口 HTTP ${res.status}`);
    const data = JSON.parse(text);
    const planType = String(data.plan_type || data.planType || "").trim();
    const rate = data.rate_limit || data.rateLimit || {};
    const windows = [rate.primary_window || rate.primaryWindow, rate.secondary_window || rate.secondaryWindow]
      .filter((row) => row && typeof row === "object")
      .map((row) => ({ row, seconds: windowSeconds(row) }))
      .sort((a, b) => a.seconds - b.seconds);
    const daily = windows.find((item) => item.seconds > 0 && item.seconds <= 86_400 * 2) || windows[0];
    const weekly = windows.find((item) => item.seconds >= 86_400 * 6) || (windows.length > 1 ? windows.at(-1) : null);
    const credits = data?.credits?.has_credits === true ? asNumber(data.credits.balance) : null;
    const hintParts = ["日/周数字是剩余百分比"];
    if (daily?.row) hintParts.push(windowResetHint(daily.row, "短窗"));
    if (weekly?.row && weekly !== daily) hintParts.push(windowResetHint(weekly.row, "周"));
    return {
      ok: true,
      plan: planType ? `ChatGPT ${planType}` : "ChatGPT",
      renewalDate: "",
      packageLeft: credits == null ? "" : String(Math.round(credits)),
      packageUnit: credits == null ? "" : "积分",
      dailyLeft: windowRemaining(daily?.row),
      dailyUnit: daily?.row ? "%" : "",
      weeklyLeft: weekly && weekly !== daily ? windowRemaining(weekly.row) : "",
      weeklyUnit: weekly && weekly !== daily ? "%" : "",
      hint: hintParts.filter(Boolean).join("，"),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/timeout|aborted|fetch failed|ENOTFOUND|ECONN/i.test(message)) return fail("连不上 ChatGPT 用量接口");
    return fail("GPT 用量查询失败");
  }
}

export async function queryPlanQuotas() {
  const [glm, cursor, gpt] = await Promise.all([queryGlm(), queryCursor(), queryGpt()]);
  return { ok: true, glm, cursor, gpt };
}
