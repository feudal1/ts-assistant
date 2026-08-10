import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import AssemblyBomStandaloneApp from "./AssemblyBomStandaloneApp";
import PartDrawingDimensionsStandaloneApp from "./PartDrawingDimensionsStandaloneApp";
import { isAssemblyBomStandaloneRoute } from "./assemblyBomRoute";
import { isPartDrawingDimensionsStandaloneRoute } from "./partDrawingDimensionsRoute";
import { hydrateChatProxyOriginFromGist } from "./chatProxyUrl";
import "./App.css";

const root = document.getElementById("root")!;

function resolveStandaloneApp() {
  if (isAssemblyBomStandaloneRoute()) {
    return <AssemblyBomStandaloneApp />;
  }
  if (isPartDrawingDimensionsStandaloneRoute()) {
    return <PartDrawingDimensionsStandaloneApp />;
  }
  return <App />;
}

async function bootstrap() {
  await hydrateChatProxyOriginFromGist();
  createRoot(root).render(
    <StrictMode>
      {resolveStandaloneApp()}
    </StrictMode>,
  );
}

void bootstrap();
