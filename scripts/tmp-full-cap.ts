import { pipeRequest } from "./sw-ai/pipeBridge.js";

console.log("开始读取完整装配（含几何）...");
const t0 = Date.now();
const r = await pipeRequest({ action: "capture_feudal3d_assembly", _clientTimeoutMs: 600_000 });
const dt = ((Date.now() - t0) / 1000).toFixed(1);
console.log("耗时:", dt + "s");
console.log("success:", r.success, "| message:", r.message);
if (!r.success) process.exit(1);
const d = r.data;
console.log("components:", d.components.length, "| mates:", d.mates.length, "| parts:", Object.keys(d.parts).length);
console.log("warnings:", d.warnings.length);
const fs = await import("node:fs");
const out = "scripts/tmp-full-capture.json";
fs.writeFileSync(out, JSON.stringify(d));
const sz = (JSON.stringify(d).length / 1024 / 1024).toFixed(1);
console.log("saved:", out, sz + "MB");
