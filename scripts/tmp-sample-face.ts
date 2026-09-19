// 采样单个零件面数据（调试用）：npx tsx scripts/tmp-sample-face.ts <零件路径>
import { writeFileSync } from "node:fs";
import { pipeRequest } from "./sw-ai/pipeBridge.js";

const docPath = process.argv[2] ?? "C:/工作/流水线全部打包/流水线全部打包/40x60x288方管4.SLDPRT";
const r = (await pipeRequest({ action: "sample_part_face_point_cloud", documentPath: docPath })) as any;
console.log("success:", r.success, r.message ?? "");
const d = r.data ?? {};
const rows = d.partFaceCloudRows ?? d.rows ?? [];
console.log("rows:", rows.length, "keys:", rows[0] ? Object.keys(rows[0]).join(",") : "-");
const out = `C:/my_data/feudal3d_projects/tmp-face-${docPath.split("/").pop()?.replace(/\.sldprt$/i, "")}.json`;
writeFileSync(out, JSON.stringify(d));
console.log("saved:", out);
