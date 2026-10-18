// 平面铰链四杆：封建3D 现有配合只锁重合平面，没有转动副。
// 一条 feudal3dHINGE 把两个零件上的局部点（米，parametersFrame=local）钉在一起，只允许绕机架局部 Z（销轴）转。
// 四个铰链围成「一个固定件 + 两根接地杆 + 一根连杆」时，只剩绕销轴的一个转动。拖动仍会投影到曲柄转角，但控制轴只放开这个转动本身。
import * as THREE from "three";
import { matrixToTransformSI, worldMatrix } from "./feudal3dNative";

export const HINGE_MATE_TYPE = "feudal3dHINGE";

type V = { x: number; y: number };
type Ent = { componentId: string; parametersSI?: number[]; parametersFrame?: string };
type Mate = { type: string; suppressed?: boolean; entities: Ent[] };
type Comp = { id: string; fixed: boolean; transformSI?: number[] };

export type HingeAssembly = { components: Comp[]; mates: Mate[] };

type Joint = { a: string; b: string; aPt: V; bPt: V };
type Bar = {
  ground: string;
  l1: string;
  l2: string;
  coupler: string;
  gOn1: V; l1OnG: V;
  gOn2: V; l2OnG: V;
  l1OnC: V; cOn1: V;
  l2OnC: V; cOn2: V;
};

const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: V, b: V): V => ({ x: a.x + b.x, y: a.y + b.y });
const dist = (a: V, b: V) => Math.hypot(a.x - b.x, a.y - b.y);
const d2 = (a: V, b: V) => { const dx = a.x - b.x, dy = a.y - b.y; return dx * dx + dy * dy; };

function localMm(e: Ent): V | null {
  const p = e.parametersSI;
  if (e.parametersFrame !== "local" || !p || p.length < 2) return null;
  if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null;
  return { x: p[0] * 1000, y: p[1] * 1000 };
}

type Plane = { n: THREE.Vector3; u: THREE.Vector3; v: THREE.Vector3; origin: THREE.Vector3 };

/** 销轴 = 机架局部 Z。运动坐标落在机架局部 XY 上，这样销轴沿世界 Y 时升降就在世界 Z。 */
function planeOf(m: THREE.Matrix4): Plane {
  const e = m.elements;
  const u = new THREE.Vector3(e[0], e[1], e[2]);
  const v = new THREE.Vector3(e[4], e[5], e[6]);
  const n = new THREE.Vector3(e[8], e[9], e[10]);
  if (u.lengthSq() < 1e-12 || v.lengthSq() < 1e-12 || n.lengthSq() < 1e-12) {
    return { n: new THREE.Vector3(0, 0, 1), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 1, 0), origin: new THREE.Vector3() };
  }
  return { n: n.normalize(), u: u.normalize(), v: v.normalize(), origin: new THREE.Vector3(e[12], e[13], e[14]) };
}

function world3(m: THREE.Matrix4, p: V): THREE.Vector3 {
  return new THREE.Vector3(p.x, p.y, 0).applyMatrix4(m);
}

function to2(plane: Plane, p: THREE.Vector3): V {
  const d = p.clone().sub(plane.origin);
  return { x: d.dot(plane.u), y: d.dot(plane.v) };
}

