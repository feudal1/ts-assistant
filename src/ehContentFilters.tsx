/** Shared by the mesh Doujinshi and Chinese Manga pages. */
export const EH_CONTENT_FILTERS_KEY = "eh.contentFilters.v1";

export type EhContentFilters = {
  excludeAi: boolean;
  excludeGay: boolean;
  custom: string[];
};

export const DEFAULT_EH_CONTENT_FILTERS: EhContentFilters = {
  excludeAi: true,
  excludeGay: true,
  custom: [],
};

export const MAX_CUSTOM_TERM_LEN = 80;
export const MAX_CUSTOM_TERMS = 30;

const MINOR_CONTENT_RE = [
  /\bloli(?:ta|con|cons)?\b/i,
  /\bshota(?:con|cons)?\b/i,
  /\bunder[\s-]?age\b/i,
  /\bpre[-\s]?teens?\b/i,
  /\b(?:child|children)\b/i,
  /\bkids?\b/i,
  /\boppai[\s-]?loli\b/i,
  /\blittle[\s-]+(?:girl|boy|child|children)\b/i,
  /幼女|幼男|萝莉|蘿莉|罗莉|羅莉|正太/,
  /ロリ(?:コン)?|ショタ(?:コン)?/,
];

function looksLikeMinorContent(title: string, tags: string[]): boolean {
  const text = `${title || ""} ${(tags || []).join(" ")}`;
  return MINOR_CONTENT_RE.some((re) => re.test(text));
}

function hasChineseLanguage(g: { title?: string; tags?: string[] }): boolean {
  const tags = (g.tags || []).map((t) => t.toLowerCase().trim());
  const langTags = tags.filter((t) => t.startsWith("language:"));
  if (langTags.length) return langTags.includes("language:chinese");
  const title = g.title || "";
  if (/[\[【(（]\s*(?:chinese(?:\s*translated)?|中文|漢化|汉化|中国翻訳|中国翻译)\s*[\]】)）]/i.test(title)) return true;
  return true;
}

/** Trim, length-cap, reject empties/control chars. */
export function sanitizeCustomTerm(raw: string): string | null {
  let s = String(raw || "").replace(/[\u0000-\u001F\u007F]/g, "").trim();
  s = s.replace(/\s+/g, " ");
  if (!s) return null;
  if (s.length > MAX_CUSTOM_TERM_LEN) s = s.slice(0, MAX_CUSTOM_TERM_LEN).trim();
  if (!s) return null;
  if (/^[-:."']+$/.test(s)) return null;
  return s;
}

export function sanitizeCustomTerms(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (out.length >= MAX_CUSTOM_TERMS) break;
    const term = sanitizeCustomTerm(typeof item === "string" ? item : String(item ?? ""));
    if (!term) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(term);
  }
  return out;
}

export function normalizeContentFilters(raw: unknown): EhContentFilters {
  const src = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    excludeAi: src.excludeAi !== false,
    excludeGay: src.excludeGay !== false,
    custom: sanitizeCustomTerms(src.custom),
  };
}

export function readContentFilters(): EhContentFilters {
  try {
    const raw = localStorage.getItem(EH_CONTENT_FILTERS_KEY);
    if (!raw) return { ...DEFAULT_EH_CONTENT_FILTERS, custom: [] };
    return normalizeContentFilters(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_EH_CONTENT_FILTERS, custom: [] };
  }
}

export function persistContentFilters(filters: EhContentFilters): EhContentFilters {
  const next = normalizeContentFilters(filters);
  try {
    localStorage.setItem(EH_CONTENT_FILTERS_KEY, JSON.stringify(next));
  } catch {
    /* ignore quota / private mode */
  }
  return next;
}

export function applyContentFiltersToUrl(url: URL, filters: EhContentFilters): void {
  url.searchParams.set("excludeAi", filters.excludeAi ? "1" : "0");
  url.searchParams.set("excludeGay", filters.excludeGay ? "1" : "0");
  for (const term of filters.custom) {
    url.searchParams.append("exclude", term);
  }
}

