/**
 * 浏览器（开发态 或 生产 vite preview）经同源 /api 代理访问 chat-proxy，避免局域网/隧道
 * 打开时请求到访客本机 127.0.0.1（这台设备自己的回环地址，不是跑服务的那台机器）。
 * 只有非 Electron 的普通网页(http/https)才用同源；Electron 渲染进程走 file:// 协议，
 * 不受此分支影响，仍会落到下面 fromEnv / 127.0.0.1 兜底。
 */
const SERVER_URL_STORAGE_KEY = "work-project-server-url";
/** 「接口电脑」切换器写入的选中目标：{ id, name, origin }；有值时所有数据接口走该电脑 */
export const TARGET_MACHINE_STORAGE_KEY = "work-project-target-machine";

export function normalizeServerOrigin(raw: string): string {
  const value = raw.trim().replace(/\/$/, "");
  if (!value) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.origin;
  } catch {
    return "";
  }
}

/** 当前手动选中的目标电脑接口源（未选择/已清除时返回空串，走默认发现逻辑） */
export function getChatProxyTargetOrigin(): string {
  if (typeof window === "undefined") return "";
  try {
    const raw = window.localStorage.getItem(TARGET_MACHINE_STORAGE_KEY);
    if (!raw) return "";
    const parsed = JSON.parse(raw) as { origin?: unknown };
    return normalizeServerOrigin(typeof parsed.origin === "string" ? parsed.origin : "");
  } catch {
    return "";
  }
}

/** 客户端启动时从公开 Gist 读取服务器当前地址；Gist 只存地址，不存业务数据。 */
export async function hydrateChatProxyOriginFromGist(): Promise<string> {
  const gistId = import.meta.env.VITE_SERVER_GIST_ID?.trim() ?? "";
  if (!gistId || typeof window === "undefined") return "";
  try {
    const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
      cache: "no-store",
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!res.ok) return "";
    const data = (await res.json()) as { files?: Record<string, { content?: string }> };
    const content = data.files?.["latest.json"]?.content;
    if (!content) return "";
    const parsed = JSON.parse(content) as { url?: unknown };
    const origin = normalizeServerOrigin(typeof parsed.url === "string" ? parsed.url : "");
    if (!origin) return "";
    window.sessionStorage.setItem(SERVER_URL_STORAGE_KEY, origin);
    return origin;
  } catch {
    return "";
  }
}

/** 数据接口源：主界面手动选中的目标电脑优先，其余场景走默认发现逻辑 */
export function getChatProxyOrigin(): string {
  const target = getChatProxyTargetOrigin();
  if (target) return target;
  return getChatProxyDefaultOrigin();
}

