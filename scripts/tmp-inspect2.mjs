const s = JSON.parse((await import("node:fs")).readFileSync("C:/my_data/feudal3d_projects/tmp-full-assembly-capture.json", "utf8"));
for (const [k, row] of Object.entries(s.parts)) {
  const name = k.split(/[\/]/).pop();
  const cyl = row.cylinders ?? [];
  const q = row.mesh?.qMm;
  console.log(`${name}  q=${q}  cylinders=${cyl.length}${cyl.length ? "  " + JSON.stringify(cyl.slice(0, 3)) : ""}`);
}
