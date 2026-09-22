// 手工特征覆盖：自动重建失败的零件，按实测面数据写 NativeBody（特征式）
// 由 tmp-recon-parts.ts 调用：OVERRIDES[零件名](helpers) → NativeBody[]
import type { NativeBody, NativeOperation } from "../src/feudal3dNative.js";
import { SPROCKET_08B, sprocketLoop } from "../src/feudal3dSprocket.js";
export { sprocketLoop };

export type OverrideCtx = { R2: (v: number) => number; evaluate: (body: NativeBody, meshVol: number) => number };
type Loop = number[][];
type Op = NativeOperation;

// —— 基础环 ——
export function roundedRect(hx: number, hy: number, r: number, seg = 12): Loop {
  const pts: Loop = [];
  const corners: [number, number, number][] = [
    [hx - r, -hy + r, -Math.PI / 2], [hx - r, hy - r, 0], [-hx + r, hy - r, Math.PI / 2], [-hx + r, -hy + r, Math.PI],
  ];
  for (const [cx, cy, a0] of corners) for (let i = 0; i <= seg; i++) {
    const a = a0 + (i / seg) * (Math.PI / 2);
    pts.push([+(cx + r * Math.cos(a)).toFixed(3), +(cy + r * Math.sin(a)).toFixed(3)]);
  }
  return pts;
}
export function circleLoop(r: number, cx = 0, cy = 0, seg = 48): Loop {
  const pts: Loop = [];
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    pts.push([+(cx + r * Math.cos(a)).toFixed(3), +(cy + r * Math.sin(a)).toFixed(3)]);
  }
  return pts;
}
/** 六边形：flatUp=true 时上下为平边（对边距 = r·√3） */
export function hexLoop(acrossFlats: number, cx = 0, cy = 0, flatUp = true): Loop {
  const r = acrossFlats / Math.sqrt(3);
  const pts: Loop = [];
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 3 + (flatUp ? 0 : Math.PI / 6);
    pts.push([+(cx + r * Math.cos(a)).toFixed(3), +(cy + r * Math.sin(a)).toFixed(3)]);
  }
  return pts;
}
export function rectLoop(x0: number, y0: number, x1: number, y1: number): Loop {
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}
export function slotLoop(cx: number, cy: number, len: number, wid: number, horizontal = true): Loop {
  // 长圆孔：len 总长、wid 宽
  const r = wid / 2, ext = (len - wid) / 2;
  const pts: Loop = [];
  const seg = 12;
  if (horizontal) {
    for (let i = 0; i <= seg; i++) { const a = -Math.PI / 2 + (i / seg) * Math.PI; pts.push([+(cx + ext + r * Math.cos(a)).toFixed(3), +(cy + r * Math.sin(a)).toFixed(3)]); }
    for (let i = 0; i <= seg; i++) { const a = Math.PI / 2 + (i / seg) * Math.PI; pts.push([+(cx - ext + r * Math.cos(a)).toFixed(3), +(cy + r * Math.sin(a)).toFixed(3)]); }
  } else {
    for (let i = 0; i <= seg; i++) { const a = 0 + (i / seg) * Math.PI; pts.push([+(cx + r * Math.cos(a)).toFixed(3), +(cy + ext + r * Math.sin(a)).toFixed(3)]); }
    for (let i = 0; i <= seg; i++) { const a = Math.PI + (i / seg) * Math.PI; pts.push([+(cx + r * Math.cos(a)).toFixed(3), +(cy - ext + r * Math.sin(a)).toFixed(3)]); }
  }
  return pts;
}
const OP = (o: Partial<Op> & { type: Op["type"]; origin: number[]; axis: number[]; depth: number }): Op =>
  ({ id: o.id ?? "op", name: o.name ?? "特征", type: o.type, profile: o.profile, origin: o.origin, axis: o.axis, depth: o.depth, diameter: o.diameter ?? 0, width: o.width ?? 0, height: o.height ?? 0 });

export const OVERRIDES: Record<string, (meshVol: number, ctx: OverrideCtx) => NativeBody[] | { mergeWithAuto: NativeBody[] }> = {
  "40x60x288方管4": () => [fangGuan4(false, false)],
  "镜向40x60x288方管4": () => [fangGuan4(true, false)],
  "镜向40x60x288方管4-洞": () => [fangGuan4(true, true)],
  "斜滚筒08B-2-单头双塔滚面615头长64.5总长688.5": () => roller(688.5, 615),
  "斜滚筒08B-2-单头双塔滚面254.5头长64.5总长328": () => roller(328, 254.5),
  "无动力滚筒310总长328": () => [idleRoller(328, 310)],
  "六角螺母M10": () => [nut("六角螺母M10", 16, 8, 4.19, "Y")],
  "hexagon nuts grade c gb": () => [nut("螺母M16", 24, 15.9, 6.92, "Z")],
  "内六角圆柱头轴肩头螺钉GBT5281 12XM10X50": () => [shoulderScrew()],
  "轴承6201Z": () => ({
    mergeWithAuto: [
      ring("防尘垫圈1", 29.6, 0.5, 28.2, 0, 2.55),
      ring("防尘垫圈2", 29.6, 0.5, 28.6, 0, -2.55),
    ],
  }),
};

