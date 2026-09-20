// 修复工程中 3 个钣金占位件（旧探测工具写入的光板,孔/槽未复刻）:
//   连接支架板 / 连接梁端板 / 挡料轮支撑板底座
// 权威几何:SW export_feudal3d_exact_part 的 STEP(_tmp_sw_test/stub-fix/*-exact2.step)+ 特征树
// 方法与 feudal3d-extrude-to-sheet-notes.md 的 SOP 一致:同 key 替换 parts[key] = {bodies:1, sheet}
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { buildSheetGeometry, sheetSpecToSheetPart, type Feudal3dSheetSpec } from "../src/feudal3dSheet.ts";

const PROJECT = "C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json";

// —— SW 权威体积(export_feudal3d_exact_part sourceVolumeMm3) ——
const SW_VOL: Record<string, number> = {
  "连接支架板.SLDPRT": 21473.636113265653,
  "连接梁端板.SLDPRT": 15832.035526276888,
  "挡料轮支撑板底座.SLDPRT": 77820.99133547014,
};
// SW bbox(零件坐标)
const SW_BBOX: Record<string, [number, number][]> = {
  "连接支架板.SLDPRT": [[-20, 20], [-62.5, 62.5], [-4.75, 0]],
  "连接梁端板.SLDPRT": [[-20, 20], [-62.5, 62.5], [0, 3.75]],
  "挡料轮支撑板底座.SLDPRT": [[-40, 40], [-50, 50], [-10, 0]],
};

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
const rect = (x0: number, y0: number, x1: number, y1: number): number[][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** 圆角矩形轮廓(CCW):w×h,角 R(角心 (±(w/2−r), ±(h/2−r))),角弧 2°/段,重复点过滤 */
function roundedRect(w: number, h: number, r: number): number[][] {
  const hx = w / 2, hy = h / 2;
  const raw: number[][] = [
    ...arc(hx - r, -(hy - r), r, -90, 0),   // 右下角弧 → (hx, −(hy−r))
    [hx, hy - r],                            // 右直边
    ...arc(hx - r, hy - r, r, 0, 90),        // 右上角弧 → (hx−r, hy)
    [-(hx - r), hy],                         // 顶直边
    ...arc(-(hx - r), hy - r, r, 90, 180),   // 左上角弧 → (−hx, hy−r)
    [-hx, -(hy - r)],                        // 左直边
    ...arc(-(hx - r), -(hy - r), r, 180, 270), // 左下角弧 → (−(hx−r), −hy);底边由闭合完成
  ];
  const pts: number[][] = [];
  for (const p of raw) {
    const prev = pts[pts.length - 1] ?? [1e9, 1e9];
    if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) < 1e-6) continue;
    pts.push(p);
  }
  return pts;
}

/** 腰形孔(轴沿 Y,CCW):圆心 (0,yLow)/(0,yHigh),R */
function oblongY(yLow: number, yHigh: number, r: number): number[][] {
  const pts: number[][] = [];
  pts.push([r, yLow]);                       // 右直边(上行)
  pts.push([r, yHigh]);
  pts.push(...arc(0, yHigh, r, 0, 180));     // 上帽:经 90°(顶)
  pts.push([-r, yLow]);                      // 左直边(下行)
  pts.push(...arc(0, yLow, r, 180, 360));    // 下帽:经 270°(底)
  return pts;
}
/** 长圆孔(轴沿 X,半圆端):圆心 (xLeft,y)/(xRight,y),R */
function oblongX(xLeft: number, xRight: number, y: number, r: number): number[][] {
  const pts: number[][] = [];
  pts.push(...arc(xRight, y, r, -90, 90));      // 右端帽:底(−90°)经右(0°)到顶(90°)
  pts.push([xLeft, y + r]);                     // 顶直边
  pts.push(...arc(xLeft, y, r, 90, 270));       // 左端帽:顶经左到底
  pts.push([xRight, y - r]);                    // 底直边
  return pts;
}

const plane = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] };

