import { readFileSync } from "node:fs";
const doc = JSON.parse(readFileSync("C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json", "utf8"));
const key = Object.keys(doc.parts).find((k) => k.includes("斜滚筒-无动力滚筒支撑板.SLDPRT"))!;
const sheet = doc.parts[key].sheet;
const payload = {
  v: 1,
  savedAt: Date.now(),
  workspace: "sheet",
  partName: "斜滚筒-无动力滚筒支撑板",
  thickness: sheet.thickness,
  kFactor: sheet.kFactor,
  bendAngle: 90,
  flangeLength: 34.25,
  innerRadius: 1,
  sheetFlat: false,
  dir: sheet.dir,
  sheet,
};
const put = await fetch("http://127.0.0.1:5173/api/feudal3d-document", {
  method: "PUT",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(payload),
});
console.log("put:", put.status, (await put.text()).slice(0, 120));
const cmd = await fetch("http://127.0.0.1:5173/api/feudal3d-view", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ command: "reloadLast" }),
});
console.log("cmd:", cmd.status, (await cmd.text()).slice(0, 120));
