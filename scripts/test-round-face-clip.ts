import * as THREE from "three";
import { groupCadFaces } from "../src/feudal3dFaces.ts";
import { circularOutline, type Pt } from "../src/sketchRegions.ts";

function circlePts(n: number, r: number): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
  }
  return pts;
}

if (!circularOutline(circlePts(48, 20))) throw new Error("48 段圆应识别为圆");
if (!circularOutline(circlePts(12, 8))) throw new Error("12 段圆应识别为圆");
if (circularOutline(circlePts(6, 10))) throw new Error("六角不应识别为圆");
if (
  circularOutline([
    { x: 0, y: 0 },
    { x: 40, y: 0 },
    { x: 40, y: 24 },
    { x: 0, y: 24 },
  ])
) {
  throw new Error("矩形不应识别为圆");
}

function boundaryUv(geo: THREE.BufferGeometry, faceId: number, tris: number[]): Pt[] {
  const pos = geo.getAttribute("position");
  const keyOf = (v: THREE.Vector3) => `${Math.round(v.x * 10)},${Math.round(v.y * 10)},${Math.round(v.z * 10)}`;
  const count = new Map<string, number>();
  const ends = new Map<string, [THREE.Vector3, THREE.Vector3]>();
  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const vc = new THREE.Vector3();
  const add = (p: THREE.Vector3, q: THREE.Vector3) => {
    const k1 = keyOf(p);
    const k2 = keyOf(q);
    const k = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
    count.set(k, (count.get(k) ?? 0) + 1);
    if (!ends.has(k)) ends.set(k, [p.clone(), q.clone()]);
  };
  for (const t of tris) {
    va.fromBufferAttribute(pos, t * 3);
    vb.fromBufferAttribute(pos, t * 3 + 1);
    vc.fromBufferAttribute(pos, t * 3 + 2);
    add(va, vb);
    add(vb, vc);
    add(vc, va);
  }
  const seen = new Set<string>();
  const pts: Pt[] = [];
  const push = (p: THREE.Vector3) => {
    const k = `${Math.round(p.x * 20)},${Math.round(p.y * 20)}`;
    if (seen.has(k)) return;
    seen.add(k);
    pts.push({ x: p.x, y: p.y });
  };
  for (const [k, c] of count) {
    if (c !== 1) continue;
    const [a, b] = ends.get(k)!;
    push(a);
    push(b);
  }
  void faceId;
  return pts;
}

function planarRounds(contour: THREE.Vector2[]) {
  const geo = new THREE.ExtrudeGeometry(new THREE.Shape(contour), { depth: 8, bevelEnabled: false });
  const { faceTris, surfaces } = groupCadFaces(geo);
  const rounds: boolean[] = [];
  for (const [id, kind] of surfaces) {
    if (kind.kind !== "plane") continue;
    rounds.push(circularOutline(boundaryUv(geo, id, faceTris.get(id) ?? [])));
  }
  geo.dispose();
  return rounds;
}

const cap = planarRounds(circlePts(48, 20).map((p) => new THREE.Vector2(p.x, p.y)));
if (!cap.some(Boolean)) throw new Error(`挤出圆的端面应识别为圆，得到 ${cap.join(",")}`);
const plate = planarRounds([
  new THREE.Vector2(0, 0),
  new THREE.Vector2(40, 0),
  new THREE.Vector2(40, 24),
  new THREE.Vector2(0, 24),
]);
if (plate.some(Boolean)) throw new Error(`挤出矩形的面不应识别为圆，得到 ${plate.join(",")}`);
console.log(`ok caps=${cap.filter(Boolean).length}/${cap.length}`);
