import { pipeRequest } from "./sw-ai/pipeBridge.js";

console.log("=== get_active_document_path ===");
const r = await pipeRequest({ action: "get_active_document_path", _clientTimeoutMs: 15_000 });
console.log(JSON.stringify(r));
