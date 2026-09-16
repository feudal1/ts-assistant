import * as fs from "node:fs";

const d = JSON.parse(fs.readFileSync("E:/code/code/scripts/tmp-feudal3d-assembly.json", "utf8"));

console.log("=== 装配名称:", d.name);
console.log("=== 组件数:", d.components.length);
console.log("=== 配合数:", d.mates.length);
console.log("=== 零件素材数:", Object.keys(d.parts).length);
console.log("");

console.log("=== 零件素材明细 ===");
for (const [k, v] of Object.entries(d.parts)) {
  const p = v as any;
  const hasMesh = !!p.mesh;
  const cylCount = (p.cylinders || []).length;
  const qMm = p.mesh ? p.mesh.qMm : "N/A";
  const triCount = p.mesh ? p.mesh.idx.length / 3 : 0;
  const hasCyl = cylCount > 0;
  console.log(
    k.substring(0, 58).padEnd(60),
    "bodies=" + p.bodies,
    "mesh=" + (hasMesh ? "Y" : "N"),
    "cyl=" + cylCount,
    "qMm=" + qMm,
    "tris=" + triCount
  );
}

console.log("");
console.log("=== 无网格的零件 ===");
let noMesh = 0;
for (const [k, v] of Object.entries(d.parts)) {
  const p = v as any;
  if (!p.mesh) { console.log("  ", k); noMesh++; }
}
console.log("无网格零件数:", noMesh);

console.log("");
console.log("=== 配合类型分布 ===");
const mateTypes: Record<string, number> = {};
for (const m of d.mates) {
  const t = m.type || "unknown";
  mateTypes[t] = (mateTypes[t] || 0) + 1;
}
for (const [t, c] of Object.entries(mateTypes)) console.log("  ", t, ":", c);