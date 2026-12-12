import "./ngrokFetchPatch";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { isAssemblyBomStandaloneRoute } from "./assemblyBomRoute";
import { isPartDrawingDimensionsStandaloneRoute } from "./partDrawingDimensionsRoute";
import { normalizeRootTabId, requestRootTab } from "./rootTabs";

declare global {
  interface Window {
    __requestRootTab?: (tab: string) => void;
  }
}

window.__requestRootTab = (tab) => {
  const normalized = normalizeRootTabId(tab);
  if (normalized) requestRootTab(normalized);
};

/**
 * When a mesh reverse-proxy iframe loses its /github-proxy|/kagura-proxy|/eh-proxy prefix,
 * Vite SPA fallback serves this feudal shell inside the iframe → stacked「菜单」bars.
 * Refuse to mount nested feudal chrome; ask parent page to reset the iframe.
 */
const __feudalProxyNestBlocked = (function guardProxyNest(): boolean {
  try {
    if (window === window.top) return false;
    // Endfield 页内嵌的考研覆盖层是有意 iframe，不是路径丢失
    if (new URLSearchParams(window.location.search).get("from") === "endfield") return false;
    const path = window.location.pathname || "/";
    const ok =
      path === "/github-proxy" ||
      path.startsWith("/github-proxy/") ||
      path === "/kagura-proxy" ||
      path.startsWith("/kagura-proxy/") ||
      path === "/eh-proxy" ||
      path.startsWith("/eh-proxy/") ||
      path.startsWith("/hina-story");
    if (ok) return false;
    const dashboardProxy =
      path === "/devin-dashboard-proxy" ||
      path.startsWith("/devin-dashboard-proxy/") ||
      path === "/cursor-dashboard-proxy" ||
      path.startsWith("/cursor-dashboard-proxy/") ||
      path === "/build-dashboard-proxy" ||
      path.startsWith("/build-dashboard-proxy/");
    if (dashboardProxy) {
      document.documentElement.innerHTML =
        '<body style="margin:0;background:#0d1117;color:#c9d1d9;font:13px/1.6 system-ui,sans-serif;padding:16px;max-width:520px">' +
        "<strong>会话总览代理未就绪</strong><p>iframe 里本应显示 cursor-dashboard / devin-dashboard，却落成了工作助手整站。" +
        "通常是 <code>5173</code> 的 Vite 进程过旧（改 vite.config 后未重启），<code>/cursor-dashboard-proxy</code> 没挂上。</p>" +
        "<p>本机：任务计划「工作项目助手-vite」结束再运行，或 <code>npm run dev:web</code> 重启；然后刷新本页。</p></body>";
      return true;
    }
    document.documentElement.innerHTML =
      '<body style="margin:0;background:#0d1117;color:#8b949e;font:13px/1.4 system-ui,sans-serif;padding:12px">代理路径丢失（嵌套壳已拦截）。正在通知外层重置…</body>';
    try {
      window.parent.postMessage({ type: "feudal-proxy-nest", path }, "*");
    } catch {
      /* ignore */
    }
    return true;
  } catch {
    return false;
  }
})();

const root = document.getElementById("root") as HTMLElement | null;

function isDesktopTaskbarShell(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("shell") === "taskbar";
  } catch {
    return false;
  }
}

async function bootstrap() {
  if (isDesktopTaskbarShell()) {
    const t0 = performance.now();
    const logTiming = (step: string) =>
      console.log(`[render-timing] renderer:${step} +${((performance.now() - t0) / 1000).toFixed(2)}s`);
    logTiming("bootstrap-start");
    document.documentElement.classList.add("desktop-taskbar-root");
    const { default: DesktopTaskbar } = await import("./DesktopTaskbar");
    logTiming("desktop-taskbar-imported");
    createRoot(root!).render(
      <StrictMode>
        <DesktopTaskbar />
      </StrictMode>,
    );
    logTiming("react-rendered");
    requestAnimationFrame(() => logTiming("first-frame"));
    return;
  }

  await import("./App.css");
  const { hydrateChatProxyOriginFromGist } = await import("./chatProxyUrl");
  await hydrateChatProxyOriginFromGist();

  if (isAssemblyBomStandaloneRoute()) {
    const { default: AssemblyBomStandaloneApp } = await import("./AssemblyBomStandaloneApp");
    createRoot(root!).render(
      <StrictMode>
        <AssemblyBomStandaloneApp />
      </StrictMode>,
    );
    return;
  }
  if (isPartDrawingDimensionsStandaloneRoute()) {
    const { default: PartDrawingDimensionsStandaloneApp } = await import(
      "./PartDrawingDimensionsStandaloneApp"
    );
    createRoot(root!).render(
      <StrictMode>
        <PartDrawingDimensionsStandaloneApp />
      </StrictMode>,
    );
    return;
  }

  const { default: App } = await import("./App");
  createRoot(root!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

if (!__feudalProxyNestBlocked && root) void bootstrap();
