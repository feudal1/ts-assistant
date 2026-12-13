import { fetchChatApi, getChatProxyOrigin, nativeProbeTimeout } from "./chatProxyUrl";

/**
 * 模型设置（出题/日奈的模型选择 + 本地 Ollama）。
 * 选择存服务器（my_data/model_settings），「模型设置」页和页面上的下拉都改同一份。
 */
export type ModelSelection = { provider: "default" | "ollama" | "lmstudio" | "opencode-go"; model: string };

export type ModelSettingsSnapshot = {
  ok?: boolean;
  message?: string;
  settings: {
    quiz: ModelSelection;
    /** 草稿纸 AI 批改（默认 opencode-go:deepseek-v4.1-flash） */
    check: ModelSelection;
    hina: ModelSelection;
    story: ModelSelection;
    ollama: { baseUrl: string };
    lmstudio: { baseUrl: string };
    quizProviders: Record<"wawazz" | "zhaocaimao", { baseUrl: string; model: string }>;
  };
  quizProviderKeys: Record<"wawazz" | "zhaocaimao", { configured: boolean; masked: string }>;
  ollama: { online: boolean; models: string[]; error?: string };
  lmstudio: { online: boolean; models: string[]; error?: string };
  defaults: {
    quizChain: string[];
    /** 出题默认链的供应商（如 rab），取自 provider_config */
    chainProvider: string;
    /** 日奈 ai.json 接口的供应商（读不到按"云端"） */
    hinaProvider: string;
  };
};

export type ModelSettingsPatch = {
  quiz?: ModelSelection;
  check?: ModelSelection;
  hina?: ModelSelection;
  story?: ModelSelection;
  ollama?: { baseUrl: string };
  lmstudio?: { baseUrl: string };
  quizProviders?: Record<"wawazz" | "zhaocaimao", { baseUrl: string; model: string }>;
};

export function quizProviderKeyUrl(provider: "wawazz" | "zhaocaimao"): string {
  return `${getChatProxyOrigin()}/api/quiz-provider-key/${provider}`;
}

export function getModelSettingsApiUrl(): string {
  return `${getChatProxyOrigin()}/api/model-settings`;
}

async function readJsonResponse(res: Response): Promise<any> {
  const text = await res.text();
  if (!text.trim()) {
    throw new Error(res.ok ? "接口返回为空" : `接口暂时不可用（HTTP ${res.status}）`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("接口返回不是有效 JSON");
  }
}

async function loadModelSettingsOnce(): Promise<ModelSettingsSnapshot> {
  const res = await fetchChatApi("/api/model-settings", { cache: "no-store", ...nativeProbeTimeout(8000) });
  const data = (await readJsonResponse(res)) as ModelSettingsSnapshot;
  if (!res.ok || !data?.settings) throw new Error(data?.message || `HTTP ${res.status}`);
  return data;
}

export async function fetchModelSettings(): Promise<ModelSettingsSnapshot> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      return await loadModelSettingsOnce();
    } catch (e) {
      lastErr = e;
      if (attempt < 4) {
        await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr ?? "接口探测失败"));
}

export async function saveModelSettings(patch: ModelSettingsPatch): Promise<ModelSettingsSnapshot> {
  const res = await fetchChatApi("/api/model-settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  const data = (await readJsonResponse(res)) as ModelSettingsSnapshot;
  if (!res.ok || !data?.settings) throw new Error(data?.message || `HTTP ${res.status}`);
  return data;
}

/** <select> 用编码：default / default:glm-5.2 / ollama:qwen3:4b / lmstudio:xxx / opencode-go:deepseek-v4.1-flash */
export function selectionToValue(sel: ModelSelection | null | undefined): string {
  if (!sel || !sel.model) return "default";
  return `${sel.provider}:${sel.model}`;
}

export function valueToSelection(value: string): ModelSelection {
  const idx = value.indexOf(":");
  if (idx <= 0) return { provider: "default", model: "" };
  const head = value.slice(0, idx);
  const provider = head === "ollama" || head === "lmstudio" || head === "opencode-go" ? head : "default";
  return { provider, model: value.slice(idx + 1) };
}

export type ModelOption = { value: string; label: string };

/** 备用服务在页面/下拉里的显示名（key 与 model-settings.json 的 quizProviders 节一致） */
const QUIZ_PROVIDER_LABELS: Record<string, string> = {
  wawazz: "Wawazz",
  zhaocaimao: "招财猫",
};

/** 下拉选项：默认 + 默认链上可钉的具体模型（带供应商标注）+ 备用服务模型 + 本地 Ollama 模型。
 * chainProvider：默认链模型前缀（出题传 defaults.chainProvider，日奈传 defaults.hinaProvider）。
 * forCheck：草稿纸批改用——只给 OpenCode Go 和本地模型，不列出题链。 */
export function buildModelOptions(
  snap: ModelSettingsSnapshot,
  defaultLabel: string,
  chainProvider: string,
  withQuizProviders = false,
  forCheck = false,
): ModelOption[] {
  const opts: ModelOption[] = [{ value: "default", label: defaultLabel }];
  const seen = new Set<string>();
  const pushDefault = (model: string, label: string) => {
    const value = `default:${model}`;
    if (!model || seen.has(value)) return;
    seen.add(value);
    opts.push({ value, label });
  };
  if (!forCheck) {
    for (const m of snap.defaults.quizChain) {
      pushDefault(m, `${chainProvider} · ${m}`);
    }
  }
  if (withQuizProviders) {
    // 备用服务的模型也能钉：钉了先在主链试（主链没有就失败），挂了照样回退到备用服务
    for (const name of Object.keys(QUIZ_PROVIDER_LABELS) as ("wawazz" | "zhaocaimao")[]) {
      if (!snap.quizProviderKeys?.[name]?.configured) continue;
      const m = String(snap.settings.quizProviders?.[name]?.model || "").trim();
      if (m) pushDefault(m, `${QUIZ_PROVIDER_LABELS[name]} · ${m}`);
    }
  }
  if (forCheck) {
    opts.push({ value: "opencode-go:deepseek-v4.1-flash", label: "OpenCode Go · deepseek-v4.1-flash" });
  }
  for (const m of snap.ollama.models) {
    opts.push({ value: `ollama:${m}`, label: `本地Ollama · ${m}` });
  }
  for (const m of snap.lmstudio?.models ?? []) {
    opts.push({ value: `lmstudio:${m}`, label: `LM Studio · ${m}` });
  }
  return opts;
}
