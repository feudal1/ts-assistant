/** 木平台「修改长宽」：
 * 1) 种一块 boardW=64/boardL=24 的平台 → 恢复后包围盒 ≈64×24
 * 2) 对象菜单出现「修改长宽」→ 进 size 阶段 → 加长 +4 → boardL 变 28，几何跟着变
 * 3) PUT 存档里 boardW/boardL 不丢
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => {
    if (e.message.includes("module specifier")) return;
    if (!errors.length) console.error(e.message);
    errors.push(e.message);
  });
  let view = {
    model: "builtin:riverbend-traveler", scene: "河湾小镇（轻量）",
    placed: [{
      name: "木平台", source: "eng", key: "eng-platform",
      position: [0, 0], rotY: 0, boardW: 64, boardL: 24,
      ramp: { yaw: 0, halfLen: 12, halfWid: 32, h0: 4, h1: 4 },
    }],
  };
  await page.route("**/api/endfield/view", (route) => {
    if (route.request().method() === "PUT") view = { ...view, ...route.request().postDataJSON() };
    return route.fulfill({ json: view });
  });
  await page.route("**/@vite/client", (r) => r.fulfill({ contentType: "text/javascript", body: "export const createHotContext=()=>({accept(){},prune(){},dispose(){},invalidate(){},on(){},send(){},data:{}});export const injectQuery=()=>{};export const updateStyle=()=>{};export const removeStyle=()=>{};" }));
  await page.route("**/__feudalworld_viewer_test__", (r) => r.fulfill({ contentType: "text/html", body: `
<style>html,body,#root{height:100%;margin:0}#root{display:flex}</style><div id="root"></div>
<script type="module">
import RefreshRuntime from '/@react-refresh'; RefreshRuntime.injectIntoGlobalHook(window);
window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>(t)=>t;window.__vite_plugin_react_preamble_installed__=true;
const [{default:React},{default:ReactDOM},{default:Page}]=await Promise.all([import('/node_modules/.vite/deps/react.js'),import('/node_modules/.vite/deps/react-dom_client.js'),import('/src/EndfieldPage.tsx')]);
ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Page));
</script>` }));
  await page.goto(`${origin}/__feudalworld_viewer_test__`);
  await page.addStyleTag({ content: await readFile("../feudalworld/src/endfield.css", "utf8") });
  await page.waitForFunction(() => window.__endfieldMesh?.userData.feudalLocomotion && window.__endfieldStage, null, { timeout: 60000 });
  await page.waitForFunction(() => (window.__endfieldPlaced ?? []).some((i) => i.key === "eng-platform"), null, { timeout: 30000 });

  // 1) 恢复的平台带 boardW/boardL，网格包围盒 ≈64(x)×24(z)
  const dims = await page.evaluate(() => {
    const it = (window.__endfieldPlaced ?? []).find((i) => i.key === "eng-platform");
    if (!it) return null;
    const m = window.__endfieldMeshMap?.get(it.id);
    if (!m) return { boardW: it.boardW, boardL: it.boardL, sx: null, sz: null };
    const box = { min: { x: Infinity, z: Infinity }, max: { x: -Infinity, z: -Infinity } };
    m.traverse((o) => {
      if (!o.geometry) return;
      o.geometry.computeBoundingBox();
      const bb = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld);
      box.min.x = Math.min(box.min.x, bb.min.x); box.max.x = Math.max(box.max.x, bb.max.x);
      box.min.z = Math.min(box.min.z, bb.min.z); box.max.z = Math.max(box.max.z, bb.max.z);
    });
    return { boardW: it.boardW, boardL: it.boardL, sx: +(box.max.x - box.min.x).toFixed(1), sz: +(box.max.z - box.min.z).toFixed(1) };
  });
  console.log("restored platform:", dims);
  assert.equal(dims.boardW, 64); assert.equal(dims.boardL, 24);
  assert.ok(dims.sx > 60 && dims.sx < 68 && dims.sz > 20 && dims.sz < 28, `包围盒应≈64×24，实际 ${dims.sx}×${dims.sz}`);

  // 2) 凑近 → 方向键直选进 object → Enter 进操作菜单 →「修改长宽」→ 加长 +4
  await page.evaluate(() => window.__endfieldMesh.position.set(30, 5, 12));
  await page.waitForTimeout(800);
  const nearInfo = await page.evaluate(() => ({
    mode: window.__endfieldMode,
    labels: [...document.querySelectorAll(".endfield-nearlabel")].map((el) => el.textContent),
    y: window.__endfieldMesh.position.y,
  }));
  console.log("near:", JSON.stringify(nearInfo));
  await page.keyboard.press("ArrowLeft");
  await page.waitForFunction(() => window.__endfieldMode === "object", null, { timeout: 5000 });
  await page.waitForTimeout(300);
  console.log("menu rows:", await page.locator(".endfield-char-row").allTextContents());
  const sizeRow = page.locator(".endfield-char-row", { hasText: "修改长宽" });
  assert.ok(await sizeRow.count() >= 1, "对象菜单应有「修改长宽」行");
  await sizeRow.first().click();
  const lplus = page.locator(".endfield-char-row", { hasText: "加长 +4" });
  assert.ok(await lplus.count() >= 1, "size 阶段应有「加长 +4」行");
  await lplus.first().click();
  await page.waitForFunction(() => {
    const it = (window.__endfieldPlaced ?? []).find((i) => i.key === "eng-platform");
    return it && it.boardL === 28;
  }, null, { timeout: 5000 });

  // 方向键直接连调：按住 ArrowUp 应持续加长（↑=加长，按住连发）
  await page.keyboard.down("ArrowUp");
  await page.waitForTimeout(900);
  await page.keyboard.up("ArrowUp");
  await page.waitForTimeout(200);
  const held = await page.evaluate(() => (window.__endfieldPlaced ?? []).find((i) => i.key === "eng-platform")?.boardL);
  console.log("boardL after ArrowUp hold:", held);
  assert.ok((held ?? 0) >= 36, `按住 ↑ 应连调多格，boardL=${held}（预期≥36）`);
  // 按住 ArrowRight → 加宽
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(700);
  await page.keyboard.up("ArrowRight");
  await page.waitForTimeout(200);
  const heldW = await page.evaluate(() => (window.__endfieldPlaced ?? []).find((i) => i.key === "eng-platform")?.boardW);
  console.log("boardW after ArrowRight hold:", heldW);
  assert.ok((heldW ?? 0) > 64, `按住 → 应连调加宽，boardW=${heldW}（预期>64）`);

  await page.locator(".endfield-char-row", { hasText: "完成" }).first().click();
  await page.keyboard.press("Escape");

  // 3) 存档写回带 boardW/boardL
  await page.waitForFunction(() => {
    const row = (window.__endfieldView ?? {}).placed?.find?.(() => true);
    return true;
  }, null, { timeout: 1000 }).catch(() => {});
  await page.waitForTimeout(1200); // 800ms 去抖
  const row = (view.placed ?? []).find((i) => i.key === "eng-platform");
  console.log("saved row boardW/boardL:", row?.boardW, row?.boardL);
  assert.equal(row.boardW, heldW); assert.equal(row.boardL, held);

  assert.deepEqual(errors, []);
  console.log("OK: 木平台修改长宽 全部通过");
} finally {
  await browser.close();
}
