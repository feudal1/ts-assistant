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
    return route.fulfill({ json: { ...(request.residentId === "farmer" && request.message ? { skill: "sow" } : {}), action: request.message ? "jump" : "follow", say: request.message ? "好，跳一下！" : "我跟着你。", model: "test-model" } });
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
  await page.getByRole('button', { name: '日常工作：开启', exact: true }).click();
  assert.equal(decisions, 1);
  await page.getByRole('button', { name: '镇民 · 七职业街区', exact: true }).click();
  await page.getByRole('button', { name: '与阿禾（农夫）对话', exact: true }).click();
  await page.getByLabel('对阿禾说话').fill('请播种');
  await page.getByLabel('阿禾对话').getByRole('button', { name: '发送', exact: true }).click();
  await page.getByLabel('阿禾工作进度').waitFor();
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('feudalworld-resident-work-v1')));
  assert.equal((await state()).resources.seeds, 3);
  assert.equal((await state()).resources.crops, 0);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('feudalworld-resident-work-v1')).resources.crops === 1);
  assert.equal((await state()).jobs.length, 0);
  await page.getByLabel('阿禾对话').getByText('职业技能与仓库', { exact: true }).click();
  await page.getByLabel('阿禾工作结果').getByText(/完成播种/).waitFor();
  await page.getByRole('button', { name: '结束对话', exact: true }).click();
  await page.getByLabel('阿禾对话').waitFor({ state: 'detached' });
  await page.reload();
  await page.getByRole('button', { name: '日常工作：暂停', exact: true }).waitFor();
  assert.equal((await state()).resources.crops, 1);
  const before = decisions;
  await page.getByRole('button', { name: '日常工作：暂停', exact: true }).click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('feudalworld-resident-work-v1')).jobs.length >= 2);
  assert.equal(decisions, before, 'local work must not wake resident AI');
  await page.getByRole('button', { name: '镇民 · 七职业街区', exact: true }).click();
  await page.getByRole('button', { name: '与老锤（铁匠）对话', exact: true }).click();
  await page.getByLabel('老锤对话').getByText('职业技能与仓库', { exact: true }).click();
  await page.screenshot({ path: 'E:/tmp/feudalworld-skills.png' });
  assert.deepEqual(errors, []);
  console.log('AI-selected skill, timed inventory effects, persistence and local work verified');
} finally { await browser.close(); }
