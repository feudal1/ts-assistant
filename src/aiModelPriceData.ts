/**
 * 「AI 能力价格」页数据：Artificial Analysis Intelligence Index（纵轴）× API 价格（横轴）。
 * 数据为手工维护快照（抄录自 https://artificialanalysis.ai/models），站点本机直连不通，
 * 需要更新时改这里的数值 + AI_PRICE_SNAPSHOT_DATE 即可。
 * 价格单位：美元 / 1M tokens；图上横轴为混合价 blended = (3×input + 1×output) / 4。
 */

export interface AiModelPricePoint {
  name: string;
  vendor: string;
  /** Artificial Analysis Intelligence Index（约值） */
  intelligence: number;
  /** 输入价 USD / 1M tokens */
  inputPer1M: number;
  /** 输出价 USD / 1M tokens */
  outputPer1M: number;
}

export const AI_PRICE_SNAPSHOT_DATE = "2026-11 快照";

export function blendedPrice(m: AiModelPricePoint): number {
  return (3 * m.inputPer1M + m.outputPer1M) / 4;
}

export const AI_MODEL_PRICE_POINTS: readonly AiModelPricePoint[] = [
  // OpenAI
  { name: "GPT-5.1 (high)", vendor: "OpenAI", intelligence: 70, inputPer1M: 1.25, outputPer1M: 10 },
  { name: "GPT-5 (high)", vendor: "OpenAI", intelligence: 68, inputPer1M: 1.25, outputPer1M: 10 },
  { name: "GPT-5 mini", vendor: "OpenAI", intelligence: 64, inputPer1M: 0.25, outputPer1M: 2 },
  { name: "GPT-5 nano", vendor: "OpenAI", intelligence: 52, inputPer1M: 0.05, outputPer1M: 0.4 },
  { name: "o3", vendor: "OpenAI", intelligence: 70, inputPer1M: 2, outputPer1M: 8 },
  { name: "o4-mini (high)", vendor: "OpenAI", intelligence: 66, inputPer1M: 1.1, outputPer1M: 4.4 },
  { name: "gpt-oss-120b", vendor: "OpenAI", intelligence: 58, inputPer1M: 0.15, outputPer1M: 0.6 },
  { name: "gpt-oss-20b", vendor: "OpenAI", intelligence: 54, inputPer1M: 0.07, outputPer1M: 0.3 },
  { name: "GPT-4.1", vendor: "OpenAI", intelligence: 52, inputPer1M: 2, outputPer1M: 8 },
  // Anthropic
  { name: "Claude Opus 4.5", vendor: "Anthropic", intelligence: 70, inputPer1M: 5, outputPer1M: 25 },
  { name: "Claude Opus 4.1", vendor: "Anthropic", intelligence: 63, inputPer1M: 15, outputPer1M: 75 },
  { name: "Claude Sonnet 4.5", vendor: "Anthropic", intelligence: 62, inputPer1M: 3, outputPer1M: 15 },
  { name: "Claude Haiku 4.5", vendor: "Anthropic", intelligence: 55, inputPer1M: 1, outputPer1M: 5 },
  // Google
  { name: "Gemini 3 Pro", vendor: "Google", intelligence: 73, inputPer1M: 2, outputPer1M: 12 },
  { name: "Gemini 2.5 Pro", vendor: "Google", intelligence: 65, inputPer1M: 1.25, outputPer1M: 10 },
  { name: "Gemini 2.5 Flash", vendor: "Google", intelligence: 60, inputPer1M: 0.3, outputPer1M: 2.5 },
  { name: "Gemini 2.5 Flash-Lite", vendor: "Google", intelligence: 52, inputPer1M: 0.1, outputPer1M: 0.4 },
  // xAI
  { name: "Grok 4.1 Thinking", vendor: "xAI", intelligence: 69, inputPer1M: 3, outputPer1M: 15 },
  { name: "Grok 4 Fast", vendor: "xAI", intelligence: 60, inputPer1M: 0.2, outputPer1M: 0.5 },
  // DeepSeek
  { name: "DeepSeek R1 0528", vendor: "DeepSeek", intelligence: 68, inputPer1M: 0.55, outputPer1M: 2.19 },
  { name: "DeepSeek V3.2 Exp", vendor: "DeepSeek", intelligence: 66, inputPer1M: 0.28, outputPer1M: 0.42 },
  { name: "DeepSeek V3.1", vendor: "DeepSeek", intelligence: 61, inputPer1M: 0.27, outputPer1M: 1.1 },
  // Moonshot
  { name: "Kimi K2 Thinking", vendor: "Moonshot", intelligence: 67, inputPer1M: 0.6, outputPer1M: 2.5 },
  { name: "Kimi K2 0905", vendor: "Moonshot", intelligence: 59, inputPer1M: 0.39, outputPer1M: 1.9 },
  // Zhipu
  { name: "GLM-4.6", vendor: "Zhipu", intelligence: 63, inputPer1M: 0.6, outputPer1M: 2.2 },
  { name: "GLM-4.5-Air", vendor: "Zhipu", intelligence: 54, inputPer1M: 0.2, outputPer1M: 1.1 },
  // Alibaba
  { name: "Qwen3 Max", vendor: "Alibaba", intelligence: 63, inputPer1M: 1.2, outputPer1M: 6 },
  { name: "Qwen3-235B (2507)", vendor: "Alibaba", intelligence: 60, inputPer1M: 0.2, outputPer1M: 0.88 },
  { name: "Qwen3-30B-A3B", vendor: "Alibaba", intelligence: 52, inputPer1M: 0.1, outputPer1M: 0.4 },
  // MiniMax
  { name: "MiniMax M2", vendor: "MiniMax", intelligence: 61, inputPer1M: 0.3, outputPer1M: 1.2 },
  // Meta
  { name: "Llama 4 Maverick", vendor: "Meta", intelligence: 50, inputPer1M: 0.22, outputPer1M: 0.85 },
  { name: "Llama 3.3 70B", vendor: "Meta", intelligence: 42, inputPer1M: 0.1, outputPer1M: 0.32 },
  // Mistral
  { name: "Mistral Medium 3.1", vendor: "Mistral", intelligence: 51, inputPer1M: 0.4, outputPer1M: 2 },
  { name: "Mistral Small 3.2", vendor: "Mistral", intelligence: 43, inputPer1M: 0.1, outputPer1M: 0.3 },
];

/** 厂商颜色（图例/散点/表格共用） */
export const AI_VENDOR_COLORS: Readonly<Record<string, string>> = {
  OpenAI: "#10a37f",
  Anthropic: "#d97757",
  Google: "#4285f4",
  xAI: "#4e5969",
  DeepSeek: "#4d6bfe",
  Moonshot: "#6e3cff",
  Zhipu: "#13a8a8",
  Alibaba: "#ff6a00",
  MiniMax: "#e0342c",
  Meta: "#0081fb",
  Mistral: "#f0a030",
};
