import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { swBridgeRequest } from "./swMcpClient";
import type { ReverseCut, ReverseFeature, ReverseReport } from "./feudal3dReverse";
import type { Feudal3dLoadSpec } from "./feudal3dEngine";
import { bodyGeometry, copyNativeBody, matrixToTransformSI, reconstructBody, worldMatrix, type NativeBody, type SourceMesh } from "./feudal3dNative";
import { groupCoplanarFaces, mateFacesOf, prepareCadDisplay, type CadSurface } from "./feudal3dFaces";
import { buildSheetGeometry, sheetSpecToSheetPart, type Feudal3dSheetSpec } from "./feudal3dSheet";
import { copyFeudal3dText, feudal3dPartNameOf } from "./feudal3dLog";
import { getElectronApi } from "./electronApi";
import { getFeudal3dProjectFilePath, noteFeudal3dFileStat, rememberFeudal3dProjectFileFromInput, setFeudal3dProjectFilePath, writeFeudal3dProjectJson } from "./feudal3dProjectFile";
import { getInstanceId } from "./instanceScope";
import {cardStyle,hintChipStyle,miniBtnStyle,miniDangerBtnStyle,miniPrimaryBtnStyle,msgStyle,titleStyle,treeItemNameStyle,treeItemSelectedStyle,treeItemStyle,treeItemTypeStyle,treeListStyle,treePanelStyle,treeTabBtnStyle,treeTabRowStyle} from "./feudal3dPanelStyles";

type Component = { id: string; parentId: string; name: string; path: string; configuration: string; assembly: boolean; suppressed: boolean; hidden: boolean; fixed: boolean; transformSI?: number[] };
type MateEntity = { componentId: string; type: string; parametersSI?: number[]; persistentReference?: string; reportedType?: number; surfaceType?: number };
type Mate = { id: string; scope: string; name: string; type: string; alignment: string; suppressed: boolean; dimensionSI?: number; entities: MateEntity[] };
type MateFacePick = { componentId: string; bodyIndex: number; faceId: number; kind: CadSurface["kind"]; parametersSI: number[] };
type PartRow = { bodies?: number; mesh?: SourceMesh; bodyMeshes?:SourceMesh[]; nativeBodies?:NativeBody[]; sheet?: Feudal3dSheetSpec; cylinders?: { axisM: number[]; centerM: number[]; rMm: number; lenMm: number }[] };
export type AssemblySnapshot = {
  format: "feudal3d-assembly-2";
  name: string; sourcePath: string; configuration: string; capturedAt: string;
  components: Component[]; mates: Mate[]; warnings: string[];
  parts: Record<string, PartRow>;
};
export type Feudal3dPartHandoff = { name: string; features: Feudal3dLoadSpec[]; nativeBodies?:NativeBody[]; sheet?:Feudal3dSheetSpec; partKey?:string; sourcePath?:string; capturedAt?:string };

function validate(value: unknown): AssemblySnapshot {
  const s = value as AssemblySnapshot;
  if (s?.format !== "feudal3d-assembly-2" || typeof s.parts !== "object" || !Array.isArray(s.components) || !Array.isArray(s.mates)) throw new Error("不是 Feudal3D 项目文件（v2）");
  const ids = new Set(s.components.map(c => c.id));
  if (ids.size !== s.components.length || s.components.some(c => c.parentId && !ids.has(c.parentId))) throw new Error("装配层级不完整或组件编号重复");
  for (const c of s.components) {
    const seen = new Set<string>(); let next: Component | undefined = c;
    while (next) { if (seen.has(next.id)) throw new Error("装配层级存在循环"); seen.add(next.id); next = s.components.find(x => x.id === next!.parentId); }
  }
  return s;
}

const IDENTITY_SI = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];

function emptySnapshot(): AssemblySnapshot {
  return { format: "feudal3d-assembly-2", name: "未命名项目", sourcePath: "feudal3d://local", configuration: "默认", capturedAt: new Date().toISOString(), components: [], mates: [], warnings: [], parts: {} };
}

