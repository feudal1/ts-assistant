// 主页「学园偶像大师加速」按钮自验：打本地 5173（需要 chat-proxy 8787 在跑）。
// 为避免弹「选游戏主程序」对话框卡住，测试期间临时把 tools/game-accel/game-path.txt
// 指向 whoami.exe（跑完即删，不会覆盖用户已记住的真实路径）。
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const origin = process.env.ORIGIN || "http://localhost:5173";
const batDir = process.env.GAKUMAS_ACCEL_DIR || path.resolve(process.cwd(), "..", "tools", "game-accel");
const gamePathFile = path.join(batDir, "game-path.txt");
const hadGamePath = existsSync(gamePathFile);
const previous = hadGamePath ? readFileSync(gamePathFile, "utf8") : "";
if (!hadGamePath) writeFileSync(gamePathFile, "C:\\Windows\\System32\\whoami.exe", "utf8");

const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));

try {
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  const btn = page.locator("button.menu-home-item", { hasText: "学园偶像大师加速" });
  await btn.first().waitFor({ timeout: 20000 });
  await btn.first().click();

  const note = page.locator(".menu-home-link-note, .menu-home-link-error");
  await note.first().waitFor({ timeout: 30000 });
  const text = (await note.first().innerText()).trim();
  const cls = await note.first().getAttribute("class");
  console.log("note:", text);
  console.log("note class:", cls);
  console.log("page errors:", errors.length ? errors : "none");
  if (!/加速脚本|已启动/.test(text)) throw new Error(`按钮反馈异常：${text}`);
  if (cls && cls.includes("error")) throw new Error(`启动失败：${text}`);
  if (errors.length) throw new Error(`页面报错：${errors.join("; ")}`);
  console.log("OK");
} finally {
  await browser.close();
  if (!hadGamePath) rmSync(gamePathFile, { force: true });
  else writeFileSync(gamePathFile, previous, "utf8");
}
