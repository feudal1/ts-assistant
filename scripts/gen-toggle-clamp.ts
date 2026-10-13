/**
 * 按用户贴图生成「快速夹钳」装配项目（feudal3d-assembly-2 快照）：
 * 灰色底座（两层板 + 两个安装孔 + 六角螺栓）、底部水平拉杆、60° 操作杆、
 * 左右两根连杆、左右夹爪组件（压条 + 垫块 + 夹块）、中间 V 型块。
 *
 * 坐标约定（与建模页一致 Y 朝上）：机构平放在 XZ 平面，贴图「上方」= -Z。
 * 全部实体都是纯拉伸体（extrusion），无追加特征，装配页无需内核求值即可直接显示。
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { bodyGeometry } from "../src/feudal3dNative.ts";
import type { NativeBody } from "../src/feudal3dNative.ts";

type Vec3 = [number, number, number];
type Loop = number[][];

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  assert.ok(l > 1e-9, "零向量不能当方向");
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** 世界 XZ 平面里的绝对坐标 [x, z] 直接当草图点用，厚度沿 +Y */
function flatBody(name: string, yBottom: number, thickness: number, loopsWorldXZ: Loop[]): NativeBody {
  // 草图基：u→+Z、v→+X（axis=u×v=+Y），点 [px,pz] 换成 [pz,px]
  return {
    type: "extrusion",
    name,
    origin: [0, yBottom, 0],
    x: [0, 0, 1],
    y: [1, 0, 0],
    axis: [0, 1, 0],
    depth: thickness,
    loops: loopsWorldXZ.map((l) => l.map(([px, pz]) => [pz, px])),
  };
}

/** 任意方向圆柱：p1→p2，截面取正多边形（bolt 用六边形） */
function rod(name: string, p1: Vec3, p2: Vec3, r: number, sides = 32): NativeBody {
  const axis = norm(sub(p2, p1));
  const helper: Vec3 = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const bx = norm(cross(helper, axis));
  const by = cross(axis, bx);
  const loop: Loop = [];
  for (let i = 0; i < sides; i++) {
    const t = (i / sides) * Math.PI * 2;
    loop.push([r * Math.cos(t), r * Math.sin(t)]);
  }
  return { type: "extrusion", name, origin: p1, x: bx, y: by, axis, depth: Math.hypot(...sub(p2, p1)), loops: [loop] };
}

function rect(x0: number, z0: number, w: number, h: number): Loop {
  return [[x0, z0], [x0 + w, z0], [x0 + w, z0 + h], [x0, z0 + h]];
}

function circle(cx: number, cz: number, r: number, sides = 32): Loop {
  const loop: Loop = [];
  for (let i = 0; i < sides; i++) {
    const t = (i / sides) * Math.PI * 2;
    loop.push([cx + r * Math.cos(t), cz + r * Math.sin(t)]);
  }
  return loop;
}

/** 两端圆头连杆：A、B 为两端销孔中心（世界 XZ），孔径 holeR，杆身半宽 r */
function stadiumLink(a: [number, number], b: [number, number], r: number, holeR: number, arcSeg = 14): Loop[] {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const L = Math.hypot(dx, dz);
  const th = Math.atan2(dz, dx);
  const cos = Math.cos(th), sin = Math.sin(th);
  const rot = (p: [number, number]): [number, number] => [p[0] * cos - p[1] * sin + a[0], p[0] * sin + p[1] * cos + a[1]];
  const outer: Loop = [];
  for (let i = 0; i <= arcSeg; i++) {
    const t = -Math.PI / 2 + (i / arcSeg) * Math.PI;
    outer.push(rot([-L / 2 + r * Math.cos(t), r * Math.sin(t)]));
  }
  for (let i = 0; i <= arcSeg; i++) {
    const t = Math.PI / 2 + (i / arcSeg) * Math.PI;
    outer.push(rot([L / 2 + r * Math.cos(t), r * Math.sin(t)]));
  }
  return [outer, circle(a[0], a[1], holeR, 20), circle(b[0], b[1], holeR, 20)];
}

// ---------- 关键点位（mm，机构平面 XZ，贴图上方 = -Z） ----------
const P_LEVER: [number, number] = [-80, 12];   // 左端销：操作杆 + 拉杆左端 + 左连杆 A 端
const P_ROD_R: [number, number] = [85, 12];    // 右端销：拉杆右端 + 右连杆 A 端
const P_LINK_L: [number, number] = [-42, -16]; // 左夹爪压条销
const P_LINK_R: [number, number] = [42, -16];  // 右夹爪压条销
const ROD_Y = 19;                              // 拉杆/操作杆中心线高度（⌀10/⌀12，落在连杆层上方）
const LEVER_TIP: [number, number] = [-25, -83];// 操作杆顶端（60° 上扬）

