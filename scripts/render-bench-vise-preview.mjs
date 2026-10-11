import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
const meshPath = process.argv[2];
const outPath = process.argv[3];
const thumbPath = process.argv[4];
const mesh = fs.readFileSync(meshPath, "utf8");
const html = `<!doctype html><html><body style="margin:0;background:#f3f5f8"><canvas id=c width=1200 height=900></canvas>
<script type="module">
const T = await import("http://render.local/three/three.module.js");
const m = window.__mesh;
const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(m.positions,3)); g.setIndex(m.indices);
const ng = g.toNonIndexed(); ng.computeVertexNormals();
g.computeBoundingBox();
const box = g.boundingBox;
const center = new T.Vector3(); box.getCenter(center);
const size = new T.Vector3(); box.getSize(size);
const r = new T.WebGLRenderer({canvas:document.getElementById("c"),antialias:true,preserveDrawingBuffer:true}); r.setClearColor(0xf3f5f8);
const s = new T.Scene(); s.add(new T.HemisphereLight(0xffffff,0x8090a0,1.15));
const d=new T.DirectionalLight(0xffffff,1.5); d.position.set(120,180,100); s.add(d);
const d2=new T.DirectionalLight(0xdbe7ff,0.55); d2.position.set(-100,-30,40); s.add(d2);
const mat = new T.MeshStandardMaterial({color:0xa8b4c2,metalness:0.38,roughness:0.42});
const obj = new T.Mesh(ng,mat); s.add(obj);
const e = new T.LineSegments(new T.EdgesGeometry(g,28), new T.LineBasicMaterial({color:0x1f2937})); s.add(e);
const radius = Math.max(size.x, size.y, size.z) * 1.35;
const cam = new T.PerspectiveCamera(30, 1200/900, 1, 5000);
cam.position.set(center.x + radius * 0.95, center.y + radius * 0.55, center.z + radius * 0.85);
cam.lookAt(center);
r.render(s,cam); window.__done = true;
</script></body></html>`;
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
page.on("pageerror", (e) => console.log("[pageerror]", e.message));
await page.addInitScript(({ mesh }) => { window.__mesh = JSON.parse(mesh); }, { mesh });
await page.route("http://render.local/**", async (route) => {
  const u = new URL(route.request().url());
  if (u.pathname.startsWith("/three/")) return route.fulfill({ contentType: "text/javascript", body: fs.readFileSync(path.resolve("node_modules/three/build", u.pathname.slice(7))) });
  return route.fulfill({ contentType: "text/html", body: html });
});
await page.goto("http://render.local/");
await page.waitForFunction(() => window.__done === true, null, { timeout: 60000 });
await page.screenshot({ path: outPath });
if (thumbPath) {
  const sharp = (await import("sharp")).default;
  await sharp(outPath).resize(320, 240, { fit: "cover" }).png().toFile(thumbPath);
}
await browser.close();
console.log("wrote", outPath, thumbPath || "");