// ============ 1. 连接支架板 T4.75 ============
// 圆角矩形 40×125 R5;Ø10 中心孔;2× 矩形槽 12×3 @y=±28.5;2× 腰形孔 R4.5(心距10) @y=±47.5
const zjContour = roundedRect(40, 125, 5);
const zjHoles = [
  circle(0, 0, 5),          // 0: Ø10 中心(种子,history 重生成)
  rect(-6, 27, 6, 30),      // 1: 槽 12×3
  rect(-6, -30, 6, -27),    // 2
  oblongY(-52.5, -42.5, 4.5), // 3: 腰形孔
  oblongY(42.5, 52.5, 4.5),   // 4
];
const zhijia: Feudal3dSheetSpec = {
  thickness: 4.75, kFactor: 0.5, plane, dir: -1,
  contour: zjContour, holes: zjHoles, flanges: [],
  history: [
    { id: 1, name: "基体-法兰1", type: "baseFlange", regions: [0], sourceType: "SMBaseFlange" },
    { id: 2, name: "切除-拉伸2", type: "cut", holes: [{ regionId: 0, index: 1 }, { regionId: 0, index: 2 }], throughAll: true, dependsOn: [1], sourceType: "Cut" },
    { id: 3, name: "圆角1", type: "fillet", regions: [0], radius: 5, dependsOn: [1], sourceType: "Fillet" },
    { id: 4, name: "切除-拉伸3", type: "cut", holes: [{ regionId: 0, index: 3 }, { regionId: 0, index: 4 }], throughAll: true, dependsOn: [1], sourceType: "Cut" },
    { id: 5, name: "切除-拉伸4", type: "cut", holes: [{ regionId: 0, index: 0 }], diameter: 10, throughAll: true, dependsOn: [1], sourceType: "Cut" },
  ],
};

// ============ 2. 连接梁端板 T3.75 ============
// 圆角矩形 40×125 R5;Ø10 中心孔;2× 长圆孔 R8(心距6) @y=±47.5;2× 矩形槽 14×3 @y=±28.5
const dbHoles = [
  circle(0, 0, 5),                 // 0: Ø10
  oblongX(-3, 3, -47.5, 8),        // 1: 22×16 长圆孔
  oblongX(-3, 3, 47.5, 8),         // 2
  rect(-7, 27, 7, 30),             // 3: 槽 14×3
  rect(-7, -30, 7, -27),           // 4
];
const duanban: Feudal3dSheetSpec = {
  thickness: 3.75, kFactor: 0.5, plane, dir: 1,
  contour: roundedRect(40, 125, 5), holes: dbHoles, flanges: [],
  history: [
    { id: 1, name: "基体-法兰1", type: "baseFlange", regions: [0], sourceType: "SMBaseFlange" },
    { id: 2, name: "切除-拉伸1", type: "cut", holes: [{ regionId: 0, index: 1 }, { regionId: 0, index: 2 }, { regionId: 0, index: 3 }, { regionId: 0, index: 4 }], throughAll: true, dependsOn: [1], sourceType: "Cut" },
    { id: 3, name: "切除-拉伸2", type: "cut", holes: [{ regionId: 0, index: 0 }], diameter: 10, throughAll: true, dependsOn: [1], sourceType: "Cut" },
  ],
};

// ============ 3. 挡料轮支撑板底座 T10 ============
// 矩形 80×100;6× Ø6.8 @ (±30,30),(±15,30),(±15,-20)
const dzHoles = [
  circle(-30, 30, 3.4), circle(-15, 30, 3.4), circle(15, 30, 3.4),
  circle(30, 30, 3.4), circle(-15, -20, 3.4), circle(15, -20, 3.4),
];
const dizuo: Feudal3dSheetSpec = {
  thickness: 10, kFactor: 0.5, plane, dir: -1,
  contour: [[-40, 50], [40, 50], [40, -50], [-40, -50]], holes: dzHoles, flanges: [],
  history: [
    { id: 1, name: "基体-法兰1", type: "baseFlange", regions: [0], sourceType: "SMBaseFlange" },
    { id: 2, name: "切除-拉伸1", type: "cut", holes: dzHoles.map((_, i) => ({ regionId: 0, index: i })), diameter: 6.8, throughAll: true, dependsOn: [1], sourceType: "Cut" },
  ],
};

