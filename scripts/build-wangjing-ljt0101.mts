// 王静《新标准机械图图集》1.1-1 圆柱直齿轮 LJT01.01 → Feudal3D 项目（.f3d.json）
// z=29 m=2 α=20° ha*=1 c*=0.25 x=0；齿顶 Ø62、分度 Ø58；齿宽 15；轮毂 Ø42 总长 25；孔 Ø25 键槽 8×(28.3)；R3；未注倒角。
// 用法：npx tsx scripts/build-wangjing-ljt0101.mts <输出.f3d.json> [更多副本...]
import { writeFileSync } from "node:fs";
import Module from "manifold-3d";
import type { NativeBody, NativeOperation } from "../src/feudal3dNative.ts";
import { evaluateNativeBody } from "../src/feudal3dSolidKernel.ts";

const Z = 29, M = 2, ALPHA = (20 * Math.PI) / 180, HA = 1, CC = 0.25;
const FACE = 15, HUB_D = 42, TOTAL = 25, BORE_D = 25, KEY_W = 8, KEY_T = 28.3, FILLET = 3;
const C_TOOTH = 1, C2 = 2;

const rp = (Z * M) / 2, rb = rp * Math.cos(ALPHA), ra = rp + HA * M, rf = rp - (HA + CC) * M;
const inv = (a: number) => Math.tan(a) - a;
const r6 = (v: number) => +v.toFixed(5);
const pol = (r: number, t: number) => [r6(r * Math.cos(t)), r6(r * Math.sin(t))];

/** 渐开线齿廓（逆时针）：齿根圆弧 → 右齿面（基圆下为径向线）→ 齿顶圆弧 → 左齿面 */
function gearOutline(): number[][] {
  const half = Math.PI / (2 * Z) + inv(ALPHA); // 齿厚半角在基圆上的位置（相对齿中心线）
  const psi = (r: number) => half - inv(Math.acos(Math.min(1, rb / r)));
  const flank: number[] = [];
  const N = 14;
  const rStart = Math.max(rb, rf);
  if (rf < rb) flank.push(rf);
  for (let i = 0; i <= N; i++) flank.push(rStart + (ra - rStart) * (1 - Math.cos((Math.PI / 2) * (i / N))));
  const tipHalf = psi(ra);
  const pitch = (2 * Math.PI) / Z;
  const pts: number[][] = [];
  for (let k = 0; k < Z; k++) {
    const c = k * pitch;
    // 右齿面（角度小的一侧）从齿根往齿顶
    for (const r of flank) pts.push(pol(r, c - (r < rb ? half : psi(r))));
    for (let i = 1; i < 4; i++) pts.push(pol(ra, c - tipHalf + (2 * tipHalf * i) / 4));
    for (let j = flank.length - 1; j >= 0; j--) { const r = flank[j]; pts.push(pol(r, c + (r < rb ? half : psi(r)))); }
    // 齿根圆弧到下一齿
    const a0 = c + half, a1 = c + pitch - half;
    for (let i = 1; i < 4; i++) pts.push(pol(rf, a0 + ((a1 - a0) * i) / 4));
  }
  return pts;
}

/** 孔 Ø25 + 键槽：键槽宽 8，槽顶距孔对侧 28.3（距中心 15.8），逆时针 */
function boreWithKeyway(): number[][] {
  const r = BORE_D / 2, top = KEY_T - r, hw = KEY_W / 2;
  const a0 = Math.asin(hw / r); // 键槽边与孔交点相对 +Y 的偏角
  const pts: number[][] = [[hw, top], [-hw, top]];
  const start = Math.PI / 2 + a0, end = Math.PI / 2 - a0 + 2 * Math.PI, n = 72;
  for (let i = 0; i <= n; i++) pts.push(pol(r, start + ((end - start) * i) / n));
  return pts;
}

// 世界坐标：齿轮轴线 = +Y；草图平面 XZ（x=[1,0,0], y=[0,0,-1], 法向 +Y）
const X = [1, 0, 0], Y = [0, 0, -1], AX = [0, 1, 0];

const revolveOp = (id: string, name: string, type: "addRevolve" | "cutRevolve", loop: number[][]): NativeOperation =>
  ({ id, name, type, origin: [0, 0, 0], axis: AX, depth: 1, diameter: 0, width: 0, height: 0, profile: { x: X, y: [0, 0, 1], loops: [loop] } });

