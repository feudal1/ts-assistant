import * as THREE from "three";
export type CadSurface={kind:"plane"|"curved"}|{kind:"cylinder";axis:number[];origin:number[];radius:number};

/** Connected smooth patches, with analytic cylinder recognition; triangles are display data, not selectable faces. */
export function groupCadFaces(geo:THREE.BufferGeometry){
  const p=geo.getAttribute("position"),count=Math.floor(p.count/3),parent=Int32Array.from({length:count},(_,i)=>i),normals:THREE.Vector3[]=[],edges=new Map<string,number[]>();
  const point=(i:number)=>new THREE.Vector3().fromBufferAttribute(p,i);
  const key=(v:THREE.Vector3)=>v.toArray().map(n=>Math.round(n*10000)).join(",");
  const find=(n:number):number=>{let r=n;while(parent[r]!==r)r=parent[r];while(parent[n]!==n){const next=parent[n];parent[n]=r;n=next;}return r;};
  for(let t=0;t<count;t++){const v=[point(t*3),point(t*3+1),point(t*3+2)];normals.push(v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0])).normalize());const k=v.map(key);for(let j=0;j<3;j++){const a=k[j],b=k[(j+1)%3],edge=a<b?`${a}|${b}`:`${b}|${a}`;const adjacent=edges.get(edge)??[];for(const other of adjacent)if(normals[t].dot(normals[other])>Math.cos(Math.PI/18))parent[find(t)]=find(other);adjacent.push(t);edges.set(edge,adjacent);}}
  const triFace=new Int32Array(count),faceTris=new Map<number,number[]>(),surfaces=new Map<number,CadSurface>();
  for(let t=0;t<count;t++){const f=find(t);triFace[t]=f;const list=faceTris.get(f)??[];list.push(t);faceTris.set(f,list);}
  const smooth=new Float32Array(p.count*3);
  for(const [id,tris] of faceTris){
    const first=normals[tris[0]],vertices=tris.flatMap(t=>[point(t*3),point(t*3+1),point(t*3+2)]),base=vertices[0];
    let surface:CadSurface={kind:"curved"};
    if(tris.every(t=>normals[t].dot(first)>.99999)&&vertices.every(v=>Math.abs(v.clone().sub(base).dot(first))<.002))surface={kind:"plane"};
    else{
      const other=tris.find(t=>Math.abs(first.dot(normals[t]))<.8);
      if(other!==undefined){const axis=first.clone().cross(normals[other]).normalize();
        if(tris.every(t=>Math.abs(normals[t].dot(axis))<.003)){
          const x=first.clone(),y=axis.clone().cross(x).normalize(),mean=vertices.reduce((s,v)=>s.add(v),new THREE.Vector3()).multiplyScalar(1/vertices.length);
          let xx=0,xy=0,yy=0,bx=0,by=0;
          for(const v of vertices){const d=v.clone().sub(mean),u=d.dot(x),w=d.dot(y),r=u*u+w*w;xx+=u*u;xy+=u*w;yy+=w*w;bx+=u*r/2;by+=w*r/2;}
          const det=xx*yy-xy*xy;if(Math.abs(det)>1e-12){const cx=(bx*yy-by*xy)/det,cy=(by*xx-bx*xy)/det,origin=mean.clone().addScaledVector(x,cx).addScaledVector(y,cy);const rs=vertices.map(v=>{const d=v.clone().sub(origin);return d.addScaledVector(axis,-d.dot(axis)).length();}),radius=rs.reduce((a,b)=>a+b,0)/rs.length;
            if(radius>0&&rs.every(r=>Math.abs(r-radius)<Math.max(.003,radius*.0001)))surface={kind:"cylinder",axis:axis.toArray(),origin:origin.toArray(),radius};
          }
        }
      }
    }
    surfaces.set(id,surface);
    const sums=new Map<string,THREE.Vector3>();for(const t of tris)for(let j=0;j<3;j++){const k=key(point(t*3+j));sums.set(k,(sums.get(k)??new THREE.Vector3()).add(normals[t]));}
    for(const t of tris)for(let j=0;j<3;j++){const n=sums.get(key(point(t*3+j)))!.clone().normalize();smooth.set(n.toArray(),(t*3+j)*3);}
  }
  geo.setAttribute("normal",new THREE.BufferAttribute(smooth,3));
  return {triFace,faceTris,surfaces};
}

/** Indexed meshes share vertices across 90° edges; computeVertexNormals then bows every planar face. */
export function prepareCadDisplay(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = geo.index ? geo.toNonIndexed() : geo;
  if (out !== geo) geo.dispose();
  groupCadFaces(out);
  return out;
}