function downloadJson(filename: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
  const a = document.createElement("a"); a.href = url; a.download = filename; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function uniqueComponentId(name: string, components: Component[]): string {
  const stem = name.replace(/-\d+$/, "") || "零件";
  let n = 1; const ids = new Set(components.map(c => c.id));
  while (ids.has(`${stem}-${n}`)) n++;
  return `${stem}-${n}`;
}

function uniqueOrdinaryPath(name: string, parts: Record<string, PartRow>, configuration = "默认"): string {
  const stem = name.replace(/[\\/:*?"<>|]+/g, "-").trim() || "零件";
  let path = `feudal3d:${stem}`, n = 2;
  while (parts[`${path}|${configuration}`]) path = `feudal3d:${stem}-${n++}`;
  return path;
}

function addOrdinaryComponent(s: AssemblySnapshot, name: string, nativeBodies: NativeBody[]): { snapshot: AssemblySnapshot; component: Component } {
  const configuration = "默认";
  const path = uniqueOrdinaryPath(name, s.parts, configuration);
  const id = uniqueComponentId(name, s.components);
  const component: Component = { id, parentId: "", name: id, path, configuration, assembly: false, suppressed: false, hidden: false, fixed: s.components.length === 0, transformSI: IDENTITY_SI.slice() };
  return { snapshot: { ...s, name: s.name || "未命名项目", parts: { ...s.parts, [`${path}|${configuration}`]: { nativeBodies: nativeBodies.map(copyNativeBody) } }, components: [...s.components, component] }, component };
}

function addOrdinaryInstance(s: AssemblySnapshot, source: Component): { snapshot: AssemblySnapshot; component: Component } {
  const stem = source.name.replace(/-\d+$/, "") || source.name;
  const id = uniqueComponentId(stem, s.components);
  const transformSI = (source.transformSI ?? IDENTITY_SI).slice();
  transformSI[9] = (Number(transformSI[9]) || 0) + 0.05;
  const component: Component = { ...source, id, name: id, parentId: "", fixed: false, suppressed: false, hidden: false, transformSI };
  return { snapshot: { ...s, components: [...s.components, component] }, component };
}

const MATE_TYPE_OPTIONS: { label: string; type: string; aliases: string[] }[] = [
  { label: "重合", type: "swMateCOINCIDENT", aliases: ["coinc", "coincident"] },
  { label: "同心", type: "swMateCONCENTRIC", aliases: ["conc", "concentric"] },
  { label: "相切", type: "swMateTANGENT", aliases: ["tang", "tangent"] },
  { label: "平行", type: "swMatePARALLEL", aliases: ["para", "parallel"] },
  { label: "垂直", type: "swMatePERPENDICULAR", aliases: ["perp", "perpendicular"] },
  { label: "距离", type: "swMateDISTANCE", aliases: ["dist", "distance"] },
];

function uniqueMateName(label: string, mates: Mate[]): string {
  const names = new Set(mates.map(m => m.name));
  let n = 1;
  while (names.has(`${label}${n}`)) n++;
  return `${label}${n}`;
}

function mateEntityFromFace(pick: MateFacePick): MateEntity {
  return {
    componentId: pick.componentId,
    type: "face",
    reportedType: 2,
    surfaceType: pick.kind === "plane" ? 4001 : pick.kind === "cylinder" ? 4002 : undefined,
    parametersSI: pick.parametersSI,
  };
}

function planeFromParams(p: number[]): { origin: THREE.Vector3; normal: THREE.Vector3 } {
  if (p.length < 6) throw new Error("平面参数不完整");
  const origin = new THREE.Vector3(p[0] * 1000, p[1] * 1000, p[2] * 1000);
  const normal = new THREE.Vector3(p[3], p[4], p[5]);
  if (normal.lengthSq() < 1e-12) throw new Error("平面法向无效");
  return { origin, normal: normal.normalize() };
}

function ancestorsOf(s: AssemblySnapshot, id: string): Component[] {
  const byId = new Map(s.components.map(c => [c.id, c]));
  const chain: Component[] = [];
  const seen = new Set<string>();
  let cur = byId.get(id);
  while (cur) {
    if (seen.has(cur.id)) throw new Error("装配层级存在循环");
    seen.add(cur.id);
    chain.push(cur);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return chain;
}

/** 相对另一侧，应作为刚体移动的节点：两边公共祖先之下、靠近根的那一支（子装配则整组移动） */
export function rigidMoveRoot(s: AssemblySnapshot, id: string, otherId: string): string {
  const chain = ancestorsOf(s, id);
  if (!chain.length) throw new Error("配合零件不存在");
  const other = new Set(ancestorsOf(s, otherId).map(c => c.id));
  const unique = chain.filter(c => !other.has(c.id));
  if (!unique.length) throw new Error("不能把零件配合到自己的上级装配");
  return unique[unique.length - 1].id;
}

export function applyWorldDelta(s: AssemblySnapshot, id: string, delta: THREE.Matrix4): AssemblySnapshot {
  const descendants = new Set<string>([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const c of s.components) if (c.parentId && descendants.has(c.parentId) && !descendants.has(c.id)) { descendants.add(c.id); grew = true; }
  }
  return {
    ...s,
    components: s.components.map(c => {
      if (!descendants.has(c.id)) return c;
      // transformSI 一律存世界位姿（与 SW 读取一致）；显示时再对父件求局部矩阵
      return { ...c, transformSI: matrixToTransformSI(delta.clone().multiply(worldMatrix(c.transformSI))) };
    }),
  };
}

function coincidentDelta(from: { origin: THREE.Vector3; normal: THREE.Vector3 }, to: { origin: THREE.Vector3; normal: THREE.Vector3 }): THREE.Matrix4 {
  const fromN = from.normal.clone().normalize();
  const toN = to.normal.clone().normalize();
  const targetN = toN.clone().negate();
  const q = new THREE.Quaternion().setFromUnitVectors(fromN, targetN);
  const rot = new THREE.Matrix4()
    .makeTranslation(from.origin.x, from.origin.y, from.origin.z)
    .multiply(new THREE.Matrix4().makeRotationFromQuaternion(q))
    .multiply(new THREE.Matrix4().makeTranslation(-from.origin.x, -from.origin.y, -from.origin.z));
  const n = fromN.clone().applyQuaternion(q).normalize();
  const dist = n.dot(from.origin.clone().sub(to.origin));
  return new THREE.Matrix4().makeTranslation(-n.x * dist, -n.y * dist, -n.z * dist).multiply(rot);
}

function movableOf(s: AssemblySnapshot, aId: string, bId: string): string {
  const aRoot = s.components.find(c => c.id === rigidMoveRoot(s, aId, bId));
  const bRoot = s.components.find(c => c.id === rigidMoveRoot(s, bId, aId));
  if (!aRoot || !bRoot) throw new Error("配合零件不存在");
  if (aRoot.fixed && bRoot.fixed) throw new Error("两个装配体都已固定，无法移动");
  if (aRoot.fixed) return bRoot.id;
  if (bRoot.fixed) return aRoot.id;
  return bRoot.id;
}

function applyCoincidentFaces(s: AssemblySnapshot, faces: [MateFacePick, MateFacePick]): AssemblySnapshot {
  const moveId = movableOf(s, faces[0].componentId, faces[1].componentId);
  const movingIsFirst = ancestorsOf(s, faces[0].componentId).some(c => c.id === moveId);
  const moving = movingIsFirst ? faces[0] : faces[1];
  const stationary = moving === faces[0] ? faces[1] : faces[0];
  if (moving.kind !== "plane" || stationary.kind !== "plane") throw new Error("重合配合需要两个平面");
  return applyWorldDelta(s, moveId, coincidentDelta(planeFromParams(moving.parametersSI), planeFromParams(stationary.parametersSI)));
}

/** 新建配合；重合且带两个平面时，把未固定装配体作为整体贴到固定面（对齐法向并沿法向贴合） */
export function addMateBetween(s: AssemblySnapshot, aId: string, bId: string, type: string, dimensionSI?: number, faces?: [MateFacePick, MateFacePick]): { snapshot: AssemblySnapshot; mate: Mate; movedId?: string } {
  const a = s.components.find(c => c.id === aId);
  const b = s.components.find(c => c.id === bId);
  if (!a || !b) throw new Error("配合零件不存在");
  if (a.id === b.id) throw new Error("不能把零件配合到自己");
  if (a.assembly || b.assembly) throw new Error("请选择零件，不要选子装配");
  const opt = MATE_TYPE_OPTIONS.find(o => o.type === type) ?? MATE_TYPE_OPTIONS[0];
  const name = uniqueMateName(opt.label, s.mates);
  const scope = a.parentId && a.parentId === b.parentId ? a.parentId : "";
  const mate: Mate = {
    id: `${scope}/@mate/${name}`,
    scope,
    name,
    type: opt.type,
    alignment: "swMateAlignALIGNED",
    suppressed: false,
    ...(dimensionSI != null && Number.isFinite(dimensionSI) ? { dimensionSI } : {}),
    entities: faces
      ? [mateEntityFromFace(faces[0]), mateEntityFromFace(faces[1])]
      : [
          { componentId: a.id, type: "reference" },
          { componentId: b.id, type: "reference" },
        ],
  };
  let snapshot: AssemblySnapshot = { ...s, mates: [...s.mates, mate] };
  let movedId: string | undefined;
  if (opt.type === "swMateCOINCIDENT" && faces) {
    movedId = movableOf(snapshot, faces[0].componentId, faces[1].componentId);
    snapshot = applyCoincidentFaces(snapshot, faces);
  }
  return { snapshot, mate, movedId };
}

/** 删除一条配合记录；零件当前位置保持不变（可用还原上一步撤消） */
export function removeMate(s: AssemblySnapshot, mateId: string): { snapshot: AssemblySnapshot; mate: Mate } {
  const mate = s.mates.find(m => m.id === mateId);
  if (!mate) throw new Error("配合不存在");
  return { snapshot: { ...s, mates: s.mates.filter(m => m.id !== mateId) }, mate };
}

/** 删除组件（子装配连整棵子树）与引用它的配合；再无实例引用的零件数据一并清除 */
export function removeComponentTree(s: AssemblySnapshot, id: string): { snapshot: AssemblySnapshot; removedIds: string[]; orphanPartKeys: string[]; removedMates: number } {
  const doomed = new Set<string>([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const c of s.components) if (c.parentId && doomed.has(c.parentId) && !doomed.has(c.id)) { doomed.add(c.id); grew = true; }
  }
  const gone = (cid: string) => doomed.has(cid) || [...doomed].some(d => cid.startsWith(d + "/"));
  const components = s.components.filter(c => !doomed.has(c.id));
  const mates = s.mates.filter(m => !gone(m.scope) && !m.entities.some(e => gone(e.componentId)));
  const usedKeys = new Set(components.map(docKeyOf));
  const orphanPartKeys = new Set<string>();
  for (const c of s.components) if (doomed.has(c.id) && !c.assembly) { const k = docKeyOf(c); if (!usedKeys.has(k)) orphanPartKeys.add(k); }
  const parts = Object.fromEntries(Object.entries(s.parts).filter(([k]) => !orphanPartKeys.has(k)));
  return { snapshot: { ...s, components, mates, parts }, removedIds: [...doomed], orphanPartKeys: [...orphanPartKeys], removedMates: s.mates.length - mates.length };
}

function database(): Promise<IDBDatabase> { return new Promise((resolve, reject) => { const r = indexedDB.open("feudal3d-assembly", 1); r.onupgradeneeded = () => r.result.createObjectStore("models"); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); }

function isAssemblySnapshot(v: unknown): v is AssemblySnapshot {
  return !!v && typeof v === "object" && (v as AssemblySnapshot).format === "feudal3d-assembly-2";
}

function readAllModels(db: IDBDatabase): Promise<{ key: IDBValidKey; value: unknown }[]> {
  return new Promise((resolve, reject) => {
    const out: { key: IDBValidKey; value: unknown }[] = [];
    const req = db.transaction("models", "readonly").objectStore("models").openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) { out.push({ key: cursor.key, value: cursor.value }); cursor.continue(); }
      else resolve(out);
    };
    req.onerror = () => reject(req.error);
  });
}

function writeModels(db: IDBDatabase, rows: { key: IDBValidKey; value: unknown }[], deletes: IDBValidKey[] = []): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = db.transaction("models", "readwrite");
    const store = t.objectStore("models");
    for (const row of rows) store.put(row.value, row.key);
    for (const key of deletes) store.delete(key);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

const REGISTRY_KEEP = 5;

async function pruneRegistries(db: IDBDatabase): Promise<void> {
  const rows = await readAllModels(db);
  const regs = rows.flatMap((row) => {
    if (typeof row.key !== "string" || !row.key.startsWith("registry:")) return [];
    const savedAt = (row.value as { savedAt?: number } | null)?.savedAt;
    return [{ key: row.key, savedAt: typeof savedAt === "number" ? savedAt : 0 }];
  });
  regs.sort((a, b) => b.savedAt - a.savedAt);
  const drop = regs.slice(REGISTRY_KEEP);
  if (!drop.length) return;
  const deletes: IDBValidKey[] = [];
  for (const r of drop) {
    deletes.push(r.key);
    deletes.push(`current:${r.key.slice("registry:".length)}`);
  }
  await writeModels(db, [], deletes);
}

/** 每个窗口/页签一个快照槽。新会话没有本槽时，用最近一次保存兜底，再否则迁移遗留的 current。 */
export async function save(s: AssemblySnapshot) {
  const db = await database();
  const id = getInstanceId();
  try {
    await writeModels(db, [
      { key: `current:${id}`, value: s },
      { key: `registry:${id}`, value: { savedAt: Date.now(), name: s.name ?? "" } },
    ]);
    await pruneRegistries(db);
  } finally { db.close(); }
}

export async function restore(): Promise<AssemblySnapshot | null> {
  const db = await database();
  const id = getInstanceId();
  try {
    const rows = await readAllModels(db);
    const byKey = new Map(rows.map((row) => [String(row.key), row.value]));
    const own = byKey.get(`current:${id}`);
    if (isAssemblySnapshot(own)) return validate(own);
    let bestInst = "";
    let bestAt = -1;
    for (const row of rows) {
      if (typeof row.key !== "string" || !row.key.startsWith("registry:")) continue;
      const at = (row.value as { savedAt?: number } | null)?.savedAt ?? 0;
      if (at > bestAt) { bestAt = at; bestInst = row.key.slice("registry:".length); }
    }
    if (bestInst) {
      const latest = byKey.get(`current:${bestInst}`);
      if (isAssemblySnapshot(latest)) return validate(latest);
    }
    const legacy = byKey.get("current");
    if (isAssemblySnapshot(legacy)) {
      const snap = validate(legacy);
      await writeModels(db, [
        { key: `current:${id}`, value: snap },
        { key: `registry:${id}`, value: { savedAt: Date.now(), name: snap.name ?? "" } },
      ]);
      return snap;
    }
    return null;
  } finally { db.close(); }
}

/** Disk .f3d.json is the project; IndexedDB is only a last-session fallback. */
export async function loadFromRememberedDisk(): Promise<AssemblySnapshot | null> {
  const api = getElectronApi();
  const p = getFeudal3dProjectFilePath();
  if (!p || !api?.readTextFile) return null;
  try {
    if (api.pathExists && !(await api.pathExists(p))) return null;
    const text = await api.readTextFile(p);
    await noteFeudal3dFileStat(p);
    return validate(JSON.parse(text));
  } catch {
    return null;
  }
}

export async function loadCurrentProject(): Promise<AssemblySnapshot | null> {
  const disk = await loadFromRememberedDisk();
  if (disk) {
    await save(disk);
    return disk;
  }
  return restore();
}

/** transformSI（米，3x4 按列 + 平移）→ mm 三维矩阵 */
function siToMatrix(transformSI: number[] | undefined): THREE.Matrix4 {
  return worldMatrix(transformSI);
}

type FittedPart = {
  nativeBodies?:NativeBody[];
  sheet?:Feudal3dSheetSpec;
  features: ReverseFeature[];
  cuts: ReverseCut[];
  report: ReverseReport | null;
  error?: string;
};

const bodyMat = new THREE.MeshStandardMaterial({ color: "#b9c6d4", roughness: 0.55, metalness: 0.15, side:THREE.DoubleSide });
const edgeMat = new THREE.LineBasicMaterial({ color: "#39404a" });
const cutMat = new THREE.MeshStandardMaterial({ color: "#e25822", transparent: true, opacity: 0.5, roughness: 0.4 });

function cadMesh(geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(prepareCadDisplay(geometry), material);
  const geo = mesh.geometry;
  if (!geo.getAttribute("color")) {
    const colors = new Float32Array(geo.getAttribute("position").count * 3);
    for (let i = 0; i < colors.length; i += 3) { colors[i] = 0.725; colors[i + 1] = 0.776; colors[i + 2] = 0.831; }
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  }
  (mesh.material as THREE.MeshStandardMaterial).vertexColors = true;
  const lines = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 24), edgeMat);
  lines.raycast = () => {};
  mesh.add(lines);
  return mesh;
}

function paintMeshFaces(mesh: THREE.Mesh, faces: number[], css: string) {
  const attr = mesh.geometry.getAttribute("color") as THREE.BufferAttribute | undefined;
  const grouped = mateFacesOf(mesh.geometry) ?? groupCoplanarFaces(mesh.geometry);
  if (!attr) return;
  const c = new THREE.Color(css);
  for (const faceId of faces) {
    const tris = grouped.faceTris.get(faceId);
    if (!tris) continue;
    for (const t of tris) for (let v = 0; v < 3; v++) {
      const i = t * 3 + v;
      attr.setXYZ(i, c.r, c.g, c.b);
    }
  }
  attr.needsUpdate = true;
}

function resetMeshColors(mesh: THREE.Mesh) {
  const attr = mesh.geometry.getAttribute("color") as THREE.BufferAttribute | undefined;
  if (!attr) return;
  for (let i = 0; i < attr.count; i++) attr.setXYZ(i, 0.725, 0.776, 0.831);
  attr.needsUpdate = true;
}

function worldFaceParams(mesh: THREE.Mesh, faceId: number, kind: CadSurface["kind"]): number[] {
  const grouped = mateFacesOf(mesh.geometry) ?? groupCoplanarFaces(mesh.geometry);
  const tris = grouped.faceTris.get(faceId);
  const pos = mesh.geometry.getAttribute("position");
  if (!tris?.length || !pos) return [];
  mesh.updateWorldMatrix(true, false);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const nAcc = new THREE.Vector3(), pAcc = new THREE.Vector3();
  for (const t of tris) {
    a.fromBufferAttribute(pos, t * 3).applyMatrix4(mesh.matrixWorld);
    b.fromBufferAttribute(pos, t * 3 + 1).applyMatrix4(mesh.matrixWorld);
    c.fromBufferAttribute(pos, t * 3 + 2).applyMatrix4(mesh.matrixWorld);
    nAcc.add(b.clone().sub(a).cross(c.clone().sub(a)));
    pAcc.add(a).add(b).add(c);
  }
  const n = nAcc.normalize();
  const origin = pAcc.multiplyScalar(1 / (tris.length * 3));
  if (kind === "cylinder") {
    const local = grouped.surfaces.get(faceId);
    if (local?.kind === "cylinder") {
      const axis = new THREE.Vector3(...local.axis).transformDirection(mesh.matrixWorld).normalize();
      const center = new THREE.Vector3(...local.origin).applyMatrix4(mesh.matrixWorld);
      return [...center.toArray().map(v => v / 1000), ...axis.toArray()];
    }
  }
  return [...origin.toArray().map(v => v / 1000), ...n.toArray()];
}

function hitMeshOf(obj: THREE.Object3D | undefined): THREE.Mesh | null {
  let o: THREE.Object3D | undefined = obj;
  while (o && !(o as THREE.Mesh).isMesh) o = o.parent ?? undefined;
  return o && (o as THREE.Mesh).isMesh ? o as THREE.Mesh : null;
}

function facePickFromHit(e: { object: THREE.Object3D; faceIndex?: number }): MateFacePick | null {
  const mesh = hitMeshOf(e.object);
  if (!mesh || e.faceIndex == null) return null;
  const componentId = String(mesh.userData.componentId || e.object.userData.componentId || "");
  if (!componentId) return null;
  const grouped = mateFacesOf(mesh.geometry) ?? groupCoplanarFaces(mesh.geometry);
  const faceId = grouped.triFace[e.faceIndex];
  if (faceId === undefined) return null;
  const surface = grouped.surfaces.get(faceId);
  const kind = surface?.kind ?? "curved";
  return { componentId, bodyIndex: Number(mesh.userData.bodyIndex ?? 0), faceId, kind, parametersSI: worldFaceParams(mesh, faceId, kind) };
}

/** feudal3d 特征 → 三维实体（盒 = BoxGeometry，圆柱 = CylinderGeometry；孔 = 半透明红标记） */
function buildPartGroup(fitted: FittedPart): THREE.Group {
  const g = new THREE.Group();
  g.userData.isPartInstance = true;
  if(fitted.sheet){g.add(cadMesh(buildSheetGeometry(sheetSpecToSheetPart(fitted.sheet)).geometry, bodyMat));return g;}
  if(fitted.nativeBodies){
    fitted.nativeBodies.forEach((body,bodyIndex)=>{
      try{
        const mesh=cadMesh(bodyGeometry(body),bodyMat);mesh.userData.bodyIndex=bodyIndex;g.add(mesh);
      }catch(e){console.warn("零件实体绘制失败",body.name,e);}
    });
    return g;
  }
  for (const f of fitted.features) {
    let mesh: THREE.Mesh;
    if (f.type === "box") {
      const size = new THREE.Vector3(f.max[0] - f.min[0], f.max[1] - f.min[1], f.max[2] - f.min[2]);
      if (size.x < 0.05 || size.y < 0.05 || size.z < 0.05) continue;
      mesh = cadMesh(new THREE.BoxGeometry(size.x, size.y, size.z), bodyMat);
      mesh.position.set((f.max[0] + f.min[0]) / 2, (f.max[1] + f.min[1]) / 2, (f.max[2] + f.min[2]) / 2);
    } else {
      if (f.depth < 0.05 || f.dia < 0.1) continue;
      mesh = cadMesh(new THREE.CylinderGeometry(f.dia / 2, f.dia / 2, f.depth, 24), bodyMat);
      const n = new THREE.Vector3(f.n[0], f.n[1], f.n[2]).normalize();
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
      mesh.position.set(f.o[0] + n.x * f.depth / 2, f.o[1] + n.y * f.depth / 2, f.o[2] + n.z * f.depth / 2);
    }
    mesh.userData.featureIndex = fitted.features.indexOf(f);
    g.add(mesh);
  }
  for (const cut of fitted.cuts) {
    if (cut.depth < 0.05 || cut.dia < 0.1) continue;
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(cut.dia / 2, cut.dia / 2, cut.depth, 20), cutMat);
    const n = new THREE.Vector3(cut.n[0], cut.n[1], cut.n[2]).normalize();
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
    mesh.position.set(cut.o[0] + n.x * cut.depth / 2, cut.o[1] + n.y * cut.depth / 2, cut.o[2] + n.z * cut.depth / 2);
    mesh.userData.isCut = true;
    g.add(mesh);
  }
  return g;
}

