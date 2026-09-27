import * as THREE from "three";
import { resolveSheetHistory, type SheetHistoryFeature } from './feudal3dSheetFeatures.ts';

/** 钣金零件：基体法兰轮廓 + 树上的边线法兰 */
export type SheetFlangeSpec = {
  /** Parent-plane coordinates for a lanced/internal bend, independent of the outer perimeter. */
  attachment?: { a: number[]; b: number[]; out: number[] };
  contour?: number[][];
  holes?: number[][][];
  reverse?: boolean;
  /** SW 边线法兰外尺寸（mm，D7）；展开按 Type4「外尺寸 − 扣除」。缺省则由切线长 + 外伸重建。 */
  outerLength?: number;
  id: number;
  name: string;
  parentId: number;
  edgeIndex: number;
  length: number;
  angleDeg: number;
  radius: number;
};

export type SheetPlane = {
  origin: THREE.Vector3;
  x: THREE.Vector3;
  y: THREE.Vector3;
  n: THREE.Vector3;
};

export type SheetPart = {
  history?: SheetHistoryFeature[];
  holes?: number[][][];
  thickness: number;
  kFactor: number;
  contour: THREE.Vector2[];
  plane: SheetPlane;
  dir: 1 | -1;
  flanges: SheetFlangeSpec[];
};

export type SheetPickEdge = {
  a: THREE.Vector3;
  b: THREE.Vector3;
  regionId: number;
  edgeIndex: number;
};

type Region = {
  holes?: number[][][];
  id: number;
  parentId: number;
  origin: THREE.Vector3;
  x: THREE.Vector3;
  y: THREE.Vector3;
  n: THREE.Vector3;
  contour: THREE.Vector2[];
  attachedEdge: number;
};

type EdgeSpan = { start: number; end: number; width: number; bendInsetStart: number; bendInsetEnd: number };