// ---------- 零件（每个零件 = 若干拉伸体） ----------
const parts: Array<{ stem: string; bodies: NativeBody[] }> = [
  {
    stem: "底座",
    bodies: [
      flatBody("底板", 0, 8, [
        rect(-110, -18, 220, 36),
        circle(-92, 0, 4),
        circle(92, 0, 4),
      ]),
      flatBody("下垫板", -4, 4, [rect(-70, -22, 140, 44)]),
    ],
  },
  { stem: "拉杆", bodies: [rod("拉杆", [P_LEVER[0], ROD_Y, P_LEVER[1]], [P_ROD_R[0], ROD_Y, P_ROD_R[1]], 5)] },
  { stem: "操作杆", bodies: [rod("操作杆", [P_LEVER[0], ROD_Y, P_LEVER[1]], [LEVER_TIP[0], ROD_Y, LEVER_TIP[1]], 6)] },
  { stem: "连杆左", bodies: [flatBody("连杆左", 8, 5, stadiumLink(P_LEVER, P_LINK_L, 5, 2))] },
  { stem: "连杆右", bodies: [flatBody("连杆右", 8, 5, stadiumLink(P_ROD_R, P_LINK_R, 5, 2))] },
  {
    stem: "夹爪左",
    bodies: [
      flatBody("压条左", 14, 6, [rect(-52, -21, 24, 10), circle(P_LINK_L[0], P_LINK_L[1], 2.5)]),
      flatBody("垫块左", 8, 14, [rect(-30, -25, 12, 18)]),
      flatBody("夹块左", 8, 19, [rect(-20, -29, 14, 28)]),
    ],
  },
  {
    stem: "夹爪右",
    bodies: [
      flatBody("压条右", 14, 6, [rect(28, -21, 24, 10), circle(P_LINK_R[0], P_LINK_R[1], 2.5)]),
      flatBody("垫块右", 8, 14, [rect(18, -25, 12, 18)]),
      flatBody("夹块右", 8, 19, [rect(6, -29, 14, 28)]),
    ],
  },
  {
    stem: "V型块",
    bodies: [
      // U 形槽开口朝 -Z（贴图上方），供工件放入两夹块之间的间隙
      flatBody("V型块", 8, 16, [[
        [-5, -20], [-3.5, -20], [-3.5, -6], [3.5, -6], [3.5, -20], [5, -20], [5, 10], [-5, 10],
      ]]),
    ],
  },
  { stem: "端销", bodies: [rod("销身", [0, 0, 0], [0, 18, 0], 3), rod("销头", [0, 18, 0], [0, 21, 0], 4.5)] },
  { stem: "小销", bodies: [rod("小销", [0, 0, 0], [0, 12, 0], 2.5)] },
  { stem: "螺栓", bodies: [rod("六角头", [0, 0, 0], [0, -3.5, 0], 4.62, 6)] },
];

// ---------- 装配组件（销/螺栓用平移实例复用同一零件） ----------
type Comp = { id: string; stem: string; at?: Vec3; fixed?: boolean };
const layout: Comp[] = [
  { id: "底座-1", stem: "底座", fixed: true },
  { id: "拉杆-1", stem: "拉杆" },
  { id: "操作杆-1", stem: "操作杆" },
  { id: "连杆左-1", stem: "连杆左" },
  { id: "连杆右-1", stem: "连杆右" },
  { id: "夹爪左-1", stem: "夹爪左" },
  { id: "夹爪右-1", stem: "夹爪右" },
  { id: "V型块-1", stem: "V型块" },
  { id: "端销-1", stem: "端销", at: [P_LEVER[0], 8, P_LEVER[1]] },
  { id: "端销-2", stem: "端销", at: [P_ROD_R[0], 8, P_ROD_R[1]] },
  { id: "小销-1", stem: "小销", at: [P_LINK_L[0], 8, P_LINK_L[1]] },
  { id: "小销-2", stem: "小销", at: [P_LINK_R[0], 8, P_LINK_R[1]] },
  { id: "螺栓-1", stem: "螺栓", at: [-92, 0, 0] },
  { id: "螺栓-2", stem: "螺栓", at: [92, 0, 0] },
];