function findFourBar(s: HingeAssembly): Bar | null {
  const joints: Joint[] = [];
  for (const m of s.mates) {
    if (m.suppressed || m.type !== HINGE_MATE_TYPE || m.entities.length !== 2) continue;
    const [e0, e1] = m.entities;
    const p0 = localMm(e0), p1 = localMm(e1);
    if (!p0 || !p1 || !e0.componentId || !e1.componentId || e0.componentId === e1.componentId) continue;
    joints.push({ a: e0.componentId, b: e1.componentId, aPt: p0, bPt: p1 });
  }
  const ids = [...new Set(joints.flatMap(j => [j.a, j.b]))];
  if (ids.length !== 4 || joints.length !== 4) return null;
  const comps = new Map(s.components.map(c => [c.id, c]));
  if (ids.some(id => !comps.has(id))) return null;
  const fixed = ids.filter(id => comps.get(id)!.fixed);
  if (fixed.length !== 1) return null;
  const ground = fixed[0];
  const touches = (j: Joint, id: string) => j.a === id || j.b === id;
  const between = (x: string, y: string) => joints.find(j => touches(j, x) && touches(j, y));
  const grounded = ids.filter(id => id !== ground && between(ground, id));
  if (grounded.length !== 2) return null;
  const coupler = ids.find(id => id !== ground && !grounded.includes(id));
  if (!coupler || !between(coupler, grounded[0]) || !between(coupler, grounded[1]) || between(coupler, ground)) return null;
  const [l1, l2] = grounded;
  const end = (j: Joint, id: string) => j.a === id ? j.aPt : j.bPt;
  const j1 = between(ground, l1)!, j2 = between(ground, l2)!, c1 = between(l1, coupler)!, c2 = between(l2, coupler)!;
  return {
    ground, l1, l2, coupler,
    gOn1: end(j1, ground), l1OnG: end(j1, l1),
    gOn2: end(j2, ground), l2OnG: end(j2, l2),
    l1OnC: end(c1, l1), cOn1: end(c1, coupler),
    l2OnC: end(c2, l2), cOn2: end(c2, coupler),
  };
}

function matrixOf(s: HingeAssembly, id: string): THREE.Matrix4 {
  return worldMatrix(s.components.find(c => c.id === id)?.transformSI);
}

/** 绕销轴转动，把局部点 A、B 送到平面上的目标。沿销轴的平移保持零件原来的叠放位置。 */
function pose(plane: Plane, localA: V, localB: V, worldA: V, worldB: V, current: THREE.Matrix4): THREE.Matrix4 {
  const lv = sub(localB, localA), wv = sub(worldB, worldA);
  if (lv.x * lv.x + lv.y * lv.y < 1e-12 || wv.x * wv.x + wv.y * wv.y < 1e-12) return current.clone();
  const phi = Math.atan2(wv.y, wv.x) - Math.atan2(lv.y, lv.x);
  const c = Math.cos(phi), s = Math.sin(phi);
  const x = plane.u.clone().multiplyScalar(c).addScaledVector(plane.v, s);
  const y = plane.u.clone().multiplyScalar(-s).addScaledVector(plane.v, c);
  const m = new THREE.Matrix4().makeBasis(x, y, plane.n);
  const la = x.clone().multiplyScalar(localA.x).addScaledVector(y, localA.y);
  const pin = new THREE.Vector3().setFromMatrixPosition(current).dot(plane.n);
  const wa = plane.origin.clone().addScaledVector(plane.u, worldA.x).addScaledVector(plane.v, worldA.y).addScaledVector(plane.n, pin);
  m.setPosition(wa.sub(la));
  return m;
}

function circleHits(p: V, r1: number, q: V, r2: number): V[] {
  const dx = q.x - p.x, dy = q.y - p.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-8 || d > r1 + r2 + 1e-3 || d < Math.abs(r1 - r2) - 1e-3) return [];
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
  const xm = p.x + (a * dx) / d, ym = p.y + (a * dy) / d;
  if (h < 1e-5) return [{ x: xm, y: ym }];
  const rx = (-dy * h) / d, ry = (dx * h) / d;
  return [{ x: xm + rx, y: ym + ry }, { x: xm - rx, y: ym - ry }];
}

/** (C-B) × (D-C)。同一个装配分支符号不变，用来避免解交点时翻到交叉分支。 */
function branchSign(b: V, c: V, d: V): number {
  return (c.x - b.x) * (d.y - c.y) - (c.y - b.y) * (d.x - c.x);
}

type Asm = { b: V; c: V; j1: V; j2: V; poses: Map<string, THREE.Matrix4> };

