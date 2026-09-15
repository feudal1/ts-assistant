import { pipeRequest } from "./sw-ai/pipeBridge.js";
const r: any = await pipeRequest({ action: "cancel_current_command" }, { timeoutMs: 20000 });
console.log("cancel:", r.success, r.message);
await new Promise(s => setTimeout(s, 3000));
const t = Date.now();
const d: any = await pipeRequest({ action: "get_active_document_path" }, { timeoutMs: 20000 });
console.log("get_active_document_path:", ((Date.now() - t) / 1000).toFixed(1) + "s", d.success, d.activeDocumentFileName ?? d.message);
