// 斜滚筒链条护板1050-改直：工程里的光板 U 槽 stub → 按 SW 原件补全
// 权威：export_feudal3d_exact_part STEP + 特征树
//   T1.4，基体 1047×112.5（顶面 z=0 向下），后缘两角 R3
//   前墙 90° 反向折弯 高 42 内 R0.1，10×R29 U 口（心距 97.51）
//   左右墙同高，只覆盖 y=35.5..-37（后段 40mm 是凸台-拉伸4，不是第三道整边法兰）
//   底板 2×腰形 R3.2 + 2×腰形 R4.5
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { buildSheetGeometry, sheetSpecToSheetPart, type Feudal3dSheetSpec } from "../src/feudal3dSheet.ts";

const PROJECT = "C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json";
const PART_SUFFIX = "斜滚筒链条护板1050-改直.SLDPRT";
const SW_VOL = 210082.8960732978;
const SW_BBOX = { mn: [-525, -77, -1.4], mx: [525, 37, 42.1] };

const T = 1.4;
const R6 = (v: number) => +v.toFixed(6);
const arc = (cx: number, cy: number, r: number, a0: number, a1: number, stepDeg = 2): number[][] => {
  const pts: number[][] = [];
  const n = Math.max(1, Math.round(Math.abs(a1 - a0) / stepDeg));
  for (let i = 0; i <= n; i++) {
    const a = ((a0 + (i / n) * (a1 - a0)) * Math.PI) / 180;
    pts.push([R6(cx + r * Math.cos(a)), R6(cy + r * Math.sin(a))]);
  }
  return pts;
};
const dedupe = (raw: number[][]): number[][] => {
  const pts: number[][] = [];
  for (const p of raw) {
    const prev = pts[pts.length - 1] ?? [1e9, 1e9];
    if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) < 1e-6) continue;
    pts.push(p);
  }
  return pts;
};
function oblongX(xL: number, xR: number, y: number, r: number): number[][] {
  return dedupe([...arc(xR, y, r, -90, 90), [xL, y + r], ...arc(xL, y, r, 90, 270), [xR, y - r]]);
}
function oblongY(x: number, yL: number, yR: number, r: number): number[][] {
  return dedupe([...arc(x, yR, r, 0, 180), [x - r, yL], ...arc(x, yL, r, 180, 360), [x + r, yR]]);
}

const plane = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] };

// 基体：折弯切线处 x=±523.5、前缘 y=35.5；后段无侧法兰，后角 R3 心在 (±520.5,-74)
const contour = dedupe([
  [-523.5, 35.5],
  [523.5, 35.5],
  [523.5, -37],
  [523.5, -74],
  ...arc(520.5, -74, 3, 0, -90),
  [-520.5, -77],
  ...arc(-520.5, -74, 3, -90, -180),
  [-523.5, -37],
]);

const holes = [
  oblongY(-350.5, -63, -57, 3.2),
  oblongY(349.5, -63, -57, 3.2),
  oblongX(-49.5, -41.4594, -57, 4.5),
  oblongX(10.5, 17.3, -57, 4.5),
];

// 前墙局部 u：边 0 从 x=-523.5 起；U 口世界 x → u = x+523.5
const NOTCH_XS = Array.from({ length: 10 }, (_, i) => R6(-425.59 + i * 97.51));
const NOTCH_R = 29;
const WALL_L = 42;
const NOTCH_V = 32; // 圆心相对折弯切线：z=32.1 − 0.1
const TOP_V = WALL_L;

function frontContour(width: number): number[][] {
  const raw: number[][] = [[0, 0], [width, 0], [width, TOP_V]];
  const centers = NOTCH_XS.map((x) => x + 523.5).filter((u) => u > NOTCH_R && u < width - NOTCH_R).reverse();
  for (const uc of centers) {
    raw.push([R6(uc + NOTCH_R), TOP_V], [R6(uc + NOTCH_R), NOTCH_V]);
    raw.push(...arc(uc, NOTCH_V, NOTCH_R, 0, -180));
    raw.push([R6(uc - NOTCH_R), NOTCH_V], [R6(uc - NOTCH_R), TOP_V]);
  }
  raw.push([0, TOP_V]);
  return dedupe(raw);
}

