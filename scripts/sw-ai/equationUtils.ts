import type { BridgeEquationInfo } from "./types.js";
import { similarity } from "./stringMetrics.js";

export function normalizeEquationValueText(raw: string): string {
  return (raw ?? "")
    .trim()
    .replace(/^["'"]|["'"]$/g, "")
    .replace(/[。，;；]$/g, "");
}

export function normalizeEquationKeyword(raw: string): string {
  let s = (raw ?? "").trim();
  if (!s) return "";
  const trims = [
    "把",
    "将",
    "请",
    "给我",
    "帮我",
    "参数",
    "方程",
    "方程式",
    "变量",
    "的",
    "值",
  ];
  let changed = true;
  while (changed) {
    changed = false;
    for (const token of trims) {
      if (s.startsWith(token)) {
        s = s.slice(token.length).trim();
        changed = true;
      }
    }
  }
  while (
    s.endsWith("的") ||
    s.endsWith("值") ||
    s.endsWith("参数") ||
    s.endsWith("方程") ||
    s.endsWith("方程式")
  ) {
    if (s.endsWith("方程式")) s = s.slice(0, -3).trim();
    else if (s.endsWith("方程") || s.endsWith("参数"))
      s = s.slice(0, -2).trim();
    else s = s.slice(0, -1).trim();
  }
  return s.trim();
}

