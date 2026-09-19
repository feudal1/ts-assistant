import { readFileSync, writeFileSync } from "node:fs";
import Module from "manifold-3d";
import { evaluateNativeBody } from "../src/feudal3dSolidKernel.js";
import type { NativeBody } from "../src/feudal3dNative.js";
import { getMyDataRoot } from "./sw-ai/runLog.js";

type FaceRow = { meshVertices?: number[][]; meshIndices?: number[] };
const outDir = `${getMyDataRoot().replace(/\\/g, "/")}/feudal3d_projects`;
const raw = JSON.parse(readFileSync(`${outDir}/40x60x288方管4-面网格素材.json`, "utf8"));
const rows: FaceRow[] = raw.partFaceCloudRows || [];

// SW 实测网格体积（有向四面体）
let capturedVolume = 0;
const capMin = [Infinity, Infinity, Infinity], capMax = [-Infinity, -Infinity, -Infinity];
for (const row of rows) {
  const v = row.meshVertices!, idx = row.meshIndices!;
  for (const p of v) for (let k = 0; k < 3; k++) { capMin[k] = Math.min(capMin[k], p[k]); capMax[k] = Math.max(capMax[k], p[k]); }
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const [a, b, c] = [v[idx[i]], v[idx[i + 1]], v[idx[i + 2]]];
    capturedVolume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
}
capturedVolume = Math.abs(capturedVolume);
console.log(`SW 实测: 体积=${capturedVolume.toFixed(0)}mm³ bbox=${capMin.map(v => +v.toFixed(1))}~${capMax.map(v => +v.toFixed(1))}`);

// —— 参数化特征（从面数据反推的精确值） ——
// 圆角矩形环：rect 半宽/半高 + 角半径，每 90° 圆弧细分为 seg 段
function roundedRect(hx: number, hy: number, r: number, seg: number): number[][] {
  const pts: number[][] = [];
  const corners: [number, number, number][] = [ // 圆心 (cx,cy)、起始角
    [hx - r, -hy + r, -Math.PI / 2], [hx - r, hy - r, 0], [-hx + r, hy - r, Math.PI / 2], [-hx + r, -hy + r, Math.PI],
  ];
  for (const [cx, cy, a0] of corners) {
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (i / seg) * (Math.PI / 2);
      pts.push([+(cx + r * Math.cos(a)).toFixed(3), +(cy + r * Math.sin(a)).toFixed(3)]);
    }
  }
  return pts;
}
const OUTER = roundedRect(30, 20, 3, 24); // 外轮廓 60x40 R3
const INNER = roundedRect(28, 18, 1, 12); // 内腔 56x36 R1（壁厚均匀 2）
const TAB = [ // 顶部凸台截面（u=世界Y, v=世界Z）：10 宽，2 直壁 + 1 斜坡过渡到 8 宽顶面
  [0, 0], [10, 0], [10, 2], [9, 3], [1, 3], [0, 2],
];
function hexLoop(cx: number, cy: number, r: number): number[][] { // 六角孔，角点沿 v 轴
  const pts: number[][] = [];
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 3;
    pts.push([+(cx + r * Math.cos(a)).toFixed(3), +(cy + r * Math.sin(a)).toFixed(3)]);
  }
  return pts;
}

