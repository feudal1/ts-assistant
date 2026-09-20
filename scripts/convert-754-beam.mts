// 754连接梁:凸台拉伸体 → 钣金(基体法兰 + 双边线法兰 R2 反向 + 基体腰形孔×4 + 法兰顶角 R10)
// 权威几何:SW export_feudal3d_exact_part(_tmp_sw_test/stub-fix/754连接梁-exact.step + feature-tree)
// 体积分解自检:基体 31450.80×1.75 + 法兰 2×12209.58×1.75 + 折弯 2×(π/4)(3.75²−2²)×754 ≈ 109692.6 vs SW 109690.25
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { buildSheetGeometry, sheetSpecToSheetPart, type Feudal3dSheetSpec } from "../src/feudal3dSheet.ts";

const PROJECT = "C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json";
const PART_KEY_SUFFIX = "754连接梁.SLDPRT";
const SW_VOL = 109690.25063096618;
const T = 1.75;

const R6 = (v: number) => +v.toFixed(6);
const arc = (cx: number, cy: number, r: number, a0: number, a1: number, stepDeg = 2): number[][] => {
  const pts: number[][] = [];
  const n = Math.round(Math.abs(a1 - a0) / stepDeg);
  for (let i = 0; i <= n; i++) {
    const a = ((a0 + (i / n) * (a1 - a0)) * Math.PI) / 180;
    pts.push([R6(cx + r * Math.cos(a)), R6(cy + r * Math.sin(a))]);
  }
  return pts;
};

/** 腰形孔(轴沿 X,CCW):圆心 (xL,y)/(xR,y),R */
function oblongX(xL: number, xR: number, y: number, r: number): number[][] {
  const pts: number[][] = [];
  pts.push(...arc(xR, y, r, -90, 90));   // 右端帽(经 0°)
  pts.push([xL, y + r]);                 // 顶直边
  pts.push(...arc(xL, y, r, 90, 270));   // 左端帽(经 180°)
  pts.push([xR, y - r]);                 // 底直边
  return pts;
}

// —— 基体:754×42.5 矩形(CCW);R4.5 腰形孔×2 在基体草图内环;R3.5 腰形孔×2 由切除-拉伸1 后加
const contour: number[][] = [[-377, -21.25], [377, -21.25], [377, 21.25], [-377, 21.25]];
const holes: number[][][] = [
  oblongX(-39.6259, -24.6259, -12.3235, 3.5),  // 0: 切除-拉伸1
  oblongX(-45.2667, -30.2667, 12.0318, 3.5),   // 1: 切除-拉伸1
  oblongX(-362, -352, -10, 4.5),               // 2: 基体草图内环
  oblongX(352, 362, -10, 4.5),                 // 3: 基体草图内环
];

// —— 边线法兰 ×2:edgeIndex 0(y=−21.25)与 2(y=+21.25),90° 反向折弯(外弧自基板底面起,内 R2/外 R3.75),
//    切线到端 16.25(外尺寸 20);contour 存平矩形,history 圆角1 重生成顶角 R10 标准形(顶边 734=754−2×10)
const flangeRect: number[][] = [[0, 0], [754, 0], [754, 16.25], [0, 16.25]];

const sheet: Feudal3dSheetSpec = {
  thickness: T,
  kFactor: 0.5,
  plane: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] },
  dir: -1,
  contour,
  holes,
  flanges: [
    { id: 2, name: "边线-法兰1a", parentId: 0, edgeIndex: 2, length: 16.25, angleDeg: 90, radius: 2, reverse: true, contour: flangeRect.map(p => [...p]) },
    { id: 3, name: "边线-法兰1b", parentId: 0, edgeIndex: 0, length: 16.25, angleDeg: 90, radius: 2, reverse: true, contour: flangeRect.map(p => [...p]) },
  ],
  history: [
    { id: 1, name: "基体-法兰1", type: "baseFlange", regions: [0], sourceType: "SMBaseFlange" },
    { id: 2, name: "边线-法兰1", type: "edgeFlange", regions: [2, 3], dependsOn: [1], sourceType: "EdgeFlange" },
    { id: 3, name: "切除-拉伸1", type: "cut", holes: [{ regionId: 0, index: 0 }, { regionId: 0, index: 1 }], throughAll: true, dependsOn: [2], sourceType: "Cut" },
    { id: 4, name: "圆角1", type: "fillet", regions: [2, 3], radius: 10, dependsOn: [2], sourceType: "Fillet" },
  ],
};

