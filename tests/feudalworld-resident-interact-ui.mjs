/** Run against npm run dev + API: node tests/feudalworld-resident-interact-ui.mjs */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => { if (!errors.length) console.error(error.stack); errors.push(error.message); });
  await page.route("**/api/game-buddy/aiped-state", (route) => route.fulfill({ status: 503, json: { ok: false, online: false, message: "test offline" } }));
  await page.route("**/api/endfield/companion", (route) =>
    route.fulfill({ json: { action: "follow", say: "我跟着你。", model: "test-model" } }));
  await page.addInitScript(() => {
    window.__testButtons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
    navigator.getGamepads = () => [{ connected: true, axes: [0, 0, 0, 0], buttons: window.__testButtons }];
  });
  let view = { model: "builtin:riverbend-traveler", scene: "河湾小镇（轻量）" };
  await page.route("**/api/endfield/view", (route) => {
    if (route.request().method() === "PUT") view = { ...view, ...route.request().postDataJSON() };
    return route.fulfill({ json: view });
  });
  await page.route("**/@vite/client", (route) => route.fulfill({ contentType: "text/javascript", body: "export const createHotContext = () => ({accept(){},prune(){},dispose(){},invalidate(){},on(){},send(){},data:{}}); export const injectQuery = (url) => url; export const updateStyle = () => {}; export const removeStyle = () => {};" }));
  await page.route("**/__feudalworld_resident_test__", (route) => route.fulfill({ contentType: "text/html", body: `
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
  await page.goto(`${origin}/__feudalworld_resident_test__`);
  await page.waitForFunction(() => window.__endfieldMesh?.userData.feudalLocomotion, null, { timeout: 60000 });
  await page.waitForFunction(() => window.__feudalResidentRoots?.size === 7, null, { timeout: 30000 });
  console.log("Residents registered");

  // 走到第一位居民身边：近距提示出现，E 打开对话
  const near = await page.evaluate(() => {
    const [id, root] = [...window.__feudalResidentRoots.entries()][0];
    const p = window.__endfieldMesh.position;
    p.set(root.position.x + 3, p.y, root.position.z + 3);
    return id;
  });
  await page.waitForFunction((id) => window.__feudalResidentNear === id, near, { timeout: 10000 });
  await page.waitForSelector(".feudalworld-near-hint", { timeout: 5000 });
  assert.match(await page.locator(".feudalworld-near-hint").innerText(), /X/);
  await page.keyboard.press("e");
  await page.waitForSelector(".feudalworld-talk", { timeout: 5000 });
  assert.equal(await page.locator(".feudalworld-talk").count(), 1);
  console.log("E opens resident dialog");

  // 手柄面板导航：十字键下移焦点，X 点中「结束对话」。
  // 按住直到 until 条件成立（最多 6s）再松开——渲染慢时定长按住可能落在两帧之间被采样漏掉。
  const press = async (index, until, timeout = 6000) => {
    await page.evaluate((i) => { window.__testButtons[i] = { pressed: true, value: 1 }; }, index);
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (until && await page.evaluate(until).catch(() => false)) break;
      await page.waitForTimeout(100);
    }
    await page.evaluate((i) => { window.__testButtons[i] = { pressed: false, value: 0 }; }, index);
  };
  const focusIndex = () => page.evaluate(() => {
    const all = [...document.querySelectorAll(".feudalworld-talk [data-pad-resident]")];
    return all.findIndex((el) => el.classList.contains("feudalworld-pad-focus"));
  });
  const talkOpen = () => document.querySelector(".feudalworld-talk") !== null;
  const talkClosed = () => document.querySelector(".feudalworld-talk") === null;
  assert.equal(await focusIndex(), 0);
  await press(13, () => {
    const all = [...document.querySelectorAll(".feudalworld-talk [data-pad-resident]")];
    return all.findIndex((el) => el.classList.contains("feudalworld-pad-focus")) === 1;
  });
  await press(2, talkClosed); // X 点中焦点项（结束对话）
  assert.equal(await focusIndex(), -1);
  console.log("D-pad + X operates dialog (focused 结束对话 closes it)");

  // 手柄 X 重新打开，B 关闭
  await press(2, talkOpen);
  await press(1, talkClosed); // B
  console.log("X opens / B closes via gamepad");

  assert.deepEqual(errors, []);
  console.log("resident interact UI ok");
} finally {
  await browser.close();
}
