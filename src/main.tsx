import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import AssemblyBomStandaloneApp from "./AssemblyBomStandaloneApp";
import PartDrawingDimensionsStandaloneApp from "./PartDrawingDimensionsStandaloneApp";
import { isAssemblyBomStandaloneRoute } from "./assemblyBomRoute";
import { isPartDrawingDimensionsStandaloneRoute } from "./partDrawingDimensionsRoute";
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

createRoot(root).render(
  <StrictMode>
    {resolveStandaloneApp()}
  </StrictMode>,
);
