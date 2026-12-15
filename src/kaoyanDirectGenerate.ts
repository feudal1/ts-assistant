/**
 * 考研出题·手机直连 LLM（Capacitor APK 专用）。
 * 服务端同款逻辑的精简移植（server/kaoyanQuiz.mjs）：单模型、无降级链，
 * OpenAI 兼容端点（rabbitapi），JSON/SSE 两种返回都收。
 * 端点/Key/模型：App 内「API 设置」手动填的三件套列表（localStorage，只存这台手机），
 * 按顺序尝试、一个不行退下一个。APK 分发版不烘任何默认值。
 * 网页端（桌面/隧道/PWA）不启用：hasDirectConfig() 只在 Capacitor 原生 + 有配置时为真。
 * 提示词与 server/kaoyanQuiz.mjs 的 PROMPTS 保持一致，改动两边要同步。
 */
import { repairMathDelims } from "./mathRepair";
import { resolveDirectConfigs, type DirectLlmConfig } from "./kaoyanDirectConfig";
import {
  parsePaperAnnotations,
  type AiPaperAnnotation,
} from "./kaoyanPaperAnnotations";

export function hasDirectConfig(): boolean {
  return resolveDirectConfigs().length > 0;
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
  "数学公式一律用 \\(...\\) 包裹（行内）或 \\[...\\]（独立成行的公式），不要用 $ 定界，不要输出无定界的裸 LaTeX。\\( 与 \\) 只出现在公式首尾作定界，公式内部不要出现它们。" +
  "JSON 字符串里的 LaTeX 反斜杠都要转义写两个（矩阵换行 \\\\ 要写成四个反斜杠）。";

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

/* ---------- 宽松 JSON 解析（server parseLoose/extractJson 的超集：多两级单引号/裸 key 兜底） ---------- */

/** 只在双引号字符串之外把 ' 换成 "（字符串内的英文撇号不受影响） */
function swapSingleQuotes(s: string): string {
  let out = "";
  let inStr = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      out += c;
      if (c === "\\") {
        out += s[i + 1] ?? "";
        i++;
        continue;
      }
      if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') {
      inStr = true;
      out += c;
      continue;
    }
    out += c === "'" ? '"' : c;
  }
  return out;
}

/** 兜底：{stem: ...} / ,answer: 这类裸 key 补上引号（只在严格解析全失败后才用） */
function quoteBareKeys(s: string): string {
  return s.replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":');
}

