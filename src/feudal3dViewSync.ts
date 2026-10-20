import { capturePageScreenshot, requestFeudal3dView } from "./agentPageApi";
import { getChatProxyDefaultOrigin } from "./chatProxyUrl";
import { pullFeudal3dReference, pullFeudal3dReferenceModel } from "./feudal3dReference";

/** 仅在 Agent GET /api/feudal3d-view 或下发 command 时动作，不轮询实况 */
export function startFeudal3dViewSync(): () => void {
  let cancelled = false;
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  const loop = async () => {
    try {
      await pullFeudal3dReference();
      await pullFeudal3dReferenceModel();
    } catch (error) {
      console.warn("[Feudal3D 参考图]", error);
    }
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
        } else if (command === "reloadPage") {
          window.location.reload();
          await sleep(1500);
        } else if (command === "reloadLast") {
          // ZCode 等外部工具改完 feudal3d_last.json 后推送重载（PUT /api/feudal3d-document → POST command）
          try {
            const res = await fetch(`${origin}/api/feudal3d-document`);
            const data = (await res.json()) as { document?: unknown };
            const ws = data.document ? (data.document as { workspace?: string }).workspace : undefined;
            if (ws === "sheet" || ws === "solid") {
              requestFeudal3dView(ws === "sheet" ? "sheet" : "model");
              await sleep(80);
              window.__feudal3d?.applyDocument?.(data.document as never, ws === "sheet" ? "已载入外部修正的钣金模型" : "已载入外部修正的实体模型");
              await sleep(480);
            }
          } catch {
            /* 文档拉取失败时仅截图 */
          }
        } else if (/^selectFeature:\d+$/.test(command)) {
          window.__feudal3d?.selectFeature?.(Number(command.split(':')[1]));
          await sleep(100);
        } else if (/^fitFeature:\d+$/.test(command)) {
          const id = Number(command.split(':')[1]);
          window.__feudal3d?.selectFeature?.(id);
          window.__feudal3d?.fitFeature?.(id);
          await sleep(400);
        } else if (command === "clearFeatureSelection") {
          window.__feudal3d?.clearFeatureSelection?.();
        } else if (command === "reference") {
          await pullFeudal3dReference();
          if (!waitJson.needCapture) continue;
        } else if (command === "reference-model") {
          await pullFeudal3dReferenceModel();
          if (!waitJson.needCapture) continue;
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
