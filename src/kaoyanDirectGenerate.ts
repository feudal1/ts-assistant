/**
 * 考研出题·手机直连 LLM（Capacitor APK 专用）。
 * 服务端同款逻辑的精简移植（server/kaoyanQuiz.mjs）：单模型、无降级链，
 * OpenAI 兼容端点（rabbitapi），JSON/SSE 两种返回都收。
 * 端点与 Key 由 apk-kaoyan 打包脚本从 ~/.zcode/v2/provider_config.json 读出烘进包
 * （VITE_KAOYAN_DIRECT_BASE/KEY/MODEL）——包是公开可下载的，等于 key 随包公开，个人工具可接受。
 * 网页端（桌面/隧道/PWA）不启用：hasDirectConfig() 只在 Capacitor 原生 + 有配置时为真。
 * 提示词与 server/kaoyanQuiz.mjs 的 PROMPTS 保持一致，改动两边要同步。
 */
import { repairMathDelims } from "./mathRepair";

const DIRECT_BASE = import.meta.env.VITE_KAOYAN_DIRECT_BASE?.trim() ?? "";
const DIRECT_KEY = import.meta.env.VITE_KAOYAN_DIRECT_KEY?.trim() ?? "";
const DIRECT_MODEL = import.meta.env.VITE_KAOYAN_DIRECT_MODEL?.trim() ?? "";

export function hasDirectConfig(): boolean {
  return !!(DIRECT_BASE && DIRECT_KEY && DIRECT_MODEL);
}

export type DirectQuestion = {
  subject: string;
  difficulty: string;
  model: string;
  stem: string;
  choices: { key: string; text: string }[] | null;
  answer: string;
  analysis: string;
  copyText: string;
  dup: { attempts: number; similarity: number; deduped: boolean; stillSimilar?: boolean };
};

/* ---------- 提示词（与 server/kaoyanQuiz.mjs 同步） ---------- */

const DIFFICULTY_CLAUSES: Record<string, string> = {
  easy: "难度定为简单：只考单一基础知识点，思路直接、计算量小，类似教材课后基础题",
  medium: "难度定为中等：接近考研正式考试的平均难度，不要出过于简单的题",
  hard: "难度定为困难：接近考试压轴题水平，多个知识点综合，推理和计算量较大",
};

const JSON_FORMAT =
  "只返回一个 JSON 对象，不要 markdown，不要其它文字。格式：" +
  '{"stem":"题干","choices":["选项A","选项B","选项C","选项D"]或null,"answer":"正确答案","analysis":"简短解析","copyText":"题干加选项，不含答案和解析"}';

const MATH_FORMAT_CLAUSE =
  "数学公式一律用 \\(...\\) 包裹（行内）或 \\[...\\]（独立成行的公式），不要用 $ 定界，不要输出无定界的裸 LaTeX。\\( 与 \\) 只出现在公式首尾作定界，公式内部不要出现它们。";

const PROMPTS: Record<string, (diff: string) => string> = {
  math: (diff) =>
    "你是考研数学一出题专家。请出一道原创的考研数学一练习题（高等数学、线性代数、概率论与数理统计三选一），" +
    DIFFICULTY_CLAUSES[diff] +
    "。不要声称是历年真题。" +
    MATH_FORMAT_CLAUSE +
    JSON_FORMAT,
  english: (diff) =>
    "你是考研英语一出题专家。请出一道原创练习题，类型在语法填空、短文阅读加一道选择题、英译汉或汉译英之间轮换，" +
    DIFFICULTY_CLAUSES[diff] +
    "。不要声称是历年真题。" +
    JSON_FORMAT,
  mechanical: (diff) =>
    "你是考研机械设计基础（机械原理+机械设计）出题专家。请出一道原创的考研专业课练习题，知识点在平面机构自由度计算、平面连杆机构、凸轮机构、齿轮机构与轮系传动比、带传动与链传动、螺纹连接、轴与轴承、键连接与联轴器、摩擦磨损与润滑之间轮换，题型在选择题、填空题、简答题、计算分析题之间轮换，" +
    DIFFICULTY_CLAUSES[diff] +
    "。不要声称是历年真题。" +
    MATH_FORMAT_CLAUSE +
    JSON_FORMAT,
};

/* ---------- 宽松 JSON 解析（与 server parseLoose/extractJson 同步） ---------- */

