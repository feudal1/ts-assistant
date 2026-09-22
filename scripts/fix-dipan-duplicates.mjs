// 隐藏顶层近重叠的残留实例(台面子装配内的才是配合闭环的功能件):
//   斜滚筒-伺服电机固定底板-1 / 斜滚筒-伺服电机固定底板1-1 / 斜滚筒-无动力滚筒支撑板-1
// 保留 斜滚筒-无动力滚筒支撑板-2(远端独立位,无台面内对应件)
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";

const PROJECT = "C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json";
const doc = JSON.parse(readFileSync(PROJECT, "utf8"));

const hideIds = new Set([
  "斜滚筒-伺服电机固定底板-1",
  "斜滚筒-伺服电机固定底板1-1",
  "斜滚筒-无动力滚筒支撑板-1",
]);
let changed = 0;
for (const c of doc.components) {
  if (hideIds.has(c.id) && c.parentId === "") {
    if (!c.hidden) { c.hidden = true; changed++; }
    console.log("隐藏:", c.id, "原平移:", c.transformSI.slice(9, 12).map(v => +(v * 1000).toFixed(1)).join(", "));
  }
}
// 台面内的对应件确认保持可见
for (const c of doc.components) {
  if (c.parentId === "斜滚筒台面600x1000-1" && (c.id.includes("伺服电机固定底板") || c.id.includes("无动力滚筒支撑板"))) {
    console.log("保留可见:", c.id, "hidden=" + c.hidden);
  }
}
if (!changed) { console.log("无变更(可能已隐藏)"); process.exit(0); }
const bak = PROJECT.replace(/\.f3d\.json$/, `.f3d.json.bak-dedup-dipan-${Date.now()}`);
copyFileSync(PROJECT, bak);
console.log("备份:", bak);
writeFileSync(PROJECT, JSON.stringify(doc), "utf8");
console.log("已写入,隐藏", changed, "个顶层实例");
