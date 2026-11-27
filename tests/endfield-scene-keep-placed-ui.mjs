/** Run against npm run dev + API: node tests/endfield-scene-keep-placed-ui.mjs
 * 分场景摆放持久化：A 场景放一件 → 切 B 场景消失但存档保留 →
 * 切回 A 自动恢复 → 重载页面仍恢复。view 接口在本测试内用内存 stub，不碰真实存档。 */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const sceneA = "河湾小镇（轻量）";
const sceneB = "四足爬梯试验场";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => { if (!errors.length) console.error(error.stack); errors.push(error.message); });

  // 与新版服务端同语义：placed 按 placedScene 分桶，placed 字段只回当前场景那一桶
  let view = { model: "builtin:riverbend-traveler", scene: sceneA, updatedAt: "", placed: [], placedByScene: { [sceneA]: [] } };
  await page.route("**/api/endfield/view", (route) => {
    if (route.request().method() === "PUT") {
      const patch = route.request().postDataJSON() ?? {};
      if (patch.model !== undefined) view.model = String(patch.model || "");
      if (patch.placedByScene && typeof patch.placedByScene === "object" && !Array.isArray(patch.placedByScene)) {
        for (const [name, rows] of Object.entries(patch.placedByScene)) {
          if (name && Array.isArray(rows)) view.placedByScene[name] = rows;
        }
      }
      if (patch.placed !== undefined) {
        const target = String(patch.placedScene || patch.scene || view.scene || "");
        if (target) view.placedByScene[target] = Array.isArray(patch.placed) ? patch.placed : [];
      }
      if (patch.scene !== undefined) view.scene = String(patch.scene || "");
      view.placed = view.placedByScene[view.scene] ?? [];
      view.updatedAt = new Date().toISOString();
    }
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

  // A 场景放「劲松」
  await page.keyboard.press("KeyI");
  await page.getByRole("menuitem", { name: "物品栏" }).click();
  await page.getByRole("tab", { name: "零件和武器" }).click();
  await page.getByRole("button", { name: /劲松/ }).click();
  await page.waitForFunction(() => String(window.__endfieldHeld ?? "").includes("劲松"), null, { timeout: 15000 });
  await page.keyboard.press("KeyF");
  await page.waitForFunction(
    () => (window.__endfieldPlaced ?? []).some((i) => i.name === "feudal3d:劲松"), null, { timeout: 8000 });
  await page.waitForTimeout(1200); // >800ms 去抖
  assert.ok((view.placedByScene[sceneA] ?? []).some((i) => i.name === "feudal3d:劲松"), "A 场景桶应写入劲松");

  const switchScene = async (name) => {
    const row = page.locator(".endfield-char-row").filter({ hasText: name }).first();
    if (!(await row.isVisible().catch(() => false))) {
      await page.keyboard.press("KeyI");
      await page.getByRole("menuitem", { name: "场景" }).click();
      await page.waitForTimeout(300);
    }
    await row.evaluate((el) => el.click());
    await page.waitForTimeout(2200);
    await page.keyboard.press("Escape");
  };

  // 切到 B：A 的东西不跟过去，但存档里还在
  await switchScene(sceneB);
  await page.waitForFunction(() => !(window.__endfieldPlaced ?? []).some((i) => i.name === "feudal3d:劲松"), null, { timeout: 10000 });
  assert.ok((view.placedByScene[sceneA] ?? []).some((i) => i.name === "feudal3d:劲松"), "切走后 A 场景桶不能被清空");

  // 切回 A：劲松恢复；重载后再恢复一次，覆盖「重启丢失」
  await switchScene(sceneA);
  await page.waitForFunction(
    () => (window.__endfieldPlaced ?? []).some((i) => i.name === "feudal3d:劲松"), null, { timeout: 15000 });
  await page.reload();
  await boot();
  await page.waitForFunction(
    () => (window.__endfieldPlaced ?? []).some((i) => i.name === "feudal3d:劲松"), null, { timeout: 30000 });

  assert.deepEqual(errors, []);
  console.log("分场景摆放持久化 OK：切走隔离、切回恢复、重载恢复");
} finally {
  await browser.close();
}
