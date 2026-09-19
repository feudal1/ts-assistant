import { writeFileSync } from "node:fs";
import { pipeRequest } from "./sw-ai/pipeBridge.js";
const r = (await pipeRequest({ action: "sample_part_face_point_cloud", documentPath: "C:/工作/流水线全部打包/流水线全部打包/40x60x288方管4.SLDPRT" })) as any;
console.log("top keys:", Object.keys(r));
const rows = r.partFaceCloudRows ?? [];
console.log("rows:", rows.length, "keys:", rows[0] ? Object.keys(rows[0]).join(",") : "-");
writeFileSync("C:/my_data/feudal3d_projects/tmp-face-40x60x288方管4.json", JSON.stringify(r));
console.log("saved, resolvedPartPath:", r.resolvedPartPath);
