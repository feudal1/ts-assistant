import * as THREE from "three";

export type SourceMesh = { qMm:number; minMm:number[]; pos:number[]; idx:number[] };
export type NativeSketchPrim = {kind:"rect";cx:number;cy:number;w:number;h:number}|{kind:"circle";cx:number;cy:number;r:number}|{kind:"tube";cx:number;cy:number;w:number;h:number;wall:number}|{kind:"hex";cx:number;cy:number;r:number};
export type NativeOperation = {
  id:string; name:string; type:"cutCylinder"|"addCylinder"|"cutBox"|"addBox"|"cutSketch"|"addSketch";
  sketchPrim?:NativeSketchPrim;
  profile?:{x:number[];y:number[];loops:number[][][]};
  origin:number[]; axis:number[]; depth:number; diameter:number; width:number; height:number;
};
export type EvaluatedBody = {positions:number[];indices:number[];volumeMm3:number};
export type NativeBody = (
  | { type:"extrusion"; name:string; origin:number[]; x:number[]; y:number[]; axis:number[]; depth:number; loops:number[][][]; suppressedLoops?:number[] }
  | { type:"importedBody"; name:string; positions:number[]; indices:number[]; scale:number[] }
) & { operations?:NativeOperation[]; evaluated?:EvaluatedBody };

/** Source boundary and evaluated arrays are immutable; copying history must not duplicate them. */
export function copyNativeBody(body:NativeBody):NativeBody{
  const operations=body.operations?.map(o=>({...o,origin:[...o.origin],axis:[...o.axis],sketchPrim:o.sketchPrim?{...o.sketchPrim}:undefined,profile:o.profile?{x:[...o.profile.x],y:[...o.profile.y],loops:o.profile.loops.map(l=>l.map(p=>[...p]))}:undefined}));
  return body.type==="extrusion"?{...body,operations,origin:[...body.origin],axis:[...body.axis],x:[...body.x],y:[...body.y],suppressedLoops:body.suppressedLoops?.slice(),loops:body.loops.map(l=>l.map(p=>[...p]))}:{...body,operations,scale:[...body.scale]};
}

export function decodeMesh(mesh:SourceMesh) {
  if (!(mesh.qMm>0) || mesh.minMm.length!==3 || mesh.pos.length%3 || mesh.idx.length%3) throw new Error("零件网格格式无效");
  const positions=mesh.pos.map((v,i)=>v*mesh.qMm+mesh.minMm[i%3]);
  if (positions.some(v=>!Number.isFinite(v)) || mesh.idx.some(v=>!Number.isInteger(v)||v<0||v>=positions.length/3)) throw new Error("零件网格坐标或索引无效");
  return {positions,indices:mesh.idx.slice()};
}