function flangeProfileScale(fl: SheetFlangeSpec): number {
  return fl.contour?.length ? Math.max(1, fl.length) / Math.max(1e-6, ...fl.contour.map(p => p[1])) : 1;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

const TYPE4_DEDUCTION_MM: [number, number][] = [
  [1, 1.7], [1.2, 2.2], [1.4, 2.5], [1.5, 2.7], [1.8, 3.0], [2, 3.4],
  [2.5, 4.5], [2.75, 4.6], [3, 5.2], [3.75, 6.4], [4.75, 8.4], [5, 8.4],
];

function nearestType4Row(thickness: number): { tableT: number; deduction: number; onTable: boolean } {
  const T = Math.max(0.2, thickness);
  let tableT = TYPE4_DEDUCTION_MM[0][0], deduction = TYPE4_DEDUCTION_MM[0][1], dist = Infinity;
  for (const [t, d] of TYPE4_DEDUCTION_MM) {
    const gap = Math.abs(t - T);
    if (gap < dist - 1e-9 || (Math.abs(gap - dist) < 1e-9 && t < tableT)) {
      dist = gap; tableT = t; deduction = d;
    }
  }
  return { tableT, deduction, onTable: dist <= 0.05 };
}

/** 车间 Type4 折弯扣除（mm）。约 90° 且 R&lt;6：表列板厚用表值，否则板厚×1.7。 */
export function sheetType4Deduction(thickness: number, angleDeg = 90, radius = 0.2): number {
  const R = Math.max(0.2, radius);
  const row = nearestType4Row(thickness);
  if (R < 6 && Math.abs(angleDeg - 90) <= 0.5 && !row.onTable) return Math.max(0.2, thickness) * 1.7;
  return row.deduction;
}

/** 外伸 OSSB = (R+T) tan(α/2)。90° 即为 R+T。α 按 179.5° 钳位以免 180° 发散。 */
export function sheetOutsideSetback(angleDeg: number, radius: number, thickness: number): number {
  const a = clamp(angleDeg, 0.5, 179.5) * (Math.PI / 180);
  return (Math.max(0.2, radius) + Math.max(0.2, thickness)) * Math.tan(a / 2);
}

function sheetUsesType4(angleDeg: number, radius: number): boolean {
  return Math.max(0.2, radius) < 6 && (Math.abs(angleDeg - 90) <= 0.5 || angleDeg >= 170);
}

/** 展开用扣除：小 R 的 90°/压边走 Type4 表；其余走 K 因子 BD。 */
export function sheetUnfoldDeduction(angleDeg: number, radius: number, thickness: number): number {
  if (sheetUsesType4(angleDeg, radius)) return sheetType4Deduction(thickness, 90, radius);
  return sheetBendDeduction(angleDeg, radius, thickness);
}

function flangeOuterLength(fl: SheetFlangeSpec, part: SheetPart, T: number): number {
  if (Number.isFinite(fl.outerLength) && (fl.outerLength as number) > 0.5) return fl.outerLength as number;
  const R = Math.max(0.2, fl.radius);
  const L = Math.max(1, fl.length);
  if (fl.angleDeg >= 170) return L + 2 * (R + T) + T;
  const ossb = sheetOutsideSetback(Math.min(fl.angleDeg, 90), R, T);
  let extra = 0;
  for (const kid of part.flanges) {
    if (kid.parentId !== fl.id || kid.attachment) continue;
    extra += sheetOutsideSetback(Math.min(kid.angleDeg, 90), Math.max(0.2, kid.radius), T);
  }
  return L + ossb + extra;
}

function unshrinkBaseContour(part: SheetPart, T: number): THREE.Vector2[] {
  const pts = part.contour.map(p => p.clone());
  const n = pts.length;
  const extra = new Array(n).fill(0);
  for (const fl of part.flanges) {
    if (fl.attachment || fl.parentId !== 0 || !sheetUsesType4(fl.angleDeg, fl.radius)) continue;
    const i = ((fl.edgeIndex % n) + n) % n;
    extra[i] = Math.max(extra[i], Math.max(0.2, fl.radius) + T);
  }
  if (extra.every(v => v < 1e-9)) return pts;
  const out = pts.map((_, i) => outward2(pts, i));
  return pts.map((p, i) => {
    const prev = extra[(i - 1 + n) % n];
    const cur = extra[i];
    return p.clone().addScaledVector(out[(i - 1 + n) % n], prev).addScaledVector(out[i], cur);
  });
}

/** 车间 K：小内 R 用 0.35；内 R 超过 5mm 才用 0.5（中性层到板中）。 */
export function sheetKFactor(innerRadius: number): number {
  return innerRadius > 5 ? 0.5 : 0.35;
}

/** 中性层弧长 BA = α × (R + K·T)。默认 K 按内 R 取 sheetKFactor。
 *  外尺寸扣除 BD = 2(R+T)tan(α/2) − BA（两边都量到外直角：展开长 = A外 + B外 − BD）。
 *  90°：BD = 2(R+T) − π/2·(R+K·T)。R 与 3D 折弯网格一致，下限 0.2。 */
export function sheetBendAllowance(angleDeg: number, radius: number, thickness: number, kFactor = sheetKFactor(radius)): number {
  const a = clamp(angleDeg, 0.5, 179.5) * (Math.PI / 180);
  const R = Math.max(0.2, radius);
  const T = Math.max(0.2, thickness);
  return a * (R + clamp(kFactor, 0.1, 1) * T);
}

export function sheetBendDeduction(angleDeg: number, radius: number, thickness: number, kFactor = sheetKFactor(radius)): number {
  const a = clamp(angleDeg, 0.5, 179.5) * (Math.PI / 180);
  const R = Math.max(0.2, radius);
  const T = Math.max(0.2, thickness);
  return 2 * (R + T) * Math.tan(a / 2) - sheetBendAllowance(angleDeg, radius, thickness, kFactor);
}

function signedArea(pts: THREE.Vector2[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s * 0.5;
}

/** CCW 轮廓：向外 = 边方向顺时针法线 */
function outward2(pts: THREE.Vector2[], i: number): THREE.Vector2 {
  const a = pts[i];
  const b = pts[(i + 1) % pts.length];
  const ex = b.x - a.x;
  const ey = b.y - a.y;
  const ccw = signedArea(pts) >= 0;
  return ccw ? new THREE.Vector2(ey, -ex).normalize() : new THREE.Vector2(-ey, ex).normalize();
}

function concatGeos(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const tags: Record<string, number[]> = {sheetRegion:[],sheetHole:[],sheetRounded:[]};
  for (const g of list) {
    const n = g.index ? g.toNonIndexed() : g;
    const p = n.getAttribute("position");
    for (let i = 0; i < p.count; i++) pos.push(p.getX(i), p.getY(i), p.getZ(i));
    for(const [key,values] of Object.entries(tags)) {
      const attr=n.getAttribute(key);
      for(let i=0;i<p.count;i++)values.push(attr ? attr.getX(i) : -1);
    }
    if (n !== g) n.dispose();
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  for(const [key,values] of Object.entries(tags))out.setAttribute(key,new THREE.Float32BufferAttribute(values,1));
  out.computeVertexNormals();
  return out;
}

function planarPrism(region: Region, thickness: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(region.contour.map((p) => p.clone()));
  const outerClockwise = THREE.ShapeUtils.isClockWise(region.contour);
  for (const loop of region.holes ?? []) {
    if(loop.length<3)continue;
    const points = loop.map(p => new THREE.Vector2(p[0], p[1]));
    // Earcut requires holes to wind opposite the outer loop; same-winding dense circles fan into a star.
    if (THREE.ShapeUtils.isClockWise(points) === outerClockwise) points.reverse();
    shape.holes.push(new THREE.Path(points));
  }
  const geo = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, steps: 1 });
  const pos=geo.getAttribute('position');
  const regions=new Float32Array(pos.count).fill(region.id),holes=new Float32Array(pos.count).fill(-1),rounded=new Float32Array(pos.count);
  const distance=(p:THREE.Vector2,a:THREE.Vector2,b:THREE.Vector2)=>{
    const d=b.clone().sub(a);const t=THREE.MathUtils.clamp(p.clone().sub(a).dot(d)/Math.max(d.lengthSq(),1e-15),0,1);
    return p.distanceTo(a.clone().addScaledVector(d,t));
  };
  for(const group of geo.groups.filter(g=>g.materialIndex===1))for(let i=group.start;i<group.start+group.count;i+=3){
    const c=new THREE.Vector2((pos.getX(i)+pos.getX(i+1)+pos.getX(i+2))/3,(pos.getY(i)+pos.getY(i+1)+pos.getY(i+2))/3);
    for(const [h,loop] of (region.holes??[]).entries())for(let j=0;j<loop.length;j++) {
      if(distance(c,new THREE.Vector2(...loop[j] as [number,number]),new THREE.Vector2(...loop[(j+1)%loop.length] as [number,number]))<0.001)holes.fill(h,i,i+3);
    }
    for(let j=0;j<region.contour.length;j++){
      const a=region.contour[j],b=region.contour[(j+1)%region.contour.length];
      if(a.distanceTo(b)<1 && distance(c,a,b)<0.001)rounded.fill(1,i,i+3);
    }
  }
  geo.setAttribute('sheetRegion',new THREE.BufferAttribute(regions,1));
  geo.setAttribute('sheetHole',new THREE.BufferAttribute(holes,1));
  geo.setAttribute('sheetRounded',new THREE.BufferAttribute(rounded,1));
  geo.applyMatrix4(
    new THREE.Matrix4().makeBasis(region.x, region.y, region.n).setPosition(region.origin),
  );
  if (region.x.clone().cross(region.y).dot(region.n) < 0) reverseWinding(geo);
  return geo;
}

/** 左手局部坐标变换会反转三角形朝向，必须同时修正顶点绕序。 */
function reverseWinding(geo: THREE.BufferGeometry) {
  const p = geo.getAttribute("position");
  for (let i = 0; i < p.count; i += 3) {
    const x = p.getX(i + 1), y = p.getY(i + 1), z = p.getZ(i + 1);
    p.setXYZ(i + 1, p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2));
    p.setXYZ(i + 2, x, y, z);
  }
  geo.computeVertexNormals();
}

