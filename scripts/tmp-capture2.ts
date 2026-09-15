import { pipeRequest } from "./sw-ai/pipeBridge.js";
import { writeFileSync } from "node:fs";
const t0 = Date.now();
const r = (await pipeRequest({ action: "capture_feudal3d_assembly" })) as any;
console.log("elapsed", ((Date.now() - t0) / 1000).toFixed(1) + "s |", r.success, r.message);
if (!r.success) { console.log(r.message); process.exit(1); }
const d = r.data;
console.log("format:", d.format, "| components:", d.components.length, "| mates:", d.mates.length, "| parts:", Object.keys(d.parts).length);
const sizes = Object.entries(d.parts).map(([k, v]: any) => [k.split("\\").pop(), v.bodies, v.mesh ? v.mesh.pos.length / 3 : 0, v.mesh ? v.mesh.idx.length / 3 : 0, v.cylinders?.length ?? 0]);
console.log("样本零件（名称/体/顶点/三角/圆柱面）:");
for (const s of sizes.slice(0, 8)) console.log(" ", JSON.stringify(s));
const totalTri = sizes.reduce((a, s) => a + s[3], 0);
console.log("总三角数:", totalTri, "| 总圆柱面:", sizes.reduce((a, s) => a + s[4], 0));
console.log("snapshot:", d.snapshotPath);
writeFileSync("scripts/tmp-captured-assembly.f3d.json", JSON.stringify(d));
console.log("已保存 scripts/tmp-captured-assembly.f3d.json", (JSON.stringify(d).length / 1048576).toFixed(1), "MB");
