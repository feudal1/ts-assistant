/** 对象菜单删除 + 方向键导航回归：
 * 1) Y/F → 拿起旁边有「删除」行，点了物品消失
 * 2) 菜单里 ArrowDown 切选中行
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

  // 放一棵树，站边上
  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: "物品栏" }).click();
  await page.getByRole("tab", { name: /零件和武/ }).click();
  await page.getByRole("button", { name: /劲松/ }).click();
  await page.waitForFunction(() => window.__endfieldHeld, null, { timeout: 15000 });
  const n0 = await page.evaluate(() => (window.__endfieldPlaced ?? []).length);
  await page.keyboard.press("KeyF");
  await page.waitForFunction((c) => (window.__endfieldPlaced ?? []).length === c + 1, n0, { timeout: 8000 });
  await page.evaluate(() => {
    const it = (window.__endfieldPlaced ?? []).filter((i) => !i.pickup).at(-1);
    const m = window.__endfieldMesh;
    m.position.set(it.position[0] + 2, 0, it.position[1] + 2);
  });
  await page.waitForTimeout(400);

  // F → 浮标/菜单 → 方向键切换 + 删除
  await page.keyboard.press("KeyF");
  await page.waitForFunction(() => window.__endfieldMode === "object", null, { timeout: 5000 });
  await page.waitForTimeout(400);
  // chips 阶段如果多件会出浮标——这里是单件直进 actions
  await page.keyboard.press("ArrowDown"); // 从「拿起」切到下一行
  await page.waitForTimeout(300);
  const active = await page.locator(".endfield-char-row--active").textContent().catch(() => null);
  console.log("active row after ArrowDown:", active);
  const rows = await page.locator(".endfield-object-list button").allTextContents();
  console.log("rows:", JSON.stringify(rows));
  assert.ok(rows.includes("删除"), "操作菜单应有删除行");
  assert.equal(active, "删除", "ArrowDown 应切到删除行");

  await page.locator(".endfield-object-list button", { hasText: "删除" }).click();
  await page.waitForTimeout(400);
  const placed = await page.evaluate(() => (window.__endfieldPlaced ?? []).filter((i) => !i.pickup).length);
  const mode = await page.evaluate(() => window.__endfieldMode);
  console.log("after delete placed:", placed, "mode:", mode);
  assert.equal(placed, 0, "删除后物品应消失");
  assert.equal(mode, "normal", "删除后应回 normal");

  assert.deepEqual(errors, []);
  console.log("OK: 对象菜单删除 + 方向键导航 全部通过");
} finally {
  await browser.close();
}
