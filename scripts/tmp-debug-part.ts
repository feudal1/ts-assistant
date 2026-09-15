import { readFileSync } from "node:fs";
import * as THREE from "three";

// 诊断：支撑板类零件为何体素网格为空
const snap = JSON.parse(readFileSync("scripts/tmp-captured-assembly.f3d.json", "utf8"));
const key = Object.keys(snap.parts).find(k => k.includes("无动力滚筒支撑板"));
const row = snap.parts[key];
const q = row.mesh.qMm, min = row.mesh.minMm;
const pos = new Float32Array(row.mesh.pos.length);
for (let i = 0; i < row.mesh.pos.length; i += 3) {
  pos[i] = min[0] + row.mesh.pos[i] * q;
  pos[i + 1] = min[1] + row.mesh.pos[i + 1] * q;
  pos[i + 2] = min[2] + row.mesh.pos[i + 2] * q;
}
const idx = row.mesh.idx;
console.log("verts:", pos.length / 3, "tris:", idx.length / 3, "cylinders:", row.cylinders?.length);
// bbox
const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
for (let i = 0; i < pos.length; i += 3) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], pos[i + a]); mx[a] = Math.max(mx[a], pos[i + a]); }
console.log("bbox mm:", mn.map(v => v.toFixed(1)), "->", mx.map(v => v.toFixed(1)));
// 法线分布
const triCount = idx.length / 3;
let axisAligned = 0, curved = 0;
for (let t = 0; t < triCount; t++) {
  const i0 = idx[t * 3] * 3, i1 = idx[t * 3 + 1] * 3, i2 = idx[t * 3 + 2] * 3;
  const e1 = [pos[i1] - pos[i0], pos[i1 + 1] - pos[i0 + 1], pos[i1 + 2] - pos[i0 + 2]];
  const e2 = [pos[i2] - pos[i0], pos[i2 + 1] - pos[i0 + 1], pos[i2 + 2] - pos[i0 + 2]];
  const cx = e1[1] * e2[2] - e1[2] * e2[1], cy = e1[2] * e2[0] - e1[0] * e2[2], cz = e1[0] * e2[1] - e1[1] * e2[0];
  const len = Math.hypot(cx, cy, cz) || 1;
  const m = Math.max(Math.abs(cx / len), Math.abs(cy / len), Math.abs(cz / len));
  if (m > 0.9995) axisAligned++; else curved++;
}
console.log("tris: axisAligned", axisAligned, "curved", curved);
// 圆柱表
for (const c of row.cylinders ?? []) {
  console.log("  cyl r=", c.rMm.toFixed(1), "len≈", c.lenMm.toFixed(1), "axis", c.axisM.map((v: number) => v.toFixed(2)).join(","));
}
// 有符号体积
let v6 = 0;
for (let t = 0; t < triCount; t++) {
  const i0 = idx[t * 3], i1 = idx[t * 3 + 1], i2 = idx[t * 3 + 2];
  const ax = pos[i0 * 3], ay = pos[i0 * 3 + 1], az = pos[i0 * 3 + 2];
  v6 += ax * (pos[i1 * 3 + 1] * pos[i2 * 3 + 2] - pos[i1 * 3 + 2] * pos[i2 * 3 + 1])
      + ay * (pos[i1 * 3 + 2] * pos[i2 * 3] - pos[i1 * 3] * pos[i2 * 3 + 2])
      + az * (pos[i1 * 3] * pos[i2 * 3 + 1] - pos[i1 * 3 + 1] * pos[i2 * 3]);
}
console.log("signed volume mm³:", (Math.abs(v6) / 6).toFixed(0));
