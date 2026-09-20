// 挡料滚轮支撑板 + 脚杯座:凸台拉伸体 → 钣金(均为平板)
// 权威几何:SW export_feudal3d_exact_part STEP + 特征树(_tmp_sw_test/stub-fix/)
// 挡料滚轮支撑板:T10 平板,左端 R5 圆角矩形 + 右端 R40 半圆头,4×R4.5 腰形孔,中心 Ø8.5(沉头近似为通孔)
// 脚杯座:T4.75 平板 60×40 R3 圆角矩形,中心 Ø19 孔(SW"转换实体"钣金)
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { buildSheetGeometry, sheetSpecToSheetPart, type Feudal3dSheetSpec } from "../src/feudal3dSheet.ts";

const PROJECT = "C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json";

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
/** 腰形孔(轴沿 X,CCW):圆心 (xL,y)/(xR,y),R */
function oblongX(xL: number, xR: number, y: number, r: number): number[][] {
  const pts: number[][] = [];
  pts.push(...arc(xR, y, r, -90, 90));
  pts.push([xL, y + r]);
  pts.push(...arc(xL, y, r, 90, 270));
  pts.push([xR, y - r]);
  return pts;
}
function roundedRect(w: number, h: number, r: number): number[][] {
  const hx = w / 2, hy = h / 2;
  const raw: number[][] = [
    ...arc(hx - r, -(hy - r), r, -90, 0),
    [hx, hy - r],
    ...arc(hx - r, hy - r, r, 0, 90),
    [-(hx - r), hy],
    ...arc(-(hx - r), hy - r, r, 90, 180),
    [-hx, -(hy - r)],
    ...arc(-(hx - r), -(hy - r), r, 180, 270),
  ];
  const pts: number[][] = [];
  for (const p of raw) {
    const prev = pts[pts.length - 1] ?? [1e9, 1e9];
    if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) < 1e-6) continue;
    pts.push(p);
  }
  return pts;
}
const plane = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] };

// ============ 1. 挡料滚轮支撑板 T10 ============
// 轮廓(CCW):左缘 x=−200(y±35)→R5 角→底/顶 y=±40(x −195..160)→右端 R40 半圆(心 160,0)
const contourA: number[][] = [
  [-200, 35], [-200, -35],
  ...arc(-195, -35, 5, 180, 270),
  [160, -40],
  ...arc(160, 0, 40, -90, 90),
  [-195, 40],
  ...arc(-195, 35, 5, 90, 180),
];
const holesA: number[][][] = [
  oblongX(-180, -50, 15, 4.5),   // 0
  oblongX(-180, -50, -15, 4.5),  // 1
  oblongX(-39, 91, 15, 4.5),     // 2
  oblongX(-39, 91, -15, 4.5),    // 3
  circle(170, 0, 4.25),          // 4: Ø8.5 通孔(沉头 Ø10.05 近似,引擎无沉头特征)
];
const dangliao: Feudal3dSheetSpec = {
  thickness: 10, kFactor: 0.5, plane, dir: -1,
  contour: contourA, holes: holesA, flanges: [],
  history: [
    { id: 1, name: "基体-法兰1", type: "baseFlange", regions: [0], sourceType: "SMBaseFlange" },
    { id: 2, name: "边线-法兰1", type: "edgeFlange", suppressed: true, regions: [], dependsOn: [1], sourceType: "EdgeFlange" },
    { id: 3, name: "M10 螺纹孔1", type: "cut", holes: [{ regionId: 0, index: 4 }], diameter: 8.5, throughAll: true, dependsOn: [1], sourceType: "HoleWzd" },
    { id: 4, name: "切除-拉伸3", type: "cut", holes: [{ regionId: 0, index: 0 }, { regionId: 0, index: 1 }, { regionId: 0, index: 2 }, { regionId: 0, index: 3 }], throughAll: true, dependsOn: [1], sourceType: "Cut" },
    { id: 5, name: "圆角1", type: "fillet", regions: [0], radius: 5, dependsOn: [4], sourceType: "Fillet" },
    { id: 6, name: "圆角2", type: "fillet", regions: [0], radius: 40, dependsOn: [4], sourceType: "Fillet" },
  ],
};

