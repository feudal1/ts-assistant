/** npm run build:feudalworld, then node tests/feudalworld-classroom-ui.mjs [screenshot-directory]
 * Teleports into the teacher's schoolhouse and verifies the Megascans desk/chair sets rendered. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { chromium } from "playwright";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "feudalworld", "dist-feudalworld");
const screenshots = resolve(process.argv[2] || join(tmpdir(), "feudalworld-classroom"));
await mkdir(screenshots, { recursive: true });
const mime = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".json": "application/json" };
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
  // Wait until the classroom anchor is populated.
  await page.waitForFunction(() => {
    const anchor = window.__feudalWorld.world.group.getObjectByName("megascan-classroom");
    return anchor && anchor.children.length >= 6;
  }, null, { timeout: 30000 });
  const shot = await page.evaluate(() => {
    const W = window.__feudalWorld;
    const anchor = W.world.group.getObjectByName("megascan-classroom");
    const p = new anchor.position.constructor(); anchor.getWorldPosition(p);
    // Manual camera inside the room (the orbit camera gets pulled into walls).
    const cam = new W.camera.constructor(60, 1440 / 900, 0.5, 8000);
    cam.position.set(p.x - 30, p.y + 22, p.z - 20);
    cam.lookAt(p.x, p.y + 3, p.z);
    W.renderer.render(W.scene, cam);
    const url = W.renderer.domElement.toDataURL("image/png");
    const home = W.world.group.userData.feudalworldResidentHomes.find((h) => h.id === "teacher");
    return { home, children: anchor.children.length, url };
  });
  await writeFile(join(screenshots, "feudalworld-classroom.png"), Buffer.from(shot.url.split(",")[1], "base64"));
  assert.ok(shot.children >= 6, `expected >=6 furniture instances, got ${shot.children}`);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ info: { home: shot.home, children: shot.children }, screenshots }, null, 2));
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
