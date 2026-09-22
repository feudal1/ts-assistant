
// 斜滚筒-伺服电机固定底板 凸台占位 → 钣金复刻(验证 + 备份 + 写入工程)
// 几何构建在 convert-servo-dipan-spec.mts
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { buildSheetGeometry, sheetSpecToSheetPart } from "../src/feudal3dSheet.ts";
import { spec, SW_VOL, SW_BBOX } from "./convert-servo-dipan-spec.mts";

const PROJECT = "C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json";

// ============ 验证:体积 + bbox ============
function meshVolumeAndBbox(p: ReturnType<typeof sheetSpecToSheetPart>) {
  const g = buildSheetGeometry(p).geometry;
  const pos = g.getAttribute("position");
  const idx = g.getIndex();
  const arr = pos.array as ArrayLike<number>;
  const ia = (idx ? idx.array : null) as ArrayLike<number> | null;
  let vol = 0;
  const tri = (a: number, b: number, c: number) => {
    const ax = arr[a * 3], ay = arr[a * 3 + 1], az = arr[a * 3 + 2];
    const bx = arr[b * 3], by = arr[b * 3 + 1], bz = arr[b * 3 + 2];
    const cx = arr[c * 3], cy = arr[c * 3 + 1], cz = arr[c * 3 + 2];
    vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  };
  if (ia) { for (let i = 0; i + 2 < ia.length; i += 3) tri(ia[i], ia[i + 1], ia[i + 2]); }
  else { for (let i = 0; i + 2 < pos.count; i += 3) tri(i, i + 1, i + 2); }
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.count; i++) for (let k = 0; k < 3; k++) {
    const v = arr[i * 3 + k];
    if (v < mn[k]) mn[k] = v;
    if (v > mx[k]) mx[k] = v;
  }
  return { vol: Math.abs(vol), verts: pos.count, mn: mn.map(v => +v.toFixed(4)), mx: mx.map(v => +v.toFixed(4)) };
}

const m = meshVolumeAndBbox(sheetSpecToSheetPart(spec));
const ratio = m.vol / SW_VOL;
const bboxOk = Math.abs(m.mn[0] - SW_BBOX[0][0]) < 0.05 && Math.abs(m.mx[0] - SW_BBOX[0][1]) < 0.05
  && Math.abs(m.mn[1] - SW_BBOX[1][0]) < 0.05 && Math.abs(m.mx[1] - SW_BBOX[1][1]) < 0.05
  && Math.abs(m.mn[2] - SW_BBOX[2][0]) < 0.05 && Math.abs(m.mx[2] - SW_BBOX[2][1]) < 0.05;
console.log(`f3d=${m.vol.toFixed(2)} SW=${SW_VOL.toFixed(2)} 比=${ratio.toFixed(5)} ${Math.abs(ratio - 1) < 0.003 ? "✓" : "✗"}`);
console.log(`bbox ${m.mn} / ${m.mx} ${bboxOk ? "✓" : "✗"} (SW ${JSON.stringify(SW_BBOX)}) verts=${m.verts}`);
if (Math.abs(ratio - 1) > 0.003 || !bboxOk) { console.error("校验未过,不写盘"); process.exit(1); }

// ============ 备份 + 写入(同 key 替换) ============
const doc = JSON.parse(readFileSync(PROJECT, "utf8"));
const key = Object.keys(doc.parts).find(k => k.includes("斜滚筒-伺服电机固定底板.SLDPRT|"));
if (!key) { console.error("找不到零件 key"); process.exit(1); }
const old = doc.parts[key];
if (!old.nativeBodies && !old.sheet) { console.error("目标件结构异常:", key); process.exit(1); }
if (old.sheet) console.log("目标件已是钣金,幂等重写");
const bak = PROJECT.replace(/\.f3d\.json$/, `.f3d.json.bak-servo-dipan-${Date.now()}`);
copyFileSync(PROJECT, bak);
console.log("备份:", bak);
doc.parts[key] = { bodies: 1, sheet: spec };
writeFileSync(PROJECT, JSON.stringify(doc), "utf8");
console.log("已写入:", key);
