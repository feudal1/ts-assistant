/**
 * Launch the app with Electron to verify 3D rendering.
 */
import { chromium } from "playwright";
import * as fs from "node:fs";

const snapshotPath = "E:/code/code/scripts/tmp-feudal3d-assembly.json";
const snapshot = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));

const browser = await chromium.launch({
  headless: true,
  args: [
    "--enable-unsafe-swiftshader",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--ignore-gpu-blocklist",
    "--enable-webgl",
    "--enable-3d-apis",
    "--disable-gpu-sandbox",
    "--enable-gpu-rasterization",
    "--ignore-gpu-process-crash",
    "--enable-accelerated-mojom-canvas",
  ],
});
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });

const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => { errors.push("PAGEERROR: " + (e.message || String(e))); });

await page.addInitScript((data) => {
  const req = indexedDB.open("feudal3d-assembly", 1);
  req.onupgradeneeded = () => req.result.createObjectStore("models");
  req.onsuccess = () => {
    const db = req.result;
    const tx = db.transaction("models", "readwrite");
    tx.objectStore("models").put(data, "current");
    tx.oncomplete = () => db.close();
  };
}, snapshot);

await page.goto("http://localhost:5173/?initialTab=feudal3d", { waitUntil: "networkidle" });
await page.waitForTimeout(3000);

const btns = await page.locator("button").all();
for (const b of btns) {
  if ((await b.textContent())?.trim() === "装配") { await b.click(); break; }
}

await page.waitForTimeout(15000);

// Force multiple re-fits
for (let i = 0; i < 5; i++) {
  const allBtns = await page.locator("button").all();
  for (const b of allBtns) {
    if ((await b.textContent())?.trim() === "适应窗口") { await b.click(); break; }
  }
  await page.waitForTimeout(2000);
}

// Check WebGL pixels
const pixelInfo = await page.evaluate(() => {
  const canvases = document.querySelectorAll("canvas");
  const results = [];
  
  for (let i = 0; i < canvases.length; i++) {
    const c = canvases[i];
    const gl = c.getContext("webgl2") || c.getContext("webgl");
    if (!gl) continue;
    
    const info = {
      index: i,
      width: c.width,
      height: c.height,
    };
    
    const buf = new Uint8Array(4);
    const samples = [];
    let hasContent = false;
    let nonTransparentCount = 0;
    
    for (let y = 0; y < c.height; y += 20) {
      for (let x = 0; x < c.width; x += 20) {
        gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        const pixel = Array.from(buf);
        if (pixel[3] > 0) {
          hasContent = true;
          nonTransparentCount++;
          if (samples.length < 20) samples.push({ x, y, pixel });
        }
      }
    }
    
    info.hasContent = hasContent;
    info.nonTransparentCount = nonTransparentCount;
    info.samples = samples;
    results.push(info);
  }
  
  return results;
});

console.log("Pixel info:", JSON.stringify(pixelInfo, null, 2));
console.log("Console errors:", errors.slice(0, 10));

await page.screenshot({ path: "E:/code/code/scripts/tmp-feudal3d-preview.png" });
console.log("Screenshot saved");

await browser.close();