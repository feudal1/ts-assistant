import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import PartDrawingDimensionsStandaloneApp from "./PartDrawingDimensionsStandaloneApp";
import { isPartDrawingDimensionsStandaloneRoute } from "./partDrawingDimensionsRoute";
import "./App.css";

const root = document.getElementById("root")!;

createRoot(root).render(
  <StrictMode>
    {isPartDrawingDimensionsStandaloneRoute() ? (
      <PartDrawingDimensionsStandaloneApp />
    ) : (
      <App />
    )}
  </StrictMode>,
);
