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

/** URL 含 ?detached=1 时为 Electron 附属窗口 */
export function isDetachedRenderer(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return new URLSearchParams(window.location.search).get("detached") === "1";
  } catch {
    return false;
  }
}
