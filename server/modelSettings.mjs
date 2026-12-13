import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * 模型设置：出题（考研三页）与日奈剧情的模型选择 + 本地 Ollama 地址 + 出题备用服务。
 * 落盘 <my_data>/model_settings/model-settings.json，网页在「模型设置」页或
 * 出题/日奈页上的下拉切换，都是改这一份（存服务器，多端一致）。
 *
 * 选择格式 { provider, model }：
 * - provider "default" + model 空 = 走各页面原有默认链（出题 = 可用性降级链，日奈 = ai.json）；
 * - provider "default" + model 非空 = 在默认链路上钉死某个模型；
 * - provider "ollama" + model 非空 = 调本地 Ollama（OpenAI 兼容 /v1/chat/completions）。
 *
 * 出题备用服务（quizProviders）：主链（GLM/rab）全挂后按 Wawazz → 招财猫逐家回退。
 * 地址和模型名存 model-settings.json；API Key 涉密，存仓库 .local/quiz-provider-keys/
 * （同 DeepSeek/ZCode 卡片惯例，已 gitignore），快照/接口只回 configured + 掩码，绝不回原文。
 */
const STORE_DIR_CANDIDATES = ["C:\\my_data\\model_settings", "E:\\my_data\\model_settings"];
const STORE_FILE = "model-settings.json";
export const DEFAULT_OLLAMA_BASE = "http://127.0.0.1:11434";
export const DEFAULT_LMSTUDIO_BASE = "http://127.0.0.1:1234";

/** 出题备用服务的默认地址/模型（「模型设置」页可改；改坏/非法值回落这里）。
 * 2026-11-08 实测：wawazz 的 gpt-6.1-luna 已无渠道（404），两家 gpt-6.1-sol 都可用。 */
export const QUIZ_PROVIDER_DEFAULTS = {
  wawazz: { baseUrl: "https://wawazz.xyz/v1", model: "gpt-6.1-sol" },
  zhaocaimao: { baseUrl: "https://api.zhaocaimaoai.top/v1", model: "gpt-6.1-sol" },
};
const QUIZ_PROVIDER_KEYS = Object.keys(QUIZ_PROVIDER_DEFAULTS);

/** 出题默认降级链（kaoyanQuiz 复用；2026-10 网关渠道按可用性排序） */
export const QUIZ_FALLBACK_MODELS = ["glm-5.2", "gpt-oss-120b", "gpt-5.6-luna", "deepseek-v4-flash"];

/** 下拉展示的出题默认链：env 直连（KAOYAN_CHAT_URL + KAOYAN_MODEL，如 GLM 套餐
 * Anthropic 端点）时默认就是那一个模型，不能展示 rab 降级链——否则会把 rab 专属
 * 模型名钉到直连端点上，报 1211 模型不存在（2026-10-27 踩过）。 */
export function quizChainModels() {
  if (process.env.KAOYAN_CHAT_URL && process.env.KAOYAN_MODEL) return [process.env.KAOYAN_MODEL];
  return QUIZ_FALLBACK_MODELS;
}

const DEFAULTS = {
  quiz: { provider: "default", model: "" },
  /** 草稿纸 AI 批改：默认走 OpenCode Go 的 DeepSeek V4.1 Flash（Go 套餐额度内，带图能看手写截图；
   *  没配 OpenCode Go key 时自动回落到出题链，不挡批改） */
  check: { provider: "opencode-go", model: "deepseek-v4.1-flash" },
  hina: { provider: "default", model: "" },
  story: { provider: "default", model: "" },
  ollama: { baseUrl: DEFAULT_OLLAMA_BASE },
  lmstudio: { baseUrl: DEFAULT_LMSTUDIO_BASE },
  quizProviders: structuredClone(QUIZ_PROVIDER_DEFAULTS),
};

/* ---------- 供应商标注（下拉与模型名展示用） ---------- */

const PROVIDER_CFG_PATH = path.join(os.homedir(), ".zcode", "v2", "provider_config.json");

function loadProviderRules() {
  try {
    const cfg = JSON.parse(fs.readFileSync(PROVIDER_CFG_PATH, "utf8"));
    return cfg?.config?.providerConfigRules?.providerRules ?? [];
  } catch {
    return [];
  }
}

