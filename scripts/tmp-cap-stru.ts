import { pipeRequest } from "./sw-ai/pipeBridge.js";

const t0 = Date.now();
const r = (await pipeRequest({ action: "capture_feudal3d_structure", _clientTimeoutMs: 300_000 })) as any;
const dt = ((Date.now() - t0) / 1000).toFixed(1);
console.log("elapsed:", dt + "s");
console.log("success:", r.success, "| message:", r.message);
if (!r.success) process.exit(1);
const d = r.data;
console.log("format:", d.format);
console.log("name:", d.name, "| config:", d.configuration);
console.log("sourcePath:", d.sourcePath);
console.log("components:", d.components.length, "| mates:", d.mates.length, "| parts:", Object.keys(d.parts).length);