// —— 方管 60×40×2（R3/R1）+ 顶部凸台 ×2 + 窗口 + 六角孔 ×2 ——
function fangGuan4(mirrorZ: boolean, extraHole: boolean): NativeBody {
  const L = 288;
  const z0 = mirrorZ ? -L : 0;
  const mz = (z: number) => (mirrorZ ? -z : z);
  const tabZ = mz(L);
  const winZ: [number, number] = [mz(41.5), mz(102.5)];
  const hexZ = [mz(24.75), mz(119.75)];
  // 凸台轮廓 (u=世界Y, v=沿拉伸起点深度方向)：直壁2 + 45° 斜坡收至 8 宽，总高 3
  const tabLoop: Loop = [[0, 0], [10, 0], [10, 2], [9, 3], [1, 3], [0, 2]];
  const ops: Op[] = [
    // 窗口（-Y 壁，含 +X 壁角部缺口：切深至 y=-13）
    OP({ id: "cut-window", name: "切除-拉伸6(窗口)", type: "cutSketch", profile: { x: [0, 0, 1], y: [1, 0, 0], loops: [[[winZ[0], 9.5], [winZ[1], 9.5], [winZ[1], 30], [winZ[0], 30]]] }, origin: [0, -20, 0], axis: [0, 1, 0], depth: 7 }),
    // 六角孔 ×2（-X 壁贯穿）
    ...hexZ.map((zc, i) => OP({ id: `hex-${i}`, name: `切除-六角孔${i + 1}`, type: "cutSketch", profile: { x: [0, 1, 0], y: [0, 0, 1], loops: [hexLoop(11.2, 0, zc, false)] }, origin: [-30, 0, 0], axis: [1, 0, 0], depth: 2 })),
    // 顶部凸台 ×2（±X 壁顶）：v 沿 [0,0,±1] 指向端面外侧
    ...([1, -1] as const).map((s, i) => OP({
      id: `tab-${i}`, name: `凸台-拉伸${i + 1}`, type: "addSketch",
      profile: { x: [0, 1, 0], y: [0, 0, mirrorZ ? -1 : 1], loops: [tabLoop] },
      origin: [s * 28, -5, mirrorZ ? -L : L], axis: [s, 0, 0], depth: 2,
    })),
  ];
  if (extraHole) {
    ops.push(OP({ id: "corner-hole", name: "切除-拉伸7(角部孔)", type: "cutCylinder", origin: [29, -19, -21], axis: [0, 0, 1], depth: 2.4, diameter: 24 }));
  }
  const body: NativeBody = {
    type: "extrusion", name: "40x60x288方管", origin: [0, 0, z0], x: [1, 0, 0], y: [0, 1, 0], axis: [0, 0, 1], depth: L,
    loops: [roundedRect(30, 20, 3, 24), roundedRect(28, 18, 1, 12)],
    operations: ops,
  };
  return body;
}

// —— 斜滚筒单头双塔：对齐 SW 615（旋转1 子午面 + 切除齿槽×11 + 圆角 R1 + M6 孔向导）——
// 草图1：G1=G2=倒角 1.651，D2=D4=塔厚 7，D6=D14=R25，D8=轮毂 R16，D9=D10=轴 R6，D3=台肩 R24，D11=滚面，D7=轴头 9
function roller(total: number, faceLen: number): NativeBody[] {
  const cskTooth = 1.651, towerT = 7, hubR = 16, tubeR = 25, shaftR = 6, shoulderR = 24, filletR = 1, stubLen = 9, shaftLen = 20.5, hubBetween = 15;
  const t1 = shaftLen, t1e = t1 + towerT, t2 = t1e + hubBetween, t2e = t2 + towerT, hubEnd = t2e + hubBetween;
  const tube0 = hubEnd + filletR, tube1 = tube0 + (faceLen - 2 * filletR), stub0 = tube1 + filletR;
  if (Math.abs(hubEnd - 64.5) > 1e-6 || Math.abs(stub0 + stubLen - total) > 1e-6) throw new Error("滚筒长度分解与 头长64.5/轴头9 不一致");
  const drillR = 2.5, cskR = 6.05 / 2, drill = 27, tipH = drillR / Math.tan((118 / 2) * Math.PI / 180);
  const cskDepth = (cskR - drillR) / Math.tan(Math.PI / 4);
  const ARC = 16;
  const arcPts = (cx: number, cy: number, r: number, a0: number, a1: number) => {
    const pts: Loop = [];
    for (let i = 0; i <= ARC; i++) {
      const a = a0 + (a1 - a0) * (i / ARC);
      pts.push([+(cx + r * Math.cos(a)).toFixed(6), +(cy + r * Math.sin(a)).toFixed(6)]);
    }
    return pts;
  };
  const chamferedTower = (x0: number, x1: number): Loop => [
    [tubeR - cskTooth, x0],
    [tubeR, x0 + cskTooth],
    [tubeR, x1 - cskTooth],
    [tubeR - cskTooth, x1],
    [hubR, x1],
  ];
  const profile: Loop = [
    [shaftR, 0],
    [shaftR, t1],
    ...chamferedTower(t1, t1e),
    [hubR, t2],
    ...chamferedTower(t2, t2e),
    [hubR, hubEnd],
    [shoulderR, hubEnd],
    ...arcPts(shoulderR, tube0, filletR, -Math.PI / 2, 0).slice(1),
    [tubeR, tube1],
    ...arcPts(shoulderR, tube1, filletR, 0, Math.PI / 2).slice(1),
    [shaftR, stub0],
    [shaftR, total],
    [cskR, total],
    [drillR, total - cskDepth],
    [drillR, total - drill],
    [0, total - drill - tipH],
    [0, drill + tipH],
    [drillR, drill],
    [drillR, cskDepth],
    [cskR, 0],
  ];
  const teeth = sprocketLoop(11, tubeR);
  return [{
    type: "revolve",
    name: "旋转1",
    origin: [0, 0, 0],
    x: [0, 1, 0],
    axis: [1, 0, 0],
    segments: 96,
    profile,
    operations: [
      OP({
        id: "teeth",
        name: "切除-拉伸1(链轮齿槽×11)",
        type: "cutSketch",
        origin: [t1, 0, 0],
        axis: [1, 0, 0],
        depth: 30,
        profile: { x: [0, 1, 0], y: [0, 0, 1], loops: [circleLoop(40, 0, 0, 64), teeth] },
      }),
    ],
  }];
}