/** 是否跑在 Capacitor App（Android APK）里；App 内 webview 同源(https://localhost)没有 /api 服务，与 Electron 同理 */
export function isCapacitorNative(): boolean {
  if (typeof window === "undefined") return false;
  const cap = (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return !!cap?.isNativePlatform?.();
}

/** 默认接口源（源码机）：机群清单等注册表类接口始终走这里，不受切换影响 */
export function getChatProxyDefaultOrigin(): string {
  const fromEnv = import.meta.env.VITE_CHAT_API_URL?.trim() ?? "";
  if (typeof window !== "undefined") {
    // Capacitor APK：webview 同源无 /api，也不做 Gist 隧道地址发现（出门在外用隧道版 PWA），
    // 直接用打包时 VITE_CHAT_API_URL 烘进包里的局域网电脑地址。
    if (!isCapacitorNative()) {
      const { protocol } = window.location;
      if (protocol === "http:" || protocol === "https:") {
        return window.location.origin;
      }
      const fromGist = normalizeServerOrigin(
        window.sessionStorage.getItem(SERVER_URL_STORAGE_KEY) ?? "",
      );
      if (fromGist) return fromGist;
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

/**
 * App 内「自动加载/兜底探测」类请求的超时 init：电脑完全没开时，
 * 不让历史/草稿/状态轮询这些请求在死源上空等（Tailscale/Gist 都可能长 TCP 超时）。
 * 只用于后台自动请求；用户主动操作（出题/导入/保存）的长请求不要加。
 */
export function nativeProbeTimeout(ms = 8000): RequestInit | undefined {
  return isCapacitorNative() ? { signal: AbortSignal.timeout(ms) } : undefined;
}

/**
 * App 内快速探测电脑接口是否可达：没配直连 API、或直连失败后走电脑兜底前先探一下，
 * 电脑完全没开时几秒内返回 false，不让出题/批改这类长请求干等超时。
 * 任意 HTTP 响应（含 4xx/5xx）都算可达——能连上就说明有服务在跑。
 */
export async function nativeServerReachable(ms = 4000): Promise<boolean> {
  if (!isCapacitorNative()) return true;
  try {
    await fetchChatApi("/api/model-settings", { cache: "no-store", ...nativeProbeTimeout(ms) });
    return true;
  } catch {
    return false;
  }
}

export function getChatApiUrl(): string {
  return `${getChatProxyOrigin()}/api/chat`;
}

/* ---------- 原生端双源回退（Capacitor APK）：电脑 LAN IP 会因 DHCP 漂移 ----------
 * 主源 = 打包烘的 LAN 地址；备源 = Gist 里的当前隧道地址（电脑换网后隧道仍在）。
 * fetchChatApi：网络层失败自动换下一个源，谁通就记住谁（pinnedOrigin）。 */

let pinnedOrigin = "";
let gistHydrateKicked = false;

/** Tailscale 直连源：家里这台电脑的 tailnet IP（打包时探测烘入），手机 tailnet 内可用 */
const TAILNET_ORIGIN = import.meta.env.VITE_KAOYAN_TAILNET_ORIGIN?.trim() ?? "";

function nativeGistOrigin(): string {
  if (!isCapacitorNative()) return "";
  if (!gistHydrateKicked) {
    gistHydrateKicked = true;
    void hydrateChatProxyOriginFromGist();
  }
  return normalizeServerOrigin(
    typeof window !== "undefined" ? window.sessionStorage.getItem(SERVER_URL_STORAGE_KEY) ?? "" : "",
  );
}

/**
 * kaoyan 页等 App 内数据请求统一走这里：主源（LAN）网络层失败时依次改试
 * Tailscale 直连（家里这台，手机装 Tailscale 时可用）、Gist 隧道源，
 * 通了的源记住给后续请求用。HTTP 4xx/5xx 不算源失效（那是业务错误），原样返回。
 */
export async function fetchChatApi(path: string, init?: RequestInit): Promise<Response> {
  const candidates: string[] = [];
  const primary = getChatProxyOrigin();
  if (pinnedOrigin) candidates.push(pinnedOrigin);
  for (const o of [primary, isCapacitorNative() ? TAILNET_ORIGIN : "", nativeGistOrigin()]) {
    if (o && !candidates.includes(o)) candidates.push(o);
  }
  let lastErr: unknown = null;
  for (const origin of candidates) {
    try {
      const res = await fetch(`${origin}${path}`, init);
      pinnedOrigin = origin;
      return res;
    } catch (e) {
      lastErr = e;
      if (pinnedOrigin === origin) pinnedOrigin = "";
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr ?? "所有接口源都连不上"));
}

/** 「AI 聊天」页：截图 + 无头 CLI（GLM/Cursor），经 chat-proxy 转发 */
export function getChatLiteApiUrl(): string {
  return `${getChatProxyOrigin()}/api/chat-lite`;
}

/** 「AI 聊天」页：只截屏不对话（服务端抓主屏幕） */
export function getChatLiteCaptureApiUrl(): string {
  return `${getChatProxyOrigin()}/api/chat-lite/capture`;
}

/** 「AI 聊天」与任务栏共用的历史（chat-proxy 落盘，两边不共用 localStorage） */
export function getChatLiteHistoryApiUrl(): string {
  return `${getChatProxyOrigin()}/api/chat-lite/history`;
}

export function getChatConfigApiUrl(): string {
  return `${getChatProxyOrigin()}/api/chat-config`;
}

/** ZCode（智谱 GLM-5.3-Flash）个人套餐 Key：本机 .local/zcode-config.json */
export function getZcodeConfigApiUrl(): string {
  return `${getChatProxyOrigin()}/api/zcode-config`;
}

/** 任务栏「推送」按钮：git add/commit/push 当前仓库（chat-proxy 里执行） */
export function getGitPushApiUrl(): string {
  return `${getChatProxyOrigin()}/api/git-push`;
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

/** 任务栏「AI看摄像头」倒计时：game-buddy 闲时看一眼状态（chat-proxy 透传 8797 /api/idle-cam） */
export function getGameBuddyIdleCamApiUrl(): string {
  return `${getChatProxyOrigin()}/api/game-buddy/idle-cam`;
}

/** 点倒计时：让小悠立刻用摄像头看一眼（chat-proxy → game-buddy 8796 {"cmd":"idle_look"}） */
export function getGameBuddyIdleLookApiUrl(): string {
  return `${getChatProxyOrigin()}/api/game-buddy/idle-look`;
}

/** 任务栏「AI陪玩」开关：POST {on}（chat-proxy → game-buddy 8796 {"cmd":"ai_buddy","on":...}） */
export function getGameBuddyAiBuddyApiUrl(): string {
  return `${getChatProxyOrigin()}/api/game-buddy/ai-buddy`;
}

/** 任务栏「活跃度」弹窗调挡：POST {level}（chat-proxy → game-buddy 8796 {"cmd":"activity","level":...}） */
export function getGameBuddyActivityApiUrl(): string {
  return `${getChatProxyOrigin()}/api/game-buddy/activity`;
}

/** 兜底拉起 game-buddy 主进程（chat-proxy → start-on-boot.ps1 --boot）；任务栏「AI陪玩」不负责调这个 */
export function getGameBuddyStartApiUrl(): string {
  return `${getChatProxyOrigin()}/api/game-buddy/start`;
}

/** 任务栏「陪玩程序」键：POST 让整个 game-buddy 进程退出（chat-proxy → 8796 {"cmd":"quit"}） */
export function getGameBuddyStopApiUrl(): string {
  return `${getChatProxyOrigin()}/api/game-buddy/stop`;
}

/** 任务栏「重启陪玩」键：POST 退出旧进程再用 start-on-boot.ps1 拉起（改了陪玩代码后一键生效） */
export function getGameBuddyRestartApiUrl(): string {
  return `${getChatProxyOrigin()}/api/game-buddy/restart`;
}

/** 任务栏「陪玩程序」键：POST 弹 game-buddy 对话窗（chat-proxy → 8796 {"cmd":"chat_input"}） */
export function getGameBuddyChatInputApiUrl(): string {
  return `${getChatProxyOrigin()}/api/game-buddy/chat-input`;
}

/** GTA陪玩页：对话正本（chat-proxy 透传 game-buddy 8797 /api/chat-history，可按 source 过滤） */
export function getGameBuddyChatHistoryApiUrl(params?: { source?: string; limit?: number }): string {
  const qs = new URLSearchParams();
  if (params?.source) qs.set("source", params.source);
  if (params?.limit) qs.set("limit", String(params.limit));
  const q = qs.toString();
  return `${getChatProxyOrigin()}/api/game-buddy/chat-history${q ? `?${q}` : ""}`;
}

/** 任务栏提示队列：GET 列出 / POST {text} 入队 / DELETE ?id= 消掉一条（外部事件如打印完成也往这里投） */
export function getTaskbarNotifyApiUrl(id?: string): string {
  return `${getChatProxyOrigin()}/api/taskbar-notify${id ? `?id=${encodeURIComponent(id)}` : ""}`;
}

/** 任务栏 Cursor 套餐用量（与 IDE Usage summary「total usage」% 对齐） */
export function getCursorQuotaApiUrl(): string {
  return `${getChatProxyOrigin()}/api/cursor-quota`;
}

export function getBomTunnelStatusApiUrl(): string {
  return `${getChatProxyOrigin()}/api/bom-tunnel-status`;
}

export function getBomTunnelReconnectApiUrl(): string {
  return `${getChatProxyOrigin()}/api/bom-tunnel-reconnect`;
}

export function getFeudalTunnelStatusApiUrl(): string {
  return `${getChatProxyOrigin()}/api/feudal-tunnel-status`;
}

export function getFeudalTunnelReconnectApiUrl(): string {
  return `${getChatProxyOrigin()}/api/feudal-tunnel-reconnect`;
}

export function getRestartTApiUrl(): string {
  return `${getChatProxyOrigin()}/api/restart-t`;
}

export function getGitPullApiUrl(): string {
  return `${getChatProxyOrigin()}/api/git-pull`;
}

/** 「Git 记录」页：主仓库 + 各子模块的提交记录 / 版本 / 时间 */
export function getGitLogApiUrl(): string {
  return `${getChatProxyOrigin()}/api/git-log`;
}

/** 重新打包 dist-web（公网隧道 / iPad 用） */
export function getBuildWebApiUrl(): string {
  return `${getChatProxyOrigin()}/api/build-web`;
}

/** 零件库存（公网 MySQL，经 chat-proxy 转发）API URL */
export function getPartInventoryApiUrl(): string {
  return `${getChatProxyOrigin()}/api/part-inventory`;
}

/** 手动备料（本机 SQLite，经 chat-proxy）API URL */
export function getManualMaterialPrepApiUrl(): string {
  return `${getChatProxyOrigin()}/api/manual-material-prep`;
}
