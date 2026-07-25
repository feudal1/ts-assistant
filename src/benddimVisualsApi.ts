import { getChatProxyOrigin } from "./chatProxyUrl";

export type BenddimVisualKind = "graph" | "first_secondary" | "inter_node" | string;

export type BenddimVisualImage = {
  id: number;
  runId: string;
  partName: string;
  partPath: string;
  drwPath: string;
  viewName: string;
  kind: BenddimVisualKind;
  kindLabel: string;
  /** 优先 svg（矢量）；旧记录可能为 png */
  format?: "svg" | "png" | string;
  dimensionCount: number;
  createdAt: string;
};

export type BenddimVisualRun = {
  runId: string;
  partName: string;
  partPath: string;
  drwPath: string;
  viewName: string;
  createdAt: string;
  dimensionCount: number;
  images: BenddimVisualImage[];
};

export type BenddimVisualsQueryResult = {
  success: boolean;
  message: string;
  runs: BenddimVisualRun[];
  rows: BenddimVisualImage[];
};

export function getBenddimVisualsApiBase(): string {
  return getChatProxyOrigin();
}

export function getBenddimVisualizationImageUrl(id: number): string {
  return `${getChatProxyOrigin()}/api/benddim-visualization-image?id=${encodeURIComponent(String(id))}`;
}

export async function fetchBenddimVisualizations(options?: {
  search?: string;
  limit?: number;
}): Promise<BenddimVisualsQueryResult> {
  const u = new URL(`${getChatProxyOrigin()}/api/benddim-visualizations`);
  if (options?.search?.trim()) u.searchParams.set("search", options.search.trim());
  if (options?.limit) u.searchParams.set("limit", String(options.limit));
  const res = await fetch(u.toString(), { method: "GET" });
  const data = (await res.json()) as BenddimVisualsQueryResult;
  if (!res.ok) {
    return {
      success: false,
      message: data?.message || `HTTP ${res.status}`,
      runs: [],
      rows: [],
    };
  }
  return {
    success: data.success !== false,
    message: data.message || "",
    runs: Array.isArray(data.runs) ? data.runs : [],
    rows: Array.isArray(data.rows) ? data.rows : [],
  };
}
