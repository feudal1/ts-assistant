// 手工特征覆盖：自动重建失败的零件，按实测面数据写 NativeBody（特征式）
// 由 tmp-recon-parts.ts 调用：OVERRIDES[零件名](helpers) → NativeBody[]
import type { NativeBody, NativeOperation } from "../src/feudal3dNative.js";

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
/** 11 齿链轮星形（08B 近似）：齿顶 rOut、齿根 rIn */
export function sprocketLoop(teeth: number, rOut: number, rIn: number): Loop {
  const pts: Loop = [];
  const step = (Math.PI * 2) / teeth;
  const tipHalf = step * 0.16, rootHalf = step * 0.24;
  for (let i = 0; i < teeth; i++) {
    const a = i * step;
    pts.push([+(rOut * Math.cos(a - tipHalf)).toFixed(3), +(rOut * Math.sin(a - tipHalf)).toFixed(3)]);
    pts.push([+(rOut * Math.cos(a + tipHalf)).toFixed(3), +(rOut * Math.sin(a + tipHalf)).toFixed(3)]);
    pts.push([+(rIn * Math.cos(a + tipHalf + (step / 2 - tipHalf - rootHalf) * 0.5)).toFixed(3), +(rIn * Math.sin(a + tipHalf + (step / 2 - tipHalf - rootHalf) * 0.5)).toFixed(3)]);
    pts.push([+(rIn * Math.cos(a + step / 2 - rootHalf)).toFixed(3), +(rIn * Math.sin(a + step / 2 - rootHalf)).toFixed(3)]);
    pts.push([+(rIn * Math.cos(a + step / 2 + rootHalf)).toFixed(3), +(rIn * Math.sin(a + step / 2 + rootHalf)).toFixed(3)]);
    pts.push([+(rIn * Math.cos(a + step - tipHalf - (step / 2 - tipHalf - rootHalf) * 0.5)).toFixed(3), +(rIn * Math.sin(a + step - tipHalf - (step / 2 - tipHalf - rootHalf) * 0.5)).toFixed(3)]);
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
  "斜滚筒08B-2-单头双塔滚面615头长64.5总长688.5": () => [roller(688.5, 613)],
  "斜滚筒08B-2-单头双塔滚面254.5头长64.5总长328": () => [roller(328, 252.5)],
  "六角螺母M10": () => [nut("六角螺母M10", 16, 8, 4.19)],
  "hexagon nuts grade c gb": () => [nut("螺母M16", 24, 15.9, 6.92)],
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
  const tabZ = mz(L);            // 凸台起点（+Z 侧端面）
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
    ops.push(OP({ id: "corner-hole", name: "切除-拉伸7(角部孔)", type: "cutCylinder", origin: [29, -19, mz(-21)], axis: [0, 0, 1], depth: 2.4, diameter: 24 }));
  }
  const body: NativeBody = {
    type: "extrusion", name: "40x60x288方管", origin: [0, 0, z0], x: [1, 0, 0], y: [0, 1, 0], axis: [0, 0, 1], depth: L,
    loops: [roundedRect(30, 20, 3, 24), roundedRect(28, 18, 1, 12)],
    operations: ops,
  };
  return body;
}

