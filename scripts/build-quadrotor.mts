// X 型四旋翼 → Feudal3D 装配（.f3d.json）
// 3 寸简化：电机对角线约 140 mm。机架固定，1404 电机与三叶桨各 4 个实例。
// 零件局部坐标，Y 向上。默认写到 models/四旋翼/四旋翼.f3d.json，也可传入别的路径。
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Module from "manifold-3d";
import type { NativeBody, NativeOperation } from "../src/feudal3dNative.ts";
import { evaluateNativeBody } from "../src/feudal3dSolidKernel.ts";

const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
const r6 = (v: number) => +v.toFixed(5);

const PRINT = "#d5dbe3";
const ELECTRONIC = "#2f6cb5";
const PROP_COLOR = "#323844";

const PLATE = 40;
const PLATE_T = 5;
const ARM_R0 = 10;
const MOTOR_R = 70;
const ARM_W = 8;
const ARM_H = 3.5;
const ARM_Y = 1;
const MOTOR_Y = 6.2;
const PROP_Y = 19.2;

function rectLoop(cx: number, cy: number, w: number, h: number): number[][] {
  const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2;
  return [[r6(x0), r6(y0)], [r6(x1), r6(y0)], [r6(x1), r6(y1)], [r6(x0), r6(y1)]];
}

function circleLoop(cx: number, cy: number, r: number, n = 48): number[][] {
  const pts: number[][] = [];
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n;
    pts.push([r6(cx + r * Math.cos(t)), r6(cy + r * Math.sin(t))]);
  }
  return pts;
}

function boxOp(
  id: string, name: string,
  cx: number, cy: number, cz: number,
  axis: number[], depth: number, width: number, height: number,
  type: "addBox" | "cutBox" = "addBox",
): NativeOperation {
  const ax = axis[0], ay = axis[1], az = axis[2];
  return {
    id, name, type,
    origin: [r6(cx - ax * depth / 2), r6(cy - ay * depth / 2), r6(cz - az * depth / 2)],
    axis, depth, diameter: 0, width, height,
  };
}

function cylOp(
  id: string, name: string,
  ox: number, oy: number, oz: number,
  axis: number[], depth: number, diameter: number,
  type: "addCylinder" | "cutCylinder" = "addCylinder",
): NativeOperation {
  return { id, name, type, origin: [r6(ox), r6(oy), r6(oz)], axis, depth, diameter, width: 0, height: 0 };
}

const arms = [0, 1, 2, 3].map((i) => {
  const theta = Math.PI / 4 + (i * Math.PI) / 2;
  return {
    i,
    theta,
    x: Math.cos(theta),
    z: Math.sin(theta),
  };
});

const frameOps: NativeOperation[] = [
  boxOp("deck", "上盖", 0, PLATE_T + 1.2, 0, Y, 2.4, 26, 26),
];

for (const arm of arms) {
  const reach = MOTOR_R - ARM_R0 + 8;
  frameOps.push({
    id: `arm-${arm.i}`,
    name: `机臂 ${arm.i + 1}`,
    type: "addBox",
    origin: [r6(arm.x * ARM_R0), ARM_Y, r6(arm.z * ARM_R0)],
    axis: [r6(arm.x), 0, r6(arm.z)],
    depth: reach,
    diameter: 0,
    width: ARM_W,
    height: ARM_H,
  });
  frameOps.push(cylOp(
    `pad-${arm.i}`, `电机座 ${arm.i + 1}`,
    arm.x * MOTOR_R, 3.6, arm.z * MOTOR_R, Y, 2.6, 18,
  ));
  frameOps.push(cylOp(
    `leg-${arm.i}`, `支腿 ${arm.i + 1}`,
    arm.x * 18, -12, arm.z * 18, Y, 13, 3.5,
  ));
}

const skidX = 18 * Math.SQRT1_2;
frameOps.push(
  cylOp("skid-l", "左滑橇", -skidX, -11.2, -26, Z, 52, 3.2),
  cylOp("skid-r", "右滑橇", skidX, -11.2, -26, Z, 52, 3.2),
);

const frame: NativeBody = {
  type: "extrusion",
  name: "中心板",
  color: PRINT,
  origin: [0, 0, 0],
  x: X, y: Z, axis: Y,
  depth: PLATE_T,
  loops: [rectLoop(0, 0, PLATE, PLATE)],
  operations: frameOps,
};

function boxBody(
  name: string, color: string,
  origin: number[], axis: number[], sketchX: number[], sketchY: number[],
  depth: number, width: number, height: number,
): NativeBody {
  return {
    type: "extrusion", name, color, origin, x: sketchX, y: sketchY, axis, depth,
    loops: [rectLoop(0, 0, width, height)],
  };
}

