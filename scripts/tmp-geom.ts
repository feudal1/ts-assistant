// 几何工具：面网格 → 法线/平面/圆柱拟合、边界环提取、体积
export type FaceRow = {
  faceIndex: number; faceType: string; areaMm2: number;
  bodyName: string; bodyFullName?: string;
  meshVertices?: number[][]; meshIndices?: number[];
  loops?: { isOuter: boolean; points: number[][] }[];
};
export type Vec3 = [number, number, number];

export function bodyFaces(rows: FaceRow[]): Map<string, FaceRow[]> {
  const map = new Map<string, FaceRow[]>();
  for (const r of rows) {
    if (!r.meshVertices?.length || !r.meshIndices?.length) continue;
    const key = r.bodyFullName || r.bodyName || "?";
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(r);
  }
  return map;
}

/** 面积加权法线（保持面片朝向，不翻转） */
export function faceNormal(face: FaceRow): Vec3 {
  const p = face.meshVertices!, idx = face.meshIndices!;
  const n: Vec3 = [0, 0, 0];
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const a = p[idx[i]], b = p[idx[i + 1]], c = p[idx[i + 2]];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    n[0] += u[1] * v[2] - u[2] * v[1]; n[1] += u[2] * v[0] - u[0] * v[2]; n[2] += u[0] * v[1] - u[1] * v[0];
  }
  const len = Math.hypot(...n);
  return len > 1e-12 ? (n.map(v => v / len) as Vec3) : [0, 0, 0];
}

export function faceCentroid(face: FaceRow): Vec3 {
  const p = face.meshVertices!;
  const c: Vec3 = [0, 0, 0];
  for (const v of p) for (let k = 0; k < 3; k++) c[k] += v[k];
  return c.map(v => v / p.length) as Vec3;
}

/** 有向四面体总体积（面片朝向一致即可，返回绝对值与符号） */
export function meshVolume(faces: FaceRow[]): { volume: number; signed: number } {
  let s = 0;
  for (const f of faces) {
    const p = f.meshVertices!, idx = f.meshIndices!;
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const [a, b, c] = [p[idx[i]], p[idx[i + 1]], p[idx[i + 2]]];
      s += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
  }
  return { volume: Math.abs(s), signed: s };
}

export function meshBBox(faces: FaceRow[]): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const f of faces) for (const v of f.meshVertices!) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], v[k]); max[k] = Math.max(max[k], v[k]); }
  return { min, max };
}

/** 平面拟合：返回法线与偏移 n·p = d */
export function planeFit(face: FaceRow): { n: Vec3; d: number } {
  const n = faceNormal(face);
  const c = faceCentroid(face);
  return { n, d: n[0] * c[0] + n[1] * c[1] + n[2] * c[2] };
}

export type CylFit = { axis: Vec3; point: Vec3; r: number; outward: boolean; residual: number; tMin: number; tMax: number };

