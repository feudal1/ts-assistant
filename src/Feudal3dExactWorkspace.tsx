import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { TrackballControls } from "@react-three/drei";
import * as THREE from "three";

type Component = { id:string; parentId:string; name:string; path:string; configuration:string; assembly:boolean; suppressed:boolean; hidden:boolean; fixed:boolean; transformSI?:number[] };
type Operation = { type:string; name:string; origin?:number[]; axis?:number[]; diameter?:number; depth?:number; size?:number[]; radius?:number; edges?:number[]; face?:number };
type PartDefinition = { id:string; key:string; path:string; configuration:string; sourceSolidCount:number; sourceVolumeMm3:number };
type Manifest = { name:string; components:Component[]; mates:any[]; parts:Record<string,PartDefinition>; failures:any[] };
type PartState = { id:string; revision:number; operations:Operation[]; volumeMm3:number; baseVolumeDifferenceMm3:number; baseVolumeMm3:number; solidCount:number; edgeCount:number; valid:boolean; sourceFeatures:any[]; mesh:{positions:number[];indices:number[];groups:{start:number;count:number;face:number}[];faces:{id:number;type:string;areaMm2:number;center:number[];normal:number[]}[]} };
const API="/api/feudal-exact";
async function request<T>(path:string, body?:unknown):Promise<T>{ const r=await fetch(API+path,{method:body===undefined?"GET":"POST",headers:{"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)}); const d=await r.json();if(!r.ok||d.error)throw new Error(d.error||`HTTP ${r.status}`);return d; }
function swMatrix(a?:number[]){if(!a)return new THREE.Matrix4();const k=a[12]||1;return new THREE.Matrix4().set(a[0]*k,a[3]*k,a[6]*k,a[9]*1000,a[1]*k,a[4]*k,a[7]*k,a[10]*1000,a[2]*k,a[5]*k,a[8]*k,a[11]*1000,0,0,0,1);}

function Scene({model,fit,onPick}:{model:THREE.Group;fit:number;onPick:(id:string,face:number,point:number[])=>void}){
  const {camera,size}=useThree();const orbit=useRef<any>(null);
  useEffect(()=>{const b=new THREE.Box3().setFromObject(model);if(b.isEmpty())return;const c=b.getCenter(new THREE.Vector3()),r=Math.max(b.getSize(new THREE.Vector3()).length()/2,.1);const cam=camera as THREE.PerspectiveCamera;cam.up.set(0,0,1);const half=Math.min(cam.fov*Math.PI/360,Math.atan(Math.tan(cam.fov*Math.PI/360)*size.width/size.height));cam.position.copy(c).add(new THREE.Vector3(1,-1,.8).normalize().multiplyScalar(r/Math.sin(half)*1.08));cam.near=r/10000;cam.far=r*1000;cam.updateProjectionMatrix();cam.lookAt(c);orbit.current?.target.copy(c);orbit.current?.update();},[model,camera,size.width,size.height,fit]);
  return <><primitive object={model} onClick={(e:any)=>{if(e.delta>5)return;e.stopPropagation();const p=e.object.worldToLocal(e.point.clone());onPick(e.object.userData.componentId,e.faceIndex,[p.x,p.y,p.z]);}}/><TrackballControls ref={orbit} makeDefault rotateSpeed={1.35} staticMoving/></>;
}

export default function Feudal3dExactWorkspace({onClose}:{onClose:()=>void}){
  const [manifest,setManifest]=useState<Manifest|null>(null);const [parts,setParts]=useState<Record<string,PartState>>({});
  const [message,setMessage]=useState("正在启动精确实体内核…");const [busy,setBusy]=useState(false);const [selected,setSelected]=useState("");
  const [isolated,setIsolated]=useState(false);const [showMates,setShowMates]=useState(false);const [hidden,setHidden]=useState(new Set<string>());const [fit,setFit]=useState(0);
  const [faceId,setFaceId]=useState<number|null>(null);const [kind,setKind]=useState("cutCylinder");const [origin,setOrigin]=useState([0,0,0]);const [axis,setAxis]=useState([0,0,1]);
  const [diameter,setDiameter]=useState(5);const [depth,setDepth]=useState(10);const [boxSize,setBoxSize]=useState([10,10,10]);const [radius,setRadius]=useState(1);const [edgeText,setEdgeText]=useState("1");
  const [editing,setEditing]=useState<number|null>(null);const [redo,setRedo]=useState<Operation[]>([]);
  useEffect(()=>{let live=true;(async()=>{const m=await request<Manifest>("/manifest");if(!live)return;setManifest(m);const entries=Object.values(m.parts);for(let i=0;i<entries.length;i++){try{const p=await request<PartState>("/part/"+entries[i].id);if(!live)return;setParts(old=>({...old,[p.id]:p}));setMessage(`精确实体已加载 ${i+1}/${entries.length}`);}catch(e){if(live)setMessage(`零件加载失败：${entries[i].path} · ${String(e)}`);return;}}if(live)setMessage(`已加载 ${entries.length} 个精确零件定义 · ${m.components.length} 个装配组件 · ${m.mates.length} 条原始配合`);})().catch(e=>{if(live)setMessage(String(e));});return()=>{live=false;};},[]);
  const byKey=useMemo(()=>new Map(Object.values(manifest?.parts||{}).map(p=>[p.key,p.id])),[manifest]);
  const component=manifest?.components.find(c=>c.id===selected);const partId=component?byKey.get(component.path+"|"+component.configuration):undefined;const part=partId?parts[partId]:undefined;
  const geometries=useMemo(()=>{const map=new Map<string,THREE.BufferGeometry>();for(const p of Object.values(parts)){const g=new THREE.BufferGeometry();g.setAttribute("position",new THREE.Float32BufferAttribute(p.mesh.positions,3));g.setIndex(p.mesh.indices);g.computeVertexNormals();map.set(p.id,g);}return map;},[parts]);
  useEffect(()=>()=>{geometries.forEach(g=>g.dispose());},[geometries]);
  const model=useMemo(()=>{
    const root=new THREE.Group();if(!manifest)return root;
    const nodes=new Map<string,THREE.Group>();const world=new Map(manifest.components.map(c=>[c.id,swMatrix(c.transformSI)]));
    for(const c of manifest.components){const group=new THREE.Group();group.name=c.name;group.userData.componentId=c.id;group.visible=!c.suppressed&&!c.hidden;nodes.set(c.id,group);
      const id=byKey.get(c.path+"|"+c.configuration),geometry=id?geometries.get(id):undefined;
      if(geometry&&!c.assembly){const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color:"#c8d1dc",metalness:.25,roughness:.45,side:THREE.DoubleSide}));mesh.userData.componentId=c.id;group.add(mesh);}
    }
    for(const c of manifest.components){const node=nodes.get(c.id)!;const parent=nodes.get(c.parentId);node.matrixAutoUpdate=false;node.matrix.copy(parent?world.get(c.parentId)!.clone().invert().multiply(world.get(c.id)!):world.get(c.id)!);(parent||root).add(node);}
    if(isolated&&selected){const node=nodes.get(selected);if(node){root.clear();root.add(node);node.matrix.identity();node.visible=true;}}
    return root;
  },[manifest,byKey,geometries,isolated,isolated?selected:""]);
  useEffect(()=>()=>{model.traverse(n=>{if(n instanceof THREE.Mesh)for(const m of Array.isArray(n.material)?n.material:[n.material])m.dispose();});},[model]);
  useEffect(()=>{model.traverse(n=>{if(!(n instanceof THREE.Mesh))return;const id=n.userData.componentId as string;const yes=id===selected||id?.startsWith(selected+"/");(n.material as THREE.MeshStandardMaterial).emissive.set(yes&&!isolated?"#935100":"#000000");n.visible=![...hidden].some(h=>id===h||id?.startsWith(h+"/"));});},[model,selected,hidden,isolated]);
  function choose(id:string){setSelected(id);setFaceId(null);setEditing(null);setRedo([]);}
  function pick(id:string,triangle:number,point:number[]){choose(id);const c=manifest?.components.find(x=>x.id===id);const key=c?byKey.get(c.path+"|"+c.configuration):undefined;const p=key?parts[key]:undefined;const group=p?.mesh.groups.find(g=>triangle*3>=g.start&&triangle*3<g.start+g.count);const face=p?.mesh.faces.find(f=>f.id===group?.face);if(face){setFaceId(face.id);setOrigin(point.map((v,i)=>v+face.normal[i]*.01));setAxis(face.normal.map(v=>-v));}}
  async function commit(operations:Operation[],label:string){if(!part||busy)return;setBusy(true);setMessage("正在重新计算精确实体…");try{const p=await request<PartState>("/part/"+part.id,{revision:part.revision,operations});setParts(old=>({...old,[p.id]:p}));setFaceId(null);setMessage(`${label} · 有效实体 ${p.solidCount} 个 · 体积 ${p.volumeMm3.toFixed(3)} mm³ · 已保存`);return true;}catch(e){setMessage(String(e));return false;}finally{setBusy(false);}}
  function operation():Operation{const o:Operation={type:kind,name:({cutCylinder:"圆孔切除",addCylinder:"圆柱凸台",cutBox:"矩形切除",addBox:"矩形凸台",fillet:"圆角",chamfer:"倒角",extrudeFace:"曲面拉伸"} as Record<string,string>)[kind]};if(kind==="extrudeFace"){o.face=faceId||undefined;o.axis=axis;o.depth=depth;}else if(kind==="fillet"||kind==="chamfer"){o.radius=radius;o.edges=edgeText.split(/[,，\s]+/).filter(Boolean).map(Number);}else{o.origin=origin;o.axis=axis;if(kind.endsWith("Cylinder")){o.diameter=diameter;o.depth=depth;}else o.size=boxSize;}return o;}
  async function apply(){if(!part)return;const ops=part.operations.slice();if(editing===null)ops.push(operation());else ops[editing]=operation();if(await commit(ops,editing===null?"已新增特征":"已更新特征")){setEditing(null);setRedo([]);}}
  function edit(i:number){if(!part)return;const o=part.operations[i];setEditing(i);setKind(o.type);if(o.face)setFaceId(o.face);if(o.origin)setOrigin(o.origin);if(o.axis)setAxis(o.axis);if(o.diameter)setDiameter(o.diameter);if(o.depth)setDepth(o.depth);if(o.size)setBoxSize(o.size);if(o.radius)setRadius(o.radius);if(o.edges)setEdgeText(o.edges.join(","));}
  const mateAssemblyId=!selected?"":(component?.assembly?selected:(component?.parentId||""));
  const related=manifest?.mates.filter(m=>(m.scope||"")===mateAssemblyId)||[];
  const tree=useMemo(()=>{const m=new Map<string,Component[]>();for(const c of manifest?.components||[])m.set(c.parentId,[...(m.get(c.parentId)||[]),c]);return m;},[manifest]);
  function branch(parent:string,level=0):React.ReactNode{return(tree.get(parent)||[]).map(c=><div key={c.id}><div style={{padding:"5px 0",paddingLeft:level*10,background:selected===c.id?"#dbeafe":undefined,display:"flex",gap:4}}><input aria-label={`显隐 ${c.id}`} type="checkbox" checked={!hidden.has(c.id)&&!c.suppressed&&!c.hidden} disabled={c.suppressed||c.hidden} onChange={()=>setHidden(h=>{const n=new Set(h);n.has(c.id)?n.delete(c.id):n.add(c.id);return n;})}/><button style={{border:0,background:"none",textAlign:"left",overflowWrap:"anywhere"}} onClick={()=>choose(c.id)}>{c.assembly?"▣":"◇"} {c.name}{c.suppressed?" [压缩]":""}</button></div>{branch(c.id,level+1)}</div>);}
  function triple(label:string,value:number[],setter:(v:number[])=>void){return <div style={{display:"flex",gap:4,alignItems:"center",margin:"5px 0"}}><span style={{width:55}}>{label}</span>{value.map((v,i)=><input key={i} aria-label={`${label} ${"XYZ"[i]}`} type="number" step="0.1" value={v} onChange={e=>{const n=value.slice();n[i]=Number(e.target.value);setter(n);}} style={{width:70}}/>)}</div>;}
  return <div style={{position:"absolute",inset:0,zIndex:40,display:"flex",flexDirection:"column",background:"#eef2f7"}}>
    <header style={{padding:10,display:"flex",gap:7,flexWrap:"wrap",background:"white",alignItems:"center"}}><strong>Feudal3D · 精确实体</strong><button onClick={()=>setFit(x=>x+1)}>适应窗口</button><button disabled={!part} onClick={()=>setIsolated(v=>!v)}>{isolated?"返回装配":"单独编辑零件"}</button><button onClick={()=>setShowMates(v=>!v)}>{showMates?"零件编辑":"装配关系"}</button><button onClick={onClose}>返回建模</button></header>
    <div role="status" style={{padding:"6px 12px",background:"#e1eaf5"}}>{message}</div>
    <div style={{display:"flex",flex:1,minHeight:0}}><aside style={{width:"clamp(170px,23vw,300px)",flexShrink:0,overflow:"auto",background:"white",padding:8}}><strong>{manifest?.name}</strong><div style={{fontSize:12,color:"#64748b",margin:"6px 0"}}>精确零件 {Object.keys(parts).length}/{Object.keys(manifest?.parts||{}).length}</div>{branch("")}</aside>
    <main style={{flex:1,minWidth:0,position:"relative"}}><Canvas camera={{fov:42,position:[1000,-1000,800]}}><color attach="background" args={["#edf1f7"]}/><hemisphereLight args={["white","#718096",2]}/><directionalLight position={[1000,-1000,1800]} intensity={2}/><Scene model={model} fit={fit} onPick={pick}/></Canvas>
      <section style={{position:"absolute",right:8,bottom:8,left:8,maxHeight:"48%",overflow:"auto",background:"#fffffff2",padding:10,borderRadius:8,fontSize:13}}>
        {component?<><b>{component.name}</b><div>{component.assembly?"子装配":`配置 ${component.configuration}`} · {component.fixed?"固定组件":"浮动组件"}</div></>:<div>选择零件，进入「单独编辑零件」，点选面后可添加真实切孔、凸台、切除、圆角或倒角。</div>}
        {showMates?<><div style={{color:"#805c22",margin:"6px 0"}}>保留原装配的层级、位姿及配合参数；当前编辑器尚未实现独立配合求解。零件修改后需核查配合面。</div>{related.map(m=><details key={m.id}><summary>{m.name} · {m.type} · {m.scope||"顶层"}</summary><pre style={{whiteSpace:"pre-wrap"}}>{JSON.stringify(m,null,2)}</pre></details>)}</>:part&&<>
          <div style={{fontSize:12,color:"#526579",margin:"5px 0"}}>有效实体 {part.solidCount} 个 · 体积 {part.volumeMm3.toFixed(3)} mm³ · 原始导入体积差 {part.baseVolumeDifferenceMm3.toExponential(2)} mm³</div>
          <div style={{display:"flex",gap:6,flexWrap:"wrap"}}><button disabled={busy||!part.operations.length} onClick={async()=>{const last=part.operations.at(-1)!;if(await commit(part.operations.slice(0,-1),"已撤销"))setRedo(r=>[last,...r]);}}>撤销特征</button><button disabled={busy||!redo.length} onClick={async()=>{if(await commit([...part.operations,redo[0]],"已重做"))setRedo(r=>r.slice(1));}}>重做</button><button onClick={async()=>{try{const r=await request<{path:string}>("/export/"+part.id,{});setMessage("已导出精确 STEP："+r.path);}catch(e){setMessage(String(e));}}}>导出编辑后的 STEP</button></div>
          <details open={isolated}><summary>可编辑特征 {part.operations.length} · {faceId?`已选面 ${faceId}`:"可点选实体面定位"}</summary>
            {part.operations.map((o,i)=><button key={i} onClick={()=>edit(i)} style={{display:"block",marginTop:4}}>{i+1}. {o.name}（修改参数）</button>)}
            <div style={{marginTop:8}}><select aria-label="实体操作" value={kind} onChange={e=>setKind(e.target.value)}><option value="cutCylinder">圆孔切除</option><option value="addCylinder">圆柱凸台</option><option value="cutBox">矩形切除</option><option value="addBox">矩形凸台</option><option value="fillet">圆角</option><option value="chamfer">倒角</option><option value="extrudeFace">曲面拉伸（先选面）</option></select><span> · 单位 mm</span></div>
            {kind==="extrudeFace"&&<label>拉伸深度 <input aria-label="曲面拉伸深度" type="number" value={depth} onChange={e=>setDepth(Number(e.target.value))}/></label>}
            {kind==="fillet"||kind==="chamfer"?<><label>边编号（1–{part.edgeCount}）<input aria-label="边编号" value={edgeText} onChange={e=>setEdgeText(e.target.value)}/></label><label>半径/距离<input aria-label="圆角半径" type="number" value={radius} onChange={e=>setRadius(Number(e.target.value))}/></label></>:<>{triple("位置",origin,setOrigin)}{triple("方向",axis,setAxis)}{kind.endsWith("Cylinder")?<><label>直径 <input aria-label="孔或凸台直径" type="number" value={diameter} onChange={e=>setDiameter(Number(e.target.value))} style={{width:80}}/></label><label> 深度 <input aria-label="孔或凸台深度" type="number" value={depth} onChange={e=>setDepth(Number(e.target.value))} style={{width:80}}/></label></>:triple("尺寸",boxSize,setBoxSize)}</>}
            <div style={{marginTop:6}}><button disabled={busy} onClick={apply}>{editing===null?"新增并保存特征":"重新计算并保存"}</button>{editing!==null&&<button onClick={()=>setEditing(null)}>改为新增特征</button>}</div>
          </details>
          <details><summary>原 SolidWorks 特征记录（参考）</summary><div>精确导入保留实体边界；原草图及特征历史未转换为 Feudal3D 可编辑参数。上方新增特征可修改、撤销和重算。</div>{part.sourceFeatures.map((f,i)=><div key={i}>{f.name} · {f.type}{f.suppressed?" [压缩]":""}</div>)}</details>
        </>}
      </section>
    </main></div>
  </div>;
}
