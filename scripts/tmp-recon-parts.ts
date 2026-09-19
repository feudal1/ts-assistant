// 自动特征重建器：面数据 → NativeBody（extrusion / 圆柱叠堆），manifold 体积核对
// 用法: npx tsx scripts/tmp-recon-parts.ts [零件名过滤]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import Module from "manifold-3d";
import { evaluateNativeBody } from "../src/feudal3dSolidKernel.js";
import type { NativeBody, NativeOperation } from "../src/feudal3dNative.js";
import { bodyFaces, cylinderFit, faceNormal, faceCentroid, meshVolume, meshBBox, traceLoops, loopArea, type FaceRow, type Vec3, type CylFit } from "./tmp-geom.js";
import { OVERRIDES } from "./tmp-overrides.js";

const AXES: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const EPS_T = 0.05; // 平面层级聚类容差 mm
const R2 = (v: number) => Math.round(v * 1000) / 1000;
const V3R = (v: number[]) => v.map(R2);

type Absorb = { tMin: number; tMax: number; kind: string };

type AxisView = {
  axis: Vec3; k: number;
  planes: { face: FaceRow; n: Vec3; d: number }[]; // 全部平面
  caps: { t: number; faces: FaceRow[] }[]; // 按层级聚类
  walls: { face: FaceRow; d: number }[]; // ⊥轴平面（横向墙面）
  cyls: CylFit[];
  unfittableCyl: number;
  oblique: FaceRow[]; // 斜平面（该轴不可用）
  absorb: Absorb[]; // 圆锥/圆环/其他面沿轴范围
};

function axisView(faces: FaceRow[], axis: Vec3, k: number): AxisView {
  const planes: AxisView["planes"] = [];
  const walls: AxisView["walls"] = [];
  const oblique: FaceRow[] = [];
  const cyls: CylFit[] = [];
  let unfittableCyl = 0;
  const absorb: Absorb[] = [];
  for (const f of faces) {
    if (f.faceType === "平面") {
      const { n, d } = (() => {
        const nn = faceNormal(f), c = faceCentroid(f);
        return { n: nn, d: nn[0] * c[0] + nn[1] * c[1] + nn[2] * c[2] };
      })();
      const dot = Math.abs(n[k]);
      if (dot >= 0.999) planes.push({ face: f, n, d: d * (n[k] >= 0 ? 1 : -1) }); // 有符号层级 t
      else if (dot <= 0.001) walls.push({ face: f, d });
      else {
        // 斜平面（如 45° 倒角）：可吸收带
        const p = f.meshVertices!;
        let tMin = Infinity, tMax = -Infinity;
        for (const v of p) { const t = v[k]; tMin = Math.min(tMin, t); tMax = Math.max(tMax, t); }
        absorb.push({ tMin, tMax, kind: "斜面" });
      }
    } else if (f.faceType === "圆柱面") {
      const fit = cylinderFit(f, axis);
      if (fit) cyls.push(fit);
      else {
        // 螺纹面/异轴孔：可吸收带
        const p = f.meshVertices!;
        let tMin = Infinity, tMax = -Infinity;
        for (const v of p) { const t = v[k]; tMin = Math.min(tMin, t); tMax = Math.max(tMax, t); }
        absorb.push({ tMin, tMax, kind: "圆柱?" });
      }
    } else {
      const p = f.meshVertices!;
      let tMin = Infinity, tMax = -Infinity;
      for (const v of p) { const t = v[k]; tMin = Math.min(tMin, t); tMax = Math.max(tMax, t); }
      absorb.push({ tMin, tMax, kind: f.faceType });
    }
  }
  // 平面按有符号层级聚类
  const levels: number[] = [];
  for (const p of planes.map(p => p.d).sort((a, b) => a - b)) {
    if (!levels.length || Math.abs(levels[levels.length - 1] - p) > EPS_T) levels.push(p);
  }
  const caps = levels.map(t => ({ t, faces: planes.filter(p => Math.abs(p.d - t) <= EPS_T).map(p => p.face) }));
  return { axis, k, planes, caps, walls, cyls, unfittableCyl, oblique, absorb };
}

