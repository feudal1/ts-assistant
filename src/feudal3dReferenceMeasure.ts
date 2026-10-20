import * as THREE from "three";

/** 参考查看测量用的面数据：按平滑连通分组三角形，再识别解析平面/圆柱面。只读，不动显示几何。 */
export type RefSurface =
  | { kind: "plane"; origin: THREE.Vector3; normal: THREE.Vector3 }
  | { kind: "cylinder"; origin: THREE.Vector3; axis: THREE.Vector3; radius: number }
  | { kind: "curved" };

export type RefFace = {
  id: number;
  surface: RefSurface;
  /** 面积加权质心（网格本地坐标），当标签锚点。 */
  center: THREE.Vector3;
  /** 这组面的三角形坐标（网格本地），供高亮垫层用。 */
  tris: Float32Array;
};

export type RefFaces = {
  triFace: Int32Array;
  faces: Map<number, RefFace>;
};

const faceCache = new WeakMap<THREE.BufferGeometry, RefFaces>();

export function refFacesOf(geo: THREE.BufferGeometry): RefFaces {
  const cached = faceCache.get(geo);
  if (cached) return cached;
  const faces = buildRefFaces(geo);
  faceCache.set(geo, faces);
  return faces;
}

function buildRefFaces(geo: THREE.BufferGeometry): RefFaces {
  const pos = geo.getAttribute("position");
  const index = geo.getIndex();
  const triCount = Math.floor((index ? index.count : pos.count) / 3);
  const triFace = new Int32Array(triCount);
  const normals: THREE.Vector3[] = [];
  const verts = new Float32Array(triCount * 9);
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const at = (i: number, out: THREE.Vector3) => out.fromBufferAttribute(pos, index ? index.getX(i) : i);
  const key = (p: THREE.Vector3) => `${Math.round(p.x * 10000)},${Math.round(p.y * 10000)},${Math.round(p.z * 10000)}`;
  const parent = Int32Array.from({ length: triCount }, (_, i) => i);
  const find = (n: number): number => {
    let r = n;
    while (parent[r] !== r) r = parent[r];
    while (parent[n] !== n) {
      const next = parent[n];
      parent[n] = r;
      n = next;
    }
    return r;
  };
  const edges = new Map<string, number[]>();
  for (let t = 0; t < triCount; t++) {
    at(t * 3, v0);
    at(t * 3 + 1, v1);
    at(t * 3 + 2, v2);
    verts.set([v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z], t * 9);
    ab.subVectors(v1, v0);
    ac.subVectors(v2, v0);
    const n = ab.cross(ac);
    // 必须推入副本：ab/ac 是复用的临时向量，直接推引用会被下一轮改写
    normals.push(n.lengthSq() < 1e-20 ? new THREE.Vector3(0, 0, 1) : n.clone().normalize());
    const keys = [key(v0), key(v1), key(v2)];
    for (let j = 0; j < 3; j++) {
      const a = keys[j];
      const b = keys[(j + 1) % 3];
      const edge = a < b ? `${a}|${b}` : `${b}|${a}`;
      const adjacent = edges.get(edge) ?? [];
      for (const other of adjacent) {
        // 相邻三角形法向夹角小于约 20° 才算同一光滑面片
        if (normals[t].dot(normals[other]) > 0.94) parent[find(t)] = find(other);
      }
      adjacent.push(t);
      edges.set(edge, adjacent);
    }
  }
  const groups = new Map<number, number[]>();
  for (let t = 0; t < triCount; t++) {
    const f = find(t);
    triFace[t] = f;
    const list = groups.get(f) ?? [];
    list.push(t);
    groups.set(f, list);
  }
  const faces = new Map<number, RefFace>();
  for (const [id, tris] of groups) {
    const surface = classifySurface(tris, normals, verts);
    faces.set(id, { id, surface, center: faceCenter(tris, verts), tris: faceTris(tris, verts) });
  }
  return { triFace, faces };
}

