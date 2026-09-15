import { pipeRequest } from "./sw-ai/pipeBridge.js";

console.log("=== capture_feudal3d_structure ===");
console.log("开始读取装配结构（仅层级+配合，不含几何）...");
const t0 = Date.now();
const r = await pipeRequest({ action: "capture_feudal3d_structure", _clientTimeoutMs: 600_000 });
const dt = ((Date.now() - t0) / 1000).toFixed(1);
console.log("耗时:", dt + "s");
console.log("success:", r.success, "| message:", r.message);
if (!r.success) process.exit(1);
const d = r.data;
console.log("format:", d.format);
console.log("name:", d.name, "| config:", d.configuration);
console.log("sourcePath:", d.sourcePath);
console.log("components:", d.components.length, "| mates:", d.mates.length, "| parts:", Object.keys(d.parts).length);
console.log("warnings:", d.warnings.length, JSON.stringify(d.warnings.slice(0, 5)));
// Save full snapshot
const fs = await import("node:fs");
const out = "scripts/tmp-structure.json";
fs.writeFileSync(out, JSON.stringify(d));
console.log("saved:", out, (JSON.stringify(d).length / 1024 / 1024).toFixed(1) + "MB");
