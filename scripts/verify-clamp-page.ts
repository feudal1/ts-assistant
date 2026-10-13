/** 无头浏览器验证：推送快照后 Feudal3D 装配页是否把「快速夹钳」画出来 */
import { readFileSync } from "node:fs";
import { chromium } from "playwright";

const snapshot = readFileSync("C:/my_data/feudal3d_projects/快速夹钳.f3d.json", "utf8");
const push = await fetch("http://127.0.0.1:8787/api/feudal3d-assembly-open", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ snapshot: JSON.parse(snapshot) }),
});
console.log("push:", push.status, (await push.text()).slice(0, 100));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
page.on("console", (m) => { if (m.type() === "error") console.log("[page err]", m.text().slice(0, 160)); });
await page.goto("http://127.0.0.1:5173/?initialTab=feudal3d", { waitUntil: "domcontentloaded", timeout: 60000 });
// 等页面挂载 + 2s 轮询取到快照 + 实体构建渲染
await page.waitForTimeout(12000);
const title = await page.title();
const bodyText = await page.evaluate(() => document.body.innerText.slice(0, 1200));
console.log("title:", title);
console.log("has 快速夹钳:", bodyText.includes("快速夹钳"), "| has 组件:", /组件/.test(bodyText), "| has 实体:", /实体/.test(bodyText));
await page.screenshot({ path: "C:/my_data/feudal3d_projects/app-check.png" });
await browser.close();
console.log("screenshot: C:/my_data/feudal3d_projects/app-check.png");
