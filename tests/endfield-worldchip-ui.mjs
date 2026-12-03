/** 就近物品环境内选择回归：
 * 1) 范围内多件 → F 不弹「就近物品」窗口，改显示钉在物品头顶的世界浮标
 * 2) 点浮标 → 进入该物品的操作菜单（拿起…）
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
  await page.addStyleTag({ content: await readFile("../feudalworld/src/endfield.css", "utf8") });
  await page.waitForFunction(() => window.__endfieldMesh?.userData.feudalLocomotion && window.__endfieldStage, null, { timeout: 60000 });

  const placeTree = async () => {
    await page.keyboard.press("KeyI");
    await page.getByRole("menuitem", { name: "物品栏" }).click();
    await page.getByRole("tab", { name: /零件和武/ }).click();
    await page.getByRole("button", { name: /劲松/ }).click();
    await page.waitForFunction(() => window.__endfieldHeld, null, { timeout: 15000 });
    const n = await page.evaluate(() => (window.__endfieldPlaced ?? []).length);
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("KeyF");
      try {
        await page.waitForFunction((c) => (window.__endfieldPlaced ?? []).length === c + 1, n, { timeout: 6000 });
        return;
      } catch { /* retry */ }
    }
    throw new Error("F 放下失败");
  };

  // 放两棵树（第二棵挪远几米避免完全重叠）
  await placeTree();
  await page.evaluate(() => { const m = window.__endfieldMesh; m.position.set(m.position.x + 10, m.position.y, m.position.z); });
  await placeTree();

  // 站两棵树中间，F 打开选择
  await page.evaluate(() => {
    const its = (window.__endfieldPlaced ?? []).filter((i) => !i.pickup);
    const m = window.__endfieldMesh;
    const cx = (its[0].position[0] + its[1].position[0]) / 2;
    const cz = (its[0].position[1] + its[1].position[1]) / 2;
    m.position.set(cx, 0, cz);
  });
  await page.waitForTimeout(400);
  await page.keyboard.press("KeyF");
  await page.waitForFunction(() => window.__endfieldMode === "object", null, { timeout: 5000 });
  await page.waitForTimeout(500);

  const chips = await page.locator(".endfield-worldchip").all();
  const chipInfo = await Promise.all(chips.map(async (c) => ({ text: await c.textContent(), visible: await c.isVisible() })));
  const popup = await page.locator(".endfield-object-panel").count();
  console.log("chips:", JSON.stringify(chipInfo), "object-panel count:", popup);
  assert.ok(chips.length >= 2, `应有 ≥2 个世界浮标，实际 ${chips.length}`);
  assert.equal(popup, 0, "items 阶段不应再弹 ObjectWindow");

  // 点第一个可见浮标 → 应进入操作菜单（拿起…）
  const chipTexts = chipInfo.map((c) => c.text);
  for (let i = 0; i < chips.length; i++) {
    if (await chips[i].isVisible()) {
      await chips[i].click();
      break;
    }
  }
  await page.waitForTimeout(400);
  const rows = await page.locator(".endfield-object-list button").allTextContents();
  console.log("after chip click rows:", JSON.stringify(rows));
  assert.ok(rows.some((r) => r.includes("拿起")), "点浮标后应进入操作菜单");

  assert.deepEqual(errors, []);
  console.log("OK: 就近物品环境浮标 全部通过");
} finally {
  await browser.close();
}
