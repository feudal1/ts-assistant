import { pipeRequest } from "./sw-ai/pipeBridge.js";
import { writeFileSync } from "node:fs";
try {
  const r = (await pipeRequest({ action: "sample_part_face_point_cloud", documentPath: "C:/工作/流水线全部打包/流水线全部打包/11齿26节.SLDPRT" })) as any;
  const rows = r.partFaceCloudRows ?? [];
  console.log("success:", r.success, "message:", r.message, "rows:", rows.length, "bodies:", new Set(rows.map((x: any) => x.bodyName)).size);
  if (rows.length) writeFileSync("C:/my_data/feudal3d_projects/faces/11齿26节.json", JSON.stringify({ partName: "11齿26节", partPath: r.resolvedPartPath ?? "", rows }));
} catch (e) {
  console.log("ERR:", String(e).slice(0, 500));
}
