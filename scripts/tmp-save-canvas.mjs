/**
 * Save canvas dataURL as PNG and analyze it.
 */
import { chromium } from "playwright";
import * as fs from "node:fs";

const snapshotPath = "E:/code/code/scripts/tmp-feudal3d-assembly.json";
const snapshot = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });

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

// Save each canvas as PNG
const canvasData = await page.evaluate(() => {
  const canvases = document.querySelectorAll("canvas");
  const results = [];
  
  for (let i = 0; i < canvases.length; i++) {
    const c = canvases[i];
    try {
      const dataURL = c.toDataURL("image/png");
      results.push({
        index: i,
        width: c.width,
        height: c.height,
        dataURL: dataURL,
      });
    } catch (e) {
      results.push({ index: i, error: e.message });
    }
  }
  
  return results;
});

for (const c of canvasData) {
  if (c.dataURL) {
    const base64 = c.dataURL.split(",")[1];
    const buf = Buffer.from(base64, "base64");
    const path = `E:/code/code/scripts/tmp-feudal3d-canvas-${c.index}.png`;
    fs.writeFileSync(path, buf);
    console.log(`Canvas ${c.index}: ${c.width}x${c.height}, saved ${buf.length} bytes to ${path}`);
  }
}

// Check if the canvas has any non-background content
const hasContent = await page.evaluate(() => {
  const canvases = document.querySelectorAll("canvas");
  const results = [];
  
  for (let i = 0; i < canvases.length; i++) {
    const c = canvases[i];
    const ctx = c.getContext("2d");
    if (!ctx) {
      results.push({ index: i, error: "no 2d context" });
      continue;
    }
    
    try {
      const data = ctx.getImageData(0, 0, c.width, c.height);
      const pixels = data.data;
      
      let nonTransparent = 0;
      let sampleColors = [];
      
      for (let j = 0; j < pixels.length; j += 4) {
        const a = pixels[j + 3];
        if (a > 0) {
          nonTransparent++;
          if (sampleColors.length < 10) {
            sampleColors.push(`rgb(${pixels[j]},${pixels[j+1]},${pixels[j+2]},${a})`);
          }
        }
      }
      
      results.push({
        index: i,
        width: c.width,
        height: c.height,
        totalPixels: pixels.length / 4,
        nonTransparentPixels: nonTransparent,
        sampleColors,
      });
    } catch (e) {
      results.push({ index: i, error: e.message });
    }
  }
  
  return results;
});

console.log("Canvas content analysis:", JSON.stringify(hasContent, null, 2));

await browser.close();