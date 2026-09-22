const { contextBridge } = require("electron");
const THREE = require("C:/code/code/my_typescript/node_modules/three/build/three.cjs");
contextBridge.exposeInMainWorld("renderBearing", (mesh) => {
  const W = 520, H = 520;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(W * 2, H); renderer.setClearColor(0xedf1f7);
  document.body.appendChild(renderer.domElement);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(mesh.pos, 3));
  g.setIndex(mesh.idx);
  g.computeVertexNormals();
  const target = new THREE.Vector3(0, 0, 0);
  const views = [
    { dir: new THREE.Vector3(0.75, 0.45, 0.48), up: new THREE.Vector3(0, 1, 0) },
    { dir: new THREE.Vector3(0, 1, 0), up: new THREE.Vector3(0, 0, 1) },
  ];
  const cam = new THREE.OrthographicCamera(-22, 22, 22, -22, 0.1, 4000);
  for (let i = 0; i < views.length; i++) {
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x8aa0b8, metalness: 0.35, roughness: 0.4, side: THREE.DoubleSide })));
    scene.add(new THREE.HemisphereLight(0xffffff, 0x536077, 2));
    const light = new THREE.DirectionalLight(0xffffff, 2.4); light.position.set(80, 120, 160); scene.add(light);
    cam.position.copy(target.clone().addScaledVector(views[i].dir, 400));
    cam.up.copy(views[i].up); cam.lookAt(target);
    renderer.setViewport(i * W, 0, W, H); renderer.setScissor(i * W, 0, W, H); renderer.setScissorTest(true);
    renderer.render(scene, cam);
  }
  return renderer.domElement.toDataURL("image/png").split(",")[1];
});