/** Recognize only constant sections; ambiguous/complex bodies retain their actual boundary. */
export function reconstructBody(mesh:SourceMesh,name:string):NativeBody {
  const {positions,indices}=decodeMesh(mesh);
  const vertices=Array.from({length:positions.length/3},(_,i)=>new THREE.Vector3().fromArray(positions,i*3));
  const normalGroups=new Map<string,{axis:THREE.Vector3;area:number}>();
  for(let i=0;i<indices.length;i+=3){
    const a=vertices[indices[i]],b=vertices[indices[i+1]],c=vertices[indices[i+2]];
    const n=b.clone().sub(a).cross(c.clone().sub(a));const area=n.length();if(area<1e-10)continue;n.normalize();
    if(n.x < -1e-6 || (Math.abs(n.x)<1e-6 && n.y < -1e-6) || (Math.abs(n.x)<1e-6 && Math.abs(n.y)<1e-6 && n.z<0))n.negate();
    const groupKey=n.toArray().map(v=>Math.round(v*1000)).join(":");
    const found=normalGroups.get(groupKey);
    if(found){found.axis.multiplyScalar(found.area).addScaledVector(n,area).normalize();found.area+=area;}else normalGroups.set(groupKey,{axis:n,area});
  }
  const tolerance=Math.max(mesh.qMm*4,.002);
  for(const {axis} of [...normalGroups.values()].sort((a,b)=>b.area-a.area).slice(0,12)){
    const projections=vertices.map(v=>v.dot(axis));let low=Infinity,high=-Infinity;
    for(const p of projections){low=Math.min(low,p);high=Math.max(high,p);}
    const depth=high-low;if(depth<tolerance*4)continue;
    if(projections.some(p=>Math.min(Math.abs(p-low),Math.abs(p-high))>tolerance))continue;
    const helper=Math.abs(axis.z)<.9?new THREE.Vector3(0,0,1):new THREE.Vector3(0,1,0);
    const x=helper.cross(axis).normalize(),y=axis.clone().cross(x).normalize();
    const origin=axis.clone().multiplyScalar(low);
    const points:number[][]=[];const buckets=new Map<string,number[]>();
    const key=(v:THREE.Vector3)=>{
      const u=v.dot(x),w=v.dot(y),bx=Math.floor(u/tolerance),by=Math.floor(w/tolerance);
      for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(const id of buckets.get(`${bx+dx}:${by+dy}`)??[])if(Math.hypot(points[id][0]-u,points[id][1]-w)<=tolerance)return id;
      const id=points.length;points.push([u,w]);const bucket=`${bx}:${by}`;buckets.set(bucket,[...(buckets.get(bucket)??[]),id]);return id;
    };
    const bottom=new Set(vertices.filter((_,i)=>Math.abs(projections[i]-low)<=tolerance).map(key));
    const top=new Set(vertices.filter((_,i)=>Math.abs(projections[i]-high)<=tolerance).map(key));
    if(bottom.size!==top.size || [...bottom].some(k=>!top.has(k)))continue;
    const edges=new Map<string,{a:number;b:number;count:number}>();
    let sidesValid=true,capCount=0;
    for(let i=0;i<indices.length;i+=3){
      const ids=indices.slice(i,i+3);
      if(ids.every(j=>Math.abs(projections[j]-low)<=tolerance)){
        capCount++;
        const mapped=ids.map(j=>key(vertices[j]));
        for(let j=0;j<3;j++){const a=mapped[j],b=mapped[(j+1)%3];if(a===b)continue;const k=a<b?`${a}:${b}`:`${b}:${a}`;const e=edges.get(k);if(e)e.count++;else edges.set(k,{a,b,count:1});}
      }else if(!ids.every(j=>Math.abs(projections[j]-high)<=tolerance)){
        const n=vertices[ids[1]].clone().sub(vertices[ids[0]]).cross(vertices[ids[2]].clone().sub(vertices[ids[0]]));
        if(n.length()>1e-8 && Math.abs(n.normalize().dot(axis))>.001){sidesValid=false;break;}
      }
    }
    if(!sidesValid||!capCount||[...edges.values()].some(e=>e.count>2))continue;
    const adjacency=new Map<number,number[]>();
    for(const e of edges.values())if(e.count===1){adjacency.set(e.a,[...(adjacency.get(e.a)||[]),e.b]);adjacency.set(e.b,[...(adjacency.get(e.b)||[]),e.a]);}
    if(!adjacency.size||[...adjacency.values()].some(v=>v.length!==2))continue;
    const remaining=new Set(adjacency.keys());const loops:number[][][]=[];let valid=true;
    while(remaining.size){const start=remaining.values().next().value!;let previous=-1,current=start;const loop:number[][]=[];
      do{if(!remaining.delete(current)){valid=false;break;}loop.push(points[current]);const next=adjacency.get(current)!.find(v=>v!==previous)!;previous=current;current=next;}while(current!==start);
      if(loop.length<3){valid=false;break;}loops.push(loop);
    }
    if(!valid)continue;
    const body:NativeBody={type:"extrusion",name,origin:origin.toArray(),x:x.toArray(),y:y.toArray(),axis:axis.toArray(),depth,loops};
    // Surface area guards against accepting incomplete caps or lost holes.
    const rebuilt=bodyGeometry(body);const source=new THREE.BufferGeometry();source.setAttribute("position",new THREE.Float32BufferAttribute(positions,3));source.setIndex(indices);
    const expected=surfaceArea(source),actual=surfaceArea(rebuilt);source.dispose();rebuilt.dispose();
    if(Math.abs(expected-actual)>Math.max(.01,expected*.0005))continue;
    return body;
  }
  return {type:"importedBody",name,positions,indices,scale:[1,1,1]};
}

