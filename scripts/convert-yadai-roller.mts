// 压带滚轮小：SW 旋转1 + 圆角1 → f3d 单个 revolve（子午面闭合轮廓绕 +Y）
// 权威：草图 D1=Ø100 D2=Ø32 D3=10 D4=2 D5=50；面证据 R50×35、端环 R16..R42.5 @ y=±25、肩 R14..R16 @ y=±15、环面 Major42.5/Minor7.5
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { bodyGeometry, type NativeBody } from "../src/feudal3dNative.ts";
import * as THREE from "three";

const PROJECT = "C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json";
const KEY = "C:\\工作\\流水线全部打包\\流水线全部打包\\压带滚轮小.SLDPRT|默认";
const SW_VOLUME = 350811.03284681606;

const R_OUT = 50, R_BORE_MID = 14, R_BORE_END = 16, W_HALF = 25, R_FLAT = 42.5, R_FILLET = 7.5, SEG = 128, ARC = 32;

function arc(cx: number, cy: number, r: number, a0: number, a1: number, n: number): number[][] {
  const pts: number[][] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (a1 - a0) * (i / n);
    pts.push([+(cx + r * Math.cos(a)).toFixed(6), +(cy + r * Math.sin(a)).toFixed(6)]);
  }
  return pts;
}

const profile: number[][] = [
  [R_FLAT, -W_HALF],
  [R_BORE_END, -W_HALF],
  [R_BORE_END, -15],
  [R_BORE_MID, -15],
  [R_BORE_MID, 15],
  [R_BORE_END, 15],
  [R_BORE_END, W_HALF],
  [R_FLAT, W_HALF],
  ...arc(R_FLAT, 17.5, R_FILLET, Math.PI / 2, 0, ARC).slice(1),
  [R_OUT, -17.5],
  ...arc(R_FLAT, -17.5, R_FILLET, 0, -Math.PI / 2, ARC).slice(1, -1),
];

const body: NativeBody = {
  type: "revolve",
  name: "旋转1",
  origin: [0, 0, 0],
  x: [1, 0, 0],
  axis: [0, 1, 0],
  segments: SEG,
  profile,
};

function volumeOf(g: THREE.BufferGeometry) {
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const idx = g.getIndex();
  let v = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const n = idx ? idx.count : p.count;
  for (let i = 0; i < n; i += 3) {
    const i0 = idx ? idx.getX(i) : i, i1 = idx ? idx.getX(i + 1) : i + 1, i2 = idx ? idx.getX(i + 2) : i + 2;
    a.fromBufferAttribute(p, i0); b.fromBufferAttribute(p, i1); c.fromBufferAttribute(p, i2);
    v += a.dot(b.clone().cross(c)) / 6;
  }
  return v;
}

const g = bodyGeometry(body);
const vol = volumeOf(g);
const bb = g.boundingBox ?? (g.computeBoundingBox(), g.boundingBox!);
const pos = g.getAttribute("position") as THREE.BufferAttribute;
const idx = g.getIndex()!;
const mesh = { pos: Array.from(pos.array), idx: Array.from(idx.array) };
console.log(`自检: 体积 ${vol.toFixed(1)} vs SW ${SW_VOLUME.toFixed(1)} (差 ${((vol / SW_VOLUME - 1) * 100).toFixed(3)}%)`);
console.log(`bbox x[${bb.min.x.toFixed(2)},${bb.max.x.toFixed(2)}] y[${bb.min.y.toFixed(2)},${bb.max.y.toFixed(2)}] z[${bb.min.z.toFixed(2)},${bb.max.z.toFixed(2)}] 顶点 ${pos.count} 轮廓 ${profile.length}`);
if (Math.abs(vol / SW_VOLUME - 1) > 0.002) throw new Error("体积偏差超 0.2%，中止写入");
g.dispose();

const doc = JSON.parse(readFileSync(PROJECT, "utf8"));
if (!doc.parts[KEY]) throw new Error("找不到目标零件 key");
const stamp = Date.now();
copyFileSync(PROJECT, PROJECT.replace(/\.f3d\.json$/, `.f3d.json.bak-yadai-revolve-${stamp}`));
doc.parts[KEY] = { bodies: 1, nativeBodies: [body] };
writeFileSync(PROJECT, JSON.stringify(doc));
writeFileSync("C:/code/code/_tmp_sw_test/stub-fix/yadai-f3d-mesh.json", JSON.stringify(mesh));
console.log(`已写入工程（备份 bak-yadai-revolve-${stamp}），revolve 1`);