function classifySurface(tris: number[], normals: THREE.Vector3[], verts: Float32Array): RefSurface {
  const first = normals[tris[0]];
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const point = (t: number, j: number) => new THREE.Vector3(verts[t * 9 + j * 3], verts[t * 9 + j * 3 + 1], verts[t * 9 + j * 3 + 2]);
  for (const t of tris) for (let j = 0; j < 3; j++) {
    const p = point(t, j);
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); minZ = Math.min(minZ, p.z);
    maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); maxZ = Math.max(maxZ, p.z);
  }
  const extent = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ);
  const planeTol = Math.max(0.05, extent * 1e-4);
  const base = point(tris[0], 0);
  if (tris.every((t) => normals[t].dot(first) > 0.995) && tris.every((t) => Math.abs(point(t, 0).sub(base).dot(first)) < planeTol)) {
    return { kind: "plane", origin: base, normal: first.clone() };
  }
  const other = tris.find((t) => Math.abs(first.dot(normals[t])) < 0.8);
  if (other !== undefined) {
    const axis = first.clone().cross(normals[other]);
    if (axis.lengthSq() > 1e-12 && tris.every((t) => Math.abs(normals[t].dot(axis)) < 0.02)) {
      axis.normalize();
      const x = first.clone();
      const y = axis.clone().cross(x).normalize();
      const mean = new THREE.Vector3();
      let n = 0;
      for (const t of tris) for (let j = 0; j < 3; j++) { mean.add(point(t, j)); n++; }
      mean.multiplyScalar(1 / n);
      let xx = 0, xy = 0, yy = 0, bx = 0, by = 0;
      for (const t of tris) for (let j = 0; j < 3; j++) {
        const d = point(t, j).sub(mean);
        const u = d.dot(x);
        const w = d.dot(y);
        const r = u * u + w * w;
        xx += u * u; xy += u * w; yy += w * w; bx += (u * r) / 2; by += (w * r) / 2;
      }
      const det = xx * yy - xy * xy;
      if (Math.abs(det) > 1e-12) {
        const cx = (bx * yy - by * xy) / det;
        const cy = (by * xx - bx * xy) / det;
        const origin = mean.clone().addScaledVector(x, cx).addScaledVector(y, cy);
        const radii: number[] = [];
        for (const t of tris) for (let j = 0; j < 3; j++) {
          const d = point(t, j).sub(origin);
          radii.push(d.addScaledVector(axis, -d.dot(axis)).length());
        }
        const radius = radii.reduce((s, r) => s + r, 0) / radii.length;
        // 网格化的圆柱多少有弦差，放宽到半径 1.5%
        if (radius > 0 && radii.every((r) => Math.abs(r - radius) < Math.max(0.01, radius * 0.015))) {
          return { kind: "cylinder", origin, axis: axis.clone(), radius };
        }
      }
    }
  }
  return { kind: "curved" };
}

function faceCenter(tris: number[], verts: Float32Array): THREE.Vector3 {
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const sum = new THREE.Vector3();
  let area = 0;
  for (const t of tris) {
    a.fromArray(verts, t * 9);
    b.fromArray(verts, t * 9 + 3);
    c.fromArray(verts, t * 9 + 6);
    const triArea = ab.subVectors(b, a).cross(ac.subVectors(c, a)).length() / 2;
    sum.addScaledVector(a.clone().add(b).add(c).multiplyScalar(1 / 3), triArea);
    area += triArea;
  }
  if (area < 1e-12) {
    const mean = new THREE.Vector3();
    let n = 0;
    for (const t of tris) for (let j = 0; j < 3; j++) { mean.x += verts[t * 9 + j * 3]; mean.y += verts[t * 9 + j * 3 + 1]; mean.z += verts[t * 9 + j * 3 + 2]; n++; }
    return mean.multiplyScalar(1 / n);
  }
  return sum.multiplyScalar(1 / area);
}

function faceTris(tris: number[], verts: Float32Array): Float32Array {
  const out = new Float32Array(tris.length * 9);
  tris.forEach((t, i) => out.set(verts.subarray(t * 9, t * 9 + 9), i * 9));
  return out;
}

