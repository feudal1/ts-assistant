import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// 2026-10 网关渠道变动：deepseek-v4-flash 已无渠道、grok-4.x 上游 405；
// 按可用性排序逐个降级尝试，可用 KAOYAN_MODEL 环境变量强制指定。
const MODELS = ["glm-5.2", "gpt-oss-120b", "gpt-5.6-luna", "deepseek-v4-flash"];

const PROMPTS = {
  math:
    "你是考研数学一出题专家。请出一道原创的考研数学一难度练习题（高等数学、线性代数、概率论与数理统计三选一），难度接近正式考试，不要出过于简单的初级极限题。不要声称是历年真题。" +
    "数学公式一律用 \\(...\\) 包裹（行内）或 \\[...\\]（独立成行的公式），不要用 $ 定界，不要输出无定界的裸 LaTeX。" +
    "只返回一个 JSON 对象，不要 markdown，不要其它文字。格式：" +
    '{"stem":"题干","choices":["选项A","选项B","选项C","选项D"]或null,"answer":"正确答案","analysis":"简短解析","copyText":"题干加选项，不含答案和解析"}',
  english:
    "你是考研英语一出题专家。请出一道原创练习题，类型在语法填空、短文阅读加一道选择题、英译汉或汉译英之间轮换。难度接近英语一，不要声称是历年真题。" +
    "只返回一个 JSON 对象，不要 markdown，不要其它文字。格式：" +
    '{"stem":"题干","choices":["选项A","选项B","选项C","选项D"]或null,"answer":"正确答案","analysis":"简短解析","copyText":"题干加选项，不含答案和解析"}',
  mechanical:
    "你是考研机械设计基础（机械原理+机械设计）出题专家。请出一道原创的考研专业课难度练习题，知识点在平面机构自由度计算、平面连杆机构、凸轮机构、齿轮机构与轮系传动比、带传动与链传动、螺纹连接、轴与轴承、键连接与联轴器、摩擦磨损与润滑之间轮换，题型在选择题、填空题、简答题、计算分析题之间轮换，难度接近正式考试。不要声称是历年真题。" +
    "数学公式一律用 \\(...\\) 包裹（行内）或 \\[...\\]（独立成行的公式），不要用 $ 定界，不要输出无定界的裸 LaTeX。" +
    "只返回一个 JSON 对象，不要 markdown，不要其它文字。格式：" +
    '{"stem":"题干","choices":["选项A","选项B","选项C","选项D"]或null,"answer":"正确答案","analysis":"简短解析","copyText":"题干加选项，不含答案和解析"}',
};

function normalizeBaseUrl(raw) {
  // baseUrl 可能带也可能不带 /v1（rabit 配置现在是 https://rabbitapi.online/v1）
  return String(raw).replace(/\/+$/, "").replace(/\/v1$/, "");
}

function loadRabbit() {
  if (process.env.KAOYAN_BASE_URL && process.env.KAOYAN_API_KEY) {
    return {
      baseUrl: normalizeBaseUrl(process.env.KAOYAN_BASE_URL),
      apiKey: process.env.KAOYAN_API_KEY,
    };
  }
  const cfgPath = path.join(os.homedir(), ".zcode", "v2", "provider_config.json");
  const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
  const rules = cfg?.config?.providerConfigRules?.providerRules ?? [];
  const rab =
    rules.find((r) => r?.providerName === "rab") ??
    rules.find((r) => String(r?.config?.api?.baseUrl || "").includes("rabbitapi"));
  if (!rab?.config?.api?.baseUrl || !rab?.config?.access?.apiKey) {
    throw new Error("读不到 rabbit 配置");
  }
  return {
    baseUrl: normalizeBaseUrl(rab.config.api.baseUrl),
    apiKey: String(rab.config.access.apiKey),
  };
}

/** 部分模型（如 gpt-5.6-luna）网关强制 SSE 流式返回，这里统一收口成完整文本 */
async function chatOnce({ baseUrl, apiKey, model, kind }) {
  const res = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: PROMPTS[kind] },
        { role: "user", content: "请出一道新题。只返回 JSON。" },
      ],
      temperature: 0.8,
      max_tokens: 4000,
    }),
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

function parseLoose(s) {
  try {
    return JSON.parse(s);
  } catch {
    // 模型常把 LaTeX（\int、\frac 等）直接塞进 JSON 字符串，属于非法转义；
    // 把不属于合法 JSON 转义的反斜杠补成双反斜杠再试一次
    return JSON.parse(s.replace(/\\(?!["\\\/bfnrtu])/g, "\\\\"));
  }
}

function extractJson(text) {
  let s = String(text || "").trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("模型没有返回题目 JSON");
  return parseLoose(s.slice(start, end + 1));
}

export async function generateKaoyanQuestion(subject) {
  const kind = subject === "english" || subject === "mechanical" ? subject : "math";
  const { baseUrl, apiKey } = loadRabbit();
  const models = process.env.KAOYAN_MODEL ? [process.env.KAOYAN_MODEL] : MODELS;
  let content = null;
  let usedModel = null;
  let lastErr = null;
  for (const model of models) {
    try {
      content = await chatOnce({ baseUrl, apiKey, model, kind });
      usedModel = model;
      break;
    } catch (e) {
      lastErr = e;
    }
  }
  if (content == null) {
    throw lastErr instanceof Error ? lastErr : new Error("没有可用出题模型");
  }
  const q = extractJson(content);
  const stem = String(q.stem || "").trim();
  if (!stem) throw new Error("缺少题干");
  let choices = q.choices;
  if (choices != null) {
    if (!Array.isArray(choices)) choices = null;
    else {
      choices = choices.map((c, i) => {
        const t = String(c ?? "").trim().replace(/^[A-D][\.\)、]\s*/i, "");
        return { key: String.fromCharCode(65 + i), text: t };
      }).filter((c) => c.text);
      if (!choices.length) choices = null;
    }
  }
  const answer = String(q.answer ?? "").trim() || "（未提供）";
  const analysis = String(q.analysis ?? "").trim() || "（暂无解析）";
  let copyText = String(q.copyText || "").trim();
  if (!copyText) {
    copyText = stem;
    if (choices) copyText += "\n" + choices.map((c) => `${c.key}. ${c.text}`).join("\n");
  }
  return { subject: kind, model: usedModel, stem, choices, answer, analysis, copyText };
}
