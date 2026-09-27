import * as THREE from "three";
import assert from "node:assert/strict";
import { buildSheetFlatGeometry, buildSheetGeometry, sheetBendAllowance, sheetBendDeduction, sheetFlatLayout, sheetKFactor, sheetOutsideSetback, sheetType4Deduction, sheetUnfoldDeduction } from "../src/feudal3dSheet.ts";

const part = {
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
  ],
};

// Hole walls must face into the void for either contour winding and either material direction.
function signedVolume(g: THREE.BufferGeometry): number {
  const p = g.getAttribute('position'); let sum = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) sum += a.fromBufferAttribute(p, i).dot(b.fromBufferAttribute(p, i + 1).cross(c.fromBufferAttribute(p, i + 2))) / 6;
  return sum;
}
for (const clockwise of [false, true]) for (const dir of [1, -1] as const) {
  const hole = [[-5,-5],[-5,5],[5,5],[5,-5]];
  const sample = {...part, dir, contour: clockwise ? [...part.contour].reverse() : part.contour, holes: [hole], flanges: []};
  assert.ok(Math.abs(signedVolume(buildSheetGeometry(sample).geometry) - (80*50-100)*2) < 0.001);
  assert.ok(Math.abs(signedVolume(buildSheetFlatGeometry(sample)) - (80*50-100)*2) < 0.001);
}

function capTrianglesInsideCircle(g: THREE.BufferGeometry, r: number) {
  const p = g.getAttribute("position");
  let n = 0;
  for (let i = 0; i < p.count; i += 3) {
    const z = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;
    if (z > 0.2 && z < 1.8) continue;
    const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3;
    const y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
    if (x * x + y * y < r * r) n++;
  }
  return n;
}
{
  const circle = Array.from({ length: 96 }, (_, i) => [8 * Math.cos(i * Math.PI / 48), 8 * Math.sin(i * Math.PI / 48)]);
  const xy = { origin: new THREE.Vector3(), x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), n: new THREE.Vector3(0, 0, 1) };
  for (const clockwise of [false, true]) {
    const sample = { ...part, plane: xy, contour: clockwise ? [...part.contour].reverse() : part.contour, holes: [circle], flanges: [] };
    assert.equal(capTrianglesInsideCircle(buildSheetGeometry(sample).geometry, 5), 0, "circular hole must stay empty");
  }
}

// A 13.04-degree lanced tab attaches inside the plate, rather than to its outer edge.
const tabAngle = 13.04 * Math.PI / 180;
const tab = {...part.flanges[0], angleDeg: 13.04, parentId: 0, length: 12,
  attachment: {a:[10,5], b:[10,-5], out:[-1,0]}, contour: [[0,0],[10,0],[10,12],[0,12]]};
const tabPart = {...part, plane:{origin:new THREE.Vector3(),x:new THREE.Vector3(1,0,0),y:new THREE.Vector3(0,1,0),n:new THREE.Vector3(0,0,1)},dir:-1 as const,flanges:[tab]};
const tabEdge=buildSheetGeometry(tabPart).edges.find(e=>e.regionId===tab.id && e.edgeIndex===2)!;
assert.ok(Math.abs(tabEdge.a.x - (10-4*Math.sin(tabAngle)-12*Math.cos(tabAngle)))<1e-8);
assert.ok(Math.abs(tabEdge.a.z - (-4*(1-Math.cos(tabAngle))-12*Math.sin(tabAngle)))<1e-8);
assert.ok(buildSheetGeometry(tabPart).edges.some(e=>e.regionId===0 && e.edgeIndex===tab.edgeIndex),'An internal tab must not occupy the outer perimeter');
console.log('PASS hole winding, internal 13.04-degree attachment and tab tangent coordinates');

const folded = buildSheetGeometry(part);
const pos = folded.geometry.getAttribute("position");
if (!pos || pos.count < 24) throw new Error(`折弯网格顶点过少: ${pos?.count}`);
if (folded.edges.length < 6) throw new Error(`可做法兰边过少: ${folded.edges.length}`);
const flat = buildSheetFlatGeometry(part);
const fp = flat.getAttribute("position");
if (!fp || fp.count < 24) throw new Error(`展开网格顶点过少: ${fp?.count}`);
assert.equal(sheetKFactor(2), 0.35);
assert.equal(sheetKFactor(5), 0.35);
assert.equal(sheetKFactor(5.01), 0.5);
const baMid = sheetBendAllowance(90, 2, 2, 0.5);
if (Math.abs(baMid - Math.PI * 1.5) > 1e-9) throw new Error(`显式 K0.5 应为 π/2·(R+T/2)，实际 ${baMid}`);
assert.equal(sheetType4Deduction(2.75), 4.6);
assert.equal(sheetType4Deduction(1.4), 2.5);
const ba = sheetBendAllowance(90, 2, 2);
const bd = sheetUnfoldDeduction(90, 2, 2);
assert.equal(bd, 3.4);
const ossb = sheetOutsideSetback(90, 2, 2);
assert.ok(Math.abs(ossb - 4) < 1e-9);
const developed = 30 + ossb - bd;
assert.ok(Math.abs(signedVolume(flat) - (84 * 50 + 50 * developed) * 2) < 0.05, `Type4 展开体积，实际 ${signedVolume(flat)}`);
{
  const { pieces, bends } = sheetFlatLayout(part);
  const xs = pieces.flat().map(p => p.x);
  assert.ok(Math.abs(Math.min(...pieces[0].map(p => p.x)) + 40) < 1e-6, "基体应外推 R+T");
  assert.ok(Math.abs(Math.max(...xs) - (40 + ossb + developed)) < 1e-6);
  assert.ok(Math.abs(bends[0].a.x - (40 + ossb + bd / 2)) < 1e-6);
}

