/**
 * 日奈剧情演绎（hina-story）：静态页 + AI 代理（Node 版，替代 python3 server.py）。
 *
 * - GET  /api/status  —— 是否已配置（不返回密钥）
 * - POST /api/chat    —— 读 ~/.config/hina-story/ai.json（或 HINA_AI_CONFIG），
 *                       转发到 {baseUrl}/chat/completions，透传 SSE
 * - GET/PUT /api/model-settings —— 顶栏模型下拉用：读/改「模型设置」里日奈页的
 *                       选择（与 ts-assistant 模型设置页同一份存储）
 * - 其余路径          —— 提供仓库旁 ../hina-story/ 静态文件
 *
 * chat-proxy 调用：
 *   handleHinaStory(req, res)  —— 处理 /hina-story/*（Vite 代理到 8787）
 *   startHinaStoryListener() —— 另起 127.0.0.1:8765，供 Electron file:// 直连
 *
 * 密钥只在本进程读取，绝不写入响应或日志。
 */
import { createServer } from "node:http";
import { createReadStream, existsSync, promises as fs, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { getLmstudioBase, getOllamaBase, getSnapshot, lmstudioChatUrl, ollamaChatUrl, resolveSelection, saveSettings } from "./modelSettings.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const DEFAULT_ROOT = path.resolve(__dirname, "../../hina-story");
const ROOT = (process.env.HINA_STORY_ROOT || DEFAULT_ROOT).trim() || DEFAULT_ROOT;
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
const HINA_PORT = Number(process.env.HINA_STORY_PORT || 8765);
const HINA_HOST = (process.env.HINA_STORY_HOST || "127.0.0.1").trim() || "127.0.0.1";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".map": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
};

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

/** 「模型设置」里日奈页的当前选择；全默认时 null */
async function currentSelection() {
  try {
    return await resolveSelection("hina");
  } catch {
    return null;
  }
}

const LOCAL_PROVIDERS = new Set(["ollama", "lmstudio"]);

/** 本地供应商（ollama / lmstudio）的 chat 端点与基地址 */
async function localTarget(provider) {
  if (provider === "lmstudio") {
    const base = await getLmstudioBase();
    return { base, url: lmstudioChatUrl(base) };
  }
  const base = await getOllamaBase();
  return { base, url: ollamaChatUrl(base) };
}

/** 生效模型的可读文本：ollama:xxx / lmstudio:xxx / 钉住的模型名 / ai.json 里的默认模型 */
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
      // 配置存在但读不了：仍可能因选中 Ollama 而可用，先记下原因
      cfg = { loadError: e instanceof Error ? e.message : String(e) };
    }
  }
  const model = await effectiveModel(cfg?.model || "");
  const sel = await currentSelection();
  // 选了本地 Ollama / LM Studio 就不依赖 ai.json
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

/** 顶栏模型下拉的数据：当前选择 + 可选项（与 ts-assistant ModelPicker 的编码一致） */
async function modelSettingsPayload() {
  const snap = await getSnapshot();
  const sel = snap.settings.hina;
  const current = sel && sel.model ? `${sel.provider}:${sel.model}` : "default";
  const options = [{ value: "default", label: "默认（ai.json 配置的模型）" }];
  for (const m of snap.defaults.quizChain) {
    options.push({ value: `default:${m}`, label: `${snap.defaults.hinaProvider} · ${m}` });
  }
  for (const m of snap.ollama.models) {
    options.push({ value: `ollama:${m}`, label: `本地Ollama · ${m}` });
  }
  for (const m of snap.lmstudio?.models || []) {
    options.push({ value: `lmstudio:${m}`, label: `LM Studio · ${m}` });
  }
  // 选中的模型已从本地服务删除/改名时补一项，避免下拉显示成空白
  if (current !== "default" && !options.some((o) => o.value === current)) {
    options.unshift({ value: current, label: `${current}${snap.ollama.online || snap.lmstudio?.online ? "" : "（本地服务离线）"}` });
  }
  return { current, options };
}

async function handleModelSettings(req, res) {
  if (req.method === "GET") {
    try {
      sendJson(res, 200, await modelSettingsPayload());
    } catch (e) {
      sendErr(res, 500, `读取模型设置失败：${e instanceof Error ? e.message : String(e)}`);
    }
    return;
  }
  // PUT { value: "default | default:model | ollama:model" }
  let raw;
  try {
    raw = await readBody(req, 64 * 1024);
  } catch {
    return sendErr(res, 400, "读取请求体失败");
  }
  let body;
  try {
    body = JSON.parse(raw.toString("utf8"));
  } catch {
    return sendErr(res, 400, "请求体不是有效的 JSON");
  }
  const value = String(body?.value || "default");
  const idx = value.indexOf(":");
  const head = idx > 0 ? value.slice(0, idx) : "";
  const provider = LOCAL_PROVIDERS.has(head) ? head : "default";
  const model = idx > 0 ? value.slice(idx + 1) : "";
  try {
    await saveSettings({ hina: { provider, model } });
    sendJson(res, 200, await modelSettingsPayload());
  } catch (e) {
    sendErr(res, 500, `保存模型设置失败：${e instanceof Error ? e.message : String(e)}`);
  }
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

  // 「模型设置」里日奈页的选择：选了本地 Ollama / LM Studio 就完全不经 ai.json
  const sel = await currentSelection();
  let targetUrl;
  let payload = {};
  for (const k of PASS_KEYS) {
    if (k in body) payload[k] = body[k];
  }
  let authKey;
  if (sel && LOCAL_PROVIDERS.has(sel.provider)) {
    payload.model = sel.model;
    // qwen3 等思考型模型会把 max_tokens 烧在 reasoning 上导致正文为空（0.40.x 实测
    // reasoning_effort 对 qwen3 基本无效，出不出正文只取决于 token 余量）。
    // 前端默认 800 是按云端 API 习惯设的，对本地思考模型不够；给个下限，
    // 不思考的模型 max_tokens 只是封顶不受影响。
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
          "User-Agent": "HinaStory-Proxy/1.0",
          "Content-Length": String(bodyBuf.length),
        },
        timeout: 180_000,
      },
      (resp) => {
        const ctype =
          resp.headers["content-type"] ||
          (stream ? "text/event-stream" : "application/json");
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

function safeJoin(root, urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0] || "/");
  const rel = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const full = path.resolve(root, rel);
  const rootPref = root.endsWith(path.sep) ? root : root + path.sep;
  if (full !== root && !full.startsWith(rootPref)) return null;
  return full;
}

