/**
 * AI 纸面批注：模型返回 0~100 百分比的批注位置（圈 / 叉 / 勾 / 下划线 / 箭头 / 红字），
 * 这里负责宽松解析、归一化校验，再按「手写截图在纸面的坐标范围」换算成纸面绝对坐标，
 * 交给 KaoyanInkCanvas 用红笔画在草稿纸上。
 *
 * 服务端 server/kaoyanQuiz.mjs 的 normalizePaperAnnotations / parsePaperAnnotations
 * 与这里保持同一套规则（网页走服务端，APK 直连走本文件）。
 */

export type AiPaperAnnotation =
  | { type: "circle"; x: number; y: number; r: number; note?: string }
  | { type: "cross"; x: number; y: number; size?: number; note?: string }
  | { type: "check"; x: number; y: number; size?: number; note?: string }
  | { type: "underline"; x1: number; y1: number; x2: number; y2: number; note?: string }
  | { type: "arrow"; x1: number; y1: number; x2: number; y2: number; note?: string }
  | { type: "text"; x: number; y: number; text: string; note?: string };

/** 换算到草稿纸坐标后的批注（x/y 都是纸面像素） */
export type PaperAnnotation =
  | { id: string; kind: "circle"; x: number; y: number; r: number; note?: string }
  | { id: string; kind: "cross"; x: number; y: number; size: number; note?: string }
  | { id: string; kind: "check"; x: number; y: number; size: number; note?: string }
  | { id: string; kind: "underline"; x1: number; y1: number; x2: number; y2: number; note?: string }
  | { id: string; kind: "arrow"; x1: number; y1: number; x2: number; y2: number; note?: string }
  | { id: string; kind: "text"; x: number; y: number; text: string; size: number; note?: string };

/** 与 inkDocToJpegWithMeta 返回的 meta 对应：截图覆盖的纸面矩形 */
export type InkImageMeta = { x: number; y: number; w: number; h: number };

/** 最多保留多少条批注（模型多给时截断，避免整张纸糊满红字） */
export const MAX_PAPER_ANNOTATIONS = 12;

function num(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v.replace(/%/g, "").trim()) : Number(v);
  return Number.isFinite(n) ? n : null;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function normType(v: unknown): AiPaperAnnotation["type"] | null {
  const t = String(v ?? "").trim().toLowerCase();
  if (t === "circle" || t === "ellipse" || t === "圈" || t === "○") return "circle";
  if (t === "cross" || t === "x" || t === "✗" || t === "叉" || t === "×") return "cross";
  if (t === "check" || t === "tick" || t === "✓" || t === "√" || t === "对勾" || t === "勾") return "check";
  if (t === "text" || t === "note" || t === "label" || t === "字") return "text";
  if (t === "underline" || t === "line" || t === "下划线") return "underline";
  if (t === "arrow" || t === "箭头") return "arrow";
  return null;
}

/** 只在字符串字面量里给裸 LaTeX 反斜杠补 \\（与 server parseLoose 同样的思路），解析失败返回 null */
function parseJsonLoose(text: string): unknown {
  let s = text.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const tries = [s];
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start >= 0 && end > start) tries.push(s.slice(start, end + 1));
  for (const cand of tries) {
    try {
      return JSON.parse(cand);
    } catch {
      // 继续
    }
  }
  // 兜底：把字符串里的非法转义（LaTeX 反斜杠）补成合法 JSON
  for (const cand of tries) {
    let out = "";
    let inStr = false;
    for (let i = 0; i < cand.length; i++) {
      const c = cand[i];
      if (!inStr) {
        out += c;
        if (c === '"') inStr = true;
        continue;
      }
      if (c === "\\") {
        const nxt = cand[i + 1] ?? "";
        if ('"\\/bfnrtu'.includes(nxt)) {
          out += c + nxt;
          i++;
          continue;
        }
        out += "\\\\";
        continue;
      }
      if (c === '"') inStr = false;
      out += c;
    }
    try {
      return JSON.parse(out);
    } catch {
      // 继续
    }
  }
  return null;
}

type RawAnn = Record<string, unknown>;

