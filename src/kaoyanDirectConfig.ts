/**
 * 考研出题/批改的直连 LLM 配置（OpenAI 兼容三件套）。
 * APK 分发版不烘任何默认值：只认手机上手动配置的列表（localStorage，
 * App 内「API 设置」里填），按顺序排列、请求失败自动退到下一个。
 * 覆盖升级本地数据保留、配置继续可用。
 * 只在 Capacitor App 里启用（hasDirectConfig 的调用方自己再判 isCapacitorNative）。
 */

export type DirectLlmConfig = { baseUrl: string; apiKey: string; model: string };

const LS_KEY = "kaoyan-direct-llm-configs";
/** v1.9 及更早的单条配置 key：读的时候迁移成列表，写的时候清掉 */
const LS_KEY_LEGACY = "kaoyan-direct-llm-config";

function normalizeOne(raw: unknown): DirectLlmConfig | null {
  const p = (raw ?? {}) as Partial<DirectLlmConfig>;
  return normalizeDirectConfig({
    baseUrl: String(p.baseUrl ?? ""),
    apiKey: String(p.apiKey ?? ""),
    model: String(p.model ?? ""),
  });
}

/** 全部已存配置（按优先级排序）；旧版单条配置自动迁移为一项 */
export function listDirectConfigs(): DirectLlmConfig[] {
  try {
    let raw = window.localStorage.getItem(LS_KEY);
    if (!raw) {
      const legacy = window.localStorage.getItem(LS_KEY_LEGACY);
      if (!legacy) return [];
      const one = normalizeOne(JSON.parse(legacy));
      return one ? [one] : [];
    }
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return [];
    return arr.map(normalizeOne).filter((c): c is DirectLlmConfig => c != null);
  } catch {
    return [];
  }
}

export function saveDirectConfigs(list: DirectLlmConfig[]): void {
  try {
    const clean = list.map(normalizeOne).filter((c): c is DirectLlmConfig => c != null);
    if (clean.length) window.localStorage.setItem(LS_KEY, JSON.stringify(clean));
    else window.localStorage.removeItem(LS_KEY);
    window.localStorage.removeItem(LS_KEY_LEGACY);
  } catch {
    /* quota */
  }
}

/** 生效配置列表：空数组 = 未配置 */
export function resolveDirectConfigs(): DirectLlmConfig[] {
  return listDirectConfigs();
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