function assemble(s: HingeAssembly, bar: Bar, theta: number, branch: number): Asm | null {
  const gM = matrixOf(s, bar.ground);
  const plane = planeOf(gM);
  const j1 = to2(plane, world3(gM, bar.gOn1));
  const j2 = to2(plane, world3(gM, bar.gOn2));
  const r1 = dist(bar.l1OnG, bar.l1OnC);
  const r2 = dist(bar.l2OnG, bar.l2OnC);
  const rc = dist(bar.cOn1, bar.cOn2);
  const b = add(j1, { x: Math.cos(theta) * r1, y: Math.sin(theta) * r1 });
  const hits = circleHits(b, rc, j2, r2);
  if (!hits.length) return null;
  let c = hits[0];
  if (hits.length > 1) {
    let best = -Infinity;
    for (const h of hits) {
      const score = branchSign(b, h, j2) * (branch || 1);
      if (score > best) { best = score; c = h; }
    }
  }
  const poses = new Map<string, THREE.Matrix4>();
  poses.set(bar.l1, pose(plane, bar.l1OnG, bar.l1OnC, j1, b, matrixOf(s, bar.l1)));
  poses.set(bar.l2, pose(plane, bar.l2OnG, bar.l2OnC, j2, c, matrixOf(s, bar.l2)));
  poses.set(bar.coupler, pose(plane, bar.cOn1, bar.cOn2, b, c, matrixOf(s, bar.coupler)));
  return { b, c, j1, j2, poses };
}

function drivenLocals(bar: Bar, id: string): { local: V; solved: (asm: Asm) => V }[] {
  if (id === bar.l1) return [
    { local: bar.l1OnG, solved: asm => asm.j1 },
    { local: bar.l1OnC, solved: asm => asm.b },
  ];
  if (id === bar.l2) return [
    { local: bar.l2OnG, solved: asm => asm.j2 },
    { local: bar.l2OnC, solved: asm => asm.c },
  ];
  if (id === bar.coupler) return [
    { local: bar.cOn1, solved: asm => asm.b },
    { local: bar.cOn2, solved: asm => asm.c },
  ];
  return [];
}

/**
 * 把驱动件上的刚体增量投影到四杆的曲柄转角。
 * 不在这套铰链里的零件返回 null，调用方继续走原来的重合配合。
 * 自由移动开关不放开铰链：销钉必须留在孔里。
 */
export function solvePlanarHinges<T extends HingeAssembly>(s: T, drivenId: string, delta: THREE.Matrix4): { snapshot: T; drivenDelta: THREE.Matrix4 } | null {
  const bar = findFourBar(s);
  if (!bar || (drivenId !== bar.l1 && drivenId !== bar.l2 && drivenId !== bar.coupler)) return null;
  const locals = drivenLocals(bar, drivenId);
  const gM = matrixOf(s, bar.ground);
  const plane = planeOf(gM);
  const j1 = to2(plane, world3(gM, bar.gOn1));
  const j2 = to2(plane, world3(gM, bar.gOn2));
  const curB = to2(plane, world3(matrixOf(s, bar.l1), bar.l1OnC));
  const curC = to2(plane, world3(matrixOf(s, bar.coupler), bar.cOn2));
  const theta0 = Math.atan2(curB.y - j1.y, curB.x - j1.x);
  const branch = branchSign(curB, curC, j2);
  const requested = delta.clone().multiply(matrixOf(s, drivenId));
  const want = locals.map(slot => to2(plane, world3(requested, slot.local)));
  const cost = (theta: number) => {
    const asm = assemble(s, bar, theta, branch);
    if (!asm) return Infinity;
    let e = 0;
    for (let i = 0; i < locals.length; i++) e += d2(want[i], locals[i].solved(asm));
    return e;
  };
  let best = theta0, bestCost = cost(theta0);
  const currentCost = bestCost;
  for (let i = 0; i < 180; i++) {
    const theta = theta0 + (i / 180) * Math.PI * 2;
    const c = cost(theta);
    if (c < bestCost) { bestCost = c; best = theta; }
  }
  let step = (2 * Math.PI) / 180;
  for (let k = 0; k < 14; k++) {
    step *= 0.5;
    const left = cost(best - step), right = cost(best + step);
    if (left < bestCost && left <= right) { best -= step; bestCost = left; }
    else if (right < bestCost) { best += step; bestCost = right; }
  }
  // 改善不到 0.05mm 就保持当前转角，避免拖动噪声把杆抖开。
  if (!(bestCost < currentCost - 0.0025)) best = theta0;
  const asm = assemble(s, bar, best, branch);
  if (!asm) return { snapshot: s, drivenDelta: new THREE.Matrix4() };
  const before = matrixOf(s, drivenId);
  const after = asm.poses.get(drivenId) ?? before;
  const drivenDelta = after.clone().multiply(before.clone().invert());
  const components = s.components.map(c => {
    const m = asm.poses.get(c.id);
    return m ? { ...c, transformSI: matrixToTransformSI(m) } : c;
  });
  return { snapshot: { ...s, components }, drivenDelta };
}

