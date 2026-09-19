const r = JSON.parse((await import("node:fs")).readFileSync("C:/my_data/feudal3d_projects/tmp-face-40x60x288方管4.json", "utf8"));
const rows = r.partFaceCloudRows;
console.log("bodyName 样例:", [...new Set(rows.map(x => x.bodyName))]);
console.log("faceType 分布:", JSON.stringify([...rows.reduce((m, x) => m.set(x.faceType, (m.get(x.faceType) ?? 0) + 1), new Map())]));
// 看两个端面（平面、面积最大的）
const planar = rows.filter(x => x.faceType.includes("平面")).sort((a, b) => b.areaMm2 - a.areaMm2);
for (const f of planar.slice(0, 2)) {
  console.log(`\n面${f.faceIndex} ${f.faceType} 面积=${f.areaMm2.toFixed(1)} 环数=${f.loops.length}`);
  for (const l of f.loops) console.log(`  isOuter=${l.isOuter} 点数=${l.points.length} 首3点=${JSON.stringify(l.points.slice(0, 3))}`);
  console.log("  meshV 首点:", JSON.stringify(f.meshVertices[0]), "idx数:", f.meshIndices.length);
}
// 圆柱面
const cyl = rows.filter(x => x.faceType.includes("圆柱"));
console.log(`\n圆柱面 ${cyl.length} 个，样例:`, cyl.slice(0, 3).map(f => `面${f.faceIndex} A=${f.areaMm2.toFixed(0)}`));
