import { leadAwayFrom, regionAtPoint, sketchRegions, type Pt } from "../src/sketchRegions.ts";

function rect(x0: number, y0: number, x1: number, y1: number): Pt[] {
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

function area(loop: Pt[]): number {
  let s = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

const whole = rect(0, 0, 100, 40);
const plain = sketchRegions([whole], []);
if (plain.length !== 1) throw new Error(`未切开时应是 1 块，得到 ${plain.length}`);
if (Math.abs(area(plain[0].outer) - 4000) > 1) throw new Error(`整块面积应为 4000，得到 ${area(plain[0].outer)}`);
if (regionAtPoint(plain, 12, 7) !== 0) throw new Error("面内偏心点应能选中整块");
if (regionAtPoint(plain, 50, 20) !== 0) throw new Error("中心点也应选中");
if (regionAtPoint(plain, -5, 7) !== null) throw new Error("面外不应选中");

const split = sketchRegions([whole], [[{ x: 50, y: -10 }, { x: 50, y: 80 }]]);
if (split.length !== 2) throw new Error(`竖线应切成 2 块，得到 ${split.length}`);
const sum = split.reduce((n, r) => n + area(r.outer), 0);
if (Math.abs(sum - 4000) > 5) throw new Error(`两块面积之和应为 4000，得到 ${sum}`);
const left = regionAtPoint(split, 12, 7);
const right = regionAtPoint(split, 88, 33);
if (left === null || right === null || left === right) throw new Error(`偏心点应分别落在两块上，left=${left} right=${right}`);
if (regionAtPoint(split, 50, 20) === null) throw new Error("切缝上的点仍应算在某一块内");

const holed = sketchRegions([whole, rect(20, 10, 40, 30)], []);
if (holed.length !== 1 || holed[0].holes.length !== 1) throw new Error(`带孔应是 1 块 1 孔，得到 ${holed.length} 块 ${holed[0]?.holes.length} 孔`);
if (regionAtPoint(holed, 12, 7) !== 0) throw new Error("孔外的面内点应选中");
if (regionAtPoint(holed, 30, 20) !== null) throw new Error("孔内不应选中材料");

const two = sketchRegions([rect(0, 0, 10, 10), rect(30, 0, 40, 8)], []);
if (two.length !== 2) throw new Error(`两个分开的矩形应是 2 块，得到 ${two.length}`);
if (regionAtPoint(two, 3, 4) === regionAtPoint(two, 35, 2)) throw new Error("两块应能分别点中");

const corner = sketchRegions(
  [whole],
  [[
    { x: 70, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 20 },
    { x: 70, y: 20 },
    { x: 70, y: 0 },
  ]],
);
if (corner.length < 2) throw new Error(`角上的封闭切线应切开，得到 ${corner.length} 块`);
const cornerSum = corner.reduce((n, r) => n + area(r.outer), 0);
if (Math.abs(cornerSum - 4000) > 8) throw new Error(`切开后面积之和应仍约 4000，得到 ${cornerSum}`);
const bite = regionAtPoint(corner, 90, 10);
const rest = regionAtPoint(corner, 10, 10);
if (bite === null || rest === null || bite === rest) throw new Error("角上那一块和其余部分应能分开点");

const cutHole = sketchRegions([whole, rect(10, 10, 30, 30)], [[{ x: 60, y: -5 }, { x: 60, y: 50 }]]);
if (cutHole.length !== 2) throw new Error(`孔没被切到时仍应是 2 块，得到 ${cutHole.length}`);
const withHole = cutHole.find((r) => r.holes.length === 1);
const open = cutHole.find((r) => r.holes.length === 0);
if (!withHole || !open) throw new Error("只有穿过孔左边的那块应该带孔");
if (regionAtPoint(cutHole, 15, 20) !== null) throw new Error("孔内仍然不能选中");
if (regionAtPoint(cutHole, 40, 20) === null) throw new Error("孔和切缝之间的材料应能选中");

function circle(cx: number, cy: number, r: number, n = 32): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  pts.push({ ...pts[0] });
  return pts;
}

const plate = rect(0, 0, 100, 100);
const ring = sketchRegions([plate], [circle(50, 50, 20)]);
const insideDisk = regionAtPoint(ring, 50, 50);
const outsideDisk = regionAtPoint(ring, 8, 8);
if (insideDisk === null || outsideDisk === null || insideDisk === outsideDisk) {
  throw new Error(`圆内和圆外应是两块，圆内=${insideDisk} 圆外=${outsideDisk} 共 ${ring.length} 块`);
}

const crossing = sketchRegions([plate], [circle(50, 50, 70)]);
const insideCross = regionAtPoint(crossing, 50, 50);
const cornerOut = regionAtPoint(crossing, 0.15, 0.15);
if (insideCross === null || cornerOut === null || insideCross === cornerOut) {
  throw new Error(`圆切过矩形时，圆外角上那块也应能点中，圆内=${insideCross} 角=${cornerOut} 共 ${crossing.length} 块`);
}

const longCut = sketchRegions([rect(10, 10, 30, 20)], [[{ x: 0, y: 15 }, { x: 1000, y: 15 }]]);
if (longCut.length !== 2) throw new Error(`长切线只擦过草图时也应切开，得到 ${longCut.length}`);

const led = leadAwayFrom(split[0].outer, [split[1].outer]);
const other = split[1].outer;
let minD = Infinity;
for (let i = 0; i < other.length; i++) {
  const a = other[i];
  const b = other[(i + 1) % other.length];
  const p = led[0];
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const len2 = abx * abx + aby * aby;
  const t = len2 < 1e-12 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2));
  minD = Math.min(minD, Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t)));
}
if (minD < 1) throw new Error("环的起点应离开共边，避免被认成对方的孔");

console.log("sketch regions ok", { pieces: split.length, corner: corner.length });