/** 装配视图默认正交投影（与建模页一致）；active 变 false 时还原 R3F 默认透视相机 */
function OrthoCamera({ active }: { active: boolean }) {
  const set = useThree(s => s.set);
  const fallback = useRef<THREE.PerspectiveCamera>(useThree(s => s.camera as THREE.PerspectiveCamera));
  const ortho = useRef<THREE.OrthographicCamera>();
  if (!ortho.current) ortho.current = new THREE.OrthographicCamera(-1, 1, 1, -1, -1e5, 1e5);
  useEffect(() => {
    if (!active) return;
    set({ camera: ortho.current! });
    return () => { set({ camera: fallback.current }); };
  }, [active, set]);
  return null;
}

type MoveDragState = {
  id: string;
  root: THREE.Group;
  node: THREE.Object3D;
  plane: THREE.Plane;
  start: THREE.Vector3;
  startLocal: THREE.Vector3;
  rotInv: THREE.Matrix4;
  delta: THREE.Vector3;
  onMove: (ev: PointerEvent) => void;
  onUp: () => void;
  onOtherDown: () => void;
};

function View({ root, fit, selected, hidden, isolated, facePicks, pickFaces, moveMode, canMove, onMoveCommit, onSelect, onPickFace }: { root: THREE.Group | null; fit: number; selected: string[]; hidden: Set<string>; isolated:string|null; facePicks?: MateFacePick[]; pickFaces?: boolean; moveMode?: boolean; canMove?: (id: string) => boolean; onMoveCommit?: (id: string, delta: THREE.Vector3) => Promise<boolean> | boolean | void; onSelect: (id: string) => void; onPickFace?: (face: MateFacePick | null, componentId: string) => void }) {
  const { camera, size, gl, scene } = useThree();
  const orbit = useRef<any>(null);
  const moveDrag = useRef<MoveDragState | null>(null);
  const moveModeRef = useRef(!!moveMode);
  moveModeRef.current = !!moveMode;
  const rootRef = useRef(root);
  rootRef.current = root;
  function endMoveDrag() {
    const d = moveDrag.current;
    if (!d) return;
    moveDrag.current = null;
    window.removeEventListener("pointermove", d.onMove);
    window.removeEventListener("pointerup", d.onUp);
    window.removeEventListener("pointercancel", d.onUp);
    window.removeEventListener("pointerdown", d.onOtherDown);
    gl.domElement.style.cursor = moveModeRef.current ? "move" : "";
    // 拖拽期间场景已重建（节点作废、视觉位移已丢弃）：放弃提交，避免数据与画面脱节
    if (rootRef.current !== d.root) return;
    if (d.delta.lengthSq() <= 1e-6) {
      d.node.position.copy(d.startLocal);
      d.node.updateMatrix();
      return;
    }
    // 提交失败（存不进快照）且节点仍停在本次拖拽终点时，撤回起点，保持画面与快照一致
    const done = onMoveCommit ? onMoveCommit(d.id, d.delta.clone()) : true;
    const expected = d.startLocal.clone().add(d.delta.clone().applyMatrix4(d.rotInv));
    void Promise.resolve(done).then(ok => {
      if (ok === false && d.node.position.distanceTo(expected) < 1e-6) { d.node.position.copy(d.startLocal); d.node.updateMatrix(); }
    });
  }
  /** 移动模式按下零件：沿正对相机的平面拖动 = 世界平移；相机完全不动（旋转已禁用） */
  function startMoveDrag(e: any) {
    if (!moveModeRef.current || e.button !== 0 || moveDrag.current) return;
    const componentId = String(e.object?.userData?.componentId || "");
    if (!componentId || !canMove?.(componentId)) return;
    const node = root?.getObjectByName(componentId);
    if (!node?.parent) return;
    e.stopPropagation();
    node.parent.updateWorldMatrix(true, false);
    const start = (e.point as THREE.Vector3).clone();
    const viewDir = camera.getWorldDirection(new THREE.Vector3());
    const st: MoveDragState = {
      id: componentId,
      root: root!,
      node,
      plane: new THREE.Plane().setFromNormalAndCoplanarPoint(viewDir, start),
      start,
      startLocal: node.position.clone(),
      rotInv: new THREE.Matrix4().extractRotation(node.parent.matrixWorld).invert(),
      delta: new THREE.Vector3(),
      onMove: () => {},
      onUp: () => {},
      onOtherDown: () => {},
    };
    st.onMove = (ev: PointerEvent) => {
      if (moveDrag.current !== st) return;
      const rect = gl.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(ndc, camera);
      const hit = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(st.plane, hit)) return;
      st.delta.copy(hit).sub(st.start);
      st.node.position.copy(st.startLocal).add(st.delta.clone().applyMatrix4(st.rotInv));
      st.node.updateMatrix();
    };
    st.onUp = () => { if (moveDrag.current === st) endMoveDrag(); };
    st.onOtherDown = () => { if (moveDrag.current === st) endMoveDrag(); }; // 第二根手指落下：先结束当前拖拽
    moveDrag.current = st;
    gl.domElement.style.cursor = "grabbing";
    window.addEventListener("pointermove", st.onMove);
    window.addEventListener("pointerup", st.onUp);
    window.addEventListener("pointercancel", st.onUp);
    window.addEventListener("pointerdown", st.onOtherDown);
  }
  // 退出移动模式（Esc / 按钮）或卸载时收尾；移动模式中残留的拖拽会随收尾一并提交
  useEffect(() => {
    endMoveDrag();
    gl.domElement.style.cursor = moveMode ? "move" : "";
    return () => { endMoveDrag(); gl.domElement.style.cursor = ""; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moveMode]);
  // 场景重建换了根节点：进行中的拖拽节点已作废，立即结束（收尾里会放弃提交）
  useEffect(() => {
    endMoveDrag();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root]);
  useEffect(() => {
    window.__feudal3dR3f = { renderOnce: () => gl.render(scene, camera) };
    return () => { if (window.__feudal3dR3f) delete window.__feudal3dR3f; };
  }, [gl, scene, camera]);
  const placed = useRef(false);
  const fitSeen = useRef(fit);
  const isoSeen = useRef(isolated);
  const camSeen = useRef(camera);
  const lookKept = useRef(new THREE.Vector3(-1, 1, -0.7).normalize());
  useEffect(() => {
    if (!root) return;
    root.updateMatrixWorld(true);
    const box = new THREE.Box3();
    root.traverse(o=>{if(o instanceof THREE.Mesh&&(!isolated||o.userData.componentId===isolated||o.userData.componentId?.startsWith(isolated+"/")))box.expandByObject(o);});
    if(box.isEmpty())return;
    const center = box.getCenter(new THREE.Vector3()); const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.01);
    const oc = camera as THREE.OrthographicCamera;
    const cam = camera as THREE.PerspectiveCamera;
    const userFit = fitSeen.current !== fit;
    const isoChanged = isoSeen.current !== isolated;
    const camSwapped = camSeen.current !== camera;
    fitSeen.current = fit;
    isoSeen.current = isolated;
    camSeen.current = camera;
    // 只有第一次、点「适应窗口」、隔离或切换投影才重摆相机；零件移动导致的场景重建不改视角
    const place = !placed.current || userFit || isoChanged || camSwapped;
    const look = (placed.current ? lookKept.current : new THREE.Vector3(-1, 1, -0.7)).clone().normalize();
    cam.up.set(0, 0, 1);
    if (oc.isOrthographicCamera) {
      oc.left = -size.width / 2; oc.right = size.width / 2; oc.top = size.height / 2; oc.bottom = -size.height / 2;
      if (!place) { oc.updateProjectionMatrix(); return; }
      oc.zoom = Math.min(size.width, size.height) / (radius * 2 * 1.12);
      const dist = radius * 4;
      oc.near = -dist * 2; oc.far = dist * 2;
      oc.position.copy(center).addScaledVector(look, -dist);
      oc.up.set(0, 0, 1);
      oc.lookAt(center); oc.updateProjectionMatrix(); orbit.current?.target.copy(center); orbit.current?.update();
      lookKept.current.copy(oc.getWorldDirection(new THREE.Vector3()));
      placed.current = true;
      return;
    }
    cam.aspect = size.width / size.height;
    if (!place) { cam.updateProjectionMatrix(); return; }
    const half = Math.min(cam.fov * Math.PI / 360, Math.atan(Math.tan(cam.fov * Math.PI / 360) * cam.aspect));
    cam.position.copy(center).addScaledVector(look, -(radius / Math.sin(half) * 1.12));
    cam.near = radius / 10000; cam.far = radius * 1000; cam.up.set(0, 0, 1); cam.updateProjectionMatrix(); cam.lookAt(center); orbit.current?.target.copy(center); orbit.current?.update();
    lookKept.current.copy(cam.getWorldDirection(new THREE.Vector3()));
    placed.current = true;
  }, [root, camera, size.width, size.height, fit,isolated]);
  useEffect(() => {
    if (!root) return;
    root.traverse(n => {
      if (n.userData.componentId === undefined) return;
      const id = n.userData.componentId as string;
      let visible = !isolated||id===isolated||id.startsWith(isolated+"/");
      for (const h of hidden) if (id === h || id.startsWith(h + "/")) { visible = false; break; }
      const active = selected.some(s => id === s || id.startsWith(s + "/"));
      const mesh = n as THREE.Mesh;
      if ((mesh as any).isMesh) {
        mesh.visible = visible;
        resetMeshColors(mesh);
        const faces = (facePicks ?? []).filter(p => p.componentId === id && p.bodyIndex === Number(mesh.userData.bodyIndex ?? 0)).map(p => p.faceId);
        if (faces.length) paintMeshFaces(mesh, faces, "#f59e0b");
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          if ("emissive" in material) {
            const glow = active && !faces.length && !pickFaces;
            (material as THREE.MeshStandardMaterial).emissive.set(glow ? "#bd6400" : "#000000");
            (material as THREE.MeshStandardMaterial).emissiveIntensity = glow ? .5 : 0;
          }
        }
      }
    });
  }, [root, selected, hidden,isolated, facePicks, pickFaces]);
  if (!root) return null;
  return <><primitive object={root} onPointerDown={startMoveDrag} onClick={(e: any) => {
    if (e.delta > 5) return;
    e.stopPropagation();
    const componentId = e.object.userData.componentId || "";
    if (pickFaces) onPickFace?.(facePickFromHit(e), componentId);
    else onSelect(componentId);
  }} /><OrbitControls ref={orbit} makeDefault enableRotate={!moveMode} /></>;
}

