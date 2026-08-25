import type { ElectronApi } from "./electronApiTypes";

declare global {
  interface Window {
    electronAPI?: ElectronApi;
  }
}

export type {
  ElectronApi,
  OpenDirectoryDialogOptions,
  OpenFileDialogOptions,
  SaveFileDialogOptions,
  SwCommandBridgePayload,
  SwCommandBridgeResult,
  SwMcpToolInfo,
} from "./electronApiTypes";

export function isElectron(): boolean {
  return typeof window !== "undefined" && Boolean(window.electronAPI);
}

export function getElectronApi(): ElectronApi | undefined {
  return window.electronAPI;
}

/** 从拖放或 input[type=file] 的 File 解析磁盘路径 */
export function getFilePathFromDrag(file: File): string {
  const api = getElectronApi();
  if (api?.getPathForFile) {
    return api.getPathForFile(file).trim();
  }
  return (file as File & { path?: string }).path?.trim() ?? "";
}

/** 用系统默认浏览器打开外链；Electron 内不新建内置窗口。 */
export function openUrlInDefaultBrowser(url: string): void {
  const trimmed = url.trim();
  if (!trimmed) {
    return;
  }
  const api = getElectronApi();
  if (api?.openExternalUrl) {
    void api.openExternalUrl(trimmed);
    return;
  }
  window.open(trimmed, "_blank", "noopener,noreferrer");
}

/** URL 含 ?detached=1 时为 Electron 附属窗口 */
export function isDetachedRenderer(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return new URLSearchParams(window.location.search).get("detached") === "1";
  } catch {
    return false;
  }
}