/** 切线与指向圆心的板厚方向作同一刚体旋转，始终互相垂直。 */
function bendFrame(n: THREE.Vector3, Out: THREE.Vector3, th: number) {
  const c = Math.cos(th);
  const s = Math.sin(th);
  const yDir = n.clone().multiplyScalar(s).addScaledVector(Out, c).normalize();
  const nDir = n.clone().multiplyScalar(c).addScaledVector(Out, -s).normalize();
  return { yDir, nDir };
}

// E 位于基板零偏移表面（外弧起点），圆心 E + (R+T)n。
function outerOnBend(E: THREE.Vector3, n: THREE.Vector3, Out: THREE.Vector3, outerRadius: number, th: number) {
  return E.clone()
    .addScaledVector(n, outerRadius * (1 - Math.cos(th)))
    .addScaledVector(Out, outerRadius * Math.sin(th));
}

function flangeAxes(edge: THREE.Vector3, n: THREE.Vector3, Out: THREE.Vector3, alpha: number) {
  const intended = bendFrame(n, Out, alpha);
  const xDir = edge.clone().normalize();
  const { yDir, nDir } = intended;
  return { xDir, yDir, nDir };
}

function bendSector(args: {
  E: THREE.Vector3;
  edge: THREE.Vector3;
  n: THREE.Vector3;
  Out: THREE.Vector3;
  width: number;
  R: number;
  T: number;
  alpha: number;
}): THREE.BufferGeometry {
  const { E, edge, n, Out, width, R, T, alpha } = args;
  const segs = Math.max(8, Math.ceil((alpha * 180) / Math.PI / 3));
  const pos: number[] = [];
  const push = (p: THREE.Vector3) => pos.push(p.x, p.y, p.z);
  const pt = (th: number, outer: boolean, s: number) => {
    const inner = outerOnBend(E, n, Out, R + T, th);
    const { nDir } = bendFrame(n, Out, th);
    const p = outer ? inner.addScaledVector(nDir, T) : inner;
    return p.addScaledVector(edge, s);
  };
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
    push(a); push(b); push(c);
    push(a); push(c); push(d);
  };
  for (let i = 0; i < segs; i++) {
    const t0 = (i / segs) * alpha;
    const t1 = ((i + 1) / segs) * alpha;
    const i00 = pt(t0, false, 0);
    const i10 = pt(t1, false, 0);
    const i11 = pt(t1, false, width);
    const i01 = pt(t0, false, width);
    const o00 = pt(t0, true, 0);
    const o10 = pt(t1, true, 0);
    const o11 = pt(t1, true, width);
    const o01 = pt(t0, true, width);
    quad(i00, i10, i11, i01);
    quad(o00, o01, o11, o10);
    quad(i00, o00, o10, i10);
    quad(i01, i11, o11, o01);
  }
  quad(pt(0, false, 0), pt(0, false, width), pt(0, true, width), pt(0, true, 0));
  quad(pt(alpha, false, 0), pt(alpha, true, 0), pt(alpha, true, width), pt(alpha, false, width));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  if (edge.clone().cross(Out).dot(n) < 0) reverseWinding(geo);
  return geo;
}

