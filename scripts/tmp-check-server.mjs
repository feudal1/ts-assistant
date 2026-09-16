/**
 * Check if the dev server is running and serving the app correctly.
 */
import { chromium } from "playwright";
import * as fs from "node:fs";

const snapshotPath = "E:/code/code/scripts/tmp-feudal3d-assembly.json";
const snapshot = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });

const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => { errors.push("PAGEERROR: " + (e.message || String(e))); });

// Check if the page loads at all
await page.goto("http://localhost:5173/", { waitUntil: "networkidle" });
await page.waitForTimeout(2000);

const rootInfo = await page.evaluate(() => {
  const root = document.getElementById("root");
  if (!root) return { error: "no root element" };
  
  return {
    rootChildren: root.children.length,
    rootHTML: root.innerHTML.substring(0, 200),
    bodyHTML: document.body.innerHTML.substring(0, 200),
    title: document.title,
  };
});

console.log("Root info:", JSON.stringify(rootInfo, null, 2));
console.log("Console errors:", errors.slice(0, 10));

// Check if the app has loaded React
const reactInfo = await page.evaluate(() => {
  const root = document.getElementById("root");
  if (!root) return {};
  
  const fiberKey = Object.keys(root).find(k => k.startsWith("__react"));
  return {
    hasReactFiber: !!fiberKey,
    fiberKey,
    rootKeys: Object.keys(root).slice(0, 10),
  };
});

console.log("React info:", JSON.stringify(reactInfo, null, 2));

await browser.close();