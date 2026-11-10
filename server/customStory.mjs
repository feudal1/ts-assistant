/**
 * 自定义剧情对话：OpenAI 兼容聊天转发（无静态页，页面是 ts-assistant 的 React 页签）。
 *
 * - GET  /api/story/status —— 生效模型/接口是否可用（不返回密钥）
 * - POST /api/story/chat   —— {messages, stream, temperature, ...} → 上游 /chat/completions，透传 SSE
 * - GET/PUT /api/story/store —— 剧情库落盘 C:\\my_data\\custom_story\\store.json（避开浏览器 localStorage 配额）
 *
 * 模型选择走「模型设置」的 story 节（/api/model-settings，页面下拉直接改）：
 * - default        → 与日奈页共用 ~/.config/hina-story/ai.json（密钥不出本进程）
 * - default:model  → 同一接口钉死模型名
 * - ollama:model   → 本地 Ollama（OpenAI 兼容）
 * - lmstudio:model → 本地 LM Studio（OpenAI 兼容，地址在「模型设置」页配）
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import {
  getLmstudioBase,
  getOllamaBase,
  lmstudioChatUrl,
  ollamaChatUrl,
  resolveSelection,
} from "./modelSettings.mjs";

const CONFIG_PATH = (
  process.env.HINA_AI_CONFIG ||
  path.join(process.env.HOME || process.env.USERPROFILE || "", ".config", "hina-story", "ai.json")
).trim();
const MAX_BODY = 4 * 1024 * 1024;
const PASS_KEYS = [
  "messages",
  "stream",
  "temperature",
  "top_p",
  "max_tokens",
  "presence_penalty",
  "frequency_penalty",
  "stop",
];
const LOCAL_PROVIDERS = new Set(["ollama", "lmstudio"]);

function corsHeaders(extra) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    ...extra,
  };
}

function sendJson(res, status, obj) {
  const data = Buffer.from(JSON.stringify(obj), "utf8");
  res.writeHead(status, corsHeaders({
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(data.length),
    "Cache-Control": "no-store",
  }));
  res.end(data);
}

function sendErr(res, status, msg) {
  sendJson(res, status, { error: { message: msg, type: "proxy_error" } });
}

async function loadConfig() {
  const raw = await fs.readFile(CONFIG_PATH, "utf8");
  const cfg = JSON.parse(raw);
  const base = String(cfg.baseUrl || cfg.base_url || "").trim();
  const key = String(cfg.apiKey || cfg.api_key || "").trim();
  const model = String(cfg.model || "").trim();
  if (!base || !key) throw new Error("ai.json 缺少 baseUrl 或 apiKey");
  return { base, key, model };
}

/** 「模型设置」里剧情页的当前选择；全默认时 null */
async function currentSelection() {
  try {
    return await resolveSelection("story");
  } catch {
    return null;
  }
}

/** 本地供应商的 chat 端点与基地址（ollama / lmstudio 共用 OpenAI 兼容协议） */
async function localTarget(provider) {
  if (provider === "lmstudio") {
    const base = await getLmstudioBase();
    return { base, url: lmstudioChatUrl(base), label: "lmstudio" };
  }
  const base = await getOllamaBase();
  return { base, url: ollamaChatUrl(base), label: "ollama" };
}

/** 生效模型的可读文本：ollama:xxx / lmstudio:xxx / 钉住的模型名 / ai.json 默认模型 */
async function effectiveModel(cfgModel) {
  const sel = await currentSelection();
  if (sel && LOCAL_PROVIDERS.has(sel.provider)) return `${sel.provider}:${sel.model}`;
  return sel?.model || cfgModel || "";
}

