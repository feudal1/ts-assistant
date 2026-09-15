import { pipeRequest } from "./sw-ai/pipeBridge.js";
import { writeFileSync } from "node:fs";

const t0 = Date.now();
const r = (await pipeRequest({ action: "capture_feudal3d_assembly" }, { timeoutMs: 280_000 })) as any;
const dt = ((Date.now() - t0) / 1000).toFixed(1);
if (!r.success) {
  console.log("CAPTURE FAILED:", r.message);
  process.exit(1);
}
const d = r.data;
console.log(`CAPTURE OK in ${dt}s: ${d.components.length} components, ${d.mates.length} mates, ${d.warnings.length} warnings`);
console.log("name:", d.name, "| config:", d.configuration);
console.log("sourcePath:", d.sourcePath);
console.log("snapshotPath:", d.snapshotPath);
console.log("geometry bytes(b64):", d.geometry.length);
const roots = d.components.filter((c: any) => !c.parentId);
console.log("root children:", roots.length, roots.map((c: any) => c.name).slice(0, 12));
const leafParts = d.components.filter((c: any) => !c.assembly);
console.log("leaf parts:", leafParts.length, "| sub-assemblies:", d.components.filter((c: any) => c.assembly).length);
const mateTypes: Record<string, number> = {};
for (const m of d.mates) mateTypes[m.type] = (mateTypes[m.type] || 0) + 1;
console.log("mate types:", JSON.stringify(mateTypes));
if (d.warnings.length) console.log("warnings[0..5]:", d.warnings.slice(0, 5));
// 落盘一份给「打开装配文件」用（去掉内嵌几何，另存纯几何 b64 太大没关系，直接存完整快照）
const out = "C:/code/code/my_typescript/scripts/tmp-captured-assembly.f3d.json";
writeFileSync(out, JSON.stringify(d));
console.log("saved:", out, (JSON.stringify(d).length / 1024 / 1024).toFixed(1), "MB");
