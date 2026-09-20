import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { swBridgeRequest } from "./swMcpClient";
import type { ReverseCut, ReverseFeature, ReverseReport } from "./feudal3dReverse";
import type { Feudal3dLoadSpec } from "./feudal3dEngine";
import { bodyGeometry, copyNativeBody, reconstructBody, worldMatrix, type NativeBody, type SourceMesh } from "./feudal3dNative";
import { prepareCadDisplay } from "./feudal3dFaces";
import { buildSheetGeometry, sheetSpecToSheetPart, type Feudal3dSheetSpec } from "./feudal3dSheet";
import { copyFeudal3dText, feudal3dPartNameOf } from "./feudal3dLog";
import { getElectronApi } from "./electronApi";
import { getFeudal3dProjectFilePath, rememberFeudal3dProjectFileFromInput, setFeudal3dProjectFilePath } from "./feudal3dProjectFile";
import {cardStyle,hintChipStyle,miniBtnStyle,miniPrimaryBtnStyle,msgStyle,titleStyle,treeItemNameStyle,treeItemSelectedStyle,treeItemStyle,treeItemTypeStyle,treeListStyle,treePanelStyle,treeTabBtnStyle,treeTabRowStyle} from "./feudal3dPanelStyles";

type Component = { id: string; parentId: string; name: string; path: string; configuration: string; assembly: boolean; suppressed: boolean; hidden: boolean; fixed: boolean; transformSI?: number[] };
type Mate = { id: string; scope: string; name: string; type: string; alignment: string; suppressed: boolean; dimensionSI?: number; entities: { componentId: string; type: string; parametersSI?: number[]; persistentReference?: string }[] };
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

function database(): Promise<IDBDatabase> { return new Promise((resolve, reject) => { const r = indexedDB.open("feudal3d-assembly", 1); r.onupgradeneeded = () => r.result.createObjectStore("models"); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); }
export async function save(s: AssemblySnapshot) { const db = await database(); try { await new Promise<void>((resolve, reject) => { const t = db.transaction("models", "readwrite"); t.objectStore("models").put(s, "current"); t.oncomplete = () => resolve(); t.onerror = () => reject(t.error); }); } finally { db.close(); } }
export async function restore(): Promise<AssemblySnapshot | null> { const db = await database(); try { return await new Promise((resolve, reject) => { const r = db.transaction("models").objectStore("models").get("current"); r.onsuccess = () => resolve(r.result && (r.result as AssemblySnapshot).format === "feudal3d-assembly-2" ? validate(r.result) : null); r.onerror = () => reject(r.error); }); } finally { db.close(); } }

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
  mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 24), edgeMat));
  return mesh;
}

