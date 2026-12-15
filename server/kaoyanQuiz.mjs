import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  QUIZ_FALLBACK_MODELS as MODELS,
  getLmstudioBase,
  getOllamaBase,
  getQuizProviders,
  lmstudioChatUrl,
  ollamaChatUrl,
  providerLabelForBaseUrl,
  readQuizProviderKey,
  resolveSelection,
} from "./modelSettings.mjs";
import { readKaoyanHistory } from "./kaoyanQuizStore.mjs";
import { repairMathDelims } from "./mathRepair.mjs";

// 2026-10 网关渠道变动：deepseek-v4-flash 已无渠道、grok-4.x 上游 405；
// 按可用性排序逐个降级尝试，可用 KAOYAN_MODEL 环境变量强制指定。
// 默认链列表挪到 modelSettings.mjs（「模型设置」页要展示），这里沿用。

// 手写批改用的 OpenRouter 免费视觉模型链（免费档常限流，逐个降级）。
// 2026-11-10 实测：前三个发图均能正确作答；gemma-4 两款当日 429、
// inkling-2-small 403，只留 gemma-4-31b 垫底。注意给足 max_tokens——
// 这些模型先推理后答，token 不够时 content 会整个为空。
const VISION_MODELS = [
  "nvidia/nemotron-3.5-super-vl:free",
  "dots-studio/dots-3-note-preview:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
  "google/gemma-4-31b-it:free",
];

/** 出题难度三档（前端按钮同一套取值，easy 为默认） */
export const KAOYAN_DIFFICULTIES = ["easy", "medium", "hard"];

const DIFFICULTY_CLAUSES = {
  easy: "难度定为简单：只考单一基础知识点，思路直接、计算量小，类似教材课后基础题",
  medium: "难度定为中等：接近考研正式考试的平均难度，不要出过于简单的题",
  hard: "难度定为困难：接近考试压轴题水平，多个知识点综合，推理和计算量较大",
};

function normalizeDifficulty(level) {
  return level === "medium" || level === "hard" ? level : "easy";
}

/** 出题要求清洗：去首尾空白、压成一行、限长（用户自由输入，防止把提示词撑爆） */
function normalizeRequirement(raw) {
  const t = String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return t.slice(0, 500);
}

const PROMPTS = {
  math: (diff) =>
    "你是考研数学一出题专家。请出一道原创的考研数学一练习题（高等数学、线性代数、概率论与数理统计三选一），" +
    DIFFICULTY_CLAUSES[diff] +
    "。不要声称是历年真题。" +
    "数学公式一律用 \\(...\\) 包裹（行内）或 \\[...\\]（独立成行的公式），不要用 $ 定界，不要输出无定界的裸 LaTeX。\\( 与 \\) 只出现在公式首尾作定界，公式内部不要出现它们。" +
    "JSON 字符串里的 LaTeX 反斜杠都要转义写两个（矩阵换行 \\\\ 要写成四个反斜杠）。" +
    "只返回一个 JSON 对象，不要 markdown，不要其它文字。格式：" +
    '{"stem":"题干","choices":["选项A","选项B","选项C","选项D"]或null,"answer":"正确答案","analysis":"简短解析","copyText":"题干加选项，不含答案和解析"}',
  english: (diff) =>
    "你是考研英语一出题专家。请出一道原创练习题，类型在语法填空、短文阅读加一道选择题、英译汉或汉译英之间轮换，" +
    DIFFICULTY_CLAUSES[diff] +
    "。不要声称是历年真题。" +
    "只返回一个 JSON 对象，不要 markdown，不要其它文字。格式：" +
    '{"stem":"题干","choices":["选项A","选项B","选项C","选项D"]或null,"answer":"正确答案","analysis":"简短解析","copyText":"题干加选项，不含答案和解析"}',
  mechanical: (diff) =>
    "你是考研机械设计基础（机械原理+机械设计）出题专家。请出一道原创的考研专业课练习题，知识点在平面机构自由度计算、平面连杆机构、凸轮机构、齿轮机构与轮系传动比、带传动与链传动、螺纹连接、轴与轴承、键连接与联轴器、摩擦磨损与润滑之间轮换，题型在选择题、填空题、简答题、计算分析题之间轮换，" +
    DIFFICULTY_CLAUSES[diff] +
    "。不要声称是历年真题。" +
    "数学公式一律用 \\(...\\) 包裹（行内）或 \\[...\\]（独立成行的公式），不要用 $ 定界，不要输出无定界的裸 LaTeX。\\( 与 \\) 只出现在公式首尾作定界，公式内部不要出现它们。" +
    "JSON 字符串里的 LaTeX 反斜杠都要转义写两个（矩阵换行 \\\\ 要写成四个反斜杠）。" +
    "只返回一个 JSON 对象，不要 markdown，不要其它文字。格式：" +
    '{"stem":"题干","choices":["选项A","选项B","选项C","选项D"]或null,"answer":"正确答案","analysis":"简短解析","copyText":"题干加选项，不含答案和解析"}',
};

function normalizeBaseUrl(raw) {
  // baseUrl 可能带也可能不带 /v1（rabit 配置现在是 https://rabbitapi.online/v1）
  return String(raw).replace(/\/+$/, "").replace(/\/v1$/, "");
}

function loadRabbit() {
  // KAOYAN_CHAT_URL 直接给完整端点（GLM 套餐官方路径 /api/paas/v4/chat/completions
  // 不带 /v1，与默认拼法 ${baseUrl}/v1/chat/completions 不同，无法用 BASE_URL 表达）
  if ((process.env.KAOYAN_CHAT_URL || process.env.KAOYAN_BASE_URL) && process.env.KAOYAN_API_KEY) {
    const rawUrl = process.env.KAOYAN_CHAT_URL || process.env.KAOYAN_BASE_URL || "";
    return {
      baseUrl: process.env.KAOYAN_BASE_URL ? normalizeBaseUrl(process.env.KAOYAN_BASE_URL) : "",
      chatUrl: process.env.KAOYAN_CHAT_URL || "",
      apiKey: process.env.KAOYAN_API_KEY,
      provider: providerLabelForBaseUrl(rawUrl),
    };
  }
  const cfgPath = path.join(os.homedir(), ".zcode", "v2", "provider_config.json");
  let cfg;
  try {
    cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
  } catch {
    throw new Error(
      "读不到出题模型配置：~/.zcode/v2/provider_config.json 不存在。请在 ts-assistant/.env.local 配 KAOYAN_CHAT_URL + KAOYAN_API_KEY（如 GLM 套餐直连）",
    );
  }
  const rules = cfg?.config?.providerConfigRules?.providerRules ?? [];
  const rab =
    rules.find((r) => r?.providerName === "rab") ??
    rules.find((r) => String(r?.config?.api?.baseUrl || "").includes("rabbitapi"));
  if (!rab?.config?.api?.baseUrl || !rab?.config?.access?.apiKey) {
    throw new Error("读不到 rabbit 配置");
  }
  return {
    baseUrl: normalizeBaseUrl(rab.config.api.baseUrl),
    chatUrl: "",
    apiKey: String(rab.config.access.apiKey),
    provider: String(rab.providerName || "") || providerLabelForBaseUrl(rab.config.api.baseUrl),
  };
}

