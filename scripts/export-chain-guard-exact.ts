import { writeFileSync, existsSync, unlinkSync, mkdirSync } from "node:fs";
import { pipeRequest } from "./sw-ai/pipeBridge.js";

const bs = String.fromCharCode(92);
const outDir = ["C:", "code", "code", "_tmp_sw_test", "sheet-probe"].join("/");
mkdirSync(outDir, { recursive: true });
const dest = (name: string) => outDir + "/" + name;
const partPath = ["C:", "工作", "流水线全部打包", "流水线全部打包", "斜滚筒链条护板1050-改直.SLDPRT"]
  .join("/")
  .split("/")
  .join(bs);

console.log("partPath:", partPath, "exists:", existsSync(partPath.replaceAll(bs, "/")));

const open: any = await pipeRequest({ action: "open_document", documentPath: partPath, _clientTimeoutMs: 180000 });
writeFileSync(dest("chain-guard-open.json"), JSON.stringify(open, null, 2));
console.log("open:", JSON.stringify(open).slice(0, 600));

const active: any = await pipeRequest({ action: "get_active_document_path" });
console.log("active:", JSON.stringify(active).slice(0, 500));

const shot: any = await pipeRequest({
  action: "capture_active_view",
  destinationPath: dest("chain-guard-sw-part.png"),
});
console.log("shot:", String(shot.message || "").slice(0, 300));

const stepPath = dest("chain-guard-exact.step");
if (existsSync(stepPath)) unlinkSync(stepPath);
const r: any = await pipeRequest({
  action: "export_feudal3d_exact_part",
  documentPath: partPath,
  destinationPath: stepPath,
  _clientTimeoutMs: 180000,
});
writeFileSync(dest("chain-guard-exact.json"), JSON.stringify(r, null, 2));
const d = r.data || {};
console.log("export success:", r.success, "msg:", String(r.message || "").slice(0, 400));
console.log(
  "volume:",
  d.volumeMm3 ?? d.sourceVolumeMm3 ?? d.volume,
  "features:",
  (d.features || d.featureTree || []).length,
  "step:",
  d.stepPath ?? d.destinationPath,
);
