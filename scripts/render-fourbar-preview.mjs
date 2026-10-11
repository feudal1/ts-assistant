// 无头渲染四杆网格 → PNG（playwright + 系统 Chrome + three）
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
const [meshPath, outPath, wArg, hArg] = process.argv.slice(2);
const W = Number(wArg || 1200), H = Number(hArg || 900);
const mesh = fs.readFileSync(meshPath, "utf8");
const html = `<!doctype html><html><body style="margin:0;background:#f3f5f8"><canvas id=c width=${W} height=${H}></canvas>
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
const d=new T.DirectionalLight(0xffffff,1.45); d.position.set(80,140,90); s.add(d);
const d2=new T.DirectionalLight(0xdbe7ff,0.55); d2.position.set(-90,-40,30); s.add(d2);
const mat = new T.MeshStandardMaterial({color:0xb8c4d2,metalness:0.35,roughness:0.45});
const obj = new T.Mesh(ng,mat); s.add(obj);
const e = new T.LineSegments(new T.EdgesGeometry(g,28), new T.LineBasicMaterial({color:0x1f2937})); s.add(e);
const radius = Math.max(size.x, size.y, size.z) * 1.55;
const cam = new T.PerspectiveCamera(32, ${W}/${H}, 1, 4000);
cam.position.set(center.x + radius * 0.85, center.y - radius * 0.55, center.z + radius * 0.72);
cam.lookAt(center);
r.render(s,cam); window.__done = true;
</script></body></html>`;
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.on("console", (m) => console.log("[page]", m.text()));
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
await browser.close();
console.log("wrote", outPath);
