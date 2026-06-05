import type { SwCommandBridgeClient } from "./client.js";
import type { VlmService } from "./dashscope.js";
import type { BridgeEquationInfo } from "./types.js";
import {
  normalizeEquationKeyword,
  normalizeEquationValueText,
  tryParseRelativeValueDirective,
} from "./equationUtils.js";

export async function buildEquationSnapshotForLlm(
  client: SwCommandBridgeClient,
  maxCount: number,
): Promise<string> {
  try {
    const { success, equations } =
      await client.listCurrentVariantEquations("");
    if (!success || !equations?.length) return "(当前无法读取方程式快照)";
    const take = Math.max(1, Math.min(maxCount, equations.length));
    const lines: string[] = [];
    for (let i = 0; i < take; i++) {
      const e = equations[i]!;
      lines.push(`- [${e.part}] #${e.index} ${e.variable} = ${e.value}`);
    }
    if (equations.length > take) {
      lines.push(`... 其余 ${equations.length - take} 条省略`);
    }
    return lines.join("\n");
  } catch {
    return "(当前无法读取方程式快照)";
  }
}

function extractJsonObject(raw: string): string | null {
  const text = (raw ?? "").trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  return text.slice(start, end + 1);
}

export function tryExtractEquationUpdateIntentByRule(
  input: string,
): { ok: true; keyword: string; targetValue: string } | { ok: false } {
  let t = (input ?? "").trim();
  if (!t) return { ok: false };

  const hasChangeVerb =
    t.includes("改为") ||
    t.includes("改成") ||
    t.includes("改到") ||
    t.includes("设置为") ||
    t.includes("设为") ||
    t.includes("修改为") ||
    (t.startsWith("修改") && t.includes("为"));
  if (!hasChangeVerb) return { ok: false };

  let m = t.match(/(.+?)(?:改为|改成|改到|设置为|设为|修改为)\s*([^\s，。；;]+)/);
  if (!m) {
    m = t.match(/^修改\s*(.+?)\s*为\s*([^\s，。；;]+)$/);
    if (!m) return { ok: false };
  }
  const keyword = normalizeEquationKeyword(m[1] ?? "");
  const targetValue = normalizeEquationValueText(m[2] ?? "");
  if (!keyword || !targetValue) return { ok: false };
  return { ok: true, keyword, targetValue };
}

export function tryParseEquationUpdateIntentJson(
  raw: string,
): { ok: true; variable: string; value: string } | { ok: false } {
  const json = extractJsonObject(raw);
  if (!json) return { ok: false };
  try {
    const obj = JSON.parse(json) as {
      intent?: string;
      variable?: string;
      value?: string;
    };
    const intent = (obj.intent ?? "").trim().toLowerCase();
    if (intent !== "update_equation") return { ok: false };
    const variable = (obj.variable ?? "").trim();
    const value = (obj.value ?? "").trim();
    if (!variable || !value) return { ok: false };
    return { ok: true, variable, value };
  } catch {
    return { ok: false };
  }
}

export async function tryExtractEquationUpdateIntentHybridAsync(
  input: string,
  llm: VlmService,
  client: SwCommandBridgeClient,
): Promise<{ isMatch: boolean; equationKeyword: string; targetValue: string }> {
  const t = (input ?? "").trim();
  if (!t) return { isMatch: false, equationKeyword: "", targetValue: "" };

  try {
    const equationsSnapshot = await buildEquationSnapshotForLlm(client, 80);
    const llmPrompt = `请从下面这句中文中提取「是否要修改方程变量值」。
只返回 JSON，不要解释，不要 Markdown。

字段要求：
- intent: update_equation 或 other
- variable: 变量关键词（没有就空字符串）
- value: 目标值（没有就空字符串）；相对修改用「加 200」「减 10」或「+200」「-10」这类写法，不要用纯数字当增量除非是绝对目标值
- confidence: 0~1
- 若用户句子里有「大于/小于某数」等阈值，那是筛选当前值的语义，仍把 variable 写成其说的变量关键词即可（阈值由程序从原句解析）

当前机型方程式快照（用于你理解变量名）：
${equationsSnapshot}

用户输入：${t}`;

    const llmRaw = await llm.callTextAsync(
      llmPrompt,
      undefined,
      "你是 CAD 指令解析器，只输出严格 JSON。",
    );
    const parsed = tryParseEquationUpdateIntentJson(llmRaw);
    if (parsed.ok) {
      const equationKeyword = normalizeEquationKeyword(parsed.variable);
      const targetValue = normalizeEquationValueText(parsed.value);
      if (equationKeyword && targetValue) {
        return { isMatch: true, equationKeyword, targetValue };
      }
    }
  } catch {
    /* fall through */
  }

  const rule = tryExtractEquationUpdateIntentByRule(t);
  if (rule.ok) {
    return {
      isMatch: true,
      equationKeyword: rule.keyword,
      targetValue: rule.targetValue,
    };
  }
  return { isMatch: false, equationKeyword: "", targetValue: "" };
}