/** 圆柱面拟合：axis 必须是 ±X/±Y/±Z 之一（单位向量），不匹配返回 null */
export function cylinderFit(face: FaceRow, axis: Vec3, axisLineTol = 0.05): CylFit | null {
  const p = face.meshVertices!, idx = face.meshIndices!;
  // 顶点法线（逐三角形叉积，顶点累计）
  const acc = p.map(() => [0, 0, 0]);
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const a = p[idx[i]], b = p[idx[i + 1]], c = p[idx[i + 2]];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const j of [idx[i], idx[i + 1], idx[i + 2]]) for (let k = 0; k < 3; k++) acc[j][k] += n[k];
  }
  let dotSum = 0, dotW = 0;
  for (const n of acc) {
    const len = Math.hypot(...n);
    if (len < 1e-12) continue;
    dotSum += Math.abs((n[0] * axis[0] + n[1] * axis[1] + n[2] * axis[2]) / len);
    dotW++;
  }
  if (!dotW || dotSum / dotW > 0.02) return null; // 法线不垂直于轴
  // 垂直平面内 Kasa 代数圆拟合（对部分圆弧无偏）：x²+y² = 2a·x + 2b·y + c
  const e1: Vec3 = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e2: Vec3 = [axis[1] * e1[2] - axis[2] * e1[1], axis[2] * e1[0] - axis[0] * e1[2], axis[0] * e1[1] - axis[1] * e1[0]];
  let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0, bx = 0, by = 0, bw = 0;
  const uv: [number, number][] = [];
  for (const v of p) {
    const t = v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
    const q = [v[0] - t * axis[0], v[1] - t * axis[1], v[2] - t * axis[2]];
    const x = q[0] * e1[0] + q[1] * e1[1] + q[2] * e1[2];
    const y = q[0] * e2[0] + q[1] * e2[1] + q[2] * e2[2];
    uv.push([x, y]);
    const w = x * x + y * y;
    sxx += x * x; sxy += x * y; syy += y * y; sx += x; sy += y;
    bx += w * x; by += w * y; bw += w;
  }
  // 3x3 正规方程 [sxx sxy sx; sxy syy sy; sx sy n]·[2a;2b;c] = [bx;by;bw]
  const m00 = sxx, m01 = sxy, m02 = sx, m10 = sxy, m11 = syy, m12 = sy, m20 = sx, m21 = sy, m22 = uv.length;
  const det =
    m00 * (m11 * m22 - m12 * m21) - m01 * (m10 * m22 - m12 * m20) + m02 * (m10 * m21 - m11 * m20);
  if (Math.abs(det) < 1e-9) return null;
  const solve = (c0: number, c1: number, c2: number) => [
    (c0 * (m11 * m22 - m12 * m21) - m01 * (c1 * m22 - m12 * c2) + m02 * (c1 * m21 - m11 * c2)) / det,
    (m00 * (c1 * m22 - m12 * c2) - c0 * (m10 * m22 - m12 * m20) + m02 * (m10 * c2 - c1 * m20)) / det,
    (m00 * (m11 * c2 - c1 * m21) - m01 * (m10 * c2 - c1 * m20) + c0 * (m10 * m21 - m11 * m20)) / det,
  ];
  const [a2, b2, c2] = solve(bx, by, bw);
  const a = a2 / 2, b = b2 / 2;
  const cx3 = a * e1[0] + b * e2[0], cy3 = a * e1[1] + b * e2[1], cz3 = a * e1[2] + b * e2[2];
  let rSum = 0;
  let tMin = Infinity, tMax = -Infinity;
  for (const v of p) {
    const t = v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
    rSum += Math.hypot(v[0] - t * axis[0] - cx3, v[1] - t * axis[1] - cy3, v[2] - t * axis[2] - cz3);
    tMin = Math.min(tMin, t); tMax = Math.max(tMax, t);
  }
  // outward 用累计顶点法线
  let oSum = 0, oW = 0;
  for (let i = 0; i < p.length; i++) {
    const len = Math.hypot(...acc[i]);
    if (len < 1e-12) continue;
    const t = p[i][0] * axis[0] + p[i][1] * axis[1] + p[i][2] * axis[2];
    const rx = p[i][0] - t * axis[0] - cx3, ry = p[i][1] - t * axis[1] - cy3, rz = p[i][2] - t * axis[2] - cz3;
    const rl = Math.hypot(rx, ry, rz);
    if (rl < 1e-9) continue;
    oSum += (rx * acc[i][0] + ry * acc[i][1] + rz * acc[i][2]) / (rl * len);
    oW++;
  }
  const r = rSum / p.length;
  const residual = (() => {
    let m = 0;
    for (const v of p) {
      const t = v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
      m = Math.max(m, Math.abs(Math.hypot(v[0] - t * axis[0] - cx3, v[1] - t * axis[1] - cy3, v[2] - t * axis[2] - cz3) - r));
    }
    return m;
  })();
  if (residual > axisLineTol) return null;
  return {
    axis, point: [cx3, cy3, cz3], r, outward: oW > 0 && oSum / oW > 0,
    residual, tMin, tMax,
  };
}

