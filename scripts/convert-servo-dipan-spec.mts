// 钣金 spec 构建模块(convert-servo-dipan.mts 与调试脚本共用)
// 斜滚筒-伺服电机固定底板 凸台占位 → 钣金复刻（参照 SW 原件，SOP 同 feudal3d-extrude-to-sheet-notes.md）
// 权威几何:STEP(_tmp_sw_test/sheet-probe/斜滚筒-伺服电机固定底板-exact.step) 全精度反推:
//   T4.75,四折弯内R5/外R9.75,板宽70(y±35),S形:左脚(z-4.75..0)→90°→左墙→76.887°→13.113°斜板→103.113°→右墙→90°→右脚
//   斜板:Ø50+4×Ø5.5 电机孔;两脚各2×腰形槽10×9(心y=±20,R4.5)@x=-4/176;脚外端角R3
import { buildSheetGeometry, sheetSpecToSheetPart, type Feudal3dSheetSpec } from "../src/feudal3dSheet.ts";

const PROJECT = "C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json";
const SW_VOL = 92777.675740;              // export_feudal3d_exact_part sourceVolumeMm3
const SW_BBOX: [number, number][] = [[-20, 189.073239], [-35, 35], [-4.75, 72.731119]];

// —— STEP 全精度锚点 ——
const C2 = [25.0, 35.25];                 // 折弯2圆心(x,z)
const C3 = [144.073239, 62.981119];       // 折弯3圆心
const C4 = [158.823239, 5.002730];        // 折弯4圆心
const XMAX = 189.073239;                  // 右脚远端
const N_TOP = [-0.22682129, 0.97393639];  // 斜板顶面法向(x,z)
const T = 4.75, R = 5, RO = R + T;

const theta = Math.atan2(-N_TOP[0], N_TOP[1]);          // 斜板与水平夹角 13.1127°(法向转 90° 得坡向)
const uSlope = [Math.cos(theta), Math.sin(theta)];
const A2 = 90 - (theta * 180) / Math.PI;               // 墙→斜板 76.8873°
const A3 = 90 + (theta * 180) / Math.PI;               // 斜板→右墙 103.1127°
const LI = (C3[0] - C2[0]) * uSlope[0] + (C3[1] - C2[1]) * uSlope[1]; // 斜板切线长
const LW1 = C2[1] - 5;                                 // 左墙 30.25
const LW2 = C3[1] - C4[1];                             // 右墙 57.978389
const LF2 = XMAX - C4[0];                              // 右脚 30.25
const BX1 = 10.25;                                     // 基体折弯边(外皮切线)
console.log(`theta=${((theta * 180) / Math.PI).toFixed(5)}° A2=${A2.toFixed(5)} A3=${A3.toFixed(5)} LI=${LI.toFixed(6)} LW1=${LW1} LW2=${LW2.toFixed(6)} LF2=${LF2}`);

const R6 = (v: number) => +v.toFixed(6);
const arc = (cx: number, cy: number, r: number, a0: number, a1: number, stepDeg = 2): number[][] => {
  const pts: number[][] = [];
  const n = Math.round(Math.abs(a1 - a0) / stepDeg);
  for (let i = 0; i <= n; i++) {
    const a = ((a0 + (i / n) * (a1 - a0)) * Math.PI) / 180;
    pts.push([R6(cx + r * Math.cos(a)), R6(cy + r * Math.sin(a))]);
  }
  return pts;
};
const circle = (cx: number, cy: number, r: number, n = 96): number[][] =>
  Array.from({ length: n }, (_, i) => [R6(cx + r * Math.cos((i * 2 * Math.PI) / n)), R6(cy + r * Math.sin((i * 2 * Math.PI) / n))]);
/** 腰形槽(轴沿 v):圆心 (u,vLow)/(u,vHigh),R —— 与 convert-stub-sheets 的 oblongY 同构 */
const oblongV = (u: number, vLow: number, vHigh: number, r: number): number[][] => {
  const pts: number[][] = [];
  pts.push([u + r, vLow]);
  pts.push([u + r, vHigh]);
  pts.push(...arc(u, vHigh, r, 0, 180));
  pts.push([u - r, vLow]);
  pts.push(...arc(u, vLow, r, 180, 360));
  return pts;
};
/** 腰形槽(轴沿 u):圆心 (uLow,v)/(uHigh,v),R */
const oblongU = (uLow: number, uHigh: number, v: number, r: number): number[][] => {
  const pts: number[][] = [];
  pts.push(...arc(uHigh, v, r, -90, 90));
  pts.push([uLow, v + r]);
  pts.push(...arc(uLow, v, r, 90, 270));
  pts.push([uHigh, v - r]);
  return pts;
};