function worldInner(region: Region, uv: THREE.Vector2): THREE.Vector3 {
  return region.origin.clone().addScaledVector(region.x, uv.x).addScaledVector(region.y, uv.y);
}

function unit2(v: THREE.Vector2): THREE.Vector2 | null {
  return v.lengthSq() < 1e-16 ? null : v.normalize();
}

/** 轮廓横坐标对齐到裁切/外伸后的边：两端端点跟到新端头，中间点保持原位置。 */
function mapSpanX(x: number, rawWidth: number, span: EdgeSpan): number {
  const tol = Math.min(0.05, rawWidth * 0.02);
  if (x <= tol) return 0;
  if (x >= rawWidth - tol) return span.width;
  return x - span.start;
}

const fullSpan = (width: number): EdgeSpan => ({ start: 0, end: 0, width, bendInsetStart: 0, bendInsetEnd: 0 });

/** 折弯比直壁再短一截：侧边折弯从角上裁掉，直壁仍贴到长边内侧。 */
function bendOnlySpan(span: EdgeSpan): EdgeSpan {
  const start = span.start + span.bendInsetStart;
  const end = span.end + span.bendInsetEnd;
  const width = span.width - span.bendInsetStart - span.bendInsetEnd;
  return width > 1e-4 ? { start, end, width, bendInsetStart: 0, bendInsetEnd: 0 } : { ...span, bendInsetStart: 0, bendInsetEnd: 0 };
}

/** 直壁轮廓。侧边折弯和直壁外沿的同一角都裁掉，中段仍贴到长边内侧。 */
function flangeWallContour(span: EdgeSpan, length: number): THREE.Vector2[] {
  const w = span.width;
  const cap = Math.min(w * 0.45, Math.max(length * 0.45, 0));
  const a = Math.min(Math.max(span.bendInsetStart, 0), cap);
  const b = Math.min(Math.max(span.bendInsetEnd, 0), cap);
  const pts: THREE.Vector2[] = [new THREE.Vector2(a, 0), new THREE.Vector2(Math.max(a, w - b), 0)];
  if (b > 0.05) pts.push(new THREE.Vector2(w - b, b), new THREE.Vector2(w, b));
  pts.push(new THREE.Vector2(w, Math.max(b, length - b)));
  if (b > 0.05) pts.push(new THREE.Vector2(w - b, length - b), new THREE.Vector2(w - b, length));
  pts.push(new THREE.Vector2(a, length));
  if (a > 0.05) pts.push(new THREE.Vector2(a, length - a), new THREE.Vector2(0, length - a), new THREE.Vector2(0, a), new THREE.Vector2(a, a));
  return pts;
}

