import { readFileSync, writeFileSync } from "node:fs";

const name = "斜滚筒链条护板1050-改直";
const projectPath = "C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json";
const project = JSON.parse(readFileSync(projectPath, "utf8"));
const key = Object.keys(project.parts).find((k) => k.includes(name + ".SLDPRT"))!;
const sheet = project.parts[key].sheet;
const doc = {
  v: 1,
  savedAt: Date.now(),
  workspace: "sheet",
  partName: name,
  thickness: sheet.thickness,
  kFactor: sheet.kFactor,
  bendAngle: 90,
  flangeLength: 42,
  innerRadius: 0.1,
  sheetFlat: false,
  dir: sheet.dir,
  sheet,
};
writeFileSync(`C:/my_data/feudal3d_projects/${name}.f3d.json`, JSON.stringify(doc, null, 2));
console.log("standalone doc written");

const put = await fetch("http://127.0.0.1:5173/api/feudal3d-document", {
  method: "PUT",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(doc),
});
console.log("put document:", put.status, (await put.text()).slice(0, 200));
const cmd = await fetch("http://127.0.0.1:5173/api/feudal3d-view", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ command: "reloadLast" }),
});
console.log("reloadLast:", cmd.status, (await cmd.text()).slice(0, 200));

const asm = await fetch("http://127.0.0.1:5173/api/feudal3d-assembly-open", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ snapshot: project }),
});
console.log("assembly-open:", asm.status, (await asm.text()).slice(0, 200));
