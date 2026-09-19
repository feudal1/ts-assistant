import { readFileSync } from "node:fs";
const r = JSON.parse(readFileSync("C:/my_data/feudal3d_projects/40x60x288方管4-面网格素材.json", "utf8"));
for (const fi of [30, 21, 28]) {
  const row = r.partFaceCloudRows.find((x: any) => x.faceIndex === fi);
  for (const [i, loop] of (row.loops || []).entries()) {
    console.log(`面${fi} loop${i} isOuter=${loop.isOuter}`, JSON.stringify(loop.points.map((p: number[]) => [+p[0].toFixed(2), +p[1].toFixed(2), +p[2].toFixed(2)])));
  }
}
