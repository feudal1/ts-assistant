import { pipeRequest } from "./sw-ai/pipeBridge.js";

console.log("=== list_actions ===");
const r1 = await pipeRequest({ action: "list_actions" });
console.log(JSON.stringify(r1, null, 2));

console.log("\n=== list_assembly_mates ===");
const r2 = await pipeRequest({ action: "list_assembly_mates" });
console.log(JSON.stringify(r2, null, 2).slice(0, 3000));

console.log("\n=== list_assembly_part_file_paths ===");
const r3 = await pipeRequest({ action: "list_assembly_part_file_paths" });
console.log(JSON.stringify(r3, null, 2).slice(0, 3000));
