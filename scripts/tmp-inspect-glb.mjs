// 解析原生 SaveAs GLB：节点命名 / 矩阵 / 包围盒 / DrACO，用于对齐自研导出器约定
import { readFileSync } from "node:fs";

const snapPath = process.argv[2] ?? "C:/Users/Administrator/AppData/Roaming/SolidWorksAddinStudy/feudal3d/20260915-052553-053/assembly.f3d.json";
const snap = JSON.parse(readFileSync(snapPath, "utf8"));
const buf = Buffer.from(snap.geometry, "base64");
const jsonLen = buf.readUInt32LE(12);
const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));
console.log("asset:", JSON.stringify(json.asset));
console.log("extensionsUsed:", json.extensionsUsed);
console.log("scenes:", JSON.stringify(json.scenes));
console.log("nodes:", json.nodes?.length, "meshes:", json.meshes?.length, "materials:", json.materials?.length);

// 首个有 matrix 的节点
const withMatrix = json.nodes.filter(n => n.matrix);
console.log("\nfirst matrix node:", JSON.stringify(withMatrix[0]?.name), "\nmatrix:", withMatrix[0]?.matrix?.map(v => +v.toFixed(6)));
// TRS 节点样例
const trs = json.nodes.find(n => n.translation || n.rotation || n.scale);
if (trs) console.log("first TRS node:", JSON.stringify(trs).slice(0, 300));

// mesh primitive 检查
const m0 = json.meshes?.[0];
if (m0) {
  console.log("\nmesh0 name:", m0.name, "primitives:", m0.primitives.length);
  const p0 = m0.primitives[0];
  console.log("primitive0 attrs:", JSON.stringify(p0.attributes), "indices:", p0.indices, "mode:", p0.mode, "extensions:", JSON.stringify(p0.extensions ?? null));
  // POSITION accessor min/max
  const acc = json.accessors[p0.attributes.POSITION];
  console.log("POSITION acc min:", acc.min?.map(v => +v.toFixed(3)), "max:", acc.max?.map(v => +v.toFixed(3)));
}

// 用 transformSI 对照：找同名组件
const comp = snap.components.find(c => c.transformSI && !c.parentId);
console.log("\nroot comp:", comp?.name, "\ntransformSI:", comp?.transformSI?.map(v => +v.toFixed(6)));
const node = json.nodes.find(n => n.name && comp && (n.name === comp.name || n.name.includes(comp.name.split("/").pop())));
console.log("matching node:", node?.name, "\nnode.matrix:", node?.matrix?.map(v => +v.toFixed(6)));

// 全局 AABB（遍历所有 POSITION accessor min/max，忽略变换）
let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
for (const a of json.accessors ?? []) {
  if (a.type === "VEC3" && a.min && a.max) {
    for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], a.min[i]); mx[i] = Math.max(mx[i], a.max[i]); }
  }
}
console.log("\nraw accessor AABB min:", mn.map(v => +v.toFixed(2)), "max:", mx.map(v => +v.toFixed(2)));