/** GLM Coding Plan 套餐额度挂在 Anthropic 协议端点（/api/anthropic），
 * OpenAI 端点 /api/paas/v4 走按量余额（报 1113）。按 URL 自动选协议。 */
function isAnthropicEndpoint(url) {
  return /\/api\/anthropic/.test(url) || /\/v1\/messages\/?$/.test(url);
}

/** data:image/xxx;base64,... 转 Anthropic 协议的 image 块 */
function anthropicImageBlock(dataUrl) {
  const m = /^data:(image\/(?:png|jpe?g|gif|webp));base64,(.+)$/.exec(String(dataUrl));
  if (!m) return null;
  return {
    type: "image",
    source: { type: "base64", media_type: m[1] === "image/jpg" ? "image/jpeg" : m[1], data: m[2] },
  };
}

/** Anthropic messages 协议调用：system 提独立字段，回复在 content[] 的 text 块；
 * thinking:{type:'disabled'} 关闭思考省 token，网关不认时去掉重试一次。 */
function combinedAbortSignal(timeoutMs = 0, signal = null) {
  const signals = [];
  if (timeoutMs) signals.push(AbortSignal.timeout(timeoutMs));
  if (signal) signals.push(signal);
  if (!signals.length) return null;
  return signals.length === 1 ? signals[0] : AbortSignal.any(signals);
}

async function chatOnceAnthropic({ url, apiKey, model, system, user, images = [], extraBody = {}, timeoutMs = 0, signal = null }) {
  const userContent =
    images.length > 0
      ? [{ type: "text", text: user }, ...images.map(anthropicImageBlock).filter(Boolean)]
      : user;
  const abortSignal = combinedAbortSignal(timeoutMs, signal);
  const doFetch = (withNoThinking) =>
    fetch(url, {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        max_tokens: 4000,
        system,
        messages: [{ role: "user", content: userContent }],
        ...(withNoThinking ? { thinking: { type: "disabled" } } : {}),
        ...extraBody,
      }),
      ...(abortSignal ? { signal: abortSignal } : {}),
    });
  let res = await doFetch(true);
  if (!res.ok && res.status === 400) {
    const retry = await doFetch(false);
    if (retry.ok) res = retry;
  }
  if (!res.ok) throw new Error(`出题接口 ${model} ${res.status}：${(await res.text()).slice(0, 200)}`);
  const ct = res.headers.get("content-type") || "";
  let content = "";
  if (ct.includes("event-stream")) {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop();
      for (const line of lines) {
        const p = line.trim();
        if (!p.startsWith("data:")) continue;
        try {
          const ev = JSON.parse(p.slice(5).trim());
          if (ev?.type === "content_block_delta" && ev?.delta?.text) content += ev.delta.text;
        } catch {}
      }
    }
  } else {
    const data = JSON.parse(await res.text());
    content = (data?.content ?? [])
      .filter((b) => b?.type === "text" || typeof b?.text === "string")
      .map((b) => b?.text ?? "")
      .join("");
  }
  if (!String(content).trim()) throw new Error(`${model} 返回为空`);
  return content;
}

/** 部分模型（如 gpt-5.6-luna）网关强制 SSE 流式返回，这里统一收口成完整文本。
 * timeoutMs 只给免费段候选用：免费上游偶发挂死，限时好让降级链往下走；
 * 主链/付费备用不传 = 维持 undici 默认，不改旧行为。 */
export async function chatOnce({ baseUrl, chatUrl = "", apiKey, model, system, user, images = [], extraBody = {}, timeoutMs = 0, signal = null, headers = {} }) {
  const url = chatUrl || `${baseUrl}/v1/chat/completions`;
  if (isAnthropicEndpoint(url)) {
    return chatOnceAnthropic({ url, apiKey, model, system, user, images, extraBody, timeoutMs, signal });
  }
  const abortSignal = combinedAbortSignal(timeoutMs, signal);
  const userContent =
    images.length > 0
      ? [{ type: "text", text: user }, ...images.map((u) => ({ type: "image_url", image_url: { url: u } }))]
      : user;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: userContent },
      ],
      temperature: 0.8,
      max_tokens: 4000,
      ...extraBody,
    }),
    ...(abortSignal ? { signal: abortSignal } : {}),
  });
  if (!res.ok) throw new Error(`出题接口 ${model} ${res.status}`);
  const ct = res.headers.get("content-type") || "";
  let content = "";
  if (ct.includes("event-stream")) {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop();
      for (const line of lines) {
        const p = line.trim();
        if (!p.startsWith("data:")) continue;
        const payload = p.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          content += JSON.parse(payload).choices?.[0]?.delta?.content || "";
        } catch {}
      }
    }
  } else {
    const data = JSON.parse(await res.text());
    content = data?.choices?.[0]?.message?.content || "";
  }
  if (!String(content).trim()) throw new Error(`${model} 返回为空`);
  return content;
}

/** 带图调用的视觉通道候选，按顺序降级：
 * 1) env（KAOYAN_VISION_CHAT_URL/KEY/MODEL，当前配 GLM Coding Plan 套餐 Anthropic
 *    端点 + glm-5.3-flash，2026-10 实测能看图；同端点 glm-4.6v/4.5v 收不到图会幻觉，
 *    OpenAI 端点 /api/paas/v4 套餐不含额度报 1113，套餐有 5 小时限额 1308）；
 * 2) provider 配置里的 op（OpenRouter）免费视觉模型链兜底。rab 网关的免费
 *    （公益 key）模型全是文本（glm-5.3/kimi-k3/minimax-m3/qwen3.7-flash 等，
 *    2026-11-10 实测发图 400/lacks vision），不进这条链；付费 key 的 grok-4.7
 *    能看图但要烧额度，免费链够用就不放进来；
 * 3) 前两者都缺时共用出题主链（loadRabbit，当前 = .env.local 的 GLM 套餐
 *    Anthropic 直连，glm-5.3 同端点实测能看图；模型跟出题同款：KAOYAN_MODEL
 *    钉一个，没钉就整条主链降级列表）。 */
function loadVisionCandidates() {
  const cands = [];
  if (process.env.KAOYAN_VISION_CHAT_URL && process.env.KAOYAN_VISION_API_KEY) {
    cands.push({
      chatUrl: process.env.KAOYAN_VISION_CHAT_URL,
      apiKey: process.env.KAOYAN_VISION_API_KEY,
      models: process.env.KAOYAN_VISION_MODEL ? [process.env.KAOYAN_VISION_MODEL] : VISION_MODELS,
    });
  }
  try {
    const cfgPath = path.join(os.homedir(), ".zcode", "v2", "provider_config.json");
    const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
    const rules = cfg?.config?.providerConfigRules?.providerRules ?? [];
    const op = rules.find((r) => String(r?.config?.api?.baseUrl || "").includes("openrouter"));
    if (op?.config?.api?.baseUrl && op?.config?.access?.apiKey) {
      const base = String(op.config.api.baseUrl).replace(/\/+$/, "");
      cands.push({
        chatUrl: `${base}/chat/completions`,
        apiKey: String(op.config.access.apiKey),
        models: VISION_MODELS,
      });
    }
  } catch {
    // op 配置读不到就只剩 env 候选
  }
  // 视觉 env 与 OpenRouter 都没有：共用出题主链配置，手写批改不至于直接不可用
  try {
    const { baseUrl, chatUrl, apiKey } = loadRabbit();
    cands.push({
      baseUrl,
      chatUrl,
      apiKey,
      models: process.env.KAOYAN_MODEL ? [process.env.KAOYAN_MODEL] : MODELS,
    });
  } catch {
    // 出题主链也读不到 → visionWithFallback 报配置缺失
  }
  return cands;
}

