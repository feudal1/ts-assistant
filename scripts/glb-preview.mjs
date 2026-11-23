// GLB contact-sheet renderer via Playwright chromium (no electron needed).
// usage: node scripts/tmp-glb-preview.mjs <outPng> <glb1> [glb2 ...]
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const [outPng, ...glbPaths] = process.argv.slice(2);
if (!outPng || glbPaths.length === 0) {
  console.error("usage: node tmp-glb-preview.mjs <outPng> <glb...>");
  process.exit(1);
}
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const nodeModules = path.join(scriptDir, "..", "node_modules");

const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "glb-preview-"));
fs.copyFileSync(path.join(nodeModules, "three/build/three.module.js"), path.join(appDir, "three.module.js"));
fs.copyFileSync(path.join(nodeModules, "three/build/three.core.js"), path.join(appDir, "three.core.js"));
fs.mkdirSync(path.join(appDir, "loaders"));
fs.mkdirSync(path.join(appDir, "utils"));
fs.copyFileSync(path.join(nodeModules, "three/examples/jsm/loaders/GLTFLoader.js"), path.join(appDir, "loaders/GLTFLoader.js"));
for (const u of ["BufferGeometryUtils.js", "SkeletonUtils.js"]) {
  fs.copyFileSync(path.join(nodeModules, "three/examples/jsm/utils", u), path.join(appDir, "utils", u));
}

const items = glbPaths.map((p) => ({
  name: path.basename(p),
  url: "data:model/gltf-binary;base64," + fs.readFileSync(p).toString("base64"),
}));
const cols = Math.min(3, items.length);
fs.writeFileSync(path.join(appDir, "jobs.js"), `window.__PAYLOAD=${JSON.stringify({ items, cols }).replace(/</g, "\\u003c")};`);
fs.writeFileSync(path.join(appDir, "index.html"), `<!doctype html><meta charset="utf-8"><style>
body{margin:0;background:#111827;font-family:sans-serif}
#grid{display:grid;gap:8px;padding:8px}
.cell{position:relative}
.cell canvas{display:block;background:#334155}
.lbl{position:absolute;left:6px;bottom:6px;color:#e5e7eb;font-size:13px;background:#0008;padding:2px 6px;border-radius:4px}
.err{color:#f87171;font-size:13px;padding:8px}
</style>
<div id="grid"></div>
<script src="./jobs.js"></script>
<script type="importmap">{"imports":{"three":"./three.module.js"}}</script>
<script type="module">
import * as THREE from "three";
import { GLTFLoader } from "./loaders/GLTFLoader.js";
const { items, cols } = window.__PAYLOAD;
const grid = document.getElementById("grid");
grid.style.gridTemplateColumns = "repeat(" + cols + ", 560px)";
const loader = new GLTFLoader();
let pending = items.length;
for (const item of items) {
  const cell = document.createElement("div");
  cell.className = "cell";
  grid.appendChild(cell);
  const lbl = document.createElement("div");
  lbl.className = "lbl"; lbl.textContent = item.name; cell.appendChild(lbl);
  try {
    const gltf = await loader.loadAsync(item.url);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#334155");
    scene.add(new THREE.HemisphereLight(0xffffff, 0x64748b, 1.2));
    const d = new THREE.DirectionalLight(0xffffff, 2.0); d.position.set(4, 6, 3); scene.add(d);
    const fill = new THREE.DirectionalLight(0xbfd4ff, 0.7); fill.position.set(-4, 3, -4); scene.add(fill);
    const model = gltf.scene;
    scene.add(model);
    model.traverse((o) => { if (o.isSkinnedMesh) o.frustumCulled = false; });
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const radius = Math.max(size.x, size.y, size.z) / 2 || 1;
    const cam = new THREE.PerspectiveCamera(40, 560 / 420, radius / 100, radius * 20);
    const dir = new THREE.Vector3(0.9, 0.55, 1).normalize();
    cam.position.copy(center).addScaledVector(dir, radius * 2.4);
    cam.lookAt(center);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(560, 420); renderer.setPixelRatio(1);
    cell.insertBefore(renderer.domElement, lbl);
    renderer.render(scene, cam);
    let tris = 0;
    model.traverse((n) => { if (n.isMesh && n.geometry) tris += (n.geometry.index ? n.geometry.index.count : n.geometry.attributes.position.count) / 3; });
    lbl.textContent = item.name + "  tris=" + Math.round(tris);
    renderer.dispose();
  } catch (err) {
    const e = document.createElement("div");
    e.className = "err"; e.textContent = item.name + " FAIL " + String(err && err.message || err).slice(0, 100);
    cell.appendChild(e);
  }
  if (--pending === 0) window.__DONE = true;
}
</script>`);

const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript" };
const server = http.createServer((req, res) => {
  const p = path.join(appDir, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!p.startsWith(appDir) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": MIME[path.extname(p)] ?? "application/octet-stream" });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
try {
  const page = await browser.newPage({ viewport: { width: 1800, height: 1100 } });
  page.on("console", (m) => console.error("[console]", m.type(), m.text()));
  page.on("pageerror", (e) => console.error("[pageerror]", e.message));
  page.on("response", (r) => { if (r.status() >= 400) console.error("[http]", r.status(), r.url()); });
  await page.goto(base + "/index.html");
  await page.waitForFunction(() => window.__DONE === true, null, { timeout: 120000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: outPng, fullPage: true });
  console.log("saved", outPng);
} finally {
  await browser.close();
  server.close();
  fs.rmSync(appDir, { recursive: true, force: true });
}