function parseLoose(s: string): Record<string, unknown> {
  // 模型常把 LaTeX（\int、\( ... \) 等）直接塞进 JSON 字符串，属于非法转义：
  // 只在字符串字面量里给裸反斜杠补 \\，\b \f \n \r \t 后跟小写字母按 LaTeX 字面量放行
  let repaired = "";
  let inStr = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (!inStr) {
      repaired += c;
      if (c === '"') inStr = true;
      continue;
    }
    if (c === "\\") {
      const nxt = s[i + 1] ?? "";
      if ('"\\/bfnrt'.includes(nxt)) {
        if ("bfnrt".includes(nxt) && /[a-z]/.test(s[i + 2] ?? "")) {
          repaired += "\\\\" + nxt;
          i++;
          continue;
        }
        repaired += c + nxt;
        i++;
        continue;
      }
      if (nxt === "u" && i + 5 < s.length && /^[0-9a-fA-F]{4}$/.test(s.slice(i + 2, i + 6))) {
        repaired += s.slice(i, i + 6);
        i += 5;
        continue;
      }
      repaired += "\\\\";
      continue;
    }
    if (c === '"') inStr = false;
    repaired += c;
  }
  // 依次尝试：原文 → 反斜杠修复 → 单引号转双引号 → 裸 key 补引号
  const candidates = [s, repaired];
  const swapped = swapSingleQuotes(repaired);
  if (swapped !== repaired) candidates.push(swapped);
  const keyed = quoteBareKeys(swapped);
  if (keyed !== swapped) candidates.push(keyed);
  let lastErr: unknown = null;
  for (const c of candidates) {
    try {
      return JSON.parse(c) as Record<string, unknown>;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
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
  if (typeof raw === "string") {
    // 字符串形态：可能是 JSON 文本（信封）也可能是 SSE/其它，先试解析信封
    const t = raw.trim();
    if (!t) return "";
    if (t.startsWith("{") || t.startsWith("[")) {
      try {
        return contentFromJson(JSON.parse(t));
      } catch {
        return raw;
      }
    }
    return raw;
  }
  const data = raw as {
    choices?: { message?: { content?: string }; text?: string }[];
    content?: { type?: string; text?: string }[];
    error?: { message?: string };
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

/** 错误响应体里抠 message（{"error":{"message":"..."}} 或 {"message":"..."}），抠不到返回空 */
function errorDetailFromBody(raw: unknown): string {
  let data: unknown = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch {
      return "";
    }
  }
  const msg = (data as { error?: { message?: unknown }; message?: unknown })?.error?.message
    ?? (data as { message?: unknown })?.message;
  return typeof msg === "string" && msg.trim() ? `：${msg.trim().slice(0, 120)}` : "";
}

/**
 * 单次对话调用：按配置列表顺序逐个尝试，一个失败（网络/HTTP 错/空回复）自动退下一个，
 * 全部失败才抛错（错误里带各配置的失败原因）。返回实际用成功的配置，供调用方记录 model。
 */
async function chatOnce(
  system: string,
  user: string,
  opts?: { images?: string[]; config?: DirectLlmConfig },
): Promise<{ content: string; config: DirectLlmConfig }> {
  const configs = opts?.config ? [opts.config] : resolveDirectConfigs();
  if (!configs.length) throw new Error("未配置直连 API（App 内「API 设置」里填地址/Key/模型）");
  const images = opts?.images ?? [];
  const errs: string[] = [];
  let tried = 0;
  for (const cfg of configs) {
    // 内置免费模型明确标了 vision=false 的不能看图，带图请求跳过不白试
    if (images.length && cfg.vision === false) continue;
    tried++;
    try {
      const content = await chatOnceSingle(system, user, cfg, images);
      return { content, config: cfg };
    } catch (e) {
      errs.push(e instanceof Error ? e.message : String(e));
    }
  }
  if (!tried) throw new Error("没有支持图片输入的配置（批改需要视觉模型）");
  const detail = errs.length > 1 ? `（${errs.length} 个配置都试过）：${errs.join("；")}` : `：${errs[0] ?? "直连失败"}`;
  throw new Error(`直连 API 全部失败${detail}`);
}

async function chatOnceSingle(
  system: string,
  user: string,
  cfg: DirectLlmConfig,
  images: string[],
): Promise<string> {
  // base 以 /chat/completions 结尾视为完整端点（智谱 /api/paas/v4、coding plan /api/coding/paas/v4
  // 这类非 /v1 路径只能靠完整端点表达），否则按惯例拼 /v1/chat/completions
  const url = /\/chat\/completions$/i.test(cfg.baseUrl)
    ? cfg.baseUrl
    : `${cfg.baseUrl}/v1/chat/completions`;
  const headers = { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json" };
  const userContent = images.length
    ? [
        { type: "text", text: user },
        ...images.map((u) => ({ type: "image_url", image_url: { url: u } })),
      ]
    : user;
  const body = {
    model: cfg.model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: userContent },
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
      throw new Error(`直连接口 ${cfg.model} ${res.status}${errorDetailFromBody(res.data)}`);
    }
    const rawText = typeof res.data === "string" ? res.data : JSON.stringify(res.data);
    const ctLike = rawText.trimStart();
    let content = ctLike.startsWith("data:") || rawText.includes("\ndata:")
      ? contentFromSse(rawText)
      : contentFromJson(res.data ?? rawText);
    if (!content.trim()) content = contentFromSse(rawText);
    if (!content.trim()) {
      const detail = errorDetailFromBody(res.data);
      throw new Error(detail ? `${cfg.model} 返回错误${detail}` : `${cfg.model} 返回为空`);
    }
    return content;
  }
  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
  if (!res.ok) {
    let detail = "";
    try {
      detail = errorDetailFromBody(await res.text());
    } catch {
      // 读 body 失败就只报状态码
    }
    throw new Error(`直连接口 ${cfg.model} ${res.status}${detail}`);
  }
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
  if (!content.trim()) throw new Error(`${cfg.model} 返回为空`);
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
  model = "",
): DirectQuestion {
  let choices: { key: string; text: string }[] | null = null;
  const rawChoices = q.choices;
  if (Array.isArray(rawChoices)) {
    const mapped = rawChoices.map((c, i) => {
      const t = repairMathDelims(String(c ?? "").trim().replace(/^[A-D][.、)]\s*/i, ""));
      return { key: String.fromCharCode(65 + i), text: t };
    }).filter((c) => c.text);
    if (mapped.length) choices = mapped;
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
    model,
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
  let usedModel = "";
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
      const r = await chatOnce(PROMPTS[kind](diff), `请出一道新题。只返回 JSON。${reqClause}${avoidClause}`);
      content = r.content;
      usedModel = r.config.model;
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
      return finalizeKaoyanQuestion(kind, diff, stem, q, { attempts: attempt, similarity: sim, deduped: attempt > 1 }, req, usedModel);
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
  }, req, usedModel);
}

