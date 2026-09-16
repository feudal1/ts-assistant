import { pipeRequest } from "./sw-ai/pipeBridge.js";

async function test() {
  console.log("Testing bridge...");
  const r = await pipeRequest({ action: "list_tools" });
  console.log("Result:", JSON.stringify(r).slice(0, 500));
}

test().catch(console.error);
