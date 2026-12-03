// 把 H:\QuixelMegascans 已下载的课桌/椅子 3D 资产优化成小游戏用 GLB，
// 输出到 src/feudalworld/megascans/（该目录 gitignore，Fab 许可素材不进仓库）。
// 用法: node scripts/build-megascan-furniture.mjs [--fast]
//   --fast  跳过 simplify，快速出文件
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import {
  dedup, getBounds, meshopt, prune, simplify, textureCompress, weld,
} from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MEGA = "H:/QuixelMegascans";
const OUT_DIR = path.join(REPO, "..", "feudalworld", "src", "feudalworld", "megascans");
const FAST = process.argv.includes("--fast");
mkdirSync(OUT_DIR, { recursive: true });

const progress = JSON.parse(readFileSync(path.join(MEGA, "download-progress.json"), "utf8"));
const uidPath = new Map();
for (const [uid, v] of Object.entries(progress.done || {})) {
  uidPath.set(uid.slice(0, 8), typeof v === "string" ? v : v.path);
}

// 输出名 → [uid8, 说明]
const ASSETS = {
  "school-desk-large": ["911c383e", "Urban Japanese School Desk Wooden Large (教师桌)"],
  "school-desk-small": ["f3c188a7", "Urban Japanese School Desk Wooden Worn 03 (学生课桌)"],
  "school-chair":      ["73487762", "Urban Japanese School Chair Wooden Old 02 (椅子)"],
};

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.encoder": MeshoptEncoder });
await Promise.all([MeshoptSimplifier.ready, MeshoptEncoder.ready]);
// Static deploy ships over a slow route: keep the props tiny. Meshopt compresses
// (and quantizes) geometry; runtime decode needs loader.setMeshoptDecoder.

for (const [name, [uid8, title]] of Object.entries(ASSETS)) {
  const src = uidPath.get(uid8);
  if (!src) { console.warn(`missing download for uid ${uid8} (${title}), skipped`); continue; }
  const doc = await io.read(src);
  const tris0 = doc.getRoot().listMeshes().reduce((n, m) => n + m.listPrimitives().reduce((a, p) => a + (p.getIndices()?.getCount() ?? 0) / 3, 0), 0);
  try {
    await doc.transform(
      weld(),
      ...(FAST ? [] : [simplify({ simplifier: MeshoptSimplifier, ratio: 0.45, error: 0.001 })]),
    );
  } catch (e) {
    console.warn(`simplify failed for ${name}: ${e.message}`);
  }
  await doc.transform(
    textureCompress({ encoder: sharp, targetFormat: "webp", quality: 78, resize: [512, 512] }),
    dedup(),
    prune(),
    meshopt({ encoder: MeshoptEncoder, level: "medium" }),
  );
  const out = path.join(OUT_DIR, `${name}.glb`);
  await io.write(out, doc);
  const tris1 = doc.getRoot().listMeshes().reduce((n, m) => n + m.listPrimitives().reduce((a, p) => a + (p.getIndices()?.getCount() ?? 0) / 3, 0), 0);
  const b = getBounds(doc.getRoot().listScenes()[0]);
  const size = b.max.map((v, i) => (v - b.min[i]).toFixed(3)).join(" x ");
  console.log(`${name}  ${title}\n  size ${size}  min ${b.min.map(v => v.toFixed(2))}  tris ${tris0 | 0}→${tris1 | 0}  ${(statSync(out).size / 1e6).toFixed(2)}MB -> ${out}`);
}
