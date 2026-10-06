// 无头渲染 build-wangjing-ljt0101 生成的网格 → PNG（playwright + 系统 Chrome + three）
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
const [meshPath, outPath] = process.argv.slice(2);
const mesh = fs.readFileSync(meshPath, "utf8");
const html = `<!doctype html><html><body style="margin:0;background:#f3f5f8"><canvas id=c width=1200 height=900></canvas>
<script type="module">
const T = await import("http://render.local/three/three.module.js");
const m = window.__mesh;
const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(m.positions,3)); g.setIndex(m.indices);
const ng = g.toNonIndexed(); ng.computeVertexNormals();
const r = new T.WebGLRenderer({canvas:document.getElementById("c"),antialias:true,preserveDrawingBuffer:true}); r.setClearColor(0xf3f5f8);
const s = new T.Scene(); s.add(new T.HemisphereLight(0xffffff,0x8090a0,1.2)); const d=new T.DirectionalLight(0xffffff,1.6); d.position.set(60,90,40); s.add(d); const d2=new T.DirectionalLight(0xffffff,0.5); d2.position.set(-60,-30,-80); s.add(d2);
const mat = new T.MeshStandardMaterial({color:0xb8c4d2,metalness:0.35,roughness:0.45,flatShading:true});
const obj = new T.Mesh(ng,mat); s.add(obj);
const e = new T.LineSegments(new T.EdgesGeometry(g,30), new T.LineBasicMaterial({color:0x1f2937})); s.add(e);
const cam = new T.PerspectiveCamera(30,1200/900,1,2000); cam.position.set(95,95,120); cam.lookAt(0,12.5,0);
r.render(s,cam); window.__done = true;
</script></body></html>`;
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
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
