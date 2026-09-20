const { contextBridge } = require('electron');
const THREE = require('C:/code/code/my_typescript/node_modules/three/build/three.cjs');
contextBridge.exposeInMainWorld('renderCompare', (meshes) => {
  const W = 750, H = 780;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(W * 2, H); renderer.setClearColor(0xedf1f7);
  document.body.appendChild(renderer.domElement);
  // 零件 bbox：x[-20,20] y[-20,58] z[-4.75,35.25]，取两幅同构视角（y 上）
  const target = new THREE.Vector3(0, 19, 15);
  const cam = new THREE.OrthographicCamera(-55, 55, 55, -55, 0.1, 3000);
  const views = [
    { pos: new THREE.Vector3(190, 19 + 95, 15 + 150), label: 'SW 原零件' },
    { pos: new THREE.Vector3(-190, 19 + 95, 15 - 150), label: 'Feudal3D 钣金' },
  ];
  for (let i = 0; i < meshes.length; i++) {
    const scene = new THREE.Scene();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(meshes[i].pos, 3));
    if (meshes[i].idx) g.setIndex(meshes[i].idx);
    g.computeVertexNormals();
    scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xa8b8cc, metalness: 0.15, roughness: 0.55, side: THREE.DoubleSide })));
    scene.add(new THREE.HemisphereLight(0xffffff, 0x536077, 2));
    const light = new THREE.DirectionalLight(0xffffff, 3); light.position.set(200, 300, 150); scene.add(light);
    const label = new THREE.Object3D(); scene.add(label);
    cam.position.copy(views[i].pos); cam.up.set(0, 1, 0); cam.lookAt(target); cam.updateProjectionMatrix();
    renderer.setViewport(i * W, 0, W, H); renderer.setScissor(i * W, 0, W, H); renderer.setScissorTest(true);
    renderer.render(scene, cam);
  }
  return renderer.domElement.toDataURL('image/png').split(',')[1];
});