function surfaceArea(g:THREE.BufferGeometry){const p=g.getAttribute("position"),idx=g.index;let area=0;const a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3();for(let i=0;i<(idx?.count??p.count);i+=3){a.fromBufferAttribute(p,idx?idx.getX(i):i);b.fromBufferAttribute(p,idx?idx.getX(i+1):i+1);c.fromBufferAttribute(p,idx?idx.getX(i+2):i+2);area+=b.sub(a).cross(c.sub(a)).length()/2;}return area;}
export function inside(p:number[],loop:number[][]){let yes=false;for(let i=0,j=loop.length-1;i<loop.length;j=i++){const a=loop[i],b=loop[j];if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])yes=!yes;}return yes;}

export function bodyGeometry(body:NativeBody,baseOnly=false):THREE.BufferGeometry{
  if(!baseOnly&&body.evaluated&&body.operations?.length){const g=new THREE.BufferGeometry();g.setAttribute("position",new THREE.Float32BufferAttribute(body.evaluated.positions,3));g.setIndex(body.evaluated.indices);g.computeVertexNormals();return g;}
  if(body.type==="importedBody"){
    if(body.scale.length!==3||body.scale.some(v=>!Number.isFinite(v)||v<=0))throw new Error("实体比例必须是三个正数");
    const g=new THREE.BufferGeometry();g.setAttribute("position",new THREE.Float32BufferAttribute(body.positions,3));g.setIndex(body.indices);g.scale(body.scale[0],body.scale[1],body.scale[2]);g.computeVertexNormals();return g;
  }
  if(!(body.depth>0)||!Number.isFinite(body.depth))throw new Error("拉伸深度必须大于零");
  const loops=body.loops.filter((_,i)=>!body.suppressedLoops?.includes(i));
  const depths=loops.map((loop,i)=>loops.filter((other,j)=>j!==i&&inside(loop[0],other)).length);
  const shapes:THREE.Shape[]=[];
  loops.forEach((loop,i)=>{if(depths[i]%2)return;const shape=new THREE.Shape(loop.map(p=>new THREE.Vector2(...p as [number,number])));loops.forEach((hole,j)=>{if(depths[j]===depths[i]+1&&inside(hole[0],loop))shape.holes.push(new THREE.Path(hole.map(p=>new THREE.Vector2(...p as [number,number]))));});shapes.push(shape);});
  const g=new THREE.ExtrudeGeometry(shapes,{depth:body.depth,bevelEnabled:false,steps:1});
  const basis=new THREE.Matrix4().makeBasis(new THREE.Vector3().fromArray(body.x),new THREE.Vector3().fromArray(body.y),new THREE.Vector3().fromArray(body.axis));basis.setPosition(new THREE.Vector3().fromArray(body.origin));g.applyMatrix4(basis);g.computeVertexNormals();return g;
}

/** SW reports world transforms, even for nested children. */
export function worldMatrix(a?:number[]){if(!a)return new THREE.Matrix4();const s=a[12]??1;return new THREE.Matrix4().set(a[0]*s,a[3]*s,a[6]*s,a[9]*1000,a[1]*s,a[4]*s,a[7]*s,a[10]*1000,a[2]*s,a[5]*s,a[8]*s,a[11]*1000,0,0,0,1);}