const IDENTITY_SI = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
const snapshot = {
  format: "feudal3d-assembly-2" as const,
  name: "快速夹钳",
  sourcePath: "feudal3d://zcode",
  configuration: "默认",
  capturedAt: new Date().toISOString(),
  components: layout.map((c) => ({
    id: c.id,
    parentId: "",
    name: c.id,
    path: `feudal3d:${c.stem}`,
    configuration: "默认",
    assembly: false,
    suppressed: false,
    hidden: false,
    fixed: !!c.fixed,
    transformSI: c.at
      ? [1, 0, 0, 0, 1, 0, 0, 0, 1, c.at[0] / 1000, c.at[1] / 1000, c.at[2] / 1000, 1]
      : IDENTITY_SI.slice(),
  })),
  mates: [],
  warnings: [],
  parts: Object.fromEntries(
    parts.map((p) => [`feudal3d:${p.stem}|默认`, { nativeBodies: p.bodies }]),
  ) as Record<string, { nativeBodies: NativeBody[] }>,
};

// ---------- 本地自验：每个实体都能出几何、体积为正、包围盒有限 ----------
let volumeTotal = 0;
for (const p of parts) {
  for (const b of p.bodies) {
    const g = bodyGeometry(b);
    const pos = g.getAttribute("position");
    const idx = g.getIndex();
    const triCount = idx ? idx.count : pos.count;
    assert.ok(pos.count > 0 && triCount > 0, `${p.stem}/${b.name} 空几何`);
    const vx = (t: number) => {
      const vi = idx ? idx.getX(t) : t;
      return [pos.getX(vi), pos.getY(vi), pos.getZ(vi)] as [number, number, number];
    };
    let vol = 0;
    for (let i = 0; i < triCount; i += 3) {
      const v0 = vx(i);
      const v1 = vx(i + 1);
      const v2 = vx(i + 2);
      const d1 = [v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2]];
      const d2 = [v2[0] - v0[0], v2[1] - v0[1], v2[2] - v0[2]];
      const c = [d1[1] * d2[2] - d1[2] * d2[1], d1[2] * d2[0] - d1[0] * d2[2], d1[0] * d2[1] - d1[1] * d2[0]];
      vol += (v0[0] * c[0] + v0[1] * c[1] + v0[2] * c[2]) / 6;
    }
    g.computeBoundingBox();
    const bb = g.boundingBox!;
    assert.ok([bb.min.x, bb.min.y, bb.min.z, bb.max.x, bb.max.y, bb.max.z].every(Number.isFinite), `${p.stem}/${b.name} 包围盒无效`);
    assert.ok(vol > 0, `${p.stem}/${b.name} 体积 ${vol.toFixed(3)} 非正`);
    volumeTotal += vol;
    console.log(`ok ${p.stem}/${b.name} 体积 ${vol.toFixed(1)}mm³ 尺寸 ${bb.max.x - bb.min.x}×${bb.max.y - bb.min.y}×${bb.max.z - bb.min.z}`);
    g.dispose();
  }
}

// 快照结构自验（对应前端 validate）
{
  const ids = new Set(snapshot.components.map((c) => c.id));
  assert.equal(ids.size, snapshot.components.length, "组件 id 重复");
  for (const c of snapshot.components) {
    assert.ok(snapshot.parts[`${c.path}|${c.configuration}`], `${c.id} 引用的零件缺失`);
  }
}

// ---------- 落盘项目文件 + 最近项目记录 ----------
const projectPath = "C:\\my_data\\feudal3d_projects\\快速夹钳.f3d.json";
await mkdir(path.dirname(projectPath), { recursive: true });
await writeFile(projectPath, JSON.stringify(snapshot, null, 1), "utf8");
console.log(`written ${projectPath} 总体积 ${volumeTotal.toFixed(0)}mm³`);

const recentPath = "E:\\my_data\\feudal3d_recent.json";
try {
  const prev = JSON.parse(await readFile(recentPath, "utf8")) as { projects?: Array<{ path: string; openedAt: number }> };
  const rows = (prev.projects ?? []).filter((r) => r.path.toLowerCase() !== projectPath.toLowerCase());
  const next = { projects: [{ path: projectPath, openedAt: Date.now() }, ...rows].slice(0, 40) };
  await writeFile(recentPath, JSON.stringify(next, null, 2), "utf8");
  console.log(`recent record updated: ${recentPath}`);
} catch {
  await writeFile(recentPath, JSON.stringify({ projects: [{ path: projectPath, openedAt: Date.now() }] }, null, 2), "utf8");
  console.log(`recent record created: ${recentPath}`);
}

// ---------- 推送（页面若开着 Feudal3D 页会自动弹出；没开也不影响落盘结果） ----------
for (const base of ["http://127.0.0.1:8787", "http://127.0.0.1:5173"]) {
  try {
    const res = await fetch(`${base}/api/feudal3d-assembly-open`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ snapshot }),
    });
    console.log(`push ${base}:`, res.status, (await res.text()).slice(0, 120));
  } catch {
    console.log(`push ${base}: 未启动，跳过`);
  }
}