/* ---------- AI 批改直连（与 server/kaoyanQuiz.mjs checkKaoyanWork 同步，acceptance=false 分支） ---------- */

const CHECK_SUBJECT: Record<string, string> = {
  math: "考研数学一",
  english: "考研英语一",
  mechanical: "考研机械设计基础",
};

/** 手机直连批改：草稿文本 + 手写截图走配置的 OpenAI 兼容视觉模型，不经过电脑 */
export async function directCheckKaoyanWork(opts: {
  subject: string;
  stem: string;
  answer: string;
  analysis: string;
  draft: string;
  draftImage?: string | null;
  blank?: boolean;
}): Promise<{ review: string; model: string }> {
  if (!resolveDirectConfigs().length) throw new Error("未配置直连 API");
  const kind = opts.subject === "english" || opts.subject === "mechanical" ? opts.subject : "math";
  const stemText = String(opts.stem || "").trim();
  if (!stemText) throw new Error("缺少题干");
  const blank = opts.blank === true;
  const draftText = blank ? "" : String(opts.draft || "").trim();
  const images: string[] = [];
  const di = blank ? "" : String(opts.draftImage || "");
  if (di) {
    if (!/^data:image\/(png|jpe?g);base64,/.test(di)) throw new Error("手写截图格式不对");
    if (di.length > 8000000) throw new Error("手写截图太大");
    images.push(di);
  }
  if (!blank && !draftText && !images.length) throw new Error("草稿是空的");
  const system =
    `你是${CHECK_SUBJECT[kind]}辅导老师，负责批改学生的解题草稿。学生草稿可能不完整、分块记录，公式可能用 LaTeX 记，` +
    "也可能是一张手写笔迹的截图（题目本身可能也贴在纸上，只需当上下文，不用批改题目本身）。批改要求：" +
    "0) 有手写截图时，先如实转写你在图上真正看清的手写内容，写在开头「手写转写：」后面（一行即可，保留原顺序，公式照样用 LaTeX）；" +
    "字迹潦草、笔画不全、拿不准的字一律标（？），不要凭题目难度猜成公式、字母或解题步骤——看错一个字就会错判整道题；" +
    "不要从潦草字形联想出选项字母或答案：只有纸上清楚写出 A/B/C/D 或数字，才算学生作答了选项。" +
    "1) 逐步核对草稿里的每一步：对的简要确认，错的指出具体错在哪一步、为什么错；" +
    "2) 草稿没写完或思路断了的部分，补出正确解法要点；" +
    "2.5) 学生基础薄弱：**每次批改无论草稿写了什么（空白、没做完、做错、做对，或没写疑问），讲解部分都必须当成零基础完整讲清楚**——" +
    "草稿里写了疑问（如「这啥」「什么意思」「看不懂」）就先正面回答它，没写疑问就直接开始讲解；" +
    "把用到的每个记号读出来讲清含义（如 \\(X\\sim N(0,1)\\) 是「X 服从均值为 0、方差为 1 的正态分布」，\\(E\\) 是期望，\\(D\\) 是方差）；" +
    "每个公式和性质都先用一句话讲直觉，再从定义或简单展开把推导写出来，禁止只写「由某某公式得」——" +
    "例如 \\(D(X)=E(X^2)-[E(X)]^2\\) 要从 \\(D(X)=E[(X-E(X))^2]\\) 展开成 \\(E(X^2)-2E(X)E(X)+[E(X)]^2\\) 推出来，" +
    "期望线性性 \\(E(aX+b)=aE(X)+b\\) 要说明期望是「按概率加权平均」所以能逐项相加，标准正态的 \\(E(X)=0\\)（密度曲线关于 y 轴对称、正负抵消）与 \\(D(X)=1\\) 也要解释来由，不能当已知；" +
    "推完再代本题的数字，最后才写答案。即使学生做对了，也要把用到的公式怎么来的讲出来，不能只给答案。" +
    "3) 最后给总分（满分 10 分）和一句话总结。" +
    "只按转写出来的内容判分：纸上没写的步骤一律算未作答，不能因为题目简单就假设学生心里做过、写成做过。" +
    "输出简体中文，数学公式一律用 \\(...\\) 定界，条理用短段落和编号，不要客套。" +
    (blank ? "注意：学生交的是白卷，完全没有作答。直接按 0 分处理：给出总分 0 分，然后用正确解法要点完整讲解这道题怎么做，不要凭空编造学生写过的内容。" : "");
  const user =
    `【题目】\n${stemText}\n\n【参考答案】\n${String(opts.answer || "").trim() || "（无）"}\n` +
    `${String(opts.analysis || "").trim()}\n\n【学生草稿】\n${blank ? "（白卷：学生没有作答）" : draftText || "（手写草稿，见附图）"}\n\n请批改。`;
  const r = await chatOnce(system, user, { images });
  return { review: repairMathDelims(r.content.trim()), model: r.config.model };
}

