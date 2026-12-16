/**
 * dsh-opencode-usage — host 半（Node 侧）。
 *
 * 在 DSH Web 的 webServer 上挂同源只读接口 `GET /api/opencode-go-usage`，
 * 由服务器进程读本机 OpenCode 登录态并请求官方用量接口，浏览器拿不到 Key：
 *   - Key 来源：env OPENCODE_GO_API_KEY → `$OPENCODE_DATA_DIR/auth.json` 的
 *     `opencode-go.key`（默认 `~/.local/share/opencode/auth.json`）
 *   - 上游：`https://opencode.ai/zen/go/v1/usage`（OpenCode Go 套餐）
 *   - percent 是**已用**百分比，这里换算成 remainingPercent 给页面显示
 *   - 45 秒内存缓存；失败返回 { ok:false, error } 而不是抛错
 */
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const name = "dsh-opencode-usage";
export const inject = ["webServer"];

const DATA_ROOT =
  process.env.OPENCODE_DATA_DIR || path.join(os.homedir(), ".local", "share", "opencode");
const AUTH_PATH = path.join(DATA_ROOT, "auth.json");
const GO_USAGE_URL =
  process.env.OPENCODE_GO_USAGE_URL || "https://opencode.ai/zen/go/v1/usage";
const USAGE_TTL_MS = Number(process.env.OPENCODE_GO_USAGE_TTL_MS || 45_000);
const ROUTE_PATH = "/api/opencode-go-usage";

const cache = { at: 0, body: null, loading: null };

function normalizeMeter(meter, label) {
  const used = Math.max(0, Math.min(100, Number(meter?.percent) || 0));
  const limited = Boolean(meter?.limited) || meter?.status === "rate-limited";
  let resetsAt = 0;
  if (typeof meter?.resetsAt === "number") resetsAt = meter.resetsAt;
  else if (typeof meter?.resetsAt === "string") resetsAt = Date.parse(meter.resetsAt) || 0;
  return {
    label,
    usedPercent: Math.round(used * 10) / 10,
    remainingPercent: Math.max(0, Math.round((100 - used) * 10) / 10),
    limited,
    resetsAt,
  };
}

async function readGoKey() {
  const envKey = (process.env.OPENCODE_GO_API_KEY || "").trim();
  if (envKey) return envKey;
  try {
    const raw = JSON.parse(await readFile(AUTH_PATH, "utf8"));
    return String(raw?.["opencode-go"]?.key || "").trim();
  } catch {
    return "";
  }
}

async function loadUsage() {
  const now = Date.now();
  if (cache.body && now - cache.at < USAGE_TTL_MS) return cache.body;
  if (cache.loading) return cache.loading;
  cache.loading = (async () => {
    let body;
    try {
      const key = await readGoKey();
      if (!key) {
        body = {
          ok: false,
          error:
            "未找到 OpenCode Go 登录态（auth.json 的 opencode-go.key 或 OPENCODE_GO_API_KEY）",
          fetchedAt: now,
        };
      } else {
        const response = await fetch(GO_USAGE_URL, {
          signal: AbortSignal.timeout(15_000),
          headers: {
            authorization: `Bearer ${key}`,
            accept: "application/json",
            "user-agent": "dsh-opencode-usage/1.0",
          },
        });
        if (!response.ok) throw new Error(`OpenCode Go 用量接口 HTTP ${response.status}`);
        const data = await response.json();
        const usage = data?.usage || {};
        body = {
          ok: true,
          source: "opencode-go",
          meters: {
            rolling: normalizeMeter(usage.rolling, "5小时"),
            weekly: normalizeMeter(usage.weekly, "本周"),
            monthly: normalizeMeter(usage.monthly, "本月"),
          },
          fetchedAt: now,
        };
      }
    } catch (error) {
      body = {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        fetchedAt: now,
      };
    }
    cache.at = Date.now();
    cache.body = body;
    return body;
  })().finally(() => {
    cache.loading = null;
  });
  return cache.loading;
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(payload));
}

export function apply(ctx) {
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: "exact",
        path: ROUTE_PATH,
        handler: async (req, res) => {
          if (req.method !== "GET" && req.method !== "HEAD") {
            sendJson(res, 405, { ok: false, error: "仅支持 GET" });
            return;
          }
          sendJson(res, 200, await loadUsage());
        },
      }),
    "opencode-usage: usage route",
  );
}
