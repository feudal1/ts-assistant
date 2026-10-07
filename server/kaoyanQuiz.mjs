import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const MODEL = "deepseek-v4-flash";

const PROMPTS = {
  math:
    "你是考研数学一出题专家。请出一道原创的考研数学一难度练习题（高等数学、线性代数、概率论与数理统计三选一），难度接近正式考试，不要出过于简单的初级极限题。不要声称是历年真题。" +
    "只返回一个 JSON 对象，不要 markdown，不要其它文字。格式：" +
    '{"stem":"题干","choices":["选项A","选项B","选项C","选项D"]或null,"answer":"正确答案","analysis":"简短解析","copyText":"题干加选项，不含答案和解析"}',
  english:
    "你是考研英语一出题专家。请出一道原创练习题，类型在语法填空、短文阅读加一道选择题、英译汉或汉译英之间轮换。难度接近英语一，不要声称是历年真题。" +
    "只返回一个 JSON 对象，不要 markdown，不要其它文字。格式：" +
    '{"stem":"题干","choices":["选项A","选项B","选项C","选项D"]或null,"answer":"正确答案","analysis":"简短解析","copyText":"题干加选项，不含答案和解析"}',
};

function loadRabbit() {
  if (process.env.KAOYAN_BASE_URL && process.env.KAOYAN_API_KEY) {
    return {
      baseUrl: process.env.KAOYAN_BASE_URL.replace(/\/+$/, ""),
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
    baseUrl: String(rab.config.api.baseUrl).replace(/\/+$/, ""),
    apiKey: String(rab.config.access.apiKey),
  };
}

function extractJson(text) {
  let s = String(text || "").trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const start = s.indexOf("{");
  const end = s.rfind ? s.lastIndexOf("}") : s.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("模型没有返回题目 JSON");
  return JSON.parse(s.slice(start, end + 1));
}

export async function generateKaoyanQuestion(subject) {
  const kind = subject === "english" ? "english" : "math";
  const { baseUrl, apiKey } = loadRabbit();
  const url = `${baseUrl}/v1/chat/completions`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        { role: "system", content: PROMPTS[kind] },
        { role: "user", content: "请出一道新题。只返回 JSON。" },
      ],
      temperature: 0.8,
      max_tokens: 4000,
    }),
  });
  const raw = await res.text();
  if (!res.ok) {
    throw new Error(`出题接口 ${res.status}`);
  }
  const data = JSON.parse(raw);
  const content = data?.choices?.[0]?.message?.content || "";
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
  return { subject: kind, model: MODEL, stem, choices, answer, analysis, copyText };
}