// —— 无动力滚筒：SW 旋转1 + 圆角1 R1 + 两端 M6 孔向导（钻头Ø5，左深26 / 右深27，118°钻尖，90°近端沉头 Ø6.05）——
// 权威：草图 D6=R25 D9=D10=R6 D11=310 D2=D7=9；圆角 D1=1；孔向导钻头/深度/沉头/导头角。子午面绕 +X。
export function idleRoller(totalLen: number, faceLen: number): NativeBody {
  const shaftR = 6, tubeR = 25, filletR = 1, shaftLen = (totalLen - faceLen) / 2;
  const drillR = 2.5, cskR = 6.05 / 2, cskDepth = (cskR - drillR) / Math.tan(Math.PI / 4);
  const tipH = drillR / Math.tan((118 / 2) * Math.PI / 180);
  const leftDrill = 26, rightDrill = 27;
  const xL = shaftLen, xR = shaftLen + faceLen;
  const leftCylEnd = leftDrill, leftApex = leftDrill + tipH;
  const rightCylEnd = totalLen - rightDrill, rightApex = rightCylEnd - tipH;
  const ARC = 24;
  const arcPts = (cx: number, cy: number, r: number, a0: number, a1: number) => {
    const pts: Loop = [];
    for (let i = 0; i <= ARC; i++) {
      const a = a0 + (a1 - a0) * (i / ARC);
      pts.push([+(cx + r * Math.cos(a)).toFixed(6), +(cy + r * Math.sin(a)).toFixed(6)]);
    }
    return pts;
  };
  const profile: Loop = [
    [shaftR, 0],
    [shaftR, xL],
    [tubeR - filletR, xL],
    ...arcPts(tubeR - filletR, xL + filletR, filletR, -Math.PI / 2, 0).slice(1),
    [tubeR, xR - filletR],
    ...arcPts(tubeR - filletR, xR - filletR, filletR, 0, Math.PI / 2).slice(1),
    [shaftR, xR],
    [shaftR, totalLen],
    [cskR, totalLen],
    [drillR, totalLen - cskDepth],
    [drillR, rightCylEnd],
    [0, rightApex],
    [0, leftApex],
    [drillR, leftCylEnd],
    [drillR, cskDepth],
    [cskR, 0],
  ];
  return {
    type: "revolve",
    name: "旋转1",
    origin: [0, 0, 0],
    x: [0, 1, 0],
    axis: [1, 0, 0],
    segments: 128,
    profile,
  };
}

// —— 六角螺母（忽略倒角，外形六方 + 通孔）——
function nut(name: string, wf: number, h: number, boreR: number, ax: "X" | "Y" | "Z"): NativeBody {
  const k = ax === "X" ? 0 : ax === "Y" ? 1 : 2;
  const origin = [0, 0, 0];
  origin[k] = -h / 2;
  const axis = [0, 0, 0];
  axis[k] = 1;
  const x = [0, 0, 0];
  x[(k + 1) % 3] = 1;
  const y = [0, 0, 0];
  y[(k + 2) % 3] = 1;
  return {
    type: "extrusion", name, origin, x, y, axis, depth: h,
    loops: [hexLoop(wf, 0, 0, true), circleLoop(boreR, 0, 0, 48)],
  };
}

// —— 轴肩螺钉 GBT5281 12×M10×50（沿 Y：头 Ø16×6 + 肩 Ø12×50 + 螺纹端 Ø10×15，内六角 AF8）——
function shoulderScrew(): NativeBody {
  const ops: Op[] = [
    OP({ id: "shoulder", name: "凸台-轴肩", type: "addCylinder", origin: [0, 6, 0], axis: [0, 1, 0], depth: 50, diameter: 12 }),
    OP({ id: "thread", name: "凸台-螺纹端", type: "addCylinder", origin: [0, 56, 0], axis: [0, 1, 0], depth: 15, diameter: 10 }),
    OP({ id: "socket", name: "切除-内六角", type: "cutSketch", profile: { x: [1, 0, 0], y: [0, 0, -1], loops: [hexLoop(8)] }, origin: [0, -0.01, 0], axis: [0, 1, 0], depth: 6 }),
  ];
  return { type: "extrusion", name: "轴肩螺钉", origin: [0, 0, 0], x: [1, 0, 0], y: [0, 0, -1], axis: [0, 1, 0], depth: 6, loops: [circleLoop(8)], operations: ops };
}

// —— 圆环（轴承圈/垫圈，沿 Y 轴）——
function ring(name: string, od: number, len: number, bore: number, cx: number, cy: number): NativeBody {
  return {
    type: "extrusion", name, origin: [cx, cy - len / 2, 0], x: [1, 0, 0], y: [0, 0, -1], axis: [0, 1, 0], depth: len,
    loops: [circleLoop(od / 2, 0, 0, 64), circleLoop(bore / 2, 0, 0, 64)],
  };
}

// ==================== 第二批 ====================
import { OVERRIDES as _O } from "./tmp-overrides.js";
void _O;

