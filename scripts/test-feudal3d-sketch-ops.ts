import * as THREE from "three";
import { bodyGeometry, nativeFeatureOnPlane, type NativeBody } from "../src/feudal3dNative.ts";
import { appendSketchLoop, circularSketchCopies, extrudeTravelToDatumOffset, linearSketchCopies, mirrorPointList, rotatePointList, samePointLoop, translatePointList } from "../src/feudal3dEngine.ts";

const rect = [
  { x: 20, y: 5 },
  { x: 30, y: 5 },
  { x: 30, y: 15 },
  { x: 20, y: 15 },
];

const mirrored = mirrorPointList(rect, "y", 0, 0);
if (mirrored[0].x !== -20 || mirrored[1].x !== -30) throw new Error(`左右镜像应落到负 X，得到 ${JSON.stringify(mirrored)}`);
if (samePointLoop(rect, mirrored)) throw new Error("偏离原点的矩形不应与镜像重合");

const centered = [
  { x: -5, y: -2 },
  { x: 5, y: -2 },
  { x: 5, y: 2 },
  { x: -5, y: 2 },
];
const self = mirrorPointList(centered, "y", 0, 0);
if (!samePointLoop(centered, self)) throw new Error("关于自身对称轴的镜像应判为重合");
const beside = mirrorPointList(centered, "y", 5, 0);
if (beside.some((p) => p.x < 5 - 1e-6)) throw new Error("贴右边界镜像应落到 X≥5");
if (samePointLoop(centered, beside)) throw new Error("贴边镜像不应与原轮廓重合");

const row = translatePointList(rect, 40, 0);
if (row[0].x !== 60) throw new Error("线性阵列平移错误");

const spun = rotatePointList([{ x: 10, y: 0 }], 0, 0, Math.PI / 2);
if (Math.abs(spun[0].x) > 1e-6 || Math.abs(spun[0].y - 10) > 1e-6) throw new Error(`环形阵列旋转错误 ${JSON.stringify(spun)}`);

const seed = [{ pts: rect, closed: true }];
const rowCopies = linearSketchCopies(seed, 40, 0, 3);
if (rowCopies.length !== 2 || rowCopies[0].pts[0].x !== 60 || rowCopies[1].pts[0].x !== 100) {
  throw new Error(`草图阵列应得到两份，间距 40，实际 ${JSON.stringify(rowCopies.map((c) => c.pts[0]))}`);
}
const diag = linearSketchCopies(seed, 0, -10, 2);
if (diag.length !== 1 || diag[0].pts[0].y !== -5) throw new Error("草图阵列 Y 向反向间距错误");

const ring = circularSketchCopies([{ pts: [{ x: 10, y: 0 }], closed: false }], 0, 0, 4, 360);
if (ring.length !== 3) throw new Error(`整圆 4 份应只有 3 个副本，实际 ${ring.length}`);
const at90 = ring[0].pts[0];
if (Math.abs(at90.x) > 1e-6 || Math.abs(at90.y - 10) > 1e-6) throw new Error(`整圆第一份应在 (0,10)，实际 ${JSON.stringify(at90)}`);
const arc = circularSketchCopies([{ pts: [{ x: 10, y: 0 }], closed: false }], 0, 0, 3, 180);
if (arc.length !== 2) throw new Error("180° 共 3 份应有 2 个副本");
const mid = arc[0].pts[0];
const end = arc[1].pts[0];
if (Math.abs(mid.x) > 1e-6 || Math.abs(mid.y - 10) > 1e-6) throw new Error(`180° 中间份应在 (0,10)，实际 ${JSON.stringify(mid)}`);
if (Math.abs(end.x + 10) > 1e-6 || Math.abs(end.y) > 1e-6) throw new Error(`180° 末份应在 (-10,0)，实际 ${JSON.stringify(end)}`);

const loops = [
  [[0, 0], [10, 0], [10, 8], [0, 8]],
  [[30, 0], [40, 0], [40, 8], [30, 8]],
];
const g = bodyGeometry({
  type: "extrusion",
  name: "阵列",
  origin: [0, 0, 0],
  x: [1, 0, 0],
  y: [0, 1, 0],
  axis: [0, 0, 1],
  depth: 6,
  loops,
});
g.computeBoundingBox();
const box = g.boundingBox!;
const width = box.max.x - box.min.x;
if (width < 39) throw new Error(`两段轮廓拉伸后宽度应覆盖 0～40，实际 ${width}`);
const single = new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(10, 0), new THREE.Vector2(10, 8), new THREE.Vector2(0, 8)]), { depth: 6, bevelEnabled: false });
if (g.getAttribute("position").count <= single.getAttribute("position").count) throw new Error("阵列拉伸顶点数应多于单轮廓");
g.dispose();
single.dispose();

