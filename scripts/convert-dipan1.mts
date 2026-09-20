// 斜滚筒-伺服电机固定底板1:凸台拉伸体 → 钣金(三段式:基体 → 90°反向折弯立壁 → 壁缘再 90° 折弯铰链板)
// 权威几何:SW export_feudal3d_exact_part STEP(斜滚筒-伺服电机固定底板1-exact.step)+ 特征树(基体-法兰1/边线-法兰1/边线-法兰2)
// 体积分解自检:基体 5378.46×4.75 + 折弯1 (π/4)(9.75²−5²)×171.75 + 立壁 16722.19×4.75
//             + 折弯2 (π/4)(9.75²−5²)×38 + 铰链板 1007.94×4.75 ≈ 121309 vs SW 121307.66
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { buildSheetGeometry, sheetSpecToSheetPart, type Feudal3dSheetSpec } from "../src/feudal3dSheet.ts";

const PROJECT = "C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json";
const PART_KEY = "斜滚筒-伺服电机固定底板1.SLDPRT";
const SW_VOL = 121307.6626;
const SW_BBOX: [number, number][] = [[-123.375, 128.125], [-23.0, 20.0], [-4.75, 75.25]];
const T = 4.75;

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
/** 腰形孔(轴沿 X):圆心 (xL,y)/(xR,y) */
function oblongX(xL: number, xR: number, y: number, r: number): number[][] {
  return [...arc(xR, y, r, -90, 90), [xL, y + r], ...arc(xL, y, r, 90, 270), [xR, y - r]];
}
/** 腰形孔(轴沿 Y,CCW):圆心 (x,yL)/(x,yR) */
function oblongY(x: number, yL: number, yR: number, r: number): number[][] {
  return [...arc(x, yR, r, 0, 180), [x - r, yL], ...arc(x, yL, r, 180, 360), [x + r, yR]];
}
const dedupe = (raw: number[][]): number[][] => {
  const pts: number[][] = [];
  for (const p of raw) {
    const prev = pts[pts.length - 1] ?? [1e9, 1e9];
    if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) < 1e-6) continue;
    pts.push(p);
  }
  return pts;
};

const plane = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] };

// ============ 基体(XY 平面,顶面 z=0,材料向下):梯形倒角矩形 + 2×R4.5 腰形孔 ============
const baseContour: number[][] = [
  [-123.375, -13.25], [48.375, -13.25], [48.375, 15], [43.375, 20], [-118.375, 20], [-123.375, 15],
];
const baseHoles: number[][][] = [
  oblongX(10.625, 20.625, 0, 4.5),
  oblongX(-84.375, -74.375, 0, 4.5),
];

// ============ 边线-法兰1(立壁):基体 e0(y=−13.25 整边)90° 反向折弯,内 R5/外 R9.75 ============
// 壁局部 (u,v):u = x+123.375(0 在 x=−123.375),v = z−5(0 在折弯切线 z=5),v 最大 70.25
const wallContour: number[][] = dedupe([
  [0, 0], [171.75, 0], [171.75, 2.25], [239.75, 2.25], [244.75, 7.25],
  [244.75, 27.875], [239.375, 27.875],
  ...arc(239.375, 29.0625, 1.1875, -90, -270),  // 半圆槽 R1.1875(心 x=116.0,z=34.0625,凹入壁内)
  [241.75, 30.25], [241.75, 68.25], [239.75, 70.25], [5, 70.25], [0, 65.25],
]);
const wallHoles: number[][][] = [
  circle(13, 20.25, 3.4), circle(13, 60.25, 3.4),
  circle(193, 20.25, 3.4), circle(193, 60.25, 3.4),
];

// ============ 边线-法兰2(铰链板):附着壁的凸缘边(u=241.75,v 30.25..68.25)再 90° 折弯,内 R5 ============
// 板局部 (u',v'):u' = z−35.25(0 在 z=35.25),v' = y+13.25(0 在折弯切线 y=−13.25),v' 最大 33.25
const plateContour: number[][] = [
  [0, 0], [0, 28.25], [5, 33.25], [35, 33.25], [40, 28.25], [40, 0],
];
const plateHoles: number[][][] = [oblongY(20, 10.25, 16.25, 8)];