/** 网格本地 → 世界（查看物体树可能带变换）。 */
export function worldRefSurface(mesh: THREE.Mesh, surface: RefSurface): RefSurface {
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  if (surface.kind === "curved") return surface;
  const origin = surface.origin.clone().applyMatrix4(mesh.matrixWorld);
  if (surface.kind === "plane") {
    return { kind: "plane", origin, normal: surface.normal.clone().applyMatrix3(normalMatrix).normalize() };
  }
  return { kind: "cylinder", origin, axis: surface.axis.clone().applyMatrix3(normalMatrix).normalize(), radius: surface.radius };
}

export type RefPairMeasure = { text: string; line: [THREE.Vector3, THREE.Vector3] | null };

/** 两个已选面的测量结果：圆柱对给中心距，平行平面对给面距，平面+圆柱给轴面距，不平行平面对给夹角。 */
export function referencePairMeasure(
  a: { surface: RefSurface; center: THREE.Vector3 },
  b: { surface: RefSurface; center: THREE.Vector3 },
): RefPairMeasure {
  if (a.surface.kind === "cylinder" && b.surface.kind === "cylinder") {
    const seg = closestAxisPoints(a.surface, b.surface);
    return { text: `中心距 ${seg[0].distanceTo(seg[1]).toFixed(2)}`, line: seg };
  }
  if (a.surface.kind === "plane" && b.surface.kind === "plane") {
    const na = a.surface.normal;
    const nb = b.surface.normal;
    if (Math.abs(na.dot(nb)) > 0.999) {
      const signed = b.center.clone().sub(a.surface.origin).dot(na);
      const end = a.center.clone().addScaledVector(na, signed);
      return { text: `面距 ${Math.abs(signed).toFixed(2)}`, line: [a.center.clone(), end] };
    }
    const angle = THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(Math.abs(na.dot(nb)), 0, 1)));
    return { text: `夹角 ${angle.toFixed(1)}°`, line: null };
  }
  const plane = a.surface.kind === "plane" ? a : b.surface.kind === "plane" ? b : null;
  const cyl = a.surface.kind === "cylinder" ? a : b.surface.kind === "cylinder" ? b : null;
  if (plane && cyl) {
    const axis = (cyl.surface as Extract<RefSurface, { kind: "cylinder" }>).axis;
    const pn = (plane.surface as Extract<RefSurface, { kind: "plane" }>).normal;
    if (Math.abs(axis.dot(pn)) < 0.02) {
      const origin = (cyl.surface as Extract<RefSurface, { kind: "cylinder" }>).origin;
      const signed = origin.clone().sub((plane.surface as Extract<RefSurface, { kind: "plane" }>).origin).dot(pn);
      const foot = origin.clone().addScaledVector(pn, -signed);
      return { text: `轴面距 ${Math.abs(signed).toFixed(2)}`, line: [foot, origin.clone()] };
    }
    return { text: "轴与面不平行，量不了", line: null };
  }
  return { text: "这类曲面量不了，挑平面或圆柱面", line: null };
}

function closestAxisPoints(
  a: Extract<RefSurface, { kind: "cylinder" }>,
  b: Extract<RefSurface, { kind: "cylinder" }>,
): [THREE.Vector3, THREE.Vector3] {
  const r = b.origin.clone().sub(a.origin);
  const n = a.axis.clone().cross(b.axis);
  const nn = n.lengthSq();
  if (nn < 1e-8) {
    // 平行轴：取 B 轴拟合原点高度处的垂足，线段正好落在孔中心的视觉位置
    const pb = b.origin.clone();
    const pa = a.origin.clone().addScaledVector(a.axis, r.dot(a.axis));
    return [pa, pb];
  }
  const t = r.clone().cross(b.axis).dot(n) / nn;
  const s = r.clone().cross(a.axis).dot(n) / nn;
  return [a.origin.clone().addScaledVector(a.axis, t), b.origin.clone().addScaledVector(b.axis, s)];
}
