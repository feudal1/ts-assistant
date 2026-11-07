/**
 * 考研出题/批改的直连 LLM 配置（OpenAI 兼容三件套）。
 * 两级来源：手机上手动配置的（localStorage，App 内「API 设置」里填）优先，
 * 其次是打包时烘进包的 VITE_KAOYAN_DIRECT_*（个人工具，key 随包公开）。
 * 只在 Capacitor App 里启用（hasDirectConfig 的调用方自己再判 isCapacitorNative）。
 */

export type DirectLlmConfig = { baseUrl: string; apiKey: string; model: string };

const LS_KEY = "kaoyan-direct-llm-config";

/** 用户手动填的配置；没填/填不全返回 null */
export function getManualDirectConfig(): DirectLlmConfig | null {
  try {
    const raw = window.localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<DirectLlmConfig>;
    const cfg = normalizeDirectConfig({
      baseUrl: String(p.baseUrl ?? ""),
      apiKey: String(p.apiKey ?? ""),
      model: String(p.model ?? ""),
    });
    return cfg;
  } catch {
    return null;
  }
}

export function saveManualDirectConfig(cfg: DirectLlmConfig | null): void {
  try {
    if (cfg) window.localStorage.setItem(LS_KEY, JSON.stringify(cfg));
    else window.localStorage.removeItem(LS_KEY);
  } catch {
    /* quota */
  }
}

/** 打包烘入的默认配置（VITE_KAOYAN_DIRECT_*，build-apk.mjs 从 provider_config 读 rabbit 规则） */
function getBakedDirectConfig(): DirectLlmConfig | null {
  return normalizeDirectConfig({
    baseUrl: import.meta.env.VITE_KAOYAN_DIRECT_BASE?.trim() ?? "",
    apiKey: import.meta.env.VITE_KAOYAN_DIRECT_KEY?.trim() ?? "",
    model: import.meta.env.VITE_KAOYAN_DIRECT_MODEL?.trim() ?? "",
  });
}

/** 生效配置：手动 > 烘包；三项不全返回 null */
export function resolveDirectConfig(): DirectLlmConfig | null {
  return getManualDirectConfig() ?? getBakedDirectConfig();
}

/** 当前生效配置的来源：manual=手机手动填的 / baked=打包烘的 / ""=没有 */
export function directConfigSource(): "manual" | "baked" | "" {
  if (getManualDirectConfig()) return "manual";
  if (getBakedDirectConfig()) return "baked";
  return "";
}

/** 规整：去空白、去尾斜杠、去末尾 /v1（chatOnce 统一拼 /v1/chat/completions） */
export function normalizeDirectConfig(cfg: DirectLlmConfig): DirectLlmConfig | null {
  const baseUrl = String(cfg.baseUrl ?? "")
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/v1$/i, "")
    .replace(/\/+$/, "");
  const apiKey = String(cfg.apiKey ?? "").trim();
  const model = String(cfg.model ?? "").trim();
  if (!baseUrl || !apiKey || !model) return null;
  if (!/^https?:\/\//i.test(baseUrl)) return null;
  return { baseUrl, apiKey, model };
}