async function handleStatus(res) {
  let cfg = null;
  try {
    cfg = await loadConfig();
  } catch (e) {
    if (!(e && (e.code === "ENOENT" || e.message?.includes("ENOENT")))) {
      cfg = { loadError: e instanceof Error ? e.message : String(e) };
    }
  }
  const sel = await currentSelection();
  const model = await effectiveModel(cfg?.model || "");
  if (sel && LOCAL_PROVIDERS.has(sel.provider) && model) {
    let host = "";
    try {
      const t = await localTarget(sel.provider);
      host = new URL(t.base).hostname || "";
    } catch {
      host = "";
    }
    sendJson(res, 200, { configured: true, model, host });
    return;
  }
  if (cfg?.base && cfg?.key) {
    let host = "";
    try {
      host = new URL(cfg.base).hostname || "";
    } catch {
      host = "";
    }
    sendJson(res, 200, { configured: true, model, host });
    return;
  }
  sendJson(res, 200, {
    configured: false,
    reason: cfg?.loadError || "未找到本地配置文件（可在「模型设置」页选本地 Ollama / LM Studio 模型）",
  });
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error("body too large"), { code: "TOO_LARGE" }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function handleChat(req, res) {
  let raw;
  try {
    raw = await readBody(req, MAX_BODY);
  } catch (e) {
    if (e && e.code === "TOO_LARGE") return sendErr(res, 400, "请求体为空或过大");
    return sendErr(res, 400, "读取请求体失败");
  }
  if (!raw.length) return sendErr(res, 400, "请求体为空或过大");

  let body;
  try {
    body = JSON.parse(raw.toString("utf8"));
  } catch {
    return sendErr(res, 400, "请求体不是有效的 JSON");
  }
  if (!body || typeof body !== "object" || !Array.isArray(body.messages)) {
    return sendErr(res, 400, "缺少 messages 数组");
  }

  const sel = await currentSelection();
  let targetUrl;
  let payload = {};
  for (const k of PASS_KEYS) {
    if (k in body) payload[k] = body[k];
  }
  let authKey;
  if (sel && LOCAL_PROVIDERS.has(sel.provider)) {
    payload.model = sel.model;
    // 本地思考型模型会把 max_tokens 烧在 reasoning 上导致正文为空；前端默认按云端习惯
    // 给的额度对本地模型不够，抬个下限（不思考的模型 max_tokens 只是封顶不受影响）。
    payload.max_tokens = Math.max(Number(payload.max_tokens) || 0, 6000);
    authKey = "local"; // 本地服务不校验，占位保持头格式统一
    try {
      const t = await localTarget(sel.provider);
      targetUrl = new URL(t.url);
    } catch {
      return sendErr(res, 500, "模型设置里的本地服务地址无效");
    }
  } else {
    let cfg;
    try {
      cfg = await loadConfig();
    } catch (e) {
      if (e && (e.code === "ENOENT" || String(e.message || "").includes("ENOENT"))) {
        return sendErr(res, 500, "服务器上未找到 AI 配置文件（~/.config/hina-story/ai.json）");
      }
      return sendErr(res, 500, `AI 配置读取失败：${e instanceof Error ? e.message : String(e)}`);
    }
    payload.model = sel?.model || cfg.model || body.model || "";
    if (!payload.model) return sendErr(res, 500, "AI 配置中没有 model 字段");
    authKey = cfg.key;
    try {
      targetUrl = new URL(cfg.base.replace(/\/+$/, "") + "/chat/completions");
    } catch {
      return sendErr(res, 500, "AI 配置 baseUrl 无效");
    }
  }
  const stream = Boolean(payload.stream);

  const isHttps = targetUrl.protocol === "https:";
  const requestFn = isHttps ? httpsRequest : httpRequest;
  const bodyBuf = Buffer.from(JSON.stringify(payload), "utf8");
  console.log(`[story/chat] model=${payload.model} stream=${Boolean(payload.stream)} messages=${Array.isArray(payload.messages) ? payload.messages.length : 0} bytes=${bodyBuf.length} -> ${targetUrl}`);

  await new Promise((resolve) => {
    const upstream = requestFn(
      {
        protocol: targetUrl.protocol,
        hostname: targetUrl.hostname,
        port: targetUrl.port || (isHttps ? 443 : 80),
        path: targetUrl.pathname + targetUrl.search,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: stream ? "text/event-stream" : "application/json",
          Authorization: `Bearer ${authKey}`,
          "User-Agent": "CustomStory-Proxy/1.0",
          "Content-Length": String(bodyBuf.length),
        },
        timeout: 180_000,
      },
      (resp) => {
        const ctype =
          resp.headers["content-type"] ||
          (stream ? "text/event-stream" : "application/json");
        console.log(`[story/chat] upstream status=${resp.statusCode}`);
        res.writeHead(resp.statusCode || 502, corsHeaders({
          "Content-Type": ctype,
          "Cache-Control": "no-store",
          "X-Accel-Buffering": "no",
          Connection: "close",
        }));
        resp.on("error", () => {
          try {
            res.end();
          } catch {
            /* ignore */
          }
          resolve();
        });
        resp.on("end", resolve);
        resp.pipe(res);
        res.on("close", () => {
          try {
            resp.destroy();
          } catch {
            /* ignore */
          }
        });
      },
    );
    upstream.on("timeout", () => {
      upstream.destroy(new Error("upstream timeout"));
    });
    upstream.on("error", (err) => {
      if (!res.headersSent) {
        sendErr(res, 502, `无法连接上游 AI 服务：${err?.name || "Error"}`);
      } else {
        try {
          res.end();
        } catch {
          /* ignore */
        }
      }
      resolve();
    });
    upstream.end(bodyBuf);
  });
}

