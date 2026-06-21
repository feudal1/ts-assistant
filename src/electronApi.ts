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

/** URL 含 ?detached=1 时为 Electron 附属窗口 */
export function isDetachedRenderer(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return new URLSearchParams(window.location.search).get("detached") === "1";
  } catch {
    return false;
  }
}
