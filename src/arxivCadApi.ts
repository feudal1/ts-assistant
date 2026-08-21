import { XMLParser } from "fast-xml-parser";
import { getChatProxyOrigin } from "./chatProxyUrl";

export type ArxivCadPaper = {
  id: string;
  title: string;
  summary: string;
  authors: string[];
  publishedAt: string;
  updatedAt: string;
  categories: string[];
  absUrl: string;
};

export type ArxivCadResult = {
  success: boolean;
  dateKey: string;
  papers: ArxivCadPaper[];
  message: string;
};

type AtomEntry = Record<string, unknown>;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  trimValues: true,
  parseTagValue: false,
});

function todayDateKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function shiftDateKey(dateKey: string, days: number): string {
  const date = new Date(`${dateKey}T00:00:00`);
  date.setDate(date.getDate() + days);
  return todayDateKey(date);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : String(value ?? "").trim();
}

function asArray(value: unknown): unknown[] {
  return value == null ? [] : Array.isArray(value) ? value : [value];
}

function normalizeText(value: unknown): string {
  return asString(value).replace(/\s+/g, " ");
}

function parseEntry(entry: AtomEntry): ArxivCadPaper {
  const links = asArray(entry.link).filter(
    (link): link is Record<string, unknown> => Boolean(link && typeof link === "object"),
  );
  const absLink = links.find((link) => asString(link["@_rel"]) === "alternate");
  const rawId = asString(entry.id);
  const absUrl = asString(absLink?.["@_href"]) || rawId.replace("http://arxiv.org", "https://arxiv.org");
  const authors = asArray(entry.author)
    .filter((author): author is Record<string, unknown> => Boolean(author && typeof author === "object"))
    .map((author) => asString(author.name))
    .filter(Boolean);
  const categories = asArray(entry.category)
    .filter((category): category is Record<string, unknown> => Boolean(category && typeof category === "object"))
    .map((category) => asString(category["@_term"]))
    .filter(Boolean);

  return {
    id: rawId || absUrl,
    title: normalizeText(entry.title),
    summary: normalizeText(entry.summary),
    authors,
    publishedAt: asString(entry.published),
    updatedAt: asString(entry.updated),
    categories,
    absUrl,
  };
}

export async function fetchTodayArxivCadPapers(
  dateKey = todayDateKey(),
  signal?: AbortSignal,
): Promise<ArxivCadResult> {
  const url = new URL(`${getChatProxyOrigin()}/api/arxiv-cad`);
  const recentStartDate = shiftDateKey(dateKey, -29);
  url.searchParams.set("startDate", recentStartDate);
  url.searchParams.set("endDate", dateKey);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15_000);
  const abortFromCaller = () => controller.abort();
  signal?.addEventListener("abort", abortFromCaller, { once: true });
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/atom+xml" },
    });
    if (!response.ok) {
      let detail = "";
      try {
        detail = asString((await response.json())?.message);
      } catch {
        /* ignore non-JSON proxy errors */
      }
      throw new Error(detail || `arXiv 请求失败（HTTP ${response.status}）`);
    }
    const parsed = parser.parse(await response.text()) as Record<string, unknown>;
    const feed = (parsed.feed ?? {}) as Record<string, unknown>;
    const papers = asArray(feed.entry)
      .filter((entry): entry is AtomEntry => Boolean(entry && typeof entry === "object"))
      .map(parseEntry)
      .filter((paper) => paper.title && paper.absUrl);
    return {
      success: true,
      dateKey: `${recentStartDate} ~ ${dateKey}`,
      papers,
      message: papers.length
        ? `找到最近 30 天的 ${papers.length} 篇 CAD 相关论文`
        : "最近 30 天暂未找到 CAD 相关论文",
    };
  } catch (error) {
    return {
      success: false,
      dateKey,
      papers: [],
      message:
        error instanceof DOMException && error.name === "AbortError"
          ? "arXiv 请求超时或已取消"
          : error instanceof Error
            ? error.message
            : String(error),
    };
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener("abort", abortFromCaller);
  }
}