export function tryExtractRelativeBatchEquationTasksByRule(
  input: string,
): { ok: true; tasks: { keyword: string; delta: number }[] } | { ok: false } {
  const t = (input ?? "").trim();
  if (!t) return { ok: false };

  const opMatch = t.match(/(加|减)\s*([+-]?\d+(?:\.\d+)?)/);
  if (!opMatch) return { ok: false };

  const amount = Number.parseFloat(opMatch[2]!);
  if (!Number.isFinite(amount)) return { ok: false };
  const delta = opMatch[1] === "减" ? -Math.abs(amount) : Math.abs(amount);

  let before = t.slice(0, opMatch.index ?? 0);
  before = before
    .replace(/分别/g, "")
    .replace(/都/g, "")
    .replace(/把/g, "")
    .replace(/将/g, "")
    .replace(/请/g, "")
    .trim();
  if (!before) return { ok: false };

  before = before.replace(
    /(?<=[长宽高深厚径孔距数值量])(?=[\u4e00-\u9fa5A-Za-z_])/g,
    "|",
  );
  const pieces = before
    .split(/和|及|并且|还有|、|,|，|\|/)
    .map((x) => normalizeEquationKeyword(x))
    .filter((x) => x.trim());
  const uniq = [...new Set(pieces.map((x) => x.toLowerCase()))].map(
    (low) => pieces.find((p) => p.toLowerCase() === low)!,
  );
  if (uniq.length < 2) return { ok: false };
  return {
    ok: true,
    tasks: uniq.map((keyword) => ({ keyword, delta })),
  };
}