/**
 * 相邻（或间隔很近）的边同时做法兰时按「长边包短边」处理。
 * 外角：长边沿短边外侧伸出，盖住短边；短边直壁贴到角点，侧边折弯裁掉 R+板厚。
 * 内角：长边停在角点，短边（及等长边）退让板厚，避免两块法兰在转角穿透。
 * start/end 沿当前边 a→b，负值表示向外伸出。单条法兰仍保持整条边宽。
 */
function flangeEdgeSpan(part: SheetPart, parentId: number, pts: THREE.Vector2[], edgeIndex: number, width: number): EdgeSpan {
  const count = pts.length;
  const byEdge = new Map<number, SheetFlangeSpec>();
  for (const f of part.flanges) {
    if (f.parentId !== parentId || f.attachment) continue;
    byEdge.set(((f.edgeIndex % count) + count) % count, f);
  }
  const edgeLen = (i: number) => pts[i].distanceTo(pts[(i + 1) % count]);
  const T = Math.max(part.thickness, 0.2);
  const close = Math.max(T * 2, 4);
  const adjust = (dir: 1 | -1) => {
    let gap = 0;
    let i = edgeIndex;
    let spec: SheetFlangeSpec | undefined;
    for (let s = 0; s < count - 1; s++) {
      i = (i + dir + count) % count;
      spec = byEdge.get(i);
      if (spec) break;
      gap += edgeLen(i);
      spec = undefined;
      if (gap > close) return { plate: 0, bend: 0 };
    }
    if (!spec) return { plate: 0, bend: 0 };
    const na = pts[i];
    const nb = pts[(i + 1) % count];
    const away = unit2(dir > 0 ? nb.clone().sub(na) : na.clone().sub(nb));
    const mineA = pts[edgeIndex];
    const mineB = pts[(edgeIndex + 1) % count];
    const ext = unit2(dir > 0 ? mineB.clone().sub(mineA) : mineA.clone().sub(mineB));
    if (!away || !ext) return { plate: 0, bend: 0 };
    const outside = outward2(pts, edgeIndex).dot(away) < -1e-3;
    const longer = width > edgeLen(i) + 1e-6;
    const cover = Math.max(0.2, spec.radius) + T + gap;
    const denom = ext.dot(outward2(pts, i));
    const reach = denom > 0.35 ? Math.min(cover / denom, cover * 3) : 0;
    if (longer && outside) return { plate: -reach, bend: 0 };
    if (!longer && outside) return { plate: 0, bend: reach };
    if (!longer && !outside) return { plate: Math.min(width * 0.25, T), bend: 0 };
    return { plate: 0, bend: 0 };
  };
  const prev = adjust(-1);
  const next = adjust(1);
  const start = prev.plate;
  const end = next.plate;
  const span = width - start - end;
  if (span <= 1e-4) return fullSpan(width);
  return { start, end, width: span, bendInsetStart: prev.bend, bendInsetEnd: next.bend };
}

