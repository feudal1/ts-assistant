import { pipeRequest } from "./sw-ai/pipeBridge.js";

const t0 = Date.now();
const r = (await pipeRequest({ action: "capture_feudal3d_structure" })) as any;
const dt = ((Date.now() - t0) / 1000).toFixed(1);
console.log("elapsed:", dt + "s");
console.log("success:", r.success, "| message:", r.message);
if (!r.success) process.exit(1);
const d = r.data;
console.log("format:", d.format);
console.log("name:", d.name, "| config:", d.configuration);
console.log("sourcePath:", d.sourcePath);
console.log("components:", d.components.length, "| mates:", d.mates.length, "| parts:", Object.keys(d.parts).length);
console.log("warnings:", d.warnings.length, d.warnings.slice(0, 3));
console.log("---");
// Show full component hierarchy
const byParent = new Map<string, any[]>();
for (const c of d.components) {
  const arr = byParent.get(c.parentId) ?? [];
  arr.push(c);
  byParent.set(c.parentId, arr);
}
function printTree(parentId: string, depth = 0) {
  const children = byParent.get(parentId) || [];
  for (const c of children) {
    const prefix = "  ".repeat(depth);
    const tag = c.assembly ? "▣" : "◇";
    const flags = [c.fixed ? "[固定]" : "", c.suppressed ? "[压缩]" : "", c.hidden ? "[隐藏]" : ""].filter(Boolean).join(" ");
    console.log(`${prefix}${tag} ${c.name} ${flags}`.trim());
    printTree(c.id, depth + 1);
  }
}
printTree("");
console.log("---");
// Show all mates
for (const m of d.mates) {
  const ents = m.entities.map((e: any) => `${e.componentId || "装配原点"}(${e.type})`).join(" · ");
  console.log(`${m.name} [${m.type}/${m.alignment}] ${ents}${m.suppressed ? " [压缩]" : ""}`);
}