// ============ 2. 脚杯座 T4.75 ============
const jiaobei: Feudal3dSheetSpec = {
  thickness: 4.75, kFactor: 0.5, plane, dir: 1,
  contour: roundedRect(60, 40, 3),
  holes: [circle(0, 0, 9.5)],
  flanges: [],
  history: [
    { id: 1, name: "转换实体1", type: "baseFlange", regions: [0], sourceType: "SolidToSheetMetal" },
    { id: 2, name: "M16 螺纹孔1", type: "cut", holes: [{ regionId: 0, index: 0 }], diameter: 19, throughAll: true, dependsOn: [1], sourceType: "HoleWzd" },
  ],
};

// ============ 验证 ============
function meshVolumeAndBbox(spec: Feudal3dSheetSpec) {
  const g = buildSheetGeometry(sheetSpecToSheetPart(spec)).geometry;
  const pos = g.getAttribute("position");
  const arr = pos.array as ArrayLike<number>;
  const idx = g.getIndex();
  const ia = (idx ? idx.array : null) as ArrayLike<number> | null;
  let vol = 0;
  const tri = (a: number, b: number, c: number) => {
    const ax = arr[a*3], ay = arr[a*3+1], az = arr[a*3+2];
    const bx = arr[b*3], by = arr[b*3+1], bz = arr[b*3+2];
    const cx = arr[c*3], cy = arr[c*3+1], cz = arr[c*3+2];
    vol += (ax*(by*cz-bz*cy) - ay*(bx*cz-bz*cx) + az*(bx*cy-by*cx))/6;
  };
  if (ia) { for (let i = 0; i + 2 < ia.length; i += 3) tri(ia[i], ia[i+1], ia[i+2]); }
  else { for (let i = 0; i + 2 < pos.count; i += 3) tri(i, i+1, i+2); }
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.count; i++) for (let k = 0; k < 3; k++) {
    const v = arr[i*3+k];
    if (v < mn[k]) mn[k] = v;
    if (v > mx[k]) mx[k] = v;
  }
  return { vol: Math.abs(vol), verts: pos.count, mn: mn.map(v=>+v.toFixed(3)), mx: mx.map(v=>+v.toFixed(3)) };
}

const targets: [string, Feudal3dSheetSpec, number, [number, number][]][] = [
  ["挡料滚轮支撑板.SLDPRT", dangliao, 263104.7932, [[-200, 200], [-40, 40], [-10, 0]]],
  ["脚杯座.SLDPRT", jiaobei, 10016.5416, [[-30, 30], [-20, 20], [0, 4.75]]],
];

console.log("== 重建验证(对照 SW sourceVolumeMm3 / bbox) ==");
let allOk = true;
for (const [suffix, spec, swVol, bb] of targets) {
  const m = meshVolumeAndBbox(spec);
  const ratio = m.vol / swVol;
  const bboxOk = bb.every(([lo, hi], k) => Math.abs(m.mn[k] - lo) < 0.01 && Math.abs(m.mx[k] - hi) < 0.01);
  const volOk = Math.abs(ratio - 1) < 0.001;
  allOk = allOk && volOk && bboxOk;
  console.log(`${suffix}: f3d=${m.vol.toFixed(1)} SW=${swVol.toFixed(1)} 比=${ratio.toFixed(5)} ${volOk ? "✓" : "✗"} | bbox ${m.mn}/${m.mx} ${bboxOk ? "✓" : "✗"} | verts=${m.verts}`);
}
if (!allOk) { console.error("校验未过,不写盘"); process.exit(1); }

// ============ 备份 + 写入 ============
const doc = JSON.parse(readFileSync(PROJECT, "utf8"));
const bak = PROJECT.replace(/\.f3d\.json$/, `.f3d.json.bak-2flat-sheets-${Date.now()}`);
copyFileSync(PROJECT, bak);
console.log("备份:", bak);
let n = 0;
for (const [suffix, spec] of targets) {
  const key = Object.keys(doc.parts).find(k => k.includes(suffix + "|"));
  if (!key) { console.error("找不到 key:", suffix); process.exit(1); }
  if (!doc.parts[key].nativeBodies) { console.error("目标件不是凸台体:", suffix); process.exit(1); }
  doc.parts[key] = { bodies: 1, sheet: spec };
  n++;
}
writeFileSync(PROJECT, JSON.stringify(doc), "utf8");
console.log(`已写入 ${n} 个零件(紧凑 JSON)`);