// 754连接梁：C 型槽钢 754×50×20，腹板 1.8 厚 + 翼缘 1.7 厚，槽孔/圆孔穿透腹板
OVERRIDES["754连接梁"] = () => [{
  type: "extrusion", name: "754连接梁", origin: [-377, 0, -1.8], x: [0, 1, 0], y: [0, 0, 1], axis: [1, 0, 0], depth: 754,
  loops: [/* C 形外轮廓（u=世界Y, v=世界Z） */ C_CHANNEL],
  operations: [
    ...([[-357, -10], [357, -10]] as const).map(([cx, cy], i) => OP({ id: `webslot-${i}`, name: `腹板长圆孔${i + 1}`, type: "cutSketch", profile: { x: [1, 0, 0], y: [0, 1, 0], loops: [slotLoop(cx, cy, 19, 9)] }, origin: [0, 0, -2], axis: [0, 0, 1], depth: 4 })),
    ...([[-32.1, -12.15], [-37.8, 12]] as const).map(([cx, cy], i) => OP({ id: `midslot-${i}`, name: `腹板中部长圆孔${i + 1}`, type: "cutSketch", profile: { x: [1, 0, 0], y: [0, 1, 0], loops: [slotLoop(cx, cy, 22, 7)] }, origin: [0, 0, -2], axis: [0, 0, 1], depth: 4 })),
    ...([[-362, -10], [-352, -10], [352, -10], [362, -10]] as const).map(([cx, cy], i) => OP({ id: `webhole-${i}`, name: `腹板圆孔${i + 1}`, type: "cutCylinder", origin: [cx, cy, -2], axis: [0, 0, 1], depth: 4, diameter: 9 })),
    ...([[-24.6, -12.3], [-39.6, -12.3], [-30.3, 12], [-45.3, 12]] as const).map(([cx, cy], i) => OP({ id: `webhole2-${i}`, name: `腹板圆孔${i + 5}`, type: "cutCylinder", origin: [cx, cy, -2], axis: [0, 0, 1], depth: 4, diameter: 7 })),
  ],
}];

// C 形截面（外 42.6 宽 × 20.1 高；腹板 z 0..1.8、翼缘 y ±21.3..25 高 18.3）
// 这里以 v=0..20.1（对应世界 z -1.8..18.3，origin z=-1.8）
const C_CHANNEL: Loop = [
  [-25, 0], [25, 0], [25, 20.1], [23.3, 20.1], [23.3, 1.8], [-23.3, 1.8], [-23.3, 20.1], [-25, 20.1],
];

// 零件4：15×15×35 圆角块 + 交叉大孔 Ø10.1（X 面 z23 / Y 面 z12）+ 两端阶梯小孔
OVERRIDES["零件4"] = () => [{
  type: "extrusion", name: "零件4", origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], axis: [0, 0, 1], depth: 35,
  loops: [roundedRect(7.5, 7.5, 2.5, 10)],
  operations: [
    OP({ id: "bore-x", name: "切除-大孔X", type: "cutCylinder", origin: [-8.5, 0, 23], axis: [1, 0, 0], depth: 17, diameter: 10.1 }),
    OP({ id: "bore-y", name: "切除-大孔Y", type: "cutCylinder", origin: [0, -8.5, 12], axis: [0, 1, 0], depth: 17, diameter: 10.1 }),
    OP({ id: "small-x-drill", name: "切除-小孔X", type: "cutCylinder", origin: [-8.5, 0, 3.5], axis: [1, 0, 0], depth: 17, diameter: 4.2 }),
    OP({ id: "small-x-cbore", name: "切除-小孔X沉孔", type: "cutCylinder", origin: [0.5, 0, 3.5], axis: [1, 0, 0], depth: 7.5, diameter: 5.5 }),
    OP({ id: "small-y-drill", name: "切除-小孔Y", type: "cutCylinder", origin: [0, -8.5, 31.5], axis: [0, 1, 0], depth: 17, diameter: 4.2 }),
    OP({ id: "small-y-cbore", name: "切除-小孔Y沉孔", type: "cutCylinder", origin: [0, 0.5, 31.5], axis: [0, 1, 0], depth: 7.5, diameter: 5.5 }),
  ],
}];

// 安装块：50×15 圆角板高 13.3 + 中央凸台（x ±10）至高 20 + 顶心孔 + 3 面孔
// 安装块：L 形平面（50×4.5 导轨条 + 中央 20×11 凸台），全高 20
OVERRIDES["安装块"] = () => [{
  type: "extrusion", name: "安装块", origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], axis: [0, 0, 1], depth: 20,
  loops: [L_PLAN],
  operations: [
    OP({ id: "bore", name: "切除-中央孔", type: "cutCylinder", origin: [0, -8.5, 10], axis: [0, 1, 0], depth: 17, diameter: 10.1 }),
    ...([1, -1] as const).map((sgn, i) => OP({ id: `tap-${i}`, name: `切除-螺纹孔${i + 1}`, type: "cutCylinder", origin: [sgn * 20, -8.5, 10], axis: [0, 1, 0], depth: 17, diameter: 5.5 })),
    OP({ id: "top-hole", name: "切除-顶孔", type: "cutCylinder", origin: [0, 0, 15], axis: [0, 0, 1], depth: 5.5, diameter: 4.2 }),
    OP({ id: "bot-hole", name: "切除-底孔", type: "cutCylinder", origin: [0, 0, -0.5], axis: [0, 0, 1], depth: 6, diameter: 4.2 }),
  ],
}];