function basisOf(axis: Vec3, k: number): [Vec3, Vec3] {
  const u = (k + 1) % 3, v = (k + 2) % 3;
  const x: Vec3 = [0, 0, 0]; x[u] = 1;
  const y: Vec3 = [0, 0, 0]; y[v] = 1;
  return [x, y];
}

/** 排环：外环 CCW、内环 CW（按包含深度奇偶） */
function orientLoops(loops: number[][][]): number[][][] {
  const withArea = loops.map((l, i) => ({ l, i, area: loopArea(l), abs: Math.abs(loopArea(l)) })).sort((a, b) => b.abs - a.abs);
  const depth = (candidate: number[][], against: number[][]) => {
    // 取 candidate 任一点做射线包含
    const p = candidate[0];
    let inside = false;
    for (let i = 0, j = against.length - 1; i < against.length; j = i++) {
      const [xi, yi] = against[i], [xj, yj] = against[j];
      if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside ? 1 : 0;
  };
  const kind: (0 | 1)[] = new Array(loops.length).fill(0);
  for (let i = 0; i < withArea.length; i++) {
    let d = 0;
    for (let j = 0; j < i; j++) if (depth(withArea[i].l, withArea[j].l)) d++;
    kind[withArea[i].i] = (d % 2) as 0 | 1;
  }
  return withArea.map(({ l, i }) => {
    const area = loopArea(l);
    if ((kind[i] === 0 && area < 0) || (kind[i] === 1 && area > 0)) return [...l].reverse();
    return l;
  });
}

/** 环匹配键：面积 + 质心（用于段间差分） */
function loopKey(loop: number[][]): string {
  const area = Math.abs(loopArea(loop));
  let cx = 0, cy = 0;
  for (const p of loop) { cx += p[0]; cy += p[1]; }
  cx /= loop.length; cy /= loop.length;
  return `${Math.round(area / Math.max(1, area * 0.01))}:${Math.round(cx / 0.5)}:${Math.round(cy / 0.5)}`;
}

/** 阶梯拉伸：每段截面取自界面环，段间差分 → add/cutSketch */
function tryStepped(view: AxisView, meshVol: number, name: string): Recon {
  const { axis, k } = view;
  if (view.caps.length < 2 || view.caps.length > 40) return { mode: "stepped", note: `层级 ${view.caps.length}` };
  const [xb, yb] = basisOf(axis, k);
  // 每层两个方向的界面环：段底面朝外为 -a，段顶面朝外为 +a
  const secOf = (li: number, sign: 1 | -1): number[][][] | null => {
    const fs = view.caps[li].faces.filter(f => (faceNormal(f)[k] >= 0 ? 1 : -1) === sign);
    if (!fs.length) return null;
    const loops = traceLoops(fs, xb, yb);
    return loops.length ? loops : null;
  };
  const intervals: { t0: number; t1: number; loops: number[][][] }[] = [];
  for (let i = 0; i + 1 < view.caps.length; i++) {
    const below = secOf(i, -1), above = secOf(i + 1, 1);
    const pick = (l: number[][][] | null, r: number[][][] | null) => {
      if (l && r) {
        const la = l.reduce((s, x) => s + Math.abs(loopArea(x)), 0), ra = r.reduce((s, x) => s + Math.abs(loopArea(x)), 0);
        return la >= ra ? l : r;
      }
      return l ?? r;
    };
    const loops = pick(below, above);
    if (!loops || loops.length < 1) return { mode: "stepped", note: `段${i} 无截面` };
    intervals.push({ t0: view.caps[i].t, t1: view.caps[i + 1].t, loops: orientLoops(loops) });
  }
  // 段间差分生成特征
  const ops: NativeOperation[] = [];
  for (let i = 1; i < intervals.length; i++) {
    const prev = intervals[i - 1], cur = intervals[i];
    if (cur.t1 - cur.t0 < 0.02) continue;
    const prevKeys = new Map(prev.loops.map(l => [loopKey(l), l]));
    const curKeys = new Map(cur.loops.map(l => [loopKey(l), l]));
    const added: number[][][] = [], removed: number[][][] = [];
    for (const [key, l] of curKeys) if (!prevKeys.has(key)) added.push(l);
    for (const [key, l] of prevKeys) if (!curKeys.has(key)) removed.push(l);
    if (!added.length && !removed.length) continue;
    // added 环里：在 prev 外环内的 → 该段的新孔（cut）；否则新外料（add）
    const insideAny = (loop: number[][], pool: number[][]) => pool.some(o => o !== loop && loopInside(loop[0], o));
    const addMat: number[][][] = [], cutMat: number[][][] = [];
    for (const l of added) {
      const outerPool = cur.loops.filter(o => Math.abs(loopArea(o)) > Math.abs(loopArea(l)));
      if (insideAny(l, outerPool)) cutMat.push(l); else addMat.push(l);
    }
    for (const l of removed) {
      const outerPool = prev.loops.filter(o => Math.abs(loopArea(o)) > Math.abs(loopArea(l)));
      if (insideAny(l, outerPool)) addMat.push(l); // 孔被填回 → 加料
      else cutMat.push(l); // 外形缩小 → 用「旧外环+新外环孔」环形切除
    }
    const o: Vec3 = [0, 0, 0]; o[k] = cur.t0;
    if (cutMat.length) {
      const outerOld = removed.find(l => !insideAny(l, prev.loops.filter(x => Math.abs(loopArea(x)) > Math.abs(loopArea(l)))));
      const loops = cutMat.flatMap(l => {
        if (outerOld && l === outerOld) {
          const keep = cur.loops.find(c => !curKeys.has(loopKey(c)) === false && Math.abs(loopArea(c)) < Math.abs(loopArea(outerOld)) && loopInside(c[0], outerOld));
          return keep ? [outerOld, keep] : [outerOld];
        }
        return [l];
      });
      ops.push({ id: `step-cut-${i}`, name: `切除${i}`, type: "cutSketch", profile: { x: V3R(xb), y: V3R(yb), loops: loops.map(l => l.map(p => [R2(p[0]), R2(p[1])])) }, origin: V3R(o), axis: V3R(axis), depth: R2(cur.t1 - cur.t0), diameter: 0, width: 0, height: 0 });
    }
    if (addMat.length) {
      ops.push({ id: `step-add-${i}`, name: `凸台${i}`, type: "addSketch", profile: { x: V3R(xb), y: V3R(yb), loops: addMat.map(l => l.map(p => [R2(p[0]), R2(p[1])])) }, origin: V3R(o), axis: V3R(axis), depth: R2(cur.t1 - cur.t0), diameter: 0, width: 0, height: 0 });
    }
  }
  const first = intervals[0];
  const body: NativeBody = {
    type: "extrusion", name, origin: (() => { const o: Vec3 = [0, 0, 0]; o[k] = first.t0; return V3R(o); })(),
    x: V3R(xb), y: V3R(yb), axis: V3R(axis), depth: R2(first.t1 - first.t0), loops: first.loops.map(l => l.map(p => [R2(p[0]), R2(p[1])])), operations: ops,
  };
  return { mode: "stepped", body, note: `段${intervals.length} 特征${ops.length}`, ratio: evaluate(body, meshVol) };
}

function loopInside(pt: number[], loop: number[][]): boolean {
  let yes = false;
  const [px, py] = pt;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [xi, yi] = loop[i], [xj, yj] = loop[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) yes = !yes;
  }
  return yes;
}

