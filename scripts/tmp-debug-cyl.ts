import { readFileSync } from "node:fs";
const d = JSON.parse(readFileSync("C:/my_data/feudal3d_projects/faces/脚杯座.json", "utf8"));
const f = d.rows.find(r => r.faceIndex === 1); // 角部圆柱
const p = f.meshVertices, idx = f.meshIndices;
const axis = [0, 0, 1];
// 法线检查
const acc = p.map(() => [0, 0, 0]);
for (let i = 0; i + 2 < idx.length; i += 3) {
  const a = p[idx[i]], b = p[idx[i + 1]], c = p[idx[i + 2]];
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  for (const j of [idx[i], idx[i + 1], idx[i + 2]]) for (let k = 0; k < 3; k++) acc[j][k] += n[k];
}
let dotSum = 0, dotW = 0;
for (const n of acc) {
  const len = Math.hypot(...n);
  if (len < 1e-12) continue;
  dotSum += Math.abs((n[0] * axis[0] + n[1] * axis[1] + n[2] * axis[2]) / len);
  dotW++;
}
console.log("顶点数", p.length, "三角形", idx.length / 3, "法线⊥轴均值", (dotSum / dotW).toFixed(4));
// Kasa
const e1 = [1, 0, 0], e2 = [0, 1, 0];
let s11 = 0, s12 = 0, s22 = 0, b1 = 0, b2 = 0;
for (const v of p) {
  const t = v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
  const q = [v[0] - t * axis[0], v[1] - t * axis[1], v[2] - t * axis[2]];
  const x = q[0] * e1[0] + q[1] * e1[1] + q[2] * e1[2], y = q[0] * e2[0] + q[1] * e2[1] + q[2] * e2[2];
  s11 += x * x; s12 += x * y; s22 += y * y;
  const w = x * x + y * y;
  b1 += w * x; b2 += w * y;
}
const det = s11 * s22 - s12 * s12;
const a = (b1 * s22 - b2 * s12) / det / 2, b = (s11 * b2 - s12 * b1) / det / 2;
let rSum = 0, rMax = 0;
for (const v of p) {
  const t = v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
  const r = Math.hypot(v[0] - t * axis[0] - a, v[1] - t * axis[1] - b);
  rSum += r; rMax = Math.max(rMax, Math.abs(r - rSum / (rSum ? 0 : 1)));
}
const r = rSum / p.length;
let res = 0;
for (const v of p) {
  const t = v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
  res = Math.max(res, Math.abs(Math.hypot(v[0] - t * axis[0] - a, v[1] - t * axis[1] - b) - r));
}
console.log(`Kasa 圆心=(${a.toFixed(2)},${b.toFixed(2)}) r=${r.toFixed(3)} residual=${res.toFixed(4)}`);
console.log("顶点样例:", JSON.stringify(p.slice(0, 6)));