function buildRegions(part: SheetPart): Region[] {
  const n0 = part.plane.n.clone().normalize().multiplyScalar(part.dir);
  const base: Region = {
    id: 0,
    parentId: -1,
    origin: part.plane.origin.clone(),
    x: part.plane.x.clone().normalize(),
    y: part.plane.y.clone().normalize(),
    n: n0,
    contour: part.contour.map((p) => p.clone()),
    holes: part.holes,
    attachedEdge: -1,
  };
  const regions: Region[] = [base];
  const byId = new Map<number, Region>([[0, base]]);
  for (const fl of part.flanges) {
    const parent = byId.get(fl.parentId);
    if (!parent) continue;
    const pts = parent.contour;
    const i = ((fl.edgeIndex % pts.length) + pts.length) % pts.length;
    if (!fl.attachment && i === parent.attachedEdge) continue;
    const a = fl.attachment ? new THREE.Vector2(...fl.attachment.a as [number, number]) : pts[i];
    const b = fl.attachment ? new THREE.Vector2(...fl.attachment.b as [number, number]) : pts[(i + 1) % pts.length];
    const R = Math.max(0.2, fl.radius);
    const alpha = clamp(fl.angleDeg, 0.5, 179.5) * (Math.PI / 180);
    const A = worldInner(parent, a);
    const B = worldInner(parent, b);
    const edge = B.clone().sub(A);
    const rawWidth = edge.length();
    if (rawWidth < 1e-4) continue;
    edge.divideScalar(rawWidth);
    const span = fl.attachment ? fullSpan(rawWidth) : flangeEdgeSpan(part, parent.id, pts, i, rawWidth);
    const out2 = fl.attachment ? new THREE.Vector2(...fl.attachment.out as [number, number]).normalize() : outward2(pts, i);
    const Out = parent.x.clone().multiplyScalar(out2.x).addScaledVector(parent.y, out2.y).normalize();
    const T = Math.max(0.2, part.thickness);
    const bendNormal = parent.n.clone().multiplyScalar(fl.reverse ? -1 : 1);
    const bendStart = A.clone().addScaledVector(edge, span.start).addScaledVector(parent.n, fl.reverse ? T : 0);
    const origin = outerOnBend(bendStart, bendNormal, Out, R + T, alpha);
    const { xDir, yDir, nDir } = flangeAxes(edge, bendNormal, Out, alpha);
    const length = Math.max(1, fl.length);
    const child: Region = {
      id: fl.id,
      parentId: parent.id,
      origin,
      x: xDir,
      y: yDir,
      n: nDir,
      holes: fl.holes?.map(loop => loop.map(p => [mapSpanX(p[0], rawWidth, span), p[1] * flangeProfileScale(fl)])),
      contour: fl.contour ? fl.contour.map(p => new THREE.Vector2(mapSpanX(p[0], rawWidth, span), p[1] * flangeProfileScale(fl))) : flangeWallContour(span, length),
      attachedEdge: 0,
    };
    regions.push(child);
    byId.set(child.id, child);
  }
  return regions;
}

function occupiedEdges(part: SheetPart): Set<string> {
  const s = new Set<string>();
  for (const fl of part.flanges) if (!fl.attachment) s.add(`${fl.parentId}:${fl.edgeIndex}`);
  return s;
}

export function buildSheetGeometry(part: SheetPart): { geometry: THREE.BufferGeometry; edges: SheetPickEdge[] } {
  part=resolveSheetHistory(part);
  const T = Math.max(0.2, part.thickness);
  const regions = buildRegions(part);
  const geos: THREE.BufferGeometry[] = [];
  const byId = new Map(regions.map((r) => [r.id, r]));
  for (const r of regions) geos.push(planarPrism(r, T));
  for (const fl of part.flanges) {
    const parent = byId.get(fl.parentId);
    const child = byId.get(fl.id);
    if (!parent || !child) continue;
    const pts = parent.contour;
    const i = ((fl.edgeIndex % pts.length) + pts.length) % pts.length;
    const a = fl.attachment ? new THREE.Vector2(...fl.attachment.a as [number, number]) : pts[i];
    const b = fl.attachment ? new THREE.Vector2(...fl.attachment.b as [number, number]) : pts[(i + 1) % pts.length];
    const rawWidth = a.distanceTo(b);
    const A0 = worldInner(parent, a);
    const B = worldInner(parent, b);
    const edge = B.clone().sub(A0).normalize();
    const span = fl.attachment ? fullSpan(rawWidth) : flangeEdgeSpan(part, parent.id, pts, i, rawWidth);
    const bent = bendOnlySpan(span);
    const A = A0.clone().addScaledVector(edge, bent.start).addScaledVector(parent.n, fl.reverse ? T : 0);
    const bendNormal = parent.n.clone().multiplyScalar(fl.reverse ? -1 : 1);
    const out2 = fl.attachment ? new THREE.Vector2(...fl.attachment.out as [number, number]).normalize() : outward2(pts, i);
    const Out = parent.x.clone().multiplyScalar(out2.x).addScaledVector(parent.y, out2.y).normalize();
    const R = Math.max(0.2, fl.radius);
    const alpha = clamp(fl.angleDeg, 0.5, 179.5) * (Math.PI / 180);
    const bend=bendSector({ E: A, edge, n: bendNormal, Out, width: bent.width, R, T, alpha });
    bend.setAttribute('sheetRegion',new THREE.BufferAttribute(new Float32Array(bend.getAttribute('position').count).fill(fl.id),1));
    geos.push(bend);
  }
  const taken = occupiedEdges(part);
  const edges: SheetPickEdge[] = [];
  for (const r of regions) {
    const pts = r.contour;
    for (let i = 0; i < pts.length; i++) {
      if (i === r.attachedEdge) continue;
      if (taken.has(`${r.id}:${i}`)) continue;
      edges.push({
        a: worldInner(r, pts[i]),
        b: worldInner(r, pts[(i + 1) % pts.length]),
        regionId: r.id,
        edgeIndex: i,
      });
    }
  }
  return { geometry: concatGeos(geos), edges };
}