/** baseUrl → 供应商显示名：provider_config 里按主机名匹配取 providerName，否则用主机名 */
export function providerLabelForBaseUrl(rawUrl) {
  let host = "";
  try { host = new URL(String(rawUrl || "")).hostname || ""; } catch { host = ""; }
  for (const r of loadProviderRules()) {
    const b = String(r?.config?.api?.baseUrl || "");
    if (b && host && b.includes(host)) return String(r?.providerName || "") || host;
  }
  return host || "云端";
}

/** 出题默认链的供应商（rab 网关优先，取法同 kaoyanQuiz 的 loadRabbit；
 * env 直连（KAOYAN_CHAT_URL/BASE_URL + KEY）优先展示直连端点的供应商） */
export function chainProviderLabel() {
  const envUrl = process.env.KAOYAN_CHAT_URL || process.env.KAOYAN_BASE_URL || "";
  if (envUrl && process.env.KAOYAN_API_KEY) return providerLabelForBaseUrl(envUrl);
  for (const r of loadProviderRules()) {
    const name = String(r?.providerName || "");
    const b = String(r?.config?.api?.baseUrl || "");
    if (name === "rab" || b.includes("rabbitapi")) return name || providerLabelForBaseUrl(b);
  }
  return "云端";
}

/** 日奈 ai.json 的供应商（按其 baseUrl 匹配 provider_config；读不到按"云端"） */
export function hinaProviderLabel() {
  try {
    const cfgPath = process.env.HINA_AI_CONFIG || path.join(process.env.HOME || process.env.USERPROFILE || "", ".config", "hina-story", "ai.json");
    const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    const base = String(cfg.baseUrl || cfg.base_url || "").trim();
    return base ? providerLabelForBaseUrl(base) : "云端";
  } catch { return "云端"; }
}

async function resolveStoreDir() {
  // 测试可用 MODEL_SETTINGS_DIR 指到临时目录，避免碰真实 my_data 设置
  const candidates = process.env.MODEL_SETTINGS_DIR
    ? [process.env.MODEL_SETTINGS_DIR, ...STORE_DIR_CANDIDATES]
    : STORE_DIR_CANDIDATES;
  for (const dir of candidates) {
    try { if ((await fs.promises.stat(dir)).isDirectory()) return dir; } catch { /* try next */ }
  }
  return candidates[0];
}

const LOCAL_PROVIDERS = ["ollama", "lmstudio"];
/** 直连的远端模型供应商（不走默认降级链；opencode-go = OpenCode Go 套餐，
 *  OpenAI 兼容端点，Key 从本机 OpenCode 登录的 auth.json 读） */
const REMOTE_PROVIDERS = ["opencode-go"];
const PICKABLE_PROVIDERS = [...LOCAL_PROVIDERS, ...REMOTE_PROVIDERS];

function normalizeSelection(raw) {
  const provider = PICKABLE_PROVIDERS.includes(raw?.provider) ? raw.provider : "default";
  const model = String(raw?.model || "").trim().slice(0, 200);
  if (provider !== "default" && !model) return { ...DEFAULTS.quiz };
  return { provider, model };
}

function normalizeHttpBase(raw, fallback) {
  const s = String(raw || "").trim();
  if (!s || s.length > 500) return fallback;
  try {
    const u = new URL(s);
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return fallback;
    return s.replace(/\/+$/, "");
  } catch { return fallback; }
}

function normalizeQuizProviders(raw) {
  return Object.fromEntries(QUIZ_PROVIDER_KEYS.map((name) => {
    const d = QUIZ_PROVIDER_DEFAULTS[name];
    const value = raw?.[name] || {};
    return [name, {
      baseUrl: normalizeHttpBase(value.baseUrl, d.baseUrl),
      model: String(value.model || d.model).trim().slice(0, 200) || d.model,
    }];
  }));
}

/** 读完整设置（缺项补默认）；文件不存在/损坏按默认 */
export async function loadSettings() {
  const dir = await resolveStoreDir();
  let raw = {};
  try { raw = JSON.parse(await fs.promises.readFile(path.join(dir, STORE_FILE), "utf8")); } catch { raw = {}; }
  return {
    quiz: normalizeSelection(raw?.quiz),
    check: normalizeSelection(raw?.check ?? DEFAULTS.check),
    hina: normalizeSelection(raw?.hina),
    story: normalizeSelection(raw?.story),
    ollama: { baseUrl: normalizeOllamaBase(raw?.ollama?.baseUrl) },
    lmstudio: { baseUrl: normalizeLmstudioBase(raw?.lmstudio?.baseUrl) },
    quizProviders: normalizeQuizProviders(raw?.quizProviders),
  };
}

