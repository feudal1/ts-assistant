import type { NativeBody } from "./feudal3dNative";
import { inside } from "./feudal3dNative";

export default function Feudal3dFeatureTree({bodies,busy,version,onChange}:{bodies:NativeBody[];busy:boolean;version:number;onChange:(index:number,change:(body:NativeBody)=>void)=>Promise<void>}){
  function number(label:string,value:number,update:(v:number)=>void,positive=false){return <label style={{display:"inline-flex",gap:4,margin:4}}>{label}<input aria-label={label} key={`${label}-${version}`} type="number" step="0.1" defaultValue={Number(value.toFixed(3))} style={{width:76}} onBlur={e=>{const v=Number(e.target.value);if(e.target.value!==""&&Number.isFinite(v)&&(!positive||v>0)&&v!==Number(value.toFixed(3)))update(v);else e.target.value=String(Number(value.toFixed(3)));}}/></label>;}
  return <fieldset disabled={busy} style={{border:"1px solid #cad5e2",marginTop:8}}><legend>零件特征树</legend><div style={{fontSize:12}}>按最终形状重建建模步骤；展开草图可修改尺寸和位置，取消孔的勾选可填回该孔。</div>
    {bodies.map((body,i)=><details key={i} open><summary>实体 {i+1} · {body.type==="extrusion"?"参数化重建":body.type==="revolve"?"旋转重建":"保形导入"}</summary>
      {body.type==="extrusion"?<div style={{marginLeft:16}}>
        <details open><summary>拉伸 {i+1}</summary>{number(`拉伸 ${i+1} 深度 mm`,body.depth,v=>{void onChange(i,b=>{if(b.type==="extrusion")b.depth=v;});},true)}
          {body.loops.map((loop,j)=>{
            const nesting=body.loops.filter((other,k)=>k!==j&&inside(loop[0],other)).length,hole=nesting%2===1;
            const xs=loop.map(p=>p[0]),ys=loop.map(p=>p[1]),cx=(Math.min(...xs)+Math.max(...xs))/2,cy=(Math.min(...ys)+Math.max(...ys))/2,w=Math.max(...xs)-Math.min(...xs),h=Math.max(...ys)-Math.min(...ys);
            const radii=loop.map(p=>Math.hypot(p[0]-cx,p[1]-cy)),r=radii.reduce((a,b)=>a+b,0)/radii.length;
            const circle=loop.length>=12&&Math.max(...radii)-Math.min(...radii)<Math.max(.004,r*.001);
            const label=`${hole?"孔轮廓":"外轮廓"} ${j+1}`;
            const change=(f:(p:number[])=>number[])=>{void onChange(i,b=>{if(b.type==="extrusion")b.loops[j]=b.loops[j].map(f);});};
            return <details key={j} style={{marginLeft:12}}><summary>草图 · {label}{circle?"（圆）":""}</summary>
              {hole&&<label><input type="checkbox" aria-label={`启用 ${label}`} checked={!body.suppressedLoops?.includes(j)} onChange={e=>{const enabled=e.target.checked;void onChange(i,b=>{if(b.type==="extrusion")b.suppressedLoops=enabled?(b.suppressedLoops??[]).filter(k=>k!==j):[...(b.suppressedLoops??[]),j];});}}/>贯穿孔</label>}
              {circle?number(`${label} 直径 mm`,r*2,v=>change(p=>[cx+(p[0]-cx)*v/(2*r),cy+(p[1]-cy)*v/(2*r)]),true):<>{number(`${label} 宽 mm`,w,v=>change(p=>[cx+(p[0]-cx)*v/w,p[1]]),true)}{number(`${label} 高 mm`,h,v=>change(p=>[p[0],cy+(p[1]-cy)*v/h]),true)}</>}
              {number(`${label} 中心 X mm`,cx,v=>change(p=>[p[0]+v-cx,p[1]]))}{number(`${label} 中心 Y mm`,cy,v=>change(p=>[p[0],p[1]+v-cy]))}
            </details>;
          })}
        </details>
      </div>:body.type==="revolve"?<div style={{marginLeft:16}}>旋转 {i+1} · {body.profile.length} 点轮廓 · {body.segments??96} 段</div>:<div style={{marginLeft:16}}>导入基础实体（追加切除和凸台在下方编辑）</div>}
      {(body.operations??[]).map((op,j)=><div key={op.id} style={{marginLeft:16}}>└ {j+1}. {op.name} · 深 {op.depth} mm</div>)}
    </details>)}
  </fieldset>;
}
