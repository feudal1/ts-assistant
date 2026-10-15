// 行星齿轮减速器 → Feudal3D 项目（.f3d.json）
// 模数 2、压力角 20°：太阳轮 12 齿 + 3×行星轮 18 齿 + 内齿圈 48 齿（z_r = z_s + 2·z_p，
// 装配条件 (12+48)/3 = 20 为整数，行星轮 120° 布置可直接装入）。
// 中心距 a = m(z_s+z_p)/2 = 30；行星轮偏置 90°/210°/330°，四者齿相位全 0 即可对齿：
// 接触线上「行星轮齿槽 ↔ 太阳轮齿/内齿圈齿」两两互补，齿侧留 display 级间隙。
// 结构（自下而上）：输入轴+太阳轮 → 内齿圈 → 行星轮（行星架销悬支）→ 行星架+空心输出轴 → 壳体+端盖。
// 静态装配（台虎钳先例）：feudal3dHINGE 目前只解四杆，不配运动副，各零件可单独拖动试装。
// 用法：npx tsx scripts/build-planetary-gearbox.mts <输出.f3d.json>
import { mkdirSync, writeFileSync } from "node:fs";
import Module from "manifold-3d";
import type { NativeBody, NativeOperation } from "../src/feudal3dNative.ts";
import { evaluateNativeBody } from "../src/feudal3dSolidKernel.ts";

const M = 2, ALPHA = (20 * Math.PI) / 180;
const Z_SUN = 12, Z_PLA = 18, Z_RING = 48;
const R_C = (M * (Z_SUN + Z_PLA)) / 2;          // 中心距 30
const GEAR_H_SUN = 26, GEAR_H_PLA = 24, GEAR_H_RING = 30;
const PIN_D = 16, BORE_CL = 0.2;                // 行星销 Ø16，行星轮孔留 0.2 间隙
const Z = [0, 0, 1];
const r6 = (v: number) => +v.toFixed(5);

/** 渐开线近似齿圈（圆弧齿顶/齿根 + 20° 斜齿面），CCW，齿中心在 phase 角。 */
function gearLoop(zTeeth: number, ra: number, rf: number, phase = 0): number[][] {
  const halfPitch = Math.PI / zTeeth;
  const tTip = Math.max((Math.PI * M) / 4 - M * Math.tan(ALPHA), 0.25 * M);
  const tRoot = (Math.PI * M) / 4 + 1.25 * M * Math.tan(ALPHA);
  // 齿根半角：不越过自然值，且相邻齿根间至少留 0.8mm 圆周缺口
  const aTip = Math.atan2(tTip, ra);
  const aRootMax = ((2 * Math.PI * rf) / zTeeth - 0.8) / (2 * rf);
  const aRoot = Math.min(Math.atan2(tRoot, rf), Math.max(aRootMax, (halfPitch / 4)));
  const pts: number[][] = [];
  const push = (r: number, a: number) => pts.push([r6(r * Math.cos(a)), r6(r * Math.sin(a))]);
  const arc = (r: number, a0: number, a1: number, n: number) => {
    for (let i = 1; i <= n; i++) push(r, a0 + ((a1 - a0) * i) / n);
  };
  const flank = (r0: number, a0: number, r1: number, a1: number) => {
    push((r0 + r1) / 2, (a0 + a1) / 2);
    push(r1, a1);
  };
  for (let k = 0; k < zTeeth; k++) {
    const c = phase + (k * 2 * Math.PI) / zTeeth;
    if (k === 0) push(rf, c - halfPitch + aRoot);   // 起点即首段齿根谷的 i=0 点
    arc(rf, c - halfPitch + aRoot, c - aRoot, 3);   // 齿根谷
    flank(rf, c - aRoot, ra, c - aTip);             // 左齿面
    arc(ra, c - aTip, c + aTip, 4);                 // 齿顶
    flank(ra, c + aTip, rf, c + aRoot);             // 右齿面
  }
  return pts;
}

function circleLoop(cx: number, cy: number, r: number, n = 64): number[][] {
  const pts: number[][] = [];
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n;
    pts.push([r6(cx + r * Math.cos(t)), r6(cy + r * Math.sin(t))]);
  }
  return pts;
}

const cutHole = (id: string, name: string, x: number, y: number, z0: number, depth: number, dia: number): NativeOperation =>
  ({ id, name, type: "cutCylinder", origin: [x, y, z0], axis: Z, depth, diameter: dia, width: 0, height: 0 });

const boltAngles = [0, 60, 120, 180, 240, 300].map((d) => (d * Math.PI) / 180);
const BOLT_CIRCLE = 63, BOLT_D = 9;

// ── 壳体：底板(0..10, 中心孔Ø16) + 筒壁(r58.5..66, 0..64) + 顶部法兰(r55..72, 64..72) ──
const housingBody: NativeBody = {
  type: "revolve", name: "壳体", origin: [0, 0, 0], x: [1, 0, 0], axis: Z,
  profile: [
    [16, 0], [66, 0], [66, 64], [72, 64], [72, 72], [55, 72], [55, 64], [58.5, 64], [58.5, 10], [16, 10],
  ],
  operations: boltAngles.map((a, i) =>
    cutHole(`flange-bolt-${i}`, `法兰螺栓孔 Ø${BOLT_D}`, r6(BOLT_CIRCLE * Math.cos(a)), r6(BOLT_CIRCLE * Math.sin(a)), 63.5, 9, BOLT_D)),
};

// ── 内齿圈：r57 外圆 + 内齿（齿顶 46 朝内、齿根 50.5），z 12..42 ──
const ringBody: NativeBody = {
  type: "extrusion", name: "内齿圈", origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], axis: Z, depth: GEAR_H_RING,
  loops: [circleLoop(0, 0, 57), gearLoop(Z_RING, M * Z_RING / 2 - M, M * Z_RING / 2 + 1.25 * M)],
};