// L 形平面外轮廓（u=世界X, v=世界Y）：导轨条 y -7.5..-3 全长 + 凸台 x -10..10 到 y 7.5
const L_PLAN: Loop = [
  [-25, -7.5], [25, -7.5], [25, -3], [10, -3], [10, 7.5], [-10, 7.5], [-10, -3], [-25, -3],
];

// 80脚杯：Ø80×16 底座（锥顶过渡）+ Ø16 支杆至 128 顶
OVERRIDES["80脚杯"] = () => [{
  type: "extrusion", name: "80脚杯", origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], axis: [0, 0, 1], depth: 16,
  loops: [circleLoop(40, 0, 0, 96)],
  operations: [
    OP({ id: "cone1", name: "凸台-锥面1", type: "addCylinder", origin: [0, 0, 16], axis: [0, 0, 1], depth: 3.5, diameter: 64 }),
    OP({ id: "cone2", name: "凸台-锥面2", type: "addCylinder", origin: [0, 0, 19.5], axis: [0, 0, 1], depth: 3.5, diameter: 46 }),
    OP({ id: "cone3", name: "凸台-锥面3", type: "addCylinder", origin: [0, 0, 23], axis: [0, 0, 1], depth: 3, diameter: 27 }),
    OP({ id: "stem", name: "凸台-支杆", type: "addCylinder", origin: [0, 0, 26], axis: [0, 0, 1], depth: 101, diameter: 16 }),
    OP({ id: "topcap", name: "凸台-杆顶", type: "addCylinder", origin: [0, 0, 127], axis: [0, 0, 1], depth: 1, diameter: 14 }),
  ],
}];

// M8 拉铆螺母：六角体 AF11 + Ø14 法兰 + Ø10.4 铆尾 + Ø6.8 通孔
OVERRIDES["M8拉铆螺母"] = () => [{
  type: "extrusion", name: "M8拉铆螺母", origin: [-4, 0, 0], x: [1, 0, 0], y: [0, 1, 0], axis: [1, 0, 0], depth: 0.001,
  loops: [hexLoop(11, 0, 0, true)],
  operations: [],
}];
OVERRIDES["M8拉铆螺母"] = () => [{
  type: "extrusion", name: "M8拉铆螺母", origin: [-4, 0, 0], x: [0, 1, 0], y: [0, 0, 1], axis: [1, 0, 0], depth: 14.5,
  loops: [hexLoop(11, 0, 0, true)],
  operations: [
    OP({ id: "barrel", name: "凸台-铆尾", type: "addCylinder", origin: [-5, 0, 0], axis: [1, 0, 0], depth: 1.2, diameter: 10.4 }),
    OP({ id: "flange", name: "凸台-法兰", type: "addCylinder", origin: [10.5, 0, 0], axis: [1, 0, 0], depth: 1.5, diameter: 14 }),
    OP({ id: "bore", name: "切除-通孔", type: "cutCylinder", origin: [-5.5, 0, 0], axis: [1, 0, 0], depth: 18, diameter: 6.8 }),
  ],
}];

// ==================== 第三批：钣金件 ====================
import { readFileSync } from "node:fs";
import { bodyFaces, faceNormal, traceLoops, type FaceRow, type Vec3 } from "./tmp-geom.js";

type FaceCache = Record<string, FaceRow[]>;
const faceCache: FaceCache = {};
function loadFaces(part: string): FaceRow[] {
  if (!faceCache[part]) {
    const d = JSON.parse(readFileSync(`C:/my_data/feudal3d_projects/faces/${part}.json`, "utf8")) as { rows: FaceRow[] };
    faceCache[part] = d.rows;
  }
  return faceCache[part];
}
/** 按面号提取该面的边界环（面内 u,v 相对面心），返回可直接用于拉伸/草图的特征面 */
function faceLoops(part: string, faceIndex: number): { loops: number[][][]; origin: number[]; x: number[]; y: number[]; n: number[] } {
  const row = loadFaces(part).find(r => r.faceIndex === faceIndex)!;
  const n = faceNormal(row);
  const p = row.meshVertices!, idx = row.meshIndices!;
  let u: Vec3 = [1, 0, 0];
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const a = p[idx[i]], b = p[idx[i + 1]];
    const e: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const l = Math.hypot(...e);
    if (l > 2) { u = e.map(v => v / l) as Vec3; break; }
  }
  const v: Vec3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const c0 = p[0];
  const du = c0[0] * u[0] + c0[1] * u[1] + c0[2] * u[2];
  const dv = c0[0] * v[0] + c0[1] * v[1] + c0[2] * v[2];
  const loops = traceLoops([row], u, v).map(l => l.map(([a, b]) => [+(a - du).toFixed(2), +(b - dv).toFixed(2)]));
  return { loops, origin: [+c0[0].toFixed(2), +c0[1].toFixed(2), +c0[2].toFixed(2)], x: u.map(x => +x.toFixed(4)), y: v.map(x => +x.toFixed(4)), n: n.map(x => +x.toFixed(4)) };
}

/** 把特征面翻转到 -n 方向拉伸（x×y=-n，环 v 取反） */
function flipProfile(fl: ReturnType<typeof faceLoops>): { loops: number[][][]; origin: number[]; x: number[]; y: number[]; axis: number[] } {
  return { origin: fl.origin, x: fl.x, y: fl.y.map(v => -v), loops: fl.loops.map(l => l.map(([a, b]) => [a, -b])), axis: fl.n.map(v => -v) };
}