type Recon = { mode: string; body?: NativeBody; ratio?: number; note: string };

function tryExtrusion(view: AxisView, faces: FaceRow[], meshVol: number): Recon {
  const { axis, k } = view;
  if (view.oblique.length || view.unfittableCyl) return { mode: "extrusion", note: "有斜面/不适配圆柱" };
  if (view.caps.length !== 2) return { mode: "extrusion", note: `端面层级 ${view.caps.length} ≠ 2` };
  const [t0, t1] = [view.caps[0].t, view.caps[1].t];
  const depth = t1 - t0;
  if (depth <= 0.05) return { mode: "extrusion", note: "深度过小" };
  // 可吸收面必须夹在 [t0,t1] 内
  for (const a of view.absorb) if (a.tMin < t0 - 0.05 || a.tMax > t1 + 0.05) return { mode: "extrusion", note: "吸收面超出端面范围" };
  // 两端环面积一致性（±3%）
  const [xb, yb] = basisOf(axis, k);
  const loops0 = traceLoops(view.caps[0].faces, xb, yb);
  const loops1 = traceLoops(view.caps[1].faces, xb, yb);
  if (!loops0.length || !loops1.length) return { mode: "extrusion", note: "端面无环" };
  const areas0 = loops0.map(l => Math.abs(loopArea(l))).sort((a, b) => b - a);
  const areas1 = loops1.map(l => Math.abs(loopArea(l))).sort((a, b) => b - a);
  if (areas0.length !== areas1.length || areas0.some((a, i) => Math.abs(a - areas1[i]) > Math.max(a, areas1[i]) * 0.03))
    return { mode: "extrusion", note: "两端截面不一致" };
  // 原点取端面环点集的第一个投影原点（u,v 取截面坐标原点即可：直接把点保留为绝对 u,v，origin 放在 t0 平面）
  const origin: Vec3 = [0, 0, 0]; origin[k] = t0;
  const body: NativeBody = {
    type: "extrusion", name: "拉伸体", origin: V3R(origin), x: V3R(xb), y: V3R(yb), axis: V3R(axis),
    depth: R2(depth), loops: orientLoops(loops0),
  };
  return { mode: "extrusion", body, note: `环${loops0.length} 深度${R2(depth)}`, ratio: evaluate(body, meshVol) };
}