async function visionWithFallback({ system, user, images }) {
  const cands = loadVisionCandidates();
  if (!cands.length) {
    throw new Error("没有可用的视觉模型配置（KAOYAN_VISION_* env、OpenRouter 与出题主链均缺失）");
  }
  let lastErr = null;
  for (const cand of cands) {
    for (const model of cand.models) {
      try {
        return {
          content: await chatOnce({ baseUrl: cand.baseUrl || "", chatUrl: cand.chatUrl, apiKey: cand.apiKey, model, system, user, images }),
          model,
        };
      } catch (e) {
        lastErr = e;
      }
    }
  }
  throw new Error(`视觉模型都不可用（手写批改暂时用不了）：${lastErr?.message ?? lastErr}`);
}

/* ---------- 出题文本链：免费模型段 + 赢家提首 ---------- */

const FREE_MODELS_CACHE_TTL = 10 * 60_000;

/** GET {base}/models 的模型 id 列表（OpenAI 兼容，15s 超时） */
async function fetchModelIds(base, apiKey) {
  const res = await fetch(`${base}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return (Array.isArray(data?.data) ? data.data : [])
    .map((m) => String(m?.id || "").trim())
    .filter(Boolean);
}

/** gongyi 公益 key 的模型清单：实时拉 /v1/models（10min 缓存，
 *  免费模型与分组权限变动频繁，拉不到回落 provider_config 配的个人列表） */
let gongyiModelsCache = { ts: 0, list: [] };
/** OpenRouter :free 列表（10min 缓存；文本出题全部 :free 都可试，不挑视觉） */
let opFreeCache = { ts: 0, list: [] };

/** 免费文本候选（2026-11-10 用户要求：出题可以用文本模型）：
 *  gongyi 公益 key（rabbitapi，旗舰文本模型）→ OpenRouter :free 实时列表前三。 */
async function loadFreeTextCandidates() {
  const out = [];
  let rules = [];
  try {
    const cfgPath = path.join(os.homedir(), ".zcode", "v2", "provider_config.json");
    const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
    rules = cfg?.config?.providerConfigRules?.providerRules ?? [];
  } catch {
    return out;
  }
  const gongyi = rules.find(
    (r) => String(r?.providerName || "") === "gongyi"
      && r?.config?.api?.baseUrl && r?.config?.access?.apiKey,
  );
  if (gongyi) {
    const base = normalizeBaseUrl(gongyi.config.api.baseUrl);
    const apiKey = String(gongyi.config.access.apiKey);
    if (Date.now() - gongyiModelsCache.ts >= FREE_MODELS_CACHE_TTL || !gongyiModelsCache.list.length) {
      try {
        const ids = await fetchModelIds(`${base}/v1`, apiKey);
        if (ids.length) gongyiModelsCache = { ts: Date.now(), list: ids };
      } catch { /* 拉不到用旧缓存/回落 */ }
    }
    const models = gongyiModelsCache.list.length
      ? gongyiModelsCache.list
      : (gongyi.config.modelOrder ?? gongyi.config.personalModelIds ?? []).map(String);
    for (const model of models.slice(0, 5)) {
      out.push({ baseUrl: base, chatUrl: "", apiKey, model, label: `gongyi:${model}`, free: true });
    }
  }
  const op = rules.find(
    (r) => String(r?.config?.api?.baseUrl || "").includes("openrouter")
      && r?.config?.access?.apiKey,
  );
  if (op) {
    const base = normalizeBaseUrl(op.config.api.baseUrl);
    const apiKey = String(op.config.access.apiKey);
    if (Date.now() - opFreeCache.ts >= FREE_MODELS_CACHE_TTL || !opFreeCache.list.length) {
      try {
        const ids = (await fetchModelIds(`${base}/v1`, apiKey)).filter((id) => id.endsWith(":free"));
        if (ids.length) opFreeCache = { ts: Date.now(), list: ids };
      } catch { /* 拉不到用旧缓存 */ }
    }
    for (const model of opFreeCache.list.slice(0, 3)) {
      out.push({ baseUrl: base, chatUrl: "", apiKey, model, label: `op:${model}`, free: true });
    }
  }
  return out;
}

/** 上次出题成功的免费模型（chatUrl/baseUrl|apiKey|model），下次提链首——
 *  同 chat-proxy plainLastGood 思路：免费模型上下架/限流频繁，命中过一次优先复用；
 *  只记免费赢家，付费兜底成功不抢免费优先位。 */
let quizLastGoodFree = null;
const quizCandKey = (c) => `${c.chatUrl || c.baseUrl}|${c.apiKey}|${c.model}`;

/** 出题文本候选链：钉选模型仍排最前（用户显式选择）；其余按
 *  免费文本段 → 主链降级列表（未钉时）→ Wawazz → 招财猫 排列。
 *  返回 { cands, notes }，notes 收集各家不可用原因拼进失败汇总。 */
export async function loadQuizTextCandidates(modelSel) {
  const cands = [];
  const notes = [];
  const seen = new Set();
  const push = ({ baseUrl = "", chatUrl = "", apiKey, model, label, free = false }) => {
    if (!apiKey || !model) return;
    const k = `${chatUrl || baseUrl}|${apiKey}|${model}`;
    if (seen.has(k)) return;
    seen.add(k);
    cands.push({ baseUrl, chatUrl, apiKey, model, label, free });
  };
  const pinned = modelSel?.model || String(process.env.KAOYAN_MODEL || "");
  let main = null;
  try {
    main = loadRabbit();
  } catch (e) {
    notes.push(`主链：${e instanceof Error ? e.message : String(e)}`);
  }
  if (pinned && main) {
    push({ baseUrl: main.baseUrl, chatUrl: main.chatUrl, apiKey: main.apiKey, model: pinned, label: `${main.provider}:${pinned}` });
  }
  for (const c of await loadFreeTextCandidates()) push(c);
  if (!pinned && main) {
    for (const model of MODELS) {
      push({ baseUrl: main.baseUrl, chatUrl: main.chatUrl, apiKey: main.apiKey, model, label: `${main.provider}:${model}` });
    }
  }
  const providers = await getQuizProviders();
  for (const name of ["wawazz", "zhaocaimao"]) {
    const cfg = providers[name];
    const key = await readQuizProviderKey(name);
    if (!key) {
      notes.push(`${name}：未配 API Key，跳过`);
      continue;
    }
    push({ baseUrl: normalizeBaseUrl(cfg.baseUrl), apiKey: key, model: cfg.model, label: `${name}:${cfg.model}` });
  }
  return { cands, notes };
}

/* ---------- OpenCode Go（草稿纸 AI 批改默认模型） ---------- */

/** OpenCode Go 的 OpenAI 兼容端点（env OPENCODE_GO_BASE_URL 可换） */
const OPENCODE_GO_BASE = String(
  process.env.OPENCODE_GO_BASE_URL || "https://opencode.ai/inference/go/openai/v1",
).replace(/\/+$/, "");

/** OpenCode Go 的 Key：env 优先，其次本机 OpenCode 登录留下的
 *  ~/.local/share/opencode/auth.json（opencode-go.key），不另存明文。 */
function readOpencodeGoKey() {
  const env = String(process.env.OPENCODE_GO_API_KEY || "").trim();
  if (env) return env;
  try {
    const cfg = JSON.parse(
      readFileSync(path.join(os.homedir(), ".local", "share", "opencode", "auth.json"), "utf8"),
    );
    return String(cfg?.["opencode-go"]?.key || "").trim();
  } catch {
    return "";
  }
}

/** OpenCode Go 网关要求客户端带稳定会话标识和自家 User-Agent；
 *  缺 x-opencode-session 会直接 400（2026-12-13 实测）。 */
const OPENCODE_GO_HEADERS = {
  "x-opencode-session": "ts-assistant-kaoyan-check",
  "User-Agent": "ts-assistant/1.0 (kaoyan-check)",
};

/** 按可用性逐个模型降级调用，返回 { content, model }（musicRoom 等模块复用）。
 * modelSel：{provider:"default"|"ollama", model}，不传 = 全默认链（不读存储的模型设置，
 * musicRoom 等共用方不受出题页切换影响；出题入口自行解析存储的选择后传入）。
 * 选了 Ollama：走本地 /v1/chat/completions，失败直接报错（用户明确选了本地，不悄悄换回云端的）；
 * 带图批改时 Ollama 失败则继续落回视觉模型链，保证手写批改可用。
 * 云端文本链（2026-11-10 改）：钉选模型 → 免费文本段（gongyi 公益 + OpenRouter :free）
 * → 主链降级列表 → Wawazz → 招财猫；上次成功的免费模型下次排第一（赢家提首）。
 * 任何请求失败都算"不行"，不只限额度错误。全部失败时把各段错误汇总抛出。 */
export async function chatWithFallback({ system, user, images = [], modelSel = null, extraBody = {}, timeoutMs = 0, skipFree = false }) {
  const preErrors = [];
  if (modelSel?.provider === "opencode-go") {
    const apiKey = readOpencodeGoKey();
    const model = modelSel.model || "deepseek-v4.1-flash";
    if (!apiKey) {
      preErrors.push(`opencode-go:${model}：没找到 OpenCode Go Key（登录 OpenCode 或用 OPENCODE_GO_API_KEY），已回落原链`);
    } else {
      try {
        const content = await chatOnce({
          baseUrl: OPENCODE_GO_BASE,
          chatUrl: `${OPENCODE_GO_BASE}/chat/completions`,
          apiKey,
          model,
          system,
          user,
          images,
          headers: OPENCODE_GO_HEADERS,
          // deepseek 是思考型模型：token 全烧在 reasoning 上会返回空正文；
          // 批改还要写完整讲解，给到 8000 并用低推理档。
          extraBody: { reasoning_effort: "low", max_tokens: 8000, ...extraBody },
          timeoutMs: timeoutMs || 180_000,
        });
        return { content, model: `opencode-go:${model}` };
      } catch (e) {
        preErrors.push(
          `opencode-go:${model}：${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
  }
  if (modelSel?.provider === "ollama" || modelSel?.provider === "lmstudio") {
    const localLabel = modelSel.provider === "lmstudio" ? "LM Studio" : "Ollama";
    try {
      const chatUrl = modelSel.provider === "lmstudio"
        ? lmstudioChatUrl(await getLmstudioBase())
        : ollamaChatUrl(await getOllamaBase());
      const content = await chatOnce({
        baseUrl: "",
        chatUrl,
        apiKey: "local",
        model: modelSel.model,
        system,
        user,
        images,
        // qwen3 等思考型模型会把 max_tokens 烧在 reasoning 上导致 content 为空。
        // 实测 0.40.x：只传 reasoning_effort:"low" 有效；再加 think:false 反而两者都失效。
        // 必须流式：非流式要等生成完才回头，本机模型慢会撞 undici 300s 头超时（UND_ERR_HEADERS_TIMEOUT）。
        // token 上限放宽到 8000，防思考加正文被 4000 截断。
        extraBody: { stream: true, reasoning_effort: "low", max_tokens: 8000, ...extraBody },
      });
      return { content, model: `${modelSel.provider}:${modelSel.model}` };
    } catch (e) {
      if (images.length === 0) {
        const cause = e?.cause?.code || e?.cause?.message;
        throw new Error(
          `${localLabel} 模型 ${modelSel.model} 调用失败：${e instanceof Error ? e.message : e}${cause ? `（${cause}）` : ""}（可在「模型设置」切回默认）`,
        );
      }
      // 带图：本地模型未必支持视觉，落回视觉链兜底
    }
  }
  if (images.length > 0) return visionWithFallback({ system, user, images });
  let { cands, notes } = await loadQuizTextCandidates(modelSel);
  if (skipFree) cands = cands.filter((c) => !c.free);
  // 赢家提首：上次成功的免费模型这次排第一（同游戏助手 plainLastGood）
  if (!skipFree && quizLastGoodFree) {
    const idx = cands.findIndex((c) => c.free && quizCandKey(c) === quizLastGoodFree);
    if (idx > 0) cands.unshift(cands.splice(idx, 1)[0]);
  }
  const errors = [...preErrors, ...notes];
  if (skipFree && !cands.length) {
    throw new Error("跳过免费模型后没有可用的付费/备用出题服务");
  }
  for (const cand of cands) {
    try {
      const content = await chatOnce({
        baseUrl: cand.baseUrl,
        chatUrl: cand.chatUrl,
        apiKey: cand.apiKey,
        model: cand.model,
        system,
        user,
        extraBody,
        timeoutMs: cand.free ? Math.min(120_000, timeoutMs || 120_000) : timeoutMs,
      });
      if (cand.free) quizLastGoodFree = quizCandKey(cand);
      return { content, model: cand.label };
    } catch (e) {
      errors.push(`${cand.label}：${e instanceof Error ? e.message : String(e)}`);
    }
  }
  throw new Error(`出题云端链与备用服务都不可用。${errors.join("；")}`);
}

function parseLoose(s) {
  try {
    return JSON.parse(s);
  } catch {
    // 模型常把 LaTeX（\int、\( ... \) 等）直接塞进 JSON 字符串，属于非法转义。
    // 朴素全局 replace 会把已转义的 \\left 再砸一遍；只在字符串字面量里补非法反斜杠。
    let out = "";
    let inStr = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (!inStr) {
        out += c;
        if (c === '"') inStr = true;
        continue;
      }
      if (c === "\\") {
        const nxt = s[i + 1] ?? "";
        if ('"\\/bfnrt'.includes(nxt)) {
          // \b \f \n \r \t 是合法 JSON 转义，但裸 LaTeX 命令也常以这些字母开头
          //（\bigg、\frac、\neq、\rho、\times、\theta……）。后面紧跟小写字母的按
          // LaTeX 字面量补成 \\ 放行，否则解析后会变成退格/换页/换行等控制字符
          // 把公式吃坏（真实样例 2026-11-05：\bigg|→退格+igg|、\frac{1}{2}→换页+rac）；
          // 紧跟其它字符的（真换行、\t 制表等）仍按控制转义放行。
          if ("bfnrt".includes(nxt) && /[a-z]/.test(s[i + 2] ?? "")) {
            out += "\\\\" + nxt;
            i++;
            continue;
          }
          out += c + nxt;
          i++;
          continue;
        }
        if (
          nxt === "u" &&
          i + 5 < s.length &&
          /^[0-9a-fA-F]{4}$/.test(s.slice(i + 2, i + 6))
        ) {
          out += s.slice(i, i + 6);
          i += 5;
          continue;
        }
        out += "\\\\";
        continue;
      }
      if (c === '"') inStr = false;
      out += c;
    }
    return JSON.parse(out);
  }
}

