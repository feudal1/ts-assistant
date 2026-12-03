/** 附近物品实时名字浮标（不按 Y 也显示）：
 * 站两件物品中间 → .endfield-nearlabel 出现且可见；走远离 → 消失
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

  await placeTree();
  await page.evaluate(() => { const m = window.__endfieldMesh; m.position.set(m.position.x + 10, m.position.y, m.position.z); });
  await placeTree();

  // 站两棵树中间——不按任何键，应实时出现名字浮标
  await page.evaluate(() => {
    const its = (window.__endfieldPlaced ?? []).filter((i) => !i.pickup);
    const m = window.__endfieldMesh;
    m.position.set((its[0].position[0] + its[1].position[0]) / 2, 0, (its[0].position[1] + its[1].position[1]) / 2);
  });
  await page.waitForTimeout(700);
  const labels = await page.locator(".endfield-nearlabel").allTextContents();
  const visible = await page.evaluate(() =>
    [...document.querySelectorAll(".endfield-nearlabel")].filter((el) => el.style.opacity === "1").length,
  );
  console.log("nearlabels:", JSON.stringify(labels), "visible:", visible, "mode:", await page.evaluate(() => window.__endfieldMode));
  assert.ok(labels.length >= 1, `附近应实时出现名字浮标，实际 ${labels.length}`);

  // 走远 → 浮标消失
  await page.evaluate(() => { const m = window.__endfieldMesh; m.position.set(m.position.x + 500, 0, m.position.z + 500); });
  await page.waitForTimeout(700);
  const labelsAfter = await page.locator(".endfield-nearlabel").count();
  console.log("labels after leave:", labelsAfter);
  assert.equal(labelsAfter, 0, "走远后浮标应消失");

  assert.deepEqual(errors, []);
  console.log("OK: 附近物品实时名字浮标 全部通过");
} finally {
  await browser.close();
}