// ============ 验证(引擎自建网格:体积 + bbox) ============
function meshVolumeAndBbox(spec: Feudal3dSheetSpec) {
  const g = buildSheetGeometry(sheetSpecToSheetPart(spec)).geometry;
  const pos = g.getAttribute("position");
  const arr = pos.array as ArrayLike<number>;
  const idx = g.getIndex();
  const ia = (idx ? idx.array : null) as ArrayLike<number> | null;
  let vol = 0;
  const tri = (a: number, b: number, c: number) => {
    const ax = arr[a*3], ay = arr[a*3+1], az = arr[a*3+2];
    const bx = arr[b*3], by = arr[b*3+1], bz = arr[b*3+2];
    const cx = arr[c*3], cy = arr[c*3+1], cz = arr[c*3+2];
    vol += (ax*(by*cz-bz*cy) - ay*(bx*cz-bz*cx) + az*(bx*cy-by*cx))/6;
  };
  if (ia) { for (let i = 0; i + 2 < ia.length; i += 3) tri(ia[i], ia[i+1], ia[i+2]); }
  else { for (let i = 0; i + 2 < pos.count; i += 3) tri(i, i+1, i+2); }
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.count; i++) for (let k = 0; k < 3; k++) {
    const v = arr[i*3+k];
    if (v < mn[k]) mn[k] = v;
    if (v > mx[k]) mx[k] = v;
  }
  return { vol: Math.abs(vol), verts: pos.count, mn: mn.map(v=>+v.toFixed(3)), mx: mx.map(v=>+v.toFixed(3)) };
}

const m = meshVolumeAndBbox(sheet);
const ratio = m.vol / SW_VOL;
console.log(`重建: vol=${m.vol.toFixed(1)} SW=${SW_VOL.toFixed(1)} 比=${ratio.toFixed(5)} verts=${m.verts}`);
console.log(`bbox: ${m.mn} ~ ${m.mx}  (期望 X −377..377, Y −25..25, Z −1.75..18.25)`);
const volOk = Math.abs(ratio - 1) < 0.003;
const bboxOk = Math.abs(m.mn[0]+377)<0.01 && Math.abs(m.mx[0]-377)<0.01 && Math.abs(m.mn[1]+25)<0.01 && Math.abs(m.mx[1]-25)<0.01 && Math.abs(m.mn[2]+1.75)<0.01 && Math.abs(m.mx[2]-18.25)<0.01;
console.log("体积:", volOk ? "✓" : "✗", " bbox:", bboxOk ? "✓" : "✗");
if (!volOk || !bboxOk) { console.error("校验未过,不写盘"); process.exit(1); }

// ============ 备份 + 写入(同 key 替换,删 nativeBodies) ============
const doc = JSON.parse(readFileSync(PROJECT, "utf8"));
const key = Object.keys(doc.parts).find(k => k.includes(PART_KEY_SUFFIX + "|"));
if (!key) { console.error("找不到零件 key"); process.exit(1); }
if (!doc.parts[key].nativeBodies) { console.error("目标件当前不是凸台体(异常)"); process.exit(1); }
const bak = PROJECT.replace(/\.f3d\.json$/, `.f3d.json.bak-754-beam-${Date.now()}`);
copyFileSync(PROJECT, bak);
console.log("备份:", bak);
doc.parts[key] = { bodies: 1, sheet };
writeFileSync(PROJECT, JSON.stringify(doc), "utf8");
console.log("已写入(紧凑 JSON):", key);
