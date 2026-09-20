import Module from "manifold-3d";
import { evaluateNativeBody } from "../src/feudal3dSolidKernel.js";
import { OVERRIDES } from "./tmp-overrides.js";
const kernel = await (Module as any)();
kernel.setup();
const vols: Record<string, number> = { "hexagon nuts grade c gb": 5492, 六角螺母M10: 1304, "内六角圆柱头轴肩头螺钉GBT5281 12XM10X50": 8029, 斜滚筒08B: 1250453, "镜向40x60x288方管4-洞": 104797 };
for (const [name, mk] of Object.entries(OVERRIDES)) {
  const res = mk(vols[name] ?? 1000, { R2: (v: number) => v, evaluate: () => 0 });
  const list = res && "mergeWithAuto" in res ? res.mergeWithAuto : res ?? [];
  for (const b of list) {
    try {
      const ev = evaluateNativeBody(kernel, b);
      console.log(`${name}/${b.name}: V=${ev.volumeMm3.toFixed(0)} ratio=${(ev.volumeMm3 / (vols[name] ?? 1000)).toFixed(3)}`);
    } catch (e) { console.log(`${name}/${b.name} FAIL:`, String(e).slice(0, 150)); }
  }
}
