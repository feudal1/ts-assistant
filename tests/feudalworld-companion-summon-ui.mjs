/** Companion scene-load summon regression: removing the companion, then loading the village scene again,
 * must summon it beside the player without any chat command. Run: node tests/feudalworld-companion-summon-ui.mjs */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 750 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const view = { model: "builtin:riverbend-traveler", scene: "河湾小镇（轻量）", placed: [], placedByScene: {} };
  await page.route("**/api/endfield/view", (route) => {
    if (route.request().method() === "PUT") Object.assign(view, route.request().postDataJSON());
    return route.fulfill({ json: view });
  });
  await page.route("**/@vite/client", (route) => route.fulfill({ contentType: "text/javascript", body: "export const createHotContext = () => ({accept(){},prune(){},dispose(){},invalidate(){},on(){},send(){},data:{}}); export const injectQuery = (url) => url; export const updateStyle = () => {}; export const removeStyle = () => {};" }));
  await page.route("**/__feudalworld_summon_test__", (route) => route.fulfill({ contentType: "text/html", body: `
    <style>html,body,#root{height:100%;margin:0;overflow:hidden}#root{display:flex;overflow:hidden}</style><div id="root"></div>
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
  await page.goto(`${origin}/__feudalworld_summon_test__`);
  await page.waitForFunction(() => window.__endfieldMesh && window.__feudalCompanion, null, { timeout: 90000 });

  const openWheel = async () => {
    await page.keyboard.press("i");
    await page.waitForFunction(() => window.__endfieldMode === "wheel", null, { timeout: 5000 });
  };
  const closeContacts = async () => {
    await page.getByRole("button", { name: "返回" }).click();
    await page.getByRole("button", { name: "返回" }).click();
    await page.waitForFunction(() => window.__endfieldMode === "wheel", null, { timeout: 5000 });
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => window.__endfieldMode === "normal", null, { timeout: 5000 });
  };

  // 移除小伴。
  await openWheel();
  await page.getByRole("menuitem", { name: /通讯录/ }).click();
  await page.getByRole("button", { name: /AI 小伴/ }).first().click();
  await page.getByRole("button", { name: "移除 AI 小伴" }).click();
  await page.waitForFunction(() => !window.__feudalCompanion, null, { timeout: 5000 });
  await closeContacts();

  // 切去试验场，再加载河湾小镇；加载动作本身就应召回小伴。
  await openWheel();
  await page.getByRole("menuitem", { name: /场景/ }).click();
  await page.getByRole("button", { name: "四足爬梯试验场" }).click();
  await page.waitForFunction(() => window.__endfieldStage?.userData.feudalworldStairGym && window.__feudalCompanion, null, { timeout: 30000 });
  const gymDistance = await page.evaluate(() => {
    const a = window.__feudalCompanion.position;
    const p = window.__endfieldMesh.position;
    return Math.hypot(a.x - p.x, a.z - p.z);
  });
  assert.ok(gymDistance < 80, `companion should also be summoned in stair gym, distance ${gymDistance}`);
  await page.getByRole("button", { name: "返回" }).click();
  await page.waitForFunction(() => window.__endfieldMode === "wheel", null, { timeout: 5000 });
  await page.getByRole("menuitem", { name: /场景/ }).click();
  await page.getByRole("button", { name: "河湾小镇（轻量）" }).click();
  await page.waitForFunction(() => window.__endfieldStage?.userData.feudalworldBuiltin && window.__feudalCompanion, null, { timeout: 30000 });

  const distance = await page.evaluate(() => {
    const a = window.__feudalCompanion.position;
    const p = window.__endfieldMesh.position;
    return Math.hypot(a.x - p.x, a.z - p.z);
  });
  assert.ok(distance < 80, `companion should be summoned beside player, distance ${distance}`);
  assert.deepEqual(errors, []);
  console.log("feudalworld-companion-summon-ui OK");
} finally {
  await browser.close();
}