function normalizeExcludeNeedle(term: string): { tagNs: string; tagName: string; keyword: string } | null {
  let s = sanitizeCustomTerm(term);
  if (!s) return null;
  if (s.startsWith("-")) s = s.slice(1).trim();
  if (!s) return null;
  s = s.replace(/\$$/, "").trim();
  const m = s.match(/^([a-z0-9][a-z0-9_-]*):(.+)$/i);
  if (m) {
    const tagNs = m[1].toLowerCase();
    const tagName = m[2].trim().replace(/^["']|["']$/g, "").replace(/\$$/, "").trim().toLowerCase();
    if (!tagName) return { tagNs: "", tagName: "", keyword: s.toLowerCase() };
    return { tagNs, tagName, keyword: tagName };
  }
  const keyword = s.replace(/^["']|["']$/g, "").trim().toLowerCase();
  if (!keyword) return null;
  return { tagNs: "", tagName: "", keyword };
}

export function galleryMatchesCustomExclude(
  g: { title?: string; tags?: string[] },
  term: string,
): boolean {
  const needle = normalizeExcludeNeedle(term);
  if (!needle) return false;
  const title = String(g.title || "").toLowerCase();
  const tags = (g.tags || []).map((t) => String(t).toLowerCase());
  if (needle.tagNs && needle.tagName) {
    const exact = `${needle.tagNs}:${needle.tagName}`;
    if (tags.some((t) => t === exact || t === needle.tagName || (t.startsWith(`${needle.tagNs}:`) && t.includes(needle.tagName)))) {
      return true;
    }
    if (title.includes(needle.tagName)) return true;
    return false;
  }
  if (title.includes(needle.keyword)) return true;
  return tags.some((t) => t === needle.keyword || t.includes(needle.keyword) || t.split(":").pop()?.includes(needle.keyword));
}

export function galleryPassesAiGayFilter(
  g: { title?: string; tags?: string[]; category?: string },
  filters: EhContentFilters,
): boolean {
  const cat = String(g.category || "").trim();
  const title = String(g.title || "");
  const tags = (g.tags || []).map((t) => String(t).toLowerCase());
  if (filters.excludeGay && /^gay$/i.test(cat)) return false;
  if (filters.excludeAi && /ai[\s_-]*generated/i.test(title)) return false;
  for (const t of tags) {
    if (filters.excludeAi && (t === "other:ai generated" || t.includes("ai generated"))) return false;
    if (filters.excludeGay) {
      if (t === "male:yaoi" || t === "male:bara") return false;
      if (t.startsWith("male:") && (t.includes("yaoi") || t.includes("bara"))) return false;
      if (/(^|:)gay$/.test(t) || t.includes(":gay") || /\bgay\b/.test(t)) return false;
    }
  }
  return true;
}

export type EhContentFilterKind = "doujinshi" | "manga";

/** Client reinforce: category + optional AI/gay + custom terms. Manga also keeps Chinese + minor locks. */
export function galleryPassesUserContentFilter(
  g: { title?: string; tags?: string[]; category?: string },
  filters: EhContentFilters,
  kind: EhContentFilterKind,
): boolean {
  const cat = String(g.category || "").trim();
  if (kind === "manga") {
    if (!/^manga$/i.test(cat)) return false;
  } else if (!/doujinshi/i.test(cat)) {
    return false;
  }
  if (!galleryPassesAiGayFilter(g, filters)) return false;
  if (kind === "manga") {
    if (!hasChineseLanguage(g)) return false;
    if (looksLikeMinorContent(String(g.title || ""), g.tags || [])) return false;
  }
  for (const term of filters.custom) {
    if (galleryMatchesCustomExclude(g, term)) return false;
  }
  return true;
}

export function contentFilterSummary(filters: EhContentFilters, kind: EhContentFilterKind): string {
  const parts: string[] = [];
  parts.push(kind === "manga" ? "仅中文 Manga" : "仅 Doujinshi");
  if (filters.excludeAi && filters.excludeGay) parts.push("已排除 AI Generated / Gay（yaoi）");
  else if (filters.excludeAi) parts.push("已排除 AI Generated");
  else if (filters.excludeGay) parts.push("已排除 Gay（yaoi）");
  if (filters.custom.length) parts.push(`已排除 ${filters.custom.length} 项自定义`);
  if (kind === "manga") parts.push("已过滤疑似未成年标签");
  parts.push("经本机代理");
  return parts.join(" · ");
}

export function contentFilterEmptyHint(filters: EhContentFilters, kind: EhContentFilterKind): string {
  const head = kind === "manga" ? "仅中文 Manga" : "仅 Doujinshi";
  const excl: string[] = [];
  if (filters.excludeAi) excl.push("AI");
  if (filters.excludeGay) excl.push("Gay");
  if (filters.custom.length) excl.push(`${filters.custom.length} 项自定义`);
  if (kind === "manga") excl.push("疑似未成年标签");
  if (!excl.length) return `没有匹配的画廊（${head}）`;
  return `没有匹配的画廊（${head}，已排除 ${excl.join(" / ")}）`;
}

export function addCustomExclude(filters: EhContentFilters, raw: string): EhContentFilters | null {
  const term = sanitizeCustomTerm(raw);
  if (!term) return null;
  if (filters.custom.some((t) => t.toLowerCase() === term.toLowerCase())) return null;
  if (filters.custom.length >= MAX_CUSTOM_TERMS) return null;
  return normalizeContentFilters({ ...filters, custom: [...filters.custom, term] });
}

export function removeCustomExclude(filters: EhContentFilters, term: string): EhContentFilters {
  const key = term.toLowerCase();
  return normalizeContentFilters({
    ...filters,
    custom: filters.custom.filter((t) => t.toLowerCase() !== key),
  });
}
