// 四杆铰链：一个自由度，销钉不离开孔。
import * as THREE from "three";
import { hingeAxisMoves, solvePlanarHinges } from "../src/feudal3dHinge.ts";
import { worldMatrix } from "../src/feudal3dNative.ts";

const GROUND = 120, CRANK = 40, COUPLER = 100, ROCKER = 80;
const th = (55 * Math.PI) / 180;
const B = { x: CRANK * Math.cos(th), y: CRANK * Math.sin(th) };
function dist(a: { x: number; y: number }, b: { x: number; y: number }) { return Math.hypot(a.x - b.x, a.y - b.y); }
function upper(p: { x: number; y: number }, r1: number, q: { x: number; y: number }, r2: number) {
  const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy);
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
  const xm = p.x + (a * dx) / d, ym = p.y + (a * dy) / d;
  const c1 = { x: xm + (-dy * h) / d, y: ym + (dx * h) / d };
  const c2 = { x: xm - (-dy * h) / d, y: ym - (dx * h) / d };
  return c1.y >= c2.y ? c1 : c2;
}
const D = { x: GROUND, y: 0 };
const C = upper(B, COUPLER, D, ROCKER);
const sub = (p: { x: number; y: number }, o: { x: number; y: number }) => ({ x: p.x - o.x, y: p.y - o.y });
const ID = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
function comp(id: string, fixed: boolean, xMm: number, yMm: number) {
  const t = ID.slice();
  t[9] = xMm / 1000; t[10] = yMm / 1000;
  return { id, parentId: "", name: id, path: `feudal3d:${id}`, configuration: "默认", assembly: false, suppressed: false, hidden: false, fixed, transformSI: t };
}
function hinge(id: string, aId: string, a: { x: number; y: number }, bId: string, b: { x: number; y: number }) {
  const pt = (p: { x: number; y: number }) => [p.x / 1000, p.y / 1000, 0];
  return {
    id, scope: "", name: id, type: "feudal3dHINGE", alignment: "swMateAlignALIGNED", suppressed: false,
    entities: [
      { componentId: aId, type: "point", parametersSI: pt(a), parametersFrame: "local" as const },
      { componentId: bId, type: "point", parametersSI: pt(b), parametersFrame: "local" as const },
    ],
  };
}
function snapshot() {
  return {
    format: "feudal3d-assembly-2" as const,
    name: "四杆机构", sourcePath: "feudal3d://local", configuration: "默认", capturedAt: "",
    components: [
      comp("机架-1", true, 0, 0),
      comp("曲柄-1", false, 0, 0),
      comp("连杆-1", false, B.x, B.y),
      comp("摇杆-1", false, D.x, 0),
    ],
    mates: [
      hinge("铰链A", "机架-1", { x: 0, y: 0 }, "曲柄-1", { x: 0, y: 0 }),
      hinge("铰链B", "曲柄-1", B, "连杆-1", { x: 0, y: 0 }),
      hinge("铰链C", "连杆-1", sub(C, B), "摇杆-1", sub(C, D)),
      hinge("铰链D", "机架-1", D, "摇杆-1", { x: 0, y: 0 }),
    ],
    warnings: [] as string[],
    parts: {},
  };
}
function wp(s: ReturnType<typeof snapshot>, id: string, local: { x: number; y: number }) {
  const m = worldMatrix(s.components.find(c => c.id === id)!.transformSI);
  const v = new THREE.Vector3(local.x, local.y, 0).applyMatrix4(m);
  return { x: v.x, y: v.y };
}
function assertJoints(s: ReturnType<typeof snapshot>, tag: string) {
  const A = wp(s, "机架-1", { x: 0, y: 0 });
  const Ag = wp(s, "曲柄-1", { x: 0, y: 0 });
  const Bc = wp(s, "曲柄-1", B);
  const Bl = wp(s, "连杆-1", { x: 0, y: 0 });
  const Cl = wp(s, "连杆-1", sub(C, B));
  const Cr = wp(s, "摇杆-1", sub(C, D));
  const Dr = wp(s, "摇杆-1", { x: 0, y: 0 });
  const Dg = wp(s, "机架-1", D);
  const pairs: [string, { x: number; y: number }, { x: number; y: number }][] = [
    ["A", A, Ag], ["B", Bc, Bl], ["C", Cl, Cr], ["D", Dg, Dr],
  ];
  for (const [name, a, b] of pairs) {
    const gap = dist(a, b);
    if (gap > 0.05) throw new Error(`${tag} 销 ${name} 分开 ${gap.toFixed(3)} mm`);
  }
  const lens: [string, number, number][] = [
    ["AB", dist(Ag, Bc), CRANK], ["BC", dist(Bl, Cl), COUPLER], ["CD", dist(Cr, Dr), ROCKER], ["DA", dist(Dg, A), GROUND],
  ];
  for (const [name, got, want] of lens) if (Math.abs(got - want) > 0.05) throw new Error(`${tag} ${name}=${got.toFixed(3)} 应为 ${want}`);
  const g = s.components.find(c => c.id === "机架-1")!.transformSI!;
  if (Math.hypot(g[9], g[10]) > 1e-6) throw new Error(`${tag} 机架被挪动`);
}
function angOf(m: number[]) {
  const w = worldMatrix(m);
  return Math.atan2(w.elements[1], w.elements[0]) * 180 / Math.PI;
}

let s = snapshot();
const still = solvePlanarHinges(s, "曲柄-1", new THREE.Matrix4());
if (!still) throw new Error("静止应识别四杆");
const q0 = new THREE.Quaternion();
still.drivenDelta.decompose(new THREE.Vector3(), q0, new THREE.Vector3());
if (2 * Math.acos(Math.min(1, Math.abs(q0.w))) > 1e-4) throw new Error("静止时曲柄不该转");
assertJoints(still.snapshot, "静止");

