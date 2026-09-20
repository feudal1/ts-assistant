import { pipeRequest } from "./sw-ai/pipeBridge.js";
const r: any = await pipeRequest({ action: "reload_plugin" });
console.log("reload:", JSON.stringify(r).slice(0, 400));
