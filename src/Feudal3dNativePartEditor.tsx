import {hintChipStyle,cardStyle,titleStyle,modeBadgeStyle,msgStyle,treePanelStyle,treeTabRowStyle,treeTabBtnStyle,treeListStyle,treeItemStyle,treeItemSelectedStyle,treeItemNameStyle,treeItemTypeStyle,codePreStyle,miniBtnStyle,miniPrimaryBtnStyle} from "./feudal3dPanelStyles";
import {useEffect,useRef,useState} from "react";
import type {Feudal3dEngine,Feudal3dMode,Feudal3dSolidSize,Feudal3dTool} from "./feudal3dEngine";
import {formatAabbMm} from "./feudal3d3mf";
import {loadCurrentProject,save,type Feudal3dPartHandoff} from "./Feudal3dAssembly";
import {bodyGeometry,copyNativeBody,translateNativeBody,type NativeBody,type NativeOperation} from "./feudal3dNative";
import {copyFeudal3dText,feudal3dPartNameOf} from "./feudal3dLog";
import {registerFeudal3dGamepadMenu,type Feudal3dGamepadMenuAction} from "./feudal3dGamepad";
import {getElectronApi} from "./electronApi";
import {getFeudal3dProjectFilePath,writeFeudal3dProjectJson} from "./feudal3dProjectFile";

import {type Feudal3dBodyPick} from "./Feudal3dBodyEditor";
import {Feudal3dSolidClient} from "./feudal3dSolidClient";
import Feudal3dRegionScreenshot from "./Feudal3dRegionScreenshot";

