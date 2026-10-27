import { getElectronApi } from "./electronApi";
import type { RootTab } from "./rootTabs";
import { ROOT_TAB_LABELS } from "./rootTabs";

const POPUP_FEATURES_DEFAULT =
  "popup=yes,width=1100,height=820,menubar=no,toolbar=no,location=no,status=no,noopener,noreferrer";

/** 神楽：偏游戏 4:3 视口，减少站头两侧空白 */
const POPUP_FEATURES_KAGURA =
  "popup=yes,width=1280,height=900,menubar=no,toolbar=no,location=no,status=no,noopener,noreferrer";

/** 丢掉 taskbar/menu 等外壳参数，只保留独立弹窗需要的 query。 */
function buildPopupUrl(tab: RootTab): string {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("initialTab", tab);
  url.searchParams.set("detached", "1");
  url.searchParams.set("windowMode", "popup");
  return url.toString();
}

/**
 * 以独立弹窗打开页面（带系统标题栏的内容窗），绝不走浮游球。
 * Electron：优先 openDetachedPopup；浏览器用 window.open(?windowMode=popup)。
 */
export function openRootTabAsPopup(tab: RootTab): void {
  const api = getElectronApi();
  // 专用 IPC 永远开 popup，避免旧主进程忽略 mode 时落入 float/orb
  if (api?.openDetachedPopup) {
    void api.openDetachedPopup(tab);
    return;
  }
  if (api?.openDetachedWindow) {
    void api.openDetachedWindow(tab, { mode: "popup" });
    return;
  }
  try {
    const features = tab === "kagurataisen" ? POPUP_FEATURES_KAGURA : POPUP_FEATURES_DEFAULT;
    const opened = window.open(buildPopupUrl(tab), `feudal-popup-${tab}`, features);
    if (!opened) {
      console.warn(`[openRootTabAsPopup] 浏览器拦截了弹窗：${ROOT_TAB_LABELS[tab] ?? tab}`);
    }
  } catch (err) {
    console.warn(`[openRootTabAsPopup] 无法打开弹窗：${tab}`, err);
  }
}