const ASSEMBLY_AXIS_CHANNELS = ["tx", "ty", "tz", "rx", "ry", "rz"] as const;
export type AssemblyAxisChannel = typeof ASSEMBLY_AXIS_CHANNELS[number];

/** 和装配面板同一套全局轴：平移沿世界轴，旋转绕零件原点的世界轴。 */
export function assemblyAxisProbe(origin: THREE.Vector3, channel: AssemblyAxisChannel): THREE.Matrix4 {
  if (channel[0] === "t") {
    const amount = 2;
    return new THREE.Matrix4().makeTranslation(channel === "tx" ? amount : 0, channel === "ty" ? amount : 0, channel === "tz" ? amount : 0);
  }
  const axis = channel === "rx" ? new THREE.Vector3(1, 0, 0) : channel === "ry" ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
  const rotation = new THREE.Matrix4().makeRotationAxis(axis, (2 * Math.PI) / 180);
  return new THREE.Matrix4()
    .makeTranslation(origin.x, origin.y, origin.z)
    .multiply(rotation)
    .multiply(new THREE.Matrix4().makeTranslation(-origin.x, -origin.y, -origin.z));
}

/** 与提交移动时的「没动」判定一致：平移 < 1e-4.5 mm 且转角 < 1e-6 rad。 */
export function rigidDeltaMoves(delta: THREE.Matrix4): boolean {
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  delta.decompose(pos, quat, new THREE.Vector3());
  const angle = 2 * Math.acos(Math.min(1, Math.abs(quat.w)));
  return pos.lengthSq() >= 1e-9 || angle >= 1e-6;
}

/** 铰链销轴在世界坐标里的方向。平面铰链的局部点在零件 XY 上，销轴就是机架的局部 Z。 */
export function hingePinAxis(s: HingeAssembly, drivenId: string): THREE.Vector3 | null {
  const bar = findFourBar(s);
  if (!bar || (drivenId !== bar.l1 && drivenId !== bar.l2 && drivenId !== bar.coupler)) return null;
  const m = matrixOf(s, bar.ground);
  const axis = new THREE.Vector3(m.elements[8], m.elements[9], m.elements[10]);
  if (axis.lengthSq() < 1e-12) return new THREE.Vector3(0, 0, 1);
  return axis.normalize();
}

/**
 * 四杆浮动件上，哪个全局控制轴本身就是剩下的自由度。
 * 铰链把销钉钉在平面里，平移不是刚体自由度：求解器虽然能把移 X、移 Y 投影成曲柄转角，按钮仍然灰掉。
 * 只放开与销轴平行的那一个转动（销轴沿世界 Z 时是转 Z；沿别的世界轴就只放开那一根）。
 * 销轴不跟任一世界轴重合时，三个转动都不是这个控制本身，全部灰掉。不在这套铰链里返回 null。
 */
export function hingeAxisMoves(s: HingeAssembly, drivenId: string): Record<AssemblyAxisChannel, boolean> | null {
  const axis = hingePinAxis(s, drivenId);
  if (!axis) return null;
  const world: Record<"rx" | "ry" | "rz", THREE.Vector3> = {
    rx: new THREE.Vector3(1, 0, 0),
    ry: new THREE.Vector3(0, 1, 0),
    rz: new THREE.Vector3(0, 0, 1),
  };
  const moves: Record<AssemblyAxisChannel, boolean> = { tx: false, ty: false, tz: false, rx: false, ry: false, rz: false };
  for (const channel of ["rx", "ry", "rz"] as const) {
    if (Math.abs(axis.dot(world[channel])) > 0.999) moves[channel] = true;
  }
  return moves;
}
