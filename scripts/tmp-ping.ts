import { pipeRequest } from "./sw-ai/pipeBridge.js";

const r = await pipeRequest({ action: "ping" });
console.log(JSON.stringify(r, null, 2));
