import * as THREE from "three";

/**
 * 零件特征素材 → Feudal3D 特征反向拟合 v2（装配页「feudal3d 直接画」用）。
 *
 * 输入来自 capture_feudal3d_assembly v2 的零件素材：
 * - 量化轻量网格（0.5mm 步长整数差分，mm）→ 体素化 + 贪心盒分解 → 盒特征；
 * - SolidWorks 解析圆柱面（轴/圆心/半径精确值）→ 合并同轴同径片 → 圆柱特征，
 *   并按「轴心处是否为实体」区分圆柱（棒/滚筒）与孔（孔位标记，可编辑直径）。
 * 盒与圆柱不做布尔并（与 Feudal3D 引擎一致），偏差如实写进报告。
 */

/** 反向拟合特征（Feudal3dEngine.loadFeatures 直接可吃，轴已吸附到 ±X/±Y/±Z） */
export type ReverseFeature =
  | { type: "box"; name: string; min: number[]; max: number[] }
  | { type: "extrudeCircle"; name: string; o: number[]; n: number[]; dia: number; depth: number };

/** 孔位（不参与实体绘制，画成孔标记；直径/位置可编辑，供后续切除特征下发 SolidWorks） */
export type ReverseCut = {
  name: string;
  o: number[];
  n: number[];
  dia: number;
  depth: number;
};

export type ReverseReport = {
  triangles: number;
  meshVolumeMm3: number;
  fittedVolumeMm3: number;
  volumeRatio: number;
  voxelMm: number;
  boxes: number;
  cylinders: { diaMm: number; lengthMm: number; kind: "圆柱" | "孔" }[];
  cuts: number;
  notes: string[];
};

export type ReversePartInput = {
  /** 量化网格（mm） */
  qMm: number;
  minMm: number[];
  pos: number[];
  idx: number[];
  /** SW 解析圆柱面（mm；axisM/centerM 为米制原值×1000 由调用方转换） */
  cylinders: { axis: number[]; center: number[]; rMm: number; lenMm: number }[];
};

const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];

