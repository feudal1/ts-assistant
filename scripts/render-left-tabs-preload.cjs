const {contextBridge}=require('electron');
const THREE=require('C:/code/code/my_typescript/node_modules/three/build/three.cjs');
contextBridge.exposeInMainWorld('renderTabs',(meshes)=>{
 const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
 renderer.setSize(1400,700);renderer.setClearColor(0xedf1f7);renderer.localClippingEnabled=true;
 document.body.appendChild(renderer.domElement);
 for(let i=0;i<meshes.length;i++){
  const scene=new THREE.Scene();
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(meshes[i].pos,3));g.setIndex(meshes[i].idx);g.computeVertexNormals();
  const clips=[new THREE.Plane(new THREE.Vector3(1,0,0),-389),new THREE.Plane(new THREE.Vector3(-1,0,0),438)];
  scene.add(new THREE.Mesh(g,new THREE.MeshStandardMaterial({color:0xa8b8cc,metalness:0.15,roughness:0.55,side:THREE.DoubleSide,clippingPlanes:clips})));
  scene.add(new THREE.HemisphereLight(0xffffff,0x536077,2));
  const light=new THREE.DirectionalLight(0xffffff,3);light.position.set(420,-40,-80);scene.add(light);
  const cam=new THREE.OrthographicCamera(-34,34,34,-34,0.1,1000);
  cam.up.set(0,1,0);cam.position.set(441,-40,-95);cam.lookAt(413,12,-3);
  renderer.setViewport(i*700,0,700,700);renderer.setScissor(i*700,0,700,700);renderer.setScissorTest(true);renderer.render(scene,cam);
 }
 return renderer.domElement.toDataURL('image/png').split(',')[1];
});