export function normalizeEquationValue(value: string): string {
  return (value ?? "")
    .trim()
    .replace(/\s/g, "")
    .replace(/"/g, "")
    .replace(/"/g, "")
    .replace(/"/g, "")
    .toLowerCase();
}

export function tryParseEquationNumericValue(
  raw: string | undefined,
): { ok: true; value: number } | { ok: false } {
  let s = (raw ?? "")
    .trim()
    .replace(/"/g, "")
    .replace(/"/g, "")
    .trim();
  const m = s.match(/[-+]?\d+(?:\.\d+)?/);
  if (!m) return { ok: false };
  const v = Number.parseFloat(m[0]!);
  return Number.isFinite(v) ? { ok: true, value: v } : { ok: false };
}

export function tryParseRelativeValueDirective(
  raw: string,
): { ok: true; delta: number } | { ok: false } {
  const text = (raw ?? "").trim();
  if (!text) return { ok: false };
  let m = text.match(/^(加|减)\s*([+-]?\d+(?:\.\d+)?)$/);
  if (m) {
    const amount = Number.parseFloat(m[2]!);
    if (!Number.isFinite(amount)) return { ok: false };
    const delta = m[1] === "减" ? -Math.abs(amount) : Math.abs(amount);
    return { ok: true, delta };
  }
  m = text.match(/^\s*([+-])\s*(\d+(?:\.\d+)?)\s*$/);
  if (m) {
    const signedAmt = Number.parseFloat(m[2]!);
    if (!Number.isFinite(signedAmt)) return { ok: false };
    const delta = m[1] === "-" ? -signedAmt : signedAmt;
    return { ok: true, delta };
  }
  return { ok: false };
}

export function formatNumericValue(value: number): string {
  return value.toFixed(15).replace(/\.?0+$/, "") || "0";
}

export type EquationNumericBoundsFilter = {
  isActive: boolean;
  strictLower?: number;
  weakLower?: number;
  strictUpper?: number;
  weakUpper?: number;
  passes: (v: number) => boolean;
};

function parseD(s: string): number {
  const v = Number.parseFloat(s);
  return Number.isFinite(v) ? v : NaN;
}

export function parseEquationNumericBoundsFilter(
  userInput: string | undefined,
): EquationNumericBoundsFilter {
  const t = userInput ?? "";
  let strictLower: number | undefined;
  let weakLower: number | undefined;
  let strictUpper: number | undefined;
  let weakUpper: number | undefined;

  const tightenStrictLower = (n: number) => {
    if (Number.isNaN(n)) return;
    strictLower =
      strictLower !== undefined ? Math.max(strictLower, n) : n;
  };
  const tightenStrictUpper = (n: number) => {
    if (Number.isNaN(n)) return;
    strictUpper =
      strictUpper !== undefined ? Math.min(strictUpper, n) : n;
  };
  const tightenWeakLower = (n: number) => {
    if (Number.isNaN(n)) return;
    weakLower = weakLower !== undefined ? Math.max(weakLower, n) : n;
  };
  const tightenWeakUpper = (n: number) => {
    if (Number.isNaN(n)) return;
    weakUpper = weakUpper !== undefined ? Math.min(weakUpper, n) : n;
  };

  for (const m of t.matchAll(/(?:大于|超过|高于)\s*(\d+(?:\.\d+)?)/g))
    tightenStrictLower(parseD(m[1]!));
  for (const m of t.matchAll(/(?:小于|低于)\s*(\d+(?:\.\d+)?)/g))
    tightenStrictUpper(parseD(m[1]!));
  for (const m of t.matchAll(/(?:不小于|至少)\s*(\d+(?:\.\d+)?)/g))
    tightenWeakLower(parseD(m[1]!));
  for (const m of t.matchAll(/(?:不大于|最多)\s*(\d+(?:\.\d+)?)/g))
    tightenWeakUpper(parseD(m[1]!));
  for (const m of t.matchAll(/(?:>=|≥)\s*(\d+(?:\.\d+)?)/g))
    tightenWeakLower(parseD(m[1]!));
  for (const m of t.matchAll(/(?:<=|≤)\s*(\d+(?:\.\d+)?)/g))
    tightenWeakUpper(parseD(m[1]!));
  for (const m of t.matchAll(/>\s*(\d+(?:\.\d+)?)/g))
    tightenStrictLower(parseD(m[1]!));
  for (const m of t.matchAll(/<\s*(\d+(?:\.\d+)?)/g))
    tightenStrictUpper(parseD(m[1]!));
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*以上/g))
    tightenWeakLower(parseD(m[1]!));
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*以下/g))
    tightenWeakUpper(parseD(m[1]!));

  const isActive =
    strictLower !== undefined ||
    weakLower !== undefined ||
    strictUpper !== undefined ||
    weakUpper !== undefined;

  return {
    isActive,
    strictLower,
    weakLower,
    strictUpper,
    weakUpper,
    passes(v: number) {
      if (!isActive) return true;
      if (strictLower !== undefined && v <= strictLower) return false;
      if (weakLower !== undefined && v < weakLower) return false;
      if (strictUpper !== undefined && v >= strictUpper) return false;
      if (weakUpper !== undefined && v > weakUpper) return false;
      return true;
    },
  };
}

export function applyEquationNumericBoundsFilter(
  source: BridgeEquationInfo[],
  bounds: EquationNumericBoundsFilter,
): BridgeEquationInfo[] {
  if (!source.length || !bounds.isActive) return [...source];
  const list: BridgeEquationInfo[] = [];
  for (const e of source) {
    const p = tryParseEquationNumericValue(e.value);
    if (!p.ok) continue;
    if (bounds.passes(p.value)) list.push(e);
  }
  return list;
}

function buildCjkTokens(text: string): Set<string> {
  const tokens = new Set<string>();
  if (!text.trim()) return tokens;
  const s = text.trim();
  for (const part of s.split(/[\s,，。.;；:：()（）/\-_]+/)) {
    const p = part.trim();
    if (p.length >= 2) tokens.add(p.toLowerCase());
  }
  if (s.length >= 4) {
    for (let i = 0; i < s.length - 1; i++) {
      for (let len = 2; len <= 4 && i + len <= s.length; len++) {
        tokens.add(s.slice(i, i + len).toLowerCase());
      }
    }
  }
  return tokens;
}

export function scoreEquationCandidate(
  candidate: BridgeEquationInfo,
  keyword: string,
  userInput: string,
): number {
  const variable = (candidate.variable ?? "").trim();
  const part = (candidate.part ?? "").trim();
  const value = (candidate.value ?? "").trim();
  const kw = (keyword ?? "").trim();
  const input = (userInput ?? "").trim();
  const combined = `${part} ${variable} ${value}`.toLowerCase();
  const variableLower = variable.toLowerCase();
  const kwLower = kw.toLowerCase();
  let score = 0;
  if (kw) {
    if (variable.toLowerCase() === kwLower) score += 1;
    else if (variableLower.includes(kwLower)) score += 0.78;
    else if (combined.includes(kwLower)) score += 0.5;
    const kwVarSim = similarity(kwLower, variableLower);
    if (kwVarSim >= 0.45) score += 0.35 * kwVarSim;
    for (const kwToken of buildCjkTokens(kwLower)) {
      if (kwToken.length >= 2 && variableLower.includes(kwToken))
        score += 0.05;
    }
  }
  for (const token of input
    .split(/[\s,，。.;；:：()（）/\-_]+/)
    .filter((x) => x.trim().length >= 2)
    .map((x) => x.trim().toLowerCase())) {
    if (combined.includes(token)) score += 0.06;
  }
  if (kw === "尺寸" || kw === "尺度") {
    if (
      /(长|宽|高|厚|深|径|距|直径|半径|外长|外宽|外高|内长|内宽|内高|长度|宽度|高度|总长|总宽|总高|外包|外形|轮廓)/.test(
        variableLower,
      )
    ) {
      score += 0.48;
    }
  }
  let lengthBias = 1 / Math.max(8, variable.length + 1);
  if (
    kw &&
    !variableLower.includes(kwLower) &&
    kw.length >= 2 &&
    !/(长|宽|高|厚|深|径|距|直径|半径|长度|宽度|高度)/.test(variableLower)
  ) {
    lengthBias *= 0.22;
  }
  score += lengthBias;
  return score;
}
