/** 把快速夹钳快照投影成俯视图 SVG（配色对照贴图），供人工核对布局 */
import { readFileSync, writeFileSync } from "node:fs";
import { bodyGeometry } from "../src/feudal3dNative.ts";
import type { NativeBody } from "../src/feudal3dNative.ts";

const snap = JSON.parse(readFileSync("C:/my_data/feudal3d_projects/快速夹钳.f3d.json", "utf8"));
// 贴图配色：粉=操作杆 蓝=拉杆 绿=连杆 橙=夹块 黄=垫块 黄绿=压条 灰=底座/V型块/销
const stemColor: Record<string, string> = {
  底座: "#9aa5b1", 拉杆: "#3b82f6", 操作杆: "#ec4899", 连杆左: "#22c55e", 连杆右: "#22c55e",
  夹爪左: "#f97316", 夹爪右: "#f97316", V型块: "#94a3b8", 端销: "#a855f7", 小销: "#10b981", 螺栓: "#64748b",
};

type Row = { color: string; yMin: number; d: string };
const rows: Row[] = [];
for (const comp of snap.components) {
  const t = comp.transformSI;
  const dx = (t[9] ?? 0) * 1000, dy = (t[10] ?? 0) * 1000, dz = (t[11] ?? 0) * 1000;
  const bodies: NativeBody[] = snap.parts[`${comp.path}|${comp.configuration}`].nativeBodies;
  for (const b of bodies) {
    const g = bodyGeometry(b);
    const pos = g.getAttribute("position");
    const idx = g.getIndex();
    const tri = idx ? idx.count : pos.count;
    const vx = (i: number) => { const vi = idx ? idx.getX(i) : i; return [pos.getX(vi) + dx, pos.getY(vi) + dy, pos.getZ(vi) + dz] as [number, number, number]; };
    let yMin = Infinity, d = "";
    for (let i = 0; i < tri; i += 3) {
      const a = vx(i), c = vx(i + 1), e = vx(i + 2);
      yMin = Math.min(yMin, a[1], c[1], e[1]);
      d += `M${a[0].toFixed(2)},${a[2].toFixed(2)}L${c[0].toFixed(2)},${c[2].toFixed(2)}L${e[0].toFixed(2)},${e[2].toFixed(2)}Z`;
    }
    rows.push({ color: stemColor[comp.name.replace(/-\d+$/, "")] ?? "#888", yMin, d });
    g.dispose();
  }
}
rows.sort((a, b) => a.yMin - b.yMin); // 下面的先画
// 世界 x→SVG x，世界 z→SVG y（贴图上方=-Z 在上）
const S = 2.2, PAD = 30;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-130 * S} ${-110 * S} ${280 * S} ${170 * S}">
<rect x="${-130 * S}" y="${-110 * S}" width="${280 * S}" height="${170 * S}" fill="white"/>
${rows.map((r) => `<path d="${r.d}" transform="scale(${S}) translate(0,0)" fill="${r.color}" fill-rule="evenodd" stroke="#334155" stroke-width="0.6" stroke-linejoin="round"/>`).join("\n")}
</svg>`;
writeFileSync("C:/my_data/feudal3d_projects/快速夹钳-preview.svg", svg);
console.log("svg written, bodies:", rows.length);
