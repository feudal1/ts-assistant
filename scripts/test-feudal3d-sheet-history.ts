import assert from 'node:assert/strict';
import {buildSheetGeometry,buildSheetFlatGeometry,sheetSpecToSheetPart,type Feudal3dSheetSpec} from '../src/feudal3dSheet.ts';
import {matchesSheetFeature,resolveSheetHistory,sheetPatternInstances} from '../src/feudal3dSheetFeatures.ts';
const spec:Feudal3dSheetSpec={thickness:2.75,kFactor:0.5,dir:-1,plane:{origin:[0,0,0],x:[1,0,0],y:[0,1,0],n:[0,0,1]},contour:[[-500,-40],[500,-40],[500,40],[-500,40]],
 holes:[[[75,-10],[100,-10],[100,10],[75,10]],[[0,-10],[25,-10],[25,10],[0,10]]],
 flanges:[{id:2,name:'seed',parentId:0,edgeIndex:0,angleDeg:13.04,radius:2,length:24,attachment:{a:[100,9.5],b:[100,-9.5],out:[-1,0]},contour:[[0,0],[19,0],[19,24],[0,24]],holes:[[[5,12],[14,12],[14,20],[5,20]]]},{id:3,name:'copy',parentId:0,edgeIndex:0,angleDeg:13.04,radius:2,length:24}],
 history:[{id:1,name:'base',type:'baseFlange',regions:[0]},{id:2,name:'seed',type:'edgeFlange',regions:[2]},{id:100,name:'cut',type:'cut',holes:[{regionId:2,index:0}],diameter:8.2},{id:101,name:'round',type:'fillet',regions:[2],radius:3},{id:102,name:'opening pattern',type:'linearPattern',pattern:{seedRegionId:0,seedHoleIndex:0,memberIds:[1],direction:[-1,0],spacing:75,count:2}},{id:103,name:'tab pattern',type:'linearPattern',pattern:{seedRegionId:2,memberIds:[3],direction:[-1,0],spacing:75,count:2}}]};
const input=JSON.stringify(spec),part=sheetSpecToSheetPart(spec),resolved=resolveSheetHistory(part);
assert.equal(JSON.stringify(spec),input,'Build must not mutate persisted seeds');
assert.equal(resolved.flanges[1].attachment!.a[0],25);
assert.deepEqual(resolved.flanges[1].holes,resolved.flanges[0].holes);
assert.deepEqual(resolved.flanges[1].contour,resolved.flanges[0].contour);
for(const build of [buildSheetGeometry,(p:typeof part)=>({geometry:buildSheetFlatGeometry(p)})]){
 const g=build(part).geometry,r=g.getAttribute('sheetRegion'),h=g.getAttribute('sheetHole'),c=g.getAttribute('sheetRounded');
 assert.equal(r.count,g.getAttribute('position').count);
 for(const feature of spec.history!){
  let hits=0;for(let i=0;i<r.count;i++)if(matchesSheetFeature(feature,r.getX(i),h.getX(i),c.getX(i))){
   hits++;if(feature.type==='cut')assert.equal(r.getX(i),2);
   if(feature.type==='fillet'){assert.equal(c.getX(i),1);assert.equal(h.getX(i),-1);}
  }
  assert.ok(hits>0 && hits<r.count,`${feature.name}: ${hits}/${r.count}`);
 }
 g.dispose();
}
const edited=structuredClone(spec);
edited.history![2].diameter=6;
edited.history![3].radius=5;
for(const f of edited.history!.filter(f=>f.pattern)){f.pattern!.count=4;f.pattern!.spacing=80;}
const editedResult=resolveSheetHistory(sheetSpecToSheetPart(edited));
assert.equal(editedResult.flanges.length,4);
assert.equal(editedResult.holes!.filter(loop=>loop.length>0).length,4);
assert.equal(editedResult.flanges.at(-1)!.attachment!.a[0],-140);
assert.ok(matchesSheetFeature(edited.history![4],0,3,0),'New opening instances retain the pattern selector');
assert.ok(matchesSheetFeature(edited.history![5],103003,-1,0),'New flange instances retain the pattern selector');
assert.ok(editedResult.flanges.every(f=>f.contour!.some(p=>Math.abs(p[0]-14)<1e-8 && Math.abs(p[1]-24)<1e-8)));
for(const f of editedResult.flanges){const hole=f.holes![0];assert.ok(Math.abs(Math.max(...hole.map(p=>p[0]))-Math.min(...hole.map(p=>p[0]))-6)<1e-8);}
const regenerated=structuredClone(spec);
regenerated.flanges=[spec.flanges[0]];
regenerated.history![5].pattern!.memberIds=[];
regenerated.history![5].pattern!.count=4;
const first=resolveSheetHistory(sheetSpecToSheetPart(regenerated));
assert.equal(first.flanges.length,4);
assert.deepEqual(first.flanges.slice(1).map(f=>f.id),[103001,103002,103003]);
const second=resolveSheetHistory({...first,history:sheetSpecToSheetPart(regenerated).history});
assert.equal(second.flanges.length,4,'Regenerating an already expanded pattern must not duplicate copies');
assert.equal(sheetPatternInstances(spec.history![5]).length,2);
assert.equal(sheetPatternInstances(regenerated.history![5]).map(x=>x.id).join(','),'2,103001,103002,103003');
for(const f of edited.history!.filter(f=>f.pattern))f.pattern!.count=1;
const single=resolveSheetHistory(sheetSpecToSheetPart(edited));assert.equal(single.flanges.length,1);assert.equal(single.holes!.filter(loop=>loop.length>0).length,1);
buildSheetFlatGeometry(sheetSpecToSheetPart(edited)).dispose();
assert.deepEqual(resolveSheetHistory(sheetSpecToSheetPart(JSON.parse(JSON.stringify(edited)))).holes,single.holes);
console.log('PASS folded/flat feature isolation, fillet and cut edits, regenerated patterns (1/2/4), seed preservation and JSON roundtrip');
