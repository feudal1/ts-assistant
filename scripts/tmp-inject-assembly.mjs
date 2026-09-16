/**
 * Check Feudal3D page state and inject assembly snapshot.
 */
import { chromium } from "playwright";
import * as fs from "node:fs";

const snapshotPath = "E:/code/code/scripts/tmp-feudal3d-assembly.json";
const snapshot = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();

const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push("PAGEERROR: " + e.message));

// Inject snapshot into IndexedDB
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
await page.waitForTimeout(4000);

console.log("=== Page loaded ===");
console.log("Canvas count:", await page.locator("canvas").count());

// List all buttons
const btns = await page.locator("button").all();
console.log("Button count:", btns.length);
for (const b of btns) {
  const t = await b.textContent();
  console.log("  Button:", t?.trim().substring(0, 50));
}

// Click "装配" button
let clicked = false;
for (const b of btns) {
  const t = (await b.textContent())?.trim();
  if (t === "装配") {
    await b.click();
    clicked = true;
    console.log("=== Clicked 装配 ===");
    break;
  }
}

if (!clicked) {
  console.log("ERROR: 装配 button not found");
}

await page.waitForTimeout(5000);

// Check assembly page state
const bodyText = await page.textContent("body") || "";
console.log("Body text (first 1000 chars):", bodyText.substring(0, 1000));

// Check for canvas in assembly
console.log("Canvas count after assembly:", await page.locator("canvas").count());

// Check status messages
const allText = bodyText;
console.log("Has '已恢复':", allText.includes("已恢复"));
console.log("Has '读取当前':", allText.includes("读取当前"));
console.log("Has '组件':", allText.includes("组件"));
console.log("Has '配合':", allText.includes("配合"));

// Console errors
console.log("Console errors:", errors.slice(0, 10));

await page.screenshot({ path: "E:/code/code/scripts/tmp-feudal3d-preview.png", fullPage: true });
console.log("Screenshot saved");

await browser.close();