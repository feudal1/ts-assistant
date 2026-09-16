import { pipeRequest } from "./sw-ai/pipeBridge.js";
import * as fs from "node:fs";

const r = await pipeRequest({
  action: "capture_feudal3d_assembly",
  _wf: { num: 0, step: "st-capture", note: "capture assembly for feudal3d replication" },
});

const out: any = { success: r.success, message: r.message };
if (r.data) {
  const d = r.data as any;
  out.componentCount = (d.components || []).length;
  out.mateCount = (d.mates || []).length;
  out.partCount = Object.keys(d.parts || {}).length;
  out.warnings = (d.warnings || []).slice(0, 20);
  out.snapshotPath = d.snapshotPath;
  // Save full data
  fs.writeFileSync("E:/code/code/scripts/tmp-feudal3d-assembly.json", JSON.stringify(d, null, 2));
}
console.log(JSON.stringify(out, null, 2));