const { contextBridge } = require('electron');
const THREE = require('C:/code/code/my_typescript/node_modules/three/build/three.cjs');
contextBridge.exposeInMainWorld('renderSprocketCheck', (mesh) => {
  const W = 480, H = 480;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(W * 2, H * 2);
  renderer.setClearColor(0xe8ecf2);
  document.body.appendChild(renderer.domElement);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(mesh.pos, 3));
  g.setIndex(mesh.idx);
  g.computeVertexNormals();
  const cam = new THREE.OrthographicCamera(-33, 33, 33, -33, 0.1, 4000);
  const views = [
    { dir: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0) },      // 正面 FrontSide
    { dir: new THREE.Vector3(0.7, 0.45, 0.55), up: new THREE.Vector3(0, 0, 1) }, // 斜视 FrontSide
    { dir: new THREE.Vector3(0, 0, -1), up: new THREE.Vector3(0, 1, 0) },     // 背面 FrontSide（应全黑=封闭）
  ];
  const pngs = [];
  const target = new THREE.Vector3(0, 0, 3.6);
  for (let i = 0; i < views.length; i++) {
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x8fa6bd, metalness: 0.2, roughness: 0.5 })));
    scene.add(new THREE.HemisphereLight(0xffffff, 0x536077, 1.5));
    const light = new THREE.DirectionalLight(0xffffff, 2.0); light.position.set(80, 120, 160); scene.add(light);
    cam.position.copy(target.clone().addScaledVector(views[i].dir, 400));
    cam.up.copy(views[i].up); cam.lookAt(target);
    renderer.setViewport(i % 2 * W, Math.floor(i / 2) * H, W, H);
    renderer.setScissor(i % 2 * W, Math.floor(i / 2) * H, W, H); renderer.setScissorTest(true);
    renderer.render(scene, cam);
    renderer.setScissorTest(false);
    // 逐视图截取
    pngs.push({ i, data: null });
  }
  // 分三次渲染逐个截取，避免同一画布多次 render 累积
  const out = [];
  for (let i = 0; i < views.length; i++) {
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x8fa6bd, metalness: 0.2, roughness: 0.5 })));
    scene.add(new THREE.HemisphereLight(0xffffff, 0x536077, 1.5));
    const light = new THREE.DirectionalLight(0xffffff, 2.0); light.position.set(80, 120, 160); scene.add(light);
    cam.position.copy(target.clone().addScaledVector(views[i].dir, 400));
    cam.up.copy(views[i].up); cam.lookAt(target);
    renderer.setSize(W, H);
    renderer.render(scene, cam);
    out.push(renderer.domElement.toDataURL('image/png').split(',')[1]);
  }
  return out;
});
