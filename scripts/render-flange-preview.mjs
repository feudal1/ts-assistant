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
const r = new T.WebGLRenderer({canvas:document.getElementById("c"),antialias:true,preserveDrawingBuffer:true}); r.setClearColor(0xf3f5f8);
const s = new T.Scene(); s.add(new T.HemisphereLight(0xffffff,0x8090a0,1.2)); const d=new T.DirectionalLight(0xffffff,1.6); d.position.set(80,120,60); s.add(d); const d2=new T.DirectionalLight(0xffffff,0.5); d2.position.set(-80,-40,-100); s.add(d2);
const mat = new T.MeshStandardMaterial({color:0x9aa8b8,metalness:0.4,roughness:0.4,flatShading:true});
const obj = new T.Mesh(ng,mat); s.add(obj);
const e = new T.LineSegments(new T.EdgesGeometry(g,25), new T.LineBasicMaterial({color:0x1f2937})); s.add(e);
const cam = new T.PerspectiveCamera(28,1200/900,1,3000); cam.position.set(220,160,200); cam.lookAt(0,8,0);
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
  // smaller thumb via clip/scale
  await page.setViewportSize({ width: 320, height: 240 });
  await page.evaluate(() => {
    const c = document.getElementById("c");
    c.width = 320; c.height = 240;
  });
  // re-render at thumb size - just resize screenshot with sharp if available; else screenshot canvas area
  await page.screenshot({ path: thumbPath, clip: { x: 0, y: 0, width: 320, height: 240 } });
}
await browser.close();
console.log("wrote", outPath, thumbPath || "");
