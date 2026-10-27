import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * 模型设置：出题（考研三页）与日奈剧情的模型选择 + 本地 Ollama 地址。
 * 落盘 <my_data>/model_settings/model-settings.json，网页在「模型设置」页或
 * 出题/日奈页上的下拉切换，都是改这一份（存服务器，多端一致）。
 *
 * 选择格式 { provider, model }：
 * - provider "default" + model 空 = 走各页面原有默认链（出题 = 可用性降级链，日奈 = ai.json）；
 * - provider "default" + model 非空 = 在默认链路上钉死某个模型；
 * - provider "ollama" + model 非空 = 调本地 Ollama（OpenAI 兼容 /v1/chat/completions）。
 */

const STORE_DIR_CANDIDATES = ["C:\\my_data\\model_settings", "E:\\my_data\\model_settings"];
const STORE_FILE = "model-settings.json";

export const DEFAULT_OLLAMA_BASE = "http://127.0.0.1:11434";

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
  hina: { provider: "default", model: "" },
  ollama: { baseUrl: DEFAULT_OLLAMA_BASE },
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
  try {
    host = new URL(String(rawUrl || "")).hostname || "";
  } catch {
    host = "";
  }
  for (const r of loadProviderRules()) {
    const b = String(r?.config?.api?.baseUrl || "");
    if (b && host && b.includes(host)) {
      return String(r?.providerName || "") || host;
    }
  }
  return host || "云端";
}

/** 出题默认链的供应商（rab 网关优先，取法同 kaoyanQuiz 的 loadRabbit） */
export function chainProviderLabel() {
  for (const r of loadProviderRules()) {
    const name = String(r?.providerName || "");
    const b = String(r?.config?.api?.baseUrl || "");
    if (name === "rab" || b.includes("rabbitapi")) {
      return name || providerLabelForBaseUrl(b);
    }
  }
  return "云端";
}

/** 日奈 ai.json 的供应商（按其 baseUrl 匹配 provider_config；读不到按"云端"） */
export function hinaProviderLabel() {
  try {
    const cfgPath =
      process.env.HINA_AI_CONFIG ||
      path.join(process.env.HOME || process.env.USERPROFILE || "", ".config", "hina-story", "ai.json");
    const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    const base = String(cfg.baseUrl || cfg.base_url || "").trim();
    return base ? providerLabelForBaseUrl(base) : "云端";
  } catch {
    return "云端";
  }
}

async function resolveStoreDir() {
  for (const dir of STORE_DIR_CANDIDATES) {
    try {
      if ((await fs.promises.stat(dir)).isDirectory()) return dir;
    } catch {
      // 不存在，试下一个
    }
  }
  return STORE_DIR_CANDIDATES[0];
}

function normalizeSelection(raw) {
  const provider = raw?.provider === "ollama" ? "ollama" : "default";
  const model = String(raw?.model || "").trim().slice(0, 200);
  if (provider === "ollama" && !model) return { ...DEFAULTS.quiz };
  return { provider, model };
}

/** 读完整设置（缺项补默认）；文件不存在/损坏按默认 */
export async function loadSettings() {
  const dir = await resolveStoreDir();
  let raw = {};
  try {
    raw = JSON.parse(await fs.promises.readFile(path.join(dir, STORE_FILE), "utf8"));
  } catch {
    raw = {};
  }
  return {
    quiz: normalizeSelection(raw?.quiz),
    hina: normalizeSelection(raw?.hina),
    ollama: {
      baseUrl: normalizeOllamaBase(raw?.ollama?.baseUrl),
    },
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

/** 合并保存：partial = { quiz?, hina?, ollama? }，只更新给的节；返回保存后的完整设置 */
export async function saveSettings(partial) {
  const cur = await loadSettings();
  const next = { ...cur };
  if (partial && typeof partial === "object") {
    if (partial.quiz && typeof partial.quiz === "object") next.quiz = normalizeSelection(partial.quiz);
    if (partial.hina && typeof partial.hina === "object") next.hina = normalizeSelection(partial.hina);
    if (partial.ollama && typeof partial.ollama === "object") {
      next.ollama = { baseUrl: normalizeOllamaBase(partial.ollama.baseUrl) };
    }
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

/** 页面/接口用的快照：设置 + Ollama 在线状态与模型列表 + 默认链与其供应商 */
export async function getSnapshot() {
  const settings = await loadSettings();
  const ollama = await probeOllama(settings.ollama.baseUrl);
  return {
    settings,
    ollama,
    defaults: {
      quizChain: quizChainModels(),
      chainProvider: chainProviderLabel(),
      hinaProvider: hinaProviderLabel(),
    },
  };
}

/**
 * 取某页（"quiz" | "hina"）当前生效的选择；全默认时返回 null。
 * provider=default 且 model 空 = 不钉模型；ollama 选择缺模型按默认处理。
 */
export async function resolveSelection(section) {
  const settings = await loadSettings();
  const sel = settings[section];
  if (!sel) return null;
  if (sel.provider === "ollama") return sel.model ? sel : null;
  return sel.model ? sel : null;
}

/** 当前设置的 Ollama 地址（已归一化；调用方一般拿去拼 /v1/chat/completions） */
export async function getOllamaBase() {
  return (await loadSettings()).ollama.baseUrl;
}

/** Ollama 的 OpenAI 兼容 chat 端点 */
export function ollamaChatUrl(baseUrl) {
  return `${normalizeOllamaBase(baseUrl)}/v1/chat/completions`;
}
