import { readFileSync } from "node:fs";
import { bodyFaces, faceNormal, faceCentroid, cylinderFit, type Vec3 } from "./tmp-geom.js";
const d = JSON.parse(readFileSync("C:/my_data/feudal3d_projects/faces/脚杯座.json", "utf8"));
const bodies = bodyFaces(d.rows);
for (const [bn, faces] of bodies) {
  console.log(`实体 ${bn}: ${faces.length} 面`);
  for (const f of faces) {
    const n = faceNormal(f);
    const c = faceCentroid(f);
    console.log(`  面${f.faceIndex} ${f.faceType} A=${f.areaMm2.toFixed(1)} n=[${n.map(v=>v.toFixed(3))}] c=[${c.map(v=>v.toFixed(1))}]`);
  }
  for (const k of [0, 1, 2]) {
    const axis: Vec3 = [0, 0, 0]; axis[k] = 1;
    let obl = 0, wall = 0, cap = 0, unf = 0, fit = 0;
    for (const f of faces) {
      if (f.faceType === "平面") {
        const n = faceNormal(f);
        const dot = Math.abs(n[k]);
        if (dot >= 0.999) cap++; else if (dot <= 0.001) wall++; else obl++;
      } else if (f.faceType === "圆柱面") {
        if (cylinderFit(f, axis)) fit++; else unf++;
      }
    }
    console.log(`  轴${k}: 端${cap} 墙${wall} 斜${obl} 圆柱fit=${fit} unfit=${unf}`);
  }
}