function tryCylStack(view: AxisView, faces: FaceRow[], meshVol: number, name: string): Recon {
  const { axis, k } = view;
  if (view.oblique.length || view.unfittableCyl) return { mode: "cylstack", note: "有斜面/不适配圆柱" };
  if (!view.cyls.length) return { mode: "cylstack", note: "无圆柱" };
  if (view.walls.length > 12) return { mode: "cylstack", note: `墙面过多 ${view.walls.length}` };
  // 圆柱必须共轴线
  const ref = view.cyls[0];
  const dist2 = (c: CylFit) => Math.hypot(c.point[(k + 1) % 3] - ref.point[(k + 1) % 3], c.point[(k + 2) % 3] - ref.point[(k + 2) % 3]);
  if (view.cyls.some(c => dist2(c) > 0.1)) return { mode: "cylstack", note: "圆柱不共轴" };
  if (view.caps.length < 2) return { mode: "cylstack", note: "端面层级不足" };
  const levels = view.caps.map(c => c.t);
  const tAll = [levels[0], levels[levels.length - 1]];
  // 吸收面扩张总范围（倒角超出端面时）
  for (const a of view.absorb) { tAll[0] = Math.min(tAll[0], a.tMin); tAll[1] = Math.max(tAll[1], a.tMax); }
  for (const c of view.cyls) { tAll[0] = Math.min(tAll[0], c.tMin); tAll[1] = Math.max(tAll[1], c.tMax); }
  const totalLen = tAll[1] - tAll[0];
  if (totalLen <= 0.05) return { mode: "cylstack", note: "总长过小" };
  // 逐区间选外半径：与区间重叠最多的外侧圆柱；圆锥/圆环带作为独立区间，取带内采样半径
  const cutAt = [...levels];
  for (const a of view.absorb) {
    if (a.tMax - a.tMin > 0.3 && a.tMin > tAll[0] + EPS_T && a.tMax < tAll[1] - EPS_T) {
      if (!cutAt.some(t => Math.abs(t - a.tMin) <= EPS_T)) cutAt.push(a.tMin);
      if (!cutAt.some(t => Math.abs(t - a.tMax) <= EPS_T)) cutAt.push(a.tMax);
    }
  }
  cutAt.sort((x, y) => x - y);
  const bandRadius = (t0: number, t1: number): number => {
    // 带中部顶点到轴线的最大距离
    const h = t1 - t0;
    let r = -1;
    for (const f of faces) {
      for (const v of f.meshVertices ?? []) {
        const t = v[k];
        if (t < t0 + h * 0.25 || t > t1 - h * 0.25) continue;
        const du = v[(k + 1) % 3] - ref.point[(k + 1) % 3];
        const dv = v[(k + 2) % 3] - ref.point[(k + 2) % 3];
        r = Math.max(r, Math.hypot(du, dv));
      }
    }
    return r;
  };
  const intervals: { t0: number; t1: number; r: number }[] = [];
  for (let i = 0; i + 1 < cutAt.length; i++) {
    const [a0, a1] = [cutAt[i], cutAt[i + 1]];
    if (a1 - a0 < 0.02) continue;
    let best = { r: -1, overlap: -1 };
    for (const c of view.cyls.filter(c => c.outward)) {
      const ov = Math.min(c.tMax, a1) - Math.max(c.tMin, a0);
      if (ov > best.overlap) best = { r: c.r, overlap: ov };
    }
    if (best.r < 0) {
      const inBand = view.absorb.find(a => a.tMin <= a0 + EPS_T && a.tMax >= a1 - EPS_T);
      if (inBand) {
        const r = bandRadius(a0, a1);
        if (r > 0) { intervals.push({ t0: a0, t1: a1, r }); continue; }
      }
      continue; // 区间无材料，跳过
    }
    intervals.push({ t0: a0, t1: a1, r: best.r });
  }
  if (!intervals.length) return { mode: "cylstack", note: "无区间" };
  // 轴线原点
  const [xb, yb] = basisOf(axis, k);
  const origin: Vec3 = [0, 0, 0];
  origin[k] = intervals[0].t0;
  origin[(k + 1) % 3] = ref.point[(k + 1) % 3];
  origin[(k + 2) % 3] = ref.point[(k + 2) % 3];
  const circle = (r: number): number[][] => {
    const pts: number[][] = [];
    const seg = Math.min(256, Math.max(36, Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - 0.008 / r)))));
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      pts.push([R2(r * Math.cos(a)), R2(r * Math.sin(a))]); // 相对轴心的截面坐标
    }
    return pts;
  };
  const ops: NativeOperation[] = [];
  for (let i = 1; i < intervals.length; i++) {
    const it = intervals[i];
    const o: Vec3 = [...origin] as Vec3; o[k] = it.t0;
    ops.push({ id: `step-${i}`, name: `台阶${i}`, type: "addCylinder", origin: V3R(o), axis: V3R(axis), depth: R2(it.t1 - it.t0), diameter: R2(it.r * 2), width: 0, height: 0 });
  }
  // 内孔：内侧圆柱 → cutCylinder；孔口若与端面平齐则外扩 0.5mm 保证切除
  for (const c of view.cyls.filter(c => !c.outward)) {
    const ext0 = Math.abs(c.tMin - tAll[0]) < 0.05 ? 0.5 : 0;
    const ext1 = Math.abs(c.tMax - tAll[1]) < 0.05 ? 0.5 : 0;
    const o: Vec3 = [...origin] as Vec3; o[k] = c.tMin - ext0;
    ops.push({ id: `bore-${ops.length}`, name: `孔${ops.length}`, type: "cutCylinder", origin: V3R(o), axis: V3R(axis), depth: R2(c.tMax - c.tMin + ext0 + ext1), diameter: R2(c.r * 2), width: 0, height: 0 });
  }
  // 内部横向墙面（六角孔等内壁）→ 吸收为圆柱孔；直径必须明显小于外圆柱，否则放弃
  if (view.walls.length) {
    const wallT = view.walls.map(w => {
      const p = w.face.meshVertices!;
      let tMin = Infinity, tMax = -Infinity;
      for (const v of p) { const t = v[k]; tMin = Math.min(tMin, t); tMax = Math.max(tMax, t); }
      return { w, tMin, tMax, d: Math.abs(w.d) };
    });
    const maxD = Math.max(...wallT.map(x => x.d));
    const minOuterR = Math.min(...view.cyls.filter(c => c.outward).map(c => c.r));
    if (maxD * 2 * 1.05 >= minOuterR * 2) return { mode: "cylstack", note: "墙面尺寸≥外圆柱，疑似多边形外形" };
    const near = wallT.filter(x => x.d > maxD * 0.5);
    if (near.length >= 3) {
      const end = Math.abs(near[0].tMin - tAll[0]) < Math.abs(near[0].tMax - tAll[1]) ? 0 : 1;
      const bandT0 = Math.min(...near.map(x => x.tMin)), bandT1 = Math.max(...near.map(x => x.tMax));
      const o: Vec3 = [...origin] as Vec3;
      const depth = bandT1 - bandT0 + 0.5;
      o[k] = end === 0 ? tAll[0] - 0.25 : tAll[1] - depth + 0.25;
      ops.push({ id: "hex-bore", name: "内孔(墙面吸收)", type: "cutCylinder", origin: V3R(o), axis: V3R(axis), depth: R2(depth), diameter: R2(maxD * 2 * 1.05), width: 0, height: 0 });
    }
  }
  const body: NativeBody = {
    type: "extrusion", name, origin: V3R(origin), x: V3R(xb), y: V3R(yb), axis: V3R(axis),
    depth: R2(intervals[0].t1 - intervals[0].t0), loops: [circle(intervals[0].r)], operations: ops,
  };
  return { mode: "cylstack", body, note: `段${intervals.length} 孔${ops.filter(o => o.type === "cutCylinder").length}`, ratio: evaluate(body, meshVol) };
}

