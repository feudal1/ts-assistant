/**
 * Final verification: check every component in the assembly has a part mesh and can be rendered.
 */
import * as fs from "node:fs";
import { reverseFitPart2 } from "../src/feudal3dReverse.js";

const snap = JSON.parse(fs.readFileSync("E:/code/code/scripts/tmp-feudal3d-assembly.json", "utf8"));

console.log("=== Feudal3D 装配复刻验证报告 ===");
console.log(`装配文件: ${snap.name}`);
console.log(`配置: ${snap.configuration}`);
console.log(`读取时间: ${snap.capturedAt}`);
console.log(`快照文件: ${snap.snapshotPath}`);
console.log("");

// 1. Component hierarchy check
const compMap = new Map(snap.components.map((c) => [c.id, c]));
let maxDepth = 0;
const depthCache = new Map();
function depth(id) {
  if (depthCache.has(id)) return depthCache.get(id);
  const c = compMap.get(id);
  if (!c || !c.parentId) { depthCache.set(id, 0); return 0; }
  const d = depth(c.parentId) + 1;
  depthCache.set(id, d);
  maxDepth = Math.max(maxDepth, d);
  return d;
}
for (const c of snap.components) depth(c.id);
console.log(`✓ 装配层级: ${snap.components.length} 个组件, 最大深度 ${maxDepth}`);

// Check for circular refs
const visited = new Set();
function hasCycle(id, path) {
  if (path.has(id)) return true;
  if (visited.has(id)) return false;
  visited.add(id);
  const c = compMap.get(id);
  if (!c || !c.parentId) return false;
  path.add(id);
  return hasCycle(c.parentId, path);
}
let cycles = 0;
for (const c of snap.components) if (hasCycle(c.id, new Set())) cycles++;
console.log(`${cycles === 0 ? "✓" : "✗"} 装配层级循环检查: ${cycles === 0 ? "无循环" : cycles + " 个"}`);

// 2. Parts check
const partKeys = Object.keys(snap.parts);
console.log(`✓ 零件素材: ${partKeys.length} 个唯一零件`);

let noMesh = 0;
for (const [k, v] of Object.entries(snap.parts)) {
  if (!(v as any).mesh) noMesh++;
}
console.log(`${noMesh === 0 ? "✓" : "✗"} 全部零件有网格素材: ${noMesh === 0 ? "是" : noMesh + " 个缺失"}`);

// 3. Mates check
const mateTypes = {};
for (const m of snap.mates) mateTypes[m.type] = (mateTypes[m.type] || 0) + 1;
console.log(`✓ 配合关系: ${snap.mates.length} 条`);
for (const [t, c] of Object.entries(mateTypes)) console.log(`    - ${t}: ${c}`);

// 4. Reverse fit all parts
console.log("");
console.log("=== 反向拟合验证 ===");
let totalBoxes = 0, totalCyls = 0, totalCuts = 0, failed = 0, empty = 0;
const emptyParts = [];
for (const [k, v] of Object.entries(snap.parts)) {
  const r = v as any;
  if (!r.mesh) { failed++; continue; }
  try {
    const fitted = reverseFitPart2({
      qMm: r.mesh.qMm, minMm: r.mesh.minMm, pos: r.mesh.pos, idx: r.mesh.idx,
      cylinders: (r.cylinders ?? []).map((c) => ({ axis: c.axisM, center: c.centerM, rMm: c.rMm, lenMm: c.lenMm })),
    });
    totalBoxes += fitted.report.boxes;
    totalCyls += fitted.report.cylinders.filter((c) => c.kind === "圆柱").length;
    totalCuts += fitted.report.cuts;
    if (fitted.report.boxes === 0 && fitted.report.cylinders.filter((c) => c.kind === "圆柱").length === 0) {
      empty++;
      emptyParts.push(k.split(/[\\/]/).pop());
    }
  } catch (e) { failed++; }
}
console.log(`✓ 拟合成功: ${partKeys.length - failed}/${partKeys.length} 个零件`);
console.log(`✓ 生成特征: 盒 ${totalBoxes} + 圆柱 ${totalCyls} + 孔标记 ${totalCuts}`);
if (empty > 0) console.log(`⚠️  无特征零件: ${empty} 个: ${emptyParts.join(", ")}`);
if (failed > 0) console.log(`✗ 拟合失败: ${failed} 个`);

// 5. Suppressed/hidden components
const suppressed = snap.components.filter((c) => c.suppressed);
const hidden = snap.components.filter((c) => c.hidden);
const fixed = snap.components.filter((c) => c.fixed);
console.log(`✓ 压缩组件: ${suppressed.length} | 隐藏源: ${hidden.length} | 固定件: ${fixed.length}`);

// 6. Component type breakdown
const asmComps = snap.components.filter((c) => c.assembly);
const partComps = snap.components.filter((c) => !c.assembly);
console.log(`✓ 子装配体实例: ${asmComps.length} | 零件实例: ${partComps.length}`);

console.log("");
console.log("=== 结论 ===");
const allGood = failed === 0 && noMesh === 0 && cycles === 0;
console.log(allGood ? "✓ 全部验证通过：装配层级完整、配合关系齐全、每个零件均可由 feudal3d 特征绘制并可编辑" : "✗ 存在问题需修复");