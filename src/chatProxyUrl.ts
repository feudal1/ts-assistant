/**
 * 浏览器（开发态 或 生产 vite preview）经同源 /api 代理访问 chat-proxy，避免局域网/隧道
 * 打开时请求到访客本机 127.0.0.1（这台设备自己的回环地址，不是跑服务的那台机器）。
 * 只有非 Electron 的普通网页(http/https)才用同源；Electron 渲染进程走 file:// 协议，
 * 不受此分支影响，仍会落到下面 fromEnv / 127.0.0.1 兜底。
 */
export function getChatProxyOrigin(): string {
  const fromEnv = import.meta.env.VITE_CHAT_API_URL?.trim() ?? "";
  if (typeof window !== "undefined") {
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

/** 出图尺寸记录缩略图（经 chat-proxy 读 SQLite BLOB）；download 为 true 时触发下载 */
export function getPartDrawingDimensionThumbnailUrl(
  recordId: number,
  options?: { download?: boolean },
): string {
  const id = Math.floor(Number(recordId) || 0);
  if (id <= 0) return "";
  const u = new URL(`${getChatProxyOrigin()}/api/part-drawing-dimension-thumbnail`);
  u.searchParams.set("id", String(id));
  if (options?.download) {
    u.searchParams.set("download", "1");
  }
  return u.toString();
}

/** 出图尺寸记录关联磁盘文件（经 chat-proxy 按 id 读库后转流），避免把 E:\ 等本地路径暴露在公网 */
export function getPartDrawingDimensionFileUrl(
  recordId: number,
  options?: { download?: boolean },
): string {
  const id = Math.floor(Number(recordId) || 0);
  if (id <= 0) return "";
  const u = new URL(`${getChatProxyOrigin()}/api/part-drawing-dimension-file`);
  u.searchParams.set("id", String(id));
  if (options?.download) {
    u.searchParams.set("download", "1");
  }
  return u.toString();
}

/** 浏览器拖入/选择文件后上传到 chat-proxy，返回本机绝对路径 */
export async function uploadChatAttachmentFiles(
  files: File[],
  sessionKey?: string,
): Promise<{ paths: string[]; sessionKey?: string }> {
  if (!files.length) return { paths: [] };
  const form = new FormData();
  if (sessionKey?.trim()) {
    form.append("sessionKey", sessionKey.trim());
  }
  for (const f of files) {
    form.append("files", f, f.name);
  }
  const res = await fetch(getChatUploadApiUrl(), { method: "POST", body: form });
  const data = (await res.json()) as {
    ok?: boolean;
    paths?: string[];
    sessionKey?: string;
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `上传失败 HTTP ${res.status}`);
  }
  return {
    paths: Array.isArray(data.paths) ? data.paths : [],
    sessionKey: typeof data.sessionKey === "string" ? data.sessionKey : sessionKey,
  };
}

/** Electron / 本机已有 .zip 路径时，经 chat-proxy 解压并返回其中零件路径 */
export async function extractChatZipAttachment(
  zipPath: string,
  sessionKey?: string,
): Promise<string[]> {
  const p = zipPath.trim();
  if (!p) return [];
  const res = await fetch(`${getChatProxyOrigin()}/api/chat-extract-zip`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      path: p,
      ...(sessionKey?.trim() ? { sessionKey: sessionKey.trim() } : {}),
    }),
  });
  const data = (await res.json()) as { ok?: boolean; paths?: string[]; error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `ZIP 解压失败 HTTP ${res.status}`);
  }
  return Array.isArray(data.paths) ? data.paths : [];
}

/** 将路径列表中的 .zip 展开为其中 .sldprt/.sldasm 路径 */
export async function expandChatAttachmentPaths(
  paths: string[],
  sessionKey?: string,
): Promise<string[]> {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of paths) {
    const p = raw.trim();
    if (!p) continue;
    if (/\.zip$/i.test(p)) {
      const extracted = await extractChatZipAttachment(p, sessionKey);
      for (const ep of extracted) {
        const key = ep.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          out.push(ep);
        }
      }
      continue;
    }
    const key = p.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(p);
    }
  }
  return out;
}

export function getGraphApiUrl(): string {
  const explicit = import.meta.env.VITE_GRAPH_API_URL?.trim() ?? "";
  if (explicit) return explicit;
  return `${getChatProxyOrigin()}/api/graph`;
}

export function getAccessInfoApiUrl(): string {
  return `${getChatProxyOrigin()}/api/access-info`;
}

export function getBomTunnelStatusApiUrl(): string {
  return `${getChatProxyOrigin()}/api/bom-tunnel-status`;
}

export function getBomTunnelReconnectApiUrl(): string {
  return `${getChatProxyOrigin()}/api/bom-tunnel-reconnect`;
}

/** 零件库存（公网 MySQL，经 chat-proxy 转发）API URL */
export function getPartInventoryApiUrl(): string {
  return `${getChatProxyOrigin()}/api/part-inventory`;
}
