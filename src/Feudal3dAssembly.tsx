import Feudal3dFeatureTree from "./Feudal3dFeatureTree";
import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { swBridgeRequest } from "./swMcpClient";
import { reverseFitPart2, type ReverseCut, type ReverseFeature, type ReverseReport } from "./feudal3dReverse";
import type { Feudal3dLoadSpec } from "./feudal3dEngine";
import { bodyGeometry, copyNativeBody, reconstructBody, worldMatrix, type NativeBody, type SourceMesh } from "./feudal3dNative";
import { Feudal3dSolidClient } from "./feudal3dSolidClient";
import Feudal3dBodyEditor, { type Feudal3dBodyPick } from "./Feudal3dBodyEditor";

type Component = { id: string; parentId: string; name: string; path: string; configuration: string; assembly: boolean; suppressed: boolean; hidden: boolean; fixed: boolean; transformSI?: number[] };
type Mate = { id: string; scope: string; name: string; type: string; alignment: string; suppressed: boolean; dimensionSI?: number; entities: { componentId: string; type: string; parametersSI?: number[]; persistentReference?: string }[] };
type PartRow = { bodies?: number; mesh?: SourceMesh; bodyMeshes?:SourceMesh[]; nativeBodies?:NativeBody[]; cylinders?: { axisM: number[]; centerM: number[]; rMm: number; lenMm: number }[] };
export type AssemblySnapshot = {
  format: "feudal3d-assembly-2";
  name: string; sourcePath: string; configuration: string; capturedAt: string;
  components: Component[]; mates: Mate[]; warnings: string[];
  parts: Record<string, PartRow>;
};
export type Feudal3dPartHandoff = { name: string; features: Feudal3dLoadSpec[]; nativeBodies?:NativeBody[]; partKey?:string; sourcePath?:string; capturedAt?:string };

function validate(value: unknown): AssemblySnapshot {
  const s = value as AssemblySnapshot;
  if (s?.format !== "feudal3d-assembly-2" || typeof s.parts !== "object" || !Array.isArray(s.components) || !Array.isArray(s.mates)) throw new Error("不是 Feudal3D 装配文件（v2，请重新从 SolidWorks 读取）");
  const ids = new Set(s.components.map(c => c.id));
  if (ids.size !== s.components.length || s.components.some(c => c.parentId && !ids.has(c.parentId))) throw new Error("装配层级不完整或组件编号重复");
  for (const c of s.components) {
    const seen = new Set<string>(); let next: Component | undefined = c;
    while (next) { if (seen.has(next.id)) throw new Error("装配层级存在循环"); seen.add(next.id); next = s.components.find(x => x.id === next!.parentId); }
  }
  return s;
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
  features: ReverseFeature[];
  cuts: ReverseCut[];
  report: ReverseReport | null;
  error?: string;
};

const bodyMat = new THREE.MeshStandardMaterial({ color: "#b9c6d4", roughness: 0.55, metalness: 0.15, side:THREE.DoubleSide });
const cutMat = new THREE.MeshStandardMaterial({ color: "#e25822", transparent: true, opacity: 0.5, roughness: 0.4 });

