import { capturePageScreenshot, requestFeudal3dView } from "./agentPageApi";
import { getChatProxyDefaultOrigin } from "./chatProxyUrl";

/** 仅在 Agent GET /api/feudal3d-view 或下发 command 时动作，不轮询实况 */
export function startFeudal3dViewSync(): () => void {
  let cancelled = false;
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  const loop = async () => {
    while (!cancelled) {
      try {
        const origin = getChatProxyDefaultOrigin();
        const wait = await fetch(`${origin}/api/feudal3d-view/wait-capture`, { signal: AbortSignal.timeout(35000) });
        if (!wait.ok) throw new Error(`截图请求失败 HTTP ${wait.status}`);
        const waitJson = (await wait.json()) as { needCapture?: boolean; command?: string | null };
        if (cancelled) return;
        const command = typeof waitJson.command === "string" ? waitJson.command : "";
        if (command === "demoSheet") {
          requestFeudal3dView("sheet");
          await sleep(80);
          window.__feudal3d?.loadSheetDemo?.();
          await sleep(480);
        } else if (!waitJson.needCapture) {
          continue;
        }
        const dataUrl = await capturePageScreenshot({ type: "image/jpeg", quality: 0.82, maxWidth: 1400 });
        if (!dataUrl || cancelled) continue;
        const debug = window.__feudal3d?.getSheetDebug?.() ?? null;
        const response = await fetch(`${origin}/api/feudal3d-view`, {
          method: "POST",
          headers: { "Content-Type": "application/json; charset=utf-8" },
          body: JSON.stringify({ dataUrl, debug }),
          signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) throw new Error(`截图回传失败 HTTP ${response.status}: ${await response.text()}`);
      } catch (error) {
        if (cancelled) return;
        console.warn("[Feudal3D 截图]", error);
        await sleep(800);
      }
    }
  };
  void loop();
  return () => {
    cancelled = true;
  };
}
