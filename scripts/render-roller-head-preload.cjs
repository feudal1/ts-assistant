const { contextBridge } = require('electron');
const THREE = require('C:/code/code/my_typescript/node_modules/three/build/three.cjs');
contextBridge.exposeInMainWorld('renderRollerHead', (mesh) => {
  const W = 900, H = 520;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(W * 2, H * 2); renderer.setClearColor(0xedf1f7);
  document.body.appendChild(renderer.domElement);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(mesh.pos, 3));
  g.setIndex(mesh.idx);
  g.computeVertexNormals();
  const head = new THREE.Vector3(35, 0, 0);
  const views = [
    { target: head, dir: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0), halfW: 45, halfH: 32 },
    { target: new THREE.Vector3(24, 0, 0), dir: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0), halfW: 32, halfH: 32 },
    { target: head, dir: new THREE.Vector3(0, 1, 0), up: new THREE.Vector3(0, 0, -1), halfW: 45, halfH: 32 },
    { target: new THREE.Vector3(28, 0, 0), dir: new THREE.Vector3(0.65, 0.4, 0.65), up: new THREE.Vector3(0, 1, 0), halfW: 38, halfH: 28 },
  ];
  const cam = new THREE.OrthographicCamera(-45, 45, 32, -32, 0.1, 4000);
  for (let i = 0; i < views.length; i++) {
    const v = views[i];
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x8aa0b8, metalness: 0.18, roughness: 0.5, side: THREE.DoubleSide })));
    scene.add(new THREE.LineSegments(new THREE.WireframeGeometry(g), new THREE.LineBasicMaterial({ color: 0x2b4c6f, transparent: true, opacity: 0.18 })));
    scene.add(new THREE.HemisphereLight(0xffffff, 0x536077, 2));
    const light = new THREE.DirectionalLight(0xffffff, 2.4); light.position.set(80, 120, 160); scene.add(light);
    cam.left = -v.halfW; cam.right = v.halfW; cam.top = v.halfH; cam.bottom = -v.halfH; cam.updateProjectionMatrix();
    cam.position.copy(v.target.clone().addScaledVector(v.dir, 400));
    cam.up.copy(v.up); cam.lookAt(v.target);
    const x = (i % 2) * W, y = (i < 2 ? 0 : 1) * H;
    renderer.setViewport(x, H * 2 - y - H, W, H); renderer.setScissor(x, H * 2 - y - H, W, H); renderer.setScissorTest(true);
    renderer.render(scene, cam);
  }
  return renderer.domElement.toDataURL('image/png').split(',')[1];
});
