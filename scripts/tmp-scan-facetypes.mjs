const fs = await import("node:fs");
const dir = "C:/my_data/feudal3d_projects/faces";
const types = new Map();
for (const f of fs.readdirSync(dir)) {
  const d = JSON.parse(fs.readFileSync(`${dir}/${f}`, "utf8"));
  for (const row of d.rows) types.set(row.faceType, (types.get(row.faceType) ?? 0) + 1);
}
console.log("faceType 全库分布:", [...types.entries()].sort((a, b) => b[1] - a[1]));