// 外角相邻法兰：长边伸出 R+板厚 包住短边，短边贴到角点，中间不留缝。
const adjacent = buildSheetGeometry({
  ...part,
  flanges: [
    part.flanges[0],
    { id: 3, name: "边线法兰2", parentId: 0, edgeIndex: 2, length: 30, angleDeg: 90, radius: 2 },
  ],
});
const ap = adjacent.geometry.getAttribute("position");
const rid = adjacent.geometry.getAttribute("sheetRegion");
if (!ap || ap.count <= pos.count) throw new Error("相邻法兰几何未生成");
let longWrap = 0;
let shortAtCorner = 0;
let shortThroughLong = 0;
let shortBendAtCorner = 0;
for (let i = 0; i < ap.count; i++) {
  const x = ap.getX(i), y = ap.getY(i), z = ap.getZ(i), id = rid.getX(i);
  if (id === 3 && y > 8 && x > 43.5 && z < -24.5) longWrap++;
  if (id === 2 && y > 8 && x > 39.5 && z < -24.5) shortAtCorner++;
  if (id === 2 && y > 8 && x > 44.2) shortThroughLong++;
  if (id === 2 && y < 6 && z < -22) shortBendAtCorner++;
}
if (longWrap < 1) throw new Error("长边法兰未伸出包住短边");
if (shortAtCorner < 1) throw new Error("短边法兰未贴到角点");
if (shortThroughLong > 0) throw new Error(`短边法兰穿出长边外侧: hits=${shortThroughLong}`);
if (shortBendAtCorner > 0) throw new Error(`侧边折弯未从角上裁掉: hits=${shortBendAtCorner}`);
console.log(`ok vertices=${pos.count} edges=${folded.edges.length} type4Developed=${developed.toFixed(3)} wrap long=${longWrap}`);

// 内角：长边停在角点，短边退让板厚，避免穿透。
{
  const notch = {
    ...part,
    contour: [
      new THREE.Vector2(0, 0), new THREE.Vector2(80, 0), new THREE.Vector2(80, 50),
      new THREE.Vector2(50, 50), new THREE.Vector2(50, 20), new THREE.Vector2(10, 20),
      new THREE.Vector2(10, 50), new THREE.Vector2(0, 50),
    ],
    flanges: [
      { id: 2, name: "short", parentId: 0, edgeIndex: 3, length: 20, angleDeg: 90, radius: 2 },
      { id: 3, name: "long", parentId: 0, edgeIndex: 4, length: 20, angleDeg: 90, radius: 2 },
    ],
  };
  const g = buildSheetGeometry(notch);
  const p = g.geometry.getAttribute("position");
  const r = g.geometry.getAttribute("sheetRegion");
  let shortIntoNotch = 0;
  let longPastCorner = 0;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), id = r.getX(i);
    // 凹角在世界 (50, *, -20)。短边应停在约 z=-22（退让板厚），长边停在角点。
    if (id === 2 && y > 8 && z > -21.5) shortIntoNotch++;
    if (id === 3 && y > 8 && (x > 50.5 || z > -19.5)) longPastCorner++;
  }
  if (shortIntoNotch > 0) throw new Error(`内角短边未退让: hits=${shortIntoNotch}`);
  if (longPastCorner > 0) throw new Error("内角长边不应再向外伸出");
  g.geometry.dispose();
  console.log("PASS 内角长边停角点、短边退让板厚");
}