// ── 行星轮：齿顶 Ø40、齿根 Ø31、孔 Ø16.2，z 15..39（局部 0..24）──
const planetBody: NativeBody = {
  type: "extrusion", name: "行星轮", origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], axis: Z, depth: GEAR_H_PLA,
  loops: [gearLoop(Z_PLA, M * Z_PLA / 2 + M, M * Z_PLA / 2 - 1.25 * M), circleLoop(0, 0, (PIN_D + BORE_CL) / 2)],
};

// ── 行星架：悬臂圆盘(Ø80, 局部 0..8) + 空心输出轴(Ø30/Ø10, 8..44) + 3 销(Ø16, -26..12) ──
const planetAngles = [90, 210, 330].map((d) => (d * Math.PI) / 180);
const carrierDisc: NativeBody = {
  type: "revolve", name: "行星架盘", origin: [0, 0, 0], x: [1, 0, 0], axis: Z,
  profile: [[5, 0], [40, 0], [40, 8], [15, 8], [15, 44], [5, 44]],
  operations: planetAngles.map((a, i) => ({
    id: `pin-boss-${i}`, name: `销座 ${i + 1}`, type: "addCylinder" as const,
    origin: [r6(R_C * Math.cos(a)), r6(R_C * Math.sin(a)), 0], axis: Z, depth: 8, diameter: 22, width: 0, height: 0,
  })),
};
const carrierPins: NativeBody[] = planetAngles.map((a, i) => ({
  type: "extrusion" as const, name: `行星销 ${i + 1}`, origin: [r6(R_C * Math.cos(a)), r6(R_C * Math.sin(a)), -26],
  x: [1, 0, 0], y: [0, 1, 0], axis: Z, depth: 38, loops: [circleLoop(0, 0, PIN_D / 2, 48)],
}));

// ── 太阳轮轴：输入轴 Ø14(局部 0..50, 底端键槽) + 太阳轮齿圈(48..74) ──
const sunShaft: NativeBody = {
  type: "extrusion", name: "输入轴", origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], axis: Z, depth: 50,
  loops: [circleLoop(0, 0, 7)],
  operations: [
    { id: "keyway", name: "输入端键槽", type: "cutBox", origin: [6.4, 0, 4], axis: Z, depth: 20, diameter: 0, width: 3.2, height: 5 },
  ],
};
const sunGear: NativeBody = {
  type: "extrusion", name: "太阳轮", origin: [0, 0, 48], x: [1, 0, 0], y: [0, 1, 0], axis: Z, depth: GEAR_H_SUN,
  loops: [gearLoop(Z_SUN, M * Z_SUN / 2 + M, M * Z_SUN / 2 - 1.25 * M)],
};

// ── 端盖：Ø144 圆盘(72..78) 中心孔 Ø30.2 过输出轴 + 6 螺栓孔 ──
const coverBody: NativeBody = {
  type: "extrusion", name: "端盖", origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], axis: Z, depth: 6,
  loops: [circleLoop(0, 0, 72), circleLoop(0, 0, 15.1)],
  operations: boltAngles.map((a, i) =>
    cutHole(`cover-bolt-${i}`, `端盖螺栓孔 Ø${BOLT_D}`, r6(BOLT_CIRCLE * Math.cos(a)), r6(BOLT_CIRCLE * Math.sin(a)), -0.5, 7, BOLT_D)),
};

type PartSpec = { id: string; name: string; fixed: boolean; pivot: [number, number, number]; bodies: NativeBody[] };

const parts: PartSpec[] = [
  { id: "壳体-1", name: "壳体-1", fixed: true, pivot: [0, 0, 0], bodies: [housingBody] },
  { id: "内齿圈-1", name: "内齿圈-1", fixed: false, pivot: [0, 0, 12], bodies: [ringBody] },
  ...planetAngles.map((a, i) => ({
    id: `行星轮-${i + 1}`, name: `行星轮-${i + 1}`, fixed: false,
    pivot: [r6(R_C * Math.cos(a)), r6(R_C * Math.sin(a)), 15] as [number, number, number],
    bodies: [planetBody],
  })),
  { id: "行星架-1", name: "行星架-1", fixed: false, pivot: [0, 0, 44], bodies: [carrierDisc, ...carrierPins] },
  { id: "太阳轮轴-1", name: "太阳轮轴-1", fixed: false, pivot: [0, 0, -34], bodies: [sunShaft, sunGear] },
  { id: "端盖-1", name: "端盖-1", fixed: false, pivot: [0, 0, 72], bodies: [coverBody] },
];

const kernel = await (Module as any)();
kernel.setup();
const configuration = "默认";
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
const components = [];
const partRows: Record<string, { nativeBodies: NativeBody[] }> = {};
for (const part of parts) {
  const nativeBodies = part.bodies.map((body) => {
    const mesh = evaluateNativeBody(kernel, body);
    console.log(`${part.name} / ${body.name}  体积 ${mesh.volumeMm3.toFixed(1)} mm³  三角形 ${mesh.indices.length / 3}`);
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

const snapshot = {
  format: "feudal3d-assembly-2",
  name: "行星齿轮减速器",
  sourcePath: "feudal3d://local",
  configuration,
  capturedAt: new Date().toISOString(),
  components,
  mates: [],
  warnings: [],
  parts: partRows,
};
const outs = process.argv.slice(2);
if (!outs.length) throw new Error("请给出输出 .f3d.json 路径");
for (const o of outs) {
  mkdirSync(o.replace(/[/\\][^/\\]+$/, ""), { recursive: true });
  writeFileSync(o, JSON.stringify(snapshot));
  console.log(`已写入 ${o}`);
}