export function extractJson(text) {
  let s = String(text || "").trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("模型没有返回题目 JSON");
  return parseLoose(s.slice(start, end + 1));
}

/* ---------- 出题查重：归一化题干后按字符二元组 Dice 系数比相似度 ---------- */

/** 疑似重复阈值：模板相同数字不同的题通常落在 0.6~0.9，正好一并拦下；
 * 同考点不同问法的题一般在 0.3~0.5，不受影响 */
const DUP_SIMILARITY = 0.7;

/** 比对前归一化：去空白、标点、LaTeX 定界符与命令，留小写字母数字汉字 */
export function normalizeStem(s) {
  return String(s ?? "")
    .toLowerCase()
    .replace(/\\[a-zA-Z]+\*?/g, "")
    .replace(/\\[(),]|[$#%&^_{}[\]~]/g, "")
    .replace(/[\s，。、；：？！,.:;?!"'“”‘’（）()【】\[\]<>《》—\-…·]/g, "");
}

/** 题干相似度 0~1：字符二元组多重集合的 Dice 系数（完全相同=1，无公共二元组=0） */
export function stemSimilarity(a, b) {
  const x = normalizeStem(a);
  const y = normalizeStem(b);
  if (!x.length || !y.length) return 0;
  if (x === y) return 1;
  const grams = new Map();
  for (let i = 0; i < x.length - 1; i++) {
    const g = x.slice(i, i + 2);
    grams.set(g, (grams.get(g) || 0) + 1);
  }
  let hit = 0;
  for (let i = 0; i < y.length - 1; i++) {
    const g = y.slice(i, i + 2);
    const n = grams.get(g) || 0;
    if (n > 0) {
      hit++;
      grams.set(g, n - 1);
    }
  }
  return (2 * hit) / (x.length + y.length - 2);
}

function maxSimilarity(stem, priorStems) {
  let sim = 0;
  for (const p of priorStems) {
    const s = stemSimilarity(stem, p);
    if (s > sim) sim = s;
  }
  return sim;
}

/** 出题模型字段清洗：choices 归一化、copyText 兜底；文本字段过 repairMathDelims
 * 修模型吐坏的 \( \) 定界符（落盘前最后机会，老数据靠渲染端 MathText 兜底） */
function finalizeKaoyanQuestion(kind, diff, usedModel, stem, q, dup, req = "") {
  let choices = q.choices;
  if (choices != null) {
    if (!Array.isArray(choices)) choices = null;
    else {
      choices = choices.map((c, i) => {
        const t = repairMathDelims(String(c ?? "").trim().replace(/^[A-D][\.\)、]\s*/i, ""));
        return { key: String.fromCharCode(65 + i), text: t };
      }).filter((c) => c.text);
      if (!choices.length) choices = null;
    }
  }
  const answer = repairMathDelims(String(q.answer ?? "").trim()) || "（未提供）";
  const analysis = repairMathDelims(String(q.analysis ?? "").trim()) || "（暂无解析）";
  let copyText = repairMathDelims(String(q.copyText || "").trim());
  if (!copyText) {
    copyText = stem;
    if (choices) copyText += "\n" + choices.map((c) => `${c.key}. ${c.text}`).join("\n");
  }
  return { subject: kind, difficulty: diff, model: usedModel, ...(req ? { req } : {}), stem, choices, answer, analysis, copyText, dup };
}

export async function generateKaoyanQuestion(subject, modelSel = null, difficulty = "easy", requirement = "") {
  const kind = subject === "english" || subject === "mechanical" ? subject : "math";
  const diff = normalizeDifficulty(difficulty);
  const req = normalizeRequirement(requirement);
  const sel = modelSel ?? (await resolveSelection("quiz"));

  // 出题前先看历史有没有重复：近 30 天同科目的已出题干既注入提示词让模型避开，
  // 也用于生成后的程序化比对。历史读不到就跳过查重，照常出题。
  let priorStems = [];
  try {
    const hist = await readKaoyanHistory({ subject: kind, days: 30, limit: 100 });
    priorStems = hist.questions.map((q) => String(q?.stem || "")).filter(Boolean);
  } catch {
    // 缓存目录不可读时不挡出题
  }
  const avoidClause = priorStems.length
    ? "\n\n下面这些题最近出过，新题的考点、题设数据和问法都不要与它们重复：\n" +
      priorStems
        .slice(0, 15)
        .map((s, i) => `${i + 1}. ${s.length > 120 ? `${s.slice(0, 120)}…` : s}`)
        .join("\n")
    : "";
  // 用户指定出题要求（知识点/条件）时强制题目紧扣，权重放在查重避让之前
  const reqClause = req ? `\n\n出题要求：围绕「${req}」出题，考点和题设必须紧扣这个要求，不要偏离。` : "";

  let lastErr = null;
  let best = null; // 重试全撞重复时，返回相似度最低的那题兜底
  for (let attempt = 1; attempt <= 3; attempt++) {
    let content;
    let usedModel;
    try {
      ({ content, model: usedModel } = await chatWithFallback({
        system: PROMPTS[kind](diff),
        user: `请出一道新题。只返回 JSON。${reqClause}${avoidClause}`,
        // 未显式指定时用「模型设置」里出题页存的选择
        modelSel: sel,
      }));
    } catch (e) {
      // 出题链路整体失败（链内已逐模型降级过），重试没有意义，直接抛
      lastErr = e;
      break;
    }
    let q;
    try {
      q = extractJson(content);
    } catch (e) {
      // JSON 坏了换一次生成（下一轮链路可能落到别的模型）
      lastErr = e;
      continue;
    }
    const stem = repairMathDelims(String(q.stem || "").trim());
    if (!stem) {
      lastErr = new Error("缺少题干");
      continue;
    }
    const sim = maxSimilarity(stem, priorStems);
    if (!best || sim < best.sim) best = { stem, q, model: usedModel, sim };
    if (sim < DUP_SIMILARITY) {
      return finalizeKaoyanQuestion(kind, diff, usedModel, stem, q, {
        attempts: attempt,
        similarity: sim,
        deduped: attempt > 1,
      }, req);
    }
  }
  if (!best) {
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr ?? "出题失败"));
  }
  return finalizeKaoyanQuestion(kind, diff, best.model, best.stem, best.q, {
    attempts: 3,
    similarity: best.sim,
    deduped: true,
    stillSimilar: true,
  }, req);
}

/* ---------- AI 检查作业：批改学生草稿 ---------- */

const CHECK_SUBJECT = { math: "考研数学一", english: "考研英语一", mechanical: "考研机械设计基础" };

export async function checkKaoyanWork({ subject, stem, answer, analysis, draft, draftImage, modelSel = null, acceptance = false, blank = false }) {
  const kind = subject === "english" || subject === "mechanical" ? subject : "math";
  const stemText = String(stem || "").trim();
  if (!stemText) throw new Error("缺少题干");
  const draftText = blank ? "" : String(draft || "").trim();
  const images = [];
  const di = blank ? "" : String(draftImage || "");
  if (di) {
    if (!/^data:image\/(png|jpe?g);base64,/.test(di)) throw new Error("手写截图格式不对");
    if (di.length > 8000000) throw new Error("手写截图太大");
    images.push(di);
  }
  if (!blank && !draftText && !images.length) throw new Error("草稿是空的");
  const system =
    `你是${CHECK_SUBJECT[kind]}辅导老师，负责批改学生的解题草稿。学生草稿可能不完整、分块记录，公式可能用 LaTeX 记，` +
    "也可能是一张手写笔迹的截图（题目本身可能也贴在纸上，只需当上下文，不用批改题目本身）。批改要求：" +
    "0) 有手写截图时，先如实转写你在图上真正看清的手写内容，写在开头「手写转写：」后面（一行即可，保留原顺序，公式照样用 LaTeX）；" +
    "字迹潦草、笔画不全、拿不准的字一律标（？），不要凭题目难度猜成公式、字母或解题步骤——看错一个字就会错判整道题；" +
    "不要从潦草字形联想出选项字母或答案：只有纸上清楚写出 A/B/C/D 或数字，才算学生作答了选项。" +
    "1) 逐步核对草稿里的每一步：对的简要确认，错的指出具体错在哪一步、为什么错；" +
    "2) 草稿没写完或思路断了的部分，补出正确解法要点；" +
    "2.5) 学生基础薄弱：**每次批改无论草稿写了什么（空白、没做完、做错、做对，或没写疑问），讲解部分都必须当成零基础完整讲清楚**——" +
    "草稿里写了疑问（如「这啥」「什么意思」「看不懂」）就先正面回答它，没写疑问就直接开始讲解；" +
    "把用到的每个记号读出来讲清含义（如 \\(X\\sim N(0,1)\\) 是「X 服从均值为 0、方差为 1 的正态分布」，\\(E\\) 是期望，\\(D\\) 是方差）；" +
    "每个公式和性质都先用一句话讲直觉，再从定义或简单展开把推导写出来，禁止只写「由某某公式得」——" +
    "例如 \\(D(X)=E(X^2)-[E(X)]^2\\) 要从 \\(D(X)=E[(X-E(X))^2]\\) 展开成 \\(E(X^2)-2E(X)E(X)+[E(X)]^2\\) 推出来，" +
    "期望线性性 \\(E(aX+b)=aE(X)+b\\) 要说明期望是「按概率加权平均」所以能逐项相加，标准正态的 \\(E(X)=0\\)（密度曲线关于 y 轴对称、正负抵消）与 \\(D(X)=1\\) 也要解释来由，不能当已知；" +
    "推完再代本题的数字，最后才写答案。即使学生做对了，也要把用到的公式怎么来的讲出来，不能只给答案。" +
    "3) 最后给总分（满分 10 分）和一句话总结。" +
    "只按转写出来的内容判分：纸上没写的步骤一律算未作答，不能因为题目简单就假设学生心里做过、写成做过。" +
    "输出简体中文，数学公式一律用 \\(...\\) 定界，条理用短段落和编号，不要客套。" +
    (blank ? "注意：学生交的是白卷，完全没有作答。直接按 0 分处理：给出总分 0 分，然后用正确解法要点完整讲解这道题怎么做，不要凭空编造学生写过的内容。" : "") +
    (acceptance ? "这是教师验收。根据实际作答判断，不得把参考答案当成学生作答。末尾严格附上[评分:N/10][验收:通过或需重做或未完成]，N为0到10的数值。至少8分且主要推导完整正确才通过，空缺关键步骤或未完成必须标需重做/未完成。" : "");
  const user =
    `【题目】\n${stemText}\n\n【参考答案】\n${String(answer || "").trim() || "（无）"}\n` +
    `${String(analysis || "").trim()}\n\n【学生草稿】\n${
      blank ? "（白卷：学生没有作答）" : draftText || "（手写草稿，见附图）"
    }\n\n请批改。`;
  const { content, model } = await chatWithFallback({
    system,
    user,
    images,
    // 未显式指定时用「模型设置」里批改页存的选择（默认 OpenCode Go deepseek-v4.1-flash）
    modelSel: modelSel ?? (await resolveSelection("check")),
  });
  return { subject: kind, model, review: repairMathDelims(String(content).trim()) };
}

/* ---------- 草稿纸 AI 红笔批注（把批语/记号写回纸上） ---------- */

const PAPER_ANNOTATION_SYSTEM =
  "输入是一张学生草稿纸截图：图上画了 0~100 的百分比坐标网格（横向 x、纵向 y，左上角 (0,0)，右下角 (100,100)），" +
  "网格只是给你标位置用的，不要批注网格本身。请用老师红笔批改的方式，只标最关键的 1~8 处：\n" +
  "- circle：圈出写错或要重点讲的一个式子/一行字（x,y 是圈心，r 是半径）；\n" +
  "- cross：在明显错误处打叉；check：在正确的关键步骤打勾；\n" +
  "- text：在旁边空白处写一句简短红字（不超过 18 字），如「这里漏了方差」「先算 E(X)」；\n" +
  "- underline：在关键式子下面画线；arrow：画箭头指向要说明的位置（给 x1,y1,x2,y2）。\n" +
  "所有坐标都是 0~100 的百分比（x 按图片宽度、y 按图片高度）。位置必须对得上图上真实存在的内容，" +
  "不要压住原字，拿不准就不标，不要编造。\n" +
  "只返回一个 JSON 对象，不要 markdown 代码块、不要解释。格式：" +
  '{"annotations":[{"type":"circle","x":40,"y":30,"r":8},{"type":"cross","x":25,"y":12},{"type":"check","x":70,"y":20},{"type":"text","x":55,"y":45,"text":"这里漏了方差"},{"type":"underline","x1":20,"y1":35,"x2":60,"y2":35},{"type":"arrow","x1":55,"y1":40,"x2":45,"y2":32}]}' +
  "。没有可标的位置就返回 {\"annotations\":[]}。";

const MAX_PAPER_ANNOTATIONS = 12;

function annNum(v) {
  const n = typeof v === "string" ? Number(v.replace(/%/g, "").trim()) : Number(v);
  return Number.isFinite(n) ? n : null;
}

function annClamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

function annType(v) {
  const t = String(v ?? "").trim().toLowerCase();
  if (t === "circle" || t === "ellipse" || t === "圈" || t === "○") return "circle";
  if (t === "cross" || t === "x" || t === "✗" || t === "叉" || t === "×") return "cross";
  if (t === "check" || t === "tick" || t === "✓" || t === "√" || t === "对勾" || t === "勾") return "check";
  if (t === "text" || t === "note" || t === "label" || t === "字") return "text";
  if (t === "underline" || t === "line" || t === "下划线") return "underline";
  if (t === "arrow" || t === "箭头") return "arrow";
  return null;
}

/** 宽松归一化模型给的任意形态批注数据 → 0~100 百分比坐标（与 src/kaoyanPaperAnnotations.ts 同规则） */
export function normalizePaperAnnotations(raw) {
  let list = raw;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    list = raw.annotations ?? raw.marks ?? raw.items ?? [];
  }
  if (!Array.isArray(list)) return [];
  let maxVal = 0;
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    for (const k of ["x", "y", "r", "size", "x1", "y1", "x2", "y2", "w", "h"]) {
      const n = annNum(item[k]);
      if (n != null) maxVal = Math.max(maxVal, Math.abs(n));
    }
  }
  // 0~1 小数 → 百分比；明显是 0~1000 的（≥200 且 ≤1000）→ 除以 10；其余（含轻微超界如 105）按百分比截断
  const scale =
    maxVal <= 1.5 && maxVal > 0
      ? 100
      : maxVal <= 100
        ? 1
        : maxVal >= 200 && maxVal <= 1000
          ? 0.1
          : 1;
  const out = [];
  for (const item of list) {
    if (out.length >= MAX_PAPER_ANNOTATIONS) break;
    if (!item || typeof item !== "object") continue;
    const type = annType(item.type ?? item.t ?? item.kind ?? item.shape);
    if (!type) continue;
    const noteRaw = typeof item.note === "string" ? item.note.trim() : typeof item.desc === "string" ? item.desc.trim() : "";
    const note = noteRaw ? noteRaw.slice(0, 80) : undefined;
    const cv = (v) => {
      const n = annNum(v);
      return n == null ? null : annClamp(n * scale, 0, 100);
    };
    if (type === "text") {
      const x = cv(item.x);
      const y = cv(item.y);
      const text = String(item.text ?? item.label ?? item.content ?? "").trim().slice(0, 30);
      if (x == null || y == null || !text) continue;
      out.push({ type, x, y, text, ...(note ? { note } : {}) });
    } else if (type === "circle") {
      const x = cv(item.x);
      const y = cv(item.y);
      const r = cv(item.r ?? item.radius) ?? 6;
      if (x == null || y == null) continue;
      out.push({ type, x, y, r: annClamp(r, 1, 60), ...(note ? { note } : {}) });
    } else if (type === "underline" || type === "arrow") {
      const x1 = cv(item.x1);
      const y1 = cv(item.y1);
      const x2 = cv(item.x2);
      const y2 = cv(item.y2);
      if (x1 == null || y1 == null || x2 == null || y2 == null) continue;
      out.push({ type, x1, y1, x2, y2, ...(note ? { note } : {}) });
    } else {
      const x = cv(item.x);
      const y = cv(item.y);
      if (x == null || y == null) continue;
      const size = cv(item.size ?? item.r) ?? 3;
      out.push({ type, x, y, size: annClamp(size, 1, 20), ...(note ? { note } : {}) });
    }
  }
  return out;
}

