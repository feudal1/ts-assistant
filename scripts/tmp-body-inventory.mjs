const fs = await import("node:fs");
const dir = "C:/my_data/feudal3d_projects/faces";
const volOf = (rows) => { let v = 0; for (const r of rows) { const p = r.meshVertices, idx = r.meshIndices ?? []; if (!p || !idx.length) continue;
  for (let i = 0; i + 2 < idx.length; i += 3) { const [a, b, c] = [p[idx[i]], p[idx[i+1]], p[idx[i+2]]];
    v += (a[0]*(b[1]*c[2]-b[2]*c[1]) - a[1]*(b[0]*c[2]-b[2]*c[0]) + a[2]*(b[0]*c[1]-b[1]*c[0])) / 6; } } return Math.abs(v); };
const bboxOf = (rows) => { const mn = [1e9,1e9,1e9], mx = [-1e9,-1e9,-1e9];
  for (const r of rows) for (const p of r.meshVertices ?? []) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p[k]); mx[k] = Math.max(mx[k], p[k]); }
  return mx.map((v, k) => +(v - mn[k]).toFixed(1)); };
for (const f of fs.readdirSync(dir).sort()) {
  const d = JSON.parse(fs.readFileSync(`${dir}/${f}`, "utf8"));
  const byBody = new Map();
  for (const row of d.rows) { const b = row.bodyFullName || row.bodyName || "?"; if (!byBody.has(b)) byBody.set(b, []); byBody.get(b).push(row); }
  const summary = [...byBody.entries()].map(([b, rows]) => {
    const t = {}; for (const r of rows) t[r.faceType] = (t[r.faceType] ?? 0) + 1;
    return `${b.replace(/^.*\+/, "")}[${rows.length}面 ${JSON.stringify(t)} V=${volOf(rows).toFixed(0)} d=${bboxOf(rows).join("x")}]`;
  }).join("\n    ");
  console.log(`${d.partName}  (${byBody.size} 实体)\n    ${summary}`);
}
