// X 型四旋翼 → Feudal3D 装配（.f3d.json）
// 250 级简化：机架（中心板 + 四臂 + 电池 + 起落架）固定，电机与双叶桨各 4 个实例。
// 零件局部坐标，Y 向上。默认写到 models/四旋翼/四旋翼.f3d.json，也可传入别的路径。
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

const PLATE = 68;
const PLATE_T = 8;
const ARM_R0 = 16;
const MOTOR_R = 125;
const ARM_W = 14;
const ARM_H = 5;
const ARM_Y = 1.6;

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
  boxOp("deck", "上盖", 0, PLATE_T + 1, 0, Y, 6, 48, 48),
];

for (const arm of arms) {
  const reach = MOTOR_R - ARM_R0 + 14;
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
    arm.x * MOTOR_R, 5.2, arm.z * MOTOR_R, Y, 4, 30,
  ));
  frameOps.push(cylOp(
    `leg-${arm.i}`, `支腿 ${arm.i + 1}`,
    arm.x * 34, -20, arm.z * 34, Y, 22, 5,
  ));
}

frameOps.push(
  cylOp("skid-l", "左滑橇", -34 * Math.SQRT1_2, -18, -42, Z, 84, 4.5),
  cylOp("skid-r", "右滑橇", 34 * Math.SQRT1_2, -18, -42, Z, 84, 4.5),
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

const battery = boxBody("电池", ELECTRONIC, [0, -16.2, 0], Y, X, Z, 16, 40, 26);
const camera = boxBody("机头相机", ELECTRONIC, [34.4, 5, 0], X, Y, Z, 22, 18, 12);

const motor: NativeBody = {
  type: "extrusion",
  name: "电机定子",
  color: ELECTRONIC,
  origin: [0, 0, 0],
  x: X, y: Z, axis: Y,
  depth: 14,
  loops: [circleLoop(0, 0, 11)],
  operations: [
    cylOp("bell", "电机钟罩", 0, 9, 0, Y, 7, 23),
    cylOp("shaft", "电机轴", 0, 15, 0, Y, 7, 3.2),
  ],
};

const prop: NativeBody = {
  type: "extrusion",
  name: "桨毂",
  color: PROP_COLOR,
  origin: [0, 0, 0],
  x: X, y: Z, axis: Y,
  depth: 3,
  loops: [circleLoop(0, 0, 6)],
  operations: [
    {
      id: "blade",
      name: "双叶桨",
      type: "addBox",
      origin: [-58, 0.5, 0],
      axis: X,
      depth: 116,
      diameter: 0,
      width: 11,
      height: 1.8,
    },
  ],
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
    pivot: [x, 8.2, z],
    yaw: 0,
  });
  instances.push({
    id: `螺旋桨-${arm.i + 1}`,
    name: `螺旋桨-${arm.i + 1}`,
    key: "螺旋桨",
    fixed: false,
    pivot: [x, 22.4, z],
    yaw: arm.i % 2 === 0 ? 0 : Math.PI / 2,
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