// —— 左/右滚筒支撑架1050：水平底板(3 厚, 7 孔) + 下挂 10 齿 + 两侧立板 ——
function bracket1050(part: string, _flip: boolean): NativeBody {
  void _flip;
  // 底板 = 面积最大的平面
  const rows = loadFaces(part);
  const plateFace = rows.filter(r => r.faceType === "平面").sort((a, b) => b.areaMm2 - a.areaMm2)[0];
  const plate = flipProfile(faceLoops(part, plateFace.faceIndex));
  const ops: Op[] = [];
  for (const s0 of [1, -1] as const) {
    const y0 = s0 === 1 ? 30 : -33;
    ops.push(OP({ id: `wall${s0}`, name: `凸台-立板${s0}`, type: "addBox", origin: [0, y0, 3], axis: [0, 1, 0], depth: 3, width: 1050, height: 32 }));
    ops.push(OP({ id: `hem${s0}`, name: `凸台-卷边${s0}`, type: "addBox", origin: [0, s0 === 1 ? 30 : -40, 32], axis: [0, 1, 0], depth: 10, width: 1050, height: 3 }));
    ops.push(OP({ id: `drop${s0}`, name: `凸台-卷边下折${s0}`, type: "addBox", origin: [0, s0 === 1 ? 37 : -40, 35], axis: [0, 1, 0], depth: 3, width: 1050, height: 2 }));
  }
  // 齿：斜面（|ny|<0.9 的斜面）质心 x 聚类
  const teethX: number[] = [];
  for (const r of rows) {
    if (r.faceType !== "平面" || r.areaMm2 < 200 || r.areaMm2 > 700) continue;
    const n = faceNormal(r);
    if (Math.abs(n[1]) > 0.9 || Math.abs(n[2]) > 0.9 || Math.abs(n[0]) > 0.9) continue;
    const c = r.meshVertices.reduce((a, v) => [a[0] + v[0], a[1] + v[1], a[2] + v[2]], [0, 0, 0]).map(x => x / r.meshVertices.length);
    const x = +c[0].toFixed(0);
    if (!teethX.some(t => Math.abs(t - x) < 20)) teethX.push(x);
  }
  for (const [i, tx] of teethX.sort((a, b) => a - b).entries()) {
    ops.push(OP({ id: `tooth-${i}`, name: `凸台-齿${i + 1}`, type: "addBox", origin: [tx - 1.5, 4, -6], axis: [1, 0, 0], depth: 3, width: 3, height: 6 }));
  }
  return {
    type: "extrusion", name: "滚筒支撑架1050", origin: plate.origin, x: plate.x, y: plate.y, axis: plate.axis, depth: 3,
    loops: plate.loops, operations: ops,
  };
}
OVERRIDES["左滚筒支撑架1050"] = () => [bracket1050("左滚筒支撑架1050", false)];
OVERRIDES["右滚筒支撑架1050"] = () => [bracket1050("右滚筒支撑架1050", false)];

// —— 斜滚筒-无动力滚筒支撑板：水平脚板(5 厚) + 竖立心形板(5 厚) ——
OVERRIDES["斜滚筒-无动力滚筒支撑板"] = () => {
  const part = "斜滚筒-无动力滚筒支撑板";
  const foot = flipProfile(faceLoops(part, 10)); // z=-5 底面，朝 +Z 拉伸
  const vert = faceLoops(part, 2);  // y=-20 立板面
  const vf = flipProfile(vert);
  return [{
    type: "extrusion", name: "无动力滚筒支撑板", origin: foot.origin, x: foot.x, y: foot.y, axis: foot.axis, depth: 5,
    loops: foot.loops,
    operations: [
      OP({ id: "vert", name: "凸台-立板", type: "addSketch", profile: { x: vf.x, y: vf.y, loops: vf.loops }, origin: vf.origin, axis: vf.axis, depth: 5 }),
    ],
  }];
};

// —— 斜滚筒链条护板1050-改直：水平底板(1 厚, 带缺口) + 立缘板(带 12 半圆缺口) ——
OVERRIDES["斜滚筒链条护板1050-改直"] = () => {
  const part = "斜滚筒链条护板1050-改直";
  const plate = flipProfile(faceLoops(part, 13)); // z=-1 底面，朝 +Z 拉伸
  const flange = faceLoops(part, 64); // y=37 立缘面
  const ff = flipProfile(flange);
  return [{
    type: "extrusion", name: "链条护板1050", origin: plate.origin, x: plate.x, y: plate.y, axis: plate.axis, depth: 1,
    loops: plate.loops,
    operations: [
      OP({ id: "flange", name: "凸台-立缘", type: "addSketch", profile: { x: ff.x, y: ff.y, loops: ff.loops }, origin: ff.origin, axis: ff.axis, depth: 1 }),
      OP({ id: "return", name: "凸台-顶折边", type: "addBox", origin: [0, 13, 40], axis: [0, 1, 0], depth: 24, width: 1050, height: 2 }),
    ],
  }];
};

// ==================== 第四批 ====================
// 轴承垫圈位置修正
OVERRIDES["轴承6201Z"] = () => ({
  mergeWithAuto: [
    ring("防尘垫圈1", 29.6, 0.5, 28.5, 0, 4.75),
    ring("防尘垫圈2", 29.6, 0.5, 28.5, 0, -4.75),
  ],
});

