import "./ngrokFetchPatch";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { isAssemblyBomStandaloneRoute } from "./assemblyBomRoute";
import { isPartDrawingDimensionsStandaloneRoute } from "./partDrawingDimensionsRoute";
import { isRootTab, requestRootTab } from "./rootTabs";

declare global {
  interface Window {
    __requestRootTab?: (tab: string) => void;
  }
}

window.__requestRootTab = (tab) => {
  if (isRootTab(tab)) requestRootTab(tab);
};

const root = document.getElementById("root")!;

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
    createRoot(root).render(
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
    createRoot(root).render(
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
    createRoot(root).render(
      <StrictMode>
        <PartDrawingDimensionsStandaloneApp />
      </StrictMode>,
    );
    return;
  }

  const { default: App } = await import("./App");
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void bootstrap();
