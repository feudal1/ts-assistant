import * as THREE from "three";

/** ISO 606 08B：节距 12.7、滚子 Ø8.51。11 齿齿顶圆与 SW Toolbox 08BZ11 对齐。 */
export const SPROCKET_08B = { pitch: 12.7, roller: 8.51, seatR: 4.326, chamfer: 1.651, tipR11: 25.055, seatCtrR11: 22.6112 };

export function sprocketTipRadius(teeth: number, pitch = SPROCKET_08B.pitch, roller = SPROCKET_08B.roller): number {
  if (teeth === 11 && Math.abs(pitch - 12.7) < 1e-6) return SPROCKET_08B.tipR11;
  const d = pitch / Math.sin(Math.PI / teeth);
  return 0.5 * (d * Math.cos(Math.PI / teeth) + 0.8 * roller);
}

/** 08B 链轮端面：齿沟 U 底 + 斜侧面收到窄齿顶（不是外圆减滚子的方齿）。 */
export function sprocketLoop(teeth: number, rOut?: number, pitch = SPROCKET_08B.pitch): number[][] {
  const z = teeth;
  const tipR = rOut ?? sprocketTipRadius(z, pitch);
  const seatR = SPROCKET_08B.seatR;
  const seatCtrR = z === 11 && Math.abs(pitch - 12.7) < 1e-6 ? SPROCKET_08B.seatCtrR11 : pitch / (2 * Math.sin(Math.PI / z));
  const gap0 = -Math.PI / (2 * z);
  const beta = (60 * Math.PI) / 180;
  const tipHalf = (0.16 * Math.PI) / z;
  const nSeat = 14, nFlank = 10, nTip = 8;
  const pts: number[][] = [];
  const push = (x: number, y: number) => pts.push([+x.toFixed(4), +y.toFixed(4)]);
  const polarLerp = (a0: number, r0: number, a1: number, r1: number, n: number, skipFirst: boolean) => {
    let da = a1 - a0;
    while (da <= -Math.PI) da += Math.PI * 2;
    while (da > Math.PI) da -= Math.PI * 2;
    if (da < 0) da += Math.PI * 2;
    for (let i = skipFirst ? 1 : 0; i <= n; i++) {
      const t = i / n;
      const a = a0 + da * t, r = r0 + (r1 - r0) * t;
      push(r * Math.cos(a), r * Math.sin(a));
    }
  };
  for (let k = 0; k < z; k++) {
    const th = gap0 + (k * 2 * Math.PI) / z;
    const sx = seatCtrR * Math.cos(th), sy = seatCtrR * Math.sin(th);
    const inward = th + Math.PI;
    const take = (sgn: number) => {
      const a = inward + sgn * beta;
      return [sx + seatR * Math.cos(a), sy + seatR * Math.sin(a)] as [number, number];
    };
    const pCcw = take(-1);
    for (let i = 0; i <= nSeat; i++) {
      const s = 1 - (i / nSeat) * 2;
      const a = inward + s * beta;
      if (k > 0 && i === 0) continue;
      push(sx + seatR * Math.cos(a), sy + seatR * Math.sin(a));
    }
    const tipAng = th + Math.PI / z;
    polarLerp(Math.atan2(pCcw[1], pCcw[0]), Math.hypot(pCcw[0], pCcw[1]), tipAng - tipHalf, tipR, nFlank, true);
    for (let i = 1; i < nTip; i++) {
      const a = tipAng - tipHalf + (2 * tipHalf * i) / nTip;
      push(tipR * Math.cos(a), tipR * Math.sin(a));
    }
    const thN = gap0 + ((k + 1) * 2 * Math.PI) / z;
    const sxN = seatCtrR * Math.cos(thN), syN = seatCtrR * Math.sin(thN);
    const aN = thN + Math.PI + beta;
    const pNext: [number, number] = [sxN + seatR * Math.cos(aN), syN + seatR * Math.sin(aN)];
    polarLerp(tipAng + tipHalf, tipR, Math.atan2(pNext[1], pNext[0]), Math.hypot(pNext[0], pNext[1]), nFlank, true);
  }
  return pts;
}

export function sprocketGeometry(args: {
  origin: number[]; x: number[]; y: number[]; axis: number[];
  depth: number; teeth: number; chamfer?: number; tipR?: number; cx?: number; cy?: number; pitch?: number;
}): THREE.BufferGeometry {
  if (!(args.depth > 0) || !Number.isFinite(args.depth)) throw new Error("链轮厚度必须大于零");
  if (!Number.isInteger(args.teeth) || args.teeth < 6 || args.teeth > 120) throw new Error("链轮齿数须为 6～120 的整数");
  const cx = args.cx ?? 0, cy = args.cy ?? 0;
  const tipR = args.tipR ?? sprocketTipRadius(args.teeth, args.pitch);
  // 齿顶 45° 倒角不再在网格上做顶点位移（会把端面三角化搅乱成碎面），
  // 由 feudal3dSolidKernel 在求值时用锥环布尔切除生成；这里只出平端面拉伸。
  let loop = sprocketLoop(args.teeth, tipR, args.pitch);
  if (cx || cy) loop = loop.map(([u, v]) => [u + cx, v + cy]);
  const pts = loop.map((p) => new THREE.Vector2(p[0], p[1]));
  if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: args.depth, bevelEnabled: false, steps: 1, curveSegments: 1 });
  const x = new THREE.Vector3().fromArray(args.x), y = new THREE.Vector3().fromArray(args.y), axis = new THREE.Vector3().fromArray(args.axis);
  if (x.lengthSq() < 1e-12 || y.lengthSq() < 1e-12 || axis.lengthSq() < 1e-12) throw new Error("链轮坐标系不能为零");
  const basis = new THREE.Matrix4().makeBasis(x.normalize(), y.normalize(), axis.normalize());
  basis.setPosition(new THREE.Vector3().fromArray(args.origin));
  g.applyMatrix4(basis);
  g.computeVertexNormals();
  return g;
}