// 驱动链轮08BZ11：SW 凸台-拉伸1(7.2) 08B×11 + 轮毂 Ø30×10 + Ø14 轴孔/键槽 + 2×Ø4.2 顶丝
OVERRIDES["驱动链轮08BZ11"] = () => {
  const keyAng = (150 * Math.PI) / 180, ck = Math.cos(keyAng), sk = Math.sin(keyAng);
  const keyLoop: Loop = ([[5.5, -2.5], [9.3, -2.5], [9.3, 2.5], [5.5, 2.5]] as const).map(([u, v]) => [+(u * ck - v * sk).toFixed(4), +(u * sk + v * ck).toFixed(4)]);
  const screw30: [number, number] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
  return [{
    type: "sprocket", name: "驱动链轮", origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], axis: [0, 0, 1], depth: 7.2,
    teeth: 11, chamfer: SPROCKET_08B.chamfer, tipR: SPROCKET_08B.tipR11,
    operations: [
      OP({ id: "hub", name: "凸台-轮毂", type: "addCylinder", origin: [0, 0, 7.2], axis: [0, 0, 1], depth: 10, diameter: 30 }),
      OP({ id: "bore", name: "切除-轴孔", type: "cutCylinder", origin: [0, 0, -1], axis: [0, 0, 1], depth: 19, diameter: 14 }),
      OP({ id: "keyway", name: "切除-键槽", type: "cutSketch", profile: { x: [1, 0, 0], y: [0, 1, 0], loops: [keyLoop] }, origin: [0, 0, -1], axis: [0, 0, 1], depth: 19 }),
      OP({ id: "setscrew-y", name: "切除-顶丝孔1", type: "cutCylinder", origin: [0, -16, 12.2], axis: [0, 1, 0], depth: 32, diameter: 4.2 }),
      OP({ id: "setscrew-30", name: "切除-顶丝孔2", type: "cutCylinder", origin: [-16 * screw30[0], -16 * screw30[1], 12.2], axis: [screw30[0], screw30[1], 0], depth: 32, diameter: 4.2 }),
    ],
  }];
};

// 643装配中间方管：60×40×649（z ±324.5）+ 两端叉口槽 + 端部 Ø12 横孔
OVERRIDES["643装配中间方管"] = () => [{
  type: "extrusion", name: "643装配中间方管", origin: [0, 0, -324.5], x: [1, 0, 0], y: [0, 1, 0], axis: [0, 0, 1], depth: 649,
  loops: [roundedRect(30, 20, 3, 24), roundedRect(28, 18, 1, 12)],
  operations: [
    ...([1, -1] as const).map((s, i) => OP({ id: `fork-top-${i}`, name: `切除-叉口上${i + 1}`, type: "cutSketch", profile: { x: [1, 0, 0], y: [0, 1, 0], loops: [rectLoop(-30, -5, 30, 5)] }, origin: [0, 0, s === 1 ? 321 : -326], axis: [0, 0, 1], depth: 5 })),
    ...([1, -1] as const).map((s, i) => OP({ id: `pin-${i}`, name: `切除-横孔${i + 1}`, type: "cutCylinder", origin: [27, -11, s * 321.5], axis: [1, 0, 0], depth: 6, diameter: 12 })),
  ],
}];

// 694焊接方管：40×60×694（z ±347，位于 x -30..10, y -492.8..-432.8）+ 两端叉口
OVERRIDES["694焊接方管"] = () => [{
  type: "extrusion", name: "694焊接方管", origin: [0, 0, -347], x: [1, 0, 0], y: [0, 1, 0], axis: [0, 0, 1], depth: 694,
  loops: [
    roundedRect(20, 30, 3, 24).map(([u, v]) => [u - 10, v - 462.8]),
    roundedRect(18, 28, 1, 12).map(([u, v]) => [u - 10, v - 462.8]),
  ],
  operations: [
    ...([1, -1] as const).map((s, i) => OP({ id: `fork-${i}`, name: `切除-叉口${i + 1}`, type: "cutSketch", profile: { x: [1, 0, 0], y: [0, 1, 0], loops: [rectLoop(-32, -495, -10, -430)] }, origin: [0, 0, s === 1 ? 338 : -348], axis: [0, 0, 1], depth: 10 })),
  ],
}];

// 减速电机：Ø50 安装止口(5) + 60 方法兰(21, 大倒角) + Ø60 机身(45) + Ø14 轴(41)
const GB_OCT: Loop = [
  [-17, -30], [17, -30], [30, -17], [30, 17], [17, 30], [-17, 30], [-30, 17], [-30, -17],
];
OVERRIDES["减速电机"] = () => [{
  type: "extrusion", name: "减速电机", origin: [0, 0, 0], x: [0, 1, 0], y: [0, 0, 1], axis: [1, 0, 0], depth: 5,
  loops: [circleLoop(25, 0, 0, 64)],
  operations: [
    OP({ id: "flange", name: "凸台-方法兰", type: "addSketch", profile: { x: [0, 1, 0], y: [0, 0, 1], loops: [GB_OCT] }, origin: [5, 0, 0], axis: [1, 0, 0], depth: 21 }),
    OP({ id: "body", name: "凸台-机身", type: "addCylinder", origin: [26, 0, 0], axis: [1, 0, 0], depth: 45, diameter: 60 }),
    OP({ id: "shaft", name: "凸台-输出轴", type: "addCylinder", origin: [71, 0, 0], axis: [1, 0, 0], depth: 41.5, diameter: 14 }),
    OP({ id: "pilot-hole", name: "切除-止口孔", type: "cutCylinder", origin: [-1, 0, 0], axis: [1, 0, 0], depth: 10, diameter: 30 }),
  ],
}];