/** 展开图 2D 数据：各区域轮廓（基体草图坐标）+ 每条折弯的中线（Bend allowance 正中，用于出图折弯线标注） */
export type SheetFlatLayout = {
  regionIds: number[];
  pieces: THREE.Vector2[][];
  holes: THREE.Vector2[][][];
  bends: { a: THREE.Vector2; b: THREE.Vector2; spec: SheetFlangeSpec }[];
};

/** 展开布局：基体按 SW 外延草图（内缩边退回 R+T）；法兰按外尺寸 − Type4 扣除。 */
export function sheetFlatLayout(part: SheetPart): SheetFlatLayout {
  part=resolveSheetHistory(part);
  const T = Math.max(0.2, part.thickness);
  const base = unshrinkBaseContour(part, T);
  const pieces: THREE.Vector2[][] = [base.map((p) => p.clone())];
  const regionIds = [0];
  const holes: THREE.Vector2[][][] = [(part.holes ?? []).map(loop => loop.map(p => new THREE.Vector2(p[0], p[1])))];
  const bends: SheetFlatLayout["bends"] = [];
  const regionUV = new Map<number, { origin: THREE.Vector2; x: THREE.Vector2; y: THREE.Vector2; contour: THREE.Vector2[] }>();
  regionUV.set(0, {
    origin: new THREE.Vector2(0, 0),
    x: new THREE.Vector2(1, 0),
    y: new THREE.Vector2(0, 1),
    contour: base,
  });
  const byFlangeParent = new Map<number, SheetFlangeSpec[]>();
  for (const fl of part.flanges) {
    const list = byFlangeParent.get(fl.parentId) ?? [];
    list.push(fl);
    byFlangeParent.set(fl.parentId, list);
  }
  const queue = [0];
  const seen = new Set([0]);
  while (queue.length) {
    const pid = queue.shift()!;
    const parent = regionUV.get(pid);
    if (!parent) continue;
    for (const fl of byFlangeParent.get(pid) ?? []) {
      const pts = parent.contour;
      const i = ((fl.edgeIndex % pts.length) + pts.length) % pts.length;
      const toUV = (p: number[]) => parent.origin.clone().addScaledVector(parent.x, p[0]).addScaledVector(parent.y, p[1]);
      const a = fl.attachment ? toUV(fl.attachment.a) : pts[i];
      const b = fl.attachment ? toUV(fl.attachment.b) : pts[(i + 1) % pts.length];
      const rawWidth = a.distanceTo(b);
      const edge = b.clone().sub(a);
      if (edge.lengthSq() < 1e-8) continue;
      const x = edge.clone().normalize();
      const span = fl.attachment ? fullSpan(rawWidth) : flangeEdgeSpan(part, pid, pts, i, rawWidth);
      const bent = bendOnlySpan(span);
      const a0 = a.clone().addScaledVector(x, span.start);
      const out = fl.attachment ? parent.x.clone().multiplyScalar(fl.attachment.out[0]).addScaledVector(parent.y, fl.attachment.out[1]).normalize() : outward2(pts, i);
      const bd = sheetUnfoldDeduction(fl.angleDeg, fl.radius, T);
      const type4 = !fl.attachment && sheetUsesType4(fl.angleDeg, fl.radius);
      const outer = flangeOuterLength(fl, part, T);
      const kBa = sheetBendAllowance(fl.angleDeg, fl.radius, T);
      const developed = Math.max(type4 ? outer - bd : kBa + Math.max(1, fl.length), 1);
      const origin = a0.clone().addScaledVector(out, type4 ? 0 : kBa);
      const y = out.clone();
      const length = Math.max(1, fl.length);
      const scale = flangeProfileScale(fl);
      const yScale = developed / Math.max(length, 1e-6);
      const baOff = type4 ? 0 : kBa;
      const transform = (p: number[]) => origin.clone().addScaledVector(x, mapSpanX(p[0], rawWidth, span)).addScaledVector(y, p[1] * scale * (type4 ? yScale : 1));
      const contour = fl.contour ? fl.contour.map(p => a0.clone().addScaledVector(x, mapSpanX(p[0], rawWidth, span)).addScaledVector(y, p[1] * scale * (type4 ? yScale : 1) + baOff)) : flangeWallContour(span, developed).map(p => a0.clone().addScaledVector(x, p.x).addScaledVector(y, p.y));
      if (fl.contour && baOff > 1e-9) {
        pieces.push([
          a0.clone(),
          a0.clone().addScaledVector(x, span.width),
          a0.clone().addScaledVector(x, span.width).addScaledVector(y, baOff),
          a0.clone().addScaledVector(y, baOff),
        ]);
        regionIds.push(fl.id);
        holes.push([]);
      }
      pieces.push(contour);
      regionIds.push(fl.id);
      holes.push((fl.holes ?? []).map(loop => loop.map(transform)));
      const bendAt = type4 ? bd / 2 : kBa / 2;
      const bendOrigin = a.clone().addScaledVector(x, bent.start);
      bends.push({
        a: bendOrigin.clone().addScaledVector(out, bendAt),
        b: bendOrigin.clone().addScaledVector(x, bent.width).addScaledVector(out, bendAt),
        spec: fl,
      });
      regionUV.set(fl.id, { origin: a0.clone(), x, y, contour: [
        a0.clone(),
        a0.clone().addScaledVector(x, span.width),
        a0.clone().addScaledVector(x, span.width).addScaledVector(y, developed),
        a0.clone().addScaledVector(y, developed),
      ] });
      if (!seen.has(fl.id)) {
        seen.add(fl.id);
        queue.push(fl.id);
      }
    }
  }
  return { pieces, holes, bends, regionIds };
}