/* ---------- 草稿纸 AI 红笔批注 / 针对手写部分的进一步讲解（与 server/kaoyanQuiz.mjs 同步） ---------- */

const PAPER_ANNOTATION_SYSTEM =
  "输入是一张学生草稿纸截图：图上画了 0~100 的百分比坐标网格（横向 x、纵向 y，左上角 (0,0)，右下角 (100,100)），" +
  "网格只是给你标位置用的，不要批注网格本身。请用老师红笔批改的方式，只标最关键的 1~8 处：\n" +
  "- circle：圈出写错或要重点讲的一个式子/一行字（x,y 是圈心，r 是半径）；\n" +
  "- cross：在明显错误处打叉；check：在正确的关键步骤打勾；\n" +
  "- text：在旁边空白处写一句简短红字（不超过 18 字），如「这里漏了方差」「先算 E(X)」；\n" +
  "- underline：在关键式子下面画线；arrow：画箭头指向要说明的位置（给 x1,y1,x2,y2）。\n" +
  "所有坐标都是 0~100 的百分比（x 按图片宽度、y 按图片高度）。位置必须对得上图上真实存在的内容，" +
  "不要压住原字，拿不准就不标，不要编造。\n" +
  "只返回一个 JSON 对象，不要 markdown 代码块、不要解释。格式：" +
  '{"annotations":[{"type":"circle","x":40,"y":30,"r":8},{"type":"cross","x":25,"y":12},{"type":"check","x":70,"y":20},{"type":"text","x":55,"y":45,"text":"这里漏了方差"},{"type":"underline","x1":20,"y1":35,"x2":60,"y2":35},{"type":"arrow","x1":55,"y1":40,"x2":45,"y2":32}]}' +
  "。没有可标的位置就返回 {\"annotations\":[]}。";

export async function directAnnotateKaoyanPaper(opts: {
  subject: string;
  stem: string;
  answer: string;
  analysis: string;
  draft: string;
  draftImage: string;
  review: string;
}): Promise<{ annotations: AiPaperAnnotation[]; model: string }> {
  if (!resolveDirectConfigs().length) throw new Error("未配置直连 API");
  const kind = opts.subject === "english" || opts.subject === "mechanical" ? opts.subject : "math";
  const stemText = String(opts.stem || "").trim();
  if (!stemText) throw new Error("缺少题干");
  const di = String(opts.draftImage || "");
  if (!/^data:image\/(png|jpe?g);base64,/.test(di)) throw new Error("手写截图格式不对");
  if (di.length > 8000000) throw new Error("手写截图太大");
  const user =
    `【题目】\n${stemText}\n\n【参考答案】\n${String(opts.answer || "").trim() || "（无）"}\n` +
    `${String(opts.analysis || "").trim()}\n\n【学生草稿（文字）】\n${String(opts.draft || "").trim() || "（无）"}\n` +
    `\n【你刚才的批改意见】\n${String(opts.review || "").trim() || "（无）"}\n` +
    "\n附图是学生手写草稿纸（带 0~100 坐标网格）。请用红笔在图上做批注，只返回 JSON。";
  const r = await chatOnce(
    `你是${CHECK_SUBJECT[kind]}辅导老师，负责用红笔批改学生草稿。` + PAPER_ANNOTATION_SYSTEM,
    user,
    { images: [di] },
  );
  return { annotations: parsePaperAnnotations(r.content), model: r.config.model };
}