{
  const support = {
    ...part,
    thickness: 2.75,
    contour: [
      new THREE.Vector2(-525, 40.25), new THREE.Vector2(525, 40.25),
      new THREE.Vector2(525, -40.25), new THREE.Vector2(-525, -40.25),
    ],
    flanges: [
      { id: 2, name: "f1", parentId: 0, edgeIndex: 0, length: 30.5, angleDeg: 90, radius: 2, reverse: true, outerLength: 40 },
      { id: 3, name: "f2", parentId: 0, edgeIndex: 2, length: 30.5, angleDeg: 90, radius: 2, reverse: true, outerLength: 40 },
      { id: 4, name: "f3", parentId: 2, edgeIndex: 2, length: 2, angleDeg: 180, radius: 2, outerLength: 15 },
      { id: 5, name: "f4", parentId: 3, edgeIndex: 2, length: 2, angleDeg: 180, radius: 2, outerLength: 15 },
    ],
  };
  const ys = sheetFlatLayout(support).pieces.flat().map(p => p.y);
  const h = Math.max(...ys) - Math.min(...ys);
  assert.ok(Math.abs(h - 181.6) < 0.05, `支撑架 Type4 展开宽应 181.6，实际 ${h}`);
  console.log(`PASS 支撑架 Type4 展开宽 ${h.toFixed(2)}`);
}

// 验证实际输出网格：所有折弯点必须落在同心 R / R+t 圆柱上。
for (const dir of [1, -1] as const) {
  for (const angleDeg of [1, 30, 44, 45, 46, 60, 90, 120, 179]) {
    for (let edgeIndex = 0; edgeIndex < 4; edgeIndex++) {
      const f = { ...part.flanges[0], angleDeg, edgeIndex };
      const built = buildSheetGeometry({ ...part, dir, flanges: [f] });
      const a = part.contour[edgeIndex], b = part.contour[(edgeIndex + 1) % 4];
      const start = new THREE.Vector3(a.x, 0, -a.y);
      const axis = new THREE.Vector3(b.x - a.x, 0, a.y - b.y).normalize();
      const out = new THREE.Vector3(b.y - a.y, 0, b.x - a.x).normalize();
      const n = new THREE.Vector3(0, dir, 0);
      const center = start.clone().addScaledVector(n, 4);
      const p = built.geometry.getAttribute("position");
      // 两个矩形棱柱各 12 个三角形，之后为折弯网格。
      for (let i = 72; i < p.count; i++) {
        const delta = new THREE.Vector3(p.getX(i), p.getY(i), p.getZ(i)).sub(center);
        delta.addScaledVector(axis, -delta.dot(axis));
        const r = delta.length();
        if (Math.min(Math.abs(r - 2), Math.abs(r - 4)) > 1e-5)
          throw new Error(`折弯半径错误 dir=${dir} angle=${angleDeg} edge=${edgeIndex}: ${r}`);
      }
      const angle = angleDeg * Math.PI / 180;
      const tangent = out.clone().multiplyScalar(Math.cos(angle)).addScaledVector(n, Math.sin(angle));
      const expected = center.clone().addScaledVector(n, -4 * Math.cos(angle)).addScaledVector(out, 4 * Math.sin(angle));
      const side = built.edges.find(e => e.regionId === 2 && e.edgeIndex === 3)!;
      if (side.b.distanceTo(expected) > 1e-6 || side.a.clone().sub(side.b).distanceTo(tangent.multiplyScalar(30)) > 1e-6)
        throw new Error(`法兰连接或延伸方向错误 dir=${dir} angle=${angleDeg} edge=${edgeIndex}`);
      built.geometry.dispose();
    }
  }
}
console.log("PASS 72 angle/direction/edge cases: concentric R2/R4 bends and tangent flange connections");

for (const angleDeg of [30, 45, 90, 120]) {
  const normal = buildSheetGeometry({ ...part, flanges: [{ ...part.flanges[0], angleDeg }] });
  const reversed = buildSheetGeometry({ ...part, flanges: [{ ...part.flanges[0], angleDeg, reverse: true }] });
  const p = normal.geometry.getAttribute("position"), q = reversed.geometry.getAttribute("position");
  const key = (x: number, y: number, z: number) => [x, y, z].map(v => Math.round(v * 10000)).join(",");
  const reflected = new Set<string>();
  for (let i = 36; i < q.count; i++) reflected.add(key(q.getX(i), q.getY(i), q.getZ(i)));
  for (let i = 36; i < p.count; i++) {
    if (!reflected.has(key(p.getX(i), 2 - p.getY(i), p.getZ(i)))) {
      let matched = false;
      for (let j = 36; j < q.count; j++) {
        if (Math.hypot(p.getX(i) - q.getX(j), 2 - p.getY(i) - q.getY(j), p.getZ(i) - q.getZ(j)) < 1e-5) { matched = true; break; }
      }
      if (!matched) throw new Error(`反向折弯不对称: ${angleDeg}`);
    }
  }
  normal.geometry.dispose(); reversed.geometry.dispose();
}
console.log("PASS reversed flange reflection at 30/45/90/120 degrees");
