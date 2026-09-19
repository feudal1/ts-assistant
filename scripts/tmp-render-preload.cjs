// 渲染页面：加载 three（file:// node_modules），等轴测 + 侧视合成一图
const { contextBridge } = require("electron");
const http = require("node:http");

contextBridge.exposeInMainWorld("render", (bodiesMm) => {
  return new Promise((resolve) => {
    const mod = require("node:module");
    const require2 = mod.createRequire(process.resourcesPath + "/noop.js");
    let THREE;
    try { THREE = require2("C:/code/code/my_typescript/node_modules/three/build/three.cjs"); } catch (e) { console.error("three require fail", e); throw e; }
    void http;
    const canvas = document.createElement("canvas");
    canvas.width = 1500; canvas.height = 1100;
    document.body.appendChild(canvas);
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(1500, 1100, false);
    // 两视图：左等轴测，右侧视（X 向）
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xedf1f7);
    const group = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0xb9c6d4, roughness: 0.55, metalness: 0.15 });
    const box = new THREE.Box3();
    for (const b of bodiesMm) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(b.pos.map(v => v / 1000), 3));
      g.setIndex(b.idx);
      g.computeVertexNormals();
      box.expandByObject(new THREE.Mesh(g)); // 仅算包围
      const mesh = new THREE.Mesh(g, mat);
      group.add(mesh);
    }
    scene.add(group);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const radius = Math.max(size.length() / 2, 0.01);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x667788, 2));
    const dl = new THREE.DirectionalLight(0xffffff, 2); dl.position.set(5, 8, 5); scene.add(dl);
    const cam = new THREE.PerspectiveCamera(42, 1500 / 1100, radius / 1000, radius * 100);
    const half = (cam.fov * Math.PI) / 360;
    const dist = (radius / Math.sin(half)) * 1.1;
    const views = [
      { dir: new THREE.Vector3(1, -1, 0.7).normalize(), x: 0 },
      { dir: new THREE.Vector3(0, 1, 0).normalize(), x: 750 },
    ];
    cam.up.set(0, 0, 1);
    for (const v of views) {
      cam.position.copy(center).addScaledVector(v.dir, dist);
      cam.lookAt(center);
      renderer.setViewport(v.x, 0, 750, 1100);
      renderer.setScissor(v.x, 0, 750, 1100);
      renderer.setScissorTest(true);
      renderer.render(scene, cam);
    }
    resolve(canvas.toDataURL("image/png").split(",")[1]);
  });
});
