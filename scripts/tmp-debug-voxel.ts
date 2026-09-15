import { readFileSync } from "node:fs";
import * as THREE from "three";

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
const triCount = idx.length / 3;
const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
const vc = (a: number, i: number) => pos[i * 3 + a];

const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
for (let i = 0; i < pos.length; i += 3) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], pos[i + a]); mx[a] = Math.max(mx[a], pos[i + a]); }
const size = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]];
const h = THREE.MathUtils.clamp(Math.max(...size) / 26, 1.2, 12);
const dims = [Math.ceil(size[0] / h) + 4, Math.ceil(size[1] / h) + 4, Math.ceil(size[2] / h) + 4];
const g0 = [mn[0] - 2 * h, mn[1] - 2 * h, mn[2] - 2 * h];
console.log("h:", h.toFixed(2), "dims:", dims.join("x"), "cells:", dims[0] * dims[1] * dims[2]);

const d = size[0] <= size[1] && size[0] <= size[2] ? 0 : size[1] <= size[2] ? 1 : 2;
const t1 = (d + 1) % 3, t2 = (d + 2) % 3;
const buckets = new Map<number, number[]>();
for (let t = 0; t < triCount; t++) {
  const c0 = idx[t * 3], c1 = idx[t * 3 + 1], c2 = idx[t * 3 + 2];
  const uMin = Math.min(vc(t1, c0), vc(t1, c1), vc(t1, c2));
  const uMax = Math.max(vc(t1, c0), vc(t1, c1), vc(t1, c2));
  const vMin = Math.min(vc(t2, c0), vc(t2, c1), vc(t2, c2));
  const vMax = Math.max(vc(t2, c0), vc(t2, c1), vc(t2, c2));
  const i0 = Math.max(0, Math.floor((uMin - g0[t1]) / h)), i1 = Math.min(dims[t1] - 1, Math.ceil((uMax - g0[t1]) / h));
  const j0 = Math.max(0, Math.floor((vMin - g0[t2]) / h)), j1 = Math.min(dims[t2] - 1, Math.ceil((vMax - g0[t2]) / h));
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    const b = i * dims[t2] + j;
    const list = buckets.get(b);
    if (list) list.push(t); else buckets.set(b, [t]);
  }
}
let odd = 0, even = 0, zero = 0, solidCells = 0;
const stride = [dims[1] * dims[2], dims[2], 1];
const solid = new Uint8Array(dims[0] * dims[1] * dims[2]);
for (let i = 0; i < dims[t1]; i++) for (let j = 0; j < dims[t2]; j++) {
  const list = buckets.get(i * dims[t2] + j);
  if (!list) { zero++; continue; }
  const u = g0[t1] + (i + 0.5) * h, v = g0[t2] + (j + 0.5) * h;
  const crossings: number[] = [];
  for (const t of list) {
    const c0 = idx[t * 3], c1 = idx[t * 3 + 1], c2 = idx[t * 3 + 2];
    const cross = (p1: number, p2: number, q1: number, q2: number) => p1 * q2 - p2 * q1;
    const w1 = cross(vc(t1, c0) - u, vc(t2, c0) - v, vc(t1, c1) - u, vc(t2, c1) - v);
    const w2 = cross(vc(t1, c1) - u, vc(t2, c1) - v, vc(t1, c2) - u, vc(t2, c2) - v);
    const w3 = cross(vc(t1, c2) - u, vc(t2, c2) - v, vc(t1, c0) - u, vc(t2, c0) - v);
    if (!((w1 >= 0 && w2 >= 0 && w3 >= 0) || (w1 <= 0 && w2 <= 0 && w3 <= 0))) continue;
    const sum = w1 + w2 + w3;
    if (Math.abs(sum) < 1e-12) continue;
    crossings.push(vc(d, c0) * (w2 / sum) + vc(d, c1) * (w3 / sum) + vc(d, c2) * (w1 / sum));
  }
  if (crossings.length === 0) { zero++; continue; }
  if (crossings.length % 2 !== 0) { odd++; continue; }
  even++;
  crossings.sort((a, b) => a - b);
  const base = i * stride[t1] + j * stride[t2];
  for (let k = 0; k + 1 < crossings.length; k += 2) {
    const c0 = Math.max(0, Math.ceil((crossings[k] - g0[d]) / h - 0.5));
    const c1 = Math.min(dims[d] - 1, Math.floor((crossings[k + 1] - g0[d]) / h - 0.5));
    for (let w = c0; w <= c1; w++) solid[base + w * stride[d]] = 1;
  }
}
for (let i = 0; i < solid.length; i++) solidCells += solid[i];
console.log("columns: zero", zero, "even", even, "odd", odd, "| solidCells:", solidCells, "vol≈", (solidCells * h ** 3).toFixed(0), "mm³");