/** 解析模型返回的整段文本里的批注 JSON；解析不出返回空数组 */
export function parsePaperAnnotations(text) {
  let s = String(text || "").trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const candidates = [s];
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start >= 0 && end > start) candidates.push(s.slice(start, end + 1));
  for (const cand of candidates) {
    try {
      return normalizePaperAnnotations(parseLoose(cand));
    } catch {
      // 继续尝试
    }
  }
  return [];
}

/** 让 AI 在草稿纸上写红笔批注：输入带 0~100 坐标网格的手写截图 + 刚才的批改意见 */
export async function annotateKaoyanPaper({
  subject,
  stem,
  answer,
  analysis,
  draft,
  draftImage,
  review,
  modelSel = null,
}) {
  const kind = subject === "english" || subject === "mechanical" ? subject : "math";
  const stemText = String(stem || "").trim();
  if (!stemText) throw new Error("缺少题干");
  const di = String(draftImage || "");
  if (!/^data:image\/(png|jpe?g);base64,/.test(di)) throw new Error("手写截图格式不对");
  if (di.length > 8000000) throw new Error("手写截图太大");
  const user =
    `【题目】\n${stemText}\n\n【参考答案】\n${String(answer || "").trim() || "（无）"}\n` +
    `${String(analysis || "").trim()}\n\n【学生草稿（文字）】\n${String(draft || "").trim() || "（无）"}\n` +
    `\n【你刚才的批改意见】\n${String(review || "").trim() || "（无）"}\n` +
    "\n附图是学生手写草稿纸（带 0~100 坐标网格）。请用红笔在图上做批注，只返回 JSON。";
  const { content, model } = await chatWithFallback({
    system: `你是${CHECK_SUBJECT[kind]}辅导老师，负责用红笔批改学生草稿。` + PAPER_ANNOTATION_SYSTEM,
    user,
    images: [di],
    modelSel: modelSel ?? (await resolveSelection("check")),
  });
  return { subject: kind, model, annotations: parsePaperAnnotations(content) };
}

