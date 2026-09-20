import { pipeRequest } from "./sw-ai/pipeBridge.js";
const r: any = await pipeRequest({ action: "ping" });
console.log("ping:", JSON.stringify(r).slice(0, 300));