export default function Feudal3dNativePartEditor({part,engine,onClose,mode,engineMessage,tool,sprocketTeeth,moveMode,hasSelection,selectedGhost,ghostCount,solidSizes}:{engineMessage:string;mode:Feudal3dMode;part:Feudal3dPartHandoff;engine:Feudal3dEngine;onClose:()=>void;tool:Feudal3dTool;sprocketTeeth:number;moveMode:boolean;hasSelection:boolean;selectedGhost:boolean;ghostCount:number;solidSizes:Feudal3dSolidSize[]}){
  const [bodies,setBodies]=useState(part.nativeBodies!),[bodiesReady,setBodiesReady]=useState(false),[_pick,setPick]=useState<Feudal3dBodyPick|null>(null),[busy,setBusy]=useState(true),[message,setMessage]=useState("正在准备零件模型…"),[treeOpen,setTreeOpen]=useState(true),[treeTab,setTreeTab]=useState<"tree"|"code">("tree"),[selected,setSelected]=useState(""),[nameCopied,setNameCopied]=useState(false),[xformOpen,setXformOpen]=useState(false);
  const history=useRef<{undo:NativeBody[][];redo:NativeBody[][]}>({undo:[],redo:[]}),client=useRef(new Feudal3dSolidClient()),lock=useRef(false),alive=useRef(true),prevCount=useRef(-1);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;client.current.dispose();engine.setNativeCommit(null);engine.hideNativeBodies();};},[engine]);
  // Ctrl+Z 撤销最近一次实体编辑（输入框内交给原生撤销；草图模式由引擎的草图撤销接管）
  useEffect(()=>{const onKey=(e:KeyboardEvent)=>{if(mode==="sketch"||!e.ctrlKey||e.metaKey||e.repeat||e.key.toLowerCase()!=="z")return;const t=e.target as HTMLElement|null;if(t&&(t.tagName==="INPUT"||t.tagName==="TEXTAREA"||t.isContentEditable))return;if(busy||lock.current||!history.current.undo.length)return;e.preventDefault();travel("undo");};window.addEventListener("keydown",onKey);return()=>window.removeEventListener("keydown",onKey);});
  useEffect(()=>{
    let go=true;
    engine.clearGhost(true);
    setBodiesReady(false);setBusy(true);setMessage("正在计算零件特征并准备模型…");
    void (async()=>{
      let sourceBodies=part.nativeBodies??[];
      try{
        const s=await loadCurrentProject();
        const loaded=part.partKey?s?.parts[part.partKey]?.nativeBodies:undefined;
        if(loaded?.length)sourceBodies=loaded;
      }catch{}
      const prepared=await Promise.all(sourceBodies.map(async source=>{
        const body=copyNativeBody(source);
        if((body.operations?.length??0)>0&&!body.evaluated)body.evaluated=await client.current.evaluate(body);
        return body;
      }));
      if(!go||!alive.current)return;
      setBodies(prepared);setBodiesReady(true);setBusy(false);setMessage("零件模型已载入");
    })().catch(error=>{
      if(go&&alive.current){setBusy(false);setMessage(`零件模型计算失败：${String(error)}`);}
    });
    return()=>{go=false;};
  },[part.partKey]);
  useEffect(()=>{if(!bodiesReady)return;engine.showNativeBodies(bodies,setPick,prevCount.current<=0);prevCount.current=bodies.length;},[bodies,bodiesReady,engine]);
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
        const sprocket=op.sketchPrim?.kind==="sprocket"?op.sketchPrim:undefined;
        next.push(sprocket
          ?{type:"sprocket",name:`链轮 ${next.length+1}`,origin:[...op.origin],x:[...op.profile.x],y:[...op.profile.y],axis:[...op.axis],depth:op.depth,teeth:sprocket.teeth,chamfer:sprocket.chamfer,tipR:sprocket.r,cx:sprocket.cx,cy:sprocket.cy}
          :{type:"extrusion",name:`实体 ${next.length+1}`,origin:[...op.origin],x:[...op.profile.x],y:[...op.profile.y],axis:[...op.axis],depth:op.depth,loops:op.profile.loops.map(l=>l.map(p=>[...p]))});
        const g=bodyGeometry(next[next.length-1]);g.dispose();
      }else{
        const b=next[index];
        if(op.id===`base:${index}`&&b.type==="extrusion"&&op.profile){b.origin=op.origin;b.axis=op.axis;b.x=op.profile.x;b.y=op.profile.y;b.depth=op.depth;b.loops=op.profile.loops;}
        else if(op.id===`base:${index}`&&b.type==="sprocket"&&op.profile){b.origin=op.origin;b.axis=op.axis;b.x=op.profile.x;b.y=op.profile.y;b.depth=op.depth;if(op.sketchPrim?.kind==="sprocket"){b.teeth=op.sketchPrim.teeth;b.chamfer=op.sketchPrim.chamfer;b.tipR=op.sketchPrim.r;b.cx=op.sketchPrim.cx;b.cy=op.sketchPrim.cy;}}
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
  useEffect(()=>{
    engine.setNativeMove((index,delta)=>{
      if(lock.current||index<0||index>=bodies.length)return false;
      const next=bodies.map(copyNativeBody);
      next[index]=translateNativeBody(next[index],delta);
      history.current.undo.push(bodies);
      if(history.current.undo.length>10)history.current.undo.shift();
      history.current.redo=[];
      setBodies(next);
      setMessage("已移动实体，尚未保存到项目（视角未变）");
      return true;
    });
    return()=>engine.setNativeMove(null);
  },[bodies,engine]);
  function travel(mode:"undo"|"redo"){const next=history.current[mode].pop();if(!next)return;history.current[mode==="undo"?"redo":"undo"].push(bodies);setBodies(next);setPick(null);setMessage("修改尚未保存到项目");}
  async function persist(close=false){if(lock.current)return;lock.current=true;setBusy(true);try{const s=await loadCurrentProject();if(!s||!part.partKey||!s.parts[part.partKey])throw new Error("找不到对应项目零件，请从装配页重新打开");const next={...s,parts:{...s.parts,[part.partKey]:{...s.parts[part.partKey],nativeBodies:bodies}}};await save(next);const p=getFeudal3dProjectFilePath();const api=getElectronApi();if(p&&api?.writeTextFile)await writeFeudal3dProjectJson(p,JSON.stringify(next));if(alive.current){setMessage("已保存到项目，同零件的实例会一起更新。");if(close)onClose();}}catch(e){if(alive.current)setMessage(`保存失败：${String(e)}`);}finally{lock.current=false;if(alive.current)setBusy(false);}}
  const nodes=bodies.flatMap((b,i)=>[{id:`base:${i}`,body:i,name:b.type==="extrusion"?`拉伸 ${i+1}`:b.type==="revolve"?`旋转 ${i+1}`:b.type==="sprocket"?`链轮 ${i+1}`:`导入实体 ${i+1}`,type:b.type==="extrusion"?"拉伸":b.type==="revolve"?"旋转":b.type==="sprocket"?"链轮":"基体",op:undefined as string|undefined},...(b.operations??[]).map(op=>({id:op.id,body:i,name:op.name,type:op.type.startsWith("cut")?"切除":"凸台",op:op.id}))]);
  const node=nodes.find(n=>n.id===selected);
  const blocked=busy||mode!=="select";
  useEffect(()=>{
    const actions:Feudal3dGamepadMenuAction[]=[
      {id:"save",label:"保存到项目",group:"文件",disabled:blocked,run:()=>{void persist();}},
      {id:"3mf",label:"导出 3MF",group:"文件",disabled:!bodies.length,run:()=>engine.download3mf()},
      {id:"stl",label:"导出 STL",group:"文件",disabled:!bodies.length,run:()=>engine.downloadStl()},
      {id:"back",label:"返回装配",group:"文件",disabled:blocked,run:()=>{void persist(true);}},
      {id:"name",label:nameCopied?"已复制零件名":"复制零件名",group:"文件",run:()=>{void copyFeudal3dText(feudal3dPartNameOf(part.name)).then(ok=>{setNameCopied(ok);if(ok)window.setTimeout(()=>setNameCopied(false),1500);});}},
      {id:"undo",label:"撤销",group:"编辑",disabled:blocked||!history.current.undo.length,run:()=>travel("undo")},
      {id:"redo",label:"重做",group:"编辑",disabled:blocked||!history.current.redo.length,run:()=>travel("redo")},
      {id:"measure",label:mode==="measure"?"完成测量":"测量",group:"创建",run:()=>mode==="measure"?engine.exitMeasure():engine.enterMeasure()},
      {id:"move",label:moveMode?"退出移动":"移动零件",group:"视图",disabled:busy||mode!=="select",run:()=>engine.setMoveMode(!moveMode)},
      {id:"ghost",label:selectedGhost?"取消透明":"透明所选",group:"视图",disabled:busy||mode!=="select"||!hasSelection,run:()=>engine.toggleSelectedGhost()},
      {id:"ghost-clear",label:"恢复全部",group:"视图",disabled:busy||ghostCount===0,run:()=>engine.clearGhost()},
      {id:"fit",label:"适应窗口",group:"视图",run:()=>engine.fitView()},
      {id:"tree",label:treeOpen?"收起特征树":"展开特征树",group:"特征",run:()=>setTreeOpen(v=>!v)},
      {id:"tab",label:treeTab==="code"?"特征树·树形":"特征树·代码",group:"特征",run:()=>setTreeTab(t=>t==="code"?"tree":"code")},
    ];
    if(mode==="sketch"||mode==="extrude"){
      const tools:[Feudal3dTool,string][]=[["free","自由"],["polyline","多段线"],["rect","矩形"],["circle","圆形"],["sprocket","链轮"],["hex","六角"],["tube","方管"]];
      for(const [id,label] of tools) actions.push({id:`tool-${id}`,label:tool===id?`· ${label}`:label,group:"绘制",run:()=>engine.setTool(id)});
      if(tool==="sprocket"){
        actions.push({id:"teeth-dec",label:`齿数 −（${sprocketTeeth}）`,group:"参数",run:()=>engine.setSprocketTeeth(sprocketTeeth-1)});
        actions.push({id:"teeth-inc",label:"齿数 ＋",group:"参数",run:()=>engine.setSprocketTeeth(sprocketTeeth+1)});
      }
      actions.push(
        {id:"mirror-v",label:"左右镜像",group:"镜像",run:()=>engine.mirrorSketch("vertical")},
        {id:"mirror-h",label:"上下镜像",group:"镜像",run:()=>engine.mirrorSketch("horizontal")},
        {id:"pat-x",label:"X 阵列×3",group:"线性阵列",run:()=>engine.patternSketchLinear("x",3,40)},
        {id:"ring",label:"环形×4",group:"环形阵列",run:()=>engine.patternSketchCircular(4,"origin")},
      );
    }
    if(busy) actions.push({id:"cancel-calc",label:"取消计算",group:"编辑",run:()=>client.current.dispose()});
    for(const n of nodes) actions.push({id:`node-${n.id}`,label:n.id===selected?`· ${n.name}`:n.name,group:"特征",disabled:busy,run:()=>{setSelected(n.id);engine.editNativeFeature(n.body,n.op);}});
    if(node){
      if(node.op) actions.push({id:"del-node",label:"删除特征",group:"特征",disabled:blocked,run:()=>{void change(node.body,b=>{b.operations=b.operations?.filter(o=>o.id!==node.op);});setSelected("");}});
      actions.push({id:"close-node",label:"关闭特征",group:"特征",run:()=>{setSelected("");engine.clearSelection();}});
    }
    return registerFeudal3dGamepadMenu("native",actions);
  },[blocked,bodies,nodes,node,mode,tool,sprocketTeeth,moveMode,hasSelection,selectedGhost,ghostCount,busy,treeOpen,treeTab,selected,nameCopied,part.name,engine]);
  return <div style={hintChipStyle}>
    <div style={cardStyle}>
      <div style={titleStyle}>Feudal3D <button style={miniPrimaryBtnStyle} disabled={blocked} onClick={()=>void persist()}>保存到项目</button><button style={miniBtnStyle} disabled={!bodies.length} title="把当前零件导出为 .3mf（毫米，Z 朝上）" onClick={()=>engine.download3mf()}>导出3MF</button><button style={miniBtnStyle} disabled={!bodies.length} title="导出 STL（毫米，Z 朝上）。多个实体打成一个 zip，每个实体一个 .stl" onClick={()=>engine.downloadStl()}>导出STL</button><button style={miniBtnStyle} disabled={blocked} onClick={()=>void persist(true)}>装配</button><Feudal3dRegionScreenshot partName={part.name} /><span style={modeBadgeStyle(mode)}>{mode==="select"?"选择面":mode==="sketch"?"草图":mode==="extrude"?"拉伸":mode==="measure"?"测量":"倒圆角"}</span><span style={{fontWeight:400,color:"#6b7280"}}>实体 ×{bodies.length}</span></div>
      <div title={part.name} style={{marginTop:4,maxWidth:430,display:"flex",alignItems:"center",gap:6}}>
        <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{part.name}</span>
        <button style={{...miniBtnStyle,padding:"1px 8px",fontSize:11,flexShrink:0}} title={`复制零件名：${feudal3dPartNameOf(part.name)}`} onClick={()=>{void (async()=>{const ok=await copyFeudal3dText(feudal3dPartNameOf(part.name));setNameCopied(ok);if(ok)window.setTimeout(()=>setNameCopied(false),1500);})();}}>{nameCopied?"已复制 ✓":"复制零件名"}</button>
      </div>
      {engineMessage&&<div style={msgStyle}>{engineMessage}</div>}
      {solidSizes.length>0?<div style={{marginTop:6,display:"grid",gap:2,maxHeight:140,overflow:"auto"}} title="每个实体自身的包围框，毫米，X × Y × Z">{solidSizes.map((item,index)=><div key={`${item.name}-${index}`} style={{display:"flex",gap:8,alignItems:"baseline",fontSize:12}}><span style={{fontWeight:600,minWidth:0,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{item.name}</span><span style={{marginLeft:"auto",flexShrink:0,color:"#475569",fontVariantNumeric:"tabular-nums"}}>{formatAabbMm(item.size)}</span></div>)}</div>:null}
      <div role="status" style={{fontSize:12,color:"#6b7280",marginTop:4}}>{message}</div>
      <div style={{display:"flex",gap:6,marginTop:8,flexWrap:"wrap"}}><button style={miniBtnStyle} disabled={blocked||!history.current.undo.length} onClick={()=>travel("undo")}>撤销</button><button style={miniBtnStyle} disabled={blocked||!history.current.redo.length} onClick={()=>travel("redo")}>重做</button><button style={miniBtnStyle} title="点选两个平面，测量垂直距离" onClick={()=>mode==="measure"?engine.exitMeasure():engine.enterMeasure()}>{mode==="measure"?"完成测量":"测量"}</button><button style={moveMode?miniPrimaryBtnStyle:miniBtnStyle} disabled={busy||mode!=="select"} title={moveMode?"按住零件拖动，视角不变；再点或 Esc 退出":"移动模式：按住零件拖动平移，不切换视角"} onClick={()=>engine.setMoveMode(!moveMode)}>{moveMode?"退出移动":"移动零件"}</button><button style={selectedGhost?miniPrimaryBtnStyle:miniBtnStyle} disabled={busy||mode!=="select"||!hasSelection} title={selectedGhost?"恢复当前选中的实体":"把选中的实体画成半透明，方便看内部结构；再点一次恢复"} onClick={()=>engine.toggleSelectedGhost()}>{selectedGhost?"取消透明":"透明所选"}</button>{ghostCount>0?<button style={miniBtnStyle} disabled={busy} title="恢复这个零件里所有已透明的实体" onClick={()=>engine.clearGhost()}>恢复全部</button>:null}<button style={miniBtnStyle} onClick={()=>engine.fitView()}>适应窗口</button></div>
      {(mode==="sketch"||mode==="extrude")&&<>
        <div style={{display:"flex",flexWrap:"wrap",gap:6,marginTop:8,alignItems:"center"}} role="toolbar" aria-label="绘制工具">
          <span style={{fontSize:11,fontWeight:700,color:"#6b7280"}}>绘制</span>
          {([["free","自由"],["polyline","多段线"],["rect","矩形"],["circle","圆形"],["sprocket","链轮"],["hex","六角"],["tube","方管"]] as [Feudal3dTool,string][]).map(([id,label])=>(
            <button key={id} type="button" style={tool===id?miniPrimaryBtnStyle:miniBtnStyle} onClick={()=>engine.setTool(id)}>{label}</button>
          ))}
          {tool==="sprocket"?<span style={{display:"flex",alignItems:"center",gap:4,fontSize:12}}>齿数
            <button type="button" style={miniBtnStyle} onClick={()=>engine.setSprocketTeeth(sprocketTeeth-1)}>−</button>
            <span>{sprocketTeeth}</span>
            <button type="button" style={miniBtnStyle} onClick={()=>engine.setSprocketTeeth(sprocketTeeth+1)}>＋</button>
          </span>:null}
        </div>
        <div style={{display:"flex",flexWrap:"wrap",gap:6,marginTop:6,alignItems:"center"}} role="group" aria-label="变换">
          <span style={{fontSize:11,fontWeight:700,color:"#6b7280"}}>变换</span>
          <button type="button" style={xformOpen?miniPrimaryBtnStyle:miniBtnStyle} aria-expanded={xformOpen} title="镜像与阵列（次要）" onClick={()=>setXformOpen(v=>!v)}>镜像/阵列 {xformOpen?"▴":"▾"}</button>
          {xformOpen?<>
            <button type="button" style={miniBtnStyle} title="以轮廓中心的竖直线左右镜像" onClick={()=>engine.mirrorSketch("vertical")}>左右镜像</button>
            <button type="button" style={miniBtnStyle} title="以轮廓中心的水平线上下镜像" onClick={()=>engine.mirrorSketch("horizontal")}>上下镜像</button>
            <button type="button" style={miniBtnStyle} title="沿草图 X 方向阵列 3 个，间距 40 mm" onClick={()=>engine.patternSketchLinear("x",3,40)}>X 阵列×3</button>
            <button type="button" style={miniBtnStyle} title="绕草图原点环形阵列 4 个" onClick={()=>engine.patternSketchCircular(4,"origin")}>环形×4</button>
          </>:null}
        </div>
      </>}
      {busy&&<button style={miniBtnStyle} onClick={()=>client.current.dispose()}>取消计算</button>}
    </div>
    {treeOpen?<div style={treePanelStyle}>
      <div style={treeTabRowStyle}><span style={{fontWeight:700,fontSize:13}}>特征树</span><button style={treeTabBtnStyle(treeTab==="tree")} onClick={()=>setTreeTab("tree")}>树形</button><button style={treeTabBtnStyle(treeTab==="code")} onClick={()=>setTreeTab("code")}>代码</button><span style={{flex:1}}/><button style={treeTabBtnStyle(false)} onClick={()=>setTreeOpen(false)}>收起</button></div>
      {treeTab==="tree"?<div style={treeListStyle}>{nodes.map(n=>{const size=n.id.startsWith("base:")?solidSizes.find(item=>item.index===n.body):undefined;return <button key={n.id} disabled={busy} style={n.id===selected?treeItemSelectedStyle:treeItemStyle} onClick={()=>{setSelected(n.id);engine.editNativeFeature(n.body,n.op);}}><span style={treeItemNameStyle}>{n.name}</span>{size?<span style={{...treeItemTypeStyle,marginLeft:0}} title="包围框 X × Y × Z">{formatAabbMm(size.size)}</span>:null}<span style={treeItemTypeStyle}>{n.type}</span></button>;})}</div>:<pre style={codePreStyle}>{JSON.stringify(bodies.map(b=>b.type==="importedBody"?{type:b.type,name:b.name,scale:b.scale,operations:b.operations}:b),null,2)}</pre>}
      {node&&treeTab==="tree"&&<div style={{display:"flex",gap:6,flexWrap:"wrap"}}>{node.op&&<button style={miniBtnStyle} disabled={blocked} onClick={()=>void change(node.body,b=>{b.operations=b.operations?.filter(o=>o.id!==node.op);setSelected("");})}>删除特征</button>}<button style={miniBtnStyle} onClick={()=>{setSelected("");engine.clearSelection();}}>关闭</button></div>}
    </div>:<button style={{...miniBtnStyle,pointerEvents:"auto",alignSelf:"start"}} onClick={()=>setTreeOpen(true)}>特征树（{nodes.length}）</button>}
  </div>;
}
