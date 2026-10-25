/**
 * 简易机器人：机身装 MG90S 和 57×28 的 ESP32-S3 CAM 板，头里放 OV2640 和表情屏。
 * 连接全是插头和杜邦线。左侧空出约 18 mm，给朝上弯的 USB-C 公头。
 * 装配里另有三束示意线（头束、电源束、舵机束），只用于看走线，不写进打印文件。
 * 运行：npx tsx scripts/build-simple-robot.mts
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Module from "manifold-3d";
import { evaluateNativeBody } from "../src/feudal3dSolidKernel";
import type { EvaluatedBody, NativeBody, NativeOperation } from "../src/feudal3dNative";

const OUT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../models/简易机器人");
const PRINT_DIR = path.join(OUT_DIR, "打印");
const PROJECT_PATH = path.join(OUT_DIR, "简易机器人.f3d.json");

const ZUP = [0, 0, 1];
const XPLUS = [1, 0, 0];
const YMINUS = [0, -1, 0];

function dedupe(loop: number[][]): number[][] {
  const out: number[][] = [];
  for (const p of loop) {
    const prev = out[out.length - 1];
    if (prev && Math.hypot(prev[0] - p[0], prev[1] - p[1]) < 1e-6) continue;
    out.push(p);
  }
  if (out.length > 2) {
    const a = out[0];
    const b = out[out.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6) out.pop();
  }
  return out;
}

/** 腰形孔，宽沿草图 x、高沿草图 y，逆时针。高的一半就是两端半径。 */
function stadium(width: number, height: number, n = 12): number[][] {
  const r = height / 2;
  const hx = width / 2 - r;
  if (!(hx >= 0)) throw new Error("腰形宽度必须不小于高度");
  const pts: number[][] = [];
  const arc = (cx: number, a0: number, a1: number) => {
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      pts.push([+(cx + Math.cos(a) * r).toFixed(4), +(Math.sin(a) * r).toFixed(4)]);
    }
  };
  arc(hx, -Math.PI / 2, Math.PI / 2);
  arc(-hx, Math.PI / 2, Math.PI * 1.5);
  return dedupe(pts);
}

function circleLoop(radius: number, n = 32): number[][] {
  const pts: number[][] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push([+(radius * Math.cos(a)).toFixed(4), +(radius * Math.sin(a)).toFixed(4)]);
  }
  return pts;
}

function roundRect(width: number, height: number, radius: number, n = 6): number[][] {
  const r = Math.min(radius, width / 2, height / 2);
  const x = width / 2 - r;
  const y = height / 2 - r;
  const pts: number[][] = [];
  const corners: [number, number, number, number][] = [
    [x, y, 0, Math.PI / 2],
    [-x, y, Math.PI / 2, Math.PI],
    [-x, -y, Math.PI, Math.PI * 1.5],
    [x, -y, Math.PI * 1.5, Math.PI * 2],
  ];
  for (const [cx, cy, a0, a1] of corners) {
    for (let i = 0; i < n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      pts.push([+(cx + Math.cos(a) * r).toFixed(4), +(cy + Math.sin(a) * r).toFixed(4)]);
    }
  }
  return pts;
}

function box(id: string, name: string, type: "addBox" | "cutBox", origin: number[], width: number, height: number, depth: number): NativeOperation {
  return { id, name, type, origin, axis: ZUP, depth, diameter: 0, width, height };
}

function cyl(id: string, name: string, type: "addCylinder" | "cutCylinder", origin: number[], axis: number[], diameter: number, depth: number): NativeOperation {
  return { id, name, type, origin, axis, depth, diameter, width: diameter, height: diameter };
}

function sketch(id: string, name: string, type: "cutSketch", origin: number[], axis: number[], depth: number, sx: number[], sy: number[], loop: number[][], hole?: number[][]): NativeOperation {
  return { id, name, type, origin, axis, depth, diameter: 0, width: 1, height: 1, profile: { x: sx, y: sy, loops: hole ? [loop, hole] : [loop] } };
}

