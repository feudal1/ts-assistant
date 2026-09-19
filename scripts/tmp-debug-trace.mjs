import { readFileSync } from "node:fs";
const d = JSON.parse(readFileSync("C:/my_data/feudal3d_projects/faces/60系列伺服电机(400W)2.json", "utf8"));
// 手动复现 traceLoops 的焊接逻辑，找 undefined
const faces = d.rows.filter(r => r.meshVertices?.length);
for (const f of faces) {
  const p = f.meshVertices;
  for (const idx of [f.meshIndices]) {
    if (!idx) continue;
    const mx = Math.max(...idx);
    if (mx >= p.length) { console.log(`面${f.faceIndex}: idx 最大 ${mx} >= 顶点数 ${p.length} idx.length=${idx.length}`); }
  }
}
console.log("检查完", faces.length, "面");