function serveStatic(req, res, urlPath) {
  if (!existsSync(ROOT)) {
    sendErr(res, 503, `未找到 hina-story 目录：${ROOT}`);
    return;
  }
  let filePath = safeJoin(ROOT, urlPath);
  if (!filePath) {
    res.writeHead(400, corsHeaders({ "Content-Type": "text/plain; charset=utf-8" }));
    res.end("Bad path");
    return;
  }
  try {
    let st = statSync(filePath);
    if (st.isDirectory()) {
      filePath = path.join(filePath, "index.html");
      st = statSync(filePath);
    }
    if (!st.isFile()) {
      res.writeHead(404, corsHeaders({ "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }));
      res.end("Not found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, corsHeaders({
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": "no-store",
    }));
    createReadStream(filePath).pipe(res);
  } catch {
    res.writeHead(404, corsHeaders({ "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }));
    res.end("Not found");
  }
}

/**
 * 处理去掉前缀后的路径（`/`、`/api/status`、`/api/chat`、静态）。
 * @returns {Promise<boolean>} true = 已处理
 */
async function dispatch(req, res, pathname) {
  if (req.method === "OPTIONS") {
    res.writeHead(204, corsHeaders({ "Cache-Control": "no-store" }));
    res.end();
    return true;
  }
  if (req.method === "GET" && pathname === "/api/status") {
    await handleStatus(res);
    return true;
  }
  if (req.method === "POST" && pathname === "/api/chat") {
    await handleChat(req, res);
    return true;
  }
  if ((req.method === "GET" || req.method === "PUT") && pathname === "/api/model-settings") {
    await handleModelSettings(req, res);
    return true;
  }
  if (req.method === "GET" || req.method === "HEAD") {
    serveStatic(req, res, pathname === "/" ? "/" : pathname);
    return true;
  }
  sendErr(res, 404, "Not found");
  return true;
}

/**
 * chat-proxy 入口：仅处理以 /hina-story 开头的请求。
 * @returns {Promise<boolean>}
 */
export async function handleHinaStory(req, res) {
  const raw = String(req.url || "").split(/[?#]/)[0];
  if (raw !== "/hina-story" && !raw.startsWith("/hina-story/")) return false;
  const stripped = raw.slice("/hina-story".length) || "/";
  const pathname = stripped.startsWith("/") ? stripped : `/${stripped}`;
  await dispatch(req, res, pathname);
  return true;
}

/** 独立 8765 监听器（Electron file:// 直连）；路径无 /hina-story 前缀。 */
function dedicatedHandler(req, res) {
  const pathname = String(req.url || "/").split(/[?#]/)[0] || "/";
  void dispatch(req, res, pathname).catch((e) => {
    console.error("[hina-story]", e instanceof Error ? e.message : e);
    if (!res.headersSent) sendErr(res, 500, "internal error");
  });
}

let listenerStarted = false;

/**
 * 由 chat-proxy 启动时调用：在 127.0.0.1:8765 再挂一份（兼容 Electron）。
 * 端口被占用时只告警，不拖垮 chat-proxy。
 */
export function startHinaStoryListener() {
  if (listenerStarted) return;
  listenerStarted = true;
  if (!existsSync(ROOT)) {
    console.warn(`[hina-story] 静态目录不存在，跳过 :${HINA_PORT}：${ROOT}`);
    return;
  }
  const srv = createServer(dedicatedHandler);
  srv.on("error", (err) => {
    if (err && err.code === "EADDRINUSE") {
      console.warn(
        `[hina-story] ${HINA_HOST}:${HINA_PORT} 已被占用（可能仍是旧的 python server.py），web 经 chat-proxy /hina-story 仍可用`,
      );
      return;
    }
    console.error("[hina-story] listen error:", err instanceof Error ? err.message : err);
  });
  srv.listen(HINA_PORT, HINA_HOST, () => {
    console.log(
      `hina-story: http://${HINA_HOST}:${HINA_PORT}/  (static: ${ROOT}; config: ${CONFIG_PATH})`,
    );
  });
}

export { ROOT as HINA_STORY_ROOT, CONFIG_PATH as HINA_AI_CONFIG_PATH, HINA_PORT };
