import { pipeRequest } from "./sw-ai/pipeBridge.js";
const t = async (action: string) => {
  const s = Date.now();
  try { const r: any = await pipeRequest({ action }, { timeoutMs: 15000 }); console.log(action, ((Date.now() - s) / 1000).toFixed(1) + "s", r.success, String(r.message).slice(0, 60)); }
  catch (e) { console.log(action, "FAIL", String(e).slice(0, 80)); }
};
await t("ping");
await t("get_active_document_path");
await t("ping");
