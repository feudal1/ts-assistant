import assert from "node:assert/strict";
import * as THREE from "three";
import { bodyGeometry, reconstructBody, toggleNativeOperationKind, worldMatrix, type NativeOperation, type SourceMesh } from "../src/feudal3dNative";

function source(g:THREE.BufferGeometry):SourceMesh{
  const p=g.getAttribute("position");return {qMm:.001,minMm:[0,0,0],pos:Array.from(p.array).map(v=>Math.round(v/.001)),idx:g.index?Array.from(g.index.array):Array.from({length:p.count},(_,i)=>i)};
}
const shape=new THREE.Shape([new THREE.Vector2(-20,-10),new THREE.Vector2(20,-10),new THREE.Vector2(20,10),new THREE.Vector2(-20,10)]);
shape.holes.push(new THREE.Path([new THREE.Vector2(-4,-3),new THREE.Vector2(-4,3),new THREE.Vector2(4,3),new THREE.Vector2(4,-3)]));
const hollow=new THREE.ExtrudeGeometry(shape,{depth:80,bevelEnabled:false});
const native=reconstructBody(source(hollow),"带孔型材");
assert.equal(native.type,"extrusion");
if(native.type!=="extrusion")throw new Error("未识别拉伸");
assert.equal(native.loops.length,2,"must retain the through-hole, not fill it");
assert.ok(Math.abs(native.depth-80)<.002);
native.depth=125;
const edited=bodyGeometry(native);edited.computeBoundingBox();
assert.ok(Math.abs(edited.boundingBox!.getSize(new THREE.Vector3()).z-125)<.002);
const rotation=new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(1,2,3).normalize(),.53);
const angled=reconstructBody(source(hollow.clone().applyMatrix4(rotation)),"斜向型材");
assert.equal(angled.type,"extrusion","must not snap tilted extrusion axes to XYZ");
const sphere=new THREE.SphereGeometry(10,20,12);const complex=reconstructBody(source(sphere),"复杂标准件");
assert.equal(complex.type,"importedBody");
if(complex.type==="importedBody")assert.deepEqual(complex.positions,source(sphere).pos.map(v=>v*.001+0));
const parent=worldMatrix([0,1,0,-1,0,0,0,0,1,.5,.2,0,1]);
const child=worldMatrix([0,1,0,-1,0,0,0,0,1,.5,.3,0,1]);
const local=parent.clone().invert().multiply(child);
assert.ok(parent.clone().multiply(local).elements.every((v,i)=>Math.abs(v-child.elements[i])<1e-9));
assert.throws(()=>reconstructBody({qMm:.001,minMm:[0,0,0],pos:[0,0,0],idx:[0,1,2]},"损坏网格"));
const revolve=bodyGeometry({type:"revolve",name:"管",origin:[0,0,0],x:[1,0,0],axis:[0,1,0],segments:96,profile:[[10,-5],[10,5],[6,5],[6,-5]]});
let revVol=0;const rp=revolve.getAttribute("position"),ri=revolve.getIndex()!,ra=new THREE.Vector3(),rb=new THREE.Vector3(),rc=new THREE.Vector3();
for(let i=0;i<ri.count;i+=3){ra.fromBufferAttribute(rp,ri.getX(i));rb.fromBufferAttribute(rp,ri.getX(i+1));rc.fromBufferAttribute(rp,ri.getX(i+2));revVol+=ra.dot(rb.clone().cross(rc))/6;}
assert.ok(Math.abs(revVol-Math.PI*(100-36)*10)<8,"revolve tube volume");
revolve.dispose();
const sameWind=bodyGeometry({type:"extrusion",name:"同向孔",origin:[0,0,0],x:[1,0,0],y:[0,1,0],axis:[0,0,1],depth:10,loops:[[[0,0],[40,0],[40,20],[0,20]],[[10,5],[20,5],[20,15],[10,15]]]});
let holeVol=0;const hp=sameWind.getAttribute("position"),hi=sameWind.getIndex(),ha=new THREE.Vector3(),hb=new THREE.Vector3(),hc=new THREE.Vector3();
const hn=hi?hi.count:hp.count;
for(let i=0;i<hn;i+=3){
  const i0=hi?hi.getX(i):i,i1=hi?hi.getX(i+1):i+1,i2=hi?hi.getX(i+2):i+2;
  ha.fromBufferAttribute(hp,i0);hb.fromBufferAttribute(hp,i1);hc.fromBufferAttribute(hp,i2);holeVol+=ha.dot(hb.clone().cross(hc))/6;
}
assert.ok(Math.abs(Math.abs(holeVol)-(800-100)*10)<8,"same-winding hole must stay a through-cut");
sameWind.dispose();
assert.throws(
  () => bodyGeometry({
    type: "revolve",
    name: "防尘盖",
    origin: [0, 0, 0],
    x: [1, 0, 0],
    axis: [0, 1, 0],
    profile: [[7.55, -5], [13.65, -5], [13.65, -4.95], [7.55, -4.95]],
    operations: [{
      id: "rim",
      name: "卡槽",
      type: "addRevolve",
      origin: [0, 0, 0],
      axis: [0, 1, 0],
      depth: 1,
      diameter: 0,
      width: 0,
      height: 0,
      profile: { x: [1, 0, 0], y: [0, 0, 1], loops: [[[13.7, -5], [14.8, -5], [14.8, -4.5], [13.7, -4.5]]] },
    }],
  }),
  /缺少求值网格/,
);
const boss: NativeOperation = {
  id: "b", name: "草图凸台", type: "addSketch",
  origin: [0, 10, 0], axis: [0, 1, 0], depth: 8.01, diameter: 0, width: 0, height: 0,
  profile: { x: [1, 0, 0], y: [0, 0, 1], loops: [[[0, 0], [4, 0], [4, 4]]] },
};
const cut = toggleNativeOperationKind(boss);
assert.equal(cut.type, "cutSketch");
assert.equal(cut.name, "草图切除");
assert.deepEqual(cut.origin, boss.origin);
assert.deepEqual(cut.axis, boss.axis);
assert.equal(cut.depth, boss.depth);
assert.equal(boss.type, "addSketch", "toggle must not mutate the source feature");
const back = toggleNativeOperationKind(cut);
assert.equal(back.type, "addSketch");
assert.equal(back.name, "草图凸台");
assert.deepEqual(back.origin, boss.origin);
assert.deepEqual(back.axis, boss.axis);
const named = toggleNativeOperationKind({ ...boss, name: "安装台" });
assert.equal(named.name, "安装台");
const spun = toggleNativeOperationKind({ ...boss, type: "addRevolve", name: "旋转凸台", axis: [0, 1, 0], origin: [1, 2, 3] });
assert.equal(spun.type, "cutRevolve");
assert.deepEqual(spun.axis, [0, 1, 0], "revolve keeps the same tool volume");
assert.deepEqual(spun.origin, [1, 2, 3]);
console.log("PASS: hollow extrusion, depth edit, arbitrary axis, complex boundary preservation, nested transform, corrupt mesh rejection, revolve tube, hole winding, unevaluated extras rejected, extrude/cut toggle");
