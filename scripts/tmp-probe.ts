import { pipeRequest } from "./sw-ai/pipeBridge.js";
const r = await pipeRequest({ action: "debug_feudal3d_tessellate" });
console.log(JSON.stringify(r, null, 1));
