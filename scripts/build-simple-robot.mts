/**
 * 简易机器人：机身装 MG90S 和 57×28 的 ESP32-S3 CAM 板，头里放 OV2640 和表情屏。
 * 连接全是插头和杜邦线。侧壁不再开充电口，线从背板出去。
 * 躯干宽 X 为 110，颈盖插槽在宽度正中。前后保持原来的厚度，高度 Z 为 110。没有底座，底板不再开开发板定位槽和左侧插头让位。背后用 2 mm 背板，上下沿 M4 锁上（腔里不再竖螺丝柱/压板耳，110 宽面包板才能从后口推进去），左右各一个偏低的 13×8 圆角 Type-C 出线口，两孔靠近并落在宽度正中。
 * 一块 85×110×12 的面包板站在腔里，长边 110 沿左右横放，高 85，厚 12 沿前后，孔面朝后。板上没有安装孔。ESP32 插在孔面正中，竖着，板面 25×25、厚 3。四颗螺丝从背板外往里顶孔面，板被顶到前方挡条上。躯干加宽到 118 才放得下这块横板，前后深度和高度仍是原来的 44 和 110。
 * 头腔保留。摄像头和表情屏坐在腔里的安装座上，头背用 2 mm 背板和四颗 M2 锁上。颈盖和头底的过线是绕齿轴的环槽，环槽贯穿盖厚，头转动时线槽仍然对齐。
 * 颈盖四角锁耳用 M2 锁到机身顶面。转头环槽顶面整圈敞开，扁线能升进头里，转头不被径向墙挡住；槽底留 1.5 mm 把中心连住。正前方再开一条上下通的扁线口。舵机两耳锁在顶板上，耳贴顶盖底面。装配里放 MG90S 示意件。
 * 头底不再整圈割穿（否则舵盘岛浮空）。只在正前方开同一条扁线口，通进头腔，摄像头扁线从这里上去。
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
const YMINUS = [0, -1, 0];
const YPLUS = [0, 1, 0];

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

function boxAlong(id: string, name: string, type: "addBox" | "cutBox", origin: number[], axis: number[], width: number, height: number, depth: number): NativeOperation {
  return { id, name, type, origin, axis, depth, diameter: 0, width, height };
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

function swapYZ(pos: number[]): number[] {
  const out = pos.slice();
  for (let i = 0; i < out.length; i += 3) {
    const y = out[i + 1];
    out[i + 1] = out[i + 2];
    out[i + 2] = -y;
  }
  return out;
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
// 耳不在平顶：矩形身从底到耳面约 18 mm，吊在颈盖下面，面包板顶要让开这段。
const servoX = -5.5;
const SERVO_BOTTOM_TO_EAR = 18;
// 宽 X 加到 118，横着站立的 110 mm 面包板才进得了内腔。前后内腔仍是 44，板厚只有 12，竖板不往身后加深度。高度 110。背板厚 2 mm。
const SHELL_W = 118;
const SHELL_X0 = -SHELL_W / 2;
const SHELL_X1 = SHELL_W / 2;
const BODY_CX = 0;
const FRONT_Y = 25;
const WALL = 3;
const INNER_DEPTH = 44;
const FRONT_INNER_Y = FRONT_Y - WALL;
const BACK_INNER_Y = FRONT_INNER_Y - INNER_DEPTH;
const PLATE_T = 2;
const BACK_OUTER_Y = BACK_INNER_Y - PLATE_T;
const SHELL_Y = FRONT_Y - BACK_INNER_Y;
const BODY_TOP_Z = 110;
const FLOOR_Z = 3.2;
const CAP_Z = 5.8;
const CAVITY_Z = BODY_TOP_Z - FLOOR_Z - CAP_Z;
const CAVITY_TOP_Z = FLOOR_Z + CAVITY_Z;
const LID_Z = BODY_TOP_Z;
const HEAD_Z = LID_Z + 3;
const INNER_X0 = SHELL_X0 + WALL;
const INNER_X1 = SHELL_X1 - WALL;
const M4_CLEAR = 4.5;
const M4_PILOT = 3.3;
const EXIT_W = 13;
const EXIT_H = 8;
const EXIT_R = 2.5;
const exitLoop = roundRect(EXIT_W, EXIT_H, EXIT_R);
const PLATE_TAB_D = 6;
const PLATE_TAB_H = 8;
// 背板锁在上下沿凸台上，凸台躲开面包板高度，后口全宽可推进 110 板。
const plateScrewCenters: { name: string; x: number; z: number; z0: number }[] = [
  { name: "左下", x: -40, z: 4, z0: 0.8 },
  { name: "右下", x: 40, z: 4, z0: 0.8 },
  { name: "左上", x: -40, z: CAVITY_TOP_Z - 2, z0: CAVITY_TOP_Z - PLATE_TAB_H },
  { name: "右上", x: 40, z: CAVITY_TOP_Z - 2, z0: CAVITY_TOP_Z - PLATE_TAB_H },
];
const exitCenters = [BODY_CX - 14, BODY_CX + 14];
const EXIT_Z = 22;
const STOP_Y = 1.4;
const STOP_D = 3.2;
// 面包板站着：左右 110、高 85、厚 12 朝前。孔面朝后，顶到前挡；后口无侧伸耳/螺丝柱。
const BB_W = 110;
const BB_H = 85;
const BB_T = 12;
const BB_X0 = -BB_W / 2;
// 舵机身底在颈盖下 18 mm。板顶再低 3 mm，避免和舵机身相撞。
const BB_Z0 = LID_Z - SERVO_BOTTOM_TO_EAR - 3 - BB_H;
const BB_FRONT = STOP_Y - STOP_D / 2 - 0.1;
const BB_BACK = BB_FRONT - BB_T;
const ESP_W = 25;
const ESP_T = 3;
const ESP_H = 25;
const ESP_Z0 = BB_Z0 + BB_H / 2 - ESP_H / 2;
const ESP_BACK = BB_BACK - ESP_T + 0.2;
const SCREW_HEAD_H = 2;
const SCREW_HEAD_D = 5.5;
const SCREW_SHANK_D = 3;
// 螺丝从背板外侧往里拧：头在板外，尖头扎进孔面 0.2。
const SCREW_TIP_Y = BB_BACK + 0.2;
const SCREW_HEAD_Y = BACK_OUTER_Y - SCREW_HEAD_H;
const SCREW_SHANK = SCREW_TIP_Y - (SCREW_HEAD_Y + SCREW_HEAD_H);
const SCREW_TOTAL = SCREW_HEAD_H + SCREW_SHANK;
const clampCenters = [
  { name: "左下", x: BB_X0 + 14, z: BB_Z0 + 14 },
  { name: "右下", x: BB_X0 + BB_W - 14, z: BB_Z0 + 14 },
  { name: "左上", x: BB_X0 + 14, z: BB_Z0 + BB_H - 14 },
  { name: "右上", x: BB_X0 + BB_W - 14, z: BB_Z0 + BB_H - 14 },
];

const plateMountOps: NativeOperation[] = plateScrewCenters.flatMap((screw) => [
  box(`ptab-${screw.name}`, `背板锁台${screw.name}`, "addBox", [screw.x, BACK_INNER_Y + PLATE_TAB_D / 2, screw.z0], 14, PLATE_TAB_D, PLATE_TAB_H),
  cyl(`pilot-${screw.name}`, `M4底孔${screw.name}`, "cutCylinder", [screw.x, BACK_INNER_Y - 0.2, screw.z], YPLUS, M4_PILOT, PLATE_TAB_D + 0.6),
]);
const plateOps: NativeOperation[] = [
  ...plateScrewCenters.map((screw) => cyl(`screw-${screw.name}`, `M4过孔${screw.name}`, "cutCylinder", [screw.x, BACK_OUTER_Y - 0.2, screw.z], YPLUS, M4_CLEAR, PLATE_T + 0.6)),
  ...clampCenters.map((c) => cyl(`clamp-driver-${c.name}`, `夹紧过孔${c.name}`, "cutCylinder", [c.x, BACK_OUTER_Y - 0.2, c.z], YPLUS, SCREW_SHANK_D + 0.4, PLATE_T + 0.6)),
  ...exitCenters.map((x, i) => {
    const op = sketch(`exit-${i}`, i === 0 ? "左侧Type-C线出口" : "右侧Type-C线出口", "cutSketch", [x, BACK_OUTER_Y - 0.2, EXIT_Z], YPLUS, PLATE_T + 0.6, [1, 0, 0], [0, 0, 1], exitLoop);
    op.width = EXIT_W;
    op.height = EXIT_H;
    return op;
  }),
];

// 机身以 x=0 为中线，和颈盖、头对齐。侧壁不开孔。背后敞开，用背板封上。
const torso: NativeBody = bodyOf(
  "机身",
  [SHELL_X0, BACK_INNER_Y, 0],
  [[[0, 0], [SHELL_W, 0], [SHELL_W, SHELL_Y], [0, SHELL_Y]]],
  BODY_TOP_Z,
  [
    box("cavity", "内腔", "cutBox", [(INNER_X0 + INNER_X1) / 2, (BACK_INNER_Y - 2 + FRONT_INNER_Y) / 2, FLOOR_Z], INNER_X1 - INNER_X0, FRONT_INNER_Y - (BACK_INNER_Y - 2), CAVITY_Z),
    ...plateMountOps,
    box("neck-groove", "颈盖插槽", "cutBox", [BODY_CX, 0, BODY_TOP_Z - 3.3], 65.8, 43.8, 3.6),
    box("neck-open", "顶部装配口", "cutBox", [BODY_CX, 1.2, BODY_TOP_Z - 6.2], 60, 40.4, 6.6),
    // 颈盖四角锁耳落点：在插槽外沿顶面打 M2 底孔，盖板锁死不转不拔。
    ...([[-34, 22], [34, 22], [-34, -22], [34, -22]] as [number, number][]).map(([x, y], i) =>
      cyl(`lid-lock-${i}`, `颈盖锁底孔${i + 1}`, "cutCylinder", [x, y, BODY_TOP_Z + 0.2], [0, 0, -1], 1.8, 8),
    ),
    box("bb-shelf", "面包板托台", "addBox", [0, (BB_BACK + BB_FRONT) / 2, 3], 92, BB_T + 1, BB_Z0 - 0.2 - 3),
    ...clampCenters.map((c) => {
      const reach = c.x > 0 ? INNER_X1 + 0.4 : INNER_X0 - 0.4;
      const x0 = Math.min(c.x - 6, reach);
      const x1 = Math.max(c.x + 6, reach);
      return box(`stop-${c.name}`, `前挡${c.name}`, "addBox", [(x0 + x1) / 2, STOP_Y, c.z - 7], x1 - x0, STOP_D, 14);
    }),
  ],
);

// 草图是背后那张大面，沿 Y 只挤板厚。不要把 74.2 的高度当成拉伸深度。
const backPlate: NativeBody = {
  ...bodyOf(
    "背板",
    [SHELL_X0, BACK_OUTER_Y, 0],
    [[[0, 0], [SHELL_W, 0], [SHELL_W, BODY_TOP_Z], [0, BODY_TOP_Z]]],
    PLATE_T,
    plateOps,
  ),
  x: [1, 0, 0],
  y: [0, 0, 1],
  axis: [0, 1, 0],
};

const breadboard: NativeBody = {
  ...bodyOf(
    "面包板",
    [BB_X0, BB_BACK, BB_Z0],
    [[[0, 0], [BB_W, 0], [BB_W, BB_H], [0, BB_H]]],
    BB_T,
    [],
  ),
  x: [1, 0, 0],
  y: [0, 0, 1],
  axis: [0, 1, 0],
  color: "#d6e4f5",
};
const esp32: NativeBody = {
  ...bodyOf(
    "ESP32",
    [-ESP_W / 2, ESP_BACK, ESP_Z0],
    [[[0, 0], [ESP_W, 0], [ESP_W, ESP_H], [0, ESP_H]]],
    ESP_T,
    [],
  ),
  x: [1, 0, 0],
  y: [0, 0, 1],
  axis: [0, 1, 0],
  color: "#14532d",
};
const firstClamp = clampCenters[0]!;
const clampScrews: NativeBody = {
  ...bodyOf(
    "夹紧螺丝",
    [firstClamp.x, SCREW_HEAD_Y, firstClamp.z],
    [circleLoop(SCREW_HEAD_D / 2)],
    SCREW_HEAD_H,
    [
      cyl("shank-0", "螺杆", "addCylinder", [firstClamp.x, SCREW_HEAD_Y + SCREW_HEAD_H, firstClamp.z], YPLUS, SCREW_SHANK_D, SCREW_SHANK),
      ...clampCenters.slice(1).flatMap((c, i) => [
        cyl(`head-${i + 1}`, "螺丝头", "addCylinder", [c.x, SCREW_HEAD_Y, c.z], YPLUS, SCREW_HEAD_D, SCREW_HEAD_H),
        cyl(`shank-${i + 1}`, "螺杆", "addCylinder", [c.x, SCREW_HEAD_Y + SCREW_HEAD_H, c.z], YPLUS, SCREW_SHANK_D, SCREW_SHANK),
      ]),
    ],
  ),
  x: [1, 0, 0],
  y: [0, 0, 1],
  axis: [0, 1, 0],
  color: "#cbd5e1",
};

const lidLockCenters: [number, number][] = [
  [-34, 22],
  [34, 22],
  [-34, -22],
  [34, -22],
];
// 左耳在环槽外圈，右耳在环槽内圈。两耳都锁在顶板上，中间不搭径向桥，否则环槽被掐断。
const servoScrewL: [number, number] = [servoX - 13.9, 0];
const servoScrewR: [number, number] = [servoX + 13.9, 0];
const lid: NativeBody = bodyOf(
  "颈盖",
  [-32.5, -21.5, -3],
  [[[0, 0], [65, 0], [65, 43], [0, 43]]],
  3.15,
  [
    box("cap", "顶盖", "addBox", [0, 0, 0], 70, 48, 3),
    // 四角锁耳伸出插槽外，坐在机身顶面上，和顶盖同高。
    ...lidLockCenters.map(([x, y], i) => box(`lock-tab-${i}`, `颈盖锁耳${i + 1}`, "addBox", [x, y, 0], 8, 8, 3)),
    ...lidLockCenters.map(([x, y], i) => cyl(`lock-clear-${i}`, `颈盖锁过孔${i + 1}`, "cutCylinder", [x, y, -0.2], ZUP, 2.4, 3.6)),
    ...lidLockCenters.map(([x, y], i) => cyl(`lock-cs-${i}`, `颈盖锁沉孔${i + 1}`, "cutCylinder", [x, y, 3.2], [0, 0, -1], 4.6, 1.4)),
    // 环槽顶面敞开到盖顶，底留到 z=-1.5，中心靠这圈底连着外圈。整圈没有径向墙。
    sketch("cable-ring", "转头环槽", "cutSketch", [0, 0, -1.5], ZUP, 4.8, [1, 0, 0], [0, 1, 0], circleLoop(16.5), circleLoop(12)),
    // 正前方扁线口：把槽底也打穿，摄像头排线从机身腔里穿上来。
    box("ribbon-gate", "扁线口", "cutBox", [0, 14.2, -3.3], 22, 6.5, 6.8),
    // 耳面以上圆凸台 Ø11.6，只在中心开让位，不碰到环槽。
    cyl("shaft-hole", "齿轴孔", "cutCylinder", [0, 0, -0.2], ZUP, 12.5, 3.5),
    // 耳槽顶面切到 z=0，与顶盖底面同面，舵机耳贴平。
    box("ear-pocket", "舵机耳槽", "cutBox", [servoX, 0, -3.2], 34.4, 14.2, 3.2),
    cyl("servo-screw-a", "舵机螺丝孔", "cutCylinder", [servoScrewL[0], servoScrewL[1], -0.1], ZUP, 2.2, 3.4),
    cyl("servo-screw-b", "舵机螺丝孔", "cutCylinder", [servoScrewR[0], servoScrewR[1], -0.1], ZUP, 2.2, 3.4),
    cyl("servo-top-a", "舵机螺丝顶沉孔", "cutCylinder", [servoScrewL[0], servoScrewL[1], 3.2], [0, 0, -1], 4.6, 1.4),
    cyl("servo-top-b", "舵机螺丝顶沉孔", "cutCylinder", [servoScrewR[0], servoScrewR[1], 3.2], [0, 0, -1], 4.6, 1.4),
  ],
);

const headBosses = [
  { name: "左下", x: -27, z: 3 },
  { name: "右下", x: 27, z: 3 },
  { name: "左上", x: -27, z: 50.5 },
  { name: "右上", x: 27, z: 50.5 },
];

/** 贴在前壁内侧的矩形座。模块比窗口大，靠前壁挡住，背板压块从后面顶住。 */
function seatRibs(id: string, label: string, cz: number, pocketW: number, pocketH: number, y0: number, y1: number): NativeOperation[] {
  const t = 2;
  const y = (y0 + y1) / 2;
  const yh = y1 - y0;
  const halfW = pocketW / 2;
  const z0 = cz - pocketH / 2;
  return [
    box(`${id}-l`, `${label}左肋`, "addBox", [-halfW - t / 2, y, z0], t, yh, pocketH),
    box(`${id}-r`, `${label}右肋`, "addBox", [halfW + t / 2, y, z0], t, yh, pocketH),
    box(`${id}-b`, `${label}下肋`, "addBox", [0, y, z0 - t], pocketW + t * 2, yh, t + 0.2),
    box(`${id}-t`, `${label}上肋`, "addBox", [0, y, z0 + pocketH - 0.2], pocketW + t * 2, yh, t + 0.2),
  ];
}

