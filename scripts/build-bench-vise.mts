// 台虎钳整机 → Feudal3D 装配（.f3d.json）
// 尺寸参考：常见木工台虎钳丝杆 T16×220 + Ø100 手轮（行程约 140），整机按小型台虎钳比例简化。
// 零件：固定钳体（固定）/ 活动钳口 / 丝杆 / 手轮 / 手柄 / 导杆×2（焊在钳体上，不单独出件）
// 用法：npx tsx scripts/build-bench-vise.mts <输出.f3d.json> [更多副本...]
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Module from "manifold-3d";
import type { NativeBody, NativeOperation } from "../src/feudal3dNative.ts";
import { evaluateNativeBody } from "../src/feudal3dSolidKernel.ts";
import { writeBinarySTL } from "./feudal3d-stl.mts";

const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
const r6 = (v: number) => +v.toFixed(5);

// —— 主要尺寸（mm）——
const JAW_W = 80;          // 钳口宽
const JAW_H = 42;          // 钳口高（从底座顶面起）
const JAW_T = 22;          // 钳口厚
const BASE_L = 170;        // 底座长
const BASE_W = 72;         // 底座宽
const BASE_H = 18;         // 底座高
const OPEN = 48;           // 保存姿态开口
const SCREW_D = 16;
const SCREW_L = 200;
const NUT_CLR = 16.5;
const GUIDE_D = 12;
const GUIDE_CLR = 12.5;
const HW_OD = 100;         // 手轮外径
const HW_T = 10;
const HW_HUB = 28;
const BAR_D = 10;
const BAR_L = 140;
const SCREW_Y = BASE_H + 22; // 丝杆轴心高度
const GUIDE_Y = BASE_H + 10;
const GUIDE_Z = 26;

const FIXED_FACE = 0;                    // 固定钳口工作面 x
const MOVING_FACE = OPEN;                // 活动钳口工作面 x
const BASE_X0 = -JAW_T;                  // 底座起点（含固定钳口）
const BASE_X1 = BASE_X0 + BASE_L;
const SCREW_X0 = -55;                    // 丝杆后端（手轮侧）
const HW_X = SCREW_X0 - HW_T / 2;

function rectLoop(cx: number, cy: number, w: number, h: number): number[][] {
  const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2;
  return [
    [r6(x0), r6(y0)],
    [r6(x1), r6(y0)],
    [r6(x1), r6(y1)],
    [r6(x0), r6(y1)],
  ];
}

function circleLoop(cx: number, cy: number, r: number, n = 48): number[][] {
  const pts: number[][] = [];
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n;
    pts.push([r6(cx + r * Math.cos(t)), r6(cy + r * Math.sin(t))]);
  }
  return pts;
}

/** origin = 盒子中心；内部换算成内核要求的“底面中心” */
function boxOp(
  id: string, name: string,
  cx: number, cy: number, cz: number,
  axis: number[], depth: number, width: number, height: number,
  type: "addBox" | "cutBox" = "addBox",
): NativeOperation {
  const ax = axis[0], ay = axis[1], az = axis[2];
  const ox = cx - ax * depth / 2;
  const oy = cy - ay * depth / 2;
  const oz = cz - az * depth / 2;
  return { id, name, type, origin: [ox, oy, oz], axis, depth, diameter: 0, width, height };
}

/** origin 传入轴线起点（不是中心），与内核一致 */
function cylOp(
  id: string, name: string,
  ox: number, oy: number, oz: number,
  axis: number[], depth: number, diameter: number,
  type: "addCylinder" | "cutCylinder" = "addCylinder",
): NativeOperation {
  return { id, name, type, origin: [ox, oy, oz], axis, depth, diameter, width: 0, height: 0 };
}

// —— 固定钳体 ——
// 底座：在 XY 平面画轮廓，沿 Z 挤出宽度？更直观：底座在 XZ 画，沿 Y 挤出。
const bodyOps: NativeOperation[] = [
  // 固定钳口立板（工作面朝 +X）
  boxOp("fixed-jaw", `固定钳口 ${JAW_W}×${JAW_H}×${JAW_T}`,
    -JAW_T / 2, BASE_H + JAW_H / 2, 0, Z, JAW_W, JAW_T, JAW_H),
  // 钳口上唇
  boxOp("fixed-lip", "固定钳口唇",
    -4, BASE_H + JAW_H + 3, 0, Z, JAW_W, 8, 6),
  // 后轴承座
  boxOp("bearing", "丝杆轴承座",
    -JAW_T - 18, SCREW_Y, 0, Z, 36, 28, 32),
  // 两侧导杆（焊在钳体）
  cylOp("guide-l", `导杆 Ø${GUIDE_D} 左`,
    FIXED_FACE - 2, GUIDE_Y, -GUIDE_Z, X, BASE_L - 30, GUIDE_D),
  cylOp("guide-r", `导杆 Ø${GUIDE_D} 右`,
    FIXED_FACE - 2, GUIDE_Y, GUIDE_Z, X, BASE_L - 30, GUIDE_D),
  // 丝杆通孔
  cylOp("screw-bore", `丝杆孔 Ø${NUT_CLR}`,
    SCREW_X0 - 5, SCREW_Y, 0, X, SCREW_L + 20, NUT_CLR, "cutCylinder"),
];