/** feudal3d 特征 → 三维实体（盒 = BoxGeometry，圆柱 = CylinderGeometry；孔 = 半透明红标记） */
function buildPartGroup(fitted: FittedPart): THREE.Group {
  const g = new THREE.Group();
  g.userData.isPartInstance = true;
  if(fitted.sheet){g.add(cadMesh(buildSheetGeometry(sheetSpecToSheetPart(fitted.sheet)).geometry, bodyMat));return g;}
  if(fitted.nativeBodies){fitted.nativeBodies.forEach((body,bodyIndex)=>{const mesh=cadMesh(bodyGeometry(body),bodyMat);mesh.userData.bodyIndex=bodyIndex;g.add(mesh);});return g;}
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

function View({ root, fit, selected, hidden, isolated, onSelect }: { root: THREE.Group | null; fit: number; selected: string[]; hidden: Set<string>; isolated:string|null; onSelect: (id: string) => void }) {
  const { camera, size, gl, scene } = useThree();
  const orbit = useRef<any>(null);
  useEffect(() => {
    window.__feudal3dR3f = { renderOnce: () => gl.render(scene, camera) };
    return () => { if (window.__feudal3dR3f) delete window.__feudal3dR3f; };
  }, [gl, scene, camera]);
  useEffect(() => {
    if (!root) return;
    root.updateMatrixWorld(true);
    const box = new THREE.Box3();
    root.traverse(o=>{if(o instanceof THREE.Mesh&&(!isolated||o.userData.componentId===isolated||o.userData.componentId?.startsWith(isolated+"/")))box.expandByObject(o);});
    if(box.isEmpty())return;
    const center = box.getCenter(new THREE.Vector3()); const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.01);
    const oc = camera as THREE.OrthographicCamera;
    const cam = camera as THREE.PerspectiveCamera;
    const dir = new THREE.Vector3(1, -1, .7).normalize();
    cam.up.set(0, 0, 1);
    if (oc.isOrthographicCamera) {
      oc.left = -size.width / 2; oc.right = size.width / 2; oc.top = size.height / 2; oc.bottom = -size.height / 2;
      oc.zoom = Math.min(size.width, size.height) / (radius * 2 * 1.12);
      const dist = radius * 4;
      oc.near = -dist * 2; oc.far = dist * 2;
      oc.position.copy(center).add(dir.clone().multiplyScalar(dist));
      oc.lookAt(center); oc.updateProjectionMatrix(); orbit.current?.target.copy(center); orbit.current?.update();
      return;
    }
    cam.aspect = size.width / size.height;
    const half = Math.min(cam.fov * Math.PI / 360, Math.atan(Math.tan(cam.fov * Math.PI / 360) * cam.aspect));
    cam.position.copy(center).add(dir.multiplyScalar(radius / Math.sin(half) * 1.12));
    cam.near = radius / 10000; cam.far = radius * 1000; cam.updateProjectionMatrix(); cam.lookAt(center); orbit.current?.target.copy(center); orbit.current?.update();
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
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          if ("emissive" in material) { (material as THREE.MeshStandardMaterial).emissive.set(active ? "#bd6400" : "#000000"); (material as THREE.MeshStandardMaterial).emissiveIntensity = active ? .5 : 0; }
        }
      }
    });
  }, [root, selected, hidden,isolated]);
  if (!root) return null;
  return <><primitive object={root} onClick={(e: any) => { if (e.delta > 5) return; e.stopPropagation(); onSelect(e.object.userData.componentId || ""); }} /><OrbitControls ref={orbit} makeDefault /></>;
}

const docKeyOf = (c: Component) => `${c.path}|${c.configuration}`;

