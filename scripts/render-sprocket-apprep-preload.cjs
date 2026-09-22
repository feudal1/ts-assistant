const { contextBridge } = require('electron');
const THREE = require('C:/code/code/my_typescript/node_modules/three/build/three.cjs');
contextBridge.exposeInMainWorld('renderAppReplica', (mesh) => {
  const W = 520, H = 520;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(W, H);
  renderer.setClearColor(0x1a2030);
  document.body.appendChild(renderer.domElement);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(mesh.pos, 3));
  if(mesh.idx) g.setIndex(mesh.idx);
  if(mesh.normals) g.setAttribute('normal', new THREE.Float32BufferAttribute(mesh.normals,3)); else g.computeVertexNormals();
  const nonIdx = g.index ? g.toNonIndexed() : g;
  const base = new THREE.Color(0.85, 0.87, 0.9);
  const colors = new Float32Array(nonIdx.getAttribute('position').count * 3);
  for (let i = 0; i < colors.length; i += 3) { colors[i] = base.r; colors[i + 1] = base.g; colors[i + 2] = base.b; }
  nonIdx.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const scene = new THREE.Scene();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.12 }); // 应用同款：默认 FrontSide
  const m = new THREE.Mesh(nonIdx, mat);
  m.add(new THREE.LineSegments(new THREE.EdgesGeometry(nonIdx, 24), new THREE.LineBasicMaterial({ color: 0x2b3444 })));
  scene.add(m);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x404858, 1.4));
  const light = new THREE.DirectionalLight(0xffffff, 2.2); light.position.set(120, 160, 220); scene.add(light);
  const cam = new THREE.OrthographicCamera(-33, 33, 33, -33, 0.1, 4000);
  const views = [
    { dir: new THREE.Vector3(0.62, 0.5, 0.6), up: new THREE.Vector3(0, 0, 1) },
    { dir: new THREE.Vector3(0.15, 0.1, 1), up: new THREE.Vector3(0, 1, 0) },
  ];
  const out = [];
  for (const v of views) {
    const target = new THREE.Vector3(0, 0, 3.6);
    cam.position.copy(target.clone().addScaledVector(v.dir, 400));
    cam.up.copy(v.up); cam.lookAt(target);
    renderer.render(scene, cam);
    out.push(renderer.domElement.toDataURL('image/png').split(',')[1]);
  }
  return out;
});

