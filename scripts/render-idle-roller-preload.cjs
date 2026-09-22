const { contextBridge } = require('electron');
const THREE = require('C:/code/code/my_typescript/node_modules/three/build/three.cjs');
contextBridge.exposeInMainWorld('renderIdle', (f3d) => {
  const W = 900, H = 520;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(W * 2, H * 2); renderer.setClearColor(0xedf1f7);
  document.body.appendChild(renderer.domElement);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(f3d.pos, 3));
  g.setIndex(f3d.idx);
  g.computeVertexNormals();
  const target = new THREE.Vector3(164, 0, 0);
  const views = [
    { dir: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0), label: 'front' },
    { dir: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0), label: 'end' },
    { dir: new THREE.Vector3(0, 1, 0), up: new THREE.Vector3(0, 0, -1), label: 'top' },
    { dir: new THREE.Vector3(0.7, 0.45, 0.55), up: new THREE.Vector3(0, 1, 0), label: 'iso' },
  ];
  const cam = new THREE.OrthographicCamera(-190, 190, 70, -70, 0.1, 4000);
  for (let i = 0; i < views.length; i++) {
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x8aa0b8, metalness: 0.15, roughness: 0.55, side: THREE.DoubleSide })));
    scene.add(new THREE.LineSegments(new THREE.WireframeGeometry(g), new THREE.LineBasicMaterial({ color: 0x2b4c6f, transparent: true, opacity: 0.22 })));
    scene.add(new THREE.HemisphereLight(0xffffff, 0x536077, 2));
    const light = new THREE.DirectionalLight(0xffffff, 2.4); light.position.set(200, 300, 150); scene.add(light);
    if (i === 1) {
      cam.left = -40; cam.right = 40; cam.top = 40; cam.bottom = -40;
    } else {
      cam.left = -190; cam.right = 190; cam.top = 70; cam.bottom = -70;
    }
    cam.updateProjectionMatrix();
    cam.position.copy(target.clone().addScaledVector(views[i].dir, 800));
    cam.up.copy(views[i].up); cam.lookAt(target);
    const x = (i % 2) * W, y = (i < 2 ? 0 : 1) * H;
    renderer.setViewport(x, H * 2 - y - H, W, H); renderer.setScissor(x, H * 2 - y - H, W, H); renderer.setScissorTest(true);
    renderer.render(scene, cam);
  }
  return renderer.domElement.toDataURL('image/png').split(',')[1];
});