const battery = boxBody("电池", ELECTRONIC, [0, -11.2, 0], Y, X, Z, 11, 32, 18);
const camera = boxBody("机头相机", ELECTRONIC, [20.2, 4, 0], X, Y, Z, 12, 8, 8);

const motor: NativeBody = {
  type: "extrusion",
  name: "电机定子",
  color: ELECTRONIC,
  origin: [0, 0, 0],
  x: X, y: Z, axis: Y,
  depth: 10,
  loops: [circleLoop(0, 0, 7)],
  operations: [
    cylOp("bell", "电机钟罩", 0, 6, 0, Y, 5, 16),
    cylOp("shaft", "电机轴", 0, 10.5, 0, Y, 4, 2.4),
  ],
};

const propBlades: NativeOperation[] = [0, 1, 2].map((b) => {
  const a = (b * 2 * Math.PI) / 3;
  return {
    id: `blade-${b}`,
    name: `桨叶 ${b + 1}`,
    type: "addBox" as const,
    origin: [r6(Math.cos(a) * 4), 0.3, r6(Math.sin(a) * 4)],
    axis: [r6(Math.cos(a)), 0, r6(Math.sin(a))],
    depth: 34,
    diameter: 0,
    width: 7,
    height: 1.4,
  };
});

const prop: NativeBody = {
  type: "extrusion",
  name: "桨毂",
  color: PROP_COLOR,
  origin: [0, 0, 0],
  x: X, y: Z, axis: Y,
  depth: 2.5,
  loops: [circleLoop(0, 0, 4)],
  operations: propBlades,
};

type Catalog = Record<string, NativeBody[]>;
const catalog: Catalog = { 机架: [frame, battery, camera], 电机: [motor], 螺旋桨: [prop] };

type Instance = {
  id: string;
  name: string;
  key: string;
  fixed: boolean;
  pivot: [number, number, number];
  yaw: number;
};

const instances: Instance[] = [
  { id: "机架-1", name: "机架-1", key: "机架", fixed: true, pivot: [0, 0, 0], yaw: 0 },
];
for (const arm of arms) {
  const x = r6(arm.x * MOTOR_R);
  const z = r6(arm.z * MOTOR_R);
  instances.push({
    id: `电机-${arm.i + 1}`,
    name: `电机-${arm.i + 1}`,
    key: "电机",
    fixed: false,
    pivot: [x, MOTOR_Y, z],
    yaw: 0,
  });
  instances.push({
    id: `螺旋桨-${arm.i + 1}`,
    name: `螺旋桨-${arm.i + 1}`,
    key: "螺旋桨",
    fixed: false,
    pivot: [x, PROP_Y, z],
    yaw: arm.i % 2 === 0 ? 0 : Math.PI / 3,
  });
}

function transformSI(pivot: [number, number, number], yaw: number): number[] {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [r6(c), 0, r6(-s), 0, 1, 0, r6(s), 0, r6(c), pivot[0] / 1000, pivot[1] / 1000, pivot[2] / 1000, 1];
}

const kernel = await (Module as any)();
kernel.setup();
const configuration = "默认";
const evaluated = new Map<string, NativeBody[]>();
for (const [key, bodies] of Object.entries(catalog)) {
  evaluated.set(key, bodies.map((body) => {
    const mesh = evaluateNativeBody(kernel, body);
    console.log(`${key} / ${body.name}  体积 ${mesh.volumeMm3.toFixed(1)} mm³  三角形 ${mesh.indices.length / 3}`);
    return { ...body, evaluated: mesh };
  }));
}

const components = instances.map((part) => {
  const path = `feudal3d:${part.key}`;
  return {
    id: part.id,
    parentId: "",
    name: part.name,
    path,
    configuration,
    assembly: false,
    suppressed: false,
    hidden: false,
    fixed: part.fixed,
    transformSI: transformSI(part.pivot, part.yaw),
  };
});

const parts: Record<string, { nativeBodies: NativeBody[] }> = {};
for (const [key, bodies] of evaluated) {
  parts[`feudal3d:${key}|${configuration}`] = { nativeBodies: bodies };
}

const snapshot = {
  format: "feudal3d-assembly-2",
  name: "四旋翼",
  sourcePath: "feudal3d://local",
  configuration,
  capturedAt: new Date().toISOString(),
  components,
  mates: [],
  warnings: [],
  parts,
};

const defaultOut = resolve(dirname(fileURLToPath(import.meta.url)), "../models/四旋翼/四旋翼.f3d.json");
const outs = process.argv.slice(2);
const targets = outs.length ? outs : [defaultOut];
for (const out of targets) {
  snapshot.sourcePath = resolve(out);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(snapshot));
  console.log(`已写入 ${out}`);
}

const bomPath = resolve(dirname(defaultOut), "四旋翼物料清单.xlsx");
await writeBom(bomPath);
console.log(`已写入 ${bomPath}`);

