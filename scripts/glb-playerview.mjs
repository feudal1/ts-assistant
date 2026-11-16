// Render a GLB scene as the FeudalWorld app sees it: scale 12.5 + dense-ground placement,
// then camera views (exterior + interior spawn POV). usage: node tmp-glb-playerview.mjs <glb> <outPrefix>
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const [glbPath, outPrefix] = process.argv.slice(2);
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const nodeModules = path.join(scriptDir, "..", "node_modules");
const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "glb-pv-"));
fs.copyFileSync(path.join(nodeModules, "three/build/three.module.js"), path.join(appDir, "three.module.js"));
fs.copyFileSync(path.join(nodeModules, "three/build/three.core.js"), path.join(appDir, "three.core.js"));
fs.mkdirSync(path.join(appDir, "loaders"));
fs.mkdirSync(path.join(appDir, "utils"));
fs.copyFileSync(path.join(nodeModules, "three/examples/jsm/loaders/GLTFLoader.js"), path.join(appDir, "loaders/GLTFLoader.js"));
for (const u of ["BufferGeometryUtils.js", "SkeletonUtils.js"]) fs.copyFileSync(path.join(nodeModules, "three/examples/jsm/utils", u), path.join(appDir, "utils", u));
fs.copyFileSync(glbPath, path.join(appDir, "scene.glb"));

// Replicate placeDenseGroundAtOrigin result: we pass the computed offset in.
// For workshop.glb: cell center scene (20,20), groundY scene -0.025.
const OFFSET = { x: -20, y: 0.025, z: -20 };

fs.writeFileSync(path.join(appDir, "index.html"), `<!doctype html><meta charset="utf-8"><style>body{margin:0}canvas{display:block}</style>
<script type="importmap">{"imports":{"three":"./three.module.js"}}</script>
<script type="module">
import * as THREE from "three";
import { GLTFLoader } from "./loaders/GLTFLoader.js";
const OFFSET = ${JSON.stringify(OFFSET)};
const gltf = await new GLTFLoader().loadAsync("./scene.glb");
const root = gltf.scene;
root.scale.setScalar(12.5);
root.position.set(OFFSET.x, OFFSET.y, OFFSET.z);
const scene = new THREE.Scene();
scene.background = new THREE.Color("#e8ecf1");
// same lights as EndfieldPage external scene
scene.add(new THREE.HemisphereLight(0xf7f8fb, 0x6a7264, 0.55));
const d1 = new THREE.DirectionalLight(0xfff4e4, 1.85); d1.position.set(18, 28, 10); scene.add(d1);
const d2 = new THREE.DirectionalLight(0xd5e0ee, 0.45); d2.position.set(-12, 8, -8); scene.add(d2);
const d3 = new THREE.DirectionalLight(0xffffff, 0.35); d3.position.set(0, 6, 12); scene.add(d3);
scene.add(new THREE.AmbientLight(0xffffff, 0.32));
scene.add(root);
root.traverse(o => { if (o.isSkinnedMesh) o.frustumCulled = false; });
root.updateMatrixWorld(true);
const box = new THREE.Box3().setFromObject(root);
console.log("world bbox", JSON.stringify(box.min.toArray()), JSON.stringify(box.max.toArray()));
const views = [
  { name: "exterior", pos: [box.max.x * 0.55, 90, box.max.z * 0.75], tgt: [0, 15, 0] },
  { name: "spawn-interior", pos: [0, 22, 6], tgt: [15, 10, -1] },
  { name: "spawn-lookaround", pos: [0, 22, 0], tgt: [-30, 12, -40] },
];
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(900, 620); renderer.setPixelRatio(1);
document.body.appendChild(renderer.domElement);
const cam = new THREE.PerspectiveCamera(55, 900 / 620, 0.5, 20000);
const results = {};
for (const v of views) {
  cam.position.set(...v.pos); cam.lookAt(...v.tgt); cam.updateProjectionMatrix();
  renderer.render(scene, cam);
  results[v.name] = renderer.domElement.toDataURL("image/png");
}
window.__RESULT = JSON.stringify(results);
window.__DONE = true;
</script>`);

const MIME = { ".html": "text/html", ".js": "text/javascript" };
const server = http.createServer((req, res) => {
  const p = path.join(appDir, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!p.startsWith(appDir) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": MIME[path.extname(p)] ?? "application/octet-stream" });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 920, height: 640 } });
  page.on("pageerror", (e) => console.error("[pageerror]", e.message));
  page.on("console", (m) => { if (m.text().startsWith("world bbox")) console.error("[page]", m.text()); });
  await page.goto(base + "/index.html");
  await page.waitForFunction(() => window.__DONE === true, null, { timeout: 120000 });
  const results = JSON.parse(await page.evaluate(() => window.__RESULT));
  for (const [name, dataUrl] of Object.entries(results)) {
    const f = `${outPrefix}-${name}.png`;
    fs.writeFileSync(f, Buffer.from(String(dataUrl).split(",")[1], "base64"));
    console.log("saved", f);
  }
} finally {
  await browser.close();
  server.close();
  fs.rmSync(appDir, { recursive: true, force: true });
}
