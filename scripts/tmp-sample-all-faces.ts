// 批量采样装配体全部唯一零件面数据 → C:/my_data/feudal3d_projects/faces/<零件名>.json
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { pipeRequest } from "./sw-ai/pipeBridge.js";

const capture = JSON.parse(readFileSync("C:/my_data/feudal3d_projects/tmp-full-assembly-capture.json", "utf8"));
const dir = "C:/my_data/feudal3d_projects/faces";
mkdirSync(dir, { recursive: true });

const keys = Object.keys(capture.parts);
console.log(`待采样 ${keys.length} 个零件`);
for (const [i, key] of keys.entries()) {
  const docPath = key.split("|")[0];
  const name = docPath.split(/[\\/]/).pop()!.replace(/\.sldprt$/i, "");
  const outFile = `${dir}/${name}.json`;
  if (existsSync(outFile)) { console.log(`[${i + 1}/${keys.length}] 已有，跳过 ${name}`); continue; }
  try {
    const r = (await pipeRequest({ action: "sample_part_face_point_cloud", documentPath: docPath })) as any;
    const rows = r.partFaceCloudRows ?? [];
    writeFileSync(outFile, JSON.stringify({ partName: name, partPath: docPath, rows }));
    console.log(`[${i + 1}/${keys.length}] ${name}: ${rows.length} 面`);
  } catch (e) {
    console.log(`[${i + 1}/${keys.length}] ${name} 失败: ${e}`);
  }
}
console.log("done");
