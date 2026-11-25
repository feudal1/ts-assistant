// 电梯：种两台叠放电梯（0 层 + 24 层）→ 落在上层 → PgDn 降到地面 → PgUp 升回邻层
// 跑法：node tests/endfield-elevator-ui.mjs
import { chromium } from "playwright";

const API = "http://localhost:8787";
const URL = "http://localhost:5173/?initialTab=endfield";
const shot = (page, n) => page.screenshot({ path: `_tmp_elevator_${n}.png` });
const ok = (c, m) => { console.log(`${c ? "PASS" : "FAIL"} ${m}`); if (!c) process.exitCode = 1; };

const liftRow = (posY) => ({
  name: "电梯", source: "eng", key: "eng-elevator",
  position: [80, 80], rotY: 0, posY,
  ramp: { yaw: 0, halfLen: 7.55, halfWid: 7.55, h0: 1.5, h1: 1.5 },
});
const liftYs = (page) => page.evaluate(
  () => (window.__endfieldPlaced ?? []).filter((i) => i.key === "eng-elevator").map((i) => Math.round(i.posY ?? 0)).sort((a, b) => a - b),
);

async function getView() {
  const r = await fetch(`${API}/api/endfield/view`);
  return r.ok ? r.json() : { placed: [] };
}
async function putView(view) {
  await fetch(`${API}/api/endfield/view`, {
    method: "PUT", headers: { "content-type": "application/json" },
    body: JSON.stringify(view),
  });
}

const backup = await getView();
await putView({ ...backup, placed: [...(backup.placed ?? []), liftRow(0), liftRow(24)] });

const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));

try {
  await page.goto(URL, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__endfieldStage, null, { timeout: 30000 });
  // 等两台电梯恢复出来
  await page.waitForFunction(
    () => (window.__endfieldPlaced ?? []).filter((i) => i.key === "eng-elevator").length >= 2,
    null, { timeout: 30000 },
  );

  // 站进井道底层台面（posY 0 那台，台面 ≈1.5）——上面盖着 24 层的轿厢
  await page.evaluate(() => window.__endfieldMesh.position.set(80, 3, 80));
  await page.waitForFunction(
    () => Math.abs(window.__endfieldMesh.position.y - 1.5) < 1.2,
    null, { timeout: 12000 },
  ).catch(() => {});
  const y0 = await page.evaluate(() => window.__endfieldMesh.position.y);
  ok(y0 > 0.8 && y0 < 3, `站上底层轿厢台面 y=${y0.toFixed(2)}（预期≈1.5）`);
  await shot(page, "board");

  // 按住 PageUp：升向上面那台电梯——上台面进入脚部射线窗口时人自然被接到 25.5，轿厢停在略低处
  await page.keyboard.down("PageUp");
  await page.waitForFunction(
    () => window.__endfieldMesh.position.y > 23,
    null, { timeout: 30000 },
  ).catch(() => {});
  await page.keyboard.up("PageUp");
  await page.waitForTimeout(600);
  const y1 = await page.evaluate(() => window.__endfieldMesh.position.y);
  const ys1 = await liftYs(page);
  ok(y1 > 23, `PgUp 人被接到上层台面：y=${y1.toFixed(2)}（预期≈25.5）`);
  ok(ys1[0] > 15, `底层轿厢升上来了：posY=${JSON.stringify(ys1)}`);
  await shot(page, "top");

  // 按住 PageDown：降回地面（两台同层会轮流下挪，整体沉到 0）
  await page.keyboard.down("PageDown");
  await page.waitForFunction(
    () => window.__endfieldMesh.position.y < 3.5,
    null, { timeout: 60000 },
  ).catch(() => {});
  await page.keyboard.up("PageDown");
  await page.waitForTimeout(600);
  const y2 = await page.evaluate(() => window.__endfieldMesh.position.y);
  const ys2 = await liftYs(page);
  ok(y2 < 3.5, `PgDn 降回地面：y=${y2.toFixed(2)}（预期≈1.5）`);
  ok(ys2[0] < 3, `轿厢落到底：posY=${JSON.stringify(ys2)}`);
  await shot(page, "down");

  console.log("DONE");
} finally {
  await browser.close();
  await putView(backup); // 还原用户存档
}
