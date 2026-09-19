import { readFileSync } from "node:fs";
import * as THREE from "three";

type FaceRow = { faceIndex: number; faceType: string; areaMm2: number; bodyName: string; meshVertices?: number[][]; meshIndices?: number[]; loops?: { isOuter: boolean; points: number[][] }[] };

const raw = JSON.parse(readFileSync("C:/my_data/feudal3d_projects/40x60x288方管4-面网格素材.json", "utf8"));
const rows: FaceRow[] = raw.partFaceCloudRows || [];

type Info = {
  faceIndex: number; area: number; normal: THREE.Vector3; isPlanar: boolean;
  planeOffset: number; // normal·point（平面上才有意义）
  min: THREE.Vector3; max: THREE.Vector3; loops: number;
};
const infos: Info[] = [];
for (const row of rows) {
  if (!row.meshVertices?.length || !row.meshIndices?.length) continue;
  const verts = row.meshVertices.map(p => new THREE.Vector3(p[0], p[1], p[2]));
  const min = new THREE.Vector3(Infinity, Infinity, Infinity), max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  for (const v of verts) { min.min(v); max.max(v); }
  // 面法线 = 网格三角形面积加权平均
  const normal = new THREE.Vector3();
  const idx = row.meshIndices;
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const a = verts[idx[i]], b = verts[idx[i + 1]], c = verts[idx[i + 2]];
    const n = b.clone().sub(a).cross(c.clone().sub(a));
    normal.add(n.multiplyScalar(0.5));
  }
  const meshArea = normal.length();
  let isPlanar = false, planeOffset = 0, n = new THREE.Vector3();
  if (meshArea > 1e-9) {
    n = normal.clone().normalize();
    let planar = true;
    for (const v of verts) if (Math.abs(n.dot(v) - n.dot(verts[0])) > 0.02) { planar = false; break; }
    isPlanar = planar;
    planeOffset = n.dot(verts[0]);
  }
  infos.push({ faceIndex: row.faceIndex, area: row.areaMm2, normal: n, isPlanar, planeOffset, min, max, loops: row.loops?.length ?? 0 });
}

// 按平面分组（轴 + 偏移）
const groups = new Map<string, Info[]>();
for (const f of infos) {
  const axis = ["X", "Y", "Z"][["x", "y", "z"].map(k => Math.abs(f.normal[k])).indexOf(Math.max(Math.abs(f.normal.x), Math.abs(f.normal.y), Math.abs(f.normal.z)))];
  const key = f.isPlanar ? `平面 ${axis}=${f.planeOffset.toFixed(2)}` : `曲面(法线均值${f.normal.toArray().map(v => v.toFixed(2)).join(",")})`;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key)!.push(f);
}

console.log(`bbox 全部面: min=${infos[0] ? "" : ""}`);
const all = new THREE.Vector3(Infinity, Infinity, Infinity), allMax = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
for (const f of infos) { all.min(f.min); allMax.max(f.max); }
console.log("bbox:", all.toArray().map(v => +v.toFixed(2)), "->", allMax.toArray().map(v => +v.toFixed(2)));
console.log(`\n共 ${infos.length} 个面（平面 ${infos.filter(f => f.isPlanar).length}）：\n`);
for (const [key, faces] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], "zh"))) {
  const total = faces.reduce((s, f) => s + f.area, 0);
  console.log(`${key}  ×${faces.length}  Σ面积=${total.toFixed(1)}mm²`);
  for (const f of faces.sort((a, b) => a.area - b.area)) {
    console.log(`   面${f.faceIndex}: 面积=${f.area.toFixed(1)} 环=${f.loops} bbox=${f.min.toArray().map(v => +v.toFixed(1))}~${f.max.toArray().map(v => +v.toFixed(1))}`);
  }
}
