// 斜滚筒08B-2 单头双塔：按 SW 615 特征（旋转1 + 齿槽切除×11 + R1 + M6）重建 328/615
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import Module from "manifold-3d";
import { evaluateNativeBody } from "../src/feudal3dSolidKernel.ts";
import { OVERRIDES, sprocketLoop } from "./tmp-overrides.ts";
import type { NativeBody } from "../src/feudal3dNative.ts";

const PROJECT = "C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json";
const PARTS = [
  { name: "斜滚筒08B-2-单头双塔滚面254.5头长64.5总长328", swVol: 545433.6400493301, mesh: "C:/code/code/_tmp_sw_test/roller328-f3d-mesh.json" },
  { name: "斜滚筒08B-2-单头双塔滚面615头长64.5总长688.5", swVol: 1253273.7348112818, mesh: "C:/code/code/_tmp_sw_test/roller615-f3d-mesh.json" },
] as const;

const tooth = sprocketLoop(11, 25);
const rs = tooth.map((p) => Math.hypot(p[0], p[1]));
let peaks = 0, valleys = 0, inTip = false;
for (let i = 0; i < rs.length; i++) {
  const a = rs[(i - 1 + rs.length) % rs.length], c = rs[i], n = rs[(i + 1) % rs.length];
  if (c <= a && c < n && c < 19) valleys++;
  const tip = c > 24.5;
  if (tip && !inTip) peaks++;
  inTip = tip;
}
console.log(`齿形: 点 ${tooth.length}  r ${Math.min(...rs).toFixed(2)}..${Math.max(...rs).toFixed(2)}  齿顶 ${peaks}  齿沟 ${valleys}`);
if (peaks !== 11 || valleys !== 11) throw new Error("齿顶/齿沟不是 11，中止写入");

const kernel = await (Module as any)();
kernel.setup();

function bake(body: NativeBody): NativeBody {
  const evaluated = evaluateNativeBody(kernel, body);
  return { ...body, evaluated };
}

const doc = JSON.parse(readFileSync(PROJECT, "utf8"));
const stamp = Date.now();
copyFileSync(PROJECT, PROJECT.replace(/\.f3d\.json$/, `.f3d.json.bak-dual-tower-${stamp}`));

for (const part of PARTS) {
  const key = Object.keys(doc.parts).find((k) => k.includes(part.name + ".SLDPRT"));
  if (!key) throw new Error("找不到零件 " + part.name);
  const made = OVERRIDES[part.name](0, { R2: (v) => v, evaluate: () => 0 });
  const bodies = (Array.isArray(made) ? made : made.mergeWithAuto).map(bake);
  const vol = bodies[0].evaluated!.volumeMm3;
  const err = (vol / part.swVol - 1) * 100;
  console.log(`${part.name}\n  vol ${vol.toFixed(1)} vs SW ${part.swVol.toFixed(1)} (${err.toFixed(3)}%)  tri ${bodies[0].evaluated!.indices.length / 3}`);
  if (Math.abs(err) > 0.8) throw new Error("体积偏差过大，中止写入 " + part.name);
  doc.parts[key] = { bodies: bodies.length, nativeBodies: bodies };
  writeFileSync(part.mesh, JSON.stringify({ pos: bodies[0].evaluated!.positions, idx: bodies[0].evaluated!.indices }));
}

writeFileSync(PROJECT, JSON.stringify(doc));
console.log(`已写入工程（备份 bak-dual-tower-${stamp}）`);