// ============ 验证(引擎自建网格:体积 + bbox) ============
function meshVolumeAndBbox(spec: Feudal3dSheetSpec) {
  const g = buildSheetGeometry(sheetSpecToSheetPart(spec)).geometry;
  const pos = g.getAttribute("position");
  const idx = g.getIndex();
  const arr = pos.array as ArrayLike<number>;
  const ia = (idx ? idx.array : null) as ArrayLike<number> | null;
  let vol = 0;
  const tri = (a: number, b: number, c: number) => {
    const ax = arr[a * 3], ay = arr[a * 3 + 1], az = arr[a * 3 + 2];
    const bx = arr[b * 3], by = arr[b * 3 + 1], bz = arr[b * 3 + 2];
    const cx = arr[c * 3], cy = arr[c * 3 + 1], cz = arr[c * 3 + 2];
    vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  };
  if (ia) { for (let i = 0; i + 2 < ia.length; i += 3) tri(ia[i], ia[i + 1], ia[i + 2]); }
  else { for (let i = 0; i + 2 < pos.count; i += 3) tri(i, i + 1, i + 2); }
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.count; i++) for (let k = 0; k < 3; k++) {
    const v = arr[i * 3 + k];
    if (v < mn[k]) mn[k] = v;
    if (v > mx[k]) mx[k] = v;
  }
  return { vol: Math.abs(vol), verts: pos.count, mn: mn.map(v => +v.toFixed(3)), mx: mx.map(v => +v.toFixed(3)) };
}

const targets: [string, Feudal3dSheetSpec][] = [
  ["连接支架板.SLDPRT", zhijia],
  ["连接梁端板.SLDPRT", duanban],
  ["挡料轮支撑板底座.SLDPRT", dizuo],
];

console.log("== 重建验证(对照 SW sourceVolumeMm3 / bbox) ==");
let allOk = true;
for (const [suffix, spec] of targets) {
  const m = meshVolumeAndBbox(spec);
  const swVol = SW_VOL[suffix];
  const ratio = m.vol / swVol;
  const bb = SW_BBOX[suffix];
  const bboxOk = Math.abs(m.mn[0] - bb[0][0]) < 0.01 && Math.abs(m.mx[0] - bb[0][1]) < 0.01
    && Math.abs(m.mn[1] - bb[1][0]) < 0.01 && Math.abs(m.mx[1] - bb[1][1]) < 0.01
    && Math.abs(m.mn[2] - bb[2][0]) < 0.01 && Math.abs(m.mx[2] - bb[2][1]) < 0.01;
  const volOk = Math.abs(ratio - 1) < 0.002;
  allOk = allOk && volOk && bboxOk;
  console.log(`${suffix}: f3d=${m.vol.toFixed(1)} SW=${swVol.toFixed(1)} 比=${ratio.toFixed(5)} ${volOk ? "✓" : "✗"} | bbox ${m.mn}/${m.mx} ${bboxOk ? "✓" : "✗"} | verts=${m.verts}`);
}
if (!allOk) { console.error("体积或 bbox 校验未过,不写盘"); process.exit(1); }

// ============ 备份 + 写入(同 key 替换) ============
const doc = JSON.parse(readFileSync(PROJECT, "utf8"));
const bak = PROJECT.replace(/\.f3d\.json$/, `.f3d.json.bak-stub-sheets-${Date.now()}`);
copyFileSync(PROJECT, bak);
console.log("备份:", bak);

let replaced = 0;
for (const [suffix, spec] of targets) {
  const key = Object.keys(doc.parts).find(k => k.includes(suffix + "|"));
  if (!key) { console.error("找不到零件 key:", suffix); process.exit(1); }
  const old = doc.parts[key];
  if (!old.sheet) { console.error("目标件不是钣金(异常):", suffix); process.exit(1); }
  doc.parts[key] = { bodies: 1, sheet: spec };
  replaced++;
}
writeFileSync(PROJECT, JSON.stringify(doc), "utf8");
console.log(`已写入 ${replaced} 个零件到工程(紧凑 JSON)`);