function makeSpec(plateReverse: boolean): Feudal3dSheetSpec {
  return {
    thickness: T, kFactor: 0.5, plane, dir: -1,
    contour: baseContour, holes: baseHoles,
    flanges: [
      {
        id: 2, name: "边线-法兰1", parentId: 0, edgeIndex: 0,
        length: 70.25, angleDeg: 90, radius: 5, reverse: true,
        contour: wallContour, holes: wallHoles,
      },
      {
        id: 3, name: "边线-法兰2", parentId: 2,
        attachment: { a: [241.75, 30.25], b: [241.75, 68.25], out: [1, 0] },
        length: 33.25, angleDeg: 90, radius: 5, reverse: plateReverse,
        contour: plateContour, holes: plateHoles,
      },
    ],
    history: [
      { id: 1, name: "基体-法兰1", type: "baseFlange", regions: [0], sourceType: "SMBaseFlange" },
      { id: 2, name: "边线-法兰1", type: "edgeFlange", regions: [2], dependsOn: [1], sourceType: "EdgeFlange" },
      { id: 3, name: "切除-拉伸1", type: "cut", holes: [{ regionId: 0, index: 0 }, { regionId: 0, index: 1 }], throughAll: true, dependsOn: [2], sourceType: "Cut" },
      { id: 4, name: "切除-拉伸3", type: "cut", holes: [{ regionId: 2, index: 0 }, { regionId: 2, index: 1 }, { regionId: 2, index: 2 }, { regionId: 2, index: 3 }], diameter: 6.8, throughAll: true, dependsOn: [2], sourceType: "Cut" },
      { id: 5, name: "边线-法兰2", type: "edgeFlange", regions: [3], dependsOn: [2], sourceType: "EdgeFlange" },
      { id: 6, name: "切除-拉伸4", type: "cut", holes: [{ regionId: 3, index: 0 }], throughAll: true, dependsOn: [5], sourceType: "Cut" },
    ],
  };
}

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

// 尝试两种折弯方向,选体积/bbox 都过的
let chosen: { spec: Feudal3dSheetSpec; m: ReturnType<typeof meshVolumeAndBbox> } | null = null;
for (const rev of [true, false]) {
  const spec = makeSpec(rev);
  const m = meshVolumeAndBbox(spec);
  const ratio = m.vol / SW_VOL;
  const bboxOk = SW_BBOX.every(([lo, hi], k) => Math.abs(m.mn[k] - lo) < 0.05 && Math.abs(m.mx[k] - hi) < 0.05);
  console.log(`reverse=${rev}: vol=${m.vol.toFixed(1)} 比=${ratio.toFixed(5)} bbox=${m.mn}/${m.mx} ${bboxOk ? "✓" : "✗"} verts=${m.verts}`);
  if (Math.abs(ratio - 1) < 0.004 && bboxOk) chosen = { spec, m };
}
if (!chosen) { console.error("两种方向均未通过校验,不写盘"); process.exit(1); }
console.log(`选中 reverse=${(chosen.spec.flanges[1] as any).reverse}: vol=${chosen.m.vol.toFixed(1)} SW=${SW_VOL.toFixed(1)} 比=${(chosen.m.vol / SW_VOL).toFixed(5)}`);

// ============ 备份 + 写入 ============
const doc = JSON.parse(readFileSync(PROJECT, "utf8"));
const key = Object.keys(doc.parts).find(k => k.includes(PART_KEY + "|"));
if (!key) { console.error("找不到 key"); process.exit(1); }
if (!doc.parts[key].nativeBodies && !doc.parts[key].sheet) { console.error("目标件既不是凸台也不是钣金(异常)"); process.exit(1); }
const bak = PROJECT.replace(/\.f3d\.json$/, `.f3d.json.bak-dipan1-${Date.now()}`);
copyFileSync(PROJECT, bak);
console.log("备份:", bak);
doc.parts[key] = { bodies: 1, sheet: chosen.spec };
writeFileSync(PROJECT, JSON.stringify(doc), "utf8");
console.log("已写入:", key);
