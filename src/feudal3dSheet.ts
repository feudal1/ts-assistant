import * as THREE from "three";

/** 钣金零件：基体法兰轮廓 + 树上的边线法兰 */
export type SheetFlangeSpec = {
  reverse?: boolean;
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
  id: number;
  parentId: number;
  origin: THREE.Vector3;
  x: THREE.Vector3;
  y: THREE.Vector3;
  n: THREE.Vector3;
  contour: THREE.Vector2[];
  attachedEdge: number;
};

type EdgeSpan = { start: number; end: number; width: number };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function sheetBendAllowance(angleDeg: number, radius: number, thickness: number, kFactor: number): number {
  const a = clamp(angleDeg, 0.5, 179.5) * (Math.PI / 180);
  return a * (radius + clamp(kFactor, 0.1, 1) * thickness);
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
  for (const g of list) {
    const n = g.index ? g.toNonIndexed() : g;
    const p = n.getAttribute("position");
    for (let i = 0; i < p.count; i++) pos.push(p.getX(i), p.getY(i), p.getZ(i));
    if (n !== g) n.dispose();
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.computeVertexNormals();
  return out;
}

function planarPrism(region: Region, thickness: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(region.contour.map((p) => p.clone()));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, steps: 1 });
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

/**
 * 相邻边同时做法兰时，给角部留出最小释放量，避免两块完整宽度的法兰和折弯面互相穿透。
 * start/end 沿当前边 a→b；只裁真正相邻且已占用的边，单条法兰仍保持整条边宽。
 */
function flangeEdgeSpan(part: SheetPart, parent: Region, edgeIndex: number, width: number): EdgeSpan {
  const count = parent.contour.length;
  const occupied = new Set(
    part.flanges.filter((f) => f.parentId === parent.id).map((f) => ((f.edgeIndex % count) + count) % count),
  );
  const relief = Math.min(width * 0.25, Math.max(part.thickness, 0.2));
  const start = occupied.has((edgeIndex - 1 + count) % count) ? relief : 0;
  const end = occupied.has((edgeIndex + 1) % count) ? relief : 0;
  return start + end < width - 1e-4 ? { start, end, width: width - start - end } : { start: 0, end: 0, width };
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
    attachedEdge: -1,
  };
  const regions: Region[] = [base];
  const byId = new Map<number, Region>([[0, base]]);
  for (const fl of part.flanges) {
    const parent = byId.get(fl.parentId);
    if (!parent) continue;
    const pts = parent.contour;
    const i = ((fl.edgeIndex % pts.length) + pts.length) % pts.length;
    if (i === parent.attachedEdge) continue;
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const R = Math.max(0.2, fl.radius);
    const alpha = clamp(fl.angleDeg, 0.5, 179.5) * (Math.PI / 180);
    const A = worldInner(parent, a);
    const B = worldInner(parent, b);
    const edge = B.clone().sub(A);
    const rawWidth = edge.length();
    if (rawWidth < 1e-4) continue;
    edge.divideScalar(rawWidth);
    const span = flangeEdgeSpan(part, parent, i, rawWidth);
    const out2 = outward2(pts, i);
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
      contour: [
        new THREE.Vector2(0, 0),
        new THREE.Vector2(span.width, 0),
        new THREE.Vector2(span.width, length),
        new THREE.Vector2(0, length),
      ],
      attachedEdge: 0,
    };
    regions.push(child);
    byId.set(child.id, child);
  }
  return regions;
}

function occupiedEdges(part: SheetPart): Set<string> {
  const s = new Set<string>();
  for (const fl of part.flanges) s.add(`${fl.parentId}:${fl.edgeIndex}`);
  return s;
}

export function buildSheetGeometry(part: SheetPart): { geometry: THREE.BufferGeometry; edges: SheetPickEdge[] } {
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
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const rawWidth = a.distanceTo(b);
    const A0 = worldInner(parent, a);
    const B = worldInner(parent, b);
    const edge = B.clone().sub(A0).normalize();
    const span = flangeEdgeSpan(part, parent, i, rawWidth);
    const A = A0.clone().addScaledVector(edge, span.start).addScaledVector(parent.n, fl.reverse ? T : 0);
    const bendNormal = parent.n.clone().multiplyScalar(fl.reverse ? -1 : 1);
    const out2 = outward2(pts, i);
    const Out = parent.x.clone().multiplyScalar(out2.x).addScaledVector(parent.y, out2.y).normalize();
    const R = Math.max(0.2, fl.radius);
    const alpha = clamp(fl.angleDeg, 0.5, 179.5) * (Math.PI / 180);
    geos.push(
      bendSector({ E: A, edge, n: bendNormal, Out, width: span.width, R, T, alpha }),
    );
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
  pieces: THREE.Vector2[][];
  bends: { a: THREE.Vector2; b: THREE.Vector2; spec: SheetFlangeSpec }[];
};

/** 展开布局与 buildSheetFlatGeometry 同一坐标系：基体 = 原始草图轮廓，法兰沿边法向外推 BA 后接矩形。 */
export function sheetFlatLayout(part: SheetPart): SheetFlatLayout {
  const T = Math.max(0.2, part.thickness);
  const k = part.kFactor;
  const pieces: THREE.Vector2[][] = [part.contour.map((p) => p.clone())];
  const bends: SheetFlatLayout["bends"] = [];
  const regionUV = new Map<number, { origin: THREE.Vector2; x: THREE.Vector2; y: THREE.Vector2; contour: THREE.Vector2[] }>();
  regionUV.set(0, {
    origin: new THREE.Vector2(0, 0),
    x: new THREE.Vector2(1, 0),
    y: new THREE.Vector2(0, 1),
    contour: part.contour.map((p) => p.clone()),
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
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const width = a.distanceTo(b);
      const edge = b.clone().sub(a);
      if (edge.lengthSq() < 1e-8) continue;
      const out = outward2(pts, i);
      const ba = sheetBendAllowance(fl.angleDeg, fl.radius, T, k);
      const origin = a.clone().addScaledVector(out, ba);
      const x = edge.clone().normalize();
      const y = out.clone();
      const length = Math.max(1, fl.length);
      const contour = [
        origin.clone(),
        origin.clone().addScaledVector(x, width),
        origin.clone().addScaledVector(x, width).addScaledVector(y, length),
        origin.clone().addScaledVector(y, length),
      ];
      pieces.push(contour);
      bends.push({
        a: a.clone().addScaledVector(out, ba / 2),
        b: b.clone().addScaledVector(out, ba / 2),
        spec: fl,
      });
      regionUV.set(fl.id, { origin, x, y, contour });
      if (!seen.has(fl.id)) {
        seen.add(fl.id);
        queue.push(fl.id);
      }
    }
  }
  return { pieces, bends };
}

export function buildSheetFlatGeometry(part: SheetPart): THREE.BufferGeometry {
  const T = Math.max(0.2, part.thickness);
  const pieces = sheetFlatLayout(part).pieces;
  const geos = pieces.map((p) => {
    const shape = new THREE.Shape(p);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: T, bevelEnabled: false, steps: 1 });
    geo.applyMatrix4(
      new THREE.Matrix4()
        .makeBasis(part.plane.x, part.plane.y, part.plane.n.clone().multiplyScalar(part.dir))
        .setPosition(part.plane.origin),
    );
    return geo;
  });
  return concatGeos(geos);
}
