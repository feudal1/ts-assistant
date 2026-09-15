import { readFileSync } from "node:fs";
import { reverseFitPart2 } from "../src/feudal3dReverse";

const snap = JSON.parse(readFileSync("scripts/tmp-captured-assembly.f3d.json", "utf8"));
console.log("format:", snap.format, "| parts:", Object.keys(snap.parts).length);
let failed = 0;
const rows: string[] = [];
for (const [key, row] of Object.entries<any>(snap.parts)) {
  const name = key.split("\\").pop() ?? key;
  try {
    const r = reverseFitPart2({
      qMm: row.mesh.qMm, minMm: row.mesh.minMm, pos: row.mesh.pos, idx: row.mesh.idx,
      cylinders: (row.cylinders ?? []).map((c: any) => ({ axis: c.axisM.map((v: number) => v * 1000), center: c.centerM.map((v: number) => v * 1000), rMm: c.rMm, lenMm: c.lenMm })),
    });
    const cyl = r.features.filter(f => f.type === "extrudeCircle");
    const dia = cyl.map(f => (f as any).dia.toFixed(1)).slice(0, 5).join(",");
    rows.push(`${name} | 盒${r.report.boxes} 圆柱${cyl.length}[Ø${dia}] 孔${r.report.cuts} 体积比${r.report.volumeRatio.toFixed(2)}`);
  } catch (e) {
    failed++;
    rows.push(`${name} | 拟合失败: ${String(e).slice(0, 60)}`);
  }
}
rows.forEach(r => console.log(" ", r));
console.log(failed ? `\n${failed} 个失败` : "\n全部 40 个零件拟合成功");