// —— 斜滚筒（单头双塔 11 齿链轮头 + 滚面 + 两端轴头 + M6 中心孔）——
function roller(total: number, tubeLen: number): NativeBody {
  const headLen = 20.5, towerT = 7;
  const hub1End = 27.5, hub2Start = 42.5, hubEnd = 64.5, tubeStart = 65.5;
  const stubLen = total - tubeStart - tubeLen;
  const star = sprocketLoop(11, 25, 19);
  const ops: Op[] = [
    OP({ id: "tower1", name: "凸台-链轮塔1", type: "addSketch", profile: { x: [0, 1, 0], y: [0, 0, 1], loops: [star] }, origin: [headLen, 0, 0], axis: [1, 0, 0], depth: towerT }),
    OP({ id: "hub", name: "凸台-轮毂", type: "addCylinder", origin: [hub1End, 0, 0], axis: [1, 0, 0], depth: hubEnd - hub1End, diameter: 32 }),
    OP({ id: "tower2", name: "凸台-链轮塔2", type: "addSketch", profile: { x: [0, 1, 0], y: [0, 0, 1], loops: [star] }, origin: [hub2Start, 0, 0], axis: [1, 0, 0], depth: towerT }),
    OP({ id: "tube", name: "凸台-滚面", type: "addCylinder", origin: [tubeStart, 0, 0], axis: [1, 0, 0], depth: tubeLen, diameter: 50 }),
    OP({ id: "stub", name: "凸台-轴头", type: "addCylinder", origin: [tubeStart + tubeLen, 0, 0], axis: [1, 0, 0], depth: stubLen, diameter: 12 }),
    OP({ id: "m6-left", name: "切除-M6中心孔左", type: "cutCylinder", origin: [-1, 0, 0], axis: [1, 0, 0], depth: headLen + 1, diameter: 5 }),
    OP({ id: "m6-right", name: "切除-M6中心孔右", type: "cutCylinder", origin: [total - 25.5, 0, 0], axis: [1, 0, 0], depth: 26.5, diameter: 5 }),
    ...Array.from({ length: 11 }, (_, i) => {
      const a = (i / 11) * Math.PI * 2;
      return OP({ id: `bolt-${i}`, name: `切除-螺栓孔${i + 1}`, type: "cutCylinder", origin: [headLen - 1, 22.6 * Math.cos(a), 22.6 * Math.sin(a)], axis: [1, 0, 0], depth: towerT + 2, diameter: 8 });
    }),
  ];
  return {
    type: "extrusion", name: "斜滚筒", origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], axis: [1, 0, 0], depth: headLen,
    loops: [circleLoop(6)], operations: ops,
  };
}

// —— 六角螺母（忽略倒角，外形六方 + 通孔）——
function nut(name: string, wf: number, h: number, boreR: number): NativeBody {
  return {
    type: "extrusion", name, origin: [0, -h / 2, 0], x: [1, 0, 0], y: [0, 1, 0], axis: [0, 1, 0], depth: h,
    loops: [hexLoop(wf, 0, 0, true), circleLoop(boreR, 0, 0, 48)],
  };
}

// —— 轴肩螺钉 GBT5281 12×M10×50（沿 Y：头 Ø16×6 + 肩 Ø12×50 + 螺纹端 Ø10×15，内六角 AF8）——
function shoulderScrew(): NativeBody {
  const ops: Op[] = [
    OP({ id: "shoulder", name: "凸台-轴肩", type: "addCylinder", origin: [0, 6, 0], axis: [0, 1, 0], depth: 50, diameter: 12 }),
    OP({ id: "thread", name: "凸台-螺纹端", type: "addCylinder", origin: [0, 56, 0], axis: [0, 1, 0], depth: 15, diameter: 10 }),
    OP({ id: "socket", name: "切除-内六角", type: "cutSketch", profile: { x: [1, 0, 0], y: [0, 0, 1], loops: [hexLoop(8)] }, origin: [0, -0.01, 0], axis: [0, 1, 0], depth: 6 }),
  ];
  return { type: "extrusion", name: "轴肩螺钉", origin: [0, 0, 0], x: [1, 0, 0], y: [0, 0, -1], axis: [0, 1, 0], depth: 6, loops: [circleLoop(8)], operations: ops };
}

// —— 圆环（轴承圈/垫圈，沿 Y 轴）——
function ring(name: string, od: number, len: number, bore: number, cx: number, cy: number): NativeBody {
  return {
    type: "extrusion", name, origin: [cx, cy - len / 2, 0], x: [1, 0, 0], y: [0, 1, 0], axis: [0, 1, 0], depth: len,
    loops: [circleLoop(od / 2, 0, 0, 64), circleLoop(bore / 2, 0, 0, 64)],
  };
}