/** 从面网格边界边提取闭合环（投影到 u,v 基），简单去共线 */
export function traceLoops(faces: FaceRow[], xBasis: Vec3, yBasis: Vec3): number[][][] {
  // 焊接顶点
  const eps = 1e-4;
  const keyOf = (p: number[]) => `${Math.round(p[0] / eps)}:${Math.round(p[1] / eps)}:${Math.round(p[2] / eps)}`;
  const verts = new Map<string, number>();
  const edges = new Map<string, [number, number]>();
  const proj = (p: number[]) => [p[0] * xBasis[0] + p[1] * xBasis[1] + p[2] * xBasis[2], p[0] * yBasis[0] + p[1] * yBasis[1] + p[2] * yBasis[2]];
  const pos: number[][] = [];
  for (const f of faces) {
    const p = f.meshVertices!, idx = f.meshIndices!;
    const ids = idx.map(j => {
      const k = keyOf(p[j]);
      let id = verts.get(k);
      if (id === undefined) { id = pos.length; pos.push(p[j]); verts.set(k, id); }
      return id;
    });
    for (let i = 0; i + 2 < ids.length; i += 3) {
      for (const [a, b] of [[ids[i], ids[i + 1]], [ids[i + 1], ids[i + 2]], [ids[i + 2], ids[i]]]) {
        const k = a < b ? `${a}_${b}` : `${b}_${a}`;
        const e = edges.get(k);
        if (e) edges.delete(k); else edges.set(k, [a, b]);
      }
    }
  }
  const adj = new Map<number, [number, number][]>();
  for (const [a, b] of edges.values()) {
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a)!.push([a, b]);
    adj.get(b)!.push([a, b]);
  }
  const used = new Set<string>();
  const loops: number[][][] = [];
  for (const startEdge of edges.values()) {
    const sk = startEdge[0] < startEdge[1] ? `${startEdge[0]}_${startEdge[1]}` : `${startEdge[1]}_${startEdge[0]}`;
    if (used.has(sk)) continue;
    const loopPts: number[][] = [];
    let prev = -1, cur = startEdge[0];
    const start = cur;
    let guard = 0;
    while (guard++ < 1e6) {
      const cand = (adj.get(cur) ?? []).find(([a, b]) => {
        const k = a < b ? `${a}_${b}` : `${b}_${a}`;
        return !used.has(k) && (a === cur ? b !== prev : a !== prev);
      });
      if (!cand) break;
      const k = cand[0] < cand[1] ? `${cand[0]}_${cand[1]}` : `${cand[1]}_${cand[0]}`;
      used.add(k);
      const next = cand[0] === cur ? cand[1] : cand[0];
      loopPts.push(proj(pos[next]));
      prev = cur; cur = next;
      if (cur === start) break;
    }
    if (loopPts.length >= 3) loops.push(simplifyLoop(loopPts));
  }
  return loops;
}

function simplifyLoop(pts: number[][]): number[][] {
  // 去重 + 去共线（夹角阈值 0.3°，保留圆弧离散点）
  const out: number[][] = [];
  for (const p of pts) {
    const q = [Math.round(p[0] * 1000) / 1000, Math.round(p[1] * 1000) / 1000];
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - q[0]) < 1e-3 && Math.abs(last[1] - q[1]) < 1e-3) continue;
    out.push(q);
  }
  if (out.length > 2) {
    const clean: number[][] = [];
    for (let i = 0; i < out.length; i++) {
      const a = clean[clean.length - 1] ?? out[out.length - 1];
      const b = out[i], c = out[(i + 1) % out.length];
      const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]), l2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
      if (l1 > 1e-9 && l2 > 1e-9 && Math.abs(cross) / (l1 * l2) < Math.sin((0.3 * Math.PI) / 180) * 0.01) continue;
      clean.push(b);
    }
    return clean.length >= 3 ? clean : out;
  }
  return out;
}

export function loopArea(loop: number[][]): number {
  let a = 0;
  for (let i = 0; i < loop.length; i++) {
    const [x1, y1] = loop[i], [x2, y2] = loop[(i + 1) % loop.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}
