// 驱动链轮08BZ11 + 斜滚筒双塔链轮：ISO 08B×11 + 齿顶 45° 倒角，求值后写入工程
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import Module from "manifold-3d";
import { evaluateNativeBody } from "../src/feudal3dSolidKernel.ts";
import { OVERRIDES, sprocketLoop } from "./tmp-overrides.ts";
import type { NativeBody } from "../src/feudal3dNative.ts";

const PROJECT = "C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json";
const KEYS = [
  "C:\\工作\\流水线全部打包\\流水线全部打包\\驱动链轮08BZ11.SLDPRT|默认",
  "C:\\工作\\流水线全部打包\\流水线全部打包\\斜滚筒08B-2-单头双塔滚面254.5头长64.5总长328.SLDPRT|默认",
  "C:\\工作\\流水线全部打包\\流水线全部打包\\斜滚筒08B-2-单头双塔滚面615头长64.5总长688.5.SLDPRT|默认",
];
const OVERRIDE_NAMES = [
  "驱动链轮08BZ11",
  "斜滚筒08B-2-单头双塔滚面254.5头长64.5总长328",
  "斜滚筒08B-2-单头双塔滚面615头长64.5总长688.5",
];

const tooth = sprocketLoop(11);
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
  console.log(`  ${body.name} vol ${evaluated.volumeMm3.toFixed(1)}  tri ${evaluated.indices.length / 3}`);
  return { ...body, evaluated };
}

const doc = JSON.parse(readFileSync(PROJECT, "utf8"));
const stamp = Date.now();
copyFileSync(PROJECT, PROJECT.replace(/\.f3d\.json$/, `.f3d.json.bak-sprocket-${stamp}`));
for (let i = 0; i < KEYS.length; i++) {
  if (!doc.parts[KEYS[i]]) throw new Error("找不到零件 " + OVERRIDE_NAMES[i]);
  const made = OVERRIDES[OVERRIDE_NAMES[i]](0, { R2: (v) => v, evaluate: () => 0 });
  const bodies = (Array.isArray(made) ? made : made.mergeWithAuto).map(bake);
  doc.parts[KEYS[i]] = { bodies: bodies.length, nativeBodies: bodies };
  console.log("写入", OVERRIDE_NAMES[i], "bodies", bodies.length);
}

const drive = doc.parts[KEYS[0]].nativeBodies[0].evaluated;
writeFileSync("C:/code/code/_tmp_sw_test/sprocket-f3d-mesh.json", JSON.stringify({ pos: drive.positions, idx: drive.indices }));
writeFileSync(PROJECT, JSON.stringify(doc));
console.log(`已写入工程（备份 bak-sprocket-${stamp}）`);
