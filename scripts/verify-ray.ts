import fs from "node:fs";
const load=(p:string)=>JSON.parse(fs.readFileSync(p,"utf8"));
function insideTri2D(px:number,py:number,a:[number,number],b:[number,number],c:[number,number]){
  const s=(x:number,y:number,u:[number,number],v:[number,number])=>(v[0]-u[0])*(y-u[1])-(v[1]-u[1])*(x-u[0]);
  const d1=s(px,py,a,b),d2=s(px,py,b,c),d3=s(px,py,c,a);
  const neg=d1<0||d2<0||d3<0, pos=d1>0||d2>0||d3>0;
  return !(neg&&pos);
}
function ray(ev:any,ox:number,oy:number,za:number,zb:number){
  const pos=new Float32Array(ev.positions), idx=Array.from(ev.indices) as number[];
  const lo=Math.min(za,zb), hi=Math.max(za,zb), crossed:number[]=[];
  for(let t=0;t<idx.length;t+=3){
    const a=[pos[idx[t]*3],pos[idx[t]*3+1],pos[idx[t]*3+2]],b=[pos[idx[t+1]*3],pos[idx[t+1]*3+1],pos[idx[t+1]*3+2]],c=[pos[idx[t+2]*3],pos[idx[t+2]*3+1],pos[idx[t+2]*3+2]];
    const ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2],vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2];
    const nx=uy*vz-uz*vy, ny=uz*vx-ux*vz, nz=ux*vy-uy*vx;
    if(Math.abs(nz)<1e-12) continue;                      // 竖直面向竖直射线无贡献
    const C=a[0]*nx+a[1]*ny+a[2]*nz;                      // n·A
    const D=(C-nx*ox-ny*oy)/nz;                           // 该三角形所在平面在 (ox,oy) 处的 z
    if(D<=lo||D>=hi) continue;
    if(insideTri2D(ox,oy,[a[0],a[1]],[b[0],b[1]],[c[0],c[1]])) crossed.push(+D.toFixed(4));
  }
  return crossed.sort((x,y)=>x-y);
}
const cur=load("C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json");
const bak=load("C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json.bak-sprocket-face-1789973460947");
const k=Object.keys(cur.parts).find(k=>k.includes("驱动链轮"))!;
const rays=[
  {name:"轮毂实体内 r=10（穿过 z=7.2 界面）", ox:10, oy:0, za:16, zb:1},
  {name:"轮毂实体内 r=13", ox:13, oy:0, za:16, zb:1},
  {name:"盘体实体内 r=18（1.0→6.9）", ox:18, oy:0, za:1.0, zb:6.9},
  {name:"齿顶附近 r=24.5（1.0→6.9）", ox:24.5, oy:0, za:1.0, zb:6.9},
  {name:"轴孔空腔 r=3（应为 0）", ox:3, oy:0, za:16, zb:0.3},
  {name:"外部 r=30（应为 0）", ox:30, oy:0, za:16, zb:0.3},
];
console.log("竖直射线穿越表面次数（射线两端均取自实体内部或空腔，故正确值应为 0）");
for(const r of rays){
  const a=ray(bak.parts[k].nativeBodies[0].evaluated,r.ox,r.oy,r.za,r.zb);
  const b=ray(cur.parts[k].nativeBodies[0].evaluated,r.ox,r.oy,r.za,r.zb);
  const dup=(arr:number[])=>arr.filter((z,i)=>arr.indexOf(z)!==i);
  console.log(`  ${r.name}`);
  console.log(`     修复前 ${a.length} 次 z=[${a.join(", ")}]  重复z=[${dup(a).join(",")||"无"}]`);
  console.log(`     修复后 ${b.length} 次 z=[${b.join(", ")}]  重复z=[${dup(b).join(",")||"无"}]`);
}
