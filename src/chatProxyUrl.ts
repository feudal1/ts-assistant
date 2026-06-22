/** 开发态浏览器经 Vite 同源代理访问 chat-proxy，避免局域网打开时请求到访客本机 127.0.0.1 */
export function getChatProxyOrigin(): string {
  const fromEnv = import.meta.env.VITE_CHAT_API_URL?.trim() ?? "";
  if (typeof window !== "undefined" && import.meta.env.DEV) {
    const { protocol } = window.location;
    if (protocol === "http:" || protocol === "https:") {
      return window.location.origin;
    }
  }
  if (fromEnv) {
    try {
      const u = new URL(fromEnv.replace(/\/api\/[^/]+$/i, ""));
      return u.origin;
    } catch {
      // fall through
    }
  }
  return "http://127.0.0.1:8787";
}

export function getChatApiUrl(): string {
  return `${getChatProxyOrigin()}/api/chat`;
}

export function getChatHistoryApiUrl(): string {
  const explicit = import.meta.env.VITE_CHAT_HISTORY_API_URL?.trim() ?? "";
  if (explicit) return explicit;
  return `${getChatProxyOrigin()}/api/chat-history`;
}

export function getChatUploadApiUrl(): string {
  return `${getChatProxyOrigin()}/api/chat-upload`;
}

/** 浏览器下载 chat 流程生成的本机文件（经 chat-proxy 读盘） */
export function getChatArtifactDownloadUrl(filePath: string): string {
  const p = filePath.trim();
  if (!p) return "";
  return `${getChatProxyOrigin()}/api/chat-artifact?path=${encodeURIComponent(p)}`;
}

/** 浏览器拖入/选择文件后上传到 chat-proxy，返回本机绝对路径 */
export async function uploadChatAttachmentFiles(files: File[]): Promise<string[]> {
  if (!files.length) return [];
  const form = new FormData();
  for (const f of files) {
    form.append("files", f, f.name);
  }
  const res = await fetch(getChatUploadApiUrl(), { method: "POST", body: form });
  const data = (await res.json()) as { ok?: boolean; paths?: string[]; error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `上传失败 HTTP ${res.status}`);
  }
  return Array.isArray(data.paths) ? data.paths : [];
}

export function getGraphApiUrl(): string {
  const explicit = import.meta.env.VITE_GRAPH_API_URL?.trim() ?? "";
  if (explicit) return explicit;
  return `${getChatProxyOrigin()}/api/graph`;
}

export function getAccessInfoApiUrl(): string {
  return `${getChatProxyOrigin()}/api/access-info`;
}