const fixedBody: NativeBody = {
  type: "extrusion",
  name: "固定钳体底座",
  origin: [BASE_X0, 0, 0],
  x: X, y: Z, axis: Y,
  depth: BASE_H,
  loops: [rectLoop(BASE_L / 2, 0, BASE_L, BASE_W)],
  operations: bodyOps,
};

// —— 活动钳口（局部坐标：钳口工作面在 x=0，朝 -X；装到装配时平移到 OPEN）——
const movingOps: NativeOperation[] = [
  // 底部滑块
  boxOp("slider", "滑块",
    JAW_T / 2 + 8, BASE_H / 2, 0, Z, BASE_W - 4, JAW_T + 16, BASE_H - 1),
  // 螺母凸台
  boxOp("nut-boss", "螺母凸台",
    JAW_T / 2 + 10, SCREW_Y, 0, Z, 34, 28, 30),
  // 上唇
  boxOp("mov-lip", "活动钳口唇",
    4, BASE_H + JAW_H + 3, 0, Z, JAW_W, 8, 6),
  // 丝杆孔
  cylOp("nut-hole", `螺母孔 Ø${NUT_CLR}`,
    -5, SCREW_Y, 0, X, JAW_T + 40, NUT_CLR, "cutCylinder"),
  // 导杆孔
  cylOp("gh-l", `导杆孔左 Ø${GUIDE_CLR}`,
    -5, GUIDE_Y, -GUIDE_Z, X, JAW_T + 40, GUIDE_CLR, "cutCylinder"),
  cylOp("gh-r", `导杆孔右 Ø${GUIDE_CLR}`,
    -5, GUIDE_Y, GUIDE_Z, X, JAW_T + 40, GUIDE_CLR, "cutCylinder"),
];

const movingJaw: NativeBody = {
  type: "extrusion",
  name: "活动钳口立板",
  origin: [0, BASE_H, 0],
  x: X, y: Z, axis: Y,
  depth: JAW_H,
  loops: [rectLoop(JAW_T / 2, 0, JAW_T, JAW_W)],
  operations: movingOps,
};

// —— 丝杆（局部：轴心过原点，沿 X）——
const screwOps: NativeOperation[] = [
  cylOp("collar", "轴肩 Ø22",
    8, 0, 0, X, 8, 22),
  boxOp("flat", "手轮扁位",
    0, 0, 0, X, 18, 12, 16),
];
const screwBody: NativeBody = {
  type: "extrusion",
  name: `丝杆 Ø${SCREW_D}×${SCREW_L}`,
  origin: [0, 0, 0],
  x: Y, y: Z, axis: X,
  depth: SCREW_L,
  loops: [circleLoop(0, 0, SCREW_D / 2)],
  operations: screwOps,
};

// —— 手轮（局部：盘面在 YZ，中心原点，厚度沿 X）——
const hwOps: NativeOperation[] = [
  cylOp("hub", `轮毂 Ø${HW_HUB}`,
    -2, 0, 0, X, HW_T + 8, HW_HUB),
  // 三只把手球座（简化为凸台圆柱）
  ...[0, 1, 2].map((i) => {
    const a = (2 * Math.PI * i) / 3 + Math.PI / 6;
    const r = HW_OD / 2 - 8;
    return cylOp(`knob-${i}`, `手轮钮座 ${i + 1}`,
      HW_T / 2 - 1, r6(r * Math.cos(a)), r6(r * Math.sin(a)), X, 12, 14);
  }),
  cylOp("bore", `手轮孔 Ø${SCREW_D + 0.3}`,
    -6, 0, 0, X, HW_T + 20, SCREW_D + 0.3, "cutCylinder"),
  cylOp("bar-hole", `手柄孔 Ø${BAR_D + 0.4}`,
    HW_T / 2, 0, -BAR_L / 2 - 2, Z, BAR_L + 4, BAR_D + 0.4, "cutCylinder"),
];
const handwheel: NativeBody = {
  type: "extrusion",
  name: `手轮 Ø${HW_OD}`,
  origin: [-HW_T / 2, 0, 0],
  x: Y, y: Z, axis: X,
  depth: HW_T,
  loops: [circleLoop(0, 0, HW_OD / 2)],
  operations: hwOps,
};

