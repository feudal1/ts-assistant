import Module from "manifold-3d";
import { evaluateNativeBody } from "../src/feudal3dSolidKernel.js";
import fs from "node:fs";
const doc = JSON.parse(fs.readFileSync("C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json","utf8"));
const kernel = await (Module as any)(); kernel.setup();
function comps(ev:any){const pos=new Float32Array(ev.positions),idx=Array.from(ev.indices) as number[],n=pos.length/3;
  const par=new Int32Array(n);for(let i=0;i<n;i++)par[i]=i;
  const f=(x)=>{while(par[x]!==x){par[x]=par[par[x]];x=par[x];}return x;};
  for(let t=0;t<idx.length;t+=3)for(let k=0;k<3;k++){const a=idx[t+k],b=idx[t+((k+1)%3)];const ra=f(a),rb=f(b);if(ra!==rb)par[ra]=rb;}
  const cs=new Set<number>();for(let t=0;t<idx.length;t+=3)cs.add(f(idx[t]));
  return {size:cs.size, tris:idx.length/3};}
const rows:any[]=[];
for(const k of Object.keys(doc.parts)){
  const p=doc.parts[k]; const name=k.split("\\").pop()?.split("|")[0];
  for(let i=0;i<(p.nativeBodies?.length??0);i++){
    const b=p.nativeBodies[i];
    try{
      const ev=evaluateNativeBody(kernel,b);
      const c=comps(ev);
      rows.push({name, i, type:b.type, ops:b.operations?.length??0, comps:c.size, tris:c.tris, V:ev.volumeMm3});
    }catch(e){ rows.push({name,i,type:b.type,ops:b.operations?.length??0,error:String(e).slice(0,80)}); }
  }
}
console.log("=== 多连通分量（破面风险）===");
for(const r of rows.filter(r=>r.comps>1)) console.log(`  ${r.name} [body#${r.i} ${r.type}] comps=${r.comps} tris=${r.tris} ops=${r.ops}`);
console.log(`\n=== 错误 ===`);
for(const r of rows.filter(r=>r.error)) console.log(`  ${r.name}: ${r.error}`);
console.log(`\n总计 ${rows.length} 个实体，其中 ${rows.filter(r=>r.comps>1).length} 个分裂、${rows.filter(r=>r.error).length} 个求值失败`);
console.log("\n=== 全部 add 类特征清单（易产生共面面）===");
for(const r of rows.filter(r=>(r.ops??0)>0)) console.log(`  ${r.name} ops=${r.ops} comps=${r.comps}`);