export function buildSheetFlatGeometry(part: SheetPart): THREE.BufferGeometry {
  const T = Math.max(0.2, part.thickness);
  const {pieces, holes, regionIds} = sheetFlatLayout(part);
  const geos = pieces.map((p, i) => {
    return planarPrism({id:regionIds[i],parentId:-1,attachedEdge:-1,origin:part.plane.origin,x:part.plane.x,y:part.plane.y,n:part.plane.n.clone().multiplyScalar(part.dir),contour:p,holes:holes[i].map(loop=>loop.map(p=>[p.x,p.y]))},T);
  });
  return concatGeos(geos);
}

/** capture_feudal3d_sheet_part 采集的钣金定义（SW 反推，mm 零件空间；法兰已解析 parentId/edgeIndex），与 Feudal3dDocument.sheet 同构 */
export type Feudal3dSheetSpec = {
  history?: SheetHistoryFeature[];
  holes?: number[][][];
  thickness: number;
  kFactor: number;
  plane: { origin: number[]; x: number[]; y: number[]; n: number[] };
  dir: 1 | -1;
  contour: number[][];
  flanges: SheetFlangeSpec[];
  source?: string;
};

/** 采集定义 → 可渲染/可编辑的 SheetPart */
export function sheetSpecToSheetPart(spec: Feudal3dSheetSpec): SheetPart {
  const v3 = (a: number[]) => new THREE.Vector3(a[0] || 0, a[1] || 0, a[2] || 0);
  return {
    thickness: spec.thickness,
    kFactor: spec.kFactor,
    contour: spec.contour.map(p => new THREE.Vector2(p[0], p[1])),
    holes: spec.holes,
    history: spec.history,
    plane: { origin: v3(spec.plane.origin), x: v3(spec.plane.x), y: v3(spec.plane.y), n: v3(spec.plane.n) },
    dir: spec.dir === -1 ? -1 : 1,
    flanges: spec.flanges.map((f, i) => ({
      ...f,
      id: Number.isFinite(f.id) ? f.id : i + 2,
      name: f.name || `边线法兰${i + 1}`,
      parentId: f.parentId ?? 0,
      edgeIndex: f.edgeIndex ?? 0,
      length: f.length,
      angleDeg: f.angleDeg,
      radius: f.radius,
      reverse: f.reverse === true,
    })),
  };
}