/* ---------- 针对手写部分的进一步讲解 ---------- */

function explainAnnotationBrief(annotations) {
  // 客户端可能传模型原始百分比批注（type），也可能传已换算纸面坐标的批注（kind）；只取类型/红字/说明
  const list = Array.isArray(annotations)
    ? annotations
    : annotations && Array.isArray(annotations.annotations)
      ? annotations.annotations
      : [];
  if (!list.length) return "（无纸上批注）";
  const lines = list
    .map((a) => {
      const type = annType(a?.type ?? a?.kind) ?? "";
      const text = String(a?.text ?? "").trim();
      const note = String(a?.note ?? "").trim();
      const what =
        type === "text"
          ? `红字「${text}」`
          : type === "circle"
            ? "红圈"
            : type === "cross"
              ? "红叉"
              : type === "check"
                ? "红勾"
                : type === "underline"
                  ? "红下划线"
                  : type === "arrow"
                    ? "红箭头"
                    : "";
      if (!what) return "";
      return `- ${what}${note ? `：${note}` : ""}`;
    })
    .filter(Boolean)
    .join("\n");
  return lines || "（无纸上批注）";
}

const EXPLAIN_SYSTEM =
  "你刚才批改过学生的这道题草稿（批改意见见下），学生现在要求针对草稿纸上的手写部分做进一步讲解。要求：" +
  "1) 对着手写截图，把学生写的每一步逐条讲清楚：这一步在算什么、为什么这么写、对的为什么对、错的错在哪、应该怎么改；" +
  "2) 对你在纸上写的红笔批注（见批注列表）逐条解释为什么这样标；" +
  "3) 学生基础薄弱：把用到的记号、公式先用一句话讲直觉，再从定义或简单展开把推导写出来，" +
  "禁止只写「由某某公式得」；即使学生做对了也要讲清为什么；" +
  "4) 输出简体中文，数学公式一律用 \\(...\\) 定界，条理清晰，不要客套。" +
  "这是把批改意见换一种更细致的方式重讲，重点讲手写内容和纸上批注，不要只重复抄一遍批改意见。";

