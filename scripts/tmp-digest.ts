// 手工建模数据摘要：每个实体输出平面层级/拟合圆柱/吸收面/端面环摘要 → JSON
import { readFileSync, writeFileSync } from "node:fs";
import { bodyFaces, faceNormal, faceCentroid, cylinderFit, traceLoops, loopArea, type FaceRow, type Vec3 } from "./tmp-geom.js";

const names = process.argv.slice(2);
const out: Record<string, any> = {};
for (const kw of names) {
  const d = JSON.parse(readFileSync(`C:/my_data/feudal3d_projects/faces/${kw}.json`, "utf8")) as { partName: string; rows: FaceRow[] };
  const part: any = { faces: d.rows.length, bodies: {} };
  for (const [bn, faces] of bodyFaces(d.rows)) {
    const bbox = [[Infinity, -Infinity], [Infinity, -Infinity], [Infinity, -Infinity]];
    for (const f of faces) for (const v of f.meshVertices ?? []) for (let k = 0; k < 3; k++) { bbox[k][0] = Math.min(bbox[k][0], +v[k].toFixed(1)); bbox[k][1] = Math.max(bbox[k][1], +v[k].toFixed(1)); }
    const body: any = { bbox, axes: {} };
    for (let k = 0; k < 3; k++) {
      const axis: Vec3 = [0, 0, 0]; axis[k] = 1;
      const levels = new Map<string, number[]>();
      const cyls: any[] = [];
      const walls: any[] = [];
      for (const f of faces) {
        if (f.faceType === "平面") {
          const n = faceNormal(f), c = faceCentroid(f);
          const dot = Math.abs(n[k]);
          if (dot >= 0.999) {
            const t = +(c[k]).toFixed(1);
            const key = t.toFixed(1);
            const arr = levels.get(key) ?? [];
            arr.push(+f.areaMm2.toFixed(0));
            levels.set(key, arr);
          } else if (dot <= 0.001) walls.push({ d: +c[k].toFixed(1), A: +f.areaMm2.toFixed(0), n: [Math.round(n[(k + 1) % 3] * 10) / 10, Math.round(n[(k + 2) % 3] * 10) / 10], c: [+c[(k + 1) % 3].toFixed(1), +c[(k + 2) % 3].toFixed(1)] });
        } else if (f.faceType === "圆柱面") {
          const fit = cylinderFit(f, axis);
          if (fit) cyls.push({ r: +fit.r.toFixed(2), io: fit.outward ? "外" : "内", c: [+fit.point[(k + 1) % 3].toFixed(1), +fit.point[(k + 2) % 3].toFixed(1)], t: [+fit.tMin.toFixed(1), +fit.tMax.toFixed(1)], A: +f.areaMm2.toFixed(0) });
        }
      }
      body.axes["XYZ"[k]] = { levels: [...levels.entries()].map(([t, areas]) => ({ t: +t, n: areas.length, A: areas })), cyls, walls: walls.length ? walls.slice(0, 40) : undefined };
    }
    // 大端面环摘要（面积最大的平面）
    const caps = faces.filter(f => f.faceType === "平面").sort((a, b) => b.areaMm2 - a.areaMm2).slice(0, 2);
    body.caps = caps.map(f => {
      const n = faceNormal(f);
      let k = 0;
      for (const i of [0, 1, 2]) if (Math.abs(n[i]) > Math.abs(n[k])) k = i;
      const u = (k + 1) % 3, v = (k + 2) % 3;
      const loops = traceLoops([f], [0, 0, 0].map((_, i) => (i === u ? 1 : 0)) as Vec3, [0, 0, 0].map((_, i) => (i === v ? 1 : 0)) as Vec3);
      return { face: f.faceIndex, t: +faceCentroid(f)[k].toFixed(1), axis: "XYZ"[k], loops: loops.map(l => ({ A: +Math.abs(loopArea(l)).toFixed(0), n: l.length, bb: bbOf(l, u, v) })) };
    });
    part.bodies[bn] = body;
  }
  out[d.partName] = part;
}
function bbOf(loop: number[][], u: number, v: number): number[] {
  const us = loop.map(p => p[0]), vs = loop.map(p => p[1]);
  return [Math.min(...us).toFixed(1), Math.max(...us).toFixed(1), Math.min(...vs).toFixed(1), Math.max(...vs).toFixed(1)].map(Number);
}
writeFileSync("C:/my_data/feudal3d_projects/tmp-digest.json", JSON.stringify(out, null, 1));
console.log("digest saved,", Object.keys(out).length, "parts");
