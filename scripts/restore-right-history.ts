import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,copyFileSync} from 'node:fs';
import {buildSheetGeometry,sheetSpecToSheetPart} from '../src/feudal3dSheet.ts';
import {matchesSheetFeature,resolveSheetHistory,type SheetHistoryFeature} from '../src/feudal3dSheetFeatures.ts';
const api='http://127.0.0.1:8787', name='右滚筒支撑架1050';
const {document:doc}=await (await fetch(api+'/api/feudal3d-document')).json();
assert.equal(doc.partName,name);
const source=JSON.parse(readFileSync('../_tmp_sw_test/sheet-probe/right-feature-tree.json','utf8')).data.sourceFeatures;
const spec=doc.sheet;
const seedHole=spec.holes.map((p:number[][],i:number)=>({i,x:Math.max(...p.map(v=>v[0]))})).sort((a:any,b:any)=>b.x-a.x)[0].i;
const holeMembers=spec.holes.map((_:unknown,i:number)=>i).filter((i:number)=>i!==seedHole).sort((a:number,b:number)=>Math.max(...spec.holes[b].map((p:number[])=>p[0]))-Math.max(...spec.holes[a].map((p:number[])=>p[0])));
const side=spec.flanges.find((f:any)=>f.id===2);
const circles:number[]=[], slots:number[]=[];
side.holes.forEach((loop:number[][],i:number)=>{
 const w=Math.max(...loop.map(p=>p[0]))-Math.min(...loop.map(p=>p[0]));
 (w<5?circles:slots).push(i);
});
assert.equal(circles.length,2);assert.equal(slots.length,2);
const nodes:SheetHistoryFeature[]=[
 {id:1,name:'基体-法兰1',type:'baseFlange',regions:[0]},
 {id:2,name:'边线-法兰1',type:'edgeFlange',regions:[2,3],dependsOn:[1]},
 {id:4,name:'边线-法兰2',type:'edgeFlange',regions:[4,5],dependsOn:[2]},
 {id:100,name:'切除-拉伸1',type:'cut',holes:[{regionId:0,index:seedHole}],throughAll:true,dependsOn:[1]},
 {id:101,name:'阵列(线性)2',type:'linearPattern',pattern:{count:10,spacing:97.51,direction:[-1,0],seedRegionId:0,seedHoleIndex:seedHole,memberIds:holeMembers},dependsOn:[100]},
 {id:102,name:'切除-拉伸2',type:'cut',suppressed:true,holes:[]},
 {id:103,name:'切除-拉伸4',type:'cut',holes:spec.flanges.find((f:any)=>f.id===3).holes.map((_:unknown,i:number)=>({regionId:3,index:i})),throughAll:true,dependsOn:[2]},
 {id:104,name:'切除-拉伸5',type:'cut',holes:slots.map(index=>({regionId:2,index})),throughAll:true,dependsOn:[2]},
 {id:105,name:'M5 螺纹孔1',type:'cut',holes:circles.map(index=>({regionId:2,index})),diameter:4.2,throughAll:true,dependsOn:[2]},
 {id:15,name:'边线-法兰3',type:'edgeFlange',regions:[15],dependsOn:[100]},
 {id:106,name:'圆角1',type:'fillet',regions:[15],radius:3,dependsOn:[15]},
 {id:107,name:'切除-拉伸6',type:'cut',holes:[{regionId:15,index:0}],diameter:8.2,throughAll:true,dependsOn:[106]},
 {id:108,name:'阵列(线性)3',type:'linearPattern',pattern:{count:10,spacing:97.51,direction:[-1,0],seedRegionId:15,memberIds:[14,13,12,11,10,9,8,7,6]},dependsOn:[15,106,107,101]},
];
for(const n of nodes){const f=source.find((f:any)=>f.name===n.name);assert.ok(f,`source feature ${n.name}`);n.sourceType=f.type;assert.equal(!!f.suppressed,!!n.suppressed);}
spec.history=nodes;
const part=sheetSpecToSheetPart(spec),resolved=resolveSheetHistory(part);
assert.equal(resolved.flanges.length,14);
const geometry=buildSheetGeometry(part).geometry;
geometry.computeBoundingBox();
assert.ok(Math.abs(geometry.boundingBox!.min.z+8.3198661)<0.002);
const p=geometry.getAttribute('position'),regions=geometry.getAttribute('sheetRegion'),holes=geometry.getAttribute('sheetHole'),rounded=geometry.getAttribute('sheetRounded');
let volume=0;
for(let i=0;i<p.count;i+=3)volume+=(p.getX(i)*(p.getY(i+1)*p.getZ(i+2)-p.getZ(i+1)*p.getY(i+2))-p.getY(i)*(p.getX(i+1)*p.getZ(i+2)-p.getZ(i+1)*p.getX(i+2))+p.getZ(i)*(p.getX(i+1)*p.getY(i+2)-p.getY(i+1)*p.getX(i+2)))/6;
assert.ok(Math.abs(volume/522173.82615776546-1)<0.0005);
for(const f of nodes){
 let hits=0;for(let i=0;i<p.count;i++)if(matchesSheetFeature(f,regions.getX(i),holes.getX(i),rounded.getX(i)))hits++;
 assert.ok(f.suppressed ? hits===0 : hits>0 && hits<p.count,`select ${f.name}: ${hits}/${p.count}`);
 console.log(f.name,hits);
}
console.log({volume,vertices:p.count});
writeFileSync('../_tmp_sw_test/sheet-probe/right-support-history-document.json',JSON.stringify(doc,null,2));
if(!process.argv.includes('--apply'))process.exit(0);
const projectPath='C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json';
const project=JSON.parse(readFileSync(projectPath,'utf8'));
const key=Object.keys(project.parts).find(k=>k.split('|')[0].replaceAll('\\','/').split('/').at(-1)===name+'.SLDPRT');assert.ok(key);
copyFileSync(projectPath,projectPath+'.bak-feature-history-'+Date.now());
project.parts[key].sheet=spec;writeFileSync(projectPath,JSON.stringify(project));
doc.savedAt=Date.now();writeFileSync(`C:/my_data/feudal3d_projects/${name}.f3d.json`,JSON.stringify(doc,null,2));
for(const [route,body,method] of [['/api/feudal3d-document',{document:doc},'PUT'],['/api/feudal3d-view',{command:'reloadLast'},'POST']] as const){const r=await fetch(api+route,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});assert.ok(r.ok);console.log(await r.text());}