function explainAnnotationBrief(annotations: unknown): string {
  // 客户端可能传模型原始百分比批注（type），也可能传已换算纸面坐标的批注（kind）；只取类型/红字/说明
  const list = Array.isArray(annotations)
    ? annotations
    : annotations && Array.isArray((annotations as { annotations?: unknown[] }).annotations)
      ? ((annotations as { annotations: unknown[] }).annotations)
      : [];
  if (!list.length) return "（无纸上批注）";
  const lines = list
    .map((a) => {
      const item = (a ?? {}) as { type?: unknown; kind?: unknown; text?: unknown; note?: unknown };
      const type = String(item.type ?? item.kind ?? "").trim().toLowerCase();
      const text = String(item.text ?? "").trim();
      const note = String(item.note ?? "").trim();
      const what =
        type === "text"
          ? `红字「${text}」`
          : type === "circle"
            ? "红圈"
            : type === "cross"
              ? "红叉"
              : type === "check"
                ? "红勾"
                : type === "underline"
                  ? "红下划线"
                  : type === "arrow"
                    ? "红箭头"
                    : "";
      if (!what) return "";
      return `- ${what}${note ? `：${note}` : ""}`;
    })
    .filter(Boolean)
    .join("\n");
  return lines || "（无纸上批注）";
}

const EXPLAIN_SYSTEM =
  "你刚才批改过学生的这道题草稿（批改意见见下），学生现在要求针对草稿纸上的手写部分做进一步讲解。要求：" +
  "1) 对着手写截图，把学生写的每一步逐条讲清楚：这一步在算什么、为什么这么写、对的为什么对、错的错在哪、应该怎么改；" +
  "2) 对你在纸上写的红笔批注（见批注列表）逐条解释为什么这样标；" +
  "3) 学生基础薄弱：把用到的记号、公式先用一句话讲直觉，再从定义或简单展开把推导写出来，" +
  "禁止只写「由某某公式得」；即使学生做对了也要讲清为什么；" +
  "4) 输出简体中文，数学公式一律用 \\(...\\) 定界，条理清晰，不要客套。" +
  "这是把批改意见换一种更细致的方式重讲，重点讲手写内容和纸上批注，不要只重复抄一遍批改意见。";

export async function directExplainKaoyanWork(opts: {
  subject: string;
  stem: string;
  answer: string;
  analysis: string;
  draft: string;
  draftImage?: string | null;
  review: string;
  annotations?: unknown;
}): Promise<{ explanation: string; model: string }> {
  if (!resolveDirectConfigs().length) throw new Error("未配置直连 API");
  const kind = opts.subject === "english" || opts.subject === "mechanical" ? opts.subject : "math";
  const stemText = String(opts.stem || "").trim();
  if (!stemText) throw new Error("缺少题干");
  const images: string[] = [];
  const di = String(opts.draftImage || "");
  if (di) {
    if (!/^data:image\/(png|jpe?g);base64,/.test(di)) throw new Error("手写截图格式不对");
    if (di.length > 8000000) throw new Error("手写截图太大");
    images.push(di);
  }
  const user =
    `【题目】\n${stemText}\n\n【参考答案】\n${String(opts.answer || "").trim() || "（无）"}\n` +
    `${String(opts.analysis || "").trim()}\n\n【学生草稿（文字）】\n${String(opts.draft || "").trim() || "（无）"}\n` +
    `\n【你刚才的批改意见】\n${String(opts.review || "").trim() || "（无）"}\n` +
    `\n【你在纸上写的红笔批注】\n${explainAnnotationBrief(opts.annotations)}\n` +
    "\n请针对学生手写的内容和你的纸上批注进一步讲解。";
  const r = await chatOnce(`你是${CHECK_SUBJECT[kind]}辅导老师。` + EXPLAIN_SYSTEM, user, { images });
  return { explanation: repairMathDelims(r.content.trim()), model: r.config.model };
}

/** 「API 设置」里测试连接：用传入（未保存）的配置发一条最小请求 */
export async function testDirectLlm(cfg: DirectLlmConfig): Promise<string> {
  const r = await chatOnce("你是助手。", "只回复两个字：好的", { config: cfg });
  return r.content.trim().slice(0, 60) || "（空回复）";
}

/** 本地时区 YYYY-MM-DD（与 server todayKey 一致），直连出的题进手机镜像题库时用 */
export function todayKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