function bodyOf(name: string, origin: number[], loops: number[][][], depth: number, operations: NativeOperation[]): NativeBody {
  return {
    type: "extrusion",
    name,
    origin,
    x: [1, 0, 0],
    y: [0, 1, 0],
    axis: [0, 0, 1],
    depth,
    loops,
    operations,
  };
}

function bbox(pos: number[]) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], pos[i + k]);
      max[k] = Math.max(max[k], pos[i + k]);
    }
  }
  return { min, max };
}

function shift(pos: number[], delta: number[]): number[] {
  const out = pos.slice();
  for (let i = 0; i < out.length; i += 3) {
    out[i] += delta[0];
    out[i + 1] += delta[1];
    out[i + 2] += delta[2];
  }
  return out;
}

function writeBinaryStl(file: string, pos: number[], idx: number[]) {
  const tris = idx.length / 3;
  const buf = Buffer.alloc(84 + tris * 50);
  buf.write("feudal3d robot millimeter", 0, "ascii");
  buf.writeUInt32LE(tris, 80);
  let o = 84;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3;
    const b = idx[i + 1] * 3;
    const c = idx[i + 2] * 3;
    const ux = pos[b] - pos[a];
    const uy = pos[b + 1] - pos[a + 1];
    const uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a];
    const vy = pos[c + 1] - pos[a + 1];
    const vz = pos[c + 2] - pos[a + 2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    buf.writeFloatLE(nx, o);
    buf.writeFloatLE(ny, o + 4);
    buf.writeFloatLE(nz, o + 8);
    o += 12;
    for (const p of [a, b, c]) {
      buf.writeFloatLE(pos[p], o);
      buf.writeFloatLE(pos[p + 1], o + 4);
      buf.writeFloatLE(pos[p + 2], o + 8);
      o += 12;
    }
    buf.writeUInt16LE(0, o);
    o += 2;
  }
  fs.writeFileSync(file, buf);
}

function meshXml(id: number, name: string, pos: number[]): string {
  const verts: string[] = [];
  const tris: string[] = [];
  const n = pos.length / 9;
  for (let i = 0; i < n; i++) {
    const b = i * 9;
    for (let k = 0; k < 3; k++) {
      const v = b + k * 3;
      verts.push(`<vertex x="${pos[v].toFixed(4)}" y="${pos[v + 1].toFixed(4)}" z="${pos[v + 2].toFixed(4)}"/>`);
    }
    const t = i * 3;
    tris.push(`<triangle v1="${t}" v2="${t + 1}" v3="${t + 2}"/>`);
  }
  return `<object id="${id}" name="${name}" type="model"><mesh><vertices>${verts.join("")}</vertices><triangles>${tris.join("")}</triangles></mesh></object>`;
}

function explode(pos: number[], idx: number[]): number[] {
  const out: number[] = [];
  for (const i of idx) {
    out.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
  }
  return out;
}

