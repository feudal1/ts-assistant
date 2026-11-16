// GLB walkability analysis via Playwright: raycast floor/ceiling grid, dump JSON.
// usage: node scripts/tmp-glb-analyze.mjs <jobs.json>
// jobs.json: [{name, file, scale:[sx,sy,sz], translate:[x,y,z]}]
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const jobsPath = process.argv[2];
const jobs = JSON.parse(fs.readFileSync(jobsPath, "utf8"));
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const nodeModules = path.join(scriptDir, "..", "node_modules");

const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "glb-analyze-"));
fs.copyFileSync(path.join(nodeModules, "three/build/three.module.js"), path.join(appDir, "three.module.js"));
fs.copyFileSync(path.join(nodeModules, "three/build/three.core.js"), path.join(appDir, "three.core.js"));
fs.mkdirSync(path.join(appDir, "loaders"));
fs.mkdirSync(path.join(appDir, "utils"));
fs.copyFileSync(path.join(nodeModules, "three/examples/jsm/loaders/GLTFLoader.js"), path.join(appDir, "loaders/GLTFLoader.js"));
for (const u of ["BufferGeometryUtils.js", "SkeletonUtils.js"]) {
  fs.copyFileSync(path.join(nodeModules, "three/examples/jsm/utils", u), path.join(appDir, "utils", u));
}
for (const j of jobs) {
  const dest = path.join(appDir, path.basename(j.file));
  if (!fs.existsSync(dest)) fs.copyFileSync(j.file, dest);
}

fs.writeFileSync(path.join(appDir, "index.html"), `<!doctype html><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"./three.module.js"}}</script>
<script type="module">
import * as THREE from "three";
import { GLTFLoader } from "./loaders/GLTFLoader.js";
const jobs = ${JSON.stringify(jobs).replace(/</g, "\\u003c")};
const loader = new GLTFLoader();
const out = {};
for (const job of jobs) {
  try {
    const gltf = await loader.loadAsync("./" + job.name + "");
    const scene = new THREE.Scene();
    const model = gltf.scene;
    model.scale.set(...job.scale);
    model.position.set(...job.translate);
    scene.add(model);
    model.traverse((o) => { if (o.isSkinnedMesh) o.frustumCulled = false; });
    scene.updateMatrixWorld(true);
    const meshes = [];
    model.traverse((n) => { if (n.isMesh) meshes.push(n); });
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const ray = new THREE.Raycaster();
    const N = 48;
    const cells = [];
    let floorHits = 0;
    const floorYs = [];
    for (let iz = 0; iz < N; iz++) {
      for (let ix = 0; ix < N; ix++) {
        const x = box.min.x + (ix + 0.5) / N * size.x;
        const z = box.min.z + (iz + 0.5) / N * size.z;
        ray.set(new THREE.Vector3(x, box.max.y + 50, z), new THREE.Vector3(0, -1, 0));
        ray.far = size.y + 100;
        const hits = ray.intersectObjects(meshes, false);
        if (hits.length && hits[0].distance < size.y + 90) {
          const fy = hits[0].point.y;
          floorHits++;
          floorYs.push(fy);
          // ceiling: ray up from floor+0.3
          ray.set(new THREE.Vector3(x, fy + 0.3, z), new THREE.Vector3(0, 1, 0));
          ray.far = size.y + 100;
          const up = ray.intersectObjects(meshes, false);
          const cy = up.length ? up[0].point.y : null;
          cells.push({ x: +x.toFixed(2), z: +z.toFixed(2), fy: +fy.toFixed(2), cy: cy == null ? null : +cy.toFixed(2) });
        } else {
          cells.push({ x: +x.toFixed(2), z: +z.toFixed(2), fy: null, cy: null });
        }
      }
    }
    floorYs.sort((a, b) => a - b);
    const hist = {};
    for (const y of floorYs) { const k = Math.round(y * 2) / 2; hist[k] = (hist[k] || 0) + 1; }
    const topHist = Object.entries(hist).sort((a, b) => b[1] - a[1]).slice(0, 6)
      .map(([y, c]) => y + ":" + c).join(" ");
    // center column profile: floor height along z at center x
    const cx = center.x;
    const profile = [];
    for (let iz = 0; iz < N; iz += 4) {
      const z = box.min.z + (iz + 0.5) / N * size.z;
      ray.set(new THREE.Vector3(cx, box.max.y + 50, z), new THREE.Vector3(0, -1, 0));
      ray.far = size.y + 100;
      const hits = ray.intersectObjects(meshes, false);
      profile.push(hits.length ? +hits[0].point.y.toFixed(2) : null);
    }
    // wall distances at chest height (1.6 above median floor) from center, 8 dirs
    const medFloor = floorYs.length ? floorYs[Math.floor(floorYs.length / 2)] : 0;
    const chest = medFloor + 1.6;
    const walls = [];
    for (let a = 0; a < 8; a++) {
      const ang = a / 8 * Math.PI * 2;
      const dir = new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang));
      ray.set(new THREE.Vector3(center.x, chest, center.z), dir);
      ray.far = Math.max(size.x, size.z);
      const hits = ray.intersectObjects(meshes, false);
      walls.push(hits.length ? +hits[0].distance.toFixed(1) : null);
    }
    out[job.name] = {
      tris: (() => { let t = 0; model.traverse((n) => { if (n.isMesh && n.geometry) t += (n.geometry.index ? n.geometry.index.count : n.geometry.attributes.position.count) / 3; }); return Math.round(t); })(),
      meshes: meshes.length,
      bbox: { min: box.min.toArray().map((v) => +v.toFixed(2)), max: box.max.toArray().map((v) => +v.toFixed(2)), size: size.toArray().map((v) => +v.toFixed(2)) },
      floorCoverage: +(floorHits / (N * N)).toFixed(3),
      floorY: { min: floorYs.length ? +floorYs[0].toFixed(2) : null, med: medFloor ? +medFloor.toFixed(2) : null, max: floorYs.length ? +floorYs[floorYs.length - 1].toFixed(2) : null },
      floorHist: topHist,
      centerProfile: profile,
      chestWalls: walls,
      cells,
    };
  } catch (err) {
    out[job.name] = { error: String(err && err.message || err) };
  }
}
window.__RESULT = JSON.stringify(out);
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
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.error("[pageerror]", e.message));
  await page.goto(base + "/index.html");
  await page.waitForFunction(() => window.__DONE === true, null, { timeout: 300000 });
  const result = await page.evaluate(() => window.__RESULT);
  console.log(result);
} finally {
  await browser.close();
  server.close();
  fs.rmSync(appDir, { recursive: true, force: true });
}