function normalizeOllamaBase(raw) {
  const s = String(raw || "").trim();
  if (!s) return DEFAULT_OLLAMA_BASE;
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return DEFAULT_OLLAMA_BASE;
    return s.replace(/\/+$/, "");
  } catch {
    return DEFAULT_OLLAMA_BASE;
  }
}

/** LM Studio 地址：用户从 LM Studio 界面复制常带 /v1，统一剥掉存纯主机根 */
function normalizeLmstudioBase(raw) {
  const s = String(raw || "").trim();
  if (!s) return DEFAULT_LMSTUDIO_BASE;
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return DEFAULT_LMSTUDIO_BASE;
    return s.replace(/\/+$/, "").replace(/\/v1$/i, "");
  } catch {
    return DEFAULT_LMSTUDIO_BASE;
  }
}

/** 合并保存：partial = { quiz?, hina?, ollama?, quizProviders? }，只更新给的节；返回保存后的完整设置 */
export async function saveSettings(partial) {
  const cur = await loadSettings();
  const next = { ...cur };
  if (partial && typeof partial === "object") {
    if (partial.quiz && typeof partial.quiz === "object") next.quiz = normalizeSelection(partial.quiz);
    if (partial.check && typeof partial.check === "object") next.check = normalizeSelection(partial.check);
    if (partial.hina && typeof partial.hina === "object") next.hina = normalizeSelection(partial.hina);
    if (partial.story && typeof partial.story === "object") next.story = normalizeSelection(partial.story);
    if (partial.ollama && typeof partial.ollama === "object") next.ollama = { baseUrl: normalizeOllamaBase(partial.ollama.baseUrl) };
    if (partial.lmstudio && typeof partial.lmstudio === "object") next.lmstudio = { baseUrl: normalizeLmstudioBase(partial.lmstudio.baseUrl) };
    if (partial.quizProviders && typeof partial.quizProviders === "object") next.quizProviders = normalizeQuizProviders(partial.quizProviders);
  }
  const dir = await resolveStoreDir();
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(path.join(dir, STORE_FILE), JSON.stringify(next, null, 2) + "\n", "utf8");
  return next;
}

/** 探测本地模型：先试 Ollama /api/tags，失败或无 models 再试 LM Studio 等 OpenAI 兼容 /v1/models；3 秒不通视为离线 */
export async function probeOllama(baseUrl) {
  const base = normalizeOllamaBase(baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    // 1) 真 Ollama：/api/tags 且带 models 数组（LM Studio 对未知路径也回 200+error，不能只看 ok）
    try {
      const res = await fetch(`${base}/api/tags`, { signal: controller.signal });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.models)) {
          const models = data.models
            .map((m) => String(m?.name || "").trim())
            .filter(Boolean);
          return { online: true, models };
        }
      }
    } catch {
      // 继续试 OpenAI 兼容
    }
    // 2) LM Studio / 其它 OpenAI 兼容（/v1/models → data[].id）
    const res2 = await fetch(`${base}/v1/models`, { signal: controller.signal });
    if (!res2.ok) return { online: false, models: [], error: `HTTP ${res2.status}` };
    const data2 = await res2.json();
    const models = (Array.isArray(data2?.data) ? data2.data : [])
      .map((m) => String(m?.id || "").trim())
      .filter(Boolean);
    return { online: true, models };
  } catch (e) {
    return { online: false, models: [], error: e instanceof Error ? e.name : String(e) };
  } finally {
    clearTimeout(timer);
  }
}

