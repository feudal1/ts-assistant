// 平行四边形升降台 → Feudal3D 项目（.f3d.json）
// 底座固定。左臂、右臂等长，台面铰距等于底座铰距，所以台面始终水平。
// 四条 feudal3dHINGE 交给现有四杆求解：选中左臂绕 Z 转，台面就升降。
// 零件几何在局部坐标，transformSI 只负责装配位姿（不要把枢轴再烘焙进网格）。
// 用法：npx tsx scripts/build-lift-table.mts <输出.f3d.json>
import { writeFileSync } from "node:fs";
import Module from "manifold-3d";
import type { NativeBody, NativeOperation } from "../src/feudal3dNative.ts";
import { evaluateNativeBody } from "../src/feudal3dSolidKernel.ts";

const SPAN = 260;
const ARM = 160;
const THETA = (32 * Math.PI) / 180;
const EYE_R = 12;
const BAR_W = 6;
const THICK = 6;
const PIN_D = 10;
const HOLE_D = 10.6;
const Z = [0, 0, 1];
const X = [1, 0, 0];
const Y = [0, 1, 0];
const r6 = (v: number) => +v.toFixed(5);

type Pt = { x: number; y: number };

function dist(a: Pt, b: Pt) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** 耳片半径 R、杆半宽 w 的连杆外轮廓（CCW）。 */
function linkOutline(p: Pt, q: Pt, R = EYE_R, w = BAR_W): number[][] {
  const L = dist(p, q);
  const a = Math.sqrt(R * R - w * w);
  if (!(L > 2 * a + 0.5)) throw new Error(`杆太短（${L.toFixed(2)}）`);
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
  return {
    type: "extrusion", name, origin: [0, 0, z], x: X, y: Y, axis: Z, depth: THICK,
    loops: [linkOutline(p, q)],
    operations: [...extra, ...holes.map((h, i) => cutHole(`${id}-h${i}`, `${name} 销孔`, h, z - 0.6, THICK + 1.2))],
  };
}

function pinBody(name: string, at: Pt, z0: number, depth: number): NativeBody {
  return {
    type: "extrusion", name, origin: [0, 0, z0], x: X, y: Y, axis: Z, depth,
    loops: [circleLoop(at.x, at.y, PIN_D / 2)],
  };
}

const A: Pt = { x: 0, y: 0 };
const D: Pt = { x: SPAN, y: 0 };
const B: Pt = { x: ARM, y: 0 };
const zGround = 0;
const zArm = THICK;
const zDeck = THICK * 2;
const pinProud = 1.4;

const deckBottom = 8;
const deckThick = 14;
const deckOverX = 70;
const deckHalfZ = 110;

