import fs from "node:fs";
import Module from "manifold-3d";
import { evaluateNativeBody } from "../src/feudal3dSolidKernel.js";

const PROJECT = "C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json";
const OVERLAP = 0.02; // 轮毂底面下探 20 µm，打破与盘体顶面的共面面

const doc = JSON.parse(fs.readFileSync(PROJECT, "utf8"));
const key = Object.keys(doc.parts).find((k) => k.includes("驱动链轮"))!;
const body = doc.parts[key].nativeBodies[0];
const hub = body.operations![0];
const zTop = body.depth, hubLen = hub.depth, hubBase = hub.origin[2];
if (Math.abs(hubBase - zTop) > 1e-9) throw new Error(`前提不符：轮毂原点 z=${hubBase} 不是盘体顶面 z=${zTop}`);

// ---- 备份 ----
const ts = Date.now();
const bak = PROJECT.replace(".f3d.json", `.f3d.json.bak-sprocket-face-${ts}`);
fs.copyFileSync(PROJECT, bak);
console.log("备份:", bak);

// ---- 修复数据：轮毂与盘体重叠 OVERLAP，底面/顶面总尺寸不变 ----
hub.origin = [hub.origin[0], hub.origin[1], zTop - OVERLAP];
hub.depth = hubLen + OVERLAP;
console.log(`凸台-轮毂: origin.z ${hubBase} -> ${zTop - OVERLAP}, depth ${hubLen} -> ${hubLen + OVERLAP}（顶面仍为 ${(zTop - OVERLAP) + (hubLen + OVERLAP)}）`);

// ---- 重算缓存 ----
const kernel = await (Module as any)();
kernel.setup();
const before = body.evaluated!;
body.evaluated = evaluateNativeBody(kernel, body);
const ev = body.evaluated;

// ---- 校验 ----
const pos = new Float32Array(ev.positions), idx = Array.from(ev.indices) as number[], nv = pos.length / 3;
const par = new Int32Array(nv);
for (let i = 0; i < nv; i++) par[i] = i;
const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
for (let t = 0; t < idx.length; t += 3) for (let k = 0; k < 3; k++) { const a = idx[t + k], b = idx[t + ((k + 1) % 3)]; const ra = find(a), rb = find(b); if (ra !== rb) par[ra] = rb; }
const compTris = new Map<number, number>();
for (let t = 0; t < idx.length; t += 3) compTris.set(find(idx[t]), (compTris.get(find(idx[t])) ?? 0) + 1);

// 水密性 + 体积一致性
const ek = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);
const edgeMap = new Map<string, number>();
let vol = 0;
for (let t = 0; t < idx.length; t += 3) {
  const a = idx[t], b = idx[t + 1], c = idx[t + 2];
  for (const [p, q] of [[a, b], [b, c], [c, a]] as number[][]) { const k = ek(p, q); edgeMap.set(k, (edgeMap.get(k) ?? 0) + 1); }
  const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
  const ux = pos[b * 3] - ax, uy = pos[b * 3 + 1] - ay, uz = pos[b * 3 + 2] - az;
  const vx = pos[c * 3] - ax, vy = pos[c * 3 + 1] - ay, vz = pos[c * 3 + 2] - az;
  vol += (ax * (uy * vz - uz * vy) + ay * (uz * vx - ux * vz) + az * (ux * vy - uy * vx)) / 6;
}
let open = 0, over = 0;
for (const n of edgeMap.values()) { if (n === 1) open++; else if (n > 2) over++; }

// 共面面检查：每个 z 平面内、被多个壳重复覆盖的面
let coincident = 0;
for (let t = 0; t < idx.length; t += 3) {
  const a = idx[t], b = idx[t + 1], c = idx[t + 2];
  const zs = [pos[a * 3 + 2], pos[b * 3 + 2], pos[c * 3 + 2]];
  if (Math.max(...zs) - Math.min(...zs) > 1e-6) continue;
  const z = zs[0], r = Math.hypot((pos[a * 3] + pos[b * 3] + pos[c * 3]) / 3, (pos[a * 3 + 1] + pos[b * 3 + 1] + pos[c * 3 + 1]) / 3);
  if (Math.abs(z - zTop) > 1e-4 || r >= 14.999) continue;
  coincident++;
}
// 退化面
let minEdge = 9e9;
for (let t = 0; t < idx.length; t += 3) {
  const A = [pos[idx[t] * 3], pos[idx[t] * 3 + 1], pos[idx[t] * 3 + 2]], B = [pos[idx[t + 1] * 3], pos[idx[t + 1] * 3 + 1], pos[idx[t + 1] * 3 + 2]], C = [pos[idx[t + 2] * 3], pos[idx[t + 2] * 3 + 1], pos[idx[t + 2] * 3 + 2]];
  minEdge = Math.min(minEdge, Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]), Math.hypot(C[0] - B[0], C[1] - B[1], C[2] - B[2]), Math.hypot(A[0] - C[0], A[1] - C[1], A[2] - C[2]));
}

const checks: [string, string, boolean][] = [
  ["连通分量 = 1", `${compTris.size} (${[...compTris.values()]})`, compTris.size === 1],
  ["z=7.2 共面残面 = 0", `${coincident}`, coincident === 0],
  ["水密（开边=0）", `${open}`, open === 0],
  ["无非流形边（>2 共享=0）", `${over}`, over === 0],
  ["网格体积 = 实体体积", `${vol.toFixed(3)} vs ${ev.volumeMm3.toFixed(3)}`, Math.abs(vol - ev.volumeMm3) < 1e-2],
  ["体积与修复前一致", `${before.volumeMm3} -> ${ev.volumeMm3}`, Math.abs(before.volumeMm3 - ev.volumeMm3) < 1e-3],
];
let allOk = true;
for (const [name, detail, ok] of checks) { if (!ok) allOk = false; console.log(`  [${ok ? "PASS" : "FAIL"}] ${name}: ${detail}`); }
if (!allOk) throw new Error("校验未通过，未写回工程");

// ---- 写回（紧凑 JSON，无缩进无尾换行）----
fs.writeFileSync(PROJECT, JSON.stringify(doc));
console.log(`\n已写回: ${PROJECT} (${fs.statSync(PROJECT).size} bytes)  tris=${idx.length / 3} (原 ${before.indices.length / 3})  verts=${nv} (原 ${before.positions.length / 3})`);