let kernel: any;
function evaluate(body: NativeBody, meshVol: number): number {
  try {
    const ev = evaluateNativeBody(kernel, body);
    body.evaluated = ev;
    return ev.volumeMm3 / meshVol;
  } catch (e) {
    return NaN;
  }
}

function tolOf(vol: number): number { return vol > 20000 ? 0.03 : vol > 2000 ? 0.06 : 0.18; }

function reconstruct(faces: FaceRow[], name: string): Recon {
  const { volume: meshVol } = meshVolume(faces);
  const views = AXES.map((a, k) => axisView(faces, a, k));
  const candidates: Recon[] = [];
  for (const view of views) {
    candidates.push(tryExtrusion(view, faces, meshVol));
    candidates.push(tryCylStack(view, faces, meshVol, name));
    candidates.push(tryStepped(view, meshVol, name));
  }
  const ok = candidates.filter(c => c.body && Number.isFinite(c.ratio) && Math.abs(c.ratio - 1) <= tolOf(meshVol));
  if (ok.length) {
    // 优先环数多的拉伸（信息量大），其次体积误差小
    ok.sort((a, b) => {
      const la = a.body!.type === "extrusion" ? (a.body!.loops?.length ?? 0) + (a.body!.operations?.length ?? 0) : 0;
      const lb = b.body!.type === "extrusion" ? (b.body!.loops?.length ?? 0) + (b.body!.operations?.length ?? 0) : 0;
      if (la !== lb) return lb - la;
      return Math.abs(a.ratio! - 1) - Math.abs(b.ratio! - 1);
    });
    return ok[0];
  }
  const attempted = candidates.map(c => `${c.mode}:${c.note}${Number.isFinite(c.ratio) ? ` r=${c.ratio!.toFixed(3)}` : ""}`).join(" | ");
  return { mode: "manual", note: attempted || "无候选轴" };
}