// —— 手柄（局部：沿 Z，中心原点）——
const handle: NativeBody = {
  type: "extrusion",
  name: `手柄 Ø${BAR_D}×${BAR_L}`,
  origin: [0, 0, -BAR_L / 2],
  x: X, y: Y, axis: Z,
  depth: BAR_L,
  loops: [circleLoop(0, 0, BAR_D / 2)],
  operations: [
    cylOp("ball-a", "端球 A", 0, 0, -BAR_L / 2 - 3, Z, 16, 18),
    cylOp("ball-b", "端球 B", 0, 0, BAR_L / 2 - 13, Z, 16, 18),
  ],
};

type PartSpec = {
  id: string;
  name: string;
  fixed: boolean;
  /** 零件原点在装配世界坐标（mm） */
  pivot: [number, number, number];
  bodies: NativeBody[];
};

const parts: PartSpec[] = [
  { id: "固定钳体-1", name: "固定钳体-1", fixed: true, pivot: [0, 0, 0], bodies: [fixedBody] },
  { id: "活动钳口-1", name: "活动钳口-1", fixed: false, pivot: [MOVING_FACE, 0, 0], bodies: [movingJaw] },
  { id: "丝杆-1", name: "丝杆-1", fixed: false, pivot: [SCREW_X0, SCREW_Y, 0], bodies: [screwBody] },
  { id: "手轮-1", name: "手轮-1", fixed: false, pivot: [HW_X, SCREW_Y, 0], bodies: [handwheel] },
  { id: "手柄-1", name: "手柄-1", fixed: false, pivot: [HW_X, SCREW_Y, 0], bodies: [handle] },
];

const kernel = await (Module as any)();
kernel.setup();
const configuration = "默认";
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
const components = [];
const partRows: Record<string, { nativeBodies: NativeBody[] }> = {};
const positions: number[] = [];
const indices: number[] = [];

for (const part of parts) {
  const nativeBodies = part.bodies.map((body) => {
    const mesh = evaluateNativeBody(kernel, body);
    console.log(`${part.name} / ${body.name}  体积 ${mesh.volumeMm3.toFixed(1)} mm³  三角形 ${mesh.indices.length / 3}`);
    const base = positions.length / 3;
    const pos = mesh.positions;
    for (let i = 0; i < pos.length; i += 3) {
      positions.push(pos[i] + part.pivot[0], pos[i + 1] + part.pivot[1], pos[i + 2] + part.pivot[2]);
    }
    for (const n of mesh.indices) indices.push(base + n);
    return { ...body, evaluated: mesh };
  });
  const path = `feudal3d:${part.name.replace(/-\d+$/, "")}`;
  const transformSI = IDENTITY.slice();
  transformSI[9] = part.pivot[0] / 1000;
  transformSI[10] = part.pivot[1] / 1000;
  transformSI[11] = part.pivot[2] / 1000;
  components.push({
    id: part.id, parentId: "", name: part.name, path, configuration,
    assembly: false, suppressed: false, hidden: false, fixed: part.fixed, transformSI,
  });
  partRows[`${path}|${configuration}`] = { nativeBodies };
}

// 手轮绕丝杆轴转没有现成轴向铰链（现有 feudal3dHINGE 只绕世界 Z），
// 所以只固定机架；丝杆/手轮/手柄同轴叠在一起，活动钳口可单独平移试装。
const mates: unknown[] = [];

const snapshot = {
  format: "feudal3d-assembly-2",
  name: "台虎钳",
  sourcePath: "feudal3d://local",
  configuration,
  capturedAt: new Date().toISOString(),
  components,
  mates,
  warnings: [],
  parts: partRows,
};

const outs = process.argv.slice(2);
if (!outs.length) throw new Error("请给出输出 .f3d.json 路径");
for (const o of outs) {
  mkdirSync(dirname(o), { recursive: true });
  writeFileSync(o, JSON.stringify(snapshot));
  console.log(`已写入 ${o}`);
}
const meshOut = process.env.F3D_MESH_OUT || outs[0].replace(/\.f3d\.json$/, ".mesh.json");
writeFileSync(meshOut, JSON.stringify({ positions, indices }));
// 参考模型（装配位姿合并网格），F3D_STL_OUT 可改输出路径
writeBinarySTL(process.env.F3D_STL_OUT || meshOut.replace(/\.mesh\.json$/, ".stl"), positions, indices);
console.log(`网格 ${meshOut}  顶点 ${positions.length / 3}  三角 ${indices.length / 3}`);