/** 宽松归一化模型给的任意形态批注数据 → 0~100 百分比坐标的 AiPaperAnnotation[] */
export function normalizeAiAnnotations(raw: unknown): AiPaperAnnotation[] {
  let list: unknown = raw;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const o = raw as Record<string, unknown>;
    list = o.annotations ?? o.marks ?? o.items ?? [];
  }
  if (!Array.isArray(list)) return [];

  // 先收集所有坐标值，判断模型用的刻度：0~1 小数 / 0~100 百分比 / 0~1000
  let maxVal = 0;
  const collect = (v: unknown) => {
    if (typeof v === "string" || typeof v === "number") {
      const n = num(v);
      if (n != null) maxVal = Math.max(maxVal, Math.abs(n));
    }
  };
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const o = item as RawAnn;
    for (const k of ["x", "y", "r", "size", "x1", "y1", "x2", "y2", "w", "h"]) collect(o[k]);
  }
  // 0~1 小数 → 百分比；明显是 0~1000 的（≥200 且 ≤1000）→ 除以 10；其余（含轻微超界如 105）按百分比截断
  const scale =
    maxVal <= 1.5 && maxVal > 0
      ? 100
      : maxVal <= 100
        ? 1
        : maxVal >= 200 && maxVal <= 1000
          ? 0.1
          : 1;

  const out: AiPaperAnnotation[] = [];
  for (const item of list) {
    if (out.length >= MAX_PAPER_ANNOTATIONS) break;
    if (!item || typeof item !== "object") continue;
    const o = item as RawAnn;
    const type = normType(o.type ?? o.t ?? o.kind ?? o.shape);
    if (!type) continue;
    const noteRaw = typeof o.note === "string" ? o.note.trim() : typeof o.desc === "string" ? o.desc.trim() : "";
    const note = noteRaw ? noteRaw.slice(0, 80) : undefined;
    const cv = (v: unknown): number | null => {
      const n = num(v);
      return n == null ? null : clamp(n * scale, 0, 100);
    };
    if (type === "text") {
      const x = cv(o.x);
      const y = cv(o.y);
      const text = String(o.text ?? o.label ?? o.content ?? "").trim().slice(0, 30);
      if (x == null || y == null || !text) continue;
      out.push({ type, x, y, text, ...(note ? { note } : {}) });
      continue;
    }
    if (type === "circle") {
      const x = cv(o.x);
      const y = cv(o.y);
      const r = cv(o.r) ?? cv(o.radius) ?? 6;
      if (x == null || y == null) continue;
      out.push({ type, x, y, r: clamp(r, 1, 60), ...(note ? { note } : {}) });
      continue;
    }
    if (type === "underline" || type === "arrow") {
      const x1 = cv(o.x1);
      const y1 = cv(o.y1);
      const x2 = cv(o.x2);
      const y2 = cv(o.y2);
      if (x1 == null || y1 == null || x2 == null || y2 == null) continue;
      out.push({ type, x1, y1, x2, y2, ...(note ? { note } : {}) });
      continue;
    }
    // cross / check
    const x = cv(o.x);
    const y = cv(o.y);
    if (x == null || y == null) continue;
    const size = cv(o.size ?? o.r) ?? 3;
    out.push({ type, x, y, size: clamp(size, 1, 20), ...(note ? { note } : {}) });
  }
  return out;
}

/** 解析模型返回的整段文本里的批注 JSON；解析不出返回空数组 */
export function parsePaperAnnotations(text: string): AiPaperAnnotation[] {
  const parsed = parseJsonLoose(String(text || ""));
  return normalizeAiAnnotations(parsed);
}

/** 百分比批注 → 纸面绝对坐标（按手写截图覆盖的纸面矩形 meta 换算） */
export function mapAnnotationsToPaper(
  list: AiPaperAnnotation[],
  meta: InkImageMeta,
): PaperAnnotation[] {
  const idBase = Date.now().toString(36);
  return list.map((a, i) => {
    const id = `ann_${idBase}_${i}`;
    const px = (v: number) => meta.x + (v / 100) * meta.w;
    const py = (v: number) => meta.y + (v / 100) * meta.h;
    const base = a.note ? { note: a.note } : {};
    if (a.type === "circle") {
      return {
        id,
        kind: "circle",
        x: Math.round(px(a.x)),
        y: Math.round(py(a.y)),
        r: Math.max(8, Math.round((a.r / 100) * meta.w)),
        ...base,
      };
    }
    if (a.type === "text") {
      return {
        id,
        kind: "text",
        x: Math.round(px(a.x)),
        y: Math.round(py(a.y)),
        text: a.text,
        size: Math.max(13, Math.min(30, Math.round(meta.w * 0.032))),
        ...base,
      };
    }
    if (a.type === "underline" || a.type === "arrow") {
      return {
        id,
        kind: a.type,
        x1: Math.round(px(a.x1)),
        y1: Math.round(py(a.y1)),
        x2: Math.round(px(a.x2)),
        y2: Math.round(py(a.y2)),
        ...base,
      };
    }
    const size = Math.max(9, Math.min(60, Math.round(((a.size ?? 3) / 100) * meta.w)));
    return {
      id,
      kind: a.type,
      x: Math.round(px(a.x)),
      y: Math.round(py(a.y)),
      size,
      ...base,
    };
  });
}

/** 校验从服务器/localStorage 读回（已换算成纸面坐标）的批注 */
export function sanitizeStoredPaperAnnotations(raw: unknown): PaperAnnotation[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: PaperAnnotation[] = [];
  const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
  for (const item of list) {
    if (out.length >= 50) break;
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const id = typeof o.id === "string" && o.id ? o.id : `ann_${Math.random().toString(36).slice(2, 8)}`;
    const note = typeof o.note === "string" && o.note.trim() ? o.note.trim().slice(0, 80) : undefined;
    const base = note ? { note } : {};
    if (o.kind === "text" && typeof o.text === "string" && o.text.trim() && finite(o.x) && finite(o.y)) {
      out.push({
        id,
        kind: "text",
        x: o.x,
        y: o.y,
        text: o.text.trim().slice(0, 30),
        size: finite(o.size) && o.size > 0 ? o.size : 18,
        ...base,
      });
    } else if (o.kind === "circle" && finite(o.x) && finite(o.y) && finite(o.r) && o.r > 0) {
      out.push({ id, kind: "circle", x: o.x, y: o.y, r: o.r, ...base });
    } else if (
      (o.kind === "cross" || o.kind === "check") &&
      finite(o.x) &&
      finite(o.y) &&
      finite(o.size) &&
      o.size > 0
    ) {
      out.push({ id, kind: o.kind, x: o.x, y: o.y, size: o.size, ...base });
    } else if (
      (o.kind === "underline" || o.kind === "arrow") &&
      finite(o.x1) &&
      finite(o.y1) &&
      finite(o.x2) &&
      finite(o.y2)
    ) {
      out.push({ id, kind: o.kind, x1: o.x1, y1: o.y1, x2: o.x2, y2: o.y2, ...base });
    }
  }
  return out;
}