const spin = (30 * Math.PI) / 180;
s = solvePlanarHinges(snapshot(), "曲柄-1", new THREE.Matrix4().makeRotationZ(spin))!.snapshot;
assertJoints(s, "曲柄 +30°");
const crankAng = angOf(s.components.find(c => c.id === "曲柄-1")!.transformSI!);
if (Math.abs(crankAng - 30) > 0.2) throw new Error(`曲柄角 ${crankAng.toFixed(2)}°`);
const rockerAng = Math.abs(angOf(s.components.find(c => c.id === "摇杆-1")!.transformSI!));
const couplerMoved = dist(
  { x: s.components.find(c => c.id === "连杆-1")!.transformSI![9] * 1000, y: s.components.find(c => c.id === "连杆-1")!.transformSI![10] * 1000 },
  B,
);
if (rockerAng < 0.5) throw new Error("摇杆没有跟上");
if (couplerMoved < 1) throw new Error("连杆没有跟上");

// 平移曲柄：销 A 被拉走，求解必须把它吸回机架孔，并按 B 的新方向转动。
const pulled = solvePlanarHinges(snapshot(), "曲柄-1", new THREE.Matrix4().makeTranslation(15, 0, 0))!.snapshot;
assertJoints(pulled, "平移曲柄");
const aBack = wp(pulled, "曲柄-1", { x: 0, y: 0 });
if (Math.hypot(aBack.x, aBack.y) > 0.05) throw new Error("销 A 没有吸回原点");

// 绕连杆原点 B 旋转，B 点不动，C 点带动曲柄和摇杆。
const piv = new THREE.Matrix4().makeTranslation(B.x, B.y, 0)
  .multiply(new THREE.Matrix4().makeRotationZ((25 * Math.PI) / 180))
  .multiply(new THREE.Matrix4().makeTranslation(-B.x, -B.y, 0));
const swung = solvePlanarHinges(snapshot(), "连杆-1", piv)!.snapshot;
assertJoints(swung, "转连杆");
if (Math.abs(angOf(swung.components.find(c => c.id === "曲柄-1")!.transformSI!)) < 0.5) throw new Error("转连杆没有带动曲柄");

// 摇杆绕 D 转 15°。
const rock = new THREE.Matrix4().makeTranslation(D.x, D.y, 0)
  .multiply(new THREE.Matrix4().makeRotationZ((-15 * Math.PI) / 180))
  .multiply(new THREE.Matrix4().makeTranslation(-D.x, -D.y, 0));
const rocked = solvePlanarHinges(snapshot(), "摇杆-1", rock)!.snapshot;
assertJoints(rocked, "转摇杆");
if (Math.abs(angOf(rocked.components.find(c => c.id === "曲柄-1")!.transformSI!)) < 0.5) throw new Error("转摇杆没有带动曲柄");

// 没有铰链时不插手。
const plain = snapshot();
plain.mates = [];
if (solvePlanarHinges(plain, "曲柄-1", new THREE.Matrix4().makeRotationZ(0.2)) !== null) throw new Error("无铰链不应求解");

console.log("四杆铰链测试通过", { crankAng: +crankAng.toFixed(2), rockerAng: +rockerAng.toFixed(2), couplerMoved: +couplerMoved.toFixed(2) });

const free = ["rz"] as const;
const locked = ["tx", "ty", "tz", "rx", "ry"] as const;
for (const id of ["曲柄-1", "连杆-1", "摇杆-1"]) {
  const moves = hingeAxisMoves(snapshot(), id);
  if (!moves) throw new Error(`${id} 应能判断铰链自由度`);
  for (const ch of free) if (!moves[ch]) throw new Error(`${id} 的 ${ch} 应能动`);
  for (const ch of locked) if (moves[ch]) throw new Error(`${id} 的 ${ch} 应被铰链锁住`);
}
if (hingeAxisMoves(snapshot(), "机架-1") !== null) throw new Error("机架不是铰链驱动件，自由度交给固定标记");
if (hingeAxisMoves(plain, "曲柄-1") !== null) throw new Error("无铰链不应判断轴");

// 销轴转到世界 X：只放开转 X，不能因为求解器会投影就放开平移或转 Z。
const tilted = snapshot();
const ground = tilted.components.find(c => c.id === "机架-1")!;
ground.transformSI = [0, 0, -1, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1];
const tiltMoves = hingeAxisMoves(tilted, "曲柄-1");
if (!tiltMoves) throw new Error("转过的机架仍应识别铰链");
if (!tiltMoves.rx || tiltMoves.ry || tiltMoves.rz || tiltMoves.tx || tiltMoves.ty || tiltMoves.tz) {
  throw new Error("销轴沿世界 X 时只应放开转 X：" + JSON.stringify(tiltMoves));
}
// 销轴在对角线上，没有一根世界转动轴就是这个自由度。
const diagonal = snapshot();
diagonal.components.find(c => c.id === "机架-1")!.transformSI = [1, 0, 0, 0, 0.70710678118, -0.70710678118, 0, 0.70710678118, 0.70710678118, 0, 0, 0, 1];
const diagMoves = hingeAxisMoves(diagonal, "摇杆-1");
if (!diagMoves || diagMoves.rx || diagMoves.ry || diagMoves.rz || diagMoves.tx || diagMoves.ty || diagMoves.tz) {
  throw new Error("斜销轴不应放开任何世界轴：" + JSON.stringify(diagMoves));
}
console.log("四杆控制轴", { free, locked, tilted: "rx" });
