/** Run against npm run dev + API: node tests/feudalworld-viewer-ui.mjs */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  let decisions = 0;
  let sceneImage = "";
  await page.route("**/api/game-buddy/aiped-state", (route) => route.fulfill({ status: 503, json: { ok: false, online: false, message: "test offline" } }));
  await page.route("**/api/endfield/companion", (route) => {
    decisions++;
    const request = route.request().postDataJSON();
    if (request.image) {
      assert.match(request.image, /^data:image\/jpeg;base64,/);
      sceneImage = request.image;
    }
    return route.fulfill({ json: { action: request.message ? "jump" : "follow", say: request.message ? "好，跳一下！" : "我跟着你。", model: "test-model" } });
  });
  await page.addInitScript(() => {
    window.__testButtons = Array.from({length: 17}, () => ({ pressed: false, value: 0 }));
    navigator.getGamepads = () => [{ connected: true, axes: [0,0,0,0], buttons: window.__testButtons }];
  });
  page.on("pageerror", (error) => { if (!errors.length) console.error(error.stack); errors.push(error.message); });
  // Isolate the test's selection from the user's shared character/scene.
  let view = { model: "builtin:riverbend-traveler", scene: "河湾小镇（轻量）" };
  await page.route("**/api/endfield/view", (route) => {
    if (route.request().method() === "PUT") view = { ...view, ...route.request().postDataJSON() };
    return route.fulfill({ json: view });
  });
  // This test mounts a single page without Vite's HTML transform; HMR is unnecessary.
  await page.route("**/@vite/client", (route) => route.fulfill({ contentType: "text/javascript", body: "export const createHotContext = () => ({accept(){},prune(){},dispose(){},invalidate(){},on(){},send(){},data:{}}); export const injectQuery = (url) => url; export const updateStyle = (id, content) => { const style = document.createElement('style'); style.textContent = content; document.head.append(style); }; export const removeStyle = () => {};" }));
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
  await page.goto(`${origin}/__feudalworld_viewer_test__`);
  await page.waitForFunction(() => window.__endfieldMesh?.userData.feudalLocomotion, null, { timeout: 60000 });
  console.log("Lightweight character loaded");
  await page.waitForFunction(() => document.querySelectorAll('.feudalworld-resident').length === 8);
  // 小伴的首次决策要先探 game-buddy 桥再回落本地接口，两轮 HTTP 晚于居民面板渲染，等它完成
  const firstDecisionDeadline = Date.now() + 10000;
  while (decisions === 0 && Date.now() < firstDecisionDeadline) await page.waitForTimeout(100);
  assert.equal(decisions, 1, 'only the following robot wakes initially');
  await page.getByRole('button', { name: '镇民 · 七职业街区', exact: true }).click();
  await page.getByRole('button', { name: '与阿禾（农夫）对话', exact: true }).click();
  await page.getByLabel('阿禾对话').waitFor();
  await page.waitForFunction(() => document.querySelector('[aria-label="阿禾对话"] [role="status"]').textContent.includes('我跟着你'));
  await page.getByLabel('对阿禾说话').fill('今年种什么？');
  await page.getByLabel('阿禾对话').getByRole('button', { name: '发送', exact: true }).click();
  await page.getByLabel('阿禾对话').getByText('阿禾：好，跳一下！', { exact: true }).waitFor();
  await page.getByRole('button', { name: '跟随我', exact: true }).click();
  await page.getByRole('button', { name: '结束对话', exact: true }).click();
  await page.getByLabel('阿禾对话').waitFor({ state: 'detached' });
  assert.match(await page.locator('.feudalworld-resident').nth(1).textContent(), /阿禾 · 农夫 · 醒着/);
  await page.getByRole('button', { name: '镇民 · 七职业街区', exact: true }).click();
  await page.getByRole('button', { name: '与阿禾（农夫）对话', exact: true }).click();
  await page.getByRole('button', { name: '停止跟随', exact: true }).click();
  await page.getByRole('button', { name: '结束对话', exact: true }).click();
  await page.getByLabel('阿禾对话').waitFor({ state: 'detached' });
  assert.match(await page.locator('.feudalworld-resident').nth(1).textContent(), /阿禾 · 农夫 · 待命/);
  const count = decisions;
  await page.waitForTimeout(21000);
  assert.equal(decisions, count + 1, 'only following robot keeps polling after resident sleeps');
  await page.evaluate(() => window.__endfieldMesh.position.set(20.5*12.5, 80, 40*12.5));
  await page.waitForTimeout(150);
  const mid = await page.evaluate(() => window.__endfieldMesh.position.y);
  assert.ok(mid > 0 && mid < 80, 'falling retains intermediate height');
  await page.waitForFunction(() => window.__endfieldMesh.position.y === 0);
  await page.screenshot({ path: 'E:/tmp/feudalworld-residents.png' });
  assert.deepEqual(errors, []);
  console.log('Six residents, dialogue, follow and sleep verified');
} finally { await browser.close(); }
