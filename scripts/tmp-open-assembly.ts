import { pipeRequest } from "./sw-ai/pipeBridge.js";
const r = await pipeRequest({ action: "open_document", documentPath: "C:\\工作\\流水线全部打包\\流水线全部打包\\斜动力滚筒600x1000x750.SLDASM" });
console.log(JSON.stringify(r));
