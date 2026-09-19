import { readFileSync } from "node:fs";
import { traceLoops, loopArea, type FaceRow, type Vec3 } from "./tmp-geom.js";
const d = JSON.parse(readFileSync("C:/my_data/feudal3d_projects/faces/脚杯座.json", "utf8"));
for (const fi of [8, 9]) {
  const f = d.rows.find(r => r.faceIndex === fi) as FaceRow;
  const loops = traceLoops([f], [1, 0, 0] as Vec3, [0, 1, 0] as Vec3);
  console.log(`面${fi}: ${loops.length} 环, 面积=${loops.map(l => loopArea(l).toFixed(1)).join(",")} 点数=${loops.map(l => l.length).join(",")}`);
  for (const [i, l] of loops.entries()) console.log(`  环${i} 首点:`, JSON.stringify(l.slice(0, 4)), "尾点:", JSON.stringify(l.slice(-2)));
}