const filletArc: number[][] = [];
for (let i = 0; i <= 12; i++) { const t = -Math.PI / 2 - (Math.PI / 2) * (i / 12); filletArc.push([r6(HUB_D / 2 + FILLET + FILLET * Math.cos(t)), r6(FACE + FILLET + FILLET * Math.sin(t))]); }
const hubR = HUB_D / 2, boreR = BORE_D / 2;

const operations: NativeOperation[] = [
  { id: "hub", name: "轮毂 Ø42×10", type: "addCylinder", origin: [0, FACE, 0], axis: AX, depth: TOTAL - FACE, diameter: HUB_D, width: 0, height: 0 },
  revolveOp("fillet", "轮毂根部圆角 R3", "addRevolve", [[hubR - 0.5, FACE - 0.1], [hubR + FILLET, FACE - 0.1], ...filletArc, [hubR - 0.5, FACE + FILLET]]),
  { id: "bore", name: "孔 Ø25 + 键槽 8 (t=28.3)", type: "cutSketch", origin: [0, -1, 0], axis: AX, depth: TOTAL + 2, diameter: 0, width: 0, height: 0, profile: { x: X, y: Y, loops: [boreWithKeyway()] } },
  revolveOp("ch-tip-0", `齿顶倒角 C${C_TOOTH}（端面）`, "cutRevolve", [[ra - C_TOOTH - 1, -1], [ra + 2, -1], [ra + 2, C_TOOTH + 2]]),
  revolveOp("ch-tip-15", `齿顶倒角 C${C_TOOTH}（轮毂侧）`, "cutRevolve", [[ra - C_TOOTH - 1, FACE + 1], [ra + 2, FACE - C_TOOTH - 2], [ra + 2, FACE + 1]]),
  revolveOp("ch-hub", "轮毂端倒角 C2", "cutRevolve", [[hubR - C2 - 1, TOTAL + 1], [hubR + 2, TOTAL + 1], [hubR + 2, TOTAL - C2 - 2]]),
  revolveOp("ch-bore-0", "孔口倒角 C2（端面）", "cutRevolve", [[boreR - 2, -1], [boreR + C2 + 1, -1], [boreR - 2, C2 + 2]]),
  revolveOp("ch-bore-25", "孔口倒角 C2（轮毂端）", "cutRevolve", [[boreR - 2, TOTAL + 1], [boreR - 2, TOTAL - C2 - 2], [boreR + C2 + 1, TOTAL + 1]]),
];

const base: NativeBody = { type: "extrusion", name: "圆柱直齿轮 LJT01.01", origin: [0, 0, 0], x: X, y: Y, axis: AX, depth: FACE, loops: [gearOutline()], operations };

const kernel = await (Module as any)();
kernel.setup();
const evaluated = evaluateNativeBody(kernel, base);
const body: NativeBody = { ...base, evaluated };
console.log(`rp=${rp} rb=${rb.toFixed(3)} ra=${ra} rf=${rf}  轮廓点 ${base.type === "extrusion" ? base.loops[0].length : 0}`);
console.log(`体积 ${evaluated.volumeMm3.toFixed(1)} mm³ ≈ ${(evaluated.volumeMm3 * 7.85e-6).toFixed(3)} kg(钢)  三角形 ${evaluated.indices.length / 3}`);

const partName = "圆柱直齿轮LJT01.01";
const path = `feudal3d:${partName}`, configuration = "默认";
const snapshot = {
  format: "feudal3d-assembly-2",
  name: "王静图集-圆柱直齿轮LJT01.01",
  sourcePath: "feudal3d://local",
  configuration,
  capturedAt: new Date().toISOString(),
  components: [{ id: `${partName}-1`, parentId: "", name: `${partName}-1`, path, configuration, assembly: false, suppressed: false, hidden: false, fixed: true, transformSI: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }],
  mates: [],
  warnings: [],
  parts: { [`${path}|${configuration}`]: { nativeBodies: [body] } },
};
const outs = process.argv.slice(2);
if (!outs.length) throw new Error("请给出输出 .f3d.json 路径");
for (const o of outs) { writeFileSync(o, JSON.stringify(snapshot)); console.log(`已写入 ${o}`); }
// 预览用网格
writeFileSync(process.env.F3D_MESH_OUT || outs[0].replace(/\.f3d\.json$/, ".mesh.json"), JSON.stringify({ positions: evaluated.positions, indices: evaluated.indices }));
