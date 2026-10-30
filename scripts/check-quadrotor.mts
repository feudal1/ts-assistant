// 核对已生成的几何与采购数据，而非仅核对脚本参数。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Module from "manifold-3d";
const file=resolve(process.argv[2]||resolve(dirname(fileURLToPath(import.meta.url)),"../models/四旋翼/四旋翼.f3d.json"));
const snap=JSON.parse(readFileSync(file,"utf8")),kernel=await (Module as any)(); kernel.setup();
const solids=new Map<string,any>();
let checks=0;
for (const c of snap.components) {
  const t=c.transformSI;
  assert.equal(t.length,13); assert.ok(t.every(Number.isFinite));
  const part=snap.parts[`${c.path}|${c.configuration}`]; assert.ok(part);
  let acc:any;
  for (const b of part.nativeBodies) {
    const ev=b.evaluated; assert.ok(ev?.volumeMm3>0);
    const pos=new Float32Array(ev.positions.length);
    for (let i=0;i<pos.length;i+=3) {
      const [x,y,z]=ev.positions.slice(i,i+3);
      pos[i]=t[0]*x+t[3]*y+t[6]*z+t[9]*1000;
      pos[i+1]=t[1]*x+t[4]*y+t[7]*z+t[10]*1000;
      pos[i+2]=t[2]*x+t[5]*y+t[8]*z+t[11]*1000;
    }
    const mesh=new kernel.Mesh({numProp:3,vertProperties:pos,triVerts:new Uint32Array(ev.indices)}); mesh.merge();
    const man=new kernel.Manifold(mesh); assert.equal(man.status(),"NoError");
    if (!acc) acc=man;
    else {const next=acc.add(man);acc.delete();man.delete();acc=next;}
  }
  assert.ok(acc.volume()>0); solids.set(c.id,acc);
}
const frame=solids.get("机架-1"),pieces=frame.decompose();
console.log(`机架连通块 ${pieces.length}，体积 ${frame.volume().toFixed(1)} mm³`);
assert.equal(pieces.length,1,"机架存在悬空/未连接实体"); pieces.forEach((p:any)=>p.delete());
const box=frame.boundingBox(); console.log(`机架范围 ${JSON.stringify(box)}`);
for (const [i,[a,sa]] of [...solids].entries()) for (const [b,sb] of [...solids].slice(i+1)) {
  const inter=sa.intersect(sb),v=inter.volume(); inter.delete(); checks++;
  assert.ok(v<0.02,`${a} × ${b} 干涉 ${v.toFixed(3)} mm³`);
}
console.log(`全部 ${checks} 对组件无体积干涉`);
const props=snap.components.filter((c:any)=>c.id.startsWith("螺旋桨-"));
assert.equal(props.length,4);
const radius=38.1;
for (const [i,c] of props.entries()) {
  const cx=c.transformSI[9]*1000,cy=c.transformSI[10]*1000;
  const sweep=kernel.Manifold.cylinder(7, radius,radius,192).translate([cx,cy,16.5]);
  for (const other of snap.components) {
    if (other.id===c.id||other.id===`电机-${i+1}`) continue;
    const inter=sweep.intersect(solids.get(other.id)),v=inter.volume(); inter.delete();
    assert.ok(v<0.02,`${c.id}完整旋转桨盘 × ${other.id} 干涉 ${v.toFixed(3)} mm³`);
  }
  sweep.delete();
  for (const d of props.slice(i+1)) {
    const distance=Math.hypot(cx-d.transformSI[9]*1000,cy-d.transformSI[10]*1000);
    assert.ok(distance>2*radius);
    console.log(`${c.id} ↔ ${d.id} 桨盘净距 ${(distance-2*radius).toFixed(3)}mm`);
  }
}
// 实体切孔探针：每个电机座的四个M2通孔和轴尾孔必须贯穿，而不是标注代替几何。
function probeHole(x:number,y:number,r:number,solid=frame,z=-0.1,h=5.2) {
  const tool=kernel.Manifold.cylinder(h,r,r,48).translate([x,y,z]);
  const overlap=tool.intersect(solid); assert.ok(overlap.volume()<0.01,`孔未贯穿 ${x},${y}`); overlap.delete(); tool.delete();
}
for (const m of snap.components.filter((c:any)=>c.id.startsWith("电机-"))) {
  const x=m.transformSI[9]*1000,y=m.transformSI[10]*1000;
  probeHole(x,y,2.4);
  for (const dx of [-4.5,4.5]) for (const dy of [-4.5,4.5]) probeHole(x+dx,y+dy,1.05);
  assert.equal(m.transformSI[11]*1000,box.max[2]);
}
assert.ok(snap.components.some((c:any)=>c.id==="TFmini-S雷达-1"));
assert.ok(snap.components.some((c:any)=>c.id==="AET-H743-BASIC飞控-1"));
assert.ok(snap.components.some((c:any)=>c.id==="AET飞控托架-1"));
assert.ok(snap.components.some((c:any)=>c.id==="MAVLink机载数传-1"));
assert.ok(snap.components.some((c:any)=>c.id==="四合一电调-1"));
assert.ok(snap.components.some((c:any)=>c.id==="M10 GNSS指南针-1"));
const radar=snap.components.find((c:any)=>c.id==="TFmini-S雷达-1");
assert.ok(Math.abs(radar.transformSI[9]-0.048)<1e-6&&Math.abs(radar.transformSI[11]-0.016)<1e-6,
  "TFmini-S should sit on the +X nose at the modeled forward mount height");
