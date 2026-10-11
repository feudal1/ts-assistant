// 平面铰链四杆机构 → Feudal3D 项目（.f3d.json）
// 机架 120、曲柄 40、连杆 100、摇杆 80（销中心距，mm）；杆宽 8、端部耳片 Ø16、厚 4；销 Ø8，孔 Ø8.6 留间隙。
// 机架单独固定；曲柄/连杆/摇杆是顶层浮动零件，现有移动/旋转只作用于选中的那一根（绕其销心：A / B / D）。
// 销钉跟所属零件走（A、D 在机架，B 在曲柄，C 在摇杆）。
// 四条 feudal3dHINGE（局部点，米）由 feudal3dHinge 在移动/旋转时按一个自由度求解。
// 曲柄 Grashof，初始角 55°。用法：npx tsx scripts/build-fourbar.mts <输出.f3d.json> [更多副本...]
import { writeFileSync } from "node:fs";
import Module from "manifold-3d";
import type { NativeBody, NativeOperation } from "../src/feudal3dNative.ts";
import { evaluateNativeBody } from "../src/feudal3dSolidKernel.ts";

const GROUND = 120, CRANK = 40, COUPLER = 100, ROCKER = 80;
const EYE_R = 8, BAR_W = 4, THICK = 4, PIN_D = 8, HOLE_D = 8.6;
const CRANK_DEG = 55;
const Z = [0, 0, 1], X = [1, 0, 0], Y = [0, 1, 0];
const r6 = (v: number) => +v.toFixed(5);

type Pt = { x: number; y: number };

function dist(a: Pt, b: Pt) { return Math.hypot(a.x - b.x, a.y - b.y); }

function upperIntersection(p: Pt, r1: number, q: Pt, r2: number): Pt {
  const dx = q.x - p.x, dy = q.y - p.y;
  const d = Math.hypot(dx, dy);
  if (d > r1 + r2 + 1e-6 || d < Math.abs(r1 - r2) - 1e-6) throw new Error(`四杆无法装配：圆心距 ${d.toFixed(2)}`);
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
  const xm = p.x + (a * dx) / d, ym = p.y + (a * dy) / d;
  const rx = (-dy * h) / d, ry = (dx * h) / d;
  const c1 = { x: xm + rx, y: ym + ry }, c2 = { x: xm - rx, y: ym - ry };
  return c1.y >= c2.y ? c1 : c2;
}

/** 耳片半径 R、杆半宽 w 的连杆外轮廓（CCW）。销中心距须大于 2*sqrt(R^2-w^2)。 */
function linkOutline(p: Pt, q: Pt, R = EYE_R, w = BAR_W): number[][] {
  const L = dist(p, q);
  const a = Math.sqrt(R * R - w * w);
  if (!(L > 2 * a + 0.5)) throw new Error(`杆太短（${L.toFixed(2)}），耳片会叠在一起`);
  const theta = Math.atan2(q.y - p.y, q.x - p.x);
  const alpha = Math.asin(w / R);
  const n = 28;
  const pts: number[][] = [];
  const pushArc = (c: Pt, a0: number, a1: number) => {
    let sweep = a1 - a0;
    while (sweep <= 1e-9) sweep += Math.PI * 2;
    for (let i = 0; i <= n; i++) {
      const t = a0 + (sweep * i) / n;
      pts.push([r6(c.x + R * Math.cos(t)), r6(c.y + R * Math.sin(t))]);
    }
  };
  pushArc(p, theta + alpha, theta - alpha + 2 * Math.PI);
  pushArc(q, theta - Math.PI + alpha, theta + Math.PI - alpha);
  return pts;
}

function circleLoop(cx: number, cy: number, r: number, n = 40): number[][] {
  const pts: number[][] = [];
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n;
    pts.push([r6(cx + r * Math.cos(t)), r6(cy + r * Math.sin(t))]);
  }
  return pts;
}

const cutHole = (id: string, name: string, at: Pt, z0: number, depth: number): NativeOperation => ({
  id, name, type: "cutCylinder", origin: [at.x, at.y, z0], axis: Z, depth, diameter: HOLE_D, width: 0, height: 0,
});

function linkBody(id: string, name: string, p: Pt, q: Pt, z: number, holes: Pt[], extra: NativeOperation[] = []): NativeBody {
  const operations: NativeOperation[] = [
    ...extra,
    ...holes.map((h, i) => cutHole(`${id}-h${i}`, `${name} 销孔 Ø${HOLE_D}`, h, z - 0.6, THICK + 1.2)),
  ];
  return {
    type: "extrusion", name, origin: [0, 0, z], x: X, y: Y, axis: Z, depth: THICK,
    loops: [linkOutline(p, q)], operations,
  };
}

function pinBody(name: string, at: Pt, z0: number, depth: number): NativeBody {
  return {
    type: "extrusion", name, origin: [0, 0, z0], x: X, y: Y, axis: Z, depth,
    loops: [circleLoop(at.x, at.y, PIN_D / 2)],
  };
}

const A: Pt = { x: 0, y: 0 };
const D: Pt = { x: GROUND, y: 0 };
const th = (CRANK_DEG * Math.PI) / 180;
const B: Pt = { x: CRANK * Math.cos(th), y: CRANK * Math.sin(th) };
const C = upperIntersection(B, COUPLER, D, ROCKER);
console.log(`A(0,0) B(${B.x.toFixed(2)},${B.y.toFixed(2)}) C(${C.x.toFixed(2)},${C.y.toFixed(2)}) D(${D.x},0)`);
console.log(`AB ${dist(A, B).toFixed(2)} BC ${dist(B, C).toFixed(2)} CD ${dist(C, D).toFixed(2)} DA ${dist(D, A).toFixed(2)}`);