export async function explainKaoyanWork({
  subject,
  stem,
  answer,
  analysis,
  draft,
  draftImage,
  review,
  annotations,
  modelSel = null,
}) {
  const kind = subject === "english" || subject === "mechanical" ? subject : "math";
  const stemText = String(stem || "").trim();
  if (!stemText) throw new Error("缺少题干");
  const images = [];
  const di = String(draftImage || "");
  if (di) {
    if (!/^data:image\/(png|jpe?g);base64,/.test(di)) throw new Error("手写截图格式不对");
    if (di.length > 8000000) throw new Error("手写截图太大");
    images.push(di);
  }
  const user =
    `【题目】\n${stemText}\n\n【参考答案】\n${String(answer || "").trim() || "（无）"}\n` +
    `${String(analysis || "").trim()}\n\n【学生草稿（文字）】\n${String(draft || "").trim() || "（无）"}\n` +
    `\n【你刚才的批改意见】\n${String(review || "").trim() || "（无）"}\n` +
    `\n【你在纸上写的红笔批注】\n${explainAnnotationBrief(annotations)}\n` +
    "\n请针对学生手写的内容和你的纸上批注进一步讲解。";
  const { content, model } = await chatWithFallback({
    system: `你是${CHECK_SUBJECT[kind]}辅导老师。` + EXPLAIN_SYSTEM,
    user,
    images,
    modelSel: modelSel ?? (await resolveSelection("check")),
  });
  return { subject: kind, model, explanation: repairMathDelims(String(content).trim()) };
}