const compactBtn = { ...miniBtnStyle, padding: "2px 7px", fontSize: 11, borderRadius: 6 };
const compactPrimaryBtn = { ...miniPrimaryBtnStyle, padding: "2px 7px", fontSize: 11, borderRadius: 6 };
const compactDangerBtn = { ...miniDangerBtnStyle, padding: "2px 7px", fontSize: 11, borderRadius: 6 };

const docKeyOf = (c: Component) => `${c.path}|${c.configuration}`;

export default function Feudal3dAssembly({ onClose, onOpenPart, captureOnOpen=false, incomingSnapshot, onIncomingConsumed }: { onClose: () => void; onOpenPart?: (part: Feudal3dPartHandoff) => void; captureOnOpen?:boolean; incomingSnapshot?: unknown; onIncomingConsumed?: () => void }) {
  const [snapshot, setSnapshot] = useState<AssemblySnapshot | null>(null);
  const [root, setRoot] = useState<THREE.Group | null>(null);
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState("正在读取已保存的装配…");
  const [selected, setSelected] = useState(""); const [mateId, setMateId] = useState(""); const [hidden, setHidden] = useState(new Set<string>());
  const [fit, setFit] = useState(0); const [tab, setTab] = useState<"tree" | "mates">("tree"); const [query, setQuery] = useState("");
  const [mateDraft, setMateDraft] = useState<{ type: string; label: string; picks: string[]; faces: MateFacePick[]; dimensionMm?: number } | null>(null);
  const [persp, setPersp] = useState(false);
  const [isolated,setIsolated]=useState<string|null>(null);
  const [treeOpen,setTreeOpen]=useState(true);
  const fittedCache = useRef(new Map<string, FittedPart>());
  const poseOrig = useRef(new Map<string, { node: THREE.Object3D; pos: THREE.Vector3 }[]>());
  const [pose, setPose] = useState({ x: 0, y: 0, z: 0 });
  const [nameCopied, setNameCopied] = useState(false);
  const [projectFilePath, setProjectFilePath] = useState(() => getFeudal3dProjectFilePath());
  const [history, setHistory] = useState<AssemblySnapshot[]>([]);
  const snapshotRef = useRef<AssemblySnapshot | null>(null);
  const upload = useRef<HTMLInputElement>(null);
  const treeListRef = useRef<HTMLDivElement | null>(null);
  /** 移动模式刚写进快照的那份数据：场景节点已手动就位，snapshot 恰好是它时跳过重建（重建会把相机重置回默认视角） */
  const skipRebuildFor = useRef<AssemblySnapshot | null>(null);
  const [moveMode, setMoveMode] = useState(false);

  function rememberProjectPath(p: string) {
    const t = p.trim();
    if (!t) return;
    setFeudal3dProjectFilePath(t);
    setProjectFilePath(t);
  }
  useEffect(()=>()=>{root?.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();for(const m of Array.isArray(o.material)?o.material:[o.material])m.dispose();}});},[root]);
  useEffect(() => { snapshotRef.current = snapshot; }, [snapshot]);

  const initialCapture=useRef<Promise<AssemblySnapshot>|null>(null);
  useEffect(() => {
    let alive=true;
    if(captureOnOpen){setBusy(true);setMessage("正在读取当前 SolidWorks 模型的真实边界、装配层级和配合…");initialCapture.current??=readCurrent();}
    (captureOnOpen?initialCapture.current!:loadCurrentProject()).then(async s=>{if(!alive)return;if(s){await save(s);if(!alive)return;setSnapshot(s);setHidden(new Set(s.components.filter(c=>c.hidden).map(c=>c.id)));}setMessage(s?"已打开项目":"可新建普通模型，或打开 / 保存整个项目");}).catch(e=>{if(alive)setMessage(String(e));}).finally(()=>{if(alive)setBusy(false);});
    return()=>{alive=false;};
  },[captureOnOpen]);

  /** 反向拟合全部零件 → feudal3d 特征实体组装装配树（画出来，不依赖任何 SW 导出网格显示） */
  useEffect(() => {
    // 不在跳过时清标记：StrictMode 会把 effect 跑两遍，清掉后第二遍会重建并把相机拉回默认斜视
    if (snapshot && skipRebuildFor.current === snapshot) return;
    if (!snapshot) { setRoot(null); return; }
    let cancelled = false;
    setMessage(`正在用 Feudal3D 重建 ${Object.keys(snapshot.parts).length} 个零件…`);
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      try {
        fittedCache.current.clear();
        for (const [key, row] of Object.entries(snapshot.parts)) {
          try {
            if (row.sheet) fittedCache.current.set(key, { sheet: row.sheet, features: [], cuts: [], report: null });
            else if (row.nativeBodies) fittedCache.current.set(key, { nativeBodies: row.nativeBodies, features: [], cuts: [], report: null });
            else if (row.mesh) fittedCache.current.set(key, { nativeBodies: (row.bodyMeshes?.length ? row.bodyMeshes : [row.mesh]).map((m, i) => reconstructBody(m, `实体 ${i + 1}`)), features: [], cuts: [], report: null });
            else fittedCache.current.set(key, { features: [], cuts: [], report: null, error: "无网格素材" });
          } catch (e) {
            fittedCache.current.set(key, { features: [], cuts: [], report: null, error: String(e) });
          }
        }
        const sceneRoot = new THREE.Group();
        const templates = new Map<string,THREE.Group>();
        const nodeOf = new Map<string, THREE.Object3D>();
        const world = new Map(snapshot.components.map(c=>[c.id,siToMatrix(c.transformSI)]));
        for (const comp of snapshot.components) {
          const node = new THREE.Group();
          node.name = comp.id;
          node.userData.componentId=comp.id;
          node.visible=!comp.suppressed;
          const parentWorld=world.get(comp.parentId);
          node.applyMatrix4(parentWorld?parentWorld.clone().invert().multiply(world.get(comp.id)!):world.get(comp.id)!);
          nodeOf.set(comp.id, node);
          if (!comp.assembly && !comp.suppressed) {
            const fitted = fittedCache.current.get(docKeyOf(comp));
            if (fitted) {
              const key=docKeyOf(comp);
              if(!templates.has(key))templates.set(key,buildPartGroup(fitted));
              const inst = templates.get(key)!.clone(true);
              inst.traverse(o => {
                o.userData.componentId = comp.id;
                if ((o as THREE.Mesh).isMesh) { const m = o as THREE.Mesh; m.material = Array.isArray(m.material) ? m.material.map(x => x.clone()) : m.material.clone(); }
              });
              node.add(inst);
            }
          }
        }
        for(const comp of snapshot.components)(nodeOf.get(comp.parentId)??sceneRoot).add(nodeOf.get(comp.id)!);
        if (!cancelled) {
          setRoot(sceneRoot);
          const parts = Object.keys(snapshot.parts).length;
          const failed = [...fittedCache.current.values()].filter(f => f.error).length;
          const sheets = [...fittedCache.current.values()].filter(f => f.sheet).length;
          const bodies=[...fittedCache.current.values()].flatMap(p=>p.nativeBodies??[]);
          const native=bodies.filter(b=>b.type==="extrusion"||b.type==="revolve"||b.type==="sprocket").length;
          setMessage(`Feudal3D 已绘制 ${snapshot.components.length} 个组件、${parts} 个零件：${sheets} 个钣金件、${native} 个参数化实体、${bodies.length-native} 个保形导入体；保留 ${snapshot.mates.length} 条配合记录${failed?`；${failed} 个零件失败`:""}${Object.values(snapshot.parts).some(p=>(p.mesh?.qMm??0)>.001)?"；旧文件精度不足，请重新读取":""}`);
        }
      } catch (e) { if (!cancelled) setMessage(`装配绘制失败：${String(e)}`); }
    }, 30);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [snapshot]);

  async function applySnapshot(s: AssemblySnapshot) { validate(s); await save(s); skipRebuildFor.current = null; setSnapshot(s); setSelected(""); setIsolated(null); setMateId(""); setMateDraft(null); setHidden(new Set(s.components.filter(c=>c.hidden).map(c=>c.id))); poseOrig.current.clear(); }
  async function accept(s: AssemblySnapshot) { const cur = snapshotRef.current; if (cur) setHistory(h => (h[h.length - 1] === cur ? h : [...h.slice(-29), cur])); await applySnapshot(s); }
  async function undoStep() {
    if (busy) return;
    const prev = history[history.length - 1];
    if (!prev) { setMessage("没有可还原的上一步"); return; }
    setHistory(h => h.slice(0, -1));
    try { await applySnapshot(prev); setMessage("已还原上一步"); } catch (e) { setMessage(String(e)); }
  }

  // 接口弹入的项目快照（ZCode POST → server 待办 → Feudal3dPage 轮询 → 这里打开）
  useEffect(() => {
    if (incomingSnapshot === null || incomingSnapshot === undefined) return;
    let alive = true;
    void (async () => {
      try {
        await accept(validate(incomingSnapshot));
        if (alive) setMessage("已通过接口打开项目");
      } catch (e) {
        if (alive) setMessage(`接口打开项目失败：${String(e)}`);
      } finally {
        onIncomingConsumed?.();
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingSnapshot]);
  async function readCurrent(){const r=await swBridgeRequest({action:"capture_feudal3d_assembly"},{userInitiated:true}) as unknown as {success:boolean;message:string;data:unknown};if(!r.success)throw new Error(r.message);return validate(r.data);}
  async function capture() {
    if (busy) return; setBusy(true); setMessage("正在从 SolidWorks 读取层级、配合和零件特征素材，请稍候…");
    try { const r = await swBridgeRequest({ action: "capture_feudal3d_assembly" }, { userInitiated: true }) as unknown as { success: boolean; message: string; data: unknown }; if (!r.success) throw new Error(r.message); await accept(validate(r.data)); } catch (e) { setMessage(String(e)); } finally { setBusy(false); }
  }
  function defaultOrdinaryName(s: AssemblySnapshot | null) {
    const n = 1 + (s?.components.filter(c => c.path.startsWith("feudal3d:")).length ?? 0);
    return `零件${n}`;
  }
  async function createOrdinary() {
    if (busy) return;
    const name = window.prompt("新普通模型名称", defaultOrdinaryName(snapshot))?.trim();
    if (!name) return;
    try {
      const { snapshot: next, component } = addOrdinaryComponent(snapshot ?? emptySnapshot(), name, []);
      await accept(next);
      setMessage(`已在项目中新建「${component.name}」，正在打开编辑…`);
      onOpenPart?.({ name: component.name, features: [], nativeBodies: [], partKey: docKeyOf(component), sourcePath: next.sourcePath, capturedAt: next.capturedAt });
    } catch (e) { setMessage(String(e)); }
  }
  async function openProjectFromDisk() {
    if (busy) return;
    const api = getElectronApi();
    if (api?.openFile && api.readTextFile) {
      try {
        const p = await api.openFile({
          title: "打开 Feudal3D 项目",
          defaultPath: getFeudal3dProjectFilePath() || undefined,
          filters: [{ name: "Feudal3D 项目", extensions: ["json"] }],
        });
        if (!p) return;
        const text = await api.readTextFile(p);
        await noteFeudal3dFileStat(p);
        await accept(validate(JSON.parse(text)));
        rememberProjectPath(p);
        setMessage(`已打开 ${p}`);
      } catch (e) {
        setMessage(String(e));
      }
      return;
    }
    upload.current?.click();
  }

  async function saveProjectToDisk() {
    if (!snapshot || busy) return;
    const api = getElectronApi();
    const suggested = `${(snapshot.name || "未命名项目").replace(/\.[^.]+$/, "")}.f3d.json`;
    try {
      if (api?.writeTextFile) {
        let p = getFeudal3dProjectFilePath();
        if (!p && api.saveFile) {
          p = (await api.saveFile({
            title: "保存 Feudal3D 项目",
            defaultPath: suggested,
            filters: [{ name: "Feudal3D 项目", extensions: ["json"] }],
          })) ?? "";
        }
        if (p) {
          await writeFeudal3dProjectJson(p, JSON.stringify(snapshot));
          rememberProjectPath(p);
          setMessage(`已保存 ${p}`);
          return;
        }
      }
      downloadJson(suggested, snapshot);
      setMessage("已下载项目文件；请用「打开项目」选磁盘上的 .f3d.json，工程图 DXF 才会写到同一文件夹");
    } catch (e) {
      setMessage(String(e));
    }
  }

  function cancelCreateMate() {
    setMateDraft(null);
    setMessage("已取消新建配合");
  }
  function beginCreateMate() {
    if (busy || !snapshot) { setMessage("请先打开或新建项目"); return; }
    const parts = snapshot.components.filter(c => !c.assembly);
    if (parts.length < 2) { setMessage("至少需要两个零件才能新建配合"); return; }
    setMoveMode(false); // 配合选面/选件与移动拖拽冲突，先退出移动模式
    setMateDraft({ type: "", label: "", picks: [], faces: [] });
    setMateId("");
    setTab("mates");
    setTreeOpen(true);
    setMessage("请选择配合类型：重合、同心、相切、平行、垂直、距离");
  }
  function chooseMateType(opt: { label: string; type: string }) {
    setMateDraft({
      type: opt.type,
      label: opt.label,
      picks: [],
      faces: [],
      ...(opt.type === "swMateDISTANCE" ? { dimensionMm: 0 } : {}),
    });
    setTab("mates");
    setTreeOpen(true);
    setMessage(opt.type === "swMateCOINCIDENT"
      ? `已选类型「${opt.label}」，请点选第一个平面（所属装配体将作为整体贴合）`
      : `已选类型「${opt.label}」，请点选第一个零件`);
  }
  function faceSlotText(face: MateFacePick | undefined) {
    if (!face) return "未选择";
    const name = snapshot?.components.find(c => c.id === face.componentId)?.name ?? face.componentId;
    const kind = face.kind === "plane" ? "平面" : face.kind === "cylinder" ? "圆柱面" : "曲面";
    return `${name} · ${kind}`;
  }
  function clearMateFace(which: 0 | 1 | "all") {
    if (!mateDraft) return;
    if (which === "all") {
      setMateDraft({ ...mateDraft, picks: [], faces: [] });
      setMessage("已清空所选面，请点选第一个平面");
      return;
    }
    const faces = mateDraft.faces.filter((_, i) => i !== which);
    setMateDraft({ ...mateDraft, picks: faces.map(f => f.componentId), faces });
    setMessage(faces.length === 0
      ? "已清空所选面，请点选第一个平面"
      : which === 0
        ? `已清空第一面，当前第二面升为第一面「${faceSlotText(faces[0])}」，请再点选第二个平面`
        : `已清空第二面，请再点选第二个平面`);
  }
  async function finishCreateMate(aId: string, bId: string, draft: { type: string; label: string; faces: MateFacePick[]; dimensionMm?: number }) {
    if (!snapshot) return;
    const a = snapshot.components.find(c => c.id === aId);
    const b = snapshot.components.find(c => c.id === bId);
    const dimensionSI = draft.type === "swMateDISTANCE" && draft.dimensionMm != null && Number.isFinite(draft.dimensionMm)
      ? draft.dimensionMm / 1000
      : undefined;
    const faces = draft.faces.length === 2 ? [draft.faces[0], draft.faces[1]] as [MateFacePick, MateFacePick] : undefined;
    try {
      const { snapshot: next, mate, movedId } = addMateBetween(snapshot, aId, bId, draft.type, dimensionSI, faces);
      await accept(next);
      setMateId(mate.id);
      setTab("mates");
      setTreeOpen(true);
      const moved = movedId ? next.components.find(c => c.id === movedId) : undefined;
      setMessage(`已新建配合「${mate.name}」（${draft.label}）：${a?.name} ↔ ${b?.name}${moved ? `，已将「${moved.name}」${moved.assembly ? "整组装配体" : ""}贴到第一面` : ""}`);
    } catch (e) { setMessage(String(e)); }
    finally { setMateDraft(null); }
  }
  function pickComponent(id: string) {
    setPose({ x: 0, y: 0, z: 0 });
    if (!mateDraft?.type || mateDraft.type === "swMateCOINCIDENT") {
      setSelected(id);
      if (isolated && id) setIsolated(id);
      setMateId("");
      return;
    }
    if (!id) return;
    const c = snapshot?.components.find(x => x.id === id);
    if (!c || c.assembly) { setMessage("请选择零件，不要选子装配"); return; }
    if (mateDraft.picks[0] === id) {
      setMateDraft({ ...mateDraft, picks: [], faces: [] });
      setSelected(id);
      setMessage(`已选类型「${mateDraft.label}」，请点选第一个零件`);
      return;
    }
    setSelected(id);
    if (isolated) setIsolated(id);
    if (mateDraft.picks.length === 0) {
      setMateDraft({ ...mateDraft, picks: [id] });
      setMessage(`「${mateDraft.label}」已选「${c.name}」，请再点选第二个零件`);
      return;
    }
    void finishCreateMate(mateDraft.picks[0], id, mateDraft);
  }
  function pickMateFace(face: MateFacePick | null, componentId: string) {
    setPose({ x: 0, y: 0, z: 0 });
    if (!mateDraft || mateDraft.type !== "swMateCOINCIDENT") {
      pickComponent(componentId);
      return;
    }
    if (!face) { setMessage("请点到零件面上"); return; }
    const c = snapshot?.components.find(x => x.id === face.componentId);
    if (!c || c.assembly) { setMessage("请选择零件上的面"); return; }
    if (face.kind !== "plane") { setMessage("重合配合请点平面（折弯面不可用）"); return; }
    const sameAs = (other?: MateFacePick) => !!other && other.componentId === face.componentId && other.bodyIndex === face.bodyIndex && other.faceId === face.faceId;
    setSelected(face.componentId);
    if (isolated) setIsolated(face.componentId);
    if (!mateDraft.faces[0] || sameAs(mateDraft.faces[0])) {
      setMateDraft({ ...mateDraft, picks: [face.componentId, mateDraft.faces[1]?.componentId].filter(Boolean) as string[], faces: mateDraft.faces[1] ? [face, mateDraft.faces[1]] : [face] });
      setMessage(`第一面：${c.name} · 平面。请点选第二个平面`);
      return;
    }
    if (mateDraft.faces[0].componentId === face.componentId) {
      setMessage("两个面必须属于不同零件");
      return;
    }
    setMateDraft({ ...mateDraft, picks: [mateDraft.faces[0].componentId, face.componentId], faces: [mateDraft.faces[0], face] });
    setMessage(`第二面：${c.name} · 平面。可点「确定配合」，或清空后重选`);
  }
  async function insertOrdinary() {
    if (busy) return;
    if (!snapshot?.components.length) { setMessage("项目里还没有普通模型，请先新建"); return; }
    const source = snapshot.components.find(c => c.id === selected && !c.assembly) ?? snapshot.components.find(c => !c.assembly);
    if (!source) { setMessage("请先选中一个普通模型再插入实例"); return; }
    try {
      const { snapshot: next, component } = addOrdinaryInstance(snapshot, source);
      await accept(next);
      setSelected(component.id);
      setMessage(`已在项目中插入「${component.name}」（与「${source.name}」共用同一零件）`);
    } catch (e) { setMessage(String(e)); }
  }
  async function deleteSelectedMate(id = mateId) {
    if (busy || !snapshot || !id) return;
    const mate = snapshot.mates.find(m => m.id === id);
    if (!mate) return;
    if (!window.confirm(`删除配合「${mate.name}」？零件位置保持不变。`)) return;
    try {
      const r = removeMate(snapshot, mate.id);
      await accept(r.snapshot);
      setMateId("");
      setMessage(`已删除配合「${r.mate.name}」`);
    } catch (e) { setMessage(String(e)); }
  }
  async function deleteSelected() {
    if (busy || !snapshot) return;
    const comp = snapshot.components.find(c => c.id === selected);
    if (!comp) return;
    const r = removeComponentTree(snapshot, comp.id);
    const shared = snapshot.components.filter(c => !r.removedIds.includes(c.id) && !c.assembly && docKeyOf(c) === docKeyOf(comp)).length;
    const lines = [`删除「${comp.name}」？`];
    if (r.removedIds.length > 1) lines.push(`其下 ${r.removedIds.length - 1} 个子组件将一并删除。`);
    if (!comp.assembly) lines.push(shared > 0 ? `还有 ${shared} 个实例共用该零件，零件数据保留。` : "这是该零件的唯一实例，零件数据将一并删除。");
    if (r.removedMates) lines.push(`相关配合 ${r.removedMates} 条将一并移除。`);
    if (!window.confirm(lines.join("\n"))) return;
    try {
      await accept(r.snapshot);
      setMessage(`已删除「${comp.name}」${r.removedIds.length > 1 ? `及其 ${r.removedIds.length - 1} 个子组件` : ""}${r.orphanPartKeys.length ? `，${r.orphanPartKeys.length} 个无实例引用的零件数据已清除` : ""}`);
    } catch (e) { setMessage(String(e)); }
  }
  /** 选中当前组件的父级子装配；已是最顶层则回到整个项目（取消选择、退出隔离） */
  function selectParent() {
    const parent = snapshot && component?.parentId ? snapshot.components.find(c => c.id === component.parentId) : undefined;
    setPose({ x: 0, y: 0, z: 0 });
    setSelected(parent?.id ?? "");
    if (isolated) setIsolated(parent ? parent.id : null);
  }
  // 选中配合优先删除配合；否则删除选中组件（输入框内除外）
  useEffect(() => {
    if (!snapshot || busy) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Delete" || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (mateId) {
        e.preventDefault();
        void deleteSelectedMate();
        return;
      }
      if (!selected) return;
      e.preventDefault();
      void deleteSelected();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  // Ctrl+Z 还原上一步（输入框内除外，交给原生撤销）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.metaKey || e.repeat || e.key.toLowerCase() !== "z") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      e.preventDefault();
      void undoStep();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  // 移动模式：Esc 退出（拖拽中的位移会随收尾一并提交）
  useEffect(() => {
    if (!moveMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.repeat) return;
      setMoveMode(false);
      setMessage("已退出移动模式");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [moveMode]);
  // 选中组件（如 3D 里点零件）时：特征树面板自动展开、切到层级页签，并滚动到对应节点
  useEffect(() => {
    if (!selected || mateDraft) return;
    if (!treeOpen) setTreeOpen(true);
    if (tab !== "tree") setTab("tree");
  }, [selected, mateDraft]);
  useEffect(() => {
    if (!selected || !treeOpen || tab !== "tree") return;
    const el = treeListRef.current?.querySelector(`[data-tree-id="${CSS.escape(selected)}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [selected, treeOpen, tab, snapshot]);
  /** 把一段世界平移（mm）写回快照并保存；场景节点已手动就位，用 skipRebuildFor 跳过重建以保持当前视角 */
  async function commitMoveDelta(id: string, worldDelta: THREE.Vector3, verb = "已移动"): Promise<boolean> {
    const cur = snapshotRef.current;
    if (!cur || worldDelta.lengthSq() < 1e-9) return false;
    if (!cur.components.some(c => c.id === id)) return false;
    const next = applyWorldDelta(cur, id, new THREE.Matrix4().makeTranslation(worldDelta.x, worldDelta.y, worldDelta.z));
    try { validate(next); } catch (e) { setMessage(String(e)); return false; }
    // 先占位 snapshotRef，避免连续提交时后一次基于旧快照计算而丢位移
    snapshotRef.current = next;
    try { await save(next); } catch (e) { snapshotRef.current = cur; setMessage(`移动保存失败：${String(e)}`); return false; }
    setHistory(h => (h[h.length - 1] === cur ? h : [...h.slice(-29), cur]));
    skipRebuildFor.current = next;
    setSnapshot(next);
    const name = next.components.find(c => c.id === id)?.name ?? id;
    const f = (v: number) => String(Math.round(v * 10) / 10);
    setMessage(`${verb}「${name}」Δ ${f(worldDelta.x)}, ${f(worldDelta.y)}, ${f(worldDelta.z)} mm，已写入项目（Ctrl+Z 可还原）`);
    return true;
  }
  /** 移动模式下能否拖动该组件：自身或祖先被固定/压缩则禁止 */
  function canMoveComponent(id: string): boolean {
    if (busy) { setMessage("正在处理，请稍候"); return false; }
    const cur = snapshotRef.current;
    if (!cur) { setMessage("请先打开或读取项目"); return false; }
    let chain: Component[];
    try { chain = ancestorsOf(cur, id); } catch { return false; }
    if (!chain.length) return false;
    const grounded = chain.find(c => c.fixed);
    if (grounded) { setMessage(`「${grounded.name}」已固定，无法移动`); return false; }
    if (chain[0].suppressed || chain[0].hidden) { setMessage(`「${chain[0].name}」已压缩或隐藏，无法移动`); return false; }
    return true;
  }
  function applyPose(id: string, deltaMM: { x: number; y: number; z: number }) {
    if (!root) return;
    const worldDelta = new THREE.Vector3(deltaMM.x, deltaMM.y, deltaMM.z);
    if (worldDelta.lengthSq() === 0) return;
    const node = nodeOfIn(root,id);
    if (!node) return;
    const rec = poseOrig.current.get(id) ?? [{ node, pos: node.position.clone() }];
    poseOrig.current.set(id, rec);
    node.parent!.updateWorldMatrix(true, false);
    const rot = new THREE.Matrix4().extractRotation(node.parent!.matrixWorld).invert();
    const localDelta = worldDelta.clone().applyMatrix4(rot);
    node.position.add(localDelta);
    node.updateMatrix();
    // 与拖拽共用同一条提交路径：写进快照并保存（跳过重建，视角不变）
    void commitMoveDelta(id, worldDelta, "已平移").then(ok => {
      if (!ok) { node.position.sub(localDelta); node.updateMatrix(); }
    });
  }
  function resetPose(id: string) {
    const rec = poseOrig.current.get(id); if (!rec) return;
    let worldDelta = new THREE.Vector3();
    for (const { node, pos } of rec) {
      node.parent!.updateWorldMatrix(true, false);
      // 视觉复位差量（局部）换算成世界系，一并写回快照
      worldDelta = pos.clone().sub(node.position).applyMatrix4(new THREE.Matrix4().extractRotation(node.parent!.matrixWorld));
      node.position.copy(pos); node.updateMatrix();
    }
    poseOrig.current.delete(id); setPose({ x: 0, y: 0, z: 0 });
    void commitMoveDelta(id, worldDelta, "已复位");
  }
  function nodeOfIn(parent: THREE.Object3D, id: string): THREE.Object3D | null {
    for (const c of parent.children) {
      if (c.name === id) return c;
      const r = nodeOfIn(c, id);
      if (r) return r;
    }
    return null;
  }
  const component = snapshot?.components.find(c => c.id === selected);
  const parentComp = component?.parentId ? snapshot?.components.find(c => c.id === component.parentId) : undefined;
  const chosenMate = snapshot?.mates.find(m => m.id === mateId);
  const highlights = chosenMate
    ? chosenMate.entities.map(e => e.componentId).filter(Boolean)
    : mateDraft
      ? [...mateDraft.picks, selected].filter(Boolean)
      : selected ? [selected] : [];
  const mates = snapshot?.mates.filter(m => (!selected || m.scope === selected || m.entities.some(e => e.componentId === selected || e.componentId.startsWith(selected + "/"))) && (!query || JSON.stringify(m).includes(query))) || [];
  const children = useMemo(() => { const map = new Map<string, Component[]>(); for (const c of snapshot?.components || []) map.set(c.parentId, [...(map.get(c.parentId) || []), c]); return map; }, [snapshot]);
  function tree(parent: string, depth = 0): React.ReactNode { return (children.get(parent) || []).map(c => <div key={c.id}>
    <button type="button" data-tree-id={c.id} style={{ ...(selected === c.id ? treeItemSelectedStyle : treeItemStyle), paddingLeft: depth * 12 + 8 }} onClick={() => pickComponent(c.id)}>
      <input type="checkbox" aria-label={`显示 ${c.name}`} disabled={c.suppressed} checked={!hidden.has(c.id)&&!c.suppressed} onClick={e => e.stopPropagation()} onChange={() => setHidden(old => { const n = new Set(old); n.has(c.id) ? n.delete(c.id) : n.add(c.id); return n; })} />
      <span style={treeItemNameStyle}>{c.assembly ? "▣" : "◇"} {c.name}</span>
      <span style={treeItemTypeStyle}>{c.fixed ? "固定" : c.suppressed ? "压缩" : ""}</span>
    </button>
    {tree(c.id, depth + 1)}
  </div>); }
  const fitted: FittedPart | null = component && !component.assembly ? fittedCache.current.get(docKeyOf(component)) ?? null : null;
  const hasParts = !!snapshot?.components.some(c => !c.assembly);

  return <div style={{ position: "absolute", inset: 0, zIndex: 30, background: "#e8edf4" }}>
    <Canvas gl={{ antialias: true, preserveDrawingBuffer: true, logarithmicDepthBuffer: true }} camera={{ position: [2, 2, 2], fov: 42 }} style={{ position: "absolute", inset: 0 }}>
      <color attach="background" args={["#edf1f7"]} />
      <OrthoCamera active={!persp} />
      <hemisphereLight args={["#ffffff", "#667788", 2]} />
      <directionalLight position={[5, 8, 5]} intensity={2} />
      {root && <View root={root} fit={fit} selected={highlights} hidden={hidden} isolated={isolated} facePicks={mateDraft?.faces} pickFaces={mateDraft?.type === "swMateCOINCIDENT"} moveMode={moveMode && !mateDraft && !busy} canMove={canMoveComponent} onMoveCommit={commitMoveDelta} onSelect={pickComponent} onPickFace={pickMateFace} />}
    </Canvas>
    <input hidden ref={upload} type="file" accept=".json,.f3d.json" onChange={async e => { try { const f = e.target.files?.[0]; if (f) { rememberFeudal3dProjectFileFromInput(f); const disk = getFeudal3dProjectFilePath(); if (disk) setProjectFilePath(disk); await accept(validate(JSON.parse(await f.text()))); setMessage(disk ? `已打开 ${disk}` : "已打开项目（未拿到磁盘路径，DXF 无法写到 f3d 同目录）"); } } catch (err) { setMessage(String(err)); } e.target.value = ""; }} />
    <div style={hintChipStyle}>
      <div style={cardStyle}>
        <div style={titleStyle}>
          Feudal3D · 项目
          <span style={{ fontWeight: 400, color: "#6b7280" }}>{snapshot?.name || "未打开"}</span>
          {projectFilePath ? <span style={{ fontWeight: 400, color: "#6b7280", maxWidth: 280, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={projectFilePath}>{projectFilePath}</span> : null}
          <span style={{ flex: 1 }} />
          <button type="button" style={miniBtnStyle} onClick={onClose}>返回建模</button>
        </div>
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", marginTop: 8 }}>
          <button type="button" style={miniPrimaryBtnStyle} disabled={busy} onClick={capture}>{busy ? "读取中…" : "读取 SW 装配"}</button>
          <button type="button" style={miniBtnStyle} disabled={busy} onClick={() => void openProjectFromDisk()}>打开项目</button>
          <button type="button" style={miniBtnStyle} disabled={!snapshot || busy} onClick={() => void saveProjectToDisk()}>保存项目</button>
          <button type="button" style={miniBtnStyle} disabled={busy || !history.length} title="撤销最近一次项目更改（读取 SW / 打开 / 新建 / 插入 / 删除），可连续还原，Ctrl+Z" onClick={() => { void undoStep(); }}>还原上一步</button>
          <button type="button" style={miniBtnStyle} disabled={busy} onClick={() => { void createOrdinary(); }}>新建普通模型</button>
          <button type="button" style={miniBtnStyle} disabled={busy || !hasParts} onClick={() => { void insertOrdinary(); }}>插入普通模型</button>
          <button type="button" style={mateDraft ? miniPrimaryBtnStyle : miniBtnStyle} disabled={busy || !hasParts} title={mateDraft ? "正在新建配合，再点可取消" : "先选择配合类型；重合配合点两个平面，所属装配体整组贴合"} onClick={() => { if (mateDraft) cancelCreateMate(); else beginCreateMate(); }}>{mateDraft ? "取消新建配合" : "新建配合"}</button>
          <button type="button" style={miniBtnStyle} onClick={() => setFit(f => f + 1)}>适应窗口</button>
          <button type="button" style={miniBtnStyle} title={persp ? "当前透视投影，点击切换正交" : "当前正交投影，点击切换透视"} onClick={() => setPersp(p => !p)}>{persp ? "透视" : "正交"}</button>
          <button type="button" style={moveMode ? miniPrimaryBtnStyle : miniBtnStyle} disabled={busy || !snapshot} title={moveMode ? "移动模式进行中：按住零件拖动平移，视角保持不变；右键平移、滚轮缩放仍可用；Esc 或再点一次退出" : "进入移动模式：按住零件拖动即可移动位置，画布拖动不再旋转视角；右键平移、滚轮缩放仍可用"} onClick={() => { const on = !moveMode; setMoveMode(on); setMessage(on ? "移动模式：按住零件拖动即可移动，视角保持不变（右键平移、滚轮缩放仍可用）；按 Esc 或再点按钮退出" : "已退出移动模式"); }}>{moveMode ? "退出移动" : "移动零件"}</button>
        </div>
        {message ? <div style={{ ...msgStyle, marginTop: 6 }}>{message}</div> : null}
      </div>
      {treeOpen ? (
        <div style={treePanelStyle}>
          <div style={treeTabRowStyle}>
            <button type="button" style={treeTabBtnStyle(tab === "tree")} onClick={() => setTab("tree")}>层级 {snapshot?.components.length || 0}</button>
            <button type="button" style={treeTabBtnStyle(tab === "mates")} onClick={() => setTab("mates")}>配合 {snapshot?.mates.length || 0}</button>
            <span style={{ flex: 1 }} />
            <button type="button" style={{ ...treeTabBtnStyle(false), fontSize: 11 }} onClick={() => setTreeOpen(false)}>收起</button>
          </div>
          {tab === "tree" ? (
            <div ref={treeListRef} style={treeListStyle}>{snapshot?.components.length ? tree("") : <div style={{ fontSize: 12, color: "#909399" }}>空项目，可新建普通模型</div>}</div>
          ) : (
            <div style={treeListStyle}>
              <div style={{ display: "flex", gap: 6 }}>
                <input placeholder="搜索配合" value={query} onChange={e => setQuery(e.target.value)} style={{ flex: 1, font: "inherit", fontSize: 12, padding: "4px 8px", borderRadius: 6, border: "1px solid #c9d2de" }} />
                <button type="button" style={miniBtnStyle} disabled={busy || !hasParts} onClick={() => { if (mateDraft) cancelCreateMate(); else beginCreateMate(); }}>{mateDraft ? "取消" : "新建配合"}</button>
              </div>
              {mateDraft ? (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center" }}>
                  {MATE_TYPE_OPTIONS.map(opt => (
                    <button key={opt.type} type="button" style={treeTabBtnStyle(mateDraft.type === opt.type)} onClick={() => chooseMateType(opt)}>{opt.label}</button>
                  ))}
                  {mateDraft.type === "swMateDISTANCE" ? (
                    <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 4 }}>
                      距离 mm
                      <input type="number" step="0.1" value={mateDraft.dimensionMm ?? 0} onChange={e => setMateDraft(d => d ? { ...d, dimensionMm: Number(e.target.value) || 0 } : d)} style={{ width: 64, font: "inherit", fontSize: 12, padding: "2px 6px" }} />
                    </label>
                  ) : null}
                </div>
              ) : null}
              {mateDraft?.type === "swMateCOINCIDENT" ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 4, padding: "6px 8px", border: "1px solid #d9dfe8", borderRadius: 8, background: "#f8fafc" }}>
                  {([0, 1] as const).map(i => (
                    <div key={i} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                      <span style={{ width: 48, color: "#64748b", flexShrink: 0 }}>{i === 0 ? "第一面" : "第二面"}</span>
                      <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: mateDraft.faces[i] ? 600 : 400, color: mateDraft.faces[i] ? "#303133" : "#94a3b8" }}>{faceSlotText(mateDraft.faces[i])}</span>
                      <button type="button" style={miniBtnStyle} disabled={!mateDraft.faces[i]} onClick={() => clearMateFace(i)}>清空</button>
                    </div>
                  ))}
                  <div style={{ display: "flex", gap: 6 }}>
                    <button type="button" style={miniBtnStyle} disabled={!mateDraft.faces.length} onClick={() => clearMateFace("all")}>全部清空</button>
                    <button type="button" style={miniPrimaryBtnStyle} disabled={mateDraft.faces.length < 2} onClick={() => { void finishCreateMate(mateDraft.faces[0].componentId, mateDraft.faces[1].componentId, mateDraft); }}>确定配合</button>
                  </div>
                </div>
              ) : null}
              {mates.map(m => (
                <div key={m.id} style={{ display: "flex", gap: 4, alignItems: "center" }}>
                  <button type="button" style={{ ...(mateId === m.id ? treeItemSelectedStyle : treeItemStyle), flex: 1 }} onClick={() => setMateId(m.id === mateId ? "" : m.id)}>
                    <span style={treeItemNameStyle}>{m.name}</span>
                    <span style={treeItemTypeStyle}>{m.type.replace("swMate", "")}</span>
                  </button>
                  <button type="button" style={miniDangerBtnStyle} title={`删除配合「${m.name}」`} disabled={busy} onClick={() => { void deleteSelectedMate(m.id); }}>删除</button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div style={{ pointerEvents: "auto" }}>
          <button type="button" style={miniBtnStyle} onClick={() => setTreeOpen(true)}>展开树</button>
        </div>
      )}
    </div>
    {component ? (
      <div style={{ ...cardStyle, position: "absolute", right: 12, top: 12, left: "auto", bottom: "auto", width: 268, maxWidth: "min(268px, calc(100% - 24px))", padding: "6px 8px", fontSize: 12, zIndex: 40, pointerEvents: "auto" }}>
        <div style={{ fontWeight: 700, fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={`${component.name} · ${component.fixed ? "固定" : "浮动"}`}>{component.name} · {component.fixed ? "固定" : "浮动"}</div>
        <div style={{ fontSize: 10.5, color: "#64748b", marginTop: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={component.path}>{component.path}</div>
        <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 6 }}>
          <button type="button" style={compactBtn} title={parentComp ? `选中其父级子装配「${parentComp.name}」` : "已是最顶层，回到整个项目视图"} onClick={selectParent}>{parentComp ? "选上一级" : "回顶层"}</button>
          <button type="button" style={compactBtn} title={`复制零件名：${feudal3dPartNameOf(component.name, component.path)}`} onClick={() => { void (async () => { const ok = await copyFeudal3dText(feudal3dPartNameOf(component.name, component.path)); setNameCopied(ok); if (ok) window.setTimeout(() => setNameCopied(false), 1500); })(); }}>{nameCopied ? "已复制 ✓" : "复制零件名"}</button>
          <button type="button" style={compactBtn} onClick={() => { setTab("mates"); setTreeOpen(true); }}>查看配合</button>
          <button type="button" style={compactBtn} disabled={busy || !hasParts} onClick={() => { if (mateDraft) cancelCreateMate(); else beginCreateMate(); }}>{mateDraft ? "取消新建配合" : "新建配合"}</button>
          <button type="button" style={compactBtn} onClick={() => { setIsolated(isolated ? null : component.id); setFit(v => v + 1); }}>{isolated ? "返回整机" : "单独查看"}</button>
          {fitted?.sheet ? <button type="button" style={compactPrimaryBtn} onClick={() => onOpenPart?.({ name: component.name, features: [], sheet: fitted.sheet, partKey: docKeyOf(component), sourcePath: snapshot!.sourcePath, capturedAt: snapshot!.capturedAt })}>钣金编辑</button> : null}
          {fitted?.nativeBodies ? <button type="button" style={fitted?.sheet ? compactBtn : compactPrimaryBtn} onClick={() => onOpenPart?.({ name: component.name, features: [], nativeBodies: fitted.nativeBodies!.map(copyNativeBody), partKey: docKeyOf(component), sourcePath: snapshot!.sourcePath, capturedAt: snapshot!.capturedAt })}>去建模编辑</button> : null}
          {fitted && !fitted.nativeBodies && !fitted.sheet ? <button type="button" style={compactBtn} onClick={() => onOpenPart?.({ name: component.name, features: fitted.features })}>去建模编辑</button> : null}
          <button type="button" style={compactDangerBtn} title="从项目中删除该组件；子装配连子件、相关配合一并移除（也可按 Delete 键）" onClick={() => { void deleteSelected(); }}>{component.assembly ? "删除子装配" : "删除零件"}</button>
          <button type="button" style={compactBtn} onClick={() => { setSelected(""); setIsolated(null); }}>取消选择</button>
        </div>
        <div style={{ marginTop: 6, display: "flex", gap: 3, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ fontSize: 11 }}>平移 mm</span>
          {(["x", "y", "z"] as const).map(ax => <input key={ax} type="number" step="1" value={pose[ax]} onChange={e => setPose(p => ({ ...p, [ax]: Number(e.target.value) || 0 }))} style={{ width: 44, font: "inherit", fontSize: 11, padding: "1px 4px" }} aria-label={`平移 ${ax.toUpperCase()}`} />)}
          <button type="button" style={compactBtn} onClick={() => applyPose(component.id, pose)}>应用</button>
          <button type="button" style={compactBtn} onClick={() => resetPose(component.id)}>复位</button>
        </div>
        {fitted?.error ? <div style={{ ...msgStyle, marginTop: 4, fontSize: 11 }}>{fitted.error}</div> : null}
        {chosenMate ? (
          <div style={{ marginTop: 6, display: "flex", gap: 4, alignItems: "flex-start" }}>
            <div style={{ flex: 1, minWidth: 0, fontSize: 11, overflow: "hidden", textOverflow: "ellipsis", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" as const }} title={`${chosenMate.name} · ${chosenMate.entities.map(e => `${e.componentId || "原点"}`).join(" ↔ ")}`}>{chosenMate.name} · {chosenMate.entities.map(e => `${e.componentId || "原点"}`).join(" ↔ ")}</div>
            <button type="button" style={compactDangerBtn} title={`删除配合「${chosenMate.name}」`} disabled={busy} onClick={() => { void deleteSelectedMate(chosenMate.id); }}>删除配合</button>
          </div>
        ) : null}
      </div>
    ) : null}
  </div>;
}
