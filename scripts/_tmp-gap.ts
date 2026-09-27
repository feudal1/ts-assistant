import fs from "fs";
import * as THREE from "three";
import { buildSheetGeometry, sheetSpecToSheetPart } from "../src/feudal3dSheet";
import { prepareCadDisplay, mateFacesOf } from "../src/feudal3dFaces";
import { worldMatrix } from "../src/feudal3dNative";

const j = JSON.parse(fs.readFileSync("C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json", "utf8"));
const ids = [
  "斜滚筒台面600x1000-1/右滚筒支撑架1050-1",
  "斜滚筒台面600x1000-1/左滚筒支撑架1050-1",
  "斜滚筒台面600x1000-1/754连接梁-1",
  "斜滚筒W600xL1000XH750底座配合-1/680前后支撑h450-带洞-1/连接支架板-3",
  "斜滚筒W600xL1000XH750底座配合-1/680前后支撑h450-1/连接支架板-3",
  "斜滚筒W600xL1000XH750底座配合-1/680前后支撑h450-带洞-1/连接支架板-1",
  "斜滚筒W600xL1000XH750底座配合-1/680前后支撑h450-1/连接支架板-1",
];
const cache = new Map<string, THREE.BufferGeometry>();
function geoOf(comp: { path: string; configuration: string }) {
  const key = `${comp.path}|${comp.configuration}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const part = j.parts[key];
  const geo = prepareCadDisplay(buildSheetGeometry(sheetSpecToSheetPart(part.sheet)).geometry);
  cache.set(key, geo);
  return geo;
}
function boxOf(id: string) {
  const comp = j.components.find((c: { id: string }) => c.id === id);
  const geo = geoOf(comp);
  const M = worldMatrix(comp.transformSI);
  const pos = geo.getAttribute("position");
  const v = new THREE.Vector3();
  const box = new THREE.Box3();
  for (let i = 0; i < pos.count; i++) box.expandByPoint(v.fromBufferAttribute(pos, i).applyMatrix4(M));
  return box;
}
for (const id of ids) {
  const b = boxOf(id);
  console.log(id.split("/").slice(-2).join("/"), "z", +b.min.z.toFixed(1), "..", +b.max.z.toFixed(1), "y", +b.min.y.toFixed(0), "..", +b.max.y.toFixed(0));
}
const support = "斜滚筒台面600x1000-1/右滚筒支撑架1050-1";
const comp = j.components.find((c: { id: string }) => c.id === support);
const geo = geoOf(comp);
const grouped = mateFacesOf(geo)!;
const M = worldMatrix(comp.transformSI);
const pos = geo.getAttribute("position");
const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
const tris = grouped.faceTris.get(3504)!;
const nAcc = new THREE.Vector3(), pAcc = new THREE.Vector3();
const fb = new THREE.Box3();
for (const t of tris) {
  a.fromBufferAttribute(pos, t * 3).applyMatrix4(M);
  b.fromBufferAttribute(pos, t * 3 + 1).applyMatrix4(M);
  c.fromBufferAttribute(pos, t * 3 + 2).applyMatrix4(M);
  nAcc.add(b.clone().sub(a).cross(c.clone().sub(a)));
  pAcc.add(a).add(b).add(c);
  fb.expandByPoint(a); fb.expandByPoint(b); fb.expandByPoint(c);
}
console.log("face3504 n", nAcc.normalize().toArray().map(n => +n.toFixed(3)), "centroid z", +(pAcc.z / (tris.length * 3)).toFixed(1), "box z", +fb.min.z.toFixed(1), +fb.max.z.toFixed(1));
