import { pipeRequest } from "./sw-ai/pipeBridge.js";

console.log("=== get_active_document_path ===");
const r1 = await pipeRequest({ action: "get_active_document_path" });
console.log(JSON.stringify(r1));

console.log("\n=== get_active_assembly_path ===");
const r2 = await pipeRequest({ action: "get_active_assembly_path" });
console.log(JSON.stringify(r2));

console.log("\n=== list_assembly_mates (with limit) ===");
const r3 = await pipeRequest({ action: "list_assembly_mates", limit: 20, _clientTimeoutMs: 120_000 });
console.log(JSON.stringify(r3, null, 2).slice(0, 5000));