export function reverseFitPart2(input: ReversePartInput): {
  features: ReverseFeature[];
  cuts: ReverseCut[];
  report: ReverseReport;
  /** 解码后的三角网格（mm），装配页若需要可复用 */
  positions: Float32Array;
  indices: Uint32Array;
} {
  const notes: string[] = [];
  const q = input.qMm;
  const posArr = new Float32Array(input.pos.length);
  for (let i = 0; i < input.pos.length; i += 3) {
    posArr[i] = input.minMm[0] + input.pos[i] * q;
    posArr[i + 1] = input.minMm[1] + input.pos[i + 1] * q;
    posArr[i + 2] = input.minMm[2] + input.pos[i + 2] * q;
  }
  const idxArr = new Uint32Array(input.idx);
  const triCount = idxArr.length / 3;
  if (triCount < 2) throw new Error("该零件没有网格素材");

  // —— 面积 / 法线 / 体积 ——
  const triArea = new Float64Array(triCount);
  const triNormal = [new Float64Array(triCount), new Float64Array(triCount), new Float64Array(triCount)];
  let totalArea = 0, volume6 = 0;
  for (let t = 0; t < triCount; t++) {
    const i0 = idxArr[t * 3] * 3, i1 = idxArr[t * 3 + 1] * 3, i2 = idxArr[t * 3 + 2] * 3;
    const e1 = [posArr[i1] - posArr[i0], posArr[i1 + 1] - posArr[i0 + 1], posArr[i1 + 2] - posArr[i0 + 2]];
    const e2 = [posArr[i2] - posArr[i0], posArr[i2 + 1] - posArr[i0 + 1], posArr[i2 + 2] - posArr[i0 + 2]];
    const cx = e1[1] * e2[2] - e1[2] * e2[1], cy = e1[2] * e2[0] - e1[0] * e2[2], cz = e1[0] * e2[1] - e1[1] * e2[0];
    const len = Math.hypot(cx, cy, cz) || 1;
    triNormal[0][t] = cx / len; triNormal[1][t] = cy / len; triNormal[2][t] = cz / len;
    triArea[t] = len / 2;
    totalArea += triArea[t];
    volume6 += posArr[i0] * (posArr[i1 + 1] * posArr[i2 + 2] - posArr[i1 + 2] * posArr[i2 + 1])
             + posArr[i0 + 1] * (posArr[i1 + 2] * posArr[i2] - posArr[i1] * posArr[i2 + 2])
             + posArr[i0 + 2] * (posArr[i1] * posArr[i2 + 1] - posArr[i1 + 1] * posArr[i2]);
  }
  const meshVolumeMm3 = Math.abs(volume6) / 6;

  // —— 解析圆柱：同轴同径合并，沿轴范围用落在柱面上的网格顶点求出 ——
  type Cyl = { axisIdx: number; axisSign?: 1 | -1; cu: number; cv: number; r: number; t0: number; t1: number; exact: boolean };
  const c2Len = new Map<Cyl, number>();
  const cylinders: Cyl[] = [];
  const snapAxis = (n: THREE.Vector3): { idx: number; sign: 1 | -1 } => {
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    if (ax >= ay && ax >= az) return { idx: 0, sign: n.x >= 0 ? 1 : -1 };
    if (ay >= az) return { idx: 1, sign: n.y >= 0 ? 1 : -1 };
    return { idx: 2, sign: n.z >= 0 ? 1 : -1 };
  };
  const acc = new THREE.Vector3(), accC = new THREE.Vector3();
  for (const c of input.cylinders) {
    acc.set(c.axis[0], c.axis[1], c.axis[2]);
    if (acc.lengthSq() < 0.5) continue;
    acc.normalize();
    const { idx } = snapAxis(acc);
    // 轴线参数化基准：投影中心到 (U,V) 平面
    const U = AXES[(idx + 1) % 3], V = AXES[(idx + 2) % 3];
    accC.set(c.center[0], c.center[1], c.center[2]);
    const cu = accC.dot(U), cv = accC.dot(V);
    // 与已合并圆柱比对：同轴（线距 < r*0.3）且同径（差 < 0.15mm）→ 扩展 t 范围
    let hit: Cyl | null = null;
    for (const k of cylinders) {
      if (k.axisIdx !== idx || Math.abs(k.r - c.rMm) > 0.15) continue;
      const lineDist = Math.hypot(k.cu - cu, k.cv - cv);
      if (lineDist < Math.max(1.0, k.r * 0.5)) { hit = k; break; }
    }
    if (!hit) {
      hit = { axisIdx: idx, cu, cv, r: c.rMm, t0: Infinity, t1: -Infinity, exact: true };
      cylinders.push(hit);
      c2Len.set(hit, c.lenMm);
    }
  }
  // 落在柱面附近（±max(0.4, r*0.05)）的顶点 → 沿轴范围
  for (const k of cylinders) {
    const U = AXES[(k.axisIdx + 1) % 3], V = AXES[(k.axisIdx + 2) % 3], A = AXES[k.axisIdx];
    const tol = Math.max(0.4, k.r * 0.05);
    for (let i = 0; i < posArr.length; i += 3) {
      const du = posArr[i] * U.x + posArr[i + 1] * U.y + posArr[i + 2] * U.z - k.cu;
      const dv = posArr[i] * V.x + posArr[i + 1] * V.y + posArr[i + 2] * V.z - k.cv;
      if (Math.abs(Math.hypot(du, dv) - k.r) <= tol) {
        const t = posArr[i] * A.x + posArr[i + 1] * A.y + posArr[i + 2] * A.z;
        k.t0 = Math.min(k.t0, t); k.t1 = Math.max(k.t1, t);
      }
    }
    // 网格上找不到柱面顶点（多半该面片没被网格化）：放弃该圆柱，不做位置猜测
  }
  // 丢过短的圆柱（多为倒角/圆角环）与找不到范围的，过多时按 r×len 保留最大的 24 个
  const kept: Cyl[] = cylinders.filter(k => Number.isFinite(k.t0) && k.t1 - k.t0 >= 1.2);
  kept.sort((a, b) => b.r * (b.t1 - b.t0) - a.r * (a.t1 - a.t0));
  const finalCyls = kept.slice(0, 24);
  if (kept.length > finalCyls.length) notes.push(`${kept.length - finalCyls.length} 个小圆柱面（倒角/装饰）未单独成特征`);
  if (cylinders.length === 0) {
    notes.push("SW 未给出解析圆柱面，圆特征缺失，仅盒近似");
  }

  // —— 体素化（沿最薄轴逐列射线）→ 贪心盒 ——
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < posArr.length; i += 3)
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a], posArr[i + a]); max[a] = Math.max(max[a], posArr[i + a]);
    }
  const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const maxDim = Math.max(size[0], size[1], size[2], 1);
  let h = THREE.MathUtils.clamp(maxDim / 26, 1.2, 12);
  let dims = [0, 0, 0];
  const mkDims = () => { dims = [Math.ceil(size[0] / h) + 4, Math.ceil(size[1] / h) + 4, Math.ceil(size[2] / h) + 4]; };
  mkDims();
  while (dims[0] * dims[1] * dims[2] > 3_500_000) { h *= 1.25; mkDims(); }
  const g0 = [min[0] - 2 * h, min[1] - 2 * h, min[2] - 2 * h];
  const d = size[0] <= size[1] && size[0] <= size[2] ? 0 : size[1] <= size[2] ? 1 : 2;
  const t1 = (d + 1) % 3, t2 = (d + 2) % 3;

  /** 沿最薄轴逐列射线奇偶填充。skipTri 给出三个顶点的 pos 偏移，命中则跳过该三角形。 */
  const runParity = (skipTri: ((i0: number, i1: number, i2: number) => boolean) | null) => {
    const grid = new Uint8Array(dims[0] * dims[1] * dims[2]);
    const buckets = new Map<number, number[]>();
    for (let t = 0; t < triCount; t++) {
      const v0 = idxArr[t * 3] * 3, v1 = idxArr[t * 3 + 1] * 3, v2 = idxArr[t * 3 + 2] * 3;
      if (skipTri && skipTri(v0, v1, v2)) continue;
      const uMin = Math.min(vc(t1, v0), vc(t1, v1), vc(t1, v2));
      const uMax = Math.max(vc(t1, v0), vc(t1, v1), vc(t1, v2));
      const vMin = Math.min(vc(t2, v0), vc(t2, v1), vc(t2, v2));
      const vMax = Math.max(vc(t2, v0), vc(t2, v1), vc(t2, v2));
      const i0 = Math.max(0, Math.floor((uMin - g0[t1]) / h)), i1 = Math.min(dims[t1] - 1, Math.ceil((uMax - g0[t1]) / h));
      const j0 = Math.max(0, Math.floor((vMin - g0[t2]) / h)), j1 = Math.min(dims[t2] - 1, Math.ceil((vMax - g0[t2]) / h));
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const b = i * dims[t2] + j;
        const list = buckets.get(b);
        if (list) list.push(t); else buckets.set(b, [t]);
      }
    }
    let oddColumns = 0, cells = 0;
    const stride = [dims[1] * dims[2], dims[2], 1];
    for (let i = 0; i < dims[t1]; i++) for (let j = 0; j < dims[t2]; j++) {
      const list = buckets.get(i * dims[t2] + j);
      if (!list) continue;
      const u = g0[t1] + (i + 0.5) * h, v = g0[t2] + (j + 0.5) * h;
      const crossings: number[] = [];
      for (const t of list) {
        const c0 = idxArr[t * 3] * 3, c1 = idxArr[t * 3 + 1] * 3, c2 = idxArr[t * 3 + 2] * 3;
        const pa = vc(t1, c0) - u, pb = vc(t2, c0) - v;
        const qa = vc(t1, c1) - u, qb = vc(t2, c1) - v;
        const ra = vc(t1, c2) - u, rb = vc(t2, c2) - v;
        const cross = (p1: number, p2: number, q1: number, q2: number) => p1 * q2 - p2 * q1;
        const w1 = cross(pa, pb, qa, qb), w2 = cross(qa, qb, ra, rb), w3 = cross(ra, rb, pa, pb);
        if (!((w1 >= 0 && w2 >= 0 && w3 >= 0) || (w1 <= 0 && w2 <= 0 && w3 <= 0))) continue;
        const sum = w1 + w2 + w3;
        if (Math.abs(sum) < 1e-12) continue;
        crossings.push(vc(d, c0) * (w2 / sum) + vc(d, c1) * (w3 / sum) + vc(d, c2) * (w1 / sum));
      }
      if (crossings.length < 2 || crossings.length % 2 !== 0) { if (crossings.length) oddColumns++; continue; }
      crossings.sort((p, q2) => p - q2);
      const base = i * stride[t1] + j * stride[t2];
      for (let k = 0; k + 1 < crossings.length; k += 2) {
        const c0 = Math.max(0, Math.ceil((crossings[k] - g0[d]) / h - 0.5));
        const c1 = Math.min(dims[d] - 1, Math.floor((crossings[k + 1] - g0[d]) / h - 0.5));
        for (let w = c0; w <= c1; w++) { grid[base + w * stride[d]] = 1; cells++; }
      }
    }
    return { grid, cells, oddColumns };
  };

  const vc = (a: number, i: number) => posArr[i * 3 + a];
  // 剔除版：boss 圆柱（实体棒）侧面不参与，避免盒阶梯重复表达圆柱；
  // 但剔除可能拆漏封闭面 → 只在格数不塌（≥基准 50%）时采用
  const nearBoss = (i0: number, i1: number, i2: number) => {
    const near = (i: number) => {
      for (const k of finalCyls) {
        const U = AXES[(k.axisIdx + 1) % 3], V = AXES[(k.axisIdx + 2) % 3], A = AXES[k.axisIdx];
        const du = posArr[i] * U.x + posArr[i + 1] * U.y + posArr[i + 2] * U.z - k.cu;
        const dv = posArr[i] * V.x + posArr[i + 1] * V.y + posArr[i + 2] * V.z - k.cv;
        const dt = posArr[i] * A.x + posArr[i + 1] * A.y + posArr[i + 2] * A.z;
        if (Math.abs(Math.hypot(du, dv) - k.r) <= Math.max(0.5, k.r * 0.06) && dt >= k.t0 - 0.5 && dt <= k.t1 + 0.5) return true;
      }
      return false;
    };
    return near(i0) && near(i1) && near(i2);
  };
  const basePass = runParity(null);
  let solid = basePass.grid;
  let oddColumns = basePass.oddColumns;
  if (finalCyls.length > 0) {
    const cand = runParity(nearBoss);
    if (cand.cells >= basePass.cells * 0.5 && cand.oddColumns <= basePass.oddColumns) {
      solid = cand.grid;
      oddColumns = cand.oddColumns;
    }
  }
  let chosenCells = 0;
  for (let i = 0; i < solid.length; i++) chosenCells += solid[i];
  if (oddColumns > 0) notes.push(`${oddColumns} 列射线穿越异常（薄片/开面），按未填充处理`);

  // 表面壳体素：薄面/开口网格（钣金曲面体）射线奇偶失效时的兜底——
  // 顶点 + 边中点采样所在格直接标记为实体
  const shell = new Uint8Array(solid.length);
  for (let t = 0; t < triCount; t++) {
    const c0 = idxArr[t * 3] * 3, c1 = idxArr[t * 3 + 1] * 3, c2 = idxArr[t * 3 + 2] * 3;
    if (nearBoss(c0, c1, c2)) continue;
    const mark = (x: number, y: number, z: number) => {
      const cx = Math.floor((x - g0[0]) / h), cy = Math.floor((y - g0[1]) / h), cz = Math.floor((z - g0[2]) / h);
      if (cx < 0 || cy < 0 || cz < 0 || cx >= dims[0] || cy >= dims[1] || cz >= dims[2]) return;
      shell[(cx * dims[1] + cy) * dims[2] + cz] = 1;
    };
    const tri = [c0, c1, c2];
    for (const vi of tri) mark(posArr[vi], posArr[vi + 1], posArr[vi + 2]);
    for (let e = 0; e < 3; e++) {
      const va = tri[e], vb = tri[(e + 1) % 3];
      const steps = Math.max(1, Math.ceil(Math.hypot(
        posArr[va] - posArr[vb], posArr[va + 1] - posArr[vb + 1], posArr[va + 2] - posArr[vb + 2]) / (h * 0.7)));
      for (let s2 = 1; s2 < steps; s2++) {
        const f = s2 / steps;
        mark(posArr[va] + (posArr[vb] - posArr[va]) * f,
          posArr[va + 1] + (posArr[vb + 1] - posArr[va + 1]) * f,
          posArr[va + 2] + (posArr[vb + 2] - posArr[va + 2]) * f);
      }
    }
  }
  let shellCells = 0;
  for (let i = 0; i < shell.length; i++) shellCells += shell[i];
  const gridVolumeMm3 = Math.max(chosenCells, shellCells) * h * h * h;
  if (chosenCells < shellCells * 0.5) {
    for (let i = 0; i < solid.length; i++) if (shell[i]) solid[i] = 1;
    notes.push(`该零件以薄面/曲面体为主，盒特征按表面壳近似（厚度约 ${h.toFixed(1)}mm）`);
  }

  // 圆柱分类：看圆柱外圈（半径 2r、轴向中点）是否有材质——
  // 孔：四周是壁；棒/圆柱：外部是空气
  const solidAtPoint = (x: number, y: number, z: number) => {
    const cx = Math.floor((x - g0[0]) / h), cy = Math.floor((y - g0[1]) / h), cz = Math.floor((z - g0[2]) / h);
    if (cx < 0 || cy < 0 || cz < 0 || cx >= dims[0] || cy >= dims[1] || cz >= dims[2]) return false;
    return solid[(cx * dims[1] + cy) * dims[2] + cz] === 1;
  };
  const features: ReverseFeature[] = [];
  const cuts: ReverseCut[] = [];
  const reportCyls: { diaMm: number; lengthMm: number; kind: "圆柱" | "孔" }[] = [];
  let fittedVolumeMm3 = 0;
  let cylNo = 0, holeNo = 0;
  for (const k of finalCyls) {
    if (k.t1 <= k.t0) continue;
    const A = AXES[k.axisIdx], U = AXES[(k.axisIdx + 1) % 3], V = AXES[(k.axisIdx + 2) % 3];
    const o = new THREE.Vector3()
      .addScaledVector(U, k.cu).addScaledVector(V, k.cv).addScaledVector(A, k.t0);
    const mid = new THREE.Vector3()
      .addScaledVector(U, k.cu).addScaledVector(V, k.cv).addScaledVector(A, (k.t0 + k.t1) / 2);
    const depth = k.t1 - k.t0;
    const dia = k.r * 2;
    // 孔：半径 2r 外圈四面多为壁；棒/圆柱：外部是空气
    let aroundSolid = 0;
    for (const [du, dv] of [[2 * k.r, 0], [-2 * k.r, 0], [0, 2 * k.r], [0, -2 * k.r]] as const) {
      const px = mid.x + U.x * du + V.x * dv;
      const py = mid.y + U.y * du + V.y * dv;
      const pz = mid.z + U.z * du + V.z * dv;
      if (solidAtPoint(px, py, pz)) aroundSolid++;
    }
    if (aroundSolid <= 1) {
      cylNo++;
      features.push({ type: "extrudeCircle", name: `圆柱${cylNo}（Ø${dia.toFixed(1)}）`, o: [o.x, o.y, o.z], n: [A.x, A.y, A.z], dia, depth });
      fittedVolumeMm3 += Math.PI * k.r * k.r * depth;
      reportCyls.push({ diaMm: dia, lengthMm: depth, kind: "圆柱" });
    } else {
      holeNo++;
      cuts.push({ name: `孔${holeNo}（Ø${dia.toFixed(1)}）`, o: [o.x, o.y, o.z], n: [A.x, A.y, A.z], dia, depth });
      reportCyls.push({ diaMm: dia, lengthMm: depth, kind: "孔" });
    }
  }

  // 贪心盒合并
  const used = new Uint8Array(solid.length);
  const free = (x: number, y: number, z: number) => {
    const c = (x * dims[1] + y) * dims[2] + z;
    return solid[c] === 1 && used[c] === 0;
  };
  let boxNo = 0;
  for (let z = 0; z < dims[2]; z++) for (let y = 0; y < dims[1]; y++) for (let x = 0; x < dims[0]; x++) {
    if (!free(x, y, z)) continue;
    let w = 1;
    while (x + w < dims[0] && free(x + w, y, z)) w++;
    let hh = 1;
    growY: while (y + hh < dims[1]) {
      for (let i = 0; i < w; i++) if (!free(x + i, y + hh, z)) break growY;
      hh++;
    }
    let dd = 1;
    growZ: while (z + dd < dims[2]) {
      for (let i = 0; i < w; i++) for (let jj = 0; jj < hh; jj++) if (!free(x + i, y + jj, z + dd)) break growZ;
      dd++;
    }
    for (let i = 0; i < w; i++) for (let jj = 0; jj < hh; jj++) for (let k = 0; k < dd; k++) used[(x + i) * dims[1] * dims[2] + (y + jj) * dims[2] + (z + k)] = 1;
    boxNo++;
    features.push({
      type: "box", name: `盒${boxNo}`,
      min: [g0[0] + x * h, g0[1] + y * h, g0[2] + z * h],
      max: [g0[0] + (x + w) * h, g0[1] + (y + hh) * h, g0[2] + (z + dd) * h],
    });
    fittedVolumeMm3 += w * hh * dd * h * h * h;
  }
  if (boxNo > 80) notes.push(`盒特征 ${boxNo} 个偏多；编辑时可删小盒简化`);
  if (holeNo > 0) notes.push(`${holeNo} 个孔位以孔标记显示（红色），直径可编辑；删除盒/圆柱前先对照孔标记`);

  return {
    features,
    cuts,
    report: {
      triangles: triCount,
      meshVolumeMm3,
      fittedVolumeMm3,
      volumeRatio: gridVolumeMm3 > 0 ? Math.min(fittedVolumeMm3 / gridVolumeMm3, 99) : 0,
      voxelMm: h,
      boxes: boxNo,
      cylinders: reportCyls,
      cuts: holeNo,
      notes,
    },
    positions: posArr,
    indices: idxArr,
  };
}
