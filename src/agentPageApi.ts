import {
  isRootTab,
  requestRootTab,
  ROOT_TAB_IDS,
  ROOT_TAB_LABELS,
  type RootTab,
} from "./rootTabs";

export const FEUDAL3D_VIEW_EVENT = "feudal3d-view";
export type Feudal3dView = "model" | "assembly" | "capture" | "part" | "sheet";

type PageState = { tab: RootTab; view: string };

declare global {
  interface Window {
    __page?: AgentPageApi;
    __pageState?: PageState;
    __feudal3d?: {
      renderOnce?: () => void;
      getSheetDebug?: () => Record<string, unknown>;
      loadSheetDemo?: () => void;
      selectFeature?: (id: number) => void;
      clearFeatureSelection?: () => void;
      fitFeature?: (id?: number) => void;
      applyDocument?: (doc: import("./feudal3dDocument").Feudal3dDocument, note?: string) => void;
    };
    __feudal3dR3f?: { renderOnce: () => void };
  }
}

export type AgentPageApi = {
  /** 全部顶层页面 */
  list(): { id: RootTab; label: string }[];
  current(): PageState;
  /** 打开顶层页；Feudal3D 可再传 view: model / assembly / capture / sheet */
  goto(tab: string, view?: string): boolean;
  /** 把当前窗口（含 3D canvas）合成一张 PNG data URL，方便 Agent 查看 */
  screenshot(): Promise<string>;
};

export function requestFeudal3dView(view: Feudal3dView): void {
  window.dispatchEvent(new CustomEvent(FEUDAL3D_VIEW_EVENT, { detail: view }));
}

export function setAgentPageState(tab: RootTab, view = ""): void {
  window.__pageState = { tab, view };
}

export async function capturePageScreenshot(options?: {
  type?: "image/png" | "image/jpeg";
  quality?: number;
  maxWidth?: number;
  /** Only capture this canvas when a page contains multiple overlaid 3D views. */
  canvas?: HTMLCanvasElement;
}): Promise<string> {
  // 隐藏窗口可能暂停动画帧；等待有上限，随后立即渲染并拷贝 WebGL canvas。
  await new Promise<void>((resolve) => {
    let frame = 0;
    const finish = () => { clearTimeout(timer); cancelAnimationFrame(frame); resolve(); };
    const timer = setTimeout(finish, 150);
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(finish); });
  });
  window.__feudal3d?.renderOnce?.();
  window.__feudal3dR3f?.renderOnce?.();
  const width = Math.max(1, Math.round(window.innerWidth));
  const height = Math.max(1, Math.round(window.innerHeight));
  const maxWidth = Math.max(320, Math.round(options?.maxWidth ?? width));
  const scale = Math.min(1, maxWidth / width);
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(width * scale));
  out.height = Math.max(1, Math.round(height * scale));
  const ctx = out.getContext("2d");
  if (!ctx) return "";
  ctx.fillStyle = getComputedStyle(document.body).backgroundColor || "#f2f4f8";
  ctx.fillRect(0, 0, out.width, out.height);
  let drawn = 0;
  const canvases = options?.canvas ? [options.canvas] : document.querySelectorAll("canvas");
  for (const canvas of canvases) {
    const box = canvas.getBoundingClientRect();
    if (box.width < 2 || box.height < 2 || box.bottom < 0 || box.right < 0 || box.top > height || box.left > width) continue;
    try {
      ctx.drawImage(canvas, box.left * scale, box.top * scale, box.width * scale, box.height * scale);
      drawn++;
    } catch {
      /* tainted / lost context */
    }
  }
  if (!drawn) throw new Error("当前窗口没有可截图的模型画布");
  const type = options?.type ?? "image/png";
  return type === "image/jpeg" ? out.toDataURL("image/jpeg", options?.quality ?? 0.82) : out.toDataURL("image/png");
}

export function installAgentPageApi(): AgentPageApi {
  const api: AgentPageApi = {
    list: () => ROOT_TAB_IDS.map((id) => ({ id, label: ROOT_TAB_LABELS[id] })),
    current: () => window.__pageState ?? { tab: ROOT_TAB_IDS[0], view: "" },
    goto(tab, view) {
      if (!isRootTab(tab)) return false;
      requestRootTab(tab);
      if (tab === "feudal3d" && view) requestFeudal3dView(view as Feudal3dView);
      return true;
    },
    screenshot: capturePageScreenshot,
  };
  window.__page = api;
  return api;
}
