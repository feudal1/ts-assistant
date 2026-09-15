import { pipeRequest } from "./sw-ai/pipeBridge.js";

console.log("=== ping ===");
const r0 = await pipeRequest({ action: "ping" });
console.log(JSON.stringify(r0));

console.log("\n=== cancel_current_command ===");
const r1 = await pipeRequest({ action: "cancel_current_command" });
console.log(JSON.stringify(r1));

console.log("\n=== get_active_document_path ===");
const r2 = await pipeRequest({ action: "get_active_document_path", _clientTimeoutMs: 30_000 });
console.log(JSON.stringify(r2));
