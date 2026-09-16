import * as THREE from "three";
import type { Manifold, ManifoldToplevel, Mat4 } from "manifold-3d";
import { bodyGeometry, type NativeBody, type NativeOperation, type EvaluatedBody } from "./feudal3dNative";

function positive(value:number,label:string){if(!Number.isFinite(value)||value<=0||value>100000)throw new Error(`${label}必须大于 0 且不超过 100000 mm`);return value;}
function vector(values:number[],label:string){if(values.length!==3||values.some(v=>!Number.isFinite(v)))throw new Error(`${label}必须是三个有效数值`);return new THREE.Vector3().fromArray(values);}

function toolSolid(kernel:ManifoldToplevel,op:NativeOperation):Manifold{
  const origin=vector(op.origin,"位置"),axis=vector(op.axis,"方向");
  if(axis.lengthSq()<1e-12)throw new Error("方向不能为零");axis.normalize();
  const depth=positive(op.depth,"深度");
  if(op.type.endsWith("Sketch")){
    if(!op.profile)throw new Error("缺少草图轮廓");
    const g=bodyGeometry({type:"extrusion",name:op.name,origin:op.origin,x:op.profile.x,y:op.profile.y,axis:axis.toArray(),depth,loops:op.profile.loops});
    try{const p=g.getAttribute("position");const m=new kernel.Mesh({numProp:3,vertProperties:new Float32Array(p.array),triVerts:g.index?new Uint32Array(g.index.array):Uint32Array.from({length:p.count},(_,i)=>i),tolerance:.00001});m.merge();return new kernel.Manifold(m);}finally{g.dispose();}
  }
  let primitive:Manifold;
  if(op.type.endsWith("Cylinder")){
    const r=positive(op.diameter,"直径")/2;
    // Chord error <= 0.01 mm, subject to a bounded tessellation budget.
    const segments=Math.min(4096,Math.max(48,Math.ceil(Math.PI/Math.acos(Math.max(-1,1-.01/r)))));
    primitive=kernel.Manifold.cylinder(depth,r,r,segments);
  }else if(op.type.endsWith("Box")){
    const w=positive(op.width,"宽"),h=positive(op.height,"高");
    const cube=kernel.Manifold.cube([w,h,depth]);
    try{primitive=cube.translate([-w/2,-h/2,0]);}finally{cube.delete();}
  }else throw new Error("不支持的实体特征");
  const matrix=new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,0,1),axis));matrix.setPosition(origin);
  try{return primitive.transform(matrix.elements as Mat4);}finally{primitive.delete();}
}

/** Run in a worker: exact triangle-mesh booleans, with no SolidWorks/FreeCAD calls. */
export function evaluateNativeBody(kernel:ManifoldToplevel,body:NativeBody):EvaluatedBody{
  if((body.operations?.length??0)>100)throw new Error("单个实体最多保留 100 个追加特征");
  const geometry=bodyGeometry(body,true);
  let shape:Manifold|undefined;
  try{
    const positions=geometry.getAttribute("position"),indices=geometry.index;
    const mesh=new kernel.Mesh({numProp:3,vertProperties:new Float32Array(positions.array),triVerts:indices?new Uint32Array(indices.array):Uint32Array.from({length:positions.count},(_,i)=>i),tolerance:.00001});
    mesh.merge();
    try{shape=new kernel.Manifold(mesh);}catch{throw new Error("源实体边界未闭合，无法进行可靠切除；原几何已保留，请重新读取模型");}
    if(shape.status()!=="NoError"||shape.volume()<=0)throw new Error("源实体不是有效闭合实体，原几何已保留");
    for(const op of body.operations??[]){
      if(!["cutCylinder","addCylinder","cutBox","addBox","cutSketch","addSketch"].includes(op.type))throw new Error("不支持的实体特征");
      const tool=toolSolid(kernel,op);let next:Manifold|undefined;
      try{
        const before=shape.volume();
        next=op.type.startsWith("cut")?shape.subtract(tool):shape.add(tool);
        if(next.status()!=="NoError"||next.isEmpty())throw new Error(`「${op.name}」未生成有效实体，原几何已保留`);
        const delta=next.volume()-before;
        if(Math.abs(delta)<Math.max(1e-7,Math.abs(before)*1e-10))throw new Error(`「${op.name}」没有改变实体，请检查位置、方向和深度`);
        if(op.type.startsWith("cut")&&delta>=0)throw new Error("切除结果体积异常，未保存");
        shape.delete();shape=next;next=undefined;
      }finally{tool.delete();next?.delete();}
    }
    const result=shape.getMesh();
    return {positions:Array.from(result.vertProperties),indices:Array.from(result.triVerts),volumeMm3:shape.volume()};
  }finally{geometry.dispose();shape?.delete();}
}
