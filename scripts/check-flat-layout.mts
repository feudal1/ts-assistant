import { readFileSync } from "node:fs";
import { sheetFlatLayout, buildSheetFlatGeometry, sheetSpecToSheetPart, sheetUnfoldDeduction, sheetType4Deduction } from "../src/feudal3dSheet.ts";
const doc = JSON.parse(readFileSync("C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json", "utf8"));
const key = Object.keys(doc.parts).find((k) => k.includes("斜滚筒-无动力滚筒支撑板.SLDPRT"))!;
const part = sheetSpecToSheetPart(doc.parts[key].sheet);
const { pieces, bends } = sheetFlatLayout(part);
const pts = pieces.flat();
const x0 = Math.min(...pts.map(p => p.x)), x1 = Math.max(...pts.map(p => p.x));
const y0 = Math.min(...pts.map(p => p.y)), y1 = Math.max(...pts.map(p => p.y));
console.log(`展开包围: ${ (x1 - x0).toFixed(2) } x ${ (y1 - y0).toFixed(2) } mm（期望宽 40）`);
const bd = sheetUnfoldDeduction(90, 1, 4.75);
console.log(`折弯扣除 ${bd}(表4.75→${sheetType4Deduction(4.75)})，期望展开高 72.25 + (40-8.4) = ${(72.25 + 40 - sheetType4Deduction(4.75)).toFixed(2)}`);
console.log("折弯线:", bends.map(b => `(${b.a.x.toFixed(1)},${b.a.y.toFixed(1)})->(${b.b.x.toFixed(1)},${b.b.y.toFixed(1)})`).join(" "));
let vol = 0;
{
  const g = buildSheetFlatGeometry(part);
  const p = g.getAttribute("position");
  const v3 = (i: number) => [p.getX(i), p.getY(i), p.getZ(i)] as [number, number, number];
  for (let i = 0; i < p.count; i += 3) {
    const [ax, ay, az] = v3(i), [bx, by, bz] = v3(i + 1), [cx, cy, cz] = v3(i + 2);
    vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  console.log(`展开体积 ${Math.abs(vol).toFixed(1)} mm³ = 面积×4.75 → 面积 ${ (Math.abs(vol) / 4.75).toFixed(1) } mm²`);
}
