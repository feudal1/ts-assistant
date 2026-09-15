import { readFileSync } from "node:fs";

const d = JSON.parse(readFileSync("scripts/tmp-full-capture.json", "utf8"));
console.log("=== Assembly:", d.name, "===");
console.log("components:", d.components.length, "| mates:", d.mates.length, "| parts:", Object.keys(d.parts).length);

// Show component hierarchy
const byParent = new Map();
const childrenByParent = new Map();
for (const c of d.components) {
  const arr = childrenByParent.get(c.parentId) ?? [];
  arr.push(c);
  childrenByParent.set(c.parentId, arr);
}
function printTree(parentId: string, depth = 0) {
  const children = childrenByParent.get(parentId) || [];
  for (const c of children) {
    const prefix = "  ".repeat(depth);
    const tag = c.assembly ? "▣" : "◇";
    console.log(`${prefix}${tag} ${c.name}${c.fixed ? " [固定]" : ""}${c.suppressed ? " [压缩]" : ""}`);
    printTree(c.id, depth + 1);
  }
}
printTree("");

console.log("\n=== Parts ===");
const partKeys = Object.keys(d.parts);
for (const key of partKeys) {
  const p = d.parts[key];
  const name = key.split("|")[0].split(/[\\/]/).pop();
  const hasMesh = p.mesh ? `${Math.round(p.mesh.pos.length/3)}頂, ${Math.round(p.mesh.idx.length/3)} tri` : "none";
  const cylinders = p.cylinders ? p.cylinders.length : 0;
  console.log(`  ${name}: bodies=${p.bodies}, mesh=${hasMesh}, cylinders=${cylinders}`);
}

console.log("\n=== Mate types ===");
const mateTypes = {};
for (const m of d.mates) mateTypes[m.type] = (mateTypes[m.type] || 0) + 1;
console.log(JSON.stringify(mateTypes));

console.log("\n=== Mate details (first 20) ===");
for (const m of d.mates.slice(0, 20)) {
  const ents = m.entities.map((e: any) => `${e.componentId || "装配原点"}:${e.type}`).join(" · ");
  console.log(`  ${m.name} [${m.type}/${m.alignment}] ${ents}${m.suppressed ? " [压缩]" : ""}`);
}
