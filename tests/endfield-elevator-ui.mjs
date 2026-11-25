// 电梯：种两台叠放电梯（0 层 + 24 层）→ 落在上层 → PgDn 降到地面 → PgUp 升回邻层
// 跑法：node tests/endfield-elevator-ui.mjs
import { chromium } from "playwright";

const API = "http://localhost:8787";
const URL = "http://localhost:5173/?initialTab=endfield";
const shot = (page, n) => page.screenshot({ path: `_tmp_elevator_${n}.png` });
const ok = (c, m) => { console.log(`${c ? "PASS" : "FAIL"} ${m}`); if (!c) process.exitCode = 1; };

const liftRow = (posY) => ({
  name: "电梯", source: "eng", key: "eng-elevator",
  position: [200, 200], rotY: 0, posY,
  ramp: { yaw: 0, halfLen: 7.55, halfWid: 7.55, h0: 1.5, h1: 1.5 },
});
const liftYs = (page) => page.evaluate(
  () => (window.__endfieldPlaced ?? []).filter((i) => i.key === "eng-elevator" && Math.hypot(i.position[0] - 200, i.position[1] - 200) < 5).map((i) => Math.round(i.posY ?? 0)).sort((a, b) => a - b),
);
// 等人物 y 两次采样稳定（落定），返回最终 y
const settleY = async (page, ms = 3000) => {
  let prev = -1e9;
  for (let i = 0; i < 40; i++) {
    const y = await page.evaluate(() => window.__endfieldMesh.position.y);
    if (Math.abs(y - prev) < 0.01) return y;
    prev = y;
    await page.waitForTimeout(ms / 10);
  }
  return prev;
};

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
await putView({ ...backup, placed: [...(backup.placed ?? []), liftRow(0), liftRow(24), { ...liftRow(0), position: [240, 240], liftH: 48 }, { ...liftRow(0), position: [280, 200] }] });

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

  // 等 (200,200) 两台轿厢的网格也注册进支撑表（数据恢复≠网格就绪，早传会掉穿）
  await page.waitForFunction(
    () => {
      const map = window.__endfieldMeshMap;
      return (window.__endfieldPlaced ?? []).filter((i) => i.key === "eng-elevator" && Math.hypot(i.position[0] - 200, i.position[1] - 200) < 5).every((i) => map?.get(i.id));
    },
    null, { timeout: 15000 },
  );
  // 站进井道底层台面（posY 0 那台，台面 ≈1.5）——上面盖着 24 层的轿厢
  await page.evaluate(() => window.__endfieldMesh.position.set(200, 3, 200));
  const y0 = await settleY(page, 5000);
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

  // 拉高电梯（liftH=48）：恢复出的网格包围盒要 ≈48 高
  const tall = await page.evaluate(() => {
    const it = (window.__endfieldPlaced ?? []).find((i) => i.key === "eng-elevator" && i.liftH === 48);
    const m = it && window.__endfieldMeshMap?.get(it.id);
    if (!m) return null;
    const box = { min: { y: Infinity }, max: { y: -Infinity } };
    m.traverse((o) => {
      if (!o.geometry) return;
      o.geometry.computeBoundingBox();
      const bb = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld);
      box.min.y = Math.min(box.min.y, bb.min.y);
      box.max.y = Math.max(box.max.y, bb.max.y);
    });
    return +(box.max.y - box.min.y).toFixed(1);
  });
  ok(tall !== null && tall > 44, `liftH=48 拉高电梯恢复：包围盒高 ${tall}（预期≈49.5）`);

  // 单台电梯（280,200 孤立一台）：PgUp 也要能上一层（+24），再 PgDn 回落地面
  await page.waitForFunction(
    () => {
      const it = (window.__endfieldPlaced ?? []).find((i) => i.key === "eng-elevator" && Math.hypot(i.position[0] - 280, i.position[1] - 200) < 5);
      return it && window.__endfieldMeshMap?.get(it.id);
    },
    null, { timeout: 15000 },
  );
  await page.evaluate(() => window.__endfieldMesh.position.set(280, 3, 200));
  const ys0 = await settleY(page, 4000);
  ok(ys0 > 0.8 && ys0 < 3, `站上单台轿厢 y=${ys0.toFixed(2)}`);
  await page.keyboard.down("PageUp");
  await page.waitForFunction(() => {
    const it = (window.__endfieldPlaced ?? []).find((i) => i.key === "eng-elevator" && Math.hypot(i.position[0] - 280, i.position[1] - 200) < 5);
    const m = it && window.__endfieldMeshMap?.get(it.id);
    return m && m.position.y >= 22; // 等轿厢到位再松键（人 y 比台面先达标，提前松会停在半层）
  }, null, { timeout: 30000 }).catch(() => {});
  await page.keyboard.up("PageUp");
  await page.waitForTimeout(600);
  const solo = await page.evaluate(
    () => (window.__endfieldPlaced ?? []).filter((i) => i.key === "eng-elevator" && Math.hypot(i.position[0] - 280, i.position[1] - 200) < 5).map((i) => Math.round(i.posY ?? 0)),
  );
  const ys1x = await page.evaluate(() => window.__endfieldMesh.position.y);
  ok(solo.length === 1 && solo[0] >= 20, `单台电梯上一层：posY=${JSON.stringify(solo)}（预期≈24）`);
  ok(ys1x > 20, `人跟到一层高：y=${ys1x.toFixed(2)}`);
  await shot(page, "solo-up");

  // 拉绳：人下来站到井道旁，PgDn 把悬空的单台轿厢拉回地面
  const ropeVis = await page.evaluate(() => {
    const it = (window.__endfieldPlaced ?? []).find((i) => i.key === "eng-elevator" && Math.hypot(i.position[0] - 280, i.position[1] - 200) < 5);
    const m = it && window.__endfieldMeshMap?.get(it.id);
    let vis = null;
    m?.traverse((o) => { if (o.geometry?.type === "CylinderGeometry") vis = o.visible; });
    return vis;
  });
  ok(ropeVis === true, `悬空电梯拉绳可见：${ropeVis}`);
  await page.evaluate(() => window.__endfieldMesh.position.set(294, 1, 200)); // 井道旁 14 内
  await page.waitForTimeout(700);
  await page.keyboard.down("PageDown");
  await page.waitForFunction(() => {
    const it = (window.__endfieldPlaced ?? []).find((i) => i.key === "eng-elevator" && Math.hypot(i.position[0] - 280, i.position[1] - 200) < 5);
    const m = it && window.__endfieldMeshMap?.get(it.id);
    return m && m.position.y < 2;
  }, null, { timeout: 30000 }).catch(() => {});
  await page.keyboard.up("PageDown");
  await page.waitForTimeout(600);
  const pulled = await page.evaluate(
    () => (window.__endfieldPlaced ?? []).filter((i) => i.key === "eng-elevator" && Math.hypot(i.position[0] - 280, i.position[1] - 200) < 5).map((i) => Math.round(i.posY ?? 0)),
  );
  ok(pulled.length === 1 && pulled[0] < 3, `拉绳降下：posY=${JSON.stringify(pulled)}（预期≈0）`);

  console.log("DONE");
} finally {
  await browser.close();
  await putView(backup); // 还原用户存档
}