function deckLoop(): number[][] {
  const x0 = -deckOverX;
  const x1 = SPAN + deckOverX;
  const z0 = -deckHalfZ;
  const z1 = deckHalfZ;
  return [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
}

type PartSpec = { id: string; name: string; fixed: boolean; tx: number; ty: number; phi: number; bodies: NativeBody[] };

const parts: PartSpec[] = [
  {
    id: "底座-1", name: "底座-1", fixed: true, tx: 0, ty: 0, phi: 0,
    bodies: [
      linkBody("ground", "底座铰接梁", A, D, zGround, [A, D], [
        {
          id: "base", name: "底座", type: "addBox",
          origin: [SPAN / 2, -46, -deckHalfZ], axis: Z,
          depth: deckHalfZ * 2, diameter: 0, width: SPAN + 180, height: 48,
        },
      ]),
      pinBody("销 A", A, zGround - pinProud, THICK * 2 + pinProud * 2),
      pinBody("销 D", D, zGround - pinProud, THICK * 2 + pinProud * 2),
    ],
  },
  {
    id: "左臂-1", name: "左臂-1", fixed: false, tx: 0, ty: 0, phi: THETA,
    bodies: [
      linkBody("arm-l", "左臂", A, B, zArm, [A, B]),
      pinBody("销 B", B, zArm - pinProud, THICK * 2 + pinProud * 2),
    ],
  },
  {
    id: "右臂-1", name: "右臂-1", fixed: false, tx: SPAN, ty: 0, phi: THETA,
    bodies: [
      linkBody("arm-r", "右臂", A, B, zArm, [A, B]),
      pinBody("销 C", B, zArm - pinProud, THICK * 2 + pinProud * 2),
    ],
  },
  {
    id: "台面-1", name: "台面-1", fixed: false,
    tx: ARM * Math.cos(THETA), ty: ARM * Math.sin(THETA), phi: 0,
    bodies: [
      linkBody("deck-rib", "台面铰接梁", A, D, zDeck, [A, D]),
      {
        type: "extrusion", name: "台面板",
        origin: [0, deckBottom, 0], x: X, y: Z, axis: Y, depth: deckThick,
        loops: [deckLoop()],
      },
    ],
  },
];

const kernel = await (Module as any)();
kernel.setup();
const configuration = "默认";

/** 局部 +Y（升起方向）→ 世界 +Z，局部 +Z（叠放）→ 世界 -Y。销轴沿世界 Y。 */
function pose(tx: number, tz: number, phi: number): number[] {
  const c = Math.cos(phi);
  const s = Math.sin(phi);
  return [c, 0, s, -s, 0, c, 0, -1, 0, tx / 1000, 0, tz / 1000, 1];
}

const components = [];
const partRows: Record<string, { nativeBodies: NativeBody[] }> = {};
for (const part of parts) {
  const nativeBodies = part.bodies.map((body) => {
    const mesh = evaluateNativeBody(kernel, body);
    if (!(mesh.volumeMm3 > 1)) throw new Error(`${part.name} / ${body.name} 体积异常 ${mesh.volumeMm3}`);
    console.log(`${part.name} / ${body.name}  体积 ${mesh.volumeMm3.toFixed(1)} mm³  三角形 ${mesh.indices.length / 3}`);
    return { ...body, evaluated: mesh };
  });
  const path = `feudal3d:${part.name.replace(/-\d+$/, "")}`;
  components.push({
    id: part.id, parentId: "", name: part.name, path, configuration,
    assembly: false, suppressed: false, hidden: false, fixed: part.fixed,
    transformSI: pose(part.tx, part.ty, part.phi),
  });
  partRows[`${path}|${configuration}`] = { nativeBodies };
}

function hinge(id: string, name: string, aId: string, aMm: Pt, bId: string, bMm: Pt) {
  const pt = (p: Pt) => [p.x / 1000, p.y / 1000, (zDeck / 2) / 1000];
  return {
    id, scope: "", name, type: "feudal3dHINGE", alignment: "swMateAlignALIGNED", suppressed: false,
    entities: [
      { componentId: aId, type: "point", parametersSI: pt(aMm), parametersFrame: "local" as const },
      { componentId: bId, type: "point", parametersSI: pt(bMm), parametersFrame: "local" as const },
    ],
  };
}

const mates = [
  hinge("铰链A", "铰链 A 底座-左臂", "底座-1", A, "左臂-1", A),
  hinge("铰链B", "铰链 B 左臂-台面", "左臂-1", B, "台面-1", A),
  hinge("铰链C", "铰链 C 右臂-台面", "右臂-1", B, "台面-1", D),
  hinge("铰链D", "铰链 D 底座-右臂", "底座-1", D, "右臂-1", A),
];

const snapshot = {
  format: "feudal3d-assembly-2",
  name: "升降台",
  sourcePath: "feudal3d://local",
  configuration,
  capturedAt: new Date().toISOString(),
  components,
  mates,
  warnings: [] as string[],
  parts: partRows,
};

const { solvePlanarHinges } = await import("../src/feudal3dHinge.ts");
const THREE = await import("three");
const beforeZ = snapshot.components.find((c) => c.id === "台面-1")!.transformSI[11] * 1000;
const spun = solvePlanarHinges(snapshot, "左臂-1", new THREE.Matrix4().makeRotationY((-12 * Math.PI) / 180));
if (!spun) throw new Error("四杆没有解出运动");
const afterZ = spun.snapshot.components.find((c) => c.id === "台面-1")!.transformSI[11] * 1000;
const rise = afterZ - beforeZ;
console.log(`台面高度 ${beforeZ.toFixed(1)} mm，左臂再转后 ${afterZ.toFixed(1)} mm，升高 ${rise.toFixed(1)} mm`);
if (!(rise > 5)) throw new Error("台面没有随左臂转角升高");

const outs = process.argv.slice(2);
if (!outs.length) throw new Error("请给出输出 .f3d.json 路径");
for (const o of outs) {
  writeFileSync(o, JSON.stringify(snapshot));
  console.log(`已写入 ${o}`);
}