// 60系列伺服电机：底部法兰盘(18) + 方壳身(81, +Y 鳍片, 底部空腔) + Ø14 轴(22) + 小凸台/小支架
OVERRIDES["60系列伺服电机(400W)2"] = () => {
  const flange: NativeBody = {
    type: "extrusion", name: "电机法兰盘", origin: [0, 0, -91], x: [1, 0, 0], y: [0, 1, 0], axis: [0, 0, 1], depth: 18,
    loops: [roundedRect(30, 30, 6, 12)],
    operations: [
      ...([[22.5, 22.5], [-22.5, 22.5], [22.5, -22.5], [-22.5, -22.5]] as const).map(([x, y], i) => OP({ id: `fh-${i}`, name: `法兰孔${i + 1}`, type: "cutCylinder", origin: [x, y, -91.5], axis: [0, 0, 1], depth: 21, diameter: 6.5 })),
      OP({ id: "center", name: "中心孔", type: "cutCylinder", origin: [0, 0, -91.5], axis: [0, 0, 1], depth: 21, diameter: 25 }),
    ],
  };
  const body: NativeBody = {
    type: "extrusion", name: "电机壳身", origin: [0, 0, -73], x: [1, 0, 0], y: [0, 1, 0], axis: [0, 0, 1], depth: 81,
    loops: [roundedRect(30, 30, 6, 12)],
    operations: [
      OP({ id: "cavity", name: "切除-内腔", type: "cutCylinder", origin: [0, 0, -73.5], axis: [0, 0, 1], depth: 40, diameter: 50 }),
      OP({ id: "fins", name: "凸台-鳍片", type: "addBox", origin: [0, 30, -60], axis: [0, 1, 0], depth: 6, width: 60, height: 60 }),
      OP({ id: "shaft", name: "凸台-轴", type: "addCylinder", origin: [0, 0, 8], axis: [0, 0, 1], depth: 22, diameter: 14 }),
    ],
  };
  const tab: NativeBody = {
    type: "extrusion", name: "接线小凸台", origin: [-2.5, 5, 16], x: [1, 0, 0], y: [0, 1, 0], axis: [0, 0, 1], depth: 14,
    loops: [rectLoop(0, 0, 5, 4)],
  };
  const bracket: NativeBody = {
    type: "extrusion", name: "小支架", origin: [-24, 30, -91], x: [1, 0, 0], y: [0, 1, 0], axis: [0, 0, 1], depth: 14,
    loops: [rectLoop(0, 0, 23, 6)],
  };
  return [flange, body, tab, bracket];
};

// —— 斜滚筒-伺服电机固定底板1：立主板(y -23..-18) + 底脚板(z -5..0) + 端头板(x 123..128) + 桥接 ——
OVERRIDES["斜滚筒-伺服电机固定底板1"] = () => {
  const part = "斜滚筒-伺服电机固定底板1";
  const foot = flipProfile(faceLoops(part, 22));   // z=-5 底面 → +Z 拉 5
  const main = flipProfile(faceLoops(part, 29));   // y=-23 主板外面 → +Y 拉 5
  const endTab = flipProfile(faceLoops(part, 0));  // x=123 端板内面 → +X 拉 5
  return [{
    type: "extrusion", name: "伺服电机固定底板1", origin: foot.origin, x: foot.x, y: foot.y, axis: foot.axis, depth: 5,
    loops: foot.loops,
    operations: [
      OP({ id: "main", name: "凸台-立主板", type: "addSketch", profile: { x: main.x, y: main.y, loops: main.loops }, origin: main.origin, axis: main.axis, depth: 5 }),
      OP({ id: "end", name: "凸台-端头板", type: "addSketch", profile: { x: endTab.x, y: endTab.y, loops: endTab.loops }, origin: endTab.origin, axis: endTab.axis, depth: 5 }),
      OP({ id: "bridge", name: "凸台-桥接", type: "addBox", origin: [0, -23, 0], axis: [0, 1, 0], depth: 10, width: 244, height: 5 }),
    ],
  }];
};

// —— 斜滚筒-伺服电机固定底板：脚板 + 两立板(13° 斜顶板连接) + 桥接 ——
OVERRIDES["斜滚筒-伺服电机固定底板"] = () => {
  const part = "斜滚筒-伺服电机固定底板";
  const foot = flipProfile(faceLoops(part, 5));    // z=-5 底面 → +Z
  const plateA = flipProfile(faceLoops(part, 40)); // x=15 立板 → +X
  const plateB = flipProfile(faceLoops(part, 53)); // x=149 立板 → +X
  const top = flipProfile(faceLoops(part, 48));    // 斜顶板下面 → 沿法线
  return [{
    type: "extrusion", name: "伺服电机固定底板", origin: foot.origin, x: foot.x, y: foot.y, axis: foot.axis, depth: 5,
    loops: foot.loops,
    operations: [
      OP({ id: "plateA", name: "凸台-立板1", type: "addSketch", profile: { x: plateA.x, y: plateA.y, loops: plateA.loops }, origin: plateA.origin, axis: plateA.axis, depth: 5 }),
      OP({ id: "plateB", name: "凸台-立板2", type: "addSketch", profile: { x: plateB.x, y: plateB.y, loops: plateB.loops }, origin: plateB.origin, axis: plateB.axis, depth: 5 }),
      OP({ id: "top", name: "凸台-斜顶板", type: "addSketch", profile: { x: top.x, y: top.y, loops: top.loops }, origin: top.origin, axis: top.axis, depth: 5 }),
      OP({ id: "tallA", name: "凸台-立板1加高", type: "addBox", origin: [15, -35, 5], axis: [0, 1, 0], depth: 70, width: 5, height: 40 }),
      OP({ id: "bridge", name: "凸台-桥接", type: "addBox", origin: [5, -35, 0], axis: [0, 1, 0], depth: 70, width: 15, height: 5 }),
    ],
  }];
};