// —— 主流程 ——
kernel = await (Module as any)();
kernel.setup();

const dir = "C:/my_data/feudal3d_projects/faces";
const filter = process.argv[2] ?? "";
const files = (await import("node:fs")).readdirSync(dir).filter(f => f.endsWith(".json") && f.includes(filter));
const out: Record<string, { nativeBodies: NativeBody[]; bodies: { name: string; mode: string; ratio: number; note: string }[] }> = {};
let passCount = 0, manualBodies = 0;
for (const f of files.sort()) {
  const d = JSON.parse(readFileSync(`${dir}/${f}`, "utf8")) as { partName: string; rows: FaceRow[] };
  if (!d.rows?.length) { console.log(`□ ${d.partName}: 无面数据（11齿26节 单独处理）`); continue; }
  const bodies = bodyFaces(d.rows);
  const nativeBodies: NativeBody[] = [];
  const report: { name: string; mode: string; ratio: number; note: string }[] = [];
  for (const [bname, bfaces] of bodies) {
    const r = reconstruct(bfaces, bname);
    if (r.body) { nativeBodies.push(r.body); report.push({ name: bname, mode: r.mode, ratio: +(r.ratio ?? 0).toFixed(4), note: r.note }); }
    else { manualBodies++; report.push({ name: bname, mode: "manual", ratio: 0, note: r.note }); }
  }
  const manual = report.filter(r => r.mode === "manual");
  // —— 手工覆盖 ——
  const ov = OVERRIDES[d.partName];
  if (ov && (!manual.length || ov.length || true)) {
    const { meshVolume: mv } = await import("./tmp-geom.js");
    const total = mv(d.rows).volume;
    const res = ov(total, { R2, evaluate });
    if (res && "mergeWithAuto" in res) {
      const extra = res.mergeWithAuto.map(b => { const r = evaluate(b, total); return { b, r }; });
      nativeBodies.push(...extra.map(e => e.b));
      report.push(...extra.map(e => ({ name: e.b.name, mode: "override+", ratio: +e.r.toFixed(4), note: "手工补充" })));
      console.log(`⊕ ${d.partName}: 合并手工 ${extra.length} 个（总比例 ${+(nativeBodies.reduce((s, b) => s + (b.evaluated?.volumeMm3 ?? 0), 0) / total).toFixed(4)}）`);
    } else if (res) {
      const ratios = res.map(b => evaluate(b, total));
      console.log(`⊕ ${d.partName}: 整件手工 ${res.length} 个，比例 ${ratios.map(r => +r.toFixed(4)).join(", ")}`);
      out[d.partName] = { nativeBodies: res, bodies: [{ name: "override", mode: "override", ratio: +(ratios.reduce((a, b) => a + b, 0) / res.length).toFixed(4), note: "整件手工" }] };
      continue;
    }
  }
  if (manual.length || nativeBodies.length !== bodies.size) console.log(`△ ${d.partName}: ${manual.length}/${bodies.size} 手工 ${manual.map(m => `${m.name}[${m.note}]`).join("; ")}`);
  else { passCount++; console.log(`✓ ${d.partName}: ${report.map(r => `${r.mode} r=${r.ratio}`).join(", ")}`); }
  out[d.partName] = { nativeBodies, bodies: report };
}
writeFileSync("C:/my_data/feudal3d_projects/tmp-native-parts.json", JSON.stringify(out));
console.log(`\n通过零件 ${passCount}/${files.length}，手工实体 ${manualBodies}，已写 tmp-native-parts.json`);

// OVERRIDES 导入位置（置于文件尾避免循环依赖；TS 提升 import 无问题）