console.log("电机孔/轴尾孔与AET飞控包络、无孔位托架、雷达/数传包络通过");
assert.equal(snap.components.filter((c:any)=>c.fixed).length,1);
assert.equal(props.filter((c:any)=>c.path.endsWith(":螺旋桨CW")).length,2);
assert.equal(props.filter((c:any)=>c.path.endsWith(":螺旋桨CCW")).length,2);
const limits={id:48,name:80,spec:120,qty:24,unit:16,vendor:80,note:240};
const ids=new Set();
for (const b of snap.purchased) {
  assert.ok(!ids.has(b.id)); ids.add(b.id);
  for (const [key,max] of Object.entries(limits)) assert.ok(typeof b[key]==="string"&&b[key].length>0&&b[key].length<=max,`清单字段超长或空白 ${b.id}.${key}`);
  assert.ok(Number(b.qty)>=0);
}
for (const name of ["AET-H743-BASIC飞控","Benewake TFmini-S前向激光测距模块","M10 GNSS+指南针模块","MAVLink数传电台（一机载一地面USB端）"]) {
  assert.ok(snap.purchased.some((b:any)=>b.name===name),`外购清单缺少${name}`);
}
assert.equal(snap.purchased.length,10,"采购正本项目数变化，需复核整合清单");
assert.equal(snap.purchased.find((b:any)=>b.id==="quad-buy-fc")?.qty,"0","已下单飞控不可计入待购数量");
assert.match(snap.purchased.find((b:any)=>b.id==="quad-buy-fc")?.note,/已下单/);
assert.ok(!snap.purchased.some((b:any)=>/ELRS|遥控器/.test(b.name)),"地面电脑控制方案不采购手持遥控器/接收机");
assert.ok(!snap.purchased.some((b:any)=>/PCBA|接口板/i.test(`${b.name} ${b.spec}`)),"当前方案不应依赖PCBA");
console.log(`采购正本 ${snap.purchased.length} 项，AET飞控/电调/雷达/GNSS/MAVLink数传已列入，无手持遥控器与PCBA`);
for (const s of solids.values()) s.delete();
console.log("通过。此检查仅验证安装几何与数据，不代表推力/强度/飞行验收。");
