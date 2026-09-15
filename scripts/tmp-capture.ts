import { pipeRequest } from "./sw-ai/pipeBridge.js";

const t0 = Date.now();
const r = (await pipeRequest({ action: "capture_feudal3d_assembly" }, { timeoutMs: 280_000 })) as any;
const dt = ((Date.now() - t0) / 1000).toFixed(1);
console.log("elapsed:", dt + "s");
console.log("success:", r.success);
console.log("message:", r.message);
if (!r.success) process.exit(1);
const d = r.data;
console.log("format:", d.format);
console.log("name:", d.name, "| config:", d.configuration);
console.log("sourcePath:", d.sourcePath);
console.log("snapshotPath:", d.snapshotPath);
console.log("components:", d.components.length, "| mates:", d.mates.length, "| parts:", Object.keys(d.parts).length);
console.log("warnings:", d.warnings.length);
console.log("---");
// Show component hierarchy (first 2 levels)
const roots = d.components.filter((c: any) => !c.parentId);
console.log("root children:", roots.map((c: any) => c.name));
for (const r2 of roots.slice(0, 5)) {
  console.log("  /", r2.name, r2.assembly ? "(组装)" : "(零件)", "fixed=" + r2.fixed, "suppressed=" + r2.suppressed);
}
// Show mate types
const mateTypes: Record<string, number> = {};
for (const m of d.mates) mateTypes[m.type] = (mateTypes[m.type] || 0) + 1;
console.log("mate types:", JSON.stringify(mateTypes));
// Show part details
const partKeys = Object.keys(d.parts);
for (const key of partKeys.slice(0, 10)) {
  const p = d.parts[key];
  console.log("  part:", key.split("|")[0].split(/[\\/]/).pop(), "| bodies:", p.bodies, "| mesh:", p.mesh ? Math.round(p.mesh.pos.length/3) + " verts, " + Math.round(p.mesh.idx.length/3) + " tris" : "none", "| cylinders:", p.cylinders?.length ?? 0);
}
