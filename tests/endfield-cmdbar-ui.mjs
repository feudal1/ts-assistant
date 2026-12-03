/** LT 命令栏 + 框选 + 装配体拆分回归：
 * 1) 装配体放下 → 逐子件拆成独立物品（partIndex，无整件 subParts）
 * 2) Q/LT 命令栏 → 框选 → 拖矩形选中多件
 * 3) 拿起所选 → 组合手持（members），放下逐件还原
 * 4) 碰到大件表面 → 拾取提示出现（不必走到原点）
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
  let view = { model: "builtin:riverbend-traveler", scene: "河湾小镇（轻量）", placed: [] };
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
  // stub 页 mock 了 @vite/client（updateStyle 空转），Vite 的 CSS 注入失效——手动注入样式表
  await page.addStyleTag({ content: await readFile("../feudalworld/src/endfield.css", "utf8") });
  await page.waitForFunction(() => window.__endfieldMesh?.userData.feudalLocomotion && window.__endfieldStage, null, { timeout: 60000 });

  // --- 1) 放一件装配体 → 应拆成多个独立子件物品 ---
  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: "物品栏" }).click();
  await page.getByRole("tab", { name: /feudal3d最近项目/ }).click();
  await page.waitForTimeout(600);
  await page.locator(".endfield-inventory-panel button", { hasText: "异世界" }).first().click();
  await page.waitForTimeout(2500);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await page.keyboard.press("KeyF");
  await page.waitForFunction(() => (window.__endfieldPlaced ?? []).some((i) => i.partIndex != null), null, { timeout: 10000 });
  const split = await page.evaluate(() => {
    const items = window.__endfieldPlaced ?? [];
    return {
      total: items.length,
      parts: items.filter((i) => i.partIndex != null).map((i) => ({ name: i.name, idx: i.partIndex, hasOff: Boolean(i.geomOffset) })),
      whole: items.filter((i) => i.subParts?.length).length,
    };
  });
  console.log("split:", JSON.stringify(split));
  assert.ok(split.parts.length >= 2, `装配体应拆成多件，实际 ${split.parts.length}`);
  assert.equal(split.whole, 0, "不应再有整件 subParts 物品");
  assert.ok(split.parts.every((p) => p.hasOff), "拆出件都应带 geomOffset");

  // --- 1.5 再放一件小件（劲松）在角色面前，框选测试拿它当靶子（装配体子件散在屏幕外） ---
  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: "物品栏" }).click();
  await page.getByRole("tab", { name: "零件和武器" }).click();
  await page.getByRole("button", { name: /劲松/ }).click();
  await page.waitForTimeout(1200);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  const nTree = await page.evaluate(() => (window.__endfieldPlaced ?? []).length);
  await page.keyboard.press("KeyF");
  await page.waitForFunction((c) => (window.__endfieldPlaced ?? []).length === c + 1, nTree, { timeout: 5000 });

  // --- 2) Q 命令栏 → 框选 → 拖矩形 ---
  await page.keyboard.press("KeyQ");
  await page.waitForTimeout(300);
  let cmdRows = await page.locator(".endfield-cmdbar .endfield-cmd").allTextContents();
  console.log("cmd rows:", JSON.stringify(cmdRows));
  assert.ok(cmdRows.some((r) => r.includes("框选")), "命令栏应有框选");
  assert.ok(cmdRows.some((r) => r.includes("全部选中")), "无选择时应有全部选中");
  await page.getByRole("menuitem", { name: "框选" }).click();
  await page.waitForTimeout(300);
  // 拖一个几乎全屏的矩形 → 屏幕上的劲松（和散进来的件）应被选中
  await page.mouse.move(60, 60);
  await page.mouse.down();
  await page.mouse.move(1380, 800, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  console.log("mqdbg:", await page.evaluate(() => JSON.stringify(window.__mqDebug)));
  const selCount = await page.evaluate(() => document.querySelector(".endfield-selcount")?.textContent ?? "");
  console.log("selcount:", selCount);
  cmdRows = await page.locator(".endfield-cmdbar .endfield-cmd").allTextContents();
  console.log("cmd rows after select:", JSON.stringify(cmdRows));
  assert.ok(cmdRows.some((r) => /拿起所选（\d+）/.test(r)), `应有拿起所选，实际 ${JSON.stringify(cmdRows)}`);

  // --- 3) 拿起所选 → 组合手持 → 放下还原 ---
  const nBefore = await page.evaluate(() => (window.__endfieldPlaced ?? []).length);
  await page.getByRole("menuitem", { name: /拿起所选/ }).click();
  await page.waitForTimeout(500);
  const heldInfo = await page.evaluate(() => ({
    mode: window.__endfieldMode,
    placed: (window.__endfieldPlaced ?? []).length,
  }));
  console.log("after pickup:", JSON.stringify(heldInfo));
  assert.ok(heldInfo.placed < nBefore, "拿走后场上物品应减少");
  await page.keyboard.press("KeyF");
  await page.waitForFunction((c) => (window.__endfieldPlaced ?? []).length === c, nBefore, { timeout: 5000 });
  const restored = await page.evaluate(() => (window.__endfieldPlaced ?? []).filter((i) => i.partIndex != null).length);
  console.log("restored parts:", restored);
  assert.equal(restored, split.parts.length, "放下后拆出件数应与拿起前一致");

  // --- 4) 站在拆出件上 → 拾取提示出现（包围盒表面判定，不必走到原点） ---
  await page.waitForTimeout(1200); // 去抖写回
  const savedParts = (view.placed ?? []).filter((i) => i.partIndex != null);
  console.log("saved partIndex rows:", savedParts.length);
  assert.ok(savedParts.length >= 2, "partIndex 应序列化进 view.json");
  const touched = await page.evaluate(() => {
    const items = window.__endfieldPlaced ?? [];
    // 找包围盒最大的拆出件，站它上面（离原点最远处）
    let best = null;
    for (const it of items) {
      if (it.partIndex == null) continue;
      if (!it.geometry.boundingBox) it.geometry.computeBoundingBox();
      const b = it.geometry.boundingBox;
      const size = (b.max.x - b.min.x) * (b.max.z - b.min.z);
      if (!best || size > best.size) best = { it, size };
    }
    if (!best) return { skip: true };
    const mesh = window.__endfieldMesh;
    mesh.position.set(best.it.position[0], 0, best.it.position[1] + 0.5);
    return { name: best.it.name, at: [mesh.position.x, mesh.position.z] };
  });
  console.log("touch test:", JSON.stringify(touched));
  await page.waitForTimeout(600);
  const promptVisible = await page.evaluate(() => {
    const el = document.querySelector(".endfield-pickup-prompt");
    return el ? getComputedStyle(el).opacity : "none";
  });
  console.log("prompt opacity:", promptVisible);
  assert.equal(promptVisible, "1", "站在大件上应显示拾取提示");

  assert.deepEqual(errors, []);
  console.log("OK: 命令栏 / 框选多选 / 组合拿起放下 / 装配体拆分 / 碰到提示 全部通过");
} finally {
  await browser.close();
}