export default function Feudal3dAssembly({ onClose, onOpenPart, captureOnOpen=false, incomingSnapshot, onIncomingConsumed }: { onClose: () => void; onOpenPart?: (part: Feudal3dPartHandoff) => void; captureOnOpen?:boolean; incomingSnapshot?: unknown; onIncomingConsumed?: () => void }) {
  const [snapshot, setSnapshot] = useState<AssemblySnapshot | null>(null);
  const [root, setRoot] = useState<THREE.Group | null>(null);
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState("正在读取已保存的装配…");
  const [selected, setSelected] = useState(""); const [mateId, setMateId] = useState(""); const [hidden, setHidden] = useState(new Set<string>());
  const [fit, setFit] = useState(0); const [tab, setTab] = useState<"tree" | "mates">("tree"); const [query, setQuery] = useState("");
  const [persp, setPersp] = useState(false);
  const [isolated,setIsolated]=useState<string|null>(null);
  const [treeOpen,setTreeOpen]=useState(true);
  const fittedCache = useRef(new Map<string, FittedPart>());
  const poseOrig = useRef(new Map<string, { node: THREE.Object3D; pos: THREE.Vector3 }[]>());
  const [pose, setPose] = useState({ x: 0, y: 0, z: 0 });
  const [nameCopied, setNameCopied] = useState(false);
  const [projectFilePath, setProjectFilePath] = useState(() => getFeudal3dProjectFilePath());
  const upload = useRef<HTMLInputElement>(null);

  function rememberProjectPath(p: string) {
    const t = p.trim();
    if (!t) return;
    setFeudal3dProjectFilePath(t);
    setProjectFilePath(t);
  }
  useEffect(()=>()=>{root?.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();for(const m of Array.isArray(o.material)?o.material:[o.material])m.dispose();}});},[root]);

  const initialCapture=useRef<Promise<AssemblySnapshot>|null>(null);
  useEffect(() => {
    let alive=true;
    if(captureOnOpen){setBusy(true);setMessage("正在读取当前 SolidWorks 模型的真实边界、装配层级和配合…");initialCapture.current??=readCurrent();}
    (captureOnOpen?initialCapture.current!:restore()).then(async s=>{if(!alive)return;if(s){await save(s);if(!alive)return;setSnapshot(s);setHidden(new Set(s.components.filter(c=>c.hidden).map(c=>c.id)));}setMessage(s?"已打开项目":"可新建普通模型，或打开 / 保存整个项目");}).catch(e=>{if(alive)setMessage(String(e));}).finally(()=>{if(alive)setBusy(false);});
    return()=>{alive=false;};
  },[captureOnOpen]);

  /** 反向拟合全部零件 → feudal3d 特征实体组装装配树（画出来，不依赖任何 SW 导出网格显示） */
  useEffect(() => {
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
          const native=bodies.filter(b=>b.type==="extrusion"||b.type==="revolve").length;
          setMessage(`Feudal3D 已绘制 ${snapshot.components.length} 个组件、${parts} 个零件：${sheets} 个钣金件、${native} 个参数化实体、${bodies.length-native} 个保形导入体；保留 ${snapshot.mates.length} 条配合记录${failed?`；${failed} 个零件失败`:""}${Object.values(snapshot.parts).some(p=>(p.mesh?.qMm??0)>.001)?"；旧文件精度不足，请重新读取":""}`);
        }
      } catch (e) { if (!cancelled) setMessage(`装配绘制失败：${String(e)}`); }
    }, 30);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [snapshot]);

  async function accept(s: AssemblySnapshot) { validate(s); await save(s); setSnapshot(s); setSelected(""); setIsolated(null); setMateId(""); setHidden(new Set(s.components.filter(c=>c.hidden).map(c=>c.id))); poseOrig.current.clear(); }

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
          await api.writeTextFile(p, JSON.stringify(snapshot));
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
  function applyPose(id: string, deltaMM: { x: number; y: number; z: number }) {
    if (!root) return;
    const delta = new THREE.Vector3(deltaMM.x, deltaMM.y, deltaMM.z);
    const node = nodeOfIn(root,id);
    if (!node) return;
    const rec = poseOrig.current.get(id) ?? [{ node, pos: node.position.clone() }];
    poseOrig.current.set(id, rec);
    node.parent!.updateWorldMatrix(true, false);
    const rot = new THREE.Matrix4().extractRotation(node.parent!.matrixWorld).invert();
    node.position.add(delta.applyMatrix4(rot));
    node.updateMatrix();
  }
  function resetPose(id: string) {
    const rec = poseOrig.current.get(id); if (!rec) return;
    for (const { node, pos } of rec) { node.position.copy(pos); node.updateMatrix(); }
    poseOrig.current.delete(id); setPose({ x: 0, y: 0, z: 0 });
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
  const chosenMate = snapshot?.mates.find(m => m.id === mateId);
  const highlights = chosenMate ? chosenMate.entities.map(e => e.componentId).filter(Boolean) : selected ? [selected] : [];
  const mates = snapshot?.mates.filter(m => (!selected || m.scope === selected || m.entities.some(e => e.componentId === selected || e.componentId.startsWith(selected + "/"))) && (!query || JSON.stringify(m).includes(query))) || [];
  const children = useMemo(() => { const map = new Map<string, Component[]>(); for (const c of snapshot?.components || []) map.set(c.parentId, [...(map.get(c.parentId) || []), c]); return map; }, [snapshot]);
  function tree(parent: string, depth = 0): React.ReactNode { return (children.get(parent) || []).map(c => <div key={c.id}>
    <button type="button" style={{ ...(selected === c.id ? treeItemSelectedStyle : treeItemStyle), paddingLeft: depth * 12 + 8 }} onClick={() => { setSelected(c.id); if (isolated) setIsolated(c.id); setMateId(""); setPose({ x: 0, y: 0, z: 0 }); }}>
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
      {root && <View root={root} fit={fit} selected={highlights} hidden={hidden} isolated={isolated} onSelect={(id) => { setSelected(id); setMateId(""); setPose({ x: 0, y: 0, z: 0 }); }} />}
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
          <button type="button" style={miniBtnStyle} disabled={busy} onClick={() => { void createOrdinary(); }}>新建普通模型</button>
          <button type="button" style={miniBtnStyle} disabled={busy || !hasParts} onClick={() => { void insertOrdinary(); }}>插入普通模型</button>
          <button type="button" style={miniBtnStyle} onClick={() => setFit(f => f + 1)}>适应窗口</button>
          <button type="button" style={miniBtnStyle} title={persp ? "当前透视投影，点击切换正交" : "当前正交投影，点击切换透视"} onClick={() => setPersp(p => !p)}>{persp ? "透视" : "正交"}</button>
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
            <div style={treeListStyle}>{snapshot?.components.length ? tree("") : <div style={{ fontSize: 12, color: "#909399" }}>空项目，可新建普通模型</div>}</div>
          ) : (
            <div style={treeListStyle}>
              <input placeholder="搜索配合" value={query} onChange={e => setQuery(e.target.value)} style={{ font: "inherit", fontSize: 12, padding: "4px 8px", borderRadius: 6, border: "1px solid #c9d2de" }} />
              {mates.map(m => (
                <button key={m.id} type="button" style={mateId === m.id ? treeItemSelectedStyle : treeItemStyle} onClick={() => setMateId(m.id)}>
                  <span style={treeItemNameStyle}>{m.name}</span>
                  <span style={treeItemTypeStyle}>{m.type.replace("swMate", "")}</span>
                </button>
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
      <div style={{ ...cardStyle, position: "absolute", left: 12, right: 12, bottom: 12, maxWidth: 560, pointerEvents: "auto" }}>
        <div style={{ fontWeight: 700 }}>{component.name} · {component.fixed ? "固定" : "浮动"}</div>
        <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>{component.path}</div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
          <button type="button" style={miniBtnStyle} title={`复制零件名：${feudal3dPartNameOf(component.name, component.path)}`} onClick={() => { void (async () => { const ok = await copyFeudal3dText(feudal3dPartNameOf(component.name, component.path)); setNameCopied(ok); if (ok) window.setTimeout(() => setNameCopied(false), 1500); })(); }}>{nameCopied ? "已复制 ✓" : "复制零件名"}</button>
          <button type="button" style={miniBtnStyle} onClick={() => { setTab("mates"); setTreeOpen(true); }}>查看配合</button>
          <button type="button" style={miniBtnStyle} onClick={() => { setIsolated(isolated ? null : component.id); setFit(v => v + 1); }}>{isolated ? "返回整机" : "单独查看"}</button>
          {fitted?.sheet ? <button type="button" style={miniPrimaryBtnStyle} onClick={() => onOpenPart?.({ name: component.name, features: [], sheet: fitted.sheet, partKey: docKeyOf(component), sourcePath: snapshot!.sourcePath, capturedAt: snapshot!.capturedAt })}>钣金编辑</button> : null}
          {fitted?.nativeBodies ? <button type="button" style={fitted?.sheet ? miniBtnStyle : miniPrimaryBtnStyle} onClick={() => onOpenPart?.({ name: component.name, features: [], nativeBodies: fitted.nativeBodies!.map(copyNativeBody), partKey: docKeyOf(component), sourcePath: snapshot!.sourcePath, capturedAt: snapshot!.capturedAt })}>去建模编辑</button> : null}
          {fitted && !fitted.nativeBodies && !fitted.sheet ? <button type="button" style={miniBtnStyle} onClick={() => onOpenPart?.({ name: component.name, features: fitted.features })}>去建模编辑</button> : null}
          <button type="button" style={miniBtnStyle} onClick={() => { setSelected(""); setIsolated(null); }}>取消选择</button>
        </div>
        <div style={{ marginTop: 8, display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ fontSize: 12 }}>平移 mm</span>
          {(["x", "y", "z"] as const).map(ax => <input key={ax} type="number" step="1" value={pose[ax]} onChange={e => setPose(p => ({ ...p, [ax]: Number(e.target.value) || 0 }))} style={{ width: 56, font: "inherit", fontSize: 12 }} aria-label={`平移 ${ax.toUpperCase()}`} />)}
          <button type="button" style={miniBtnStyle} onClick={() => applyPose(component.id, pose)}>应用</button>
          <button type="button" style={miniBtnStyle} onClick={() => resetPose(component.id)}>复位</button>
        </div>
        {fitted?.error ? <div style={{ ...msgStyle, marginTop: 6 }}>{fitted.error}</div> : null}
        {chosenMate ? <div style={{ marginTop: 8, fontSize: 12 }}>{chosenMate.name} · {chosenMate.entities.map(e => `${e.componentId || "原点"}`).join(" ↔ ")}</div> : null}
      </div>
    ) : null}
  </div>;
}
