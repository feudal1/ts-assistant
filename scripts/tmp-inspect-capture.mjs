const s = JSON.parse((await import("node:fs")).readFileSync("C:/my_data/feudal3d_projects/tmp-full-assembly-capture.json", "utf8"));
const rows = Object.entries(s.parts);
console.log("parts rows:", rows.length, "keys:", Object.keys(rows[0][1]));
const bbox = (m) => { if (!m) return "-"; const p = m.pos; const mn = [1e9,1e9,1e9], mx = [-1e9,-1e9,-1e9];
  for (let i = 0; i < p.length; i += 3) for (let j = 0; j < 3; j++) { const v = p[i+j]*m.qMm+m.minMm[j]; mn[j]=Math.min(mn[j],v); mx[j]=Math.max(mx[j],v); }
  return mn.map((v,j)=>(mx[j]-v).toFixed(1)).join("x"); };
for (const [k, row] of rows) {
  const bm = row.bodyMeshes?.length ?? 0;
  console.log(`${String(row.bodies ?? "?").padStart(3)}b bm=${String(bm).padStart(3)} mesh=${row.mesh ? bbox(row.mesh) : "-"}  ${k.split("|")[0].split(/[\/]/).pop()}`);
}