function write3mf(file: string, parts: { name: string; pos: number[] }[]) {
  const objects = parts.map((p, i) => meshXml(i + 1, p.name, p.pos)).join("");
  const items = parts.map((_, i) => `<item objectid="${i + 1}"/>`).join("");
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="zh-CN" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<metadata name="Application">Feudal3D</metadata>
<metadata name="Title">简易机器人</metadata>
<resources>${objects}</resources>
<build>${items}</build>
</model>`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "robot3mf-"));
  const modelPath = path.join(tmp, "model.model");
  const typesPath = path.join(tmp, "content_types.xml");
  const relsPath = path.join(tmp, "rels.xml");
  const pyPath = path.join(tmp, "pack.py");
  fs.writeFileSync(modelPath, model, "utf8");
  fs.writeFileSync(typesPath, `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>`, "utf8");
  fs.writeFileSync(relsPath, `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`, "utf8");
  const py = `# -*- coding: utf-8 -*-
import zipfile
z = zipfile.ZipFile(${JSON.stringify(file)}, "w", compression=zipfile.ZIP_DEFLATED)
z.write(${JSON.stringify(typesPath)}, "[Content_Types].xml")
z.write(${JSON.stringify(relsPath)}, "_rels/.rels")
z.write(${JSON.stringify(modelPath)}, "3D/3dmodel.model")
z.close()
`;
  fs.writeFileSync(pyPath, py, "utf8");
  const run = spawnSync("python", [pyPath], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`3MF 打包失败：${run.stderr || run.stdout}`);
}

function pose(zMm: number): number[] {
  return [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, zMm / 1000, 1];
}

function component(id: string, partPath: string, zMm: number, fixed: boolean) {
  return {
    id,
    parentId: "",
    name: id,
    path: partPath,
    configuration: "默认",
    assembly: false,
    suppressed: false,
    hidden: false,
    fixed,
    transformSI: pose(zMm),
  };
}

const kernel = await Module();
kernel.setup();

// MG90S 外壳约 23×12 mm，安装耳孔距 27.8 mm。齿轴偏向外壳中心约 5.5 mm，坑位已把齿轴对准机器人中心。
const servoX = -5.5;
const portCenterZ = 28;

// 躯干偏左加宽。开发板仍在中间槽里，左边留出弯头公头，右边留排线向上折。
const torso: NativeBody = bodyOf(
  "机身",
  [-56, -34, 0],
  [[[0, 0], [102, 0], [102, 65], [0, 65]]],
  12,
  [
    box("torso", "躯干", "addBox", [-5, 0, 11.8], 90, 50, 74.2),
    // 603040 立放，电芯 40×30×6：40 朝上，30 横放，6 朝后。口袋略大，充电板贴在大面上。
    box("battery-pack", "电池仓外壳", "addBox", [0, -26.75, 11.8], 38, 7.5, 53),
    box("cavity", "内腔", "cutBox", [-5, 0, 15], 84, 44, 65.2),
    box("battery-bay", "电池仓", "cutBox", [0, -22, 15], 33, 12, 46),
    box("board", "开发板定位槽", "cutBox", [0, 0, 13.8], 58, 30, 1.4),
    box("plug-bay", "左侧插头让位", "cutBox", [-37.5, 0, 13.8], 18, 26, 1.6),
    box("neck-groove", "颈盖插槽", "cutBox", [0, 0, 82.7], 65.8, 43.8, 3.6),
    box("neck-open", "顶部装配口", "cutBox", [0, 1.2, 79.8], 60, 40.4, 6.6),
    sketch("usbc-mouth", "Type-C口倒角", "cutSketch", [-50.2, 0, portCenterZ], XPLUS, 1.0, [0, 1, 0], [0, 0, 1], stadium(11, 4.2)),
    sketch("usbc", "Type-C充电口", "cutSketch", [-50.2, 0, portCenterZ], XPLUS, 2.2, [0, 1, 0], [0, 0, 1], stadium(9.2, 3.4)),
    sketch("usbc-seat", "母头让位", "cutSketch", [-48.05, 0, portCenterZ], XPLUS, 8, [0, 1, 0], [0, 0, 1], [[-10, -6], [10, -6], [10, 6], [-10, 6]]),
  ],
);

const lid: NativeBody = bodyOf(
  "颈盖",
  [-32.5, -21.5, -3],
  [[[0, 0], [65, 0], [65, 43], [0, 43]]],
  3.15,
  [
    box("cap", "顶盖", "addBox", [0, 0, 0], 70, 48, 3),
    box("ear-pocket", "舵机耳槽", "cutBox", [servoX, 0, -3.2], 34.4, 14.2, 3.25),
    cyl("servo-seat-a", "舵机螺丝沉孔", "cutCylinder", [servoX - 13.9, 0, -0.4], ZUP, 5, 0.8),
    cyl("servo-seat-b", "舵机螺丝沉孔", "cutCylinder", [servoX + 13.9, 0, -0.4], ZUP, 5, 0.8),
    cyl("servo-screw-a", "舵机螺丝孔", "cutCylinder", [servoX - 13.9, 0, -0.5], ZUP, 2.2, 4.2),
    cyl("servo-screw-b", "舵机螺丝孔", "cutCylinder", [servoX + 13.9, 0, -0.5], ZUP, 2.2, 4.2),
    cyl("servo-top-a", "舵机螺丝顶沉孔", "cutCylinder", [servoX - 13.9, 0, 3.2], [0, 0, -1], 4.6, 1.4),
    cyl("servo-top-b", "舵机螺丝顶沉孔", "cutCylinder", [servoX + 13.9, 0, 3.2], [0, 0, -1], 4.6, 1.4),
    cyl("shaft-hole", "齿轴孔", "cutCylinder", [0, 0, -3.3], ZUP, 11, 7),
    box("cable-lid", "过线孔", "cutBox", [0, 14.5, -3.3], 22, 13, 7),
  ],
);

const head: NativeBody = bodyOf(
  "头",
  [-32, -24, 0],
  [[[0, 0], [64, 0], [64, 48], [0, 48]]],
  52,
  [
    // 腔从脖子底面掏，后背和两侧保持封闭。线从底面进颈盖，外面看不到。
    box("hollow", "头腔", "cutBox", [0, -0.5, 3.2], 58, 41, 45.8),
    box("hatch", "底面走线口", "cutBox", [0, 14, -0.3], 52, 16, 4.2),
    cyl("horn", "舵盘坑", "cutCylinder", [0, 0, -0.3], ZUP, 21, 2.6),
    cyl("spline", "齿轴让位", "cutCylinder", [0, 0, -0.3], ZUP, 8, 5),
    cyl("horn-screw-a", "舵盘锁紧孔", "cutCylinder", [8, 0, 4.2], [0, 0, -1], 2.2, 5),
    cyl("horn-screw-b", "舵盘锁紧孔", "cutCylinder", [-8, 0, 4.2], [0, 0, -1], 2.2, 5),
    cyl("horn-screw-d", "舵盘锁紧孔", "cutCylinder", [0, -8, 4.2], [0, 0, -1], 2.2, 5),
    cyl("driver-seat", "螺丝刀口沉台", "cutCylinder", [0, 0, 52.2], [0, 0, -1], 22, 2.2),
    cyl("driver-hole", "螺丝刀口", "cutCylinder", [0, 0, 50.2], [0, 0, -1], 20, 2.2),
    cyl("cam-bezel", "摄像头镜圈", "cutCylinder", [0, 24.3, 39], YMINUS, 18, 1.4),
    cyl("cam-lens", "摄像头", "cutCylinder", [0, 24.3, 39], YMINUS, 8.2, 6),
    sketch("screen", "表情屏窗口", "cutSketch", [0, 24.3, 16], YMINUS, 6, [1, 0, 0], [0, 0, 1], roundRect(32, 14, 2)),
  ],
);

type Pt = [number, number, number];

function vsub(a: Pt, b: Pt): Pt {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function vadd(a: Pt, b: Pt): Pt {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
function vmul(a: Pt, s: number): Pt {
  return [a[0] * s, a[1] * s, a[2] * s];
}
function vlen(a: Pt): number {
  return Math.hypot(a[0], a[1], a[2]);
}
function vnorm(a: Pt): Pt {
  const l = vlen(a);
  if (!(l > 1e-6)) throw new Error("线段长度为零");
  return [a[0] / l, a[1] / l, a[2] / l];
}
function vcross(a: Pt, b: Pt): Pt {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function vperp(axis: Pt): Pt {
  const ref: Pt = Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0];
  return vnorm(vcross(axis, ref));
}

/** 折线圆管。接头互相伸进一个半径，避免拐角断开。颜色只给装配显示。 */
function wireBody(name: string, color: string, diameter: number, points: Pt[]): NativeBody {
  const r = diameter / 2;
  const segs: { a: Pt; b: Pt }[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const delta = vsub(b, a);
    const span = vlen(delta);
    if (span < 0.8) continue;
    const u = vnorm(delta);
    const tuck = Math.min(r, span * 0.25);
    segs.push({
      a: i === 0 ? a : vadd(a, vmul(u, -tuck)),
      b: i === points.length - 2 ? b : vadd(b, vmul(u, tuck)),
    });
  }
  if (segs.length < 1) throw new Error(`${name} 没有线段`);
  const first = segs[0]!;
  const axis = vnorm(vsub(first.b, first.a));
  const x = vperp(axis);
  const y = vnorm(vcross(axis, x));
  const operations: NativeOperation[] = [];
  segs.slice(1).forEach((seg, i) => {
    const dir = vsub(seg.b, seg.a);
    operations.push(cyl(`w${i}`, `${name}${i + 2}`, "addCylinder", seg.a, vnorm(dir), diameter, vlen(dir)));
  });
  return {
    type: "extrusion",
    name,
    color,
    origin: first.a,
    x,
    y,
    axis,
    depth: vlen(vsub(first.b, first.a)),
    loops: [circleLoop(r)],
    operations,
  };
}

// 头束：屏的四根杜邦和摄像头排线并成一束，贴腔体右前，从颈盖过线孔进头。
const headLoom = wireBody("头束", "#f59e0b", 4, [
  [22, 8, 20],
  [28, 12, 30],
  [18, 14, 58],
  [4, 14.5, 80],
  [0, 13, 90],
  [0, 10, 104],
  [0, 12, 124],
]);
// 电源束：侧口延长线到充电板，再短接到板子 5V/GND，留在电池仓这一面。
const powerLoom = wireBody("电源束", "#dc2626", 3.2, [
  [-42, 0, 28],
  [-30, -10, 30],
  [-12, -17, 38],
  [4, -16, 44],
  [10, -12, 22],
]);
// 舵机束：三根线留在颈盖下面，沿右侧落到信号脚，不穿过腔体中间。
const servoLoom = wireBody("舵机束", "#2563eb", 3, [
  [-18, 2, 76],
  [4, 8, 78],
  [22, 10, 72],
  [24, 8, 40],
  [16, 6, 20],
]);

const plugR = 10.8;
const plugLoop = circleLoop(plugR).map(([x, y]) => [+(x + plugR).toFixed(4), +(y + plugR).toFixed(4)]);
const plug: NativeBody = bodyOf("顶塞", [-plugR, -plugR, 0], [plugLoop], 2, []);

function build(body: NativeBody): EvaluatedBody {
  const evaluated = evaluateNativeBody(kernel, body);
  if (!(evaluated.volumeMm3 > 0) || evaluated.indices.length < 30) throw new Error(`${body.name} 没有生成实体`);
  return evaluated;
}

const torsoMesh = build(torso);
const lidMesh = build(lid);
const headMesh = build(head);
const plugMesh = build(plug);
const headLoomMesh = build(headLoom);
const powerLoomMesh = build(powerLoom);
const servoLoomMesh = build(servoLoom);
torso.evaluated = torsoMesh;
lid.evaluated = lidMesh;
head.evaluated = headMesh;
plug.evaluated = plugMesh;
headLoom.evaluated = headLoomMesh;
powerLoom.evaluated = powerLoomMesh;
servoLoom.evaluated = servoLoomMesh;

const torsoBox = bbox(torsoMesh.positions);
const lidBox = bbox(lidMesh.positions);
const headBox = bbox(headMesh.positions);
const expect = (label: string, actual: number, wanted: number, tol: number) => {
  if (Math.abs(actual - wanted) > tol) throw new Error(`${label} ${actual.toFixed(2)} 偏离 ${wanted}（允许 ±${tol}）`);
};
expect("机身底", torsoBox.min[2], 0, 0.05);
expect("机身顶", torsoBox.max[2], 86, 0.15);
expect("机身宽", torsoBox.max[0] - torsoBox.min[0], 102, 0.2);
expect("颈盖顶", lidBox.max[2], 3, 0.15);
expect("颈盖唇底", lidBox.min[2], -3, 0.15);
expect("头高", headBox.max[2] - headBox.min[2], 52, 0.2);
expect("头底", headBox.min[2], 0, 0.05);
if (torsoMesh.volumeMm3 < 100000 || torsoMesh.volumeMm3 > 280000) throw new Error(`机身体积异常 ${torsoMesh.volumeMm3}`);
if (headMesh.volumeMm3 < 25000 || headMesh.volumeMm3 > 90000) throw new Error(`头体积异常 ${headMesh.volumeMm3}`);

function solidAt(mesh: EvaluatedBody, p: number[]): boolean {
  const dir = [0.83, 0.41, 0.37];
  const len = Math.hypot(dir[0], dir[1], dir[2]);
  dir[0] /= len;
  dir[1] /= len;
  dir[2] /= len;
  const pos = mesh.positions;
  const idx = mesh.indices;
  let hits = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3;
    const b = idx[i + 1] * 3;
    const c = idx[i + 2] * 3;
    const e1x = pos[b] - pos[a];
    const e1y = pos[b + 1] - pos[a + 1];
    const e1z = pos[b + 2] - pos[a + 2];
    const e2x = pos[c] - pos[a];
    const e2y = pos[c + 1] - pos[a + 1];
    const e2z = pos[c + 2] - pos[a + 2];
    const hx = dir[1] * e2z - dir[2] * e2y;
    const hy = dir[2] * e2x - dir[0] * e2z;
    const hz = dir[0] * e2y - dir[1] * e2x;
    const det = e1x * hx + e1y * hy + e1z * hz;
    if (Math.abs(det) < 1e-9) continue;
    const inv = 1 / det;
    const sx = p[0] - pos[a];
    const sy = p[1] - pos[a + 1];
    const sz = p[2] - pos[a + 2];
    const u = (sx * hx + sy * hy + sz * hz) * inv;
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y;
    const qy = sz * e1x - sx * e1z;
    const qz = sx * e1y - sy * e1x;
    const v = (dir[0] * qx + dir[1] * qy + dir[2] * qz) * inv;
    if (v < 0 || u + v > 1) continue;
    const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (t > 1e-6) hits++;
  }
  return hits % 2 === 1;
}
const check = (label: string, mesh: EvaluatedBody, p: number[], wantSolid: boolean) => {
  if (solidAt(mesh, p) !== wantSolid) throw new Error(`${label} ${p.join(",")} 实体状态不对`);
};
check("插头空位", torsoMesh, [-38, 0, 18], false);
check("充电口", torsoMesh, [-49, 0, 28], false);
check("左侧壁", torsoMesh, [-49, 0, 50], true);
check("母头位", torsoMesh, [-44, 0, 28], false);
check("板槽", torsoMesh, [0, 0, 20], false);
check("脚", torsoMesh, [-20, 0, 6], true);
check("电池仓", torsoMesh, [0, -22, 36], false);
check("电池仓后壁", torsoMesh, [0, -29.6, 36], true);
check("电池仓顶", torsoMesh, [0, -26, 63], true);
check("顶部开口", torsoMesh, [0, 0, 84], false);
check("插槽台阶", torsoMesh, [32, 18, 82.2], true);
check("颈盖螺丝孔", lidMesh, [servoX - 13.9, 0, 1], false);
check("颈盖螺丝打穿", lidMesh, [servoX - 13.9, 0, 2.9], false);
check("舵盘锁紧孔", headMesh, [8, 0, 2.7], false);
check("螺丝刀口", headMesh, [0, 0, 51], false);
check("头后壁", headMesh, [0, -22, 26], true);
const lidAt = (p: number[]) => solidAt(lidMesh, [p[0], p[1], p[2] - 86]);
check("颈盖过线孔", lidMesh, [0, 14.5, 1], false);
for (const p of [[20, 10, 84], [0, -16, 84], [-20, -15, 83.2], [28, 0, 84.5]] as number[][]) {
  if (solidAt(torsoMesh, p) && lidAt(p)) throw new Error(`机身和颈盖干涉 ${p.join(",")}`);
  if (!lidAt(p)) throw new Error(`颈盖插唇缺失 ${p.join(",")}`);
  if (solidAt(torsoMesh, p)) throw new Error(`插槽未掏空 ${p.join(",")}`);
}
if (lidAt([34, 0, 85.9]) || !solidAt(torsoMesh, [34, 0, 85.9])) throw new Error("颈盖外沿不该埋进机身顶面");
if (!lidAt([-19.4, 4, 87]) || solidAt(torsoMesh, [-19.4, 4, 87])) throw new Error("舵机耳朵上方的盖板不对");

function airAt(p: Pt): boolean {
  if (solidAt(torsoMesh, p)) return false;
  if (solidAt(lidMesh, [p[0], p[1], p[2] - 86])) return false;
  if (solidAt(headMesh, [p[0], p[1], p[2] - 89])) return false;
  return true;
}
const loomPoints: [string, Pt[]][] = [
  ["头束", [[22, 8, 20], [28, 12, 30], [18, 14, 58], [4, 14.5, 80], [0, 13, 90], [0, 10, 104], [0, 12, 124]]],
  ["电源束", [[-42, 0, 28], [-30, -10, 30], [-12, -17, 38], [4, -16, 44], [10, -12, 22]]],
  ["舵机束", [[-18, 2, 76], [4, 8, 78], [22, 10, 72], [24, 8, 40], [16, 6, 20]]],
];
for (const [label, pts] of loomPoints) {
  for (const p of pts) {
    if (!airAt(p)) throw new Error(`${label} 穿进实体 ${p.join(",")}`);
  }
}

const bed = (mesh: EvaluatedBody) => shift(mesh.positions, [0, 0, -bbox(mesh.positions).min[2]]);
const torsoPrint = bed(torsoMesh);
const lidPrint = bed(lidMesh);
const headPrint = bed(headMesh);
const place = (pos: number[], x: number) => {
  const b = bbox(pos);
  return shift(pos, [x - b.min[0], -b.min[1], 0]);
};
const torsoLaid = place(torsoPrint, 0);
const lidLaid = place(lidPrint, bbox(torsoLaid).max[0] + 12);
const headLaid = place(headPrint, bbox(lidLaid).max[0] + 12);
const plugPrint = bed(plugMesh);
const plugLaid = place(plugPrint, bbox(headLaid).max[0] + 12);

fs.mkdirSync(PRINT_DIR, { recursive: true });
writeBinaryStl(path.join(PRINT_DIR, "机身.stl"), torsoPrint, torsoMesh.indices);
writeBinaryStl(path.join(PRINT_DIR, "颈盖.stl"), lidPrint, lidMesh.indices);
writeBinaryStl(path.join(PRINT_DIR, "头.stl"), headPrint, headMesh.indices);
writeBinaryStl(path.join(PRINT_DIR, "顶塞.stl"), plugPrint, plugMesh.indices);
write3mf(path.join(PRINT_DIR, "简易机器人.3mf"), [
  { name: "机身", pos: explode(torsoLaid, torsoMesh.indices) },
  { name: "颈盖", pos: explode(lidLaid, lidMesh.indices) },
  { name: "头", pos: explode(headLaid, headMesh.indices) },
  { name: "顶塞", pos: explode(plugLaid, plugMesh.indices) },
]);

const cfg = "默认";
const torsoPath = "feudal3d:机身";
const lidPath = "feudal3d:颈盖";
const headPath = "feudal3d:头";
const headLoomPath = "feudal3d:头束";
const powerLoomPath = "feudal3d:电源束";
const servoLoomPath = "feudal3d:舵机束";
const row = (body: NativeBody) => ({ bodies: 1, nativeBodies: [body] });
const project = {
  format: "feudal3d-assembly-2",
  name: "简易机器人",
  sourcePath: PROJECT_PATH,
  configuration: cfg,
  capturedAt: new Date().toISOString(),
  components: [
    component("机身-1", torsoPath, 0, true),
    component("颈盖-1", lidPath, 86, true),
    component("头-1", headPath, 89, false),
    component("头束", headLoomPath, 0, true),
    component("电源束", powerLoomPath, 0, true),
    component("舵机束", servoLoomPath, 0, true),
  ],
  mates: [
    {
      id: "mate-head-yaw",
      scope: "",
      name: "头绕脖子转",
      type: "swMateCOINCIDENT",
      alignment: "swMateAlignANTI_ALIGNED",
      suppressed: false,
      entities: [
        {
          componentId: "颈盖-1",
          type: "face",
          reportedType: 2,
          surfaceType: 4001,
          parametersFrame: "world",
          parametersSI: [0, 0, 0.089, 0, 0, 1],
          bodyIndex: 0,
          faceId: 0,
        },
        {
          componentId: "头-1",
          type: "face",
          reportedType: 2,
          surfaceType: 4001,
          parametersFrame: "world",
          parametersSI: [0, 0, 0.089, 0, 0, -1],
          bodyIndex: 0,
          faceId: 0,
        },
      ],
    },
  ],
  warnings: [],
  parts: {
    [`${torsoPath}|${cfg}`]: row(torso),
    [`${lidPath}|${cfg}`]: row(lid),
    [`${headPath}|${cfg}`]: row(head),
    [`${headLoomPath}|${cfg}`]: row(headLoom),
    [`${powerLoomPath}|${cfg}`]: row(powerLoom),
    [`${servoLoomPath}|${cfg}`]: row(servoLoom),
  },
};
fs.writeFileSync(PROJECT_PATH, JSON.stringify(project), "utf8");

const recentPath = "E:\\my_data\\feudal3d_recent.json";
let projects: { path: string; openedAt: number }[] = [];
try {
  const prev = JSON.parse(fs.readFileSync(recentPath, "utf8")) as { projects?: { path?: string; openedAt?: number }[] };
  if (Array.isArray(prev.projects)) {
    projects = prev.projects
      .filter((row) => row && typeof row.path === "string" && row.path.toLowerCase() !== PROJECT_PATH.toLowerCase())
      .map((row) => ({ path: row.path as string, openedAt: Number(row.openedAt) || 0 }));
  }
} catch {
  /* 还没有最近项目 */
}
projects.unshift({ path: PROJECT_PATH, openedAt: Date.now() });
fs.mkdirSync(path.dirname(recentPath), { recursive: true });
fs.writeFileSync(recentPath, JSON.stringify({ projects: projects.slice(0, 40) }), "utf8");

const fmt = (n: number) => String(Math.round(n));
console.log(JSON.stringify({
  project: PROJECT_PATH,
  print: PRINT_DIR,
  volumeMm3: {
    torso: Math.round(torsoMesh.volumeMm3),
    lid: Math.round(lidMesh.volumeMm3),
    head: Math.round(headMesh.volumeMm3),
  },
  bboxMm: {
    torso: torsoBox.min.map(fmt).join(",") + " → " + torsoBox.max.map(fmt).join(","),
    lid: lidBox.min.map(fmt).join(",") + " → " + lidBox.max.map(fmt).join(","),
    head: headBox.min.map(fmt).join(",") + " → " + headBox.max.map(fmt).join(","),
  },
  triangles: {
    torso: torsoMesh.indices.length / 3,
    lid: lidMesh.indices.length / 3,
    head: headMesh.indices.length / 3,
  },
}, null, 2));
