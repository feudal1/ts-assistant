import { pipeRequest } from "./sw-ai/pipeBridge.js";
console.log(JSON.stringify(await pipeRequest({ action: "reload_plugin" })));
await new Promise(r => setTimeout(r, 6000));
console.log(JSON.stringify(await pipeRequest({ action: "ping" })));
const r = await pipeRequest({ action: "debug_feudal3d_tessellate" });
console.log(JSON.stringify(r, null, 1));