const body: NativeBody = {
  type: "extrusion",
  name: "空心方管 60x40x2（R3/R1 圆角）",
  origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], axis: [0, 0, 1], depth: 288,
  loops: [OUTER, INNER],
  operations: [
    { // 底部窗口：−Y 面 X 9.5..30 × Z 41.5..102.5，穿透 2mm 壁（含角部）
      id: "cut-window", name: "切除-拉伸6（底部窗口）", type: "cutSketch",
      profile: { x: [0, 0, 1], y: [1, 0, 0], loops: [[[41.5, 9.5], [102.5, 9.5], [102.5, 30], [41.5, 30]]] },
      origin: [0, -20, 0], axis: [0, 1, 0], depth: 7,
      diameter: 0, width: 0, height: 0,
    },
    { // 六角孔 ×2：−X 壁贯穿，对边 11.2（外接圆 R6.45），角点沿 Z
      id: "hex-lower", name: "切除-六角孔1（下）", type: "cutSketch",
      profile: { x: [0, 1, 0], y: [0, 0, 1], loops: [hexLoop(0, 24.75, 6.45)] },
      origin: [-30, 0, 0], axis: [1, 0, 0], depth: 2,
      diameter: 0, width: 0, height: 0,
    },
    {
      id: "hex-upper", name: "切除-六角孔2（上）", type: "cutSketch",
      profile: { x: [0, 1, 0], y: [0, 0, 1], loops: [hexLoop(0, 119.75, 6.45)] },
      origin: [-30, 0, 0], axis: [1, 0, 0], depth: 2,
      diameter: 0, width: 0, height: 0,
    },
    { // 顶部凸台 ×2：±X 壁顶，10 宽 × 高 3，45° 斜坡收至 8 宽顶面
      id: "tab-plus-x", name: "凸台-拉伸1（+X 顶部凸台）", type: "addSketch",
      profile: { x: [0, 1, 0], y: [0, 0, 1], loops: [TAB] },
      origin: [28, -5, 288], axis: [1, 0, 0], depth: 2,
      diameter: 0, width: 0, height: 0,
    },
    {
      id: "tab-minus-x", name: "凸台-拉伸2（−X 顶部凸台）", type: "addSketch",
      profile: { x: [0, 1, 0], y: [0, 0, 1], loops: [TAB] },
      origin: [-30, -5, 288], axis: [1, 0, 0], depth: 2,
      diameter: 0, width: 0, height: 0,
    },
  ] as NativeBody["operations"],
};

const kernel = await (Module as any)();
kernel.setup();
const evaluated = evaluateNativeBody(kernel, body);
body.evaluated = evaluated;
console.log(`Feudal3D 重建: 体积=${evaluated.volumeMm3.toFixed(0)}mm³  体积比=${(evaluated.volumeMm3 / capturedVolume).toFixed(4)}`);

const positions = evaluated.positions;
const emin = [Infinity, Infinity, Infinity], emax = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < positions.length; i += 3) for (let k = 0; k < 3; k++) { emin[k] = Math.min(emin[k], positions[i + k]); emax[k] = Math.max(emax[k], positions[i + k]); }
console.log(`重建 bbox: ${emin.map(v => +v.toFixed(1))}~${emax.map(v => +v.toFixed(1))}  三角形=${evaluated.indices.length / 3}`);

if (Math.abs(evaluated.volumeMm3 / capturedVolume - 1) > 0.005) {
  console.error("体积偏差超过 0.5%，不落盘");
  process.exit(1);
}

const docPath = raw.resolvedPartPath || "C:\\工作\\流水线全部打包\\流水线全部打包\\40x60x288方管4.SLDPRT";
const title = raw.resolvedPartName || "40x60x288方管4";
const configuration = "默认";
const snapshot = {
  format: "feudal3d-assembly-2",
  name: title,
  sourcePath: docPath,
  configuration,
  capturedAt: new Date().toISOString(),
  components: [{
    id: `${title}-1`, parentId: "", name: `${title}-1`, path: docPath, configuration,
    assembly: false, suppressed: false, hidden: false, fixed: true,
    transformSI: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1],
  }],
  mates: [],
  warnings: [],
  parts: { [`${docPath}|${configuration}`]: { bodies: 1, nativeBodies: [body] } },
  units: "mm（变换矩阵平移为米，前端×1000）",
  constraintMode: "feudal3d-native-rebuild",
};

for (const out of [
  `${outDir}/40x60x288方管4.f3d.json`,
  `${outDir}/40x60x288方管4-快照注入用.json`,
  "C:/Users/Administrator/Downloads/40x60x288方管4.f3d.json",
]) writeFileSync(out, JSON.stringify(snapshot));
console.log("saved:", `${outDir}/40x60x288方管4.f3d.json 等 3 处`);