/** feudal3d 特征 → 三维实体（盒 = BoxGeometry，圆柱 = CylinderGeometry；孔 = 半透明红标记） */
function buildPartGroup(fitted: FittedPart): THREE.Group {
  const g = new THREE.Group();
  g.userData.isPartInstance = true;
  if(fitted.nativeBodies){fitted.nativeBodies.forEach((body,bodyIndex)=>{const mesh=new THREE.Mesh(bodyGeometry(body),bodyMat);mesh.userData.bodyIndex=bodyIndex;g.add(mesh);});return g;}
  for (const f of fitted.features) {
    let mesh: THREE.Mesh;
    if (f.type === "box") {
      const size = new THREE.Vector3(f.max[0] - f.min[0], f.max[1] - f.min[1], f.max[2] - f.min[2]);
      if (size.x < 0.05 || size.y < 0.05 || size.z < 0.05) continue;
      mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), bodyMat);
      mesh.position.set((f.max[0] + f.min[0]) / 2, (f.max[1] + f.min[1]) / 2, (f.max[2] + f.min[2]) / 2);
    } else {
      if (f.depth < 0.05 || f.dia < 0.1) continue;
      mesh = new THREE.Mesh(new THREE.CylinderGeometry(f.dia / 2, f.dia / 2, f.depth, 24), bodyMat);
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

function View({ root, fit, selected, hidden, isolated, version, onSelect }: { root: THREE.Group | null; fit: number; selected: string[]; hidden: Set<string>; isolated:string|null; version:number; onSelect: (id: string,pick?:Feudal3dBodyPick) => void }) {
  const { camera, size } = useThree();
  const orbit = useRef<any>(null);
  useEffect(() => {
    if (!root) return;
    root.updateMatrixWorld(true);
    const box = new THREE.Box3();
    root.traverse(o=>{if(o instanceof THREE.Mesh&&(!isolated||o.userData.componentId===isolated||o.userData.componentId?.startsWith(isolated+"/")))box.expandByObject(o);});
    if(box.isEmpty())return;
    const center = box.getCenter(new THREE.Vector3()); const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.01);
    const cam = camera as THREE.PerspectiveCamera;
    cam.up.set(0, 0, 1);
    const half = Math.min(cam.fov * Math.PI / 360, Math.atan(Math.tan(cam.fov * Math.PI / 360) * size.width / size.height));
    cam.position.copy(center).add(new THREE.Vector3(1, -1, .7).normalize().multiplyScalar(radius / Math.sin(half) * 1.12));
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
  }, [root, selected, hidden,isolated,version]);
  if (!root) return null;
  return <><primitive object={root} onClick={(e: any) => { if (e.delta > 5) return; e.stopPropagation(); const p=e.object.worldToLocal(e.point.clone());onSelect(e.object.userData.componentId || "",typeof e.object.userData.bodyIndex==="number"&&e.face?{bodyIndex:e.object.userData.bodyIndex,point:p.toArray(),normal:e.face.normal.toArray()}:undefined); }} /><OrbitControls ref={orbit} makeDefault /></>;
}

const docKeyOf = (c: Component) => `${c.path}|${c.configuration}`;

