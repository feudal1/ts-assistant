import { readFileSync } from "node:fs";
const d = JSON.parse(readFileSync("C:/my_data/feudal3d_projects/faces/60系列伺服电机(400W)2.json", "utf8"));
// 取一个平面组的 cap faces（用 axis k=0, x 基 [0,1,0],[0,0,1]）
const faces = d.rows.filter(r => r.faceType === "平面" && r.meshVertices?.length);
const faces2 = d.rows.filter(r => r.meshVertices?.length);
// 全部面一起做边界（模拟 caps 传错的可能）——分别测试
function trace(faces, tag) {
  const eps = 1e-4;
  const keyOf = (p) => `${Math.round(p[0]/eps)}:${Math.round(p[1]/eps)}:${Math.round(p[2]/eps)}`;
  const verts = new Map(); const pos = []; const edges = new Map();
  for (const f of faces) {
    const p = f.meshVertices, idx = f.meshIndices;
    const ids = idx.map(j => {
      const k = keyOf(p[j]);
      let id = verts.get(k);
      if (id === undefined) { id = pos.length; pos.push(p[j]); verts.set(k, p[j]); }
      return id;
    });
    for (let i = 0; i + 2 < ids.length; i += 3) {
      for (const [a, b] of [[ids[i], ids[i+1]], [ids[i+1], ids[i+2]], [ids[i+2], ids[i]]]) {
        const k = a < b ? `${a}_${b}` : `${b}_${a}`;
        if (edges.has(k)) edges.delete(k); else edges.set(k, [a, b]);
      }
    }
  }
  // 检查边界边端点是否都有 pos
  let bad = 0, deg = 0;
  for (const [a, b] of edges.values()) {
    if (!pos[a] || !pos[b]) bad++;
    if (a === b) deg++;
  }
  console.log(tag, "边界边", edges.size, "缺pos", bad, "退化", deg, "顶点", pos.length);
}
trace(faces, "仅平面");
trace(faces2, "全部面");
