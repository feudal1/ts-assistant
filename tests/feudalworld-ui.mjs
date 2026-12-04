/** npm run build:feudalworld, then node tests/feudalworld-ui.mjs [screenshot-directory] */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { dirname, resolve, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { chromium } from "playwright";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "feudalworld", "dist-feudalworld");
const screenshots = resolve(process.argv[2] || join(tmpdir(), "feudalworld-preview"));
await mkdir(screenshots, { recursive: true });
const mime = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".json": "application/json" };
const server = createServer(async (req, res) => {
  const relative = new URL(req.url, "http://localhost").pathname.replace(/^\/game\//, "") || "index.html";
  const file = resolve(root, relative);
  if (!file.startsWith(root + "/") && !file.startsWith(root + "\\")) { res.writeHead(403); res.end(); return; }
  try { res.writeHead(200, { "Content-Type": mime[extname(file)] || "application/octet-stream" });res.end(await readFile(file)); }
  catch { res.writeHead(404);res.end(); }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [], requests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error" && /THREE|WebGL|shader/i.test(message.text())) errors.push(message.text()); });
  page.on("request", (request) => requests.push(request.url()));
  await page.goto(`${origin}/game/`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__feudalWorld?.renderer.info.render.calls > 0);
  await page.screenshot({ path: join(screenshots, "feudalworld-village.png") });
  await page.getByRole("button", { name: "菜单", exact: true }).click();
  await page.getByRole("button", { name: "切换画面风格" }).click();
  await page.waitForFunction(() => window.__feudalWorld.scene.userData.feudalworldLook === "cinematic");
  await page.screenshot({ path: join(screenshots, "feudalworld-cinematic.png") });
  await page.getByRole("button", { name: "切换画面风格" }).click();
  await page.waitForFunction(() => window.__feudalWorld.scene.userData.feudalworldLook === "megascan");
  await page.waitForTimeout(1200); // local Megascans maps stream in, then materials flip
  await page.screenshot({ path: join(screenshots, "feudalworld-megascan.png") });
  const before = await page.evaluate(() => window.__feudalWorld.player.position.toArray());
  await page.keyboard.down("KeyW");await page.waitForTimeout(350);await page.keyboard.up("KeyW");
  const after = await page.evaluate(() => window.__feudalWorld.player.position.toArray());
  assert.ok(Math.hypot(after[0] - before[0], after[2] - before[2]) > 1);
  // Visit the first landmark; advancing the quest is real UI input, not a direct state mutation.
  await page.evaluate(() => {
    const scale = window.__feudalWorld.world.group.scale.x;
    window.__feudalWorld.player.position.set(4 * scale, 0, 23 * scale);
  });
  await page.locator(".fw-prompt").waitFor({ state: "visible" });await page.keyboard.press("KeyE");
  await page.waitForFunction(() => window.__feudalWorld.progress === 1);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__feudalWorld?.progress === 1);
  assert.equal(await page.evaluate(() => window.__feudalWorld.scene.userData.feudalworldLook), "megascan", "look persists after reload");
  // Move through the actual inn doorway, then inspect its room from inside.
  await page.evaluate(() => {
    const scale = window.__feudalWorld.world.group.scale.x;
    window.__feudalWorld.player.position.set(-13 * scale, 0, 10 * scale);
    window.__feudalWorld.orbit.yaw = 0;
  });
  await page.keyboard.down("KeyW");await page.waitForTimeout(1150);await page.keyboard.up("KeyW");
  const inside = await page.evaluate(() => window.__feudalWorld.player.position.z / window.__feudalWorld.world.group.scale.x);
  assert.ok(inside < 8, `player entered the inn, z=${inside}`);
  await page.screenshot({ path: join(screenshots, "feudalworld-inn.png") });
  assert.equal(requests.some((url) => url.includes("/api/")), false, "static game must not need a local API");
  const selfContained = (url) => url.startsWith(origin) || url.startsWith(`blob:${origin}`);
  assert.equal(requests.some((url) => !selfContained(url)), false, `all release assets must be self-contained: ${requests.filter((url) => !selfContained(url)).join(", ")}`);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ movement: { before, after }, innZ: inside, requests: [...new Set(requests)], render: await page.evaluate(() => window.__feudalWorld.renderer.info.render), screenshots }, null, 2));
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await mobile.goto(`${origin}/game/`, { waitUntil: "networkidle" });
  await mobile.waitForFunction(() => window.__feudalWorld?.renderer.info.render.calls > 0);
  await mobile.getByRole("button", { name: "菜单", exact: true }).click();
  await mobile.getByRole("button", { name: "切换画面风格" }).waitFor({ state: "visible" });
  await mobile.getByRole("button", { name: "关闭菜单" }).click();
  const joystick = mobile.locator(".fw-joystick");
  await joystick.waitFor({ state: "visible" });
  const beforeTouch = await mobile.evaluate(() => window.__feudalWorld.player.position.toArray());
  const stickBox = await joystick.boundingBox();
  assert.ok(stickBox, "mobile joystick has a layout box");
  const stickX = stickBox.x + stickBox.width / 2, stickY = stickBox.y + stickBox.height / 2;
  const cdp = await mobile.context().newCDPSession(mobile);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: stickX, y: stickY, id: 1 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: stickX, y: stickY - 34, id: 1 }] });
  await mobile.waitForTimeout(450);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  const afterTouch = await mobile.evaluate(() => window.__feudalWorld.player.position.toArray());
  assert.ok(Math.hypot(afterTouch[0] - beforeTouch[0], afterTouch[2] - beforeTouch[2]) > 1, "virtual joystick moves the player");
  await mobile.screenshot({ path: join(screenshots, "feudalworld-mobile.png") });
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
