// 手工建模辅助：打印零件关键实测数据（层级/圆柱/圆锥/圆环带/端面环摘要）
// 用法: npx tsx scripts/tmp-inspect-part.ts <faces目录下的文件名关键词> [轴:0|1|2]
import { readFileSync } from "node:fs";
import { bodyFaces, faceNormal, faceCentroid, cylinderFit, type FaceRow, type Vec3 } from "./tmp-geom.js";

const kw = process.argv[2] ?? "";
const axisK = process.argv[3] ? parseInt(process.argv[3]) : null;
const d = JSON.parse(readFileSync(`C:/my_data/feudal3d_projects/faces/${kw}.json`, "utf8")) as { partName: string; rows: FaceRow[] };
console.log(`# ${d.partName}: ${d.rows.length} 面`);
const bodies = bodyFaces(d.rows);
for (const [bn, faces] of bodies) {
  console.log(`\n== 实体 ${bn}: ${faces.length} 面`);
  const bbox = [[Infinity, -Infinity], [Infinity, -Infinity], [Infinity, -Infinity]];
  for (const f of faces) for (const v of f.meshVertices ?? []) for (let k = 0; k < 3; k++) { bbox[k][0] = Math.min(bbox[k][0], v[k]); bbox[k][1] = Math.max(bbox[k][1], v[k]); }
  console.log(`bbox: ${bbox.map(([a, b]) => `${a.toFixed(1)}..${b.toFixed(1)}`).join("  ")}`);
  for (const f of faces.slice().sort((a, b) => a.faceIndex - b.faceIndex)) {
    const n = faceNormal(f), c = faceCentroid(f);
    const desc = [`面${f.faceIndex} ${f.faceType} A=${f.areaMm2.toFixed(0)} c=[${c.map(v => +v.toFixed(1))}]`];
    if (f.faceType === "平面") desc.push(`n=[${n.map(v => +v.toFixed(2))}]`);
    if (f.faceType === "圆柱面") {
      for (const k of [0, 1, 2]) {
        const axis: Vec3 = [0, 0, 0]; axis[k] = 1;
        const fit = cylinderFit(f, axis);
        if (fit) { desc.push(`轴${"XYZ"[k]} r=${fit.r.toFixed(2)} ${fit.outward ? "外" : "内"} c⊥=[${[0, 1, 2].filter(i => i !== k).map(i => +fit.point[i].toFixed(1))}] t=[${fit.tMin.toFixed(1)},${fit.tMax.toFixed(1)}]`); break; }
      }
    }
    console.log("  " + desc.join("  "));
  }
  if (axisK !== null) {
    for (const k of [axisK]) {
      console.log(`\n-- 轴${"XYZ"[k]} 圆柱清单:`);
      for (const f of faces) {
        if (f.faceType !== "圆柱面") continue;
        const axis: Vec3 = [0, 0, 0]; axis[k] = 1;
        const fit = cylinderFit(f, axis);
        if (fit) console.log(`   r=${fit.r.toFixed(2)} ${fit.outward ? "外" : "内"} c⊥=[${[0, 1, 2].filter(i => i !== k).map(i => +fit.point[i].toFixed(1))}] t=[${fit.tMin.toFixed(1)},${fit.tMax.toFixed(1)}] A=${f.areaMm2.toFixed(0)}`);
      }
    }
  }
}