/* ---------- MD 导入拆题：把 markdown 题库资料交给 AI 按题拆开 ---------- */

const SPLIT_SYSTEM =
  "你是题目整理助手。用户给你一份 markdown 资料，请把其中每一道题目完整地拆出来。要求：" +
  "1) 只拆真正的题目（有题干，通常带问题或要求作答的部分）；章节标题、知识点讲解、说明性文字不要当成题目。" +
  "2) 资料里有几道题就拆几道，一题不落；题干保留原文，markdown 列表和 LaTeX 公式（含定界符）原样保留。" +
  "3) 每题输出字段：stem=题干全文；choices=选择题的选项文本数组（去掉「A.」「（A）」这类字母前缀），非选择题填 null；" +
  "answer=资料给出的参考答案，资料没给就填「（资料未提供）」；analysis=解析，没有就填「（资料未提供）」；copyText 填空字符串（服务器会自动补）。" +
  "4) 只返回一个 JSON 对象，不要 markdown 代码块，不要其它文字。格式：" +
  '{"questions":[{"stem":"题干","choices":["选项1","选项2"]或null,"answer":"答案","analysis":"解析","copyText":""}]}' +
  "。这份资料里一道完整题目都没有时返回 {\"questions\":[]}。";

/** 长文按空行分块喂给模型（单段超长再硬切），每块 ≤ maxLen 字符，避免输出 token 截断 */
export function splitMdIntoChunks(text, maxLen = 4000) {
  const t = String(text || "")
    .replace(/\r\n/g, "\n")
    .trim();
  if (!t) return [];
  if (t.length <= maxLen) return [t];
  const chunks = [];
  let cur = "";
  const pushCur = () => {
    if (cur.trim()) chunks.push(cur.trim());
    cur = "";
  };
  for (const para of t.split(/\n\s*\n/)) {
    const piece = para.trim();
    if (!piece) continue;
    if (piece.length > maxLen) {
      pushCur();
      for (let i = 0; i < piece.length; i += maxLen) chunks.push(piece.slice(i, i + maxLen));
      continue;
    }
    if (cur && cur.length + 2 + piece.length > maxLen) pushCur();
    cur = cur ? `${cur}\n\n${piece}` : piece;
  }
  pushCur();
  return chunks;
}

/** 拆题主入口：分块 → 逐块让模型拆（并发 2 路加速）→ 逐题清洗。
 * 返回 { questions, model, errors }；全部块都失败时抛错。difficulty 不适用于导入题，落 null。 */
export async function splitKaoyanQuestionsFromMd({ content, subject = "math", modelSel = null, maxChunks = 60, concurrency = 2 } = {}) {
  const chunks = splitMdIntoChunks(content);
  if (!chunks.length) throw new Error("文件内容是空的");
  if (chunks.length > maxChunks) {
    throw new Error(`文件太长（约 ${chunks.length} 块），请拆成多个 md 文件分批导入`);
  }
  const sel = modelSel ?? (await resolveSelection("quiz"));
  const perChunk = new Array(chunks.length);
  const errors = [];
  let usedModel = "";
  let next = 0;
  async function worker() {
    for (;;) {
      const i = next++;
      if (i >= chunks.length) return;
      try {
        const { content: raw, model } = await chatWithFallback({
          system: SPLIT_SYSTEM,
          user: `【markdown 资料 · 第 ${i + 1}/${chunks.length} 块】\n${chunks[i]}\n\n请把里面的题目逐题拆出，只返回 JSON。`,
          modelSel: sel,
          extraBody: { max_tokens: 8000 },
        });
        if (!usedModel && model) usedModel = model;
        const parsed = extractJson(raw);
        perChunk[i] = Array.isArray(parsed?.questions) ? parsed.questions : [];
      } catch (e) {
        errors.push(`第 ${i + 1}/${chunks.length} 块拆题失败：${e instanceof Error ? e.message : String(e)}`);
        perChunk[i] = [];
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, chunks.length) }, worker));
  const kind = subject === "english" || subject === "mechanical" ? subject : "math";
  const questions = [];
  for (const q of perChunk.flat()) {
    const stem = repairMathDelims(String(q?.stem || "").trim());
    if (!stem) continue;
    questions.push(finalizeKaoyanQuestion(kind, null, usedModel, stem, q, undefined));
  }
  if (!questions.length && errors.length) {
    throw new Error(`拆题失败：${errors.join("；")}`);
  }
  return { questions, model: usedModel, errors };
}
