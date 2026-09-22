// 轴承6201Z：对照 SW 旋转1 + 圆角1/2。内圈通孔 Ø12、外圈 Ø32、两端防尘盖为端面薄片+卡槽（不是外缘细环）。
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import Module from "manifold-3d";
import { bodyGeometry, type NativeBody, type NativeOperation } from "../src/feudal3dNative.ts";
import { evaluateNativeBody } from "../src/feudal3dSolidKernel.ts";
import * as THREE from "three";

const PROJECT = "C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json";
const KEY = "C:\\工作\\流水线全部打包\\流水线全部打包\\轴承6201Z.SLDPRT|默认";
const SW_VOLUME = 1670.082316846722;
const SEG = 96;
const ARC = 8;

function arc(cx: number, cy: number, r: number, a0: number, a1: number, n: number): number[][] {
  const pts: number[][] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (a1 - a0) * (i / n);
    pts.push([+(cx + r * Math.cos(a)).toFixed(6), +(cy + r * Math.sin(a)).toFixed(6)]);
  }
  return pts;
}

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

function bakeMesh(body: NativeBody): NativeBody {
  const g = bodyGeometry(body);
  const volumeMm3 = volumeOf(g);
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  const idx = g.getIndex()!;
  const evaluated = { positions: Array.from(pos.array), indices: Array.from(idx.array), volumeMm3 };
  g.dispose();
  return { ...body, evaluated };
}

function revolve(name: string, profile: number[][], operations?: NativeOperation[]): NativeBody {
  return { type: "revolve", name, origin: [0, 0, 0], x: [1, 0, 0], axis: [0, 1, 0], segments: SEG, profile, operations };
}

function addRevolve(id: string, name: string, loop: number[][]): NativeOperation {
  return {
    id, name, type: "addRevolve",
    origin: [0, 0, 0], axis: [0, 1, 0],
    depth: 1, diameter: 0, width: 0, height: 0,
    profile: { x: [1, 0, 0], y: [0, 0, 1], loops: [loop] },
  };
}

function flipY(loop: number[][]): number[][] {
  return loop.map(([r, y]) => [r, -y] as number[]).reverse();
}

const inner = bakeMesh(revolve("内圈", [
  [7.5, -5],
  [7.5, 5],
  [6.1, 5],
  ...arc(6.1, 4.9, 0.1, Math.PI / 2, Math.PI, ARC).slice(1),
  [6, -4.9],
  ...arc(6.1, -4.9, 0.1, Math.PI, Math.PI * 1.5, ARC).slice(1, -1),
  [6.1, -5],
]));

const outer = bakeMesh(revolve("外圈", [
  [15, -5],
  [15.9, -5],
  ...arc(15.9, -4.9, 0.1, -Math.PI / 2, 0, ARC).slice(1),
  [16, 4.9],
  ...arc(15.9, 4.9, 0.1, 0, Math.PI / 2, ARC).slice(1),
  [15, 5],
]));

const faceMinus: number[][] = [
  [7.55, -4.5],
  [7.55, -5],
  [13.65, -5],
  [13.65, -4.95],
  [7.65, -4.95],
  [7.65, -4.5],
];
const rimMinus: number[][] = [
  [13.7, -5],
  [13.75, -5],
  [13.75, -4.5],
  [14.8, -4.5],
  [14.8, -5],
  [14.75, -5],
  [14.75, -4.55],
  [13.7, -4.55],
];

const kernel = await (Module as any)();
kernel.setup();

function bakeShield(name: string, face: number[][], rim: number[][]): NativeBody {
  const body = revolve(name, face, [addRevolve("rim", "卡槽", rim)]);
  const evaluated = evaluateNativeBody(kernel, body);
  console.log(`  ${name} vol ${evaluated.volumeMm3.toFixed(2)}  tri ${evaluated.indices.length / 3}`);
  return { ...body, evaluated };
}

const shieldMinus = bakeShield("防尘盖-", faceMinus, rimMinus);
const shieldPlus = bakeShield("防尘盖+", flipY(faceMinus), flipY(rimMinus));
const bodies = [inner, outer, shieldMinus, shieldPlus];
const vol = bodies.reduce((s, b) => s + b.evaluated!.volumeMm3, 0);
const err = (vol / SW_VOLUME - 1) * 100;
console.log(`  内圈 vol ${inner.evaluated!.volumeMm3.toFixed(2)}`);
console.log(`  外圈 vol ${outer.evaluated!.volumeMm3.toFixed(2)}`);
console.log(`合计 ${vol.toFixed(2)} vs SW ${SW_VOLUME.toFixed(2)} (差 ${err.toFixed(3)}%)`);
if (Math.abs(err) > 1.5) throw new Error("体积偏差过大，中止写入");

const doc = JSON.parse(readFileSync(PROJECT, "utf8"));
if (!doc.parts[KEY]) throw new Error("找不到目标零件 key");
const stamp = Date.now();
copyFileSync(PROJECT, PROJECT.replace(/\.f3d\.json$/, `.f3d.json.bak-bearing-6201-${stamp}`));
doc.parts[KEY] = { bodies: bodies.length, nativeBodies: bodies };
writeFileSync(PROJECT, JSON.stringify(doc));

const pos: number[] = [], idx: number[] = [];
for (const b of bodies) {
  const base = pos.length / 3;
  pos.push(...b.evaluated!.positions);
  for (const i of b.evaluated!.indices) idx.push(base + i);
}
writeFileSync("C:/code/code/_tmp_sw_test/bearing6201-f3d-mesh.json", JSON.stringify({ pos, idx }));
console.log(`已写入工程（备份 bak-bearing-6201-${stamp}）`);
