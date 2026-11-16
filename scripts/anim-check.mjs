// 动画 GLB 检查：加载 → 逐 clip 播 0/25/50/75% → 侧面截图 + 骨架图。
// 用法：node scripts/anim-check.mjs <glb> <outPrefix> [clip名过滤子串]
// 常配 scripts/retarget-motion.mjs 的输出做验收。
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const [glbPath, outPrefix, clipFilter] = process.argv.slice(2);
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const nodeModules = path.join(scriptDir, "..", "node_modules");
const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "anim-"));
fs.copyFileSync(glbPath, path.join(appDir, "m.glb"));

fs.writeFileSync(path.join(appDir, "index.html"), `<!doctype html><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"/nm/three/build/three.module.js"}}</script>
<script type="module">
import * as THREE from "three";
import { GLTFLoader } from "/nm/three/examples/jsm/loaders/GLTFLoader.js";
window.addEventListener("unhandledrejection", (e) => { window.__ERR = String(e.reason?.stack ?? e.reason); });
const gltf = await new GLTFLoader().loadAsync("/m.glb").catch((e) => { window.__ERR = String(e?.stack ?? e); throw e; });
const root = gltf.scene;
console.log("clips:", gltf.animations.map(c => c.name + "@" + c.duration.toFixed(2) + "s/" + c.tracks.length + "tr").join(" | "));
const scene = new THREE.Scene(); scene.background = new THREE.Color("#e8ecf1");
scene.add(new THREE.HemisphereLight(0xf7f8fb, 0x6a7264, 0.8));
const d = new THREE.DirectionalLight(0xfff4e4, 1.6); d.position.set(3, 6, 5); scene.add(d);
scene.add(root);
root.traverse(o => { if (o.isSkinnedMesh) o.frustumCulled = false; });
root.updateMatrixWorld(true);
const box = new THREE.Box3().setFromObject(root);
const size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(700, 700); document.body.appendChild(renderer.domElement);
const cam = new THREE.PerspectiveCamera(40, 1, 0.01, 100);
const mixer = new THREE.AnimationMixer(root);
const helper = new THREE.SkeletonHelper(root); helper.visible = false; scene.add(helper);
const results = {};
const wanted = gltf.animations.filter(c => !${JSON.stringify(clipFilter ?? "")} || c.name.includes(${JSON.stringify(clipFilter ?? "")}));
for (const clip of wanted.slice(0, 4)) {
  mixer.stopAllAction();
  mixer.clipAction(clip).reset().play();
  for (const t of [0, 0.25, 0.5, 0.75].map(f => clip.duration * f)) {
    mixer.setTime(t);
    root.updateMatrixWorld(true);
    // 蒙皮顶点在 shader 里跟骨骼走，geometry 包围盒永远是绑定姿势——跳舞这种带
    // 舞台位移的动作会把模型甩出按绑定盒摆的相机。骨骼世界位置的并集才是真姿态范围。
    const b2 = new THREE.Box3();
    let boneCount = 0;
    const bv = new THREE.Vector3();
    root.traverse(o => { if (o.isBone) { b2.expandByPoint(o.getWorldPosition(bv)); boneCount++; } });
    if (boneCount < 2) b2.setFromObject(root);
    const mid = b2.getCenter(new THREE.Vector3()), s = b2.getSize(new THREE.Vector3());
    cam.position.set(mid.x + Math.max(s.x, s.y, s.z) * 1.9, mid.y + s.y * 0.12, mid.z);
    cam.lookAt(mid);
    renderer.render(scene, cam);
    results[clip.name + "@" + t.toFixed(2)] = renderer.domElement.toDataURL("image/png");
    if (t === clip.duration * 0.5) {
      helper.visible = true; root.visible = false;
      renderer.render(scene, cam);
      results[clip.name + "-skel"] = renderer.domElement.toDataURL("image/png");
      helper.visible = false; root.visible = true;
    }
  }
}
window.__RESULT = JSON.stringify(results); window.__DONE = true;
</script>`);

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const p = url === "/m.glb" ? path.join(appDir, "m.glb")
    : url === "/index.html" || url === "/" ? path.join(appDir, "index.html")
    : path.join(nodeModules, url.replace(/^\/nm\//, ""));
  if (!fs.existsSync(p)) { console.error("[404]", url); res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": { ".html": "text/html", ".js": "text/javascript" }[path.extname(p)] ?? "application/octet-stream" });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 720, height: 720 } });
  page.on("console", (m) => console.error("[page]", m.text()));
  page.on("pageerror", (e) => console.error("[pageerror]", e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await page.waitForFunction(() => window.__DONE === true || window.__ERR, null, { timeout: 120000 });
  const err = await page.evaluate(() => window.__ERR);
  if (err) { console.error("[page-error]", err); process.exit(1); }
  const results = JSON.parse(await page.evaluate(() => window.__RESULT));
  for (const [name, dataUrl] of Object.entries(results)) {
    const f = `${outPrefix}-${name.replace(/[^\w一-鿿·@.-]+/g, "_")}.png`;
    fs.writeFileSync(f, Buffer.from(String(dataUrl).split(",")[1], "base64"));
    console.log("saved", f);
  }
} finally {
  await browser.close(); server.close();
  fs.rmSync(appDir, { recursive: true, force: true });
}
