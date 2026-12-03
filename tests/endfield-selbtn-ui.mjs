/** 选中后快捷按钮回归：
 * 1) 全选后 selcount 角标带 拿起/删除/取消 按钮
 * 2) 点「删除」按钮 → 场上物品清空
 * 3) Delete 键同样删所选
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
    await page.waitForTimeout(1200);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => window.__endfieldMode === "normal", null, { timeout: 5000 });
    const n = await page.evaluate(() => (window.__endfieldPlaced ?? []).length);
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("KeyF");
      try {
        await page.waitForFunction((c) => (window.__endfieldPlaced ?? []).length === c + 1, n, { timeout: 6000 });
        return;
      } catch { /* 没放下就重按 */ }
    }
    throw new Error("F 放下失败");
  };

  // 放一件 → Q → 全部选中 → 快捷按钮出现
  await placeTree();
  await page.keyboard.press("KeyQ");
  await page.waitForTimeout(300);
  await page.getByRole("menuitem", { name: "全部选中" }).click();
  await page.waitForTimeout(300);
  await page.keyboard.press("Escape"); // 关命令栏
  await page.waitForTimeout(200);
  const btns = await page.locator(".endfield-sel-actions .endfield-sel-btn").allTextContents();
  console.log("sel buttons:", JSON.stringify(btns));
  assert.deepEqual(btns, ["拿起", "删除", "取消"], "角标应带 拿起/删除/取消");

  // 点「删除」→ 清空
  await page.locator(".endfield-sel-btn--danger").click();
  await page.waitForTimeout(400);
  let placed = await page.evaluate(() => (window.__endfieldPlaced ?? []).filter((i) => !i.pickup).length);
  console.log("after btn delete placed:", placed);
  assert.equal(placed, 0, "点删除按钮后非动物物品应清空（动物不可选）");
  const badge = await page.evaluate(() => document.querySelector(".endfield-selcount"));
  assert.equal(badge, null, "清空后角标应消失");

  // 再放一件 → 全选 → Delete 键删
  await placeTree();
  await page.keyboard.press("KeyQ");
  await page.waitForTimeout(300);
  await page.getByRole("menuitem", { name: "全部选中" }).click();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  await page.keyboard.press("Delete");
  await page.waitForTimeout(400);
  placed = await page.evaluate(() => (window.__endfieldPlaced ?? []).filter((i) => !i.pickup).length);
  console.log("after Delete key placed:", placed);
  assert.equal(placed, 0, "Delete 键应删所选");

  assert.deepEqual(errors, []);
  console.log("OK: 快捷删除按钮 / Delete 键 全部通过");
} finally {
  await browser.close();
}