export default function Feudal3dAssembly({ onClose, onOpenPart, captureOnOpen=false }: { onClose: () => void; onOpenPart?: (part: Feudal3dPartHandoff) => void; captureOnOpen?:boolean }) {
  const [snapshot, setSnapshot] = useState<AssemblySnapshot | null>(null);
  const [root, setRoot] = useState<THREE.Group | null>(null);
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState("正在读取已保存的装配…");
  const [selected, setSelected] = useState(""); const [mateId, setMateId] = useState(""); const [hidden, setHidden] = useState(new Set<string>());
  const [fit, setFit] = useState(0); const [tab, setTab] = useState<"tree" | "mates">("tree"); const [query, setQuery] = useState("");
  const [editVer, setEditVer] = useState(0);
  const [nativeBusy,setNativeBusy]=useState(false),[pickedBody,setPickedBody]=useState<Feudal3dBodyPick|null>(null),[isolated,setIsolated]=useState<string|null>(null);
  const solidClient=useRef(new Feudal3dSolidClient());const changing=useRef(false);const alive=useRef(true);
  const histories=useRef(new Map<string,{undo:NativeBody[][];redo:NativeBody[][]}>());
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;solidClient.current.dispose();};},[]);
  const fittedCache = useRef(new Map<string, FittedPart>());
  const poseOrig = useRef(new Map<string, { node: THREE.Object3D; pos: THREE.Vector3 }[]>());
  const [pose, setPose] = useState({ x: 0, y: 0, z: 0 });
  const upload = useRef<HTMLInputElement>(null);
  useEffect(()=>()=>{root?.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();for(const m of Array.isArray(o.material)?o.material:[o.material])m.dispose();}});},[root]);

  const initialCapture=useRef<Promise<AssemblySnapshot>|null>(null);
  useEffect(() => {
    let alive=true;
    if(captureOnOpen){setBusy(true);setMessage("正在读取当前 SolidWorks 模型的真实边界、装配层级和配合…");initialCapture.current??=readCurrent();}
    (captureOnOpen?initialCapture.current!:restore()).then(async s=>{if(!alive)return;if(s){await save(s);if(!alive)return;setSnapshot(s);setHidden(new Set(s.components.filter(c=>c.hidden).map(c=>c.id)));}setMessage(s?"已读取模型":"点击「读取当前 SolidWorks 装配」开始");}).catch(e=>{if(alive)setMessage(String(e));}).finally(()=>{if(alive)setBusy(false);});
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
          if (!row.mesh) { fittedCache.current.set(key, { features: [], cuts: [], report: null, error: "无网格素材" }); continue; }
          try {
            const nativeBodies=row.nativeBodies??(row.bodyMeshes?.length?row.bodyMeshes:[row.mesh]).map((m,i)=>reconstructBody(m,`实体 ${i+1}`));
            fittedCache.current.set(key, { nativeBodies, features: [], cuts: [], report: null });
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
          const bodies=[...fittedCache.current.values()].flatMap(p=>p.nativeBodies??[]);
          const native=bodies.filter(b=>b.type==="extrusion").length;
          setMessage(`Feudal3D 已绘制 ${snapshot.components.length} 个组件、${parts} 个零件：${native} 个等截面拉伸、${bodies.length-native} 个保形导入体；保留 ${snapshot.mates.length} 条配合记录${failed?`；${failed} 个零件失败`:""}${Object.values(snapshot.parts).some(p=>(p.mesh?.qMm??0)>.001)?"；旧文件精度不足，请重新读取":""}`);
        }
      } catch (e) { if (!cancelled) setMessage(`装配绘制失败：${String(e)}`); }
    }, 30);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [snapshot]);

  async function accept(s: AssemblySnapshot) { validate(s); await save(s); setSnapshot(s); setSelected("");setPickedBody(null);setIsolated(null);histories.current.clear(); setMateId(""); setHidden(new Set(s.components.filter(c=>c.hidden).map(c=>c.id))); poseOrig.current.clear(); }
  async function readCurrent(){const r=await swBridgeRequest({action:"capture_feudal3d_assembly"},{userInitiated:true}) as unknown as {success:boolean;message:string;data:unknown};if(!r.success)throw new Error(r.message);return validate(r.data);}
  async function capture() {
    if (busy) return; setBusy(true); setMessage("正在从 SolidWorks 读取层级、配合和零件特征素材，请稍候…");
    try { const r = await swBridgeRequest({ action: "capture_feudal3d_assembly" }, { userInitiated: true }) as unknown as { success: boolean; message: string; data: unknown }; if (!r.success) throw new Error(r.message); await accept(validate(r.data)); } catch (e) { setMessage(String(e)); } finally { setBusy(false); }
  }
  /** 组件平移（mm，世界方向）：换算到节点父空间后叠加；原始位置供复位 */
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
  const component = snapshot?.components.find(c => c.id === selected);
  const chosenMate = snapshot?.mates.find(m => m.id === mateId);
  const highlights = chosenMate ? chosenMate.entities.map(e => e.componentId).filter(Boolean) : selected ? [selected] : [];
  const mates = snapshot?.mates.filter(m => (!selected || m.scope === selected || m.entities.some(e => e.componentId === selected || e.componentId.startsWith(selected + "/"))) && (!query || JSON.stringify(m).includes(query))) || [];
  const children = useMemo(() => { const map = new Map<string, Component[]>(); for (const c of snapshot?.components || []) map.set(c.parentId, [...(map.get(c.parentId) || []), c]); return map; }, [snapshot]);
  function tree(parent: string, depth = 0): React.ReactNode { return (children.get(parent) || []).map(c => <div key={c.id}>
    <div style={{ display: "flex", gap: 5, padding: "5px 3px", paddingLeft: depth * 12 + 3, background: selected === c.id ? "#dbeafe" : undefined }}>
      <input type="checkbox" aria-label={`显示 ${c.name}`} disabled={c.suppressed} checked={!hidden.has(c.id)&&!c.suppressed} onChange={() => setHidden(old => { const n = new Set(old); n.has(c.id) ? n.delete(c.id) : n.add(c.id); return n; })} />
      <button style={{ border: 0, background: "none", textAlign: "left", cursor: "pointer", overflowWrap: "anywhere" }} onClick={() => { setSelected(c.id);setPickedBody(null);if(isolated)setIsolated(c.id); setMateId(""); setPose({ x: 0, y: 0, z: 0 }); }}>{c.assembly ? "▣" : "◇"} {c.name}{c.fixed ? " [固定]" : ""}{c.suppressed ? " [压缩]" : ""}{c.hidden ? " [源隐藏]" : ""}</button>
    </div>{tree(c.id, depth + 1)}</div>); }

  const fitted: FittedPart | null = component && !component.assembly ? fittedCache.current.get(docKeyOf(component)) ?? null : null;
  async function editNative(index:number,change:(body:NativeBody)=>void){
    if(!fitted?.nativeBodies||!component||!snapshot||changing.current)return;
    const next=fitted.nativeBodies.map(copyNativeBody);
    try{
      changing.current=true;setNativeBusy(true);
      change(next[index]);
      delete next[index].evaluated;
      if(next[index].operations?.length)next[index].evaluated=await solidClient.current.evaluate(next[index]);
      if(!alive.current)return;
      const check=bodyGeometry(next[index]);check.dispose();
      await commitNative(next,"edit");
    }catch(e){if(alive.current)setMessage(`修改未保存：${String(e)}`);}
    finally{changing.current=false;if(alive.current)setNativeBusy(false);}
  }
  async function commitNative(next:NativeBody[],mode:"edit"|"undo"|"redo"){
    if(!fitted?.nativeBodies||!component||!snapshot)return;
    const key=docKeyOf(component),previous=fitted.nativeBodies;
    // Construct and persist before touching the visible model or undo history.
    const template=buildPartGroup({...fitted,nativeBodies:next});
    try{await save({...snapshot,parts:{...snapshot.parts,[key]:{...snapshot.parts[key],nativeBodies:next}}});}
    catch(e){template.traverse(o=>{if(o instanceof THREE.Mesh)o.geometry.dispose();});throw e;}
    if(!alive.current){template.traverse(o=>{if(o instanceof THREE.Mesh)o.geometry.dispose();});return;}
    const history=histories.current.get(key)??{undo:[],redo:[]};
    if(mode==="edit"){history.undo.push(previous);history.redo=[];}else if(mode==="undo"){history.undo.pop();history.redo.push(previous);}else{history.redo.pop();history.undo.push(previous);}
    if(history.undo.length>10)history.undo.shift();histories.current.set(key,history);
    fitted.nativeBodies=next;snapshot.parts[key].nativeBodies=next;
    rebuildInstances(key,template);setEditVer(v=>v+1);setPickedBody(null);
    setMessage(`已保存 ${component.name} 的 Feudal3D 特征；同配置实例已同步。配合记录保留，修改后需重新核查。`);
  }
  async function historyNative(mode:"undo"|"redo"){
    if(!component||changing.current)return;const next=histories.current.get(docKeyOf(component))?.[mode].at(-1);if(!next)return;
    changing.current=true;setNativeBusy(true);try{await commitNative(next,mode);}catch(e){setMessage(String(e));}finally{changing.current=false;if(alive.current)setNativeBusy(false);}
  }
  async function resetNative(){
    if(!component||!snapshot||!fitted||changing.current)return;
    const row=snapshot.parts[docKeyOf(component)];if(!row.mesh)return;
    changing.current=true;setNativeBusy(true);
    try{await commitNative((row.bodyMeshes?.length?row.bodyMeshes:[row.mesh]).map((m,i)=>reconstructBody(m,`实体 ${i+1}`)),"edit");}
    catch(e){if(alive.current)setMessage(`重置未保存：${String(e)}`);}
    finally{changing.current=false;if(alive.current)setNativeBusy(false);}
  }

  /** 特征尺寸编辑：改 min/max 或 dia/depth 后重建该零件的全部实例 */
  function editFeature(featIdx: number, patch: (f: ReverseFeature) => void) {
    if (!fitted || !component) return;
    const f = fitted.features[featIdx];
    if (!f) return;
    patch(f);
    setEditVer(v => v + 1);
    rebuildInstances(docKeyOf(component));
  }
  function editCut(cutIdx: number, dia: number) {
    if (!fitted) return;
    const cut = fitted.cuts[cutIdx];
    if (!cut) return;
    cut.dia = dia;
    setEditVer(v => v + 1);
    rebuildInstances(docKeyOf(component!));
  }
  function rebuildInstances(key: string, prepared?:THREE.Group) {
    if (!root || !snapshot) return;
    const fitted = fittedCache.current.get(key);
    if (!fitted) return;
    const template=prepared??buildPartGroup(fitted);
    for (const comp of snapshot.components) {
      if (comp.assembly || comp.suppressed || docKeyOf(comp) !== key) continue;
      const node = nodeOfIn(root, comp.id);
      if (!node) continue;
      const old = node.children.find(c => c.userData.isPartInstance);
      if (old) {node.remove(old);old.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();for(const m of Array.isArray(o.material)?o.material:[o.material])m.dispose();}});}
      const inst = template.clone(true);
      inst.traverse(o => { o.userData.componentId = comp.id; if ((o as THREE.Mesh).isMesh) { const m = o as THREE.Mesh; m.material = Array.isArray(m.material) ? m.material.map(x => x.clone()) : m.material.clone(); } });
      node.add(inst);
    }
  }
  function nodeOfIn(parent: THREE.Object3D, id: string): THREE.Object3D | null {
    for (const c of parent.children) {
      if (c.name === id) return c;
      const r = nodeOfIn(c, id);
      if (r) return r;
    }
    return null;
  }
  function refitSelected() {
    if (!fitted || !component || !snapshot) return;
    const row = snapshot.parts[docKeyOf(component)];
    if (!row?.mesh) return;
    try {
      const r = reverseFitPart2({
        qMm: row.mesh.qMm, minMm: row.mesh.minMm, pos: row.mesh.pos, idx: row.mesh.idx,
        cylinders: (row.cylinders ?? []).map(c => ({ axis: c.axisM.map(v => v * 1000), center: c.centerM.map(v => v * 1000), rMm: c.rMm, lenMm: c.lenMm })),
      });
      fitted.features = r.features; fitted.cuts = r.cuts; fitted.report = r.report; fitted.error = undefined;
      rebuildInstances(docKeyOf(component));
      setEditVer(v => v + 1);
      setMessage(`「${component.name}」已重新拟合：${r.features.length} 个特征、${r.cuts.length} 个孔位`);
    } catch (e) { setMessage(`重新拟合失败：${String(e)}`); }
  }

  return <div style={{ position: "absolute", inset: 0, zIndex: 30, background: "#eef2f7", display: "flex", flexDirection: "column" }}>
    <header style={{ display: "flex", gap: 8, padding: 10, flexWrap: "wrap", background: "white", alignItems: "center" }}>
      <strong>Feudal3D · 装配</strong><button disabled={busy||nativeBusy} onClick={capture}>{busy ? "读取中…" : "读取当前 SolidWorks 装配"}</button>
      <button disabled={busy||nativeBusy} onClick={() => upload.current?.click()}>打开装配文件</button><input hidden ref={upload} type="file" accept=".json" onChange={async e => { try { const f = e.target.files?.[0]; if (f) await accept(validate(JSON.parse(await f.text()))); } catch (err) { setMessage(String(err)); } e.target.value = ""; }} />
      <button disabled={!snapshot || nativeBusy} onClick={() => { if (!snapshot) return; const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot)], { type: "application/json" })); const a = document.createElement("a"); a.href = url; a.download = snapshot.name.replace(/\.[^.]+$/, "") + ".f3d.json"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }}>保存装配文件</button>
      <button onClick={() => setFit(f => f + 1)}>适应窗口</button><button onClick={() => { setSelected(""); setPickedBody(null); setIsolated(null); setMateId(""); setHidden(new Set()); poseOrig.current.forEach((_, id) => resetPose(id)); }}>显示全部</button><button onClick={onClose}>返回零件建模</button>
    </header>
    <div style={{ padding: "6px 12px", background: "#e1eaf5" }}>{message}</div>
    <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
      <aside style={{ width: "clamp(190px, 28vw, 320px)", overflow: "auto", background: "white", padding: 10, flexShrink: 0 }}>
        <strong>{snapshot?.name || "尚未导入装配"}</strong><div style={{ fontSize: 12, color: "#64748b", margin: "8px 0" }}>配置：{snapshot?.configuration || "—"} · Feudal3D 原生拉伸 / 保形导入体</div>
        <div style={{ display: "flex", gap: 6 }}><button onClick={() => setTab("tree")}>装配层级 {snapshot?.components.length || 0}</button><button onClick={() => setTab("mates")}>装配关系 {snapshot?.mates.length || 0}</button></div>
        {tab === "tree" ? tree("") : <><input placeholder="搜索配合" value={query} onChange={e => setQuery(e.target.value)} />{selected && <button onClick={() => setSelected("")}>取消组件筛选</button>}{mates.map(m => <button key={m.id} style={{ display: "block", width: "100%", textAlign: "left", marginTop: 5, background: mateId === m.id ? "#dbeafe" : "white" }} onClick={() => setMateId(m.id)}>{m.name} · {m.type.replace("swMate", "")}<small style={{ display: "block" }}>{m.scope || "顶层"}{m.suppressed ? " · 压缩" : ""}</small></button>)}</>}
      </aside>
      <main style={{ flex: 1, position: "relative", minWidth: 0 }}>
        <Canvas camera={{ position: [2, 2, 2], fov: 42 }}><color attach="background" args={["#edf1f7"]} /><hemisphereLight args={["#ffffff", "#667788", 2]} /><directionalLight position={[5, 8, 5]} intensity={2} />{root && <View root={root} fit={fit} version={editVer} selected={highlights} hidden={hidden} isolated={isolated} onSelect={(id,pick) => { setSelected(id);setPickedBody(pick??null);setMateId(""); setPose({ x: 0, y: 0, z: 0 }); }} />}</Canvas>
        <div style={{ position: "absolute", bottom: 12, left: 12, right: 12, background: "#fffffff0", padding: 10, borderRadius: 8, maxHeight: "45%", overflow: "auto" }}>
          {component && <div><b>{component.name}</b> · {component.fixed ? "固定" : "浮动"} · {component.configuration}<div style={{ fontSize: 12 }}>{component.path}</div><button onClick={() => setTab("mates")}>查看此组件配合</button><button onClick={()=>{setIsolated(isolated?null:component.id);setFit(v=>v+1);}}>{isolated?"返回整机":"单独查看 / 编辑"}</button><button onClick={()=>{setSelected("");setPickedBody(null);setIsolated(null);}}>取消选择</button></div>}
          {component && !component.assembly && fitted && <div style={{ marginTop: 6 }}>
            {fitted.error ? <div style={{ color: "#b91c1c" }}>重建失败：{fitted.error}</div> : fitted.nativeBodies ? <>
              <button disabled={nativeBusy} onClick={()=>{resetNative().catch(e=>setMessage(String(e)));}}>恢复此零件的源构造</button>
              <button disabled={nativeBusy||!histories.current.get(docKeyOf(component))?.undo.length} onClick={()=>{void historyNative("undo");}}>撤销零件修改</button>
              <button disabled={nativeBusy||!histories.current.get(docKeyOf(component))?.redo.length} onClick={()=>{void historyNative("redo");}}>重做零件修改</button>
              <button disabled={nativeBusy} onClick={()=>onOpenPart?.({name:component.name,features:[],nativeBodies:fitted.nativeBodies!.map(copyNativeBody),partKey:docKeyOf(component),sourcePath:snapshot!.sourcePath,capturedAt:snapshot!.capturedAt})}>在普通零件建模页面编辑</button>
              <Feudal3dFeatureTree bodies={fitted.nativeBodies} busy={nativeBusy} version={editVer} onChange={editNative}/>
              <Feudal3dBodyEditor key={component.id} bodies={fitted.nativeBodies} pick={pickedBody} busy={nativeBusy} onChange={editNative} onCancel={()=>solidClient.current.dispose()}/>
              {fitted.nativeBodies.map((body,i)=>body.type==="importedBody"?<details key={`${selected}-${i}`}><summary>实体 {i+1} · 导入体尺寸</summary><NumRow key={`${selected}-${i}-scale-${editVer}`} label="局部尺寸比例" fields={[["X",body.scale[0]],["Y",body.scale[1]],["Z",body.scale[2]]]} onEdit={(ax,v)=>{void editNative(i,b=>{if(b.type==="importedBody")b.scale["XYZ".indexOf(ax)]=v;});}}/></details>:null)}
            </> : <>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <span style={{ fontSize: 12 }}>
                  盒 {fitted.features.filter(f => f.type === "box").length} · 圆柱 {fitted.features.filter(f => f.type === "extrudeCircle").length}
                  {fitted.report ? ` · 孔位 ${fitted.report.cuts} · 体积比 ${fitted.report.volumeRatio.toFixed(2)}` : ""}
                </span>
                <button onClick={refitSelected}>重新拟合</button>
                <button onClick={() => onOpenPart?.({ name: component.name, features: fitted.features })}>在 Feudal3D 零件建模中编辑 →</button>
              </div>
              <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 3 }}>
                {fitted.features.map((f, i) => f.type === "box" ? <NumRow key={i} label={f.name}
                  fields={[["X", f.max[0] - f.min[0]], ["Y", f.max[1] - f.min[1]], ["Z", f.max[2] - f.min[2]]]}
                  onEdit={(ax, v) => editFeature(i, f2 => { if (f2.type !== "box") return; const k = ax === "X" ? 0 : ax === "Y" ? 1 : 2; f2.max[k] = f2.min[k] + v; })} />
                  : <NumRow key={i} label={f.name}
                    fields={[["Ø", f.dia], ["长", f.depth]]}
                    onEdit={(ax, v) => editFeature(i, f2 => { if (f2.type !== "extrudeCircle") return; if (ax === "Ø") f2.dia = v; else f2.depth = v; })} />)}
                {fitted.cuts.map((cut, i) => <NumRow key={`c${i}`} label={`${cut.name}（孔）`} color="#c2410c"
                  fields={[["Ø", cut.dia]]}
                  onEdit={(_ax, v) => editCut(i, v)} />)}
              </div>
              {fitted.report?.notes.length ? <small style={{ color: "#765313" }}>{fitted.report.notes.join("；")}</small> : null}
            </>}
          </div>}
          {component && <div style={{ marginTop: 6, display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ fontSize: 12 }}>位姿平移 mm：</span>
            {(["x", "y", "z"] as const).map(ax => <input key={ax} type="number" step="1" value={pose[ax]} onChange={e => setPose(p => ({ ...p, [ax]: Number(e.target.value) || 0 }))} style={{ width: 64 }} aria-label={`平移 ${ax.toUpperCase()}`} />)}
            <button onClick={() => applyPose(component.id, pose)}>应用平移</button>
            <button onClick={() => resetPose(component.id)}>复位位姿</button>
          </div>}
          {chosenMate && <div><b>{chosenMate.name}</b> · {chosenMate.type} · {chosenMate.alignment}<div>{chosenMate.entities.map(e => `${e.componentId || "装配原点"} (${e.type})`).join(" ↔ ")}</div>{chosenMate.dimensionSI !== undefined && <div>配合值：{chosenMate.dimensionSI}（SI）</div>}<details><summary>配合引用与参数</summary><pre style={{ whiteSpace: "pre-wrap" }}>{JSON.stringify(chosenMate, null, 2)}</pre></details></div>}
          <div style={{ color: "#765313", fontSize: 12, marginTop: 6 }}>Feudal3D 自行生成等截面拉伸（含孔轮廓），复杂构造保留源网格边界。新读取弦高目标 0.02 mm、坐标量化 0.001 mm；不是原始曲面的数学精确副本。装配层级、位姿、配合参数保留，尚未实现独立配合求解。</div>
          {!!snapshot?.warnings.length && <details><summary>读取提示 {snapshot.warnings.length}</summary>{snapshot.warnings.map((w, i) => <div key={i}>{w}</div>)}</details>}
        </div>
      </main>
    </div>
  </div>;
}

function NumRow({ label, fields, onEdit, color }: { label: string; fields: [string, number][]; onEdit: (field: string, value: number) => void; color?: string }) {
  return <div style={{ display: "flex", gap: 5, alignItems: "center", fontSize: 12 }}>
    <span style={{ width: 118, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color }}>{label}</span>
    {fields.map(([ax, v]) => <label key={ax} style={{ display: "flex", gap: 2, alignItems: "center" }}>
      {ax}<input type="number" step="0.1" defaultValue={Number(v.toFixed(3))}
        onBlur={e => { const n = Number(e.target.value); if (Number.isFinite(n) && n > 0.05 && n!==Number(v.toFixed(3))) onEdit(ax, n); }}
        style={{ width: 62 }} />
    </label>)}
  </div>;
}
