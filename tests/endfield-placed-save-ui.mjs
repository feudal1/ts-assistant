/** Run against npm run dev + API: node tests/endfield-placed-save-ui.mjs
 * 摆放物持久化：放下「劲松」→ 等去抖 PUT → view.placed 应有记录 →
 * 重载页面 → __endfieldPlaced 里劲松自动恢复（几何重建回来）。 */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => { if (!errors.length) console.error(error.stack); errors.push(error.message); });
  // view stub 兼当持久层：PUT 合并、GET 原样返回——页面重载后 placed 还在
  let view = { model: "builtin:riverbend-traveler", scene: "河湾小镇（轻量）", placed: [] };
  await page.route("**/api/endfield/view", (route) => {
    if (route.request().method() === "PUT") view = { ...view, ...route.request().postDataJSON() };
    return route.fulfill({ json: view });
  });
  await page.route("**/@vite/client", (route) => route.fulfill({ contentType: "text/javascript", body: "export const createHotContext = () => ({accept(){},prune(){},dispose(){},invalidate(){},on(){},send(){},data:{}}); export const injectQuery = (url) => url; export const updateStyle = () => {}; export const removeStyle = () => {};" }));
  await page.route("**/__feudalworld_viewer_test__", (route) => route.fulfill({ contentType: "text/html", body: `
    <style>html,body,#root{height:100%;margin:0}#root{display:flex}</style><div id="root"></div>
    <script type="module">
      import RefreshRuntime from '/@react-refresh';
      RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => (type) => type;
      window.__vite_plugin_react_preamble_installed__ = true;
      const [{default:React},{default:ReactDOM},{default:Page}] = await Promise.all([
        import('/node_modules/.vite/deps/react.js'), import('/node_modules/.vite/deps/react-dom_client.js'),
        import('/src/EndfieldPage.tsx')]);
      ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Page));
    </script>` }));
  const boot = () => page.waitForFunction(
    () => window.__endfieldMesh?.userData.feudalLocomotion && window.__endfieldStage, null, { timeout: 60000 });
  await page.goto(`${origin}/__feudalworld_viewer_test__`);
  await boot();

  // 取「劲松」放下 → 等去抖写回
  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: "物品栏" }).click();
  await page.getByRole("tab", { name: "零件和武器" }).click();
  await page.getByRole("button", { name: /劲松/ }).click();
  await page.waitForTimeout(800);
  await page.keyboard.press("Escape");
  await page.keyboard.press("KeyF");
  await page.waitForFunction(
    () => (window.__endfieldPlaced ?? []).some((i) => i.name === "feudal3d:劲松"), null, { timeout: 8000 });
  await page.waitForTimeout(1500); // >800ms 去抖

  const saved = (view.placed ?? []).find((i) => i.name === "feudal3d:劲松");
  console.log("saved placed entry:", JSON.stringify(saved));
  assert.ok(saved, "放下后 view.placed 应写入劲松");
  assert.equal(saved.source, "part");
  assert.ok(Array.isArray(saved.position) && saved.position.length === 2, "位置应是 [x,z]");

  // 重载页面 → 应自动恢复摆放
  await page.reload();
  await boot();
  await page.waitForFunction(
    () => (window.__endfieldPlaced ?? []).some((i) => i.name === "feudal3d:劲松"), null, { timeout: 30000 });
  const restored = await page.evaluate(() => {
    const item = window.__endfieldPlaced.find((i) => i.name === "feudal3d:劲松");
    return item ? { name: item.name, source: item.source, pos: item.position, verts: item.geometry.getAttribute("position").count } : null;
  });
  console.log("restored:", JSON.stringify(restored));
  assert.ok(restored && restored.verts > 0, "重载后劲松应带几何恢复");

  assert.deepEqual(errors, []);
  console.log("摆放物持久化 OK：放下即写 view.json，重载自动恢复");
} finally {
  await browser.close();
}
