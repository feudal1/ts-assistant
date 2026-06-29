import { useEffect } from "react";
import PartDrawingDimensionPage from "./PartDrawingDimensionPage";
import SwBridgeToast from "./SwBridgeToast";

/** 无主导航标签栏，供局域网浏览器单独打开出图尺寸记录页 */
export default function PartDrawingDimensionsStandaloneApp() {
  useEffect(() => {
    document.title = "出图尺寸记录";
  }, []);

  return (
    <div className="app-shell app-shell--standalone-dimensions">
      <main className="root-main">
        <PartDrawingDimensionPage standalone />
      </main>
      <SwBridgeToast />
    </div>
  );
}
