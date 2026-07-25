export type VectorLabelKind = "category" | "paint";

export type VectorLabelItem = {
  kind: VectorLabelKind;
  documentName: string;
  filePath: string;
  docType: string;
  labelCategory: string;
  labelValue: string;
  embedText: string;
  paintColor: string;
  updatedAt: string;
  dbPath?: string;
};

export type VectorLabelsMeta = {
  apiBase: string;
  shared: boolean;
  dataDir?: string;
  source?: string;
  note?: string;
};

/** 客户端应指向共享服务器 chat-proxy（分发包已注入 VITE_CHAT_API_URL）。 */
export function getVectorLabelsApiBase(): string {
  const chat = String(import.meta.env.VITE_CHAT_API_URL ?? "").trim();
  if (chat) {
    return chat.replace(/\/api\/chat$/i, "").replace(/\/$/, "");
  }
  return "http://127.0.0.1:8787";
}

export function isRemoteVectorLabelsServer(apiBase?: string): boolean {
  const base = (apiBase ?? getVectorLabelsApiBase()).toLowerCase();
  try {
    const u = new URL(base);
    const host = u.hostname;
    return host !== "127.0.0.1" && host !== "localhost" && host !== "::1";
  } catch {
    return !base.includes("127.0.0.1") && !base.includes("localhost");
  }
}

export async function fetchVectorLabels(options?: {
  kind?: "category" | "paint" | "all";
  q?: string;
}): Promise<{
  success: boolean;
  items: VectorLabelItem[];
  message?: string;
  meta?: VectorLabelsMeta;
}> {
  const base = getVectorLabelsApiBase();
  const params = new URLSearchParams();
  if (options?.kind && options.kind !== "all") params.set("kind", options.kind);
  if (options?.q?.trim()) params.set("q", options.q.trim());
  const qs = params.toString();
  const res = await fetch(`${base}/api/vector-labels${qs ? `?${qs}` : ""}`);
  const data = (await res.json()) as {
    success?: boolean;
    items?: VectorLabelItem[];
    message?: string;
    shared?: boolean;
    dataDir?: string;
    source?: string;
    note?: string;
  };
  if (!res.ok || data.success === false) {
    return {
      success: false,
      items: [],
      message: data.message || `HTTP ${res.status}`,
      meta: { apiBase: base, shared: isRemoteVectorLabelsServer(base) },
    };
  }
  return {
    success: true,
    items: Array.isArray(data.items) ? data.items : [],
    meta: {
      apiBase: base,
      shared: data.shared !== false,
      dataDir: data.dataDir,
      source: data.source,
      note: data.note,
    },
  };
}

export async function deleteVectorLabel(kind: VectorLabelKind, documentName: string): Promise<{
  success: boolean;
  deleted: number;
  message: string;
}> {
  const base = getVectorLabelsApiBase();
  const res = await fetch(`${base}/api/vector-labels`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, documentName }),
  });
  const data = (await res.json()) as {
    success?: boolean;
    deleted?: number;
    message?: string;
  };
  if (!res.ok || data.success === false) {
    return {
      success: false,
      deleted: 0,
      message: data.message || `HTTP ${res.status}`,
    };
  }
  return {
    success: true,
    deleted: Number(data.deleted ?? 0),
    message: data.message || "已删除",
  };
}