const zGround = 0, zSide = THICK, zCoupler = THICK * 2;
const pinProud = 1.6;
const sub = (p: Pt, o: Pt): Pt => ({ x: p.x - o.x, y: p.y - o.y });

type PartSpec = { id: string; name: string; fixed: boolean; pivot: Pt; bodies: NativeBody[] };

const parts: PartSpec[] = [
  {
    id: "机架-1", name: "机架-1", fixed: true, pivot: A,
    bodies: [
      linkBody("ground", `机架 ${GROUND}（固定）`, A, D, zGround, [A, D], [
        { id: "foot", name: "机架底座", type: "addBox", origin: [GROUND / 2, 0, -3.2], axis: Z, depth: 3.6, diameter: 0, width: GROUND + 36, height: 22 },
      ]),
      pinBody("销 A 机架-曲柄", A, zGround - pinProud, THICK * 2 + pinProud * 2),
      pinBody("销 D 机架-摇杆", D, zGround - pinProud, THICK * 2 + pinProud * 2),
    ],
  },
  {
    id: "曲柄-1", name: "曲柄-1", fixed: false, pivot: A,
    bodies: [
      linkBody("crank", `曲柄 ${CRANK}`, A, B, zSide, [A, B]),
      pinBody("销 B 曲柄-连杆", B, zSide - pinProud, THICK * 2 + pinProud * 2),
    ],
  },
  {
    id: "连杆-1", name: "连杆-1", fixed: false, pivot: B,
    bodies: [
      linkBody("coupler", `连杆 ${COUPLER}`, sub(B, B), sub(C, B), zCoupler, [sub(B, B), sub(C, B)]),
    ],
  },
  {
    id: "摇杆-1", name: "摇杆-1", fixed: false, pivot: D,
    bodies: [
      linkBody("rocker", `摇杆 ${ROCKER}`, sub(D, D), sub(C, D), zSide, [sub(D, D), sub(C, D)]),
      pinBody("销 C 摇杆-连杆", sub(C, D), zSide - pinProud, THICK * 2 + pinProud * 2),
    ],
  },
];

const kernel = await (Module as any)();
kernel.setup();
const configuration = "默认";
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
const components = [];
const partRows: Record<string, { nativeBodies: NativeBody[] }> = {};
const positions: number[] = [];
const indices: number[] = [];
for (const part of parts) {
  const nativeBodies = part.bodies.map((body) => {
    const mesh = evaluateNativeBody(kernel, body);
    console.log(`${part.name} / ${body.name}  体积 ${mesh.volumeMm3.toFixed(1)} mm³  三角形 ${mesh.indices.length / 3}`);
    const base = positions.length / 3;
    const pos = mesh.positions;
    for (let i = 0; i < pos.length; i += 3) {
      positions.push(pos[i] + part.pivot.x, pos[i + 1] + part.pivot.y, pos[i + 2]);
    }
    for (const n of mesh.indices) indices.push(base + n);
    return { ...body, evaluated: mesh };
  });
  const path = `feudal3d:${part.name.replace(/-\d+$/, "")}`;
  const transformSI = IDENTITY.slice();
  transformSI[9] = part.pivot.x / 1000;
  transformSI[10] = part.pivot.y / 1000;
  components.push({
    id: part.id, parentId: "", name: part.name, path, configuration,
    assembly: false, suppressed: false, hidden: false, fixed: part.fixed, transformSI,
  });
  partRows[`${path}|${configuration}`] = { nativeBodies };
}

function hinge(id: string, name: string, aId: string, aMm: Pt, bId: string, bMm: Pt) {
  const pt = (p: Pt) => [p.x / 1000, p.y / 1000, 0];
  return {
    id, scope: "", name, type: "feudal3dHINGE", alignment: "swMateAlignALIGNED", suppressed: false,
    entities: [
      { componentId: aId, type: "point", parametersSI: pt(aMm), parametersFrame: "local" as const },
      { componentId: bId, type: "point", parametersSI: pt(bMm), parametersFrame: "local" as const },
    ],
  };
}
const mates = [
  hinge("铰链A", "铰链 A 机架-曲柄", "机架-1", A, "曲柄-1", { x: 0, y: 0 }),
  hinge("铰链B", "铰链 B 曲柄-连杆", "曲柄-1", B, "连杆-1", { x: 0, y: 0 }),
  hinge("铰链C", "铰链 C 连杆-摇杆", "连杆-1", sub(C, B), "摇杆-1", sub(C, D)),
  hinge("铰链D", "铰链 D 机架-摇杆", "机架-1", D, "摇杆-1", { x: 0, y: 0 }),
];
const snapshot = {
  format: "feudal3d-assembly-2",
  name: "四杆机构",
  sourcePath: "feudal3d://local",
  configuration,
  capturedAt: new Date().toISOString(),
  components,
  mates,
  warnings: [],
  parts: partRows,
};
const outs = process.argv.slice(2);
if (!outs.length) throw new Error("请给出输出 .f3d.json 路径");
for (const o of outs) { writeFileSync(o, JSON.stringify(snapshot)); console.log(`已写入 ${o}`); }
writeFileSync(process.env.F3D_MESH_OUT || outs[0].replace(/\.f3d\.json$/, ".mesh.json"), JSON.stringify({ positions, indices }));
