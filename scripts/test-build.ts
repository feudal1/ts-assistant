import { pipeRequest } from "./sw-ai/pipeBridge.js";

async function test() {
  console.log("Testing feudal3d_build_assembly...");
  const r = await pipeRequest({
    action: "feudal3d_build_assembly",
    arguments: {
      assemblyPath: "C:/tmp/test-asm.sldasm",
      components: [{
        id: "test-1",
        parentId: "",
        partPath: "C:/my_data/feudal3d_models/test-part.sldprt",
        features: [{
          type: "box",
          name: "Base",
          pos: [0, 0, 0],
          size: [10, 10, 10]
        }],
        transformSI: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]
      }],
      mates: []
    }
  }, { userInitiated: true });
  console.log("Result:", JSON.stringify(r, null, 2));
}

test().catch(console.error);
