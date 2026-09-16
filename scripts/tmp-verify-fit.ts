/**
 * 验证 feudal3d 反向拟合：对每个零件素材运行 reverseFitPart2，输出特征统计。
 * 用于确认「每个零件都能用 feudal3d 画出来，可编辑」。
 */
import * as fs from "node:fs";
import { reverseFitPart2 } from "../src/feudal3dReverse.js";

const snap = JSON.parse(fs.readFileSync("E:/code/code/scripts/tmp-feudal3d-assembly.json", "utf8"));

console.log(`装配: ${snap.name}`);
console.log(`组件: ${snap.components.length} | 配合: ${snap.mates.length} | 零件素材: ${Object.keys(snap.parts).length}`);
console.log("");

let totalBoxes = 0, totalCyls = 0, totalCuts = 0, failed = 0;
const results: { name: string; boxes: number; cyls: number; cuts: number; volRatio: number; error?: string }[] = [];

for (const [key, row] of Object.entries(snap.parts)) {
  const r = row as any;
  const name = key.split(/[\\/]/).pop()?.split("|")[0] || key;
  if (!r.mesh) { results.push({ name, boxes: 0, cyls: 0, cuts: 0, volRatio: 0, error: "无网格" }); failed++; continue; }
  try {
    const fitted = reverseFitPart2({
      qMm: r.mesh.qMm, minMm: r.mesh.minMm, pos: r.mesh.pos, idx: r.mesh.idx,
      cylinders: (r.cylinders ?? []).map((c: any) => ({ axis: c.axisM, center: c.centerM, rMm: c.rMm, lenMm: c.lenMm })),
    });
    totalBoxes += fitted.report.boxes;
    totalCyls += fitted.report.cylinders.filter(c => c.kind === "圆柱").length;
    totalCuts += fitted.report.cuts;
    results.push({ name, boxes: fitted.report.boxes, cyls: fitted.report.cylinders.filter(c => c.kind === "圆柱").length, cuts: fitted.report.cuts, volRatio: fitted.report.volumeRatio });
  } catch (e) {
    results.push({ name, boxes: 0, cyls: 0, cuts: 0, volRatio: 0, error: String(e) });
    failed++;
  }
}

console.log("=== 每个零件反向拟合结果 ===");
for (const r of results) {
  const flag = r.error ? " ❌" : (r.boxes === 0 && r.cyls === 0 ? " ⚠️" : "  ");
  console.log(`${flag} ${r.name.substring(0, 38).padEnd(40)} 盒=${r.boxes.toString().padStart(4)} 圆柱=${r.cyls.toString().padStart(3)} 孔=${r.cuts.toString().padStart(3)} 体积比=${r.volRatio.toFixed(2)}${r.error ? " ERROR:" + r.error : ""}`);
}

console.log("");
console.log(`总计: 盒 ${totalBoxes} | 圆柱 ${totalCyls} | 孔标记 ${totalCuts} | 失败 ${failed}`);

// Check for parts with 0 boxes and 0 cylinders (can't be drawn)
const empty = results.filter(r => !r.error && r.boxes === 0 && r.cyls === 0);
if (empty.length > 0) {
  console.log(`\n⚠️  无法绘制的零件 (${empty.length}):`);
  for (const r of empty) console.log(`  - ${r.name}`);
}