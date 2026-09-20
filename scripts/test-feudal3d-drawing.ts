import * as THREE from "three";
import { buildSheetGeometry } from "../src/feudal3dSheet.ts";
import { buildFeudal3dDrawing, type Feudal3dDrawingInput } from "../src/feudal3dDrawing.ts";
import { mkdirSync, writeFileSync } from "node:fs";

const outDir = "scripts/out-feudal3d-drawing";
mkdirSync(outDir, { recursive: true });

function meshOf(g: THREE.BufferGeometry) {
  const p = g.getAttribute("position");
  return { positions: Array.from(p.array as Float32Array), indices: g.index ? Array.from(g.index.array as ArrayLike<number>) : undefined };
}

function assertSvg(name: string, svg: string, mustContain: string[]) {
  if (!svg.startsWith("<svg")) throw new Error(`${name}: 不是 SVG`);
  if (svg.includes("NaN") || svg.includes("Infinity")) throw new Error(`${name}: 含 NaN/Infinity`);
  if (!svg.includes(`viewBox="0 0 297 210"`)) throw new Error(`${name}: 图纸尺寸不是 A4`);
  for (const s of mustContain) if (!svg.includes(s)) throw new Error(`${name}: 缺少「${s}」`);
}

function assertDxf(name: string, dxf: string | undefined) {
  if (!dxf) throw new Error(`${name}: 缺少 DXF`);
  if (!dxf.includes("AC1009")) throw new Error(`${name}: 不是 DXF R12`);
  if (!dxf.includes("\r\n")) throw new Error(`${name}: 不是 CRLF`);
  if (!dxf.includes("LINE") || !dxf.includes("EOF")) throw new Error(`${name}: 缺少 LINE/EOF`);
  if (dxf.includes("LWPOLYLINE") || dxf.includes("AcDb") || dxf.includes("${ENTITIES}")) {
    throw new Error(`${name}: 含 R2000/模板残留，AutoCAD 会崩`);
  }
  if (dxf.includes("NaN") || dxf.includes("Infinity")) throw new Error(`${name}: 含 NaN/Infinity`);
}

// ===== 钣金件：80×50 基体法兰 + 相邻两条 90° 边线法兰 =====
const sheetPart = {
  thickness: 2,
  kFactor: 0.5,
  contour: [
    new THREE.Vector2(-40, -25),
    new THREE.Vector2(40, -25),
    new THREE.Vector2(40, 25),
    new THREE.Vector2(-40, 25),
  ],
  plane: {
    origin: new THREE.Vector3(0, 0, 0),
    x: new THREE.Vector3(1, 0, 0),
    y: new THREE.Vector3(0, 0, -1),
    n: new THREE.Vector3(0, 1, 0),
  },
  dir: 1 as const,
  flanges: [
    { id: 2, name: "边线法兰1", parentId: 0, edgeIndex: 1, length: 30, angleDeg: 90, radius: 2 },
    { id: 3, name: "边线法兰2", parentId: 0, edgeIndex: 2, length: 25, angleDeg: 90, radius: 2 },
  ],
};
const folded = buildSheetGeometry(sheetPart);
const sheetInput: Feudal3dDrawingInput = {
  name: "测试支架",
  material: "不锈钢",
  quantity: 2,
  sheetPart,
  meshes: [meshOf(folded.geometry)],
};
const t0 = Date.now();
const doc = buildFeudal3dDrawing(sheetInput);
const elapsed = Date.now() - t0;
if (doc.sheets.length !== 2) throw new Error(`钣金应出 2 张（四视图+下料展开），实际 ${doc.sheets.length}`);
assertSvg("钣金·四视图", doc.sheets[0].svg, ["主视图", "平板型式", "折弯上 R2·90°", "名称", "材质", "测试支架", "不锈钢"]);
assertSvg("钣金·下料展开", doc.sheets[1].svg, ["下料展开", "名称"]);
assertDxf("钣金·四视图", doc.sheets[0].dxf);
assertDxf("钣金·下料展开", doc.sheets[1].dxf);
if (!/^(\d+(\.\d+)?:1|1:\d+(\.\d+)?)$/.test(doc.scaleText)) throw new Error(`比例文本异常: ${doc.scaleText}`);
writeFileSync(`${outDir}/sheet-views.svg`, doc.sheets[0].svg);
writeFileSync(`${outDir}/sheet-blank.svg`, doc.sheets[1].svg);
console.log(`ok sheet drawing: sheets=${doc.sheets.length} scale=${doc.scaleText} tris=${folded.geometry.getAttribute("position").count / 3} ${elapsed}ms`);

// ===== 实体件：两个正交拉伸盒（多实体合并出图） =====
const box1 = new THREE.BoxGeometry(120, 60, 20);
box1.translate(0, 0, 10);
const box2 = new THREE.BoxGeometry(40, 40, 50);
box2.translate(-30, 0, 35);
const solidInput: Feudal3dDrawingInput = {
  name: "F3D-0001 底座",
  material: "45 钢",
  quantity: 1,
  meshes: [meshOf(box1), meshOf(box2)],
};
const doc2 = buildFeudal3dDrawing(solidInput);
if (doc2.sheets.length !== 1) throw new Error(`实体应出 1 张（等轴测在第四格），实际 ${doc2.sheets.length}`);
assertSvg("实体·四视图", doc2.sheets[0].svg, ["主视图", "等轴测", "名称", "120.0"]);
assertDxf("实体·四视图", doc2.sheets[0].dxf);
writeFileSync(`${outDir}/solid-views.svg`, doc2.sheets[0].svg);
console.log(`ok solid drawing: sheets=${doc2.sheets.length} scale=${doc2.scaleText}`);

// ===== 空输入必须报错 =====
try {
  buildFeudal3dDrawing({ name: "空", material: "", quantity: 1, meshes: [] });
  throw new Error("空输入应抛错");
} catch (e) {
  if (!String(e).includes("没有可出图的几何")) throw e;
}
console.log("PASS feudal3d drawing: sheet 2-sheets + solid iso + empty guard");
