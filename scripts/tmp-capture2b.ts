import { pipeRequest } from "./sw-ai/pipeBridge.js";
const t0 = Date.now();
const r = (await pipeRequest({ action: "capture_feudal3d_assembly" })) as any;
console.log("pipe capture:", ((Date.now() - t0) / 1000).toFixed(1) + "s |", r.success, r.message);
