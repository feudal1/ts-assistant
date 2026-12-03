/** npm run build:feudalworld, then node tests/feudalworld-car-ui.mjs [screenshot.png] */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { dirname, resolve, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { chromium } from "playwright";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "feudalworld", "dist-feudalworld");
const screenshots = resolve(process.argv[2] || join(tmpdir(), "feudalworld-car"));
await mkdir(screenshots, { recursive: true });
const mime = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".json": "application/json", ".glb": "model/gltf-binary" };
const server = createServer(async (req, res) => {
  const relative = new URL(req.url, "http://localhost").pathname.replace(/^\/game\//, "") || "index.html";
  const file = resolve(root, relative);
  if (!file.startsWith(root + "/") && !file.startsWith(root + "\\")) { res.writeHead(403); res.end(); return; }
  try { res.writeHead(200, { "Content-Type": mime[extname(file)] || "application/octet-stream" }); res.end(await readFile(file)); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/game/`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__feudalWorld?.renderer.info.render.calls > 0);
  // The GLB loads asynchronously after the world appears.
  await page.waitForFunction(() => Boolean(window.__feudalWorld.car), null, { timeout: 30000 });
  const carPos = await page.evaluate(() => window.__feudalWorld.car.position.toArray());
  assert.ok(carPos[2] > 36 * 12.5, `car parked on the country road, z=${carPos[2]}`);
  // Stand next to the car and drive it away with W.
  await page.evaluate(() => {
    const car = window.__feudalWorld.car.position;
    window.__feudalWorld.player.position.set(car.x + 8, car.y, car.z);
  });
  await page.waitForTimeout(300);
  await page.keyboard.press("KeyR");
  await page.waitForFunction(() => window.__feudalWorld.driving === true, null, { timeout: 5000 });
  const before = await page.evaluate(() => window.__feudalWorld.car.position.toArray());
  await page.keyboard.down("KeyW"); await page.waitForTimeout(1600); await page.keyboard.up("KeyW");
  const after = await page.evaluate(() => ({ car: window.__feudalWorld.car.position.toArray(), speed: window.__feudalWorld.driving }));
  const moved = Math.hypot(after.car[0] - before[0], after.car[2] - before[2]);
  assert.ok(moved > 100, `car drove ${moved} world units`);
  await page.screenshot({ path: join(screenshots, "feudalworld-driving.png") });
  await page.keyboard.press("KeyR");
  await page.waitForFunction(() => window.__feudalWorld.driving === false, null, { timeout: 5000 });
  assert.equal(await page.evaluate(() => window.__feudalWorld.player.visible), true, "rider visible after exit");
  assert.deepEqual(errors, []);
  console.log("Car: load, enter, drive, exit OK", JSON.stringify({ carPos, moved }));
} finally { await browser.close(); server.close(); }