const STORY_STORE_PATH = (
  process.env.CUSTOM_STORY_STORE ||
  path.join("C:", "my_data", "custom_story", "store.json")
);
const STORE_MAX_BODY = 32 * 1024 * 1024;

async function handleStoreGet(res) {
  try {
    const raw = await fs.readFile(STORY_STORE_PATH, "utf8");
    const store = JSON.parse(raw);
    sendJson(res, 200, { ok: true, exists: true, store });
  } catch (e) {
    if (e && e.code === "ENOENT") {
      sendJson(res, 200, { ok: true, exists: false, store: null });
      return;
    }
    sendErr(res, 500, `读取剧情库失败：${e instanceof Error ? e.message : String(e)}`);
  }
}

let storeWriteChain = Promise.resolve();

function enqueueStoreWrite(fn) {
  const run = storeWriteChain.then(fn, fn);
  storeWriteChain = run.then(() => undefined, () => undefined);
  return run;
}

async function writeStoreAtomic(store) {
  await fs.mkdir(path.dirname(STORY_STORE_PATH), { recursive: true });
  const tmp = `${STORY_STORE_PATH}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(store), "utf8");
  try {
    try {
      await fs.rename(tmp, STORY_STORE_PATH);
    } catch {
      await fs.copyFile(tmp, STORY_STORE_PATH);
    }
  } finally {
    await fs.unlink(tmp).catch(() => {});
  }
}

async function handleStorePut(req, res) {
  let raw;
  try {
    raw = await readBody(req, STORE_MAX_BODY);
  } catch (e) {
    if (e && e.code === "TOO_LARGE") return sendErr(res, 400, "剧情库过大（超过 32MB）");
    return sendErr(res, 400, "读取请求体失败");
  }
  let store;
  try {
    store = JSON.parse(raw.toString("utf8"));
  } catch {
    return sendErr(res, 400, "请求体不是有效的 JSON");
  }
  if (!store || typeof store !== "object" || Array.isArray(store)) {
    return sendErr(res, 400, "剧情库格式无效");
  }
  try {
    await enqueueStoreWrite(() => writeStoreAtomic(store));
    sendJson(res, 200, { ok: true });
  } catch (e) {
    sendErr(res, 500, `写入剧情库失败：${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * chat-proxy 入口：仅处理以 /api/story 开头的请求。
 * @returns {Promise<boolean>} true = 已处理
 */
export async function handleCustomStory(req, res) {
  const pathname = String(req.url || "").split(/[?#]/)[0];
  if (pathname !== "/api/story" && !pathname.startsWith("/api/story/")) return false;
  if (req.method === "OPTIONS") {
    res.writeHead(204, corsHeaders({ "Cache-Control": "no-store" }));
    res.end();
    return true;
  }
  if (req.method === "GET" && pathname === "/api/story/status") {
    await handleStatus(res);
    return true;
  }
  if (req.method === "POST" && pathname === "/api/story/chat") {
    await handleChat(req, res);
    return true;
  }
  if (req.method === "GET" && pathname === "/api/story/store") {
    await handleStoreGet(res);
    return true;
  }
  if (req.method === "PUT" && pathname === "/api/story/store") {
    await handleStorePut(req, res);
    return true;
  }
  sendErr(res, 404, "Not found");
  return true;
}
