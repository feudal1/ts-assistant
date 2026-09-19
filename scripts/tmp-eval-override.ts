import Module from "manifold-3d";
import { evaluateNativeBody } from "../src/feudal3dSolidKernel.js";
import { OVERRIDES } from "./tmp-overrides.js";
const kernel = await (Module as any)();
kernel.setup();
const bodies = OVERRIDES["40x60x288方管4"](105231, { R2: (v: number) => v, evaluate: () => 0 });
const body = bodies[0];
console.log("win op:", JSON.stringify(body.operations?.[0]));
for (const op of body.operations ?? []) {
  try {
    evaluateNativeBody(kernel, { ...body, operations: [op] });
    console.log("op ok:", op.id);
  } catch (e) { console.log("op FAIL:", op.id, String(e).slice(0, 120)); }
}
