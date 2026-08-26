export type AccessInfoService = {
  id: string;
  name: string;
  port: number;
  lanAccessible: boolean;
  localhostUrl: string;
  lanUrls: string[];
  paths?: string[];
  note: string;
};

export type GitCodeVersion = {
  commit: string;
  branch: string;
  dirty: boolean;
  gitRoot: string;
  label: string;
};

export const APP_DISPLAY_NAME = "工作项目助手";

export type AccessInfo = {
  appName: string;
  appVersion: string;
  /** 与 t.ps1 启动横幅同一套 git 信息；读不到时为 null */
  codeVersion?: GitCodeVersion | null;
  host: string;
  port: number;
  lanAddresses: string[];
  localhostUrl: string;
  lanUrls: string[];
  services: AccessInfoService[];
};

import { getAccessInfoApiUrl } from "./chatProxyUrl";

export function resolveAccessInfoUrl(): string {
  if (typeof window !== "undefined" && import.meta.env.DEV) {
    const { protocol } = window.location;
    if (protocol === "http:" || protocol === "https:") {
      return getAccessInfoApiUrl();
    }
  }
  const chat = import.meta.env.VITE_CHAT_API_URL?.trim() ?? "";
  if (chat) {
    return chat.replace(/\/api\/chat$/i, "/api/access-info");
  }
  return getAccessInfoApiUrl();
}

export async function fetchAccessInfo(): Promise<AccessInfo | null> {
  const url = resolveAccessInfoUrl();
  if (!url) return null;
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as AccessInfo;
  } catch {
    return null;
  }
}

export type UiRuntimeMode = "electron" | "browser-dev" | "browser-file" | "browser-prod";

export function detectUiRuntimeMode(): UiRuntimeMode {
  if (typeof window === "undefined") return "browser-prod";
  const isElectron =
    typeof window !== "undefined" && Boolean((window as Window & { electronAPI?: unknown }).electronAPI);
  if (isElectron) return "electron";
  const proto = window.location.protocol;
  if (proto === "file:") return "browser-file";
  if (import.meta.env.DEV) return "browser-dev";
  return "browser-prod";
}

export function describeUiRuntimeMode(mode: UiRuntimeMode): string {
  switch (mode) {
    case "electron":
      return "Electron 桌面应用";
    case "browser-dev":
      return "浏览器（Vite 开发服务器）";
    case "browser-file":
      return "本地文件（无 Web 服务）";
    default:
      return "浏览器（静态构建）";
  }
}

/** 窗口标题 / 品牌旁用的短版本：短哈希 + 分支，有未提交修改时加 * */
export function formatCodeVersionShort(v?: GitCodeVersion | null): string {
  if (!v?.commit) return "";
  const branch = v.branch?.trim() ? ` (${v.branch.trim()})` : "";
  return `${v.commit}${branch}${v.dirty ? "*" : ""}`;
}

/** 用 · 拼接非空段，作为浏览器 / Electron 窗口标题。 */
export function joinWindowTitle(...parts: Array<string | null | undefined>): string {
  return parts
    .map((p) => (p ?? "").trim())
    .filter(Boolean)
    .join(" · ");
}

export function resolveViteDevLanUrls(lanAddresses: string[]): string[] {
  if (typeof window === "undefined") return [];
  const { protocol, hostname, port } = window.location;
  if (protocol !== "http:" && protocol !== "https:") return [];
  const suffix = port ? `:${port}` : "";
  const urls = [`${protocol}//${hostname}${suffix}/`];
  for (const ip of lanAddresses) {
    if (ip === hostname) continue;
    urls.push(`${protocol}//${ip}${suffix}/`);
  }
  return urls;
}
