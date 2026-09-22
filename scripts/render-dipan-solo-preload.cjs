const { contextBridge } = require('electron');
const THREE = require('C:/code/code/my_typescript/node_modules/three/build/three.cjs');
contextBridge.exposeInMainWorld('renderSolo', (f3d) => {
  const W = 800, H = 860;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(W * 2, H); renderer.setClearColor(0x1c2633);
  document.body.appendChild(renderer.domElement);
  const mk = (m) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(m.pos, 3));
    if (m.idx) g.setIndex(m.idx);
    g.computeVertexNormals();
    return g;
  };
  const target = new THREE.Vector3(84.5, 0, 34);
  const views = [
    { dir: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0), label: 'top' },
    { dir: new THREE.Vector3(0, 1, 0), up: new THREE.Vector3(0, 0, 1), label: 'side(+Y)' },
    { dir: new THREE.Vector3(0, -1, 0), up: new THREE.Vector3(0, 0, 1), label: 'side(-Y)' },
    { dir: new THREE.Vector3(0.5, -0.6, 0.65), up: new THREE.Vector3(0, 1, 0), label: 'iso' },
  ];
  const cam = new THREE.OrthographicCamera(-125, 125, 125, -125, 0.1, 3000);
  for (let i = 0; i < views.length; i++) {
    const scene = new THREE.Scene();
    // 半透明实体 + 线框,看清内部
    const mesh = new THREE.Mesh(mk(f3d), new THREE.MeshStandardMaterial({ color: 0x6fa8dc, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false }));
    scene.add(mesh);
    const wire = new THREE.LineSegments(new THREE.WireframeGeometry(mk(f3d)), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5 }));
    scene.add(wire);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x404a58, 2));
    const light = new THREE.DirectionalLight(0xffffff, 2.2); light.position.set(200, 300, 150); scene.add(light);
    cam.position.copy(target.clone().addScaledVector(views[i].dir, 500));
    cam.up.copy(views[i].up); cam.lookAt(target); cam.updateProjectionMatrix();
    const x = (i % 2) * W, y = (i < 2 ? 0 : 1) * (H / 2);
    renderer.setViewport(x, H - y - H / 2, W, H / 2); renderer.setScissor(x, H - y - H / 2, W, H / 2); renderer.setScissorTest(true);
    renderer.render(scene, cam);
  }
  return renderer.domElement.toDataURL('image/png').split(',')[1];
});