export function tryParseRelativeBatchTasksJson(
  raw: string,
): { ok: true; tasks: { keyword: string; delta: number }[] } | { ok: false } {
  const json = extractJsonObject(raw);
  if (!json) return { ok: false };
  try {
    const obj = JSON.parse(json) as {
      intent?: string;
      tasks?: Array<{ variable?: string; op?: string; amount?: number }>;
    };
    const intent = (obj.intent ?? "").trim().toLowerCase();
    if (intent !== "relative_batch_update") return { ok: false };
    const arr = obj.tasks;
    if (!Array.isArray(arr) || !arr.length) return { ok: false };

    const tasks: { keyword: string; delta: number }[] = [];
    for (const item of arr) {
      const keyword = normalizeEquationKeyword(item?.variable ?? "");
      const op = (item?.op ?? "").trim().toLowerCase();
      const amount = Number(item?.amount);
      if (!keyword || !Number.isFinite(amount)) continue;
      const delta = op === "sub" ? -Math.abs(amount) : Math.abs(amount);
      tasks.push({ keyword, delta });
    }
    const seen = new Set<string>();
    const uniqTasks = tasks.filter((x) => {
      const k = x.keyword.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (!uniqTasks.length) return { ok: false };
    return { ok: true, tasks: uniqTasks };
  } catch {
    return { ok: false };
  }
}

export async function tryExtractRelativeBatchEquationTasksHybridAsync(
  input: string,
  llm: VlmService,
  client: SwCommandBridgeClient,
): Promise<{ keyword: string; delta: number }[]> {
  const t = (input ?? "").trim();
  if (!t) return [];

  try {
    const equationsSnapshot = await buildEquationSnapshotForLlm(client, 120);
    const llmPrompt = `请从下面这句中文中提取「批量相对修改方程变量」的任务。
只返回 JSON，不要解释，不要 Markdown。

JSON 格式：
{
  "intent": "relative_batch_update" 或 "other",
  "tasks": [
    { "variable": "变量名", "op": "add" 或 "sub", "amount": 数字 }
  ]
}

要求：
- 只有当是「两个及以上变量」且表达的是相对变化（加/减）时，intent 才是 relative_batch_update
- 若无法确定，返回 intent=other

当前机型方程式快照（用于你理解变量名）：
${equationsSnapshot}

用户输入：${t}`;

    const llmRaw = await llm.callTextAsync(
      llmPrompt,
      undefined,
      "你是 CAD 指令解析器，只输出严格 JSON。",
    );
    const parsed = tryParseRelativeBatchTasksJson(llmRaw);
    if (parsed.ok && parsed.tasks.length >= 2) return parsed.tasks;
  } catch {
    /* rule fallback */
  }

  const rule = tryExtractRelativeBatchEquationTasksByRule(t);
  return rule.ok ? rule.tasks : [];
}

export function tryExtractAbsoluteBatchEquationTasksByRule(
  input: string,
): { ok: true; tasks: { keyword: string; targetValue: string }[] } | {
  ok: false;
} {
  const t = (input ?? "").trim();
  if (!t) return { ok: false };

  const m = t.match(/(.+?)(?:都)?\s*(?:改为|改成|改到|设置为|设为|修改为)\s*([^\s，。；;]+)/);
  if (!m) return { ok: false };

  let before = (m[1] ?? "")
    .trim()
    .replace(/分别/g, "")
    .replace(/都/g, "")
    .replace(/把/g, "")
    .replace(/将/g, "")
    .replace(/请/g, "")
    .trim();
  const targetValue = normalizeEquationValueText(m[2] ?? "");
  if (!before || !targetValue) return { ok: false };

  before = before.replace(
    /(?<=[长宽高深厚径孔距数值量])(?=[\u4e00-\u9fa5A-Za-z_])/g,
    "|",
  );
  const pieces = before
    .split(/和|及|并且|还有|、|,|，|\|/)
    .map((x) => normalizeEquationKeyword(x))
    .filter((x) => x.trim());
  const uniq = [...new Set(pieces.map((x) => x.toLowerCase()))].map(
    (low) => pieces.find((p) => p.toLowerCase() === low)!,
  );
  if (uniq.length < 2) return { ok: false };
  return {
    ok: true,
    tasks: uniq.map((keyword) => ({ keyword, targetValue })),
  };
}

export function tryParseAbsoluteBatchTasksJson(
  raw: string,
): { ok: true; tasks: { keyword: string; targetValue: string }[] } | {
  ok: false;
} {
  const json = extractJsonObject(raw);
  if (!json) return { ok: false };
  try {
    const obj = JSON.parse(json) as {
      intent?: string;
      targetValue?: string;
      variables?: string[];
    };
    const intent = (obj.intent ?? "").trim().toLowerCase();
    if (intent !== "absolute_batch_update") return { ok: false };
    const targetValue = normalizeEquationValueText(obj.targetValue ?? "");
    const arr = obj.variables;
    if (!targetValue || !Array.isArray(arr)) return { ok: false };

    const tasks: { keyword: string; targetValue: string }[] = [];
    for (const item of arr) {
      const keyword = normalizeEquationKeyword(String(item));
      if (keyword) tasks.push({ keyword, targetValue });
    }
    const seen = new Set<string>();
    const uniqTasks = tasks.filter((x) => {
      const k = x.keyword.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (!uniqTasks.length) return { ok: false };
    return { ok: true, tasks: uniqTasks };
  } catch {
    return { ok: false };
  }
}

export async function tryExtractAbsoluteBatchEquationTasksHybridAsync(
  input: string,
  llm: VlmService,
  client: SwCommandBridgeClient,
): Promise<{ keyword: string; targetValue: string }[]> {
  const t = (input ?? "").trim();
  if (!t) return [];

  if (tryParseRelativeValueDirective(t).ok) return [];

  try {
    const equationsSnapshot = await buildEquationSnapshotForLlm(client, 120);
    const llmPrompt = `请从下面这句中文中提取「批量绝对设置方程变量」的任务。
只返回 JSON，不要解释，不要 Markdown。

JSON 格式：
{
  "intent": "absolute_batch_update" 或 "other",
  "targetValue": "目标值字符串",
  "variables": ["变量名1", "变量名2"]
}

要求：
- 只有当语句明确是「两个及以上变量设置为同一个目标值」时，intent 才是 absolute_batch_update
- 像「都改成588 / 都设置为 1200」属于 absolute_batch_update
- 若无法确定，返回 intent=other

当前机型方程式快照（用于你理解变量名）：
${equationsSnapshot}

用户输入：${t}`;

    const llmRaw = await llm.callTextAsync(
      llmPrompt,
      undefined,
      "你是 CAD 指令解析器，只输出严格 JSON。",
    );
    const parsed = tryParseAbsoluteBatchTasksJson(llmRaw);
    if (parsed.ok && parsed.tasks.length >= 2) return parsed.tasks;
  } catch {
    /* rule fallback */
  }

  const rule = tryExtractAbsoluteBatchEquationTasksByRule(t);
  return rule.ok ? rule.tasks : [];
}
