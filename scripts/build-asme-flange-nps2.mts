// ASME B16.5 Class 150 NPS 2 Slip-On Flange → Feudal3D 项目
// 尺寸来源：Engineering Toolbox Class 150 表 + Texas Flange Class 150 表（英寸→mm，×25.4）
// 用法：npx tsx scripts/build-asme-flange-nps2.mts <输出.f3d.json> [更多副本...]
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Module from "manifold-3d";
import type { NativeBody, NativeOperation } from "../src/feudal3dNative.ts";
import { evaluateNativeBody } from "../src/feudal3dSolidKernel.ts";
import { writeBinarySTL } from "./feudal3d-stl.mts";

const IN = 25.4;
// Texas Flange / ASME B16.5 Class 150 NPS 2
const OD = 6.0 * IN;          // 152.4  法兰外径 O
const T = 0.69 * IN;          // 17.526 法兰厚度 T
const HUB_OD = 3.06 * IN;     // 77.724 轮毂外径 X
const L = 0.94 * IN;          // 23.876 通过轮毂总长 L（含法兰厚）
const BORE = 2.44 * IN;       // 61.976 滑套孔 B
const BC = 4.75 * IN;         // 120.65 螺栓圆直径
const HOLE = 0.75 * IN;       // 19.05  螺栓孔径
const RF_OD = 3.62 * IN;      // 91.948 凸面外径 R
const RF_H = 0.06 * IN;       // 1.524  Class 150 凸面高度（常规）
const N_BOLTS = 4;
const HUB_LEN = L - T;        // 6.35  轮毂伸出法兰背面

const X = [1, 0, 0], YSK = [0, 0, -1], AX = [0, 1, 0];
const r6 = (v: number) => +v.toFixed(5);

function circleLoop(cx: number, cy: number, r: number, n = 64, cw = false): number[][] {
  const pts: number[][] = [];
  for (let i = 0; i < n; i++) {
    const t = cw ? -(2 * Math.PI * i) / n : (2 * Math.PI * i) / n;
    pts.push([r6(cx + r * Math.cos(t)), r6(cy + r * Math.sin(t))]);
  }
  return pts;
}

// 法兰盘在 Y∈[0,T]；轮毂加在背面 Y∈[-HUB_LEN,0]；凸面加在正面 Y∈[T,T+RF_H]
const operations: NativeOperation[] = [
  {
    id: "hub",
    name: `轮毂 Ø${HUB_OD.toFixed(2)}×${HUB_LEN.toFixed(2)}`,
    type: "addCylinder",
    origin: [0, -HUB_LEN, 0],
    axis: AX,
    depth: HUB_LEN + 0.02,
    diameter: HUB_OD,
    width: 0,
    height: 0,
  },
  {
    id: "rf",
    name: `凸面 Ø${RF_OD.toFixed(2)}×${RF_H.toFixed(2)}`,
    type: "addCylinder",
    origin: [0, T - 0.02, 0],
    axis: AX,
    depth: RF_H + 0.02,
    diameter: RF_OD,
    width: 0,
    height: 0,
  },
  {
    id: "bore",
    name: `滑套孔 Ø${BORE.toFixed(2)}`,
    type: "cutCylinder",
    origin: [0, -HUB_LEN - 1, 0],
    axis: AX,
    depth: HUB_LEN + T + RF_H + 2,
    diameter: BORE,
    width: 0,
    height: 0,
  },
  ...Array.from({ length: N_BOLTS }, (_, i) => {
    const a = (2 * Math.PI * i) / N_BOLTS;
    const r = BC / 2;
    return {
      id: `bolt-${i}`,
      name: `螺栓孔 Ø${HOLE.toFixed(2)} #${i + 1}`,
      type: "cutCylinder" as const,
      origin: [r6(r * Math.cos(a)), -0.5, r6(r * Math.sin(a))],
      axis: AX,
      depth: T + 1,
      diameter: HOLE,
      width: 0,
      height: 0,
    };
  }),
];

const base: NativeBody = {
  type: "extrusion",
  name: "ASME B16.5 Class150 NPS2 滑套法兰",
  origin: [0, 0, 0],
  x: X,
  y: YSK,
  axis: AX,
  depth: T,
  loops: [circleLoop(0, 0, OD / 2)],
  operations,
};

const kernel = await (Module as any)();
kernel.setup();
const evaluated = evaluateNativeBody(kernel, base);
const body: NativeBody = { ...base, evaluated };
console.log(
  `OD=${OD} T=${T.toFixed(3)} hubØ=${HUB_OD.toFixed(3)} L=${L.toFixed(3)} bore=${BORE.toFixed(3)} BC=${BC} hole=${HOLE}`,
);
console.log(`体积 ${evaluated.volumeMm3.toFixed(1)} mm³ ≈ ${(evaluated.volumeMm3 * 7.85e-6).toFixed(3)} kg(钢)  三角形 ${evaluated.indices.length / 3}`);

const partName = "ASME-B165-CL150-NPS2-SO法兰";
const path = `feudal3d:${partName}`, configuration = "默认";
const snapshot = {
  format: "feudal3d-assembly-2",
  name: "ASME-B16.5-CL150-NPS2滑套法兰",
  sourcePath: "feudal3d://local",
  configuration,
  capturedAt: new Date().toISOString(),
  components: [
    {
      id: `${partName}-1`,
      parentId: "",
      name: `${partName}-1`,
      path,
      configuration,
      assembly: false,
      suppressed: false,
      hidden: false,
      fixed: true,
      transformSI: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1],
    },
  ],
  mates: [],
  warnings: [],
  parts: { [`${path}|${configuration}`]: { nativeBodies: [body] } },
};

const outs = process.argv.slice(2);
if (!outs.length) throw new Error("请给出输出 .f3d.json 路径");
for (const o of outs) {
  mkdirSync(dirname(o), { recursive: true });
  writeFileSync(o, JSON.stringify(snapshot));
  console.log(`已写入 ${o}`);
}
writeFileSync(
  process.env.F3D_MESH_OUT || outs[0].replace(/\.f3d\.json$/, ".mesh.json"),
  JSON.stringify({ positions: evaluated.positions, indices: evaluated.indices }),
);
// 参考模型（每日练习「导入参考模型」用），F3D_STL_OUT 可改输出路径
writeBinarySTL(
  process.env.F3D_STL_OUT || outs[0].replace(/\.f3d\.json$/, ".stl"),
  evaluated.positions,
  evaluated.indices,
);