const spec: Feudal3dSheetSpec = {
  thickness: T,
  kFactor: 0.5,
  plane,
  dir: -1,
  contour,
  holes,
  flanges: [
    {
      id: 2,
      name: "边线-法兰1",
      parentId: 0,
      edgeIndex: 0,
      length: WALL_L,
      angleDeg: 90,
      radius: 0.1,
      reverse: true,
      contour: frontContour(1047),
    },
    {
      id: 3,
      name: "边线-法兰2",
      parentId: 0,
      edgeIndex: 1,
      length: WALL_L,
      angleDeg: 90,
      radius: 0.1,
      reverse: true,
    },
    {
      id: 4,
      name: "边线-法兰3",
      parentId: 0,
      edgeIndex: contour.length - 1,
      length: WALL_L,
      angleDeg: 90,
      radius: 0.1,
      reverse: true,
    },
  ],
  history: [
    { id: 1, name: "基体-法兰1", type: "baseFlange", regions: [0], sourceType: "SMBaseFlange" },
    { id: 2, name: "边线-法兰1", type: "edgeFlange", regions: [2], dependsOn: [1], sourceType: "EdgeFlange" },
    { id: 3, name: "边线-法兰2", type: "edgeFlange", regions: [3], dependsOn: [1], sourceType: "EdgeFlange" },
    { id: 4, name: "边线-法兰3", type: "edgeFlange", regions: [4], dependsOn: [1], sourceType: "EdgeFlange" },
    { id: 5, name: "切除-拉伸2", type: "cut", throughAll: true, dependsOn: [2], sourceType: "ICE" },
    {
      id: 6,
      name: "切除-拉伸3",
      type: "cut",
      holes: [{ regionId: 0, index: 0 }, { regionId: 0, index: 1 }],
      throughAll: true,
      dependsOn: [1],
      sourceType: "ICE",
    },
    {
      id: 7,
      name: "切除-拉伸4",
      type: "cut",
      holes: [{ regionId: 0, index: 2 }, { regionId: 0, index: 3 }],
      throughAll: true,
      dependsOn: [1],
      sourceType: "Cut",
    },
    { id: 8, name: "圆角1", type: "fillet", regions: [0], radius: 3, dependsOn: [1], sourceType: "Fillet" },
  ],
};

function meshVolumeAndBbox(s: Feudal3dSheetSpec) {
  const g = buildSheetGeometry(sheetSpecToSheetPart(s)).geometry;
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
  if (ia) {
    for (let i = 0; i + 2 < ia.length; i += 3) tri(ia[i], ia[i + 1], ia[i + 2]);
  } else {
    for (let i = 0; i + 2 < pos.count; i += 3) tri(i, i + 1, i + 2);
  }
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.count; i++) for (let k = 0; k < 3; k++) {
    const v = arr[i * 3 + k];
    if (v < mn[k]) mn[k] = v;
    if (v > mx[k]) mx[k] = v;
  }
  return { vol: Math.abs(vol), verts: pos.count, mn, mx, pos };
}

console.log("contour pts", contour.length, "front flange pts", spec.flanges[0].contour!.length);
console.log("notch u", NOTCH_XS.map((x) => R6(x + 523.5)));

const m = meshVolumeAndBbox(spec);
const ratio = m.vol / SW_VOL;
const bbTol = 0.15; // 引擎折弯内 R 下限 0.2，SW 为 0.1，外尺寸差 0.1mm
const bboxOk =
  Math.abs(m.mn[0] - SW_BBOX.mn[0]) < bbTol && Math.abs(m.mx[0] - SW_BBOX.mx[0]) < bbTol &&
  Math.abs(m.mn[1] - SW_BBOX.mn[1]) < bbTol && Math.abs(m.mx[1] - SW_BBOX.mx[1]) < bbTol &&
  Math.abs(m.mn[2] - SW_BBOX.mn[2]) < bbTol && Math.abs(m.mx[2] - SW_BBOX.mx[2]) < bbTol;
const volOk = Math.abs(ratio - 1) < 0.002;
console.log(`体积 f3d=${m.vol.toFixed(2)} SW=${SW_VOL.toFixed(2)} 比=${ratio.toFixed(5)} Δ=${(m.vol - SW_VOL).toFixed(1)} ${volOk ? "✓" : "✗"}`);
console.log(`bbox f3d [${m.mn.map((v) => v.toFixed(3))}] .. [${m.mx.map((v) => v.toFixed(3))}] ${bboxOk ? "✓" : "✗"} verts=${m.verts}`);

if (!process.argv.includes("--apply")) {
  console.log("dry-run");
  process.exit(volOk && bboxOk ? 0 : 2);
}
if (!(volOk && bboxOk)) {
  console.error("体积或 bbox 未过，不写盘");
  process.exit(1);
}

const doc = JSON.parse(readFileSync(PROJECT, "utf8"));
const key = Object.keys(doc.parts).find((k) => k.includes(PART_SUFFIX));
if (!key) throw new Error("找不到零件");
const bak = PROJECT.replace(/\.f3d\.json$/, `.f3d.json.bak-chain-guard-${Date.now()}`);
copyFileSync(PROJECT, bak);
doc.parts[key] = { bodies: 1, sheet: spec };
writeFileSync(PROJECT, JSON.stringify(doc), "utf8");
console.log("备份:", bak);
console.log("已替换:", key);

const pos: number[] = [];
const arr = m.pos.array as ArrayLike<number>;
for (let i = 0; i < m.pos.count * 3; i++) pos.push(arr[i]);
writeFileSync("C:/code/code/_tmp_sw_test/sheet-probe/chain-guard-f3d-mesh.json", JSON.stringify({ pos }));
