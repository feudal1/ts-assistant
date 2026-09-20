// 斜滚筒-无动力滚筒支撑板：凸台拉伸体 → 钣金（基体法兰 + 边线法兰 + M6 孔 + 圆角）
// 几何来源：SW 零件精确 STEP（无动力滚筒支撑板-exact.step）与特征树（无动力滚筒支撑板-feature-tree.json）
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import * as THREE from "three";
import { buildSheetGeometry, sheetSpecToSheetPart, type Feudal3dSheetSpec } from "../src/feudal3dSheet.ts";

const PROJECT = "C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json";
const PART_KEY_SUFFIX = "斜滚筒-无动力滚筒支撑板.SLDPRT";

const T = 4.75;

// —— 基体轮廓（CCW）：矩形 40×52.25 + 顶部 R20 半圆（圆心 (0,38)，顶点 y=58）
const arc: number[][] = [];
for (let i = 1; i <= 89; i++) {
  const a = (i * Math.PI) / 90; // 0..180°，2°一步
  arc.push([+(20 * Math.cos(a)).toFixed(6), +(38 + 20 * Math.sin(a)).toFixed(6)]);
}
const contour: number[][] = [[-20, -14.25], [20, -14.25], [20, 38], ...arc, [-20, 38]];

// —— 基体中心 Ø9 孔（草图1 内环，圆心 (0,38)）
const circle = (cx: number, cy: number, r: number, n = 96): number[][] =>
  Array.from({ length: n }, (_, i) => [+(cx + r * Math.cos((i * 2 * Math.PI) / n)).toFixed(6), +(cy + r * Math.sin((i * 2 * Math.PI) / n)).toFixed(6)]);
const holes = [circle(0, 38, 4.5)];

// —— 边线法兰：前缘 y=-14.25 整边，内 R1、90° 反向折弯（外弧自基板底面起），高 34.25（外尺寸 40）
// 法兰局部坐标 u 沿边（0 在 x=-20），v 自切线（z=1）起量；M6 底孔 Ø5 于 (±12.5, 20.25)
const flangeHoles = [circle(7.5, 19.25, 2.5), circle(32.5, 19.25, 2.5)];

const sheet: Feudal3dSheetSpec = {
  thickness: T,
  kFactor: 0.5,
  plane: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] },
  dir: -1,
  contour,
  holes,
  flanges: [
    {
      id: 2,
      name: "边线-法兰1",
      parentId: 0,
      edgeIndex: 0,
      length: 34.25,
      angleDeg: 90,
      radius: 1,
      reverse: true,
      contour: [[0, 0], [40, 0], [40, 34.25], [0, 34.25]],
      holes: flangeHoles,
    },
  ],
  history: [
    { id: 1, name: "基体-法兰1", type: "baseFlange", regions: [0], sourceType: "SMBaseFlange" },
    { id: 2, name: "边线-法兰1", type: "edgeFlange", regions: [2], dependsOn: [1], sourceType: "EdgeFlange" },
    { id: 3, name: "M6 螺纹孔1", type: "cut", holes: [{ regionId: 2, index: 0 }, { regionId: 2, index: 1 }], diameter: 5, throughAll: true, dependsOn: [2], sourceType: "HoleWzd" },
    { id: 4, name: "圆角1", type: "fillet", regions: [2], radius: 3, dependsOn: [2], sourceType: "Fillet" },
  ],
};

// —— 写入工程（先备份）
const doc = JSON.parse(readFileSync(PROJECT, "utf8"));
const key = Object.keys(doc.parts).find((k) => k.includes(PART_KEY_SUFFIX));
if (!key) throw new Error("工程里找不到目标零件");
if (!doc.parts[key].nativeBodies) throw new Error("目标零件已经不是凸台体，中止");
const bak = PROJECT.replace(/\.f3d\.json$/, `.f3d.json.bak-unpowered-support-${Date.now()}`);
copyFileSync(PROJECT, bak);
doc.parts[key] = { bodies: 1, sheet };
writeFileSync(PROJECT, JSON.stringify(doc), "utf8");
console.log("备份:", bak);
console.log("已替换零件:", key);

// —— 验证：按工程文件实际内容重建网格，对体积/包围盒
const built = buildSheetGeometry(sheetSpecToSheetPart(JSON.parse(readFileSync(PROJECT, "utf8")).parts[key].sheet));
const p = built.geometry.getAttribute("position");
let vol = 0;
{
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) vol += a.fromBufferAttribute(p, i).dot(b.fromBufferAttribute(p, i + 1).cross(c.fromBufferAttribute(p, i + 2))) / 6;
}
const bb = new THREE.Box3();
for (let i = 0; i < p.count; i++) bb.expandByPoint(new THREE.Vector3().fromBufferAttribute(p, i));
console.log(`体积 ${vol.toFixed(1)} mm³（SW 19919.7）；bbox x[${bb.min.x},${bb.max.x}] y[${bb.min.y},${bb.max.y}] z[${bb.min.z},${bb.max.z}]`);
console.log(`顶点 ${p.count}；可做法兰边 ${built.edges.length}`);

const pos: number[] = [];
for (let i = 0; i < p.count; i++) pos.push(p.getX(i), p.getY(i), p.getZ(i));
writeFileSync("C:/code/code/_tmp_sw_test/sheet-probe/无动力滚筒支撑板-f3d-mesh.json", JSON.stringify({ pos }), "utf8");
console.log("网格已导出");
