import fs from "fs";
import * as THREE from "three";
import { addMateBetween, coincidentPlaneLockCount, type AssemblySnapshot } from "../src/Feudal3dAssembly.tsx";

const path = "C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json";
const src = JSON.parse(fs.readFileSync(path, "utf8")) as AssemblySnapshot;

const supportId = "斜滚筒台面600x1000-1/右滚筒支撑架1050-1";
const plateId = "斜滚筒W600xL1000XH750底座配合-1/680前后支撑h450-1/连接支架板-3";
const support = src.components.find(c => c.id === supportId);
const plate = src.components.find(c => c.id === plateId);
const table = src.components.find(c => c.id === "斜滚筒台面600x1000-1");
const base = src.components.find(c => c.id === "斜滚筒W600xL1000XH750底座配合-1");
if (!support || !plate || !table || !base) throw new Error("missing component");
console.log("table fixed", table.fixed, "base fixed", base.fixed, "support fixed", support.fixed, "plate fixed", plate.fixed);
console.log("locks on table", coincidentPlaneLockCount(src, table.id));
const cross = src.mates.filter(m => {
  if (m.scope || m.suppressed || m.type !== "swMateCOINCIDENT") return false;
  const ids = m.entities.map(e => e.componentId || "");
  const onTable = ids.some(id => id === table.id || id.startsWith(table.id + "/"));
  const outside = ids.some(id => id !== table.id && !id.startsWith(table.id + "/"));
  return onTable && outside;
});
console.log("cross", cross.map(m => `${m.name}: ${m.entities.map(e => (e.componentId || "(空)") + (src.components.find(c => c.id === e.componentId)?.fixed ? " FIX" : "")).join(" <> ")}`).join("\n"));
const partners = ["11齿26节-1", "斜滚筒-伺服电机固定底板1-1", "斜滚筒-伺服电机固定底板-1", "斜滚筒-无动力滚筒支撑板-1", "斜滚筒-无动力滚筒支撑板-2", "11齿26节-2"];
for (const id of partners) {
  const ms = src.mates.filter(m => !m.suppressed && m.entities.some(e => e.componentId === id));
  console.log("\nPARTNER", id, "fixed", src.components.find(c => c.id === id)?.fixed, "mates", ms.length);
  for (const m of ms) console.log(" ", m.name, m.type, m.entities.map(e => e.componentId || "(空)").join(" <> "));
}

// 报错里的世界平面：原点 mm、法向。求解用米。
const faceA = {
  componentId: supportId, bodyIndex: 0, faceId: 3504, kind: "plane" as const,
  parametersSI: [143.3 / 1000, -242.4 / 1000, 227.8 / 1000, -0.1, 0.1, -1],
};
const faceB = {
  componentId: plateId, bodyIndex: 0, faceId: 39, kind: "plane" as const,
  parametersSI: [59.2 / 1000, -475.2 / 1000, 280.1 / 1000, 0, 0, 1],
};
const nA = new THREE.Vector3(-0.1, 0.1, -1).normalize();
const nB = new THREE.Vector3(0, 0, 1);
console.log("angle deg", +(Math.acos(THREE.MathUtils.clamp(nA.dot(nB), -1, 1)) * 180 / Math.PI).toFixed(2));

const beforeTable = (table.transformSI ?? []).slice();
const beforeBase = (base.transformSI ?? []).slice();
try {
  const result = addMateBetween(src, supportId, plateId, "swMateCOINCIDENT", undefined, [faceA, faceB]);
  const afterTable = result.snapshot.components.find(c => c.id === table.id)!.transformSI ?? [];
  const afterBase = result.snapshot.components.find(c => c.id === base.id)!.transformSI ?? [];
  const moved = (a: number[], b: number[]) => a.some((v, i) => Math.abs(v - (b[i] ?? 0)) > 1e-9);
  console.log("OK moved", result.movedId);
  console.log("table moved", moved(beforeTable, afterTable), "base moved", moved(beforeBase, afterBase));
  const mate = result.snapshot.mates.find(m => m.name === result.mate.name && !m.scope);
  const planes = mate?.entities.map(e => e.parametersSI?.slice(3));
  console.log("stored normals", planes);
  const carried = ["11齿26节-1", "斜滚筒-伺服电机固定底板1-1", "斜滚筒-伺服电机固定底板-1", "斜滚筒-无动力滚筒支撑板-1", "斜滚筒-无动力滚筒支撑板-2", "11齿26节-2"];
  for (const id of carried) {
    const before = src.components.find(c => c.id === id)?.transformSI ?? [];
    const after = result.snapshot.components.find(c => c.id === id)?.transformSI ?? [];
    console.log(id, moved(before, after) ? "carried" : "stayed");
  }
  const out = process.argv.includes("--write") ? path : "";
  if (out) {
    fs.writeFileSync(out, JSON.stringify(result.snapshot));
    console.log("wrote", out, "bytes", fs.statSync(out).size);
  }
} catch (e) {
  console.log("FAIL", e instanceof Error ? e.message : String(e));
}
