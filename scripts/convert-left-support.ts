import {readFileSync, writeFileSync, copyFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {buildSheetGeometry, buildSheetFlatGeometry, sheetSpecToSheetPart, sheetFlatLayout} from '../src/feudal3dSheet.ts';
const name='左滚筒支撑架1050';
const details=JSON.parse(readFileSync('../_tmp_sw_test/sheet-probe/left-tabs.json','utf8'));
const projectPath='C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json';
const project=JSON.parse(readFileSync(projectPath,'utf8'));
const keys=Object.keys(project.parts).filter(k=>k.split('|')[0].replaceAll('\\','/').split('/').at(-1)===name+'.SLDPRT');
assert.equal(keys.length,1);
const key=keys[0];
const spec=structuredClone(project.parts[key].sheet);
assert.equal(spec.flanges.length,4);
// 基板开口槽（与右件同批数据）
spec.holes=details.holes;
// 顶部返回折边：STEP 实测条带 y=30..40.25、z=34.5..37.25（宽 10.25、90°）
for(const id of [4,5]){
  const f=spec.flanges.find((f:any)=>f.id===id);
  assert.equal(f.parentId,id-2);
  Object.assign(f,{angleDeg:90,length:10.25,radius:2,reverse:false});
}
// 侧法兰孔：+y(id2) 无孔；-y(id3) 6×Ø9
for(const f of spec.flanges){
  const holes=details.sideHoles[f.id];
  if(holes&&holes.length) f.holes=holes;
}
spec.flanges.push(...details.tabs);
const part=sheetSpecToSheetPart(spec);
const {geometry}=buildSheetGeometry(part);
geometry.computeBoundingBox();
const b=geometry.boundingBox!;
const bounds=[...b.min.toArray(),...b.max.toArray()];
bounds.forEach((v,i)=>assert.ok(Math.abs(v-details.sourceBounds[i])<0.002,`bounds ${i}: ${v} vs ${details.sourceBounds[i]}`));
const p=geometry.getAttribute('position');
let volume=0;
for(let i=0;i<p.count;i+=3){
  const a=[p.getX(i),p.getY(i),p.getZ(i)],c=[p.getX(i+1),p.getY(i+1),p.getZ(i+1)],d=[p.getX(i+2),p.getY(i+2),p.getZ(i+2)];
  volume+=(a[0]*(c[1]*d[2]-c[2]*d[1])-a[1]*(c[0]*d[2]-c[2]*d[0])+a[2]*(c[0]*d[1]-c[1]*d[0]))/6;
}
const relativeError=Math.abs(volume-details.sourceVolume)/details.sourceVolume;
console.log({bounds:bounds.map(v=>+v.toFixed(3)),volume:+volume.toFixed(2),sourceVolume:details.sourceVolume,relativeError});
assert.ok(relativeError<0.0005,'Volume must agree with original within 0.05%');
assert.equal(part.flanges.filter((f:any)=>f.attachment).length,10);
assert.equal(sheetFlatLayout(part).holes.flat().length,26,'10 基板槽 + 6 侧孔 + 10 边耳孔');
const flat=buildSheetFlatGeometry(part); assert.ok(flat.getAttribute('position').count>0); flat.dispose();
writeFileSync('../_tmp_sw_test/sheet-probe/left-support-f3d-mesh.json',JSON.stringify({pos:Array.from(p.array as Float32Array),idx:Array.from({length:p.count},(_,i)=>i)}));
if(!process.argv.includes('--apply')){console.log('dry-run ok');process.exit(0);}
const stamp=Date.now();
copyFileSync(projectPath,projectPath+'.bak-left-support-'+stamp);
writeFileSync(`C:/my_data/feudal3d_projects/${name}.before-left-tabs-${stamp}.json`,JSON.stringify({partName:name,sheet:project.parts[key].sheet},null,2));
project.parts[key].sheet=spec;
writeFileSync(projectPath,JSON.stringify(project));
console.log('project updated, backup .bak-left-support-'+stamp);
