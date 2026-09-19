import * as THREE from "three";
import { buildSheetFlatGeometry, buildSheetGeometry, sheetBendAllowance } from "../src/feudal3dSheet.ts";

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

const folded = buildSheetGeometry(part);
const pos = folded.geometry.getAttribute("position");
if (!pos || pos.count < 24) throw new Error(`折弯网格顶点过少: ${pos?.count}`);
if (folded.edges.length < 6) throw new Error(`可做法兰边过少: ${folded.edges.length}`);
const flat = buildSheetFlatGeometry(part);
const fp = flat.getAttribute("position");
if (!fp || fp.count < 24) throw new Error(`展开网格顶点过少: ${fp?.count}`);
const ba = sheetBendAllowance(90, 2, 2, 0.5);
if (!(ba > 4 && ba < 5)) throw new Error(`90° R2 t2 K0.5 扣除应约 4.71，实际 ${ba}`);

// 相邻两边法兰必须在共同角点留出板厚级释放量，不能仍以完整边宽互相穿透。
const adjacent = buildSheetGeometry({
  ...part,
  flanges: [
    part.flanges[0],
    { id: 3, name: "边线法兰2", parentId: 0, edgeIndex: 2, length: 30, angleDeg: 90, radius: 2 },
  ],
});
const ap = adjacent.geometry.getAttribute("position");
if (!ap || ap.count <= pos.count) throw new Error("相邻法兰几何未生成");
const corner = new THREE.Vector3(40, 0, -25);
let cornerHits = 0;
for (let i = 0; i < ap.count; i++) {
  if (new THREE.Vector3(ap.getX(i), ap.getY(i), ap.getZ(i)).distanceTo(corner) < 1e-4) cornerHits++;
}
if (cornerHits > 12) throw new Error(`相邻法兰角部仍有过多重合顶点: ${cornerHits}`);
console.log(`ok vertices=${pos.count} edges=${folded.edges.length} ba=${ba.toFixed(3)}`);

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
