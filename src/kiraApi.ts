import { getElectronApi } from "./electronApi";
import type {
  KiraDownloadProgress,
  ShellRunResult,
  TStartupLogReadResult,
} from "./electronApiTypes";

type ProjectPayload = { projectPath?: string };

type KiraLogResult = TStartupLogReadResult & { path?: string };

type BrowserDownloadProgress = KiraDownloadProgress & {
  running?: boolean;
  ok?: boolean;
  projectPath?: string;
};

/** 桌面版走主进程 IPC；纯浏览器（局域网/隧道访问 Vite）走 chat-proxy 的 /api/kira/* */
export function kiraControlAvailable(): boolean {
  return Boolean(getElectronApi()?.kiraStart) || !getElectronApi();
}

/**
 * 本机 KiraAI WebUI 基地址：桌面版固定 127.0.0.1；浏览器访问 Vite 时 KiraAI 与
 * Vite 同机，用当前页面的主机名直连 5267（如 http://pc-20260910cgyv:5267），
 * 局域网其他设备才能探测/内嵌其 WebUI。
 */
export function kiraWebUiBase(): string {
  if (getElectronApi()) return "http://127.0.0.1:5267";
  const host = typeof window !== "undefined" ? window.location.hostname : "";
  return `http://${host || "127.0.0.1"}:5267`;
}

async function kiraHttpPost<T>(route: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/kira/${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  return (await res.json()) as T;
}

export async function kiraStart(payload?: ProjectPayload): Promise<ShellRunResult> {
  const api = getElectronApi();
  if (api?.kiraStart) return api.kiraStart(payload);
  return kiraHttpPost<ShellRunResult>("start", payload ?? {});
}

export async function kiraRestart(payload?: ProjectPayload): Promise<ShellRunResult> {
  const api = getElectronApi();
  if (api?.kiraRestart) return api.kiraRestart(payload);
  return kiraHttpPost<ShellRunResult>("restart", payload ?? {});
}

export async function kiraReadLog(payload?: ProjectPayload): Promise<KiraLogResult> {
  const api = getElectronApi();
  if (api?.kiraReadLog) return api.kiraReadLog(payload);
  const query = payload?.projectPath
    ? `?projectPath=${encodeURIComponent(payload.projectPath)}`
    : "";
  const res = await fetch(`/api/kira/log${query}`, { cache: "no-store" });
  return (await res.json()) as KiraLogResult;
}

export async function kiraClearLog(
  payload?: ProjectPayload,
): Promise<{ ok: boolean; error?: string }> {
  const api = getElectronApi();
  if (api?.kiraClearLog) return api.kiraClearLog(payload);
  return kiraHttpPost<{ ok: boolean; error?: string }>("log/clear", payload ?? {});
}

export async function kiraAutoLogin(): Promise<{ jwt?: string; error?: string }> {
  const api = getElectronApi();
  if (api?.kiraAutoLogin) return api.kiraAutoLogin();
  return kiraHttpPost<{ jwt?: string; error?: string }>("auto-login");
}

async function fetchBrowserDownloadProgress(): Promise<BrowserDownloadProgress | null> {
  try {
    const res = await fetch("/api/kira/download-progress", { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as BrowserDownloadProgress;
  } catch {
    return null;
  }
}

/**
 * 镜像下载 KiraAI。桌面版直接走 IPC（主进程推进度）；浏览器端 POST 启动任务后
 * 轮询 /api/kira/download-progress 直到结束，返回与 IPC 一致的结果结构。
 */
export async function kiraDownload(
  payload?: { parentDir?: string },
): Promise<ShellRunResult & { projectPath?: string }> {
  const api = getElectronApi();
  if (api?.kiraDownload) return api.kiraDownload(payload);
  const start = await kiraHttpPost<ShellRunResult & { started?: boolean }>("download", payload ?? {});
  if (!start.success && !start.started) return start;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const progress = await fetchBrowserDownloadProgress();
    if (!progress) continue; // 偶发网络抖动，继续轮询
    if (progress.running) continue;
    return {
      success: progress.ok === true,
      message: progress.message || (progress.ok ? "下载完成" : "下载失败"),
      projectPath: progress.projectPath,
    };
  }
}

/** 下载进度订阅：桌面版为 IPC 推送；浏览器端降级为轮询，返回退订函数 */
export function onKiraDownloadProgress(
  listener: (progress: KiraDownloadProgress) => void,
): () => void {
  const api = getElectronApi();
  if (api?.onKiraDownloadProgress) return api.onKiraDownloadProgress(listener);
  const timer = window.setInterval(async () => {
    const progress = await fetchBrowserDownloadProgress();
    if (progress && progress.running && progress.message) {
      listener({
        phase: progress.phase,
        url: progress.url,
        percent: progress.percent,
        message: progress.message,
      });
    }
  }, 1000);
  return () => window.clearInterval(timer);
}