console.log("feudal3d sketch mirror/pattern ok");


/** 模拟：完成形状 A 后画形状 B，两环都应保留（对应 stash/extraPolys 累加） */
const shapeA: { x: number; y: number }[] = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 8 },
  { x: 0, y: 8 },
];
const shapeB: { x: number; y: number }[] = [
  { x: 20, y: 0 },
  { x: 30, y: 0 },
  { x: 30, y: 8 },
  { x: 20, y: 8 },
];
let sketchLoops: { x: number; y: number }[][] = [];
sketchLoops = appendSketchLoop(sketchLoops, shapeA);
sketchLoops = appendSketchLoop(sketchLoops, shapeB);
if (sketchLoops.length !== 2) throw new Error(`应保留两段轮廓，实际 ${sketchLoops.length}`);
if (samePointLoop(sketchLoops[0], shapeA) === false) throw new Error("形状 A 丢失或被改写");
if (samePointLoop(sketchLoops[1], shapeB) === false) throw new Error("形状 B 丢失或被改写");
// 切换工具不应等价于清空：再追加第三段后仍有 A/B
const shapeC = translatePointList(shapeA, 0, 20);
sketchLoops = appendSketchLoop(sketchLoops, shapeC);
if (sketchLoops.length !== 3) throw new Error("切换工具后继续画应累加，不应清空");
if (!samePointLoop(sketchLoops[0], shapeA) || !samePointLoop(sketchLoops[1], shapeB)) {
  throw new Error("累加第三段时不应破坏已有 A/B");
}

const multi = bodyGeometry({
  type: "extrusion",
  name: "连续两图",
  origin: [0, 0, 0],
  x: [1, 0, 0],
  y: [0, 1, 0],
  axis: [0, 0, 1],
  depth: 4,
  loops: sketchLoops.slice(0, 2).map((l) => l.map((p) => [p.x, p.y])),
});
multi.computeBoundingBox();
const mw = multi.boundingBox!.max.x - multi.boundingBox!.min.x;
if (mw < 29) throw new Error(`两段草图拉伸宽度应覆盖 0～30，实际 ${mw}`);
multi.dispose();

console.log("feudal3d sketch accumulate A+B ok");

const square = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const baseBody: NativeBody = {
  type: "extrusion",
  name: "拉伸 1",
  origin: [0, 0, 0],
  x: [1, 0, 0],
  y: [0, 1, 0],
  axis: [0, 0, 1],
  depth: 20,
  loops: [square(0, 0, 10, 10)],
  operations: [{
    id: "boss",
    name: "草图凸台",
    type: "addSketch",
    origin: [2, 2, 19.99],
    axis: [0, 0, 1],
    depth: 5.01,
    diameter: 0,
    width: 0,
    height: 0,
    profile: { x: [1, 0, 0], y: [0, 1, 0], loops: [square(0, 0, 4, 4)] },
  }],
};
const baseTop = nativeFeatureOnPlane(baseBody, [0, 0, 1], [8, 8, 20]);
if (baseTop?.opId) throw new Error(`基体顶面应编辑基体，实际 ${baseTop.opId}`);
const baseSide = nativeFeatureOnPlane(baseBody, [1, 0, 0], [10, 5, 10]);
if (baseSide?.opId) throw new Error("基体侧面应编辑基体");
const bossTop = nativeFeatureOnPlane(baseBody, [0, 0, 1], [4, 4, 25]);
if (bossTop?.opId !== "boss") throw new Error(`凸台顶面应编辑凸台，实际 ${bossTop?.opId}`);
const bossFoot = nativeFeatureOnPlane(baseBody, [0, 0, 1], [4, 4, 20]);
if (bossFoot?.opId !== "boss") throw new Error("落在凸台轮廓里的共面应编辑凸台");
console.log("feudal3d double-click feature face ok");

const up: [number, number, number] = [0, 1, 0];
const onDatum = extrudeTravelToDatumOffset([0, 0, 0], up, up, 30);
if (onDatum !== 30) throw new Error(`上视草图偏移 30 应拉 30，实际 ${onDatum}`);
const above = extrudeTravelToDatumOffset([0, 24, 0], up, up, 40);
if (above == null || Math.abs(above - 16) > 1e-6) throw new Error(`顶面 y=24 到偏移 40 应是 16，实际 ${above}`);
const inward = extrudeTravelToDatumOffset([0, 24, 0], up, up, 10);
if (inward == null || inward >= 0) throw new Error(`偏移面在草图下方时应为负，实际 ${inward}`);
const side = extrudeTravelToDatumOffset([10, 12, 0], [1, 0, 0], up, 40);
if (side !== null) throw new Error("侧面草图不应能用上视基准面偏移");
console.log("feudal3d datum offset extrude ok");
