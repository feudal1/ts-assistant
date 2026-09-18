import { getChatProxyOrigin } from "./chatProxyUrl";

export type ArxivPaperContent = {
  success: boolean;
  id: string;
  /** fulltext = arXiv 官方 HTML 全文（LaTeXML）；abs = 仅摘要页元数据 */
  kind: "fulltext" | "abs";
  html: string;
  finalUrl: string;
  absUrl: string;
  pdfUrl: string;
  title: string;
  summary: string;
  authors: string[];
  categories: string[];
  published: string;
  message?: string;
};

/** 从裸 id、abs/pdf 链接里提取论文 id（与 chat-proxy 端 normalizeArxivPaperId 一致） */
export function extractArxivPaperId(raw: string): string {
  const value = raw.trim();
  if (!value) return "";
  const linked = value.match(/arxiv\.org\/(?:abs|pdf|html)\/([^\s?#]+)/i);
  const candidate = (linked ? linked[1] : value).replace(/\.pdf$/i, "").replace(/\/+$/, "");
  const idOnly = candidate.match(/([A-Za-z-]+\/\d{7}|\d{4}\.\d{4,5})(v\d+)?$/i);
  return idOnly ? idOnly[0] : "";
}

export async function fetchArxivPaperContent(
  paperId: string,
  signal?: AbortSignal,
): Promise<ArxivPaperContent> {
  const url = new URL(`${getChatProxyOrigin()}/api/arxiv-content`);
  url.searchParams.set("id", paperId.trim());
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 30_000);
  const abortFromCaller = () => controller.abort();
  signal?.addEventListener("abort", abortFromCaller, { once: true });
  try {
    const response = await fetch(url, { signal: controller.signal });
    const data = (await response.json()) as ArxivPaperContent;
    if (!response.ok || !data.success) {
      throw new Error(data.message || `读取论文失败（HTTP ${response.status}）`);
    }
    return data;
  } catch (error) {
    return {
      success: false,
      id: paperId,
      kind: "abs",
      html: "",
      finalUrl: "",
      absUrl: "",
      pdfUrl: "",
      title: "",
      summary: "",
      authors: [],
      categories: [],
      published: "",
      message:
        error instanceof DOMException && error.name === "AbortError"
          ? "论文读取超时或已取消"
          : error instanceof Error
            ? error.message
            : String(error),
    };
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener("abort", abortFromCaller);
  }
}
