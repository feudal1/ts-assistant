import {hintChipStyle,cardStyle,titleStyle,modeBadgeStyle,msgStyle,treePanelStyle,treeTabRowStyle,treeTabBtnStyle,treeListStyle,treeItemStyle,treeItemSelectedStyle,treeItemNameStyle,treeItemTypeStyle,codePreStyle,miniBtnStyle,miniPrimaryBtnStyle} from "./feudal3dPanelStyles";
import {useEffect,useRef,useState} from "react";
import type {Feudal3dEngine,Feudal3dMode} from "./feudal3dEngine";
import {restore,save,type Feudal3dPartHandoff} from "./Feudal3dAssembly";
import {bodyGeometry,copyNativeBody,type NativeBody,type NativeOperation} from "./feudal3dNative";
import {copyFeudal3dText,feudal3dPartNameOf} from "./feudal3dLog";

import {type Feudal3dBodyPick} from "./Feudal3dBodyEditor";
import {Feudal3dSolidClient} from "./feudal3dSolidClient";

export default function Feudal3dNativePartEditor({part,engine,onClose,mode,engineMessage}:{engineMessage:string;mode:Feudal3dMode;part:Feudal3dPartHandoff;engine:Feudal3dEngine;onClose:()=>void}){
  const [bodies,setBodies]=useState(part.nativeBodies!),[_pick,setPick]=useState<Feudal3dBodyPick|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState("在基准面或已有实体上画草图并拉伸。保存会写入当前项目，不必单独导出零件。"),[treeOpen,setTreeOpen]=useState(true),[treeTab,setTreeTab]=useState<"tree"|"code">("tree"),[selected,setSelected]=useState(""),[nameCopied,setNameCopied]=useState(false);
  const history=useRef<{undo:NativeBody[][];redo:NativeBody[][]}>({undo:[],redo:[]}),client=useRef(new Feudal3dSolidClient()),lock=useRef(false),alive=useRef(true),prevCount=useRef(-1);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;client.current.dispose();engine.setNativeCommit(null);engine.hideNativeBodies();};},[engine]);
  useEffect(()=>{engine.showNativeBodies(bodies,setPick,prevCount.current<=0);prevCount.current=bodies.length;},[bodies,engine]);
  async function change(index:number,mutate:(b:NativeBody)=>void){
    if(lock.current)return;lock.current=true;setBusy(true);
    try{const next=bodies.map(copyNativeBody);mutate(next[index]);delete next[index].evaluated;if(next[index].operations?.length)next[index].evaluated=await client.current.evaluate(next[index]);const g=bodyGeometry(next[index]);g.dispose();if(!alive.current)return;history.current.undo.push(bodies);if(history.current.undo.length>10)history.current.undo.shift();history.current.redo=[];setBodies(next);setPick(null);setMessage("修改尚未保存到项目");}
    catch(e){if(alive.current)setMessage(`修改失败：${String(e)}`);}finally{lock.current=false;if(alive.current)setBusy(false);}
  }
  async function applyNative(index:number,op:NativeOperation){
    if(lock.current)return;lock.current=true;setBusy(true);
    try{
      const next=bodies.map(copyNativeBody);
      if(index<0){
        if(!op.profile)throw new Error("没有草图轮廓，无法生成基体");
        next.push({type:"extrusion",name:`实体 ${next.length+1}`,origin:[...op.origin],x:[...op.profile.x],y:[...op.profile.y],axis:[...op.axis],depth:op.depth,loops:op.profile.loops.map(l=>l.map(p=>[...p]))});
        const g=bodyGeometry(next[next.length-1]);g.dispose();
      }else{
        const b=next[index];
        if(op.id===`base:${index}`&&b.type==="extrusion"&&op.profile){b.origin=op.origin;b.axis=op.axis;b.x=op.profile.x;b.y=op.profile.y;b.depth=op.depth;b.loops=op.profile.loops;}
        else{const existing=b.operations?.some(o=>o.id===op.id);b.operations=existing?b.operations!.map(o=>o.id===op.id?op:o):[...(b.operations??[]),op];}
        delete next[index].evaluated;
        if(next[index].operations?.length)next[index].evaluated=await client.current.evaluate(next[index]);
        const g=bodyGeometry(next[index]);g.dispose();
      }
      if(!alive.current)return;
      history.current.undo.push(bodies);if(history.current.undo.length>10)history.current.undo.shift();history.current.redo=[];
      setBodies(next);setPick(null);setMessage(index<0?"已生成基体，尚未保存到项目":"修改尚未保存到项目");
    }catch(e){if(alive.current)setMessage(`修改失败：${String(e)}`);}finally{lock.current=false;if(alive.current)setBusy(false);}
  }
  useEffect(()=>{engine.setNativeCommit((index,op)=>{void applyNative(index,op);});return()=>engine.setNativeCommit(null);},[bodies,engine]);
  function travel(mode:"undo"|"redo"){const next=history.current[mode].pop();if(!next)return;history.current[mode==="undo"?"redo":"undo"].push(bodies);setBodies(next);setPick(null);setMessage("修改尚未保存到项目");}
  async function persist(close=false){if(lock.current)return;lock.current=true;setBusy(true);try{const s=await restore();if(!s||!part.partKey||!s.parts[part.partKey])throw new Error("找不到对应项目零件，请从装配页重新打开");await save({...s,parts:{...s.parts,[part.partKey]:{...s.parts[part.partKey],nativeBodies:bodies}}});if(alive.current){setMessage("已保存到项目，同零件的实例会一起更新。");if(close)onClose();}}catch(e){if(alive.current)setMessage(`保存失败：${String(e)}`);}finally{lock.current=false;if(alive.current)setBusy(false);}}
  const nodes=bodies.flatMap((b,i)=>[{id:`base:${i}`,body:i,name:b.type==="extrusion"?`拉伸 ${i+1}`:b.type==="revolve"?`旋转 ${i+1}`:`导入实体 ${i+1}`,type:b.type==="extrusion"?"拉伸":b.type==="revolve"?"旋转":"基体",op:undefined as string|undefined},...(b.operations??[]).map(op=>({id:op.id,body:i,name:op.name,type:op.type.startsWith("cut")?"切除":"凸台",op:op.id}))]);
  const node=nodes.find(n=>n.id===selected);
  const blocked=busy||mode!=="select";
  return <div style={hintChipStyle}>
    <div style={cardStyle}>
      <div style={titleStyle}>Feudal3D <button style={miniPrimaryBtnStyle} disabled={blocked} onClick={()=>void persist()}>保存到项目</button><button style={miniBtnStyle} disabled={blocked} onClick={()=>void persist(true)}>装配</button><span style={modeBadgeStyle(mode)}>{mode==="select"?"选择面":mode==="sketch"?"草图":mode==="extrude"?"拉伸":"倒圆角"}</span><span style={{fontWeight:400,color:"#6b7280"}}>实体 ×{bodies.length}</span></div>
      <div title={part.name} style={{marginTop:4,maxWidth:430,display:"flex",alignItems:"center",gap:6}}>
        <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{part.name}</span>
        <button style={{...miniBtnStyle,padding:"1px 8px",fontSize:11,flexShrink:0}} title={`复制零件名：${feudal3dPartNameOf(part.name)}`} onClick={()=>{void (async()=>{const ok=await copyFeudal3dText(feudal3dPartNameOf(part.name));setNameCopied(ok);if(ok)window.setTimeout(()=>setNameCopied(false),1500);})();}}>{nameCopied?"已复制 ✓":"复制零件名"}</button>
      </div>
      {engineMessage&&<div style={msgStyle}>{engineMessage}</div>}
      <div role="status" style={{fontSize:12,color:"#6b7280",marginTop:4}}>{message}</div>
      <div style={{display:"flex",gap:6,marginTop:8}}><button style={miniBtnStyle} disabled={blocked||!history.current.undo.length} onClick={()=>travel("undo")}>撤销</button><button style={miniBtnStyle} disabled={blocked||!history.current.redo.length} onClick={()=>travel("redo")}>重做</button><button style={miniBtnStyle} onClick={()=>engine.fitView()}>适应窗口</button></div>
      {busy&&<button style={miniBtnStyle} onClick={()=>client.current.dispose()}>取消计算</button>}
    </div>
    {treeOpen?<div style={treePanelStyle}>
      <div style={treeTabRowStyle}><span style={{fontWeight:700,fontSize:13}}>特征树</span><button style={treeTabBtnStyle(treeTab==="tree")} onClick={()=>setTreeTab("tree")}>树形</button><button style={treeTabBtnStyle(treeTab==="code")} onClick={()=>setTreeTab("code")}>代码</button><span style={{flex:1}}/><button style={treeTabBtnStyle(false)} onClick={()=>setTreeOpen(false)}>收起</button></div>
      {treeTab==="tree"?<div style={treeListStyle}>{nodes.map(n=><button key={n.id} disabled={busy} style={n.id===selected?treeItemSelectedStyle:treeItemStyle} onClick={()=>{setSelected(n.id);engine.editNativeFeature(n.body,n.op);}}><span style={treeItemNameStyle}>{n.name}</span><span style={treeItemTypeStyle}>{n.type}</span></button>)}</div>:<pre style={codePreStyle}>{JSON.stringify(bodies.map(b=>b.type==="importedBody"?{type:b.type,name:b.name,scale:b.scale,operations:b.operations}:b),null,2)}</pre>}
      {node&&treeTab==="tree"&&<div style={{display:"flex",gap:6,flexWrap:"wrap"}}>{node.op&&<button style={miniBtnStyle} disabled={blocked} onClick={()=>void change(node.body,b=>{b.operations=b.operations?.filter(o=>o.id!==node.op);setSelected("");})}>删除特征</button>}<button style={miniBtnStyle} onClick={()=>{setSelected("");engine.clearSelection();}}>关闭</button></div>}
    </div>:<button style={{...miniBtnStyle,pointerEvents:"auto",alignSelf:"start"}} onClick={()=>setTreeOpen(true)}>特征树（{nodes.length}）</button>}
  </div>;
}
