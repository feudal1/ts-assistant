import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { isAssemblyBomStandaloneRoute } from "./assemblyBomRoute";
import { isPartDrawingDimensionsStandaloneRoute } from "./partDrawingDimensionsRoute";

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
    document.documentElement.classList.add("desktop-taskbar-root");
    const { default: DesktopTaskbar } = await import("./DesktopTaskbar");
    createRoot(root).render(
      <StrictMode>
        <DesktopTaskbar />
      </StrictMode>,
    );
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
