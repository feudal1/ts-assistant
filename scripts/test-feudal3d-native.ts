import assert from "node:assert/strict";
import * as THREE from "three";
import { bodyGeometry, reconstructBody, worldMatrix, type SourceMesh } from "../src/feudal3dNative";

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
console.log("PASS: hollow extrusion, depth edit, arbitrary axis, complex boundary preservation, nested transform, corrupt mesh rejection");
