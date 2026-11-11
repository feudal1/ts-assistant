/**
 * 考研出题/批改的直连 LLM 配置（OpenAI 兼容三件套）。
 * 手动配置存 localStorage（App 内「API 设置」里填），按顺序排列、请求失败自动退到下一个；
 * 覆盖升级本地数据保留、配置继续可用。
 * 包内另烘一份免费兜底配置（构建时注入 VITE_KAOYAN_BUILTIN_CONFIGS，
 * OpenRouter :free 模型，vision=false 的不能看图、批改请求自动跳过），
 * 手动配置全挂 / 没配时内置免费模型顶上——包开箱即用。
 * 只在 Capacitor App 里启用（hasDirectConfig 的调用方自己再判 isCapacitorNative）。
 */

export type DirectLlmConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** false = 明确不支持图片输入（批改带图请求跳过）；undefined = 不确认，照常尝试 */
  vision?: boolean;
  /** true = 包内烘的免费兜底（不可编辑/删除，排在手动配置后面） */
  builtin?: boolean;
};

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

/** 包内烘的免费兜底配置（apk-kaoyan 构建时读 provider_config 的 op key +
 *  feudal3d 的 FREE_MODEL_PREFERENCE 注入；key 只进包不进仓库）。
 *  非 APK 构建此 env 为空 → 返回 []，行为与之前一致。 */
export function listBuiltinDirectConfigs(): DirectLlmConfig[] {
  try {
    const raw = import.meta.env?.VITE_KAOYAN_BUILTIN_CONFIGS;
    if (!raw) return [];
    const arr = JSON.parse(String(raw)) as unknown;
    if (!Array.isArray(arr)) return [];
    return arr
      .map((p): DirectLlmConfig | null => {
        const o = p as { baseUrl?: string; apiKey?: string; model?: string; vision?: boolean };
        const c = normalizeDirectConfig({
          baseUrl: String(o?.baseUrl ?? ""),
          apiKey: String(o?.apiKey ?? ""),
          model: String(o?.model ?? ""),
        });
        return c ? { ...c, vision: o?.vision === true, builtin: true } : null;
      })
      .filter((c): c is DirectLlmConfig => c != null);
  } catch {
    return [];
  }
}

/** 生效配置列表：手动配置在前（用户显式选择优先），内置免费配置垫后兜底 */
export function resolveDirectConfigs(): DirectLlmConfig[] {
  return [...listDirectConfigs(), ...listBuiltinDirectConfigs()];
}

/* ---------- 从文本/md 导入配置 ---------- */

const FIELD_KEYS: Record<string, keyof DirectLlmConfig> = {
  base: "baseUrl",
  baseurl: "baseUrl",
  url: "baseUrl",
  "api-base": "baseUrl",
  地址: "baseUrl",
  key: "apiKey",
  apikey: "apiKey",
  "api-key": "apiKey",
  "api_key": "apiKey",
  密钥: "apiKey",
  model: "model",
  模型: "model",
};

/** 解析「字段名: 值 / 字段名=值」行成配置列表。
 *  兼容块式（每条三行、空行分隔）与分列式：所有字段行按类型归到三组再按下标一一配对，
 *  三组数量不一致时多出的字段行计入 skipped。 */
export function parseDirectConfigsText(text: string): { configs: DirectLlmConfig[]; skipped: number } {
  const lines = String(text ?? "").split(/\r?\n/);
  const buckets: Record<"baseUrl" | "apiKey" | "model", string[]> = { baseUrl: [], apiKey: [], model: [] };
  let skipped = 0;
  for (const raw of lines) {
    const line = raw
      .replace(/^\s*[-*#>|`>\d.\s]+/, "") // 去行首列表/标题/行号标记
      .trim()
      .replace(/[`'"]/g, "")
      .trim();
    if (!line) continue;
    const m = /^([A-Za-z_\-\u4e00-\u9fa5]{1,12})\s*[:：=]\s*(.+)$/.exec(line);
    if (!m) continue;
    const field = FIELD_KEYS[m[1].toLowerCase()];
    if (!field) continue;
    buckets[field].push(m[2].trim());
  }
  const n = Math.min(buckets.baseUrl.length, buckets.apiKey.length, buckets.model.length);
  const maxN = Math.max(buckets.baseUrl.length, buckets.apiKey.length, buckets.model.length);
  const configs: DirectLlmConfig[] = [];
  for (let i = 0; i < n; i++) {
    const c = normalizeDirectConfig({ baseUrl: buckets.baseUrl[i], apiKey: buckets.apiKey[i], model: buckets.model[i] });
    if (c) configs.push(c);
    else skipped++;
  }
  skipped += maxN - n; // 字段对不齐的行也算跳过
  return { configs, skipped };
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
