// 捕获当前 SW 装配体 → feudal3d-assembly-2 素材，存盘并打印结构摘要
import { writeFileSync } from "node:fs";
import { pipeRequest } from "./sw-ai/pipeBridge.js";

const r = await pipeRequest({ action: "capture_feudal3d_assembly" }) as any;
if (!r.success) throw new Error(r.message);
const snap = r.data;
const out = "C:/my_data/feudal3d_projects/tmp-full-assembly-capture.json";
writeFileSync(out, JSON.stringify(snap));

const comps: any[] = snap.components;
const leaf = comps.filter((c) => !c.assembly);
console.log(`装配体: ${snap.name}`);
console.log(`组件 ${comps.length} 个（叶子零件 ${leaf.length}），配合 ${snap.mates.length} 条，警告 ${(snap.warnings || []).length}`);
const byPath = new Map<string, number>();
for (const c of leaf) byPath.set(c.path, (byPath.get(c.path) || 0) + 1);
console.log(`\n唯一零件 ${byPath.size} 个：`);
for (const [p, n] of [...byPath.entries()].sort((a, b) => b[1] - a[1])) {
  const key = p + "|默认";
  const row = snap.parts[key] || Object.entries(snap.parts).find(([k]) => k.startsWith(p + "|"))?.[1];
  const mesh = row?.mesh || row?.bodyMeshes?.[0];
  const nb = row?.nativeBodies;
  console.log(`  ×${n}  ${p.split("\\").pop()}  mesh=${mesh ? `${mesh.pos.length / 3}v` : "无"} nativeBodies=${nb?.length ?? 0} bodies=${row?.bodies ?? "?"}`);
}
console.log("\n警告:", (snap.warnings || []).slice(0, 5));
console.log("saved:", out);