function parseLoose(s: string): Record<string, unknown> {
  try {
    return JSON.parse(s) as Record<string, unknown>;
  } catch {
    // 模型常把 LaTeX（\int、\( ... \) 等）直接塞进 JSON 字符串，属于非法转义：
    // 只在字符串字面量里给裸反斜杠补 \\，\b \f \n \r \t 后跟小写字母按 LaTeX 字面量放行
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
          if ("bfnrt".includes(nxt) && /[a-z]/.test(s[i + 2] ?? "")) {
            out += "\\\\" + nxt;
            i++;
            continue;
          }
          out += c + nxt;
          i++;
          continue;
        }
        if (nxt === "u" && i + 5 < s.length && /^[0-9a-fA-F]{4}$/.test(s.slice(i + 2, i + 6))) {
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
    return JSON.parse(out) as Record<string, unknown>;
  }
}

function extractJson(text: string): Record<string, unknown> {
  let s = String(text || "").trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("模型没有返回题目 JSON");
  return parseLoose(s.slice(start, end + 1));
}

/* ---------- 查重（与 server normalizeStem/stemSimilarity 同步） ---------- */

function normalizeStem(s: unknown): string {
  return String(s ?? "")
    .toLowerCase()
    .replace(/\\[a-zA-Z]+\*?/g, "")
    .replace(/\\[(),]|[$#%&^_{}[\]~]/g, "")
    .replace(/[\s，。、；：？！,.:;?!"'“”‘’（）()【】[\]<>《》—\-…·]/g, "");
}

function stemSimilarity(a: string, b: string): number {
  const x = normalizeStem(a);
  const y = normalizeStem(b);
  if (!x.length || !y.length) return 0;
  if (x === y) return 1;
  const grams = new Map<string, number>();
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

function maxSimilarity(stem: string, priorStems: string[]): number {
  let sim = 0;
  for (const p of priorStems) {
    const s = stemSimilarity(stem, p);
    if (s > sim) sim = s;
  }
  return sim;
}

const DUP_SIMILARITY = 0.7;

/* ---------- 单次对话调用：CapacitorHttp（免 CORS）优先，fetch+SSE 兜底 ---------- */

type CapHttpLike = {
  request: (opts: {
    url: string;
    method: string;
    headers?: Record<string, string>;
    data?: unknown;
    connectTimeout?: number;
    readTimeout?: number;
  }) => Promise<{ status: number; data: unknown }>;
};

function capacitorHttp(): CapHttpLike | null {
  const cap = (window as unknown as { Capacitor?: { Plugins?: { CapacitorHttp?: CapHttpLike } } }).Capacitor;
  const http = cap?.Plugins?.CapacitorHttp;
  return typeof http?.request === "function" ? http : null;
}

/** 从完整 SSE 文本里抽出 content（OpenAI delta 或 Anthropic content_block_delta） */
function contentFromSse(text: string): string {
  let content = "";
  for (const line of text.split("\n")) {
    const p = line.trim();
    if (!p.startsWith("data:")) continue;
    try {
      const ev = JSON.parse(p.slice(5).trim()) as {
        choices?: { delta?: { content?: string }; message?: { content?: string } }[];
        delta?: { text?: string };
        type?: string;
      };
      const oc = ev.choices?.[0]?.delta?.content ?? ev.choices?.[0]?.message?.content;
      if (typeof oc === "string") content += oc;
      if (ev.type === "content_block_delta" && ev.delta?.text) content += ev.delta.text;
    } catch {
      // 非 JSON 行跳过
    }
  }
  return content;
}

function contentFromJson(raw: unknown): string {
  if (typeof raw === "string") return raw;
  const data = raw as {
    choices?: { message?: { content?: string }; text?: string }[];
    content?: { type?: string; text?: string }[];
  };
  const oc = data?.choices?.[0]?.message?.content ?? data?.choices?.[0]?.text;
  if (typeof oc === "string") return oc;
  if (Array.isArray(data?.content)) {
    return data.content
      .map((b) => (b?.type === "text" || typeof b?.text === "string" ? b?.text ?? "" : ""))
      .join("");
  }
  return "";
}

async function chatOnce(system: string, user: string): Promise<string> {
  const url = `${DIRECT_BASE}/v1/chat/completions`;
  const headers = { Authorization: `Bearer ${DIRECT_KEY}`, "Content-Type": "application/json" };
  const body = {
    model: DIRECT_MODEL,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    temperature: 0.8,
    max_tokens: 4000,
  };
  const http = capacitorHttp();
  if (http) {
    // 原生请求不走 WebView 网络栈：没有 CORS 问题，返回完整 body（JSON 字符串或整段 SSE）
    const res = await http.request({
      url,
      method: "POST",
      headers,
      data: body,
      connectTimeout: 15000,
      readTimeout: 120000,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`出题接口 ${DIRECT_MODEL} ${res.status}`);
    }
    const rawText = typeof res.data === "string" ? res.data : JSON.stringify(res.data);
    const ctLike = rawText.trimStart();
    let content = ctLike.startsWith("data:") || rawText.includes("\ndata:")
      ? contentFromSse(rawText)
      : contentFromJson(rawText);
    if (!content.trim()) content = contentFromSse(rawText);
    if (!content.trim()) throw new Error(`${DIRECT_MODEL} 返回为空`);
    return content;
  }
  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`出题接口 ${DIRECT_MODEL} ${res.status}`);
  const ct = res.headers.get("content-type") || "";
  let content = "";
  if (ct.includes("event-stream") && res.body) {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      content += contentFromSse(lines.join("\n"));
    }
  } else {
    content = contentFromJson(JSON.parse(await res.text()));
  }
  if (!content.trim()) throw new Error(`${DIRECT_MODEL} 返回为空`);
  return content;
}

/* ---------- 出题主流程（与 server generateKaoyanQuestion 同步：3 次重试 + 查重兜底） ---------- */

function normalizeDifficulty(level: string): string {
  return level === "medium" || level === "hard" ? level : "easy";
}

function normalizeRequirement(raw: string): string {
  return String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
}

function finalizeKaoyanQuestion(
  kind: string,
  diff: string,
  stem: string,
  q: Record<string, unknown>,
  dup: DirectQuestion["dup"],
  req = "",
): DirectQuestion {
  let choices = q.choices as unknown;
  if (choices != null) {
    if (!Array.isArray(choices)) choices = null;
    else {
      const mapped = (choices as unknown[])
        .map((c, i) => {
          const t = repairMathDelims(String(c ?? "").trim().replace(/^[A-D][.、)]\s*/i, ""));
          return { key: String.fromCharCode(65 + i), text: t };
        })
        .filter((c) => c.text);
      choices = mapped.length ? mapped : null;
    }
  }
  const answer = repairMathDelims(String(q.answer ?? "").trim()) || "（未提供）";
  const analysis = repairMathDelims(String(q.analysis ?? "").trim()) || "（暂无解析）";
  let copyText = repairMathDelims(String(q.copyText || "").trim());
  if (!copyText) {
    copyText = stem;
    if (choices) copyText += "\n" + choices.map((c) => `${c.key}. ${c.text}`).join("\n");
  }
  return {
    subject: kind,
    difficulty: diff,
    model: DIRECT_MODEL,
    ...(req ? { req } : {}),
    stem,
    choices: choices as DirectQuestion["choices"],
    answer,
    analysis,
    copyText,
    dup,
  };
}

export async function directGenerateKaoyanQuestion(opts: {
  subject: string;
  difficulty: string;
  requirement: string;
  priorStems: string[];
}): Promise<DirectQuestion> {
  const kind = opts.subject === "english" || opts.subject === "mechanical" ? opts.subject : "math";
  const diff = normalizeDifficulty(opts.difficulty);
  const req = normalizeRequirement(opts.requirement);
  const priorStems = opts.priorStems.filter(Boolean);
  const avoidClause = priorStems.length
    ? "\n\n下面这些题最近出过，新题的考点、题设数据和问法都不要与它们重复：\n" +
      priorStems
        .slice(0, 15)
        .map((s, i) => (s.length > 120 ? `${i + 1}. ${s.slice(0, 120)}…` : `${i + 1}. ${s}`))
        .join("\n")
    : "";
  const reqClause = req ? `\n\n出题要求：围绕「${req}」出题，考点和题设必须紧扣这个要求，不要偏离。` : "";

  let lastErr: unknown = null;
  let best: { stem: string; q: Record<string, unknown>; sim: number } | null = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    let content: string;
    try {
      content = await chatOnce(PROMPTS[kind](diff), `请出一道新题。只返回 JSON。${reqClause}${avoidClause}`);
    } catch (e) {
      lastErr = e;
      break;
    }
    let q: Record<string, unknown>;
    try {
      q = extractJson(content);
    } catch (e) {
      lastErr = e;
      continue;
    }
    const stem = repairMathDelims(String(q.stem || "").trim());
    if (!stem) {
      lastErr = new Error("缺少题干");
      continue;
    }
    const sim = maxSimilarity(stem, priorStems);
    if (!best || sim < best.sim) best = { stem, q, sim };
    if (sim < DUP_SIMILARITY) {
      return finalizeKaoyanQuestion(kind, diff, stem, q, { attempts: attempt, similarity: sim, deduped: attempt > 1 }, req);
    }
  }
  if (!best) {
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr ?? "出题失败"));
  }
  return finalizeKaoyanQuestion(kind, diff, best.stem, best.q, {
    attempts: 3,
    similarity: best.sim,
    deduped: true,
    stillSimilar: true,
  }, req);
}

/** 本地时区 YYYY-MM-DD（与 server todayKey 一致），直连出的题进手机镜像题库时用 */
export function todayKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
