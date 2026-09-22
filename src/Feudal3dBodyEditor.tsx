import { useEffect, useState } from "react";
import type { NativeBody, NativeOperation } from "./feudal3dNative";

export type Feudal3dBodyPick={bodyIndex:number;point:number[];normal:number[]};
const names={cutCylinder:"圆孔切除",cutBox:"矩形切槽",addCylinder:"圆柱凸台",addBox:"矩形凸台",cutSketch:"草图切除",addSketch:"草图凸台",cutRevolve:"旋转切除",addRevolve:"旋转凸台"};
export default function Feudal3dBodyEditor({bodies,pick,busy,onChange,onCancel}:{bodies:NativeBody[];pick:Feudal3dBodyPick|null;busy:boolean;onChange:(index:number,change:(body:NativeBody)=>void)=>Promise<void>;onCancel:()=>void}){
  const [index,setIndex]=useState(0),[editing,setEditing]=useState<string|null>(null);
  const [kind,setKind]=useState<NativeOperation["type"]>("cutCylinder");
  const [origin,setOrigin]=useState([0,0,0]),[axis,setAxis]=useState([0,0,1]);
  const [diameter,setDiameter]=useState(6),[depth,setDepth]=useState(20),[width,setWidth]=useState(10),[height,setHeight]=useState(10);
  function locate(type:NativeOperation["type"]){if(!pick)return;const direction=type.startsWith("cut")?-1:1;setOrigin(pick.point.map((v,i)=>v-pick.normal[i]*direction*.01));setAxis(pick.normal.map(v=>v*direction));}
  useEffect(()=>{if(!pick)return;setIndex(pick.bodyIndex);setEditing(null);locate(kind);},[pick]);
  const body=bodies[index];
  function edit(op:NativeOperation){setKind(op.type);setOrigin([...op.origin]);setAxis([...op.axis]);setDiameter(op.diameter);setDepth(op.depth);setWidth(op.width);setHeight(op.height);setEditing(op.id);}
  function triple(label:string,value:number[],set:(next:number[])=>void){return <label style={{display:"flex",gap:4,alignItems:"center",marginTop:5}}>{label}{value.map((v,i)=><input key={i} aria-label={`${label} ${"XYZ"[i]}`} type="number" step="0.1" value={v} onChange={e=>{const next=[...value];next[i]=Number(e.target.value);set(next);}} style={{width:70}}/>)}</label>;}
  async function apply(){if(!body)return;const op:NativeOperation={id:editing??crypto.randomUUID(),type:kind,name:names[kind],origin,axis,diameter,depth,width,height};await onChange(index,b=>{b.operations=editing?(b.operations??[]).map(o=>o.id===editing?op:o):[...(b.operations??[]),op];});}
  return <details open style={{borderTop:"1px solid #ccd5df",marginTop:8,paddingTop:6}}><summary>切孔 / 切槽 / 凸台</summary>
    <div style={{fontSize:12,margin:"5px 0"}}>在模型上点选目标面定位，再设置尺寸。追加特征可修改、撤销，并随装配文件保存。</div>
    <fieldset disabled={busy} style={{border:0,padding:0,margin:0}}>
      <label>目标实体 <select aria-label="目标实体" value={index} onChange={e=>{setIndex(Number(e.target.value));setEditing(null);}}>{bodies.map((b,i)=><option key={i} value={i}>{b.name}</option>)}</select></label>
      <label style={{marginLeft:8}}>操作 <select aria-label="追加特征类型" value={kind} onChange={e=>{const type=e.target.value as NativeOperation["type"];setKind(type);locate(type);setEditing(null);}}>{Object.entries(names).filter(([type])=>!type.endsWith("Sketch")).map(([type,name])=><option key={type} value={type}>{name}</option>)}</select></label>
      {triple("起点 mm",origin,setOrigin)}{triple("方向",axis,setAxis)}
      <div style={{display:"flex",gap:8,flexWrap:"wrap",marginTop:6}}>
        {kind.endsWith("Cylinder")?<label>直径 mm <input aria-label="特征直径" type="number" min="0.001" step="0.1" value={diameter} onChange={e=>setDiameter(Number(e.target.value))} style={{width:80}}/></label>:<><label>宽 mm <input aria-label="特征宽度" type="number" min="0.001" value={width} onChange={e=>setWidth(Number(e.target.value))} style={{width:80}}/></label><label>高 mm <input aria-label="特征高度" type="number" min="0.001" value={height} onChange={e=>setHeight(Number(e.target.value))} style={{width:80}}/></label></>}
        <label>深度 mm <input aria-label="特征深度" type="number" min="0.001" step="0.1" value={depth} onChange={e=>setDepth(Number(e.target.value))} style={{width:80}}/></label>
        <button onClick={()=>{void apply();}}>{editing?"更新特征":"新增特征"}</button>{editing&&<button onClick={()=>setEditing(null)}>改为新增</button>}
      </div>
      {!!body?.operations?.length&&<div style={{marginTop:8}}>{body.operations.filter(op=>!op.type.endsWith("Sketch")).map((op,i)=><div key={op.id} style={{display:"flex",gap:6,marginTop:4}}><button onClick={()=>edit(op)}>{i+1}. {op.name} · 深 {op.depth} mm（编辑）</button><button aria-label={`删除特征 ${i+1}`} onClick={()=>{void onChange(index,b=>{b.operations=b.operations?.filter(o=>o.id!==op.id);});if(editing===op.id)setEditing(null);}}>删除</button></div>)}</div>}
    </fieldset>
    {busy&&<div role="status">正在计算实体… <button onClick={onCancel}>取消计算</button></div>}
  </details>;
}
