// 对比旧素材文件 vs 新采样的同号面环，并找端面（Z=0/Z=288 平面、多环）
const fs = await import("node:fs");
const old1 = JSON.parse(fs.readFileSync("C:/my_data/feudal3d_projects/40x60x288方管4-面网格素材.json", "utf8")).partFaceCloudRows;
const new1 = JSON.parse(fs.readFileSync("C:/my_data/feudal3d_projects/tmp-face-40x60x288方管4.json", "utf8")).partFaceCloudRows;
const dump = (rows, fis, tag) => { for (const fi of fis) { const row = rows.find(x => x.faceIndex === fi); if (!row) { console.log(tag, `面${fi} 不存在`); continue; }
  console.log(tag, `面${fi} ${row.faceType} A=${row.areaMm2?.toFixed(0)} 环${row.loops?.length}`);
  (row.loops || []).forEach((l, i) => console.log(`  loop${i} outer=${l.isOuter} n=${l.points.length}`, JSON.stringify(l.points.slice(0, 12).map(p => [+p[0].toFixed(1), +p[1].toFixed(1), +p[2].toFixed(1)])))); } };
dump(old1, [30, 21, 28], "[旧]");
dump(new1, [30, 21, 28], "[新]");
// 新采样里找端面:平面且 bbox Z 范围为 0
const caps = new1.filter(x => x.faceType === "平面" && x.loops?.length >= 2);
console.log("\n[新] 多环平面:", caps.map(f => `面${f.faceIndex} A=${f.areaMm2.toFixed(0)} 环${f.loops.length} z=${f.meshVertices[0][2]}`));