/** 探测 LM Studio：只走 OpenAI 兼容 /v1/models（不用先探 /api/tags），3 秒不通视为离线 */
export async function probeLmstudio(baseUrl) {
  const base = normalizeLmstudioBase(baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(`${base}/v1/models`, { signal: controller.signal });
    if (!res.ok) return { online: false, models: [], error: `HTTP ${res.status}` };
    const data = await res.json();
    const models = (Array.isArray(data?.data) ? data.data : [])
      .map((m) => String(m?.id || "").trim())
      .filter(Boolean);
    return { online: true, models };
  } catch (e) {
    return { online: false, models: [], error: e instanceof Error ? e.name : String(e) };
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- 出题备用服务（Wawazz / 招财猫） ---------- */

/** 当前配置的备用服务列表（kaoyanQuiz 回退链用；顺序固定 Wawazz → 招财猫） */
export async function getQuizProviders() {
  return (await loadSettings()).quizProviders;
}

/** Key 文件默认放仓库 .local/quiz-provider-keys/<provider>.json（.gitignore 已忽略 .local/，
 * 与 zcode-config.json / deepseek-config.json 同一惯例）；本文件在 server/ 下，取仓库根要上一级。
 * 测试可用 QUIZ_PROVIDER_KEY_DIR 指到临时目录。 */
function quizProviderKeyPath(name) {
  if (!QUIZ_PROVIDER_KEYS.includes(name)) throw new Error("未知出题备用供应商");
  const dir =
    process.env.QUIZ_PROVIDER_KEY_DIR ||
    path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".local", "quiz-provider-keys");
  return path.join(dir, `${name}.json`);
}

/** 读原文 Key（仅服务端拼请求头用，不给前端）；读不到按没配 */
export async function readQuizProviderKey(name) {
  try {
    const data = JSON.parse(await fs.promises.readFile(quizProviderKeyPath(name), "utf8"));
    return String(data?.apiKey || "").trim();
  } catch {
    return "";
  }
}

/** 给 UI 的状态：只回是否配置 + 掩码（尾 4 位），绝不回原文 */
export async function getQuizProviderKeyStatus(name) {
  const key = await readQuizProviderKey(name);
  return { configured: Boolean(key), masked: key ? `********${key.slice(-4)}` : "" };
}

/** 保存/清除 Key（传空串 = 清除）；超长直接拒绝 */
export async function writeQuizProviderKey(name, apiKey) {
  const value = String(apiKey || "").trim();
  if (value.length > 500) throw new Error("API Key 长度无效");
  const file = quizProviderKeyPath(name);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(file, JSON.stringify({ apiKey: value }, null, 2) + "\n", {
    encoding: "utf8",
    mode: 0o600,
  });
  return { configured: Boolean(value), masked: value ? `********${value.slice(-4)}` : "" };
}

/** 页面/接口用的快照：设置 + 备用服务 Key 状态（掩码） + Ollama 在线状态与模型列表 + 默认链与其供应商 */
export async function getSnapshot() {
  const settings = await loadSettings();
  const ollama = await probeOllama(settings.ollama.baseUrl);
  const lmstudio = await probeLmstudio(settings.lmstudio.baseUrl);
  const quizProviderKeys = Object.fromEntries(
    await Promise.all(QUIZ_PROVIDER_KEYS.map(async (name) => [name, await getQuizProviderKeyStatus(name)])),
  );
  return {
    settings,
    quizProviderKeys,
    ollama,
    lmstudio,
    defaults: {
      quizChain: quizChainModels(),
      chainProvider: chainProviderLabel(),
      hinaProvider: hinaProviderLabel(),
    },
  };
}

/**
 * 取某页（"quiz" | "hina" | "story"）当前生效的选择；全默认时返回 null。
 * provider=default 且 model 空 = 不钉模型；ollama/lmstudio 选择缺模型按默认处理。
 */
export async function resolveSelection(section) {
  const settings = await loadSettings();
  const sel = settings[section];
  if (!sel) return null;
  if (sel.provider !== "default") return sel.model ? sel : null;
  return sel.model ? sel : null;
}

/** 当前设置的 Ollama 地址（已归一化；调用方一般拿去拼 /v1/chat/completions） */
export async function getOllamaBase() {
  return (await loadSettings()).ollama.baseUrl;
}

/** 当前设置的 LM Studio 地址（已归一化，不带 /v1 尾） */
export async function getLmstudioBase() {
  return (await loadSettings()).lmstudio.baseUrl;
}

/** Ollama 的 OpenAI 兼容 chat 端点 */
export function ollamaChatUrl(baseUrl) {
  return `${normalizeOllamaBase(baseUrl)}/v1/chat/completions`;
}

/** LM Studio 的 OpenAI 兼容 chat 端点 */
export function lmstudioChatUrl(baseUrl) {
  return `${normalizeLmstudioBase(baseUrl)}/v1/chat/completions`;
}