const head: NativeBody = bodyOf(
  "头",
  [-32, -24, 0],
  [[[0, 0], [64, 0], [64, 48], [0, 48]]],
  52,
  [
    // 头腔保留。背后开口用头背板盖上。底面不整圈割穿，舵盘岛和外壳连在一起。
    box("hollow", "头腔", "cutBox", [0, -0.5, 3.2], 58, 41, 45.8),
    box("back-open", "头背开口", "cutBox", [0, -22.4, 6], 44, 3.6, 43),
    ...seatRibs("cam", "摄像头座", 39, 26.6, 18, 12.5, 20.8),
    ...seatRibs("scr", "表情屏座", 16, 40.6, 16.6, 16.5, 20.8),
    // 只在正前方打穿，和颈盖扁线口对齐，排线从这里进头腔。其余底面留着，避免浮空岛。
    box("ribbon-gate", "扁线口", "cutBox", [0, 14.2, -0.3], 22, 6.5, 8),
    ...headBosses.map((b) => cyl(`boss-${b.name}`, `头背板底孔${b.name}`, "cutCylinder", [b.x, -24.2, b.z], YPLUS, 1.6, 6)),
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

const headPlate: NativeBody = {
  ...bodyOf(
    "头背板",
    [-32, -26, 0],
    [[[0, 0], [64, 0], [64, 52], [0, 52]]],
    2,
    [
      ...headBosses.map((b) => cyl(`hp-${b.name}`, `头背板过孔${b.name}`, "cutCylinder", [b.x, -26.2, b.z], YPLUS, 2.4, 2.6)),
      boxAlong("cam-pad", "摄像头压块", "addBox", [0, -24.2, 39], YPLUS, 16, 12, 36.9),
      boxAlong("scr-pad", "表情屏压块", "addBox", [0, -24.2, 16], YPLUS, 28, 10, 40.9),
    ],
  ),
  x: [1, 0, 0],
  y: [0, 0, 1],
  axis: [0, 1, 0],
  color: "#94a3b8",
};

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

// 线从站着的面包板前方绕上去，再穿进绕齿轴的环槽。头腔里避开摄像头和屏的压块。
const headLoomPoints: Pt[] = [
  [0, 10, 40],
  [0, 12, 70],
  [0, 14, 100],
  [0, 14.5, BODY_TOP_Z - 4],
  [0, 14.5, LID_Z],
  [0, 14.5, HEAD_Z + 2],
  [18, -8, HEAD_Z + 20],
  [18, -8, HEAD_Z + 40],
];
const headLoom = wireBody("头束", "#f59e0b", 4, headLoomPoints);
const powerLoomPoints: Pt[] = [
  [exitCenters[0]!, BACK_INNER_Y + 4, 22],
  [-20, -18, 22],
  [-20, -18, 98],
  [-20, 14, 98],
  [-20, 14, 40],
];
const powerLoom = wireBody("电源束", "#dc2626", 3.2, powerLoomPoints);
const servoLoomPoints: Pt[] = [
  [-6, 12, LID_Z - 8],
  [-6, 14, 100],
  [-20, 14, 60],
  [-50, 14, 28],
];
const servoLoom = wireBody("舵机束", "#2563eb", 3, servoLoomPoints);

const plugR = 10.8;
const plugLoop = circleLoop(plugR).map(([x, y]) => [+(x + plugR).toFixed(4), +(y + plugR).toFixed(4)]);
const plug: NativeBody = bodyOf("顶塞", [-plugR, -plugR, 0], [plugLoop], 2, []);

// MG90S 示意：齿轴对中心，外壳中心在 servoX。耳顶面贴颈盖底面 z=0。
// 矩形身底→耳面约 18 mm；耳以上只有圆凸台和齿轴，不是与耳齐平的平顶。
const SERVO_BODY_L = 22.8;
const SERVO_BODY_W = 12.2;
const SERVO_EAR_L = 32.5;
const SERVO_EAR_T = 2.5;
const SERVO_HOLE_SPAN = 27.8;
const SERVO_HUB_H = 4;
const SERVO_SPLINE_H = 3.5;
const servoBottomZ = -SERVO_BOTTOM_TO_EAR;
const servo: NativeBody = {
  ...bodyOf(
    "MG90S",
    [servoX - SERVO_BODY_L / 2, -SERVO_BODY_W / 2, servoBottomZ],
    [[[0, 0], [SERVO_BODY_L, 0], [SERVO_BODY_L, SERVO_BODY_W], [0, SERVO_BODY_W]]],
    SERVO_BOTTOM_TO_EAR,
    [
      box("ears", "安装耳", "addBox", [servoX, 0, -SERVO_EAR_T], SERVO_EAR_L, SERVO_BODY_W, SERVO_EAR_T),
      cyl("ear-hole-a", "耳孔", "cutCylinder", [servoX - SERVO_HOLE_SPAN / 2, 0, -SERVO_EAR_T - 0.1], ZUP, 2.2, SERVO_EAR_T + 0.3),
      cyl("ear-hole-b", "耳孔", "cutCylinder", [servoX + SERVO_HOLE_SPAN / 2, 0, -SERVO_EAR_T - 0.1], ZUP, 2.2, SERVO_EAR_T + 0.3),
      // 耳面以上是圆凸台，不是平顶板。
      cyl("hub", "齿轴凸台", "addCylinder", [0, 0, 0], ZUP, 11.6, SERVO_HUB_H),
      cyl("spline", "齿轴", "addCylinder", [0, 0, SERVO_HUB_H], ZUP, 4.8, SERVO_SPLINE_H),
    ],
  ),
  color: "#1e3a5f",
};

function build(body: NativeBody): EvaluatedBody {
  const evaluated = evaluateNativeBody(kernel, body);
  if (!(evaluated.volumeMm3 > 0) || evaluated.indices.length < 30) throw new Error(`${body.name} 没有生成实体`);
  return evaluated;
}

const torsoMesh = build(torso);
const plateMesh = build(backPlate);
const breadboardMesh = build(breadboard);
const espMesh = build(esp32);
const screwMesh = build(clampScrews);
const lidMesh = build(lid);
const headMesh = build(head);
const headPlateMesh = build(headPlate);
const plugMesh = build(plug);
const servoMesh = build(servo);
const headLoomMesh = build(headLoom);
const powerLoomMesh = build(powerLoom);
const servoLoomMesh = build(servoLoom);
torso.evaluated = torsoMesh;
backPlate.evaluated = plateMesh;
breadboard.evaluated = breadboardMesh;
esp32.evaluated = espMesh;
clampScrews.evaluated = screwMesh;
lid.evaluated = lidMesh;
head.evaluated = headMesh;
headPlate.evaluated = headPlateMesh;
plug.evaluated = plugMesh;
servo.evaluated = servoMesh;
headLoom.evaluated = headLoomMesh;
powerLoom.evaluated = powerLoomMesh;
servoLoom.evaluated = servoLoomMesh;

const torsoBox = bbox(torsoMesh.positions);
const plateBox = bbox(plateMesh.positions);
const lidBox = bbox(lidMesh.positions);
const headBox = bbox(headMesh.positions);
const expect = (label: string, actual: number, wanted: number, tol: number) => {
  if (Math.abs(actual - wanted) > tol) throw new Error(`${label} ${actual.toFixed(2)} 偏离 ${wanted}（允许 ±${tol}）`);
};
expect("机身底", torsoBox.min[2], 0, 0.05);
expect("机身顶", torsoBox.max[2], BODY_TOP_Z, 0.15);
expect("机身宽", torsoBox.max[0] - torsoBox.min[0], SHELL_W, 0.2);
expect("颈盖插槽居中", (torsoBox.min[0] + torsoBox.max[0]) / 2, BODY_CX, 0.2);
expect("背板居中", (plateBox.min[0] + plateBox.max[0]) / 2, BODY_CX, 0.2);
expect("机身前", torsoBox.max[1], FRONT_Y, 0.2);
expect("机身后", torsoBox.min[1], BACK_INNER_Y, 0.2);
expect("背板外", plateBox.min[1], BACK_OUTER_Y, 0.15);
expect("背板厚", plateBox.max[1] - plateBox.min[1], PLATE_T, 0.2);
if (Math.abs(FRONT_INNER_Y - BACK_INNER_Y - INNER_DEPTH) > 0.01) throw new Error(`内腔前后 ${FRONT_INNER_Y - BACK_INNER_Y} 不是 ${INNER_DEPTH}`);
expect("机身高", torsoBox.max[2] - torsoBox.min[2], BODY_TOP_Z, 0.2);
expect("背板高", plateBox.max[2] - plateBox.min[2], BODY_TOP_Z, 0.2);
expect("颈盖顶", lidBox.max[2], 3, 0.15);
expect("颈盖唇底", lidBox.min[2], -3, 0.15);
expect("头高", headBox.max[2] - headBox.min[2], 52, 0.2);
expect("头底", headBox.min[2], 0, 0.05);
if (torsoMesh.volumeMm3 < 40000 || torsoMesh.volumeMm3 > 420000) throw new Error(`机身体积异常 ${torsoMesh.volumeMm3}`);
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
check("侧壁没有充电口", torsoMesh, [SHELL_X0 + 1.5, 0, 16.2], true);
check("左侧壁", torsoMesh, [SHELL_X0 + 1.5, 0, 40], true);
check("侧壁内侧", torsoMesh, [SHELL_X0 + 2.4, 0, 16.2], true);
check("底板没有定位槽", torsoMesh, [BODY_CX, 0, 2.6], true);
check("底板没有插头让位", torsoMesh, [SHELL_X0 + 12.5, 0, 2.6], true);
check("内腔仍是空的", torsoMesh, [BODY_CX, 0, 10], false);
check("底板", torsoMesh, [BODY_CX, 0, 1.5], true);
check("没有底座", torsoMesh, [SHELL_X0 - 4, 0, 6], false);
check("前壁", torsoMesh, [0, 24, 30], true);
const plateMidY = BACK_INNER_Y - PLATE_T / 2;
check("内腔深处", torsoMesh, [0, BACK_INNER_Y + 1, 40], false);
check("顶部开口", torsoMesh, [0, 0, BODY_TOP_Z - 2], false);
check("插槽台阶", torsoMesh, [32, 18, BODY_TOP_Z - 3.8], true);
check("出线口之间留料", plateMesh, [BODY_CX, plateMidY, EXIT_Z], true);
if (Math.abs((exitCenters[0] + exitCenters[1]) / 2 - BODY_CX) > 0.01) throw new Error("两个出线口没有居中");
if (exitCenters[1] - exitCenters[0] <= EXIT_W) throw new Error("两个出线口叠在一起");
check("左出线口", plateMesh, [exitCenters[0], plateMidY, EXIT_Z], false);
check("右出线口", plateMesh, [exitCenters[1], plateMidY, EXIT_Z], false);
check("出线口左右够宽", plateMesh, [exitCenters[0] + 5, plateMidY, EXIT_Z], false);
check("出线口上下到边", plateMesh, [exitCenters[0], plateMidY, EXIT_Z + 5], true);
check("出线口圆角", plateMesh, [exitCenters[0] + EXIT_W / 2 - 0.3, plateMidY, EXIT_Z + EXIT_H / 2 - 0.3], true);
for (const screw of plateScrewCenters) {
  check(`背板${screw.name}过孔`, plateMesh, [screw.x, plateMidY, screw.z], false);
  check(`机身${screw.name}底孔`, torsoMesh, [screw.x, BACK_INNER_Y + 3, screw.z], false);
  check(`背板锁台${screw.name}`, torsoMesh, [screw.x + (screw.x < 0 ? 4 : -4), BACK_INNER_Y + PLATE_TAB_D / 2, screw.z], true);
}
// 后口全宽空出，110 面包板能推进去；原先侧伸压板耳/竖螺丝柱的位置必须是空气。
check("后口左侧无压板耳", torsoMesh, [BB_X0 + 14, BACK_INNER_Y + 4, BB_Z0 + 14], false);
check("后口右侧无压板耳", torsoMesh, [BB_X0 + BB_W - 14, BACK_INNER_Y + 4, BB_Z0 + BB_H - 14], false);
check("后口中部可过板", torsoMesh, [0, BACK_INNER_Y + 4, BB_Z0 + BB_H / 2], false);
check("颈盖螺丝孔左", lidMesh, [servoScrewL[0], 0, 1], false);
check("颈盖螺丝孔右", lidMesh, [servoScrewR[0], 0, 1], false);
check("颈盖螺丝打穿", lidMesh, [servoScrewL[0], 0, 2.9], false);
check("舵机左耳落在实板", lidMesh, [servoScrewL[0], 5, 1.5], true);
check("舵机右耳落在顶板", lidMesh, [servoScrewR[0], 5, 2.2], true);
check("齿轴孔", lidMesh, [0, 0, 1], false);
check("中心连在顶板上", lidMesh, [0, 9, 2.2], true);
check("舵机安装面留耳槽", lidMesh, [servoX, 0, -1.5], false);
check("舵盘锁紧孔", headMesh, [8, 0, 2.7], false);
check("螺丝刀口", headMesh, [0, 0, 51], false);
check("头背开口", headMesh, [0, -22, 26], false);
check("头背边框", headMesh, [29, -22, 26], true);
check("头腔还在", headMesh, [0, 0, 26], false);
const lidAt = (p: number[]) => solidAt(lidMesh, [p[0], p[1], p[2] - LID_Z]);
// 环槽顶面整圈敞开，底圈还连着。正前方扁线口上下都通。耳槽挖掉的那一段底不拿来当连接。
for (let deg = 0; deg < 360; deg += 45) {
  const a = (deg * Math.PI) / 180;
  const x = +(14.5 * Math.cos(a)).toFixed(3);
  const y = +(14.5 * Math.sin(a)).toFixed(3);
  check(`环槽${deg}°顶上通`, lidMesh, [x, y, 1.5], false);
  const inEarPocket = Math.abs(x - servoX) < 17 && Math.abs(y) < 7;
  if (deg === 90) check(`环槽${deg}°扁线口打穿`, lidMesh, [x, y, -2.2], false);
  else if (!inEarPocket) check(`环槽${deg}°底还连着`, lidMesh, [x, y, -2.2], true);
}
for (const [x, y] of lidLockCenters) {
  check(`颈盖锁过孔${x},${y}`, lidMesh, [x, y, 1], false);
  check(`机身锁底孔${x},${y}`, torsoMesh, [x, y, BODY_TOP_Z - 2], false);
  check(`颈盖锁耳${x},${y}`, lidMesh, [x + (x > 0 ? 2.5 : -2.5), y + (y > 0 ? 2.5 : -2.5), 1.5], true);
}
check("舵机耳贴底面", servoMesh, [servoX, 0, -0.2], true);
check("舵机底到耳约18", servoMesh, [servoX, 0, servoBottomZ + 0.5], true);
check("舵机耳下有身", servoMesh, [servoX, 0, -9], true);
check("舵机耳上不是平顶", servoMesh, [servoX + SERVO_BODY_L / 2 - 1, SERVO_BODY_W / 2 - 1, 1.5], false);
check("舵机齿轴凸台", servoMesh, [0, 0, 2], true);
check("舵机齿轴对中", servoMesh, [0, 0, SERVO_HUB_H + 1], true);
check("头扁线口", headMesh, [0, 14.5, 2], false);
check("头扁线口通到腔", headMesh, [0, 14.5, 5], false);
check("头底侧面还连着", headMesh, [14.5, 0, 1.5], true);
check("头舵盘岛没浮空", headMesh, [11, 0, 1.5], true);
check("头底不再是一条宽缝", headMesh, [22, 14, 2], true);
check("摄像头座", headMesh, [-14.3, 18, 39], true);
check("摄像头座是空的", headMesh, [0, 16, 39], false);
check("表情屏座", headMesh, [-21.3, 18, 16], true);
check("表情屏座是空的", headMesh, [0, 18, 16], false);
check("摄像头压块", headPlateMesh, [0, 0, 39], true);
check("表情屏压块", headPlateMesh, [0, 0, 16], true);
for (const b of headBosses) {
  check(`头背板过孔${b.name}`, headPlateMesh, [b.x, -25, b.z], false);
  check(`头背板底孔${b.name}`, headMesh, [b.x, -23, b.z], false);
}
// 插唇取样避开贯穿环槽（r=12..16.5）和锁耳/舵机耳槽。
for (const p of [[20, 10, BODY_TOP_Z - 2], [0, -19, BODY_TOP_Z - 2], [-20, -15, BODY_TOP_Z - 2.8], [28, 0, BODY_TOP_Z - 1.5]] as number[][]) {
  if (solidAt(torsoMesh, p) && lidAt(p)) throw new Error(`机身和颈盖干涉 ${p.join(",")}`);
  if (!lidAt(p)) throw new Error(`颈盖插唇缺失 ${p.join(",")}`);
  if (solidAt(torsoMesh, p)) throw new Error(`插槽未掏空 ${p.join(",")}`);
}
if (lidAt([34, 0, BODY_TOP_Z - 0.1]) || !solidAt(torsoMesh, [34, 0, BODY_TOP_Z - 0.1])) throw new Error("颈盖外沿不该埋进机身顶面");
if (!lidAt([-19.4, 4, BODY_TOP_Z + 1]) || solidAt(torsoMesh, [-19.4, 4, BODY_TOP_Z + 1])) throw new Error("舵机耳朵上方的盖板不对");

function airAt(p: Pt): boolean {
  if (solidAt(torsoMesh, p)) return false;
  if (solidAt(plateMesh, p)) return false;
  if (solidAt(lidMesh, [p[0], p[1], p[2] - LID_Z])) return false;
  if (solidAt(headMesh, [p[0], p[1], p[2] - HEAD_Z])) return false;
  if (solidAt(headPlateMesh, [p[0], p[1], p[2] - HEAD_Z])) return false;
  if (solidAt(breadboardMesh, p)) return false;
  if (solidAt(espMesh, p)) return false;
  if (solidAt(screwMesh, p)) return false;
  if (solidAt(servoMesh, [p[0], p[1], p[2] - LID_Z])) return false;
  return true;
}
const bbMidY = (BB_BACK + BB_FRONT) / 2;
const bbMidZ = BB_Z0 + BB_H / 2;
check("面包板本体", breadboardMesh, [0, bbMidY, bbMidZ], true);
check("面包板没有安装孔", breadboardMesh, [20, bbMidY, bbMidZ], true);
check("面包板让开机身", torsoMesh, [0, bbMidY, bbMidZ], false);
check("孔面朝后", breadboardMesh, [0, BB_BACK + 1, bbMidZ], true);
check("面包板是站着的", breadboardMesh, [0, bbMidY, BB_Z0 + BB_H - 2], true);
check("ESP32竖在板中", espMesh, [0, BB_BACK - 1, ESP_Z0 + ESP_H / 2], true);
check("ESP32没有躺平", espMesh, [0, BB_BACK - 1, ESP_Z0 + ESP_H - 1], true);
check("ESP32插在孔面", breadboardMesh, [0, BB_BACK + 0.1, bbMidZ], true);
check("托台", torsoMesh, [0, (BB_BACK + BB_FRONT) / 2, 3.3], true);
for (const c of clampCenters) {
  check(`前挡${c.name}`, torsoMesh, [c.x + (c.x > 0 ? 8 : -8), STOP_Y, c.z], true);
  check(`螺丝头在板外${c.name}`, screwMesh, [c.x, SCREW_HEAD_Y + 0.6, c.z], true);
  check(`螺丝顶住板${c.name}`, screwMesh, [c.x, SCREW_TIP_Y - 0.4, c.z], true);
  check(`板被螺丝顶住${c.name}`, breadboardMesh, [c.x, BB_BACK + 0.5, c.z], true);
  check(`背后能拧到${c.name}`, plateMesh, [c.x, plateMidY, c.z], false);
}
if (Math.abs(SCREW_TIP_Y - SCREW_HEAD_Y - SCREW_TOTAL) > 0.01) throw new Error("夹紧螺丝长度对不上");
if (BB_W !== 110 || BB_H !== 85 || BB_T !== 12) throw new Error("面包板尺寸不是 110×85×12");
if (ESP_H !== 25 || ESP_W !== 25) throw new Error("ESP32 竖板不是 25 mm");
if (BB_Z0 + BB_H >= CAVITY_TOP_Z) throw new Error("站着的面包板顶到腔顶");
if (BB_Z0 < FLOOR_Z) throw new Error("面包板扎进底板");
if (BB_Z0 + BB_H > LID_Z - SERVO_BOTTOM_TO_EAR - 1) throw new Error("面包板顶进舵机");
for (const p of [
  [servoX, -4, LID_Z - SERVO_BOTTOM_TO_EAR + 1],
  [servoX, 0, LID_Z - 9],
  [0, -4, LID_Z - 9],
] as number[][]) {
  if (solidAt(breadboardMesh, p)) throw new Error(`舵机和面包板干涉 ${p.join(",")}`);
}
if (BB_BACK < BACK_INNER_Y) throw new Error("面包板穿出后口");
if (!(SCREW_SHANK > 0.5)) throw new Error("夹紧螺杆太短");
const loomPoints: [string, Pt[]][] = [
  ["头束", headLoomPoints],
  ["电源束", powerLoomPoints],
  ["舵机束", servoLoomPoints],
];
for (const [label, pts] of loomPoints) {
  for (const p of pts) {
    if (!airAt(p)) throw new Error(`${label} 穿进实体 ${p.join(",")}`);
  }
}

const bed = (mesh: EvaluatedBody) => shift(mesh.positions, [0, 0, -bbox(mesh.positions).min[2]]);
const torsoPrint = bed(torsoMesh);
const plateTurned = swapYZ(plateMesh.positions);
const plateFlat = shift(plateTurned, [0, 0, -bbox(plateTurned).min[2]]);
const lidPrint = bed(lidMesh);
const headPrint = bed(headMesh);
const headPlateTurned = swapYZ(headPlateMesh.positions);
const headPlateFlat = shift(headPlateTurned, [0, 0, -bbox(headPlateTurned).min[2]]);
const place = (pos: number[], x: number) => {
  const b = bbox(pos);
  return shift(pos, [x - b.min[0], -b.min[1], 0]);
};
const torsoLaid = place(torsoPrint, 0);
const plateLaid = place(plateFlat, bbox(torsoLaid).max[0] + 12);
const lidLaid = place(lidPrint, bbox(plateLaid).max[0] + 12);
const headLaid = place(headPrint, bbox(lidLaid).max[0] + 12);
const headPlateLaid = place(headPlateFlat, bbox(headLaid).max[0] + 12);
const plugPrint = bed(plugMesh);
const plugLaid = place(plugPrint, bbox(headPlateLaid).max[0] + 12);

fs.mkdirSync(PRINT_DIR, { recursive: true });
writeBinaryStl(path.join(PRINT_DIR, "机身.stl"), torsoPrint, torsoMesh.indices);
writeBinaryStl(path.join(PRINT_DIR, "背板.stl"), plateFlat, plateMesh.indices);
writeBinaryStl(path.join(PRINT_DIR, "颈盖.stl"), lidPrint, lidMesh.indices);
writeBinaryStl(path.join(PRINT_DIR, "头.stl"), headPrint, headMesh.indices);
writeBinaryStl(path.join(PRINT_DIR, "头背板.stl"), headPlateFlat, headPlateMesh.indices);
writeBinaryStl(path.join(PRINT_DIR, "顶塞.stl"), plugPrint, plugMesh.indices);
write3mf(path.join(PRINT_DIR, "简易机器人.3mf"), [
  { name: "机身", pos: explode(torsoLaid, torsoMesh.indices) },
  { name: "背板", pos: explode(plateLaid, plateMesh.indices) },
  { name: "颈盖", pos: explode(lidLaid, lidMesh.indices) },
  { name: "头", pos: explode(headLaid, headMesh.indices) },
  { name: "头背板", pos: explode(headPlateLaid, headPlateMesh.indices) },
  { name: "顶塞", pos: explode(plugLaid, plugMesh.indices) },
]);

const cfg = "默认";
const torsoPath = "feudal3d:机身";
const platePath = "feudal3d:背板";
const lidPath = "feudal3d:颈盖";
const headPath = "feudal3d:头";
const headPlatePath = "feudal3d:头背板";
const headLoomPath = "feudal3d:头束";
const powerLoomPath = "feudal3d:电源束";
const servoLoomPath = "feudal3d:舵机束";
const servoPath = "feudal3d:MG90S";
const row = (body: NativeBody) => ({ bodies: 1, nativeBodies: [body] });
const project = {
  format: "feudal3d-assembly-2",
  name: "简易机器人",
  sourcePath: PROJECT_PATH,
  configuration: cfg,
  capturedAt: new Date().toISOString(),
  components: [
    component("机身-1", torsoPath, 0, true),
    component("背板-1", platePath, 0, true),
    component("颈盖-1", lidPath, LID_Z, true),
    { ...component("MG90S-1", servoPath, LID_Z, true), parentId: "颈盖-1" },
    component("头-1", headPath, HEAD_Z, false),
    { ...component("头背板-1", headPlatePath, HEAD_Z, false), parentId: "头-1" },
    component("头束", headLoomPath, 0, true),
    component("电源束", powerLoomPath, 0, true),
    component("舵机束", servoLoomPath, 0, true),
    component("面包板", "feudal3d:面包板", 0, true),
    component("ESP32", "feudal3d:ESP32", 0, true),
    component("夹紧螺丝", "feudal3d:夹紧螺丝", 0, true),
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
          parametersSI: [0, 0, HEAD_Z / 1000, 0, 0, 1],
          bodyIndex: 0,
          faceId: 0,
        },
        {
          componentId: "头-1",
          type: "face",
          reportedType: 2,
          surfaceType: 4001,
          parametersFrame: "world",
          parametersSI: [0, 0, HEAD_Z / 1000, 0, 0, -1],
          bodyIndex: 0,
          faceId: 0,
        },
      ],
    },
  ],
  warnings: [],
  parts: {
    [`${torsoPath}|${cfg}`]: row(torso),
    [`${platePath}|${cfg}`]: row(backPlate),
    [`${lidPath}|${cfg}`]: row(lid),
    [`${headPath}|${cfg}`]: row(head),
    [`${headPlatePath}|${cfg}`]: row(headPlate),
    [`${headLoomPath}|${cfg}`]: row(headLoom),
    [`${powerLoomPath}|${cfg}`]: row(powerLoom),
    [`${servoLoomPath}|${cfg}`]: row(servoLoom),
    [`${servoPath}|${cfg}`]: row(servo),
    [`feudal3d:面包板|${cfg}`]: row(breadboard),
    [`feudal3d:ESP32|${cfg}`]: row(esp32),
    [`feudal3d:夹紧螺丝|${cfg}`]: row(clampScrews),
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
    plate: Math.round(plateMesh.volumeMm3),
    lid: Math.round(lidMesh.volumeMm3),
    head: Math.round(headMesh.volumeMm3),
  },
  bboxMm: {
    torso: torsoBox.min.map(fmt).join(",") + " → " + torsoBox.max.map(fmt).join(","),
    plate: plateBox.min.map(fmt).join(",") + " → " + plateBox.max.map(fmt).join(","),
    lid: lidBox.min.map(fmt).join(",") + " → " + lidBox.max.map(fmt).join(","),
    head: headBox.min.map(fmt).join(",") + " → " + headBox.max.map(fmt).join(","),
  },
  triangles: {
    torso: torsoMesh.indices.length / 3,
    lid: lidMesh.indices.length / 3,
    head: headMesh.indices.length / 3,
  },
}, null, 2));