async function writeBom(outPath: string) {
  const require = createRequire(resolve(dirname(fileURLToPath(import.meta.url)), "../package.json"));
  const ExcelJS = require("exceljs");
  const wb = new ExcelJS.Workbook();
  wb.creator = "rl-aircraft";

  const buy = wb.addWorksheet("要买");
  buy.columns = [
    { header: "序号", key: "n", width: 8 },
    { header: "名称", key: "name", width: 22 },
    { header: "规格", key: "spec", width: 52 },
    { header: "数量", key: "qty", width: 10 },
    { header: "淘宝搜索", key: "q", width: 36 },
    { header: "备注", key: "note", width: 42 },
  ];
  buy.addRows([
    ["1", "无刷电机", "1404，3800–4500KV，支持 4S，安装孔 9×9 或 12×12", "4", "1404 无刷电机 4500KV 4S", "比 2205 小一号，四只一起买"],
    ["2", "飞塔（飞控+电调）", "孔距 20×20 mm。F411 或 F405，加四合一 20–30A，支持 3–4S", "1", "F411 20x20 25A 四合一飞塔", "买这一套即可，不要再单独买 30.5 的 45A 电调"],
    ["3", "螺旋桨", "3 寸三叶，正桨反桨都要", "8", "3寸 三叶 正反桨", "一套飞行用 4 只，再备 4 只。不要打印"],
    ["4", "电池", "4S 450–650mAh，放电 ≥75C，插头 XT30", "2", "4S 650mAh XT30 75C", "3 寸用 XT30，不用 XT60"],
    ["5", "接收机", "ExpressLRS 2.4 GHz", "1", "ExpressLRS 2.4 接收机", "飞塔已经焊了接收机就不用再买"],
    ["6", "充电器", "4S 平衡充，输出 XT30", "1", "4S 平衡充 XT30", ""],
    ["7", "螺丝", "M2×6 杯头", "20", "M2x6 杯头螺丝", "1404 用 M2，不是 M3"],
    ["8", "铜柱", "M2 铜螺柱", "1 套", "M2 铜柱 飞控", "用来叠 20×20 飞塔"],
    ["9", "电池绑带", "宽 10 mm", "2", "10mm 电池绑带", ""],
    ["10", "插头和线", "XT30 公头 + 18AWG 硅胶线", "1 套", "XT30 公头 18AWG", "电调和电池之间用"],
  ]);

  const maybe = wb.addWorksheet("看自己有没有再买");
  maybe.columns = [
    { header: "名称", key: "name", width: 22 },
    { header: "什么时候才买", key: "when", width: 56 },
  ];
  maybe.addRows([
    ["遥控器", "没有 ExpressLRS 2.4 GHz 遥控器时再买"],
    ["电解电容", "电调电源脚旁边没焊电容时再买，35V 220–470µF"],
    ["摄像头和图传", "先飞通再加，不进这一轮"],
    ["眼镜", "有图传之后再买"],
  ]);

  const print = wb.addWorksheet("自己打印");
  print.columns = [
    { header: "零件", key: "part", width: 16 },
    { header: "数量", key: "qty", width: 10 },
    { header: "材料", key: "mat", width: 14 },
    { header: "大约尺寸", key: "size", width: 28 },
    { header: "说明", key: "note", width: 48 },
  ];
  print.addRows([
    ["机架", "1", "PETG", "约 160×160×28 mm", "中心板、机臂、电机座、起落架。布局模型，安装孔还没开"],
    ["螺旋桨", "0", "—", "—", "买成品，不要打印"],
  ]);

  const note = wb.addWorksheet("说明");
  note.columns = [{ header: "说明", key: "t", width: 88 }];
  note.addRows([
    ["这一架是 3 寸四旋翼，四个电机中心的对角线大约 140 mm。上一版是 5 寸、对角线 250 mm，电机和电调都更贵。"],
    ["浅灰是打印的机架，蓝色是电机、电池和机头相机，深色是买来的桨。机臂大约 8×3.5 mm，电机座是 Ø18 的圆台，没有 9×9 孔，只能看布局，不能直接装去飞。"],
    ["购物车里如果还有 2205 电机或 Skystars 45A 电调，和这一架对不上，删掉再按「要买」那一页搜索。"],
  ]);

  for (const sheet of [buy, maybe, print, note]) {
    const head = sheet.getRow(1);
    head.font = { bold: true, color: { argb: "FFFFFFFF" } };
    head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2F6CB5" } };
    head.alignment = { vertical: "middle" };
    sheet.eachRow((row) => {
      row.alignment = { vertical: "middle", wrapText: true };
    });
    head.alignment = { vertical: "middle", wrapText: true };
  }

  mkdirSync(dirname(outPath), { recursive: true });
  await wb.xlsx.writeFile(outPath);
}
