import * as THREE from "three";
import { bodyGeometry } from "../src/feudal3dNative.ts";
import { appendSketchLoop, mirrorPointList, rotatePointList, samePointLoop, translatePointList } from "../src/feudal3dEngine.ts";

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
