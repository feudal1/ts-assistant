const { contextBridge } = require('electron');
const THREE = require('C:/code/code/my_typescript/node_modules/three/build/three.cjs');
contextBridge.exposeInMainWorld('renderOverlay', (sw, f3d) => {
  const W = 800, H = 860;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(W * 2, H); renderer.setClearColor(0xedf1f7);
  document.body.appendChild(renderer.domElement);
  const mk = (m) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(m.pos, 3));
    if (m.idx) g.setIndex(m.idx);
    g.computeVertexNormals();
    return g;
  };
  // 四视图：+Z 俯视(见底板轮廓/孔)、+X 侧视(见法兰折弯)、+Y 前视(见法兰宽/孔/R3)、等轴侧
  const target = new THREE.Vector3(0, 19, 15.25);
  const views = [
    { dir: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0), label: 'top' },
    { dir: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 0, 1), label: 'side' },
    { dir: new THREE.Vector3(0, -1, 0), up: new THREE.Vector3(0, 0, 1), label: 'front' },
    { dir: new THREE.Vector3(0.62, 0.55, 0.56), up: new THREE.Vector3(0, 1, 0), label: 'iso' },
  ];
  const cam = new THREE.OrthographicCamera(-62, 62, 62, -62, 0.1, 3000);
  for (let i = 0; i < views.length; i++) {
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(mk(sw), new THREE.MeshStandardMaterial({ color: 0x9fb3c8, metalness: 0.1, roughness: 0.7, side: THREE.DoubleSide })));
    const wire = new THREE.LineSegments(new THREE.WireframeGeometry(mk(f3d)), new THREE.LineBasicMaterial({ color: 0xd62728, transparent: true, opacity: 0.85 }));
    scene.add(wire);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x536077, 2));
    const light = new THREE.DirectionalLight(0xffffff, 2.5); light.position.set(200, 300, 150); scene.add(light);
    cam.position.copy(target.clone().addScaledVector(views[i].dir, 500));
    cam.up.copy(views[i].up); cam.lookAt(target); cam.updateProjectionMatrix();
    const x = (i % 2) * W, y = (i < 2 ? 0 : 1) * (H / 2);
    renderer.setViewport(x, H - y - H / 2, W, H / 2); renderer.setScissor(x, H - y - H / 2, W, H / 2); renderer.setScissorTest(true);
    renderer.render(scene, cam);
  }
  return renderer.domElement.toDataURL('image/png').split(',')[1];
});