// —— 基体轮廓(CCW,折弯边=edge0:(10.25,-35)→(10.25,35),外端 x=-20 两角 R3) ——
const contour: number[][] = [];
contour.push([BX1, -35], [BX1, 35]);
contour.push([-17, 35]);
contour.push(...arc(-17, 32, 3, 90, 180));        // 右上角(外端) (-17,35)→(-20,32)
contour.push([-20, -32]);
contour.push(...arc(-17, -32, 3, 180, 270));      // 左下角 (-20,-32)→(-17,-35)
const baseHoles = [
  oblongV(-4, 15, 25, 4.5),                        // 0: 腰形槽 y 15..25
  oblongV(-4, -25, -15, 4.5),                      // 1: y -25..-15
];

// —— 斜板孔位:局部 (u,v),u=35-y,v 自顶面切线 T2 沿坡向 ——
const T2 = [C2[0] + RO * N_TOP[0], C2[1] + RO * N_TOP[1]];
const slopeV = (px: number, pz: number) => (px - T2[0]) * uSlope[0] + (pz - T2[1]) * uSlope[1];
const v50 = slopeV(84.593325, 48.872075);
const vLo = slopeV(60.488399, 43.258248);
const vHi = slopeV(108.698251, 54.485903);
console.log(`斜板孔 v: Ø50=${v50.toFixed(4)} 小孔=${vLo.toFixed(4)}/${vHi.toFixed(4)} (板长/2=${(LI / 2).toFixed(4)})`);
const inclineHoles = [
  circle(35, v50, 25),                              // 0: Ø50 电机中心孔
  circle(10.25, vLo, 2.75),                         // 1-4: Ø5.5
  circle(59.75, vLo, 2.75),
  circle(10.25, vHi, 2.75),
  circle(59.75, vHi, 2.75),
];

// —— 右脚孔位:u=35-y,v=x-C4x ——
const fV = 176 - C4[0];
const footHoles = [
  oblongU(10, 20, fV, 4.5),                         // 0: 槽 u 10..20 (y 25..15)
  oblongU(50, 60, fV, 4.5),                         // 1: u 50..60 (y -15..-25)
];

const plane = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] };
const spec: Feudal3dSheetSpec = {
  thickness: T, kFactor: 0.5, plane, dir: -1,
  contour, holes: baseHoles,
  flanges: [
    { id: 2, name: "边线-法兰5", parentId: 0, edgeIndex: 0, length: LW1, angleDeg: 90, radius: R, reverse: true },        // 左墙
    { id: 3, name: "边线-法兰1", parentId: 2, edgeIndex: 2, length: LI, angleDeg: +A2.toFixed(6), radius: R, reverse: true, holes: inclineHoles }, // 斜板
    { id: 4, name: "边线-法兰2", parentId: 3, edgeIndex: 2, length: LW2, angleDeg: +A3.toFixed(6), radius: R, reverse: false }, // 右墙
    { id: 5, name: "边线-法兰3", parentId: 4, edgeIndex: 2, length: LF2, angleDeg: 90, radius: R, reverse: true, holes: footHoles,
      contour: [[0, 0], [70, 0], [70, LF2], [0, LF2]] }, // 平矩形,fillet history 重生成远端 R3 圆角
  ],
  history: [
    { id: 1, name: "基体-法兰1", type: "baseFlange", regions: [0], sourceType: "SMBaseFlange" },
    { id: 2, name: "边线-法兰5", type: "edgeFlange", regions: [2], dependsOn: [1], sourceType: "EdgeFlange" },
    { id: 3, name: "边线-法兰1", type: "edgeFlange", regions: [3], dependsOn: [2], sourceType: "EdgeFlange" },
    { id: 4, name: "边线-法兰2", type: "edgeFlange", regions: [4], dependsOn: [3], sourceType: "EdgeFlange" },
    { id: 5, name: "边线-法兰3", type: "edgeFlange", regions: [5], dependsOn: [4], sourceType: "EdgeFlange" },
    { id: 6, name: "切除-拉伸3", type: "cut", holes: [0, 1, 2, 3, 4].map(i => ({ regionId: 3, index: i })), throughAll: true, dependsOn: [3], sourceType: "Cut" },
    { id: 7, name: "切除-拉伸4", type: "cut", holes: [{ regionId: 0, index: 0 }, { regionId: 0, index: 1 }, { regionId: 5, index: 0 }, { regionId: 5, index: 1 }], throughAll: true, dependsOn: [5], sourceType: "Cut" },
    { id: 8, name: "圆角1", type: "fillet", regions: [5], radius: 3, dependsOn: [5], sourceType: "Fillet" },
  ],
  source: "sw-sheetmetal-geometry",
};

export { spec, SW_VOL, SW_BBOX };
